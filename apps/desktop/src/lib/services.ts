// Settings › Sources, the same rules as the Android app's Services.kt: the
// outside services your library can use, each with its own switch. Free
// music and lyrics keep their older `discover` and `lyricsOnline` switches,
// so every device agrees. YouTube, Spotify and SoundCloud are opt-in.
import { computed } from '@preact/signals';
import { settings, updateSettings, type Settings } from './store';

export interface ServicePrefs {
  added: boolean;
  on: boolean;
  search: boolean;
  home: boolean;
  clientId: string;
  clientSecret: string;
}

export interface Service {
  id: string;
  name: string;
  line: string;
  what: string;
  sends: string;
  caps: string[];
  color: string;
  searchable?: boolean;
  homeShelves?: boolean;
  keyHelp?: string;
  optIn?: boolean;
}

export const SERVICES: Service[] = [
  {
    id: 'free', name: 'Free music', line: 'Jamendo, ccMixter, Internet Archive', color: '#34C759', searchable: true, homeShelves: true,
    what: "Free and Creative Commons songs you can play and download into your library, with the license saved in the tags. Also adds songs you don't have yet to your mixes and New to you.",
    sends: 'The words you type in Search, and genre and artist names for suggestions. Never what you play or who you are.',
    caps: ['Search', 'Play', 'Download'],
  },
  {
    id: 'radio', name: 'Radio Browser', line: 'Over 40,000 internet radio stations', color: '#FF9F0A', searchable: true, homeShelves: true,
    what: 'Live internet radio from the free Radio Browser directory. Free, with nothing to set up.',
    sends: 'The station names and genres you look for. Stations play through your library.',
    caps: ['Radio', 'Search'],
  },
  {
    id: 'podcasts', name: 'Podcasts', line: 'Any podcast, or any RSS feed', color: '#BF5AF2',
    what: 'Find shows, follow them and play their episodes. New episodes show up on their own.',
    sends: 'The words you search for and the feeds you follow.',
    caps: ['Play', 'Search'],
  },
  {
    id: 'lyrics', name: 'LRCLIB', line: 'Synced lyrics', color: '#0A84FF',
    what: "Looks up lyrics when a song doesn't have them in its file, synced to the music when it can.",
    sends: 'The title, artist, album and length of the song.',
    caps: ['Lyrics'],
  },
  {
    id: 'details', name: 'Song details', line: 'MusicBrainz, iTunes, Deezer and more', color: '#30D158',
    what: 'Finds the right title, artist, album, year and track number for a song when you edit its details.',
    sends: 'The artist and title you search for, only when you tap Search.',
    caps: ['Metadata'],
  },
  {
    id: 'youtube', name: 'YouTube', line: 'Songs, live sessions and covers', color: '#FF453A', searchable: true,
    what: "Finds songs on YouTube from its public search page, with no account or key. They play in FluidMusic's player: your server downloads just the sound for a while (with the YouTube downloader in Settings › Services), and nothing is added to your library unless you save it. Home also recommends songs from it, by the artists you play and ones that sound like them. YouTube's terms don't allow reading its pages this way, and it can stop working when YouTube changes them.",
    sends: "The words you type in Search. For Home's recommendations, the names of the artists you play most, to Deezer (to find artists that sound like them) and to YouTube. For new songs by artists you like, those artists' names, to Deezer (to see what's new), and the new songs' titles.",
    caps: ['Search', 'Play'],
  },
  {
    id: 'spotify', name: 'Spotify', line: "Spotify's catalogue", color: '#1DB954', searchable: true, optIn: true,
    what: "Finds songs on Spotify with its official search. Play the preview in Spotify's player, or let FluidMusic find a copy in your library or free music. Audio isn't downloaded.",
    sends: "The words you type in Search, with your app's client ID.",
    caps: ['Search', 'Preview'],
    keyHelp: 'Make a free app at developer.spotify.com/dashboard (any name, any redirect address), then copy its Client ID and Client secret here. No Spotify Premium needed.',
  },
  {
    id: 'soundcloud', name: 'SoundCloud', line: 'Tracks artists share publicly', color: '#FF7700', searchable: true, optIn: true,
    what: "Finds tracks on SoundCloud with its official search. They play in SoundCloud's own player inside FluidMusic.",
    sends: "The words you type in Search, with your app's client ID.",
    caps: ['Search', 'Play'],
    keyHelp: 'Register an app at soundcloud.com/you/apps, then copy its Client ID and Client secret here.',
  },
];

