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
- **Build System**: Vite + TypeScript (no game engine; Canvas 2D character grid)
- **Asset Pipeline**: none: sprites are ASCII text in `src/client/sprites.ts`, sounds are synthesized in code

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

## Autonomous loop

@.claude/pipeline/AUTO.md

One iteration of the loop follows `program.md`. The loop's policy is `.claude/auto.json` on `main`. Acceptance tests
live in `tests/acceptance/`: `npm test` skips them, `npm run acceptance` runs them and writes `reports/acceptance.xml`.

## Rules

- **Rules module is pure.** `src/rules/` has no DOM and no `Math.random`: the client, the bots and the balance tool run
  the same deterministic simulation. Every balance number lives in `src/rules/data.ts`.
- **Online goes through the room server** (`src/server/`, `npm run server`): it runs the rules and sends snapshots;
  each browser sends its inputs and predicts its own mage (`src/client/net.ts`, `prediction.ts`). The client finds the
  server through `VITE_ROOM_SERVER` (in Pages builds the repository variable `ROOM_SERVER_URL`, a `wss://` address);
  without it, the page host on port 8787.
- **Graphics are strict ASCII** (no block or Braille characters); UI text may be Russian.
- **Deploy:** per merge. Every push to `main` runs `.github/workflows/pages.yml` (tests, build, GitHub Pages). There is
  no server yet; the workflow ignores `no-deploy`, so every merge redeploys.

## Workflow

- **Pre-push checklist** (RULES.md, Workflow): run ALL of the following locally and confirm they pass:
  1. `npm run build`
  2. `npm test`
  3. `npm run lint` (type check)
  4. Code review per Lifecycle step 4 (RULES.md; dispatch it yourself, never wait to be asked).
  5. Verify documentation is up-to-date.
  <!-- Keep `prePushSteps` in .claude/pipeline.json and the PR template's list equal to the number of steps. -->

## Commands

```bash
npm ci                 # install
npm run dev            # play locally at http://localhost:5173
npm test               # rules unit tests (vitest), without tests/acceptance/
npm run acceptance     # acceptance tests of the autonomous loop -> reports/acceptance.xml
npm run lint           # tsc --noEmit
npm run build          # dist/ for GitHub Pages
npm run balance -- 200 30 1   # night balance run: builds, matches per build, seed -> production/balance/
npm run e2e            # online duel end to end: local room server + two Chromium pages (once: npx playwright install chromium); CI runs it when a PR touches the online code
```

## Memory

The project memory index (lessons and owner decisions) is imported below, so Claude Code loads it into every session.

@.claude/memory/MEMORY.md
