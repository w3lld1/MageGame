// The combat rules: one deterministic module for the client, a future room server and the bots.
// No DOM, no Math.random: the same inputs always give the same match.
import { ARENAS, BOUNDS, arenaOf, overlaps, pointIn, type Rect } from './arena.ts';
import {
  ARENA, BEAM, BLOCK, DT, ELEMENT_FX, MAGE, MOD_FX, MOVEMENT, PROJECTILE, ROUND, SHIELD, ZONE,
  type Element,
} from './data.ts';
import { spellCost, type Build, type Spell } from './spell.ts';

/** What one player does during one tick. Aim is a world point. */
export interface Input {
  mx: number; // -1..1
  jump: boolean;
  dash: boolean;
  aimX: number;
  aimY: number;
  cast: [boolean, boolean, boolean, boolean]; // held
}

/** An idle input. Frozen: spread it and give a new `cast` array before changing casts. */
export const NO_INPUT: Readonly<Input> = Object.freeze({ mx: 0, jump: false, dash: false, aimX: 0, aimY: 0, cast: Object.freeze([false, false, false, false]) as Input['cast'] });

/** A spell being charged: beam telegraph or a held "charge" modifier. */
export interface Casting {
  slot: number;
  t: number;
  need: number; // seconds until it fires by itself (beam charge), 0 = fires on release
  max: number; // the hold limit
  aimX: number;
  aimY: number;
}

export interface Mage {
  id: number;
  build: Build;
  x: number; // centre of the hitbox
  y: number; // feet
  vx: number;
  vy: number;
  hp: number;
  mana: number;
  stamina: number;
  dashCharges: number;
  dashTimer: number;
  cooldowns: number[];
  grounded: boolean;
  wallDir: number; // -1 wall on the left, 1 on the right, 0 none
  facing: number;
  hovering: boolean;
  burnT: number;
  slowT: number;
  shockT: number;
  invulnT: number;
  shieldT: number;
  shieldSpell: Spell | null;
  casting: Casting | null;
  hurtT: number;
  castFlash: number; // seconds since the last cast, for animation
  lastCastForm: Spell['form'] | null;
  prev: Input;
  aimX: number;
  aimY: number;
}

export interface Projectile {
  id: number;
  owner: number;
  spell: Spell;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  bounces: number;
  bounced: number;
  life: number;
  age: number;
  homing: boolean;
  explode: boolean;
}

export interface Zone {
  id: number;
  owner: number;
  spell: Spell;
  x: number;
  y: number;
  arm: number;
  fuse: number;
  radius: number;
  damage: number;
  rearm: boolean;
  drift: boolean;
}

export interface Lingering {
  id: number;
  owner: number;
  element: Element;
  x: number;
  y: number;
  radius: number;
  t: number;
  statusCd: number;
}

export interface Block extends Rect {
  id: number;
  owner: number;
  element: Element;
  hp: number;
  maxHp: number;
  life: number;
  explode: boolean;
  drift: boolean;
  contactCd: [number, number]; // per mage
}

/** Why a pressed spell did not fire: it cools down, the mana is short, another spell is being cast, or the place is taken. */
export type Denial = 'cooldown' | 'mana' | 'busy' | 'place';
/** What stopped a shot: the enemy, the enemy's dash (no damage), a player's block, the arena's stone, or nothing at
 * all; `bounce` is the stone a beam goes on from. */
export type ShotEnd = 'mage' | 'dodge' | 'block' | 'wall' | 'air' | 'bounce';

/** Things the client draws or plays a sound for. The rules never read them back. */
export type GameEvent =
  | { type: 'cast'; mage: number; form: Spell['form']; element: Element; x: number; y: number }
  | { type: 'fizzle'; mage: number; slot: number; why: Denial }
  | { type: 'hit'; mage: number; damage: number; element: Element | 'lava'; x: number; y: number }
  | { type: 'explode'; x: number; y: number; radius: number; element: Element }
  | { type: 'beam'; x1: number; y1: number; x2: number; y2: number; element: Element; owner: number; on: ShotEnd }
  | { type: 'reflect'; x: number; y: number; element: Element }
  | { type: 'blockHit'; x: number; y: number; element: Element }
  | { type: 'blockBreak'; block: Block }
  | { type: 'dash'; mage: number; x1: number; y1: number; x2: number; y2: number }
  | { type: 'jump'; mage: number; x: number; y: number; wall: number }
  | { type: 'land'; mage: number; x: number; y: number }
  | { type: 'projectileEnd'; x: number; y: number; element: Element; owner: number; on: ShotEnd }
  | { type: 'death'; mage: number; x: number; y: number }
  | { type: 'round'; winner: number | null }
  | { type: 'match'; winner: number | null };

export type Phase = 'intro' | 'fight' | 'outro' | 'over';

