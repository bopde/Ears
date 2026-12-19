import { describe, expect, it } from 'vitest';
import { getExerciseType } from './registry';
import { HOME_TIPS } from './tonic';
import type { GenContext, Question } from './types';
import { defaultSettings } from '../session/settings';
import { makeRng } from '../lib/rng';
import { FakePerformer } from '../test-support';
import { PITCH_CLASSES } from '../music/pitch';
import { mod } from '../lib/util';

/**
 * The on-ramp to finding a key centre.
 *
 * The key-centre exercise asks two things at once — feeling which note rests,
 * and naming it — and a learner with neither cannot tell which is failing.
 * These five rungs separate them, so what is tested here is that they are a
 * ladder: each one asks for strictly more than the one below, and the bottom
 * one asks for something a beginner can actually do.
 */

const settings = defaultSettings();
const context = (difficulty: number, seed: number): GenContext => ({
  rng: makeRng(seed),
  difficulty,
  settings,
  targetConcepts: [],
});

const ORDINAL = ['first', 'second', 'third'];

const home = getExerciseType('home')!;
const key = getExerciseType('key')!;

/** What a question scheduled, with the notes under it kept apart. */
function play(q: Question) {
  const perf = new FakePerformer();
  q.play(perf.asPerformer());
  const under = perf.notes
    .filter((n) => n.instrument === 'vibes')
    .sort((a, b) => a.time - b.time);
  return { perf, under };
}

function* asked(difficulty: number, runs = 60) {
  for (let seed = 0; seed < runs; seed += 1) {
    const q = home.generate(context(difficulty, seed * 613 + difficulty));
    if (q) yield { q, seed, where: `home@${difficulty}#${seed}`, ...play(q) };
  }
}

describe('the rungs ask for more as you climb them', () => {
  it('starts at yes or no, which needs no note names at all', () => {
    for (const { q, under, where } of asked(1)) {
      expect(q.fields[0].options.map((o) => o.id), where).toEqual(['yes', 'no']);
      expect(under.length, `${where} sounds one note under the question`).toBe(1);
      const isTonic = mod(under[0].midi, 12) === q.keyPc;
      expect(q.correct.home, `${where} ${isTonic ? 'played the tonic' : 'did not'}`)
        .toBe(isTonic ? 'yes' : 'no');
    }
  });

  it('asks which of two, then which of three', () => {
    for (const [difficulty, count] of [[2, 2], [3, 3]] as const) {
      for (const { q, under, where } of asked(difficulty)) {
        expect(under.length, `${where} sounds ${count} notes`).toBe(count);
        expect(q.fields[0].options.length, `${where} offers ${count}`).toBe(count);
        const marked = Number(q.correct.home);
        expect(mod(under[marked].midi, 12), `${where} marks the tonic`).toBe(q.keyPc);
      }
    }
  });

  it('only then asks for the note by name, and holds it under the music first', () => {
    for (const { q, perf, under, where } of asked(4)) {
      expect(q.fields[0].variant, `${where} offers the twelve notes`).toBe('pitch');
      expect(q.correct.key, where).toBe(String(q.keyPc));
      expect(under.length, `${where} plays no notes to choose between`).toBe(0);
      expect(perf.drones, `${where} drones home under the chords`).toBe(1);
    }
    for (const { q, perf, where } of asked(5)) {
      expect(q.fields[0].variant, where).toBe('pitch');
      expect(perf.drones, `${where} takes the drone away`).toBe(0);
    }
  });
});

describe('and the bottom rung teaches what rest sounds like', () => {
  it('never offers a note that rests nearly as well as the tonic', () => {
    // The 3rd and the 5th are in the tonic chord. Calling one of them "not
    // home" on the rung where a learner is being taught what home feels like
    // would teach them to distrust the feeling, which is the opposite of
    // the exercise; they belong higher up, where the question is which note
    // rather than whether.
    const degrees = new Set<number>();
    for (const { q, under } of asked(1, 200)) {
      for (const n of under) degrees.add(mod(n.midi - q.keyPc!, 12));
    }
    expect([...degrees].sort((a, b) => a - b), 'degrees offered on rung one')
      .toEqual([0, 2, 5, 9, 11]);
  });

  it('asks yes about as often as no', () => {
    let yes = 0;
    let n = 0;
    for (const { q } of asked(1, 400)) {
      if (q.correct.home === 'yes') yes += 1;
      n += 1;
    }
    expect(yes / n, `${yes} of ${n} were home`).toBeGreaterThan(0.4);
    expect(yes / n, `${yes} of ${n} were home`).toBeLessThan(0.6);
  });

  it('keeps the notes in one octave and home in no fixed place', () => {
    // Two different things. The octave is so the question is the same
    // question in every key — notes a tenth apart get compared by register
    // rather than by function. The shuffle is so that listening is the only
    // way through: if home were always last, nobody would need to hear it.
    const atPosition = [0, 0, 0];
    let n = 0;
    for (const { under, where } of asked(3, 300)) {
      const span = Math.max(...under.map((u) => u.midi)) - Math.min(...under.map((u) => u.midi));
      expect(span, `${where}: the notes to choose between sit within an octave`)
        .toBeLessThan(12);
      n += 1;
    }
    for (const { q } of asked(3, 300)) atPosition[Number(q.correct.home)] += 1;
    for (const [i, count] of atPosition.entries()) {
      expect(count / n, `home was the ${ORDINAL[i]} note in ${count} of ${n}`)
        .toBeGreaterThan(0.2);
    }
  });
});

