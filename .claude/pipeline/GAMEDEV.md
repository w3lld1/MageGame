# Game development (gamedev stack)

The `gamedev` stack vendors [Claude Code Game Studios](https://github.com/Donchitos/Claude-Code-Game-Studios) (CCGS,
MIT, see `.claude/GAME-STUDIOS-NOTICE.md`): 49 studio agents (directors, leads, programmers, designers, artists, QA,
engine specialists for Godot, Unity, Unreal and the web), about 80 skills (`/start`, `/prototype`, `/brainstorm`,
`/setup-engine`, `/map-systems`, `/design-review`, `/create-stories`, `/dev-story`, `/story-done`, `/gate-check`,
`/cut`, the `/team-*` orchestrations and more), path-scoped rules in `.claude/rules/`, advisory hooks and helper scripts.
The project's `CLAUDE.md` imports this file next to `.claude/pipeline/RULES.md` and keeps the Technology Stack and the
engine reference import that `/setup-engine` writes. Where CCGS and the pipeline disagree, the order is: `CLAUDE.md`,
then `RULES.md`, then this file, then the CCGS text.

## Studio structure

@.claude/docs/directory-structure.md

@.claude/docs/coordination-rules.md

@.claude/docs/coding-standards.md

`project.yaml` at the repo root is the CCGS config (engine, specialists, naming, platform, performance, modes, stage);
skills resolve it via `.claude/docs/config-resolution.md`. `.claude/docs/technical-preferences.md` is the legacy
fallback, read on demand. `production/session-state/active.md` is the session checkpoint: read it first after a
compaction, a crash or `/clear`. Helpers in `.claude/scripts/` emit observations, never verdicts.

## How CCGS fits the pipeline

1. **Collaboration.** CCGS's protocol is Question -> Options -> Decision -> Draft -> Approval. Creative and scope
   decisions (the game brief, pillars, art direction, what to cut, a design that changes the game's goal) stay the
   owner's: ask once, with options and a recommendation, and in a cloud project thread as one decision card or answer
   form, not a string of questions. File writes are not decisions: on a feature branch, where a PR is the review,
   write the files the task needs and list them in the reply and the PR instead of asking "May I write ...?" for each
   one. In a local interactive session the CCGS wording applies as written. Commits, branches, pushes and PRs follow
   `RULES.md`, not CCGS's "no commits without user instruction".
2. **Lifecycle.** A new game starts with `/start` (guided) or `/prototype <idea>` (brief, then a playable build in
   `prototypes/<name>/`). Growing it is CCGS's flow (`/setup-engine`, `/map-systems`, GDDs in `design/gdd/`,
   `/create-epics`, `/create-stories`, `/dev-story`, `/story-done`) inside the ECC lifecycle of `RULES.md`: a story is a
   feature or a bug there, with the same skill gate, review, pre-push checklist and PR.
3. **Skill gate.** `scripts/ci/skill-gate.mjs` blocks edits of files matching `codeFile` until the session has called
   `ponytail` and a process skill (`tdd-workflow`, `orch-fix-defect` or `build-fix`); `/dev-story` does not replace
   them. `prototypes/` is throwaway and outside `codeFile`. Add the engine's extensions to `codeFile` in
   `.claude/pipeline.json` (`gd`, `cs`, `cpp`, `h`, `gdshader`, `shader`, `hlsl`) and its code root (`Assets/`,
   `Source/`) when the engine is not the web or Godot.
4. **Review.** The pre-push review step is the one in `RULES.md`. For game code also dispatch the CCGS lead for the
   area (`lead-programmer`; `technical-director` for architecture; the engine specialist for engine code) through
   `reviewers` in `.claude/pipeline.json`. CCGS's `/code-review` skill is a game-code review by those agents; in
   ECC's text `/code-review` still means `/ecc-review`.
5. **Name overlaps.** CCGS's `/architecture-decision` writes ADRs to `docs/architecture/`, which its other skills read:
   in a game project use it instead of `architecture-decision-records` (`docs/adr/`). CCGS's `design-system` skill (a
   GDD per game system) has the same path as the `react` stack's skill, so `gamedev` and `react` cannot be installed
   together; a web game uses `node-ts` with `gamedev`.
6. **Language.** Talk to the owner in Russian (`CLAUDE.md`). Keep CCGS template headings, YAML keys and status words
   in English: its scripts and hooks parse them. The prose under them may be in Russian.
7. **Hooks.** The CCGS hooks run next to the pipeline's (both sets are in `.claude/settings.json`); they warn and do not
   block, except `validate-commit.sh` on staged JSON that does not parse. They need `bash` (Git Bash on Windows) and
   write logs to `production/session-logs/` and the checkpoint to `production/session-state/`, both gitignored.
