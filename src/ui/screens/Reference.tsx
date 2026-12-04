import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../state';
import { Button, Chip, Segmented, TopBar, clsx } from '../components/ui';
import { PlayIcon } from '../components/Icons';
import type { Performer } from '../../audio/performer';
import {
  intervalNotes, playChordQuality, playInterval, playProgression, playScale,
} from '../../audio/demo';
import {
  REFERENCE_VOICINGS, VOICING_LESSONS, VOICING_SHEET_NOTE, modeForStyle, playComparison, playReference,
  playReferenceChord, referenceBassCaption, referenceDegrees, referenceNoteNames,
  referenceVoicings,
  type ReferenceChord, type ReferenceVoicing, type VoicingLesson,
} from '../../audio/reference';
import {
  CHORD_GROUP_ORDER, CHORD_QUALITIES, chordSymbol, chordToneNames, makeChord,
} from '../../music/chords';
import { INTERVALS, intervalNoteNames } from '../../music/intervals';
import { SCALES, scaleNoteNames } from '../../music/scales';
import {
  PROGRESSIONS, analysisTokens, type AnalysisToken, type ProgressionDef,
} from '../../music/progressions';
import { heardIn } from '../../music/repertoire';
import { HeardIn } from '../components/HeardIn';
import { PITCH_CLASSES, keyName, pcName } from '../../music/pitch';
import { groupBy } from '../../lib/util';

type Tab = 'progressions' | 'voicings' | 'chords' | 'intervals' | 'modes';

const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'progressions', label: 'Progressions' },
  { value: 'voicings', label: 'Voicings' },
  { value: 'chords', label: 'Chords' },
  { value: 'intervals', label: 'Intervals' },
  { value: 'modes', label: 'Modes' },
];

/** The progression a voicing is heard over, when the plain ii–V–I will not do. */
const DEMO_FALLBACK = 'ii-V-I';

const TONALITY_LABEL: Record<string, string> = {
  major: 'Major key',
  minor: 'Minor key',
  modal: 'Modal',
};

const PARENT_LABEL: Record<string, string> = {
  major: 'Church modes',
  'melodic minor': 'Melodic minor',
  'harmonic minor': 'Harmonic minor',
  symmetric: 'Symmetrical',
  other: 'Other',
};

/** One playable entry. The whole row is the button; nothing else is clickable. */
/** Solid down a fifth, dashed down a half step. */
const ARROW = { fifth: '\u2192', half: '\u21e2' } as const;

/**
 * The one-line analysis, with each ii–V underlined rather than bracketed.
 *
 * A bracket is a drawn mark, and on one line of running text an underline
 * is the drawing that fits: it joins the two chords without needing two
 * characters' worth of room between them.
 */
function AnalysisLine({ def }: { def: ProgressionDef }) {
  const tokens = analysisTokens(def);
  // Grouped before it is drawn: the underline has to run under both chords
  // of a ii–V and the dash between them, or it reads as two marks.
  const groups: AnalysisToken[][] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].pair && tokens[i + 1]) {
      groups.push([tokens[i], tokens[i + 1]]);
      i += 1;
    } else {
      groups.push([tokens[i]]);
    }
  }
  const chord = (token: AnalysisToken) => (
    <>
      {token.roman}
      {token.note && <span className="refanalysis__note"> ({token.note})</span>}
    </>
  );
  return (
    <span className="refanalysis">
      {groups.map((group, i) => (
        <Fragment key={i}>
          <span className={clsx(group.length > 1 && 'refanalysis__pair')}>
            {group.map((token, k) => (
              <Fragment key={k}>
                {chord(token)}
                {k < group.length - 1 && (
                  <span className="refanalysis__join"> {token.join} </span>
                )}
              </Fragment>
            ))}
          </span>
          {group[group.length - 1].join && (
            <span className="refanalysis__join"> {group[group.length - 1].join} </span>
          )}
        </Fragment>
      ))}
    </span>
  );
}

function Row({
  title,
  concrete,
  detail,
  blurb,
  active,
  onPlay,
}: {
  title: string;
  concrete: string;
  detail?: ReactNode;
  blurb?: string;
  active: boolean;
  onPlay: () => void;
}) {
  return (
    <button
      type="button"
      className={clsx('refrow', active && 'refrow--on')}
      onClick={onPlay}
      aria-label={`Play ${title}`}
    >
      <span className="refrow__body">
        <span className="refrow__title">{title}</span>
        <span className="refrow__concrete">{concrete}</span>
        {detail && <span className="refrow__detail">{detail}</span>}
        {blurb && <span className="refrow__blurb">{blurb}</span>}
      </span>
      <span className="refrow__play">
        <PlayIcon size={16} />
      </span>
    </button>
  );
}

