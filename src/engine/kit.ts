import * as THREE from "three";

type V3 = [number, number, number];
export interface Place {
  at?: V3;
  rot?: V3;
  scale?: V3 | number;
}
const tmp = new THREE.Object3D();

/**
 * Builds a model out of simple solids, each painted one colour, merged into a single mesh. One model is one draw
 * call, and there are no textures to load.
 */
export class Kit {
  private pos: number[] = [];
  private col: number[] = [];

  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, p: Place = {}): this {
    tmp.position.set(...(p.at ?? [0, 0, 0]));
    tmp.rotation.set(...(p.rot ?? [0, 0, 0]));
    if (typeof p.scale === "number") tmp.scale.setScalar(p.scale);
    else tmp.scale.set(...(p.scale ?? [1, 1, 1]));
    tmp.updateMatrix();
    const flat = geo.index ? geo.toNonIndexed() : geo;
    const a = flat.getAttribute("position"), v = new THREE.Vector3(), c = new THREE.Color(color);
    for (let i = 0; i < a.count; i++) {
      v.fromBufferAttribute(a, i).applyMatrix4(tmp.matrix);
      this.pos.push(v.x, v.y, v.z);
      this.col.push(c.r, c.g, c.b);
    }
    geo.dispose();
    if (flat !== geo) flat.dispose();
    return this;
  }

  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, p?: Place): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, p);
  }
  /** Upright cylinder or cone */
  tube(r0: number, r1: number, h: number, sides: number, color: THREE.ColorRepresentation, p?: Place): this {
    return this.add(new THREE.CylinderGeometry(r1, r0, h, sides), color, p);
  }
  ball(r: number, color: THREE.ColorRepresentation, p?: Place, detail = 1): this {
    return this.add(new THREE.IcosahedronGeometry(r, detail), color, p);
  }
  /** A side profile (x, y pairs) given thickness along z, centred on z = 0 */
  slab(points: [number, number][], depth: number, color: THREE.ColorRepresentation, p?: Place, bevel = 0): this {
    const s = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelOffset: -bevel, bevelThickness: bevel, bevelSegments: bevel > 0.06 ? 4 : 1 });
    g.translate(0, 0, -(depth - bevel * 2) / 2);
    return this.add(g, color, p);
  }

  /** Curves come out smooth and corners sharp: faces that meet at less than `crease` degrees share their shading */
  geometry(crease = 38): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(creased(this.pos, crease), 3));
    return g;
  }

  mesh(mat: THREE.Material = paint(), crease?: number): THREE.Mesh {
    const m = new THREE.Mesh(this.geometry(crease), mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }
}

function creased(pos: number[], degrees: number): Float32Array {
  const n = pos.length / 3, face = new Float32Array(pos.length), out = new Float32Array(pos.length), min = Math.cos((degrees * Math.PI) / 180), at = new Map<string, number[]>();
  for (let i = 0; i < n; i += 3) {
    const o = i * 3, ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2], bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
    // Left as long as twice the face's area, so big faces count for more
    for (let k = 0; k < 3; k++) {
      face.set([x, y, z], o + k * 3);
      const key = `${Math.round(pos[o + k * 3] * 500)},${Math.round(pos[o + k * 3 + 1] * 500)},${Math.round(pos[o + k * 3 + 2] * 500)}`, l = at.get(key);
      if (l) l.push(i + k);
      else at.set(key, [i + k]);
    }
  }
  for (const near of at.values()) for (const i of near) {
    const a = i * 3, la = Math.hypot(face[a], face[a + 1], face[a + 2]) || 1;
    let x = 0, y = 0, z = 0;
    for (const j of near) {
      const b = j * 3, lb = Math.hypot(face[b], face[b + 1], face[b + 2]) || 1;
      if ((face[a] * face[b] + face[a + 1] * face[b + 1] + face[a + 2] * face[b + 2]) / (la * lb) < min) continue;
      x += face[b]; y += face[b + 1]; z += face[b + 2];
    }
    const l = Math.hypot(x, y, z) || 1;
    out[a] = x / l; out[a + 1] = y / l; out[a + 2] = z / l;
  }
  return out;
}

