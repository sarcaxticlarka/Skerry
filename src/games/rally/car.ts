import { approach, clamp, damp, noise2 } from "../../engine/math.ts";
import { SURFACES, type Road, type Rock, type SurfaceProps } from "./road.ts";

/**
 * A small four-wheel-drive rally car as a full rigid body on four sprung wheels.
 *
 * - Each wheel has a spring, a damper and its own rotation speed. The load on it decides how much it can grip.
 * - Tyre force follows a combined-slip curve: it rises to a peak, then falls away as the tyre slides. Braking and
 *   cornering share the same grip, so a locked wheel can't steer, and the handbrake swings the back round.
 * - Loose surfaces peak at larger slip angles, which is why gravel rewards sliding and tarmac doesn't.
 * - With the driving help on, the handbrake and the wheel together start a drift that is steered, not caught: see hold().
 * - With the driving help on, the brakes ease off any wheel about to lock, so braking hard still leaves you the steering.
 *
 * Runs at 240 Hz. Wheel spin is stiff (light wheel, strong tyre), so it is integrated implicitly to stay stable.
 * Axes: Y up; the car's own +Z is forward and +X is left. No allocation while driving.
 */
export const CAR_HZ = 240;
const G = 10.6;
const R = 0.33;
const WHEEL_I = 1.1;
/** Hub at full droop: left/right, height, front/back */
const HUBS: readonly [number, number, number][] = [[0.76, -0.33, 1.24], [-0.76, -0.33, 1.24], [0.76, -0.33, -1.2], [-0.76, -0.33, -1.2]];
const TRAVEL = 0.27;
const AIR = 0.95;
/** What nitro adds, m/s² from low speed; it fades towards 200 km/h */
const BOOST = 6.2;
/** How firmly the help stops a swing once the driver has straightened up, per second */
const SETTLE = 24;
/** What the help adds to the tyres' hold along the car while braking: a key is all or nothing, so all has to be good */
const BITE = 1.22;
/** N at the tyres with the pedal up: enough that letting go of the throttle is felt */
const COAST = 1500;
/** Seconds the brake is held at a standstill before it means reverse. A fresh press means it at once */
const REVERSE_AFTER = 0.55;
const CORNERS: readonly [number, number, number][] = [
  [0.8, -0.2, 1.9], [-0.8, -0.2, 1.9], [0.8, -0.2, -1.75], [-0.8, -0.2, -1.75],
  [0.6, 0.78, 0.35], [-0.6, 0.78, 0.35], [0.6, 0.78, -1.2], [-0.6, 0.78, -1.2],
];
const GEARS = [3.6, 2.35, 1.72, 1.34, 1.08, 0.9];

/** What makes one car different from another */
export interface CarSpec {
  mass: number;
  /** W, and N at the tyres */
  power: number;
  pull: number;
  /** Share of the drive that goes to the front wheels */
  front: number;
  brake: number;
  spring: number;
  damp: [number, number];
  bars: [number, number];
  grip: number;
  /** Share of the grip the rear has, against the front */
  tail: number;
  lock: number;
}
export const HATCH: CarSpec = { mass: 1120, power: 158000, pull: 9200, front: 0.42, brake: 13500, spring: 24500, damp: [2300, 3300], bars: [3200, 6200], grip: 1, tail: 1, lock: 1 };

/** What a car needs to know of the world under it */
export interface Ground {
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number, s: number): SurfaceProps;
  /** Follows how far along a road the car is, where that means something */
  project(x: number, z: number, near: number): number;
  eachRock(x: number, z: number, fn: (r: Rock) => void): void;
  /** Walls, posts and other cars: pushes the car out of them */
  collide?(car: Car, dt: number): void;
}

export interface CarInput {
  throttle: number;
  brake: number;
  /** -1 right .. 1 left */
  steer: number;
  handbrake: boolean;
  /** Burning nitro */
  boost?: boolean;
}

