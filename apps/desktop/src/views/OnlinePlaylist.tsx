// A playlist found online (YouTube, Spotify, SoundCloud), opened to see its
// songs. YouTube's play one after the other in FluidMusic's own player, with
// your own copy of the songs you already have.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { Cover } from '../components/Cover';
import { playExternal, playsOnYoutube, youtubeTrack } from '../components/EmbedPlayer';
import { FoundRow, useOwned } from '../components/Found';
import { Icon } from '../components/Icon';
import { ApiError, type Api, type ExternalPlaylist, type OnlinePlaylist, type PlaylistAlbum } from '../lib/api';
import { logLookups } from '../lib/discovery';
import { plural } from '../lib/format';
import { playTracks, shufflePlay } from '../lib/player';
import { EXTERNAL_NAMES, playlistRequest } from '../lib/services';
import { downloadPlaylist, downloadedList, listProgress } from '../lib/playlistDownload';
import { canManage } from '../lib/saveSong';
import { DOWNLOADABLE, dlTool, loadSiteDownloads } from '../lib/siteDownloads';
import { api, go, settings, showToast } from '../lib/store';

/**
 * "Download playlist": saves every song and makes it a playlist of yours, then
 * says how it's going. With the downloader off, it opens where to turn it on.
 */
export function DownloadPlaylist({ p, cls = 'lnk' }: { p: ExternalPlaylist; cls?: string }) {
  const [busy, setBusy] = useState(false);
  const [album, setAlbum] = useState<PlaylistAlbum | null>(null);
  const a = api.value;
  const tool = dlTool.value;
  // On the playlist's own page: the album you made from it, if you did.
  const ask = cls === 'btn' && !!a && !!tool?.supported && DOWNLOADABLE.has(p.service) && canManage();
  useEffect(() => {
    let gone = false;
    setAlbum(null);
    if (ask)
      a.playlistAlbum(p.url).then(
        (r) => !gone && setAlbum(r?.album ?? null),
        () => {}, // An older server has none.
      );
    return () => {
      gone = true;
    };
  }, [a, p.url, ask]);
  if (!a || !tool?.supported || !DOWNLOADABLE.has(p.service) || !canManage()) return null;
  const mine = downloadedList(p.url);
  const at = mine && listProgress(mine);
  if (at && (at.live || at.have === at.total))
    return (
      <button class={`b ${cls}`} title="Open it in your library" onClick={() => go({ name: 'playlist', id: mine.id })}>
        {at.live ? `Downloading ${at.have} of ${at.total}` : 'In your library'}
      </button>
    );
  const start = async () => {
    if (!tool.ready) {
      showToast('Turn on the YouTube downloader here first, then press Download playlist again.');
      return go({ name: 'settings', section: 'services' });
    }
    setBusy(true);
    // The songs' names find the ones you already have from somewhere else.
    if (!opened.value[keyOf(p)]?.got) await read(a, p);
    await downloadPlaylist(a, { url: p.url, title: p.title }, opened.value[keyOf(p)]?.got?.songs);
    setBusy(false);
  };
  const inAlbum = album?.album_id != null;
  return (
    <>
      {inAlbum && (
        <button class={`b ${cls}`} title={`Open ${album.title}`} onClick={() => go({ name: 'album', id: album.album_id! })}>
          Open your album
        </button>
      )}
      <button class={`b ${cls}`} disabled={busy} onClick={() => void start()}>
        {cls === 'btn' && <Icon name="download" size={15} />} {busy ? 'Reading the playlist…' : inAlbum ? 'Add new songs' : 'Download playlist'}
      </button>
    </>
  );
}

interface Opened {
  a: Api;
  got: OnlinePlaylist | null;
  error: string | null;
}

/** Playlists read this session, so coming back to one doesn't ask again. */
const opened = signal<Record<string, Opened>>({});
const keyOf = (p: ExternalPlaylist) => `${p.service}:${p.id}`;

/** Why a playlist's songs didn't come, in words. */
export function whyNot(e: unknown): string {
  if (e instanceof ApiError && (e.status === 404 || e.status === 405)) return 'Your server needs an update before it can show the songs in a playlist.';
  return e instanceof Error ? e.message : 'The songs didn’t load.';
}