export interface State {
  arena: number;
  tick: number;
  phase: Phase;
  phaseT: number;
  time: number; // fight time of the round
  round: number;
  wins: [number, number];
  roundWinner: number | null;
  matchWinner: number | null;
  matchOver: boolean; // true also for a drawn match
  lavaY: number;
  mages: Mage[];
  projectiles: Projectile[];
  zones: Zone[];
  lingering: Lingering[];
  blocks: Block[];
  nextId: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function mageRect(m: Mage): Rect {
  return { x: m.x - MAGE.hitW / 2, y: m.y - MAGE.hitH, w: MAGE.hitW, h: MAGE.hitH };
}

export function mageCenter(m: Mage): { x: number; y: number } {
  return { x: m.x, y: m.y - MAGE.hitH / 2 };
}

type MovementStat = 'hoverDrain' | 'hoverRise' | 'wallSlide' | 'wallJumpX' | 'wallJumpY' | 'wallJumpStamina' | 'dashCharges';

function movementStat(m: Mage, key: MovementStat, base: number): number {
  const table: Partial<Record<MovementStat, number>> = MOVEMENT[m.build.movement];
  return table[key] ?? base;
}

function newMage(id: number, build: Build, arena: number): Mage {
  const spawn = arenaOf({ arena }).spawns[id];
  return {
    id, build, x: spawn.x, y: spawn.y, vx: 0, vy: 0,
    hp: MAGE.hp, mana: MAGE.mana, stamina: MAGE.stamina,
    dashCharges: 0, dashTimer: 0, cooldowns: [0, 0, 0, 0],
    grounded: true, wallDir: 0, facing: id === 0 ? 1 : -1, hovering: false,
    burnT: 0, slowT: 0, shockT: 0, invulnT: 0, shieldT: 0, shieldSpell: null, casting: null,
    hurtT: 0, castFlash: 9, lastCastForm: null, prev: NO_INPUT, aimX: spawn.x, aimY: spawn.y - 8,
  };
}

/** A fresh match between two builds on arena `arena` (an index into ARENAS; out of range means the first). */
export function createGame(builds: [Build, Build], arena = 0): State {
  const s: State = {
    arena: Number.isInteger(arena) && arena >= 0 && arena < ARENAS.length ? arena : 0,
    tick: 0, phase: 'intro', phaseT: 0, time: 0, round: 1, wins: [0, 0], roundWinner: null, matchWinner: null, matchOver: false,
    lavaY: ROUND.lavaFrom, mages: [], projectiles: [], zones: [], lingering: [], blocks: [], nextId: 1,
  };
  s.mages = builds.map((b, i) => newMage(i, b, s.arena));
  resetRound(s);
  return s;
}

function resetRound(s: State): void {
  s.mages = s.mages.map((m) => newMage(m.id, m.build, s.arena));
  for (const m of s.mages) m.dashCharges = movementStat(m, 'dashCharges', MAGE.dashCharges);
  s.projectiles = [];
  s.zones = [];
  s.lingering = [];
  s.blocks = [];
  s.time = 0;
  s.lavaY = ROUND.lavaFrom;
  s.phase = 'intro';
  s.phaseT = 0;
  s.roundWinner = null;
}

/** Solid rectangles for movement and projectiles. */
function solids(s: State): Rect[] {
  return [...arenaOf(s).platforms, ...s.blocks];
}

/** No wall, floor or block between two points, sampled every 2 wu; the end points themselves are not checked. */
export function lineClear(s: State, x1: number, y1: number, x2: number, y2: number): boolean {
  const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 2);
  for (let i = 1; i < n; i++) if (solidAt(s, x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n)) return false;
  return true;
}

function solidAt(s: State, px: number, py: number): Rect | null {
  if (px < 0 || px >= ARENA.w || py < 0) return BOUNDS;
  for (const r of arenaOf(s).platforms) if (pointIn(px, py, r)) return r;
  for (const b of s.blocks) if (pointIn(px, py, b)) return b;
  return null;
}

function rectBlocked(s: State, r: Rect): boolean {
  if (r.x < 0 || r.x + r.w > ARENA.w || r.y < 0) return true;
  for (const o of solids(s)) if (overlaps(r, o)) return true;
  return false;
}

/** Advances the game by one tick. Returns the events of this tick. */
export function step(s: State, inputs: [Input, Input]): GameEvent[] {
  const ev: GameEvent[] = [];
  s.tick++;
  s.phaseT += DT;
  if (s.phase === 'over') return ev;
  if (s.phase === 'intro') {
    if (s.phaseT >= ROUND.introTime) { s.phase = 'fight'; s.phaseT = 0; }
    for (const m of s.mages) { m.aimX = inputs[m.id].aimX; m.aimY = inputs[m.id].aimY; m.prev = inputs[m.id]; }
    return ev;
  }
  const fighting = s.phase === 'fight';
  if (fighting) {
    s.time += DT;
    if (s.time > ROUND.lavaStart) {
      const k = clamp((s.time - ROUND.lavaStart) / (ROUND.length - ROUND.lavaStart), 0, 1);
      s.lavaY = ROUND.lavaFrom + (ROUND.lavaTo - ROUND.lavaFrom) * k;
    }
  }
  // Alternate the update order so neither side always acts first.
  const order = s.tick % 2 ? [s.mages[1], s.mages[0]] : s.mages;
  for (const m of order) {
    const inp = fighting && m.hp > 0 ? inputs[m.id] : { ...NO_INPUT, aimX: m.aimX, aimY: m.aimY };
    updateMage(s, m, inp, ev);
    m.prev = inp;
  }
  updateProjectiles(s, ev);
  updateZones(s, ev);
  updateBlocks(s, ev);
  updateLingering(s, ev);
  if (fighting) checkRoundEnd(s, ev);
  else if (s.phase === 'outro' && s.phaseT >= ROUND.outroTime) {
    if (s.matchWinner !== null || s.matchOver) { s.phase = 'over'; s.phaseT = 0; }
    else { s.round++; resetRound(s); }
  }
  return ev;
}

