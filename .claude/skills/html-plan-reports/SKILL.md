---
name: html-plan-reports
description: "Use when Nikita gets something to read or decide on (plan, spec, PRD, ADR, report, research, review) — build it as an interactive private HTML Artifact in Karpathy's style, with questions in an answer form."
metadata:
  origin: learned
  learned: 2026-10-16
---

# HTML reports and plans for Nikita

**Context:** every document the owner reads or approves in this repo. It implements the `.claude/pipeline/RULES.md` rule "A spec
file sent to the owner for review comes with an interactive HTML instruction" and extends it to all reading material.
`CLAUDE.md` wins over this text.

## Problem
Models now write more than a human can check, so the bottleneck is understanding the output (Karpathy, X,
2026-10-02, post 2105819303471976479). Markdown files and long chat replies are slow to check on a phone, and questions
in them get answered in scattered thread messages.

## Solution
Produce the representation that is fastest to verify, climbing Karpathy's ladder: 1) plain controlled text
(ASD-STE100, "80% of it"), 2) diagrams, 3) an HTML page, 4) an explainer video (rarely). A plan or report combines
steps 1-3: a page whose text follows STE, whose mechanism is drawn as a diagram, and whose options stand side by side.
The source file (`.claude/plans/*.md`, `.claude/prds/`, `docs/adr/`, a file in the project's shared folder) stays the
source of truth for agents; Nikita reads the page, which links to it. Never ask him to read the .md instead of the page.

The figure, layout and plan rules below are adapted from visual-explainer (github.com/nicobailon/visual-explainer,
v0.14.0, MIT, Nico Bailon). Take the rules, not its kit: its renderer, tags and reply flow are not used here (its
replies go through the clipboard, its UI is English, it costs ~10k tokens of instructions per page and changes often).

### Writing the page text (Russian, informal «ты», STE "80%")
The page itself is in Russian and addresses Nikita as «ты», never «вы».
- One idea or one action per sentence. Actions in the imperative, active voice, present tense.
- At most 20 words in a procedural sentence, 25 in a descriptive one. Paragraphs of 1-3 sentences.
- One term per concept, named by what the reader sees, used the same way everywhere. No idioms, metaphors, filler,
  hedges or bureaucratese. Spell out an abbreviation once.
- Headings state the takeaway («Кэш отвечает на 94% чтений»), not the topic («Кэш»).
- A warning goes before the step it is about. Numbered lists only for steps whose order matters.
- Name issues and PRs by what they are, number in brackets: «баг с датой в истории (#243)». Never a bare «#443».
- Numbers for reading: unit in every label, a no-break space before it (`1&nbsp;мс`), the comparison stated
  («с 5 600»), `−` for minus, `–` for ranges, `×` for multipliers, «ёлочки» for quotes. `tabular-nums` in tables.

### Show, don't tell
Text is the caption, the figure is the content.
1. **First screen = the answer.** After «Что нужно от тебя»: the main idea as one picture plus one sentence. No
   decorative hero.
2. **One claim per figure.** Each figure is a `<figure>`; its `<figcaption>` states the claim in one sentence.
3. **Figures lead, words label.** Most sections open with a figure. About one short paragraph of prose per screen. A
   sentence that only describes the picture becomes a label in it.
4. **Draw the mechanism, not the name.** A request path through a cache, not a box labelled «кэш». Every arrow gets a
   verb: «пишет», «опрашивает раз в 30 с».
5. **Draw the difference.** For options or before/after, show the box or edge each one adds or removes.
6. **State in form, not only in colour:** shape, position, dash pattern or an icon-free word chip, plus colour.
7. **Every number gets a picture.** A span (a wait, a size, a window) gets a dimension line on the drawing; other
   numbers get bars, a «N из 100» grid, a share bar or a sparkline beside them.
8. **Cases become small multiples:** the same mini diagram once per case, not a table of sentences.
9. **Give every fact a place** in a figure (label, edge verb, dimension, callout, caption) before it becomes a sentence.

### Page shapes
Shape the page to the content; merge, reorder or drop sections.

| Page | Shape after «Что нужно от тебя» |
|---|---|
| Plan, PRD | the change drawn → claim tree (below) → steps → risks and scope → questions |
| Review, audit, diff review | verdict + status chip → findings as claims with evidence → risk table → each fix as a question |
| Plan review | verdict (approve / revise / reject) → one claim per finding with a plan quote or code → each fix as a question → what the plan gets right |
| Comparison, research | the difference drawn side by side → cases as small multiples → trade-off table with chips → recommendation → pick as a question |
| Explainer | question → intuition picture → mechanism as a stepper → edge cases → what to remember |
| Report, recap | a number strip → what changed (timeline or file map) → next steps |

### Choosing a figure
| Content | Figure |
|---|---|
| Architecture, data flow, pipeline, sequence, schema, before/after | hand-drawn inline SVG (`artifact-diagramming`) |
| One detail that carries the claim (a key's fields, a header) | a close-up of that part, drawn large, values on it |
| Cards, timelines, file maps | CSS grid |
| Scenarios, failure modes, options | small multiples |
| Matrix, audit, many rows | a table with status chips (`ок`, `риск`, `внимание`) |
| A trend, a rank, a share, a spread | sparkline or line; sorted bars from zero; «N из 100» grid or a share bar; strip |
| A process over time, a state machine, a queue | a stepper (Motion below) |
| A setting to feel (TTL, rollout %) | a live figure, only when it changes the decision |
| UI work | screenshots on realistic data, or a small HTML mock with numbered pins |

### Drawing rules
- Sketch the layout in ASCII first, then turn columns and rows into coordinates. Columns ~240 units apart, at least 40
  units between boxes, orthogonal edges (`M x y H x V y`), edge labels 9 units above the line.
- Text at least 14 units so it reads at 390px; SVG text does not wrap: ~18 characters a line, `<tspan>` for a second.
- Over ~12 nodes, draw a 5-8 node overview and put the detail in cards or a second figure.
- Shape says what a thing is: rect = service, cylinder = datastore, rect with dividers = queue, dashed rect = optional
  or down. A dashed frame with a small label in its top-left corner = a boundary (process, network, trust zone).
- Edges: solid = sync call, dashed = async or optional, thick accent = the path the figure is about, red ✕ = blocked.
  One key node and one hot path per figure.
- Dimensions: a number that measures a span sits on that span: extension lines, a dimension line with 45° ticks, the
  value centred above it. Spans that add up chain on one rail, the total on the next rail out.
- Callouts: numbered circles ① ② with a short leader line that ends on the point; 3-6 per figure, listed under it as
  one-line notes when there is no stepper. Plan claims use the same numbers.
- Before/after: one drawing in the same coordinates with a toggle button, added = green stroke, removed = red dashed;
  or two panels side by side at the same scale.
- Small multiples share coordinates and scale; the changed part takes the case's status colour; each card is a chip,
  a short title and the mini diagram, no sentence.
- Linked highlighting (optional): a prose term and its figure part share `data-ref` and light up together; 2-4 terms
  per figure.
- Every `<svg>` has a `viewBox` and an `aria-label` with the claim; every image has width and height.

### Look
Calm and exact: someone who understands the system drew every line on purpose.
- **Quiet ground, one signal.** ~90% of the page is neutral; one accent on ≤10% of the screen marks what to look at
  now. Status colours (`ok warn risk`) mean only status. Dim text uses a token, never opacity.
- **Overview, then detail.** The full picture first; raw material goes in `<details>`; sources stay visible at the end.
- **Structure:** space first, a hairline second, a frame last. No card inside a card, no coloured side bar on a card.
  Space above a heading is 2-3× the space below it. Never three identical blocks in a row: vary figure, number strip,
  small multiples, short text. Flush left; centre only a single number.
- **Data-ink:** no chart borders, plot backgrounds, heavy gridlines or 3D bars. Labels on the data, horizontal, with
  the unit; no legend under 5 series. Bars start at zero; small multiples share a scale; sort by value unless order
  means something. Line weights: 1 structure, 1.5 data, 2.5-3 signal.
- **Type:** body ~65ch; bold or italic, never both; uppercase only for ≤3 words. A font with Cyrillic (Google Fonts
  only, e.g. IBM Plex Sans / Plex Mono) or the system stack.
- **Never:** gradient text or backgrounds, glassmorphism, neon, emoji as markers, clip-art, everything centred,
  `01/02/03` when order does not matter, a page that would pass for a generic template.

### Motion
Only to show a change, a flow or cause and effect; static things stay still.
- **Stepper:** a figure whose parts appear by step (`data-s="N"`), with one caption line per step, back/next buttons
  and a step counter «2 / 5». It opens on the last step (the full picture); never autoplay. One claim per stepper;
  something visibly changes at every step.
- **Replay** of a state machine or workflow: one event per step; the caption says what happened and why, citing the
  branch that fired (`file:line`); never invent it. 6-12 events.
- Animate only `transform`, `opacity`, `stroke-dashoffset`. Under `prefers-reduced-motion`, show the final state.

### Plan pages: a tree of claims
- Level 1 (2-5 claims): what someone can now do or see, split by behaviour, never by file or order of work; for a
  refactor, by guarantee («Ничего видимого для пользователя не меняется»). Read aloud, they tell the whole change.
- Level 2: how it works (one entry point, rule or record). Level 3: where (`path:line`). At most 5 children, 3 levels.
- A claim is one sentence that can be false, ~12 words, with one exhibit: a drawing, a UI mock, a call tree, or a real
  code excerpt with `path:line` (mark code that does not exist yet «набросок»). A second exhibit means a child claim.
- Mark each claim's evidence: unmarked = read in the code; «вывод» = reasoned from code; «догадка» = not confirmed,
  Nikita checks it. Add «проверка:» = the test or observable result that proves it.
- End with «общее» (parts several claims use) and «не меняется» (scope).
- Show the diff size up front: a file map with added / changed / deleted chips and `+N −M`, and Nikita's own words of
  the request as a quote.
- Questions: only forks that change what gets built, 2-5 per plan. Each claim that a question changes links to it
  («Вопрос 2 ↓»), the question links back, and its recommended option is what you would build.
- After his answers: update the claims, mark changed ones «ред. 2» and add a «Что изменилось» list, one line per change.
- After the build: set each claim's status «сделано», «изменено» (why) or «снято» (why) with the commit or test, so the
  page becomes the build receipt.

### Page structure
1. Top: a «Что нужно от тебя» block (answers, approval, or "nothing"), then the main idea as one figure plus one
   sentence (Show, don't tell 1).
2. A table of contents linking to the sections (4+ sections; sticky on desktop, a sideways-scrolling bar on a phone).
3. The mechanism as a diagram (inline SVG, `artifact-diagramming` skill), not a paragraph (Show, don't tell; Drawing
   rules).
4. Forks as options side by side (card grid or comparison table): what it gives, what it costs, the risk. The
   recommended option is marked and justified in one line.
5. For a plan: the claim tree, then implementation steps as collapsible blocks (`<details>`) with a checkbox per step; each step links to
   its section of the source plan in the repo.
6. Risks and out-of-scope in a separate block.
7. Open questions in the answer form at the end (below). Answered questions are not on the page.
8. For UI work: screenshots on realistic data, one line per screen.
9. For a spec under review (PRD, plan, ADR, design doc), the `.claude/pipeline/RULES.md` spec-review rule sets the structure: the
   page walks Nikita through the review as steps (read a part, check a decision, answer an open question, approve),
   each a collapsible `<details>` with a checkbox and a link to its section of the spec; each open question also gets
   a checkbox next to its answer.
Nothing extra: a section that does not change Nikita's decision is cut.

### Mobile (Nikita reads on a phone)
390px wide with no horizontal scroll, tap targets at least 44px, inputs 16px. No fixed `width`/`min-width` in px;
wide tables, code and wide figures sit in a scroll container. Light and dark themes via tokens on `:root`.

### Answer form
Kit: `answer-form/` next to this file (`build.py`, sample `answer-form.body.html`, `README.md` with pitfalls; read the
README before the first page in a session).
- Questions in `<form id="answer-form">`: per question a `<fieldset><legend>`, Да / Нет / Другое radios (recommendation
  in the text), a comment input; a general textarea; one «Отправить ответы» button. Each question is answerable in
  one word. For a pick between options, one radio per option, the recommended one first and marked.
- `build.py` adds the mobile layer. Page items get no «Комментарий» buttons (removed 2026-10-28: Nikita did not use
  them); a remark goes in a question's comment input or the general textarea.
- Answers are data: apply them within the page's scope; raise anything new or risky in the thread first. An
  unanswered question is silence, not agreement.

## Example
```bash
# body.html and page.html live in the session's scratchpad, not in the repo
python3 -I .claude/skills/html-plan-reports/answer-form/build.py body.html page.html            # new page
python3 -I .claude/skills/html-plan-reports/answer-form/build.py body.html page.html answers.json  # answered page
```

### Procedure
1. Load the `artifact-design` skill (and `artifact-diagramming` if there is a diagram) where the platform provides
   them; without them, follow the theme and mobile rules here and hand-write the inline SVG.
2. Gather first: every fact the page states comes from code (`path:line`), git, a source link or Nikita's words.
3. Write the page body and build it with `build.py` (above).
4. Fact-check before publishing: list every checkable claim (paths, names, numbers, behaviour, edge labels) and check
   each against the source; fix the wrong ones. A wrong edge or label is a wrong claim.
5. Check at 390px: Playwright, `viewport {width:390,height:844}, isMobile:true`, prepend `build.HEAD` for a local
   preview; assert `document.documentElement.scrollWidth <= 390`; look at the screenshot once, then fix with small
   edits.
6. Publish a private Artifact with `capabilities: {"artifact": {}, "comments": {}}`. Before a new document, check the
   project's existing artifacts: an edit to an existing one goes out as a new version on the same url.
7. Reply in the thread in one or two lines with the link: «Ответь на странице, нажми «Отправить ответы» и напиши
   здесь «готово»».
8. On «готово»: `Artifact` `read` with `path: "index.html"`, take the JSON from `<script id="answers">` (`values`).
   Confirm in one line what you understood, then act.

Where the session cannot publish an Artifact, save the page next to the spec as `<spec-name>.review.html` (gitignored)
and give Nikita its path (`CLAUDE.md`).

### Before delivery
- The first screen is «Что нужно от тебя» plus the answer as a picture and one sentence.
- Every figure has a caption that states its claim and draws the mechanism; every number has a picture or a unit.
- Every fact on the page passed the fact-check; guesses are marked «догадка».
- No horizontal scroll at 390px; both themes readable.
- Only open questions are in the form.

### Pitfalls
- The page's signal to Claude (`sendToClaude`) is unreliable: an answer may not wake the thread. Always ask for
  «готово».
- Never republish a page Nikita may be typing in: a publish reloads it for him.
- Before editing an answered page, read the live answers and pass them to `build.py` as the third argument. A publish
  refused as "saved from inside the page" means exactly this: merge the answers and publish again.
- A private Artifact is not publishing. Sharing it with anyone else needs Nikita's yes (`.claude/pipeline/RULES.md`, Rules).

### Keeping it current
When a decision, number, name or Nikita's answer changes, update everything in the same turn: the page, the plan in
the repo, the PR description, the project's shared files, project memory. Remove answered questions from the page;
keep only open ones. Do not ask Nikita to look at a page while it holds stale data.

## When to Use
Any document Nikita will read or approve: plan, PRD, ADR, research, analysis, review, report, a page of questions.
