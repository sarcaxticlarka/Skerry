import * as THREE from "three";
import { Kit, scatter } from "../engine/kit.ts";
import { clamp01, damp, fbm, lerp, noise2, rng, smoothstep } from "../engine/math.ts";
import { aimSun, disposeScene, type Stage } from "../engine/stage.ts";
import { GLSL_NOISE, Sea, seaHeight, Sky } from "../engine/world.ts";
import { carModel, cottage, INK, lighthouse, sheep } from "../games/models.ts";

type V = [number, number, number];
interface Shot {
  from: V;
  at: V;
  /** 0 day, 1 night */
  night: number;
}
/** Where the camera goes for the menu, and for each game's own place on the island */
const SHOTS: Record<string, Shot> = {
  home: { from: [-2, 28, 100], at: [-1, 9, 0], night: 0 },
  headwind: { from: [2, 12, 40], at: [4, 5, 8], night: 0 },
  redline: { from: [38, 9, 22], at: [18, 4, -1], night: 0.12 },
  shoreleave: { from: [34, 10, 44], at: [12, 5, 12], night: 0 },
  washboard: { from: [-27, 9, 38], at: [-9, 4.5, 13], night: 0 },
  lamplighter: { from: [-39, 15, 27], at: [-19, 17.5, -10], night: 1 },
  freewheel: { from: [-2, 15, 22], at: [5, 7.5, -14], night: 0 },
  deadweight: { from: [15, 11, 46], at: [23, 5.2, 14], night: 0.22 },
};
/** Where each game's sign stands */
export const SIGNS: Record<string, V> = { shoreleave: [16, 6.5, 16], headwind: [9, 10, 4], redline: [22, 9.5, -4], freewheel: [5, 12.5, -14], washboard: [-6, 6.4, 20], lamplighter: [-4, 17.5, -12], deadweight: [28, 17.5, 15] };

const C = (h: number) => new THREE.Color(h);
const DAY = { top: C(0x2a86a6), hor: C(0xd3ebe2), deep: C(0x15616f), shallow: C(0x3f9e9f), fog: C(0xc3e0da), sun: C(0xfff1d2), sky: C(0xa9d4e0), ground: C(0x74734a), power: 3.1, amb: 1.6, stars: 0, clouds: 1 };
const DARK = { top: C(0x0f1c3d), hor: C(0x3d5a86), deep: C(0x10233f), shallow: C(0x24426c), fog: C(0x2b4370), sun: C(0x9db8ea), sky: C(0x5c78b4), ground: C(0x232c4c), power: 1.0, amb: 1.25, stars: 1, clouds: 0.25 };

const SIZE = 110;
const loop = new THREE.CatmullRomCurve3(
  ([[-30, 6], [-24, 17], [-9, 20.5], [4, 17], [13, 19], [20, 8], [15, -6], [4, -4], [-3, -13], [-12, -3], [-20, 0], [-31, -5]] as const).map(([x, z]) => new THREE.Vector3(x, 0, z)), true, "centripetal",
);
const ROAD = loop.getSpacedPoints(260);

function roadDist(x: number, z: number): number {
  let d = Infinity;
  for (const p of ROAD) d = Math.min(d, (p.x - x) ** 2 + (p.z - z) ** 2);
  return Math.sqrt(d);
}

function land(x: number, z: number, road = roadDist(x, z)): number {
  const a = Math.atan2(z, x), r = Math.hypot(x * 0.86, z * 1.25);
  const shore = 36 + noise2(Math.cos(a) * 2.2 + 5, Math.sin(a) * 2.2 + 5, 4) * 6;
  const inside = 1 - smoothstep(shore - 9, shore + 5, r);
  let h = 1.9 + fbm(x * 0.06, z * 0.06, 6, 3) * 2.2;
  h += 12 * Math.exp(-((x + 19) ** 2 + (z + 12) ** 2) / 95) + 7 * Math.exp(-((x - 5) ** 2 + (z + 14) ** 2) / 70);
  const level = 2.6 + Math.sin(x * 0.12) * 0.6 + 2.2 * Math.exp(-((x + 14) ** 2 + (z + 4) ** 2) / 120);
  h = lerp(level, h, smoothstep(1.4, 5, road));
  // Harbour basin, cut square
  const bay = smoothstep(19.5, 21, x) * smoothstep(9.5, 11, z);
  h = lerp(h, -5, bay);
  return lerp(-6, h, inside);
}

