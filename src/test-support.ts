import {
  progressionBass,
  type BassChord, type BassRole, type BassStyle, type NotePlayOptions, type Performer,
} from './audio/performer';
import { BASS_INSTRUMENT } from './audio/instruments';
import type { Voicing } from './music/voicing';
import type { PhraseNote } from './music/phrase';
import {
  PITCH_CLASSES, REGISTER, foldInto, letterIndexOf, spellOnLetter,
} from './music/pitch';

export interface RecordedNote {
  midi: number;
  time: number;
  seconds: number;
  velocity: number;
  /** Which voice played it, so a test can tell the bass from the chord above. */
  instrument?: string;
}

/**
 * A Performer stand-in for tests: records what would have sounded instead of
 * touching Web Audio, which does not exist outside a browser.
 */
export class FakePerformer {
  notes: RecordedNote[] = [];
  chords: Voicing[] = [];
  /**
   * Where each recorded chord sits in the bar count, so a test can ask
   * what the bass was doing under it rather than guess from the order
   * the notes were scheduled in.
   */
  bars: Array<{ beat: number; beats: number }> = [];
  melodies: PhraseNote[][] = [];
  progressions: number[] = [];
  /** The bass line underneath a progression, in schedule order. */
  bass: Array<{ midi: number; beat: number; time: number; role: BassRole }> = [];
  drones = 0;
  /** Which pitch class each drone held, in schedule order. */
  droneRoots: number[] = [];
  /**
   * What each drone put above its root, where anything.
   *
   * A drone's fifth is a second note being offered as home, which some
   * questions want and some cannot have — so a test needs to see it rather
   * than infer it from a note count.
   */
  droneFifths: Array<number | null> = [];
  stops = 0;
  released = 0;
  tempo = 120;

  get beatSeconds(): number {
    return 60 / this.tempo;
  }

  configure(opts: { tempo?: number }): void {
    if (opts.tempo) this.tempo = opts.tempo;
  }

  /**
   * A moment's lead on the clock, as the real performer takes.
   *
   * It has to move with `clock` rather than stand still: a loop decides
   * whether the next chorus is close enough by comparing the two, and a
   * fake whose origin was always a second after a clock that was always
   * zero would tell it the music had not started yet, for ever.
   */
  origin(): number {
    return this.clock + 1;
  }

  /**
   * The clock, which a test drives by hand.
   *
   * A loop asks where the clock has got to and schedules what is close
   * enough; a test that can move the clock can play ten choruses in no time
   * at all and look at every one of them.
   */
  clock = 0;

  now(): number {
    return this.clock;
  }

  stop(): void {
    this.stops += 1;
  }

  /** Stands in for giving the device's audio back; there is none to give. */
  release(): void {
    this.stops += 1;
    this.released += 1;
  }

  note(midi: number, time: number, seconds: number, velocity = 0.7, opts: NotePlayOptions = {}): void {
    if (opts.gain !== undefined && (opts.gain <= 0 || opts.gain > 1)) {
      throw new Error(`Gain trim out of range: ${opts.gain}`);
    }
    if (!Number.isFinite(midi) || midi < 12 || midi > 108) {
      throw new Error(`Note out of range: ${midi}`);
    }
    if (!Number.isFinite(time) || time < 0) throw new Error(`Bad note time: ${time}`);
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(`Bad duration: ${seconds}`);
    this.notes.push({ midi, time, seconds, velocity, instrument: opts.instrument });
  }

  noteAtBeat(
    midi: number,
    origin: number,
    beat: number,
    beats: number,
    velocity = 0.7,
    opts: NotePlayOptions = {},
  ): number {
    const at = origin + beat * this.beatSeconds;
    this.note(midi, at, beats * this.beatSeconds, velocity, opts);
    return at;
  }

  hit(
    midi: number,
    origin: number,
    beat: number,
    seconds: number,
    velocity = 0.7,
    opts: NotePlayOptions = {},
  ): number {
    const at = origin + beat * this.beatSeconds;
    this.note(midi, at, seconds, velocity, opts);
    return at;
  }

