#!/usr/bin/env node
// The autonomous loop as code: it decides the next step and is the only writer of the loop's state
// (.claude/pipeline/AUTO.md). The watchdog thread is its hands: it runs `tick`, does the one action it prints
// (starts a worker, runs the judge), reports with `record`, and never picks a slice or edits the state itself.
//
//   node scripts/auto/loop.mjs init   --tag <tag>
//   node scripts/auto/loop.mjs tick   --tag <tag>                 prints one JSON action, changes nothing
//   node scripts/auto/loop.mjs record <event> --tag <tag> [--name value]...   prints the next action
//   node scripts/auto/loop.mjs status --tag <tag>
//   every command: [--repo <dir>] [--remote origin] [--policy main]
//
// Actions: start (send a worker the slice; `note` is what the last try of it ended with), wait (the worker is
// running), judge (run judge.mjs on base..head), advance (a keep was recorded but the branch push did not finish:
// `record advance`), split (cut a slice that was discarded twice into smaller ones), adopt (main was merged into
// auto/<tag> cleanly: `record adopt`), ask (the owner must approve a
// milestone or decide on a blocked slice), idle, pause (with the reason). Any other action carries an `ask` field
// too while the owner owes an answer, so the question reaches him while the loop goes on with what it can.
// Events: add --id --kind --milestone [--before <id>] | approve --milestone | started --n | submitted --head |
// verdict --report | park --note [--n] (the iteration stops: a question for the owner, a missing package, a slice too
// large) | advance | split --id --into a,b (a slice discarded twice, or a parked one) | unblock --id [--note] |
// drop --id | pause --reason | resume | adopt (the owner accepts what someone else pushed to the loop's branches;
// `adopt --to <sha>` is the loop's own, after the action `adopt`, and accepts only a clean merge of main).
// A milestone's slices wait for `approve`, except its `prd` slice, which writes the milestone the owner then reads;
// a kept `prd` slice takes the approval back: a changed milestone needs a new yes.
// With `decisions: loop` in the policy no milestone waits for `approve`, a discarded piece is split once more, and a
// clean merge of main into auto/<tag> prints `adopt` instead of a pause.
//
// Branches on the remote: auto/<tag> is the integration branch, moved only here, on a keep, to the judged commit;
// slice/<tag>-<n> is one iteration's branch; auto-state/<tag> holds state.json and results.tsv, one commit per
// event. Every write is a push that fails when the branch moved meanwhile, so two watchdogs cannot both advance
// it, and `tick` after a crash prints the same action again. A commit on either branch that this loop did not put
// there pauses it until `adopt`. The policy comes from the remote's main only.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KINDS, git, loadPolicy, options } from './policy.mjs';

const JOURNAL = 'n\tkind\tid\tverdict\tbase\thead\tgreen\tnote\n';
const IDENT = { GIT_AUTHOR_NAME: 'auto-loop', GIT_AUTHOR_EMAIL: 'auto-loop@localhost', GIT_COMMITTER_NAME: 'auto-loop', GIT_COMMITTER_EMAIL: 'auto-loop@localhost' };
/** A slice that still has work in it. */
const open = (i) => ['pending', 'blocked', 'needs_split'].includes(i.status);
/** With `decisions: loop` no milestone waits for the owner's yes. */
const isApproved = (state, policy) => (i) => policy.decisions === 'loop' || state.milestones[i.milestone] === 'approved';

/** The next action for this state: a pure function, so `tick` is safe to repeat. `trunk` is auto/<tag> on the remote. */
export function next(state, policy, trunk, mainMerge = false) {
  const action = step(state, policy, trunk, mainMerge);
  const approved = isApproved(state, policy);
  // A milestone goes to the owner once its text exists: not while a `prd` slice of it is still to be kept.
  const drafted = new Set(state.queue.filter((i) => i.kind === 'prd' && open(i)).map((i) => i.milestone));
  const blocked = state.queue.filter((i) => i.status === 'blocked').map((i) => i.id);
  const waiting = state.queue.filter((i) => i.status === 'pending' && i.kind !== 'prd' && !approved(i) && !drafted.has(i.milestone));
  const unapproved = [...new Set(waiting.map((i) => i.milestone))];
  if (!blocked.length && !unapproved.length) return action;
  return action.action === 'idle' ? { action: 'ask', blocked, unapproved } : action.action === 'pause' ? action : { ...action, ask: { blocked, unapproved } };
}

