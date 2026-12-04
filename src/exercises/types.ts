import type { Rng } from '../lib/rng';
import type { Performer } from '../audio/performer';
import type { PracticeSettings } from '../session/settings';
import type { VoicingStyle } from '../music/voicing';
import type { ArrowKind, ChordNote } from '../music/progressions';
import type { SongRef } from '../music/repertoire';

export interface AnswerOption {
  id: string;
  label: string;
  /** Secondary line, e.g. the full name under a symbol. */
  sub?: string;
  /** Optional heading the option sits under. */
  group?: string;
}

export interface AnswerField {
  key: string;
  label: string;
  options: AnswerOption[];
  /** `pitch` renders the chromatic 12-button layout. */
  variant?: 'grid' | 'pitch';
  /** Preferred column count for the grid at phone width. */
  columns?: number;
}

export interface Hint {
  label: string;
  description: string;
  /** Schedules the hint audio; returns its length in seconds. */
  play(perf: Performer): number;
}

/**
 * What one chord actually sounded, with the bass kept apart from the stack.
 *
 * The two are different things and listing them together said they were not:
 * the names came from everything that sounded and the degrees from the right
 * hand alone, so with a bass underneath there was one more name than degree
 * and the reader had to work out which name had no degree. Naming the bass
 * separately also happens to be the truth about the music — it is the voice
 * that states the root, and what the hand plays above it is the voicing.
 */
export interface SoundedChord {
  /** The bass note, where one sounded. */
  bass?: string;
  /** The right-hand notes, lowest first. */
  notes: string[];
  /** One degree per right-hand note, in the same order. */
  degrees: string[];
  /**
   * Which of those were added above the chord, by index.
   *
   * So a reveal can mark the colour out from the chord it sits on. The
   * degrees alone cannot say: a 13 is colour over a dominant and a member
   * of the chord written 13, and only the question knows which it meant.
   */
  added?: number[];
}

/** One chord of a progression, as the reveal lists it. */
export interface RevealRow {
  /** "A♭" where a new key centre starts here; the numerals below count from it. */
  key?: string;
  /** Bracketed with the row below as a ii–V pair. */
  pair?: boolean;
  /** Resolves into the row below, down a fifth or down a half step. */
  arrow?: ArrowKind;
  /** A word worth saying about this chord: "passing", "backdoor". */
  note?: ChordNote;
  /**
   * What the voicing sounded above the basic chord — "9, ♯11".
   *
   * The numeral names the function and the symbol names the chord; this is
   * where the colour went when the numerals stopped carrying it.
   */
  tag?: string;
  /**
   * The roman numeral, carrying the quality that played — and the bass, where
   * the bass is not on the root: I/3 says the third is underneath.
   */
  roman: string;
  symbol: string;
  /**
   * What the hands have at the bottom, where that is not the root.
   *
   * Per chord rather than once for the whole progression, because each chord
   * has its own bottom note: a set of changes voiced to move as little as
   * possible puts a different tone underneath almost every bar.
   */
  bottom?: string;
  /**
   * Which chord tone the bass has, where it is not the root — "3rd".
   *
   * On the row rather than in the numeral. A numeral's slash means "of":
   * V7/IV is the five of the four, and writing I/3 for a first inversion
   * put a second meaning on the same mark. The chord symbol carries the
   * bass the way a chart does, as C/E.
   */
  bass?: string;
  /** True for the chord a "name this one" question asked about. */
  target?: boolean;
  played: SoundedChord;
}

export interface Reveal {
  heading: string;
  detail: string;
  /** Extra line, e.g. the notes that sounded. */
  notes?: string;
  /**
   * A short note on what the voicing added — "played with 9".
   *
   * Only where something sounded that the chord symbol does not name, so its
   * absence means the chord was played as written rather than meaning nobody
   * checked.
   */
  tag?: string;
  /** The single chord this question played, for the chord and voicing types. */
  played?: SoundedChord;
  /** One row per chord, for the progression types. Tap a row to open it. */
  rows?: RevealRow[];
  /**
   * Tunes this progression can be heard in, each a search away.
   *
   * A miss is the moment a learner most wants to hear the real thing, and
   * everything the app plays is its own synth. Carried on the reveal rather
   * than looked up by the screen so that an exercise decides whether its
   * question was about the progression at all.
   */
  heardIn?: readonly SongRef[];
}

export interface Question {
  id: string;
  type: string;
  /** Concepts this question exercises — the key the learning model tracks on. */
  conceptIds: string[];
  difficulty: number;
  /** Key centre, where the question has one. Recorded against each attempt. */
  keyPc: number | null;
  prompt: { title: string; sub?: string };
  fields: AnswerField[];
  correct: Record<string, string>;
  /** Schedules the question audio; returns its length in seconds. */
  play(perf: Performer): number;
  hint?: Hint;
  reveal: Reveal;
  /** A slower, plainer rendering offered after the answer. */
  playReveal?(perf: Performer): number;
  /**
   * The same material as basic chords: close, nothing added, over a root bass.
   *
   * The thing a learner wants after getting a rootless drop-2 voicing wrong is
   * not the same voicing again but the chord underneath it, and that is a
   * different rendering rather than a slower one.
   */
  playPlain?(perf: Performer): number;
  /**
   * The answer the learner gave, sounded, and then the right one.
   *
   * Only where hearing the wrong answer teaches something the reveal cannot
   * say — a tonic that is not the tonic argues with every chord over it, and
   * that is the lesson. Given the answers rather than closing over them,
   * because the question is built before anyone has answered it.
   */
  playChoice?: {
    /** What the button says, since only the question knows what it will hear. */
    label: string;
    play(perf: Performer, answers: FieldAnswers): number;
  };
  /**
   * What to listen for, shown beside the question and not only after it.
   *
   * A hint costs the learner a mark and tells them about this question; a tip
   * costs nothing and tells them about the skill. The exercises where people
   * get stuck for want of a method rather than for want of practice are the
   * ones that carry them.
   */
  tips?: readonly string[];
  /**
   * How the chords were voiced, when that was a choice the question made.
   *
   * Recorded against the attempt: hearing a ii–V–I in close position and
   * missing it rootless is a gap the model can only see if it is told which
   * one was played.
   */
  voicing?: VoicingStyle;
  /** Planning estimate: audio plus thinking time. */
  estimatedSeconds: number;
}

export interface GenContext {
  rng: Rng;
  /** 1–5. */
  difficulty: number;
  settings: PracticeSettings;
  /** Concept ids the adaptive selector wants covered, most wanted first. */
  targetConcepts: readonly string[];
  /**
   * Voicing styles the model would like more of, weakest first.
   *
   * A hint rather than an instruction: the level still decides what is on
   * offer, and this only tilts the choice among them.
   */
  voicingFocus?: readonly VoicingStyle[];
}

export interface ExerciseType {
  id: string;
  name: string;
  /** Short label for chips and summaries. */
  short: string;
  description: string;
  /** Typical seconds per question, before per-question adjustment. */
  baseSeconds: number;
  /** Concept ids this type can exercise under the given settings. */
  pool(settings: PracticeSettings): string[];
  /** Null when the settings leave this type with nothing to ask. */
  generate(ctx: GenContext): Question | null;
}

export type FieldAnswers = Record<string, string>;

export function isCorrect(question: Question, answers: FieldAnswers): boolean {
  return Object.entries(question.correct).every(([k, v]) => answers[k] === v);
}

export function fieldResults(question: Question, answers: FieldAnswers): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(question.correct)) out[k] = answers[k] === v;
  return out;
}
