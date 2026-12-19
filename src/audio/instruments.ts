import { midiToFreq } from '../music/pitch';
import { clamp } from '../lib/util';
import type { Voice } from './engine';

export interface NoteSpec {
  midi: number;
  /** AudioContext time to start. */
  time: number;
  /** Seconds the key is held; the tail may ring past it. */
  duration: number;
  /** 0–1. Drives both loudness and timbre, the way touch does on a real instrument. */
  velocity: number;
  /** −1 (left) to 1 (right). */
  pan?: number;
  /**
   * Amplitude trim applied on top of velocity, defaulting to 1.
   *
   * Kept separate so a chord can be balanced against a single note without
   * also making it duller — a pianist plays the notes of a chord at full
   * velocity, they simply add up to more sound.
   */
  gain?: number;
  /**
   * Render this note for a speaker that cannot reproduce its fundamental.
   *
   * Only the bass reads it; every other voice already lives where a phone
   * can radiate. See SMALL_SPEAKER_SUSTAIN for what it changes and what it
   * costs.
   */
  smallSpeaker?: boolean;
}

export interface Instrument {
  id: string;
  name: string;
  description: string;
  /** Whether the user can pick it as the main practice voice. */
  selectable: boolean;
  play(ctx: AudioContext, dest: AudioNode, note: NoteSpec): Voice;
}

const MIN = 0.0001;

/** Stereo placement, with a fallback for contexts without StereoPannerNode. */
function output(ctx: AudioContext, dest: AudioNode, pan = 0): GainNode {
  const gain = ctx.createGain();
  if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    gain.connect(panner);
    panner.connect(dest);
  } else {
    gain.connect(dest);
  }
  return gain;
}

/** Collects every node that must be torn down when a voice ends. */
interface Rig {
  sources: Array<OscillatorNode | AudioBufferSourceNode>;
  envelopes: AudioParam[];
  out: GainNode;
}

function finish(ctx: AudioContext, rig: Rig, note: NoteSpec, releaseTau: number): Voice {
  let stopped = false;
  const release = (when: number) => {
    if (stopped) return;
    stopped = true;
    const t = Math.max(when, ctx.currentTime);
    for (const p of rig.envelopes) {
      p.cancelScheduledValues(t);
      p.setTargetAtTime(MIN, t, releaseTau);
    }
    const end = t + releaseTau * 6 + 0.05;
    for (const s of rig.sources) {
      try {
        s.stop(end);
      } catch {
        /* already stopped */
      }
    }
    // Plain setTimeout rather than window's: the only browser-ism in the
    // voice, and removing it is what lets the whole chain be rendered offline
    // and measured instead of only listened to.
    setTimeout(() => rig.out.disconnect(), Math.max(0, (end - ctx.currentTime) * 1000) + 120);
  };
  release(note.time + note.duration);
  return {
    stop(when?: number) {
      stopped = false;
      release(when ?? ctx.currentTime);
    },
  };
}

function noiseBurst(
  ctx: AudioContext,
  dest: AudioNode,
  time: number,
  seconds: number,
  freq: number,
  level: number,
): AudioBufferSourceNode {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = 0.8;
  const g = ctx.createGain();
  g.gain.value = level;
  src.connect(bp);
  bp.connect(g);
  g.connect(dest);
  src.start(time);
  src.stop(time + seconds + 0.02);
  return src;
}

/**
 * FM electric piano.
 *
 * Two operator pairs: a 1:1 pair for the woody body and a 14:1 pair whose very
 * short decay gives the metallic tine. Harder notes get a brighter, longer
 * modulation index, which is what makes it respond like an instrument rather
 * than a tone generator.
 */
