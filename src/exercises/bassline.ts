import type { AnswerField, ExerciseType, Question } from './types';
import { chooseKey, chooseTarget, questionId, tempoFor } from './support';
import { buildChanges, enabledProgressions, keyTonality } from './changes';
import { CANDIDATE_VOICE } from './tonic';
import { revealRows } from './rows';
import { degreeConceptId } from '../music/catalog';
import { DEGREE_NAMES, DEGREE_TIER, degreeNoteName } from '../music/scales';
import { heardIn } from '../music/repertoire';
import { realiseProgression, type ProgressionDef } from '../music/progressions';
import { keyName } from '../music/pitch';
import type { Performer } from '../audio/performer';
import type { PracticeSettings } from '../session/settings';
import { clamp, mod, uniq } from '../lib/util';

/**
 * Where the bass went, named in numbers.
 *
 * The one thing a player needs on a bandstand that nothing here taught. The
 * progression exercises ask which progression it was, which is a question
 * about a label: you can answer it off one signature chord without ever
 * following the line, and a learner who does that has no way to play along
 * with a tune nobody named. Root motion is the thing itself, and it is also
 * what transfers — "up a fourth, down a fifth" is the same shape in every
 * key and under every arrangement of it.
 *
 * Same answer vocabulary as the scale-degree exercise, and deliberately so.
 * That one teaches naming a note against a key standing still; this one asks
 * for it four times over moving chords, which is the same skill with the
 * ground shifting underneath. Shared concepts, so work on either counts.
 *
 * Three or four chords, never more. A longer line is a question about form
 * as much as about the bass, and asking it as twelve buttons a chord makes
 * answering an act of endurance.
 */

/** What is on offer at each level, and how chromatic a line may be. */
const CURVE: readonly (readonly number[])[] = [
  [0, 5, 7],
  [0, 2, 4, 5, 7, 9, 11],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
];

/**
 * How many chords the line may run to.
 *
 * Level 3 is where the notes between the scale arrive — a backdoor's ♭7, a
 * tritone sub's ♭2 — and meeting them for the first time over three chords
 * is enough. Above that the line gets no longer; it gets harder to hear,
 * because the comping loses its roots and the bass starts walking.
 */
const LENGTH = [4, 4, 3, 4, 4];

/** The octave the anchor note is sounded in, matching the degree exercise. */
const ANCHOR = 69;

const ORDINALS = ['First', 'Second', 'Third', 'Fourth'];

/** The degrees the bass lands on, in order, as the question will ask for them. */
export function rootDegrees(def: ProgressionDef, tonic: number): number[] {
  return realiseProgression(def, tonic).map((r) => mod(r.chord.rootPc - tonic, 12));
}

/**
 * The progressions this level can ask about.
 *
 * A line whose root never moves is not a question about root motion: the
 * line cliché holds one bass note for four bars and moves an inner voice,
 * which is worth hearing and worth naming — as a progression, which is the
 * other exercise's job.
 */
function poolFor(settings: PracticeSettings, level: number): ProgressionDef[] {
  const offered = CURVE[level - 1];
  const length = LENGTH[level - 1];
  return enabledProgressions(settings).filter((def) => {
    if (def.chords.length > length) return false;
    const degrees = rootDegrees(def, 0);
    if (uniq(degrees).length < 2) return false;
    return degrees.every((d) => offered.includes(d));
  });
}

/** The hardest note in a line, which is what makes the line hard. */
const peak = (def: ProgressionDef): number =>
  rootDegrees(def, 0).reduce((worst, d) => ((DEGREE_TIER[d] ?? 3) > (DEGREE_TIER[worst] ?? 3)
    ? d : worst), 0);

