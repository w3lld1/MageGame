#!/usr/bin/env python3
"""Turn an HTML page body with <form id="answer-form"> into an Artifact page whose answers reach Claude.

Usage: python3 build.py body.html out.html [answers.json]
Publish out.html with the Artifact tool and capabilities {"artifact": {}, "comments": {}}.
See README.md next to this file.
"""
import json, sys

HEAD = ('<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">'
        '<style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}'
        'html{scroll-padding-top:env(safe-area-inset-top,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000}'
        'img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>')


# Mobile layer (Nikita reads on a phone, 2026-10-11). Appended after the page's own styles so it wins on
# equal specificity: nothing may be wider than the screen; wide tables and code scroll inside themselves.
MOBILE_CSS = """<style id="af-mobile">
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{overflow-wrap:anywhere}
img,video,svg,canvas,iframe,embed,object{max-width:100%;height:auto}
pre{max-width:100%;overflow-x:auto;white-space:pre}
:not(pre)>code{overflow-wrap:anywhere}
nav,[role=tablist],.tabs,.toc{display:flex;flex-wrap:wrap;gap:.25rem .5rem}
@media (max-width:700px){
  body :is(div,section,article,main,header,footer,aside,form,fieldset,details,figure,p,ul,ol,dl,blockquote,nav){max-width:100%!important;min-width:0}
  body :is(div,section,article,main,aside,form)[style*="width"]{width:auto!important}
  table{display:block;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
  input:not([type=radio]):not([type=checkbox]),select,textarea,button,.btn{width:100%;min-height:44px;font-size:16px}
  input[type=radio],input[type=checkbox]{width:22px;height:22px;flex:none}
  label:has(>input[type=radio]),label:has(>input[type=checkbox]){display:flex;align-items:center;gap:.5rem;min-height:44px}
  summary{min-height:44px;display:flex;align-items:center}
  :is(nav,[role=tablist],.tabs,.toc) :is(a,button){min-height:44px;display:inline-flex;align-items:center;width:auto}
  [style*="grid-template-columns"]{grid-template-columns:1fr!important}
}
</style>"""