/**
 * One chord of a progression, with the notes that will sound.
 *
 * The notes come from the same call that schedules the audio, so what is read
 * here is what is heard — the bass marked separately, because which note is
 * underneath is the thing the display exists to settle.
 */
function ChordCard({
  item,
  accidental,
  pair,
  active,
  onPlay,
}: {
  item: ReferenceChord;
  accidental: 'sharp' | 'flat' | 'both';
  /** Which half of a bracketed ii–V this card is, where it is one. */
  pair?: 'start' | 'end';
  active: boolean;
  onPlay: () => void;
}) {
  const names = referenceNoteNames(item, accidental);
  return (
    <button
      type="button"
      className={clsx(
        'refchord',
        active && 'refchord--on',
        pair === 'start' && 'refchord--pairStart',
        pair === 'end' && 'refchord--pairEnd',
      )}
      onClick={onPlay}
      aria-label={`Play ${item.symbol} alone`}
    >
      <span className="refchord__symbol">{item.symbol}</span>
      <span className="refchord__roman">
        {item.keyLabel && <span className="refchord__key">{item.keyLabel}: </span>}
        {item.roman}
        {item.marks.arrow && (
          <span className="refchord__arrow" aria-hidden>{` ${ARROW[item.marks.arrow]}`}</span>
        )}
        {item.marks.note && <span className="refchord__note"> {item.marks.note}</span>}
      </span>
      {/* Highest first, the way the stack is read off a keyboard, with the
          degree each note is playing beside it. */}
      <span className="refchord__notes">
        {[...names.notes].reverse().map((n, i) => (
          <span key={`${n.name}-${i}`} className="refchord__note">
            <span className="refchord__noteName">{n.name}</span>
            <span className="refchord__degree">{n.degree}</span>
          </span>
        ))}
      </span>
      <span className="refchord__bass">
        {names.bass.length === 0 && '—'}
        {names.bass.map((b, i) => (
          <span key={i} className={clsx('refbass', b.role !== 'root' && 'refbass--passing')}>
            <span className="refchord__noteName">{b.name}</span>
            {/* A chord tone says which degree it is; a note that is only
                passing through says what it is doing instead. */}
            <span className="refchord__degree">
              {b.role === 'root' || b.role === 'fifth' ? b.degree : b.tag}
            </span>
          </span>
        ))}
      </span>
    </button>
  );
}

/**
 * One voicing, taught.
 *
 * What it is, where a player reaches for it, and the degrees it actually
 * sounds over a set of changes — then the same changes as basic chords and
 * in the voicing, back to back, which is the part that does the teaching.
 */
function VoicingCard({
  lesson,
  chords,
  demo,
  playing,
  onPlay,
  onCompare,
}: {
  lesson: VoicingLesson;
  chords: ReferenceChord[];
  demo: string;
  playing: string | null;
  onPlay: () => void;
  onCompare: () => void;
}) {
  return (
    <section className="card stack stack--tight">
      <div className="row row--between">
        <span className="refvoice__title">{lesson.label}</span>
        <span className="small faint">{demo}</span>
      </div>
      <dl className="refvoice__facts">
        <dt>What it is</dt>
        <dd>{lesson.blurb}</dd>
        {lesson.use && (
          <>
            <dt>When to use it</dt>
            <dd>{lesson.use}</dd>
          </>
        )}
        {lesson.detail && (
          <>
            <dt>Worth knowing</dt>
            <dd>{lesson.detail}</dd>
          </>
        )}
      </dl>
      <div className="refdegrees">
        {chords.map((c, i) => (
          <span key={i} className="refdegrees__item">
            <span className="refdegrees__chord">
              {c.symbol}
              {/* Which of the two rootless shapes this chord took. The degrees
                  below say the same thing; the letter is what a player calls it. */}
              {c.voicing.form && <span className="refdegrees__form">{c.voicing.form}</span>}
            </span>
            <span className="refdegrees__line">{referenceDegrees(c).join('  ')}</span>
          </span>
        ))}
      </div>
      <div className="row" style={{ gap: '0.4rem' }}>
        <Button size="sm" onClick={onPlay}>
          <PlayIcon size={14} />
          {playing === `voicing-${lesson.id}` ? 'Playing' : 'Play'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCompare}>
          {playing === `compare-${lesson.id}` ? 'Comparing' : 'Compare with the basic chords'}
        </Button>
      </div>
    </section>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card stack stack--tight">
      <div className="eyebrow">{title}</div>
      <div>{children}</div>
    </section>
  );
}

/**
 * The cheat sheet: everything the exercises draw on, in any key, with a play
 * button on each. It is the other half of an ear trainer — somewhere to go and
 * check what a thing actually sounds like, or to play along with it.
 */