/** The island itself: the menu's backdrop, and the map you choose a game from */
export class Island {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(34, 1, 0.5, 1400);
  private readonly sky: Sky;
  private readonly sea: Sea;
  private readonly sun: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly car = carModel();
  /** Headwind's car, small enough to be a few boxes, and in more of a hurry than the other one */
  private readonly racer = new Kit().box(0.5, 0.34, 1.5, INK.red, { at: [0, 0.36, 0.5] }).box(0.72, 0.5, 1.5, INK.red, { at: [0, 0.46, -0.75] }).box(0.3, 0.26, 0.4, INK.white, { at: [0, 0.82, -0.2] }).box(1.9, 0.08, 0.4, INK.white, { at: [0, 0.22, 1.45] })
    .box(1.5, 0.1, 0.4, INK.white, { at: [0, 0.98, -1.6] }).box(0.1, 0.5, 0.4, INK.black, { at: [0.7, 0.8, -1.6] }).box(0.1, 0.5, 0.4, INK.black, { at: [-0.7, 0.8, -1.6] })
    .tube(0.36, 0.36, 0.4, 12, INK.black, { at: [0.86, 0.36, 0.95], rot: [0, 0, Math.PI / 2] }).tube(0.36, 0.36, 0.4, 12, INK.black, { at: [-0.86, 0.36, 0.95], rot: [0, 0, Math.PI / 2] }).tube(0.4, 0.4, 0.5, 12, INK.black, { at: [0.86, 0.4, -1.2], rot: [0, 0, Math.PI / 2] }).tube(0.4, 0.4, 0.5, 12, INK.black, { at: [-0.86, 0.4, -1.2], rot: [0, 0, Math.PI / 2] }).mesh();
  private readonly time = { value: 0 };
  private readonly beam = new THREE.Group();
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly ship = new THREE.Group();
  private readonly crate: THREE.Mesh;
  private readonly gulls: THREE.Mesh[] = [];
  private readonly eye = new THREE.Vector3(...SHOTS.home.from);
  private readonly aim = new THREE.Vector3(...SHOTS.home.at);
  private readonly tmp = new THREE.Vector3();
  private shot = "home";
  private night = 0;
  private drive = 0;
  private t = 0;

