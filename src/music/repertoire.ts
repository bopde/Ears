/**
 * Where to hear each progression in music somebody actually recorded.
 *
 * The app's weakest link as ear training is that every progression it plays
 * is its own synth. Recognising a ii–V–I here does not reliably carry to a
 * record or a bandstand, and the usual symptom is recognising a progression
 * by one signature chord rather than by where the bass went. Naming the
 * tunes is the cheapest fix available: a learner who has missed a backdoor
 * cadence can go and hear Lady Bird do it inside a minute.
 *
 * Links go to a search rather than to a recording. Nothing is embedded and
 * nothing is hosted, so there is no licensing question, and a search survives
 * a video being taken down.
 *
 * ── On the bar numbers ───────────────────────────────────────────────────
 * The tunes and the places in them come from the 3 Dec 2026 review and have
 * not been checked against the sheet music. The tunes themselves are safe —
 * these are the standard examples every method book uses — but a player
 * should confirm the bar numbers before anyone leans on them. Where the
 * review itself said "to find", the entry is absent rather than guessed:
 * a wrong reference is worse than none, because it teaches the wrong sound.
 */

export interface SongRef {
  /** The tune, as a player would call it. */
  title: string;
  /** Where in it — "opening", "the bridge", "bars 2–4". */
  where?: string;
  /**
   * A family of tunes rather than one, printed without a link.
   *
   * "Any rhythm-changes bridge" is a true and useful answer to where you can
   * hear a cycle of dominants, and a search for it finds nothing.
   */
  generic?: boolean;
}

const S = (title: string, where?: string): SongRef => (where ? { title, where } : { title });

/** The heads every rhythm-changes example is drawn from. */
const RHYTHM_HEADS: readonly SongRef[] = [
  S('I Got Rhythm'), S('Oleo'), S('Anthropology'), S('Cotton Tail'),
];

/** The blues heads, which between them are most of a first jam session. */
const BLUES_HEADS: readonly SongRef[] = [
  S("Billie's Bounce"), S("Now's the Time"), S('C Jam Blues'), S('Blue Monk'),
  S('Straight, No Chaser'),
];

const COLTRANE: readonly SongRef[] = [S('Giant Steps'), S('Countdown'), S('26-2')];

const MINOR_II_V: readonly SongRef[] = [
  S('Blue Bossa'), S('Autumn Leaves', 'second half'), S('Alone Together'),
];

export const HEARD_IN: Readonly<Record<string, readonly SongRef[]>> = {
  'ii-V-I': [S('Autumn Leaves', 'opening'), S('Tune Up'), S('Ladybird')],
  'diatonic-cycle': [S('Autumn Leaves', 'A section'), S('Fly Me to the Moon')],
  'I-vi-ii-V': RHYTHM_HEADS.slice(0, 3),
  'I-VI7-ii-V': RHYTHM_HEADS.slice(0, 3),
  'iii-VI-ii-V': RHYTHM_HEADS.slice(0, 3),
  'ii-V-i-minor': MINOR_II_V,
  'minor-ii-V-i-alt': MINOR_II_V,
  'line-cliche': [
    S('In a Sentimental Mood', 'opening'), S('My Funny Valentine', 'opening'),
  ],
  'minor-plagal': [S('All of Me', 'near the end')],
  'tritone-sub': [S('The Girl from Ipanema', 'A section — G7 to G♭7')],
  backdoor: [
    S('Lady Bird', 'Fm7–B♭7–C'), S('There Will Never Be Another You'),
  ],
  'V-of-V': [S('Take the A Train', 'the D7♭5 in bar 3'), S('The Girl from Ipanema')],
  'dim-passing': [{ title: 'Rhythm-changes variants', where: 'I–♯i°7–ii–V', generic: true }],
  'rhythm-changes-a': RHYTHM_HEADS,
  'rhythm-changes-b': RHYTHM_HEADS.map((r) => ({ ...r, where: 'the bridge' })),
  'dominant-cycle': [
    S('Sweet Georgia Brown'),
    { title: 'Any rhythm-changes bridge', generic: true },
  ],
  'blues-opening': BLUES_HEADS,
  'blues-turnaround': BLUES_HEADS,
  'minor-blues': [S('Mr. P.C.'), S('Equinox')],
  'so-what': [S('So What'), S('Impressions')],
  'coltrane-cell': COLTRANE,
  'coltrane-substitution': COLTRANE,
  'giant-steps-head': [S('Giant Steps', 'opening')],
  'stella-opening': [S('Stella by Starlight', 'opening')],
  'modulation-up-tone': [S('Satin Doll', 'Dm7–G7, then Em7–A7')],
  'modulation-to-IV': [S('Satin Doll', 'the bridge')],
  'rapid-ii-V': [
    S('Satin Doll', 'end of the A'), S('Blues for Alice', 'bars 2–4'),
    S('Tune Up', 'by whole steps'),
  ],
  'constant-structure': [S('Inner Urge')],
};

export const heardIn = (progressionId: string): readonly SongRef[] =>
  HEARD_IN[progressionId] ?? [];

/**
 * A search for a recording of this tune, or null for a family of them.
 *
 * A search and not a video: a link to one recording rots, and the user may
 * well want a different take anyway. Only the tune's name goes into the
 * query — this is a link the reader clicks, not a request the app makes, and
 * nothing about the reader goes with it.
 */
export function searchUrl(ref: SongRef): string | null {
  if (ref.generic) return null;
  const query = encodeURIComponent(`${ref.title} jazz`);
  return `https://www.youtube.com/results?search_query=${query}`;
}

/** The tune and the place in it, as one line of prose. */
export const refLabel = (ref: SongRef): string =>
  ref.where ? `${ref.title} (${ref.where})` : ref.title;
