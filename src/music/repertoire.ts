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
 * The tunes and the places in them come from the 3 Dec 2026 review, and the
 * ones against the blues forms and the vamps from the same reading of what
 * those forms are. None have been checked against the sheet music. The
 * tunes themselves are safe — these are the standard examples every method
 * book uses — but a player should confirm the bar numbers before anyone
 * leans on them. Where the review said "to find", and wherever else a tune
 * would have to be guessed at, the entry is absent or named as a family
 * rather than invented: a wrong reference is worse than none, because it
 * teaches the wrong sound.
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
  /**
   * What to search for, where the title alone finds the wrong record.
   *
   * The default query adds "jazz", which is right for the standards and
   * wrong for everything else the library now reaches: a soul vamp, an
   * eight-bar blues, a rock tune built on ♭VII. Set this where the name
   * needs its artist beside it, or where "jazz" would send the reader to
   * somebody's jazz cover instead of the record that made the sound.
   */
  search?: string;
}

const S = (title: string, where?: string, search?: string): SongRef => ({
  title,
  ...(where ? { where } : {}),
  ...(search ? { search } : {}),
});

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

/**
 * The two bars that tell the quick change from the plain blues.
 *
 * Both of these heads go to the IV in bar 2 and both are in everyone's
 * first jam session, which makes them the cheapest way to hear the one
 * difference between these two twelve-bar forms.
 */
const QUICK_CHANGE: readonly SongRef[] = [
  S("Billie's Bounce", 'the IV in bar 2'), S("Now's the Time", 'the IV in bar 2'),
];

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
  'blues-12-bar': BLUES_HEADS,
  'blues-quick-change': QUICK_CHANGE,
  'minor-blues': [S('Mr. P.C.'), S('Equinox')],
  'minor-blues-full': [S('Mr. P.C.'), S('Equinox'), S('Footprints', 'a blues in 3')],
  'blues-8-bar': [
    S('Key to the Highway', 'the V in bar 2', 'Key to the Highway blues'),
    S('Trouble in Mind', undefined, 'Trouble in Mind blues'),
    { title: 'Eight-bar blues heads', generic: true },
  ],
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
  'dorian-vamp': [
    S('Oye Como Va', undefined, 'Oye Como Va Santana'),
    S('Evil Ways', undefined, 'Evil Ways Santana'),
    S('Chameleon', 'the bass line', 'Chameleon Herbie Hancock'),
  ],
  'mixolydian-vamp': [
    S('Sweet Home Alabama', undefined, 'Sweet Home Alabama Lynyrd Skynyrd'),
    S('Sympathy for the Devil', undefined, 'Sympathy for the Devil Rolling Stones'),
  ],
  'funk-vamp': [
    S('Sex Machine', 'the stab on IV', 'Get Up I Feel Like Being a Sex Machine James Brown'),
    S('Purple Haze', 'the 7♯9 chord', 'Purple Haze Jimi Hendrix'),
  ],
  'phrygian-vamp': [
    S('Olé', 'the Spanish vamp', 'Olé Coltrane'),
    { title: 'Flamenco and Phrygian vamps', where: 'the ♭II over a still bass', generic: true },
  ],
  cantaloupe: [
    S('Cantaloupe Island'),
    S('Cantaloop (Flip Fantasia)', 'the same vamp, sampled', 'Cantaloop Flip Fantasia US3'),
  ],
  'vi-ii-V-I': [S('Fly Me to the Moon', 'opening'), S('I Will Survive', undefined,
    'I Will Survive Gloria Gaynor')],
  'doo-wop': [
    S('Stand By Me', undefined, 'Stand By Me Ben E King'),
    S('Earth Angel', undefined, 'Earth Angel The Penguins'),
    S('Every Breath You Take', undefined, 'Every Breath You Take The Police'),
  ],
  'sus-resolution': [
    S('Maiden Voyage', 'the 7sus4 sound, left unresolved'),
    { title: 'Ballad turnarounds', where: 'the V7sus before the V7', generic: true },
  ],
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
  const query = encodeURIComponent(ref.search ?? `${ref.title} jazz`);
  return `https://www.youtube.com/results?search_query=${query}`;
}

/** The tune and the place in it, as one line of prose. */
export const refLabel = (ref: SongRef): string =>
  ref.where ? `${ref.title} (${ref.where})` : ref.title;
