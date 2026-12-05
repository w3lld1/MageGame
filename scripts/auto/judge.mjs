#!/usr/bin/env node
// The judge of the autonomous loop: keep or discard one iteration (.claude/pipeline/AUTO.md).
//
//   node scripts/auto/judge.mjs --kind <prd|spec|plan|build|deps|simplify> --base <sha> --head <sha>
//                               [--repo <dir>] [--policy <ref>] [--reviews <file>] [--report <file>]
//
// Exit 0: keep. 3: discard. 2: infra_error, the check itself could not run (the loop retries it; it is not a discard).
// Any other exit code: the judge gave no verdict. The loop reads the --report file, not the code.
// Run it from a checkout of the trusted branch (origin/main), not from the slice: the slice is what is judged, and
// the policy (.claude/auto.json), the reviewer map (.claude/pipeline.json) and this script must not come from it.
// --repo is the repository that holds both commits; the judge checks them out into temporary worktrees and runs the
// project's commands there.
//
// What is checked, by kind (the rules live in AUTO.md):
//   every kind  the head descends from the base, only regular files change, the paths fit the kind
//   prd         only .claude/prds/ (whether the milestone is right is the owner's yes, not the judge's)
//   spec        only new files under acceptanceDir; every new scenario fails on an assertion
//   plan        only .claude/plans/; each plan names a PRD that exists
//   build       no protected or deps path; one more green scenario; code diff within the limit; reviewers
//   deps        only the files in `deps`, and in a package.json only its dependency fields
//   simplify    as build, but no new green scenario: the code must get smaller instead
//   spec, build, deps, simplify  install and the checklist (build, unit, lint) pass; no scenario of the base is
//               missing, skipped or newly failing at the head
// Scenarios are compared by name from a JUnit XML report (acceptanceReport) written by commands.acceptance. The base
// is the control: it runs the same commands first, and a command that fails there is infra_error; the same failure
// at the head alone is a discard.
//
// Not a sandbox: the commands run the slice's code with this process's rights, so code written to deceive the check
// can do it. The judge stops a worker that cuts corners, not one that attacks (AUTO.md, "What the judge does not stop").
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requiredReviewers } from '../ci/pr-process-check.mjs';
import { pipeline, pipelineError } from '../ci/skill-gate.mjs';
import { KINDS, git, isProtected, loadPolicy, options, samePath } from './policy.mjs';

// Which files are tests and which are code: the project's own answers (.claude/pipeline.json), as the gates read them.
const TEST = pipeline.test ?? /(^|\/)__tests__\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$/;
const isCode = (path) => (pipeline.codeFile ? pipeline.codeFile.test(path) : !path.endsWith('.md')) && !TEST.test(path);
const REPORT_LIMIT = 20 << 20;

/** The check could not run: a broken policy, a command that fails at the base, a command that was killed. */
class Infra extends Error {
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}

/** `text` with every `open`…`close` span rewritten by `keep` (dropped by default). An unclosed span ends the text. */
function spans(text, open, close, keep = () => '') {
  let out = '';
  let at = 0;
  for (;;) {
    const start = text.indexOf(open, at);
    if (start === -1) return out + text.slice(at);
    const end = text.indexOf(close, start + open.length);
    if (end === -1) return out + text.slice(at, start);
    out += text.slice(at, start) + keep(text.slice(start + open.length, end));
    at = end + close.length;
  }
}

/**
 * Scenario name -> pass | fail | error | skip, from a JUnit XML report.
 * `fail` is a failed assertion: most JS runners report a crash, a bad import and a file that does not parse as a
 * <failure> too, so a failure that does not match `assertion` (the policy's pattern) is read as `error`.
 * Throws on a report that is cut short or names two scenarios alike: scenarios are compared by name.
 * Test output ends up in the report, so comments are dropped, CDATA is read as text and never as tags, and the scan
 * is linear: a test must not be able to print itself a second <testcase> or stall the judge.
 */
