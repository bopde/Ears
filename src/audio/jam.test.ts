import { describe, expect, it } from 'vitest';
import { BAR_BEATS, COUNT_IN_BEATS, JAM_LOOKAHEAD, Jam, type JamSpec } from './jam';
import { DRUM, DRUM_INSTRUMENT, BASS_INSTRUMENT } from './instruments';
import { Performer } from './performer';
import { PROGRESSIONS, realiseProgression } from '../music/progressions';
import { voiceProgression } from '../music/voicing';
import { FakePerformer } from '../test-support';

/**
 * The play-along loop.
 *
 * Everything here moves the clock by hand rather than waiting for one, so a
 * test can sit through forty choruses in no time and look at every note of
 * them. That is the whole reason `Jam` takes `now` as an argument.
 */

const defOf = (id: string) => {
  const def = PROGRESSIONS.find((p) => p.id === id);
  if (!def) throw new Error(`No progression ${id}`);
  return def;
};

function spec(id = 'ii-V-I', over: Partial<JamSpec> = {}): JamSpec {
  const def = defOf(id);
  const realised = realiseProgression(def, 0);
  const voicings = voiceProgression(realised.map((r) => r.chord), { style: 'shell', maxNotes: 4 });
  return {
    chords: Performer.changes(realised, voicings),
    style: 'walking',
    approachFromAbove: false,
    tempo: 120,
    drums: true,
    ...over,
  };
}

/** A jam wound forward to `seconds` of clock, a tick every 50 ms as the UI does. */
function played(jam: Jam, perf: FakePerformer, seconds: number): void {
  jam.start();
  for (let t = perf.clock; t <= seconds; t += 0.05) {
    perf.clock = t;
    jam.tick(t);
  }
}

const drumsOf = (perf: FakePerformer) =>
  perf.notes.filter((n) => n.instrument === DRUM_INSTRUMENT);

