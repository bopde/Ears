import type { AnswerField, ExerciseType, Question } from './types';
import { allowedKeys, chooseTarget, questionId } from './support';
import {
  CANDIDATE_VOICE, compOverDrone, compingVoice, plainCadence, type Changes,
} from './tonic';
import { degreeConceptId } from '../music/catalog';
import { DEGREE_NAMES, DEGREE_TIER, degreeNoteName } from '../music/scales';
import { keyName } from '../music/pitch';
import { realiseProgression } from '../music/progressions';
import { voiceProgression } from '../music/voicing';
import { Performer } from '../audio/performer';
import { clamp, mod } from '../lib/util';

/**
 * One note, heard against a key, named by where it sits in that key.
 *
 * The skill underneath most of what a player does by ear: finding the key,
 * following a bass line, picking a melody off a record. The key-centre
 * exercise assumes you have it — it asks you to find the one note in twelve
 * that rests, which is this question asked the hard way round — and until
 * now nothing in the app taught it.
 *
 * Nothing in the question names a pitch, and there is no reference note: the
 * cadence hands you the key and the answer is a number. That is the whole
 * point. Naming an absolute pitch is a separate skill, and mixing the two is
 * what made finding a key centre so steep. The reveal names the notes
 * afterwards, where knowing them costs nothing and saves work next time.
 */

/** What is on offer at each level: the tonic triad, the scale, then everything. */
const CURVE: readonly (readonly number[])[] = [
  [0, 4, 7],
  [0, 2, 4, 5, 7, 9, 11],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
];

/** How many notes are held at once: one, until naming one is easy. */
const COUNT = [1, 1, 1, 2, 3];

/** The octave the notes are folded into, so the question is the same in every key. */
const NOTE_LO = 69;

const place = (pc: number): number => NOTE_LO + mod(pc - NOTE_LO, 12);

const ORDINALS = ['First', 'Second', 'Third'];

export const degreeExercise: ExerciseType = {
  id: 'degree',
  name: 'Scale degrees',
  short: 'Degrees',
  description: 'A cadence sets the key. Name where each note sits in it.',
  baseSeconds: 18,
  pool: () => CURVE[CURVE.length - 1].map(degreeConceptId),
  generate(ctx): Question | null {
    const level = clamp(Math.round(ctx.difficulty), 1, 5);
    const available = CURVE[level - 1];
    const count = COUNT[level - 1];
    const tonic = ctx.rng.pick(allowedKeys(ctx));

    // Each note drawn on its own, and only the first leaning on the wish
    // list. Drawing all of them from it would make a question about whatever
    // the model is worried about rather than about the key, and two notes a
    // learner is weak at in a row is a harder question than the level means.
    //
    // No degree twice in one question. A repeat is a real thing to hear, but
    // as a question it is one answer dressed as two, and the reveal reading
    // "1 = B  ·  1 = B" says so.
    const degrees: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const left = available.filter((d) => !degrees.includes(d));
      const pool = left.length ? left : available;
      const drawn = i === 0
        ? chooseTarget(ctx, pool, degreeConceptId, (d) => DEGREE_TIER[d] ?? 3)
        : ctx.rng.pick(pool);
      degrees.push(drawn ?? ctx.rng.pick(pool));
    }

    const def = plainCadence((items) => ctx.rng.pick(items));
    const realised = realiseProgression(def, tonic);
    const voicings = voiceProgression(realised.map((r) => r.chord), {
      style: 'spread',
      maxNotes: 4,
    });
    const changes: Changes = Performer.changes(realised, voicings);
    const midis = degrees.map((d) => place(mod(tonic + d, 12)));

    const play = (perf: Performer): number => {
      const origin = perf.origin();
      const cadence = compOverDrone(perf, changes, origin, null,
        { instrument: compingVoice(ctx.settings) });
      let at = origin + cadence + 0.7;
      for (const midi of midis) {
        perf.note(midi, at, 1.25, 0.62, { instrument: CANDIDATE_VOICE });
        at += 1.55;
      }
      return at - origin + 0.4;
    };

    const options = available.map((d) => ({ id: String(d), label: DEGREE_NAMES[d] }));
    const fields: AnswerField[] = degrees.map((_, i) => ({
      key: `d${i}`,
      label: count === 1 ? 'Degree' : `${ORDINALS[i]} note`,
      columns: available.length > 4 ? 4 : 3,
      options,
    }));

    return {
      id: questionId('degree'),
      type: 'degree',
      conceptIds: degrees.map(degreeConceptId),
      difficulty: ctx.difficulty,
      keyPc: tonic,
      prompt: {
        title: count === 1 ? 'Which degree is this note?' : 'Name each note, in order',
        sub: count === 1
          ? 'A cadence sets the key, then the note. Count up from home.'
          : `A cadence sets the key, then ${count === 2 ? 'two' : 'three'} notes.`,
      },
      fields,
      correct: Object.fromEntries(degrees.map((d, i) => [`d${i}`, String(d)])),
      play,
      playReveal: (perf) => {
        // Home first, then the notes against it: the comparison the question
        // was asking for, made out loud.
        const origin = perf.origin();
        perf.note(place(tonic), origin, 1.2, 0.58, { instrument: CANDIDATE_VOICE });
        let at = origin + 1.5;
        for (const midi of midis) {
          perf.note(midi, at, 1.2, 0.6, { instrument: CANDIDATE_VOICE });
          at += 1.4;
        }
        return at - origin;
      },
      hint: {
        label: 'Tonic',
        description: 'Sounds home again, so you have something to count from.',
        play: (perf) => {
          perf.note(place(tonic), perf.origin(), 1.4, 0.6, { instrument: CANDIDATE_VOICE });
          return 1.6;
        },
      },
      tips: DEGREE_TIPS,
      reveal: {
        // Separated, because these answers are bare numbers: three spaces
        // between a 7 and a 2 is read as seventy-two.
        heading: degrees.map((d) => DEGREE_NAMES[d]).join(' · '),
        detail: `${keyName(tonic, 'major')} major  ·  ${def.name}`,
        // What each degree turned out to be, spelled the way the learner has
        // asked for notes to be spelled. The answer is a number either way;
        // the note name is there to attach the number to something, and the
        // next time this key comes up it is one fewer thing to work out.
        notes: degrees
          .map((d) => `${DEGREE_NAMES[d]} = ${degreeNoteName(tonic, d, ctx.settings.accidental)}`)
          .join('  ·  '),
      },
      estimatedSeconds: 13 + count * 4,
    };
  },
};

/**
 * How to work a degree out, rather than wait to recognise it.
 *
 * Every one of these is a way of turning an unknown note into a known
 * interval from something you already have, which is what naming degrees is
 * before it becomes instant.
 */
const DEGREE_TIPS: readonly string[] = [
  'Hum home, then slide up to the note. How far you had to go is the degree.',
  'Sing the scale up from home until you reach it. The number you land on is the answer.',
  '3 and 7 are the notes that say major or minor. 4 and 7 are the restless ones.',
  'If it will not fit the scale, it is one of the five between: hear which neighbour it leans on.',
];
