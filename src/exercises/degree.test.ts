import { describe, expect, it } from 'vitest';
import { getExerciseType } from './registry';
import { CANDIDATE_VOICE, compingVoice } from './tonic';
import type { GenContext, Question } from './types';
import { defaultSettings } from '../session/settings';
import { degreeConceptId } from '../music/catalog';
import { DEGREE_NAMES, degreeNoteName } from '../music/scales';
import { makeRng } from '../lib/rng';
import { FakePerformer } from '../test-support';
import { PITCH_CLASSES, pcName } from '../music/pitch';
import { mod, uniq } from '../lib/util';

/**
 * Naming a note by where it sits in the key.
 *
 * The skill under most of playing by ear, and the one the key-centre exercise
 * assumes you already have. What these tests hold it to is that it teaches
 * that skill and not a substitute for it: the answer has to be the note that
 * sounded, the notes cannot be told apart by how high they are, and nothing
 * anywhere in the question names a pitch.
 */

const settings = defaultSettings();
const context = (difficulty: number, seed: number, over = {}): GenContext => ({
  rng: makeRng(seed),
  difficulty,
  settings,
  targetConcepts: [],
  ...over,
});

const degree = getExerciseType('degree')!;

/** A question and the notes it asked about, separated from the cadence. */
function play(q: Question) {
  const perf = new FakePerformer();
  q.play(perf.asPerformer());
  const spoken = perf.notes
    .filter((n) => n.instrument === CANDIDATE_VOICE)
    .sort((a, b) => a.time - b.time);
  const comping = perf.notes.filter((n) => n.instrument !== CANDIDATE_VOICE);
  return { perf, spoken, comping };
}

function* asked(difficulty: number, runs = 60) {
  for (let seed = 0; seed < runs; seed += 1) {
    const q = degree.generate(context(difficulty, seed * 409 + difficulty));
    if (q) yield { q, where: `degree@${difficulty}#${seed}`, ...play(q) };
  }
}

describe('the levels widen what you are asked to name', () => {
  it('starts inside the tonic chord, then the scale, then all twelve', () => {
    const offered = (d: number) => {
      const seen = new Set<string>();
      for (const { q } of asked(d, 12)) {
        for (const f of q.fields) for (const o of f.options) seen.add(o.id);
      }
      return [...seen].map(Number).sort((a, b) => a - b);
    };
    expect(offered(1), 'level 1 is the tonic triad').toEqual([0, 4, 7]);
    expect(offered(2), 'level 2 is the major scale').toEqual([0, 2, 4, 5, 7, 9, 11]);
    for (const d of [3, 4, 5]) {
      expect(offered(d), `level ${d} is every note`)
        .toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    }
  });

  it('asks for one note until naming one is routine, then two, then three', () => {
    for (const [difficulty, notes] of [[1, 1], [2, 1], [3, 1], [4, 2], [5, 3]]) {
      for (const { q, spoken, where } of asked(difficulty, 20)) {
        expect(q.fields.length, `${where} asks about ${notes}`).toBe(notes);
        expect(spoken.length, `${where} sounds ${notes}`).toBe(notes);
      }
    }
  });

  it('never asks for the same degree twice in one question', () => {
    for (const d of [4, 5]) {
      for (const { q, where } of asked(d, 40)) {
        const answers = q.fields.map((f) => q.correct[f.key]);
        expect(uniq(answers), `${where} asked ${answers.join(', ')}`).toHaveLength(answers.length);
      }
    }
  });

  it('offers every note it asks about, so the answer is always on the buttons', () => {
    for (const d of [1, 2, 3, 4, 5]) {
      for (const { q, where } of asked(d, 20)) {
        for (const field of q.fields) {
          const answer = q.correct[field.key];
          expect(field.options.map((o) => o.id), `${where} ${field.key}`).toContain(answer);
        }
      }
    }
  });
});