export function parseJUnit(xml, assertion) {
  const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const text = (s) => s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (all, e) => {
    const named = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e.toLowerCase()];
    if (named) return named;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
  const attr = (attrs, name) => {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
    return m ? text(m[1] ?? m[2]) : '';
  };
  /** Index of the `>` that ends the tag whose attributes start at `at`: a quoted value may hold a raw `>`. */
  const tagEnd = (s, at) => {
    for (let i = at, quote = ''; i < s.length; i += 1) {
      if (quote) quote = s[i] === quote ? '' : quote;
      else if (s[i] === '"' || s[i] === "'") quote = s[i];
      else if (s[i] === '>') return i;
    }
    throw new Error('a tag that never ends');
  };
  const clean = spans(spans(xml, '<!--', '-->'), '<![CDATA[', ']]>', escape);
  if (!/<\/testsuites?\s*>\s*$/.test(clean.slice(-200))) throw new Error('the report does not end with </testsuite>');
  const out = new Map();
  for (let at = clean.indexOf('<testcase'); at !== -1; at = clean.indexOf('<testcase', at)) {
    at += '<testcase'.length;
    if (!/[\s/>]/.test(clean[at])) continue; // another tag that begins the same way
    const end = tagEnd(clean, at);
    const attrs = clean.slice(at, end);
    let body = '';
    if (!attrs.endsWith('/')) {
      const close = clean.indexOf('</testcase', end);
      if (close === -1) throw new Error('a <testcase> without </testcase>');
      body = clean.slice(end + 1, close);
    }
    at = end;
    const name = [attr(attrs, 'classname'), attr(attrs, 'name')].filter(Boolean).join(' › ');
    if (out.has(name)) throw new Error(`two scenarios are named «${name}»`);
    const failure = body.indexOf('<failure');
    let status = 'pass';
    if (body.includes('<skipped')) status = 'skip';
    else if (body.includes('<error')) status = 'error';
    else if (failure !== -1) {
      // Only the failure itself counts: what the test printed (<system-out>) is not evidence of an assertion.
      const open = tagEnd(body, failure);
      const close = body[open - 1] === '/' ? open : body.indexOf('</failure', open);
      status = assertion.test(text(body.slice(failure, close === -1 ? body.length : close))) ? 'fail' : 'error';
    }
    out.set(name, status);
  }
  return out;
}

/** What changed between two commits: [{ status, path, mode }]. A rename is a delete and an add. */
function changes(repo, base, head) {
  const raw = git(repo, ['diff', '--raw', '--no-renames', '--no-abbrev', '-z', base, head]).split('\0');
  const out = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, newMode, , , status] = raw[i].slice(1).split(' ');
    out.push({ status, path: raw[i + 1], mode: status === 'D' ? oldMode : newMode });
  }
  return out;
}

/** Why the changed paths do not fit the kind, or []. Checked before any command runs: a slice that touched the
 * test runner must not get to run it. */
