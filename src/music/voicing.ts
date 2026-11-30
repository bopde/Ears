import { basicChord, type Chord } from './chords';
import { colourIntervals, degreeNumber, memberName } from './degrees';
import { REGISTER, VOICING_FLOOR, foldInto, pcAtOrAbove, type Midi } from './pitch';
import { mod } from '../lib/util';

/**
 * Turns a chord into actual pitches.
 *
 * The goal is a voicing a pianist would plausibly play, because an ear-training
 * tool that stacks every chord in root position teaches the shape of the stack
 * rather than the sound of the chord. Candidate voicings are generated and then
 * scored for voice leading, spacing and muddiness, and the best one wins.
 */
export type VoicingStyle =
  /** Root position, tones close together. The clearest way to hear a chord. */
  | 'close'
  /**
   * All the chord tones in close position, with any tone at the bottom.
   *
   * The same notes as `close`, packed the same way — `stack` builds both —
   * and the only difference is which tone the hands have underneath. Through
   * a set of changes that choice is made by voice leading: each chord takes
   * whichever position sits nearest the one before, which is what the name
   * says and why it says nothing about inversions. Which inversion the chord
   * is in is settled by the bass underneath, not by this.
   *
   * The id stays `spread` because settings and stats are keyed by it.
   */
  | 'spread'
  /** Close voicing with the second voice from the top dropped an octave. */
  | 'drop2'
  /** Root omitted — how a pianist comps behind a bass player. */
  | 'rootless'
  /** Root and guide tones only. */
  | 'shell'
  /** Stacked fourths — the "So What" sound, open and deliberately vague. */
  | 'quartal'
  /** Guide tones underneath, a plain triad built on the chord's tensions above. */
  | 'upperStructure';

export const VOICING_STYLES: VoicingStyle[] = [
  'close', 'spread', 'drop2', 'rootless', 'shell', 'quartal', 'upperStructure',
];

/**
 * Which of the two standard rootless shapes to use.
 *
 * A is 3–5–7–9 and B is 7–9–3–5: the same four tones, rotated. A pianist
 * alternates them through a ii–V so the hand barely moves, which is the whole
 * point of learning both.
 */
export type RootlessForm = 'A' | 'B';

export const ROOTLESS_FORMS: Array<{ id: RootlessForm; degrees: string }> = [
  { id: 'A', degrees: '3 5 ♭7 9' },
  { id: 'B', degrees: '♭7 9 3 5' },
];

export interface VoicingOptions {
  style?: VoicingStyle;
  /** Add a root in the bass register beneath the voicing. */
  bass?: boolean;
  lo?: Midi;
  hi?: Midi;
  /** Previous voicing's notes, so successive chords move as little as possible. */
  prev?: readonly Midi[];
  /** Upper bound on voices in the right-hand stack. */
  maxNotes?: number;
  /** Forces the lowest chord tone to a given pitch class (used for inversions). */
  bottomPc?: number;
  /**
   * Pins each chord to its own root, which `bottomPc` cannot do across a
   * progression because every chord's root is a different pitch class.
   */
  rootPosition?: boolean;
  /** Which rootless shape to use. Alternates through a progression when unset. */
  rootlessForm?: RootlessForm;
  /**
   * Allow tensions the chord does not itself name — the 9th a pianist adds to
   * every rootless voicing, the 11th and the 13th a quartal stack walks
   * through.
   *
   * Off by default, and deliberately so. Those notes are right at a piano and
   * wrong in an ear-training question: a rootless Dm7 voiced F A C E sounds a
   * 9th, and "m7" stops being the only defensible answer. The reference page
   * turns them on, because there the chord is already named.
   */
  tensions?: boolean;
  /** Pitch class for the bass note. Defaults to the root. */
  bassPc?: number;
}

export interface Voicing {
  /** Chord tones, ascending. */
  notes: Midi[];
  /** Bass note if one was requested. */
  bass?: Midi;
  /** Everything that sounds, ascending — convenience for the audio layer. */
  all: Midi[];
  style: VoicingStyle;
  /**
   * Which rootless shape this is, where it is one at all.
   *
   * Set only when the shape actually came out of `rootlessShape`: a triad has
   * nothing to leave out, so a chord asked for rootless can come back as an
   * ordinary stack, and calling that "form A" would be a lie.
   */
  form?: RootlessForm;
}

interface Tone {
  pc: number;
  /** Semitones above the root, which says which chord tone an extension sits over. */
  interval: number;
  /** Tones written as 9ths/11ths/13ths: a 9, not a 2. */
  upper: boolean;
  essential: boolean;
}

