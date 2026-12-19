import type { Performer } from '../audio/performer';
import type { BassChord } from '../audio/performer';
import type { PracticeSettings } from '../session/settings';
import { DEFAULT_INSTRUMENT } from '../audio/instruments';
import type { Voicing } from '../music/voicing';
import type { ProgressionDef, RealisedChord } from '../music/progressions';
import { chordSymbol } from '../music/chords';
import { pcName, type Accidental } from '../music/pitch';
import { mod } from '../lib/util';

/** The changes a question comps, as both the performer and the reveal want them. */
export type Changes = ReadonlyArray<BassChord & { voicing: Voicing }>;

/**
 * What to listen for when you are trying to find home.
 *
 * Finding the tonic is the one skill in the app that most people cannot
 * brute-force: you either have a way in or you guess for a fortnight. These
 * are the ways in, in the order they are worth trying, and they are the same
 * five whichever exercise is asking — so they live here rather than being
 * written out twice and drifting apart.
 */
export const HOME_TIPS: readonly string[] = [
  'Hum the note you would end the song on. That one is home.',
  'Listen to the bass at the end of the phrase. It usually lands on home.',
  'Find the most tense chord — the dominant 7th. Home is a 5th below its root.',
  'Sing your guess against the last chord: home feels settled, anything else wants to move.',
  'In a minor key home still feels settled, just darker. Do not hunt for a major chord.',
];

/**
 * The first rung of all: home, on its own, with nothing to work out.
 *
 * A cadence is already a progression — four chords that have to be held in
 * the ear and weighed against each other — and someone who has never done
 * this cannot yet do that. Before you can hear which chord a progression
 * comes to rest on, you have to know what rest sounds like, and the way to
 * learn that is to be given it: one tonic chord, held, with its root in the
 * bass. Hum against it, find the note that fits, name it.
 *
 * Eight beats rather than four because there is nothing to follow, and the
 * time is for humming. Maj7 and not a triad so it is the same chord the
 * cadences land on, heard alone.
 */
export const TONIC_CHORD: ProgressionDef = {
  id: 'home-I',
  name: 'I',
  short: 'I',
  tonality: 'major',
  tier: 1,
  beatsPerChord: 8,
  core: false,
  devices: ['cadence'],
  tags: ['cadence', 'major-key'],
  chords: [{ degree: 0, quality: 'maj7', numeral: 'I' }],
};

/** The cadences that point home hardest, for the rungs that need them to. */
export const PLAIN_CADENCES: readonly ProgressionDef[] = [
  {
    id: 'home-I-IV-V-I',
    name: 'I–IV–V–I',
    short: 'I IV V I',
    tonality: 'major',
    tier: 1,
    beatsPerChord: 4,
    core: false,
    devices: ['cadence'],
    tags: ['cadence', 'major-key'],
    chords: [
      { degree: 0, quality: 'maj7', numeral: 'I' },
      { degree: 5, quality: 'maj7', numeral: 'IV' },
      { degree: 7, quality: '7', numeral: 'V' },
      { degree: 0, quality: 'maj7', numeral: 'I' },
    ],
  },
  {
    id: 'home-V7-I',
    name: 'V7–I',
    short: 'V7 I',
    tonality: 'major',
    tier: 1,
    beatsPerChord: 4,
    core: false,
    devices: ['cadence'],
    tags: ['cadence', 'major-key'],
    chords: [
      { degree: 7, quality: '7', numeral: 'V' },
      { degree: 0, quality: 'maj7', numeral: 'I' },
    ],
  },
];

/**
 * None of these are in the progression library on purpose.
 *
 * The library is the thing the progression exercises draw their answers from
 * and the cheat sheet lists; a bare V7–I belongs in neither, and a single
 * chord is not a progression at all. They are scaffolding for finding a key,
 * which is why they are defined where the scaffolding is.
 */
export const plainCadence = (pick: <T>(items: readonly T[]) => T): ProgressionDef =>
  pick(PLAIN_CADENCES);

/**
 * The voice the notes under these questions are played in, always.
 *
 * Both tonic exercises ask you to pick one note out of what you just heard,
 * and that only works if the note is plainly not part of the comping: two
 * notes a beat and a half apart in the same timbre are heard as the end of
 * the cadence rather than as the question.
 */
