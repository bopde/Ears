import { describe, expect, it } from 'vitest';
import { EXERCISE_TYPES } from './registry';
import type { GenContext, Question } from './types';
import { defaultSettings } from '../session/settings';
import { makeRng } from '../lib/rng';
import { FakePerformer } from '../test-support';
import { CONCEPTS } from '../music/catalog';
import {
  CHORD_QUALITIES, isSymmetrical, qualitySimilarity, requireChordQuality,
} from '../music/chords';
import { inversionsOf, requireInversion } from '../music/inversions';
import { invertibleQualities } from './inversion';
import { mod } from '../lib/util';
import { SCALES, requireScale } from '../music/scales';
import { CORE_PROGRESSIONS, PROGRESSIONS, requireProgression } from '../music/progressions';
import { uniq } from '../lib/util';
import { mean } from '../lib/util';

const settings = defaultSettings();

function context(difficulty: number, seed: number, targets: string[] = []): GenContext {
  return { rng: makeRng(seed), difficulty, settings, targetConcepts: targets };
}

function validate(question: Question, type: string, difficulty: number) {
  const where = `${type}@${difficulty}`;
  expect(question.type, where).toBe(type);
  expect(question.prompt.title.length, where).toBeGreaterThan(0);
  expect(question.conceptIds.length, `${where} declares concepts`).toBeGreaterThan(0);
  for (const id of question.conceptIds) {
    expect(CONCEPTS.get(id), `${where} concept ${id} is registered`).toBeDefined();
  }
  expect(question.fields.length, where).toBeGreaterThan(0);

  for (const field of question.fields) {
    expect(field.options.length, `${where} field ${field.key} has choices`).toBeGreaterThanOrEqual(2);
    const ids = field.options.map((o) => o.id);
    expect(new Set(ids).size, `${where} field ${field.key} has unique options`).toBe(ids.length);
    for (const o of field.options) expect(o.label.length, `${where} option label`).toBeGreaterThan(0);
    const answer = question.correct[field.key];
    expect(answer, `${where} field ${field.key} has a correct answer`).toBeDefined();
    expect(ids, `${where} the correct answer is offered`).toContain(answer);
  }
  expect(Object.keys(question.correct).sort()).toEqual(question.fields.map((f) => f.key).sort());
  expect(question.reveal.heading.length, `${where} reveal`).toBeGreaterThan(0);
  expect(question.estimatedSeconds, where).toBeGreaterThan(3);
  expect(question.estimatedSeconds, where).toBeLessThan(120);
}

