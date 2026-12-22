import * as THREE from "three";
import type { Quality } from "./save.ts";

export type Tier = "low" | "medium" | "high";
interface TierSpec {
  dpr: number;
  shadow: number;
  /** Share of scattered scenery drawn */
  detail: number;
}
const TIERS: Record<Tier, TierSpec> = {
  low: { dpr: 1, shadow: 0, detail: 0.35 },
  medium: { dpr: 1.5, shadow: 1024, detail: 0.7 },
  high: { dpr: 1.75, shadow: 2048, detail: 1 },
};
/** Milliseconds the graphics chip may spend on one frame before Auto draws fewer pixels. Well under a 60 Hz frame: past that a laptop's fans start */
const GPU_BUDGET = 11;
const SCALES = [1, 0.85, 0.7, 0.55];

/**
 * The one WebGL renderer, shared by every scene. On Auto it watches frame times and lowers the resolution a step when
 * three seconds in a row run slow. It never steps back up in a session, so quality can't flicker between two levels.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  tier: Tier = "high";
  private auto = true;
  private scale = 0;
  private times: number[] = [];
  private windowS = 0;
  private slow = 0;
  private graceS = 4;
  /** The frame cap in force, so a deliberate 30 isn't mistaken for a slow machine */
  cap = 60;
  onResize: (aspect: number) => void = () => {};
  onContextLost: () => void = () => {};

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.onContextLost();
    });
    addEventListener("resize", () => this.resize());
    const power = (navigator as { getBattery?: () => Promise<{ charging: boolean }> }).getBattery;
    power?.call(navigator).then((b) => (this.battery = b), () => {});
  }

  get aspect(): number {
    return innerWidth / Math.max(1, innerHeight);
  }

  get spec(): TierSpec {
    return TIERS[this.tier];
  }

  setQuality(q: Quality): void {
    this.auto = q === "auto";
    this.tier = q === "auto" ? (matchMedia("(pointer: coarse)").matches ? "medium" : "high") : q;
    this.scale = 0;
    this.settle();
    this.renderer.shadowMap.enabled = this.spec.shadow > 0;
    this.resize();
  }

  /** Loading a level hitches; those frames say nothing about the machine */
  settle(): void {
    this.graceS = 4;
    this.times.length = 0;
    this.windowS = 0;
    this.slow = 0;
  }
  /** A new level is a new chance to run quicker */
  restart(): void {
    this.fell = false;
    this.settle();
  }

  resize(): void {
    const w = innerWidth, h = innerHeight;
    if (!w || !h) return;
    // On a quick screen Auto trades a little sharpness for twice the frames
    this.quick = this.auto && this.autoRate && this.screen > 100;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.quick ? 1.45 : this.spec.dpr) * SCALES[this.scale]);
    this.renderer.setSize(w, h, false);
    this.onResize(w / h);
  }

  /**
   * Draws a frame. Shadows are redrawn with every one: a car at 200 km/h moves a metre between frames, and a shadow
   * that comes late shakes. On browsers that allow it, one frame in twenty is timed on the graphics chip itself.
   */
  render(draw: () => void): void {
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext;
    this.drawn++;
    this.timer ??= gl.getExtension("EXT_disjoint_timer_query_webgl2") as typeof this.timer;
    const T = this.timer;
    const time = T && (this.auto || this.autoRate) && !this.query && this.drawn % 21 === 0;
    if (time) gl.beginQuery(T.TIME_ELAPSED_EXT, (this.query = gl.createQuery()!));
    draw();
    if (time) gl.endQuery(T.TIME_ELAPSED_EXT);
    else if (T && this.query && gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) {
      const ms = gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(this.query);
      this.query = null;
      if (!gl.getParameter(T.GPU_DISJOINT_EXT) && ms > 0) this.gpuMs = this.gpuMs ? this.gpuMs * 0.7 + ms * 0.3 : ms;
    }
  }
  private drawn = 0;
  /** True while the frame rate is left to the game */
  autoRate = true;
  /** What the game has settled on: twice the frames where the screen shows them and the chip has them to spare */
  rate: 60 | 120 = 60;
  onRate: () => void = () => {};
  private easy = 0;
  private quick = false;
  private battery: { charging: boolean } | null = null;
  /** Refreshes a second the screen offers */
  screen = 60;

  private pickRate(): void {
    if (this.quick !== (this.auto && this.screen > 100)) this.resize();
    const quick = this.screen > 100 && !(this.battery && !this.battery.charging);
    // Going up needs two calm seconds. An idle chip runs slow to save power and looks busier than it is, so the bar for
    // trying is higher than the bar for staying; past that it goes back down for the rest of the level
    this.easy = quick && this.gpuMs > 0 && this.gpuMs < 7 ? this.easy + 1 : 0;
    const next = this.rate === 120 ? (quick && this.gpuMs < 5 ? 120 : 60) : this.easy >= 2 && !this.fell ? 120 : 60;
    if (next === this.rate) return;
    if (next === 60) this.fell = true;
    this.rate = next;
    this.gpuMs = 0;
    this.onRate();
  }
  private fell = false;
  private timer: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private query: WebGLQuery | null = null;
  /** Smoothed time the graphics chip takes per frame, or 0 where the browser won't say */
  gpuMs = 0;
  watch(dt: number): void {
    // A window behind others is throttled by the browser, which says nothing about the machine
    if (!document.hasFocus()) return this.settle();
    if (dt > 0.2) return;
    if (this.graceS > 0) {
      this.graceS -= dt;
      return;
    }
    this.times.push(dt);
    this.windowS += dt;
    if (this.windowS < 1) return;
    this.times.sort((a, b) => a - b);
    if (this.autoRate) this.pickRate();
    const p80 = this.times[Math.floor(this.times.length * 0.8)];
    const goal = this.cap === 30 ? 1 / 27 : 1 / 48;
    this.slow = p80 > goal || this.gpuMs > GPU_BUDGET * (this.cap === 30 ? 2 : 1) ? this.slow + 1 : 0;
    this.times.length = 0;
    this.windowS = 0;
    if (this.slow >= 3 && this.auto && this.scale < SCALES.length - 1) {
      this.scale++;
      this.gpuMs = 0;
      this.settle();
      this.resize();
    }
  }

  /** A sun with a tight shadow box that follows the action */
  sun(color: number, intensity: number, dir: [number, number, number], reach: number): THREE.DirectionalLight {
    const l = new THREE.DirectionalLight(color, intensity);
    l.userData.dir = new THREE.Vector3(...dir).normalize().multiplyScalar(reach * 2.5);
    l.position.copy(l.userData.dir);
    if (this.spec.shadow) {
      l.castShadow = true;
      l.shadow.mapSize.setScalar(this.spec.shadow);
      const c = l.shadow.camera;
      c.left = c.bottom = -reach;
      c.right = c.top = reach;
      c.near = 1;
      c.far = reach * 5;
      // Grows with the size of a shadow texel, or flat sides come out striped
      const texel = (reach * 2) / this.spec.shadow;
      l.shadow.bias = -(0.03 + texel * 0.5) / (reach * 5);
      l.shadow.normalBias = 0.02 + texel * 0.6;
    }
    return l;
  }
}