export class Car {
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  /** Orientation quaternion and world-frame spin */
  qx = 0; qy = 0; qz = 0; qw = 1;
  wx = 0; wy = 0; wz = 0;
  /** Rotation matrix columns: left, up, forward */
  readonly m = new Float64Array(9);
  readonly spin = new Float64Array(4);
  /** 0..TRAVEL, squashed */
  readonly squash = new Float64Array(4);
  readonly load = new Float64Array(4);
  /** How far past its peak each tyre is; above 1 it slides */
  readonly slide = new Float64Array(4);
  readonly wheelAngle = new Float64Array(4);
  steer = 0;
  speed = 0;
  gear = 1;
  rpm = 900;
  airborne = false;
  surface: SurfaceProps = SURFACES.gravel;
  offRoad = false;
  /** Largest hit since last read, m/s */
  impact = 0;
  /** Hardest landing since last read, N */
  landing = 0;
  steerHelp = true;
  /** The way a held drift is going: 1 left, -1 right, 0 none */
  drift = 0;
  /** How far it points into the bend from the way it is travelling, radians */
  angle = 0;
  /** Seconds the driver has not been asking for the drift */
  private easing = 0;
  s: number;
  readonly spec: CarSpec;
  readonly inertia: [number, number, number];
  private readonly road: Ground;
  private shift = 0;
  /** Share of the brake each wheel is given: less than 1 while the help keeps it turning */
  private readonly ease = new Float64Array(4).fill(1);
  /** Seconds stood still on the brake, whether that press has turned into reverse, and whether it is still down */
  private stood = 0;
  private reversing = false;
  private braking = false;
  /** 1 while the handbrake is pulled, and gone about a second later: a slide asked for is left alone */
  private swung = 0;
  private readonly f = new Float64Array(3);
  private readonly t = new Float64Array(3);

  constructor(road: Ground, spec = HATCH) {
    this.road = road;
    this.spec = spec;
    const k = spec.mass / 1120;
    this.inertia = [1450 * k, 1650 * k, 520 * k]; // pitch, yaw, roll
    this.s = 0;
  }

  /** Stood on the road, facing along it */
  place(road: Road, s: number): void {
    const p = road.at(s);
    this.s = s;
    this.put(p.x, p.z, p.yaw);
  }

  put(x: number, z: number, yaw: number): void {
    const y = this.road.heightAt(x, z), sn = Math.sin(yaw), cs = Math.cos(yaw);
    this.x = x;
    this.z = z;
    this.y = y + 0.62;
    const pitch = -Math.atan2(this.road.heightAt(x + sn * 1.5, z + cs * 1.5) - this.road.heightAt(x - sn * 1.5, z - cs * 1.5), 3);
    const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
    this.qx = cy * sp;
    this.qy = sy * cp;
    this.qz = -sy * sp;
    this.qw = cy * cp;
    this.vx = this.vy = this.vz = this.wx = this.wy = this.wz = this.steer = 0;
    this.spin.fill(0);
    this.gear = 1;
    this.ease.fill(1);
    this.stood = this.swung = this.drift = this.angle = this.easing = 0;
    this.reversing = this.braking = false;
    this.basis();
  }

  get yaw(): number {
    return Math.atan2(this.m[6], this.m[8]);
  }
  get upright(): number {
    return this.m[4];
  }

