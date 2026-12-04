import { describe, expect, it } from 'vitest';
import { HEARD_IN, heardIn, refLabel, searchUrl } from './repertoire';
import { PROGRESSIONS } from './progressions';
import { getExerciseType } from '../exercises/registry';
import { defaultSettings } from '../session/settings';
import { makeRng } from '../lib/rng';

/**
 * The tunes behind the progressions.
 *
 * Recognising a ii–V–I played by this app's synth does not reliably carry to
 * a record, and the usual symptom is knowing a progression by one signature
 * chord rather than by where the bass went. Naming the tunes is the bridge.
 * What these tests guard is that the bridge goes somewhere: every reference
 * attached to a progression that exists, every gap deliberate, and every
 * link a search rather than a recording that will rot.
 */

const ids = new Set(PROGRESSIONS.map((p) => p.id));

/**
 * The progressions the 3 Dec 2026 review left open.
 *
 * Four of them it marked "to find"; I–IV–V–I it did not raise, being a
 * cadence rather than a device anyone goes looking for. Listed rather than
 * tolerated, so that filling one in is a deliberate act and adding a
 * progression without a tune is caught.
 */
const STILL_TO_FIND = [
  'I-IV-V-I', 'deceptive', 'V-of-IV', 'bVI-bVII-I', 'descending-turnaround',
];

describe('every tune named is attached to a progression that exists', () => {
  it('names no progression the library has not got', () => {
    const unknown = Object.keys(HEARD_IN).filter((id) => !ids.has(id));
    expect(unknown, 'references hanging off nothing').toEqual([]);
  });

  it('leaves a gap only where the review left one', () => {
    const missing = PROGRESSIONS.filter((p) => !heardIn(p.id).length).map((p) => p.id);
    expect(missing.sort(), 'progressions with nowhere to hear them')
      .toEqual([...STILL_TO_FIND].sort());
  });

  it('says something about every tune it names', () => {
    for (const [id, refs] of Object.entries(HEARD_IN)) {
      expect(refs.length, `${id} has references`).toBeGreaterThan(0);
      const labels = refs.map(refLabel);
      expect(new Set(labels).size, `${id} lists each tune once: ${labels.join(', ')}`)
        .toBe(labels.length);
      for (const ref of refs) {
        expect(ref.title.trim(), `${id} has a blank title`).toBeTruthy();
        expect(ref.where ?? 'x', `${id}/${ref.title} has a blank place`).toBeTruthy();
      }
    }
  });
});

describe('the links are searches, and carry nothing but the tune', () => {
  it('searches rather than pointing at one recording', () => {
    for (const refs of Object.values(HEARD_IN)) {
      for (const ref of refs) {
        const url = searchUrl(ref);
        if (ref.generic) {
          // "Any rhythm-changes bridge" is a true answer and an empty search.
          expect(url, `${ref.title} is a family of tunes, not a link`).toBeNull();
          continue;
        }
        expect(url, ref.title).toMatch(/^https:\/\/www\.youtube\.com\/results\?search_query=/);
        const query = decodeURIComponent(new URL(url!).searchParams.get('search_query')!);
        expect(query, `${ref.title} searches for itself`).toBe(`${ref.title} jazz`);
      }
    }
  });

  it('puts the place in the tune in the text and not in the query', () => {
    const ref = heardIn('backdoor').find((r) => r.title === 'Lady Bird')!;
    expect(ref.where, 'where in the tune').toBe('Fm7–B♭7–C');
    expect(refLabel(ref)).toBe('Lady Bird (Fm7–B♭7–C)');
    expect(searchUrl(ref), 'the chords are not part of the search')
      .toBe('https://www.youtube.com/results?search_query=Lady%20Bird%20jazz');
  });
});

describe('a learner meets them where a miss happens', () => {
  const settings = defaultSettings();

  it('carries them on the reveal of both progression exercises', () => {
    for (const id of ['progression', 'progression-chord']) {
      const type = getExerciseType(id)!;
      let withTunes = 0;
      let asked = 0;
      for (let seed = 0; seed < 120; seed += 1) {
        const q = type.generate({
          rng: makeRng(seed * 71 + 5), difficulty: 3, settings, targetConcepts: [],
        });
        if (!q) continue;
        asked += 1;
        const progression = q.conceptIds
          .find((c) => c.startsWith('progression:'))!
          .slice('progression:'.length);
        expect(q.reveal.heardIn ?? [], `${id}#${seed} ${progression}`)
          .toEqual(heardIn(progression));
        if ((q.reveal.heardIn ?? []).length) withTunes += 1;
      }
      expect(asked, `${id} asked something`).toBeGreaterThan(50);
      // Most questions land on a progression with a tune behind it; the
      // handful that do not are the gaps named above.
      expect(withTunes / asked, `${id}: ${withTunes} of ${asked} named a tune`)
        .toBeGreaterThan(0.7);
    }
  });
});