function step(state, policy, trunk, mainMerge) {
  const pause = (reason) => ({ action: 'pause', reason });
  if (policy.mode !== 'gated') return pause(`mode «${policy.mode}» is not built yet: this loop runs gated only`);
  if (!policy.commands.acceptance) return pause('commands.acceptance is empty in .claude/auto.json on main: the judge has nothing to run');
  if (state.paused) return pause(state.paused);
  const a = state.active;
  const moved = pause(`auto/${state.tag} is at ${trunk}, the loop left it at ${state.head}: someone else moved it. On the owner's yes, \`record adopt\` takes the new head`);
  if (a?.status === 'kept') return trunk === state.head || trunk === a.head ? { action: 'advance', n: a.n, id: a.id, to: a.head } : moved;
  // Main is the owner's already: with `decisions: loop` its clean merge into the branch needs no second yes.
  // A running iteration is abandoned by it and starts again from the new head (`record adopt`).
  if (trunk !== state.head) return mainMerge && policy.decisions === 'loop' ? { action: 'adopt', to: trunk, ...(a && { abandons: a.n }) } : moved;
  if (a) return { action: a.status === 'started' ? 'wait' : 'judge', n: a.n, id: a.id, kind: a.kind, branch: a.branch, base: a.base, ...(a.head && { head: a.head }) };
  const cap = policy.limits.maxIterations;
  if (cap > 0 && state.next > cap) return pause(`limits.maxIterations: ${cap} iterations are used up`);
  const split = state.queue.find((i) => i.status === 'needs_split');
  if (split) return { action: 'split', id: split.id, kind: split.kind, milestone: split.milestone };
  const approved = isApproved(state, policy);
  const item = state.queue.find((i) => i.status === 'pending' && (i.kind === 'prd' || approved(i)));
  if (item) return { action: 'start', n: state.next, id: item.id, kind: item.kind, milestone: item.milestone, branch: `slice/${state.tag}-${state.next}`, base: state.head, ...(item.note && { note: item.note }) };
  return { action: 'idle' };
}

