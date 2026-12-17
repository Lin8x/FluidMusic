import type { Track } from './api';

/** 257 -> "4:17", 3725 -> "1:02:05" */
export function fmtTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Album length like the mockup: "31 min" or "1 hr 12 min". */
export function fmtLength(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} hr ${min % 60} min`;
}

export function plural(n: number, one: string, many = one + 's'): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** "FLAC 24/96", "ALAC 16/44", "AAC 256", "MP3 320", like the mockup. */
export function fmtFormat(t: Pick<Track, 'codec' | 'sample_rate' | 'bit_depth' | 'bitrate'>): string {
  const lossless = ['FLAC', 'ALAC', 'PCM'].includes(t.codec);
  if (lossless && t.bit_depth && t.sample_rate) {
    return `${t.codec === 'PCM' ? 'WAV' : t.codec} ${t.bit_depth}/${Math.floor(t.sample_rate / 1000)}`;
  }
  if (t.bitrate) return `${t.codec} ${t.bitrate}`;
  return t.codec;
}

export function trackTitle(t: Pick<Track, 'title'>): string {
  return t.title || 'Unknown song';
}

export function trackArtist(t: Pick<Track, 'artist' | 'album_artist'>): string {
  return t.artist || t.album_artist || 'Unknown artist';
}

/** "Good morning" / "Good afternoon" / "Good evening" by local hour. */
export function greeting(hour: number): string {
  if (hour < 5) return 'Good evening';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
export function formatAgo(when: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - when) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${plural(m, 'minute')} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${plural(h, 'hour')} ago`;
  const d = Math.round(h / 24);
  return `${plural(d, 'day')} ago`;
}

const SITES: [string, string][] = [
  ['youtube.com', 'YouTube'],
  ['youtu.be', 'YouTube'],
  ['soundcloud.com', 'SoundCloud'],
  ['snd.sc', 'SoundCloud'],
  ['bandcamp.com', 'Bandcamp'],
  ['vimeo.com', 'Vimeo'],
  ['mixcloud.com', 'Mixcloud'],
  ['audiomack.com', 'Audiomack'],
  ['archive.org', 'Internet Archive'],
  ['jamendo.com', 'Jamendo'],
  ['freemusicarchive.org', 'Free Music Archive'],
  ['nicovideo.jp', 'Niconico'],
  ['bilibili.com', 'Bilibili'],
  ['tiktok.com', 'TikTok'],
  ['twitch.tv', 'Twitch'],
];

/** The site a song's source link is on ("YouTube", "SoundCloud"…, or its host name), as the server names it. */
export function sourceName(url: string): string {
  let host = '';
  try {
    host = new URL(url.trim()).hostname.toLowerCase();
  } catch {
    return '';
  }
  host = host.replace(/^www\./, '').replace(/^m\./, '');
  if (host.startsWith('music.youtube.')) return 'YouTube Music';
  const hit = SITES.find(([d]) => host === d || host.endsWith('.' + d));
  return hit ? hit[1] : host;
}
