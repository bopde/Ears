import { describe, expect, it } from 'vitest';
import { getExerciseType } from './registry';
import { rootDegrees } from './bassline';
import { CANDIDATE_VOICE } from './tonic';
import { enabledProgressions } from './changes';
import type { GenContext, Question } from './types';
import { defaultSettings } from '../session/settings';
import { degreeConceptId } from '../music/catalog';
import { DEGREE_NAMES, degreeNoteName } from '../music/scales';
import { heardIn } from '../music/repertoire';
import { requireProgression } from '../music/progressions';
import { makeRng } from '../lib/rng';
import { FakePerformer } from '../test-support';
import { mod, uniq } from '../lib/util';

/**
 * Following a bass line and naming where it went.
 *
 * The question the progression exercises cannot ask: which progression it
 * was can be answered off one signature chord, and a learner who answers it
 * that way has never followed the line. What these tests hold is that the
 * answer really is the line — every number checked against the note the bass
 * played — and that the line is one worth asking about: it moves, it stays
 * inside what the level has taught, and it is short enough to hold in the ear.
 */

const settings = defaultSettings();
const context = (difficulty: number, seed: number, over = {}): GenContext => ({
  rng: makeRng(seed),
  difficulty,
  settings,
  targetConcepts: [],
  ...over,
});

const bass = getExerciseType('bass-degree')!;

/** A question, the anchor it opened with, and the roots the bass struck. */
function play(q: Question) {
  const perf = new FakePerformer();
  q.play(perf.asPerformer());
  const roots = perf.bass.filter((b) => b.role === 'root').sort((a, b) => a.beat - b.beat);
  const anchor = perf.notes.filter((n) => n.instrument === CANDIDATE_VOICE);
  return { perf, roots, anchor };
}

function* asked(difficulty: number, runs = 40) {
  for (let seed = 0; seed < runs; seed += 1) {
    const q = bass.generate(context(difficulty, seed * 613 + difficulty));
    if (q) yield { q, where: `bass@${difficulty}#${seed}`, ...play(q) };
  }
}

const answers = (q: Question) => q.fields.map((f) => Number(q.correct[f.key]));

describe('the line is the answer', () => {
  it('asks for the degree of every note the bass lands on', () => {
    let checked = 0;
    for (const d of [1, 2, 3, 4, 5]) {
      for (const { q, roots, where } of asked(d, 20)) {
        expect(roots.length, `${where} struck one root per chord`).toBe(q.fields.length);
        q.fields.forEach((field, i) => {
          const heard = mod(roots[i].midi - q.keyPc!, 12);
          expect(String(heard), `${where} ${field.key} was ${DEGREE_NAMES[heard]}`)
            .toBe(q.correct[field.key]);
          checked += 1;
        });
      }
    }
    expect(checked, 'something was checked').toBeGreaterThan(200);
  });

  it('sounds home first, and nothing else before the changes', () => {
    for (const d of [1, 4]) {
      for (const { q, roots, anchor, where } of asked(d, 20)) {
        expect(anchor.length, `${where} sounds one anchor`).toBe(1);
        expect(mod(anchor[0].midi, 12), `${where} anchors on home`).toBe(q.keyPc);
        expect(roots[0].time, `${where} plays home before the changes`)
          .toBeGreaterThan(anchor[0].time);
      }
    }
  });

  it('never asks about a line that stays where it is', () => {
    // A held root is a real thing — the line cliché holds one for four bars
    // and moves an inner voice — but as a question about root motion it has
    // no motion in it, and four fields with one answer is four free marks.
    for (const d of [1, 2, 3, 4, 5]) {
      for (const { q, where } of asked(d, 20)) {
        expect(uniq(answers(q)).length, `${where} asked ${answers(q).join(' → ')}`)
          .toBeGreaterThan(1);
      }
    }
  });

  it('records the degrees the line used, once each', () => {
    for (const d of [2, 4]) {
      for (const { q, where } of asked(d, 20)) {
        expect(q.conceptIds, where).toEqual(uniq(answers(q)).map(degreeConceptId));
      }
    }
  });
});

describe('the levels widen the line before they lengthen it', () => {
  const offered = (d: number) => {
    const seen = new Set<number>();
    for (const { q } of asked(d, 25)) for (const o of q.fields[0].options) seen.add(Number(o.id));
    return [...seen].sort((a, b) => a - b);
  };

  it('starts on 1, 4 and 5, then the scale, then every note', () => {
    expect(offered(1), 'level 1 is the three chords of a blues').toEqual([0, 5, 7]);
    expect(offered(2), 'level 2 is the major scale').toEqual([0, 2, 4, 5, 7, 9, 11]);
    for (const d of [3, 4, 5]) {
      expect(offered(d), `level ${d} is every note`)
        .toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    }
  });

  it('never plays a line with a note the level has not offered', () => {
    for (const d of [1, 2, 3, 4, 5]) {
      for (const { q, where } of asked(d, 25)) {
        const ids = q.fields[0].options.map((o) => Number(o.id));
        for (const a of answers(q)) {
          expect(ids, `${where} asked for ${DEGREE_NAMES[a]} without offering it`).toContain(a);
        }
      }
    }
  });

  it('meets the notes between the scale over three chords, not four', () => {
    // Level 3 is where a backdoor's ♭7 and a tritone sub's ♭2 arrive. Four
    // chromatic chords at once is a different question from the one the
    // level is for, so the line gets shorter as the notes get stranger.
    for (const [d, longest] of [[1, 4], [2, 4], [3, 3], [4, 4], [5, 4]]) {
      for (const { q, where } of asked(d, 25)) {
        expect(q.fields.length, `${where} stays within ${longest} chords`)
          .toBeLessThanOrEqual(longest);
        expect(q.fields.length, `${where} is a line, not a chord`).toBeGreaterThan(1);
      }
    }
  });
});

