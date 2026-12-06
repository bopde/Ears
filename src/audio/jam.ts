import { DRUM, DRUM_INSTRUMENT, drumSeconds } from './instruments';
import type { BassChord, BassStyle, Performer } from './performer';
import type { Voicing } from '../music/voicing';

/**
 * The changes going round, with a rhythm section, until you stop them.
 *
 * Everything else in the app asks a question and waits. This does not ask
 * anything: it is the changes of a tune played over and over at the tempo
 * you set, so you can pick up an instrument and play. The review called it
 * the thing standing between an adaptive naming drill and a bandstand, and
 * it is right — a player who can name a ii–V–I in half a second and has
 * never played over one is not ready to sit in.
 *
 * ── Why it does not own a clock ──────────────────────────────────────────
 * A loop has to keep the audio clock filled ahead of itself: Web Audio is
 * scheduled, not played, so a chorus has to be handed over before it is
 * due. The usual way is a timer inside the loop. This takes `now` from its
 * caller instead and schedules whatever has come close enough.
 *
 * That is a testing decision and it is worth the trade. A loop with its own
 * timer can only be checked by waiting for it, which means a test that
 * takes as long as the music; a loop whose clock is an argument can play a
 * hundred choruses in a millisecond and have every note of them looked at.
 * The caller supplying a real timer is four lines.
 */

/** How far ahead of the clock the loop keeps notes scheduled, in seconds. */
export const JAM_LOOKAHEAD = 1.6;

/** Beats of count-in before the form starts. */
export const COUNT_IN_BEATS = 4;

/** Beats in a bar. Everything here is in four; nothing yet asks otherwise. */
export const BAR_BEATS = 4;

/**
 * The ride pattern, as beats inside a bar.
 *
 * The pattern every jazz drummer plays, and the reason this app has a swing
 * setting: the offbeats are written as plain eighths and the performer's
 * swing warps them where they fall. So the same six positions are a triplet
 * shuffle at full swing and a straight-eighths rock feel at none, without a
 * second pattern to keep in step with the first.
 */
const RIDE_BEATS = [0, 1, 1.5, 2, 3, 3.5] as const;

/** The hi-hat closing on 2 and 4, which is where the time actually lives. */
const HAT_BEATS = [1, 3] as const;

/**
 * How hard each ride stroke lands.
 *
 * The one on 1 a little over the other downbeats, and the "and"s well
 * under them: a ride played flat is a metronome, and the difference between
 * the strokes is what a player hears as the beat rather than as a pulse.
 */
const rideVelocity = (beat: number): number =>
  (beat % 1 !== 0 ? 0.5 : beat === 0 ? 0.85 : 0.72);

export interface JamSpec {
  /** The changes, voiced, as the performer takes them. */
  chords: readonly (BassChord & { voicing: Voicing })[];
  /** How the bass walks them. */
  style: BassStyle;
  approachFromAbove: boolean;
  /** Beats per minute, as the learner set it. */
  tempo: number;
  /** Whether the kit plays. Off is the changes alone, which some prefer. */
  drums: boolean;
}

/** Where the loop has got to, for whatever is drawing it. */
export interface JamPosition {
  /** Beats of count-in left, or 0 once the form has started. */
  countIn: number;
  /** Which time round, from 0. */
  chorus: number;
  /** Beats into the form. */
  beat: number;
  /** Which chord is sounding, as an index into the changes. */
  index: number;
}

export class Jam {
  /** When the count-in starts, or null when stopped. */
  private begun: number | null = null;

  /** How many choruses have been handed to the audio clock. */
  private sent = 0;

  constructor(private perf: Performer, private spec: JamSpec) {}

  get formBeats(): number {
    return this.spec.chords.reduce((n, c) => n + c.beats, 0);
  }

  get beatSeconds(): number {
    return 60 / this.spec.tempo;
  }

  get formSeconds(): number {
    return this.formBeats * this.beatSeconds;
  }

  /** When the first chord lands, which is after the count-in. */
  get downbeat(): number | null {
    return this.begun === null ? null : this.begun + COUNT_IN_BEATS * this.beatSeconds;
  }

  get playing(): boolean {
    return this.begun !== null;
  }

