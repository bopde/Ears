import { describe, expect, it } from 'vitest';
import { referenceVoicings } from '../audio/reference';
import { PROGRESSIONS, requireProgression } from './progressions';
import { inversionIndex } from './voicing';
import { PITCH_CLASSES, type PitchClass } from './pitch';
import { mod } from '../lib/util';

/**
 * Whether the voice-led mode voice-leads.
 *
 * It did not. The cheat sheet's "Close, voice-led" played a ii–V–I as
 * D F A C E, G B D F A, C E G B D — root position three times, with the
 * G7 jumping down a fourth to get there. Not because the ranking
 * preferred it but because nothing else was built: every extension was
 * forced above the whole stack and at least eleven semitones above the
 * bottom note, which put all but the root-position shapes out of the
 * register.
 */

/** Mean semitones each voice moves from one chord to the next. */
function movement(chords: ReadonlyArray<{ notes: readonly number[] }>): number {
  let total = 0;
  let voices = 0;
  for (let i = 1; i < chords.length; i++) {
    for (const n of chords[i].notes) {
      let best = Infinity;
      for (const p of chords[i - 1].notes) best = Math.min(best, Math.abs(n - p));
      total += best;
      voices += 1;
    }
  }
  return voices ? total / voices : 0;
}

const library = () => PROGRESSIONS.flatMap((def) =>
  PITCH_CLASSES.map((tonic) => ({ def, tonic: tonic as PitchClass })));

describe('the voice-led mode moves as little as it can', () => {
  it('moves each voice half as far as root position does', () => {
    let led = 0;
    let root = 0;
    let n = 0;
    for (const { def, tonic } of library()) {
      led += movement(referenceVoicings(def, tonic, 'voice-led', 'both'));
      root += movement(referenceVoicings(def, tonic, 'root', 'both'));
      n += 1;
    }
    const where = `${(led / n).toFixed(2)} semitones a voice against `
      + `${(root / n).toFixed(2)} in root position`;
    expect(led / n, where).toBeLessThan((root / n) * 0.6);
  });

  it('gets there by inverting, in most of the library', () => {
    let inverted = 0;
    let n = 0;
    for (const { def, tonic } of library()) {
      const chords = referenceVoicings(def, tonic, 'voice-led', 'both');
      if (chords.some((c) => inversionIndex(c.chord, c.voicing) > 0)) inverted += 1;
      n += 1;
    }
    expect(inverted / n, `${((inverted / n) * 100).toFixed(0)}% contain an inversion`)
      .toBeGreaterThan(0.6);
  });

  it('plays the ii–V–I without the fourth leap it used to', () => {
    const chords = referenceVoicings(requireProgression('ii-V-I'), 0, 'voice-led', 'both');
    const degrees = chords.map((c) =>
      c.notes.map((m) => mod(m - c.chord.rootPc, 12)).join(' '));
    // The Dm9 states itself from the root with its 9th on top, and then
    // the hand stays where it is: the G7 is its own second inversion and
    // every voice but one is a note the Dm9 was already holding.
    expect(degrees[0], 'Dm9 in root position with the 9 on top').toBe('0 3 7 10 2');
    expect(chords[1].notes.filter((m) => chords[0].notes.includes(m)).length,
      `G7 ${chords[1].notes} after Dm7 ${chords[0].notes}`).toBeGreaterThanOrEqual(3);
    expect(inversionIndex(chords[1].chord, chords[1].voicing), 'and it inverts to do it')
      .toBeGreaterThan(0);
  });
});

describe('and stays playable doing it', () => {
  it('never opens a gap of more than an octave inside a voicing', () => {
    const wide: string[] = [];
    for (const { def, tonic } of library()) {
      for (const chord of referenceVoicings(def, tonic, 'voice-led', 'both')) {
        for (let i = 1; i < chord.notes.length; i++) {
          const gap = chord.notes[i] - chord.notes[i - 1];
          if (gap > 12) wide.push(`${def.id}/${tonic} ${chord.symbol}: ${chord.notes} (${gap})`);
        }
      }
    }
    expect(wide.slice(0, 5), `${wide.length} voicings split in two`).toEqual([]);
  });

  it('never leaves a colour stranded above the chord', () => {
    // What the old rule did to an F∆7: C E F A with its 9th alone at G5,
    // a tenth above the chord and sounding like a different instrument.
    // It reached eleven semitones and did it to 43 of the 2,010 colour
    // notes in the library; nothing now exceeds nine.
    const stranded: string[] = [];
    for (const { def, tonic } of library()) {
      for (const chord of referenceVoicings(def, tonic, 'voice-led', 'both')) {
        const own = new Set(chord.chord.quality.intervals
          .filter((i) => i < 12)
          .map((i) => mod(chord.chord.rootPc + i, 12)));
        chord.notes.forEach((midi, i) => {
          if (i === 0 || own.has(mod(midi, 12))) return;
          const gap = midi - chord.notes[i - 1];
          if (gap > 10) {
            stranded.push(`${def.id}/${tonic} ${chord.symbol}: ${chord.notes} (${gap})`);
          }
        });
      }
    }
    expect(stranded.slice(0, 5), `${stranded.length} colours left up on their own`).toEqual([]);
  });

  it('keeps the half steps out of the bottom of the voicing', () => {
    // The other way this could have been fixed, and the reason it was not:
    // letting a 9th sit anywhere at all turns a C∆9 into C D E G B, which
    // is a cluster rather than a voicing.
    const muddy: string[] = [];
    for (const { def, tonic } of library()) {
      for (const chord of referenceVoicings(def, tonic, 'voice-led', 'both')) {
        for (let i = 1; i < chord.notes.length; i++) {
          if (chord.notes[i] - chord.notes[i - 1] <= 2 && chord.notes[i - 1] < 60) {
            muddy.push(`${def.id}/${tonic} ${chord.symbol}: ${chord.notes}`);
          }
        }
      }
    }
    expect(muddy.length / (PROGRESSIONS.length * 12), `${muddy.length} low clusters`)
      .toBeLessThan(0.05);
  });
});