/**
 * The three notes a shell voicing is: root, third, seventh.
 *
 * The third is whatever stands where a third would — a sus chord's 4th or
 * 2nd — and the seventh is a sixth where the chord has one instead.
 *
 * Null where the chord has no shell to play, which is two cases. One is a
 * chord with no third or no seventh: a shell is the guide tones, and a
 * chord with no guide tones has none. The other is a chord whose fifth is
 * altered. What a shell leaves out is the fifth, and it can leave it out
 * because a natural fifth says nothing the rest of the chord does not —
 * but a ♭5 or a ♯5 is one of the notes the chord is named for, and a
 * half-diminished chord without its ♭5 is a minor 7th. Keeping it would
 * mean playing the whole chord and calling the result sparse, which is
 * what a shell is not.
 */
export function shellIntervals(chord: Chord): number[] | null {
  const q = chord.quality;
  const numberOf = (i: number) => degreeNumber(memberName(q, i));
  const find = (numbers: readonly number[]) =>
    q.intervals.find((i) => i < 12 && numbers.includes(numberOf(i)));
  const third = find([3, 2, 4]);
  const seventh = find([7, 6]);
  if (third === undefined || seventh === undefined) return null;
  const fifth = q.intervals.find((i) => i < 12 && numberOf(i) === 5);
  if (fifth !== undefined && mod(fifth, 12) !== 7) return null;
  // Four notes at the very most. A shell is the guide tones and at most
  // one thing above them, and a chord that needs more than one has none:
  // an altered dominant is only altered if an altered 9th and an altered
  // 5th or 13th both sound, which is five notes and as big as the close
  // voicing it would have to be told apart from.
  if (shellExtensions(chord).length > 1) return null;
  return [0, third, seventh];
}

/**
 * The chord's own extensions a shell has to keep.
 *
 * The altered ones, one per degree, because the alterations are what make
 * an altered chord that chord — a 7alt sounding 3 ♭7 1 ♭13 is a 7♯5 and
 * nothing else. Where none is altered, the highest: a G13 shell is the
 * guide tones and the 13 on top, which is both how it is played and what
 * the symbol promised.
 */
function shellExtensions(chord: Chord): number[] {
  const q = chord.quality;
  const named = q.intervals.filter((i) => i >= 12);
  if (!named.length) return [];
  const altered = named.filter((i) => /[♭♯]/.test(memberName(q, i)));
  if (!altered.length) return named.slice(-1);
  const byDegree = new Map<number, number>();
  for (const interval of altered) {
    const degree = degreeNumber(memberName(q, interval));
    if (!byDegree.has(degree)) byDegree.set(degree, interval);
  }
  return [...byDegree.values()].sort((a, b) => a - b);
}

/** Whether this chord has a shell to play at all. */
export const hasShell = (chord: Chord): boolean => shellIntervals(chord) !== null;

