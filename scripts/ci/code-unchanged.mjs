// Did a PR's code change between two of its heads? (.claude/pipeline/RULES.md, Rebase gate)
//
//   node scripts/ci/code-unchanged.mjs --base <ref> --old <sha> --new <sha> [--keep <dir/>]...
//
// Replays the old head's change onto the new head's merge-base with the base (git merge-tree) and compares the result
// with the new head. Exit 0 when they are the same tree, `*.md` files aside; 1 when they differ, or a non-md file
// conflicts in the replay; 2 on any error. Anything but 0 means: run the checks. --keep names a directory (from the
// repo root, ending in /) whose md files still count as code: checks read them, e.g. data shipped as .md.
// Needs git 2.40 or newer (merge-tree --merge-base). Trees, not patches: any difference in content, mode or submodule
// commit counts, whatever the diff config says. A clean replay that equals the new head is the same code even where
// main changed lines next to the PR's (the risk RULES.md accepts).
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const top = () => execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();

/** True when `old`'s change, replayed onto `new`'s merge-base with `base`, gives `new`'s tree outside docs. */
export function sameCode({ base, old, new: now, keep = [] }) {
  const cwd = top();
  const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 30 });
  const ok = (r) => {
    if (r.error || r.status === null) throw new Error(`git ${r.error?.message ?? 'killed'}`);
    return r;
  };
  const rev = (...args) => {
    const r = ok(git(...args));
    if (r.status !== 0) throw new Error(r.stderr.trim() || `git ${args[0]} failed`);
    return r.stdout.trim();
  };
  for (const sha of [base, old, now]) {
    if (ok(git('rev-parse', '--verify', '--quiet', `${sha}^{commit}`)).status !== 0) throw new Error(`no commit ${sha}`);
  }
  const oldBase = rev('merge-base', base, old);
  const newBase = rev('merge-base', base, now);
  const replay = ok(git('merge-tree', '-z', '--write-tree', '--name-only', '--no-messages', `--merge-base=${oldBase}`, newBase, old));
  if (replay.status !== 0 && replay.status !== 1) throw new Error(replay.stderr.trim() || 'git merge-tree failed (needs git 2.40 or newer)');
  // -z: the tree, then the conflicted paths unquoted (a Cyrillic file name stays a name), up to an empty field.
  const [tree, ...rest] = replay.stdout.split('\0');
  const conflicted = rest.slice(0, rest.indexOf('') === -1 ? rest.length : rest.indexOf(''));
  const docs = (path) => path.endsWith('.md') && !keep.some((dir) => path.startsWith(dir));
  if (conflicted.some((path) => !docs(path))) return false;
  const differs = (...spec) => {
    const r = ok(git('diff', '--quiet', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', tree, now, '--', ...spec));
    if (r.status > 1) throw new Error(r.stderr.trim() || 'git diff failed');
    return r.status === 1;
  };
  if (differs(':(top)', ':(top,exclude)*.md')) return false;
  return keep.length === 0 || !differs(...keep.map((dir) => `:(top,literal)${dir}`));
}

export function main(argv) {
  const args = { keep: [] };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (!['--base', '--old', '--new', '--keep'].includes(flag) || !value) throw new Error(`bad argument: ${flag}`);
    if (flag === '--keep' && !value.endsWith('/')) throw new Error(`--keep takes a directory ending in /: ${value}`);
    if (flag === '--keep') args.keep.push(value);
    else args[flag.slice(2)] = value;
  }
  if (!args.base || !args.old || !args.new) throw new Error('usage: --base <ref> --old <sha> --new <sha> [--keep <dir/>]...');
  const same = sameCode(args);
  console.log(same ? `same code as ${args.old}: the checks may be reused` : `the code changed since ${args.old}: run the checks`);
  return same ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`code-unchanged: ${err.message.split('\n')[0]} — run the checks`);
    process.exitCode = 2;
  }
}