async function read(a: Api, p: ExternalPlaylist): Promise<void> {
  const k = keyOf(p);
  const put = (o: Partial<Opened>) => (opened.value = { ...opened.value, [k]: { a, got: null, error: null, ...o } });
  put({});
  try {
    const got = await a.externalPlaylist(playlistRequest(settings.value, p));
    logLookups(got.lookups ?? [], 'your server');
    put({ got });
  } catch (e) {
    put({ error: whyNot(e) });
  }
}

/** How many rows to draw at first. */
const FIRST = 100;

export function OnlinePlaylistPage({ p }: { p: ExternalPlaylist }) {
  const a = api.value;
  const name = EXTERNAL_NAMES[p.service] ?? p.service;
  const o = opened.value[keyOf(p)];
  const mine = o && o.a === a ? o : undefined;
  const [all, setAll] = useState(false);
  const owned = useOwned();
  useEffect(() => {
    void loadSiteDownloads(a);
    if (a && (!mine || mine.error)) void read(a, p);
  }, [a]);
  const songs = mine?.got?.songs ?? [];
  const youtube = p.service === 'youtube';
  // Spotify and SoundCloud only play in their own player.
  const queue = () => songs.map((h) => owned(h) ?? youtubeTrack(h));
  const play = (at: number | null) => {
    const list = queue();
    if (playsOnYoutube(list, at ?? 0)) return;
    if (at === null) shufflePlay(list);
    else playTracks(list, at);
    if (at !== null && !owned(songs[at])) showToast('Getting it from YouTube. This takes a few seconds.');
  };
  const wholePlaylist = () =>
    playExternal({ service: p.service, id: p.id, title: p.title, artist: p.owner, duration_ms: null, image: p.image, url: p.url, embed: p.embed });
  const count = mine?.got?.count ?? p.count ?? (mine?.got ? songs.length : null);
  return (
    <div class="page">
      <div class="hero">
        <div class="hero-art">
          <Cover src={p.image ? (a?.mediaImageUrl(p.image) ?? null) : null} trackId={null} seed={p.title} radius={10} />
        </div>
        <div class="hero-info">
          <div class="eyebrow">Playlist on {name}</div>
          <h1 class="hero-t">{mine?.got?.title ?? p.title}</h1>
          <div class="hero-m">{[mine?.got?.owner ?? p.owner, count != null ? plural(count, 'song') : null].filter(Boolean).join(' · ')}</div>
          <div class="row-btns">
            {youtube ? (
              <>
                <button class="b btn primary" disabled={!songs.length} onClick={() => play(0)}>
                  <Icon name="play" size={15} fill /> Play
                </button>
                <button class="b btn" disabled={!songs.length} onClick={() => play(null)}>
                  Shuffle
                </button>
              </>
            ) : (
              <button class="b btn primary" onClick={wholePlaylist}>
                <Icon name="play" size={15} fill /> Play in {name}'s player
              </button>
            )}
            <DownloadPlaylist p={p} cls="btn" />
            <button class="b btn" onClick={() => window.open(p.url, '_blank', 'noopener')}>
              Open on {name}
            </button>
          </div>
        </div>
      </div>
      {!mine || (!mine.got && !mine.error) ? (
        <div class="search-wait" aria-busy="true">
          <p class="muted">Getting the songs…</p>
          {[0, 1, 2, 3, 4].map(() => (
            <div class="skel row-skel" />
          ))}
        </div>
      ) : mine.error ? (
        <p class="muted" role="alert">
          {mine.error}{' '}
          <button class="b lnk" onClick={() => a && void read(a, p)}>
            Try again
          </button>
        </p>
      ) : !songs.length ? (
        <p class="muted">There are no songs in this playlist that can be played.</p>
      ) : (
        <>
          <div class="found-list">
            {(all ? songs : songs.slice(0, FIRST)).map((h, i) => (
              <FoundRow key={`${i}:${h.id}`} h={h} mine={owned(h)} play={youtube ? () => play(i) : undefined} />
            ))}
          </div>
          {songs.length > FIRST && !all && (
            <button class="b lnk see-more" onClick={() => setAll(true)}>
              See {songs.length - FIRST} more
            </button>
          )}
          {mine.got?.more && (all || songs.length <= FIRST) && (
            <p class="muted">These are the first {songs.length} songs. The rest are on {name}.</p>
          )}
        </>
      )}
    </div>
  );
}
