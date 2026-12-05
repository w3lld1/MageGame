// A simple bot that plays any build through the same Input as a human.
// It reads the State, never the internals of the rules, so it runs the same in the browser and the balance tool.
import { DT, MOD_FX, PROJECTILE, SHIELD, ZONE } from '../rules/data.ts';
import { lineClear, mageCenter, type Input, type State } from '../rules/sim.ts';
import { spellCost } from '../rules/spell.ts';

/** Deterministic pseudo-random numbers (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BotOptions {
  /** 0..1: reaction and aim quality. */
  skill: number;
  seed: number;
}

export interface Bot {
  think(s: State): Input;
}

/** Creates a bot for mage `id`. */
export function createBot(id: number, opts: BotOptions): Bot {
  const rand = rng(opts.seed);
  let castHold = -1;
  let holdT = 0;
  let holdTarget = 0;
  let wander = 0;
  let wanderT = 0;
  let jumpHeld = false;
  let reactT = 0;
  const judged = new Set<number>();
  return {
    think(s: State): Input {
      const me = s.mages[id];
      const foe = s.mages[1 - id];
      const c = mageCenter(me);
      const f = mageCenter(foe);
      const dx = f.x - c.x;
      const dy = f.y - c.y;
      const dist = Math.hypot(dx, dy);
      const input: Input = { mx: 0, jump: false, dash: false, aimX: f.x, aimY: f.y, cast: [false, false, false, false] };

      // Aim with lead and some error that shrinks with skill.
      const err = (1 - opts.skill) * 10;
      const lead = dist / PROJECTILE.speed;
      input.aimX = f.x + foe.vx * lead * opts.skill + (rand() - 0.5) * err;
      input.aimY = f.y + foe.vy * lead * opts.skill * 0.5 + (rand() - 0.5) * err;

      // Movement: keep a preferred distance, wander a bit, climb when the lava rises.
      const preferred = 70;
      wanderT -= DT;
      if (wanderT <= 0) { wander = rand() < 0.5 ? -1 : 1; wanderT = 0.6 + rand() * 1.2; }
      if (dist > preferred + 25) input.mx = Math.sign(dx);
      else if (dist < preferred - 25) input.mx = -Math.sign(dx);
      else input.mx = wander;
      if (me.wallDir !== 0 && rand() < 0.05) input.jump = true;

      const lavaClose = me.y > s.lavaY - 14;
      const wantUp = lavaClose || f.y < c.y - 18 || (me.grounded && rand() < 0.012);
      if (wantUp) {
        if (me.grounded) { input.jump = !jumpHeld; }
        else input.jump = me.stamina > 10 || lavaClose;
      }
      if (!me.grounded && jumpHeld && me.stamina > 20 && me.vy > 0 && rand() < 0.6) input.jump = true;
      jumpHeld = input.jump;

      // Step out of enemy zones (they are telegraphed, a human sees them arm). Each zone is judged once, after a
      // reaction delay, so the bot is not superhumanly quick.
      const zone = lavaClose ? undefined : s.zones.find((z) => z.owner !== id && Math.hypot(z.x - c.x, (z.y - c.y) * 0.6) < z.radius * 0.6 + 8);
      if (zone && zone.arm < ZONE.arm - 0.25 + (1 - opts.skill) * 0.2) {
        input.mx = Math.sign(c.x - zone.x) || 1;
        const firstLook = !judged.has(zone.id);
        judged.add(zone.id);
        if (firstLook && zone.arm > 0 && me.dashCharges > 0 && reactT <= 0 && rand() < 0.15 + 0.5 * opts.skill) {
          input.dash = true;
          input.aimX = c.x + input.mx * 20;
          input.aimY = c.y - 6;
          reactT = 0.4;
          return input;
        }
      }

      // Dodge: dash away from a projectile about to hit, or up out of the lava.
      reactT -= DT;
      // Its own shots count once they have bounced: they can hit it then.
      const threat = s.projectiles.find((p) => (p.owner !== id || (p.bounced > 0 && p.age > 0.25)) && Math.hypot(p.x - c.x, p.y - c.y) < 18 && (p.vx * (c.x - p.x) + p.vy * (c.y - p.y)) > 0);
      if (me.dashCharges > 0 && reactT <= 0 && (lavaClose && me.y > s.lavaY - 4 || (threat && rand() < 0.08 * opts.skill + 0.02))) {
        input.dash = true;
        input.aimX = c.x + (lavaClose ? 0 : -Math.sign(dx) * 10);
        input.aimY = c.y - 12;
        reactT = 0.4;
        return input;
      }

      // Casting.
      if (me.casting) {
        holdT += DT;
        if (castHold >= 0) input.cast[castHold] = holdT < holdTarget;
        return input;
      }
      castHold = -1;
      if (s.phase !== 'fight' || rand() > 0.12 + opts.skill * 0.15) return input;
      const incoming = s.projectiles.find((p) => (p.owner !== id || (p.bounced > 0 && p.age > 0.25)) && Math.abs(p.y - c.y) < 10 &&
        Math.abs(p.x - c.x) > 9 && Math.abs(p.x - c.x) < 40 && p.vx * (c.x - p.x) > 0);
      const options: { slot: number; score: number; x?: number; y?: number }[] = [];
      me.build.spells.forEach((sp, slot) => {
        if (me.cooldowns[slot] > 0 || me.mana < spellCost(sp).mana) return;
        let score = 0;
        let x: number | undefined;
        let y: number | undefined;
        // A shot or beam into a wall or block on the way would bounce back or stop there.
        const clear = lineClear(s, c.x, c.y, input.aimX, input.aimY);
        if (sp.form === 'projectile') score = !clear ? 0 : dist < 150 ? 1 : 0.3;
        else if (sp.form === 'beam') score = !clear ? 0 : dist < 140 ? 1.2 : 0.2;
        else if (sp.form === 'zone') { score = dist < 95 ? 0.9 : 0.1; x = f.x + foe.vx * 0.4; y = f.y; }
        else if (sp.form === 'shield') score = threat && Math.hypot(threat.x - c.x, threat.y - c.y) < SHIELD.radius + 6 ? 3 : 0;
        else if (sp.form === 'block') {
          const beamComing = foe.casting && foe.build.spells[foe.casting.slot].form === 'beam';
          if (beamComing) { score = 2.5; x = c.x + Math.sign(dx) * 7; y = c.y; }
          else if (lavaClose) { score = 2; x = c.x; y = me.y + 3; }
          else if (dist < 70 && Math.abs(dy) < Math.abs(dx) - 9) { score = sp.element === 'ice' ? 0.6 : 0.9; x = f.x - Math.sign(dx) * 9; y = f.y; }
          // A shot flying in level with the bot, not yet at arm's length: wall it off on its side. A charged block
          // would wait for its hold and come too late.
          else if (incoming && !sp.mods.includes('charge')) { score = 1.4; x = c.x + Math.sign(incoming.x - c.x) * 7; y = c.y; }
        }
        if (score > 0) options.push({ slot, score: score * (0.6 + rand() * 0.8), x, y });
      });
      if (!options.length) return input;
      options.sort((a, b) => b.score - a.score);
      const pick = options[0];
      input.cast[pick.slot] = true;
      if (pick.x !== undefined && pick.y !== undefined) { input.aimX = pick.x; input.aimY = pick.y; }
      castHold = pick.slot;
      holdT = 0;
      // Decide once how long to hold: a charge spell gets a random share of its extra charge time.
      holdTarget = 0.45 + rand() * MOD_FX.chargeMax;
      return input;
    },
  };
}

