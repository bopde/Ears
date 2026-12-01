// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from './App';
import { SessionScreen } from './screens/Session';
import { AppContext, useRoute, type AppValue } from './state';
import { todayKey } from '../session/daily';
import { FakePerformer } from '../test-support';
import { AudioEngine } from '../audio/engine';
import { emptyProfile, type Profile } from '../learning/model';
import { normaliseSettings } from '../session/settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * What happens when a practice session is navigated away from.
 *
 * The session record, the streak and the Daily's score are written by the
 * engine's finish() and by nothing else, so every exit that is not End drops
 * all three along with the scorecard — and on a phone the commonest exit is a
 * swipe in from the edge of the screen, which is the browser's back gesture
 * and takes one careless thumb. It did it silently.
 */

const mounted: Array<{ root: Root; host: HTMLElement }> = [];

/**
 * The Daily, which App only reaches through the button that starts one.
 *
 * Everything the screen does with the guard it does the same way here: the
 * router hands it the same setter, and this is the router's half of it.
 */
function Daily({ daily }: { daily: string }) {
  const [, navigate, guardExit] = useRoute();
  return (
    <SessionScreen
      daily={daily}
      onFinish={() => navigate('home', true)}
      onExit={() => navigate('home', true)}
      guardExit={guardExit}
    />
  );
}

function open(daily: string | null = null): { host: HTMLElement; saves: Profile[] } {
  const profile = emptyProfile();
  const saves: Profile[] = [];
  const settings = normaliseSettings({
    ...profile.settings,
    exerciseTypes: ['chord-quality'],
    answerDelay: 0,
    autoAdvance: false,
  });
  const value: AppValue = {
    profile,
    setProfile: (next) => saves.push(next),
    resetProfile: () => {},
    settings,
    updateSettings: () => {},
    engine: new AudioEngine(),
    performer: new FakePerformer().asPerformer(),
    audioReady: true,
    unlockAudio: async () => {},
    storageOk: false,
  };
  window.history.replaceState(null, '', '#/session');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      <AppContext.Provider value={value}>
        {daily ? <Daily daily={daily} /> : <App />}
      </AppContext.Provider>,
    );
  });
  mounted.push({ root, host });
  return { host, saves };
}

afterEach(() => {
  for (const m of mounted.splice(0)) {
    act(() => m.root.unmount());
    m.host.remove();
  }
  window.history.replaceState(null, '', '#/home');
});

const click = (el: Element) => act(() => {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});

