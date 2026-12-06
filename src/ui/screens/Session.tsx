import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useApp, type ExitGuard } from '../state';
import { SessionEngine, type SessionSummary } from '../../session/engine';
import { buildDailyQuestions, dailyNumber, dailySettings } from '../../session/daily';
import { AnswerGrid } from '../components/AnswerGrid';
import { Button, Confirm, TopBar, clsx } from '../components/ui';
import {
  CheckIcon, ChevronIcon, CrossIcon, HintIcon, NextIcon, ReplayIcon,
} from '../components/Icons';
import { formatClock } from '../../lib/util';
import { RevealRows, Sounded } from '../components/AnalysisRows';
import { HeardIn } from '../components/HeardIn';

export function SessionScreen({
  daily,
  onFinish,
  onExit,
  guardExit,
}: {
  /** Day key when this run is the Daily, otherwise null. */
  daily: string | null;
  onFinish: (summary: SessionSummary) => void;
  onExit: () => void;
  /** Lets this screen stop the browser navigating away from a live session. */
  guardExit?: (guard: ExitGuard | null) => void;
}) {
  const { settings, profile, performer, setProfile, audioReady, unlockAudio } = useApp();
  const engineRef = useRef<SessionEngine | null>(null);
  if (!engineRef.current) {
    // The Daily is built from the date alone, under its own fixed settings, so
    // that everyone playing today works through exactly the same ten questions.
    const script = daily ? buildDailyQuestions(daily, settings) : null;
    engineRef.current = new SessionEngine({
      settings: daily ? dailySettings(settings) : settings,
      profile,
      performer,
      onProfileChange: setProfile,
      ...(script && daily ? { script, daily } : {}),
    });
  }
  const engine = engineRef.current;
  const state = useSyncExternalStore(engine.subscribe, engine.getState);
  const finishedRef = useRef(false);

  useEffect(() => {
    engine.start();
    return () => engine.dispose();
  }, [engine]);

  useEffect(() => {
    if (state.phase === 'finished' && state.summary && !finishedRef.current) {
      finishedRef.current = true;
      onFinish(state.summary);
    }
  }, [state.phase, state.summary, onFinish]);

  // Feedback waits for a tap by default: it names the chord, spells it out and
  // lists the notes that sounded, and that is the moment the learning happens.
  // Only when the user has explicitly asked for speed does a correct answer
  // move on by itself, and even then with long enough to read the answer.
  useEffect(() => {
    if (!settings.autoAdvance) return;
    if (state.phase !== 'feedback' || !state.outcome?.correct) return;
    const timer = window.setTimeout(() => engine.next(), 2000);
    return () => window.clearTimeout(timer);
  }, [state.phase, state.outcome, settings.autoAdvance, engine]);

  // Holding the answers back: with the options on screen you can narrow a
  // question down by reading rather than by listening, which is the opposite
  // of the exercise. Keyed by question id so a new question hides them again
  // without needing a reset effect.
  const delay = settings.answerDelay;
  const [shownFor, setShownFor] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const questionId = state.question?.id ?? null;
  const answersShown =
    state.phase === 'feedback' || delay === 0 || (questionId !== null && shownFor === questionId);

  // Folding the answer away: the panel is tall enough — a progression reveal
  // runs to 699 px at 380 px wide — to push the answer buttons out of the
  // scroll window entirely, so you cannot see which one you picked. Keyed by
  // question id like the hold above, so the next question arrives open
  // without a reset effect: a panel that stayed shut would hide the answer
  // from someone who never asked it to.
  const [foldedFor, setFoldedFor] = useState<string | null>(null);
  const folded = questionId !== null && foldedFor === questionId;
  const answerPanelId = 'feedback-answer';

  // Whether this question has been heard at all yet, for the 'audio' setting.
  const playback = useRef<{ id: string | null; heard: boolean }>({ id: null, heard: false });
  if (playback.current.id !== questionId) playback.current = { id: questionId, heard: false };
  useEffect(() => {
    if (state.playing) playback.current.heard = true;
  }, [state.playing]);

  // A fixed wait, counted from the moment the question starts.
  useEffect(() => {
    if (answersShown || questionId === null) return;
    if (typeof delay !== 'number' || delay <= 0) return;
    const endsAt = Date.now() + delay * 1000;
    setCountdown(Math.ceil(delay));
    const tick = window.setInterval(() => {
      const left = endsAt - Date.now();
      setCountdown(Math.max(0, Math.ceil(left / 1000)));
      if (left <= 0) setShownFor(questionId);
    }, 200);
    return () => window.clearInterval(tick);
  }, [answersShown, delay, questionId]);

  // Or wait for the question to finish sounding, which scales with its length.
  useEffect(() => {
    if (answersShown || delay !== 'audio' || questionId === null) return;
    if (playback.current.heard && !state.playing) setShownFor(questionId);
  }, [answersShown, delay, questionId, state.playing]);

  const quit = useCallback(() => {
    if (state.asked > 0) engine.finish();
    else {
      engine.dispose();
      onExit();
    }
  }, [engine, onExit, state.asked]);

  // Leaving by any route other than End drops the session. Each answer has
  // already taught the adaptive model what it teaches it, but the session
  // record, the streak and the Daily's score are written by finish() and by
  // nothing else — as is the scorecard the learner came for. One answered
  // question is enough to have something to lose; once the engine has
  // finished there is a record and the screen is on its way to the results.
  const atRisk = state.asked > 0 && state.phase !== 'finished';
  const [leaving, setLeaving] = useState(false);

  // The browser's own back gesture — a swipe in from the edge of the screen,
  // easy to do by accident on a phone — reaches this screen as a change of
  // address. The router asks first, and putting the address back leaves the
  // session running untouched behind the question.
  useEffect(() => {
    if (!guardExit) return;
    if (!atRisk) {
      guardExit(null);
      return;
    }
    guardExit(() => {
      setLeaving(true);
      return true;
    });
    return () => guardExit(null);
  }, [guardExit, atRisk]);

  // Reloading or closing the tab is the same loss, and only the browser can
  // ask about it.
  useEffect(() => {
    if (!atRisk) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [atRisk]);

  // Desktop shortcuts: digits answer, R replays, H hints, Enter moves on.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || leaving) return;
      const key = e.key.toLowerCase();
      if (key === 'r') {
        engine.replay();
        return;
      }
      if (key === 'h') {
        engine.useHint();
        return;
      }
      if (key === 'enter' || key === ' ') {
        // Unless something focused wants them: enter and space are how a
        // keyboard presses a button, so swallowing them here would leave the
        // fold control, and the transport beside it, reachable by tab and
        // impossible to operate.
        if (state.phase === 'feedback' && !isControl(e.target)) {
          e.preventDefault();
          engine.next();
        }
        return;
      }
      if (state.phase !== 'question' || !state.question) return;
      if (!answersShown) {
        // Nothing to pick yet; let the listener bring them up early instead.
        if (key === 's') setShownFor(state.question.id);
        return;
      }
      const digit = Number(key);
      if (!Number.isInteger(digit) || digit < 1) return;
      const field =
        state.question.fields.find((f) => state.answers[f.key] === undefined) ??
        state.question.fields[0];
      const option = field.options[digit - 1];
      if (option) engine.select(field.key, option.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, state.phase, state.question, state.answers, answersShown, leaving]);

  if (state.error) {
    return (
      <div className="app">
        <TopBar title="Practice" onBack={onExit} />
        <div className="card stack">
          <p>{state.error}</p>
          <Button variant="primary" onClick={onExit}>
            Back
          </Button>
        </div>
      </div>
    );
  }

  const question = state.question;
  const revealed = state.phase === 'feedback';
  const total = state.untimed
    ? state.plannedQuestions
    : (settings.questionLimit ?? state.plannedQuestions);
  const progress = state.untimed || settings.questionLimit
    ? state.asked / Math.max(1, total)
    : 1 - state.remainingSeconds / Math.max(1, settings.durationMinutes * 60);

  return (
    <div className="app app--session">
      <TopBar
        title={
          state.daily
            ? `Daily No. ${dailyNumber(state.daily)}`
            : question
              ? `Question ${state.index + 1}`
              : 'Practice'
        }
        right={
          <Button size="sm" variant="ghost" onClick={quit}>
            End
          </Button>
        }
      />

      <div className="session">
        <div className="session__head">
          <div className="progressbar">
            <div
              className="progressbar__fill"
              style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
            />
          </div>
          <div className="session__meta">
            <span>
              {state.index + 1}
              {total ? ` / ${state.untimed ? total : `~${total}`}` : ''}
            </span>
            <span className="grow" />
            <span>
              {state.correct}/{state.asked} correct
            </span>
            {/* No countdown on the Daily — it is untimed by design. */}
            {!state.untimed && <span>{formatClock(state.remainingSeconds)}</span>}
          </div>
        </div>

        {!audioReady && (
          <Button variant="primary" block onClick={() => void unlockAudio()}>
            Tap to enable sound
          </Button>
        )}

        {question && (
          <>
            <div className="prompt">
              <div className="row" style={{ gap: '0.55rem', alignItems: 'flex-start' }}>
                {state.playing && <span className="playing-dot" style={{ marginTop: '0.55rem' }} />}
                <div className="grow">
                  <div className="prompt__title">{question.prompt.title}</div>
                  {question.prompt.sub && <div className="prompt__sub">{question.prompt.sub}</div>}
                </div>
              </div>
              <div className="transport">
                <Button onClick={() => engine.replay()}>
                  <ReplayIcon size={18} />
                  Replay
                </Button>
                {question.hint && settings.hintsEnabled && (
                  <Button
                    onClick={() => engine.useHint()}
                    disabled={revealed}
                    title={question.hint.description}
                  >
                    <HintIcon size={18} />
                    {state.hintUsed ? 'Hint again' : question.hint.label}
                  </Button>
                )}
              </div>
              {/* What to listen for, free and on screen. A hint costs a mark
                  and tells you about this question; these cost nothing and
                  tell you about the skill — which is what someone stuck on
                  finding a key centre is short of. Folded away so they are
                  there to be read and not in the way once they have been. */}
              {question.tips && question.tips.length > 0 && (
                <details className="tips">
                  <summary>What to listen for</summary>
                  <ul>
                    {question.tips.map((tip) => <li key={tip}>{tip}</li>)}
                  </ul>
                </details>
              )}
            </div>

            <div className="answers">
              <div className="answers__inner">
                {answersShown ? (
                  question.fields.map((field, fieldIndex) => (
                    <AnswerGrid
                      key={field.key}
                      field={field}
                      selected={state.answers[field.key]}
                      revealed={revealed}
                      correctId={question.correct[field.key]}
                      onSelect={(optionId) => engine.select(field.key, optionId)}
                      note={
                        !revealed &&
                        question.fields.length > 1 &&
                        question.fields.findIndex((f) => state.answers[f.key] === undefined) ===
                          fieldIndex
                          ? 'Choose'
                          : undefined
                      }
                    />
                  ))
                ) : (
                  <button
                    type="button"
                    className="answerhold"
                    onClick={() => questionId && setShownFor(questionId)}
                  >
                    <span className="answerhold__label">Listen first</span>
                    <span className="answerhold__sub">
                      {delay === 'audio'
                        ? 'The answers arrive when it finishes'
                        : `The answers arrive in ${countdown}s`}
                    </span>
                    <span className="answerhold__hint">Tap to show them now</span>
                  </button>
                )}
              </div>
            </div>

            {revealed && state.outcome && (
              <div
                className={clsx(
                  'feedback',
                  `feedback--${state.outcome.correct ? 'right' : 'wrong'}`,
                  folded && 'feedback--folded',
                )}
              >
                <div className="row row--between feedback__bar">
                  <span className="feedback__verdict row" style={{ gap: '0.35rem' }}>
                    {state.outcome.correct ? <CheckIcon size={16} /> : <CrossIcon size={16} />}
                    {state.outcome.correct ? 'Correct' : 'Not quite'}
                  </span>
                  {/* Folded, the one line left has to say which chord it was,
                      so the name moves up here rather than going away. */}
                  {folded ? (
                    <span className="feedback__name">{question.reveal.heading}</span>
                  ) : (
                    <span className="grow" />
                  )}
                  {state.outcome.hintUsed && <span className="badge">Hint used</span>}
                  <button
                    type="button"
                    className="feedback__fold"
                    aria-expanded={!folded}
                    aria-controls={answerPanelId}
                    aria-label={folded ? 'Show answer' : 'Hide answer'}
                    title={folded ? 'Show answer' : 'Hide answer'}
                    onClick={() => questionId && setFoldedFor(folded ? null : questionId)}
                  >
                    <ChevronIcon size={18} />
                  </button>
                </div>
                <div id={answerPanelId} hidden={folded}>
                  <div className="feedback__heading">
                    {question.reveal.heading}
                    {question.reveal.tag && (
                      <span className="feedback__tag">{question.reveal.tag}</span>
                    )}
                  </div>
                  <div className="feedback__detail">{question.reveal.detail}</div>
                  {question.reveal.played && <Sounded played={question.reveal.played} />}
                  {question.reveal.rows && (
                    <RevealRows key={questionId} rows={question.reveal.rows} />
                  )}
                  {question.reveal.notes && (
                    <div className="feedback__notes">{question.reveal.notes}</div>
                  )}
                  {/* One tune, not the list: a reveal is read in the few
                      seconds before the next question, and the cheat sheet
                      is where someone browsing goes. */}
                  {question.reveal.heardIn && (
                    <HeardIn refs={question.reveal.heardIn} limit={1} />
                  )}
                </div>
                <div className="transport">
                  <Button onClick={() => engine.playReveal()}>
                    <ReplayIcon size={18} />
                    Hear again
                  </Button>
                  {/* The chord underneath the voicing: what you were listening
                      past. Not "root position" — the chord you just heard was
                      usually in root position already; what this takes away is
                      the voicing and what it added. Only offered where the
                      question voiced something. */}
                  {question.playPlain && (
                    <Button onClick={() => engine.playPlain()}>Hear the basic chord</Button>
                  )}
                  {/* The answer you gave, held under the music, and then the
                      one that was right. Offered after a miss and not after a
                      hit: with the two the same there is nothing to compare,
                      and the reveal already plays it. */}
                  {question.playChoice && state.outcome && !state.outcome.correct && (
                    <Button onClick={() => engine.playChoice()}>
                      {question.playChoice.label}
                    </Button>
                  )}
                  <Button variant="primary" onClick={() => engine.next()}>
                    Next
                    <NextIcon size={18} />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {leaving && (
        <Confirm
          title="Leave this practice?"
          body={
            <>
              You have answered{' '}
              {state.asked === 1 ? 'one question' : `${state.asked} questions`}.
              Leave now and the session is dropped: no scorecard, nothing added
              to your history and no credit towards your streak
              {state.daily && ', and today’s Daily goes unscored'}. Tap{' '}
              <strong>End</strong> instead, whenever you want to stop, and it
              is all kept.
            </>
          }
          cancelLabel="Keep practising"
          confirmLabel="Leave and lose them"
          onCancel={() => setLeaving(false)}
          onConfirm={() => {
            setLeaving(false);
            engine.dispose();
            onExit();
          }}
        />
      )}
    </div>
  );
}

/** Whether a key press has already been claimed by something focused. */
function isControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && !!target.closest('button, a, input, select, textarea, [tabindex]');
}

