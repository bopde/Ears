import type { ExerciseType, GenContext, Question } from './types';
import {
  buildOptions, chooseKey, chooseTarget, optionCount, pickDistractors, questionId, tempoFor,
} from './support';
import {
  PROGRESSIONS, nearestProgressions, progressionConceptId, realiseProgression, romanLine,
  type ProgressionDef, type RealisedChord,
} from '../music/progressions';
import { heardIn } from '../music/repertoire';
import {
  CHORD_QUALITIES, basicChord, chordConceptId, chordSymbol, colourSounded, makeChord,
  nearestQualities, type Chord,
} from '../music/chords';
import {
  couldSound, voiceChord, voiceProgression, type Voicing, type VoicingStyle,
} from '../music/voicing';
import {
  COLOUR_NOTE, approachFromAbove, bassStyleFor, chooseVoicing, voicingLabel,
} from './voicing-plan';
import { Performer, progressionBass, type BassNote } from '../audio/performer';
import { rootMotionLine } from '../audio/reference';
import { bassLandings, revealRows } from './rows';
import { distinctChords, soundingPitchClasses, unambiguousChords } from './ambiguity';
import { BASIC_OF, isBasicQuality } from '../music/degrees';
import { keyName } from '../music/pitch';
import { formatList } from './chord';

/** A modal progression is named like a major key; only minor has its own. */
const keyTonality = (def: ProgressionDef) => (def.tonality === 'minor' ? 'minor' : 'major');
import type { PracticeSettings } from '../session/settings';
import type { Rng } from '../lib/rng';
import { clamp, mod } from '../lib/util';

/**
 * Wrong answers must have the same number of chords as the right one.
 *
 * Each option carries its roman numerals, so a listener can count the changes
 * they heard and throw away every option of a different length — which often
 * leaves exactly one. Matching the length first makes the count worthless as a
 * clue and forces the question to be answered by ear.
 *
 * The tolerance widens a step at a time, but only if the pool cannot fill the
 * options: the library carries at least three progressions at every length, so
 * this stays at zero unless the user has disabled most of them.
 */
function sameLengthDistractors(
  rng: Rng,
  target: ProgressionDef,
  pool: readonly ProgressionDef[],
  wanted: number,
  difficulty: number,
): ProgressionDef[] {
  const size = (p: ProgressionDef) => p.chords.length;
  const chosen: ProgressionDef[] = [];
  const taken = new Set<string>([target.id]);

  for (let tolerance = 0; tolerance <= 12 && chosen.length < wanted; tolerance++) {
    const band = pool.filter(
      (p) => !taken.has(p.id) && Math.abs(size(p) - size(target)) === tolerance,
    );
    if (!band.length) continue;
    for (const pick of pickDistractors(
      rng,
      target,
      band,
      wanted - chosen.length,
      difficulty,
      nearestProgressions,
    )) {
      chosen.push(pick);
      taken.add(pick.id);
    }
  }
  return chosen;
}

/**
 * How many options to offer.
 *
 * Capped by how many same-length alternatives exist: a question with three
 * believable options is a better question than one with eight, five of which
 * announce themselves as wrong by their shape.
 */
function progressionOptionCount(
  difficulty: number,
  target: ProgressionDef,
  pool: readonly ProgressionDef[],
): number {
  const sameLength = pool.filter(
    (p) => p.id !== target.id && p.chords.length === target.chords.length,
  ).length;
  return Math.max(3, Math.min(optionCount(difficulty, pool.length), sameLength + 1));
}

function enabledProgressions(settings: PracticeSettings): ProgressionDef[] {
  const allowed = new Set(settings.progressions);
  const pool = PROGRESSIONS.filter((p) => allowed.has(p.id));
  return pool.length ? pool : PROGRESSIONS.filter((p) => p.core);
}

interface Changes {
  realised: RealisedChord[];
  voicingStyle: VoicingStyle;
  /** Whether the voicings were allowed notes the symbols do not name. */
  tensions: boolean;
  /** The voicings that were scheduled, so a reveal can list what sounded. */
  voicings: Voicing[];
  /** The bass under them, in the order it is struck. */
  bass: BassNote[];
  /** One line naming the root motion, as the bass plays it. */
  motion: string;
  play: (perf: Performer) => number;
  playReveal: (perf: Performer) => number;
  playPlain: (perf: Performer) => number;
  seconds: (tempo: number) => number;
}

