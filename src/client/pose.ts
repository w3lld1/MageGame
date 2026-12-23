// Which pose a mage is in, from its state. Pure: the 3D mage turns a pose into limb angles.
import type { Form } from '../rules/data.ts';
import { mageCenter, type Mage } from '../rules/sim.ts';

export type Pose = 'idle' | 'run' | 'jump' | 'fall' | 'hover' | 'dash' | 'wall' | 'cast' | 'castUp' | 'hurt' | 'land' | 'dead';

/** Time left of the landing squash, and whether the mage was in the air last frame. */
export interface Landing {
  landT: number;
  wasAir: boolean;
}

/** The form a mage's cast pose shows: the spell being charged, else the last one cast. */
export function castFormOf(m: Mage): Form | undefined {
  return m.casting ? m.build.spells[m.casting.slot]?.form : m.lastCastForm ?? undefined;
}

/** Which pose a mage is drawn in. `landT` is the time left of the landing squash. */
export function poseOf(m: Mage, landT: number): Pose {
  if (m.hp <= 0) return 'dead';
  if (m.hurtT > 0.1) return 'hurt';
  const castingNow = m.casting || m.castFlash < 0.25;
  if (castingNow) {
    const c = mageCenter(m);
    const up = m.aimY < c.y - 25 && Math.abs(m.aimX - c.x) < Math.abs(m.aimY - c.y);
    return up ? 'castUp' : 'cast';
  }
  // Only a dash makes a mage invulnerable (rules, dash()); another source would need its own pose.
  if (m.invulnT > 0) return 'dash';
  if (!m.grounded && m.wallDir !== 0) return 'wall';
  if (m.hovering) return 'hover';
  if (!m.grounded) return m.vy < 0 ? 'jump' : 'fall';
  if (Math.abs(m.vx) > 4) return 'run';
  if (landT > 0) return 'land';
  return 'idle';
}

/** Starts the landing squash when a living mage touches down; a respawn or a fall after death does not count. */
export function stepLanding(a: Landing, m: Mage, dt: number): void {
  a.landT = m.grounded && a.wasAir ? 0.12 : Math.max(0, a.landT - dt);
  a.wasAir = !m.grounded && m.hp > 0;
}