function checkRoundEnd(s: State, ev: GameEvent[]): void {
  const [a, b] = s.mages;
  let done = false;
  let winner: number | null = null;
  if (a.hp <= 0 || b.hp <= 0) {
    done = true;
    winner = a.hp <= 0 && b.hp <= 0 ? null : a.hp <= 0 ? 1 : 0;
    for (const m of s.mages) if (m.hp <= 0) ev.push({ type: 'death', mage: m.id, ...mageCenter(m) });
  } else if (s.time >= ROUND.length) {
    done = true;
    winner = a.hp === b.hp ? null : a.hp > b.hp ? 0 : 1;
  }
  if (!done) return;
  s.roundWinner = winner;
  if (winner !== null) s.wins[winner]++;
  ev.push({ type: 'round', winner });
  if (winner !== null && s.wins[winner] >= ROUND.winsToMatch) {
    s.matchWinner = winner;
    ev.push({ type: 'match', winner });
  } else if (s.round >= ROUND.maxRounds) {
    // Too many draws: the match ends on the score, or as a draw.
    const [w0, w1] = s.wins;
    s.matchWinner = w0 === w1 ? null : w0 > w1 ? 0 : 1;
    s.matchOver = true;
    ev.push({ type: 'match', winner: s.matchWinner });
  }
  s.phase = 'outro';
  s.phaseT = 0;
}

function damage(s: State, m: Mage, amount: number, element: Element | 'lava', ev: GameEvent[], status = true): void {
  if (m.hp <= 0 || s.phase !== 'fight') return;
  if (element !== 'lava' && m.invulnT > 0) return;
  m.hp = Math.max(0, m.hp - amount);
  if (status || amount >= 1) m.hurtT = 0.25;
  const c = mageCenter(m);
  ev.push({ type: 'hit', mage: m.id, damage: amount, element, x: c.x, y: c.y });
  if (status && element !== 'lava') applyStatus(m, element);
}

/** A status from a hit: refreshes the timer; lightning also takes stamina once per application. */
function applyStatus(m: Mage, element: Element): void {
  if (element === 'fire') m.burnT = ELEMENT_FX.fire.burnTime;
  else if (element === 'ice') m.slowT = ELEMENT_FX.ice.slowTime;
  else {
    m.shockT = ELEMENT_FX.lightning.shockTime;
    m.stamina = Math.max(0, m.stamina - ELEMENT_FX.lightning.shockStamina);
  }
}

// ---------------------------------------------------------------- movement

function updateMage(s: State, m: Mage, inp: Input, ev: GameEvent[]): void {
  m.aimX = inp.aimX;
  m.aimY = inp.aimY;
  for (let i = 0; i < 4; i++) m.cooldowns[i] = Math.max(0, m.cooldowns[i] - DT);
  m.burnT = Math.max(0, m.burnT - DT);
  m.slowT = Math.max(0, m.slowT - DT);
  m.shockT = Math.max(0, m.shockT - DT);
  m.invulnT = Math.max(0, m.invulnT - DT);
  m.hurtT = Math.max(0, m.hurtT - DT);
  m.shieldT = Math.max(0, m.shieldT - DT);
  m.castFlash += DT;
  if (m.hp <= 0) {
    m.vy = Math.min(m.vy + MAGE.gravity * DT, MAGE.maxFall);
    moveMage(s, m, ev);
    return;
  }
  m.mana = Math.min(MAGE.mana, m.mana + MAGE.manaRegen * DT);
  if (m.burnT > 0) damage(s, m, ELEMENT_FX.fire.burnDps * DT, 'fire', ev, false);

  const maxCharges = movementStat(m, 'dashCharges', MAGE.dashCharges);
  if (m.dashCharges < maxCharges) {
    m.dashTimer += DT;
    if (m.dashTimer >= MAGE.dashRecharge) { m.dashTimer = 0; m.dashCharges++; }
  }

  const slow = m.slowT > 0 ? ELEMENT_FX.ice.slow : 1;
  const castSlow = m.casting ? 0.7 : 1;
  const target = clamp(inp.mx, -1, 1) * MAGE.runSpeed * slow * castSlow;
  const accel = MAGE.accel * (m.grounded ? 1 : MAGE.airControl);
  if (inp.mx !== 0) m.vx += clamp(target - m.vx, -accel * DT, accel * DT);
  else if (m.grounded) m.vx += clamp(-m.vx, -MAGE.friction * DT, MAGE.friction * DT);
  else m.vx += clamp(-m.vx, -MAGE.friction * 0.25 * DT, MAGE.friction * 0.25 * DT);
  const aimDx = inp.aimX - m.x;
  if (Math.abs(aimDx) > 0.5) m.facing = Math.sign(aimDx);

  const jumpEdge = inp.jump && !m.prev.jump;
  m.vy = Math.min(m.vy + MAGE.gravity * DT, MAGE.maxFall);
  if (jumpEdge && m.grounded) {
    m.vy = -MAGE.jumpSpeed;
    m.grounded = false;
    ev.push({ type: 'jump', mage: m.id, x: m.x, y: m.y, wall: 0 });
  } else if (jumpEdge && m.wallDir !== 0) {
    const wx = movementStat(m, 'wallJumpX', MAGE.wallJumpX);
    m.vx = -m.wallDir * wx;
    m.vy = -movementStat(m, 'wallJumpY', MAGE.wallJumpY);
    m.stamina = Math.min(MAGE.stamina, m.stamina + movementStat(m, 'wallJumpStamina', 0));
    ev.push({ type: 'jump', mage: m.id, x: m.x, y: m.y, wall: m.wallDir });
  }
  m.hovering = false;
  if (inp.jump && !m.grounded && !jumpEdge && m.stamina > 0 && m.shockT <= 0) {
    const rise = movementStat(m, 'hoverRise', MAGE.hoverRise);
    if (m.vy > -rise) {
      m.vy = Math.max(m.vy - MAGE.hoverAccel * DT, -rise);
      m.stamina = Math.max(0, m.stamina - movementStat(m, 'hoverDrain', MAGE.hoverDrain) * DT);
      m.hovering = true;
    }
  }
  const slide = movementStat(m, 'wallSlide', 0);
  if (slide > 0 && m.wallDir !== 0 && !m.grounded && Math.sign(inp.mx) === m.wallDir && m.vy > slide) m.vy = slide;

  if (inp.dash && !m.prev.dash && m.dashCharges > 0) dash(s, m, inp, ev);

  moveMage(s, m, ev);
  if (m.grounded) m.stamina = Math.min(MAGE.stamina, m.stamina + MAGE.staminaRegen * DT);

  if (m.y > s.lavaY) {
    damage(s, m, ROUND.lavaDps * DT, 'lava', ev, false);
    m.vy = -ROUND.lavaBounce;
    m.burnT = Math.max(m.burnT, 0.5);
  }
  updateCasting(s, m, inp, ev);
}