describe('question generation', () => {
  for (const type of EXERCISE_TYPES) {
    describe(type.id, () => {
      it('produces valid questions at every difficulty', () => {
        for (let difficulty = 1; difficulty <= 5; difficulty++) {
          for (let seed = 0; seed < 40; seed++) {
            const question = type.generate(context(difficulty, seed * 977 + difficulty));
            expect(question, `${type.id}@${difficulty} seed ${seed}`).not.toBeNull();
            validate(question!, type.id, difficulty);
          }
        }
      });

      it('schedules audio that is actually playable', () => {
        for (let difficulty = 1; difficulty <= 5; difficulty++) {
          for (let seed = 0; seed < 12; seed++) {
            const question = type.generate(context(difficulty, seed * 31 + difficulty * 7))!;
            const perf = new FakePerformer();
            const seconds = question.play(perf.asPerformer());
            expect(perf.notes.length, `${type.id}@${difficulty} sounds something`).toBeGreaterThan(0);
            expect(seconds, `${type.id}@${difficulty} reports a duration`).toBeGreaterThan(0);
            expect(seconds).toBeLessThan(90);

            const revealPerf = new FakePerformer();
            expect(() => question.playReveal?.(revealPerf.asPerformer())).not.toThrow();

            if (question.hint) {
              const hintPerf = new FakePerformer();
              const hintSeconds = question.hint.play(hintPerf.asPerformer());
              expect(hintPerf.notes.length, `${type.id} hint sounds`).toBeGreaterThan(0);
              expect(hintSeconds).toBeGreaterThan(0);
              expect(question.hint.description.length).toBeGreaterThan(0);
            }
          }
        }
      });

      it('offers a hint on everything where one makes sense', () => {
        const question = type.generate(context(3, 5))!;
        expect(question.hint, `${type.id} has a hint`).toBeDefined();
      });

      it('does not park the right answer in the same slot', () => {
        // Per field, and the widest spread any of them manages. What this
        // catches is a generator that builds its options around the answer
        // and forgets to shuffle, which parks every field at once. Asking
        // it of each field separately would instead catch the music: the
        // last chord of a cadence is the tonic nearly every time, and a
        // learner who answers "1" there and is right has learnt a true
        // thing about cadences rather than beaten the exercise.
        const positions = new Map<string, Set<number>>();
        for (let seed = 0; seed < 30; seed++) {
          const question = type.generate(context(3, seed * 7919))!;
          for (const field of question.fields) {
            const at = field.options.findIndex((o) => o.id === question.correct[field.key]);
            const seen = positions.get(field.key) ?? new Set<number>();
            positions.set(field.key, seen.add(at));
          }
        }
        const spread = Math.max(...[...positions.values()].map((s) => s.size));
        expect(spread, `${type.id} shuffles answers`).toBeGreaterThan(2);
      });

      it('leans towards the concepts the selector asks for', () => {
        // Leans, not obeys. The wish list used to decide the question
        // outright, which made the answer a function of the last few: a
        // concept just practised drops off the list, so the next answer
        // was never the one just heard. It is a weight now, and what a
        // test can hold is that asking for something makes it markedly
        // more likely than not asking.
        //
        // Measured as a lift in odds rather than in rate, because rates
        // are not comparable across exercises. A chord quality is one of
        // eighteen and turns up 6% of the time unasked, so doubling it is
        // easy. A bass line lands on four degrees at once out of the nine
        // its progressions reach, so the degree asked for is already
        // there 44% of the time, and nothing short of obeying the list
        // outright could lift that by half again — the ceiling is 2.3x
        // and the first version of this test asked for 1.3x of it. The
        // odds ratio asks the same question of both, and every exercise
        // in the registry clears it by a similar margin.
        const pool = type.pool(settings);
        const wanted = pool[Math.floor(pool.length / 2)];
        const RUNS = 600;
        const rate = (targets: string[]) => {
          let hits = 0;
          for (let seed = 0; seed < RUNS; seed++) {
            const question = type.generate(context(3, seed * 101 + 7, targets));
            if (question?.conceptIds.includes(wanted)) hits += 1;
          }
          return hits / RUNS;
        };
        const asked = rate([wanted]);
        const unasked = rate([]);
        const odds = (p: number) => p / (1 - p);
        const where = `${type.id} targets ${wanted}: `
          + `${(asked * 100).toFixed(0)}% asked, ${(unasked * 100).toFixed(0)}% not`;
        expect(odds(asked) / odds(unasked), where).toBeGreaterThan(1.5);
      });
    });
  }
});

describe('difficulty', () => {
  it('offers more choices as it gets harder', () => {
    const type = EXERCISE_TYPES.find((t) => t.id === 'chord-quality')!;
    const counts = [1, 2, 3, 4, 5].map((d) => {
      const q = type.generate(context(d, 4242))!;
      return q.fields[0].options.length;
    });
    expect(counts[4], 'level 5 offers more than level 1').toBeGreaterThan(counts[0]);
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
  });

  it('moves the wrong answers closer to the right one as it gets harder', () => {
    const type = EXERCISE_TYPES.find((t) => t.id === 'chord-quality')!;
    const similarityAt = (difficulty: number) => {
      const scores: number[] = [];
      for (let seed = 0; seed < 60; seed++) {
        const q = type.generate(context(difficulty, seed * 613 + 1))!;
        const target = CHORD_QUALITIES.find((x) => x.id === q.correct.quality)!;
        for (const option of q.fields[0].options) {
          if (option.id === target.id) continue;
          const other = CHORD_QUALITIES.find((x) => x.id === option.id)!;
          scores.push(qualitySimilarity(target, other));
        }
      }
      return mean(scores);
    };
    const easy = similarityAt(1);
    const hard = similarityAt(5);
    expect(hard, `level 5 (${hard.toFixed(3)}) > level 1 (${easy.toFixed(3)})`).toBeGreaterThan(easy);
  });

  it('keeps a bass under every chord voicing that does not state its own root', () => {
    // This used to assert the opposite — that the top level strips the bass
    // out — and the top level is where the voicings are rootless and inverted.
    // A rootless Dm7 with no bass is F A C E: an F major triad with a 9th on
    // it, and "minor 7th" was being marked right for a chord nobody played.
    // The curve still thins the bass where the root is already at the bottom.
    const type = EXERCISE_TYPES.find((t) => t.id === 'chord-quality')!;
    let rootFree = 0;
    let rootAtBottomWithoutBass = 0;
    for (let difficulty = 1; difficulty <= 5; difficulty++) {
      for (let seed = 0; seed < 40; seed++) {
        const perf = new FakePerformer();
        const q = type.generate(context(difficulty, seed * 13 + 1))!;
        q.play(perf.asPerformer());
        const voicing = perf.chords[0];
        const rootPc = q.keyPc!;
        if (mod(voicing.notes[0], 12) === rootPc) {
          if (voicing.bass === undefined) rootAtBottomWithoutBass += 1;
          continue;
        }
        rootFree += 1;
        expect(voicing.bass, `level ${difficulty} seed ${seed}: root-free voicing`)
          .toBeDefined();
        expect(mod(voicing.bass!, 12), 'and the bass states the root').toBe(rootPc);
      }
    }
    // Both halves have to be reachable or the assertion above proves nothing.
    expect(rootFree, 'the curve really does produce root-free voicings').toBeGreaterThan(20);
    expect(rootAtBottomWithoutBass, 'and still drops the doubling sometimes')
      .toBeGreaterThan(0);
  });
});