export function Reference({ onBack }: { onBack: () => void }) {
  const { settings, updateSettings, performer, unlockAudio } = useApp();
  const [tab, setTab] = useState<Tab>('progressions');
  const [playing, setPlaying] = useState<string | null>(null);
  const [roll, setRoll] = useState(false);
  const key = settings.referenceKey;
  const accidental = settings.accidental;
  const voicing: ReferenceVoicing = settings.referenceVoicing;

  // One pending timer at a time, cancelled on the way out so a demo started
  // just before leaving the cheat sheet cannot set state on a gone screen.
  const clearTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      performer.stop();
      if (clearTimer.current !== null) window.clearTimeout(clearTimer.current);
    },
    [performer],
  );

  const play = async (id: string, run: (perf: Performer) => number) => {
    // Safari will not start audio outside a gesture, and this is the gesture.
    await unlockAudio();
    performer.stop();
    performer.configure({
      instrument: settings.instrument,
      tempo: settings.tempo,
      swing: settings.swing,
    });
    const seconds = run(performer);
    setPlaying(id);
    if (clearTimer.current !== null) window.clearTimeout(clearTimer.current);
    clearTimer.current = window.setTimeout(
      () => setPlaying((current) => (current === id ? null : current)),
      Math.max(300, seconds * 1000),
    );
  };

  const progressionGroups = useMemo(() => groupBy(PROGRESSIONS, (p) => p.tonality), []);
  const chordGroups = useMemo(() => groupBy(CHORD_QUALITIES, (q) => q.group), []);
  const modeGroups = useMemo(() => groupBy(SCALES, (s) => s.parent), []);

  return (
    <div className="stack">
      <TopBar title="Cheat sheet" onBack={onBack} />

      <div className="refcontrols stack stack--tight">
        <Segmented value={tab} options={TABS} onChange={setTab} ariaLabel="Section" />
        <div className="field">
          <div className="field__label">
            <span>{tab === 'intervals' ? 'From' : 'Key'}</span>
            <span>{keyName(key)}</span>
          </div>
          <div className="row row--wrap" style={{ gap: '0.3rem' }}>
            {PITCH_CLASSES.map((pc) => (
              <Chip key={pc} on={pc === key} onClick={() => updateSettings({ referenceKey: pc })}>
                {pcName(pc, accidental)}
              </Chip>
            ))}
          </div>
        </div>
      </div>

      {tab === 'progressions' && (
        <section className="card stack stack--tight">
          <div className="eyebrow">Voicing</div>
          <div className="row row--wrap" style={{ gap: '0.3rem' }}>
            {REFERENCE_VOICINGS.map((v) => (
              <Chip
                key={v.id}
                on={v.id === voicing}
                onClick={() => updateSettings({ referenceVoicing: v.id })}
              >
                {v.short}
              </Chip>
            ))}
          </div>
          <p className="small faint" style={{ marginTop: '0.1rem' }}>
            {REFERENCE_VOICINGS.find((v) => v.id === voicing)?.blurb}
          </p>
          <p className="small faint">{VOICING_SHEET_NOTE}</p>
          <label className="refroll">
            <input
              type="checkbox"
              checked={roll}
              onChange={(e) => setRoll(e.currentTarget.checked)}
            />
            <span>Roll a single chord from the bass</span>
          </label>
          {/* Said once, at the top of the tab the marks appear on. Three
              marks is the whole system, and a reader who has met them
              before does not need the line again under every card. */}
          <div className="reflegend">
            <span><span className="reflegend__mark reflegend__mark--pair" /> ii–V pair</span>
            <span><span className="reflegend__mark">→</span> resolves down a 5th</span>
            <span><span className="reflegend__mark">⇢</span> resolves down a half step</span>
          </div>
        </section>
      )}

      {tab === 'progressions' &&
        (['major', 'minor', 'modal'] as const).map((tonality) => {
          const items = progressionGroups.get(tonality) ?? [];
          if (!items.length) return null;
          return (
            <Group key={tonality} title={TONALITY_LABEL[tonality]}>
              {items.map((def) => {
                const chords = referenceVoicings(def, key, voicing, accidental);
                return (
                  <div key={def.id} className="refprog">
                    <Row
                      title={def.name}
                      concrete={chords.map((c) => c.symbol).join('  |  ')}
                      detail={<AnalysisLine def={def} />}
                      blurb={def.blurb}
                      active={playing === def.id}
                      onPlay={() =>
                        void play(def.id, (perf) => playProgression(perf, def, key, voicing))}
                    />
                    {/* Outside the row, not in it: the row is a button and
                        a link inside a button is neither. */}
                    <HeardIn refs={heardIn(def.id)} />
                    {def.voicing && modeForStyle(def.voicing) !== voicing && (
                      <button
                        type="button"
                        className="refsuggest"
                        onClick={() =>
                          void play(`${def.id}-rec`, (perf) =>
                            playReference(
                              perf,
                              referenceVoicings(def, key, modeForStyle(def.voicing!), accidental),
                            ))}
                      >
                        <PlayIcon size={12} />
                        <span className="refsuggest__name">
                          {REFERENCE_VOICINGS.find((v) => v.id === modeForStyle(def.voicing!))?.label}
                        </span>
                        <span className="refsuggest__degrees">
                          {referenceVoicings(def, key, modeForStyle(def.voicing!), accidental)
                            .map((c) => referenceDegrees(c).join(' '))
                            .join('  ·  ')}
                        </span>
                      </button>
                    )}
                    <p className="refbasscaption">{referenceBassCaption(voicing)}</p>
                    <div className="refchords">
                      {chords.map((item, i) => (
                        <ChordCard
                          key={`${def.id}-${i}`}
                          item={item}
                          accidental={accidental}
                          pair={item.marks.pair ? 'start' : chords[i - 1]?.marks.pair ? 'end' : undefined}
                          active={playing === `${def.id}-${i}`}
                          onPlay={() =>
                            void play(`${def.id}-${i}`, (perf) =>
                              playReferenceChord(perf, item, { roll }))}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </Group>
          );
        })}

      {tab === 'voicings' &&
        VOICING_LESSONS.map((lesson) => {
          const def = PROGRESSIONS.find((p) => p.id === (lesson.demo ?? DEMO_FALLBACK))
            ?? PROGRESSIONS[0];
          const chords = referenceVoicings(def, key, lesson.id, accidental);
          return (
            <VoicingCard
              key={lesson.id}
              lesson={lesson}
              chords={chords}
              demo={`${def.short} in ${keyName(key, def.tonality === 'minor' ? 'minor' : 'major')}`}
              playing={playing}
              onPlay={() =>
                void play(`voicing-${lesson.id}`, (perf) => playReference(perf, chords))}
              onCompare={() =>
                void play(`compare-${lesson.id}`, (perf) =>
                  playComparison(perf, def, key, lesson.id))}
            />
          );
        })}

      {tab === 'chords' &&
        CHORD_GROUP_ORDER.map((group) => {
          const items = chordGroups.get(group) ?? [];
          if (!items.length) return null;
          return (
            <Group key={group} title={group}>
              {items.map((quality) => (
                <Row
                  key={quality.id}
                  title={`${chordSymbol(makeChord(key, quality.id), accidental)} — ${quality.name}`}
                  concrete={chordToneNames(makeChord(key, quality.id), accidental).join('  ')}
                  blurb={quality.blurb}
                  active={playing === quality.id}
                  onPlay={() => void play(quality.id, (perf) => playChordQuality(perf, quality, key))}
                />
              ))}
            </Group>
          );
        })}

      {tab === 'intervals' &&
        (
          [
            ['Simple', INTERVALS.filter((i) => i.semitones <= 12)],
            ['Compound', INTERVALS.filter((i) => i.semitones > 12)],
          ] as const
        ).map(([title, items]) =>
          items.length ? (
            <Group key={title} title={title}>
              {items.map((interval) => {
                const [lo, hi] = intervalNotes(interval, key);
                const named = intervalNoteNames(interval, lo, hi, accidental);
                return (
                  <Row
                    key={interval.id}
                    title={interval.name}
                    concrete={`${named.lower}  →  ${named.upper}`}
                    detail={`${interval.semitones} semitone${interval.semitones === 1 ? '' : 's'}`}
                    blurb={interval.blurb}
                    active={playing === interval.id}
                    onPlay={() => void play(interval.id, (perf) => playInterval(perf, interval, key))}
                  />
                );
              })}
            </Group>
          ) : null,
        )}

      {tab === 'modes' &&
        (['major', 'melodic minor', 'harmonic minor', 'symmetric', 'other'] as const).map(
          (parent) => {
            const items = modeGroups.get(parent) ?? [];
            if (!items.length) return null;
            return (
              <Group key={parent} title={PARENT_LABEL[parent]}>
                {items.map((scale) => (
                  <Row
                    key={scale.id}
                    title={`${pcName(key, accidental)} ${scale.name}`}
                    concrete={scaleNoteNames(key, scale, accidental).join('  ')}
                    detail={scale.spelling}
                    blurb={scale.blurb}
                    active={playing === scale.id}
                    onPlay={() => void play(scale.id, (perf) => playScale(perf, scale, key))}
                  />
                ))}
              </Group>
            );
          },
        )}

      <p className="small faint" style={{ textAlign: 'center' }}>
        Everything the exercises draw on. Tap any row to hear it in {keyName(key)}.
      </p>
    </div>
  );
}
