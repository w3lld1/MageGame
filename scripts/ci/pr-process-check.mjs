// Checks a PR's "Процесс ECC" section (.github/pull_request_template.md)
// against what the PR actually changes, so a skipped ECC step (.claude/pipeline/RULES.md, Lifecycle and
// Workflow) stops the PR instead of relying on the author to remember.
//
// Reviewers are derived from the diff (.claude/pipeline/RULES.md, Lifecycle step 4), never taken from
// the author's own list: each required one must be ticked with its result. The section
// must also link a plan file that exists in the PR's tree, or say "Без плана: <reason>",
// and tick pre-push steps 1-9 with a result each.
//
//   node scripts/ci/pr-process-check.mjs --body-file <f> --base <ref> --head <ref>
//       test.yml (job "Build Server & static checks"): exit 1 with the problems. Every PR
//       is checked, whoever wrote it: a PR from another agent (Codex, #683) once passed CI
//       with no reviewer because the check looked only at Claude-authored PRs.
//   node scripts/ci/pr-process-check.mjs --list --base origin/main --head HEAD
//       Before writing the PR body: prints a ready `- [x] <name> — <итог>` line for each
//       reviewer the diff requires (.claude/pipeline/RULES.md, «PR gate»).
//   node scripts/ci/pr-process-check.mjs --hook
//       Claude Code PreToolUse hook (.claude/settings.json): reads the tool call on
//       stdin. A PR creation (GitHub MCP create_pull_request, `gh pr create`,
//       `gh api .../pulls` with fields) whose section does not match, or whose body it
//       cannot read, exits 2: that blocks the call and shows the problems to Claude.
//       Anything else exits 0. A body built by command substitution is not visible
//       here; CI still checks it. The hook also reads the session log
//       (`transcript_path`) and wants each required reviewer to have run there as an
//       agent of that subagent_type (Skill ponytail-review counts for code-reviewer);
//       CI cannot see the log and checks the section only.
//
// Tests: server/src/__tests__/prProcessCheck.test.ts.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline, pipelineError, sessionUse } from './skill-gate.mjs';

const HEADING = /^##\s+Процесс ECC\s*$/m;
const PLAN_PATH = /(?:\.claude\/plans|docs\/superpowers\/plans)\/[\w./-]+\.md/;
// The template's own placeholders; a result such as `Map<string>` is a real result.
const PLACEHOLDER = /<(имя|итог|результат|причина|почему)(?=[\s;:,>])[^>]*>/;
const PRE_PUSH_STEPS = pipeline.prePushSteps ?? 9;

const CODE = /\.(m|c)?[jt]sx?$/;
const TEST = pipeline.test ?? /(^|\/)__tests__\/|\.(test|spec|integration)\.[cm]?[jt]sx?$/;
// The project's own reviewers (.claude/pipeline.json). `paths`: changed files; `deleted: true` counts deleted and
// renamed-from paths too, since removing a deploy script or a screen changes production as much as editing it.
// `lines`: added or removed lines matching `match` in files matching `files`, for a file only part of which is theirs.
const BY_PATH = pipeline.reviewers ?? [];

/**
 * Reviewers RULES.md's Lifecycle step 4 requires for this diff, as name -> why.
 * `files` is `git diff --name-status` output; `patch` is `git diff -U0` output.
 */
