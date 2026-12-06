import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from 'react';
import { AudioEngine } from '../audio/engine';
import { Performer } from '../audio/performer';
import { clearProfile, loadProfile, saveProfile, storageAvailable } from '../learning/store';
import type { Profile } from '../learning/model';
import { normaliseSettings, type PracticeSettings } from '../session/settings';

// One context and one performer for the life of the page. Safari allows a
// limited number of AudioContexts, so creating them per screen is not an option.
const engine = new AudioEngine();
const performer = new Performer(engine);

export interface AppValue {
  profile: Profile;
  setProfile: (profile: Profile) => void;
  resetProfile: () => void;
  settings: PracticeSettings;
  updateSettings: (patch: Partial<PracticeSettings>) => void;
  engine: AudioEngine;
  performer: Performer;
  audioReady: boolean;
  unlockAudio: () => Promise<void>;
  storageOk: boolean;
}

/**
 * Exported so a test can mount a screen over a stand-in performer: the real
 * one wants an AudioContext, which does not exist outside a browser. Nothing
 * in the app should reach for this — `useApp` is the way in.
 */
export const AppContext = createContext<AppValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [profile, setProfileState] = useState<Profile>(() => loadProfile());
  const [audioReady, setAudioReady] = useState(false);
  const storageOk = useMemo(storageAvailable, []);
  const saveTimer = useRef<number | null>(null);
  // The flush listeners are registered once and read the profile from here, so
  // that a session's worth of answers does not leave a listener per question.
  const latestProfile = useRef(profile);
  latestProfile.current = profile;

  const settings = useMemo(() => normaliseSettings(profile.settings), [profile.settings]);

  // Writes are debounced: a session records an attempt every few seconds and
  // serialising the whole profile on each one would show up as jitter.
  const setProfile = useCallback((next: Profile) => {
    setProfileState(next);
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => saveProfile(next), 350);
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<PracticeSettings>) => {
      setProfileState((prev) => {
        const next: Profile = {
          ...prev,
          settings: normaliseSettings({ ...prev.settings, ...patch }),
        };
        if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => saveProfile(next), 350);
        return next;
      });
    },
    [],
  );

  const resetProfile = useCallback(() => {
    const fresh = clearProfile();
    setProfileState(fresh);
    saveProfile(fresh);
  }, []);

  const unlockAudio = useCallback(async () => {
    await engine.unlock();
    setAudioReady(engine.ready);
  }, []);

  // Flush any pending write when the tab goes away — iOS kills backgrounded
  // pages without warning, and an unsaved session is lost practice.
  useEffect(() => {
    const flush = () => {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      saveProfile(latestProfile.current);
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, []);

  useEffect(() => {
    engine.setVolume(settings.volume);
    engine.setReverb(settings.reverb);
    performer.configure({
      instrument: settings.instrument,
      tempo: settings.tempo,
      swing: settings.swing,
      smallSpeaker: settings.smallSpeaker,
    });
  }, [settings.volume, settings.reverb, settings.instrument, settings.tempo, settings.swing,
    settings.smallSpeaker]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'auto') root.removeAttribute('data-theme');
    else root.dataset.theme = settings.theme;
  }, [settings.theme]);

  const value = useMemo<AppValue>(
    () => ({
      profile,
      setProfile,
      resetProfile,
      settings,
      updateSettings,
      engine,
      performer,
      audioReady,
      unlockAudio,
      storageOk,
    }),
    [profile, setProfile, resetProfile, settings, updateSettings, audioReady, unlockAudio, storageOk],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider');
  return value;
}

export type Screen =
  | 'home'
  | 'setup'
  | 'session'
  | 'results'
  | 'progress'
  | 'reference'
  | 'settings'
  | 'jam';

/**
 * A screen's chance to stop the browser taking the user off it.
 *
 * Returns true to refuse the move. Meant for the one screen that has
 * something to lose: a swipe back out of a practice session threw the whole
 * session away without asking, and a swipe is easy to do by accident. The
 * screen that registers one is expected to say so — the router only puts the
 * address back.
 */
export type ExitGuard = () => boolean;

/**
 * Hash routing, so the iPhone back gesture and the browser back button work
 * without pulling in a router.
 */
export function useRoute(): [
  Screen,
  (screen: Screen, replace?: boolean) => void,
  (guard: ExitGuard | null) => void,
] {
  const read = (): Screen => {
    const hash = window.location.hash.replace('#/', '').replace('#', '');
    const screens: Screen[] = [
      'home', 'setup', 'session', 'results', 'progress', 'reference', 'settings', 'jam',
    ];
    return (screens as string[]).includes(hash) ? (hash as Screen) : 'home';
  };
  const [screen, setScreen] = useState<Screen>(read);
  const current = useRef(screen);
  current.current = screen;
  const guard = useRef<ExitGuard | null>(null);
  const setGuard = useCallback((next: ExitGuard | null) => {
    guard.current = next;
  }, []);

  useEffect(() => {
    const onHash = () => {
      const next = read();
      // Only a move away from the screen, and only one it refuses. The
      // address is put back without touching the screen state, so nothing
      // unmounts and nothing is lost while the user decides.
      if (next !== current.current && guard.current?.()) {
        window.history.pushState(null, '', `#/${current.current}`);
        return;
      }
      setScreen(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((next: Screen, replace = false) => {
    const target = `#/${next}`;
    if (window.location.hash === target) {
      setScreen(next);
      return;
    }
    if (replace) window.history.replaceState(null, '', target);
    else window.location.hash = target;
    setScreen(next);
  }, []);

  return [screen, navigate, setGuard];
}
