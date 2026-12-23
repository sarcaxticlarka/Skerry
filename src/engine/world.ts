import * as THREE from "three";

export interface SkyLook {
  top: number;
  horizon: number;
  /** Where the sun or moon hangs, and its colour; radius 0 hides it */
  sun: [number, number, number];
  sunColor: number;
  sunSize: number;
  clouds: number;
  stars: number;
}

const NOISE = /* glsl */ `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float vfbm(vec2 p){ return vnoise(p)*0.5 + vnoise(p*2.1)*0.27 + vnoise(p*4.3)*0.15 + vnoise(p*8.7)*0.08; }
`;
export { NOISE as GLSL_NOISE };

/** Flat bands of cloud, a hard-edged sun, stars at night: painted rather than photographed */
export class Sky {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor(look: SkyLook, radius = 900) {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uTop: { value: new THREE.Color(look.top) }, uHor: { value: new THREE.Color(look.horizon) },
        uSun: { value: new THREE.Vector3(...look.sun).normalize() }, uSunCol: { value: new THREE.Color(look.sunColor) },
        uSize: { value: look.sunSize }, uClouds: { value: look.clouds }, uStars: { value: look.stars }, uTime: { value: 0 },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = (projectionMatrix * modelViewMatrix * vec4(position,1.0)).xyww; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop, uHor, uSun, uSunCol; uniform float uSize, uClouds, uStars, uTime; varying vec3 vDir;
        ${NOISE}
        void main(){
          vec3 d = normalize(vDir);
          float up = max(d.y, 0.0);
          vec3 c = mix(uHor, uTop, 1.0 - pow(1.0 - up, 3.2));
          float a = acos(clamp(dot(d, uSun), -1.0, 1.0));
          c += uSunCol * exp(-a * 7.0) * 0.22 * step(0.0001, uSize);
          c = mix(c, uSunCol, smoothstep(uSize + 0.0025, uSize - 0.0025, a) * step(0.0001, uSize));
          vec2 sp = d.xz / (up + 0.25);
          float st = step(0.9965, hash(floor(sp * 130.0)));
          c += vec3(st) * uStars * smoothstep(0.12, 0.5, up) * (0.6 + 0.4 * sin(uTime * 2.0 + hash(floor(sp*130.0)+3.0) * 40.0));
          vec2 q = d.xz / (up + 0.16) * vec2(0.55, 1.5) + vec2(uTime * 0.006, 0.0);
          float n = vfbm(q * 1.6);
          float cl = smoothstep(0.56, 0.60, n) * 0.55 + smoothstep(0.64, 0.67, n) * 0.45;
          vec3 cc = mix(uHor, vec3(1.0), 0.45) * mix(1.0, 0.92, smoothstep(0.64, 0.67, n));
          c = mix(c, cc, cl * uClouds * smoothstep(0.02, 0.16, d.y));
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 20), mat);
    this.mesh.frustumCulled = false;
    // Drawn last, at the very back, so only the sky you can see is worked out
    this.mesh.renderOrder = 10;
  }

  update(t: number, camera: THREE.Camera): void {
    this.mesh.material.uniforms.uTime.value = t;
    this.mesh.position.copy(camera.position);
  }
}

export interface SeaLook {
  deep: number;
  shallow: number;
  foam: number;
  waves: number;
  sun?: [number, number, number];
  glint?: number;
}