function pathProblems(kind, changed, policy) {
  if (changed.length === 0) return ['empty_diff'];
  // Git quotes such names in the outputs the reviewer map reads, and no slice needs them.
  const odd = changed.filter((c) => /[\u0000-\u001f\u007f"\\]/.test(c.path));
  if (odd.length) return odd.map((c) => `unsupported_path:${JSON.stringify(c.path)}`);
  const problems = changed.filter((c) => !['100644', '100755'].includes(c.mode)).map((c) => `not_a_regular_file:${c.path}`);
  const dep = (path) => policy.deps.some((d) => samePath(d, path));
  for (const { status, path } of changed) {
    if (kind === 'prd') {
      if (!path.startsWith('.claude/prds/')) problems.push(`prd_outside_prds:${path}`);
    } else if (kind === 'spec') {
      if (!path.startsWith(policy.acceptanceDir)) problems.push(`spec_outside_acceptance:${path}`);
      else if (status !== 'A') problems.push(`spec_changes_existing_test:${path}`);
    } else if (kind === 'plan') {
      if (!path.startsWith('.claude/plans/')) problems.push(`plan_outside_plans:${path}`);
    } else if (kind === 'deps') {
      if (!dep(path)) problems.push(`deps_outside_list:${path}`);
    } else if (isProtected(policy, path)) problems.push(`protected:${path}`);
    else if (dep(path)) problems.push(`deps_in_${kind}:${path}`);
  }
  return problems;
}

/** package.json files of a deps slice that change more than dependencies: `scripts` decide what the checks run. */
function manifestProblems(repo, base, head, changed) {
  // A git that fails is infra_error: read as "no file", two failures would compare equal and let the slice through.
  const show = (sha, path) => {
    try {
      return git(repo, ['ls-tree', '--full-name', '--name-only', '-z', sha, '--', path]).split('\0')[0] === path ? git(repo, ['show', `${sha}:${path}`]) : null;
    } catch (err) {
      throw new Infra(`git could not read ${path} at ${sha.slice(0, 7)}: ${err.message}`);
    }
  };
  const rest = (text) => {
    if (text === null) return '{}'; // not there yet
    const { dependencies, devDependencies, optionalDependencies, peerDependencies, overrides, ...other } = JSON.parse(text);
    return JSON.stringify(other);
  };
  return changed.filter(({ path }) => path.split('/').pop() === 'package.json').flatMap(({ status, path }) => {
    const [before, after] = [show(base, path), show(head, path)];
    try {
      return status !== 'D' && rest(before) === rest(after) ? [] : [`deps_beyond_dependencies:${path}`];
    } catch {
      return [`deps_manifest_unreadable:${path}`]; // a package.json that does not parse
    }
  });
}

/**
 * A project command in `cwd`, in its own process group: { ok, timedOut, died, outside, unstarted, tail }. When it ends, by itself or by
 * the time limit, the whole group is killed, so a server it started does not outlive the check. `died`: it never
 * started (`unstarted`), or a signal other than our time limit ended it. Output is kept only as a tail for the report.
 */
function run(cmd, cwd, minutes) {
  return new Promise((done) => {
    // Windows has no process groups: taskkill /T ends the tree, and no new console window opens for it.
    const windows = process.platform === 'win32';
    const child = spawn(cmd, { cwd, shell: true, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } });
    let tail = '';
    let timedOut = false;
    const sweep = () => {
      if (windows) {
        // Only while the shell lives: after it exits taskkill cannot reach the tree, and its pid may be someone else's.
        const r = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
        if (r.status !== 0) tail += `\ntaskkill: ${(r.stderr || r.error?.message || '').trim()}`;
        return;
      }
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // ESRCH: nothing of the group is left, which is the aim
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      sweep();
    }, minutes * 60_000);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        tail = (tail + chunk).slice(-1500);
      });
    }
    child.on('error', (err) => {
      clearTimeout(timer);
      done({ ok: false, timedOut: false, died: true, unstarted: true, tail: err.message });
    });
    // Before `close`: a leftover child that holds the pipes would keep `close` from coming.
    child.on('exit', () => {
      clearTimeout(timer);
      if (!windows) return sweep();
      // shortcut: on Windows a process the command left behind is not killed, only let go of; the judge is for POSIX.
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 2000).unref();
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      // The shell reports a child that a signal killed as 128 + the signal's number.
      const died = !timedOut && (code === null || (code > 128 && code < 193));
      // SIGKILL comes from outside (the OOM killer, the host); other signals are mostly the command crashing itself.
      done({ ok: code === 0, timedOut, died, outside: died && (signal === 'SIGKILL' || code === 137), tail });
    });
  });
}

/**
 * The commit `sha` checked out and run: install, the checklist, the acceptance tests. Returns { scenarios, checks }
 * or, at the head only, { failed, detail, checks }; at the base a failure is Infra. A commit with no acceptance
 * tests has no scenarios and skips that step.
 */