/** `state` after `event`, with the journal rows it adds. Throws on an event the state does not allow. */
export function apply(state, policy, event, o, trunk) {
  const s = structuredClone(state);
  const rows = [];
  const item = (id) => s.queue.find((i) => i.id === id) ?? fail(`no slice «${id}» in the queue`);
  const need = (...names) => names.forEach((name) => o[name] ?? fail(`${event}: missing --${name}`));
  const row = (verdict, report) => rows.push([s.active.n, s.active.kind, s.active.id, verdict, s.active.base, s.active.head, report?.scenarios ? `${report.scenarios.passed}/${report.scenarios.total}` : '',
    (report?.reasons ?? []).join('; ').replace(/[\u0000-\u001f\u007f]+/g, ' ')].join('\t'));
  const queue = (entry, front) => {
    // `__proto__` is no key of a plain object: such a milestone could never be approved.
    for (const name of [entry.id, entry.milestone]) if (!/^[\w.-]+$/.test(name) || name === '__proto__') fail(`«${name}»: letters, digits, dot, dash, underscore`);
    if (s.queue.some((i) => i.id === entry.id)) fail(`slice «${entry.id}» is already in the queue`);
    if (!KINDS.includes(entry.kind)) fail(`kind: one of ${KINDS.join(', ')}`);
    if (!Object.hasOwn(s.milestones, entry.milestone)) s.milestones[entry.milestone] = 'proposed';
    const full = { status: 'pending', discards: 0, ...entry };
    return front === undefined ? s.queue.push(full) : s.queue.splice(front, 0, full);
  };
  const finish = () => { // the branch is at the kept commit: close the iteration
    const done = item(s.active.id);
    done.status = 'done';
    row('keep', s.active.report);
    s.head = s.active.head;
    // A prd slice may change any file under .claude/prds/, so every milestone that still has work needs a new yes.
    if (s.active.kind === 'prd') for (const i of [done, ...s.queue.filter(open)]) s.milestones[i.milestone] = 'proposed';
    if (s.active.kind === 'build') s.builds += 1;
    const due = s.active.kind === 'build' && policy.limits.simplifyEvery > 0 && s.builds % policy.limits.simplifyEvery === 0;
    if (due) queue({ id: `simplify-${s.active.n}`, kind: 'simplify', milestone: done.milestone }, 0);
    s.active = null;
  };

  if (event === 'add') {
    need('id', 'kind', 'milestone');
    queue({ id: o.id, kind: o.kind, milestone: o.milestone }, o.before === undefined ? undefined : s.queue.indexOf(item(o.before)));
  } else if (event === 'approve') {
    need('milestone');
    if (!Object.hasOwn(s.milestones, o.milestone)) fail(`no milestone «${o.milestone}»: add its slices first`);
    s.milestones[o.milestone] = 'approved';
  } else if (event === 'started') {
    need('n');
    if (s.active?.n === Number(o.n) && s.active.status === 'started') return { state: s, rows }; // said twice
    const want = next(s, policy, trunk);
    if (want.action !== 'start' || want.n !== Number(o.n)) fail(`cannot start iteration ${o.n}: the next action is ${JSON.stringify(want)}`);
    s.active = { n: want.n, id: want.id, kind: want.kind, branch: want.branch, base: want.base, status: 'started', infra: 0 };
    s.next += 1;
  } else if (event === 'submitted') {
    need('head');
    if (s.active?.status === 'submitted' && s.active.head === o.head) return { state: s, rows };
    if (s.active?.status !== 'started') fail('no running iteration to submit');
    Object.assign(s.active, { status: 'submitted', head: o.head });
  } else if (event === 'verdict') {
    need('report');
    const a = s.active;
    if (a?.status !== 'submitted') fail('no submitted iteration to judge');
    const r = o.report;
    if (r.kind !== a.kind || r.base !== a.base || r.head !== a.head) fail(`the report is for ${r.kind} ${r.base}..${r.head}, the iteration is ${a.kind} ${a.base}..${a.head}`);
    if (!Array.isArray(r.reasons)) fail('the report has no list of reasons: it is not the judge\'s');
    // main moved between the judge and this record: the verdict belongs to the old rules.
    if (r.verdict !== 'infra_error' && r.policy !== policy.sha) fail(`the report was made under the policy at ${r.policy}, main is at ${policy.sha}: judge again`);
    if (r.verdict === 'keep') {
      if (r.reasons.length) fail('a keep with reasons is not a verdict of the judge');
      Object.assign(a, { status: 'kept', report: { scenarios: r.scenarios, reasons: [] } });
    } else if (r.verdict === 'discard') {
      const it = item(a.id);
      it.discards += 1;
      it.note = r.reasons.join('; ');
      // A slice gets discardsBeforeSplit tries; its pieces get one each. A piece is blocked for the owner, or with
      // `decisions: loop` cut once more and only a piece of a piece is blocked.
      const depth = (i) => (i.parent ? 1 + depth(item(i.parent)) : 0);
      const cuts = policy.decisions === 'loop' ? 2 : 1;
      if (a.kind === 'simplify') it.status = 'skipped';
      else if (it.discards >= (it.parent ? 1 : policy.limits.discardsBeforeSplit)) it.status = depth(it) < cuts ? 'needs_split' : 'blocked';
      row('discard', r);
      s.active = null;
    } else if (r.verdict === 'infra_error') {
      a.infra += 1;
      row('infra_error', r);
      // What stops the judge again and again is not this slice's and would stop the next one too: the loop waits
      // with the iteration as it is, and `resume` has it judged again.
      if (a.infra > policy.limits.infraRetries) s.paused = `the judge could not run ${a.infra} times on «${a.id}»: ${r.reasons.join('; ')}`;
    } else fail(`unknown verdict «${r.verdict}»`);
  } else if (event === 'park') {
    need('note');
    if (!['started', 'submitted'].includes(s.active?.status)) fail('no running iteration to park');
    // A worker of an iteration that an adopt abandoned must not park the one that replaced it.
    if (o.n !== undefined && s.active.n !== Number(o.n)) fail(`iteration ${o.n} is not running: ${s.active.n} is`);
    Object.assign(item(s.active.id), { status: 'blocked', parked: true, note: o.note });
    row('parked', { reasons: [o.note] });
    s.active = null;
  } else if (event === 'advance') {
    if (s.active?.status !== 'kept') fail('no kept iteration to advance');
    finish();
  } else if (event === 'split') {
    need('id', 'into');
    const parent = item(o.id);
    if (parent.status !== 'needs_split' && !parent.parked) fail(`slice «${o.id}» does not wait for a split`);
    Object.assign(parent, { status: 'split', parked: false }); // `parked` goes whenever a slice stops waiting for the owner
    const at = s.queue.indexOf(parent) + 1;
    o.into.split(',').forEach((id, i) => queue({ id: id.trim(), kind: parent.kind, milestone: parent.milestone, parent: parent.id }, at + i));
  } else if (event === 'unblock' || event === 'drop') {
    need('id');
    const it = item(o.id);
    if (it.status !== 'blocked') fail(`slice «${o.id}» is not blocked`);
    // --note is the owner's answer: the next worker gets it with the slice.
    Object.assign(it, { parked: false }, event === 'drop' ? { status: 'dropped' } : { status: 'pending', discards: 0, ...(o.note && { note: o.note }) });
  } else if (event === 'pause') {
    need('reason');
    s.paused = o.reason;
  } else if (event === 'resume') {
    s.paused = null;
    if (s.active) s.active.infra = 0;
  } else if (event === 'adopt') {
    // The owner accepts auto/<tag> as it stands on the remote: he merged main into it, or fixed something by hand.
    const a = s.active;
    if (!trunk) fail(`no branch auto/${s.tag} on the remote`);
    if (trunk === s.head || (a?.status === 'kept' && trunk === a.head)) fail(`auto/${s.tag} is where the loop left it: nothing to adopt`);
    if (a) row('abandoned', { reasons: [`auto/${s.tag} moved to ${trunk}`] }); // its slice stays in the queue and starts again from the new head
    s.active = null;
    s.head = trunk;
  } else fail(`unknown event «${event}»`);
  return { state: s, rows };
}

