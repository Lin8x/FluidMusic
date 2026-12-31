import { DownloadButton } from '../components/DownloadButton';
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { TrackList } from '../components/Lists';
import { ImportedSongs, MissingSongs, PickSong } from '../components/ImportedSongs';
import { playlistRows, playsOnYoutube } from '../components/EmbedPlayer';
import { changeSongs, isMissing, isWaiting, playerOf } from '../lib/bring';
import { t } from '../lib/i18n';
import { EXTERNAL_NAMES } from '../lib/services';
import { plural } from '../lib/format';
import { playTracks, shufflePlay } from '../lib/player';
import { deletePlaylist, renamePlaylist, resolveKeys, viewData, removeFromPlaylist, active, type OnlineSong, type Playlist } from '../lib/profiles';
import { downloadPlaylist, listProgress } from '../lib/playlistDownload';
import { albumAsk } from '../lib/playlistAlbum';
import { canManage } from '../lib/saveSong';
import { dlTool, loadSiteDownloads } from '../lib/siteDownloads';
import { visibleTracks } from '../lib/library';
import { api, conn, go, libraryLoaded, showToast } from '../lib/store';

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

/** On a playlist downloaded from online, the songs that aren't here yet. */
function StillComing({ p }: { p: Playlist }) {
  const [busy, setBusy] = useState(false);
  const a = api.value;
  useEffect(() => {
    if (p.online && canManage()) void loadSiteDownloads(a);
  }, [a, p.id]);
  const at = listProgress(p);
  // One brought over from another app says how it's going itself, and its songs play from YouTube.
  if (!at || at.have === at.total || p.online!.url.startsWith('import:') || p.online!.songs.some((s) => isWaiting(s) || isMissing(s))) return null;
  const left = at.total - at.have;
  return (
    <p class="muted" aria-live="polite">
      {at.live ? `Downloading: ${at.have} of ${at.total} songs are here.` : at.have ? `${plural(left, 'song')} didn’t download.` : 'These songs play from YouTube.'}{' '}
      {!at.live && a && canManage() && dlTool.value?.ready && (
        <button
          class="b lnk"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void downloadPlaylist(a, { url: p.online!.url }).finally(() => setBusy(false));
          }}
        >
          {busy ? 'Reading the playlist…' : at.have ? 'Try again' : 'Download them'}
        </button>
      )}
    </p>
  );
}

export function PlaylistPage({ id }: { id: string }) {
  const p = viewData.value.playlists.find((x) => x.id === id);
  const [picking, setPicking] = useState<OnlineSong | null>(null);
  const [onMissing, setOnMissing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(p?.name ?? '');
  if (!p) {
    return (
      <div class="page center-msg">
        <h1>Playlist not found</h1>
      </div>
    );
  }
  const mine = resolveKeys(p.tracks, visibleTracks.value);
  const rows = playlistRows(p, mine);
  const list = rows.map((r) => r.t);
  const player = playerOf(p);
  const readOnly = !!active.value?.preview;
  const missing = readOnly ? 0 : (p.online?.songs.filter(isMissing).length ?? 0);
  // With nothing found, what wasn't is all there is to show.
  const showMissing = missing > 0 && (onMissing || !list.length);
  const play = (at: number | null) => {
    if (at !== null) return void (playsOnYoutube(list, at) || playTracks(list, at));
    const mixed = list.map((t) => [Math.random(), t] as const).sort((a, b) => a[0] - b[0]).map(([, t]) => t);
    if (!playsOnYoutube(mixed)) shufflePlay(list);
  };
  const remove = (i: number) => {
    const r = rows[i];
    if (r.at !== undefined) removeFromPlaylist(id, r.at);
    else changeSongs(id, (s) => (s === r.song ? null : s));
  };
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
          <div class="hero-m">{player ? `From ${EXTERNAL_NAMES[player.service]}` : plural(list.length, 'song')}</div>
          <div class="row-btns">
            {!player && <button class="b btn primary" disabled={!list.length} onClick={() => play(0)}>
              <Icon name="play" size={15} fill /> Play
            </button>}
            {!player && <button class="b btn" disabled={!list.length} onClick={() => play(null)}>
              Shuffle
            </button>}
            <DownloadButton list={mine} />
            {!readOnly && (
              <>
                <button class="b btn" onClick={() => setRenaming(true)}>
                  Rename
                </button>
                {/* The library in this browser only reads its files. */}
                {canManage() && !conn.value?.browser && (
                  <button class="b btn" disabled={!mine.length} onClick={() => (albumAsk.value = p)}>
                    Convert to album
                  </button>
                )}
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
      {!readOnly && <StillComing p={p} />}
      {!readOnly && p.online && <ImportedSongs p={p} />}
      {missing > 0 && (
        <div class="seg pl-tabs" role="group" aria-label="Show">
          {[false, true].map((m) => (
            <button class={`b seg-i${showMissing === m ? ' on' : ''}`} aria-pressed={showMissing === m} disabled={!m && !list.length} onClick={() => setOnMissing(m)}>
              {t(m ? 'bring.missing' : 'bring.found')} {(m ? missing : list.length).toLocaleString()}
            </button>
          ))}
        </div>
      )}
      {picking && <PickSong id={id} song={picking} onClose={() => setPicking(null)} />}
      {player ? (
        <iframe
          class={`embed-frame whole ${player.service}`}
          src={player.src}
          title={`${EXTERNAL_NAMES[player.service]} player`}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          referrerpolicy="strict-origin-when-cross-origin"
        />
      ) : showMissing ? (
        <MissingSongs p={p} onPick={setPicking} />
      ) : !list.length && p.online ? null : !list.length ? (
        <p class="muted">Add songs from any list with the ••• button, then Add to playlist.</p>
      ) : (
        <TrackList
          list={list}
          showAlbum
          play={play}
          onRemove={readOnly ? undefined : remove}
          onFix={readOnly ? undefined : (i) => (rows[i].song ? () => setPicking(rows[i].song!) : undefined)}
        />
      )}
    </div>
  );
}