function selectTones(
  chord: Chord,
  style: VoicingStyle,
  maxNotes: number,
  tensions: boolean,
  bottomPc?: number,
): Tone[] {
  const q = chord.quality;
  const essential = new Set(q.essential ?? q.intervals.filter((i) => i !== 0 && i !== 7));
  let intervals = [...q.intervals];

  if (style === 'shell') {
    // Root, third and seventh — the three notes a shell is. Not "the root
    // and whatever this quality calls essential", which is a list about
    // what survives thinning and runs to three tones on half the
    // catalogue: a ø7 came out root, ♭3, ♭5 and ♭7, which is the whole
    // chord, and a 6/9 came out root, 3, 6 and 9.
    const shell = shellIntervals(chord);
    if (shell) intervals = shell;
  } else if (style === 'rootless' && intervals.length >= 4) {
    intervals = intervals.filter((i) => i !== 0);
  }

  // The notes a pianist adds without being asked, where the caller allows
  // them. They go on as 9ths and 13ths rather than 2nds and 6ths so the stack
  // keeps them above the core, and they go on *before* the thinning below, so
  // a chord that cannot hold them all sheds its 5th to make room — which is
  // what a pianist does, and why these are worth adding at all.
  // A chord written with an extension keeps it, even in a shell. The
  // symbol is a promise about what sounds, and root–3rd–♭7 under a
  // heading reading G13 breaks it — which is also how a pianist voices a
  // 13th shell: the guide tones and the 13 on top, no fifth and no 9th.
  //
  // Only the ones the chord is not already holding. Where there is no
  // shell to take — an add9 has no seventh — `intervals` is still the
  // whole chord, and appending its 9th to it asked for that note twice.
  const named = style === 'shell' ? shellExtensions(chord) : [];
  const fresh = named.filter((i) => !intervals.includes(i));
  if (fresh.length) intervals = [...intervals, ...fresh];

  if (tensions) {
    // A shell takes one colour at most, and none where the chord's own
    // symbol already put something up there. Its whole character is that
    // it is three notes, and root–3rd–7th with a 9th and a 13th stacked
    // on top is five notes and a different animal: the sparseness is the
    // shape, so a "shell" nobody would call sparse is a wrong answer
    // printed as a right one.
    const colour = tensionIntervals(chord);
    const allowed = style === 'shell' ? colour.slice(0, named.length ? 0 : 1) : colour;
    intervals = [...intervals, ...allowed];
  }

  // What has to survive the thinning, whatever else goes.
  //
  // The tone the caller pinned to the bottom, because shedding it and then
  // stacking from it anyway puts back a note the voicing does not hold and
  // pushes another off the top: a dominant pinned on its 5th came out
  // 5 3 ♭7 9 13, with no root in it at all.
  //
  // Which is also what keeps a close voicing's root: the only tone that
  // was ever shed under it is the fifth, and a close voicing pinned on its
  // fifth is where that went wrong. The root itself is safe without a rule
  // of its own — nothing below sheds it, and a close voicing without one
  // is a rootless voicing, which was a second true answer to a question
  // whose label read "root on the bottom".
  const closeFamily = style === 'close' || style === 'spread';
  const keep = new Set<number>();
  if (bottomPc !== undefined) {
    const at = intervals.find((i) => mod(chord.rootPc + i, 12) === mod(bottomPc, 12));
    if (at !== undefined) keep.add(at);
  }

  // What gives way, in order. Colour goes first for a close voicing, since
  // a close voicing is meant to be the chord itself and the fifth is part
  // of that; everywhere else the fifth goes first, which is what a pianist
  // leaves out. Then colour, highest first — the one nearest the top is
  // the one a hand lets go of. Then whatever is not essential.
  //
  // Colour before anything the chord is named for, either way. Shedding by
  // one rule broke the symbol's promise: a chord written m13 came out
  // ♭3 ♭7 1 11 13, its own 9th dropped to make room for an 11th the
  // voicing had added, in 288 of 710 progression rows.
  const own = new Set(q.intervals);
  const droppable = (q.droppable ?? [7]).filter((i) => !keep.has(i));
  const nextToShed = (): number | undefined => {
    const colour = intervals.filter((i) => !own.has(i) && !keep.has(i));
    const fifth = droppable.find((i) => intervals.includes(i));
    if (closeFamily && colour.length) return colour[colour.length - 1];
    if (fifth !== undefined) return fifth;
    if (colour.length) return colour[colour.length - 1];
    return intervals.find((i) => i !== 0 && !essential.has(i) && !keep.has(i));
  };
  while (intervals.length > maxNotes) {
    const drop = nextToShed();
    if (drop === undefined) break;
    intervals = intervals.filter((i) => i !== drop);
  }

  return intervals.map((i) => ({
    pc: mod(chord.rootPc + i, 12),
    interval: i,
    upper: i >= 13,
    essential: essential.has(i),
  }));
}

/** The first interval in the chord whose place in the stack matches. */
function toneAt(chord: Chord, test: (interval: number) => boolean): number | undefined {
  return chord.quality.intervals.find(test);
}

const thirdOf = (c: Chord) => toneAt(c, (i) => i < 13 && (mod(i, 12) === 3 || mod(i, 12) === 4));
const fifthOf = (c: Chord) => toneAt(c, (i) => i >= 6 && i <= 8);
const seventhOf = (c: Chord) => toneAt(c, (i) => i >= 9 && i <= 11);
const ninthOf = (c: Chord) => toneAt(c, (i) => i >= 13 && i <= 15);

/**
 * The tones a voicing of this chord may add, on top of the chord itself.
 *
 * Read from the one colour table in `degrees.ts`, which the filter that
 * drops ambiguous answers and the colour exercise read too — so what the
 * engine may play and what the app says it may play cannot drift apart.
 *
 * It used to be worked out here, from rules about thirds and sevenths, and
 * the rules were wrong in both directions: a ∆7 never got the ♯11 or the
 * 13 that are its two most ordinary colours, and a half-diminished chord
 * was handed a natural 13 a semitone above its own ♭5.
 */
export function tensionIntervals(chord: Chord, altered = false): number[] {
  return colourIntervals(chord.quality, { altered });
}

/**
 * The pitch classes a voicing of this chord may draw on: its own tones and
 * the colours its table offers.
 *
 * `altered` widens it to what a dominant may be comped with when the
 * dominant is treated as altered. The engine builds without it — a chord
 * sounds its plain colours unless something asks otherwise — and the
 * filter that drops ambiguous answers asks with it, because a listener
 * cannot know which setting produced what they heard.
 */
export function availablePcs(chord: Chord, tensions: boolean, altered = false): Set<number> {
  const set = new Set(chord.quality.intervals.map((i) => mod(chord.rootPc + i, 12)));
  if (!tensions) return set;
  for (const i of tensionIntervals(chord, altered)) set.add(mod(chord.rootPc + i, 12));
  return set;
}