function fail(message) {
  throw new Error(message);
}

/** The loop of one tag in one repository: its refs on the remote, its state, its writes. */
function connect({ repo = '.', remote = 'origin', policy: main = 'main', tag }) {
  if (!/^[\w.-]+$/.test(tag ?? '')) fail('--tag: letters, digits, dot, dash, underscore');
  repo = resolve(repo);
  const refs = { main: `refs/heads/${main}`, trunk: `refs/heads/auto/${tag}`, state: `refs/heads/auto-state/${tag}` };
  const seen = `refs/auto-loop/${tag}`; // in this clone only: the state commit it last wrote or accepted
  /** Heads of our branches on the remote, fetched: { main, trunk, state } with undefined for a missing one. */
  const fetch = (...extra) => {
    const wanted = [...Object.values(refs), ...extra];
    const heads = Object.fromEntries(git(repo, ['ls-remote', remote, ...wanted]).trim().split('\n').filter(Boolean).map((l) => l.split('\t').reverse()));
    const have = wanted.filter((ref) => heads[ref]);
    if (have.length) git(repo, ['fetch', '--quiet', '--no-tags', remote, ...have.map((ref) => `+${ref}:${ref.replace('refs/heads/', `refs/remotes/${remote}/`)}`)]);
    return { main: heads[refs.main], trunk: heads[refs.trunk], state: heads[refs.state], heads };
  };
  const policy = (at) => loadPolicy(repo, at ?? fail(`no branch ${main} on ${remote}`));
  const read = (at) => ({ state: JSON.parse(git(repo, ['show', `${at}:state.json`])), journal: git(repo, ['show', `${at}:results.tsv`]) });
  const accept = (commit) => git(repo, ['update-ref', seen, commit]);
  /**
   * Why the state at `commit` is not to be trusted, or null. The worker pushes to the same remote, so a state
   * commit this clone did not write is treated like a foreign commit on auto/<tag>. A new clone has nothing to
   * compare with and takes the branch as it finds it.
   */
  const stranger = (commit) => {
    // Only a mark that is not there means a new clone: a malformed one or a git that failed must not trust the state.
    const r = spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', seen], { encoding: 'utf8' });
    if (r.status === 1 && !r.error && !(r.stderr ?? '').trim()) {
      accept(commit);
      return null;
    }
    if (r.status !== 0) return `cannot read ${seen}: ${(r.stderr ?? '').trim() || r.error?.message || 'git was killed'}. Fix or delete it in this clone, then run tick again`;
    const last = r.stdout.trim();
    return last === commit ? null : `auto-state/${tag} is at ${commit}, this clone left it at ${last}: someone else wrote the loop's state. On the owner's yes, \`record adopt\` accepts it`;
  };
  /** One commit on auto-state/<tag>; the push fails when the branch is no longer at `parent`. */
  const write = (parent, state, journal, message) => {
    const blob = (text) => git(repo, ['hash-object', '-w', '--stdin'], { input: text }).trim();
    const tree = git(repo, ['mktree'], { input: `100644 blob ${blob(JSON.stringify(state, null, 2) + '\n')}\tstate.json\n100644 blob ${blob(journal)}\tresults.tsv\n` }).trim();
    const commit = git(repo, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message], { env: IDENT }).trim();
    try {
      git(repo, ['push', '--quiet', remote, `${commit}:${refs.state}`]);
    } catch (err) {
      fail(`could not write the state; if the branch moved, another watchdog is running: run tick again\n${err.message}`);
    }
    accept(commit);
    return commit;
  };
  const advance = (to, from) => git(repo, ['push', '--quiet', `--force-with-lease=${refs.trunk}:${from}`, remote, `${to}:${refs.trunk}`]);
  return { repo, remote, tag, refs, fetch, policy, read, write, advance, accept, stranger };
}