function dash(s: State, m: Mage, inp: Input, ev: GameEvent[]): void {
  const c = mageCenter(m);
  let dx = inp.aimX - c.x;
  let dy = inp.aimY - c.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.01) { dx = m.facing; dy = 0; } else { dx /= len; dy /= len; }
  const x1 = m.x;
  const y1 = m.y;
  const steps = Math.ceil(MAGE.dashDist / 0.5);
  for (let i = 0; i < steps; i++) {
    const nx = m.x + dx * 0.5;
    const ny = m.y + dy * 0.5;
    if (rectBlocked(s, { x: nx - MAGE.hitW / 2, y: ny - MAGE.hitH, w: MAGE.hitW, h: MAGE.hitH })) break;
    m.x = nx;
    m.y = ny;
  }
  m.vx = dx * 30;
  m.vy = dy * 30;
  m.dashCharges--;
  m.invulnT = MAGE.dashInvuln;
  ev.push({ type: 'dash', mage: m.id, x1, y1, x2: m.x, y2: m.y });
}

function moveMage(s: State, m: Mage, ev: GameEvent[]): void {
  const wasGrounded = m.grounded;
  const sub = 3;
  m.grounded = false;
  for (let i = 0; i < sub; i++) {
    const nx = m.x + (m.vx * DT) / sub;
    if (!rectBlocked(s, { x: nx - MAGE.hitW / 2, y: m.y - MAGE.hitH, w: MAGE.hitW, h: MAGE.hitH })) m.x = nx;
    else m.vx = 0;
    const ny = m.y + (m.vy * DT) / sub;
    if (!rectBlocked(s, { x: m.x - MAGE.hitW / 2, y: ny - MAGE.hitH, w: MAGE.hitW, h: MAGE.hitH })) m.y = ny;
    else {
      if (m.vy > 0) m.grounded = true;
      m.vy = 0;
    }
  }
  if (!m.grounded && m.vy >= 0) {
    // Standing exactly on a surface: probe a hair below the feet.
    m.grounded = rectBlocked(s, { x: m.x - MAGE.hitW / 2, y: m.y - MAGE.hitH + 0.05, w: MAGE.hitW, h: MAGE.hitH });
    if (m.grounded) m.vy = 0;
  }
  const probe = (dir: number): boolean =>
    rectBlocked(s, { x: m.x - MAGE.hitW / 2 + dir * 0.4, y: m.y - MAGE.hitH + 1, w: MAGE.hitW, h: MAGE.hitH - 2 });
  m.wallDir = m.grounded ? 0 : probe(1) ? 1 : probe(-1) ? -1 : 0;
  if (m.grounded && !wasGrounded) ev.push({ type: 'land', mage: m.id, x: m.x, y: m.y });
}

// ---------------------------------------------------------------- casting

function enemyOf(s: State, id: number): Mage {
  return s.mages[1 - id];
}

