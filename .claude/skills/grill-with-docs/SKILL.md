---
name: grill-with-docs
description: "Use when the owner sends an idea for something to build or change (a feature, a flow, a rework), or asks to grill, stress-test or «разобрать» an idea: interview him in rounds of numbered questions with a recommended answer each, until every decision is settled, and write the settled terms to GLOSSARY.md and hard-to-reverse decisions to ADRs. Runs before /plan-prd or /ecc-plan."
metadata:
  origin: mattpocock/skills
  source: https://github.com/mattpocock/skills (commit 4ae2317ddb22b046e26455e4f9c9b3aaaf62212d, MIT, see LICENSE)
---

# Grill with docs: settle an idea before planning it

Adapted from Matt Pocock's `grill-with-docs` (`skills/engineering/grill-with-docs`), which calls his `grilling`
(`skills/productivity/grilling`) and `domain-modeling` (`skills/engineering/domain-modeling`) skills; their texts are
merged here (MIT, `LICENSE` in this folder). Changes for this pipeline: Claude starts it on its own when the owner
sends an idea (the original was manual-only), the rounds go to the owner in Russian on «ты» in the thread or on an
`html-plan-reports` page, ADRs follow the project's own `docs/adr/` and the `architecture-decision-records` skill,
and the session ends in the Lifecycle's plan step. `CLAUDE.md` and `.claude/pipeline/RULES.md` win over this text.

## When

- **Start it** when the owner sends an idea to implement: a new feature, a change to a flow, a rework, «хочу, чтобы…»,
  «а давай…», or when he asks to grill, stress-test or «разобрать» an idea. It comes before `/plan-prd` and
  `/ecc-plan` (RULES.md, Lifecycle step 1).
- **Skip it** for a bug with a clear expected behaviour (`/orch-fix-defect`), a small tweak whose every decision is
  already in the message, a question, or when the owner says «без разбора» or «сразу делай». Say in one line that
  you skipped it and why.
- **Where the Skill tool does not list it** (a Claude Projects thread runs without the repo's skills): read this file
  and follow it.

## Before the first round: facts are your job

Finding facts is your job, never the owner's; the decisions are his: put each to him and wait for his answer
before the next round. Before asking, read what the project already knows about the idea:
the code it touches, `GLOSSARY.md`, `docs/adr/`, the architecture area file, the plans in `.claude/plans/`, the
project memory and the owner's product decisions (the file `CLAUDE.md` names for them). Never ask what a file, the
code or a recorded decision already answers. When the idea contradicts a recorded decision, that contradiction is
the first question of round 1.

When a question needs a fact you have not found yet (in the code, the database schema, metrics, a third-party API),
send a sub-agent with a fresh context to find it (the `Explore` agent where it exists). Do not block on it: only the
questions that depend on that fact wait for its report; ask the rest now.

## The interview: a design tree in rounds

Interview the owner until you reach a shared understanding. Map the idea as a **design tree**: every decision branches
into the decisions that hang off it (who uses it, what they see, the rules and limits, the edge cases, what stays out
of scope, the rollout: a feature flag, a paid plan, the home page row and the tour step where the project has them).

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the
questions you can ask now without guessing at answers you have not heard yet. Ask the whole frontier in one round.
A question whose answer depends on another question still open in this round belongs to a later round.

Each round, in Russian on «ты» (the code, file and term names stay as they are):

```
❓ **В1. <заголовок вопроса>.** <вопрос; варианты, если они есть, и что меняет каждый>

➡️ Предлагаю: <рекомендуемый ответ и почему, одной-двумя фразами>

---

❓ **В2. …**
```

- Word each question so that «да» accepts your recommendation. Tell the owner once, in round 1, that «да» accepts
  every recommendation of the round, and «да, кроме В2: …» changes one.
- Give a real recommendation, not a survey. Short sentences, one idea each; numbers with their units.
- **Where a round goes:** a round of at most five questions is a thread message. A longer round, or one whose
  options need a figure or a side-by-side comparison, is an `html-plan-reports` page with its answer form; ask the
  owner to write «готово» in the thread when he has answered. A round of one question with two to four options can
  go on a decision card instead, where the thread has one.
- After each answer, recompute the frontier: settled decisions push it outward and unblock the questions that
  depended on them. Ask the next round. Never ask again what the owner has already answered. On a page, an
  unanswered question is not a «да»: it stays on the frontier.
- A product decision the owner makes during the interview goes where `CLAUDE.md` names for owner decisions in the
  same turn, not only into the plan. One home per decision: a decision that gets an ADR lives in the ADR, and the
  decisions file and the plan link to it.

## Domain model: the glossary and decisions as you go

Build and sharpen the project's vocabulary while you interview:

- **Challenge against the glossary.** When the owner uses a term that conflicts with `GLOSSARY.md`, say so at once:
  «В глоссарии „сессия“ — это X, а ты, похоже, имеешь в виду Y. Что из двух?»
- **Sharpen fuzzy words.** When a word is vague or overloaded, propose one precise term: «„Пользователь“ — это
  кандидат или интервьюер? Это разные роли».
- **Invent concrete scenarios** that probe the boundaries between concepts and force a precise answer.
- **Cross-check with the code.** When the owner says how something works, check that the code agrees, and ask when
  it does not: «Сейчас код удаляет всю комнату целиком, а ты говоришь, что можно удалить часть. Как правильно?»
- **Update `GLOSSARY.md` when a term is settled**, right then, in the format of [GLOSSARY-FORMAT.md](GLOSSARY-FORMAT.md).
  Create the file at the repo root only when the first term is settled; a repo with several contexts has
  `GLOSSARY-MAP.md` instead (same format file). The glossary holds only the project's own terms, with no
  implementation details: it is not a spec, a scratch pad or a place for decisions.
- **Offer an ADR sparingly**, as a question in the next round, only when all three hold: the decision is **hard to
  reverse**, it would **surprise** a future reader without its context, and it is the result of a **real trade-off**
  between genuine alternatives. Write it in `docs/adr/` as `YYYY-MM-DD-slug.md` (the project's `CLAUDE.md` may name
  another scheme). From the `architecture-decision-records` skill take only the rule to show the draft and write it
  after the owner's yes; this text wins over its other rules: no `ADR-NNNN` number or heading, no `README.md` index,
  no `template.md`. An ADR can be one paragraph: what the context is, what was decided and why; add the alternatives
  or consequences only when they are worth remembering.

The glossary and ADR edits are files in the session's branch: they are committed with the plan and go to the owner in
the plan's PR, like any other doc.

## The end: shared understanding, then the plan

The interview is done when the frontier is empty: every branch of the tree visited, nothing left silently assumed.
Then:

1. Send the owner a short summary of what was settled (a list of decisions, one line each, plus what is out of scope)
   and ask him to confirm it. Do not plan or code on it before he confirms.
2. After his «да», go to the Lifecycle's plan step: `/plan-prd` for a new product feature, otherwise `/ecc-plan` or
   `/feature-dev`. The plan in `.claude/plans/` carries the settled decisions and links the glossary terms and ADRs
   from the interview, and goes to the owner for approval with its `html-plan-reports` page (RULES.md).
