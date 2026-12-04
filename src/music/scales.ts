import type { Concept } from './concept';
import { conceptId } from './concept';
import {
  keyName, letterIndexOf, pcName, spellOnLetter, type Accidental, type PitchClass,
} from './pitch';
import { mod } from '../lib/util';

/** A chord in a modal vamp, as a scale-degree offset plus a quality id. */
export interface VampChord {
  /** Semitones above the tonic. */
  degree: number;
  quality: string;
}

export interface ScaleDef {
  id: string;
  name: string;
  short: string;
  /** Semitones above the tonic, ascending, octave excluded. */
  degrees: readonly number[];
  /** Degrees that give the mode its colour — phrases lean on these. */
  characteristic: readonly number[];
  /** Interval spelling relative to the major scale, for display. */
  spelling: string;
  /** Parent collection, for grouping in the UI. */
  parent: 'major' | 'melodic minor' | 'harmonic minor' | 'symmetric' | 'other';
  /** Bright (Lydian) to dark (Locrian); orders the answer buttons musically. */
  brightness: number;
  tier: number;
  tags: readonly string[];
  /** Two-chord vamp that pins the mode down without naming it. */
  vamp: readonly VampChord[];
  /** Included in the default mode pool. Extras are opt-in. */
  core: boolean;
  blurb?: string;
}

const S = (s: ScaleDef) => s;