RUNTIME = r"""
<script type="application/json" id="answers">__ANSWERS__</script>
<script>
(function(){
  // Answer form runtime (.claude/skills/html-plan-reports/answer-form). Saves answers into the page
  // (artifact.publish) and sends them to Claude as a comment (comments.sendToClaude).
  const SRC = __SRC__;
  const HEAD = HEAD_JSON;
  const enc = v => JSON.stringify(v).replace(/</g, '\\u003c');
  const form = document.getElementById('answer-form');
  if (!form) return;
  const fields = name => [...form.elements].filter(el => el.name === name);
  const btn = form.querySelector('[type=submit]');
  let status = document.getElementById('answer-status');
  if (!status) { status = document.createElement('p'); status.id = 'answer-status'; status.setAttribute('aria-live', 'polite'); form.appendChild(status); }
  const say = t => { status.textContent = t; };
  let prev = null;
  try { prev = JSON.parse(document.getElementById('answers').textContent); } catch (e) {}
  function apply(values) {
    for (const [name, v] of Object.entries(values)) {
      const vals = Array.isArray(v) ? v : [v];
      fields(name).forEach(el => {
        if (el.type === 'radio' || el.type === 'checkbox') el.checked = vals.includes(el.value);
        else el.value = vals[0] || '';
      });
    }
  }
  // Unsent typing survives a reload (a publish from elsewhere reloads every open view): kept per page in
  // this browser until it is sent.
  const DRAFT = 'af-draft:' + document.title;
  const saveDraft = () => { try { localStorage.setItem(DRAFT, JSON.stringify(collect())); } catch (e) {} };
  form.addEventListener('input', saveDraft); form.addEventListener('change', saveDraft);
  document.addEventListener('input', e => { if (e.target.form === form && !form.contains(e.target)) saveDraft(); });
  const count = values => 'ответов: ' + Object.entries(values).filter(([k, v]) => !k.startsWith('c:') && [].concat(v).join('').trim()).length;
  if (prev && prev.values) {
    apply(prev.values);
    let told = null; try { told = sessionStorage.getItem('af-told'); sessionStorage.removeItem('af-told'); } catch (e) {}
    const when = new Date(prev.sentAt).toLocaleString('ru-RU', {day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'});
    say('Ответы отправлены ' + when + ' (' + count(prev.values) + ').' + (told === '1' ? ' Claude получил их.' : told ? ' Сигнал Claude не ушёл (' + told + '): напиши в тред «готово».' : '') + ' Можно поменять и отправить ещё раз.');
  }
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem(DRAFT) || 'null'); } catch (e) {}
  if (draft && draft.values && (!prev || !prev.sentAt || draft.sentAt > prev.sentAt)) {
    apply(draft.values);
    say('Восстановлен неотправленный черновик (' + count(draft.values) + '). Нажми «Отправить ответы».');
  } else if (draft) { try { localStorage.removeItem(DRAFT); } catch (e) {} } // sent since: the saved answers win
  function labelFor(name) {
    const el = fields(name)[0];
    const box = el && el.closest('[data-question]');
    if (box) return box.getAttribute('data-question');
    const fs = el && el.closest('fieldset'); const lg = fs && fs.querySelector('legend');
    if (lg) return lg.textContent.trim();
    const lb = el && el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
    return lb ? lb.textContent.trim() : name;
  }
  function collect() {
    const values = {};
    for (const [k, v] of new FormData(form).entries()) {
      if (typeof v !== 'string') continue;
      if (k in values) values[k] = [].concat(values[k], v); else values[k] = v;
    }
    return { sentAt: new Date().toISOString(), values };
  }
  const asText = a => Object.entries(a.values).filter(([, v]) => String(v).trim()).map(([k, v]) => labelFor(k) + ' — ' + [].concat(v).join(', ')).join('; ');
  let artifact = null, comments = null, canSend = 'off';
  const use = n => (window.claude && window.claude.use ? window.claude.use(n) : Promise.resolve(null)).catch(() => null);
  use('artifact').then(a => { artifact = a; });
  use('comments').then(c => { comments = c; if (c) c.canSendToClaude().then(v => { canSend = v; }).catch(() => {}); });
  async function fallback(a) {
    try { await navigator.clipboard.writeText(asText(a)); say('Отправить отсюда нельзя. Ответы скопированы, вставь их в тред.'); }
    catch (e) { say('Отправить отсюда нельзя. Перепиши ответы в тред: ' + asText(a)); }
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const a = collect();
    if (!asText(a)) { say('Заполни хотя бы один ответ.'); return; }
    if (btn) btn.disabled = true;
    say('Отправляю ' + count(a.values) + '…');
    let told = false, why = comments ? '' : 'comments-null';
    if (comments) {
      if (canSend !== 'available') canSend = await comments.canSendToClaude().catch(err => 'err:' + (err && err.code));
      if (canSend === 'available') {
        try {
          const anchor = await comments.anchorFor(btn || form);
          const text = ('Ответы (' + document.title + '): ' + asText(a)).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 3000);
          await comments.sendToClaude({ anchor, text });
          told = true;
        } catch (err) { why = 'send:' + (err && err.code); }
      } else why = 'can:' + canSend;
    }
    if (!artifact) { if (btn) btn.disabled = false; if (told) say('Отправлено Claude. В странице ответы не сохранились.'); else fallback(a); return; }
    try { sessionStorage.setItem('af-told', told ? '1' : why || '0'); } catch (e) {}
    const html = HEAD + SRC.replace(/__(SRC|ANSWERS)__/g, (m, k) => k === 'SRC' ? enc(SRC) : enc(a)) + '<\/body><\/html>';
    try { await artifact.publish(html); say('Отправлено (' + count(a.values) + ').'); }
    catch (err) {
      if (btn) btn.disabled = false;
      if (told) { say('Claude получил ответы, но в странице они не сохранились.'); return; }
      if (err && err.code === 'conflict') { say('Страница обновилась, отправь ещё раз.'); return; }
      if (err && err.code === 'rate_limited') { say('Слишком часто, попробуй через минуту.'); return; }
      fallback(a);
    }
  });
})();
</script>
"""

def build(body, answers=None):
    if '__SRC__' in body or '__ANSWERS__' in body:
        sys.exit('body must not contain __SRC__ or __ANSWERS__')
    runtime = RUNTIME.replace('HEAD_JSON', json.dumps(HEAD).replace('<', '\\u003c'))
    src = body.rstrip() + '\n' + MOBILE_CSS + '\n' + runtime
    js = lambda v: json.dumps(v, ensure_ascii=False).replace('<', '\\u003c')
    out = src.replace('__SRC__', js(src), 1)
    return out.replace('>__ANSWERS__<', '>' + js(answers) + '<', 1)

if __name__ == '__main__':
    body = open(sys.argv[1], encoding='utf-8').read()
    answers = json.load(open(sys.argv[3], encoding='utf-8')) if len(sys.argv) > 3 else None
    open(sys.argv[2], 'w', encoding='utf-8').write(build(body, answers))