const RIGHT = new THREE.Vector3(), OVER = new THREE.Vector3(), TOWARDS = new THREE.Vector3();
/** Moves the sun's shadow box in whole texels, counted across the sun's own view, so shadow edges don't crawl */
export function aimSun(l: THREE.DirectionalLight, x: number, y: number, z: number): void {
  const p = l.target.position.set(x, y, z);
  if (l.castShadow) {
    TOWARDS.copy(l.userData.dir as THREE.Vector3).normalize();
    RIGHT.set(0, 1, 0).cross(TOWARDS).normalize();
    OVER.crossVectors(TOWARDS, RIGHT);
    const texel = (l.shadow.camera.right * 2) / l.shadow.mapSize.x, r = p.dot(RIGHT), o = p.dot(OVER);
    p.addScaledVector(RIGHT, Math.round(r / texel) * texel - r).addScaledVector(OVER, Math.round(o / texel) * texel - o);
  }
  l.position.copy(p).add(l.userData.dir as THREE.Vector3);
  l.target.updateMatrixWorld();
}

/** Frees everything a scene put on the GPU */
export function disposeScene(root: THREE.Object3D): void {
  for (const o of (root.userData.free as { dispose(): void }[] | undefined) ?? []) o.dispose();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      // The mirrored sky belongs to the scene, not to any one car
      for (const [k, v] of Object.entries(mat)) if (v instanceof THREE.Texture && k !== "envMap") v.dispose();
      mat.dispose();
    }
    if (o instanceof THREE.InstancedMesh) o.dispose();
    if (o instanceof THREE.DirectionalLight || o instanceof THREE.SpotLight) o.shadow.dispose();
  });
}