export const SCALES: ScaleDef[] = [
  S({ id: 'lydian', name: 'Lydian', short: 'Lyd', degrees: [0, 2, 4, 6, 7, 9, 11],
      characteristic: [6], spelling: '1 2 3 ♯4 5 6 7', parent: 'major', brightness: 6, tier: 2,
      tags: ['church-mode', 'major-family'], core: true,
      vamp: [{ degree: 0, quality: 'maj7' }, { degree: 2, quality: '7' }],
      blurb: 'Major with a raised 4th — floating and unresolved.' }),
  S({ id: 'ionian', name: 'Ionian', short: 'Ion', degrees: [0, 2, 4, 5, 7, 9, 11],
      characteristic: [5, 11], spelling: '1 2 3 4 5 6 7', parent: 'major', brightness: 5, tier: 1,
      tags: ['church-mode', 'major-family'], core: true,
      vamp: [{ degree: 0, quality: 'maj7' }, { degree: 5, quality: 'maj7' }],
      blurb: 'The major scale. The natural 4th is what separates it from Lydian.' }),
  S({ id: 'mixolydian', name: 'Mixolydian', short: 'Mix', degrees: [0, 2, 4, 5, 7, 9, 10],
      characteristic: [10], spelling: '1 2 3 4 5 6 ♭7', parent: 'major', brightness: 4, tier: 2,
      tags: ['church-mode', 'dominant'], core: true,
      vamp: [{ degree: 0, quality: '7' }, { degree: 10, quality: 'maj7' }],
      blurb: 'Major with a flat 7th — the everyday dominant sound.' }),
  S({ id: 'dorian', name: 'Dorian', short: 'Dor', degrees: [0, 2, 3, 5, 7, 9, 10],
      characteristic: [9], spelling: '1 2 ♭3 4 5 6 ♭7', parent: 'major', brightness: 3, tier: 2,
      tags: ['church-mode', 'minor-family'], core: true,
      vamp: [{ degree: 0, quality: 'm7' }, { degree: 5, quality: '7' }],
      blurb: 'Minor with a natural 6th — brighter than Aeolian, and the modal-jazz default.' }),
  S({ id: 'aeolian', name: 'Aeolian', short: 'Aeo', degrees: [0, 2, 3, 5, 7, 8, 10],
      characteristic: [8], spelling: '1 2 ♭3 4 5 ♭6 ♭7', parent: 'major', brightness: 2, tier: 2,
      tags: ['church-mode', 'minor-family'], core: true,
      vamp: [{ degree: 0, quality: 'm7' }, { degree: 8, quality: 'maj7' }],
      blurb: 'The natural minor scale. Listen for the flat 6th against Dorian.' }),
  S({ id: 'phrygian', name: 'Phrygian', short: 'Phr', degrees: [0, 1, 3, 5, 7, 8, 10],
      characteristic: [1], spelling: '1 ♭2 ♭3 4 5 ♭6 ♭7', parent: 'major', brightness: 1, tier: 3,
      tags: ['church-mode', 'minor-family'], core: true,
      vamp: [{ degree: 0, quality: 'm7' }, { degree: 1, quality: 'maj7' }],
      blurb: 'Minor with a flat 2nd — the half step above the tonic gives it away.' }),
  S({ id: 'locrian', name: 'Locrian', short: 'Loc', degrees: [0, 1, 3, 5, 6, 8, 10],
      characteristic: [1, 6], spelling: '1 ♭2 ♭3 4 ♭5 ♭6 ♭7', parent: 'major', brightness: 0, tier: 4,
      tags: ['church-mode', 'diminished'], core: true,
      vamp: [{ degree: 0, quality: 'm7b5' }, { degree: 1, quality: 'maj7' }],
      blurb: 'Flat 2nd and flat 5th — no stable tonic triad underneath it.' }),

  // ── Beyond the church modes (opt-in) ─────────────────────────────────────
  S({ id: 'melodic-minor', name: 'Melodic minor', short: 'Mel min', degrees: [0, 2, 3, 5, 7, 9, 11],
      characteristic: [9, 11], spelling: '1 2 ♭3 4 5 6 7', parent: 'melodic minor', brightness: 3.5,
      tier: 4, tags: ['melodic-minor', 'minor-family'], core: false,
      vamp: [{ degree: 0, quality: 'mMaj7' }, { degree: 5, quality: '7' }],
      blurb: 'Minor 3rd with a natural 6th and 7th — the jazz minor tonic.' }),
  S({ id: 'lydian-dominant', name: 'Lydian dominant', short: 'Lyd dom', degrees: [0, 2, 4, 6, 7, 9, 10],
      characteristic: [6, 10], spelling: '1 2 3 ♯4 5 6 ♭7', parent: 'melodic minor', brightness: 4.5,
      tier: 5, tags: ['melodic-minor', 'dominant'], core: false,
      vamp: [{ degree: 0, quality: '9#11' }],
      blurb: 'The sound of a tritone substitute: dominant with a ♯11.' }),
  S({ id: 'altered', name: 'Altered', short: 'Alt', degrees: [0, 1, 3, 4, 6, 8, 10],
      characteristic: [1, 3, 8], spelling: '1 ♭9 ♯9 3 ♯11 ♭13 ♭7', parent: 'melodic minor',
      brightness: 0.5, tier: 5, tags: ['melodic-minor', 'dominant', 'altered'], core: false,
      vamp: [{ degree: 0, quality: '7alt' }],
      blurb: 'Melodic minor a half step up — every tension altered.' }),
  S({ id: 'harmonic-minor', name: 'Harmonic minor', short: 'Harm min', degrees: [0, 2, 3, 5, 7, 8, 11],
      characteristic: [8, 11], spelling: '1 2 ♭3 4 5 ♭6 7', parent: 'harmonic minor', brightness: 2.5,
      tier: 4, tags: ['harmonic-minor', 'minor-family'], core: false,
      vamp: [{ degree: 0, quality: 'mMaj7' }, { degree: 7, quality: '7b9' }],
      blurb: 'The augmented 2nd between ♭6 and 7 is the tell.' }),
  S({ id: 'whole-tone', name: 'Whole tone', short: 'Whole', degrees: [0, 2, 4, 6, 8, 10],
      characteristic: [6, 8], spelling: '1 2 3 ♯4 ♯5 ♭7', parent: 'symmetric', brightness: 3.5,
      tier: 4, tags: ['symmetrical', 'dominant'], core: false,
      vamp: [{ degree: 0, quality: '7#5' }],
      blurb: 'Six equal whole steps — no half steps at all, so no pull anywhere.' }),
  S({ id: 'half-whole', name: 'Half-whole diminished', short: 'H/W dim',
      degrees: [0, 1, 3, 4, 6, 7, 9, 10], characteristic: [1, 6, 9], spelling: '1 ♭9 ♯9 3 ♯11 5 13 ♭7',
      parent: 'symmetric', brightness: 1.5, tier: 5, tags: ['symmetrical', 'dominant'], core: false,
      vamp: [{ degree: 0, quality: '13b9' }],
      blurb: 'Alternating half and whole steps — ♭9, ♯9, ♯11 and a natural 13.' }),
  S({ id: 'blues', name: 'Blues', short: 'Blues', degrees: [0, 3, 5, 6, 7, 10],
      characteristic: [3, 6], spelling: '1 ♭3 4 ♯4 5 ♭7', parent: 'other', brightness: 2, tier: 3,
      tags: ['blues'], core: false,
      vamp: [{ degree: 0, quality: '7#9' }],
      blurb: 'Minor pentatonic with the ♭5 passing tone.' }),
];