function buildChanges(ctx: GenContext, def: ProgressionDef, tonic: number): Changes {
  const realised = realiseProgression(def, tonic);
  const chords = realised.map((r) => r.chord);
  const level = clamp(Math.round(ctx.difficulty), 1, 5);
  // Rootless comping with a walking bass is how these changes are actually
  // played; a held root with block voicings over it is the training wheels.
  const style = bassStyleFor(level);
  const fromAbove = approachFromAbove(ctx.settings, level);
  // The same curve the chord questions use. Hearing a ii–V–I in close position
  // and missing it rootless is a gap in one direction, not two, so both kinds
  // of question have to be able to produce both.
  const voicingStyle = chooseVoicing(
    ctx.rng, ctx.settings.voicingMode, level, ctx.voicingFocus, def.voicing,
  );
  const tensions = voicingStyle !== 'close';
  const voicings = voiceProgression(chords, {
    style: voicingStyle,
    maxNotes: 5,
    // At the bottom of the curve "close" means root position, not merely
    // the tones packed together: the root has to be the note underneath.
    rootPosition: voicingStyle === 'close',
    // And close position is the one style that stays plain, so the plainest
    // setting and the first levels sound the chords and nothing else.
    // Everywhere else the voicing may add what a pianist would: without this,
    // the ii–V–I's G7 sounded no 9th in a question while the cheat sheet
    // taught it with one.
    tensions,
  });
  const changes = Performer.changes(realised, voicings);
  // Root position over a root bass: the changes with nothing on top of them.
  const plain = Performer.changes(
    realised,
    chords.map((chord) => voiceChord(chord, { style: 'close', rootPosition: true, maxNotes: 5 })),
  );
  const totalBeats = realised.reduce((n, r) => n + r.beats, 0);

  const line = progressionBass(changes, style, { approachFromAbove: fromAbove });
  return {
    realised,
    voicingStyle,
    tensions,
    voicings,
    bass: line,
    // The same call the performer makes, so the description and the audio are
    // reading from one line rather than two that happen to agree.
    motion: rootMotionLine(line),
    play: (perf) => {
      perf.configure({ tempo: tempoFor(ctx, 118) });
      return perf.progression(changes, perf.origin(), {
        style,
        approachFromAbove: fromAbove,
      }) + 0.5;
    },
    playReveal: (perf) => {
      perf.configure({ tempo: Math.round(tempoFor(ctx, 118) * 0.82) });
      return perf.progression(changes, perf.origin(), { style: 'root-fifth' }) + 0.5;
    },
    playPlain: (perf) => {
      perf.configure({ tempo: Math.round(tempoFor(ctx, 118) * 0.82) });
      // Roots only, so the motion between them is all there is to hear.
      return perf.progression(plain, perf.origin(), { style: 'root' }) + 0.5;
    },
    seconds: (tempo) => (totalBeats * 60) / tempo,
  };
}

const chordLabel = (chord: Chord, settings: PracticeSettings) => chordSymbol(chord, settings.accidental);


export const progressionExercise: ExerciseType = {
  id: 'progression',
  name: 'Progressions',
  short: 'Progressions',
  description: 'A progression plays. Say which one it is.',
  baseSeconds: 28,
  pool: (settings) => enabledProgressions(settings).map((p) => progressionConceptId(p.id)),
  generate(ctx): Question | null {
    const pool = enabledProgressions(ctx.settings);
    if (pool.length < 2) return null;
    const def = chooseTarget(ctx, pool, (p) => progressionConceptId(p.id), (p) => p.tier);
    if (!def) return null;
    const tonic = chooseKey(ctx);
    const changes = buildChanges(ctx, def, tonic);

    const n = progressionOptionCount(ctx.difficulty, def, pool);
    const distractors = sameLengthDistractors(ctx.rng, def, pool, n - 1, ctx.difficulty);

    return {
      id: questionId('progression'),
      type: 'progression',
      conceptIds: [progressionConceptId(def.id)],
      difficulty: ctx.difficulty,
      keyPc: tonic,
      prompt: {
        title: 'Which progression is this?',
        sub: ctx.difficulty <= 2 ? `In ${keyName(tonic, keyTonality(def))}` : undefined,
      },
      fields: [
        {
          key: 'progression',
          label: 'Progression',
          options: buildOptions(ctx.rng, def, distractors, (p) => ({
            id: p.id,
            label: p.name,
            sub: romanLine(p),
          })),
          columns: 1,
        },
      ],
      correct: { progression: def.id },
      play: changes.play,
      playReveal: changes.playReveal,
      playPlain: changes.playPlain,
      voicing: changes.voicingStyle,
      hint: {
        label: 'Tonic',
        description: `Sounds the tonic (${keyName(tonic, keyTonality(def))}) so you can hear the chords as degrees.`,
        play: (perf) => {
          perf.note(tonic + 48, perf.origin(), 1.8, 0.6);
          return 1.8;
        },
      },
      reveal: {
        heading: def.name,
        heardIn: heardIn(def.id),
        // The analysis on one line, in the home key — what a chart would
        // be marked up with. Brackets are a drawn mark rather than a
        // written one, so a line of text leaves them to the rows.
        detail: romanLine(def),
        // Then what to listen for next time: the motion between the roots,
        // read off the bass notes that were actually scheduled rather than
        // off the numerals, so it cannot describe something else.
        notes: `${changes.motion}  ·  ${voicingLabel(changes.voicingStyle)}`,
        rows: revealRows(changes.realised, changes.voicings, changes.bass, ctx.settings),
      },
      estimatedSeconds: Math.round(changes.seconds(tempoFor(ctx, 118))) + 12,
    };
  },
};