const rhodes: Instrument = {
  id: 'rhodes',
  name: 'Electric piano',
  description: 'Warm FM tine piano. The default practice voice.',
  selectable: true,
  play(ctx, dest, note) {
    const f = midiToFreq(note.midi);
    const t = note.time;
    const vel = clamp(note.velocity, 0.08, 1);
    const out = output(ctx, dest, note.pan ?? 0);

    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = clamp(2200 + vel * 6500, 900, 12000);
    tone.Q.value = 0.5;
    tone.connect(out);

    const amp = ctx.createGain();
    amp.gain.value = MIN;
    amp.connect(tone);

    // Low notes ring; the top of the keyboard dies away quickly.
    const decayTau = clamp(2.6 - (note.midi - 36) * 0.028, 0.45, 2.6);
    const peak = vel * 0.34 * (note.gain ?? 1);
    amp.gain.setValueAtTime(MIN, t);
    amp.gain.exponentialRampToValueAtTime(peak, t + 0.005);
    amp.gain.setTargetAtTime(peak * 0.22, t + 0.006, decayTau * 0.45);

    const sources: OscillatorNode[] = [];
    const makePair = (ratio: number, index: number, indexTau: number, level: number, detune = 0) => {
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.value = f;
      carrier.detune.value = detune;

      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.value = f * ratio;

      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(index, t);
      modGain.gain.setTargetAtTime(index * 0.08, t, indexTau);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const lvl = ctx.createGain();
      lvl.gain.value = level;
      carrier.connect(lvl);
      lvl.connect(amp);

      carrier.start(t);
      mod.start(t);
      sources.push(carrier, mod);
    };

    makePair(1, f * (1.6 + vel * 2.4), 0.11, 1);
    makePair(1, f * (1.4 + vel * 2.0), 0.13, 0.5, 4); // slight detune for width
    makePair(14, f * vel * 0.9, 0.028, 0.14);         // the tine

    return finish(ctx, { sources, envelopes: [amp.gain], out }, note, 0.09);
  },
};

