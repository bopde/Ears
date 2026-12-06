import type { ExerciseType } from './types';
import { chordFullExercise, chordQualityExercise } from './chord';
import { colourExercise } from './colour';
import { inversionExercise } from './inversion';
import { intervalExercise } from './interval';
import { bassLineExercise } from './bassline';
import { degreeExercise } from './degree';
import { homeExercise } from './home';
import { keyExercise } from './key';
import { modeExercise } from './mode';
import { progressionChordExercise, progressionExercise } from './progression';
import { guideToneExercise, voicingExercise } from './voicing';

/**
 * Every exercise type the app can run.
 *
 * A new type — transcription, guide-tone recognition, rhythm — implements the
 * ExerciseType interface and registers here. Session planning, the adaptive
 * selector and the answer UI all work off this interface, so nothing else
 * needs to change.
 */
export const EXERCISE_TYPES: ExerciseType[] = [
  chordQualityExercise,
  chordFullExercise,
  colourExercise,
  inversionExercise,
  intervalExercise,
  degreeExercise,
  bassLineExercise,
  homeExercise,
  keyExercise,
  modeExercise,
  progressionExercise,
  progressionChordExercise,
  voicingExercise,
  guideToneExercise,
];

const registry = new Map(EXERCISE_TYPES.map((t) => [t.id, t]));

export function registerExerciseType(type: ExerciseType): void {
  registry.set(type.id, type);
  if (!EXERCISE_TYPES.some((t) => t.id === type.id)) EXERCISE_TYPES.push(type);
}

export function getExerciseType(id: string): ExerciseType | undefined {
  return registry.get(id);
}

export function exerciseName(id: string): string {
  return registry.get(id)?.name ?? id;
}

export function exerciseShort(id: string): string {
  return registry.get(id)?.short ?? id;
}
