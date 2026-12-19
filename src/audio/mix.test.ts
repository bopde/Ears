import { describe, expect, it } from 'vitest';
import { OfflineAudioContext } from 'node-web-audio-api';
import {
  COMPRESSOR, LIMITER_KNEE, LIMITER_POST, MASTER_TRIM, buildMasterChain, makeSoftClipCurve,
  type AudioEngine,
} from './engine';
import { Performer } from './performer';
import {
  BASS_INSTRUMENT, BASS_LEVEL, CymbalBand, DRUM, DRUM_INSTRUMENT, HAT_BANDS,
  METAL_RATIOS, RIDE_BANDS, drumSeconds,
} from './instruments';
import { playReference, playReferenceChord, referenceVoicings } from './reference';
import { PROGRESSIONS, realiseProgression } from '../music/progressions';
import { REGISTER, midiToFreq } from '../music/pitch';
import { voiceProgression } from '../music/voicing';
import type { BassStyle } from './performer';
import { defaultSettings } from '../session/settings';

/**
 * What the mix does when everything plays at once.
 *
 * Every other audio test here measures one voice on its own, analytically,
 * which is why the one thing nobody could see was how the voices sat against
 * each other. This file renders the real chain — the real instruments, the
 * real performer, the real `buildMasterChain` — through an offline context
 * and measures the result.
 *
 * Rendered at 48 kHz because that is the sample rate ITU-R BS.1770 specifies
 * its coefficients at, and loudness here is K-weighted: see the note on
 * `earGain` in audibility.test.ts for why not A.
 *
 * One caveat about the renderer, so nobody chases it twice: node-web-audio-api
 * mishandles `cancelScheduledValues` scheduled after a completed exponential
 * ramp, and the pad voice is the only one whose envelope ends on such a ramp.
 * It renders the pad some 200 times too loud here and correctly in Chromium,
 * so no test in this file uses the drone. Every other voice agrees with
 * Chromium to within 2%, and the figures below to within half a decibel.
 */

const RATE = 48000;

/** A deterministic stand-in for Math.random, so a render is reproducible. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function rig(seconds: number, volume: number) {
  const ctx = new OfflineAudioContext(2, Math.ceil(RATE * seconds), RATE);
  const chain = buildMasterChain(ctx as never, ctx.destination);
  chain.setVolume(volume);
  chain.setReverb(0.26);
  // Everything the Performer asks an engine for. `acquire` is the device's
  // audio session, which an offline render does not have and does not need.
  const engine = {
    live: true,
    ready: true,
    now: () => 0,
    context: ctx,
    destination: chain.input,
    acquire: () => undefined,
    release: () => undefined,
    track: (voice: unknown) => voice,
    stopAll: () => undefined,
  } as unknown as AudioEngine;
  return { ctx, engine };
}

/** Which voices to let through. */
type Voices = 'all' | 'comping' | 'bass';

/**
 * Silences one side without changing any gain the other side is given.
 *
 * `polyphonyGain` counts voices, so dropping the chord notes to measure the
 * bass would quietly re-trim the bass along with them, and the balance
 * measured would not be the balance that ships. Filtering at the point where
 * a note is scheduled leaves every level decision upstream untouched.
 */
function only(perf: Performer, voices: Voices): Performer {
  if (voices === 'all') return perf;
  const scheduled = perf.note.bind(perf);
  (perf as unknown as { note: Performer['note'] }).note = (midi, at, secs, vel, opts = {}) => {
    const isBass = opts.instrument === BASS_INSTRUMENT;
    if (voices === 'bass' ? isBass : !isBass) scheduled(midi, at, secs, vel, opts);
  };
  return perf;
}

/** ITU-R BS.1770 K-weighting, applied to a rendered channel. */
function kWeighted(samples: Float32Array): Float32Array {
  const stages: Array<[number[], number[]]> = [
    [[1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585]],
    [[1, -2, 1], [1, -1.99004745483398, 0.99007225036621]],
  ];
  let signal = Float32Array.from(samples);
  for (const [b, a] of stages) {
    const out = new Float32Array(signal.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < signal.length; i++) {
      const y = b[0] * signal[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
      x2 = x1; x1 = signal[i]; y2 = y1; y1 = y; out[i] = y;
    }
    signal = out;
  }
  return signal;
}

interface Measured {
  /** Largest sample magnitude anywhere in the render. */
  peak: number;
  /** K-weighted loudness over the whole render. */
  loudness: number;
  /** K-weighted loudness of the loudest 400 ms, which is what BS.1770 gates on. */
  loudest: number;
}

function measure(buffer: AudioBuffer): Measured {
  const block = Math.floor(RATE * 0.4);
  let peak = 0;
  let power = 0;
  let samples = 0;
  let loudest = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    const weighted = kWeighted(data);
    for (let i = 0; i < data.length; i++) {
      const magnitude = Math.abs(data[i]);
      if (magnitude > peak) peak = magnitude;
      power += weighted[i] * weighted[i];
      samples += 1;
    }
    for (let start = 0; start + block <= weighted.length; start += block >> 2) {
      let sum = 0;
      for (let i = start; i < start + block; i++) sum += weighted[i] * weighted[i];
      loudest = Math.max(loudest, Math.sqrt(sum / block));
    }
  }
  return { peak, loudness: Math.sqrt(power / samples), loudest };
}