async function evaluate(repo, sha, policy, side) {
  const fail = (reason, detail = '') => {
    if (side !== 'base') return { failed: reason, detail };
    const last = detail.trim().split('\n').pop();
    throw new Infra(`${reason} at the base ${sha.slice(0, 7)}${last ? `: ${last}` : ''}`, detail);
  };
  const killed = (name, r) => new Infra(`commands.${name} was killed or could not start at the ${side} ${sha.slice(0, 7)}`, r.tail);
  // At the head a failed install, a timeout or a kill may be the network or the machine: one more try before it is
  // the slice's. At the base it is infra_error at once, and a command that could not start is never the slice's.
  const retried = [];
  const attempt = async (name, minutes, before = () => {}) => {
    before();
    const r = await run(policy.commands[name], dir, minutes);
    if (r.unstarted || (side === 'base' && r.died)) throw killed(name, r);
    const transient = r.died || r.timedOut || (name === 'install' && !r.ok);
    if (side !== 'head' || !transient) return r;
    before(); // what the first try left, a report above all, must not be read as the second's
    retried.push(name); // in the report: a slice that passes only on the second try may be flaky
    const again = await run(policy.commands[name], dir, minutes);
    if (again.unstarted || again.outside) throw killed(name, again);
    return again;
  };
  const tests = git(repo, ['ls-tree', '-r', '--name-only', sha, '--', policy.acceptanceDir]).trim() !== '';
  const checks = {};
  const done = (out) => (retried.length ? { ...out, checks: { ...out.checks, retried: retried.join(', ') } } : out);
  const dir = mkdtempSync(join(tmpdir(), 'auto-judge-'));
  try {
    git(repo, ['worktree', 'add', '--detach', '--quiet', dir, sha]);
    const minutes = policy.limits.commandTimeoutMinutes;
    for (const name of ['install', 'build', 'unit', 'lint']) {
      if (!policy.commands[name]) {
        if (name !== 'install') checks[name] = 'not configured';
        continue;
      }
      const r = await attempt(name, minutes);
      if (name !== 'install') checks[name] = r.ok ? 'ok' : r.timedOut ? 'timeout' : r.died ? 'killed' : 'failed';
      if (r.died) return done({ ...fail(`killed:${name}`, r.tail), checks });
      if (!r.ok) return done({ ...fail(name === 'install' ? 'install_failed' : `checklist_failed:${name}`, r.tail), checks });
    }
    if (!tests) return done({ scenarios: new Map(), checks }); // a project before its first spec
    const report = join(dir, policy.acceptanceReport);
    const clear = () => {
      try {
        rmSync(report, { recursive: true, force: true }); // a report the commit carries must not be read as this run's
        mkdirSync(dirname(report), { recursive: true }); // usually gitignored, so absent in a fresh checkout; reporters do not create it
      } catch (err) {
        throw Object.assign(err, { unusable: true });
      }
    };
    let r;
    try {
      r = await attempt('acceptance', minutes, clear);
    } catch (err) {
      if (!err.unusable) throw err;
      return { ...fail('acceptance_report_path_unusable', err.message), checks };
    }
    if (r.died) return done({ ...fail('killed:acceptance', r.tail), checks });
    if (r.timedOut) return done({ ...fail('acceptance_timeout', r.tail), checks });
    let scenarios;
    let problem;
    try {
      const file = statSync(report, { throwIfNoEntry: false });
      if (!file) problem = 'acceptance_report_missing';
      else if (!file.isFile()) problem = 'acceptance_report_unreadable:not a file';
      else if (file.size > REPORT_LIMIT) problem = `acceptance_report_unreadable:${file.size} bytes`;
      else scenarios = parseJUnit(readFileSync(report, 'utf8'), new RegExp(policy.assertion));
    } catch (err) {
      problem = `acceptance_report_unreadable:${err.message}`; // cut short, or two scenarios under one name
    }
    if (problem) return { ...fail(problem, r.tail), checks };
    // A red exit with no red scenario: the runner failed outside the tests (an unhandled error, a broken hook).
    if (!r.ok && ![...scenarios.values()].some((s) => s === 'fail' || s === 'error')) return done({ ...fail('acceptance_failed_without_a_failed_scenario', r.tail), checks });
    return done({ scenarios, checks });
  } finally {
    // The cleanup must never replace the verdict: a folder that stays behind is only a warning.
    spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', dir]);
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      console.error(`judge: could not remove ${dir}: ${err.message}`);
    }
    spawnSync('git', ['-C', repo, 'worktree', 'prune']); // also what a judge that was killed left registered
  }
}

