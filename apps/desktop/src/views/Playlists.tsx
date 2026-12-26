import { DownloadButton } from '../components/DownloadButton';
import { useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { TrackList } from '../components/Lists';
import { plural } from '../lib/format';
import { playTracks, shufflePlay } from '../lib/player';
import { deletePlaylist, renamePlaylist, resolveKeys, viewData, removeFromPlaylist, active } from '../lib/profiles';
import { visibleTracks } from '../lib/library';
import { go, libraryLoaded, showToast } from '../lib/store';

export function LikedPage() {
  const list = resolveKeys(viewData.value.likes, visibleTracks.value);
  return (
    <div class="page">
      <div class="hero">
        <div class="hero-art liked-art">
          <Icon name="heart" size={72} fill />
        </div>
        <div class="hero-info">
          <div class="eyebrow">Playlist</div>
          <h1 class="hero-t">Liked songs</h1>
          <div class="hero-m">{plural(list.length, 'song')}</div>
          <div class="row-btns">
            <button class="b btn primary" disabled={!list.length} onClick={() => playTracks(list)}>
              <Icon name="play" size={15} fill /> Play
            </button>
            <button class="b btn" disabled={!list.length} onClick={() => shufflePlay(list)}>
              Shuffle
            </button>
            <DownloadButton list={list} />
          </div>
        </div>
      </div>
      {libraryLoaded.value && !list.length ? (
        <p class="muted">Songs you like show up here. Press the heart next to any song.</p>
      ) : (
        <TrackList list={list} showAlbum />
      )}
    </div>
  );
}

export function PlaylistPage({ id }: { id: string }) {
  const p = viewData.value.playlists.find((x) => x.id === id);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(p?.name ?? '');
  if (!p) {
    return (
      <div class="page center-msg">
        <h1>Playlist not found</h1>
      </div>
    );
  }
  const list = resolveKeys(p.tracks, visibleTracks.value);
  const readOnly = !!active.value?.preview;
  return (
    <div class="page">
      <div class="hero">
        <div class="hero-art liked-art pl-art">
          <Icon name="list" size={64} />
        </div>
        <div class="hero-info">
          <div class="eyebrow">Playlist</div>
          {renaming ? (
            <form
              class="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                renamePlaylist(id, name);
                setRenaming(false);
              }}
            >
              <input value={name} maxLength={80} aria-label="Playlist name" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
              <button class="b btn primary" type="submit">
                Save
              </button>
            </form>
          ) : (
            <h1 class="hero-t">{p.name}</h1>
          )}
          <div class="hero-m">{plural(list.length, 'song')}</div>
          <div class="row-btns">
            <button class="b btn primary" disabled={!list.length} onClick={() => playTracks(list)}>
              <Icon name="play" size={15} fill /> Play
            </button>
            <button class="b btn" disabled={!list.length} onClick={() => shufflePlay(list)}>
              Shuffle
            </button>
            <DownloadButton list={list} />
            {!readOnly && (
              <>
                <button class="b btn" onClick={() => setRenaming(true)}>
                  Rename
                </button>
                <button
                  class="b btn danger"
                  onClick={() => {
                    if (!confirm(`Delete ${p.name}? The songs stay in your library.`)) return;
                    const undo = deletePlaylist(id);
                    go({ name: 'home' });
                    showToast(`Deleted ${p.name}`, { label: 'Undo', run: undo });
                  }}
                >
                  Delete
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      {!list.length ? (
        <p class="muted">Add songs from any list with the ••• button, then Add to playlist.</p>
      ) : (
        <TrackList list={list} showAlbum onRemove={readOnly ? undefined : (i) => removeFromPlaylist(id, i)} />
      )}
    </div>
  );
}
