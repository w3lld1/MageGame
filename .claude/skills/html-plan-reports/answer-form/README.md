# Answer-form pages

The kit behind the `html-plan-reports` skill. Nikita (2026-10-11) answers a page's questions on the page itself instead of typing them in the thread.

## Status
Answers save into the page (`artifact.publish`), the page reloads with them filled in, and Claude reads them with
`Artifact read`: verified. The wake through `comments.sendToClaude` is unreliable (it worked once on 2026-10-11, failed
before that), so always ask Nikita to write «готово» in the thread after sending.

## Files
- `build.py` — `python3 build.py body.html page.html [answers.json]`: appends the runtime to a page body.
- `answer-form.body.html` — minimal body to copy. Build it to see the result.

## How to
1. Write the body as for any Artifact. Put questions in `<form id="answer-form">` with named fields
   (Да / Нет / Другое radios, a comment input, a general textarea) and one `<button type="submit">`.
   Name each question with `<fieldset><legend>`, `<label for>`, or `data-question="..."`.
   Optional `<p id="answer-status" aria-live="polite">`; the runtime creates one otherwise.
2. `python3 .claude/skills/html-plan-reports/answer-form/build.py body.html page.html`.
3. Publish with `capabilities: {"artifact": {}, "comments": {}}`.
4. `ArtifactComments action=watch url=<page>` right after publishing (a subscription restored after a
   session restart may be stale; re-arming is cheap).
5. Tell Nikita: answer on the page, press «Отправить ответы», write «готово» here.
6. Read: `Artifact action=read path=index.html` saves the page; take the JSON in
   `<script type="application/json" id="answers">` (`values` maps field names to answers).

## Mobile (Nikita reads on a phone, 2026-10-11)
`build.py` appends a `<style id="af-mobile">` layer after the page's own styles (the viewport meta comes from the
Artifact skeleton). It keeps everything inside 390px: wide tables and `pre` scroll inside themselves, media never
exceeds the screen, `nav`/`.toc`/`[role=tablist]` wrap, inline `style="width…"` blocks and inline grid columns
collapse to one column under 700px, inputs/selects/textareas/buttons go full width with min-height 44px and 16px
text (no iOS zoom), radio/checkbox labels become 44px rows. Still write the page mobile-first:
- no fixed `width`/`min-width` in px on blocks or tables (use `max-width` and `minmax(0,1fr)`);
- wrap any table that can be wider than the screen in a scroll container;
- check at 390px before publishing: Playwright `viewport {width:390,height:844}, isMobile:true` on the built page
  (prepend `build.HEAD` for a local preview, since the Artifact tool adds the skeleton), then assert
  `document.documentElement.scrollWidth <= 390` and look at the screenshot.
To rebuild an already answered page: take its body from the live page's `const SRC` (strip from
`<style id="af-mobile">` / the answers script), pass the live answers JSON as the third argument.

## Pitfalls hit
- The owner's own save does not wake the publishing session.
- `publish` reloads the page, so anything after it in the handler never runs; the runtime sends the comment first.
- Republishing a page Nikita answered wipes his answers unless you pass them to `build.py` as the third
  argument. A publish refused "saved from inside the page" means exactly this: merge, then publish again.
- `comments` in its full form may ask the browser for permission on first use; Nikita must allow it.
- The page's own source is embedded as a JSON string; both placeholders are filled in one regex pass so
  answer text containing `__SRC__` or `</script>` cannot break the page (tested).

## No item comments (Nikita, 2026-10-28)
The «Комментарий» buttons on headings, list items and table rows were removed: Nikita did not use them. Questions
keep their own comment input and the general textarea.
Answers saved before that may hold `c:<key>` item comments: the page no longer shows them and a resend drops them, so
copy them out of the answers JSON before rebuilding such a page.

## Drafts (2026-10-11)
Unsent typing is saved per `document.title` in the viewer's `localStorage` on every input and restored on load when it
is newer than the saved answers, so a reload (a publish from elsewhere reloads every open view) does not wipe it. The
status line counts the answers being sent and saved. Pages built before 2026-10-11 need a rebuild to get it.
