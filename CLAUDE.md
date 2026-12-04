# CLAUDE.md

This file provides guidance to Claude Code when working with code in this repository.

## Product

«Глиф: дуэль магов» — браузерная дуэль магов 1 на 1 для компьютера, вид сбоку, строгий ASCII. Игрок сам собирает
заклинания (форма + стихия + модификаторы) и билд. Комната создаётся по ссылке, аккаунт не нужен. Концепт и GDD:
`design/gdd/game-concept.md`.

## Technology Stack

- **Engine**: Web (browser, desktop only; renderer not chosen yet, see `design/gdd/game-concept.md`)
- **Language**: TypeScript (client, room server and bots share one rules module)
- **Version Control**: Git, branches and PRs per `.claude/pipeline/RULES.md`
- **Build System**: [SPECIFY after choosing engine]
- **Asset Pipeline**: [SPECIFY after choosing engine]

## Engine Version Reference

<!-- ENGINE-REFERENCE-IMPORT: the line under this comment is engine-specific,
     and there is none until an engine is set. /setup-engine, the grow's record
     step and /project-settings (engine.name) write
     @docs/engine-reference/<engine>/VERSION.md here for the chosen engine. -->

## Game studio rules

@.claude/pipeline/GAMEDEV.md

> **First session?** Say "make me a game" (`/prototype`), or run `/start` for the guided onboarding.

## Owner

Talk to the owner (Nikita, GitHub `w3lld1`) in Russian, including plans and PR descriptions; code, code comments and
commit messages stay in English; marketing copy is in its audience's language.

## Pipeline

The general rules (the ECC lifecycle, review, PRs, publishing, git) are in `.claude/pipeline/RULES.md`, imported below
and installed from the pipeline kit (`w3lld1/claude-pipeline`): change them there, then run the kit's `install.mjs`
here. This file adds what is specific to this project and wins where the two differ. Which paths need which stack
reviewer, which files count as code and how many pre-push steps there are: `.claude/pipeline.json`.

@.claude/pipeline/RULES.md

@.claude/pipeline/ai-tells.md

## Rules

<!-- TODO: this project's own rules: architecture docs to keep current, test layers, migrations, deploy, env vars. -->
- **Deploy:** <!-- TODO: per merge (then which paths ship to production and which take `no-deploy`) or in releases (then when a release runs, how to start one by hand and the urgent-fix label). -->

## Workflow

- **Pre-push checklist** (RULES.md, Workflow): run ALL of the following locally and confirm they pass:
  1. <!-- TODO: build -->
  2. <!-- TODO: unit tests -->
  3. <!-- TODO: lint -->
  4. Code review per Lifecycle step 4 (RULES.md; dispatch it yourself, never wait to be asked).
  5. Verify documentation is up-to-date.
  <!-- Keep `prePushSteps` in .claude/pipeline.json and the PR template's list equal to the number of steps. -->

## Commands

```bash
# TODO: install, run, test, lint, build, deploy
```

## Memory

The project memory index (lessons and owner decisions) is imported below, so Claude Code loads it into every session.

@.claude/memory/MEMORY.md