  constructor(stage: Stage) {
    const { scene } = this;
    this.sky = new Sky({ top: 0, horizon: 0, sun: [0.55, 0.4, -0.7], sunColor: 0xfff6dc, sunSize: 0.035, clouds: 1, stars: 0 });
    this.sea = new Sea({ deep: 0, shallow: 0, foam: 0xf5fbf7, waves: 0.35, sun: [0.55, 0.4, -0.7], glint: 0.8 });
    this.sun = stage.sun(0xffffff, 3, [0.75, 0.85, 0.7], 52);
    aimSun(this.sun, 0, 0, 0);
    this.hemi = new THREE.HemisphereLight();
    scene.fog = new THREE.Fog(0, 90, 620);
    scene.add(this.sky.mesh, this.sea.mesh, this.sun, this.sun.target, this.hemi, this.ground());

    const r = rng(7), k = new Kit(), top = land(-19, -12);
    lighthouse(k, [-19, top - 0.4, -12], 1.05);
    k.tube(3.6, 3.4, 1.2, 14, INK.stone, { at: [-19, top - 0.3, -12] });
    cottage(k, [-24.5, land(-24.5, -9) - 0.1, -9], 0.5, 0.75, INK.white, INK.red);
    // The village above the harbour
    const homes: [number, number, number, number, number][] = [[10, 10.5, 0.2, INK.white, 0x55606a], [5.5, 11, -0.3, 0xe2b04a, 0x55606a], [1, 9, 0.4, INK.white, INK.red], [9, 5, 1.2, 0xc9594a, 0x55606a], [13.5, 13, -0.2, 0x6f9fb0, 0x55606a], [26, 4, 0.3, INK.white, INK.red], [27, -2, 0.9, 0xe2b04a, 0x55606a], [-14, 11, 0.7, INK.white, 0x55606a]];
    for (const [x, z, a, w, f] of homes) if (roadDist(x, z) > 2.4) cottage(k, [x, land(x, z) - 0.1, z], a, 0.72, w, f);
    // Quay and crane
    k.box(1.6, 5, 16, 0x9a978a, { at: [20.2, 0, 18] }).box(1.9, 0.3, 16.3, 0xc9c5b6, { at: [20.2, 2.5, 18] }).box(17, 5, 1.6, 0x9a978a, { at: [28, 0, 10] }).box(17.2, 0.3, 1.9, 0xc9c5b6, { at: [28, 2.5, 10] });
    for (const x of [22, 34]) {
      k.box(0.6, 12, 0.6, INK.red, { at: [x, 8, 9.6] }).box(0.6, 12, 0.6, INK.red, { at: [x, 8, 12.6] });
      k.box(0.5, 0.5, 9.5, INK.red, { at: [x, 13.8, 14.4] }).box(0.35, 0.35, 3, INK.red, { at: [x, 8, 11.1] });
    }
    k.box(14.5, 0.8, 0.6, INK.red, { at: [28, 14.3, 15] }).box(14.5, 0.8, 0.6, INK.red, { at: [28, 14.3, 17] }).box(2, 1.1, 2.6, INK.yellow, { at: [28.4, 14.3, 16] }).box(1.1, 0.9, 0.9, INK.white, { at: [28.4, 13.4, 17.4] });
    for (const [x, z, c] of [[22.6, 9.9, INK.blue], [24.8, 9.8, INK.wood], [31, 9.9, INK.yellow]] as const) k.box(1.4, 1.2, 1.2, c, { at: [x, 3.2, z] });
    // Skerries offshore
    for (const [x, z, s] of [[-52, 22, 3.4], [-58, 15, 2.1], [48, -12, 4], [54, 26, 2.2], [-34, 42, 1.5], [8, 46, 1.2]]) k.ball(s, 0x7f8580, { at: [x, -0.4, z], scale: [1.5, 0.75, 1], rot: [0, x, 0] });
    scene.add(k.mesh());

    const tufts = [], rocks = [], flock = [];
    for (let i = 0; i < 2600 * stage.spec.detail; i++) {
      const x = (r() - 0.5) * 84, z = (r() - 0.5) * 62, d = roadDist(x, z), y = land(x, z, d);
      if (y < 1.4 || d < 1.7) continue;
      if (i % 42 === 0) rocks.push({ x, y, z, yaw: r() * 6, s: 0.3 + r() * 0.8 });
      else if (i % 90 === 1 && y < 6) flock.push({ x, y, z, yaw: r() * 6, s: 0.8 });
      else tufts.push({ x, y, z, yaw: r() * 6, s: 0.5 + r() * 0.7 });
    }
    const tg = new Kit();
    for (let i = 0; i < 4; i++) tg.tube(0.09, 0, 0.6, 3, i % 2 ? 0x8fa246 : 0xc7a647, { at: [Math.cos(i * 1.57) * 0.13, 0.22, Math.sin(i * 1.57) * 0.13], rot: [Math.sin(i * 1.57) * 0.4, 0, -Math.cos(i * 1.57) * 0.4] });
    const grass = scatter(tg.geometry(), tufts);
    grass.castShadow = false;
    scene.add(grass, scatter(new Kit().ball(1, 0x8f948d, { scale: [1, 0.7, 1.2] }).geometry(), rocks), scatter(sheep(), flock));

    const hull = new Kit().slab([[-4.2, 0.2], [-3.6, -1.6], [3.6, -1.6], [5.4, 1.5], [-4.4, 1.2]], 3.6, INK.blue, {}, 0.05).box(8.6, 0.24, 3.7, INK.white, { at: [0.1, 0.4, 0] })
      .box(2.2, 1.9, 2.5, INK.white, { at: [-2.6, 2, 0] }).box(2.4, 0.2, 2.8, INK.red, { at: [-2.6, 3, 0] }).box(2.25, 0.5, 2.1, INK.glass, { at: [-2.58, 2.4, 0] }).tube(0.35, 0.3, 1.3, 9, INK.yellow, { at: [-3, 3.7, 0] })
      .box(1.3, 1.1, 1.3, INK.wood, { at: [0.6, 1.75, 0.4] }).box(1.3, 1.1, 1.3, INK.yellow, { at: [2.2, 1.75, -0.3] });
    this.ship.add(hull.mesh());
    this.ship.position.set(28, 0.7, 16);
    this.crate = new Kit().box(1.3, 1.3, 1.3, INK.wood).box(1.4, 0.18, 1.4, 0xc68b4f, { at: [0, 0.56, 0] }).box(1.4, 0.18, 1.4, 0xc68b4f, { at: [0, -0.56, 0] }).box(0.05, 6, 0.05, INK.black, { at: [0, 3.6, 0] }).mesh();
    this.car.root.scale.setScalar(0.62);
    this.car.wheels.forEach((w, i) => w.position.set(i % 2 ? -0.76 : 0.76, -0.24, i < 2 ? 1.24 : -1.2));
    scene.add(this.ship, this.crate, this.car.root, this.racer);
    this.racer.scale.setScalar(0.72);

    this.beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uP: { value: 0 } },
      vertexShader: `varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform float uP; varying vec2 vU; void main(){ float a = pow(1.0 - vU.y, 1.8) * 0.5; gl_FragColor = vec4(vec3(1.0,0.84,0.55) * a * uP, 1.0); }`,
    });
    for (const s of [-1, 1]) {
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(6, 0.7, 60, 20, 1, true).translate(0, 30, 0), this.beamMat);
      cone.rotation.z = (s * Math.PI) / 2;
      this.beam.add(cone);
    }
    this.beam.position.set(-19, top - 0.4 + 14.2 * 1.05, -12);
    scene.add(this.beam);

    const gg = new THREE.BufferGeometry();
    gg.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.18, 0.9, 0.16, -0.1, 0, 0, -0.2, 0, 0, 0.18, 0, 0, -0.2, -0.9, 0.16, -0.1], 3));
    const gm = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    for (let i = 0; i < 7; i++) {
      const g = new THREE.Mesh(gg, gm);
      this.gulls.push(g);
      scene.add(g);
    }
    this.blend();
  }

  private ground(): THREE.Mesh {
    const n = SIZE, g = new THREE.PlaneGeometry(SIZE, SIZE, n, n).rotateX(-Math.PI / 2), p = g.getAttribute("position"), d = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      d[i] = roadDist(p.getX(i), p.getZ(i));
      p.setY(i, land(p.getX(i), p.getZ(i), d[i]));
    }
    g.setAttribute("aRoad", new THREE.BufferAttribute(d, 1));
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial({ flatShading: true });
    m.onBeforeCompile = (s) => {
      s.uniforms.uTime = this.time;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aRoad; varying float vR; varying vec3 vWorld;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvR = aRoad; vWorld = position;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nuniform float uTime; varying float vR; varying vec3 vWorld; ${GLSL_NOISE}`).replace("#include <color_fragment>", `
        vec2 wp = vWorld.xz; float mid = vnoise(wp*0.8), wide = vfbm(wp*0.09);
        vec3 facet = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        vec3 c = mix(vec3(0.225,0.33,0.068), vec3(0.47,0.36,0.09), smoothstep(0.44, 0.58, wide + (mid-0.5)*0.15));
        c *= 0.9 + 0.16 * step(0.5, mid);
        c = mix(c, vec3(0.27,0.28,0.26)*(0.85+0.3*mid), smoothstep(0.84, 0.72, facet.y));
        c = mix(c, vec3(0.70,0.58,0.33), smoothstep(1.5, 1.0, vWorld.y + mid*0.5));
        float lap = vWorld.y - 0.22 - 0.16*sin(uTime*0.9 + mid*5.0);
        c = mix(c, c*0.7, smoothstep(0.5, 0.36, lap)); c = mix(c, vec3(0.92,0.97,0.94), smoothstep(0.16, 0.08, lap));
        float aa = fwidth(vR) + 0.03, on = 1.0 - smoothstep(1.05-aa, 1.05+aa, vR + (mid-0.5)*0.25);
        vec3 rd = vec3(0.60,0.42,0.22) * (0.94 + 0.12*mid) * (1.0 - 0.16*smoothstep(0.3, 0.1, abs(vR-0.5)));
        diffuseColor.rgb = mix(c, rd, on * step(0.9, vWorld.y));`);
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = mesh.castShadow = true;
    return mesh;
  }

  go(place: string): void {
    this.shot = place;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  private blend(): void {
    const n = this.night, u = this.sky.mesh.material.uniforms, s = this.sea.mesh.material.uniforms;
    u.uTop.value.lerpColors(DAY.top, DARK.top, n);
    u.uHor.value.lerpColors(DAY.hor, DARK.hor, n);
    u.uStars.value = n;
    u.uClouds.value = lerp(DAY.clouds, DARK.clouds, n);
    s.uDeep.value.lerpColors(DAY.deep, DARK.deep, n);
    s.uShallow.value.lerpColors(DAY.shallow, DARK.shallow, n);
    (this.scene.fog as THREE.Fog).color.lerpColors(DAY.fog, DARK.fog, n);
    this.sun.color.lerpColors(DAY.sun, DARK.sun, n);
    this.sun.intensity = lerp(DAY.power, DARK.power, n);
    this.hemi.color.lerpColors(DAY.sky, DARK.sky, n);
    this.hemi.groundColor.lerpColors(DAY.ground, DARK.ground, n);
    this.hemi.intensity = lerp(DAY.amb, DARK.amb, n);
    this.beamMat.uniforms.uP.value = smoothstep(0.35, 1, n);
  }

  frame(dt: number, calm: boolean): void {
    this.t += dt;
    const { t, camera } = this, shot = SHOTS[this.shot] ?? SHOTS.home;
    this.time.value = t;
    // On a tall screen the island needs more distance to fit; up close, the panel covers the lower half instead
    const tall = camera.aspect < 1, home = this.shot === "home";
    const from = this.tmp.set(...shot.from);
    const pull = home ? Math.max(1, 1.45 / camera.aspect) : tall ? 1.5 : 1;
    const fog = this.scene.fog as THREE.Fog;
    fog.near = 90 * pull;
    fog.far = 620 * pull;
    from.x = shot.at[0] + (from.x - shot.at[0]) * pull;
    from.y = shot.at[1] + (from.y - shot.at[1]) * pull;
    from.z = shot.at[2] + (from.z - shot.at[2]) * pull;
    if (!calm) from.x += Math.sin(t * 0.13) * (home ? 5 : 1.4);
    const rate = calm ? 20 : 2.4;
    this.eye.set(damp(this.eye.x, from.x, rate, dt), damp(this.eye.y, from.y, rate, dt), damp(this.eye.z, from.z, rate, dt));
    this.aim.set(damp(this.aim.x, shot.at[0], rate, dt), damp(this.aim.y, shot.at[1], rate, dt), damp(this.aim.z, shot.at[2], rate, dt));
    camera.position.copy(this.eye);
    camera.lookAt(this.aim);
    // The panel sits on the left (below, on a phone), so the place itself is framed in what's left
    const w = innerWidth, hgt = innerHeight;
    if (home) camera.setViewOffset(w, hgt, tall ? 0 : -w * 0.15, tall ? -hgt * 0.06 : -hgt * 0.07, w, hgt);
    else camera.setViewOffset(w, hgt, tall ? 0 : -Math.min(250, w * 0.19), tall ? hgt * 0.27 : 0, w, hgt);
    this.night = damp(this.night, shot.night, 2, dt);
    this.blend();

    this.drive = (this.drive + dt * 0.034) % 1;
    const a = loop.getPointAt(this.drive), b = loop.getPointAt((this.drive + 0.008) % 1);
    const ya = land(a.x, a.z, 0), yb = land(b.x, b.z, 0);
    this.car.root.position.set(a.x, ya + 0.38, a.z);
    this.car.root.lookAt(b.x, yb + 0.38, b.z);
    const lap = (this.t * 0.071) % 1, c = loop.getPointAt(lap), d = loop.getPointAt((lap + 0.008) % 1);
    this.racer.position.set(c.x, land(c.x, c.z, 0) + 0.06, c.z);
    this.racer.lookAt(d.x, land(d.x, d.z, 0) + 0.06, d.z);
    // Room for one on this road: the quick one goes round on the verge
    const beside = 0.95 * clamp01(1.6 - Math.min(Math.abs(lap - this.drive), 1 - Math.abs(lap - this.drive)) * 26);
    this.racer.translateX(beside);
    this.car.root.translateX(-beside * 0.7);
    for (const wh of this.car.wheels) wh.children[0].rotation.x += dt * 22;

    this.ship.position.y = 0.75 + seaHeight(28, 16, t, 0.35);
    this.ship.rotation.z = Math.sin(t * 0.8) * 0.025;
    this.crate.position.set(28.4 + Math.sin(t * 0.9) * 0.35, 6.4 + Math.sin(t * 0.35) * 1.2, 16);
    this.crate.rotation.z = Math.sin(t * 0.9) * -0.05;
    this.beam.rotation.y = t * 0.55;
    this.gulls.forEach((g, i) => {
      const s = t * (0.24 + i * 0.013) + i * 0.9, r = 11 + (i % 3) * 5, cx = i % 2 ? 26 : -16, cz = i % 2 ? 16 : -8;
      g.position.set(cx + Math.cos(s) * r, 17 + i * 1.1 + Math.sin(s * 2) * 1.5, cz + Math.sin(s) * r);
      g.rotation.set(0, -s, 0.35);
      g.scale.set(1, 1 + Math.sin(t * 7 + i * 2) * 2.4, 1);
    });
    this.sky.update(t, camera);
    this.sea.update(t);
  }

  /** Where a game's sign lands on screen, 0..1 each way */
  project(id: string): { x: number; y: number } {
    const v = this.tmp.set(...SIGNS[id]).project(this.camera);
    return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
  }

  dispose(): void {
    disposeScene(this.scene);
  }
}