/**
 * Whether this chord could have produced the notes that sounded.
 *
 * The test a listener actually faces, once voicings are allowed their
 * tensions. Exact pitch-class equality was the old rule and it is too narrow
 * in both directions: a rootless Dm7 sounds F A C E, which is not the set a
 * Dm7 names, and it *is* the set an F major triad names with a 9th added. So
 * a quality matches the ear when everything heard is a note it could play —
 * its own tones plus the tensions a voicing of it would add — and when
 * everything that makes it that quality was heard.
 *
 * Sharing this with the exercises is the point: the filter that drops
 * ambiguous answers and the engine that builds the voicing have to agree
 * about what a chord may sound, or the filter removes the wrong ones.
 */
export function couldSound(
  chord: Chord,
  sounding: ReadonlySet<number>,
  tensions: boolean,
): boolean {
  const available = availablePcs(chord, tensions, true);
  for (const pc of sounding) {
    if (!available.has(mod(pc, 12))) return false;
  }
  // A ♯11 or a ♭13 is colour *above* a fifth, so with the chord's own fifth
  // missing from what sounded, the same pitch can be an altered fifth and
  // the chord that owns it a different chord: C E G♯ B♭ is a 7♯5, and C E
  // G A♭ B♭ is a 7 played with a ♭13.
  //
  // Only where it is the one note outside the chord, though. A chord
  // sounding a 9 as well is a tension stack, and C E G♭ B♭ D is a C9♯11
  // just as truly as it is a C7♭5 with a 9 on it — the same five notes
  // under two names. Reading it only the second way had the quiz offer
  // both as answers, in 124 of 2,750 questions, with no way to choose.
  const own = new Set(chord.quality.intervals.map((i) => mod(chord.rootPc + i, 12)));
  const outside = [...sounding].filter((pc) => !own.has(mod(pc, 12)));
  if (outside.length === 1
    && chord.quality.intervals.some((i) => mod(i, 12) === 7)
    && !sounding.has(mod(chord.rootPc + 7, 12))) {
    for (const semitones of [6, 8]) {
      if (sounding.has(mod(chord.rootPc + semitones, 12))) return false;
    }
  }
  const q = chord.quality;
  const essential = q.essential ?? q.intervals.filter((i) => i !== 0 && i !== 7);
  return essential.every((i) => sounding.has(mod(chord.rootPc + i, 12)));
}

/**
 * The two standard rootless shapes, as ordered pitch classes.
 *
 * Both are the 3rd, 5th, 7th and 9th; A starts from the 3rd and B from the
 * 7th. Where an altered chord has no fifth, its ♭13 takes that slot, which is
 * what the fifth has turned into. Returns null for anything with no third or
 * no seventh — a triad has nothing to leave out.
 */
function rootlessShape(
  chord: Chord,
  form: RootlessForm,
  tensions: boolean,
): number[] | null {
  const third = thirdOf(chord);
  const seventh = seventhOf(chord);
  if (third === undefined || seventh === undefined) return null;
  const ninth = ninthOf(chord) ?? (tensions ? 14 : undefined);
  // The 13th takes the fifth's place wherever the chord has one: that is what
  // a pianist plays on a 13 chord, and the fifth is the first note to go.
  const fifth = toneAt(chord, (i) => i === 20 || i === 21) ?? fifthOf(chord);
  const order = form === 'A' ? [third, fifth, seventh, ninth] : [seventh, ninth, third, fifth];
  const intervals = order.filter((i): i is number => i !== undefined);

  // Whatever the shape leaves out, it cannot leave out what the chord is named
  // for. A missing essential tone is added on top, and if it still will not
  // fit, there is no honest rootless voicing of this chord.
  const essential = chord.quality.essential ?? [];
  for (const i of essential) {
    if (intervals.length >= 5) break;
    if (!intervals.some((have) => mod(have, 12) === mod(i, 12))) intervals.push(i);
  }
  if (!essential.every((i) => intervals.some((have) => mod(have, 12) === mod(i, 12)))) return null;
  return intervals.map((i) => mod(chord.rootPc + i, 12));
}

/**
 * Fourths stacked through the chord's own tones.
 *
 * Three perfect fourths and a major third on top is the "So What" shape, and
 * it is the target: where the harmony has no note a fourth up, the step gives
 * way to an augmented fourth or a third rather than leaving the chord. Every
 * note still belongs to the chord, so this is an open way of playing the
 * harmony rather than a different harmony.
 */
const QUARTAL_STEPS = [5, 5, 5, 4];
/** What may stand in for each step, in order of preference. */
const QUARTAL_ALTERNATIVES: Record<number, number[]> = { 5: [5, 6, 4], 4: [4, 5, 3] };