describe('exercise pools', () => {
  it('only name concepts that exist', () => {
    for (const type of EXERCISE_TYPES) {
      const pool = type.pool(settings);
      expect(pool.length, type.id).toBeGreaterThan(0);
      for (const id of pool) expect(CONCEPTS.get(id), `${type.id}: ${id}`).toBeDefined();
    }
  });

  it('returns nothing rather than crashing when the vocabulary is emptied', () => {
    const bare = { ...settings, chordQualities: [], intervals: [], modes: [], progressions: [] };
    for (const type of EXERCISE_TYPES) {
      expect(
        () => type.generate({ rng: makeRng(1), difficulty: 3, settings: bare, targetConcepts: [] }),
        type.id,
      ).not.toThrow();
    }
  });
});

describe('mode questions explain themselves', () => {
  const modeType = EXERCISE_TYPES.find((t) => t.id === 'mode')!;

  it('describes what will be heard without reaching for jargon', () => {
    for (let difficulty = 1; difficulty <= 5; difficulty++) {
      for (let seed = 0; seed < 20; seed++) {
        const q = modeType.generate(context(difficulty, seed * 131 + difficulty))!;
        const sub = q.prompt.sub ?? '';
        expect(sub, `d${difficulty} avoids jargon`).not.toMatch(/vamp/i);
        expect(sub, `d${difficulty} says what sounds`).toMatch(/sets? the tonic, then/);
        // The count in the sentence has to match what actually plays.
        const scale = requireScale(q.correct.mode);
        const chords = difficulty >= 5 ? scale.vamp.slice(0, 1) : scale.vamp;
        expect(sub.startsWith(chords.length > 1 ? 'Two chords' : 'A chord'), sub).toBe(true);
        if (sub.includes('a line over')) {
          expect(sub.endsWith(chords.length > 1 ? 'them' : 'it'), sub).toBe(true);
        }
      }
    }
  });

  it('names the mode against the scale you already know', () => {
    const withBlurbs = SCALES.filter((s) => s.blurb);
    expect(withBlurbs.length, 'most modes carry an explanation').toBeGreaterThan(10);
    const seen = new Set<string>();
    for (let seed = 0; seed < 120 && seen.size < 5; seed++) {
      const q = modeType.generate(context(3, seed * 977))!;
      const scale = requireScale(q.correct.mode);
      if (!scale.blurb || seen.has(scale.id)) continue;
      seen.add(scale.id);
      expect(q.reveal.detail, `${scale.id} explains itself`).toBe(scale.blurb);
      expect(q.reveal.notes, `${scale.id} still spells it out`).toContain(scale.spelling);
    }
    expect(seen.size, 'checked a spread of modes').toBeGreaterThanOrEqual(3);
  });
});

