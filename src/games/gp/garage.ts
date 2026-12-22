import * as THREE from "three";
import { GroundShade, Kit, paint, skyCube } from "../../engine/kit.ts";
import { damp } from "../../engine/math.ts";
import { aimSun, disposeScene, type Stage } from "../../engine/stage.ts";
import { Sea, Sky } from "../../engine/world.ts";
import { racer, Wheels, type RacerModel } from "./model.ts";
import type { Livery } from "./race.ts";
import type { ThemeId } from "./setup.ts";
import { HUBS } from "./car.ts";
import type { TyreId } from "./spec.ts";
import { LOOKS } from "./themes.ts";

/** The car on the quay, behind the paddock's menus. The sky and sea are those of the place being looked at */
export class Garage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 2200);
  private readonly stage: Stage;
  private readonly spin = new THREE.Group();
  private readonly light: THREE.DirectionalLight;
  private readonly hemi = new THREE.HemisphereLight();
  private sky: Sky | null = null;
  private shine: THREE.WebGLCubeRenderTarget | null = null;
  private readonly shade = new GroundShade(1, 2.5, 6.2);
  private sea: Sea | null = null;
  private car: RacerModel | null = null;
  private wheels: Wheels | null = null;
  private theme: ThemeId | null = null;
  private key = "";
  private t = 0;
  private turn = 0.9;
  private readonly still: boolean;

  constructor(stage: Stage, still: boolean) {
    this.stage = stage;
    this.still = still;
    this.light = stage.sun(0xffffff, 3, [-0.45, 0.62, 0.8], 7);
    const deck = new Kit().tube(4.6, 4.6, 0.5, 40, 0xf2f1ea, { at: [0, -0.25, 0] }).tube(4.75, 4.75, 0.42, 40, 0x18272b, { at: [0, -0.32, 0] });
    // Laid out like a signal flag underfoot
    for (const [r, c] of [[4.1, 0x23579b], [3.3, 0xf2f1ea]] as const) deck.tube(r, r, 0.02, 40, c, { at: [0, r > 4 ? 0.005 : 0.015, 0] });
    const quay = new Kit();
    for (let i = -9; i < 10; i++) quay.box(2.3, 0.5, 9, i & 1 ? 0xa39f92 : 0xb0ac9f, { at: [i * 2.34, -0.75, -1] });
    quay.box(46, 5, 9, 0x8a877b, { at: [0, -3.5, -1] });
    for (let i = -4; i < 5; i++) quay.tube(0.22, 0.28, 0.6, 9, 0x18272b, { at: [i * 4.9, -0.2, -5] });
    this.spin.add(deck.mesh());
    this.scene.add(this.spin, quay.mesh(paint()), this.light, this.light.target, this.hemi);
    aimSun(this.light, 0, 0, 0);
  }

  show(theme: ThemeId, livery: Livery, tyre: TyreId): void {
    if (theme !== this.theme) {
      this.theme = theme;
      for (const o of [this.sky?.mesh, this.sea?.mesh]) if (o) {
        this.scene.remove(o);
        o.geometry.dispose();
        o.material.dispose();
      }
      const l = LOOKS[theme];
      this.sky = new Sky(l.sky, 1500);
      this.sea = new Sea(l.sea, 2600, 70);
      this.sea.mesh.position.y = -3.4;
      this.scene.add(this.sky.mesh, this.sea.mesh);
      this.shine?.dispose();
      this.shine = skyCube(this.stage.renderer, this.sky, 0xb9b8ac);
      this.scene.userData.free = [this.shine];
      if (this.car) this.car.paint.envMap = this.shine.texture;
      this.scene.fog = new THREE.Fog(l.fog[0], 120, 1200);
      this.light.color.set(l.sun);
      this.light.intensity = Math.max(2.5, l.power);
      this.hemi.color.set(l.ambient[0]);
      this.hemi.groundColor.set(l.ambient[1]);
      this.hemi.intensity = l.ambient[2];
    }
    const key = JSON.stringify([livery, tyre]);
    if (key !== this.key) {
      this.key = key;
      if (this.car && this.wheels) {
        this.spin.remove(this.car.root, this.wheels.mesh);
        disposeScene(this.car.root);
        disposeScene(this.wheels.mesh);
      }
      this.car = racer(livery);
      this.car.paint.envMap = this.shine!.texture;
      this.wheels = new Wheels([tyre]);
      this.car.flap.rotation.x = -0.62;
      this.car.root.position.y = 0.03;
      this.spin.add(this.car.root, this.wheels.mesh);
      const flat = new THREE.Object3D();
      flat.position.y = 0.03;
      flat.updateMatrixWorld();
      this.shade.place(0, flat);
      this.shade.mesh.instanceMatrix.needsUpdate = true;
      this.spin.add(this.shade.mesh);
      HUBS.forEach(([x, z], i) => this.wheels!.set(i, flat, x, 0.34, z, i < 2 ? 0.22 : 0, 0.4, i > 1));
    }
  }

  frame = (dt: number): void => {
    this.t += dt;
    if (!this.still) this.turn += dt * 0.16;
    this.spin.rotation.y = this.turn;
    const { camera } = this, w = innerWidth, hgt = innerHeight, tall = w < hgt * 0.95;
    camera.position.set(0, 3.3, tall ? 17 : 13);
    camera.lookAt(0, 0.3, 0);
    const panel = tall ? 0 : Math.min(620, w * 0.52);
    camera.setViewOffset(w, hgt, -panel / 2, tall ? hgt * 0.33 : 0, w, hgt);
    camera.fov = damp(camera.fov, tall ? 32 : 30 * Math.min(1.7, Math.max(1, 0.62 / ((w - panel) / hgt))), 8, dt);
    this.sky?.update(this.t, camera);
    this.sea?.update(this.t);
  };

  dispose = (): void => disposeScene(this.scene);
}