/** Harmonic series weights that read as a struck string rather than an organ. */
function pianoWave(ctx: AudioContext): PeriodicWave {
  const n = 18;
  const real = new Float32Array(n);
  const imag = new Float32Array(n);
  for (let h = 1; h < n; h++) {
    const even = h % 2 === 0;
    imag[h] = (1 / Math.pow(h, 1.25)) * (even ? 0.55 : 1) * (h > 10 ? 0.4 : 1);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

let cachedPianoWave: { ctx: AudioContext; wave: PeriodicWave } | null = null;

const piano: Instrument = {
  id: 'piano',
  name: 'Acoustic piano',
  description: 'Brighter and more percussive. Good for hearing inner voices.',
  selectable: true,
  play(ctx, dest, note) {
    const f = midiToFreq(note.midi);
    const t = note.time;
    const vel = clamp(note.velocity, 0.08, 1);
    const out = output(ctx, dest, note.pan ?? 0);

    if (!cachedPianoWave || cachedPianoWave.ctx !== ctx) {
      cachedPianoWave = { ctx, wave: pianoWave(ctx) };
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.7;
    const open = clamp(f * 6 + vel * 5200, 700, 13000);
    filter.frequency.setValueAtTime(open, t);
    filter.frequency.setTargetAtTime(clamp(f * 3 + 600, 400, 5000), t + 0.01, 0.28);
    filter.connect(out);

    const amp = ctx.createGain();
    amp.gain.value = MIN;
    amp.connect(filter);

    const decayTau = clamp(3.4 - (note.midi - 33) * 0.034, 0.4, 3.4);
    const peak = vel * 0.3 * (note.gain ?? 1);
    amp.gain.setValueAtTime(MIN, t);
    amp.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    amp.gain.setTargetAtTime(peak * 0.14, t + 0.005, decayTau * 0.4);

    const sources: Array<OscillatorNode | AudioBufferSourceNode> = [];
    for (const detune of [0, 5, -4]) {
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(cachedPianoWave.wave);
      osc.frequency.value = f;
      osc.detune.value = detune;
      const lvl = ctx.createGain();
      lvl.gain.value = detune === 0 ? 1 : 0.32;
      osc.connect(lvl);
      lvl.connect(amp);
      osc.start(t);
      sources.push(osc);
    }
    sources.push(noiseBurst(ctx, filter, t, 0.02, 2600, vel * 0.1));

    return finish(ctx, { sources, envelopes: [amp.gain], out }, note, 0.12);
  },
};

const vibes: Instrument = {
  id: 'vibes',
  name: 'Vibraphone',
  description: 'Pure and bell-like. The clearest voice for intervals.',
  selectable: true,
  play(ctx, dest, note) {
    const f = midiToFreq(note.midi);
    const t = note.time;
    const vel = clamp(note.velocity, 0.08, 1);
    const out = output(ctx, dest, note.pan ?? 0);

    const amp = ctx.createGain();
    amp.gain.value = MIN;
    amp.connect(out);

    // The motor-driven tremolo that gives a vibraphone its shimmer.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 4.2;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.16;
    lfo.connect(lfoGain);
    lfoGain.connect(amp.gain);
    lfo.start(t);

    const decayTau = clamp(2.8 - (note.midi - 48) * 0.03, 0.5, 2.8);
    const peak = vel * 0.3 * (note.gain ?? 1);
    amp.gain.setValueAtTime(MIN, t);
    amp.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    amp.gain.setTargetAtTime(peak * 0.1, t + 0.005, decayTau * 0.5);

    const sources: Array<OscillatorNode | AudioBufferSourceNode> = [lfo];
    // Fundamental plus the struck-bar partials, four octaves and a fifth up.
    for (const [mult, level, tau] of [[1, 1, 1], [4, 0.14, 0.35], [9.2, 0.05, 0.18]] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f * mult;
      const lvl = ctx.createGain();
      lvl.gain.setValueAtTime(level, t);
      if (tau < 1) lvl.gain.setTargetAtTime(MIN, t, tau);
      osc.connect(lvl);
      lvl.connect(amp);
      osc.start(t);
      sources.push(osc);
    }

    return finish(ctx, { sources, envelopes: [amp.gain], out }, note, 0.2);
  },
};

/** Upright bass, used under progressions so root motion is audible. */
/**
 * How the bass is built, and why it is built that way.
 *
 * The bass register runs from MIDI 33 to 50 — 55 Hz to 147 Hz. A phone's
 * speaker cannot move air anywhere near that, and most laptops give up below
 * about 200 Hz, so on the devices this app is actually used on, none of these
 * notes' fundamentals reach the listener at all.
 *
 * What does reach them is the harmonics, and the ear reconstructs the root
 * from those: the missing fundamental, which is why a bass guitar is audible
 * through a laptop at all. So the series has to be dense enough to put real
 * energy above the speaker's corner frequency.
 *
 * The series runs to a *frequency*, not to a harmonic number. 1.3 kHz is the
 * 24th harmonic of the lowest note in the register and the 9th of the
 * highest; counting harmonics instead would leave the bottom octave as
 * inaudible as it was before, because six harmonics of 55 Hz still only reach
 * 330 Hz. One periodic wave carries all of them, and the filter trims each
 * note to the same ceiling.
 */
export const BASS_PARTIALS = 24;
/**
 * Amplitude of harmonic h is h^-BASS_TILT, and this is the tone control.
 *
 * It is the one number that decides whether this sounds like an instrument or
 * like a buzz, because partials a fundamental apart sit well inside a critical
 * band up here and beat against each other. Measured as sensory roughness on
 * the lowest note in the register: a tilt of 0.8 — brighter than a sawtooth —
 * scores 0.088, about sixty times the pure sine this replaced and far past any
 * plucked string. At 1.8 it scores 0.027, which is plucked-string territory.
 * Lower it and the bass buzzes; raise it much past 2 and the harmonics get too
 * weak to carry the note on a small speaker, which is the whole point of them.
 *
 * The tilt is the shape of the series. What the ear actually receives is that
 * series behind the lowpass below, which moves.
 */
export const BASS_TILT = 1.8;
/**
 * The filter envelope, which is the difference between a string and a saw.
 *
 * A fixed cutoff holds every harmonic in fixed proportion for the whole note,
 * and a steady harmonic-rich tone is what a sawtooth is. A plucked string
 * loses its upper partials within a few hundred milliseconds while the
 * fundamental rings on, so the cutoff has to fall.
 *
 * It opens bright under the fingers — that attack is what puts the note on a
 * phone speaker, which radiates nothing near these fundamentals — and then
 * closes to a key-tracked target within a couple of hundred milliseconds.
 * Key-tracked rather than fixed because a fixed settle would leave the top of
 * the register dull and the bottom still buzzing: the ratio keeps the same
 * handful of harmonics on every note.
 */
export const BASS_SUSTAIN_RATIO = 4;
/** The lowest the sustain settles to, in Hz, at the bottom of the register. */
export const BASS_FLOOR_HZ = 220;
/** The highest it settles to, at the top. The ceiling of the sustained tone. */
export const BASS_CEILING_HZ = 500;
/** Time constant of the close, in seconds: audibly a pluck, not a filter sweep. */
export const BASS_CLOSE_TAU = 0.12;
/**
 * Peak amplitude before velocity and polyphony trim, and the other dial.
 *
 * It sets how far under the comping the bass sits: 2 to 4 dB in the comping
 * textures and about 10 in the held chords of the cheat sheet, measured
 * K-weighted (ITU-R BS.1770) through the real chain in mix.test.ts.
 *
 * The weighting is the point, and is why this number moved so far. The level
 * it replaces was set A-weighted, which is a 40-phon curve — the ear at a
 * whisper — and discounts 55 Hz by nearly 29 dB and 147 Hz by 14. A bass that
 * measured 13 dB under the comping through it in fact sat 5 to 7 dB over it,
 * which is what people were hearing on headphones. K-weighting discounts the
 * same two by 3.4 dB and 0.5, and is what broadcast loudness is measured with.
 *
 * It does not change the tone, only the presence.
 */
export const BASS_LEVEL = 0.2;
const BASS_Q = 1.1;

/** A periodic wave belongs to its context, so each context gets its own. */
const bassWaves = new WeakMap<BaseAudioContext, PeriodicWave>();

function bassTimbre(ctx: BaseAudioContext): PeriodicWave {
  const cached = bassWaves.get(ctx);
  if (cached) return cached;
  const real = new Float32Array(BASS_PARTIALS + 1);
  const imag = new Float32Array(BASS_PARTIALS + 1);
  // Plain sine phase. An earlier version spread the phases quadratically to
  // flatten the waveform, which is a standard trick for test signals and the
  // wrong one here: it bought a single dB of crest factor, and at 55 Hz a
  // period is 18 ms, long enough for that dispersion to be heard as a chirp
  // within every cycle rather than as a note. A tilt steep enough to sound
  // like an instrument flattens the waveform anyway — 2.8 dB of crest here,
  // against 8.5 for the bright wave the trick was propping up.
  for (let h = 1; h <= BASS_PARTIALS; h++) imag[h] = Math.pow(h, -BASS_TILT);
  const wave = ctx.createPeriodicWave(real, imag);
  bassWaves.set(ctx, wave);
  return wave;
}

/** Magnitude of a second-order lowpass at `hz`, as the filter below applies it. */
export function bassFilterGain(hz: number, cutoff: number, q = BASS_Q): number {
  const r = hz / cutoff;
  return 1 / Math.hypot(1 - r * r, r / q);
}

/** Where the lowpass opens at the instant of the attack, in Hz. */
export function bassAttackHz(midi: number, velocity: number): number {
  return clamp(midiToFreq(midi) * 9 + velocity * 1200, 900, 3600);
}

/**
 * The same three numbers for a learner practising on a phone speaker.
 *
 * The closing filter makes the bass a plucked string, and the price is that
 * it settles between 220 and 500 Hz — under what a phone radiates. So on a
 * phone everything about which note it is arrives in the first tenth of a
 * second and the rest of the note is silence. That is a fair trade for a
 * walking line at 120, where a note lasts half a second; it is a bad one
 * under a vamp, where a root is held for two seconds and a learner is being
 * asked to follow where it went.
 *
 * These keep the body of the note above a phone's corner instead. Measured
 * through the phone curve in audibility.test.ts, the sustain gains 17 dB at
 * the bottom of the register and 4.5 at the top — which also flattens the
 * register, because the bottom is where the old sustain vanished. Past
 * these numbers there is under half a decibel left to win.
 *
 * What it costs is the plucked string: a filter that barely closes holds its
 * partials in fixed proportion, which is a sawtooth. The note still decays
 * in level, so it is still a note rather than a drone, but on headphones it
 * is plainly the coarser instrument of the two. Hence a setting rather than
 * a change: the learner who can hear 55 Hz should not be given this.
 *
 * Two numbers rather than three: eight times the top of the register is
 * 1.2 kHz, which is where this wants to be anyway, so there is no ceiling
 * to set. A constant that never binds is a number to keep up to date for
 * nothing; the range it actually reaches is held in audibility.test.ts.
 */
export const SMALL_SPEAKER_SUSTAIN = { ratio: 8, floorHz: 900 } as const;

/** Where it has settled a few hundred milliseconds later, in Hz. */
export function bassSustainHz(midi: number, smallSpeaker = false): number {
  if (smallSpeaker) {
    const { ratio, floorHz } = SMALL_SPEAKER_SUSTAIN;
    return Math.max(midiToFreq(midi) * ratio, floorHz);
  }
  return clamp(midiToFreq(midi) * BASS_SUSTAIN_RATIO, BASS_FLOOR_HZ, BASS_CEILING_HZ);
}

/**
 * What the bass puts out on a note, partial by partial, after its own filter.
 *
 * The filter moves, so this takes the point in the note being asked about.
 * `attack` is what decides whether the note can be placed at all on a small
 * speaker; `sustain` is what it settles into, and the difference between the
 * two is what makes it read as a plucked string.
 *
 * Exported so both can be checked without rendering audio: what matters is
 * how much sits above a small speaker's corner frequency, and that is a
 * property of the series and the filter, not of the waveform.
 */
export function bassPartials(
  midi: number,
  phase: 'attack' | 'sustain' = 'attack',
  velocity = 0.7,
  smallSpeaker = false,
): Array<{ hz: number; amplitude: number }> {
  const f = midiToFreq(midi);
  const cutoff = phase === 'attack'
    ? bassAttackHz(midi, velocity)
    : bassSustainHz(midi, smallSpeaker);
  const out: Array<{ hz: number; amplitude: number }> = [];
  for (let h = 1; h <= BASS_PARTIALS; h++) {
    const hz = f * h;
    out.push({ hz, amplitude: Math.pow(h, -BASS_TILT) * bassFilterGain(hz, cutoff) });
  }
  return out;
}

const bass: Instrument = {
  id: 'bass',
  name: 'Upright bass',
  description: 'Accompaniment voice for root motion.',
  selectable: false,
  play(ctx, dest, note) {
    const f = midiToFreq(note.midi);
    const t = note.time;
    const vel = clamp(note.velocity, 0.08, 1);
    const out = output(ctx, dest, note.pan ?? 0);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = BASS_Q;
    // Bright under the fingers, then closing over the note. The attack is what
    // places the pitch on a speaker that cannot reproduce the fundamental; the
    // sustain is what the note turns into once it has been placed.
    filter.frequency.setValueAtTime(bassAttackHz(note.midi, vel), t);
    filter.frequency.setTargetAtTime(
      bassSustainHz(note.midi, note.smallSpeaker), t + 0.01, BASS_CLOSE_TAU,
    );
    filter.connect(out);

    const amp = ctx.createGain();
    amp.gain.value = MIN;
    amp.connect(filter);
    const peak = vel * BASS_LEVEL * (note.gain ?? 1);
    amp.gain.setValueAtTime(MIN, t);
    amp.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    amp.gain.setTargetAtTime(peak * 0.2, t + 0.013, 0.42);

    const osc = ctx.createOscillator();
    osc.setPeriodicWave(bassTimbre(ctx));
    osc.frequency.value = f;
    osc.connect(amp);
    osc.start(t);

    const sources: Array<OscillatorNode | AudioBufferSourceNode> = [osc];
    sources.push(noiseBurst(ctx, filter, t, 0.03, 900, vel * 0.09));

    return finish(ctx, { sources, envelopes: [amp.gain], out }, note, 0.14);
  },
};

/** Sustaining pad, used for modal drones. */
const pad: Instrument = {
  id: 'pad',
  name: 'Pad',
  description: 'Sustaining drone for modal exercises.',
  selectable: false,
  play(ctx, dest, note) {
    const f = midiToFreq(note.midi);
    const t = note.time;
    const vel = clamp(note.velocity, 0.05, 1);
    const out = output(ctx, dest, note.pan ?? 0);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = clamp(f * 7 + 500, 500, 4000);
    filter.Q.value = 0.6;
    filter.connect(out);

    const amp = ctx.createGain();
    amp.gain.value = MIN;
    amp.connect(filter);
    const peak = vel * 0.15 * (note.gain ?? 1);
    amp.gain.setValueAtTime(MIN, t);
    amp.gain.exponentialRampToValueAtTime(peak, t + 0.35);

    const sources: Array<OscillatorNode | AudioBufferSourceNode> = [];
    for (const detune of [-8, 0, 7]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      osc.detune.value = detune;
      const lvl = ctx.createGain();
      lvl.gain.value = detune === 0 ? 0.5 : 0.3;
      osc.connect(lvl);
      lvl.connect(amp);
      osc.start(t);
      sources.push(osc);
    }

    return finish(ctx, { sources, envelopes: [amp.gain], out }, note, 0.5);
  },
};

/**
 * The kit, as General MIDI numbers it.
 *
 * A drum is an Instrument like any other and the note number picks which
 * one, so anything that can schedule a note can schedule a ride without
 * learning a new call. The numbers are General MIDI's because they are the
 * numbers every other piece of software uses, and a kit nobody can address
 * from a MIDI file is a kit with one user.
 *
 * Two voices and no more. A jazz trio's drummer is a ride cymbal keeping
 * time and a hi-hat closing on 2 and 4; the snare and the kick are
 * conversation rather than time, and a play-along that invents the
 * conversation is playing over the player. Nothing here stops a third being
 * added — it is one more entry and one more branch.
 */
export const DRUM = { ride: 51, hat: 44 } as const;

/**
 * How long each drum rings, in seconds.
 *
 * Percussion has no key to let go of: the note is over when the metal stops
 * moving, and the caller's duration decides when the voice is torn down
 * rather than when the sound ends. So a caller asks here instead of
 * guessing, and a hit cut off halfway is a scheduling bug rather than a
 * matter of taste.
 */
const DRUM_RING: Record<number, number> = { [DRUM.ride]: 1.8, [DRUM.hat]: 0.2 };

export const drumSeconds = (midi: number): number => DRUM_RING[midi] ?? 0.3;

/**
 * The six ratios a cymbal's modes sit at.
 *
 * A cymbal has no pitch because its partials are not whole multiples of
 * anything: it is a thin disc of metal and its modes land where the disc's
 * geometry puts them, not on a harmonic series. These are the TR-808's
 * ratios, which is where every synthesised cymbal since has started.
 *
 * They are a colour here and not the sound. The first version of this kit
 * built the whole cymbal out of six square oscillators at these ratios, as
 * the 808 does, and it was wrong in a way nothing was measuring: a cymbal
 * is dense — hundreds of modes packed so close together that the ear gives
 * up and hears metal — and six tones is not dense, it is a comb. Measured,
 * its spectral flatness was 0.004 against the 0.4 of the noise a real
 * cymbal approximates, and the squares' low harmonics piled up at 500 to
 * 700 Hz, two octaves under where any part of a ride lives. It sounded like
 * a tin can, because a tin can is also a few strong modes.
 *
 * So the body is noise now, and these set where the resonators go that
 * ring on top of it.
 */
export const METAL_RATIOS = [1, 1.2312, 1.342, 1.6532, 1.9523, 2.1532];

/**
 * Peak amplitude of each voice before velocity, and where the kit sits.
 *
 * What these are actually set by is the balance, measured K-weighted
 * through the real chain in mix.test.ts: the kit lands about 9 dB under
 * the comping and 5 under the bass, which is a trio rather than a drum
 * solo. The two are near enough the same number because the hi-hat is
 * already the quieter of the two by the time it is played — a stroke on 2
 * and 4 at 0.62 against the ride's 0.85 on the downbeat, and gone in a
 * fifth of the time.
 */
const RIDE_LEVEL = 0.091;
const HAT_LEVEL = 0.095;

/**
 * The bands a cymbal is split into, and how long each one rings.
 *
 * This is the shape of the whole thing, so it is worth saying why it is
 * three numbers and not one.
 *
 * A cymbal darkens as it rings. The high modes of a thin metal disc are
 * damped hardest, so the stroke starts bright and the shimmer that is left
 * two beats later is low-mid. Every version of this kit before this one
 * put the whole cymbal under a single decay, which cannot darken: the
 * shape is fixed and only the level moves. Measured, the shipped ride
 * actually got *brighter* as it rang — its spectral centroid climbed from
 * 7.8 kHz to 12 kHz — because the one part of it with a short decay was
 * the low ping. A sound that turns into pure top end while you listen to
 * it is the exact thing the word tinny describes.
 *
 * So each band has its own decay, longest at the bottom, and the ride's
 * centroid now falls from about 5.2 kHz under the stick to about 2.5 kHz
 * a beat later.
 *
 * The lowpass on each band matters as much as the highpass. White noise
 * has the same power in every hertz, so simply highpassing it puts most of
 * the energy in the top octave — there is more room up there. That is a
 * hiss, not a cymbal, and it is why the noise version still had its weight
 * at 12 kHz. Closing the top of each band tilts it back.
 */
export interface CymbalBand {
  /** Hz. */
  from: number;
  to: number;
  /** Seconds to fall by a factor of e. */
  tau: number;
  gain: number;
}

export const RIDE_BANDS: readonly CymbalBand[] = [
  { from: 250, to: 900, tau: 0.5, gain: 1 },
  { from: 900, to: 3500, tau: 0.3, gain: 0.8 },
  { from: 3500, to: 10000, tau: 0.15, gain: 0.7 },
];

/**
 * The hi-hat: the same metal, higher and far shorter.
 *
 * Two bands rather than three, because there is not enough of it to hear
 * three. It reaches down to 1.2 kHz, where the earlier version started at
 * 6: a closed hat is two cymbals clamped together and it has a chick as
 * well as a hiss, and the chick is the part that says where the beat is.
 * On a phone it is also the only part that survives, since the little
 * driver is at the top of its range by 8 kHz.
 */
export const HAT_BANDS: readonly CymbalBand[] = [
  { from: 1200, to: 4500, tau: 0.035, gain: 1 },
  { from: 4500, to: 11000, tau: 0.018, gain: 0.8 },
];

/**
 * Where the resonances sit, as multiples of a cymbal's lowest mode.
 *
 * Bands alone are a shaped hiss. What makes a hiss read as metal is that it
 * is ringing in a few hundred places at once, irregularly — so the noise is
 * also run through a bank of narrow resonators, and this is where they go.
 *
 * Three clusters of the six inharmonic ratios, each cluster at an awkward
 * multiple of the one below, which spreads eighteen resonances over about
 * four octaves with no two of them agreeing. Not hundreds, but enough that
 * the ear stops counting, which is all that was ever needed.
 */
const MODE_SPREAD = [1, 2.7, 7.1];
const MODE_Q = 18;

const modeFrequencies = (baseHz: number): number[] =>
  MODE_SPREAD.flatMap((spread) => METAL_RATIOS.map((ratio) => baseHz * spread * ratio));

const RIDE_MODE_HZ = 310;
const RIDE_MODE_GAIN = 1.5;
const RIDE_MODE_TAU = 0.42;

const HAT_MODE_HZ = 430;
const HAT_MODE_GAIN = 1.5;
const HAT_MODE_TAU = 0.03;

/** The stick on the metal, which is what makes a ride a struck thing. */
const RIDE_STICK_HZ = 5200;
const RIDE_STICK_SECONDS = 0.012;

/**
 * A second of noise, made once per audio context and shared.
 *
 * Every cymbal stroke reads from the same buffer, which is the usual trick
 * and sounds like nothing at all: a stroke takes a fraction of a second of
 * it, each one lands at a different offset against a different envelope,
 * and no two are alike enough to hear as a repeat. Making a fresh one per
 * stroke would be a quarter of a million random numbers a bar.
 */
const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function sharedNoise(ctx: AudioContext): AudioBuffer {
  const held = noiseBuffers.get(ctx);
  if (held) return held;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffers.set(ctx, buffer);
  return buffer;
}

/** A cymbal's body: shared noise, started at a different place each time. */
function metalNoise(ctx: AudioContext, t: number, seconds: number): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = sharedNoise(ctx);
  src.loop = true;
  src.start(t, Math.random() * 0.5);
  src.stop(t + seconds);
  return src;
}

/**
 * One band of the cymbal, with its own decay.
 *
 * Highpass and lowpass in series, so the band is closed at both ends: see
 * the note on CymbalBand for why the top end matters as much as the
 * bottom. Each is one biquad leaning over at 12 dB an octave, which is
 * gentle enough that the bands overlap and sum into a continuous spectrum
 * rather than three visible lumps.
 */
function cymbalBand(
  ctx: AudioContext,
  from: AudioNode,
  dest: AudioNode,
  t: number,
  band: CymbalBand,
  peak: number,
): AudioParam {
  const high = ctx.createBiquadFilter();
  high.type = 'highpass';
  high.frequency.value = band.from;
  high.Q.value = 0.7;
  const low = ctx.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = band.to;
  low.Q.value = 0.7;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(peak * band.gain, t);
  amp.gain.setTargetAtTime(MIN, t + 0.002, band.tau);
  from.connect(high);
  high.connect(low);
  low.connect(amp);
  amp.connect(dest);
  return amp.gain;
}

/**
 * The resonances: narrow filters on the same noise, all ringing at once.
 *
 * This is what the bands cannot do. A band is a region of the spectrum
 * with a level; metal is a sheet with modes in it, and the ear hears the
 * difference as the sound being made of something. Each filter here is
 * narrow enough (Q about 18) to ring on after the noise that excites it,
 * and they are tuned so that no two of them are a whole-number ratio
 * apart, which is the whole of the difference between a cymbal and a bell.
 */
function cymbalModes(
  ctx: AudioContext,
  from: AudioNode,
  dest: AudioNode,
  t: number,
  spec: { baseHz: number; q: number; peak: number; tau: number },
): AudioParam {
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(spec.peak, t);
  amp.gain.setTargetAtTime(MIN, t + 0.002, spec.tau);
  for (const hz of modeFrequencies(spec.baseHz)) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    filter.Q.value = spec.q;
    from.connect(filter);
    filter.connect(amp);
  }
  amp.connect(dest);
  return amp.gain;
}

/**
 * Ride cymbal and hi-hat, picked by note number.
 *
 * Not selectable as a practice voice: nobody wants their intervals played
 * on a cymbal, and the kit exists so a play-along has time underneath it.
 */
const drums: Instrument = {
  id: 'drums',
  name: 'Drums',
  description: 'Ride and hi-hat, for playing along.',
  selectable: false,
  play(ctx, dest, note) {
    const t = note.time;
    const vel = clamp(note.velocity, 0.08, 1);
    const out = output(ctx, dest, note.pan ?? 0);
    const trim = vel * (note.gain ?? 1);
    const hat = note.midi === DRUM.hat;
    const body = metalNoise(ctx, t, drumSeconds(note.midi) + 0.1);
    const sources: Array<OscillatorNode | AudioBufferSourceNode> = [body];
    const envelopes: AudioParam[] = [];

    const level = (hat ? HAT_LEVEL : RIDE_LEVEL) * trim;
    for (const band of hat ? HAT_BANDS : RIDE_BANDS) {
      envelopes.push(cymbalBand(ctx, body, out, t, band, level));
    }
    envelopes.push(cymbalModes(ctx, body, out, t, {
      baseHz: hat ? HAT_MODE_HZ : RIDE_MODE_HZ,
      q: MODE_Q,
      peak: level * (hat ? HAT_MODE_GAIN : RIDE_MODE_GAIN),
      tau: hat ? HAT_MODE_TAU : RIDE_MODE_TAU,
    }));

    if (!hat) {
      // The stick before the metal: a few milliseconds of noise is what
      // makes this read as something struck rather than something switched
      // on, and it is the only part of the sound a small speaker gets in
      // full.
      sources.push(noiseBurst(ctx, out, t, RIDE_STICK_SECONDS, RIDE_STICK_HZ, 0.05 * trim));
    }

    return finish(ctx, { sources, envelopes, out }, note, 0.02);
  },
};

export const INSTRUMENTS: Instrument[] = [rhodes, piano, vibes, bass, pad, drums];

const registry = new Map(INSTRUMENTS.map((i) => [i.id, i]));

/** Extension point: a sampled instrument registers here and works everywhere. */
export function registerInstrument(instrument: Instrument): void {
  registry.set(instrument.id, instrument);
  if (!INSTRUMENTS.some((i) => i.id === instrument.id)) INSTRUMENTS.push(instrument);
}

export function getInstrument(id: string): Instrument {
  return registry.get(id) ?? rhodes;
}

export const SELECTABLE_INSTRUMENTS = () => INSTRUMENTS.filter((i) => i.selectable);

export const DEFAULT_INSTRUMENT = 'rhodes';
export const BASS_INSTRUMENT = 'bass';
export const PAD_INSTRUMENT = 'pad';
export const DRUM_INSTRUMENT = 'drums';