export function requiredReviewers(files, patch) {
  const rows = files
    .split('\n')
    .map((line) => line.split('\t'))
    .filter(([status, path]) => status && path);
  const changed = rows.filter(([status]) => !status.startsWith('D')).map((parts) => parts[parts.length - 1]);
  const need = new Map([['code-reviewer', 'всегда (или /ponytail-review)']]);
  const add = (name, why) => need.has(name) || need.set(name, why);
  for (const path of rows.flatMap((parts) => parts.slice(1))) {
    for (const r of BY_PATH) if (r.deleted && r.paths?.test(path)) add(r.name, path);
  }
  for (const path of changed) {
    for (const r of BY_PATH) if (!r.deleted && r.paths?.test(path)) add(r.name, path);
    if (/\.[jt]sx$/.test(path)) add('react-reviewer', path);
    else if (CODE.test(path)) add('typescript-reviewer', path);
    if (TEST.test(path)) add('pr-test-analyzer', path);
  }
  // Added code lines with a catch: error handling is silent-failure-hunter's job.
  let file = '';
  let header = false;
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) header = true;
    else if (line.startsWith('@@')) header = false;
    else if (header && line.startsWith('--- a/')) file = line.slice(6);
    // A deleted file's `+++` is /dev/null: keep the `--- a/` path.
    else if (header && line.startsWith('+++ ') && line !== '+++ /dev/null') file = line.replace(/^\+\+\+ (b\/)?/, '');
    else if (!header && line.startsWith('+') && CODE.test(file) && /\bcatch\b/.test(line)) {
      add('silent-failure-hunter', `catch в ${file}`);
    }
    if (!header && /^[+-]/.test(line)) {
      for (const r of BY_PATH) if (r.lines?.files.test(file) && r.lines.match.test(line)) add(r.name, `строки в ${file}`);
    }
  }
  return need;
}

