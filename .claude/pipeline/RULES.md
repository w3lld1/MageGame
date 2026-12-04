# Pipeline rules

The general rules of the owner's Claude Code pipeline: the lifecycle, review, PRs, publishing and git. The project's
`CLAUDE.md` imports this file and adds what is specific to the project: the owner, the product, the pre-push
checklist and its commands, the project's own rules. Where the two differ, `CLAUDE.md` wins. The paths that need
each stack reviewer, which files count as code and how many pre-push steps there are live in `.claude/pipeline.json`,
which `scripts/ci/skill-gate.mjs` and `scripts/ci/pr-process-check.mjs` read.

## Lifecycle (ECC)

Non-trivial work (3+ steps, a behaviour change, or an architectural decision) follows [ECC](https://github.com/affaan-m/ecc)'s
flow, using the subset vendored into `.claude/`. The full list of vendored agents, skills and commands (ECC,
Ponytail, graphify, Impeccable) and why each was picked is in [.claude/ECC.md](../ECC.md); they load by their own descriptions, so this
section only says how they fit the repo.

1. **Feature:** the owner's idea -> `grill-with-docs` (rounds of questions until every decision is settled and the
   owner confirms the summary; skipped for a tweak already fully specified or on «без разбора») -> `/plan-prd` (new
   product feature, optional) -> `/ecc-plan` or `/feature-dev` -> owner approves the plan
   -> TDD (`tdd-workflow`; its separate RED/GREEN checkpoint commits are optional) -> review -> pre-push checklist
   (`CLAUDE.md`, Workflow) -> PR.
2. **Bug:** `/orch-fix-defect`: failing regression test first, then the fix, then review and the diff against `main`
   (Workflow below). Its "Gate 2" means showing the diff summary before the PR is reported ready, not stopping before
   each commit on a feature branch. Broken build: `/build-fix`.
3. **Coding style:** every coding task follows the `ponytail` skill at level `full`: the smallest change that fully
   solves the task, reusing what the repo already has. Its "one small test" yields to the project's test-layer rules, and
   a `shortcut:` comment does not replace the deferred-work issue the PR needs (Rules, «Fix it in this PR»).
   **Skills are called, not remembered:** a skill's text reaches Claude only through the `Skill` tool. Before the
   first code edit a session calls `ponytail` and a process skill (`tdd-workflow`, `orch-fix-defect` or `build-fix`);
   `scripts/ci/skill-gate.mjs` (a `PreToolUse` hook) blocks the edit otherwise and reminds of the skills at session start.
4. **Review** (a pre-push step): `code-reviewer` or `/ponytail-review` (reads callers beyond the diff), plus the stack
   reviewers for what changed: each entry of `reviewers` in `.claude/pipeline.json` names a reviewer, the paths that need
   it and what it covers (`about`); `.jsx`/`.tsx` -> `react-reviewer`; other `.ts`/`.js` -> `typescript-reviewer`;
   `catch`/fallback logic -> `silent-failure-hunter`; new tests -> `pr-test-analyzer`. Others on request.
   `node scripts/ci/pr-process-check.mjs --list --base origin/main --head HEAD` prints the ones a diff requires.
   `/review-pr` runs a whole PR through several of them; `/ponytail-audit` reviews the whole repo. `/ecc-review` on a
   PR posts its review, approval or request for changes to GitHub (its Phase 7) only when the owner asked for that.
   After fixing the findings, run the `lessons` skill on each high or critical finding and on any finding of a kind the
   repo already met.
5. **Where artifacts go:** PRDs in `.claude/prds/`, plans in `.claude/plans/` (the paths `/plan-prd` and `/ecc-plan`
   write to; save every approved plan there and commit it so later sessions can resume), ADRs in `docs/adr/`. Growth
   artifacts live in `docs/growth/`: `brand-voice.md` (the confirmed voice profile; read it before writing any copy),
   `positioning.md`, `campaigns/<name>.md`, `content/` (drafts, never published automatically) and `growth-log/`. Check every text
   Claude writes for people (copy, posts, emails, release notes) against `.claude/pipeline/ai-tells.md`.
6. **Learning:** a confirmed mistake goes through the `lessons` skill (a test or gate first, then a reviewer checklist line,
   then `.claude/memory/`); a reusable multi-step procedure becomes a project skill via `/learn`, which opens a PR for it.