export const CORE_MODES = SCALES.filter((s) => s.core);

const registry = new Map(SCALES.map((s) => [s.id, s]));

export function registerScale(def: ScaleDef): void {
  registry.set(def.id, def);
  if (!SCALES.some((s) => s.id === def.id)) SCALES.push(def);
}

export function getScale(id: string): ScaleDef | undefined {
  return registry.get(id);
}

export function requireScale(id: string): ScaleDef {
  const s = registry.get(id);
  if (!s) throw new Error(`Unknown scale: ${id}`);
  return s;
}

/** Pitch classes of the scale on a given tonic. */
export function scalePitchClasses(tonic: PitchClass, scale: ScaleDef): PitchClass[] {
  return scale.degrees.map((d) => mod(tonic + d, 12));
}

/**
 * Concrete ascending pitches across `octaves`, starting at `startMidi`.
 * Used for running the scale and as the note pool for generated phrases.
 */
export function scaleNotes(tonicMidi: number, scale: ScaleDef, octaves = 1): number[] {
  const out: number[] = [];
  for (let o = 0; o < octaves; o++) {
    for (const d of scale.degrees) out.push(tonicMidi + d + o * 12);
  }
  out.push(tonicMidi + octaves * 12);
  return out;
}

/** Modes that sit next to `target` in brightness — the believable wrong answers. */
export function nearestScales(
  target: ScaleDef,
  pool: readonly ScaleDef[],
  n: number,
): ScaleDef[] {
  return pool
    .filter((s) => s.id !== target.id)
    .map((s) => {
      const shared = s.degrees.filter((d) => target.degrees.includes(d)).length;
      const overlap = shared / Math.max(s.degrees.length, target.degrees.length);
      const brightnessGap = Math.abs(s.brightness - target.brightness);
      return { s, score: overlap * 2 - brightnessGap * 0.25 };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((x) => x.s);
}

export function scaleConcept(s: ScaleDef): Concept {
  return {
    id: conceptId('mode', s.id),
    kind: 'mode',
    name: s.name,
    short: s.short,
    tier: s.tier,
    tags: [...s.tags, `parent:${s.parent}`],
    blurb: s.blurb,
  };
}

export const scaleConceptId = (id: string) => conceptId('mode', id);

/**
 * The notes of a scale, one letter each.
 *
 * A seven-note scale has one note per letter, which is the whole reason the
 * letters exist: B major is B C♯ D♯ E F♯ G♯ A♯, not the B D♭ E♭ E F♯ A♭ B♭ a
 * pitch-class table produces, where three letters are missing and two are
 * used twice.
 *
 * All or nothing, deliberately. Where one degree cannot take its letter —
 * F♯ major wants an E♯ — the whole scale falls back rather than printing a
 * line half spelled one way and half the other. A scale with more notes than
 * letters falls back too: the half-whole diminished has eight, and spelling
 * it this way would hand one letter out twice, which is the fault the rule
 * exists to fix rather than a smaller version of it.
 */
export function scaleNoteNames(
  tonic: PitchClass,
  scale: ScaleDef,
  pref: Accidental = 'both',
): string[] {
  const pcs = scalePitchClasses(tonic, scale);
  if (pref === 'both') {
    const letter = letterIndexOf(keyName(tonic, scale.degrees.includes(3) ? 'minor' : 'major'));
    if (letter >= 0) {
      const spelled = pcs.map((pc, i) => spellOnLetter(pc, letter + i));
      const usable = spelled.every((name): name is string => name !== null)
        && new Set(spelled.map((name) => name![0])).size === spelled.length;
      if (usable) return spelled as string[];
    }
  }
  return pcs.map((pc) => pcName(pc, pref));
}

/**
 * A note heard against a key centre, named by its distance from home.
 *
 * Not the same list as a chord's degrees. A chord's ♯11 and a key's ♭5 are
 * the same pitch and different facts: one says what was added to a chord, the
 * other says where a note sits in the key it was heard in. Twelve names, one
 * per semitone, because a learner following a bass line meets all twelve and
 * has to say which it was.
 *
 * The tritone takes both spellings: against a major key it is most often a
 * ♯4 climbing and a ♭5 falling, and a single name would have to be wrong
 * half the time.
 */
export const DEGREE_NAMES: readonly string[] = [
  '1', '♭2', '2', '♭3', '3', '4', '♯4/♭5', '5', '♭6', '6', '♭7', '7',
];

/** The same twelve, as the numbers they sit at above the tonic. */
export const DEGREE_SEMITONES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/**
 * How many letters above the tonic each degree is written.
 *
 * A 3rd is written on the third letter whether it is major or minor, which
 * is what makes the third of A major a C♯ and not a D♭. The tritone is the
 * one with no answer: it is a ♯4 on one letter and a ♭5 on the next, which
 * is why its name carries both and why it is left out here.
 */
const DEGREE_LETTER_STEPS: readonly (number | null)[] =
  [0, 1, 1, 2, 2, 3, null, 4, 5, 5, 6, 6];

/**
 * A degree of a key, named as a note.
 *
 * The same rule `scaleNoteNames` follows, for the same reason: a learner
 * told that the 3rd of A major is a D♭ has been taught something they will
 * have to unlearn. Someone who has asked for sharps or for flats gets what
 * they asked for — that preference is theirs to make and is wanted on the
 * answer buttons — and the spelling is worked out only where they have
 * expressed none.
 */
export function degreeNoteName(
  tonic: PitchClass,
  semitones: number,
  pref: Accidental = 'both',
): string {
  const pc = mod(tonic + semitones, 12) as PitchClass;
  if (pref !== 'both') return pcName(pc, pref);
  const step = DEGREE_LETTER_STEPS[mod(semitones, 12)];
  const letter = letterIndexOf(keyName(tonic, 'major'));
  if (step === null || letter < 0) return pcName(pc, pref);
  // Null where the letter would need a double accidental, or one of the four
  // spellings this app will not write. The plain name is better than a C♭.
  return spellOnLetter(pc, letter + step) ?? pcName(pc, pref);
}

/**
 * How hard each one is to hear.
 *
 * The tonic and the fifth are the two the ear already has — a cadence hands
 * them to you. The rest of the major scale is next, then the notes that are
 * in the key only if the key is minor, then the three that are in neither
 * and have to be heard as leaning on a neighbour.
 */
export const DEGREE_TIER: Readonly<Record<number, number>> = {
  0: 1, 7: 1,
  4: 2, 2: 2, 11: 2,
  5: 3, 9: 3,
  3: 3, 10: 3, 8: 4,
  1: 5, 6: 5,
};

/** Whether this degree is in the plain major scale. */
export const IN_MAJOR = (semitones: number): boolean =>
  [0, 2, 4, 5, 7, 9, 11].includes(semitones);