/**
 * True when `trunk` holds nothing but main: a merge of `head` with a commit on main's first-parent line whose tree is
 * exactly what git merges, or a fast-forward from `head` to such a commit. False when it holds anything else; a git
 * that fails for another reason (needs 2.38+ for `merge-tree --write-tree`) throws, and the caller pauses with it.
 */
function mainMerge(repo, head, trunk, main) {
  const env = { GIT_NO_REPLACE_OBJECTS: '1' }; // a replace ref in this clone must not make a commit look like main's
  const run = (args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, ...env } });
  const yes = (args) => {
    const r = run(args);
    if (r.status === 0 || r.status === 1) return r.status === 0;
    throw new Error(`could not check whether auto/<tag> is a merge of main: git ${args[0]}: ${(r.stderr ?? '').trim() || r.error?.message || 'killed'}`);
  };
  const line = new Set(git(repo, ['rev-list', '--first-parent', main], { env }).split('\n'));
  if (line.has(trunk) && yes(['merge-base', '--is-ancestor', head, trunk])) return true;
  const [, first, second, extra] = git(repo, ['rev-list', '--parents', '-n', '1', trunk], { env }).trim().split(' ');
  if (first !== head || !second || extra || !line.has(second)) return false;
  const merged = run(['merge-tree', '--write-tree', first, second]);
  if (merged.status === 1) return false; // a conflict: whatever resolved it is not main's
  if (merged.status !== 0) throw new Error(`could not check whether auto/<tag> is a merge of main: git merge-tree: ${(merged.stderr ?? '').trim() || merged.error?.message || 'killed'}`);
  return merged.stdout.split('\n')[0] === git(repo, ['rev-parse', `${trunk}^{tree}`], { env }).trim();
}

/** `mainMerge` for this loop's state, only where it matters: `decisions: loop` and a branch that moved. */
const mergedMain = (loop, state, policy, at) => policy.decisions === 'loop' && !state.paused && state.active?.status !== 'kept' && !!at.trunk && at.trunk !== state.head && mainMerge(loop.repo, state.head, at.trunk, at.main);

/** The next action, for `tick` and after `record`: a merge that cannot be checked pauses the loop with git's error. */
function nextAction(loop, state, policy, at) {
  let merged;
  try {
    merged = mergedMain(loop, state, policy, at);
  } catch (err) {
    return { action: 'pause', reason: err.message };
  }
  return next(state, policy, at.trunk, merged);
}

function init(o) {
  const loop = connect(o);
  const at = loop.fetch();
  if (at.state) fail(`loop «${loop.tag}» already exists`);
  loop.policy(at.main); // a broken policy stops the loop before it starts
  if (!at.trunk) git(loop.repo, ['push', '--quiet', loop.remote, `${at.main}:${loop.refs.trunk}`]);
  const state = { version: 1, tag: loop.tag, head: at.trunk ?? at.main, next: 1, builds: 0, active: null, milestones: {}, queue: [], paused: null };
  loop.write(null, state, JOURNAL, `init ${loop.tag}`);
  return { action: 'idle' };
}

function tick(o) {
  const loop = connect(o);
  const at = loop.fetch();
  if (!at.state) fail(`no loop «${loop.tag}»: run init first`);
  const foreign = loop.stranger(at.state);
  if (foreign) return { action: 'pause', reason: foreign };
  let policy;
  try {
    policy = loop.policy(at.main);
  } catch (err) {
    return { action: 'pause', reason: `policy: ${err.message}` };
  }
  const state = loop.read(at.state).state;
  const action = nextAction(loop, state, policy, at);
  if (action.action === 'judge') loop.fetch(`refs/heads/${action.branch}`); // the judged commit, when another clone recorded `submitted`
  return action;
}