const decibels = (a: number, b: number) => 20 * Math.log10(Math.max(a, 1e-12) / Math.max(b, 1e-12));

const iiVI = () => PROGRESSIONS.find((p) => p.id === 'ii-V-I')!;

/** A ii–V–I with a rhythm section, the way an exercise plays one. */
async function comping(style: BassStyle, voices: Voices, volume = 1): Promise<Measured> {
  const real = Math.random;
  Math.random = seeded(12345);
  try {
    const { ctx, engine } = rig(7, volume);
    const perf = only(new Performer(engine, { tempo: 120, humanize: 0 }), voices);
    const realised = realiseProgression(iiVI(), 0);
    const voicings = voiceProgression(realised.map((r) => r.chord), { style: 'rootless', maxNotes: 4 });
    perf.progression(Performer.changes(realised, voicings), perf.origin(), { style });
    return measure(await ctx.startRendering() as never);
  } finally {
    Math.random = real;
  }
}

/** The same changes held rather than comped, the way the cheat sheet plays them. */
async function cheatSheet(voices: Voices, volume = 1): Promise<Measured> {
  const real = Math.random;
  Math.random = seeded(999);
  try {
    const { ctx, engine } = rig(9, volume);
    const perf = only(new Performer(engine, { tempo: 120, humanize: 0 }), voices);
    playReference(perf, referenceVoicings(iiVI(), 0, 'rootless'));
    return measure(await ctx.startRendering() as never);
  } finally {
    Math.random = real;
  }
}

/**
 * Renders, and renders again if what comes back is not audio.
 *
 * `node-web-audio-api` hands back nonsense under load — values in the 1e36
 * range, out of a chain whose last node is a limiter that cannot exceed 1.
 *
 * Most of that was one bug: `getChannelData` returns a view onto memory the
 * library reuses, so rendering a second time overwrites the samples of the
 * first. A test that renders at full volume, renders at half, and then
 * compares the two was comparing live audio against whatever had since been
 * written over it. Every caller now copies its samples out before the next
 * render, which is what `rendered` does here.
 *
 * The retry is what is left: a render that comes back as something other
 * than audio is tried again, and a real gain-staging fault still fails,
 * because a fault produces audio and audio has to pass the assertions below.
 * Two bad renders in a row are reported as the renderer's fault rather than
 * the chain's, which is what they are.
 */
async function rendered(
  what: string,
  render: () => Promise<Float32Array>,
): Promise<Float32Array> {
  let last = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    // Copied, not borrowed: the next render reuses this memory.
    const data = Float32Array.from(await render());
    let peak = 0;
    // A spread over 48,000 samples overflows the call stack.
    for (const v of data) peak = Math.max(peak, Math.abs(v));
    if (Number.isFinite(peak) && peak <= 1) return data;
    last = peak;
  }
  throw new Error(`${what}: the renderer returned something that is not audio (peak ${last})`);
}

/** The rendered samples themselves, for comparing two volume settings. */
async function compingSamples(style: BassStyle, volume: number): Promise<Float32Array> {
  const real = Math.random;
  Math.random = seeded(12345);
  try {
    const { ctx, engine } = rig(7, volume);
    const perf = new Performer(engine, { tempo: 120, humanize: 0 });
    const realised = realiseProgression(iiVI(), 0);
    const voicings = voiceProgression(realised.map((r) => r.chord), { style: 'rootless', maxNotes: 4 });
    perf.progression(Performer.changes(realised, voicings), perf.origin(), { style });
    return (await ctx.startRendering() as never as AudioBuffer).getChannelData(0);
  } finally {
    Math.random = real;
  }
}

/** The single loudest thing a sweep of the whole catalogue turned up. */
async function loudestKnownChord(): Promise<number> {
  const real = Math.random;
  Math.random = seeded(4242);
  try {
    const { ctx, engine } = rig(5, 1);
    const perf = new Performer(engine, { tempo: 120, humanize: 0 });
    const chords = referenceVoicings(iiVI(), 6, 'quartal');
    playReferenceChord(perf, chords[0], { roll: true });
    return measure(await ctx.startRendering() as never).peak;
  } finally {
    Math.random = real;
  }
}

