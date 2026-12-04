import type { AnswerOption, ExerciseType, Question } from './types';
import { allowedKeys, pitchClassField, questionId } from './support';
import {
  HOME_TIPS, compOverDrone, dominantPointer, droneContrast, plainCadence, type Changes,
} from './tonic';
import { homeConceptId } from '../music/catalog';
import { keyName, pcName, pcNameDual, type PitchClass } from '../music/pitch';
import { realiseProgression } from '../music/progressions';
import { voiceProgression } from '../music/voicing';
import { Performer } from '../audio/performer';
import { DEGREE_NAMES } from '../music/scales';
import { clamp, mod } from '../lib/util';

/**
 * The on-ramp to finding a key centre.
 *
 * The key-centre exercise asks two skills at once — feeling which note is at
 * rest, and naming it — and a learner who has neither cannot tell which one
 * is failing. This splits them. The rungs are the levels: first whether a
 * note is home at all, then which of two or three is, then naming it with
 * home droning under the music, then naming it with nothing but the cadence.
 *
 * Its own concepts, not the key exercise's, so the first correct "yes" does
 * not promote anyone to the top of the ladder. Someone who has climbed it in
 * C and meets B for the first time starts low again in B, which is a rung or
 * two of quick questions rather than a wall.
 */

/** Which rung each level is. */
type Rung = 'is-it' | 'which-of-two' | 'which-of-three' | 'drone' | 'cadence';

const RUNGS: readonly Rung[] = ['is-it', 'which-of-two', 'which-of-three', 'drone', 'cadence'];

const rungFor = (difficulty: number): Rung => RUNGS[clamp(Math.round(difficulty), 1, 5) - 1];

/**
 * The notes that plainly are not home.
 *
 * The 2nd, 4th, 6th and 7th: every one of them leans somewhere. The 3rd and
 * the 5th are left out because they are in the tonic chord and rest nearly as
 * well as the root does — telling them from the tonic is a later skill and
 * putting it on the bottom rung would teach the wrong lesson about what rest
 * feels like.
 */
const RESTLESS = [2, 5, 9, 11];

/**
 * The octave the notes under the question are folded into.
 *
 * One register for all twelve keys, so the question is the same question in
 * every key: notes a tenth apart are compared by register as much as by
 * function, and the point is the function. Which of them sounds lowest still
 * falls out of the pitch classes, which is why the *order* they sound in is
 * shuffled — that is the part a learner could otherwise count on.
 */
const CANDIDATE_LO = 69;

const place = (pc: number): number => CANDIDATE_LO + mod(pc - CANDIDATE_LO, 12);

/** The pitch the user measures a note name from, where a name is the answer. */
const REFERENCE_PC = 0;

/** What the notes under the question are played on, apart from the comping. */
const CANDIDATE_INSTRUMENT = 'vibes';

