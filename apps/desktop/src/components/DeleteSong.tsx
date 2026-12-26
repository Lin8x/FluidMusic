// "Delete this song?", or an artist and all their songs. Asked before every
// delete, since the files can't be brought back.
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { confirmDelete, deleteAsk, type DeleteAsk } from '../lib/deleteSong';
import { plural } from '../lib/format';
import { settings } from '../lib/store';

export function DeleteSong() {
  const ask = deleteAsk.value;
  return ask ? <Dialog key={ask} ask={ask} /> : null;
}

function Dialog({ ask }: { ask: DeleteAsk }) {
  const [block, setBlock] = useState(settings.value.blockDeleted === true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cancel = useRef<HTMLButtonElement>(null);
  const working = useRef(false);
  const all = ask.all;
  const many = !!all && all.count > 1;
  const songs = all && (many ? `all ${all.count} songs` : 'their 1 song');
  const close = () => {
    if (!working.current) deleteAsk.value = null;
  };
  useEffect(() => {
    // Cancel has the focus, so a stray Enter deletes nothing.
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const go = async () => {
    working.current = true;
    setBusy(true);
    setErr('');
    try {
      await confirmDelete(block);
    } catch (e) {
      setErr((e as Error).message || "Couldn't delete it");
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return createPortal(
    <>
      <div class="scrim del-scrim" onClick={close} />
      <div class="modal del-dialog" role="alertdialog" aria-modal="true" aria-labelledby="del-t" aria-describedby="del-d">
        <h2 id="del-t">{all ? `Delete ${ask.title} and ${songs}?` : `Delete “${ask.title}”?`}</h2>
        <p id="del-d">
          {all
            ? `The ${many ? 'files of these songs are' : "song's file is"} deleted from your music folder, for everyone who uses this library. This can't be undone.`
            : `The song's file${ask.artist ? ` by ${ask.artist}` : ''} is deleted from your music folder, for everyone who uses this library. This can't be undone.`}
        </p>
        {!!all?.shared.length && (
          <div class="del-shared">
            <p>
              <b>{plural(all.shared.length, 'song')} with other artists</b> will be gone from their pages too:
            </p>
            <ul tabIndex={0} aria-label="Songs with other artists">
              {all.shared.map((x) => (
                <li>
                  {x.title}
                  {x.others.length > 0 && <span class="muted"> with {x.others.join(', ')}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!all?.staying && (
          <p>
            {plural(all.staying, 'song')} by others on {ask.title}'s albums {all.staying === 1 ? 'stays' : 'stay'}, so {ask.title} stays in your library too.
          </p>
        )}
        <label class="check">
          <input type="checkbox" checked={block} disabled={busy} onChange={() => setBlock(!block)} />
          <span>
            Keep {many ? 'them' : 'it'} from coming back
            <span class="del-sub">
              Downloads, added files and synced folders skip {many ? `these songs. Other songs by ${ask.title} can still be added` : 'this song'}. You can allow{' '}
              {many ? 'them' : 'it'} again in Your Library › Hidden.
            </span>
          </span>
        </label>
        {err && (
          <p class="err" role="alert">
            {err}
          </p>
        )}
        <div class="upd-btns">
          <button ref={cancel} class="b btn" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button class="b btn del-go" disabled={busy} onClick={() => void go()}>
            {busy ? 'Deleting…' : many ? `Delete ${all.count} songs` : 'Delete song'}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