  chord(
    voicing: Voicing,
    origin: number,
    beat: number,
    opts: {
      beats?: number;
      velocity?: number;
      soften?: { pcs: readonly number[]; to: number };
      bassVelocity?: number;
    } = {},
  ): number {
    this.chords.push(voicing);
    const beats = opts.beats ?? 4;
    this.bars.push({ beat: 0, beats });
    const soften = new Set((opts.soften?.pcs ?? []).map((pc) => ((pc % 12) + 12) % 12));
    for (const midi of voicing.notes) {
      // The velocities matter to a test now that a question can bury a voice,
      // so the double applies the same trim the performer does.
      const held = soften.has(((midi % 12) + 12) % 12) ? (opts.soften?.to ?? 1) : 1;
      this.note(
        midi,
        origin + beat * this.beatSeconds,
        beats * this.beatSeconds,
        (opts.velocity ?? 0.68) * held,
      );
    }
    // The real performer sends the bass note to the bass voice, so the double
    // does too: a test that cannot tell them apart cannot check either.
    if (voicing.bass !== undefined) {
      this.note(
        voicing.bass,
        origin + beat * this.beatSeconds,
        beats * this.beatSeconds,
        opts.bassVelocity ?? 0.72,
        { instrument: BASS_INSTRUMENT },
      );
    }
    return beats * this.beatSeconds;
  }

  /**
   * The notes that sound with the chord, leaving out whatever led into it.
   *
   * A bass walking into a chord is a line arriving, not part of the harmony:
   * its approach notes are deliberately outside the chord, and a check that
   * counts them is asking the wrong question. Anything struck from the moment
   * the right hand enters is the chord.
   */
  get struck(): RecordedNote[] {
    const stack = this.notes.filter((n) => n.instrument !== BASS_INSTRUMENT);
    if (!stack.length) return [...this.notes];
    const entry = Math.min(...stack.map((n) => n.time)) - 1e-6;
    return this.notes.filter((n) => n.time >= entry);
  }

  melody(notes: readonly PhraseNote[], origin: number, startBeat = 0): number {
    this.melodies.push([...notes]);
    let end = 0;
    for (const n of notes) {
      this.note(n.midi, origin + (startBeat + n.beat) * this.beatSeconds, n.beats * this.beatSeconds);
      end = Math.max(end, (startBeat + n.beat + n.beats) * this.beatSeconds);
    }
    return end;
  }

  drone(
    rootPc: number,
    origin: number,
    beats: number,
    velocity = 0.5,
    fifth: number | null = 7,
  ): void {
    if (origin < 0) throw new Error('Drone scheduled in the past');
    this.drones += 1;
    this.droneRoots.push(rootPc);
    this.droneFifths.push(fifth);
    this.progressions.push(beats);
    // Recorded as notes as well as counted: a drone is audible material, and
    // anything checking what a question sounds has to be able to see it.
    const root = foldInto(rootPc + 36, REGISTER.drone.lo, REGISTER.drone.hi);
    const seconds = beats * this.beatSeconds;
    this.note(root, origin, seconds, velocity);
    if (fifth !== null) this.note(root + fifth, origin, seconds, velocity * 0.8);
  }

  progression(
    chords: readonly (BassChord & { voicing: Voicing })[],
    origin: number,
    opts: { style?: BassStyle; approachFromAbove?: boolean } = {},
  ): number {
    // One entry per chord, whatever the style: `chords` is what the question
    // claims to be playing, not how many times the comping hits it.
    let beat = 0;
    for (let i = 0; i < chords.length; i++) {
      const c = chords[i];
      this.chords.push(c.voicing);
      this.bars.push({ beat, beats: c.beats });
      for (const midi of c.voicing.notes) {
        this.note(midi, origin + beat * this.beatSeconds, c.beats * this.beatSeconds);
      }
      beat += c.beats;
    }
    // The same bass line the real performer plays, from the same function.
    for (const b of progressionBass(chords, opts.style ?? 'root-fifth', {
      approachFromAbove: opts.approachFromAbove,
    })) {
      const time = this.noteAtBeat(b.midi, origin, b.beat, b.beats, b.velocity, {
        instrument: BASS_INSTRUMENT,
      });
      this.bass.push({ midi: b.midi, beat: b.beat, time, role: b.role });
    }
    return beat * this.beatSeconds;
  }

  asPerformer(): Performer {
    return this as unknown as Performer;
  }
}

/**
 * What a written name sounds, whichever letter it was spelled on.
 *
 * C♯3 and D♭3 are the same key on the piano, so a test that wants to know
 * the name points at the right note has to go through the spelling rather
 * than compare strings — the key decides the letter.
 */
export function soundingOf(name: string): { pc: number; octave: number } {
  const letter = name.replace(/-?\d+$/, '');
  const octave = Number(name.slice(letter.length));
  const index = letterIndexOf(letter);
  const pc = PITCH_CLASSES.find((c) => spellOnLetter(c, index) === letter);
  if (pc === undefined || !Number.isInteger(octave)) throw new Error(`Unreadable name: ${name}`);
  return { pc, octave };
}
