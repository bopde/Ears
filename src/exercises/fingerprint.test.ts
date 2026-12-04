import { describe, expect, it } from 'vitest';
import { getExerciseType } from './registry';
import { progressionOptionCount } from './progression';
import { enabledProgressions } from './changes';
import {
  PROGRESSIONS, requireProgression, sharesSignature, signatureQuality,
} from '../music/progressions';
import type { GenContext, Question } from './types';
import { defaultSettings } from '../session/settings';
import { makeRng } from '../lib/rng';
import { FakePerformer } from '../test-support';
import { mod, uniq } from '../lib/util';

/**
 * Hearing the motion rather than one chord.
 *
 * A learner can name a backdoor cadence by hearing a dominant 7th in an odd
 * place, because only one answer on offer has one. That is a shortcut the
 * app taught, it worked in two questions out of three, and it does not
 * survive a bandstand. What is held here is that the shortcut is closed
 * where the library can close it: whenever another progression of the same
 * length holds the chord, it is on the buttons too.
 */

const settings = defaultSettings();
const context = (difficulty: number, seed: number): GenContext => ({
  rng: makeRng(seed),
  difficulty,
  settings,
  targetConcepts: [],
});

const byId = new Map(PROGRESSIONS.map((p) => [p.id, p]));
const progression = getExerciseType('progression')!;
const target = (q: Question) =>
  byId.get(q.conceptIds.find((c) => c.startsWith('progression:'))!.slice('progression:'.length))!;

describe('the chord a progression can be named by', () => {
  it('is the rarest one it holds', () => {
    // One m7♭5 in a three-chord line rules out all but two answers; the
    // dominant 7th in the same line rules out nothing.
    expect(signatureQuality(requireProgression('ii-V-i-minor'))).toBe('m7b5');
    expect(signatureQuality(requireProgression('minor-ii-V-i-alt'))).toBe('mMaj7');
    expect(signatureQuality(requireProgression('dim-passing'))).toBe('dim7');
    expect(signatureQuality(requireProgression('so-what'))).toBe('m11');
  });

  it('is one chord, the same one every time', () => {
    for (const p of PROGRESSIONS) {
      const quality = signatureQuality(p);
      expect(p.chords.map((c) => c.quality), `${p.id} holds its own signature`)
        .toContain(quality);
      expect(signatureQuality(p), `${p.id} is stable`).toBe(quality);
      const holders = (q: string) => PROGRESSIONS.filter(
        (x) => x.chords.some((c) => c.quality === q),
      ).length;
      for (const other of p.chords.map((c) => c.quality)) {
        expect(holders(quality), `${p.id}: ${quality} against ${other}`)
          .toBeLessThanOrEqual(holders(other));
      }
    }
  });

  it('asks about the target, not about the rival', () => {
    // Asymmetric on purpose: what matters is whether the alternative holds
    // the chord the answer would be spotted by, not the other way round.
    const minor = requireProgression('ii-V-i-minor');
    const alt = requireProgression('minor-ii-V-i-alt');
    expect(sharesSignature(minor, alt), 'the altered minor ii-V has a m7♭5 in it too')
      .toBe(true);
    expect(sharesSignature(alt, minor), 'but no minor-major 7th the other way')
      .toBe(false);
  });
});

describe('a question offers the shortcut as a wrong answer', () => {
  /** What was asked, what was offered, and whether a rival was available. */
  function* asked(difficulty: number, runs = 200) {
    for (let seed = 0; seed < runs; seed += 1) {
      const q = progression.generate(context(difficulty, seed * 37 + difficulty));
      if (!q) continue;
      const def = target(q);
      const offered = q.fields[0].options.map((o) => byId.get(o.id)!);
      const available = PROGRESSIONS.some((p) => p.id !== def.id
        && p.chords.length === def.chords.length && sharesSignature(def, p));
      yield { q, def, offered, available, where: `d${difficulty}#${seed} ${def.id}` };
    }
  }

  it('always offers one, at every difficulty, where the library has one', () => {
    for (const d of [1, 2, 3, 4, 5]) {
      let could = 0;
      for (const { def, offered, available, where } of asked(d)) {
        if (!available) continue;
        could += 1;
        const rivals = offered.filter((p) => p.id !== def.id && sharesSignature(def, p));
        expect(rivals.length, `${where} offered no rival holding its ${signatureQuality(def)}`)
          .toBeGreaterThan(0);
      }
      expect(could, `level ${d} had questions to check`).toBeGreaterThan(80);
    }
  });

  it('leaves the question otherwise as it was', () => {
    for (const d of [1, 5]) {
      for (const { def, offered, where } of asked(d, 60)) {
        expect(uniq(offered.map((p) => p.id)).length, `${where} offers each answer once`)
          .toBe(offered.length);
        expect(offered.map((p) => p.id), `${where} offers the answer`).toContain(def.id);
        expect(uniq(offered.map((p) => p.chords.length)), `${where} cannot be counted out`)
          .toEqual([def.chords.length]);
        // And still offers as many as the level asked for: a swap adds no
        // option, because a question with one more believable answer than
        // the level intended is a different question.
        expect(offered.length, `${where} offers what the level asked for`)
          .toBe(progressionOptionCount(d, def, enabledProgressions(settings)));
      }
    }
  });
});

describe('the same progression does not always sound the same', () => {
  it('voices it several ways at one level, so the voicing is not the clue', () => {
    // The other half of the shortcut: a progression that always arrived in
    // the same voicing could be learnt as a shape rather than as changes.
    //
    // Two thousand draws a level rather than a few hundred, because what is
    // measured is per progression per level and the library now holds
    // forty-five of them: at four hundred each one is heard ten times, and
    // ten hearings cannot tell a progression that varies rarely from one
    // that never varies at all.
    const heard = new Map<string, { shapes: Set<string>; times: number }>();
    for (const d of [2, 4]) {
      for (let seed = 0; seed < 2000; seed += 1) {
        const q = progression.generate(context(d, seed * 37 + d));
        if (!q) continue;
        const perf = new FakePerformer();
        q.play(perf.asPerformer());
        const shape = perf.chords
          .map((v) => v.notes.map((n) => mod(n - v.notes[0], 12)).join('.'))
          .join('|');
        const key = `${target(q).id}@${d}`;
        const at = heard.get(key) ?? { shapes: new Set<string>(), times: 0 };
        at.shapes.add(shape);
        at.times += 1;
        heard.set(key, at);
      }
    }
    // Only where it came up often enough to say anything: a progression
    // heard three times cannot show four voicings, and what is under test
    // is the generator rather than how often the selector reaches for it.
    const measured = [...heard.entries()].filter(([, at]) => at.times >= 25);
    expect(measured.length, 'progressions heard often enough to judge')
      .toBeGreaterThan(80);
    for (const [key, at] of measured) {
      expect(at.shapes.size, `${key} was voiced one way in ${at.times} hearings`)
        .toBeGreaterThan(1);
    }
    // Two is the floor; most should do better than that. Stated as a share
    // rather than per progression because a progression heard nine times
    // can show two voicings out of four by luck, and So What is parallel
    // m11 chords with genuinely little to vary.
    const varied = measured.filter(([, at]) => at.shapes.size >= 3).length;
    expect(varied / measured.length, `${varied} of ${measured.length} had three or more`)
      .toBeGreaterThan(0.9);
  });
});