/**
 * Candidate wrong answers that a listener could genuinely land on.
 *
 * All of them basic chords, because that is what the question asks for: a
 * chart's G7♭9 is answered "G7", and its ♭9 is colour the reveal names.
 */
function chordDistractors(ctx: GenContext, realised: RealisedChord[], index: number): Chord[] {
  const target = basicChord(realised[index].chord);
  const candidates: Chord[] = [];
  // The other chords in the progression — did you actually track the position?
  for (let i = 0; i < realised.length; i++) {
    if (i !== index) candidates.push(basicChord(realised[i].chord));
  }
  // Same root, neighbouring quality.
  const allowed = new Set(ctx.settings.chordQualities.map((id) => BASIC_OF[id] ?? id));
  const basic = CHORD_QUALITIES.filter((q) => isBasicQuality(q.id));
  const qualityPool = basic.filter((q) => allowed.has(q.id));
  for (const q of nearestQualities(target.quality, qualityPool.length ? qualityPool : basic, 4)) {
    candidates.push(makeChord(target.rootPc, q.id));
  }
  // Same quality, a root a step or a fifth away.
  for (const step of [2, -2, 7, 5]) {
    candidates.push(makeChord(mod(target.rootPc + step, 12), target.quality.id));
  }
  const seen = new Set([`${mod(target.rootPc, 12)}:${target.quality.id}`]);
  return candidates.filter((c) => {
    const key = `${c.rootPc}:${c.quality.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Everything a listener heard under one change: the hands and the bass.
 *
 * The bass belongs in the set because it is part of what sounded — a rival
 * that cannot play the note underneath did not produce this — and it is not
 * in the voicing, which is the right hand alone.
 */
function soundedPcs(
  changes: Changes,
  landings: ReturnType<typeof bassLandings>,
  index: number,
): Set<number> {
  const pcs = soundingPitchClasses(changes.voicings[index]);
  const landing = landings[index];
  if (landing) pcs.add(mod(landing.midi, 12));
  return pcs;
}

export const progressionChordExercise: ExerciseType = {
  id: 'progression-chord',
  name: 'Chords in context',
  short: 'In context',
  description: 'A progression plays. Name one chord from within it.',
  baseSeconds: 30,
  pool: (settings) => enabledProgressions(settings).map((p) => progressionConceptId(p.id)),
  generate(ctx): Question | null {
    const pool = enabledProgressions(ctx.settings);
    const def = chooseTarget(ctx, pool, (p) => progressionConceptId(p.id), (p) => p.tier);
    if (!def) return null;
    const tonic = chooseKey(ctx);
    const changes = buildChanges(ctx, def, tonic);
    const realised = changes.realised;

    // Easy levels ask about the chord that lands; harder levels ask about one
    // buried in the middle, which means holding the whole sequence in your ear.
    const first = ctx.rng.weighted(
      realised.map((_, i) => i),
      (i) => (ctx.difficulty <= 2 ? (i === realised.length - 1 ? 3 : 1) : 1 + i * 0.3),
    );
    const n = optionCount(ctx.difficulty, 8);
    const hardness = clamp((ctx.difficulty - 1) / 4, 0, 1);
    const landings = bassLandings(realised, changes.bass);

    // The chord the curve wants, then the others if it leaves nothing to ask.
    // A chord every rival could account for is not a question, and which
    // chord that is depends on how the progression was voiced: a Gm7 comped
    // with its 13 sounds a Gm13, so Gm13 stops being a wrong answer.
    const order = [first, ...ctx.rng.shuffle(realised.map((_, i) => i)).filter((i) => i !== first)];
    let chosen: { index: number; distractors: Chord[] } | null = null;
    for (const i of order) {
      const sounding = soundedPcs(changes, landings, i);
      // A chord that did not sound what makes it itself cannot be named.
      // A quartal voicing takes the fourths that fit, and a D♭m11 voiced
      // 1 5 ♭7 9 11 has nothing in it that says minor — every answer
      // offered was a minor chord, and none of them was true of it.
      if (!couldSound(basicChord(realised[i].chord), sounding, true)) continue;
      const live = unambiguousChords(
        chordDistractors(ctx, realised, i), realised[i].chord, sounding,
      );
      if (!live.length) continue;
      // At low difficulty, prefer alternatives that differ obviously. The
      // shuffle goes first so it decides which of two chords that are the
      // same notes survives, rather than the order they were built in.
      const ordered = distinctChords(hardness >= 0.5 ? live : ctx.rng.shuffle(live));
      // Fewer than the curve wants is better than a wrong answer that is
      // right: the option count is a preference, the filter is not.
      chosen = {
        index: i,
        distractors: ctx.rng.sample(ordered.slice(0, Math.max(n - 1, 6)), n - 1),
      };
      break;
    }
    // Nothing in the whole progression can be asked about without offering a
    // defensible wrong answer. Rare enough to be worth measuring; the caller
    // asks for another question rather than this one being unanswerable.
    if (!chosen) return null;
    const { index, distractors } = chosen;
    // What was written, and what the listener is asked to name. They differ
    // wherever the chart's chord carries colour: the 7♭9 of a minor ii–V is
    // a dominant 7th played with a ♭9, and "7" is the answer.
    const written = realised[index].chord;
    const target = basicChord(written);

    const ordinal = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][index] ?? `${index + 1}th`;
    const added = colourSounded(written, changes.voicings[index].all);

    return {
      id: questionId('progression-chord'),
      type: 'progression-chord',
      conceptIds: [progressionConceptId(def.id), chordConceptId(target.quality.id)],
      difficulty: ctx.difficulty,
      keyPc: tonic,
      prompt: {
        title: `Name the ${ordinal} chord`,
        // The tensions note is said only where it is true, so it is never
        // noise. Outside close position the comping adds what a pianist
        // would, and the answer is still the chord underneath: a Gm7 played
        // with a 13 is a Gm7.
        sub: [
          ctx.difficulty <= 2
            ? `${realised.length} chords, in ${keyName(tonic, keyTonality(def))}`
            : `${realised.length} chords`,
          changes.tensions ? COLOUR_NOTE : null,
        ].filter(Boolean).join('  ·  '),
      },
      fields: [
        {
          key: 'chord',
          label: 'Chord',
          options: buildOptions(ctx.rng, target, distractors, (c) => ({
            id: `${c.rootPc}:${c.quality.id}`,
            label: chordLabel(c, ctx.settings),
            sub: c.quality.name,
          })),
          columns: 2,
        },
      ],
      correct: { chord: `${target.rootPc}:${target.quality.id}` },
      play: changes.play,
      playReveal: changes.playReveal,
      playPlain: changes.playPlain,
      voicing: changes.voicingStyle,
      hint: {
        label: 'Tonic',
        description: `Sounds the tonic (${keyName(tonic, keyTonality(def))}) so you can place the chord as a degree.`,
        play: (perf) => {
          perf.note(tonic + 48, perf.origin(), 1.8, 0.6);
          return 1.8;
        },
      },
      reveal: {
        heading: chordLabel(target, ctx.settings),
        heardIn: heardIn(def.id),
        detail: `${realised[index].roman} of ${keyName(tonic, keyTonality(def))}  ·  ${def.name}`,
        // What this chord sounded over what its symbol names. The question
        // asked for the basic quality, so this says where the extra notes
        // came from rather than leaving them to look like a wrong answer.
        tag: added.length ? `played with ${formatList(added)}` : undefined,
        notes: voicingLabel(changes.voicingStyle),
        // The same rows the whole-progression question shows, with the one
        // that was asked about marked: where it sat in the sequence is most
        // of what there was to hear.
        rows: revealRows(changes.realised, changes.voicings, changes.bass, ctx.settings, index),
      },
      estimatedSeconds: Math.round(changes.seconds(tempoFor(ctx, 118))) + 14,
    };
  },
};
