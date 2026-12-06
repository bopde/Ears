import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../state';
import { Button, Chip, Disclosure, Segmented, Slider, SwitchRow, TopBar } from '../components/ui';
import { PlayIcon } from '../components/Icons';
import { Jam, type JamPosition } from '../../audio/jam';
import { Performer } from '../../audio/performer';
import { referenceVoicings, styleForMode } from '../../audio/reference';
import { PROGRESSIONS, onTheChart, type ProgressionDef } from '../../music/progressions';
import { PITCH_CLASSES, keyName, pcName } from '../../music/pitch';
import { heardIn, refLabel } from '../../music/repertoire';
import { enabledProgressions } from '../../exercises/changes';

/**
 * The changes, going round, with a rhythm section.
 *
 * The one thing the app was missing. Everything else here asks you to name
 * something and waits for an answer; this plays a tune's changes over and
 * over at a tempo you can actually play at, and gets out of the way. The
 * reviewer's word for the gap was the bandstand: knowing that was a ii–V–I
 * and having played over one are different skills, and only the second one
 * is any use when someone counts off.
 *
 * The screen is a chart. The chords are the ones the cheat sheet draws, in
 * the order they go by, with the one sounding now lit up — so a player can
 * look down at where they are rather than count bars in their head, which is
 * what everyone does for the first few months anyway.
 */

/** How often the loop is asked to top up the clock, in milliseconds. */
const TICK_MS = 50;

/** How the comping is voiced. Shells, which is what a left hand plays. */
const JAM_VOICING = 'shell';

const TEMPO_MARKS = [70, 100, 140, 180];

