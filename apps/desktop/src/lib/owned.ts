// Whether a song found online is one you already have, so it isn't
// downloaded twice. The same rules as the server's (server/src/owned.rs),
// which checks again before it files a download, and Android's Owned.kt.
//
// A result is yours when one of your songs came from the same page (the
// YouTube video, the SoundCloud track), or has the same name by the same
// artist. Words like "Official Video" or "Remastered" don't make a different
// song; "Live", "Remix" or "Acoustic" do.
import { fold } from './searchFilters';

/** Words in brackets that don't make a different song. */
const NOISE =
  /\b(official|music|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|1080p|720p|explicit|clean|mv|m\/v|remaster(ed)?|full|song|single|topic|vevo|color coded|with|ft|feat|prod|by|from)\b/g;

/** A song's name for comparing: folded, without brackets that only say "Official Video" and the like. */
export function songKey(title: string | null | undefined): string {
  let t = fold(title ?? '');
  // "(Official Video)", "[HD]", "- 2011 Remaster": dropped. "(Live)", "(Remix)": kept.
  t = t.replace(/[([]([^)\]]*)[)\]]/g, (_whole, inner: string) => {
    const left = inner.replace(/\d+/g, ' ').replace(NOISE, ' ').replace(/[^\p{L}\p{N}]+/gu, '');
    return left ? ` ${inner} ` : ' ';
  });
  t = t.replace(/\s+-\s+(\d{4}\s+)?remaster(ed)?(\s+\d{4})?(\s+version)?\s*$/, '');
  t = t.replace(/\s+-\s+official\s+(music\s+)?(video|audio)\s*$/, '');
  return t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** An artist's name for comparing: folded, without " - Topic" and "VEVO". */
export function artistKey(artist: string | null | undefined): string {
  return fold(artist ?? '')
    .replace(/\s*-\s*topic\s*$/, '')
    .replace(/vevo\s*$/, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The same page whatever its address looks like: a YouTube video's id, or the address without query. */
export function sourceKey(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
  else if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    id = u.searchParams.get('v');
    if (!id) {
      const [, kind, v] = u.pathname.split('/');
      if (['shorts', 'embed', 'live', 'v'].includes(kind ?? '')) id = v ?? null;
    }
  }
  if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) return `youtube:${id}`;
  const path = u.pathname.replace(/\/+$/, '').toLowerCase();
  return `${host}${path}`;
}

/** What a result says it is: YouTube often puts "Artist - Song" in the title and a channel name in the artist. */
export function songOf(title: string, artist: string | null | undefined): { title: string; artist: string } {
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) return { title: m[2], artist: m[1] };
  return { title, artist: artist ?? '' };
}

interface OwnedSong {
  id: number;
  title: string | null;
  artist: string | null;
  album_artist?: string | null;
  duration_ms?: number;
  source?: string | null;
}

/** Your songs, ready to look things up in. */
export interface OwnedIndex<T extends OwnedSong> {
  bySource: Map<string, T>;
  byName: Map<string, T[]>;
}

export function ownedIndex<T extends OwnedSong>(tracks: T[]): OwnedIndex<T> {
  const bySource = new Map<string, T>();
  const byName = new Map<string, T[]>();
  for (const t of tracks) {
    const s = sourceKey(t.source);
    if (s && !bySource.has(s)) bySource.set(s, t);
    const k = songKey(t.title);
    if (!k) continue;
    const list = byName.get(k);
    if (list) list.push(t);
    else byName.set(k, [t]);
  }
  return { bySource, byName };
}

/** Whether two artist names are the same artist ("Björk" and "Björk & Thom Yorke" count). */
export function sameArtist(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = artistKey(a);
  const y = artistKey(b);
  if (!x || !y) return false;
  return x === y || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `);
}

/** Your copy of a song found online, if you have one. */
export function ownedCopy<T extends OwnedSong>(
  idx: OwnedIndex<T>,
  hit: { url?: string | null; title: string | null; artist?: string | null; duration_ms?: number | null },
): T | null {
  const s = sourceKey(hit.url);
  if (s) {
    const t = idx.bySource.get(s);
    if (t) return t;
  }
  const tries = [{ title: hit.title ?? '', artist: hit.artist ?? '' }];
  if (hit.title) tries.push(songOf(hit.title, hit.artist));
  for (const h of tries) {
    const list = idx.byName.get(songKey(h.title));
    if (!list) continue;
    const t = list.find((x) => sameArtist(x.artist ?? x.album_artist, h.artist) && closeLength(x.duration_ms, hit.duration_ms));
    if (t) return t;
  }
  return null;
}

/** Lengths that could be the same recording (a music video often runs a little longer). */
function closeLength(a: number | null | undefined, b: number | null | undefined): boolean {
  if (!a || !b) return true;
  return Math.abs(a - b) <= 45_000;
}