describe('a wrong home can be heard as well as read', () => {
  const answered = (q: Question, answers: Record<string, string>) => {
    const perf = new FakePerformer();
    q.playChoice!.play(perf.asPerformer(), answers);
    return perf;
  };

  it('holds the answer you gave under the changes, then the one that was right', () => {
    for (const { q, where } of asked(5, 20)) {
      expect(q.playChoice, `${where} offers it`).toBeTruthy();
      const wrong = mod(q.keyPc! + 5, 12);
      const missed = answered(q, { key: String(wrong) });
      expect(missed.drones, `${where} sounds both`).toBe(2);
      // And once when there is nothing to compare: the right answer gets the
      // tonic held under the music and no argument with it.
      const got = answered(q, { key: String(q.keyPc) });
      expect(got.drones, `${where} sounds one`).toBe(1);
    }
  });

  it('drones the root alone, so there is only one note being offered', () => {
    for (const { q } of asked(4, 10)) {
      const perf = new FakePerformer();
      q.play(perf.asPerformer());
      expect(perf.droneFifths, 'no fifth under the drone').toEqual([null]);
    }
  });

  it('is offered on the key-centre exercise too, where chords played', () => {
    let withChords = 0;
    for (let seed = 0; seed < 60; seed += 1) {
      const q = key.generate(context(3, seed * 31 + 7));
      if (!q) continue;
      if (q.reveal.rows) {
        withChords += 1;
        expect(q.playChoice, `key#${seed} offers it`).toBeTruthy();
      }
    }
    expect(withChords, 'questions with changes to drone under').toBeGreaterThan(30);
  });
});

describe('what a learner is told, before they are told the answer', () => {
  it('puts the listening tips on both exercises', () => {
    for (const d of [1, 3, 5]) {
      expect(home.generate(context(d, 11))!.tips, `home@${d}`).toEqual(HOME_TIPS);
      expect(key.generate(context(d, 11))!.tips, `key@${d}`).toEqual(HOME_TIPS);
    }
    expect(HOME_TIPS.length, 'five ways in').toBe(5);
  });

  it('names the chord that pointed home, and where it pointed', () => {
    for (const { q, where } of asked(5, 20)) {
      expect(q.reveal.detail, where).toMatch(/pointed home to/);
    }
    // The key exercise only where the changes hold a dominant of this key.
    let named = 0;
    for (let seed = 0; seed < 80; seed += 1) {
      const q = key.generate(context(2, seed * 17 + 3));
      if (q?.reveal.detail.includes('pointed home to')) named += 1;
    }
    expect(named, 'key-centre reveals that name the dominant').toBeGreaterThan(20);
  });
});

/**
 * The key-centre exercise has a bottom rung of its own now.
 *
 * It used to open on I–IV–V–I: four chords, a bass line under them, and the
 * question of which one the music came to rest on. That is a reasonable
 * second question and a poor first one — you cannot hear where a
 * progression rests until you know what rest sounds like, and the way to
 * learn that is to be given it rather than asked for it.
 */
describe('the key-centre exercise starts on the chord itself', () => {
  const comped = (d: number, seed: number) => {
    const q = key.generate(context(d, seed))!;
    const perf = new FakePerformer();
    q.play(perf.asPerformer());
    return { q, perf };
  };

  it('holds one tonic chord at level one, and nothing else', () => {
    const TONIC_MAJ7 = [0, 4, 7, 11];
    for (let seed = 0; seed < 40; seed += 1) {
      const { q, perf } = comped(1, seed * 31 + 5);
      const where = `key@1#${seed}`;
      expect(perf.chords.length, `${where} chords`).toBe(1);
      for (const midi of perf.chords[0].notes) {
        expect(TONIC_MAJ7, `${where} sounded ${midi}`).toContain(mod(midi - q.keyPc!, 12));
      }
      // And the root under it, so the note being named is also the lowest
      // thing in the question.
      expect(perf.bass.length, `${where} bass`).toBeGreaterThan(0);
      for (const note of perf.bass) {
        expect(mod(note.midi - q.keyPc!, 12), `${where} bass note`).toBe(0);
      }
      expect(q.reveal.detail.startsWith('I'), `${where}: ${q.reveal.detail}`).toBe(true);
    }
  });

  it('and is a progression from level two up', () => {
    for (const d of [2, 3, 4, 5]) {
      let harmonic = 0;
      let chords = 0;
      for (let seed = 0; seed < 20; seed += 1) {
        const { perf } = comped(d, seed * 13 + 7);
        if (!perf.chords.length) continue;
        harmonic += 1;
        chords += perf.chords.length;
      }
      expect(harmonic, `key@${d} questions that comped`).toBeGreaterThan(5);
      expect(chords / harmonic, `key@${d} chords per question`).toBeGreaterThan(1.9);
    }
  });

  it('offers nothing to press down there, and the reference pitch above it', () => {
    expect(key.generate(context(1, 11))!.hint, 'key@1').toBeUndefined();
    for (const d of [2, 3, 4, 5]) {
      expect(key.generate(context(d, 11))!.hint?.label, `key@${d}`).toMatch(/^Reference /);
    }
  });
});

describe('climbing the on-ramp is not climbing the key-centre exercise', () => {
  it('tracks its own concepts, so a first correct yes promotes nothing else', () => {
    const onRamp = new Set(home.pool(settings));
    const centre = new Set(key.pool(settings));
    expect(onRamp.size, 'one per key').toBe(PITCH_CLASSES.length);
    expect([...onRamp].filter((id) => centre.has(id)), 'nothing shared').toEqual([]);
    for (const { q } of asked(1, 5)) {
      expect(q.conceptIds.every((id) => onRamp.has(id)), 'recorded against the on-ramp')
        .toBe(true);
    }
  });
});