/** An oscillator pushed `drive` times past full scale into the limiter. */
async function driven(
  type: 'sine' | 'sawtooth',
  drive: number,
  volume = 1,
): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, RATE, RATE);
  const chain = buildMasterChain(ctx as never, ctx.destination);
  chain.setVolume(volume);
  chain.setReverb(0);
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = 110;
  const gain = ctx.createGain();
  gain.gain.value = drive / MASTER_TRIM;
  osc.connect(gain);
  gain.connect(chain.input);
  osc.start(0);
  return (await ctx.startRendering() as never as AudioBuffer).getChannelData(0);
}

/** Its steady-state peak, past the compressor's attack. */
async function drivenPeak(type: 'sine' | 'sawtooth', drive: number): Promise<number> {
  const data = await driven(type, drive);
  let peak = 0;
  for (let i = Math.floor(RATE * 0.2); i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  return peak;
}

describe('the bass sits under the comping', () => {
  /**
   * The balance, in every texture the bass plays in.
   *
   * It has to be under the chords — it is the ground, not the subject — and
   * it has to still be there, because root motion is most of what these
   * exercises are asking you to hear. Both bounds are real: at the level this
   * shipped with before, every comping texture here measured between 5 and
   * 7 dB *over* the chords.
   */
  const textures: Array<[string, () => Promise<[Measured, Measured]>]> = [
    ['root', async () => [await comping('root', 'bass'), await comping('root', 'comping')]],
    ['root and fifth', async () => [await comping('root-fifth', 'bass'), await comping('root-fifth', 'comping')]],
    ['walking', async () => [await comping('walking', 'bass'), await comping('walking', 'comping')]],
    ['the cheat sheet', async () => [await cheatSheet('bass'), await cheatSheet('comping')]],
  ];

  for (const [name, render] of textures) {
    it(`is under the chords and still audible: ${name}`, async () => {
      const [bass, chords] = await render();
      const balance = decibels(bass.loudness, chords.loudness);
      expect(balance, `${name}: K-weighted bass against chords`).toBeLessThan(0);
      expect(balance, `${name}: not buried`).toBeGreaterThan(-14);
      // The same holds moment to moment, not only averaged over the rests.
      expect(decibels(bass.loudest, chords.loudest), `${name}: loudest 400 ms`).toBeLessThan(0);
    }, 60000);
  }

  it('is set by one dial, and that dial is where the balance comes from', () => {
    // Doubling BASS_LEVEL would put every texture above the chords again, so
    // the bound above is a statement about this number and nothing else.
    expect(BASS_LEVEL).toBeGreaterThan(0.1);
    expect(BASS_LEVEL).toBeLessThan(0.3);
  });
});

/** Full-scale level at which the limiter stops being a straight wire. */
const KNEE = LIMITER_KNEE * LIMITER_POST;

describe('the output has headroom', () => {
  /**
   * At the top of the volume control, nothing the app plays should reach the
   * limiter at all.
   *
   * It used to, on every chord attack, because the volume control *was* the
   * pre-limiter gain: turning the app up drove the soft clipper harder rather
   * than only making it louder, and a bass and a chord clipped together
   * intermodulate — the chord picks up a buzz at the bass's frequency. The
   * trim is fixed now and the volume sits after the limiter.
   */
  it('never reaches the limiter on a ii–V–I at full volume', async () => {
    for (const style of ['root', 'root-fifth', 'walking'] as const) {
      const { peak } = await comping(style, 'all', 1);
      expect(peak, `${style} at volume 1`).toBeLessThan(KNEE);
      // And it is not passing by being silent.
      expect(peak, `${style} is actually playing`).toBeGreaterThan(0.2);
    }
  }, 60000);

  it('keeps that margin on the loudest thing in the catalogue', async () => {
    // Found by sweeping every progression comped two ways and every voicing
    // mode of the cheat sheet rolled, in four keys: a rolled quartal A♭m7.
    const peak = await loudestKnownChord();
    expect(peak, 'rolled quartal A♭m7 at volume 1').toBeLessThan(KNEE);
    expect(20 * Math.log10(KNEE / peak), 'headroom in dB').toBeGreaterThan(1.5);
  }, 60000);

  it('puts the volume control after the limiter, where it cannot distort', async () => {
    // Halving the volume has to halve every sample, even on material loud
    // enough to be clipped. If the control sat before the limiter the quieter
    // render would be clipped *less*, so it would differ in shape and not only
    // in level — which is the old behaviour: turning the app up made it
    // dirtier rather than only louder.
    const compare = (full: Float32Array, half: Float32Array, what: string) => {
      let worst = 0;
      for (let i = 0; i < full.length; i++) worst = Math.max(worst, Math.abs(half[i] - full[i] / 2));
      expect(worst, `${what}: half volume is exactly half the signal`).toBeLessThan(1e-6);
    };
    compare(
      await rendered('a ii\u2013V\u2013I at full volume', () => compingSamples('walking', 1)),
      await rendered('a ii\u2013V\u2013I at half volume', () => compingSamples('walking', 0.5)),
      'a ii\u2013V\u2013I',
    );
    compare(
      await rendered('a clipped sawtooth at full volume', () => driven('sawtooth', 4, 1)),
      await rendered('a clipped sawtooth at half volume', () => driven('sawtooth', 4, 0.5)),
      'a clipped sawtooth',
    );
  }, 60000);

  it('holds its ceiling when something is driven into it', async () => {
    // The limiter is a guarantee, not a tendency, and the guarantee held only
    // for smooth material until the oversampling came off: a sawtooth driven
    // into this curve at 4x left at 1.16 of full scale, in Chromium as well as
    // here. A hard edge is the case that matters, because the pad is three
    // sawtooths.
    for (const type of ['sine', 'sawtooth'] as const) {
      for (const drive of [1, 4, 20]) {
        const peak = await drivenPeak(type, drive);
        expect(peak, `${type} at ${drive}x full scale`).toBeLessThan(1);
      }
    }
    // And the curve is not merely quiet: driven hard it should reach its
    // asymptote rather than collapsing.
    expect(await drivenPeak('sine', 20)).toBeGreaterThan(0.9);
  }, 60000);

  it('compresses slower than one cycle of the lowest note it will ever see', () => {
    // Faster than that and the compressor moves its gain inside a bass cycle,
    // which is distortion rather than levelling. 55 Hz is an 18 ms period.
    const slowest = 1 / midiToFreq(REGISTER.bass.lo);
    expect(COMPRESSOR.attack, 'attack against one cycle of the lowest note')
      .toBeGreaterThan(slowest);
    // And it still has to let go between chords.
    expect(COMPRESSOR.release).toBeLessThan(0.3);
    expect(COMPRESSOR.release).toBeGreaterThan(COMPRESSOR.attack * 4);
  });

  it('is trimmed where the measurement put it', () => {
    expect(MASTER_TRIM).toBeGreaterThan(0.4);
    expect(MASTER_TRIM).toBeLessThan(0.75);
    // The curve the trim feeds has to still be a straight wire underneath it.
    const curve = makeSoftClipCurve();
    const i = Math.round(((LIMITER_KNEE / 2 + 1) / 2) * (curve.length - 1));
    expect(curve[i] * LIMITER_POST).toBeCloseTo((LIMITER_KNEE / 2) * LIMITER_POST, 3);
  });
});

/**
 * Magnitude at one frequency over a window of samples, by Goertzel.
 *
 * The partials of a known note sit at known frequencies, so there is no need
 * for a transform: asking at each harmonic in turn is exact and cheap.
 */
function atHz(data: Float32Array, hz: number, from: number, to: number): number {
  const w = (2 * Math.PI * hz) / RATE;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = from; i < to; i++) {
    const s = data[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  return Math.hypot(s1 - s2 * Math.cos(w), s2 * Math.sin(w)) / (to - from);
}

/** One bass note, held, rendered through the real chain. */
async function heldBass(midi: number, smallSpeaker: boolean): Promise<Float32Array> {
  const real = Math.random;
  Math.random = seeded(4242);
  try {
    return await rendered(`held bass ${midi}`, async () => {
      const { ctx, engine } = rig(2.5, 1);
      const perf = new Performer(engine, { tempo: 120, humanize: 0, smallSpeaker });
      perf.note(midi, 0, 2, 0.72, { instrument: BASS_INSTRUMENT });
      return (await ctx.startRendering()).getChannelData(0);
    });
  } finally {
    Math.random = real;
  }
}

describe('the small-speaker setting reaches the speaker', () => {
  /** What a phone can radiate. Below this the note is not there at all. */
  const PHONE_HZ = 500;

  /** Everything above a phone's corner, well after the filter has settled. */
  const body = (data: Float32Array, midi: number): number => {
    const f = midiToFreq(midi);
    const from = Math.round(RATE * 0.8);
    const to = Math.round(RATE * 1.8);
    let sum = 0;
    for (let h = 1; h * f <= RATE / 2; h += 1) {
      if (h * f < PHONE_HZ) continue;
      sum += atHz(data, h * f, from, to) ** 2;
    }
    return Math.sqrt(sum);
  };

  it('puts the body of the note where a phone can play it', async () => {
    // End to end: the setting, through the performer, onto the note, into
    // the filter, out of the real master chain. The analytical version of
    // this is in audibility.test.ts; what this adds is that the plumbing
    // between the setting and the filter is actually connected.
    for (const midi of [REGISTER.bass.lo, 40, REGISTER.bass.hi]) {
      const [off, on] = [await heldBass(midi, false), await heldBass(midi, true)];
      const gain = decibels(body(on, midi), body(off, midi));
      expect(gain, `MIDI ${midi} above ${PHONE_HZ} Hz, a second into the note`)
        .toBeGreaterThan(midi === REGISTER.bass.hi ? 3 : 9);
    }
  }, 60000);

  it('leaves the note alone when it is off, which is the default', async () => {
    // The trade is real — a filter that does not close is a sawtooth — so
    // nobody on headphones should be given it without asking.
    expect(defaultSettings().smallSpeaker, 'off by default').toBe(false);
    // And the fundamental rings on either way: this is a tone control, not
    // a transposition, so the note a good speaker plays is unchanged.
    const [plain, loud] = [await heldBass(40, false), await heldBass(40, true)];
    const f = midiToFreq(40);
    const [from, to] = [Math.round(RATE * 0.8), Math.round(RATE * 1.8)];
    expect(decibels(atHz(loud, f, from, to), atHz(plain, f, from, to)),
      'the fundamental is the same note either way').toBeLessThan(3);
  }, 60000);
});

/** One bar of the ride pattern with the hats, the way a play-along plays it. */
async function drumBar(): Promise<Measured> {
  const real = Math.random;
  Math.random = seeded(7);
  try {
    const { ctx, engine } = rig(3, 1);
    const perf = new Performer(engine, { tempo: 120, humanize: 0, swing: 0.55 });
    // `hit`, not `noteAtBeat`, because that is what the play-along uses: a
    // cymbal's ring is a fixed number of seconds, not a fraction of the bar,
    // and measuring a shorter ring than the app plays would flatter the mix.
    for (const beat of [0, 1, 1.5, 2, 3, 3.5]) {
      perf.hit(DRUM.ride, 0.1, beat, drumSeconds(DRUM.ride),
        beat % 1 === 0 ? 0.8 : 0.55, { instrument: DRUM_INSTRUMENT });
    }
    for (const beat of [1, 3]) {
      perf.hit(DRUM.hat, 0.1, beat, drumSeconds(DRUM.hat), 0.7,
        { instrument: DRUM_INSTRUMENT });
    }
    return measure(await ctx.startRendering() as never);
  } finally {
    Math.random = real;
  }
}

/** One drum, struck once, as raw samples. */
async function oneHit(midi: number): Promise<Float32Array> {
  const real = Math.random;
  Math.random = seeded(11);
  try {
    return await rendered(`drum ${midi}`, async () => {
      const { ctx, engine } = rig(drumSeconds(midi) + 0.6, 1);
      const perf = new Performer(engine, { tempo: 120, humanize: 0 });
      perf.note(midi, 0.05, drumSeconds(midi), 0.8, { instrument: DRUM_INSTRUMENT });
      return (await ctx.startRendering()).getChannelData(0);
    });
  } finally {
    Math.random = real;
  }
}

/** RMS over a window, in seconds. */
function rms(data: Float32Array, from: number, to: number): number {
  let sum = 0;
  const a = Math.round(RATE * from);
  const b = Math.min(data.length, Math.round(RATE * to));
  for (let i = a; i < b; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / Math.max(1, b - a));
}

/** Radix-2 FFT magnitudes, Hann-windowed so a peak is a peak. */
function spectrum(samples: Float32Array): Float64Array {
  let n = 1;
  while (n * 2 <= samples.length) n *= 2;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = samples[i] * 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
      }
    }
  }
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