function quartalShapes(chord: Chord, size: number, tensions: boolean): number[][] {
  const set = availablePcs(chord, tensions);
  const out: Array<{ shape: number[]; fourths: number }> = [];
  for (const start of set) {
    const notes = [start];
    let fourths = 0;
    while (notes.length < size) {
      const want = QUARTAL_STEPS[(notes.length - 1) % QUARTAL_STEPS.length];
      const step = QUARTAL_ALTERNATIVES[want].find((n) => {
        const pc = mod(notes[notes.length - 1] + n, 12);
        return set.has(pc) && !notes.includes(pc);
      });
      if (step === undefined) break;
      if (step === 5) fourths += 1;
      notes.push(mod(notes[notes.length - 1] + step, 12));
    }
    if (notes.length >= 4) out.push({ shape: notes, fourths });
  }
  // Closest to the target pattern first, then the fullest voicing. Matching
  // the pattern beats simply having more fourths: four stacked fourths is a
  // quartal voicing too, but the third on top is what makes this one sound
  // like the record everybody learned it from.
  const match = (shape: readonly number[]) => {
    let hits = 0;
    for (let i = 1; i < shape.length; i++) {
      if (mod(shape[i] - shape[i - 1], 12) === QUARTAL_STEPS[(i - 1) % QUARTAL_STEPS.length]) {
        hits += 1;
      }
    }
    return hits;
  };
  return out
    .sort((a, b) => match(b.shape) - match(a.shape) ||
      b.shape.length - a.shape.length ||
      b.fourths - a.fourths)
    .map((o) => o.shape);
}

const TRIADS: Array<{ shape: number[]; major: boolean }> = [
  { shape: [0, 4, 7], major: true },
  { shape: [0, 3, 7], major: false },
];

/**
 * Guide tones underneath, a plain triad on top.
 *
 * The left hand states what the chord is — its 3rd and 7th — and the right
 * hand plays an ordinary major or minor triad built on one of its tensions.
 * It is how an altered dominant is usually voiced, and it is why one sounds
 * so much simpler to play than to read.
 */
