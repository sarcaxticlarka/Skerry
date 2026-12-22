import { clamp01, rng } from "./math.ts";

export type Bus = "music" | "effects";

/** A looping sound whose pitch, level and tone follow the game */
export interface Voice {
  set(level: number, pitch?: number, tone?: number): void;
  stop(): void;
}

/**
 * All sound is synthesised, so there is nothing to download. The context is only created on the first key, tap or
 * click, which is when browsers allow it.
 */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private buses!: Record<Bus, GainNode>;
  private noise!: AudioBuffer;
  private levels = { master: 0.8, music: 0.5, effects: 0.9, muted: false };
  private score: Score | null = null;
  private timer = 0;
  private nextBeat = 0;
  private beat = 0;
  private readonly voices = new Set<Voice>();

  unlock(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext;
      if (!Ctx) return;
      const ctx = (this.ctx = new Ctx({ latencyHint: "interactive" }));
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.ratio.value = 8;
      this.master = ctx.createGain();
      this.master.connect(limiter).connect(ctx.destination);
      const bus = () => {
        const g = ctx.createGain();
        g.connect(this.master);
        return g;
      };
      this.buses = { music: bus(), effects: bus() };
      this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = this.noise.getChannelData(0), r = rng(5);
      for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
      this.apply();
      if (this.score) this.startScore();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  setLevels(l: { master: number; music: number; effects: number; muted: boolean }): void {
    this.levels = { master: l.master, music: l.music, effects: l.effects, muted: l.muted };
    this.apply();
  }

  private apply(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, l = this.levels;
    this.master.gain.setTargetAtTime(l.muted ? 0 : l.master * l.master, t, 0.03);
    this.buses.music.gain.setTargetAtTime(l.music * l.music * 0.6, t, 0.03);
    this.buses.effects.gain.setTargetAtTime(l.effects * l.effects, t, 0.03);
  }

  /** Paused or hidden: the whole graph sleeps, which also stops it using the CPU */
  suspend(): void {
    if (this.ctx?.state === "running") void this.ctx.suspend();
  }
  resume(): void {
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }

  /** A short pitched sound, optionally sliding from `from` to `to` Hz */
  tone(o: { from: number; to?: number; dur: number; level?: number; type?: OscillatorType; delay?: number; bus?: Bus; attack?: number }): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime + (o.delay ?? 0);
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type ?? "sine";
    osc.frequency.setValueAtTime(o.from, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.level ?? 0.2, t + (o.attack ?? 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g).connect(this.buses[o.bus ?? "effects"]);
    osc.start(t);
    osc.stop(t + o.dur + 0.02);
  }

  /** A filtered burst of noise: thuds, splashes, footsteps */
  burst(o: { freq: number; to?: number; q?: number; dur: number; level?: number; type?: BiquadFilterType; delay?: number }): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime + (o.delay ?? 0);
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    f.type = o.type ?? "lowpass";
    f.frequency.setValueAtTime(o.freq, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    f.Q.value = o.q ?? 0.7;
    g.gain.setValueAtTime(o.level ?? 0.3, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f).connect(g).connect(this.buses.effects);
    src.start(t, Math.random());
    src.stop(t + o.dur + 0.02);
  }

  /** Continuous filtered noise: wind, sea, tyres on gravel. `pitch` is the filter's frequency. */
  noiseVoice(type: BiquadFilterType, freq: number, q = 0.7): Voice {
    return this.voice((ctx, out) => {
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter();
      src.buffer = this.noise;
      src.loop = true;
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      src.connect(f).connect(out);
      src.start();
      return { pitch: (hz, t) => f.frequency.setTargetAtTime(hz, t, 0.05), tone: () => {}, stop: () => src.stop() };
    });
  }

  /**
   * An engine: a firing-order waveform plus a half-order rumble, through a lowpass that opens with the throttle.
   * `pitch` is the firing frequency, `tone` the throttle.
   */
  engineVoice(): Voice {
    return this.voice((ctx, out) => {
      const wave = ctx.createPeriodicWave(new Float32Array(9), new Float32Array([0, 1, 0.62, 0.3, 0.38, 0.16, 0.2, 0.08, 0.1]));
      const a = ctx.createOscillator(), b = ctx.createOscillator(), bg = ctx.createGain(), f = ctx.createBiquadFilter();
      a.setPeriodicWave(wave);
      b.type = "sawtooth";
      bg.gain.value = 0.35;
      f.type = "lowpass";
      f.Q.value = 1.4;
      a.connect(f);
      b.connect(bg).connect(f);
      f.connect(out);
      a.start();
      b.start();
      return {
        pitch: (hz, t) => {
          a.frequency.setTargetAtTime(hz, t, 0.025);
          b.frequency.setTargetAtTime(hz / 2, t, 0.025);
        },
        tone: (v, t) => f.frequency.setTargetAtTime(260 + v * 1900, t, 0.04),
        stop: () => {
          a.stop();
          b.stop();
        },
      };
    });
  }

  private voice(
    build: (ctx: AudioContext, out: GainNode) => { pitch(v: number, t: number): void; tone(v: number, t: number): void; stop(): void },
  ): Voice {
    let live: ReturnType<typeof build> | null = null, gain: GainNode | null = null, dead = false;
    const v: Voice = {
      set: (level, pitch, tone) => {
        const ctx = this.ctx;
        if (dead || !ctx || ctx.state !== "running") return;
        if (!live) {
          gain = ctx.createGain();
          gain.gain.value = 0;
          gain.connect(this.buses.effects);
          live = build(ctx, gain);
        }
        const t = ctx.currentTime;
        gain!.gain.setTargetAtTime(clamp01(level), t, 0.04);
        if (pitch !== undefined) live.pitch(pitch, t);
        if (tone !== undefined) live.tone(tone, t);
      },
      stop: () => {
        dead = true;
        this.voices.delete(v);
        if (!live || !gain) return;
        live.stop();
        gain.disconnect();
        live = null;
      },
    };
    this.voices.add(v);
    return v;
  }

  /** Background music: a slow generative score, never the same bar twice */
  play(score: Score | null): void {
    if (this.score === score) return;
    this.score = score;
    clearInterval(this.timer);
    if (score && this.ctx) this.startScore();
  }

  private startScore(): void {
    clearInterval(this.timer);
    this.beat = 0;
    this.nextBeat = this.ctx!.currentTime + 0.3;
    this.timer = window.setInterval(() => {
      const ctx = this.ctx, s = this.score;
      if (!ctx || !s || ctx.state !== "running") return;
      if (this.nextBeat < ctx.currentTime - 1) this.nextBeat = ctx.currentTime + 0.1;
      while (this.nextBeat < ctx.currentTime + 0.5) {
        this.playBeat(s, this.beat++, this.nextBeat - ctx.currentTime);
        this.nextBeat += 60 / s.bpm / 2;
      }
    }, 200);
  }

  private playBeat(s: Score, beat: number, delay: number): void {
    const chord = s.chords[Math.floor(beat / 16) % s.chords.length];
    const hz = (semi: number) => s.root * 2 ** (semi / 12);
    if (beat % 16 === 0) {
      const dur = (60 / s.bpm / 2) * 17;
      for (const n of chord) this.tone({ from: hz(n), dur, level: 0.05, type: s.pad, delay, bus: "music", attack: dur * 0.35 });
      this.tone({ from: hz(chord[0] - 12), dur: dur * 0.8, level: 0.11, type: "sine", delay, bus: "music", attack: 0.2 });
    }
    if (s.pattern[beat % s.pattern.length] === "x" && Math.random() < s.density) {
      const n = chord[Math.floor(Math.random() * chord.length)] + (Math.random() < 0.35 ? 24 : 12);
      this.tone({ from: hz(n), dur: s.decay, level: 0.07, type: s.lead, delay, bus: "music" });
      this.tone({ from: hz(n) * 2.003, dur: s.decay * 0.5, level: 0.02, type: "sine", delay, bus: "music" });
    }
  }
}

export interface Score {
  bpm: number;
  /** Hz of semitone 0 */
  root: number;
  chords: number[][];
  /** Eighth notes: x may sound, anything else rests */
  pattern: string;
  density: number;
  decay: number;
  lead: OscillatorType;
  pad: OscillatorType;
}