function updateCasting(s: State, m: Mage, inp: Input, ev: GameEvent[]): void {
  const c = m.casting;
  if (c) {
    deny(m, inp, c.slot, ev);
    c.t += DT;
    const spell = m.build.spells[c.slot];
    const held = inp.cast[c.slot];
    if (spell.form === 'shield') {
      // A held charged shield stays up while mana lasts.
      m.mana = Math.max(0, m.mana - SHIELD.holdManaPerSec * DT);
      m.shieldT = Math.max(m.shieldT, DT * 2);
      if (!held || c.t >= c.max || m.mana <= 0) { m.casting = null; m.shieldT = SHIELD.window; }
      return;
    }
    const auto = c.need > 0 && c.t >= c.need && !spell.mods.includes('charge');
    const releasedAfterNeed = !held && c.t >= c.need;
    if (auto || releasedAfterNeed || c.t >= c.max) {
      const power = chargeOf(c, spell);
      if (!release(s, m, spell, c.aimX, c.aimY, power, ev)) refund(m, c.slot, ev);
      m.casting = null;
    }
    return;
  }
  for (let slot = 0; slot < 4; slot++) {
    if (!inp.cast[slot] || m.prev.cast[slot]) continue;
    const spell = m.build.spells[slot];
    const cost = spellCost(spell);
    if (m.cooldowns[slot] > 0 || m.mana < cost.mana) { ev.push({ type: 'fizzle', mage: m.id, slot, why: m.cooldowns[slot] > 0 ? 'cooldown' : 'mana' }); continue; }
    m.mana -= cost.mana;
    m.cooldowns[slot] = cost.cooldown;
    const charge = spell.mods.includes('charge');
    const fast = spell.mods.includes('fast');
    let need = 0;
    if (spell.form === 'beam') {
      need = BEAM.charge * (fast ? MOD_FX.fastCharge : 1) * (spell.element === 'lightning' ? ELEMENT_FX.lightning.beamCharge : 1);
    }
    const aimX = inp.aimX;
    const aimY = inp.aimY;
    if (spell.form === 'shield') {
      m.shieldSpell = spell;
      m.shieldT = SHIELD.window + (fast ? MOD_FX.fastShieldWindow : 0);
      if (charge) m.casting = { slot, t: 0, need: 0, max: SHIELD.holdMax, aimX, aimY };
      castEvent(m, spell, ev);
    } else if (need > 0 || charge) {
      m.casting = { slot, t: 0, need, max: need + (charge ? MOD_FX.chargeMax : 0), aimX, aimY };
    } else {
      if (!release(s, m, spell, aimX, aimY, 0, ev)) refund(m, slot, ev);
    }
    deny(m, inp, slot, ev, slot + 1);
    break;
  }
}

/** One spell at a time: presses of other slots while `active` is being cast are lost, and the player is told so. */
function deny(m: Mage, inp: Input, active: number, ev: GameEvent[], from = 0): void {
  for (let slot = from; slot < 4; slot++) {
    if (slot !== active && inp.cast[slot] && !m.prev.cast[slot]) ev.push({ type: 'fizzle', mage: m.id, slot, why: 'busy' });
  }
}

function castEvent(m: Mage, spell: Spell, ev: GameEvent[]): void {
  m.castFlash = 0;
  m.lastCastForm = spell.form;
  const c = mageCenter(m);
  ev.push({ type: 'cast', mage: m.id, form: spell.form, element: spell.element, x: c.x, y: c.y });
}

/** A cast that placed nothing (every block would trap a mage or leave the arena) costs nothing. */
function refund(m: Mage, slot: number, ev: GameEvent[]): void {
  m.mana = Math.min(MAGE.mana, m.mana + spellCost(m.build.spells[slot]).mana);
  m.cooldowns[slot] = 0;
  ev.push({ type: 'fizzle', mage: m.id, slot, why: 'place' });
}