/** The browser's back gesture: the address changes, then the page is told. */
function swipeBack(): void {
  window.history.pushState(null, '', '#/home');
  act(() => {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

/** Answers the question on screen, which is what makes it worth keeping. */
function answer(host: HTMLElement): void {
  for (const group of host.querySelectorAll('.optgrid')) {
    const first = group.querySelector('button');
    if (first) click(first);
  }
}

const dialog = (host: HTMLElement) => host.querySelector<HTMLElement>('.dialog');
const button = (host: HTMLElement, label: RegExp) =>
  [...host.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''));
const inSession = (host: HTMLElement) => !!host.querySelector('.app--session');

describe('a swipe out of a practice session asks first', () => {
  it('stops the session being thrown away without a word', () => {
    const { host } = open();
    answer(host);
    expect(inSession(host), 'a question has been answered').toBe(true);

    swipeBack();

    expect(dialog(host), 'it asked').toBeTruthy();
    expect(dialog(host)!.textContent, 'and says what would be lost')
      .toMatch(/the session is dropped: no scorecard, nothing added to your history/);
    expect(inSession(host), 'the session is still there behind it').toBe(true);
    expect(window.location.hash, 'and so is its address').toBe('#/session');
  });

  it('counts the questions, so the warning is about this session', () => {
    const { host } = open();
    answer(host);
    click(button(host, /^Next/)!);
    answer(host);

    swipeBack();
    expect(dialog(host)!.textContent).toMatch(/You have answered 2 questions\./);
  });

  it('puts you back exactly where you were', () => {
    const { host } = open();
    answer(host);
    const prompt = () => host.querySelector('.prompt__title')!.textContent;
    const asked = prompt();
    const marked = host.querySelectorAll('.opt--right, .opt--wrong').length;
    expect(asked, 'there is a question on screen').toBeTruthy();
    expect(marked, 'with an answer against it').toBeGreaterThan(0);

    swipeBack();
    click(button(host, /Keep practising/)!);

    expect(dialog(host), 'the question is gone').toBeFalsy();
    expect(inSession(host)).toBe(true);
    expect(prompt(), 'same question').toBe(asked);
    expect(host.querySelectorAll('.opt--right, .opt--wrong').length, 'same answer')
      .toBe(marked);
  });

  it('lets you go once you have said so, and drops what it said it would', () => {
    const { host, saves } = open();
    answer(host);

    swipeBack();
    click(button(host, /Leave and lose them/)!);

    expect(inSession(host), 'out of the session').toBe(false);
    const last = saves[saves.length - 1];
    expect(last.sessions, 'the session was not recorded').toEqual([]);
    expect(last.streak.count, 'and did not count towards the streak').toBe(0);
    // The part the dialog does not claim to lose: grading happens per answer,
    // so what the session taught the model about this learner is already in.
    expect(last.attempts.length, 'the answer itself still taught the model').toBe(1);
  });

  it('says nothing when there is nothing to lose', () => {
    const { host } = open();
    // Straight back out of a session before answering anything: there is no
    // progress to confirm the loss of, and an extra tap would be in the way.
    swipeBack();

    expect(dialog(host), 'no question asked').toBeFalsy();
    expect(inSession(host), 'and it left').toBe(false);
  });

  it('takes the keyboard off the question while it is asking', () => {
    const { host } = open();
    answer(host);
    // On to a fresh question, so there is something the digit keys could
    // answer while the dialog is up — and one graded question behind it, so
    // there is something to lose.
    click(button(host, /^Next/)!);
    swipeBack();

    const keep = button(host, /Keep practising/)!;
    expect(document.activeElement, 'the safe answer has the focus').toBe(keep);

    // Tab cycles inside the dialog rather than reaching the question behind
    // the scrim, which is covered and not to be answered.
    const press = (init: KeyboardEventInit) => act(() => {
      (document.activeElement ?? window).dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
      );
    });
    press({ key: 'Tab' });
    expect(document.activeElement, 'on to the other answer')
      .toBe(button(host, /Leave and lose them/)!);
    press({ key: 'Tab' });
    expect(document.activeElement, 'and round again').toBe(keep);
    press({ key: 'Tab', shiftKey: true });
    expect(document.activeElement, 'backwards too')
      .toBe(button(host, /Leave and lose them/)!);

    // And the session's own shortcuts are off, or a digit meant for the
    // dialog would answer the question hidden behind it.
    expect(host.querySelectorAll('.optgrid button').length, 'a question is waiting')
      .toBeGreaterThan(1);
    press({ key: '2' });
    expect(host.querySelectorAll('.opt--right, .opt--wrong').length,
      'the question underneath was not answered').toBe(0);

    press({ key: 'Escape' });
    expect(dialog(host), 'escape is the safe answer too').toBeFalsy();
    expect(inSession(host)).toBe(true);
  });

  it('names what a Daily loses, which is the day itself', () => {
    // The Daily is scored once, for the day, and only when it is played all
    // the way through — so walking out of one costs more than a practice
    // session and the question should say so.
    const { host } = open(todayKey());
    answer(host);

    swipeBack();
    expect(dialog(host)!.textContent).toMatch(/today’s Daily goes unscored/);
  });

  it('asks the browser to ask, when the tab is being closed or reloaded', () => {
    const { host } = open();
    const unload = () => {
      const e = new Event('beforeunload', { cancelable: true });
      act(() => {
        window.dispatchEvent(e);
      });
      return e.defaultPrevented;
    };
    // A reload loses the same session, and a page cannot draw its own dialog
    // over that — all it can do is set the flag the browser reads.
    expect(unload(), 'nothing answered, so nothing to warn about').toBe(false);
    answer(host);
    expect(unload(), 'a session in progress is worth a warning').toBe(true);
  });

  it('does not ask about End, which is the exit that saves', () => {
    const { host, saves } = open();
    answer(host);

    click(button(host, /^End$/)!);

    expect(dialog(host), 'End is not a loss, so it is not confirmed').toBeFalsy();
    expect(inSession(host), 'it ends the session').toBe(false);
    const last = saves[saves.length - 1];
    expect(last.sessions.length, 'and records it').toBe(1);
    expect(last.streak.count, 'and counts it towards the streak').toBe(1);
  });
});
