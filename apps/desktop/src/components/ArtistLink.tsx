// Artists' names, wherever they show up: pressing one opens the artist's page,
// never the song, card or row it's on.
import { nameParts, openArtist, trackParts, type ArtistTarget, type Credited, type NamePart } from '../lib/artistPages';

/**
 * One name. Not a button, because most of them are inside one (a card or a row
 * that plays the song), so it keeps its own clicks and keys to itself.
 */
export function ArtistLink({ to, text = to.name, onOpen }: { to: ArtistTarget; text?: string; onOpen?: () => void }) {
  const open = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
    onOpen?.();
    openArtist(to);
  };
  return (
    <span class="ar-lnk" role="link" tabIndex={0} title={`Go to ${to.name}`} onClick={open} onDblClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Enter' && open(e)}>
      {text}
    </span>
  );
}

function Parts({ parts, onOpen }: { parts: NamePart[]; onOpen?: () => void }) {
  return <>{parts.map((p) => (p.to ? <ArtistLink to={p.to} text={p.text} onOpen={onOpen} /> : p.text))}</>;
}

/** The artists of a song (or an album, by its album artist). */
export const TrackArtists = ({ t }: { t: Credited }) => <Parts parts={trackParts(t)} />;

/** The artists in a name found online. `rest` follows it, with dots between. */
export function ArtistNames({ name, rest = [], onOpen }: { name: string | null | undefined; rest?: (string | null | undefined | false)[]; onOpen?: () => void }) {
  const more = rest.filter(Boolean).join(' · ');
  return (
    <>
      <Parts parts={nameParts(name)} onOpen={onOpen} />
      {name && more ? ' · ' : ''}
      {more}
    </>
  );
}