/**
 * Spectral flatness, or Wiener entropy: the geometric mean of the power
 * spectrum over its arithmetic mean, across one band.
 *
 * 1 is white noise — every bin the same — and it falls towards 0 as the
 * energy gathers into a few peaks. It is the standard way to ask whether
 * something is noise or tones, and the only measurement here that can tell
 * a cymbal from a tin can.
 */
function flatness(mag: Float64Array, from: number, to: number): number {
  const binHz = RATE / (mag.length * 2);
  let logs = 0;
  let sum = 0;
  let n = 0;
  for (let i = Math.ceil(from / binHz); i < Math.min(mag.length, to / binHz); i++) {
    const power = mag[i] * mag[i] + 1e-20;
    logs += Math.log(power);
    sum += power;
    n += 1;
  }
  return Math.exp(logs / n) / (sum / n);
}

/**
 * The control: the drum with its resonators taken out.
 *
 * Not bare noise and not a single filter, but the same bands at the same
 * corners under the same decays — everything the real voice does except
 * the bank of narrow filters. Matched that closely, the ratio between the
 * two is the resonators and nothing else, so deleting them is what moves
 * this number rather than any change to the band layout.
 */
async function shapedNoise(
  bands: readonly CymbalBand[],
  seconds = 0.8,
  seed = 11,
): Promise<Float32Array> {
  const real = Math.random;
  Math.random = seeded(seed);
  try {
    const ctx = new OfflineAudioContext(1, Math.ceil(RATE * seconds), RATE);
    const buffer = ctx.createBuffer(1, Math.ceil(RATE * seconds), RATE);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    for (const band of bands) {
      const high = ctx.createBiquadFilter();
      high.type = 'highpass';
      high.frequency.value = band.from;
      high.Q.value = 0.7;
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = band.to;
      low.Q.value = 0.7;
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(band.gain, 0.01);
      amp.gain.setTargetAtTime(0.0001, 0.012, band.tau);
      src.connect(high);
      high.connect(low);
      low.connect(amp);
      amp.connect(ctx.destination);
    }
    src.start(0);
    return (await ctx.startRendering() as never as AudioBuffer).getChannelData(0) as Float32Array;
  } finally {
    Math.random = real;
  }
}