describe('the exercise claims only what it can ask', () => {
  it('names in its pool exactly the degrees a line here lands on', () => {
    const pool = bass.pool(settings);
    const reachable = new Set<string>();
    for (const d of [1, 2, 3, 4, 5]) {
      for (const { q } of asked(d, 60)) for (const id of q.conceptIds) reachable.add(id);
    }
    // Everything claimed turns up, and nothing turns up unclaimed. A pool
    // naming a degree no progression reaches leaves the model waiting for a
    // question the exercise will never ask.
    expect([...pool].sort(), 'claimed').toEqual([...reachable].sort());
  });

  it('asks for a degree more often when the model wants it', () => {
    const wanted = degreeConceptId(9);
    const rate = (targets: string[]) => {
      let hits = 0;
      for (let seed = 0; seed < 300; seed += 1) {
        const q = bass.generate(context(2, seed * 101 + 7, { targetConcepts: targets }));
        if (q?.conceptIds.includes(wanted)) hits += 1;
      }
      return hits / 300;
    };
    expect(rate([wanted]), 'asked for the 6').toBeGreaterThan(rate([]) + 0.04);
  });

  it('reaches the degrees no line is hard on account of', () => {
    // A line stands on its hardest degree, and for a while that was the
    // only degree the wish list could ask for. The tonic and the fifth are
    // never the hardest thing in a line — they are what lines are built
    // from — so a learner weak on either was sent nothing at all: asking
    // for them changed the questions not one question in a hundred.
    //
    // Level 5, where every degree is reachable, and odds rather than rates
    // because the tonic is in nine lines out of ten before anyone asks.
    const odds = (p: number) => p / (1 - p);
    for (const degree of [0, 7]) {
      const wanted = degreeConceptId(degree);
      const rate = (targets: string[]) => {
        let hits = 0;
        let count = 0;
        for (let seed = 0; seed < 500; seed += 1) {
          const q = bass.generate(context(5, seed * 101 + 7, { targetConcepts: targets }));
          if (!q) continue;
          count += 1;
          if (q.conceptIds.includes(wanted)) hits += 1;
        }
        return hits / count;
      };
      const [withWish, without] = [rate([wanted]), rate([])];
      expect(
        odds(withWish) / odds(without),
        `${DEGREE_NAMES[degree]}: ${(withWish * 100).toFixed(0)}% asked, `
          + `${(without * 100).toFixed(0)}% not`,
      ).toBeGreaterThan(1.25);
    }
  });

  it('moves the key around rather than drilling one', () => {
    expect(uniq([...asked(2, 50)].map(({ q }) => q.keyPc!)).length, 'keys heard')
      .toBeGreaterThan(8);
  });
});

describe('the reveal shows the line, not just a mark', () => {
  it('draws it as motion, names the notes, and lists the chords', () => {
    for (const { q, where } of asked(2, 15)) {
      expect(q.reveal.heading, `${where} draws the line`)
        .toBe(answers(q).map((d) => DEGREE_NAMES[d]).join(' → '));
      const names = answers(q).map((d) => degreeNoteName(q.keyPc!, d, settings.accidental));
      expect(q.reveal.notes, `${where} names the notes`).toContain(names.join(' → '));
      expect(q.reveal.notes, `${where} says where the bass went`).toMatch(/[Bb]ass /);
      expect(q.reveal.rows?.length, `${where} has a row per chord`).toBe(q.fields.length);
    }
  });

  it('points at the tunes the line can be heard in', () => {
    const byName = new Map(enabledProgressions(settings).map((p) => [p.name, p.id]));
    let withTunes = 0;
    for (const { q, where } of asked(3, 30)) {
      const id = byName.get(q.reveal.detail.split('  ·  ')[1]);
      expect(id, `${where} says which progression it was: ${q.reveal.detail}`).toBeDefined();
      expect(q.reveal.heardIn ?? [], `${where} ${id}`).toEqual(heardIn(id!));
      if ((q.reveal.heardIn ?? []).length) withTunes += 1;
    }
    expect(withTunes, 'most lines name a tune').toBeGreaterThan(15);
  });
});

describe('what the degrees are, read off a progression', () => {
  it('counts each root from the key, not from the note before it', () => {
    expect(rootDegrees(requireProgression('ii-V-I'), 0)).toEqual([2, 7, 0]);
    expect(rootDegrees(requireProgression('ii-V-I'), 9), 'the same line in A')
      .toEqual([2, 7, 0]);
    expect(rootDegrees(requireProgression('backdoor'), 5), 'IV ♭VII I')
      .toEqual([5, 10, 0]);
  });
});