function upperStructureShapes(chord: Chord, tensions: boolean): RankedShape[] {
  const third = thirdOf(chord);
  const seventh = seventhOf(chord);
  if (third === undefined || seventh === undefined) return [];
  const set = availablePcs(chord, tensions);
  const guide = [mod(chord.rootPc + third, 12), mod(chord.rootPc + seventh, 12)];
  // The triad is built on a tension, never on the root, 3rd, 5th or 7th: an
  // E♭ triad over a G altered dominant is the one every player meets first,
  // while a triad rooted on a chord tone is just the chord again. An altered
  // chord spells its tensions as intervals of a 9th or more, and those are
  // precisely the notes worth building on.
  const structural = new Set(
    chord.quality.intervals.filter((i) => i < 13).map((i) => mod(chord.rootPc + i, 12)),
  );
  const out: Array<{ shape: number[]; rank: number }> = [];
  const PREFERRED = [2, 8, 6, 1, 3, 9, 10, 4, 5, 11];
  for (const offset of PREFERRED) {
    const root = mod(chord.rootPc + offset, 12);
    if (structural.has(root)) continue;
    for (const triad of TRIADS) {
      const pcs = triad.shape.map((i) => mod(root + i, 12));
      if (!pcs.every((pc) => set.has(pc))) continue;
      const above = pcs.filter((pc) => !guide.includes(pc));
      // A triad that overlaps a guide tone arrives as two notes, and two notes
      // are not a triad. Those chords have no upper structure, and saying so
      // is better than playing something else under the name.
      if (above.length < 3) continue;
      const rank = PREFERRED.indexOf(offset) * 3 + (triad.major ? 0 : 1);
      // Every inversion of the triad, because the right hand plays whichever
      // one sits closest above the left — stacking it in root position would
      // throw the top note an octave higher than anyone would reach for.
      for (let r = 0; r < above.length; r++) {
        out.push({ shape: [...guide, ...above.slice(r), ...above.slice(0, r)], rank });
      }
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

/**
 * Every way of stacking these tones upward from a bottom note.
 *
 * The core goes up in order from the bottom note, which is what makes an
 * inversion an inversion. Each extension then has two places it can go:
 * on top of the whole stack, which is where a 9th usually sits, or just
 * above the tone it extends — a 9th over the root, an 11th over the
 * third, a 13th over the fifth, wherever that tone ended up in this
 * inversion.
 *
 * Both, because neither alone is right. Every extension used to be forced
 * above the stack *and* at least eleven semitones above the bottom note,
 * which threw an F∆7's 9th alone up at G5 and left most inversions out of
 * the register entirely — so root position was the only thing that fitted
 * and the voice-led mode stopped leading. Offering only the other place
 * trades that for clusters: a Dm9 with its 9th over the root is D E F A C,
 * and the D F A C E it replaced is the voicing anyone would play.
 */
function stacks(tones: Tone[], bottom: Midi, hi: Midi, inside: boolean): Midi[][] {
  const core = tones.filter((t) => !t.upper);
  const upper = tones.filter((t) => t.upper);
  const base: Midi[] = [];
  const placed: Array<{ interval: number; note: Midi }> = [];
  let cursor = bottom;
  for (let i = 0; i < core.length; i++) {
    const note = i === 0 ? bottom : pcAtOrAbove(core[i].pc, cursor + 1);
    base.push(note);
    placed.push({ interval: core[i].interval, note });
    cursor = note;
  }
  // The tone each extension sits over, where the chord holds it: a
  // rootless voicing has no root for its 9th to sit above.
  const parents = upper.map((t) => placed
    .filter((p) => p.interval <= t.interval - 12)
    .sort((a, b) => b.interval - a.interval)[0]?.note);

  let out: Midi[][] = [base];
  upper.forEach((t, i) => {
    const next: Midi[][] = [];
    for (const notes of out) {
      const top = notes[notes.length - 1];
      const floors = new Set([top, ...(inside && parents[i] !== undefined ? [parents[i]] : [])]);
      for (const floor of floors) {
        next.push([...notes, pcAtOrAbove(t.pc, floor + 1)].sort((a, b) => a - b));
      }
    }
    out = next;
  });
  return out.filter((notes) => notes[notes.length - 1] <= hi);
}

function voiceLeadingCost(notes: readonly Midi[], prev: readonly Midi[]): number {
  if (!prev.length) return 0;
  let cost = 0;
  for (const n of notes) {
    let best = Infinity;
    for (const p of prev) best = Math.min(best, Math.abs(n - p));
    cost += best;
  }
  const centroid = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  cost += Math.abs(centroid(notes) - centroid(prev)) * 0.8;
  return cost / notes.length;
}

function spacingPenalty(notes: readonly Midi[]): number {
  let penalty = 0;
  for (let i = 1; i < notes.length; i++) {
    const gap = notes[i] - notes[i - 1];
    // Half steps are a colour up top and mud down low.
    if (gap <= 2 && notes[i - 1] < 64) penalty += (3 - gap) * 4;
    // A gap bigger than an octave inside the stack sounds like two chords.
    if (gap > 12) penalty += (gap - 12) * 1.5;
  }
  const span = notes[notes.length - 1] - notes[0];
  if (span > 21) penalty += (span - 21) * 1.2;
  if (span < 7 && notes.length > 2) penalty += (7 - span) * 1.5;
  // Thirds below this point turn to mud on any instrument.
  if (notes[0] < 52) penalty += (52 - notes[0]) * 2;
  return penalty;
}

/**
 * Whether these notes still say which chord this is.
 *
 * The basic chord's own tones — its third or sus, its altered fifth, its
 * seventh or sixth. Not the extensions: a 13th chord is a dominant 7th
 * played with a 9 and a 13, and a voicing that leaves those to the soloist
 * is still that chord.
 */
function statesItself(chord: Chord, notes: readonly number[]): boolean {
  const basic = basicChord(chord).quality;
  const essential = basic.essential ?? basic.intervals.filter((i) => i !== 0 && i !== 7);
  const sounding = new Set(notes.map((m) => mod(m, 12)));
  return essential.every((i) => sounding.has(mod(chord.rootPc + i, 12)));
}

export function voiceChord(chord: Chord, options: VoicingOptions = {}): Voicing {
  const opts: VoicingOptions = options.rootPosition
    ? { ...options, bottomPc: chord.rootPc }
    : options;
  const style = opts.style ?? 'close';
  const lo = opts.lo ?? REGISTER.voicing.lo;
  const hi = opts.hi ?? REGISTER.voicing.hi;
  const maxNotes = opts.maxNotes ?? 5;
  const tones = selectTones(chord, style, maxNotes, opts.tensions ?? false, opts.bottomPc);
  const core = tones.filter((t) => !t.upper);

  // Three styles are fixed shapes rather than a stack to be searched: the
  // order of the notes is what makes them that voicing, so they are built as
  // ordered pitch classes and only their octave is chosen.
  const form = opts.rootlessForm ?? 'A';
  // A fixed shape can come out without a note the chord needs to be that
  // chord: an upper structure over a ø7 that left out the ♭5 is a m7, and
  // the symbol says otherwise. Those candidates are dropped before the
  // fitting rather than after, so the shapes that do state the chord still
  // get their turn.
  //
  // Not quartal, which is ambiguous on purpose — a stack of fourths
  // refuses to commit to major or minor, which is what the cheat sheet
  // teaches about it and the whole character of the "So What" voicing,
  // five notes over a D with no third anywhere in them.
  const shapes = shapesFor(chord, style, form, maxNotes, opts.tensions ?? false)
    .filter((candidate) => style === 'quartal' || statesItself(chord, candidate.shape));
  if (shapes.length) {
    const fitted = fitShapes(shapes, lo, hi, opts.prev ?? []);
    if (fitted) return withBass(fitted, style, chord, opts, style === 'rootless' ? form : undefined);
  }

  // Candidate bottom notes: each core tone as the lowest voice (i.e. each
  // inversion), in each octave that fits the register.
  const rotations = style === 'close' || opts.bottomPc !== undefined ? 1 : core.length;
  // Which core tone was pinned, so the stack can be rotated to start there.
  // Lifting it to the front and leaving the rest where they were is not an
  // inversion — it is the same stack with one note dropped an octave, and
  // an F6 pinned on its 3rd came out A F C D, seventeen semitones wide
  // under a label reading "Close".
  const pinned = opts.bottomPc === undefined ? undefined : mod(opts.bottomPc, 12);
  const pinnedAt = pinned === undefined ? -1 : core.findIndex((t) => t.pc === pinned);
  const build = (ceiling: Midi): Midi[][] => {
    const out: Midi[][] = [];
    for (let r = 0; r < Math.max(1, rotations); r++) {
      const from = pinnedAt >= 0 ? pinnedAt : r;
      const rotated = [...core.slice(from), ...core.slice(0, from)];
      const bottomPc = pinned ?? rotated[0]?.pc;
      if (bottomPc === undefined) continue;
      const ordered = [
        ...rotated.filter((t) => t.pc === bottomPc).slice(0, 1),
        ...rotated.filter((t) => t.pc !== bottomPc),
        ...tones.filter((t) => t.upper),
      ];
      for (let bottom = pcAtOrAbove(bottomPc, lo); bottom <= lo + 12; bottom += 12) {
        // The second placement only where the stack is free to invert.
        // A close voicing is pinned to its root and a drop 2 is a close
        // voicing with one voice moved, so neither has an inversion for
        // the colour to sit inside; the voice-led style is the one that
        // does, and the one this is for.
        out.push(...stacks(ordered, bottom, ceiling, style === 'spread'));
      }
    }
    return out;
  };

  let candidates = build(hi);
  if (!candidates.length && opts.bottomPc !== undefined) {
    // The caller named the lowest voice, so it cannot be the thing that gives
    // way. A thirteenth chord stacked from its root spans more than two
    // octaves, and when the root sits high in the register it simply needs
    // more room than the voicing register allows. Lend it the top of the
    // singing range rather than fold the tones to wherever they land, which
    // silently drops the bottom note and with it the inversion that was asked
    // for.
    candidates = build(Math.min(hi + 12, REGISTER.melody.hi));
  }
  if (!candidates.length) {
    const fallback = tones.map((t) => foldInto(t.pc + 60, lo, hi)).sort((a, b) => a - b);
    candidates.push(Array.from(new Set(fallback)));
  }

  let best = candidates[0];
  let bestScore = Infinity;
  for (const notes of candidates) {
    const score = spacingPenalty(notes) + voiceLeadingCost(notes, opts.prev ?? []) * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = notes;
    }
  }

  if (style === 'drop2' && best.length >= 3) {
    // Dropping the second voice from the top is the whole point of drop 2, but
    // it must not drop into the bass register: a note down there is heard as
    // the bass, not as part of the voicing. Prefer a candidate high enough that
    // the drop still clears the floor; if none does, leave the chord undropped
    // rather than put the voicing where the bass player is.
    const floor = opts.lo !== undefined ? Math.min(opts.lo, VOICING_FLOOR) : VOICING_FLOOR;
    const drop = (notes: readonly Midi[]) => {
      const out = [...notes];
      out[out.length - 2] -= 12;
      return out.sort((a, b) => a - b);
    };
    const usable = candidates.map(drop).filter((n) => n[0] >= floor);
    if (usable.length) {
      best = usable.reduce(
        (a, b) => (spacingPenalty(b) + voiceLeadingCost(b, opts.prev ?? []) * 2.5
          < spacingPenalty(a) + voiceLeadingCost(a, opts.prev ?? []) * 2.5 ? b : a),
        usable[0],
      );
    } else if (drop(best)[0] >= floor) {
      best = drop(best);
    }
  }

  return withBass(best, style, chord, opts);
}

/**
 * Attaches the bass note, if one was asked for.
 *
 * An inversion is only an inversion if the bass agrees with the stack, so the
 * bass follows `bassPc` when one is given rather than always the root.
 */
function withBass(
  notes: Midi[],
  style: VoicingStyle,
  chord: Chord,
  opts: VoicingOptions,
  form?: RootlessForm,
): Voicing {
  const bassPitch = mod(opts.bassPc ?? chord.rootPc, 12);
  const bass = opts.bass
    ? foldInto(bassPitch + 48, REGISTER.bass.lo, Math.min(REGISTER.bass.hi, notes[0] - 7))
    : undefined;
  return { notes, bass, all: bass === undefined ? notes : [bass, ...notes], style, form };
}

/** A shape and how much the engine would rather use it than a later one. */
interface RankedShape {
  shape: number[];
  rank: number;
}

/** Ordered pitch classes for the styles whose shape is the point. */
function shapesFor(
  chord: Chord,
  style: VoicingStyle,
  form: RootlessForm,
  maxNotes: number,
  tensions: boolean,
): RankedShape[] {
  const ranked = (shapes: number[][], from = 0): RankedShape[] =>
    shapes.map((shape, i) => ({ shape, rank: from + i }));

  if (style === 'rootless') {
    const shape = rootlessShape(chord, form, tensions);
    return shape ? ranked([shape]) : [];
  }
  if (style === 'quartal') {
    return ranked(quartalShapes(chord, Math.min(maxNotes, 5), tensions));
  }
  if (style === 'upperStructure') {
    const shapes = upperStructureShapes(chord, tensions);
    // Not every chord has tensions to build a triad on, and not every triad
    // fits above its guide tones in one hand's worth of register. A pianist
    // reaches for an upper structure on the dominant and comps rootless
    // either side of it, so that is the last resort rather than the generic
    // stack, which would put the root back in the chord.
    const rootless = rootlessShape(chord, form, tensions);
    return [...shapes, ...(rootless ? [{ shape: rootless, rank: 99 }] : [])];
  }
  return [];
}

/**
 * Places a shape in the register without reordering it.
 *
 * Each note goes above the one before, so the shape survives; only the octave
 * it starts in is open, and that is chosen for spacing and voice leading.
 */
function fitShapes(
  shapes: readonly RankedShape[],
  lo: Midi,
  hi: Midi,
  prev: readonly Midi[],
): Midi[] | null {
  let best: Midi[] | null = null;
  let bestScore = Infinity;
  shapes.forEach(({ shape, rank }) => {
    for (let bottom = pcAtOrAbove(shape[0], lo); bottom <= lo + 12; bottom += 12) {
      const notes: Midi[] = [bottom];
      for (const pc of shape.slice(1)) notes.push(pcAtOrAbove(pc, notes[notes.length - 1] + 1));
      if (notes[notes.length - 1] > hi) continue;
      // The shapes arrive in preference order, and that order is musical: a
      // later one has to be clearly better placed to displace an earlier one.
      const score = spacingPenalty(notes) + voiceLeadingCost(notes, prev) * 2.5 + rank * 3;
      if (score < bestScore) {
        bestScore = score;
        best = notes;
      }
    }
  });
  return best;
}

/** Voices a sequence, threading each chord's voice leading from the last. */
export function voiceProgression(
  chords: readonly Chord[],
  opts: VoicingOptions = {},
): Voicing[] {
  const out: Voicing[] = [];
  let prev = opts.prev;
  let form: RootlessForm = opts.rootlessForm ?? 'A';
  for (const chord of chords) {
    const v = voiceChord(chord, { ...opts, prev, rootlessForm: form });
    out.push(v);
    prev = v.notes;
    // The two rootless shapes alternate down a chain of fourths, which is why
    // a ii–V–I can be played with the hand barely moving.
    if (opts.rootlessForm === undefined) form = form === 'A' ? 'B' : 'A';
  }
  return out;
}

/**
 * Whether the voicing leaves the root for something else to state.
 *
 * The test is the bottom of the right hand, not whether the root appears
 * anywhere: a stack whose lowest note is the 3rd sounds like a chord rooted
 * on that 3rd until something underneath says otherwise. A rootless Dm7 is
 * F A C E — an F major triad with a 9th on it — and nothing in those four
 * notes argues for D.
 */
export const isRootFree = (chord: Chord, voicing: Voicing): boolean =>
  mod(voicing.notes[0], 12) !== mod(chord.rootPc, 12);

/**
 * Which chord tone is sounding lowest: 0 the root, 1 the third, 2 the fifth,
 * 3 the seventh. -1 when the lowest note is not a chord tone at all.
 */
export function inversionIndex(chord: Chord, voicing: Voicing): number {
  const bassPc = mod(voicing.all[0], 12);
  return chord.quality.intervals.findIndex((i) => mod(chord.rootPc + i, 12) === bassPc);
}

/** Ascending arpeggio of the chord, for the "what you heard" replay. */
export function arpeggiate(chord: Chord, bottom = 55, hi = 86): Midi[] {
  const notes: Midi[] = [];
  let cursor = bottom - 1;
  for (const i of chord.quality.intervals) {
    const note = pcAtOrAbove(mod(chord.rootPc + i, 12), cursor + 1);
    if (note > hi) break;
    notes.push(note);
    cursor = note;
  }
  return notes;
}