/** Lacquer: a hard highlight, and the sky mirrored more the flatter you look along it. Give it an `envMap` to mirror */
export function lacquer(o: THREE.MeshPhongMaterialParameters = {}): THREE.MeshPhongMaterial {
  const m = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 95, specular: 0x6a6a6a, combine: THREE.MixOperation, ...o });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace("#include <envmap_fragment>", THREE.ShaderChunk.envmap_fragment.replace(/specularStrength \* reflectivity/g,
      "(0.05 + 0.6 * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0))"));
  };
  return m;
}

/** What a car's paint mirrors: the level's own sky above, its ground below. Drawn once */
export function skyCube(r: THREE.WebGLRenderer, sky: { mesh: THREE.Mesh }, ground: THREE.ColorRepresentation): THREE.WebGLCubeRenderTarget {
  const to = new THREE.WebGLCubeRenderTarget(96, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), scene = new THREE.Scene(), cam = new THREE.CubeCamera(1, 4000, to);
  const parent = sky.mesh.parent, floor = new THREE.Mesh(new THREE.CircleGeometry(2500, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: ground }));
  floor.position.y = -40;
  scene.add(sky.mesh, floor);
  cam.update(r, scene);
  parent?.add(sky.mesh);
  floor.geometry.dispose();
  floor.material.dispose();
  return to;
}

/** Soft darkness on the ground under things that stand close to it: it is what makes a car look heavy */
export class GroundShade {
  readonly mesh: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly up = new THREE.Matrix4().makeTranslation(0, 0.025, 0);
  constructor(n: number, w: number, d: number) {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      vertexShader: "varying vec2 p; void main(){ p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }",
      fragmentShader: "varying vec2 p; void main(){ vec2 q = abs(p); float a = (1.0 - smoothstep(0.35, 1.0, q.x)) * (1.0 - smoothstep(0.5, 1.0, q.y)); gl_FragColor = vec4(0.02, 0.04, 0.05, a * 0.55); }",
    }), n);
    this.mesh.frustumCulled = false;
  }
  /** Under something whose origin is on the ground; `fade` shrinks it away as the thing leaves the ground */
  place(i: number, root: THREE.Object3D, fade = 1): void {
    this.m.multiplyMatrices(root.matrixWorld, this.up);
    if (fade !== 1) this.m.scale(new THREE.Vector3(fade, 1, fade));
    this.mesh.setMatrixAt(i, this.m);
  }
}

export const paint = (o: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial =>
  new THREE.MeshLambertMaterial({ vertexColors: true, ...o });

/** Many copies of one model in one draw call */
export function scatter(geo: THREE.BufferGeometry, places: { x: number; y: number; z: number; yaw: number; s: number; tilt?: number }[], mat: THREE.Material = paint()): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, places.length);
  places.forEach((p, i) => {
    tmp.position.set(p.x, p.y, p.z);
    tmp.rotation.set(p.tilt ?? 0, p.yaw, 0);
    tmp.scale.setScalar(p.s);
    tmp.updateMatrix();
    m.setMatrixAt(i, tmp.matrix);
  });
  m.castShadow = m.receiveShadow = true;
  m.computeBoundingSphere();
  return m;
}

/** Small things over a wide area, in parcels, so only those near the camera are drawn: call `near` each frame */
export class Parcels {
  readonly root = new THREE.Group();
  constructor(geo: THREE.BufferGeometry, places: Parameters<typeof scatter>[1], size = 56, mat: THREE.Material = paint(), shadow = false) {
    const by = new Map<string, typeof places>();
    for (const p of places) {
      const k = `${Math.floor(p.x / size)},${Math.floor(p.z / size)}`, l = by.get(k);
      if (l) l.push(p);
      else by.set(k, [p]);
    }
    for (const l of by.values()) {
      const m = scatter(geo, l, mat);
      m.castShadow = shadow;
      this.root.add(m);
    }
  }
  near(at: THREE.Vector3, reach: number): void {
    for (const o of this.root.children) {
      const s = (o as THREE.InstancedMesh).boundingSphere!;
      o.visible = s.center.distanceTo(at) < reach + s.radius;
    }
  }
}