  private basis(): void {
    const { qx: x, qy: y, qz: z, qw: w, m } = this;
    m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w);
    m[3] = 2 * (x * y - z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + x * w);
    m[6] = 2 * (x * z + y * w); m[7] = 2 * (y * z - x * w); m[8] = 1 - 2 * (x * x + y * y);
  }

  /** Force at an offset from the centre of mass */
  private push(fx: number, fy: number, fz: number, rx: number, ry: number, rz: number): void {
    const { f, t } = this;
    f[0] += fx; f[1] += fy; f[2] += fz;
    t[0] += ry * fz - rz * fy;
    t[1] += rz * fx - rx * fz;
    t[2] += rx * fy - ry * fx;
  }

  step(dt: number, inp: CarInput): void {
    const { m, f, t, road, spec } = this, MASS = spec.mass;
    f[0] = 0; f[1] = -MASS * G; f[2] = 0;
    t[0] = t[1] = t[2] = 0;
    const fwd = this.vx * m[6] + this.vy * m[7] + this.vz * m[8];
    const side = this.vx * m[0] + this.vy * m[1] + this.vz * m[2];
    this.speed = Math.hypot(this.vx, this.vy, this.vz);
    this.s = road.project(this.x, this.z, this.s);

    // Steering: less lock at speed. With help on, the wheels also lean towards the way the car is really travelling,
    // as a driver's hands would: that is what makes a slide catchable on a keyboard.
    const v = Math.abs(fwd);
    // With help on, no further than the front tyres can use: beyond that a held key would only throw the tail out
    const turns = (0.13 + 0.45 / (1 + (v / 9.5) ** 2)) * spec.lock, { grip: hold, peakAngle } = this.surface;
    const lock = this.steerHelp && fwd > 5 && !inp.handbrake ? Math.min(turns, (hold * spec.grip * G * 2.44) / (fwd * fwd) + peakAngle * 0.86) : turns;
    // The less of the car's own turning is added in, the more the front tyres work against a swing instead of following it
    const angle = fwd > 4 ? Math.atan2(side + this.wy * (this.steerHelp ? 0.55 : 0.9), fwd) : 0;
    // A few degrees of slide are how a car corners at all: steering against those would only straighten it out
    const drift = this.steerHelp ? Math.sign(angle) * Math.max(0, Math.abs(angle) - 0.09) : angle;
    const want = clamp(inp.steer * lock * (this.drift ? 0.3 : 1) + drift * (this.steerHelp ? 0.8 : 0.3), -0.62, 0.62);
    this.steer = approach(this.steer, want, dt * Math.max(lock, 0.12) * (Math.abs(want) < Math.abs(this.steer) || want * this.steer < 0 ? 18 : 10));

    // Pedals. The brake stops the car and holds it. It becomes reverse when pressed again, or held a moment longer.
    // What the keys ease towards nothing never quite gets there, so anything this small is a pedal let go
    let drive = inp.throttle > 0.02 ? inp.throttle : 0, brake = inp.brake > 0.02 ? inp.brake : 0;
    const asked = brake > 0.1 && drive < 0.1, still = Math.abs(fwd) < 0.6;
    if (!asked) this.stood = 0, this.reversing = false;
    else if (!this.braking && fwd < 1.2) this.reversing = true;
    else if (still && (this.stood += dt) > REVERSE_AFTER) this.reversing = true;
    this.braking = asked;
    if (this.reversing) {
      drive = -brake * 0.55;
      brake = 0;
    } else if (drive > 0.1 && fwd < -1) {
      brake = drive;
      drive = 0;
    }
    const careful = this.steerHelp && brake > 0 && !inp.handbrake;

    const wheelV = ((this.spin[0] + this.spin[1]) * spec.front + (this.spin[2] + this.spin[3]) * (1 - spec.front)) * 0.5 * R;
    this.gearbox(dt, Math.abs(wheelV), Math.abs(drive));
    const pull = drive === 0 ? 0 : drive * Math.min(spec.pull, spec.power / Math.max(6, Math.abs(wheelV))) * (this.shift > 0 ? 0.25 : 1);

    let grounded = 0, rough = 0;
    let off = 0;
    for (let i = 0; i < 4; i++) {
      const hub = HUBS[i], front = i < 2, left = (i & 1) === 0;
      const rx = m[0] * hub[0] + m[3] * hub[1] + m[6] * hub[2];
      const ry = m[1] * hub[0] + m[4] * hub[1] + m[7] * hub[2];
      const rz = m[2] * hub[0] + m[5] * hub[1] + m[8] * hub[2];
      const hx = this.x + rx, hz = this.z + rz;
      const surf = road.surfaceAt(hx, hz, this.s);
      if (surf === SURFACES.grass) off++;
      else this.surface = surf;
      rough = surf.bump;
      const gy = road.heightAt(hx, hz) + (rough ? noise2(hx * 1.7, hz * 1.7, 3) * rough : 0);
      const e = 0.6;
      let nx = road.heightAt(hx - e, hz) - road.heightAt(hx + e, hz), ny = e * 2, nz = road.heightAt(hx, hz - e) - road.heightAt(hx, hz + e);
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl; ny /= nl; nz /= nl;
      const gap = (this.y + ry - gy) * ny;
      const squash = R - gap;
      const was = this.squash[i];
      this.squash[i] = clamp(squash, 0, TRAVEL + 0.1);

      let steer = front ? this.steer : 0;
      if (front && steer !== 0) steer *= (steer > 0) === left ? 1.08 : 0.94; // The inside wheel turns more
      const cs = Math.cos(steer), sn = Math.sin(steer);
      this.wheelAngle[i] += this.spin[i] * dt;

      const share = (front ? spec.front : 1 - spec.front) / 2;
      const pair = this.spin[i ^ 1] - this.spin[i], ends = (this.spin[(i + 2) & 3] - this.spin[i]) * 0.5;
      const driveT = pull * share * R + clamp((pair + ends) * 26, -420, 420) - (drive === 0 ? clamp(this.spin[i] * 12, -1, 1) * COAST * share * R * (MASS / 1120) : 0);
      const brakeT = brake * spec.brake * (careful ? 1.25 : 1) * this.ease[i] * (front ? 0.6 : 1 - 0.6) * 0.5 * R + (inp.handbrake && !front && !this.drift ? 2600 : 0);

      if (squash <= 0 || m[4] < 0.1) {
        this.load[i] = 0;
        this.slide[i] = 0;
        this.turnWheel(i, dt, driveT, brakeT, 0, 0);
        continue;
      }
      grounded++;
      const cx = rx, cy = ry - (R - squash), cz = rz;
      const vx = this.vx + this.wy * cz - this.wz * cy, vy = this.vy + this.wz * cx - this.wx * cz, vz = this.vz + this.wx * cy - this.wy * cx;
      const vn = vx * nx + vy * ny + vz * nz;
      let N = spec.spring * squash - vn * (vn < 0 ? spec.damp[0] : spec.damp[1]);
      if (squash > TRAVEL) N += (squash - TRAVEL) * 190000 - Math.min(0, vn) * 5000;
      N += spec.bars[front ? 0 : 1] * (squash - this.squash[i ^ 1]);
      N = clamp(N, 0, 42000);
      if (was === 0 && N > this.landing) this.landing = N;
      this.load[i] = N;

      // Wheel's own axes laid on the ground
      let fx = m[6] * cs + m[0] * sn, fy = m[7] * cs + m[1] * sn, fz = m[8] * cs + m[2] * sn;
      const fn = fx * nx + fy * ny + fz * nz;
      fx -= nx * fn; fy -= ny * fn; fz -= nz * fn;
      const fl = Math.hypot(fx, fy, fz);
      fx /= fl; fy /= fl; fz /= fl;
      const lx = ny * fz - nz * fy, ly = nz * fx - nx * fz, lz = nx * fy - ny * fx;
      const vf = vx * fx + vy * fy + vz * fz, vl = vx * lx + vy * ly + vz * lz;

      const ref = Math.max(Math.abs(vf), 3.5);
      const sr = (this.spin[i] * R - vf) / ref / surf.peakSlip, sa = Math.atan2(vl, ref) / surf.peakAngle;
      const slip = Math.hypot(sr, sa);
      this.slide[i] = slip;
      // Heavily loaded tyres grip a little less per newton
      const mu = surf.grip * spec.grip * (front ? 1 : spec.tail) * (1.06 - (N / 3000) * 0.06);
      const shape = slip < 1 ? slip * (1.5 - 0.5 * slip * slip) : 1 - surf.falloff * (1 - Math.exp(-(slip - 1) * 0.8));
      const F = slip > 1e-6 ? (mu * N * shape) / slip : 0, hold = careful && sr * vf < 0 ? BITE : 1;
      const Fx = F * sr * hold, Fy = -F * sa;
      // Backs off as the tyre reaches its best, and sooner the more of it is already busy turning
      const most = 0.95 * Math.sqrt(Math.max(0.2, 1 - sa * sa));
      this.ease[i] = careful && Math.abs(vf) > 1.5 ? clamp(this.ease[i] + dt * (Math.abs(sr) > most ? -30 : 10), 0.08, 1) : 1;
      this.turnWheel(i, dt, driveT, brakeT, Fx, (F * hold) / (surf.peakSlip * ref));

      const roll = surf.drag * N * clamp(vf, -1, 1);
      const long = Fx - roll;
      this.push(nx * N, ny * N, nz * N, cx, cy, cz);
      // Side force acts a little above the ground (the roll centre), so the car slides before it tips
      this.push(fx * long + lx * Fy, fy * long + ly * Fy, fz * long + lz * Fy, cx + nx * 0.2, cy + ny * 0.2, cz + nz * 0.2);
    }
    this.airborne = grounded === 0;
    this.offRoad = off >= 3;

    this.push(-this.vx * this.speed * AIR, -this.vy * this.speed * AIR * 0.3, -this.vz * this.speed * AIR, 0, 0, 0);
    this.bodyContacts();
    this.rocks();
    road.collide?.(this, dt);

    if (inp.boost && grounded > 1) {
      const F = MASS * BOOST * clamp(1.25 - fwd / 62, 0, 1);
      f[0] += m[6] * F; f[1] += m[7] * F; f[2] += m[8] * F;
    }
    this.angle = v > 3 ? -Math.atan2(side, fwd) : 0;
    if (this.steerHelp) this.hold(dt, inp, grounded, fwd, drive, brake);

    // With help on, small brakes on single wheels take the swing out of the tail, as stability control does. They do
    // nothing with the handbrake pulled or in the air
    this.swung = inp.handbrake ? 1 : Math.max(0, this.swung - dt * 0.9);
    if (this.steerHelp && grounded > 2 && fwd > 5 && !inp.handbrake && !this.drift) {
      // No quicker a turn than the tyres can hold at this speed, with room left on loose ground for a slide
      const { grip } = this.surface, most = Math.min(1.6, ((grip * spec.grip * G) / fwd) * (1.12 + (peakAngle - 0.13) * 4.5));
      // Once it points further into the bend than the tyres like, it is only turned as fast as its path bends
      const slip = -Math.atan2(side, fwd) * Math.sign(inp.steer), room = clamp(1.6 - slip / (peakAngle * (1.15 + this.swung)), 0, 1), path = ((f[0] * m[0] + f[2] * m[2]) / MASS) / fwd;
      const full = clamp((inp.steer * lock * fwd) / 2.44, -most, most), asked = path + (full - path) * (Math.abs(inp.steer) < 0.15 || path * full <= 0 ? 1 : room), over = this.wy - asked, away = inp.steer * this.wy < 0 || Math.abs(inp.steer) < 0.15;
      t[1] -= over * this.inertia[1] * SETTLE * (1 - this.swung * 0.6) * (away || over * this.wy > 0 ? 1 : 0.3) * Math.max(0.5, grip);
    }

    // Spin: into the car's own axes, divide by inertia, back out
    const calm = this.airborne ? 0.9 : 0.35;
    for (let k = 0; k < 3; k++) {
      const a = k * 3;
      const local = (t[0] * m[a] + t[1] * m[a + 1] + t[2] * m[a + 2]) / this.inertia[k];
      this.wx += m[a] * local * dt;
      this.wy += m[a + 1] * local * dt;
      this.wz += m[a + 2] * local * dt;
    }
    if (this.airborne && this.steerHelp && m[4] > 0.3 && this.speed > 6) {
      // Flies along its own path, wheels down, as a good driver would settle it before the edge
      const dive = Math.asin(clamp(this.vy / this.speed, -0.45, 0.45)) - Math.asin(clamp(m[7], -1, 1)), lean = -Math.asin(clamp(m[1], -1, 1));
      const pitch = -dive * 7 * dt, roll = lean * 7 * dt, sag = Math.exp(-2.6 * dt), up = this.wy;
      this.wx = this.wx * sag + m[0] * pitch + m[6] * roll;
      this.wy = up;
      this.wz = this.wz * sag + m[2] * pitch + m[8] * roll;
    }
    const keep = Math.exp(-calm * dt);
    this.wx *= keep; this.wy *= keep; this.wz *= keep;
    this.vx += (f[0] / MASS) * dt;
    this.vy += (f[1] / MASS) * dt;
    this.vz += (f[2] / MASS) * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    const { qx, qy, qz, qw, wx, wy, wz } = this, h = dt / 2;
    this.qx += h * (wx * qw + wy * qz - wz * qy);
    this.qy += h * (wy * qw + wz * qx - wx * qz);
    this.qz += h * (wz * qw + wx * qy - wy * qx);
    this.qw += h * (-wx * qx - wy * qy - wz * qz);
    const l = Math.hypot(this.qx, this.qy, this.qz, this.qw);
    this.qx /= l; this.qy /= l; this.qz /= l; this.qw /= l;
    this.basis();
  }

  /**
   * A drift: pull the handbrake while turning, then keep turning to stay in it. Turning in tightens it and points the
   * car further round, easing the other way opens it out, and letting go straightens up. The tyres still do the sliding;
   * this only trims the forces on them, by no more than a tyre could, so the car goes where a very good driver would put it.
   */
  private hold(dt: number, inp: CarInput, grounded: number, fwd: number, drive: number, brake: number): void {
    const { f, t } = this, MASS = this.spec.mass, v = Math.hypot(this.vx, this.vz);
    if (!this.drift) {
      if (!inp.handbrake || grounded < 3 || fwd < 8 || Math.abs(inp.steer) < 0.35) return;
      this.drift = Math.sign(inp.steer);
      this.easing = 0;
    }
    const d = this.drift, into = inp.steer * d, slip = this.angle * d;
    this.easing = into > 0.1 || (inp.handbrake && into > -0.6) ? 0 : this.easing + dt;
    if (this.easing > (inp.handbrake ? 0.7 : 0.26) || v < 6 || fwd < 2 || brake > 0.5 || slip > 1.15) {
      this.drift = 0;
      this.swung = 0.15;
      return;
    }
    if (grounded < 3) return;
    const grip = this.surface.grip * this.spec.grip * G, aim = 0.38 + 0.19 * into + (inp.handbrake ? 0.07 : 0), ux = this.vx / v, uz = this.vz / v;
    // Across its path: how tightly the slide bends
    const bend = d * grip * (0.55 + 0.39 * into) * clamp(slip / 0.2, 0.35, 1), across = clamp(bend - (f[0] * uz - f[2] * ux) / MASS, -0.7 * grip, 0.7 * grip) * 0.85;
    // Along it: with the power on, a slide costs only a little speed
    const along = drive > 0.1 ? clamp(drive * 3.4 * (1 - v / 33) - 0.5 * into - (f[0] * ux + f[2] * uz) / MASS, 0, 0.9 * grip) * 0.85 : 0;
    f[0] += (uz * across + ux * along) * MASS;
    f[2] += (-ux * across + uz * along) * MASS;
    t[1] -= (this.wy - bend / v - (aim - slip) * d * 4.6) * this.inertia[1] * 26;
  }

  private turnWheel(i: number, dt: number, drive: number, brake: number, Fx: number, slope: number): void {
    const inertia = WHEEL_I + dt * slope * R * R;
    let w = this.spin[i] + ((drive - Fx * R) * dt) / inertia;
    const b = (brake * dt) / inertia;
    w = Math.abs(w) <= b ? 0 : w - Math.sign(w) * b;
    this.spin[i] = clamp(w, -60, 230);
  }

  private gearbox(dt: number, wheelV: number, throttle: number): void {
    this.shift -= dt;
    const at = (g: number) => (wheelV / R) * GEARS[g - 1] * 3.9 * 9.549;
    const target = Math.max(950 + throttle * 1500, at(this.gear));
    if (this.shift <= 0 && target > 7000 && this.gear < 6) {
      this.gear++;
      this.shift = 0.14;
    } else if (this.shift <= 0 && this.gear > 1 && at(this.gear - 1) < 5600) {
      this.gear--;
      this.shift = 0.08;
    }
    this.rpm = damp(this.rpm, clamp(target, 900, 7600), 22, dt);
  }

  /** Sills and roof against the ground */
  private bodyContacts(): void {
    const { m } = this;
    for (const c of CORNERS) {
      const rx = m[0] * c[0] + m[3] * c[1] + m[6] * c[2], ry = m[1] * c[0] + m[4] * c[1] + m[7] * c[2], rz = m[2] * c[0] + m[5] * c[1] + m[8] * c[2];
      const deep = this.road.heightAt(this.x + rx, this.z + rz) - (this.y + ry);
      if (deep <= 0) continue;
      const vx = this.vx + this.wy * rz - this.wz * ry, vy = this.vy + this.wz * rx - this.wx * rz, vz = this.vz + this.wx * ry - this.wy * rx;
      const N = Math.max(0, Math.min(deep, 0.4) * 90000 - vy * 5200);
      const vt = Math.hypot(vx, vz) + 0.3, fr = (0.45 * N) / vt;
      this.push(-vx * fr, N, -vz * fr, rx, ry, rz);
      if (vy < -4) this.impact = Math.max(this.impact, (-vy - 3) * 0.6); // Metal on stone, not a wall
    }
  }

  private rocks(): void {
    const { m } = this;
    this.road.eachRock(this.x, this.z, (rock) => {
      if (this.y - rock.y > rock.r + 0.7) return;
      for (let k = -1; k <= 1; k++) {
        const ox = m[6] * k * 1.1, oz = m[8] * k * 1.1;
        const dx = this.x + ox - rock.x, dz = this.z + oz - rock.z, d = Math.hypot(dx, dz), min = rock.r * 0.85 + 0.82;
        if (d >= min || d < 1e-4) continue;
        this.bump(dx / d, dz / d, min - d, k * 1.1, 0.25);
      }
    });
  }

  /** Pushed out of something solid at a point `along` the car, bouncing a little. Whatever it hit may be moving */
  bump(nx: number, nz: number, deep: number, along: number, bounce: number, ovx = 0, ovz = 0): number {
    const ox = this.m[6] * along, oz = this.m[8] * along;
    this.x += nx * deep;
    this.z += nz * deep;
    const vn = (this.vx - ovx + this.wy * oz) * nx + (this.vz - ovz - this.wy * ox) * nz;
    if (vn >= 0) return 0;
    const arm = oz * nx - ox * nz, j = (-(1 + bounce) * vn) / (1 / this.spec.mass + (arm * arm) / this.inertia[1]);
    this.vx += (nx * j) / this.spec.mass;
    this.vz += (nz * j) / this.spec.mass;
    this.wy += (arm * j) / this.inertia[1];
    this.impact = Math.max(this.impact, -vn);
    return j;
  }
}
