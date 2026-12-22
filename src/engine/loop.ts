/**
 * Fixed-timestep accumulator. Physics always advances in steps of `dt`, so a 60 Hz laptop and a 144 Hz monitor run the
 * same simulation; what is left over becomes `alpha`, used to blend the last two states when drawing.
 */
export class FixedStep {
  readonly dt: number;
  private readonly maxSteps: number;
  private acc = 0;

  constructor(hz: number, maxCatchUpS = 0.1) {
    this.dt = 1 / hz;
    this.maxSteps = Math.ceil(maxCatchUpS * hz);
  }

  advance(frameS: number, step: (dt: number) => void): number {
    this.acc += Math.max(0, frameS);
    let n = 0;
    while (this.acc >= this.dt - 1e-9) {
      if (n++ >= this.maxSteps) {
        this.acc = 0; // A stall is dropped rather than fast-forwarded through
        break;
      }
      this.acc -= this.dt;
      step(this.dt);
    }
    return Math.min(1, Math.max(0, this.acc / this.dt));
  }

  reset(): void {
    this.acc = 0;
  }
}

/** One requestAnimationFrame loop for the whole app; stopped completely when nothing moves. */
export class FrameLoop {
  private id = 0;
  private last = 0;
  private readonly frame: (dt: number, now: number) => void;
  /**
   * Frames a second at most, 0 for as many as the screen shows. A 120 Hz laptop drawing 60 does half the work and stays
   * cool; the physics doesn't change, because it never ran at the frame rate.
   */
  cap = 0;
  /** Milliseconds between the screen's own refreshes, measured as it runs */
  beat = 1000 / 60;
  private tock = 0;
  private skipped = 0;
  private drift = 0;
  private readonly gaps = new Float64Array(32);
  private gap = 0;

  constructor(frame: (dt: number, now: number) => void) {
    this.frame = frame;
  }

  get running(): boolean {
    return this.id !== 0;
  }

  start(): void {
    if (this.id) return;
    this.last = 0;
    this.tock = 0;
    this.skipped = 0;
    this.drift = 0;
    this.id = requestAnimationFrame(this.tick);
  }

  stop(): void {
    cancelAnimationFrame(this.id);
    this.id = 0;
  }

  private tick = (now: number): void => {
    this.id = requestAnimationFrame(this.tick);
    const gap = this.tock ? now - this.tock : 0;
    this.tock = now;
    if (gap > 2 && gap < 60) {
      this.gaps[this.gap++ % 32] = gap;
      // The quicker gaps are the screen's; the longer ones are frames that came late
      if (this.gap % 32 === 0) this.beat = Float64Array.from(this.gaps).sort()[8];
    }
    // Always every frame, or every second, or every third: counting whole refreshes keeps an even beat on any screen,
    // where aiming at "60 a second" on a 144 Hz one would show frames for two and three refreshes by turns
    const every = this.cap ? Math.max(1, Math.floor(1000 / this.beat / (this.cap * 0.9))) : 1;
    if (++this.skipped < every && this.last) return;
    this.skipped = 0;
    let dt = this.last ? now - this.last : 1000 / 60;
    this.last = now;
    // The clock wobbles by a fraction of a refresh, but the picture doesn't: move by whole refreshes, and pay back
    // what rounding leaves over a little at a time
    const whole = Math.max(1, Math.round(dt / this.beat)) * this.beat;
    if (Math.abs(dt - whole) < this.beat * 0.35) {
      this.drift += dt - whole;
      const back = Math.max(-0.4, Math.min(0.4, this.drift * 0.1));
      this.drift -= back;
      dt = whole + back;
    } else this.drift = 0;
    this.frame(Math.min(0.25, dt / 1000), now);
  };
}