export function JamScreen({ onBack }: { onBack: () => void }) {
  const { settings, updateSettings, performer, unlockAudio } = useApp();
  const [where, setWhere] = useState<JamPosition | null>(null);
  const jam = useRef<Jam | null>(null);

  const def: ProgressionDef = useMemo(
    () => PROGRESSIONS.find((p) => p.id === settings.jamProgression) ?? PROGRESSIONS[0],
    [settings.jamProgression],
  );
  const tonality = def.tonality === 'minor' ? 'minor' : 'major';

  // The very chords the cheat sheet would draw for this tune in this key, so
  // what is on the screen is what is in the speakers — at the lengths a chart
  // prints rather than the compressed ones a question is asked in.
  const chart = useMemo(
    () => onTheChart(def, referenceVoicings(def, settings.jamKey, JAM_VOICING, settings.accidental)),
    [def, settings.jamKey, settings.accidental],
  );

  const formBeats = chart.reduce((n, c) => n + c.beats, 0);

  /**
   * What is on offer, whole tunes first.
   *
   * The library's own order puts the cadences at the top, which is right for
   * a cheat sheet: that is the order you learn them in. It is wrong here. A
   * ii–V–I going round for five minutes is a drill, and the forms someone
   * opened this screen to play over — the blues, rhythm changes, a modal
   * vamp — were at the bottom of a list of forty-five.
   */
  const tunes = useMemo(() => {
    const pool = enabledProgressions(settings);
    const rank = (p: ProgressionDef) =>
      (p.tags.includes('whole-form') ? 0
        : p.tags.includes('form') ? 1
          : p.chords.length >= 4 ? 2 : 3);
    return [...pool].sort((a, b) => rank(a) - rank(b));
  }, [settings]);

  const stop = useCallback(() => {
    jam.current?.stop();
    jam.current = null;
    setWhere(null);
  }, []);

  // Leaving the screen stops the band. A loop that kept going after the back
  // button would be a bug you could only fix by closing the tab.
  useEffect(() => stop, [stop]);
  // And so does changing the tune, the key or the tempo: the loop has already
  // handed the next chorus to the audio clock, so the only honest thing is to
  // start again rather than let a bar of the old tune arrive after the new.
  useEffect(() => { stop(); }, [stop, def, settings.jamKey, settings.jamTempo, settings.jamDrums]);

  const start = useCallback(async () => {
    await unlockAudio();
    const next = new Jam(performer, {
      chords: Performer.changes(chart, chart.map((c) => c.voicing)),
      style: 'walking',
      approachFromAbove: false,
      tempo: settings.jamTempo,
      drums: settings.jamDrums,
    });
    jam.current = next;
    next.start();
    setWhere(next.position(performer.now()));
  }, [chart, performer, settings.jamDrums, settings.jamTempo, unlockAudio]);

  // One timer, doing both jobs: topping the audio clock up and moving the
  // highlight along. They are the same question — where has the clock got to —
  // asked by the ear and by the eye.
  useEffect(() => {
    if (!where) return undefined;
    const id = window.setInterval(() => {
      const live = jam.current;
      if (!live) return;
      const now = performer.now();
      live.tick(now);
      setWhere(live.position(now));
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [performer, where !== null]);

  const playing = where !== null;
  const songs = heardIn(def.id);

  return (
    <div className="stack">
      <TopBar title="Play along" onBack={onBack} />

      <section className="card stack stack--tight">
        <div>
          <div className="eyebrow">{def.name}</div>
          <div className="small faint">
            {keyName(settings.jamKey, tonality)} {tonality} · {settings.jamTempo} bpm ·{' '}
            {Math.ceil(formBeats / 4)} bars
          </div>
        </div>

        <div className={`chart${playing ? ' chart--live' : ''}`}>
          {chart.map((c, i) => (
            <div
              key={i}
              className={`chart__cell${playing && where.countIn === 0 && where.index === i
                ? ' chart__cell--on' : ''}`}
            >
              <span className="chart__symbol">{c.symbol}</span>
              <span className="chart__roman">{c.roman}</span>
            </div>
          ))}
        </div>

        {/* The count-in, the chorus number, or what the tune is: one line that
            tells a player the thing they most need at that moment. */}
        <div className="jamstate">
          {!playing && <span className="small muted">{def.blurb ?? 'Tap play and come in.'}</span>}
          {playing && where.countIn > 0 && (
            <span className="jamstate__count" aria-live="off">{where.countIn}</span>
          )}
          {playing && where.countIn === 0 && (
            <span className="small muted">
              Chorus {where.chorus + 1} · bar {Math.floor(where.beat / 4) + 1} of{' '}
              {Math.ceil(formBeats / 4)}
            </span>
          )}
        </div>

        <Button variant={playing ? 'default' : 'primary'} size="lg" block
          onClick={() => (playing ? stop() : void start())}>
          {playing ? 'Stop' : <><PlayIcon size={16} /> Play along</>}
        </Button>
      </section>

      {songs.length > 0 && (
        <p className="small faint">
          Heard in {songs.map(refLabel).join(', ')}.
        </p>
      )}

      <Disclosure title="Tune" summary={def.name}>
        <div className="row row--wrap" style={{ gap: '0.3rem' }}>
          {tunes.map((p) => (
            <Chip
              key={p.id}
              on={p.id === def.id}
              onClick={() => updateSettings({ jamProgression: p.id })}
            >
              {p.short}
            </Chip>
          ))}
        </div>
      </Disclosure>

      <Disclosure title="Key" summary={keyName(settings.jamKey, tonality)}>
        <div className="row row--wrap" style={{ gap: '0.3rem' }}>
          {PITCH_CLASSES.map((pc) => (
            <Chip
              key={pc}
              on={pc === settings.jamKey}
              onClick={() => updateSettings({ jamKey: pc })}
            >
              {pcName(pc, settings.accidental)}
            </Chip>
          ))}
        </div>
      </Disclosure>

      <section className="card stack stack--tight">
        <Slider
          label="Tempo"
          min={60}
          max={220}
          step={1}
          value={settings.jamTempo}
          onChange={(tempo) => updateSettings({ jamTempo: tempo })}
          format={(v) => `${v} bpm`}
        />
        <Segmented
          value={TEMPO_MARKS.includes(settings.jamTempo) ? settings.jamTempo : 0}
          options={TEMPO_MARKS.map((t) => ({ value: t, label: String(t) }))}
          onChange={(tempo) => updateSettings({ jamTempo: tempo })}
          ariaLabel="Tempo"
        />
        <SwitchRow
          label="Drums"
          hint="Ride and hi-hat, swung as far as the Swing setting says. Off leaves the
            changes and the bass."
          on={settings.jamDrums}
          onChange={(jamDrums) => updateSettings({ jamDrums })}
        />
      </section>

      <p className="small faint">
        Voiced in {styleForMode(JAM_VOICING)} shapes with a walking bass, which is what a
        rhythm section plays behind a soloist. Changing anything above stops the band.
      </p>
    </div>
  );
}