/** The "Процесс ECC" section, from its heading line to the next `## ` heading. */
function section(body) {
  const start = HEADING.exec(body);
  if (!start) return null;
  const rest = body.slice(start.index + start[0].length);
  const end = rest.search(/\n##\s/);
  return end === -1 ? rest : rest.slice(0, end);
}

/** Ticked `- [x] <name> ... — <result>` lines, as [first word of the label, result]. */
function ticked(text) {
  return [...text.matchAll(/^\s*[-*]\s*\[[xX]\]\s*(.+)$/gm)].map(([, line]) => {
    const [label, ...result] = line.split(/\s[—–-]\s/);
    const name = label.replace(/[`*]/g, '').trim().split(/\s/)[0].replace(/^\//, '');
    return [name, result.join(' — ').trim()];
  });
}

const filled = (result) => result.length > 0 && !PLACEHOLDER.test(result);

/**
 * Problems with the PR body, in Russian for the owner and the author.
 * `planExists(path)` says whether a linked plan file is in the PR's tree.
 * `ran` is sessionUse() of the session log, when the hook has one: each required
 * reviewer must also have run there.
 */
export function checkBody(body, reviewers, planExists, ran = null) {
  const text = section(body.replace(/\r/g, ''));
  if (text === null) return ['нет раздела «## Процесс ECC» из шаблона .github/pull_request_template.md'];
  const problems = [];
  const plain = text.replace(/<!--[\s\S]*?-->/g, '');
  const lines = plain.split('\n').map((line) => line.replace(/\*\*|__/g, '').trim());
  const plan = lines.find((line) => /^План:/i.test(line));
  const noPlan = lines.find((line) => /^Без плана:/i.test(line));
  const planPath = plan?.match(PLAN_PATH)?.[0];
  if (planPath) {
    if (!planExists(planPath)) problems.push(`план ${planPath} не найден в ветке PR`);
  } else if (!noPlan || noPlan.replace(/^Без плана:/i, '').trim().length < 10 || PLACEHOLDER.test(noPlan)) {
    problems.push('нет ссылки на план (.claude/plans/<имя>.md) и нет строки «Без плана: <причина>»');
  }

  const marks = ticked(plain);
  for (const [name, why] of reviewers) {
    const names = name === 'code-reviewer' ? ['code-reviewer', 'ponytail-review'] : [name];
    const mark = marks.find(([label]) => names.includes(label));
    if (!mark) problems.push(`ревьюер ${name} не отмечен [x] (нужен: ${why})`);
    else if (!filled(mark[1])) problems.push(`у ревьюера ${name} нет результата после «—»`);
    if (ran && !ran.agents.has(name) && !(name === 'code-reviewer' && ran.skills.has('ponytail-review'))) {
      problems.push(`ревьюер ${name} не запускался в этой сессии: запусти агента с subagent_type «${name}» (общий агент «в роли» не считается)`);
    }
  }
  for (let step = 1; step <= PRE_PUSH_STEPS; step++) {
    const mark = marks.find(([label]) => label === `${step}.`);
    if (!mark) problems.push(`шаг ${step} проверок перед пушем не отмечен [x]`);
    else if (!filled(mark[1])) problems.push(`у шага ${step} проверок перед пушем нет результата после «—»`);
  }
  return problems;
}

// maxBuffer: the default 1 MB fails with ENOBUFS on a large diff, e.g. a PR that moves documentation.
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  });

/** Reviewers required by the diff base...head in `cwd`. */
function reviewersFor(base, head, cwd) {
  const diff = (...args) => git(cwd, 'diff', '--no-color', '--no-ext-diff', ...args, `${base}...${head}`);
  return requiredReviewers(diff('--name-status'), diff('-U0'));
}

/** The section's reviewer lines to paste, the reason in a comment the check ignores. */
const reviewerLines = (reviewers) =>
  [...reviewers].map(([name, why]) => `- [x] ${name} — <итог> <!-- нужен: ${why} -->`).join('\n');

/** Problems for a PR body against the diff base...head in `cwd`. */
export function checkPr({ body, base, head, cwd = process.cwd(), ran = null }) {
  const reviewers = reviewersFor(base, head, cwd);
  const planExists = (path) => {
    try {
      git(cwd, 'cat-file', '-e', `${head}:${path}`);
      return true;
    } catch {
      return false;
    }
  };
  return { problems: checkBody(body, reviewers, planExists, ran), reviewers };
}

const report = (problems, reviewers) =>
  `Раздел «Процесс ECC» в описании PR не сходится с диффом (scripts/ci/pr-process-check.mjs):\n` +
  problems.map((p) => `- ${p}`).join('\n') +
  (reviewers && problems.some((p) => /ревьюер/.test(p)) ? `\nРевьюеры, которых требует дифф: запусти каждого и замени <итог> его итогом:\n${reviewerLines(reviewers)}` : '') +
  `\nЧто нужно PR и как запускать ревьюеров в облачной сессии: .claude/pipeline/RULES.md, «PR gate»; шаблон .github/pull_request_template.md.`;

/**
 * `text` with heredoc bodies, quoted strings and backslash escapes blanked out,
 * offsets preserved, so only real shell syntax is left to match.
 */
function blankQuoted(text) {
  const blank = (m) => ' '.repeat(m.length);
  const out = text.replace(/<<-?\s*(['"]?)([^\s'"<>;&|()]+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, blank).split('');
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    let end = -1;
    if (c === '\\') end = i + 1;
    else if (c === "'") end = out.indexOf("'", i + 1);
    else if (c === '"') {
      for (end = i + 1; end < out.length && out[end] !== '"'; end++) if (out[end] === '\\') end++;
    } else continue;
    if (end === -1 || end >= out.length) end = out.length - 1;
    for (let j = i; j <= end; j++) out[j] = ' ';
    i = end;
  }
  return out.join('');
}

/** The shell words of one simple command, with quotes and escapes resolved. */
function shellWords(cmd) {
  const words = [];
  let cur = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (/\s/.test(c)) {
      if (cur !== null) words.push(cur);
      cur = null;
    } else if (c === "'") {
      const end = cmd.indexOf("'", i + 1);
      const stop = end === -1 ? cmd.length : end;
      cur = (cur ?? '') + cmd.slice(i + 1, stop);
      i = stop;
    } else if (c === '"') {
      let j = i + 1;
      let text = '';
      for (; j < cmd.length && cmd[j] !== '"'; j++) {
        if (cmd[j] === '\\' && /["\\$`]/.test(cmd[j + 1] ?? '')) j++;
        text += cmd[j];
      }
      cur = (cur ?? '') + text;
      i = j;
    } else if (c === '\\') {
      if (cmd[i + 1] !== '\n') cur = (cur ?? '') + (cmd[i + 1] ?? '');
      i++;
    } else cur = (cur ?? '') + c;
  }
  if (cur !== null) words.push(cur);
  return words;
}

/**
 * Options and positionals of a gh command's words. `withValue` lists the options
 * that take a value; `--opt=value` works too. Repeated options keep every value.
 */
