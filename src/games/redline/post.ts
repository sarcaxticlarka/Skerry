import * as THREE from "three";

const QUAD = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

/**
 * What a camera adds to the light it catches: glare around anything very bright, a film's response to brightness, a
 * darker rim, and a rush at the edges when it moves fast. The scene is drawn into a buffer that can hold more light than
 * a screen can show, and is brought down to what it can only at the very end.
 */
export class Film {
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly full: THREE.WebGLRenderTarget;
  private readonly chain: THREE.WebGLRenderTarget[] = [];
  private readonly down: THREE.ShaderMaterial;
  private readonly up: THREE.ShaderMaterial;
  private readonly last: THREE.ShaderMaterial;
  /** Speed, 0..1, where the road runs to on the screen, how far time runs backwards, and how much glare */
  readonly look = { rush: 0, at: new THREE.Vector2(0.5, 0.5), rewind: 0, glare: 0.055, exposure: 1, wet: 0, time: 0 };
  private readonly size = new THREE.Vector2();

  constructor(samples: number) {
    const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
    this.full = new THREE.WebGLRenderTarget(4, 4, { ...o, samples });
    for (let i = 0; i < 6; i++) this.chain.push(new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false }));
    const mat = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, blending: THREE.Blending = THREE.NoBlending) => new THREE.ShaderMaterial({ vertexShader: QUAD, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending });
    this.down = mat(/* glsl */ `
      varying vec2 vUv; uniform sampler2D uFrom; uniform vec2 uPx; uniform float uFirst;
      vec3 t(vec2 o){ return min(texture2D(uFrom, vUv + o * uPx).rgb, vec3(24.0)); }
      void main(){
        vec3 a = t(vec2(-1.0, -1.0)), b = t(vec2(1.0, -1.0)), c = t(vec2(-1.0, 1.0)), d = t(vec2(1.0, 1.0)), e = t(vec2(0.0));
        vec3 f = t(vec2(-2.0, 0.0)), g = t(vec2(2.0, 0.0)), h = t(vec2(0.0, -2.0)), i = t(vec2(0.0, 2.0));
        if (uFirst > 0.5) {
          // A single hot pixel must not flicker as it moves
          vec4 w = 1.0 / (1.0 + vec4(dot(a, vec3(0.33)), dot(b, vec3(0.33)), dot(c, vec3(0.33)), dot(d, vec3(0.33))));
          gl_FragColor = vec4((a * w.x + b * w.y + c * w.z + d * w.w) / dot(w, vec4(1.0)), 1.0);
        } else gl_FragColor = vec4((a + b + c + d) * 0.155 + e * 0.14 + (f + g + h + i) * 0.06, 1.0);
      }`, { uFrom: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.up = mat(/* glsl */ `
      varying vec2 vUv; uniform sampler2D uFrom; uniform vec2 uPx; uniform float uMix;
      void main(){ vec3 s = texture2D(uFrom, vUv).rgb * 4.0; for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? -1.0 : 1.0, (i & 1) == 0 ? -1.0 : 1.0); s += texture2D(uFrom, vUv + o * uPx).rgb + 2.0 * texture2D(uFrom, vUv + (i < 2 ? vec2(o.y, 0.0) : vec2(0.0, o.y)) * uPx).rgb; }
        gl_FragColor = vec4(s / 16.0, uMix); }`, { uFrom: { value: null }, uPx: { value: new THREE.Vector2() }, uMix: { value: 0.6 } }, THREE.NormalBlending);
    this.up.transparent = true;
    this.last = mat(/* glsl */ `
      varying vec2 vUv; uniform sampler2D uScene, uGlow; uniform vec2 uAt; uniform float uRush, uGlare, uExposure, uRewind, uTime, uAspect;
      float grain(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
      vec3 film(vec3 c){
        c *= 1.0 / 0.6;
        c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
        c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
        return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
      }
      void main(){
        vec2 uv = vUv, away = uv - uAt;
        float edge = smoothstep(0.16, 0.75, length(away * vec2(min(1.0, uAspect * 0.62), 1.0)));
        if (uRewind > 0.0) uv.x += (grain(vec2(floor(uv.y * 90.0), floor(uTime * 24.0))) - 0.5) * 0.012 * uRewind * step(0.8, grain(vec2(floor(uv.y * 22.0), floor(uTime * 12.0))));
        vec3 c = texture2D(uScene, uv).rgb;
        float rush = uRush * edge;
        if (rush > 0.01) {
          float j = grain(vUv * 917.0) * 0.9;
          for (int i = 1; i < 7; i++) c += texture2D(uScene, uv - away * rush * 0.085 * (float(i) - j) / 6.0).rgb;
          c /= 7.0;
        }
        c = mix(c, texture2D(uGlow, uv).rgb, uGlare);
        vec2 q = vUv - 0.5;
        c *= 1.0 - dot(q, q) * 0.62;
        c = film(c * uExposure);
        // A little more colour in the middle tones than a plain curve leaves
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, 1.09);
        c = mix(c, vec3(l) * vec3(0.78, 0.95, 1.12), uRewind * 0.5);
        c *= 1.0 + (grain(vUv * 731.0 + fract(uTime)) - 0.5) * 0.045;
        c += (grain(vUv * 517.0) - 0.5) * 0.0012;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
        #include <colorspace_fragment>
      }`, { uScene: { value: this.full.texture }, uGlow: { value: this.chain[0].texture }, uAt: { value: this.look.at }, uRush: { value: 0 }, uGlare: { value: 0 }, uExposure: { value: 1 }, uRewind: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1 } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.down);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private pass(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    r.setRenderTarget(to);
    r.render(this.scene, this.cam);
  }

  render(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const { full, chain, size, look } = this, clear = r.autoClear;
    r.getDrawingBufferSize(size);
    if (full.width !== size.x || full.height !== size.y) {
      full.setSize(size.x, size.y);
      chain.forEach((c, i) => c.setSize(Math.max(2, size.x >> (i + 1)), Math.max(2, size.y >> (i + 1))));
    }
    r.setRenderTarget(full);
    r.clear();
    r.render(scene, camera);
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    let from: THREE.WebGLRenderTarget = full;
    for (const [i, c] of chain.entries()) {
      const u = this.down.uniforms;
      u.uFrom.value = from.texture;
      u.uPx.value.set(1 / from.width, 1 / from.height);
      u.uFirst.value = i ? 0 : 1;
      this.pass(r, this.down, c);
      from = c;
    }
    for (let i = chain.length - 2; i >= 0; i--) {
      const u = this.up.uniforms;
      u.uFrom.value = chain[i + 1].texture;
      u.uPx.value.set(1 / chain[i + 1].width, 1 / chain[i + 1].height);
      this.pass(r, this.up, chain[i]);
    }
    const u = this.last.uniforms;
    u.uRush.value = look.rush;
    u.uGlare.value = look.glare;
    u.uExposure.value = look.exposure;
    u.uRewind.value = look.rewind;
    u.uTime.value = look.time;
    u.uAspect.value = size.x / size.y;
    this.pass(r, this.last, null);
    r.autoClear = clear;
    r.shadowMap.autoUpdate = true;
  }

  dispose(): void {
    for (const t of [this.full, ...this.chain]) t.dispose();
    for (const m of [this.down, this.up, this.last]) m.dispose();
    this.quad.geometry.dispose();
  }
}