/** Fires a spell; returns false when nothing could be placed. */
function release(s: State, m: Mage, spell: Spell, aimX: number, aimY: number, power: number, ev: GameEvent[]): boolean {
  if (spell.form !== 'block') castEvent(m, spell, ev);
  const c = mageCenter(m);
  const mult = 1 + MOD_FX.chargePower * power;
  const has = (mod: Spell['mods'][number]): boolean => spell.mods.includes(mod);
  if (spell.form === 'projectile') {
    const dir = Math.atan2(aimY - c.y, aimX - c.x);
    let speed = PROJECTILE.speed * (has('fast') ? MOD_FX.fastSpeed : 1) * (spell.element === 'lightning' ? ELEMENT_FX.lightning.projectileSpeed : 1);
    speed *= 1 + 0.3 * power;
    const angles = has('split') ? [dir - PROJECTILE.splitAngle, dir + PROJECTILE.splitAngle] : [dir];
    const dmg = PROJECTILE.damage * mult * (has('split') ? PROJECTILE.splitDamage : 1);
    for (const a of angles) {
      s.projectiles.push({
        id: s.nextId++, owner: m.id, spell, x: c.x + Math.cos(a) * 5, y: c.y + Math.sin(a) * 5,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, damage: dmg,
        bounces: has('bounce') ? PROJECTILE.bounces : 0, bounced: 0, life: PROJECTILE.life, age: 0,
        homing: has('homing'), explode: has('explode'),
      });
    }
  } else if (spell.form === 'beam') {
    let dir = Math.atan2(aimY - c.y, aimX - c.x);
    if (has('homing')) {
      const e = mageCenter(enemyOf(s, m.id));
      const toE = Math.atan2(e.y - c.y, e.x - c.x);
      let d = toE - dir;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      if (Math.abs(d) <= MOD_FX.homingBeamSnap) dir = toE;
    }
    const dirs = has('split') ? [dir - 0.08, dir + 0.08] : [dir];
    const dmg = BEAM.damage * mult * (has('split') ? 0.6 : 1);
    for (const d of dirs) fireBeam(s, m, spell, c.x, c.y, d, dmg, has('bounce') ? 1 : 0, ev);
  } else if (spell.form === 'zone') {
    for (const z of zoneSpots(m, spell, aimX, aimY, power)) {
      s.zones.push({
        id: s.nextId++, owner: m.id, spell, x: z.x, y: z.y,
        arm: ZONE.arm * (has('fast') ? MOD_FX.fastCharge : 1), fuse: ZONE.fuse,
        radius: z.radius, damage: ZONE.damage * mult * (has('split') ? 0.6 : 1),
        rearm: has('bounce'), drift: has('homing'),
      });
    }
  } else if (spell.form === 'block') {
    const p = clampRange(c, aimX, aimY, BLOCK.range);
    const vertical = Math.abs(aimX - c.x) >= Math.abs(aimY - c.y);
    const size = vertical ? BLOCK.wall : BLOCK.platform;
    const grow = 1 + 0.5 * power;
    const w = vertical ? size.w : size.w * grow;
    const h = vertical ? size.h * grow : size.h;
    const hp = ELEMENT_FX[spell.element].blockHp * (1 + power);
    const centers = has('split') ? (vertical ? [[-6, 0], [6, 0]] : [[0, -8], [0, 8]]) : [[0, 0]];
    let placed = 0;
    for (const [ox, oy] of centers) {
      const b: Block = {
        id: s.nextId++, owner: m.id, element: spell.element, x: p.x + ox - w / 2, y: p.y + oy - h / 2, w, h,
        hp, maxHp: hp, life: BLOCK.life * (has('fast') ? 0.7 : 1), explode: has('explode'), drift: has('homing'), contactCd: [0, 0],
      };
      // Never trap a mage inside a new block.
      if (s.mages.some((mg) => mg.hp > 0 && overlaps(mageRect(mg), b))) continue;
      if (b.x < 0 || b.x + b.w > ARENA.w || b.y < 0) continue;
      s.blocks.push(b);
      placed++;
      const own = s.blocks.filter((x) => x.owner === m.id);
      if (own.length > MAGE.maxBlocks) removeBlock(s, own[0], ev);
    }
    if (placed) castEvent(m, spell, ev);
    return placed > 0;
  }
  return true;
}

/** The charge of a held spell, 0..1. */
export function chargeOf(c: Casting, spell: Spell): number {
  return spell.mods.includes('charge') ? clamp((c.t - c.need) / MOD_FX.chargeMax, 0, 1) : 0;
}

/** Where a zone spell lands and how far each zone reaches; the client draws the same circles while the spell is charged. */
export function zoneSpots(m: Mage, spell: Spell, aimX: number, aimY: number, power: number): { x: number; y: number; radius: number }[] {
  const p = clampRange(mageCenter(m), aimX, aimY, ZONE.range);
  const radius = ZONE.radius * (spell.mods.includes('explode') ? 1.4 : 1) * (1 + 0.4 * power);
  return (spell.mods.includes('split') ? [-9, 9] : [0]).map((off) => ({ x: clamp(p.x + off, 1, ARENA.w - 1), y: p.y, radius }));
}

function clampRange(c: { x: number; y: number }, x: number, y: number, range: number): { x: number; y: number } {
  const dx = x - c.x;
  const dy = y - c.y;
  const len = Math.hypot(dx, dy);
  if (len <= range) return { x, y };
  return { x: c.x + (dx / len) * range, y: c.y + (dy / len) * range };
}

function fireBeam(s: State, m: Mage, spell: Spell, x: number, y: number, dir: number, dmg: number, bounces: number, ev: GameEvent[]): void {
  let dx = Math.cos(dir);
  let dy = Math.sin(dir);
  let px = x;
  let py = y;
  let left = BEAM.range;
  const enemy = enemyOf(s, m.id);
  let hit: 'mage' | 'dodge' | null = null;
  for (let seg = 0; seg <= bounces; seg++) {
    const sx = px;
    const sy = py;
    let ended: 'wall' | 'block' | 'air' = 'air';
    let bounce = false;
    let blockHit: Block | null = null;
    while (left > 0) {
      px += dx * 0.5;
      py += dy * 0.5;
      left -= 0.5;
      if (!hit && enemy.hp > 0) {
        const r = mageRect(enemy);
        if (px > r.x - BEAM.halfWidth && px < r.x + r.w + BEAM.halfWidth && py > r.y - BEAM.halfWidth && py < r.y + r.h + BEAM.halfWidth) {
          hit = enemy.invulnT > 0 ? 'dodge' : 'mage';
          damage(s, enemy, dmg, spell.element, ev);
        }
      }
      const solid = solidAt(s, px, py);
      if (solid) {
        blockHit = s.blocks.includes(solid as Block) ? (solid as Block) : null;
        ended = blockHit ? 'block' : solid === BOUNDS ? 'air' : 'wall';
        bounce = !blockHit && seg < bounces;
        break;
      }
    }
    ev.push({ type: 'beam', x1: sx, y1: sy, x2: px, y2: py, element: spell.element, owner: m.id, on: hit ?? (bounce ? 'bounce' : ended) });
    if (blockHit) {
      hurtBlock(s, blockHit, dmg, spell.element, ev);
      break;
    }
    if (!bounce) break;
    // Reflect off the wall: find which axis we crossed.
    const backX = solidAt(s, px - dx * 0.5, py);
    if (!backX) dx = -dx; else dy = -dy;
    px -= dx * 0.01;
    py -= dy * 0.01;
  }
  if (spell.mods.includes('explode')) explodeAt(s, m.id, px, py, MOD_FX.explodeRadius, MOD_FX.explodeDamage, spell.element, ev);
}