describe('progression options cannot be counted out', () => {
  const progressionType = EXERCISE_TYPES.find((t) => t.id === 'progression')!;
  const chordCount = (id: string) => requireProgression(id).chords.length;

  it('offers every option with the same number of chord changes', () => {
    for (let difficulty = 1; difficulty <= 5; difficulty++) {
      for (let seed = 0; seed < 60; seed++) {
        const q = progressionType.generate(context(difficulty, seed * 7919 + difficulty))!;
        const answer = chordCount(q.correct.progression);
        const lengths = uniq(q.fields[0].options.map((o) => chordCount(o.id)));
        expect(lengths, `d${difficulty} seed ${seed}: answer has ${answer} chords`).toEqual([answer]);
      }
    }
  });

  it('covers every progression in the library, not just the common lengths', () => {
    const seen = new Set<string>();
    for (const target of CORE_PROGRESSIONS) {
      // Drive the generator at the target directly so the long ones are
      // tested. Many seeds, because asking for a progression now makes it
      // likelier rather than certain: the wish list is a weight, so that
      // a learner cannot read the next answer off the last few.
      for (let seed = 0; seed < 300 && !seen.has(target.id); seed++) {
        const q = progressionType.generate({
          rng: makeRng(seed * 131 + 7),
          difficulty: target.tier,
          settings,
          targetConcepts: [`progression:${target.id}`],
        })!;
        if (q.correct.progression !== target.id) continue;
        seen.add(target.id);
        const lengths = uniq(q.fields[0].options.map((o) => chordCount(o.id)));
        expect(lengths, `${target.id} (${target.chords.length} chords)`).toEqual([
          target.chords.length,
        ]);
        expect(q.fields[0].options.length, `${target.id} has a real choice`).toBeGreaterThanOrEqual(3);
      }
      expect(seen.has(target.id), `${target.id} was reachable`).toBe(true);
    }
  });

  it('keeps at least three believable options at every length', () => {
    const byLength = new Map<number, number>();
    for (const p of CORE_PROGRESSIONS) {
      byLength.set(p.chords.length, (byLength.get(p.chords.length) ?? 0) + 1);
    }
    for (const [length, count] of byLength) {
      expect(count, `${length}-chord progressions need partners`).toBeGreaterThanOrEqual(3);
    }
  });

  it('still fills the options when the user has disabled nearly everything', () => {
    // Two progressions of quite different lengths: matching is impossible, so
    // it has to widen rather than give up.
    const narrow = { ...settings, progressions: ['ii-V-I', 'rhythm-changes-a'] };
    for (let seed = 0; seed < 20; seed++) {
      const q = progressionType.generate({
        rng: makeRng(seed * 31 + 3), difficulty: 3, settings: narrow, targetConcepts: [],
      });
      expect(q, 'still generates').not.toBeNull();
      expect(q!.fields[0].options.length).toBeGreaterThanOrEqual(2);
      expect(q!.fields[0].options.map((o) => o.id)).toContain(q!.correct.progression);
    }
  });

  it('leaves the new progressions musically well formed', () => {
    const added = ['descending-turnaround', 'diatonic-cycle', 'giant-steps-head',
                   'dominant-cycle', 'rhythm-changes-b', 'stella-opening'];
    for (const id of added) {
      const def = PROGRESSIONS.find((p) => p.id === id);
      expect(def, id).toBeDefined();
      expect(def!.chords.length, `${id} length`).toBeGreaterThanOrEqual(5);
      expect(def!.devices.length, `${id} names its devices`).toBeGreaterThan(0);
      expect(def!.blurb, `${id} explains itself`).toBeTruthy();
    }
  });
});