export const bassLineExercise: ExerciseType = {
  id: 'bass-degree',
  name: 'Bass lines',
  short: 'Bass line',
  description: 'Changes play. Follow the bass and name each root by degree.',
  baseSeconds: 34,
  // Only the degrees a bass line in this library actually lands on. The
  // scale-degree exercise can ask for any of the twelve; a root motion to
  // the ♯4 needs a progression that makes one, and the library has none
  // short enough. Claiming otherwise would have the model wait for a
  // question that never comes.
  pool: (settings) => uniq(
    [1, 2, 3, 4, 5]
      .flatMap((level) => poolFor(settings, level))
      .flatMap((def) => rootDegrees(def, 0)),
  ).sort((a, b) => a - b).map(degreeConceptId),
  generate(ctx): Question | null {
    const level = clamp(Math.round(ctx.difficulty), 1, 5);
    const offered = CURVE[level - 1];
    const pool = poolFor(ctx.settings, level);
    if (!pool.length) return null;

    // Which degree a line counts as, for the wish list. A line is several
    // degrees at once and every one of them is answered, so when the model
    // asks for a degree the line lands on, this is a line that asks it.
    //
    // The hardest degree only where none of them is wanted. Standing every
    // line on its peak is what the first version did, and it left the
    // tonic and the fifth unreachable: they are what lines are built from,
    // so no line is ever hard on account of them, and asking for either
    // changed the questions not at all. The tier still comes from the peak
    // either way, because what makes a line hard is its hardest step
    // however the line came to be chosen.
    const stands = (p: ProgressionDef): number => uniq(rootDegrees(p, 0))
      .find((d) => ctx.targetConcepts.includes(degreeConceptId(d))) ?? peak(p);
    // The same chooser the rest of the app uses, which spends three draws
    // in ten ignoring the wish list — without that, a line is least likely
    // to come round just after it was heard, which is the one thing a
    // learner could play.
    const def = chooseTarget(ctx, pool, (p) => degreeConceptId(stands(p)),
      (p) => DEGREE_TIER[peak(p)] ?? 3);
    if (!def) return null;
    const tonic = chooseKey(ctx);
    const changes = buildChanges(ctx, def, tonic);
    const degrees = rootDegrees(def, tonic);

    const play = (perf: Performer): number => {
      const origin = perf.origin();
      // Home first, and only home. The key has to come from somewhere, and
      // a cadence in front of the changes would be two progressions in a
      // row with only a gap to say which one the question is about.
      perf.note(ANCHOR + mod(tonic - ANCHOR, 12), origin, 1.3, 0.6,
        { instrument: CANDIDATE_VOICE });
      return 1.9 + changes.play(perf, origin + 1.9);
    };

    const options = offered.map((d) => ({ id: String(d), label: DEGREE_NAMES[d] }));
    const fields: AnswerField[] = degrees.map((_, i) => ({
      key: `b${i}`,
      label: `${ORDINALS[i]} chord`,
      columns: offered.length > 4 ? 4 : 3,
      options,
    }));

    const spoken = ctx.settings.accidental;
    return {
      id: questionId('bass-degree'),
      type: 'bass-degree',
      conceptIds: uniq(degrees).map(degreeConceptId),
      difficulty: ctx.difficulty,
      keyPc: tonic,
      prompt: {
        title: 'Where does the bass go?',
        sub: `Home sounds first, then ${degrees.length} chords. Name the root of each.`,
      },
      fields,
      correct: Object.fromEntries(degrees.map((d, i) => [`b${i}`, String(d)])),
      play,
      playReveal: (perf) => changes.playPlain(perf),
      hint: {
        label: 'Tonic',
        description: 'Sounds home again, so you have something to count from.',
        play: (perf) => {
          perf.note(ANCHOR + mod(tonic - ANCHOR, 12), perf.origin(), 1.4, 0.6,
            { instrument: CANDIDATE_VOICE });
          return 1.6;
        },
      },
      tips: BASS_TIPS,
      reveal: {
        // Arrows, not a list: the answer is a line going somewhere.
        heading: degrees.map((d) => DEGREE_NAMES[d]).join(' → '),
        detail: `${keyName(tonic, keyTonality(def))} ${keyTonality(def)}  ·  ${def.name}`,
        // The same line twice: as notes, for taking to an instrument, and as
        // motion, which is the part that carries to the next key.
        notes: [degrees.map((d) => degreeNoteName(tonic, d, spoken)).join(' → '),
          changes.motion].filter(Boolean).join('  ·  '),
        rows: revealRows(changes.realised, changes.voicings, changes.bass, ctx.settings),
        heardIn: heardIn(def.id),
      },
      estimatedSeconds: Math.round(changes.seconds(tempoFor(ctx, 118))) + degrees.length * 5,
    };
  },
};

/**
 * How to follow a line rather than wait to recognise one.
 *
 * Every one of these turns the question into a smaller one already answered:
 * where the bass went from the last chord, rather than which of twelve notes
 * this is in the abstract.
 */
const BASS_TIPS: readonly string[] = [
  'Hold home in your head through the whole thing. Every answer is measured from it.',
  'Take it one move at a time: up a fourth, down a step. The numbers follow.',
  'Most lines end on 1, and most 5s want to go there. Work back from the end.',
  'A bass that walks plays three notes getting somewhere. The one on the chord is the answer.',
];