describe('a jam goes round until it is stopped', () => {
  it('counts you in before the first chord', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec());
    played(jam, perf, 4);

    const clicks = drumsOf(perf).filter((n) => n.time < jam.downbeat!);
    expect(clicks, 'four clicks before anything else').toHaveLength(COUNT_IN_BEATS);
    expect(clicks.every((n) => n.midi === DRUM.hat), 'on the hat').toBe(true);
    // Nothing of the tune sounds during the count-in: the clicks are the
    // only thing a player hears until the form starts.
    const first = Math.min(...perf.notes.filter((n) => n.instrument !== DRUM_INSTRUMENT)
      .map((n) => n.time));
    expect(first).toBeCloseTo(jam.downbeat!, 6);
  });

  it('keeps the clock filled, and no further', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec());
    jam.start();

    // The count-in goes out at once; the tune is still two bars off, which is
    // further ahead than the loop schedules.
    expect(jam.chorusesSent, 'nothing of the tune yet').toBe(0);
    for (let t = 0; t < 60; t += 0.05) {
      perf.clock = t;
      jam.tick(t);
      const due = jam.downbeat! + (jam.chorusesSent - 1) * jam.formSeconds;
      if (t >= jam.downbeat!) {
        // Always a chorus in hand before the one playing runs out...
        expect(due + jam.formSeconds - t, 'the music never runs dry')
          .toBeGreaterThan(0);
      }
      // ...and never more than that, or a stop would not be a stop.
      expect(due - t, `only ${JAM_LOOKAHEAD}s of music is ever pending`)
        .toBeLessThan(JAM_LOOKAHEAD);
    }
  });

  it('plays the same changes every time round', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec());
    played(jam, perf, 60);

    expect(jam.chorusesSent).toBeGreaterThan(5);
    // The chords recorded in order, chopped into choruses: every chorus has
    // to be the one the learner is reading off the screen.
    const per = jam.chorusesSent === 0 ? 0 : perf.chords.length / jam.chorusesSent;
    expect(per).toBe(spec().chords.length);
    const first = perf.chords.slice(0, per).map((v) => v.notes.join(','));
    for (let c = 1; c < jam.chorusesSent; c += 1) {
      const round = perf.chords.slice(c * per, (c + 1) * per).map((v) => v.notes.join(','));
      expect(round, `chorus ${c + 1} is the same tune`).toEqual(first);
    }
  });

  it('plays the changes end to end with no gap between choruses', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec('blues-12-bar'));
    played(jam, perf, 60);

    const bass = perf.bass.map((b) => b.time).sort((a, b) => a - b);
    const gaps = bass.slice(1).map((t, i) => t - bass[i]);
    // A walking bass plays on every beat; the seam between choruses is a
    // beat like any other, or the loop is a tape being rewound.
    expect(Math.max(...gaps), 'the bass never stops to breathe')
      .toBeLessThanOrEqual(jam.beatSeconds + 1e-6);
  });

  /**
   * Where each drum stroke of one chorus falls, counted in beats from the top
   * of the form.
   *
   * Scheduled times go back through the beat, because that is how a player
   * hears them: a stroke 1.5 beats into the bar is the "and" of two whatever
   * the tempo made of it in seconds.
   */
  const strokes = (perf: FakePerformer, jam: Jam, midi: number, chorus = 1): number[] =>
    drumsOf(perf)
      .filter((n) => n.midi === midi)
      .map((n) => (n.time - jam.downbeat!) / jam.beatSeconds - chorus * jam.formBeats)
      .filter((beat) => beat > -1e-9 && beat < jam.formBeats - 1e-9)
      .map((beat) => Math.round(beat * 4) / 4)
      .sort((a, b) => a - b);

  it('keeps time under the changes, whatever shape the form is', () => {
    // A twelve-bar chorus, and a cell that is two and a half bars long: the
    // kit has to cover the part bar at the end of the second, or a Coltrane
    // cell would go round with the time dropping out every fifth bar.
    for (const id of ['blues-12-bar', 'coltrane-cell']) {
      const perf = new FakePerformer();
      const jam = new Jam(perf.asPerformer(), spec(id));
      played(jam, perf, 40);

      const ride = strokes(perf, jam, DRUM.ride);
      const hat = strokes(perf, jam, DRUM.hat);
      for (let bar = 0; bar * BAR_BEATS < jam.formBeats; bar += 1) {
        expect(ride, `${id}: a ride stroke to start bar ${bar + 1}`)
          .toContain(bar * BAR_BEATS);
      }
      // A stroke that ran past the end of the form would not be heard as a
      // stroke past the end: it would land on the next chorus's downbeat and
      // be heard as the kit hitting twice. So that is what is checked.
      for (const midi of [DRUM.ride, DRUM.hat]) {
        const all = drumsOf(perf).filter((n) => n.midi === midi).map((n) => n.time);
        expect(new Set(all).size, `${id}: the kit never strikes twice at once`)
          .toBe(all.length);
      }
      // And the same strokes every time round, which is what makes it time
      // rather than a drummer having a think.
      for (const chorus of [2, 3]) {
        expect(strokes(perf, jam, DRUM.ride, chorus), `${id}: chorus ${chorus + 1}`)
          .toEqual(ride);
        expect(strokes(perf, jam, DRUM.hat, chorus), `${id}: chorus ${chorus + 1}`)
          .toEqual(hat);
      }
    }
  });

  it('puts the hat on two and four', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec('blues-12-bar'));
    played(jam, perf, 30);

    const hat = strokes(perf, jam, DRUM.hat);
    expect(hat, 'the backbeat, bar after bar')
      .toEqual(Array.from({ length: jam.formBeats / BAR_BEATS }, (_, bar) =>
        [bar * BAR_BEATS + 1, bar * BAR_BEATS + 3]).flat());
    // Which is not where the ride's own downbeats are: a hat doubling the
    // ride is one cymbal, not a kit keeping time two ways.
    expect(strokes(perf, jam, DRUM.ride)).not.toEqual(hat);
  });

  it('can play the changes with no kit at all', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec('ii-V-I', { drums: false }));
    played(jam, perf, 20);

    expect(drumsOf(perf), 'no drums, and no count-in either').toHaveLength(0);
    expect(perf.bass.length, 'the bass still walks').toBeGreaterThan(20);
  });

  it('plays at the tempo it was given', () => {
    for (const tempo of [60, 120, 240]) {
      const perf = new FakePerformer();
      const jam = new Jam(perf.asPerformer(), spec('ii-V-I', { tempo }));
      jam.start();
      expect(perf.tempo, 'the performer is told').toBe(tempo);
      expect(jam.formSeconds).toBeCloseTo((jam.formBeats * 60) / tempo, 6);
    }
  });

  it('stops dead and forgets where it was', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec());
    played(jam, perf, 10);
    const sounded = perf.notes.length;

    jam.stop();
    expect(perf.stops, 'the audio is given back').toBe(1);
    expect(jam.playing).toBe(false);
    expect(jam.position(perf.clock)).toBeNull();

    // And a tick arriving after the stop — the UI's timer has one in flight —
    // schedules nothing at all.
    perf.clock += 1;
    jam.tick(perf.clock);
    expect(perf.notes).toHaveLength(sounded);
  });
});

