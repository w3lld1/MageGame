// Draws the 3D world on the canvas: the WebGL renderer, glow, tone mapping, and a quality level that fits the machine.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { State } from '../../rules/sim.ts';
import type { View } from '../camera.ts';
import type { Fx } from '../fx.ts';
import { Governor, QUALITY } from './quality.ts';
import { World3D } from './world3d.ts';

export class Stage {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private world = new World3D();
  private governor = new Governor();
  private size = '';
  private envDirty = true;

  /** Throws when the browser has no WebGL 2. */
  constructor(canvas: HTMLCanvasElement) {
    const r = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.08;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = r;
    this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.55, 1);
    this.composer.addPass(new RenderPass(this.world.scene, this.world.camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    // The browser may take the GPU away (sleep, driver reset); three.js restores the rest, the baked sky light is ours.
    canvas.addEventListener('webglcontextrestored', () => { this.envDirty = true; });
    this.applyQuality();
  }

  private applyQuality(): void {
    const q = QUALITY[this.governor.level];
    this.bloom.enabled = q.bloom;
    this.renderer.shadowMap.enabled = q.shadows;
    this.world.key.castShadow = q.shadows;
    this.size = '';
  }

  /** Bakes the arena's sky into the light that metal, ice and wet stone reflect. */
  private bakeSky(): void {
    const { scene, sky } = this.world;
    const own = new THREE.Scene();
    own.add(sky);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    scene.environment?.dispose();
    scene.environment = pmrem.fromScene(own, 0.02, 1, 4000).texture;
    scene.environmentIntensity = 0.45;
    pmrem.dispose();
    scene.add(sky);
    this.envDirty = false;
  }

  /** Draws one frame that took `ms` since the last one. */
  draw(s: State, fx: Fx, view: View, dt: number, ms: number): void {
    if (!(view.w > 0 && view.h > 0) || !(window.innerWidth >= 1 && window.innerHeight >= 1)) return;
    if (this.governor.frame(ms)) this.applyQuality();
    const pixels = Math.min(window.devicePixelRatio || 1, QUALITY[this.governor.level].pixels);
    const size = `${window.innerWidth}x${window.innerHeight}@${pixels}`;
    if (size !== this.size) {
      this.size = size;
      this.renderer.setPixelRatio(pixels);
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.composer.setPixelRatio(pixels);
      this.composer.setSize(window.innerWidth, window.innerHeight);
    }
    if (this.world.setArena(s.arena) || this.envDirty) this.bakeSky();
    const k = fx.shake * 1.1;
    const shake = { x: k * (fx.rand() - 0.5), y: k * (fx.rand() - 0.5) * 0.6 };
    this.world.update(s, fx, view, dt, shake);
    this.world.points.mesh.material.uniforms.uPx.value = (window.innerHeight * pixels * this.world.camera.projectionMatrix.elements[5]) / 2;
    // Without the glow the picture goes straight to the screen: no extra passes and no 4x buffer.
    if (this.bloom.enabled) this.composer.render(dt);
    else this.renderer.render(this.world.scene, this.world.camera);
  }
}