7. **Precedence:** ECC, Ponytail, graphify and Impeccable are generic, `CLAUDE.md` and this file are specific; where they disagree,
   these files win, and they also win over the memory files. The repo's own conventions win over ECC's examples (its Zod, `ApiResponse`
   wrapper, Repository pattern), and where ECC and Ponytail disagree, Ponytail wins. In ECC's text, `/code-review` means
   `/ecc-review`, `/plan` means `/ecc-plan` and the `security-review` skill is `ecc-security-review`; agents, commands
   and rules it names that `.claude/ECC.md` does not list are not vendored. Never delete or regenerate a lockfile (ECC's
   `build-error-resolver` suggests it) unless the task is about dependencies. ECC's
   "80% coverage" target is not a gate here (the project's test-layer rules decide what is tested and where).
   `verification-loop` here means the pre-push checklist, run in full: ignore the skill's own commands, its
   `tail` truncation and its coverage target. Of the ECC hooks only `config-protection` and a `console.log` check are installed
   (`.claude/hooks/`); the other ECC, Ponytail, graphify and Impeccable hooks and the full ECC plugin are not; do not add them without asking.

## Rules

- **Anything that leaves the repo is published only with the owner's yes.** Posts, scheduled posts, emails, DMs, comments outside this repo, and outreach of any kind (`x-api`, `social-publisher`, `email-ops`, `lead-intelligence`, a browser, or anything else): draft first, show the owner the exact text, account and platform, and send only after the owner approves that specific item in the conversation. Approval of one item never covers the next, a campaign plan is not approval of its posts, and a skill's own "post now" mode does not override this. API keys for these tools live in the Claude environment's secrets, never in the repo or `.env*`.
- **Personal data from `lead-intelligence` stays out of the repo.** The skill may collect public professional data on people (LinkedIn through `LINKEDIN_COOKIE`, Apollo, X) for outreach the owner asked for. Never write that data to any file in the repo (including `docs/growth/`), a commit, an issue, PR text or a comment; keep lead lists outside the repo (the Claude project's shared files or the owner's own tools) and delete them when the campaign ends. Contacting anyone still follows the rule above.
- **A spec file sent to the owner for review comes with an interactive HTML instruction.** The `html-plan-reports` skill builds it and covers all other reading material for the owner too. Whenever the owner gets a spec file to read or approve (a PRD in `.claude/prds/`, a plan in `.claude/plans/`, an ADR in `docs/adr/`, a design doc), also make one self-contained HTML page that walks the owner through the review as an instruction, applying the ASD-STE100 Simplified Technical English rules to Russian text: one instruction per sentence, imperative and active voice, at most 20 words in a procedural sentence and 25 in a descriptive one, one term per concept used the same way every time, no idioms, and each warning placed before the step it is about. The steps are what the owner does (read a part, check a decision, answer an open question, approve); for a plan they also cover its implementation steps. Make it interactive: a contents list, collapsible steps, a checkbox for each step and each open question, and a link from each step to its section of the spec. Publish it as a private Artifact and give the owner its link: a private Artifact is not publishing under the rule above, but sharing it with anyone else or making it public is, and needs the owner's yes. Where the session cannot publish an Artifact, save it next to the spec as `<spec-name>.review.html` (gitignored) and give the owner its path. The spec stays the source of truth: when it changes, update the page.
- **Screenshots and test artifacts** MUST be saved to `screenshots/` directory (gitignored). Never save screenshots to the project root.
- **A manual check against a live service is a missing automated test.** If confirming a change required hitting a real external runtime by hand (a code runner, the database, a third-party API), that check MUST become an automated test in the same PR, at the cheapest layer that can actually prove it: a server-side integration test against the real service when the behaviour has no UI surface, an end-to-end browser spec when the proof needs the browser (an editor, sockets, a second participant). A test-plan row without `AUTO` is a manual case and does NOT count as coverage. If the automated test is deliberately skipped, say so as an explicit "Out of scope" line in the spec, naming the risk being accepted.
- **Constants derived from a third-party runtime's observable behaviour** — line-number offsets, output formats, exit codes — MUST be pinned by a test that exercises the real service, not only by a unit test with a mocked `fetch`. When the vendor updates, the mock stays green and production breaks silently. If such a test cannot run in the fast smoke gate because the runtime is not installed there, put it in the full suite and add the runtime to the CI workflow that runs it in the same PR — a spec that always skips is not coverage.
- **In a cloud session** (Claude Code on the web, Projects) the container is already isolated and the branch is assigned: work on that branch directly and skip the worktree and `feature/` naming rules below. `gh pr …` and `gh issue …` call GraphQL, which cloud sessions block: use `gh api repos/{owner}/{repo}/…` (REST) or the GitHub MCP tools instead, also inside `/review-pr`, `/ecc-review` and `/learn`.
- **Claude Code MUST work in an isolated git worktree** for feature work. Preferred project-local worktree directory: `.worktrees/`. Never modify the main working directory directly.
- **Each Claude Code instance gets its own worktree**. The worktree may persist across session/context resets, and the instance should continue working in the same worktree unless explicitly told otherwise.
- **Branches are managed separately from worktrees**: create a new branch for each new feature (`git checkout -b feature/xxx origin/main`); for follow-up work on an unpushed or unmerged feature, continue on the existing branch.
- **Multiple Claude Code instances may run simultaneously**. Never assume another instance is idle, and never reuse or mutate another instance's worktree unless explicitly instructed.
- **Worktree cleanup is the default end state**: once a branch is merged, closed, or explicitly discarded, remove its worktree. Before removal, verify no uncommitted changes exist — if they do, warn the user instead of deleting.
- **How a merge reaches production is the project's rule (`CLAUDE.md`, «Deploy»).** A project deploys either per merge or in releases. **Per merge:** the deploy workflow skips the deploy for a merged PR labelled `no-deploy` — the change ships with the next deploy or a manual run. Whoever opens a PR sets the label themselves, without asking, when the PR changes nothing that ships to production (docs, tests, stories, CI workflows and CI-only scripts, `.claude/`, plans), and says so in the description; leave it off when the diff touches anything the deploy builds or the server runs, or when the user asks for a deploy. `CLAUDE.md` lists the project's paths on each side. **In releases:** a merge deploys nothing and needs no label; `CLAUDE.md` names when a release runs, how to start one by hand and the label that ships an urgent fix at once. **GitHub Actions minutes are a budget** (GitHub Free, 2000/month): every job that runs steps carries `timeout-minutes`, and a check that takes seconds is a step in an existing job, not a new job — each job bills at least a whole minute.

## Workflow

- **The pre-push checklist in `CLAUDE.md` is MANDATORY** before pushing ANY commit, run in full. No exceptions — not even for one-line fixes or docs-only changes. If any step fails, fix it before pushing. Never push with a known red build. Its code-review step (Lifecycle step 4): dispatch the review yourself as soon as code and tests are written, before reporting completion; never wait to be asked. Must pass before push.

- **The PR description proves the ECC steps** (`.github/pull_request_template.md`, section «Процесс ECC»): a plan
  file in `.claude/plans/` (a choice on a question card is not a plan) or «Без плана: <причина>», each reviewer step 4
  requires ticked with its result, and every pre-push step ticked with its result. `scripts/ci/pr-process-check.mjs` derives
  the required reviewers from the diff, not from the author's list, and checks the section twice: as a Claude Code
  `PreToolUse` hook (`.claude/settings.json`) that blocks the PR creation, and as the «PR process (ECC)» CI
  step, which catches sessions without the hook. The hook also reads the session log and blocks the PR until
  each required reviewer actually ran in this session as its own agent (`subagent_type`), or `/ponytail-review` for
  `code-reviewer`; a general agent told to act as a reviewer does not count, and a review from an earlier session is run again. CI checks every PR, whoever wrote it (another
  agent such as Codex, or a human); after editing the description, re-run the job (it reads the body live) or push.

- **PR gate: what every PR needs to pass «PR process (ECC)».** Do these before opening the PR:
  1. `node scripts/ci/pr-process-check.mjs --list --base origin/main --head HEAD` prints a `- [x] <name> — <итог>` line
     for each reviewer the diff requires (step 4 of Lifecycle), with the reason in an HTML comment the check ignores.
     Paste these lines into the section.
  2. Run each listed reviewer as its own agent, one agent per reviewer, with `subagent_type: <name>`. Exception: where
     the session does not have the repo's agents (the agent list lacks them, or `subagent_type` returns «not found»,
     as in Claude Projects threads, which also run without the repo's hooks), start a general-purpose agent per
     reviewer with the prompt «Read `.claude/agents/<name>.md` and follow it as your instructions; review
     `git diff origin/main...HEAD`», and add «(общий агент по `.claude/agents/<name>.md`)» to its result. Only there
     does a general agent count (CI reads the section only); one agent covering several reviewers, or a review from
     memory, never counts.
  3. Replace each `<итог>` with the reviewer's result after fixing its findings, e.g. «замечаний нет» or «2 находки,
     исправлены».
  4. Tick every pre-push step with a result; a step that does not apply gets «не нужен: <почему>». Give the plan path,
     or «Без плана: <причина>» of at least ten characters.
  5. Check the body before creating the PR: `node scripts/ci/pr-process-check.mjs --body-file <file> --base origin/main
     --head HEAD`. On failure it lists what is missing and the reviewer lines to paste. After editing the body of an open
     PR, the check passes on the next push or re-run.

- **Rebase gate when `origin/main` moves**: before every push run `git fetch origin`. If `origin/main` has advanced —
  someone's PR was merged — `git rebase origin/main` and re-run the pre-push checklist on the rebased tree. A green CI
  run on your PR is **not** evidence after that: GitHub builds the PR merge ref when the run starts and does not re-run
  checks when the base branch moves, so a conflict introduced by the freshly merged PR stays invisible until after merge.
  `CLAUDE.md` names the checks to repeat specifically.
  **Exception: the PR's code did not change** (owner, 2026-11-14). When
  `node scripts/ci/code-unchanged.mjs --base origin/main --old <the PR head whose CI run was green> --new HEAD` exits 0
  (the old head's change replayed onto the new base gives the new head, `*.md` files aside: a rebase with or without
  a conflict in documents, or an edit of documents only), skip the builds, unit tests, lint and E2E: run
  `git diff --check` on the changed files and the fast checks `CLAUDE.md` names for this case, which must cover every
  test that reads an `.md` file (`--keep <dir/>` makes the md files of a directory count as code, for data shipped as
  `.md`). Any other exit code means the full checklist. The owner accepts that the PR's
  code and newly merged `main` code then meet untested until the next full gate (the release, or the merge's deploy).
  A project's CI may reuse the green run on the same rule (`CLAUDE.md` says where).

- **If implementation materially diverges from the approved plan or design**, pause execution and return to planning before continuing.
- **Keep plans executable**: plans should be easy to execute incrementally, easy to resume after context resets, and reflect the actual repository structure, commands, and constraints.
- **Prefer simpler solutions**: during planning (`/plan-prd`, `/ecc-plan`) and coding, prefer the simplest solution that satisfies the requirement (the `ponytail` skill spells out how). Avoid over-engineering.
- **Capture lessons immediately**: After ANY correction from the user or unexpected failure caused by our code or process, run the `lessons` skill: prefer a test, gate or reviewer checklist line; otherwise write the pattern and prevention rule into the topic file it belongs to under `.claude/memory/` (a new topic file also gets a line in the `MEMORY.md` index). Do not wait — write it while the context is fresh. Lessons go there and not only to Claude Code's own auto-memory, which other machines and cloud sessions never see.
- **Fix it in this PR; what the PR defers gets one issue** (owner's rule 2026-10-14: the backlog grew by 62 issues in two weeks, 114 of 134 new ones were review findings and work a PR put off; amended 2026-10-29: deferred work written only in a PR description or comment was lost after the merge). Everything found while working or in review is fixed in the same PR by default: bugs, review findings of any severity, missing tests, small refactors and docs, including neighbouring code in the same area when the same tests check the fix. "It was there before this PR" is not a reason to defer.
  - **Deferred work gets exactly one issue per PR.** Whatever the PR itself puts off ("later", "PR 2", "not in this PR", a next expand/contract step, a leftover over the size limit, something that needs the owner's decision or access Claude does not have) goes into ONE issue for the whole PR, a checklist with one line per item (an item handed to another active session, below, is named in «Отложено» instead). Open it together with the PR and link it under «Отложено» in the PR description. A deferral that lives only in the PR description, a PR comment, a plan, a chat summary, a ledger or a memory file is not tracking. If the PR defers nothing, «Отложено» says «нет» and no issue is opened.
  - **An item is deferred only for a reason:** it needs the owner's decision (product, money, legal, design; label `question`); it is separate large work (its own feature, its own plan, the next expand/contract migration step); it needs access Claude does not have (a server, secrets, a third-party account) or waits for an outside event; or fixing it would push the PR past the size limit below. A fixable finding is never deferred. If another active Claude session already works on that topic, send the item to that session (in a cloud project, a message to its thread) and name the session in «Отложено»; that item needs no issue line.
  - **Minor review findings** (nit, LOW, style): fix them when they are right; when they are not, say so in one line in the PR ("not fixing, because …") and drop them. A minor finding never becomes an issue.
  - **Size limit:** fixes made along the way add at most about 300 lines of non-test code and do not pull in a new subsystem. What goes past that is listed in the PR's one issue, not in an issue per finding.
  - **Filing:** the issue (`gh api` or the GitHub MCP tools in a cloud session) names the PR it came from, and for each item the reason, the exact files and a "done when" criterion. It is filed before the PR is reported as done; the PR description links it under «Отложено».
  - **Closing:** for every issue a PR fully fixes, its description carries `Closes #N` in English (the PR's own deferred-work issue is only linked, never closed by that PR): GitHub does not recognise the Russian «Закрывает #N», and the issue stays open after the merge.
- **Diff behavior against main**: For bug fixes, verify the fix by comparing behavior between your branch and `main`. Do not just check that tests pass — prove the fix works.