  /** How many choruses have been scheduled so far. */
  get chorusesSent(): number {
    return this.sent;
  }

  /**
   * Takes the device's audio and schedules the count-in and the first
   * chorus. Everything after that is `tick`.
   */
  start(): void {
    this.perf.configure({ tempo: this.spec.tempo });
    // A beat of slack before the count-in, so the first click is not
    // fighting whatever the browser is doing with the tap that started it.
    this.begun = this.perf.origin() + 0.1;
    this.sent = 0;
    if (this.spec.drums) this.countIn(this.begun);
    this.tick(this.perf.now());
  }

  /**
   * Schedules anything that has come within the lookahead window.
   *
   * Idempotent in the sense that matters: calling it twice at the same
   * moment schedules nothing twice, because what has been sent is counted
   * rather than worked out from the clock.
   */
  tick(now: number): void {
    const downbeat = this.downbeat;
    if (downbeat === null) return;
    while (downbeat + this.sent * this.formSeconds - now < JAM_LOOKAHEAD) {
      this.chorus(downbeat + this.sent * this.formSeconds);
      this.sent += 1;
    }
  }

  /** Gives the audio back and forgets where it was. */
  stop(): void {
    this.begun = null;
    this.sent = 0;
    this.perf.stop();
  }

  /**
   * Where the music is at `now`, or null when it is not playing.
   *
   * During the count-in `countIn` counts down 4, 3, 2, 1 and the rest of
   * the fields describe the chorus about to start, so a caller can draw the
   * first chord while the clicks go by.
   */
  position(now: number): JamPosition | null {
    const downbeat = this.downbeat;
    if (downbeat === null) return null;
    const into = (now - downbeat) / this.beatSeconds;
    if (into < 0) {
      return { countIn: Math.max(1, Math.ceil(-into)), chorus: 0, beat: 0, index: 0 };
    }
    const chorus = Math.floor(into / this.formBeats);
    const beat = into - chorus * this.formBeats;
    return { countIn: 0, chorus, beat, index: this.chordAt(beat) };
  }

  /** Which chord is sounding, given a beat inside the form. */
  chordAt(beat: number): number {
    let at = 0;
    for (let i = 0; i < this.spec.chords.length; i++) {
      at += this.spec.chords[i].beats;
      if (beat < at) return i;
    }
    return this.spec.chords.length - 1;
  }

  /** The four clicks before the form, on the hi-hat so nothing rings over it. */
  private countIn(from: number): void {
    for (let beat = 0; beat < COUNT_IN_BEATS; beat += 1) {
      this.perf.hit(
        DRUM.hat, from, beat, drumSeconds(DRUM.hat), beat === 0 ? 0.85 : 0.6,
        { instrument: DRUM_INSTRUMENT },
      );
    }
  }

  /** One time round: the changes, and the kit over however many bars they fill. */
  private chorus(at: number): void {
    this.perf.progression(this.spec.chords, at, {
      style: this.spec.style,
      approachFromAbove: this.spec.approachFromAbove,
    });
    if (this.spec.drums) this.kit(at);
  }

  /**
   * The kit for one chorus.
   *
   * Bars are counted from the top of the form rather than from the top of
   * the tune, so a form whose length is not a whole number of bars — and
   * the library has none, but nothing here depends on that — keeps its ride
   * pattern starting with the changes rather than drifting against them.
   */
  private kit(at: number): void {
    const bars = Math.ceil(this.formBeats / BAR_BEATS);
    for (let bar = 0; bar < bars; bar += 1) {
      for (const beat of RIDE_BEATS) {
        const position = bar * BAR_BEATS + beat;
        if (position >= this.formBeats) break;
        this.perf.hit(
          DRUM.ride, at, position, drumSeconds(DRUM.ride), rideVelocity(beat),
          { instrument: DRUM_INSTRUMENT },
        );
      }
      for (const beat of HAT_BEATS) {
        const position = bar * BAR_BEATS + beat;
        if (position >= this.formBeats) break;
        this.perf.hit(
          DRUM.hat, at, position, drumSeconds(DRUM.hat), 0.62,
          { instrument: DRUM_INSTRUMENT },
        );
      }
    }
  }
}