function options(words, withValue) {
  const opts = new Map();
  const positional = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const eq = /^(--[\w-]+|-[A-Za-z])=([\s\S]*)$/.exec(w);
    const short = /^(-[A-Za-z])(.+)$/.exec(w); // `-XGET`, `-Rowner/repo`
    const [name, value] = eq
      ? [eq[1], eq[2]]
      : short && withValue.includes(short[1])
        ? [short[1], short[2]]
        : withValue.includes(w)
          ? [w, words[++i] ?? '']
          : [w, true];
    if (!w.startsWith('-') || w === '-') positional.push(w);
    else opts.set(name, [...(opts.get(name) ?? []), value]);
  }
  return { opt: (...names) => names.flatMap((n) => opts.get(n) ?? []), positional };
}

const PR_CREATE_VALUES = ['-t', '--title', '-b', '--body', '-F', '--body-file', '-B', '--base', '-H', '--head', '-R', '--repo',
  '-a', '--assignee', '-l', '--label', '-m', '--milestone', '-p', '--project', '-r', '--reviewer', '-T', '--template'];
const API_VALUES = ['-X', '--method', '-f', '--raw-field', '-F', '--field', '-H', '--header', '--input', '-q', '--jq',
  '-t', '--template', '-p', '--preview', '--hostname', '--cache'];