/** A power spectrum averaged over a few bins, to take the dither off it. */
function smoothed(mag: Float64Array, bins: number): Float64Array {
  const out = new Float64Array(mag.length);
  let sum = 0;
  for (let i = 0; i < mag.length; i++) {
    sum += mag[i] * mag[i];
    if (i >= bins) sum -= mag[i - bins] * mag[i - bins];
    out[i] = sum / Math.min(i + 1, bins);
  }
  return out;
}

/**
 * How much shape one spectrum has that another has not, in decibels.
 *
 * The spread of the difference between them, band by band. Two spectra of
 * the same thing differ only by the dither left after smoothing and come
 * out near zero; put a bank of narrow resonances into one of them and this
 * is what rises.
 */
function structure(a: Float64Array, b: Float64Array, from: number, to: number, bins: number): number {
  const binHz = RATE / (a.length * 2);
  const steps: number[] = [];
  for (let i = Math.ceil(from / binHz); i < Math.min(a.length, to / binHz); i += bins) {
    steps.push(10 * Math.log10((a[i] + 1e-30) / (b[i] + 1e-30)));
  }
  const mean = steps.reduce((x, y) => x + y, 0) / steps.length;
  return Math.sqrt(steps.reduce((sum, d) => sum + (d - mean) ** 2, 0) / steps.length);
}