// ---------------------------------------------------------------- entities

function explodeAt(s: State, owner: number, x: number, y: number, radius: number, dmg: number, element: Element, ev: GameEvent[]): void {
  ev.push({ type: 'explode', x, y, radius, element });
  const e = enemyOf(s, owner);
  if (distToRect(x, y, mageRect(e)) <= radius) damage(s, e, dmg, element, ev);
  for (const b of [...s.blocks]) if (distToRect(x, y, b) <= radius) hurtBlock(s, b, dmg, element, ev);
}

function distToRect(px: number, py: number, r: Rect): number {
  const dx = Math.max(r.x - px, 0, px - (r.x + r.w));
  const dy = Math.max(r.y - py, 0, py - (r.y + r.h));
  return Math.hypot(dx, dy);
}

function hurtBlock(s: State, b: Block, dmg: number, element: Element, ev: GameEvent[]): void {
  b.hp -= dmg * ELEMENT_FX[element].vsBlock;
  ev.push({ type: 'blockHit', x: b.x + b.w / 2, y: b.y + b.h / 2, element });
  if (b.hp <= 0) removeBlock(s, b, ev);
}

function removeBlock(s: State, b: Block, ev: GameEvent[]): void {
  const i = s.blocks.indexOf(b);
  if (i < 0) return;
  s.blocks.splice(i, 1);
  ev.push({ type: 'blockBreak', block: b });
  if (b.explode) explodeAt(s, b.owner, b.x + b.w / 2, b.y + b.h / 2, MOD_FX.explodeRadius, MOD_FX.explodeDamage + 2, b.element, ev);
}

function updateProjectiles(s: State, ev: GameEvent[]): void {
  const keep: Projectile[] = [];
  for (const p of s.projectiles) {
    if (stepProjectile(s, p, ev)) keep.push(p);
  }
  s.projectiles = keep;
}

/** Moves one projectile; returns false when it is gone. */
function stepProjectile(s: State, p: Projectile, ev: GameEvent[]): boolean {
  p.age += DT;
  p.life -= DT;
  if (p.life <= 0) return endProjectile(s, p, 'air', ev);
  if (p.homing) {
    const e = mageCenter(enemyOf(s, p.owner));
    const want = Math.atan2(e.y - p.y, e.x - p.x);
    const cur = Math.atan2(p.vy, p.vx);
    let d = want - cur;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const turn = clamp(d, -MOD_FX.homingTurn * DT, MOD_FX.homingTurn * DT);
    const sp = Math.hypot(p.vx, p.vy);
    p.vx = Math.cos(cur + turn) * sp;
    p.vy = Math.sin(cur + turn) * sp;
  }
  const dist = Math.hypot(p.vx, p.vy) * DT;
  const n = Math.max(1, Math.ceil(dist / 0.8));
  for (let i = 0; i < n; i++) {
    const nx = p.x + (p.vx * DT) / n;
    const ny = p.y + (p.vy * DT) / n;
    // Mages: the enemy always, the owner only after a bounce or reflection.
    for (const m of s.mages) {
      if (m.hp <= 0) continue;
      if (m.id === p.owner && !(p.bounced > 0 && p.age > 0.25)) continue;
      const c = mageCenter(m);
      if (m.shieldT > 0 && m.id !== p.owner && Math.hypot(nx - c.x, ny - c.y) <= SHIELD.radius) {
        reflect(p, m, ev);
        return true;
      }
      const r = mageRect(m);
      if (distToRect(nx, ny, r) <= PROJECTILE.radius) {
        const on = m.invulnT > 0 ? 'dodge' : 'mage';
        damage(s, m, p.damage, p.spell.element, ev);
        return endProjectile(s, p, on, ev);
      }
    }
    const solid = solidAt(s, nx, ny);
    if (solid) {
      const block = s.blocks.includes(solid as Block) ? (solid as Block) : null;
      if (block) {
        hurtBlock(s, block, p.damage, p.spell.element, ev);
        if (p.bounced >= p.bounces) return endProjectile(s, p, 'block', ev);
      }
      if (p.bounced < p.bounces) {
        p.bounced++;
        if (solidAt(s, nx, p.y)) p.vx = -p.vx;
        if (solidAt(s, p.x, ny)) p.vy = -p.vy;
        if (!solidAt(s, nx, p.y) && !solidAt(s, p.x, ny)) { p.vx = -p.vx; p.vy = -p.vy; }
        return true;
      }
      return endProjectile(s, p, solid === BOUNDS ? 'air' : 'wall', ev);
    }
    p.x = nx;
    p.y = ny;
  }
  return true;
}

