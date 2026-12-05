// The build screen: 4 spells from parts + one movement, 12 modifier points, presets, saved builds and build codes.
import { BUILD_BUDGET, ELEMENTS, FORMS, MAX_MODS, MOD_COST, MODS, MOVEMENTS } from '../rules/data.ts';
import { NAMES, PRESETS, buildLink, buildPoints, decodeBuild, encodeBuild, spellCost, validateBuild, type Build } from '../rules/spell.ts';

const KEY = 'glyph.builds';

/** Everything stored, valid or not. Entries this version cannot read are kept, never overwritten. */
function loadStored(): unknown[] {
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
    const raw = JSON.parse(text ?? '[]') as unknown;
    if (Array.isArray(raw)) return raw;
  } catch (e) {
    console.warn('Glyph: saved builds are unreadable', e);
  }
  if (text) {
    try { localStorage.setItem(`${KEY}.corrupt`, text); } catch { /* storage unavailable: nothing more to keep */ }
  }
  return [];
}

/** The saved builds this version can play. */
export function loadBuilds(): Build[] {
  return loadStored().filter((b): b is Build => validateBuild(b).length === 0);
}

/** Saves the playable builds and keeps the unreadable entries. Returns false when the browser refuses storage. */
function saveBuilds(builds: Build[]): boolean {
  const unreadable = loadStored().filter((b) => validateBuild(b).length > 0);
  try {
    localStorage.setItem(KEY, JSON.stringify([...builds, ...unreadable]));
    return true;
  } catch (e) {
    console.warn('Glyph: cannot save builds', e);
    return false;
  }
}

/** Every build the player can pick: presets first, then saved ones. */
export function allBuilds(): Build[] {
  return [...PRESETS, ...loadBuilds()];
}

const clone = (b: Build): Build => JSON.parse(JSON.stringify(b)) as Build;

const FORM_HINT: Record<string, string> = {
  projectile: 'летит по прямой',
  beam: 'заряд 0,4 с, потом мгновенный удар; бьётся о блок',
  zone: 'мина в точке прицела, взрывается рядом с врагом',
  block: 'стена или платформа в точке прицела; прицел сбоку — стена, сверху/снизу — платформа',
  shield: 'отражает снаряды, окно 0,3 с',
};
const ELEMENT_HINT: Record<string, string> = { fire: 'горение, плавит лёд', ice: 'замедление, крепкие блоки', lightning: 'скорость, сбивает парение' };