export const EXTERNAL_NAMES: Record<string, string> = { youtube: 'YouTube', spotify: 'Spotify', soundcloud: 'SoundCloud' };

export const serviceOf = (id: string) => SERVICES.find((s) => s.id === id);

const defaults = (id: string): ServicePrefs => {
  const opt = !!serviceOf(id)?.optIn;
  return { added: !opt, on: !opt, search: true, home: true, clientId: '', clientSecret: '' };
};

export function prefs(s: Settings, id: string): ServicePrefs {
  const p = { ...defaults(id), ...(s.services?.[id] ?? {}) };
  if (id === 'free') p.on = s.discover;
  if (id === 'lyrics') p.on = s.lyricsOnline;
  return p;
}

export const hasKey = (p: ServicePrefs) => !!p.clientId.trim() && !!p.clientSecret.trim();

export function usable(s: Settings, id: string): boolean {
  const p = prefs(s, id);
  return p.added && p.on && (!serviceOf(id)?.keyHelp || hasKey(p));
}
export const inSearch = (s: Settings, id: string) => usable(s, id) && prefs(s, id).search;
export const onHome = (s: Settings, id: string) => usable(s, id) && prefs(s, id).home;

/** The settings with [id]'s choices changed. */
export function withService(s: Settings, id: string, f: (p: ServicePrefs) => ServicePrefs): Settings {
  const p = f(prefs(s, id));
  const out: Settings = { ...s, services: { ...(s.services ?? {}), [id]: p } };
  if (id === 'free') out.discover = p.on;
  if (id === 'lyrics') out.lyricsOnline = p.on;
  return out;
}

export function setService(id: string, f: (p: ServicePrefs) => ServicePrefs): void {
  updateSettings(withService(settings.value, id, f));
}

export const addedServices = (s: Settings) => SERVICES.filter((x) => prefs(s, x.id).added);
export const servicesToAdd = (s: Settings) => SERVICES.filter((x) => !prefs(s, x.id).added);

export interface ExternalKey {
  client_id: string;
  client_secret: string;
}
/** Which playlist's songs to read; Spotify and SoundCloud need your key. */
export interface PlaylistRequest {
  service: string;
  id: string;
  key?: ExternalKey | null;
}

export function playlistRequest(s: Settings, p: { service: string; id: string }): PlaylistRequest {
  const x = prefs(s, p.service);
  return { service: p.service, id: p.id, key: hasKey(x) ? { client_id: x.clientId.trim(), client_secret: x.clientSecret.trim() } : null };
}

export interface ExternalRequest {
  q: string;
  youtube: boolean;
  spotify: ExternalKey | null;
  soundcloud: ExternalKey | null;
  /** Results per service (the server's default is 12, at most 40). */
  limit?: number;
  /** Look for playlists too (an older server ignores it). */
  playlists?: boolean;
  /** Artists you play most or follow, and artists that sound like them: your server ranks their songs a little higher and sends them nowhere. */
  taste?: string[];
  alike?: string[];
}

/** Results Search asks each service for: enough to show more than the first few. */
export const SEARCH_LIMIT = 30;

/** What to ask the server for, or null when none of the three is usable. `only` limits it to these services. */
export function externalRequest(s: Settings, q: string, limit = SEARCH_LIMIT, only?: string[]): ExternalRequest | null {
  const use = (id: string) => inSearch(s, id) && (!only || only.includes(id));
  const key = (id: string) => (use(id) ? { client_id: prefs(s, id).clientId.trim(), client_secret: prefs(s, id).clientSecret.trim() } : null);
  const r = { q: q.trim(), youtube: use('youtube'), spotify: key('spotify'), soundcloud: key('soundcloud'), limit };
  return r.q.length >= 2 && (r.youtube || r.spotify || r.soundcloud) ? r : null;
}

/** Search words that find a copy of a result in your library or free music. */
export function copyQuery(h: { title: string; artist: string | null }): string {
  const title = h.title.split(' (')[0].split(' [')[0];
  return [h.artist?.split(',')[0], title].filter(Boolean).join(' ').trim();
}

export const radioOn = computed(() => usable(settings.value, 'radio'));
export const podcastsOn = computed(() => usable(settings.value, 'podcasts'));
