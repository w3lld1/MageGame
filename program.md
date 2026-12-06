# program.md: one iteration of the autonomous loop

The watchdog sends you one slice: its id, kind, branch and base commit. You run ONE iteration and stop. State lives in
files and branches, not in your memory. The rules are `.claude/pipeline/AUTO.md`; this file is the project's own tuning
of them. The owner edits it when the loop works badly; an iteration never does.

## Steps

1. `git fetch origin`, then `git checkout -b <branch> <base>`: the branch and the base commit from your brief, nothing else.
2. Read what the slice needs: its milestone in `.claude/prds/`, its plan in `.claude/plans/`, the lessons in
   `.claude/memory/`. A note in your brief is how the last try of this slice ended, the judge's reasons or the owner's
   answer: do not repeat that try.
3. Do the work of your kind, and only that:
   - `prd`: write or change the milestone in `.claude/prds/<name>.prd.md`, with its acceptance scenarios. The
     milestone comes from `product.md`: take its text as the owner's; where it leaves a choice, follow «Stop instead of guessing» below. Give every
     scenario a name that will not change: the tests and the judge find it by that name.
   - `spec`: turn the milestone's scenarios into acceptance tests in new files under `tests/acceptance/`. Each test
     carries its scenario's name, which no other test has, runs, and fails on its assertion: not on an import, a
     syntax error or a timeout. The project's checklist (build, unit, lint) must still pass with the new files.
     Name the files `tests/acceptance/<name>.test.ts`: Vitest collects no other name. `tsc` checks these files too, so
     load a module that does not exist yet through a variable, `const mod = await import(/* @vite-ignore */ path).catch((e) => (console.error(e), null))`,
     and assert `expect(mod).not.toBeNull()` before you use it: the test is then red on an assertion, not on an import.
     Name scenarios by hand, never from product data (a list of spells, arenas): a scenario that a later `build`
     slice adds by adding data is a discard.
   - `plan`: Skill `ponytail`, then `/ecc-plan` for the milestone. Write only `.claude/plans/<name>.plan.md`; it names
     the PRD file. Do not wait for approval and do not edit the PRD: the milestone is approved (or needs no approval with `decisions: loop`), the loop
     tracks its status.
   - `build`: Skill `ponytail` (full) and Skill `tdd-workflow`. Implement one task of the plan with its unit tests.
     Aim at one more green acceptance scenario: one that the base already has and that is red there. A test you add
     in this slice does not count.
   - `deps`: change only the package manifest and the lock file.
   - `simplify`: make the code smaller without changing what it does.
4. `build` and `simplify`: run `node scripts/ci/pr-process-check.mjs --list --base <base> --head HEAD`, run each
   reviewer it prints as its own agent, fix what they find, and put the `- [x] <name> — <result>` lines into the
   message of your last commit. The judge reads them there.
5. Run the project's checks from `CLAUDE.md` before you push.
6. Commit in English, push the branch, and answer with one line: `done: <full sha of the branch head>`.

## Stop instead of guessing

- The PRD does not answer something the slice needs (a domain rule, a role, a product choice). With
  `"decisions": "owner"` in `.claude/auto.json` on `main`: answer `blocked: <the question>` and stop. With
  `"decisions": "loop"`: take the simplest default that fits `product.md` and the GDD, write it with one line of why
  under «Decisions of the loop» in the PRD (a `prd` slice) or in your commit message, and go on. Answer `blocked:`
  only for money, secrets, access, publishing or sending outside the repo, law, deleting data that is not in git, or a
  choice `product.md` reserves for the owner.
- The slice needs a new package: answer `blocked: needs deps <package>`. A `deps` slice adds it.
- The slice does not fit the diff limit of `.claude/auto.json`: answer `blocked: too large, split as <a>, <b>`.

## Never

- Edit a protected path of `.claude/auto.json`, the acceptance tests in a `build` slice, or this file.
- Push to `auto/<tag>`, `main` or `auto-state/<tag>`, open a PR, merge.
- Ask whether to continue. One iteration, one answer.

A lesson from a failure goes to `.claude/memory/` in a `build` or `simplify` slice; in the other kinds put it into your
answer, since they may change only their own folder.
