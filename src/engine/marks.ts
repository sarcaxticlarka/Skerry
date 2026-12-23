import * as THREE from "three";

/** Black marks left by sliding tyres: a fixed ring of flat quads, the oldest replaced first */
export class Marks {
  readonly mesh: THREE.Mesh;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly n: number;
  private i = 0;
  private readonly last = new Map<number, [number, number, number, number, number, number]>();

  constructor(n = 700) {
    this.n = n;
    this.pos = new Float32Array(n * 18);
    this.col = new Float32Array(n * 24);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
  }

  lay(wheel: number, on: number, x: number, y: number, z: number, nx: number, nz: number, dark: number): void {
    const was = this.last.get(wheel);
    if (on <= 0) {
      if (was) this.last.delete(wheel);
      return;
    }
    const w = 0.15, now: [number, number, number, number, number, number] = [x + nx * w, y + 0.02, z + nz * w, x - nx * w, y + 0.02, z - nz * w];
    if (!was) return void this.last.set(wheel, now);
    const d = Math.hypot(now[0] - was[0], now[2] - was[2]);
    if (d < 0.45) return;
    this.last.set(wheel, now);
    if (d > 6) return;
    const at = this.i * 18, [a, b, c, e, f, g] = was, [p, q, r, s, t, u] = now;
    this.pos.set([a, b, c, e, f, g, p, q, r, e, f, g, s, t, u, p, q, r], at);
    for (let v = 0; v < 6; v++) this.col.set([dark, dark, dark, on * 0.5], this.i * 24 + v * 4);
    const P = this.mesh.geometry.getAttribute("position") as THREE.BufferAttribute, C = this.mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    P.addUpdateRange(at, 18);
    C.addUpdateRange(this.i * 24, 24);
    P.needsUpdate = C.needsUpdate = true;
    this.i = (this.i + 1) % this.n;
  }
}