/** Renders the builder into `root`. `onDone` returns to the menu. */
export function openBuilder(root: HTMLElement, onDone: () => void, start?: Build, note = ''): void {
  let b: Build = clone(start ?? PRESETS[0]);
  let message = note;
  const render = (): void => {
    const pts = buildPoints(b);
    const errors = validateBuild(b);
    const saved = loadBuilds();
    root.innerHTML = `
      <div class="panel builder">
        <h2>Конструктор билда</h2>
        <div class="row">
          <label>Основа: <select id="base">
            <option value="">— выбрать —</option>
            ${allBuilds().map((x, i) => `<option value="${i}">${esc(x.name)}${i < PRESETS.length ? ' (пресет)' : ''}</option>`).join('')}
          </select></label>
          <label>Имя: <input id="name" maxlength="24" value="${esc(b.name)}"></label>
          <span class="points ${pts > BUILD_BUDGET ? 'bad' : ''}">Очки: ${pts} / ${BUILD_BUDGET}</span>
        </div>
        ${b.spells.map((sp, i) => {
          const cost = spellCost(sp);
          return `<div class="spell el-${sp.element}">
            <div class="slot">${['ЛКМ', 'ПКМ', 'Q', 'E'][i]}</div>
            <div class="parts">
              <div>${FORMS.map((f) => `<button class="chip ${sp.form === f ? 'on' : ''}" data-s="${i}" data-form="${f}" title="${FORM_HINT[f]}">${NAMES.form[f]}</button>`).join('')}</div>
              <div>${ELEMENTS.map((e) => `<button class="chip el-${e} ${sp.element === e ? 'on' : ''}" data-s="${i}" data-el="${e}" title="${ELEMENT_HINT[e]}">${NAMES.element[e]}</button>`).join('')}</div>
              <div>${MODS.map((m) => {
                const on = sp.mods.includes(m);
                const blocked = !on && (sp.mods.length >= MAX_MODS || pts + MOD_COST[m] > BUILD_BUDGET);
                return `<button class="chip mod ${on ? 'on' : ''}" ${blocked ? 'disabled' : ''} data-s="${i}" data-mod="${m}">${NAMES.mod[m]} ${MOD_COST[m]}</button>`;
              }).join('')}</div>
            </div>
            <div class="cost">мана ${cost.mana}<br>перезарядка ${cost.cooldown.toFixed(2)} с</div>
          </div>`;
        }).join('')}
        <div class="row">Движение:
          ${MOVEMENTS.map((m) => `<button class="chip ${b.movement === m ? 'on' : ''}" data-move="${m}">${NAMES.movement[m]}</button>`).join('')}
        </div>
        <div class="row">
          <span>Код билда: <code id="code">${errors.length ? '—' : encodeBuild(b)}</code></span>
          <button id="copy" ${errors.length ? 'disabled' : ''}>Скопировать</button>
          <button id="link" ${errors.length ? 'disabled' : ''}>Ссылка</button>
          <input id="import" placeholder="вставь код друга" maxlength="9" size="12">
          <button id="load">Открыть</button>
        </div>
        ${errors.length ? `<div class="bad">${errors.map(esc).join('<br>')}</div>` : ''}
        ${message ? `<div class="msg">${esc(message)}</div>` : ''}
        <div class="row">
          <button id="save" ${errors.length ? 'disabled' : ''}>Сохранить</button>
          ${saved.some((x) => x.name === b.name) ? '<button id="delete">Удалить</button>' : ''}
          <button id="back">Назад в меню</button>
        </div>
        <p class="hint">Каждое очко модификатора поднимает цену маны на 15% и перезарядку на 12%. Ответы: щит бьёт снаряд,
        блок бьёт луч, огонь бьёт блок, рывок уходит от зоны.</p>
      </div>`;
    root.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((el) => el.addEventListener('click', () => {
      b.spells[+el.dataset.s!].form = el.dataset.form as Build['spells'][number]['form'];
      render();
    }));
    root.querySelectorAll<HTMLButtonElement>('[data-el]').forEach((el) => el.addEventListener('click', () => {
      b.spells[+el.dataset.s!].element = el.dataset.el as Build['spells'][number]['element'];
      render();
    }));
    root.querySelectorAll<HTMLButtonElement>('[data-mod]').forEach((el) => el.addEventListener('click', () => {
      const sp = b.spells[+el.dataset.s!];
      const m = el.dataset.mod as Build['spells'][number]['mods'][number];
      sp.mods = sp.mods.includes(m) ? sp.mods.filter((x) => x !== m) : [...sp.mods, m];
      render();
    }));
    root.querySelectorAll<HTMLButtonElement>('[data-move]').forEach((el) => el.addEventListener('click', () => {
      b.movement = el.dataset.move as Build['movement'];
      render();
    }));
    const q = <T extends HTMLElement>(id: string): T | null => root.querySelector<T>(`#${id}`);
    q<HTMLSelectElement>('base')?.addEventListener('change', (e) => {
      const v = (e.target as HTMLSelectElement).value;
      if (v === '') return;
      const i = Number(v);
      const src = allBuilds()[i];
      if (src) { b = clone(src); if (i < PRESETS.length) b.name = `${src.name} (моя)`; message = ''; render(); }
    });
    q<HTMLInputElement>('name')?.addEventListener('input', (e) => { b.name = (e.target as HTMLInputElement).value || 'Без имени'; });
    q('copy')?.addEventListener('click', async () => {
      const code = encodeBuild(b);
      try {
        await navigator.clipboard.writeText(code);
        message = `Код ${code} скопирован`;
      } catch {
        message = `Скопируй код вручную: ${code}`;
      }
      render();
    });
    q('link')?.addEventListener('click', async () => {
      const link = buildLink(location.href, b);
      try {
        await navigator.clipboard.writeText(link);
        message = 'Ссылка на билд скопирована: друг откроет её и увидит билд в конструкторе';
      } catch {
        message = `Скопируй ссылку вручную: ${link}`;
      }
      render();
    });
    q('load')?.addEventListener('click', () => {
      const code = q<HTMLInputElement>('import')?.value ?? '';
      const got = decodeBuild(code, `Билд ${code}`);
      message = got ? 'Билд открыт по коду' : 'Код не подходит';
      if (got) b = got;
      render();
    });
    q('save')?.addEventListener('click', () => {
      if (PRESETS.some((p) => p.name === b.name)) b.name = `${b.name} (моя)`;
      const list = loadBuilds().filter((x) => x.name !== b.name);
      list.push(clone(b));
      message = saveBuilds(list) ? `Сохранено: ${b.name}` : 'Не удалось сохранить: хранилище браузера недоступно';
      render();
    });
    q('delete')?.addEventListener('click', () => {
      message = saveBuilds(loadBuilds().filter((x) => x.name !== b.name)) ? 'Удалено' : 'Не удалось удалить: хранилище браузера недоступно';
      render();
    });
    q('back')?.addEventListener('click', onDone);
  };
  render();
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}
