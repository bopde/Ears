import { Fragment } from 'react';
import { refLabel, searchUrl, type SongRef } from '../../music/repertoire';

/**
 * Where this progression can be heard in music nobody synthesised.
 *
 * The app's own playback is the only place most of these changes are met,
 * and recognising one here does not reliably carry to a record. A line of
 * tune names, each a search away, is the cheapest bridge there is: a miss on
 * a backdoor cadence can become a minute of Lady Bird.
 *
 * Links open a search rather than a recording. Nothing is embedded and
 * nothing is hosted, so there is no licensing question, and a search still
 * works after a particular video has gone.
 */
export function HeardIn({
  refs,
  limit,
}: {
  refs: readonly SongRef[];
  /** How many to print. The reveal has room for one; the cheat sheet for all. */
  limit?: number;
}) {
  if (!refs.length) return null;
  const shown = limit ? refs.slice(0, limit) : refs;
  return (
    <p className="heardin">
      <span className="heardin__label">Heard in</span>
      {shown.map((ref, i) => {
        const url = searchUrl(ref);
        return (
          <Fragment key={refLabel(ref)}>
            {i > 0 && <span className="heardin__sep">·</span>}
            {url ? (
              // The link is the tune. Where in it sits outside the anchor, so
              // the underline is under the thing that is clickable and
              // "Autumn Leaves opening" does not read as one title.
              <span className="heardin__ref">
                <a
                  className="heardin__link"
                  href={url}
                  target="_blank"
                  rel="noreferrer noopener"
                  onClick={(e) => e.stopPropagation()}
                >
                  {ref.title}
                </a>
                {ref.where && <span className="heardin__where">, {ref.where}</span>}
              </span>
            ) : (
              <span className="heardin__plain">{refLabel(ref)}</span>
            )}
          </Fragment>
        );
      })}
    </p>
  );
}