describe('a jam says where it has got to', () => {
  it('counts the count-in down', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec());
    jam.start();
    const begun = jam.downbeat! - COUNT_IN_BEATS * jam.beatSeconds;

    const seen = [0, 1, 2, 3].map((beat) =>
      jam.position(begun + (beat + 0.5) * jam.beatSeconds)!.countIn);
    expect(seen, 'four, three, two, one').toEqual([4, 3, 2, 1]);
    // And the chord it is about to play is already showing, so a player can
    // read it while the clicks go by.
    expect(jam.position(begun)!.index).toBe(0);
  });

  it('names the chord that is sounding', () => {
    const perf = new FakePerformer();
    const chords = spec('blues-12-bar').chords;
    const jam = new Jam(perf.asPerformer(), spec('blues-12-bar'));
    jam.start();

    let beat = 0;
    for (let i = 0; i < chords.length; i += 1) {
      const at = jam.downbeat! + (beat + 0.01) * jam.beatSeconds;
      const end = jam.downbeat! + (beat + chords[i].beats - 0.01) * jam.beatSeconds;
      expect(jam.position(at)!.index, `chord ${i + 1} at its start`).toBe(i);
      expect(jam.position(end)!.index, `chord ${i + 1} at its end`).toBe(i);
      beat += chords[i].beats;
    }
  });

  it('counts the choruses as they go by', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec());
    jam.start();

    for (const chorus of [0, 1, 2, 7, 40]) {
      const at = jam.downbeat! + (chorus + 0.5) * jam.formSeconds;
      const where = jam.position(at)!;
      expect(where.chorus, `time ${chorus + 1} round`).toBe(chorus);
      expect(where.beat).toBeCloseTo(jam.formBeats / 2, 6);
      expect(where.countIn).toBe(0);
    }
  });
});

describe('the loop sounds like the question it came from', () => {
  it('walks the bass the way the changes were built', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec('ii-V-I', { style: 'root' }));
    played(jam, perf, 20);
    const roots = perf.bass.filter((b) => b.role === 'root');
    // 'root' plays the root and nothing else; 'walking' fills the bar.
    expect(roots.length).toBe(perf.bass.length);

    const walked = new FakePerformer();
    const two = new Jam(walked.asPerformer(), spec('ii-V-I', { style: 'walking' }));
    played(two, walked, 20);
    expect(walked.bass.length, 'a walking line plays more notes')
      .toBeGreaterThan(perf.bass.length * 2);
  });

  it('puts the bass on the bass and the kit on the kit', () => {
    const perf = new FakePerformer();
    const jam = new Jam(perf.asPerformer(), spec());
    played(jam, perf, 15);
    const voices = new Set(perf.notes.map((n) => n.instrument ?? 'chords'));
    expect(voices).toEqual(new Set([BASS_INSTRUMENT, DRUM_INSTRUMENT, 'chords']));
  });
});
