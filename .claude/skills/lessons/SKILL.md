---
name: lessons
description: Turn a confirmed mistake into a prevention so it does not happen again - a test or CI gate first, then a reviewer checklist line, then a memory lesson. Use after PR review findings of high severity or a repeated kind, after a red CI caused by code, after the owner corrects Claude, and from the weekly audit. Not for nits.
---

# Lessons: stop the same mistake next time

A lesson only counts when something will catch the mistake next time. Text that nobody reads at the right moment is
the weakest kind of lesson, so climb the layers below and stop at the first one that works.

## When
- **PR review:** after fixing review findings, for each finding of high or critical severity, and for any finding
  whose kind this repo already met (search `.claude/memory/`, reviewer checklists and closed issues for it).
- **An unexpected failure caused by our code or process**: red CI from the code, a broken deploy, a step the process
  missed. Not a flaky test, a runner or network hiccup, or a tool error outside the repo.
- **The owner corrects Claude** or rejects a result.
- **Weekly audit:** every confirmed critical or high finding and every rule that fired in two places or two weeks.
Skip nits, style and one-off typos: a lesson per small finding makes every PR more expensive and buries the useful
ones.

## Steps
1. **Origin.** Name the commit and PR that introduced the mistake (`git log -S <snippet>`, `git blame`), and the gate
   that should have caught it: which test layer, which reviewer, which CI step, which rule. "No gate covers this" is
   a valid answer.
2. **Pick the layer**, the first that can catch this mistake mechanically:
   1. a test, a lint rule or a CI check that fails on the mistake (a test that pins a whole class beats one case);
   2. a line in the checklist of the reviewer that missed it (`.claude/agents/<name>.md`), phrased as a check. A
      reviewer listed under `files` in `.claude/pipeline-lock.json` belongs to the pipeline kit: put the line there
      (an edit in the project fails `install.mjs --check` and the next install overwrites it); a check only this
      project needs goes to a seeded project agent, or to `CLAUDE.md` through the owner;
   3. a lesson in the topic file under `.claude/memory/` (rule, **Why**, **How to apply**, date), only when 1 and 2
      cannot express it (process, an owner's preference, a third-party quirk).
3. **Ship it with the fix.** The prevention goes into the PR that fixes the mistake. Where the fix is already merged,
   it goes into the next PR of the same thread. A lesson that fits any project (a kit agent, `RULES.md`, a kit skill)
   goes to the pipeline kit repo instead, with a note in the PR.
4. **Rules are the owner's.** A new or changed rule in `CLAUDE.md` or `RULES.md` is proposed as a question to the owner,
   never written on its own.
5. **Check it worked.** When the same kind of mistake comes back after its lesson landed, the lesson failed: say so
   and move it one layer up (memory -> reviewer -> gate).

## Output
One line per lesson in the PR description section «Починено по ходу» (or the audit report's «Уроки» block):
`<mistake> — <origin PR> — <gate that missed it> — <prevention added, where>`.
