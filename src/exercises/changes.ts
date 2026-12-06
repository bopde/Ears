import type { GenContext } from './types';
import { tempoFor } from './support';
import {
  PROGRESSIONS, realiseProgression, type ProgressionDef, type RealisedChord,
} from '../music/progressions';
import { voiceChord, voiceProgression, type Voicing, type VoicingStyle } from '../music/voicing';
import { approachFromAbove, bassStyleFor, chooseVoicing } from './voicing-plan';
import {
  Performer, progressionBass, type BassChord, type BassNote, type BassStyle,
} from '../audio/performer';
import { rootMotionLine } from '../audio/reference';
import type { PracticeSettings } from '../session/settings';
import { clamp } from '../lib/util';

/**
 * A progression made ready to sound, once, for every exercise that uses one.
 *
 * Three exercises now play changes and ask different things about them —
 * which progression it was, which chord sat at a given spot, where the bass
 * went — and they have to be the same changes. An exercise that comped its
 * own way would be teaching a sound the others never make, and a learner who
 * can follow a walking bass in one and not the other would have learnt the
 * arrangement rather than the music.
 */

/** A modal progression is named like a major key; only minor has its own. */
export const keyTonality = (def: ProgressionDef) => (def.tonality === 'minor' ? 'minor' : 'major');

export function enabledProgressions(settings: PracticeSettings): ProgressionDef[] {
  const allowed = new Set(settings.progressions);
  const pool = PROGRESSIONS.filter((p) => allowed.has(p.id));
  return pool.length ? pool : PROGRESSIONS.filter((p) => p.core);
}

export interface Changes {
  realised: RealisedChord[];
  voicingStyle: VoicingStyle;
  /** Whether the voicings were allowed notes the symbols do not name. */
  tensions: boolean;
  /** The voicings that were scheduled, so a reveal can list what sounded. */
  voicings: Voicing[];
  /** The bass under them, in the order it is struck. */
  bass: BassNote[];
  /**
   * The same changes as the performer takes them, with how to walk them.
   *
   * `play` sounds them once at the tempo an exercise wants. Anything that
   * wants them on its own terms — a play-along going round at the tempo the
   * learner set — needs the pieces rather than the performance.
   */
  chords: Array<BassChord & { voicing: Voicing }>;
  bassStyle: BassStyle;
  approachFromAbove: boolean;
  /** One line naming the root motion, as the bass plays it. */
  motion: string;
  /** Sounds the changes. `origin` defaults to the performer's own. */
  play: (perf: Performer, origin?: number) => number;
  playReveal: (perf: Performer) => number;
  playPlain: (perf: Performer) => number;
  seconds: (tempo: number) => number;
}

export function buildChanges(ctx: GenContext, def: ProgressionDef, tonic: number): Changes {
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
    chords: changes,
    bassStyle: style,
    approachFromAbove: fromAbove,
    // The same call the performer makes, so the description and the audio are
    // reading from one line rather than two that happen to agree.
    motion: rootMotionLine(line),
    play: (perf, origin) => {
      perf.configure({ tempo: tempoFor(ctx, 118) });
      return perf.progression(changes, origin ?? perf.origin(), {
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