export const homeExercise: ExerciseType = {
  id: 'home',
  name: 'Finding home',
  short: 'Home',
  description: 'Hear which note the music rests on, before naming it.',
  baseSeconds: 16,
  pool: (settings) =>
    (settings.keys === 'all' || !settings.keys.length
      ? ([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as PitchClass[])
      : settings.keys
    ).map(homeConceptId),
  generate(ctx): Question | null {
    const keys = allowedKeys(ctx);
    const wanted = keys.filter((pc) => ctx.targetConcepts.includes(homeConceptId(pc)));
    const tonic = ctx.rng.pick(wanted.length ? wanted : keys);
    const rung = rungFor(ctx.difficulty);

    const def = plainCadence((items) => ctx.rng.pick(items));
    const realised = realiseProgression(def, tonic);
    const voicings = voiceProgression(realised.map((r) => r.chord), {
      style: 'spread',
      maxNotes: 4,
    });
    const changes: Changes = Performer.changes(realised, voicings);

    const named = rung === 'drone' || rung === 'cadence';
    const droning = rung === 'drone';
    const spoken = ctx.settings.accidental;

    // The notes offered after the cadence, where the question offers notes.
    const count = rung === 'which-of-three' ? 3 : rung === 'which-of-two' ? 2 : 1;
    const isHome = rung === 'is-it' ? ctx.rng.chance(0.5) : true;
    const others = ctx.rng
      .shuffle(RESTLESS)
      .slice(0, rung === 'is-it' ? 1 : count - 1)
      .map((d) => mod(tonic + d, 12));
    const offered = rung === 'is-it'
      ? [isHome ? tonic : others[0]]
      : ctx.rng.shuffle([tonic, ...others]);
    const homeAt = offered.findIndex((pc) => pc === tonic);

    // Vibes, not the comping instrument: the note under the question has to
    // be plainly a different thing from the chords it follows, or at two
    // notes a beat and a half apart the ear hears the end of the cadence.
    const playNotes = (perf: Performer, from: number): number => {
      let at = from;
      for (const pc of offered) {
        perf.note(place(pc), at, 1.25, 0.62, { instrument: CANDIDATE_INSTRUMENT });
        at += 1.55;
      }
      return at - from;
    };

    const playReference = (perf: Performer, at: number): number => {
      perf.note(REFERENCE_PC + 60, at, 1.2, 0.5);
      return 1.5;
    };

    const play = (perf: Performer): number => {
      const origin = perf.origin();
      let offset = 0;
      if (named) offset += playReference(perf, origin + offset) + 0.3;
      offset += compOverDrone(perf, changes, origin + offset, droning ? tonic : null);
      if (!named) offset += 0.7 + playNotes(perf, origin + offset + 0.7);
      return offset + 0.5;
    };

    return {
      id: questionId('home'),
      type: 'home',
      conceptIds: [homeConceptId(tonic)],
      difficulty: ctx.difficulty,
      keyPc: tonic,
      prompt: promptFor(rung, spoken),
      fields: [fieldFor(rung, offered.length)],
      correct: named
        ? { key: String(tonic) }
        : { home: rung === 'is-it' ? (isHome ? 'yes' : 'no') : String(homeAt) },
      play,
      // Nothing to compare on the bottom rung: the answer there is "yes" or
      // "no", not a note, so there is no wrong note to hold under the music.
      playChoice: rung === 'is-it'
        ? undefined
        : {
          label: 'Yours, then home',
          play: (perf, answers) =>
            droneContrast(changes, chosenPc(answers, rung, offered), tonic)(perf),
        },
      playReveal: (perf) => {
        const origin = perf.origin();
        perf.note(tonic + 48, origin, 1.2, 0.6);
        perf.note(tonic + 60, origin, 1.2, 0.5);
        return 1.5 + compOverDrone(perf, changes, origin + 1.5, tonic);
      },
      tips: HOME_TIPS,
      hint: named
        ? {
          label: `Reference ${pcName(REFERENCE_PC, spoken)}`,
          description:
            'Sounds the reference pitch again. Finding home relative to it is the skill — not absolute pitch.',
          play: (perf) => playReference(perf, perf.origin()),
        }
        : {
          label: 'Hear home',
          description:
            'Sounds the note the music is resting on, so you know what you are listening for.',
          play: (perf) => {
            perf.note(place(tonic), perf.origin(), 1.4, 0.6, {
              instrument: CANDIDATE_INSTRUMENT,
            });
            return 1.6;
          },
        },
      reveal: {
        heading: `${keyName(tonic, 'major')} major`,
        detail: [
          detailFor(rung, def.name, offered, tonic, homeAt, isHome, spoken),
          // The V7 of these cadences, named, with where it pointed: the
          // third listening tip worked through on the music just heard.
          dominantPointer(realised, tonic, spoken),
        ].filter(Boolean).join('  ·  '),
        notes: named
          ? undefined
          : offered
            .map((pc, i) => `${i + 1}. ${pcNameDual(pc)} — the ${DEGREE_NAMES[mod(pc - tonic, 12)]}`)
            .join('   '),
      },
      estimatedSeconds: 12 + clamp(Math.round(ctx.difficulty), 1, 5) * 2,
    };
  },
};

/** Which pitch class the learner actually chose, whatever shape the answer took. */
function chosenPc(
  answers: Record<string, string>,
  rung: Rung,
  offered: readonly number[],
): number | null {
  if (rung === 'drone' || rung === 'cadence') {
    const pc = Number(answers.key);
    return Number.isFinite(pc) ? pc : null;
  }
  if (rung === 'is-it') return null;
  const at = Number(answers.home);
  return Number.isInteger(at) && offered[at] !== undefined ? offered[at] : null;
}

function promptFor(rung: Rung, spoken: 'sharp' | 'flat' | 'both') {
  switch (rung) {
    case 'is-it':
      return {
        title: 'Is this note home?',
        sub: 'A cadence, then one note. Does it sound finished, or does it want to move?',
      };
    case 'which-of-two':
    case 'which-of-three':
      return {
        title: 'Which note is home?',
        sub: 'A cadence, then the notes. Pick the one that sounds finished.',
      };
    case 'drone':
      return {
        title: 'Which note is home?',
        sub: `Home is droning under the chords. Reference ${pcName(REFERENCE_PC, spoken)} sounds first`,
      };
    case 'cadence':
      return {
        title: 'Which note is home?',
        sub: `No drone now — the cadence alone. Reference ${pcName(REFERENCE_PC, spoken)} sounds first`,
      };
  }
}

function fieldFor(rung: Rung, offered: number) {
  if (rung === 'is-it') {
    return {
      key: 'home',
      label: 'Does it rest?',
      columns: 2,
      options: [
        { id: 'yes', label: 'Yes', sub: 'It sounds finished' },
        { id: 'no', label: 'No', sub: 'It wants to move' },
      ] as AnswerOption[],
    };
  }
  // The same field key the key-centre exercise uses, because from here on it
  // is the same question: name the note the music rests on.
  if (rung === 'drone' || rung === 'cadence') return pitchClassField('key', 'Home');
  return {
    key: 'home',
    label: 'Which one rested?',
    columns: offered,
    options: ORDINALS.slice(0, offered).map((label, i) => ({ id: String(i), label })),
  };
}

const ORDINALS = ['First', 'Second', 'Third'];

function detailFor(
  rung: Rung,
  cadence: string,
  offered: readonly number[],
  tonic: number,
  homeAt: number,
  isHome: boolean,
  spoken: 'sharp' | 'flat' | 'both',
): string {
  if (rung === 'is-it') {
    const pc = offered[0];
    const degree = DEGREE_NAMES[mod(pc - tonic, 12)];
    return isHome
      ? `${cadence}  ·  ${pcName(pc, spoken)} is the tonic — it rests`
      : `${cadence}  ·  ${pcName(pc, spoken)} is the ${degree}, not home — it leans back to `
        + `${pcName(tonic, spoken)}`;
  }
  if (rung === 'which-of-two' || rung === 'which-of-three') {
    return `${cadence}  ·  the ${ORDINALS[homeAt].toLowerCase()} note, ${pcName(tonic, spoken)}`;
  }
  return cadence;
}
