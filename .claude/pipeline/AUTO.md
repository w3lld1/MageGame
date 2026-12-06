# Autonomous loop (auto stack)

The `auto` stack puts an outer loop around the lifecycle of `RULES.md`, after
[karpathy/autoresearch](https://github.com/karpathy/autoresearch): one small change per iteration, a judge no iteration
can edit, keep or discard through git, a journal of every attempt. The project's `CLAUDE.md` imports this file after
`RULES.md`. Inside an iteration of the loop this file wins over `RULES.md` and over the rule files of the other stacks
(`GAMEDEV.md` and the like); in an ordinary feature thread they apply as before. `program.md` at the repo root is the
project's own text for one iteration.

**Built so far: the gated mode.** With `"mode": "auto"` the loop pauses and says so. `deploy` is read and checked,
but there is no release step yet: a finished milestone goes to `main` through an ordinary PR that the owner merges.

## Who does what

| Who | Does | Never does |
|---|---|---|
| `scripts/auto/loop.mjs` | picks the next action, checks every transition, writes the state | starts threads, writes product code |
| The watchdog thread | runs `tick`, does the one action it prints, reports with `record` | picks a slice, gives a verdict, edits the state by hand |
| `scripts/auto/judge.mjs`, run from `main` | `keep`, `discard` or `infra_error` for one iteration | judges whether the feature is worth having |
| A worker thread (with `decisions: loop`, an agent of the watchdog's session) | one slice on `slice/<tag>-<n>`, by `program.md` | pushes to `auto/<tag>`, `main` or the state branch; opens a PR |

A decision made by a script is not remade by a model: when `tick` and your own reading of the situation differ, do what
`tick` prints and say what looks wrong. An action that carries an `ask` field means the owner owes an answer on those
milestones or slices: put the question to him and go on with the action.

## Policy: `.claude/auto.json`

The scripts read it from `main` on the remote only, so the owner changes the loop by merging to `main`, and a slice
cannot change it at all.

- `mode`: `gated` (the owner approves every milestone) or `auto` (not built yet).
- `decisions`: `owner` (default) or `loop`: who makes the reversible decisions inside the loop (below, «Decisions»).
- `deploy`: `manual` or `auto`; it will apply only with `mode: auto`.
- `commands`: `install`, `build`, `unit`, `lint`, `acceptance`. `acceptance` must write a JUnit XML report to
  `acceptanceReport`. The judge compares scenarios by the names in it, so every scenario has a name of its own. Limit
  `acceptance` to `acceptanceDir`, and keep that folder out of `unit`: a red acceptance test would fail the checklist.
  While `acceptance` is empty the loop pauses.
- `assertion`: the pattern that the `<failure>` of a failed assertion matches in the report. The default fits
  node:test, Vitest, Jest, Playwright and pytest; set it for a runner that words a failed assertion in another way.
- `protected`: paths no `build`, `deps` or `simplify` slice may touch; a folder ends in `/`. The seed lists the
  pipeline's own files; add the project's build and test config. `acceptanceDir` is always protected. Paths are
  compared without case.
- `deps`: the package manifest and the lock file, changed only by a `deps` slice.
- `limits`: `diffLines` (lines a `build` slice changes in files that match `codeFile` of `.claude/pipeline.json`,
  tests aside; such a file that git takes for binary is a discard), `discardsBeforeSplit`, `infraRetries`, `simplifyEvery` (a `simplify` slice after that many kept
  `build` slices, 0 for never), `maxIterations` (the loop pauses after that many iterations, 0 for no cap),
  `commandTimeoutMinutes` (above 0). `milestonesPerWeek`, `queueTarget` and `accountReserve` are for the watchdog and
  the autonomous mode.

## Branches

- `main`: the policy, the judge, the approved product.
- `auto/<tag>`: the loop's integration branch. Only `loop.mjs` moves it, on a keep, to the judged commit.
- `slice/<tag>-<n>`: one iteration, cut from the head of `auto/<tag>`.
- `auto-state/<tag>`: `state.json` and `results.tsv`, one commit per event, written only by `loop.mjs record`.

A commit on `auto/<tag>` or `auto-state/<tag>` that the loop did not put there pauses it: the worker pushes to the
same remote, so neither branch is trusted as found. The state branch is checked against the last commit this
watchdog's clone wrote; a new clone takes it as it finds it. On the owner's yes, `record adopt` accepts what is there:
the loop goes on from the new head, and an iteration that was running starts over from it.

This is also how `main` gets into `auto/<tag>`. A new reviewer in `.claude/pipeline.json`, a corrected acceptance
test, a change to a protected file: the owner merges them to `main`, merges `main` into `auto/<tag>`, pushes, and the
watchdog records `adopt`. With `decisions: loop` the watchdog merges `main` in itself, `tick` prints
`{ action: adopt, to }` and the watchdog records `adopt --to <sha>`, which checks the branch again and refuses
anything but that clean merge. No slice can do it: a slice that brings `main` in touches protected paths. After a
milestone's PR is merged, the next milestone starts on a new tag cut from `main`.

## Iteration kinds

| Kind | May change | Kept when |
|---|---|---|
| `prd` | only `.claude/prds/` | the paths fit; the owner's yes on the milestone is a separate step |
| `spec` | only new files under `acceptanceDir` | checklist green; every new scenario fails on an assertion: its `<failure>` in the report matches `assertion`; a crash, a bad import, a file that does not parse, a skip is not a red test |
| `plan` | only `.claude/plans/` | the plan names a PRD file that exists |
| `build` | code and unit tests, nothing protected, no `deps` file | checklist green, at least one scenario that was red at the base is green (a test the slice brings does not count), diff within `diffLines`, a filled line for every required reviewer |
| `deps` | only the files in `deps`; in a `package.json` only its dependency fields, never `scripts` | install and checklist green, the same scenarios green |
| `simplify` | as `build` | checklist green, the same scenarios green, fewer code lines, reviewers as for `build` |

For `spec`, `build`, `deps` and `simplify` the judge runs install, the checklist (`build`, `unit`, `lint`) and the
acceptance tests at the base first, then at the head. A scenario of the base that is missing, skipped or no longer
green at the head is a discard; so is a report that is cut short or names two scenarios alike, a red exit of
`acceptance` with no red scenario in its report (an error outside the tests), and, for `build`, `deps` and `simplify`,
a new scenario that is not green (what a runner reports for such an error). The base is the control: a command that
fails there, or that a signal killed there, is `infra_error`, never counted as a discard. At the head a failed
install, a timeout or a kill is tried once more before it counts as the slice's; a command that cannot start is
`infra_error` on either side, and so is a second SIGKILL at the head (the OOM killer or the host); a command that
crashes twice in a row on another signal is the slice's. A check that passed only on its second try is named under
`checks.retried` in the report. `infra_error` is retried up to `infraRetries` times; then the loop pauses with the iteration as it is, because the next
slice would hit the same wall, and `record resume` has it judged again. The judge is written for POSIX (the loop runs in a Linux cloud environment): on
Windows a process a command leaves behind is not killed, and a killed command reads as a failed one.

Two discards of a slice: the loop asks for it to be split into smaller slices. A discard of one of those pieces blocks
it and the owner decides; with `decisions: loop` the piece is split once more, and only a discarded piece of a piece is
blocked. A discarded `simplify` slice is just skipped.

## What the judge does not stop

The judge runs the slice's code with the watchdog's rights, and acceptance tests import the product's code. Code
written to deceive the check can do it: write the report itself, patch the test runner while it runs. The path rules,
the run at the base and the strict reading of the report stop a worker that cuts corners. A worker that attacks the
check is stopped by the reviewers each `build` slice must have and by the owner's review of the milestone's PR. Two
gaps a careless worker can also fall into: a `build` slice may delete or weaken unit tests (the judge compares only
the acceptance scenarios), and a test that throws an error whose text matches `assertion` passes for a red one. An error outside the tests
also stays hidden while any scenario is red. A scenario's name must not come from product data: a `build` slice that
adds data would add a scenario, and a new scenario that is not green discards it. The
reviewers look for both. A worker that runs as an agent of the watchdog's session shares its container and
can reach the watchdog's clone (its grafts, config and merge drivers, so also the check of a clean merge of `main`):
the same two checks stop it. So keep
secrets out of the loop's environment: until the judge runs in a sandbox, they are within a slice's reach.

## A milestone in the gated mode

1. `prd` slice: the milestone and its acceptance scenarios land in `.claude/prds/`. It needs no approval to start.
2. With `decisions: loop` this step is skipped. Otherwise, once the `prd` slice is kept the loop prints `ask`: the watchdog gives the owner the milestone as a page with a
   form (`html-plan-reports`). The yes is `record approve`. A `prd` slice kept later takes the approval back from
   every milestone that still has work: it may have changed any file under `.claude/prds/`.
3. `spec` slice, then `plan` slice. The plan of a slice does not wait for the owner: the milestone's yes covers it.
4. `build` slices, one per task of the plan, added to the queue by the watchdog in the plan's order.
5. All scenarios of the milestone green: a PR from `auto/<tag>` to `main` by `RULES.md`. Only the owner merges. The
   next milestone starts on a new tag.

## Decisions: `owner` or `loop`

Every question the loop stops on costs hours: the owner reads it later. With `"decisions": "loop"` the loop decides
whatever can be undone by a later slice or a revert on `main`, and stops only for what cannot:

| Point | `owner` | `loop` |
|---|---|---|
| A milestone's slices | wait for `record approve` | start at once; `approve` is not needed |
| A product choice the PRD leaves open (a rule, a limit, a library, a layout) | the worker answers `blocked:` | the worker takes the simplest default that fits `product.md` and the GDD, writes it under «Decisions of the loop» in the PRD (a `prd` slice) or in its commit message, and goes on |
| A discarded piece of a split slice | blocked for the owner | split once more; a piece of a piece is blocked |
| `main` merged into `auto/<tag>` | pause until `record adopt` | `tick` prints `adopt` (with `abandons: <n>` when an iteration was running: it starts over) when the branch head is a clean merge of the loop's head with a commit on `main`'s first-parent line, or a fast-forward to one; the watchdog records `adopt --to <sha>`. Any other foreign commit still pauses. Needs git 2.38+ (`merge-tree --write-tree`); a git error pauses with its text |
| The next milestone | waits for the owner's entry in `product.md` | the watchdog queues the next milestone `product.md` names, even as one line; the `prd` slice fills it in with defaults |

With `loop` the worker still answers `blocked:` only for what stays the owner's below: money, secrets and access,
publishing or sending anything outside the repo, legal questions, deleting data that is not in git, and a choice that
`product.md` explicitly reserves for the owner. The owner changes a default later the way he changes anything:
an entry in `product.md`, and the loop's next `prd` slice follows it.

## What stays the owner's

- Approving a milestone (with `decisions: owner`), merging to `main`, changing `.claude/auto.json`, `program.md` and `product.md`.
- A question the PRD does not answer (with `decisions: loop`, only one about money, secrets, access, publishing,
  law or data outside git): the worker answers `blocked: <question>`, the slice waits, the loop takes another one. The owner's answer goes back with `record unblock --note`, and the next worker gets it with the slice.
- Accepting a commit the loop did not make (`record adopt`; with `decisions: loop` a clean merge of `main` is the
  loop's), and going on after the judge could not run
  (`record resume`).
- Everything `RULES.md` keeps for the owner in any mode: publishing, outreach, money, secrets, personal data.

## Inside a slice

`RULES.md` applies with these differences: the branch is the one the loop assigned, there is no PR and no worktree
choice, the plan needs no confirmation, and the reviewers' result lines go into the last commit message instead of a
PR body. What is found along the way is fixed in the slice while it fits `diffLines`; otherwise it is named in the
answer and becomes its own slice. A `note` in the brief is what the last try of this slice ended with, the judge's
reasons or the owner's answer: start from it.