/** Required reviewers with no filled `- [x] <name> — <result>` line in `text`. */
function missingReviews(required, text) {
  const filled = (name) => {
    const m = new RegExp(`^\\s*[-*]\\s*\\[[xX]\\]\\s*\`?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\`?\\s+[—–-]\\s+(.+)$`, 'm').exec(text);
    return m && !/^<[^>]*>/.test(m[1].trim());
  };
  return [...required.keys()].filter((name) => !filled(name));
}

/** The verdict for one iteration: { verdict, reasons, ... } (see the header for the rules). */
export async function judge({ kind, base, head, repo = process.cwd(), policy: policyRef = 'origin/main', reviews }) {
  const result = { verdict: 'discard', kind, base, head, reasons: [] };
  const discard = (...reasons) => ({ ...result, reasons: [...result.reasons, ...reasons] });
  try {
    if (!KINDS.includes(kind)) throw new Infra(`--kind: one of ${KINDS.join(', ')}`);
    // The PR gate stops on a pipeline.json it cannot read. Read here as "no reviewers", it would be a quiet keep.
    if (pipelineError) throw new Infra(pipelineError);
    const sha = (ref) => {
      try {
        return git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
      } catch {
        throw new Infra(`no commit ${ref} in ${repo}`);
      }
    };
    [result.base, result.head] = [sha(base), sha(head)];
    let policy;
    try {
      policy = loadPolicy(repo, policyRef);
    } catch (err) {
      throw new Infra(`policy at ${policyRef}: ${err.message}`);
    }
    result.policy = policy.sha;
    const ancestry = spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', result.base, result.head], { encoding: 'utf8' });
    if (ancestry.status === 1) {
      // In a shallow clone "not an ancestor" may only mean that the history between the two was never fetched.
      if (git(repo, ['rev-parse', '--is-shallow-repository']).trim() === 'true') throw new Infra(`${repo} is a shallow clone: fetch the history between the base and the head`);
      return discard('head_does_not_descend_from_base');
    }
    if (ancestry.status !== 0) throw new Infra(`git merge-base: ${ancestry.stderr?.trim() || ancestry.error?.message || 'killed'}`);

    const changed = changes(repo, result.base, result.head);
    const problems = pathProblems(kind, changed, policy);
    if (kind === 'deps') problems.push(...manifestProblems(repo, result.base, result.head, changed));
    if (problems.length) return discard(...problems);

    if (kind === 'prd') return { ...result, verdict: 'keep' };
    if (kind === 'plan') {
      for (const { status, path } of changed) {
        if (status === 'D') continue;
        const prd = /\.claude\/prds\/[\w./-]+\.md/.exec(git(repo, ['show', `${result.head}:${path}`]))?.[0];
        if (!prd || git(repo, ['ls-tree', '--name-only', result.head, '--', prd]).trim() !== prd) return discard(`plan_without_prd:${path}`);
      }
      return { ...result, verdict: 'keep' };
    }

    if (!policy.commands.acceptance) throw new Infra('commands.acceptance is empty in .claude/auto.json');
    const before = await evaluate(repo, result.base, policy, 'base');
    const after = await evaluate(repo, result.head, policy, 'head');
    result.checks = after.checks;
    if (after.failed) return { ...discard(after.failed), detail: after.detail };

    const [was, now] = [before.scenarios, after.scenarios];
    const green = (map) => [...map].filter(([, s]) => s === 'pass').map(([name]) => name);
    result.scenarios = { passed: green(now).length, total: now.size, passedBefore: green(was).length };
    for (const [name, status] of was) {
      if (!now.has(name)) result.reasons.push(`scenario_missing:${name}`);
      else if (now.get(name) === 'skip' && status !== 'skip') result.reasons.push(`scenario_skipped:${name}`);
      else if (status === 'pass' && now.get(name) !== 'pass') result.reasons.push(`regression:${name}`);
    }
    const added = [...now].filter(([name]) => !was.has(name));
    if (kind === 'spec') {
      if (added.length === 0) result.reasons.push('spec_adds_no_scenario');
      // error = it did not get to an assertion (syntax, import, crash); pass and skip are not a red test either.
      for (const [name, status] of added) if (status !== 'fail') result.reasons.push(`spec_scenario_not_red:${name}:${status}`);
    } else if (added.length) {
      // build, deps and simplify cannot touch the acceptance tests: a new scenario is what the runner made of an error.
      result.addedScenarios = added.map(([name]) => name);
      for (const [name, status] of added) if (status !== 'pass') result.reasons.push(`added_scenario_not_green:${name}:${status}`);
    }
    // Only a scenario the base already had counts: a test the slice brought with it proves nothing.
    result.newGreen = green(now).filter((name) => was.has(name) && was.get(name) !== 'pass');
    if (kind === 'build' && result.newGreen.length === 0) result.reasons.push('no_new_green_scenario');

    if (kind === 'build' || kind === 'simplify') {
      // The reviewer map reads paths as text, so git must not quote them.
      const diff = (...args) => git(repo, ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', ...args, result.base, result.head]);
      const code = diff('--numstat', '--no-renames', '-z').split('\0').filter(Boolean).map((row) => row.split('\t')).filter(([, , path]) => isCode(path));
      // A file git takes for binary (a NUL byte, a .gitattributes) has no line count: as code it would slip past the limit.
      result.reasons.push(...code.filter(([added]) => added === '-').map(([, , path]) => `binary_code_file:${path}`));
      const sum = (i) => code.reduce((n, row) => n + (Number(row[i]) || 0), 0);
      result.diffLines = sum(0) + sum(1);
      if (kind === 'build' && result.diffLines > policy.limits.diffLines) result.reasons.push(`diff_too_large:${result.diffLines}>${policy.limits.diffLines}`);
      if (kind === 'simplify' && sum(0) >= sum(1)) result.reasons.push(`code_did_not_shrink:+${sum(0)}-${sum(1)}`);
      const required = requiredReviewers(diff('--name-status'), diff('-U0'));
      const missing = missingReviews(required, reviews ?? git(repo, ['log', '--format=%B', `${result.base}..${result.head}`]));
      result.reviewers = { required: [...required.keys()], missing };
      result.reasons.push(...missing.map((name) => `review_missing:${name}`));
    }
    return result.reasons.length ? result : { ...result, verdict: 'keep' };
  } catch (err) {
    // A crash of the judge itself is not the slice's fault either, and the loop needs a report to go on. The stack
    // goes into the report, so that a bug here does not pass for an outage.
    if (err instanceof Infra) return { ...result, verdict: 'infra_error', reasons: [err.message], detail: err.detail };
    return { ...result, verdict: 'infra_error', reasons: [`the judge crashed: ${err.message}`], detail: err.stack };
  }
}

/** The verdict as the few lines a watchdog reads; the full report goes to --report. The names in it are the slice's. */
function summary(r) {
  const rows = [['verdict', r.verdict], ['kind', r.kind]];
  if (r.scenarios) rows.push(['scenarios', `${r.scenarios.passed}/${r.scenarios.total} green (was ${r.scenarios.passedBefore})`]);
  if (r.checks && Object.keys(r.checks).length) rows.push(['checklist', Object.entries(r.checks).map(([k, v]) => `${k} ${v}`).join(', ')]);
  if (r.diffLines !== undefined) rows.push(['diff_lines', String(r.diffLines)]);
  if (r.reviewers) rows.push(['reviewers', `${r.reviewers.required.length - r.reviewers.missing.length}/${r.reviewers.required.length}`]);
  rows.push(['reasons', r.reasons.join('; ') || '-']);
  return ['---', ...rows.map(([k, v]) => `${`${k}:`.padEnd(12)}${String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ')}`)].join('\n');
}

async function cli(args) {
  const o = options(args);
  for (const name of ['kind', 'base', 'head']) if (!o[name]) throw new Error(`missing --${name}`);
  const result = await judge({ ...o, repo: resolve(o.repo ?? '.'), reviews: o.reviews && readFileSync(o.reviews, 'utf8') });
  if (o.report) writeFileSync(o.report, JSON.stringify(result, null, 2) + '\n');
  console.log(summary(result));
  return { keep: 0, discard: 3, infra_error: 2 }[result.verdict];
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = await cli(process.argv.slice(2));
  } catch (err) {
    console.error(`judge: ${err.message}`);
    process.exitCode = 1;
  }
}
