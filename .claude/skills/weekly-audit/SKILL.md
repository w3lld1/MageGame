---
name: weekly-audit
description: Weekly global audit of the whole product (code, security, privacy law, infra, reliability, DB, performance, tests and CI, product metrics, UX and a11y, SEO, i18n, docs, costs). Collects facts with scripts, fans out to one agent per area group, verifies findings with an adversarial agent, turns them into lessons and gates, compares with last week, starts fix threads for critical and high, files one weekly issue for the rest and publishes an HTML report. Use for the weekly audit routine, "global audit", /weekly-audit.
---

# Weekly global audit

The engine is generic. Everything project-specific (areas, reviewers, pages, metric queries, collectors, neighbouring
routines, schedule, state folder) lives in the project's `.claude/audit.json`. Read it first; this file never
names a project path.

## Principles
- **One home per signal.** `audit.json` → `neighbours` lists the routines that already watch something. Read their
  state files and last results; never repeat their checks. The audit adds the week-over-week view and the areas
  nobody watches.
- **Cheap first.** Phase 1 collects facts with commands and APIs. Agents judge facts and read code; they do not
  gather what a command can print.
- **Evidence or nothing.** Every finding carries evidence (`file:line`, command output, a metric query, a URL) and
  `kind: fact | guess`. No evidence: drop it.
- **Diff + rotation.** Every week each group checks what changed since `state.lastCommit` and its metric trends. The
  next one or two groups in `state.rotation` also get a deep pass over their whole area, so the product is read in
  depth once per rotation cycle at a fixed cost.
- **Quiet when clean.** A group with no change and no signal reports one line: clean.
- **Read-only on production.** Passive GETs and read-only metric queries only. No load, no writes, no rollbacks.
- **The audit never pushes code.** Fixes go to fix threads or the weekly issue (phase 4).

## Phase 0. Scope (main session)
1. `git fetch origin <default branch>`; work on a fresh checkout of it, then run `audit.json` → `setup` (dependency
   installs and tools the collectors need).
2. Read `<stateDir>/state.json` (create it on the first run): `lastRun`, `lastCommit`, `rotation`, `known`
   (fingerprint → `{status, firstSeen, lastSeen, thread}`), `suppressed` (fingerprint → `{until, reason}`), `scores`
   (group → list of weekly colours), `artifact` (report url).
3. The week's diff: changed paths since `lastCommit` (first run: the whole repo), PRs merged since `lastRun`, deploy
   and rollback runs.
4. Read each neighbour's `state` file and its last result since `lastRun`.
5. Pick deep groups: the next `audit.json` → `rotation` entries, plus any group whose paths changed by more than 30%.
   First run: every group is deep.

## Phase 1. Facts (one worker on the cheap model)
Run `audit.json` → `collectors` (commands per group) and the `metrics` queries for this week and the previous one.
Write `facts/<group>.json` in the scratchpad: raw numbers, short command output, failures of a collector as
`{"collector": ..., "error": ...}` (a missing source is reported, never guessed). Also always:
- **Routines alive:** list the scheduled tasks; each enabled one has a successful last run inside its period and a
  fresh state file; a disabled one that another routine still reads is a finding.
- **Rules without a check:** for each rule in the project's `CLAUDE.md` that names a check (a test, a gate, a hook),
  confirm the check exists.

## Phase 2. Judge (fan-out)
One general-purpose agent per group in `audit.json` → `groups` (diff-only groups on the cheap model, deep groups on
the strong one). Each agent reads `.claude/agents/<name>.md` for every reviewer its group lists and applies them,
plus the group's `checks`. Its input: `facts/<group>.json`, the changed paths of its area, the `known` and
`suppressed` fingerprints of its group. Its output is JSON only:

```json
{"group": "...", "colour": "green|yellow|red", "summary": "one line",
 "findings": [{"fingerprint": "...", "title": "...", "severity": "critical|high|medium|low",
   "kind": "fact|guess", "evidence": ["..."], "where": "file:line | url | query",
   "impact": "...", "fix": {"size": "S|M|L", "sketch": "..."}}]}
```

`fingerprint` = `<group>/<rule>/<stable location>` (path without line number, metric name, URL), so the same problem
keeps its id from week to week. Split a group into shards by path when its input exceeds about 150 changed files or
40k tokens of facts. Stay under `audit.json` → `agentCap` for the whole run, verifiers included (phase 3 uses at most one per group);
over budget, drop deep passes first, never verification.

## Phase 3. Verify
One adversarial verifier (strong model) per group that has critical or high findings or any `guess`. It gets those
findings and the code or data, not the reviewer's reasoning, and answers `confirmed | refuted | unsure` for each
with evidence. Refuted: drop. Unsure: keep as `guess`. Then dedupe against open issues, open PRs and `known`, and mark each finding `new`,
`open` (with weeks open) or `fixed` (in `known`, no longer reproduced). Suppressed fingerprints stay silent until
their date.

## Phase 4. Act
- **critical and high, `fact` or `confirmed` only:** at once, one message to the coordinator per group with such findings, asking for one fix
  thread per group with that list (finding, evidence, files, done-when). The fix thread opens a small PR per the
  project's rules and lets it auto-merge when the project's auto-merge gates pass (a project without
  auto-merge yet: the PR waits for the owner's merge as usual). A group already being fixed by an
  open thread gets the new items in that thread instead. A production incident also goes to the production
  watchdog's thread.
- **A critical or high `guess`** never goes to a fix thread (its PR may auto-merge): it goes to the answer form, or
  to the weekly issue marked «нужна проверка».
- **medium and low:** one issue per week, titled per `audit.json` → `issueTitle`, with labels from `issueLabels`:
  a checklist with one line per finding (title, evidence, files, done-when). Findings still open from last week's
  issue move to the new one, and the old issue is closed with a link to it.
- **Needs the owner's decision** (product, money, legal, design, access): a question in the report's answer form,
  whatever the severity.
- Record the thread or issue for each fingerprint in `known`.

## Phase 5. Lessons (stop the same mistake next time)
Run the `lessons` skill for every confirmed critical or high finding and for every rule that produced findings at two
or more locations or in two or more weeks. Its prevention ships with the finding's fix thread or weekly issue. Record
`lesson` (what was added, where) in `known`; a fingerprint rule that comes back after its lesson landed is a failed
lesson: report it, and the `lessons` skill moves it one layer up.
The report gets a «Уроки» block: escaped mistakes of the week by the gate that missed them, lessons added, failed
lessons.

## Phase 6. Report
- An HTML page per the `html-plan-reports` skill, in the project's language: «what I need from you» first, a
  scorecard (colour per group, arrow against last week), top 5, new / fixed / still open, one collapsed block per
  group, the routines check, then the answer form. Publish it as a new version of `state.artifact`, after reading
  and merging any live answers.
- One message in the routine's thread: 3 to 5 lines with the link. All green and nothing new: one line.
- Write `state.json`: `lastRun`, `lastCommit`, `rotation`, `known`, `scores`, `artifact`.