export const CANDIDATE_VOICE = 'vibes';

/**
 * What to comp on, so the comping is never the voice the question speaks in.
 *
 * Almost always the learner's own, which is the point of choosing one. The
 * exception is the learner who has chosen vibes: there the comping steps
 * aside instead, since moving the question's own note would mean these two
 * exercises sounded different for them than for everyone else.
 */
export const compingVoice = (settings: PracticeSettings): string | undefined =>
  settings.instrument === CANDIDATE_VOICE ? DEFAULT_INSTRUMENT : undefined;

/** How long the changes run, in beats. */
export const totalBeats = (changes: Changes): number =>
  changes.reduce((n, c) => n + c.beats, 0);

/**
 * Comps the changes with nothing underneath but a held tonic.
 *
 * No walking bass, which is the point: a bass line states the root of every
 * chord and hands you most of the answer, and under a drone it also muddies
 * the one note the exercise wants you listening to. Chords in the right hand,
 * one note held below them, the way anyone practising against a drone does it.
 */
export function compOverDrone(
  perf: Performer,
  changes: Changes,
  origin: number,
  dronePc: number | null,
  opts: { velocity?: number; droneVelocity?: number; instrument?: string } = {},
): number {
  const beats = totalBeats(changes);
  if (dronePc !== null) {
    // Root alone, no fifth: a fifth would put a second candidate note under
    // the question, and at this stage the learner is being told the answer,
    // not offered a choice of two.
    perf.drone(dronePc, origin, beats, opts.droneVelocity ?? 0.42, null);
  }
  let beat = 0;
  for (const { voicing, beats: held } of changes) {
    const stripped: Voicing = { ...voicing, bass: undefined, all: voicing.notes };
    perf.chord(stripped, origin, beat, {
      beats: held,
      velocity: opts.velocity ?? 0.6,
      roll: 0.012,
      instrument: opts.instrument,
    });
    beat += held;
  }
  return beats * perf.beatSeconds;
}

/**
 * The answer you gave, held under the music, and then the one that was right.
 *
 * The lesson a wrong key centre teaches is not that it was wrong, it is what
 * wrong sounds like: a tonic that is not the tonic argues with every chord
 * over it and never settles. Hearing that next to the note that does settle
 * is the whole of the feedback — far more use than being shown a letter.
 *
 * A correct answer gets one pass, since there is nothing to compare it with.
 */
export function droneContrast(
  changes: Changes,
  chosenPc: number | null,
  tonicPc: number,
  instrument?: string,
): (perf: Performer) => number {
  return (perf) => {
    const origin = perf.origin();
    const wrong = chosenPc !== null && chosenPc % 12 !== tonicPc % 12;
    let at = origin;
    let total = 0;
    if (wrong) {
      const len = compOverDrone(perf, changes, at, chosenPc, { instrument });
      at += len + GAP;
      total += len + GAP;
    }
    total += compOverDrone(perf, changes, at, tonicPc, { instrument });
    return total;
  };
}

/** Long enough to hear the first one end before the second starts. */
const GAP = 1.1;

/**
 * The chord that said where home was, named.
 *
 * A dominant 7th is the one chord in tonal music that points at a single
 * note: its tritone only resolves one way, and home is a fifth below its
 * root. That is the third of the listening tips, and after a question is
 * answered it can be more than advice — the reveal can say which chord it
 * was and where it was pointing, so the tip has a worked example attached
 * to the music just heard.
 *
 * Only the dominant of this key, and only when it really is one: a blues I7
 * is a dominant chord that points nowhere, and a V7/ii points at the ii.
 */
export function dominantPointer(
  realised: readonly RealisedChord[],
  tonic: number,
  pref: Accidental,
): string | undefined {
  const fifth = mod(tonic + 7, 12);
  const chord = realised.find((r) => {
    if (r.chord.rootPc !== fifth) return false;
    const degrees = r.chord.quality.intervals.map((i) => mod(i, 12));
    return degrees.includes(4) && degrees.includes(10);
  })?.chord;
  if (!chord) return undefined;
  return `${chordSymbol(chord, pref)} pointed home to ${pcName(tonic, pref)}`;
}