/** How much of a spectrum's power sits in one band, as a fraction of all of it. */
function share(mag: Float64Array, from: number, to: number): number {
  const binHz = RATE / (mag.length * 2);
  let inside = 0;
  let all = 0;
  for (let i = Math.ceil(100 / binHz); i < Math.min(mag.length, 16000 / binHz); i++) {
    const power = mag[i] * mag[i];
    all += power;
    if (i * binHz >= from && i * binHz < to) inside += power;
  }
  return inside / all;
}

/** The samples around one moment, for a spectrum of how it sounds then. */
function windowed(data: Float32Array, at: number, seconds: number): Float32Array {
  return data.slice(Math.round(at * RATE), Math.round((at + seconds) * RATE));
}

/**
 * The centre of gravity of a spectrum, in hertz.
 *
 * The one number that says how bright something sounds, and the one the
 * first two versions of this kit were never measured against.
 */
function centroid(mag: Float64Array, from: number, to: number): number {
  const binHz = RATE / (mag.length * 2);
  let weighted = 0;
  let total = 0;
  for (let i = Math.ceil(from / binHz); i < Math.min(mag.length, to / binHz); i++) {
    const power = mag[i] * mag[i];
    weighted += power * i * binHz;
    total += power;
  }
  return weighted / total;
}