describe('inversion questions sound what they claim', () => {
  const type = EXERCISE_TYPES.find((t) => t.id === 'chord-inversion')!;

  const dissect = (q: ReturnType<typeof type.generate>) => {
    const question = q!;
    const qualityId = question.conceptIds
      .find((id) => id.startsWith('chord:'))!
      .slice('chord:'.length);
    return {
      question,
      quality: requireChordQuality(qualityId),
      inversion: requireInversion(question.correct.inversion),
    };
  };

  it('puts the tone it names in the bass', () => {
    for (let difficulty = 1; difficulty <= 5; difficulty++) {
      for (let seed = 0; seed < 40; seed++) {
        const { question, quality, inversion } = dissect(
          type.generate(context(difficulty, seed * 613 + difficulty)),
        );
        const perf = new FakePerformer();
        question.play(perf.asPerformer());
        const lowest = Math.min(...perf.notes.map((n) => n.midi));
        const expected = mod(question.keyPc! + quality.intervals[inversion.index], 12);
        expect(
          mod(lowest, 12),
          `d${difficulty} seed ${seed}: ${quality.id} ${inversion.id}`,
        ).toBe(expected);
      }
    }
  });

  it('offers only the inversions that chord has, and always the right one', () => {
    for (let seed = 0; seed < 60; seed++) {
      const { question, quality, inversion } = dissect(type.generate(context(3, seed * 97 + 5)));
      const offered = question.fields[0].options.map((o) => o.id);
      expect(offered.sort()).toEqual(
        inversionsOf(quality)
          .map((i) => i.id)
          .sort(),
      );
      expect(offered).toContain(inversion.id);
      expect(inversion.index, 'the chord is big enough for it').toBeLessThan(
        quality.intervals.length,
      );
    }
  });

  it('writes it as a slash chord unless it is in root position', () => {
    let inverted = 0;
    for (let seed = 0; seed < 80; seed++) {
      const { question, inversion } = dissect(type.generate(context(3, seed * 31 + 11)));
      if (inversion.index === 0) {
        expect(question.reveal.heading, 'root position needs no slash').not.toContain('/');
      } else {
        inverted++;
        expect(question.reveal.heading, `${inversion.id} is a slash chord`).toContain('/');
        expect(question.reveal.detail).toContain(inversion.name);
      }
    }
    expect(inverted, 'inversions do come up').toBeGreaterThan(20);
  });

  it('sticks to triads and sevenths, which can still be heard turned over', () => {
    for (let seed = 0; seed < 60; seed++) {
      const { quality } = dissect(type.generate(context(5, seed * 17 + 2)));
      expect(quality.intervals.length, quality.id).toBeLessThanOrEqual(4);
      expect(quality.intervals.every((i) => i < 12), quality.id).toBe(true);
    }
  });

  it('never asks about a chord that sounds the same whichever way up it is', () => {
    // An augmented triad, a diminished seventh and a 7♭5 divide the octave
    // evenly: turn one over and the notes are unchanged, so no answer to
    // "which inversion is this?" is more right than any other.
    for (const quality of invertibleQualities(settings)) {
      expect(isSymmetrical(quality), `${quality.id} is symmetrical`).toBe(false);
    }
    expect(['aug', 'dim7', '7b5'].map((id) => isSymmetrical(requireChordQuality(id))))
      .toEqual([true, true, true]);
    for (let seed = 0; seed < 200; seed++) {
      const { quality } = dissect(type.generate(context(4, seed * 31 + 5)));
      expect(isSymmetrical(quality), quality.id).toBe(false);
    }
  });
});

describe('chord reveals report the voicing they used', () => {
  it('never leaves a note other than the root at the bottom, so never writes a slash', () => {
    // The old version of this asserted a slash whenever the lowest sounding
    // note was not the root. There are no such questions any more: whatever
    // the voicing does, a bass states the root underneath it. The assertion
    // that is left is the stronger one.
    const chordTypes = EXERCISE_TYPES.filter((t) => t.id.startsWith('chord-') && t.id !== 'chord-inversion');
    let inverted = 0;
    let rootless = 0;
    for (const type of chordTypes) {
      for (let difficulty = 1; difficulty <= 5; difficulty++) {
        for (let seed = 0; seed < 30; seed++) {
          const q = type.generate(context(difficulty, seed * 379 + difficulty))!;
          const perf = new FakePerformer();
          q.play(perf.asPerformer());
          // The approach notes of a walking-in bass are below the root by
          // design; what has to state the root is the chord as it strikes.
          const lowest = Math.min(...perf.struck.map((n) => n.midi));
          const rootPc = q.keyPc!;
          expect(mod(lowest, 12), `${type.id} at level ${difficulty}, seed ${seed}`).toBe(rootPc);
          expect(q.reveal.heading, `${type.id} heading`).not.toMatch(/\/[A-G]/);
          const stack = perf.chords[0].notes;
          if (mod(stack[0], 12) !== rootPc) inverted += 1;
          // A voicing with no root in it has no root to turn over, so calling
          // it an inversion describes something that did not happen.
          if (!stack.some((m) => mod(m, 12) === rootPc)) {
            rootless += 1;
            expect(q.reveal.detail, `${type.id} rootless at level ${difficulty}, seed ${seed}`)
              .not.toMatch(/inversion/i);
          }
        }
      }
    }
    // Non-vacuous: the stacks above the bass really are turned over, and some
    // of them really do leave the root out.
    expect(inverted, 'the harder voicings really do invert').toBeGreaterThan(0);
    expect(rootless, 'and some leave the root out altogether').toBeGreaterThan(0);
  });
});