function record(event, o) {
  const loop = connect(o);
  if (o.report) o.report = JSON.parse(readFileSync(o.report, 'utf8'));
  let at = loop.fetch();
  if (!at.state) fail(`no loop «${loop.tag}»: run init first`);
  // The owner's bare `adopt` also accepts a foreign state commit. The loop's own `adopt --to <sha>` (decisions: loop)
  // trusts nothing: the state must be this clone's, and the branch still the clean merge of main that tick saw.
  const owner = event === 'adopt' && o.to === undefined;
  const foreign = owner ? null : loop.stranger(at.state);
  if (foreign) fail(foreign);
  if (owner) loop.accept(at.state);
  const policy = loop.policy(at.main);
  let { state, journal } = loop.read(at.state);
  if (event === 'adopt' && !owner) {
    if (policy.decisions !== 'loop') fail('adopt --to: only with decisions «loop»; otherwise the owner adopts with a bare `record adopt`');
    if (at.trunk !== o.to) fail(`auto/${loop.tag} is at ${at.trunk}, not at ${o.to}: run tick again`);
    // Only what tick prints now: not past a pause or a kept iteration, and only a clean merge of main. Said twice is done.
    const want = nextAction(loop, state, policy, at);
    if (o.to !== state.head && (want.action !== 'adopt' || want.to !== o.to)) fail(`adopt --to ${o.to}: the next action is ${JSON.stringify(want)}`);
  }
  if (event === 'submitted' && state.active) {
    const branch = `refs/heads/${state.active.branch}`;
    const head = loop.fetch(branch).heads[branch] ?? fail(`no branch ${state.active.branch} on ${loop.remote}`);
    if (head !== o.head) fail(`${state.active.branch} is at ${head}, not at ${o.head}`);
  }
  const save = (after, message) => {
    journal += after.rows.map((r) => `${r}\n`).join('');
    at = { ...at, state: loop.write(at.state, after.state, journal, message) };
    state = after.state;
  };
  const kept = () => state.active?.status === 'kept';
  if (event === 'adopt') {
    // Accepting a foreign state commit is done above; the branch is adopted only when it is not where the loop left it.
    if (at.trunk !== state.head && !(kept() && at.trunk === state.active.head)) save(apply(state, policy, event, o, at.trunk), `adopt ${at.trunk}`);
  } else if (event !== 'advance') save(apply(state, policy, event, o, at.trunk), `${event} ${o.id ?? o.milestone ?? state.active?.id ?? ''}`.trim());
  else if (!kept()) fail('no kept iteration to advance');
  // A keep is three writes: the state says "kept", the branch moves, the state says "done". A crash between them
  // leaves `tick` printing `advance`, which finishes from wherever it stopped.
  if (kept()) {
    if (at.trunk === state.head) {
      loop.fetch(`refs/heads/${state.active.branch}`); // the kept commit, when this clone is not the one that submitted it
      loop.advance(state.active.head, state.head);
    }
    else if (at.trunk !== state.active.head) fail(`auto/${loop.tag} is at ${at.trunk}: neither the old head nor the kept commit`);
    at = { ...at, trunk: state.active.head };
    save(apply(state, policy, 'advance', o, at.trunk), `keep ${state.active.id}`);
  }
  return nextAction(loop, state, policy, at);
}

function status(o) {
  const loop = connect(o);
  const at = loop.fetch();
  if (!at.state) fail(`no loop «${loop.tag}»: run init first`);
  const { state, journal } = loop.read(at.state);
  const count = (st) => state.queue.filter((i) => i.status === st).length;
  return [
    `loop ${state.tag}: auto/${state.tag} at ${state.head.slice(0, 7)}${at.trunk === state.head ? '' : ` (remote is at ${at.trunk?.slice(0, 7)})`}${state.paused ? `, paused: ${state.paused}` : ''}`,
    `active: ${state.active ? `#${state.active.n} ${state.active.kind} ${state.active.id} (${state.active.status})` : 'none'}`,
    `queue: ${['pending', 'done', 'needs_split', 'blocked'].map((st) => `${count(st)} ${st}`).join(', ')}`,
    ...journal.trim().split('\n').slice(1).slice(-5),
  ].join('\n');
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const [command, ...rest] = process.argv.slice(2);
    const event = command === 'record' && !rest[0]?.startsWith('--') ? rest.shift() : undefined;
    const o = options(rest);
    const run = { init, tick, status, record: () => record(event ?? fail('record: which event?'), o) }[command] ?? (() => fail('usage: loop.mjs init|tick|record <event>|status --tag <tag>'));
    const out = run(o);
    console.log(typeof out === 'string' ? out : JSON.stringify(out));
  } catch (err) {
    console.error(`loop: ${err.message}`);
    process.exitCode = 1;
  }
}
