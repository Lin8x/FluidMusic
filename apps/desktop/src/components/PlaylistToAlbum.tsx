// "Convert to album" on a playlist: the album's name and artist, and what changes.
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { plural } from '../lib/format';
import { visibleTracks } from '../lib/library';
import { albumArtist, albumAsk, playlistToAlbum } from '../lib/playlistAlbum';
import { resolveKeys, serverKey, type Playlist } from '../lib/profiles';

export function PlaylistToAlbum() {
  const p = albumAsk.value;
  return p ? <Dialog key={p.id} p={p} /> : null;
}

function Dialog({ p }: { p: Playlist }) {
  // A song that's in the playlist twice is on the album once.
  const list = [...new Set(resolveKeys(p.tracks, visibleTracks.value))];
  const [title, setTitle] = useState(p.name);
  const [artist, setArtist] = useState(() => albumArtist(list));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const first = useRef<HTMLInputElement>(null);
  const working = useRef(false);
  const close = () => {
    if (!working.current) albumAsk.value = null;
  };
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const save = async () => {
    working.current = true;
    setBusy(true);
    setErr('');
    try {
      await playlistToAlbum(p, list, title, artist);
    } catch (e) {
      setErr((e as Error).message || "Couldn't make the album");
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const online = p.online?.server === serverKey.value;
  return createPortal(
    <>
      <div class="scrim del-scrim" onClick={close} />
      <div class="modal del-dialog" role="dialog" aria-modal="true" aria-labelledby="alb-t">
        <form
          class="alb-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void save();
          }}
        >
          <h2 id="alb-t">Convert to album</h2>
          <label class="field">
            <span>Album name</span>
            <input ref={first} value={title} maxLength={300} disabled={busy} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
          </label>
          <label class="field">
            <span>Album artist</span>
            <input value={artist} maxLength={300} disabled={busy} onInput={(e) => setArtist((e.target as HTMLInputElement).value)} />
          </label>
          <p>
            {plural(list.length, 'song')} will move to this album, off the {list.length === 1 ? 'album it is' : 'albums they are'} on now, for everyone who uses this
            library. The album takes the place of this playlist.
          </p>
          {online && <p>Songs you add later from the same online playlist will go on this album too.</p>}
          {err && (
            <p class="err" role="alert">
              {err}
            </p>
          )}
          <div class="upd-btns">
            <button type="button" class="b btn" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button type="submit" class="b btn primary" disabled={busy || !title.trim() || !artist.trim()}>
              {busy ? 'Converting…' : 'Convert to album'}
            </button>
          </div>
        </form>
      </div>
    </>,
    document.body,
  );
}
