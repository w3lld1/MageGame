// Every balance number of the game lives here (GDD: "Числа лежат в одном файле").
// Units: square world units (wu), seconds, wu/s; y grows downwards. The arena is 240 x 120 wu. The rules do not know
// the screen: the client draws the world through its camera (src/client/camera.ts).
// Vertical numbers were tuned on the old reference grid of 240 x 70 characters, so they are written as `n * ROW`, ROW
// being the height of one reference row in wu.

export const ARENA = { w: 240, h: 120 } as const;
/** Height of one reference row in wu (120 / 70); a tuning unit, not a link to the renderer. */
export const ROW = 12 / 7;

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const MAGE = {
  hp: 100,
  mana: 100,
  manaRegen: 16, // per second
  stamina: 100,
  staminaRegen: 70, // per second, only on solid ground
  hitW: 7, // hitbox is smaller than the 10 x 11 sprite (hat and cloak do not take damage)
  hitH: 15 * ROW,
  runSpeed: 42,
  airControl: 0.6,
  accel: 420,
  friction: 520,
  gravity: 170 * ROW,
  maxFall: 95 * ROW,
  jumpSpeed: 66 * ROW,
  hoverRise: 20 * ROW, // target upward speed while hovering
  hoverAccel: 420 * ROW,
  hoverDrain: 38, // stamina per second
  dashDist: 16,
  dashCharges: 2,
  dashRecharge: 1.7, // seconds per charge
  dashInvuln: 0.14,
  wallJumpX: 46,
  wallJumpY: 60 * ROW,
  maxBlocks: 3,
};

/** The build's movement choice (GDD Build): every mage runs, hovers, dashes and wall-jumps; the choice amplifies one. */
export const MOVEMENT = {
  hover: { hoverDrain: 22, hoverRise: 27 * ROW },
  walljump: { wallSlide: 18 * ROW, wallJumpX: 58, wallJumpY: 70 * ROW, wallJumpStamina: 30 },
  dash3: { dashCharges: 3 },
} as const;

export type Form = 'projectile' | 'beam' | 'zone' | 'block' | 'shield';
export type Element = 'fire' | 'ice' | 'lightning';
export type Mod = 'fast' | 'bounce' | 'split' | 'explode' | 'charge' | 'homing';
export type Movement = keyof typeof MOVEMENT;

export const FORMS: Form[] = ['projectile', 'beam', 'zone', 'block', 'shield'];
export const ELEMENTS: Element[] = ['fire', 'ice', 'lightning'];
export const MODS: Mod[] = ['fast', 'bounce', 'split', 'explode', 'charge', 'homing'];
export const MOVEMENTS: Movement[] = ['hover', 'walljump', 'dash3'];

export const MOD_COST: Record<Mod, number> = { fast: 2, bounce: 2, split: 3, explode: 3, charge: 3, homing: 4 };
export const BUILD_BUDGET = 12;
export const MAX_MODS = 2;

/** Each modifier point raises mana cost and cooldown (GDD Balance: "Цена растёт вместе с силой"). */
export const COST_PER_POINT = { mana: 0.15, cooldown: 0.12 };

export const FORM: Record<Form, { mana: number; cooldown: number }> = {
  projectile: { mana: 9, cooldown: 0.38 },
  beam: { mana: 22, cooldown: 1.6 },
  zone: { mana: 22, cooldown: 2.6 },
  block: { mana: 14, cooldown: 1.2 },
  shield: { mana: 15, cooldown: 2.4 },
};

export const PROJECTILE = { speed: 115, damage: 15, radius: 1.2, life: 2.6, bounces: 3, splitAngle: 0.13, splitDamage: 0.65 };
export const BEAM = { charge: 0.4, damage: 22, range: 150, halfWidth: 1.3 };
export const ZONE = { range: 95, arm: 0.6, radius: 10, trigger: 0.6, fuse: 3.0, damage: 15, lingering: 2.0, lingerDps: 4, lingerStatusRepeat: 0.5 };
export const BLOCK = { range: 70, life: 8, wall: { w: 4, h: 14 * ROW }, platform: { w: 18, h: 3 * ROW }, contactCooldown: 1.0, contactDamage: 7 };
export const SHIELD = { window: 0.3, radius: 17, reflectSpeedup: 1.2, holdMax: 1.0, holdManaPerSec: 20 };

export const MOD_FX = {
  fastSpeed: 1.6, // projectile speed
  fastCharge: 0.6, // beam charge time, zone arm time
  fastShieldWindow: 0.15,
  explodeRadius: 11,
  explodeDamage: 8,
  chargeMax: 1.0, // seconds of extra hold
  chargePower: 1.2, // damage x (1 + chargePower * c), c in 0..1
  homingTurn: 1.4, // rad/s
  homingBeamSnap: 0.2, // rad
  zoneDrift: 10, // wu/s, homing zone
  blockDrift: 8, // wu/s, homing block
};

export const ELEMENT_FX = {
  fire: { burnDps: 5, burnTime: 2.0, vsBlock: 3, blockHp: 30 },
  ice: { slow: 0.5, slowTime: 2.0, vsBlock: 1, blockHp: 90 },
  lightning: { projectileSpeed: 1.45, beamCharge: 0.75, shockTime: 1.0, shockStamina: 35, vsBlock: 1, blockHp: 35 },
};

export const ROUND = { length: 60, lavaStart: 40, lavaFrom: 66 * ROW, lavaTo: 6 * ROW, lavaDps: 55, lavaBounce: 70 * ROW, winsToMatch: 2, maxRounds: 5, introTime: 1.5, outroTime: 2.0 };