describe('the answer is the note that sounded', () => {
  it('counts each note from the tonic the cadence set', () => {
    let checked = 0;
    for (const d of [1, 2, 3, 4, 5]) {
      for (const { q, spoken, where } of asked(d, 20)) {
        q.fields.forEach((field, i) => {
          const heard = mod(spoken[i].midi - q.keyPc!, 12);
          expect(String(heard), `${where} ${field.key} sounded ${DEGREE_NAMES[heard]}`)
            .toBe(q.correct[field.key]);
          checked += 1;
        });
      }
    }
    expect(checked, 'something was checked').toBeGreaterThan(100);
  });

  it('records the degrees it asked about, one concept per note', () => {
    for (const d of [1, 3, 5]) {
      for (const { q, where } of asked(d, 20)) {
        const asked = q.fields.map((f) => degreeConceptId(Number(q.correct[f.key])));
        expect(q.conceptIds, where).toEqual(asked);
      }
    }
  });

  it('sets the key before it asks, and never over the top of the question', () => {
    for (const d of [1, 4]) {
      for (const { spoken, comping, where } of asked(d, 20)) {
        expect(comping.length, `${where} comped a cadence`).toBeGreaterThan(3);
        const last = Math.max(...comping.map((n) => n.time + n.seconds));
        expect(spoken[0].time, `${where} waits for the cadence`).toBeGreaterThan(last - 0.001);
      }
    }
  });
});

describe('it cannot be answered by anything but the key', () => {
  /** Every note of every question at a level, with the key it was heard in. */
  function heard(difficulty: number) {
    const rows: Array<{ midi: number; degree: number }> = [];
    for (const { q, spoken } of asked(difficulty, 80)) {
      spoken.forEach((n) => rows.push({ midi: n.midi, degree: mod(n.midi - q.keyPc!, 12) }));
    }
    return rows;
  }

  it('does not let the same pitch mean the same degree twice running', () => {
    const rows = heard(3);
    expect(rows.length, 'there is something to measure').toBeGreaterThan(50);
    // Absolute pitch is a different skill, and an exercise that always put
    // the 3rd on the same note would be teaching that one instead. Folding
    // into one octave and moving the key is what stops it: a given note
    // comes up as many different degrees, and a given degree on many notes.
    const perMidi = new Map<number, Set<number>>();
    const perDegree = new Map<number, Set<number>>();
    for (const { midi, degree: d } of rows) {
      (perMidi.get(midi) ?? perMidi.set(midi, new Set()).get(midi)!).add(d);
      (perDegree.get(d) ?? perDegree.set(d, new Set()).get(d)!).add(midi);
    }
    for (const [midi, degrees] of perMidi) {
      expect(degrees.size, `${midi} has meant one degree only`).toBeGreaterThan(2);
    }
    for (const [d, midis] of perDegree) {
      expect(midis.size, `the ${DEGREE_NAMES[d]} is always the same note`).toBeGreaterThan(2);
    }
  });

  it('puts a given note in the same place every time, inside one octave', () => {
    // Register is the other thing that could be answered instead of the
    // question. Every note sits where its pitch class puts it and nowhere
    // else, so between two questions what moved is the key.
    const at = new Map<number, Set<number>>();
    for (const { midi } of heard(5)) {
      const pc = mod(midi, 12);
      (at.get(pc) ?? at.set(pc, new Set()).get(pc)!).add(midi);
      expect(midi, `${midi} is outside the octave the notes live in`)
        .toBeGreaterThanOrEqual(69);
      expect(midi, `${midi} is outside the octave the notes live in`).toBeLessThan(81);
    }
    expect(at.size, 'every pitch class came up').toBe(12);
    for (const [pc, midis] of at) {
      expect([...midis], `pitch class ${pc} moved around`).toHaveLength(1);
    }
  });

  it('moves the key around rather than drilling one', () => {
    const keys = uniq([...asked(2, 60)].map(({ q }) => q.keyPc!));
    expect(keys.length, 'keys heard').toBeGreaterThan(8);
  });

  it('stays inside the keys the learner has chosen', () => {
    const only = [3, 8];
    for (let seed = 0; seed < 25; seed += 1) {
      const q = degree.generate(context(3, seed * 97, { settings: { ...settings, keys: only } }));
      expect(only, `#${seed}`).toContain(q!.keyPc);
    }
  });
});

