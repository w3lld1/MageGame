// Shared by judge.mjs and loop.mjs: git, and the project's policy (.claude/auto.json).
// The policy is always read from a trusted ref (origin/main by default), never from a branch an iteration wrote,
// so a slice cannot switch the mode, widen its own limits or unlock a protected path (.claude/pipeline/AUTO.md).
import { spawnSync } from 'node:child_process';

/** The iteration kinds the judge knows. research, critic and revert come with the autonomous mode. */
export const KINDS = ['prd', 'spec', 'plan', 'build', 'deps', 'simplify'];

/** git in `cwd`: its stdout on exit 0, otherwise an Error carrying stderr. */
export function git(cwd, args, { input, env } = {}) {
  const r = spawnSync('git', args, { cwd, input, encoding: 'utf8', maxBuffer: 1 << 30, env: env ? { ...process.env, ...env } : process.env });
  if (r.error || r.status === null) throw new Error(`git ${args[0]}: ${r.error?.message ?? 'killed'}`);
  if (r.status !== 0) throw new Error(r.stderr.trim() || `git ${args.join(' ')} failed`);
  return r.stdout;
}

/** `--name value` pairs of a command line as an object; a flag without a value is an error. */
export function options(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!args[i].startsWith('--') || args[i + 1] === undefined) throw new Error(`expected --name value, got «${args.slice(i, i + 2).join(' ')}»`);
    out[args[i].slice(2)] = args[i + 1];
  }
  return out;
}

const DEFAULTS = {
  mode: 'gated',
  decisions: 'owner',
  deploy: 'manual',
  commands: { install: '', build: '', unit: '', lint: '', acceptance: '' },
  acceptanceDir: 'tests/acceptance/',
  acceptanceReport: 'reports/acceptance.xml',
  assertion: 'AssertionError|ERR_ASSERTION|\\bexpect\\(',
  postDeployCheck: '',
  limits: { diffLines: 300, discardsBeforeSplit: 2, infraRetries: 3, simplifyEvery: 10, maxIterations: 0, commandTimeoutMinutes: 20, milestonesPerWeek: 3, queueTarget: 3, accountReserve: 0.2 },
  protected: [],
  deps: [],
};

/**
 * The policy from the text of .claude/auto.json, with the defaults for what it leaves out. Like the loader of
 * .claude/pipeline.json, it refuses what it does not know: a typo must stop the loop, not quietly drop a rule.
 */
export function parsePolicy(text) {
  const config = JSON.parse(text);
  const object = (value, at) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${at}: an object in braces`);
    return value;
  };
  const only = (obj, keys, at) => {
    const extra = Object.keys(obj).find((key) => !keys.includes(key));
    if (extra) throw new Error(`${at}unknown key «${extra}» (known: ${keys.join(', ')})`);
  };
  only(object(config, 'the policy'), ['$comment', ...Object.keys(DEFAULTS)], '');
  const policy = {
    ...DEFAULTS,
    ...config,
    commands: { ...DEFAULTS.commands, ...(config.commands === undefined ? {} : object(config.commands, 'commands')) },
    limits: { ...DEFAULTS.limits, ...(config.limits === undefined ? {} : object(config.limits, 'limits')) },
  };
  delete policy.$comment;
  only(policy.commands, Object.keys(DEFAULTS.commands), 'commands: ');
  only(policy.limits, Object.keys(DEFAULTS.limits), 'limits: ');
  if (!['gated', 'auto'].includes(policy.mode)) throw new Error('mode: gated or auto');
  if (!['owner', 'loop'].includes(policy.decisions)) throw new Error('decisions: owner or loop');
  if (!['manual', 'auto'].includes(policy.deploy)) throw new Error('deploy: manual or auto');
  for (const [name, cmd] of [...Object.entries(policy.commands), ['postDeployCheck', policy.postDeployCheck]]) {
    if (typeof cmd !== 'string') throw new Error(`${name}: a command line or an empty string`);
  }
  for (const [name, n] of Object.entries(policy.limits)) {
    if (typeof n !== 'number' || !(n >= 0)) throw new Error(`limits.${name}: a number from 0`);
  }
  if (!(policy.limits.commandTimeoutMinutes > 0)) throw new Error('limits.commandTimeoutMinutes: above 0, a command without a time limit can hang the loop');
  try {
    if (typeof policy.assertion !== 'string' || !policy.assertion) throw new Error('a pattern, not empty');
    new RegExp(policy.assertion);
  } catch (err) {
    throw new Error(`assertion: ${err.message}`);
  }
  const inRepo = (at, path) => {
    if (typeof path !== 'string' || !path || path.startsWith('/') || path.split('/').includes('..')) throw new Error(`${at}: a path inside the repo, got «${path}»`);
  };
  for (const key of ['protected', 'deps']) {
    if (!Array.isArray(policy[key])) throw new Error(`${key}: a list of paths`);
    policy[key].forEach((path, i) => inRepo(`${key}[${i}]`, path));
  }
  inRepo('acceptanceDir', policy.acceptanceDir);
  inRepo('acceptanceReport', policy.acceptanceReport);
  if (!policy.acceptanceDir.endsWith('/')) throw new Error('acceptanceDir: a folder, ending in /');
  return policy;
}

/** The policy at `ref` of the repo in `cwd`, with `sha`: the commit it was read from. */
export function loadPolicy(cwd, ref) {
  const sha = git(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]).trim();
  const policy = parsePolicy(git(cwd, ['show', `${sha}:.claude/auto.json`]));
  // `scripts/auto` without the slash names one file, so as a folder it would protect nothing under it.
  const files = [...policy.protected, ...policy.deps].filter((path) => !path.endsWith('/'));
  const folder = files.length ? git(cwd, ['ls-tree', '-d', '--name-only', '-z', sha, '--', ...files]).split('\0').find(Boolean) : '';
  if (folder) throw new Error(`«${folder}» is a folder: end it with /`);
  return { ...policy, sha };
}

// Compared without case and Unicode form: on a Mac or Windows checkout `Tools/x` and `tools/x` are one file.
const fold = (path) => path.normalize('NFC').toLowerCase();

/** True when two repo paths name the same file on any file system. */
export const samePath = (a, b) => fold(a) === fold(b);

/** True when `path` is locked for build iterations: a `protected` entry (a folder ends in /) or the acceptance tests. */
export function isProtected(policy, path) {
  const p = fold(path);
  return [...policy.protected, policy.acceptanceDir].map(fold).some((entry) => (entry.endsWith('/') ? p.startsWith(entry) : p === entry));
}