function reflect(p: Projectile, m: Mage, ev: GameEvent[]): void {
  const sp = Math.hypot(p.vx, p.vy) * SHIELD.reflectSpeedup;
  const c = mageCenter(m);
  const a = Math.atan2(p.y - c.y, p.x - c.x);
  p.vx = Math.cos(a) * sp;
  p.vy = Math.sin(a) * sp;
  p.x = c.x + Math.cos(a) * (SHIELD.radius + 1);
  p.y = c.y + Math.sin(a) * (SHIELD.radius + 1);
  p.owner = m.id;
  p.age = 0;
  p.life = PROJECTILE.life;
  const sh = m.shieldSpell;
  if (sh) {
    p.spell = { ...p.spell, element: sh.element };
    if (sh.mods.includes('homing')) p.homing = true;
    if (sh.mods.includes('bounce')) p.bounces = p.bounced + 1;
    if (sh.mods.includes('explode')) p.explode = true;
  }
  ev.push({ type: 'reflect', x: p.x, y: p.y, element: p.spell.element });
}

function endProjectile(s: State, p: Projectile, on: ShotEnd, ev: GameEvent[]): false {
  ev.push({ type: 'projectileEnd', x: p.x, y: p.y, element: p.spell.element, owner: p.owner, on });
  if (p.explode) explodeAt(s, p.owner, p.x, p.y, MOD_FX.explodeRadius, MOD_FX.explodeDamage, p.spell.element, ev);
  return false;
}

function updateZones(s: State, ev: GameEvent[]): void {
  const keep: Zone[] = [];
  for (const z of s.zones) {
    z.arm -= DT;
    z.fuse -= DT;
    const e = enemyOf(s, z.owner);
    if (z.drift && e.hp > 0) {
      const c = mageCenter(e);
      const d = Math.hypot(c.x - z.x, c.y - z.y);
      if (d > 0.5) { z.x += ((c.x - z.x) / d) * MOD_FX.zoneDrift * DT; z.y += ((c.y - z.y) / d) * MOD_FX.zoneDrift * DT; }
    }
    const triggered = z.arm <= 0 && e.hp > 0 && e.invulnT <= 0 && distToRect(z.x, z.y, mageRect(e)) <= z.radius * ZONE.trigger;
    if (triggered || z.fuse <= 0) {
      explodeAt(s, z.owner, z.x, z.y, z.radius, z.damage, z.spell.element, ev);
      s.lingering.push({ id: s.nextId++, owner: z.owner, element: z.spell.element, x: z.x, y: z.y, radius: z.radius, t: ZONE.lingering, statusCd: 0 });
      if (z.rearm) { z.rearm = false; z.arm = ZONE.arm; z.fuse = ZONE.fuse; keep.push(z); }
      continue;
    }
    keep.push(z);
  }
  s.zones = keep;
}

function updateLingering(s: State, ev: GameEvent[]): void {
  for (const l of s.lingering) {
    l.t -= DT;
    l.statusCd = Math.max(0, l.statusCd - DT);
    const e = enemyOf(s, l.owner);
    if (e.hp > 0 && e.invulnT <= 0 && distToRect(l.x, l.y, mageRect(e)) <= l.radius * 0.8) {
      damage(s, e, ZONE.lingerDps * DT, l.element, ev, false);
      if (l.statusCd <= 0 && s.phase === 'fight') { applyStatus(e, l.element); l.statusCd = ZONE.lingerStatusRepeat; }
    }
  }
  s.lingering = s.lingering.filter((l) => l.t > 0);
}

function updateBlocks(s: State, ev: GameEvent[]): void {
  for (const b of [...s.blocks]) {
    b.life -= DT;
    b.contactCd = [Math.max(0, b.contactCd[0] - DT), Math.max(0, b.contactCd[1] - DT)];
    if (b.life <= 0) { removeBlock(s, b, ev); continue; }
    if (b.drift) {
      const e = enemyOf(s, b.owner);
      const dir = Math.sign(e.x - (b.x + b.w / 2));
      const moved = { ...b, x: b.x + dir * MOD_FX.blockDrift * DT };
      if (!s.mages.some((m) => overlaps(mageRect(m), moved)) && moved.x > 0 && moved.x + moved.w < ARENA.w) b.x = moved.x;
    }
    if (b.element === 'ice' || s.phase !== 'fight') continue;
    // Fire and lightning blocks hurt the enemy who touches them; the owner can stand on its own block.
    const m = enemyOf(s, b.owner);
    if (m.hp <= 0 || b.contactCd[m.id] > 0) continue;
    const r = mageRect(m);
    if (overlaps({ x: r.x - 0.6, y: r.y - 0.6, w: r.w + 1.2, h: r.h + 1.2 }, b)) {
      damage(s, m, BLOCK.contactDamage, b.element, ev);
      b.contactCd[m.id] = BLOCK.contactCooldown;
    }
  }
}