/** Open sea: rolling vertices near the middle, banded colour and thin foam lines worked out per pixel */
export class Sea {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(look: SeaLook, size = 1600, segments = 96) {
    const geo = new THREE.PlaneGeometry(size, size, segments, segments).rotateX(-Math.PI / 2);
    // Denser towards the centre, where it is seen up close
    const p = geo.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / (size / 2), z = p.getZ(i) / (size / 2);
      p.setX(i, Math.sign(x) * x * x * (size / 2));
      p.setZ(i, Math.sign(z) * z * z * (size / 2));
    }
    const mat = new THREE.ShaderMaterial({
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uTime: { value: 0 }, uDeep: { value: new THREE.Color(look.deep) }, uShallow: { value: new THREE.Color(look.shallow) },
        uFoam: { value: new THREE.Color(look.foam) }, uAmp: { value: look.waves }, uSun: { value: new THREE.Vector3(...(look.sun ?? [0, 1, 0])).normalize() },
        uGlint: { value: look.glint ?? 0 },
      }]),
      vertexShader: /* glsl */ `
        uniform float uTime, uAmp; varying vec3 vW; varying float vH;
        #include <fog_pars_vertex>
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          float h = sin(w.x*0.11 + uTime*0.9)*0.5 + sin(w.z*0.17 - uTime*0.7 + w.x*0.05)*0.35 + sin((w.x+w.z)*0.31 + uTime*1.6)*0.15;
          w.y += h * uAmp; vH = h; vW = w.xyz;
          vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uDeep, uShallow, uFoam, uSun; uniform float uTime, uGlint; varying vec3 vW; varying float vH;
        #include <fog_pars_fragment>
        ${NOISE}
        void main(){
          vec2 p = vW.xz;
          float dist = length(cameraPosition - vW);
          float far = 1.0 - smoothstep(60.0, 260.0, dist);
          float n = vfbm(p*0.045 + vec2(uTime*0.02, uTime*0.013));
          vec3 c = mix(uDeep, uShallow, smoothstep(0.35, 0.68, n + vH*0.12));
          float r = vnoise(p*0.32 + vec2(uTime*0.25, -uTime*0.16)) + vnoise(p*0.41 - vec2(uTime*0.2, uTime*0.12));
          float line = smoothstep(0.035, 0.0, abs(r - 1.0)) * smoothstep(0.48, 0.66, n) * far;
          c = mix(c, uFoam, line * 0.6);
          vec3 V = normalize(cameraPosition - vW);
          vec3 N = normalize(vec3(vnoise(p*1.9+uTime*0.9)-0.5, 2.2, vnoise(p*1.9+9.0-uTime*0.8)-0.5));
          c += uFoam * step(0.991, dot(N, normalize(V + uSun))) * uGlint * 0.6 * smoothstep(28.0, 90.0, dist);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
  }

  update(t: number): void {
    this.mesh.material.uniforms.uTime.value = t;
  }
}

/** Rain in a box that wraps round the camera, all in the vertex shader. How much of it falls can change as it falls */
export class Rainfall {
  readonly mesh: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly n: number;
  constructor(detail: number) {
    const n = (this.n = Math.round(1700 * detail)), pos = new Float32Array(n * 6), tip = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 34, y = Math.random() * 34, z = Math.random() * 34;
      pos.set([x, y, z, x, y + 0.9, z], i * 6);
      tip[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("tip", new THREE.BufferAttribute(tip, 1));
    this.mesh = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uT: { value: 0 }, uCam: { value: new THREE.Vector3() }, uV: { value: new THREE.Vector3() }, uA: { value: 0 } },
      vertexShader: `attribute float tip; uniform float uT; uniform vec3 uCam, uV; void main(){ vec3 b = position - vec3(0.0, tip*0.9, 0.0); vec3 fall = vec3(2.0,-21.0,1.0);
        vec3 p = mod(b + fall*uT - uCam, 34.0) - 17.0 + uCam; p -= (fall - uV) * 0.035 * tip; gl_Position = projectionMatrix * viewMatrix * vec4(p,1.0); }`,
      fragmentShader: `uniform float uA; void main(){ gl_FragColor = vec4(0.72,0.82,0.9,0.3*uA); }`,
    }));
    this.mesh.frustumCulled = false;
  }
  update(t: number, amount: number, camera: THREE.Camera, v: { vx: number; vy: number; vz: number }): void {
    this.mesh.visible = amount > 0.02;
    this.mesh.geometry.setDrawRange(0, Math.round(this.n * Math.min(1, amount * 1.2)) * 2);
    const u = this.mesh.material.uniforms;
    u.uT.value = t;
    u.uCam.value.copy(camera.position);
    u.uV.value.set(v.vx, v.vy, v.vz);
    u.uA.value = Math.min(1, amount + 0.3);
  }
}

/** Snow, in the same kind of box as the rain */
export class Snowfall {
  readonly mesh: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(detail: number) {
    const pos = new Float32Array(Math.round(1100 * detail) * 3).map(() => Math.random() * 34), g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.mesh = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uT: { value: 0 }, uCam: { value: new THREE.Vector3() }, uPx: { value: 800 } },
      vertexShader: `uniform float uT, uPx; uniform vec3 uCam; void main(){ vec3 b = position + vec3(sin(uT*0.7+position.y)*0.6, -1.9*uT, cos(uT*0.5+position.x)*0.6);
        vec3 p = mod(b - uCam, 34.0) - 17.0 + uCam; vec4 mv = viewMatrix * vec4(p,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(uPx*0.05/-mv.z, 1.5, 9.0); }`,
      fragmentShader: `void main(){ float d = length(gl_PointCoord-0.5); if (d > 0.5) discard; gl_FragColor = vec4(1.0,1.0,1.0,0.85); }`,
    }));
    this.mesh.frustumCulled = false;
  }
  update(t: number, camera: THREE.Camera, pixelHeight: number): void {
    const u = this.mesh.material.uniforms;
    u.uT.value = t;
    u.uCam.value.copy(camera.position);
    u.uPx.value = pixelHeight;
  }
}

/** Same waves as the sea shader, for anything that floats on it */
export const seaHeight = (x: number, z: number, t: number, amp: number): number =>
  (Math.sin(x * 0.11 + t * 0.9) * 0.5 + Math.sin(z * 0.17 - t * 0.7 + x * 0.05) * 0.35 + Math.sin((x + z) * 0.31 + t * 1.6) * 0.15) * amp;

/**
 * Pooled particles: a fixed set of soft round points, recycled oldest first. Nothing is allocated while playing.
 */
export class Particles {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly n: number;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly look: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly grow: Float32Array;
  private readonly tmp = new THREE.Color();
  private next = 0;
  private alive = 0;

  constructor(n: number, additive = false) {
    this.n = n;
    this.pos = new Float32Array(n * 3).fill(-9999);
    this.col = new Float32Array(n * 3);
    this.look = new Float32Array(n * 2); // size, opacity
    this.vel = new Float32Array(n * 4); // xyz, gravity
    this.life = new Float32Array(n * 2); // left, total
    this.grow = new Float32Array(n * 2); // growth per second, start opacity
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("look", new THREE.BufferAttribute(this.look, 2).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 600 } },
      vertexShader: `attribute vec3 color; attribute vec2 look; uniform float uScale; varying vec4 vC;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vC = vec4(color, look.y * smoothstep(2.0, 9.0, -mv.z)); gl_Position = projectionMatrix * mv;
        gl_PointSize = look.x * uScale * projectionMatrix[1][1] / max(0.1, gl_Position.w); }`,
      fragmentShader: `varying vec4 vC; void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0, a = 1.0 - d * d; a = d < 1.0 ? a * a : 0.0;
        if (a * vC.a < 0.01) discard; gl_FragColor = vec4(vC.rgb * (1.0 - q.y * 0.35), a * vC.a); 
        #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, o: { color: number; size: number; grow?: number; life: number; opacity?: number; gravity?: number }): void {
    const i = this.next;
    this.next = (i + 1) % this.n;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz, o.gravity ?? 0], i * 4);
    this.tmp.set(o.color);
    this.col.set([this.tmp.r, this.tmp.g, this.tmp.b], i * 3);
    this.look[i * 2] = o.size;
    this.look[i * 2 + 1] = this.grow[i * 2 + 1] = o.opacity ?? 0.8;
    this.grow[i * 2] = o.grow ?? 0;
    this.life[i * 2] = this.life[i * 2 + 1] = o.life;
    this.alive = Math.max(this.alive, o.life);
  }

  update(dt: number, pixelHeight: number): void {
    if (this.alive <= 0) return;
    this.alive -= dt;
    this.points.material.uniforms.uScale.value = pixelHeight / 2;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i * 2] <= 0) continue;
      this.life[i * 2] -= dt;
      if (this.life[i * 2] <= 0) {
        this.look[i * 2 + 1] = 0;
        continue;
      }
      this.vel[i * 4 + 1] -= this.vel[i * 4 + 3] * dt;
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] += this.vel[i * 4 + k] * dt;
      this.look[i * 2] += this.grow[i * 2] * dt;
      this.look[i * 2 + 1] = this.grow[i * 2 + 1] * Math.min(1, (this.life[i * 2] / this.life[i * 2 + 1]) * 1.6);
    }
    for (const a of ["position", "color", "look"]) this.points.geometry.getAttribute(a).needsUpdate = true;
  }
}
