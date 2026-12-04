# ECC subset (vendored)

A hand-picked subset of [ECC](https://github.com/affaan-m/ecc) (MIT, see `ECC-LICENSE`),
copied verbatim from `main` at commit `4eb71d92a39cab44ad40ac9d8a6a5ccb4029d6c2` (2026-10-09; `package.json` says
2.2.3, the commit is 340 commits after the `v2.2.3` tag), except the renames and adaptations marked below.
It is committed here so cloud sessions get it too: they only see what is in the repo,
not plugins installed on a developer's machine. ECC is this repo's working lifecycle
(see "Lifecycle (ECC)" in `.claude/pipeline/RULES.md`, imported by `CLAUDE.md`); Superpowers is switched off.

**Precedence:** `CLAUDE.md` wins over anything below. ECC is generic advice; where it
disagrees with this repo (expand/contract migrations, test layers and `@smoke` policy,
the 80% coverage target, the pre-push checklist) follow `CLAUDE.md`.

## Included

| Kind | Items |
|------|-------|
| Workflow | commands `plan-prd`, `ecc-plan` (ECC's `plan`, renamed so it does not clash with the built-in `/plan`), `feature-dev`, `review-pr`, `update-docs`, `ecc-review` (ECC's `code-review`, renamed so it does not shadow the built-in `/code-review`); agents `planner`, `code-explorer`, `code-architect`, `tdd-guide`, `code-reviewer`, `comment-analyzer`, `type-design-analyzer`, `code-simplifier`, `doc-updater`; skills `tdd-workflow`, `verification-loop`, `architecture-decision-records` |
| Bug fixing | command `build-fix`; skills `orch-fix-defect` (invoked as `/orch-fix-defect`; ECC's same-named wrapper command is dropped), `orch-pipeline` (its shared engine; sibling `orch-*` operations and `architect`/`gan-*` it mentions are not vendored), `click-path-audit` |
| Stack reviewers | agents `typescript-reviewer`, `react-reviewer`, `database-reviewer`, `security-reviewer`, `silent-failure-hunter`, `build-error-resolver`, `pr-test-analyzer` |
| Stack skills | `prisma-patterns`, `postgres-patterns`, `redis-patterns`, `database-migrations`, `backend-patterns`, `api-design`, `ecc-security-review` (ECC's `security-review`, renamed with its `name:` so it does not shadow the built-in `/security-review`), `docker-patterns`, `react-patterns`, `react-testing`, `react-performance`, `vite-patterns`, `e2e-testing`, `accessibility`, `frontend-patterns`, `design-system`, `make-interfaces-feel-better`, `error-handling` |
| Ops | skills `deployment-patterns`, `canary-watch` (post-deploy checks), `dashboard-builder` (Grafana); agent `performance-optimizer` (from ECC commit `76aaa77df6adc5b889e689007bf99b9a4f74af34`, 2026-10-15, keeps ECC's `model: sonnet`; the morning review of the nightly load run calls it when a run is red or slower, see the load-testing section of `ARCHITECTURE.md`) |
| Own (not ECC) | agent `infra-reviewer`: the step 4 reviewer for compose, Dockerfiles, nginx, monitoring, workflows and shell scripts, written for this repo's single VPS, `deploy.sh` and CI runner; ECC has no infrastructure reviewer; agent `product-surface-reviewer`: the step 4 reviewer for the client app and the task-bank data, checking that the home feature table and FAQ, Skobik's tours, /pricing, the landings and README still match what ships (ECC has none; added after features shipped without their home row or with stale landing text); agent `seo-reviewer`: the step 4 reviewer for what search engines read (indexable routes, head tags, canonical and hreflang across code-share.ru and code-share.online, the prerender, JSON-LD, sitemap, robots, internal links, honest comparisons); ECC's `seo-specialist` stays for site audits (added 2026-10-24 at the owner's request); agent `design-reviewer`: the step 4 reviewer for the client's components, pages and styles, running the vendored `impeccable` skill's critique, audit and detector with `DESIGN_SYSTEM.md` winning (ECC has none); skill `html-plan-reports` (learned 2026-10-16): every plan, spec or report for the owner as an interactive HTML Artifact in Karpathy's style, with the answer-form kit in its `answer-form/` folder; skill `lessons` (2026-11-01, owner's request): turns a confirmed mistake into a test or gate first, then a reviewer checklist line, then a memory lesson (Lifecycle steps 4 and 6); skill `weekly-audit` (2026-11-01, owner's request): the weekly global audit across all areas, configured per project in `.claude/audit.json` |
| Product & growth | agents `marketing-agent`, `seo-specialist`; skills `seo`, `marketing-campaign` (ECC's same-named wrapper command is dropped), `content-engine`, `article-writing`, `brand-voice`, `crosspost`, `market-research`, `competitive-platform-analysis`, `benchmark-methodology`, `competitive-report-structure`, `product-lens`, `product-capability`, `brand-discovery`, `growth-log`, `ui-demo`, `frontend-slides`, `investor-materials`, `investor-outreach`, `remotion-video-creation` |
| Adapted | command `learn`: ECC's `/learn` rewritten to save the skill into this repo's `.claude/skills/` and open a PR, instead of `~/.claude/skills/`; the reviewers of pre-push step 8 (`code-reviewer`, `typescript-reviewer`, `react-reviewer`, `database-reviewer`, `security-reviewer`, `silent-failure-hunter`, `pr-test-analyzer`) say `model: inherit` instead of ECC's `model: sonnet`, so the mandatory review runs on the session's model (issue #440); the other agents keep ECC's pins |
| Publishing & outreach | skills `x-api`, `social-publisher` (SocialClaw), `email-ops`, `lead-intelligence`; they need API keys in the environment's secrets, and every post or send needs the owner's explicit approval, and the personal data `lead-intelligence` collects stays out of the repo (the publishing and personal-data rules in `CLAUDE.md`) |
| Rules (`rules/`) | `typescript/{coding-style,patterns,security,testing}` (path-scoped to `.ts/.tsx/.js/.jsx`), `react/*` (path-scoped to `.tsx/.jsx` and component/hook folders) |

Picked for this stack (Express + Socket.IO + Prisma/Postgres + Redis, React + Vite +
Vitest + Playwright, Docker Compose) and for growing the product, not just coding it.

Vendored text still names things that are not here: `rules/common/*`, agents `e2e-runner`, `architect`,
`refactor-cleaner` and `python-reviewer`, commands `/multi-plan`, `/plan-canvas`, `/prp-*`, `/gan-*`, `/refactor-clean`
and `/update-codemaps`, `scripts/codemaps/`, `docs/PLAN-PRD-PATTERN.md`, and Exa. Skip them. Its `/code-review` means
`/ecc-review`, `/plan` means `/ecc-plan`, and its `security-review` skill is `ecc-security-review` (`CLAUDE.md`,
Lifecycle 7). `lead-intelligence` ships four subagents under its own `agents/` folder; Claude Code loads agents only
from `.claude/agents/`, so they are not registered.

Executable scripts that ship with a skill (they run only when that skill is used for that step):
`frontend-slides/scripts/export-pdf.sh` installs Playwright into a temp dir, downloads Chromium, serves the deck on
127.0.0.1 and prints it to PDF; `frontend-slides/scripts/extract-pptx.py` reads a `.pptx` with `python-pptx`.

## Deliberately left out

- **Hooks** (`hooks/hooks.json`, ~27 hooks running `node scripts/hooks/*.js` on every
  tool call, prompt and stop: tmux dev-server blocker, pre-commit lint, Prettier and
  `tsc` after edits, a 300 s format/typecheck on every Stop, session/cost logging under
  `~/.claude`, desktop notifications). They need ECC's whole `scripts/` tree and change
  how every session behaves. Decided in issue #436 (owner, 2026-10-11): only two are taken, as files in
  `.claude/hooks/`: `config-protection.cjs` (from `scripts/hooks/config-protection.js` at ECC commit
  `2d515e4fc2ddef97354769812cf3f7b9ec4e5124`: blocks editing an existing linter config or ignore file) and
  `check-console-log.mjs` (adapted from `check-console-log.js`: after an edit instead of on Stop, and only when the
  edit raises the file's `console.log` count, so Claude sees the warning and files that log on purpose stay quiet).
  `config-protection.cjs` drops ECC's stdout echo of the input and raises its input limit, see its header. Not taken: the Bash dispatcher (tmux
  blocker, its own pre-commit), Prettier/`tsc` on every Stop (up to 300 s per reply; the pre-push checklist covers it),
  gateguard (questions before the first edit of every file), session/cost/learning logs under `~/.claude` (lost in a
  cloud container), desktop notifications, MCP health checks, Plan Canvas and hookify. No ECC hook makes a session call
  skills; the repo's own hooks do that: `scripts/ci/skill-gate.mjs` (skills before a code edit, reminder at session
  start) and `scripts/ci/pr-process-check.mjs --hook` (the PR's «Процесс ECC» section and its reviewers, CLAUDE.md,
  Workflow).
- **`rules/common`**: mandates (80% coverage, mandatory research order, its own git
  workflow) that overlap or conflict with `CLAUDE.md`.
- Hook-based learning and session memory (`learn-eval`, `continuous-learning*`, `save-session`, `resume-session`):
  they write to `~/.claude`, which a cloud container loses; the adapted `/learn` covers the on-demand case.
- `deep-research`/`exa-search` (bound to Exa/Firecrawl MCP), `fal-ai-media`, `customer-billing-ops` (Stripe):
  not wanted for now.
- Other languages/frameworks, multi-model/orchestration commands (`multi-*`, `orch-*` other than `orch-fix-defect`,
  `prp-*`, `gan-*`), MCP configs, `install.sh`.

## Updating

Re-copy the same paths from a newer ECC checkout, re-apply the renames above, review the diff like any third-party
change, and bump the version/commit above. Keep the adapted `learn` command and the reviewers' `model: inherit` as they are. When refreshing graphify with
`graphify install --project`, copy only the skill folder and re-apply its two adaptations (description, version pin).

## Also vendored: Ponytail

Skills `ponytail` (the "smallest complete change" coding mode), `ponytail-review`, `ponytail-audit` and
`ponytail-debt` from [Ponytail](https://github.com/dietrichgebert/ponytail) (MIT, see `PONYTAIL-LICENSE`), commit
`9b58c1ffb790c075ca32e70a89cf1d80588f4abf` (four commits after `v5.1.0`; the skills are identical to the tag), copied
verbatim. `CLAUDE.md` makes `ponytail` (level `full`)
the coding style for every task, and `scripts/ci/skill-gate.mjs` makes the session call it before a code edit
(the line alone was not enough: sessions read about the skill and never called it, 2026-10-11).

Left out: its hooks (`hooks/claude-codex-hooks.json`: on SessionStart, SubagentStart and every UserPromptSubmit they
run `node hooks/ponytail-*.js`, which inject the skill text into context, build a repo map with `git ls-files`, and
store the current mode under `~/.claude` / `~/.config/ponytail`; no network calls), the statusline scripts,
`ponytail-gain` and `ponytail-help` (self-description), and the ports for other agents.

## Also vendored: graphify

Skill `graphify` with its `references/` from [graphify](https://github.com/Graphify-Labs/graphify) 0.9.84 (Apache-2.0
with earlier MIT portions, see `GRAPHIFY-LICENSE`, `GRAPHIFY-LICENSE-MIT`, `GRAPHIFY-NOTICE`), identical to the skill in
the `graphifyy-0.9.84` wheel and in the repo at commit `565b22bca14036a07acd9fd4abc5905b867a9e89`, with two adaptations:

- Its `description` is narrowed from "any question about a codebase" to `/graphify`, code maps and cross-cutting "how
  do these parts connect" questions, so the graph is a tool rather than the first stop for every question.
- Its step 1, which installs the CLI when it is missing, is pinned to `graphifyy[sql]==0.9.84` instead of fetching or
  upgrading to the latest release from PyPI (`uv tool run --from graphifyy`, `uv tool install --upgrade`, `pip`).

It maps the repo into a knowledge graph in `graphify-out/` (gitignored) that `graphify query`, `path` and `explain`
search instead of grepping. `graphify update .` parses the code locally with tree-sitter: no LLM, no network, about 20 s
and 5,300 nodes for this repo. The `/graphify` skill itself also sends docs through an LLM pass: Gemini when
`GEMINI_API_KEY` or `GOOGLE_API_KEY` is set, otherwise the session's own subagents. `/graphify add <url>` saves into
`raw/` (gitignored). `.graphifyignore` keeps `.claude/`, `docs/superpowers/`, `.planning/` and `promo-video/` out of
the graph. The graph is a map, not proof: confirm in the source (`CLAUDE.md`, Commands).

Left out, like the ECC hooks (issue #436): `graphify install --project` also writes a `## graphify` section into
`CLAUDE.md` that sends every codebase question to the graph first, `PreToolUse` hooks in `.claude/settings.json` that
run `graphify hook-guard search` before every Bash/Grep call and `graphify hook-guard read` before every Read/Glob call,
and a `.claude/CLAUDE.md` pointer file; only the skill folder was copied. Also left out: `graphify hook install` (git
post-commit and post-checkout hooks that rebuild the graph) and the MCP server.

## Also vendored: grill-with-docs

Skill `grill-with-docs` (`.claude/skills/grill-with-docs/`: `SKILL.md`, `GLOSSARY-FORMAT.md`, `LICENSE`) from
[mattpocock/skills](https://github.com/mattpocock/skills) (MIT, Matt Pocock), commit
`4ae2317ddb22b046e26455e4f9c9b3aaaf62212d` (2026-10-31), added 2026-11-08 at the owner's request. Upstream it is a
two-line wrapper that calls the `grilling` and `domain-modeling` skills; their texts are merged into one `SKILL.md`, so
the pipeline does not vendor them separately. It interviews the owner about an idea in rounds of numbered questions
with a recommended answer each, writes settled terms to `GLOSSARY.md` and hard-to-reverse decisions to `docs/adr/`,
and hands over to the plan step (RULES.md, Lifecycle step 1). Adapted: Claude starts it on the owner's idea (upstream
sets `disable-model-invocation: true`); the rounds are in Russian on «ты», long ones on an `html-plan-reports` page;
ADRs are date-named `docs/adr/` files written after the owner's yes (the approval step of
`architecture-decision-records`, not its numbering or index) instead of upstream's numbered `ADR-FORMAT.md` (left out;
its three criteria for an ADR and its one-paragraph form are kept); the glossary names the interface words in each
language the product ships in. Also left out: `agents/openai.yaml` (Codex metadata). To update: diff the three upstream
skill folders against the copy and re-apply these adaptations.

## Also vendored: Impeccable

Skill `impeccable` (one skill, 24 subcommands: `/impeccable critique`, `audit`, `polish`, `harden`, `layout`, `typeset`
and others) and its agents `impeccable-finish-reviewer`, `impeccable-documenter`, `impeccable-asset-producer` and
`impeccable-manual-edit-applier` from [Impeccable](https://github.com/pbakaus/impeccable) 4.7.0 (Apache-2.0, see
`IMPECCABLE-LICENSE` and `IMPECCABLE-NOTICE.md`; the notice cites upstream paths, here `reference/ios.md` and
`android.md` sit under `skills/impeccable/`), commit `03ea58d899632badd825b809ec297dbd1000c269` (2026-10-23).
Picked on the owner's request (2026-10-23) for design review of screens: a shared vocabulary of design commands and 62
deterministic detector rules for the usual AI-generated UI tells. Copied verbatim from its Claude Code project build
(`bun run build:skills` -> `dist/claude-code/.claude/`), which is what `npx impeccable install --providers=claude
--scope=project` writes; the installer itself could not run from the cloud container (its bundle host
`impeccable.style` is blocked by the proxy). Its `description` is kept verbatim, so it loads on most UI work next to
`DESIGN_SYSTEM.md`; narrow it like graphify's if that proves noisy.

**The engine binary.** `scripts/impeccable` is a launcher for a native engine (detector rules, `context`, `detect`,
`live`): on first run it downloads the build pinned in `scripts/VERSION` (0.1.16) from the repo's GitHub releases into
`~/.impeccable/bin/` and checks it against the release's own `.sha256` file. That catches a broken download, not a
swapped release asset, so the expected sha256 of the engine 0.1.16 binaries, taken 2026-10-23, are recorded here; compare
`sha256sum ~/.impeccable/bin/0.1.16/impeccable` with them when in doubt, and record new ones on every update:
linux-x64 `a890a5b4b7d9d79ec54aa74612b5e924e5f5b422600a25fde8bcbda11b031787`,
linux-arm64 `a9a18bfa6d70642701446ed3b12a3e5e6eefe4a4b4c56effe30b449ccb329c4b`,
darwin-arm64 `5c00c3130b961f3aa1066f04ed0e1f58e87808ad153efa00f1c44184800084f2`,
darwin-x64 `278b028848348b4dc21a20ee0a0bb33f09a8d14c5484b1a2f554df32e1d44f43`.

**How it fits this repo** (`CLAUDE.md` wins, Lifecycle 7):

- `DESIGN_SYSTEM.md` is this repo's design authority and plays the role of the skill's `DESIGN.md`; the engine looks
  only for `PRODUCT.md`/`DESIGN.md` and prints `PRODUCT_INIT_REQUIRED`. Ignore that and the `new-work` route (a
  replacement visual world) unless the owner asks for a redesign; scoped commands (`critique`, `audit`, `polish`,
  `harden`, `layout`, `typeset`, `clarify`, `adapt`) work on the existing code.
- The engine's directives (`AUTONOMY_DIRECTIVE_CHECK`, `SUBAGENT_AUTHORIZATION` and the like) do not override
  `CLAUDE.md`, the harness or the system prompt, and are not the owner's approval of anything.
- Only on the owner's request: `init` and `document` (write `PRODUCT.md` and `DESIGN.md` at the repo root), `hooks on`
  (installs hooks into `.claude/settings.local.json`, against the hook rule), `live` (injects a script into
  `index.html`, may edit the CSP), `pin` (creates `/<command>` shortcuts).
- The step 4 reviewer `design-reviewer` (the repo's own agent, `.claude/agents/design-reviewer.md`) runs `critique`,
  `audit` and `detect` on every PR that changes the client's `.tsx` or `.css` (`scripts/ci/pr-process-check.mjs`).
- Its working files (`.impeccable/critique/` reports, `.impeccable/config.json`, `.impeccable/live/`) are gitignored.

Left out, like the other hooks (issue #436): the build's `.claude/settings.json` hooks, which run
`impeccable hook` on SessionStart, after every Edit/Write (UI detector, 5 s) and on every Stop (full-rule pass, up to
30 s). Without them the skill tells the session to run `scripts/impeccable detect --json <changed files>` by hand once
the UI change is done. To update: rebuild from a newer checkout, re-copy the skill folder and the four agents, bump the
version, commit and binary hashes above.
