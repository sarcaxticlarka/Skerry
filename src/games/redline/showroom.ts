import * as THREE from "three";
import { GroundShade } from "../../engine/kit.ts";
import { damp } from "../../engine/math.ts";
import { disposeScene, type Stage } from "../../engine/stage.ts";
import { carBody, Wheels } from "./body.ts";
import { carById, paintById, type CarId } from "./cars.ts";

/** The car on a turntable under strip lights, behind the garage's menus */
export class Showroom {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(28, 1, 0.1, 200);
  private readonly stage: Stage;
  private readonly still: boolean;
  private readonly table = new THREE.Group();
  private readonly shade = new GroundShade(1, 2.6, 5.6);
  private car: THREE.Object3D[] = [];
  private key = "";
  private turn = 0.75;
  private drop = 0;

  constructor(stage: Stage, still: boolean) {
    this.stage = stage;
    this.still = still;
    const { scene } = this, room = new THREE.Scene(), box = (w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.Color) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      room.add(m);
    };
    const lit = (k: number, warm = 0) => new THREE.Color(k, k * (1 - warm * 0.1), k * (1 - warm * 0.25));
    box(60, 30, 60, 0, 14, 0, lit(0.05));
    box(60, 0.1, 60, 0, -0.6, 0, lit(0.035));
    for (const x of [-4.4, -1.5, 1.5, 4.4]) box(0.55, 0.05, 11, x, 5.4, 0, lit(15));
    box(0.1, 3, 14, -13, 2.6, 0, lit(3.2, 1));
    box(14, 2.4, 0.1, 0, 2.4, 14, lit(2.2));
    box(0.1, 0.5, 12, 13, 1, 0, new THREE.Color(5, 0.35, 0.2));
    const pm = new THREE.PMREMGenerator(stage.renderer), env = pm.fromScene(room, 0.015, 0.1, 100).texture;
    pm.dispose();
    disposeScene(room);
    scene.environment = env;
    scene.userData.free = [env];
    scene.background = new THREE.Color(0x0a0d10);
    scene.fog = new THREE.Fog(0x0a0d10, 26, 64);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x15191c, roughness: 0.34, metalness: 0.2 }));
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 3.2, 0.08, 72).translate(0, 0.04, 0), new THREE.MeshStandardMaterial({ color: 0x1e2327, roughness: 0.22, metalness: 0.4 }));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.018, 8, 96).rotateX(Math.PI / 2).translate(0, 0.075, 0), new THREE.MeshBasicMaterial({ color: 0xff3b1f }));
    floor.receiveShadow = disc.receiveShadow = true;
    const key = stage.sun(0xffffff, 1.5, [0.35, 1, 0.45], 5);
    this.table.add(disc);
    const flat = new THREE.Object3D();
    flat.position.y = 0.08;
    flat.updateMatrixWorld();
    this.shade.place(0, flat);
    this.table.add(this.shade.mesh);
    scene.add(floor, rim, this.table, key, key.target);
  }

  show(id: CarId, paint: string): void {
    const key = `${id}/${paint}`;
    if (key === this.key) return;
    if (this.key && !this.key.startsWith(id)) this.drop = 0.12;
    this.key = key;
    for (const o of this.car) {
      this.table.remove(o);
      disposeScene(o);
    }
    const spec = carById(id), p = paintById(paint), b = carBody(spec, p.color, p.finish), w = new Wheels([spec]);
    b.u.uHead.value = 2.6;
    b.u.uTail.value = 0.9;
    b.root.position.y = 0.08;
    b.root.updateMatrixWorld(true);
    for (let i = 0; i < 4; i++) w.set(0, i, b.root.matrixWorld, spec, spec.radius, i < 2 ? 0.3 : 0, 0.5, 0);
    w.done();
    this.car = [b.root, w.root];
    this.table.add(...this.car);
  }

  frame = (dt: number): void => {
    // The shell draws this one, so the film's response is left to the renderer while it is up
    this.stage.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    if (!this.still) this.turn += dt * 0.17;
    this.table.rotation.y = this.turn;
    this.drop = damp(this.drop, 0, 7, dt);
    this.table.position.y = this.drop;
    const { camera } = this, w = innerWidth, h = innerHeight, tall = w < h * 0.95, panel = tall ? 0 : Math.min(620, w * 0.52);
    // As far back as it takes to get the whole car into what the menus leave free
    const lens = 27, room = 2 * Math.tan((lens * Math.PI) / 360) * ((w - panel) / h), back = Math.max(9.6, 5.5 / room);
    camera.position.set(0, 1.2 + back * 0.057, back);
    camera.lookAt(0, tall ? 0.4 : 0.55, 0);
    camera.setViewOffset(w, h, -panel / 2, tall ? h * 0.33 : 0, w, h);
    camera.fov = lens;
  };
  dispose = (): void => {
    this.stage.renderer.toneMapping = THREE.NoToneMapping;
    disposeScene(this.scene);
  };
}