/** A `gh` command at a command position: `gh [-R x] pr create` or `gh api`. */
const GH = /(?:^|[;&|(\n]|\$\()\s*(?:\w+=\S*\s+)*gh\s+((?:(?:-R|--repo)[\s=]\S+\s+)*)(pr\s+create\b|api\b)/g;

/** `owner/repo` of the checkout's origin, lower-cased; null when unknown. */
function originRepo(cwd) {
  try {
    const url = git(cwd, 'remote', 'get-url', 'origin').trim();
    return /[/:]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(url)?.[1].toLowerCase() ?? null;
  } catch {
    return null;
  }
}

/** Whether `repo` (owner/repo) is some other repository than this checkout's origin. */
const otherRepo = (repo, cwd) => {
  const origin = originRepo(cwd);
  return Boolean(repo && origin && repo.toLowerCase() !== origin && !/[{$]/.test(repo));
};

/**
 * Which tool call creates a PR in this repository, and with what body, base,
 * head and directory. Throws when it is a PR creation whose body cannot be read.
 */
function prCreation(call, cwd) {
  const input = call.tool_input ?? {};
  if (/(^|__)create_pull_request$/.test(call.tool_name ?? '')) {
    if (input.owner && input.repo && otherRepo(`${input.owner}/${input.repo}`, cwd)) return null;
    return { body: String(input.body ?? ''), base: input.base || 'main', head: input.head, cwd };
  }
  if (call.tool_name !== 'Bash') return null;
  const raw = String(input.command ?? '');
  // blankQuoted also blanks a backslash-newline, so a continued command stays one segment.
  const masked = blankQuoted(raw);
  for (const m of masked.matchAll(GH)) {
    const start = m.index + m[0].length;
    const stop = masked.slice(start).search(/&&|\|\||[;|\n)]/);
    const cmd = raw.slice(start, stop === -1 ? raw.length : start + stop);
    const isApi = m[2] === 'api';
    const global = options(shellWords(m[1]), ['-R', '--repo']).opt('-R', '--repo')[0];
    const { opt, positional } = options(shellWords(cmd), isApi ? API_VALUES : PR_CREATE_VALUES);
    if (opt('-h', '--help').length) continue;
    const fields = opt('-f', '--raw-field', '-F', '--field').map(String);
    const typedFields = opt('-F', '--field').map(String);
    let repo = opt('-R', '--repo')[0] ?? global;
    if (isApi) {
      const endpoint = /^\/?repos\/([^/]+\/[^/]+)\/pulls$/.exec(positional[0] ?? '');
      // gh sends GET without fields, and refuses --paginate on anything but GET.
      const write = (fields.length || opt('--input').length) && !opt('--paginate').length;
      const method = String(opt('-X', '--method').at(-1) ?? (write ? 'POST' : 'GET'));
      if (!endpoint || method.toUpperCase() !== 'POST') continue;
      repo = endpoint[1];
    }
    // `cd <dir> && gh ...`: the command runs there.
    const before = raw.slice(0, m.index + m[0].search(/gh\s/));
    const target = /(?:^|[;&|\n]\s*)cd\s+((?:"[^"]*"|'[^']*'|\S+))\s*&&\s*$/.exec(before)?.[1];
    const targetDir = target && shellWords(target)[0];
    const dir = targetDir && !/[$~`]/.test(targetDir) ? resolve(cwd, targetDir) : cwd;
    if (otherRepo(repo === true ? undefined : repo, dir)) continue;
    const read = (path) => {
      if (typeof path !== 'string' || !path || /^(-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/.test(path) || /[$~`]/.test(path)) {
        throw new Error(`не могу прочитать файл описания «${path ?? ''}»: передай путь без переменных и без stdin`);
      }
      try {
        return readFileSync(isAbsolute(path) ? path : resolve(dir, path), 'utf8');
      } catch (err) {
        throw new Error(`не могу прочитать файл описания ${path}: ${err.code ?? err.message}`);
      }
    };
    const bodies = [];
    let base;
    let head;
    if (isApi) {
      for (const json of opt('--input')) bodies.push(String(JSON.parse(read(json)).body ?? ''));
      for (const field of fields) {
        const [key, ...rest] = field.split('=');
        const val = rest.join('=');
        if (key === 'base') base = val;
        if (key === 'head') head = val;
        // Only -F/--field reads `@file`; -f/--raw-field sends the text as is.
        if (key === 'body') bodies.push(val.startsWith('@') && typedFields.includes(field) ? read(val.slice(1)) : val);
      }
    } else {
      for (const file of opt('-F', '--body-file')) bodies.push(read(file));
      bodies.push(...opt('-b', '--body').map(String));
      [base, head] = [opt('-B', '--base')[0], opt('-H', '--head')[0]];
    }
    return { body: bodies.join('\n'), base: typeof base === 'string' && base ? base : 'main', head: typeof head === 'string' ? head : undefined, cwd: dir };
  }
  return null;
}

async function hook() {
  let call;
  try {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    call = JSON.parse(text);
  } catch {
    return 0; // not a tool call we can read: never block unrelated work
  }
  try {
    const pr = prCreation(call, call.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
    if (!pr) return 0;
    if (pipelineError) throw new Error(`настройки пайплайна не читаются: ${pipelineError}`);
    // The pushed head branch when it is known locally, else the checkout.
    let head = 'HEAD';
    if (pr.head) {
      try {
        git(pr.cwd, 'rev-parse', '--verify', '--quiet', `origin/${pr.head}`);
        head = `origin/${pr.head}`;
      } catch {
        /* not pushed or not fetched: the checkout is the branch being proposed */
      }
    }
    let problems;
    let reviewers;
    try {
      const ran = call.transcript_path ? sessionUse(call.transcript_path) : null;
      ({ problems, reviewers } = checkPr({ body: pr.body, base: `origin/${pr.base}`, head, cwd: pr.cwd, ran }));
    } catch (err) {
      problems = [`не удалось получить дифф origin/${pr.base}...${head}: ${String(err.message).split('\n')[0]} (сделай git fetch origin ${pr.base})`];
    }
    if (problems.length === 0) return 0;
    process.stderr.write(`${report(problems, reviewers)}\n`);
  } catch (err) {
    process.stderr.write(`${report([err.message])}\n`);
  }
  return 2;
}

function cli(args) {
  if (pipelineError) throw new Error(pipelineError);
  const arg = (name) => {
    const i = args.indexOf(name);
    if (i === -1 || !args[i + 1]) throw new Error(`missing ${name}`);
    return args[i + 1];
  };
  const [base, head] = [arg('--base'), arg('--head')];
  if (args.includes('--list')) {
    console.log(reviewerLines(reviewersFor(base, head, process.cwd())));
    return 0;
  }
  const body = readFileSync(arg('--body-file'), 'utf8');
  const { problems, reviewers } = checkPr({ body, base, head });
  if (problems.length === 0) {
    console.log('Раздел «Процесс ECC» сходится с диффом.');
    return 0;
  }
  const escape = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.log(`::error::${escape(report(problems, reviewers))}`);
  return 1;
}

const self = realpathSync(fileURLToPath(import.meta.url));
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === self) {
  const args = process.argv.slice(2);
  process.exitCode = args.includes('--hook') ? await hook() : cli(args);
}
