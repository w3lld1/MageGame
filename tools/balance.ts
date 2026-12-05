// Night balance run (GDD Balance): bots play many matches without graphics; the report lists builds and parts by win
// rate and flags anything above 60 %. Usage: npm run balance -- [builds=60] [matchesPerBuild=20] [seed=1]
import { mkdirSync, writeFileSync } from 'node:fs';
import { rng } from '../src/bot/bot.ts';
import { simulateMatch } from '../src/bot/match.ts';
import { ARENAS } from '../src/rules/arena.ts';
import { randomBuild } from '../src/rules/random-build.ts';
import { PRESETS, encodeBuild, spellName, NAMES, type Build } from '../src/rules/spell.ts';

const [nBuilds = 60, perBuild = 20, seed = 1] = process.argv.slice(2).map(Number);
const rand = rng(seed);
const pool: Build[] = [...PRESETS, ...Array.from({ length: nBuilds }, (_, i) => randomBuild(rand, `R${i + 1}`))];
const stats = pool.map(() => ({ w: 0, l: 0, d: 0 }));
const part = new Map<string, { w: number; n: number }>();
const note = (key: string, won: number): void => {
  const p = part.get(key) ?? { w: 0, n: 0 };
  p.w += won;
  p.n++;
  part.set(key, p);
};
const t0 = Date.now();
let ticks = 0;
let matches = 0;
/** Per arena: matches, wins of the left mage, draws, game time; the arenas take turns. */
const arenaStats = ARENAS.map(() => ({ n: 0, left: 0, d: 0, ticks: 0 }));
for (let i = 0; i < pool.length; i++) {
  for (let k = 0; k < perBuild; k++) {
    let j = Math.floor(rand() * pool.length);
    if (j === i) j = (j + 1) % pool.length;
    const side = k % 2;
    const pair: [Build, Build] = side === 0 ? [pool[i], pool[j]] : [pool[j], pool[i]];
    const arena = matches % ARENAS.length;
    const r = simulateMatch(pair, seed * 100000 + matches, 0.7, undefined, arena);
    const as = arenaStats[arena];
    as.n++;
    as.ticks += r.ticks;
    if (r.winner === 0) as.left++; else if (r.winner === null) as.d++;
    matches++;
    ticks += r.ticks;
    const res = r.winner === null ? 0.5 : r.winner === side ? 1 : 0;
    if (res === 1) stats[i].w++; else if (res === 0) stats[i].l++; else stats[i].d++;
    if (res !== 0.5) {
      stats[j][res === 1 ? 'l' : 'w']++;
    } else stats[j].d++;
    for (const [b, won] of [[pool[i], res], [pool[j], 1 - res]] as const) {
      const seen = new Set<string>();
      for (const s of b.spells) {
        seen.add(`form:${s.form}`);
        seen.add(`element:${s.element}`);
        for (const m of s.mods) seen.add(`mod:${m}`);
      }
      seen.add(`movement:${b.movement}`);
      for (const key of seen) note(key, won);
    }
  }
}
const secs = (Date.now() - t0) / 1000;
const rate = (s: { w: number; l: number; d: number }): number => (s.w + s.d / 2) / Math.max(1, s.w + s.l + s.d);
const rows = pool.map((b, i) => ({ b, s: stats[i], r: rate(stats[i]) })).sort((a, b) => b.r - a.r);
const label = (key: string): string => {
  const [kind, v] = key.split(':') as [keyof typeof NAMES, string];
  return `${NAMES[kind] ? (NAMES[kind] as Record<string, string>)[v] : v} (${kind})`;
};
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
let md = `# Прогон баланса\n\nСид ${seed}, билдов ${pool.length} (3 пресета + ${nBuilds} случайных), матчей ${matches}, ` +
  `игрового времени ${(ticks / 60 / 3600).toFixed(1)} ч, расчёт ${secs.toFixed(1)} с.\n\n` +
  `Доля побед считает ничью за половину. Флаг ⚠ — больше 60% (GDD, Balance).\n\n## Детали\n\n| Деталь | Доля побед | Матчей |\n|---|---|---|\n`;
for (const [k, v] of [...part.entries()].sort((a, b) => b[1].w / b[1].n - a[1].w / a[1].n)) {
  const r = v.w / v.n;
  md += `| ${label(k)} | ${pct(r)}${r > 0.6 ? ' ⚠' : ''} | ${v.n} |\n`;
}
md += `\n## Арены\n\nАрены зеркальны, так что левый маг должен выигрывать около половины решённых матчей.\n\n| Арена | Матчей | Победы слева | Ничьи | Средний матч |\n|---|---|---|---|---|\n`;
for (const [i, a] of arenaStats.entries()) {
  md += `| ${ARENAS[i].name} | ${a.n} | ${pct(a.left / Math.max(1, a.n - a.d))} | ${pct(a.d / Math.max(1, a.n))} | ${(a.ticks / Math.max(1, a.n) / 60).toFixed(0)} с |\n`;
}
md += `\n## Пресеты\n\n| Пресет | Доля побед | П/П/Н |\n|---|---|---|\n`;
for (const row of rows.filter((x) => PRESETS.includes(x.b))) md += `| ${row.b.name} | ${pct(row.r)} | ${row.s.w}/${row.s.l}/${row.s.d} |\n`;
md += `\n## Билды выше 60%\n\n`;
const top = rows.filter((x) => x.r > 0.6);
md += top.length ? `| Билд | Код | Доля | Заклинания | Движение |\n|---|---|---|---|---|\n` : 'нет\n';
for (const row of top) md += `| ${row.b.name} | \`${encodeBuild(row.b)}\` | ${pct(row.r)} | ${row.b.spells.map(spellName).join('; ')} | ${NAMES.movement[row.b.movement]} |\n`;
md += `\n## Худшие 5 билдов\n\n| Билд | Доля | Заклинания |\n|---|---|---|\n`;
for (const row of rows.slice(-5)) md += `| ${row.b.name} | ${pct(row.r)} | ${row.b.spells.map(spellName).join('; ')} |\n`;
mkdirSync('production/balance', { recursive: true });
const out = `production/balance/report-seed${seed}.md`;
writeFileSync(out, md);
process.stdout.write(`${md}\nwritten ${out}\n`);