describe('the drums keep time without taking over', () => {
  it('sits under the comping and under the bass', async () => {
    // What a play-along is for is hearing the changes go round, so the kit
    // that marks the time cannot be the loudest thing in it. A trio puts
    // the ride a few decibels under the piano; much past that and it is a
    // drum solo with chords behind it, much under and there is no time.
    const [drums, comping_, bass] = [
      await drumBar(),
      await comping('root-fifth', 'comping'),
      await comping('root-fifth', 'bass'),
    ];
    const underComping = decibels(drums.loudest, comping_.loudest);
    expect(underComping, `drums against the comping: ${underComping.toFixed(1)} dB`)
      .toBeLessThan(-5);
    expect(underComping, 'and still plainly there').toBeGreaterThan(-13);
    const underBass = decibels(drums.loudest, bass.loudest);
    expect(underBass, `drums against the bass: ${underBass.toFixed(1)} dB`).toBeLessThan(-2);
    expect(underBass).toBeGreaterThan(-10);
  }, 60000);

  it('rings on the ride and stops dead on the hat', async () => {
    // The difference between the two is the whole reason there are two: the
    // ride is the pulse you hear through everything, the hat is a mark on 2
    // and 4 that has to be gone before the next beat.
    const ride = await oneHit(DRUM.ride);
    const hat = await oneHit(DRUM.hat);
    const start = (d: Float32Array) => rms(d, 0.05, 0.1);
    // A ride still sounding half a second later, under the next beat.
    expect(decibels(rms(ride, 0.5, 0.55), start(ride)), 'the ride rings on')
      .toBeGreaterThan(-24);
    // A hi-hat gone well inside a beat at any tempo this app will play.
    expect(decibels(rms(hat, 0.15, 0.2), start(hat)), 'the hat is gone')
      .toBeLessThan(-24);
  }, 60000);

  /**
   * The test that would have caught two versions of this kit.
   *
   * A cymbal darkens while it rings. The high modes of a thin metal disc
   * are damped hardest, so the stroke is bright and what is left a beat
   * later is low-mid — the wash rather than the stick. Everything before
   * this version put the whole cymbal under one decay, which cannot
   * darken, because a single envelope moves the level and leaves the shape
   * where it was.
   *
   * Worse than not darkening: the shipped ride got measurably *brighter*
   * as it rang, its centre of gravity climbing from 7.8 kHz to 12 kHz,
   * because the one short-decay part of it was the low ping and the long
   * one was the top. A sound that turns into pure top end while you listen
   * to it is the exact thing the word tinny describes, and no test here
   * measured it: they all measured level and decay.
   */
  it('darkens as it rings, the way metal does', async () => {
    for (const { midi, name, early, late, most } of [
      { midi: DRUM.ride, name: 'ride', early: 0.01, late: 0.5, most: 0.75 },
      { midi: DRUM.hat, name: 'hi-hat', early: 0.005, late: 0.06, most: 0.85 },
    ]) {
      const data = await oneHit(midi);
      const bright = (at: number) =>
        centroid(spectrum(windowed(data, 0.05 + at, 0.04)), 200, 16000);
      const struck = bright(early);
      const ringing = bright(late);
      expect(ringing, `${name}: ${Math.round(struck)} Hz struck, ${Math.round(ringing)} Hz ringing`)
        .toBeLessThan(struck * most);
    }
  }, 60000);

  it('has finished by the time it says it has', async () => {
    // A caller asks drumSeconds how long to hold the voice open. If the
    // sound is still going when that runs out, the voice is torn down mid
    // cymbal, which is a click.
    for (const midi of [DRUM.ride, DRUM.hat]) {
      const data = await oneHit(midi);
      const end = 0.05 + drumSeconds(midi);
      const left = decibels(rms(data, end - 0.05, end), rms(data, 0.05, 0.1));
      expect(left, `MIDI ${midi} has ${left.toFixed(0)} dB left when its time is up`)
        .toBeLessThan(-30);
    }
  }, 60000);

  /**
   * The test the first version of this kit did not have, and the one that
   * would have caught it being wrong.
   *
   * Every drum test above measures how loud a cymbal is and how long it
   * rings. None of them asks what it sounds like, and that is exactly where
   * the first kit failed: six square oscillators at these ratios are loud
   * enough, decay correctly, and sound like a biscuit tin, because a cymbal
   * is hundreds of modes packed so close the ear hears metal, and six tones
   * is a comb.
   *
   * Spectral flatness is the standard measure of the difference — the
   * geometric mean of the power spectrum over its arithmetic mean, 1 for
   * white noise and towards 0 for a few pure tones. The old hat measured
   * 0.004 and the old ride 0.0000.
   *
   * The control is the same voice with its resonators taken out: the same
   * bands, corners, gains and decays, and nothing narrow. Measured against
   * bare noise instead, a band's own skirt drags flatness down and shows
   * up as if it were a tone.
   *
   * This is a floor and not a band, which is worth saying because a floor
   * alone is what sent the second version wrong: written to pass it, the
   * kit became shaped hiss, and hiss scores perfectly. Nothing here can
   * fix that, because a dense mode bank and a hiss measure much alike on
   * one number. What rules hiss out is the two tests that follow, on the
   * shape of the spectrum and on how it moves.
   */
  it('sounds like metal and not like a tin can', async () => {
    for (const { midi, name, bands } of [
      { midi: DRUM.hat, name: 'hi-hat', bands: HAT_BANDS },
      { midi: DRUM.ride, name: 'ride', bands: RIDE_BANDS },
    ]) {
      const drum = flatness(spectrum(await oneHit(midi)), 1000, 10000);
      const plain = flatness(spectrum(await shapedNoise(bands)), 1000, 10000);
      expect(drum / plain, `${name}: flatness ${drum.toFixed(3)} against ${plain.toFixed(3)} plain`)
        .toBeGreaterThan(0.25);
    }
  }, 60000);

  /**
   * The other half of what the first two kits got wrong, and the half the
   * flatness test above cannot see.
   *
   * White noise has equal power in every hertz, so the top octave holds
   * more of it than everything below put together simply because there is
   * more room up there. Highpass a hiss and that is where it stays: the
   * noise-based kit written to pass the flatness test put 79% of the
   * hi-hat and 63% of the ride above 6 kHz, which is why it still read as
   * something thin vibrating in a tin shell, and why a phone speaker —
   * which gives up around there — got almost none of it.
   *
   * A cymbal has a body. The lowpass closing each band is what puts it
   * back, and this is the test that says so.
   */
  it('has a body and not only a top end', async () => {
    for (const { midi, name } of [
      { midi: DRUM.hat, name: 'hi-hat' },
      { midi: DRUM.ride, name: 'ride' },
    ]) {
      const mag = spectrum(await oneHit(midi));
      const top = share(mag, 6000, 16000);
      const middle = share(mag, 1000, 6000);
      expect(top, `${name}: ${(top * 100).toFixed(0)}% of it above 6 kHz`).toBeLessThan(0.35);
      expect(middle, `${name}: ${(middle * 100).toFixed(0)}% of it in the midrange`)
        .toBeGreaterThan(0.4);
    }
  }, 60000);

  /**
   * The resonators themselves, which the two tests above cannot see.
   *
   * Narrow filters on the same noise are what turn a shaped hiss into
   * something that sounds like a struck sheet of metal, and nothing so far
   * would notice if the bank were deleted: a dense enough set of modes
   * measures much like noise on flatness, and sits in the same bands.
   *
   * So this measures the bank directly, against the same voice with it
   * removed — the spread, in decibels, of the difference between the two
   * spectra. The floor is two hisses compared with each other, which is
   * not zero because a short render has only so many independent bins, and
   * the claim is that the modes put down half again as much shape as that.
   *
   * The ride and not the hi-hat, because a fifth of a second of hi-hat has
   * so few independent bins that its floor is as high as its signal. The
   * bank is one code path, so the ride stands guard over both.
   */
  it('rings in many places at once, which is what metal is', async () => {
    const SMOOTH = 32;
    const seconds = drumSeconds(DRUM.ride) + 0.6;
    const metal = smoothed(spectrum(await oneHit(DRUM.ride)), SMOOTH);
    const plain = smoothed(spectrum(await shapedNoise(RIDE_BANDS, seconds)), SMOOTH);
    const other = smoothed(spectrum(await shapedNoise(RIDE_BANDS, seconds, 29)), SMOOTH);
    const modes = structure(metal, plain, 1000, 10000, SMOOTH);
    const floor = structure(plain, other, 1000, 10000, SMOOTH);
    expect(modes, `modes ${modes.toFixed(2)} dB against a floor of ${floor.toFixed(2)} dB`)
      .toBeGreaterThan(floor * 1.5);
  }, 60000);

  it('is made of metal, which is to say of nothing in tune', () => {
    // The ride's ping is a cluster of modes, and a cymbal has no pitch
    // because its modes are not multiples of anything. Six partials in
    // whole-number ratios would be a chord; what makes this metal is that
    // no two of them nearly agree.
    for (let i = 0; i < METAL_RATIOS.length; i++) {
      for (let j = i + 1; j < METAL_RATIOS.length; j++) {
        const ratio = METAL_RATIOS[j] / METAL_RATIOS[i];
        for (const whole of [1, 1.5, 2, 2.5, 3, 4]) {
          expect(Math.abs(ratio - whole), `${METAL_RATIOS[i]} against ${METAL_RATIOS[j]}`)
            .toBeGreaterThan(0.04);
        }
      }
    }
  });
});
