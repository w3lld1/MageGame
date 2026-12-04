# Claude Code Game Studios (vendored)

The `gamedev` stack of the pipeline kit (`w3lld1/claude-pipeline`) vendors
[Claude Code Game Studios](https://github.com/Donchitos/Claude-Code-Game-Studios) by Donchitos,
version 1.3.0 (commit `abc0de7`), under the MIT License: see `GAME-STUDIOS-LICENSE` next to this file.

Vendored as published, without changes: the agents, skills, rules, hooks, scripts, docs, engines and genres under
`.claude/`, `.claude/statusline.sh`, `docs/engine-reference/` and three guides in `docs/`. The hooks are wired into
`.claude/settings.json` by the kit's `install.mjs` (from `files/gamedev/settings.json` in the kit).

Not vendored: the template's own `CLAUDE.md` (replaced by `.claude/pipeline/GAMEDEV.md` plus the block the project adds
to its `CLAUDE.md`), `README.md`, `CHANGELOG.md`, `UPGRADING.md`, `.github/` and `studio-tests/` (the framework's own
tests). The template's permission deny list and `defaultMode` are not merged: `.claude/pipeline/RULES.md` governs git.

Updates come from the kit, not from merging the template: refresh with `node tools/extract.mjs <checkout> gamedev`
in the kit, then run `install.mjs` in the project.
