// The song info panel (Details, File, Lyrics, History), for songs in your
// library and for ones found online that you haven't played or saved.
import { signal } from '@preact/signals';
import { suggestionTrack, type ExternalHit, type OnlineAbout, type Track } from './api';
import { fmtTime } from './format';
import { t as tr } from './i18n';
import { EXTERNAL_NAMES } from './services';

export type InfoTab = 'details' | 'file' | 'lyrics' | 'history';
export const infoTrack = signal<Track | null>(null);
export const infoTab = signal<InfoTab>('details');
/** The picture of a song found online, for mediaImageUrl (your own songs have their cover). */
export const infoImage = signal<string | null>(null);

export function openInfo(t: Track, tab: InfoTab = 'details', image: string | null = null): void {
  infoTrack.value = t;
  infoTab.value = tab;
  infoImage.value = image;
}

/** A song found online, as the song Song info shows. Only for showing: nothing plays it. */
export function hitTrack(h: ExternalHit): Track {
  const name = EXTERNAL_NAMES[h.service] ?? h.service;
  return {
    ...suggestionTrack({
      id: `info-${h.service}-${h.id}`,
      title: h.title,
      artist: h.artist ?? '',
      source: name,
      license: '',
      duration_ms: h.duration_ms ?? 0,
      page: h.url,
      genres: [],
      because: '',
      has_cover: false,
    }),
    artist: h.artist,
    codec: '',
  };
}

export const openHitInfo = (h: ExternalHit): void => openInfo(hitTrack(h), 'details', h.image);

/** Whether the server can say more about this page (YouTube and SoundCloud). */
export function hasAbout(page: string | null | undefined): page is string {
  try {
    const host = new URL(page ?? '').hostname;
    return ['youtube.com', 'youtu.be', 'soundcloud.com'].some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

/** The lines Song info shows for a song online: what the search found, and what its page says once that's in. */
export function onlineRows(t: Track, a: OnlineAbout | null): [string, string][] {
  const title = a?.title || t.title;
  const ms = a?.duration_ms || t.duration_ms;
  // The song's own details, else who put it up.
  const artist = a?.artist || t.artist;
  const rows: [string, string | null | undefined][] = [
    [tr('info.f.title'), title],
    [tr('info.song'), a?.track !== title ? a?.track : null],
    [tr('info.f.artist'), artist],
    [tr('info.channel'), a?.channel !== artist ? a?.channel : null],
    [tr('info.f.album'), a?.album || t.album],
    [tr('info.f.genre'), a?.genre || t.genre],
    [tr('info.length'), ms ? fmtTime(ms / 1000) : null],
    [tr('info.released'), a?.released],
    [tr('info.uploaded'), a?.uploaded],
    [tr('info.onlinePlays'), a?.plays != null ? a.plays.toLocaleString() : null],
    [tr('info.foundOn'), t.external?.source],
    // A YouTube song that's playing says "Not saved" there.
    [tr('info.license'), t.external?.id.startsWith('yt-') ? null : t.external?.license],
  ];
  return rows.filter((r): r is [string, string] => !!r[1]);
}