describe('nothing in the question names a pitch', () => {
  it('answers by number, never by letter', () => {
    const letters = new Set(PITCH_CLASSES.flatMap((pc) => [
      pcName(pc, 'sharp'), pcName(pc, 'flat'),
    ]));
    for (const d of [1, 3, 5]) {
      for (const { q, where } of asked(d, 10)) {
        for (const field of q.fields) {
          for (const o of field.options) {
            expect(letters.has(o.label), `${where} offers the note name ${o.label}`).toBe(false);
            expect(o.label, `${where} offers a degree`).toBe(DEGREE_NAMES[Number(o.id)]);
          }
        }
      }
    }
  });

  it('asks the same question in every key, so the words give nothing away', () => {
    for (const d of [1, 3, 5]) {
      const prompts = uniq([...asked(d, 40)]
        .map(({ q }) => `${q.prompt.title} / ${q.prompt.sub ?? ''}`));
      // One wording across forty draws in a dozen keys. A prompt that named
      // the key, or the note, or spelled either, would differ between them.
      expect(prompts, `level ${d} says one thing`).toHaveLength(1);
      expect(prompts[0], `level ${d} spells nothing`).not.toMatch(/[♯♭]/);
    }
  });

  it('hands back the tonic as the hint, not a fixed reference pitch', () => {
    // The key-centre exercise sounds a reference C, because naming an
    // absolute pitch is what it asks for. Here the answer is a number, so
    // the help worth giving is home again — the thing you count from.
    for (const { q, where } of asked(3, 20)) {
      expect(q.hint!.label, where).toBe('Tonic');
      const perf = new FakePerformer();
      q.hint!.play(perf.asPerformer());
      expect(perf.notes.length, `${where} sounds one note`).toBe(1);
      expect(mod(perf.notes[0].midi, 12), `${where} sounds home`).toBe(q.keyPc);
    }
  });
});

describe('the reveal teaches rather than marks', () => {
  it('names the degree, the key and the note, spelled the learner’s way', () => {
    const flats = { ...settings, accidental: 'flat' as const };
    const q = degree.generate(context(5, 11, { settings: flats }))!;
    for (const field of q.fields) {
      const d = Number(q.correct[field.key]);
      expect(q.reveal.notes, `the ${DEGREE_NAMES[d]} is attached to its note`)
        .toContain(`${DEGREE_NAMES[d]} = ${pcName(mod(q.keyPc! + d, 12), 'flat')}`);
    }
    expect(q.reveal.detail, 'says which key and which cadence').toMatch(/major {2}·/);
  });

  it('writes the note on the letter the degree sits on', () => {
    // The third of A major is a C♯. Printing it as a D♭ under a heading
    // that says "A major" teaches a spelling that has to be unlearned.
    for (const { q, where } of asked(3, 40)) {
      const d = Number(q.correct.d0);
      expect(q.reveal.notes, `${where} in ${q.keyPc}`)
        .toBe(`${DEGREE_NAMES[d]} = ${degreeNoteName(q.keyPc!, d, 'both')}`);
    }
    const a = degree.generate(context(2, 3, { settings: { ...settings, keys: [9] } }))!;
    expect(a.reveal.detail, 'in A major').toContain('A major');
    expect(a.reveal.notes, 'nothing in A major is spelled with a flat')
      .not.toMatch(/[A-G]♭/);
  });

  it('keeps bare numbers apart, so two degrees are not read as one', () => {
    // '7' and '2' set side by side with spaces between them is seventy-two.
    for (const { q, where } of asked(5, 12)) {
      const degrees = q.fields.map((f) => DEGREE_NAMES[Number(q.correct[f.key])]);
      expect(q.reveal.heading, where).toBe(degrees.join(' · '));
      expect(q.reveal.notes, `${where} separates its pairs`)
        .toBe(q.fields
          .map((f) => {
            const d = Number(q.correct[f.key]);
            return `${DEGREE_NAMES[d]} = ${degreeNoteName(q.keyPc!, d, settings.accidental)}`;
          })
          .join('  ·  '));
    }
  });

  it('plays home and then the notes again, so the answer can be checked by ear', () => {
    for (const { q, spoken, where } of asked(4, 10)) {
      const perf = new FakePerformer();
      q.playReveal!(perf.asPerformer());
      const again = perf.notes.sort((a, b) => a.time - b.time);
      expect(again.length, `${where} replays home plus the notes`).toBe(spoken.length + 1);
      expect(mod(again[0].midi, 12), `${where} starts from home`).toBe(q.keyPc);
      expect(again.slice(1).map((n) => n.midi), `${where} then the notes as heard`)
        .toEqual(spoken.map((n) => n.midi));
    }
  });
});

describe('the question is always a different voice from the comping', () => {
  it('moves the comping aside for a learner who plays vibes', () => {
    expect(compingVoice(settings), 'the usual case leaves the voice alone').toBeUndefined();
    expect(compingVoice({ ...settings, instrument: CANDIDATE_VOICE }), 'vibes steps aside')
      .not.toBe(CANDIDATE_VOICE);
  });
});
