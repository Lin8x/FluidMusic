// Client for the fluidmusic-server HTTP API.
import type { NearbyDevice } from "./nearby";
import type { AwayLeft, AwayRows, AwayState, Guide, WayKind } from "./away";
import { confirmItsYou, signInAgain } from './confirm';

/** A song found on YouTube, Spotify or SoundCloud. */
export interface ExternalHit {
  service: string;
  id: string;
  title: string;
  artist: string | null;
  duration_ms: number | null;
  /** Image id for mediaImageUrl. */
  image: string | null;
  url: string;
  /** The service's own embedded player. */
  embed: string | null;
  /** How good a result it is, in percent; under 60 is a loose match (none from an older server). */
  score?: number;
}

/** What YouTube or SoundCloud says about a song, for Song info (server source.rs). */
export interface OnlineAbout {
  /** The page's whole title. */
  title: string | null;
  /** The song's own name, when the site has it apart from the title. */
  track: string | null;
  artist: string | null;
  /** Who put it up. */
  channel: string | null;
  album: string | null;
  genre: string | null;
  /** YYYY-MM-DD, or just the year. */
  released: string | null;
  uploaded: string | null;
  plays: number | null;
  duration_ms: number | null;
  description: string | null;
}

/** One song from a new release. */
export interface NewSong {
  /** The artist it was looked up for. */
  artist: string;
  title: string;
  /** The single, EP or album it's on. */
  release: string;
  /** single, ep or album. */
  kind: string;
  /** The day it came out, as YYYY-MM-DD. */
  date: string;
  duration_ms: number | null;
  /** Image id for mediaImageUrl. */
  image: string;
  /** The release's page on Deezer. */
  url: string;
}

/** One song in an artist's catalogue. `artist` is someone else when they're a guest on it. */
export interface CatalogueSong extends NewSong {
  /** How much it's played on Deezer: higher is more. */
  rank: number;
}

/** One album, EP or single by an artist who may not be in your library. */
export interface ArtistAlbum {
  title: string;
  /** single, ep or album. */
  kind: string;
  /** The day it came out, as YYYY-MM-DD. */
  date: string;
  /** Image id for mediaImageUrl. */
  image: string;
  /** Its page on Deezer. */
  url: string;
}

/** An artist's photo and releases; empty when Deezer doesn't know them. */
export interface ArtistProfile {
  /** Image id for mediaImageUrl. */
  picture: string | null;
  albums: ArtistAlbum[];
  lookups: Lookup[];
}

/** A playlist found on YouTube, Spotify or SoundCloud. */
/** What's in a playlist found online. */
export interface OnlinePlaylist {
  title: string | null;
  owner: string | null;
  /** How many songs the service says it has. */
  count: number | null;
  songs: ExternalHit[];
  /** It has more songs than were read. */
  more: boolean;
  lookups: Lookup[];
}
export interface ExternalPlaylist {
  service: string;
  id: string;
  title: string;
  /** Who made it. */
  owner: string | null;
  /** How many songs, when the service says. */
  count: number | null;
  image: string | null;
  url: string;
  /** The service's player for the whole playlist. */
  embed: string | null;
}

/** A YouTube video your server can stream to the app (newer servers, yt-dlp on). */
export interface WatchStream {
  id: string;
  /** False when YouTube only offered sound. */
  video: boolean;
  mime: string;
  title: string | null;
  duration_ms: number | null;
}

/** A playlist download that started: each song is its own download. */
export interface PlaylistStart {
  title: string | null;
  count: number;
  already: number;
  /** How many songs the playlist has, when that's known (servers from 0.34). */
  total?: number | null;
  /** In the playlist's order. */
  jobs: DownloadJob[];
  /** The album its songs go on, when you turned this playlist into one. */
  album?: PlaylistAlbum | null;
}

/** An album made from a playlist. */
export interface PlaylistAlbum {
  /** What undoes it. */
  id: string;
  /** Null while none of its songs are here. */
  album_id: number | null;
  title: string;
  artist: string;
}

export interface PlaylistToAlbum {
  title: string;
  artist: string;
  /** The songs, in order. */
  tracks: number[];
  /** The online playlist it was downloaded from, and its songs. */
  url?: string;
  pages?: { url: string; track?: number }[];
}

/** yt-dlp on the server (Settings › Sources › Download tools). */
export interface DownloadTool {
  /** yt-dlp runs on the server's computer. */
  supported: boolean;
  on: boolean;
  /** On, and yt-dlp is there. */
  ready: boolean;
  installing: boolean;
  version: string | null;
  /** When a newer release was last looked for (Unix seconds). */
  checked: number;
  error: string | null;
  /** The server has ffmpeg, for videos above 360p. */
  ffmpeg: boolean;
}

export interface DownloadJob {
  id: string;
  url: string;
  video: boolean;
  state: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  title: string | null;
  error: string | null;
  path: string | null;
  duplicate: boolean;
  /** A song asked for by name; `url` is empty until the server finds it. */
  wanted?: { title: string; artist: string | null; ms: number | null; page: string | null };
}

/** A song to download with others: from its page, or found by its name. */
export interface SongToGet {
  title: string;
  artist: string | null;
  ms: number | null;
  /** Its page on YouTube or SoundCloud, when that's known. */
  url?: string;
  /** Its page in an artist's catalogue. */
  page?: string;
}

/** One of a song's artists. */
export interface ArtistRef {
  id: number;
  name: string;
}

export interface Track {
  id: number;
  album_id: number | null;
  /** The first artist. */
  artist_id: number | null;
  /** Everyone the song is by (see credits.ts). Missing from older servers. */
  artists?: ArtistRef[];
  title: string | null;
  artist: string | null;
  album: string | null;
  album_artist: string | null;
  track_no: number | null;
  disc_no: number | null;
  year: number | null;
  genre: string | null;
  duration_ms: number;
  codec: string;
  sample_rate: number | null;
  bit_depth: number | null;
  bitrate: number | null;
  /** ReplayGain in hundredths of a dB, or null when the file has none. */
  gain_track?: number | null;
  gain_album?: number | null;
  /** The page the song came from (a YouTube video, a SoundCloud track…), or null for files that were added. */
  source?: string | null;
  /** Set for songs suggested by discovery (not in your library). */
  external?: ExternalSong;
  /** Set for a live radio station played through your server. */
  radio?: RadioRef;
  /** Set for a podcast episode played through your server. */
  podcast?: EpisodeRef;
}

/** What the player needs to play a radio station. */
export interface RadioRef {
  /** Server id for /api/radio/stream/{id} (expires after a day). */
  id: string;
  uuid: string;
  image: string | null;
  homepage: string | null;
  country: string | null;
  codec: string | null;
  bitrate: number | null;
  tags: string[];
}

/** What the player needs to play a podcast episode. */
export interface EpisodeRef {
  /** Server id for /api/podcasts/stream/{id}. */
  id: string;
  feed: string;
  guid: string;
  show: string;
  image: string | null;
  /** Publication date as the feed gives it (usually RFC 2822). */
  published: string | null;
}

/** An episode's date in milliseconds, or null when it can't be read. */
export function publishedMs(
  p: string | number | null | undefined,
): number | null {
  if (p == null || p === "") return null;
  if (typeof p === "number") return p * 1000;
  const t = Date.parse(p);
  return Number.isFinite(t) ? t : null;
}

/** Songs from your own library (not suggestions, radio or podcasts). */
export const isLibraryTrack = (
  t: Pick<Track, "external" | "radio" | "podcast">,
) => !t.external && !t.radio && !t.podcast;

/** A stable negative id for things that aren't library songs. */
export function negId(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++)
    h = (Math.imul(h, 31) + key.charCodeAt(i)) | 0;
  return -Math.abs(h || 1);
}

export interface Station {
  id: string;
  uuid: string;
  name: string;
  tags: string[];
  country: string | null;
  codec: string | null;
  bitrate: number | null;
  homepage: string | null;
  image: string | null;
}

export interface PodcastHit {
  title: string;
  author: string | null;
  feed: string;
  image: string | null;
}

export interface Episode {
  guid: string;
  id: string;
  title: string;
  /** Publication date as the feed gives it (usually RFC 2822). */
  published: string | null;
  duration_s: number | null;
  description: string | null;
  mime: string | null;
}

export interface Feed {
  title: string;
  author: string | null;
  description: string | null;
  image: string | null;
  link: string | null;
  episodes: Episode[];
}

export interface Lyrics {
  /** LRC text with [mm:ss.xx] times. */
  synced: string | null;
  plain: string | null;
  /** 'file', 'LRCLIB', or the name of the lyrics plugin that found them. */
  source: string;
}

/** Lyrics found online for a song, to choose from. */
export interface FoundLyrics {
  /** "LRCLIB", a plugin's name, "YouTube description", "YouTube captions"… */
  source: string;
  /** What was found there, like "Artist – Title · Album · 3:45". */
  detail: string;
  synced: string | null;
  plain: string | null;
}

/** Listening to a song for its lyrics, on the computer the library runs on. */
export type TranscribeJob = (
  | { state: "idle" }
  | { state: "running"; kind: "listen" | "time"; step: string; started: number }
  | { state: "done"; kind: "listen" | "time"; lyrics: Lyrics; saved: boolean }
  | { state: "failed"; kind: "listen" | "time"; error: string }
) & {
  /** The speech-to-text program there ("Whisper", "whisper.cpp"…), or null. */
  transcriber: string | null;
};

/** A song you don't have yet, from a free or Creative Commons catalogue. */
export interface ExternalSong {
  /** Id for /api/discover/stream/{id}. */
  id: string;
  source: string;
  license: string;
  page: string | null;
  because: string;
  has_cover: boolean;
}

export interface Suggestion {
  id: string;
  title: string;
  artist: string;
  source: string;
  license: string;
  duration_ms: number;
  page: string | null;
  genres: string[];
  because: string;
  has_cover: boolean;
}

/** One plugin, installed or in the catalog (GET /api/plugins). */
export interface PluginView {
  id: string;
  name: string;
  by: string;
  version: string;
  kind: "Import" | "Source" | "Lyrics";
  about: string;
  /** What it may do, in words. */
  perms: string[];
  /** Came with FluidMusic and was reviewed. */
  reviewed: boolean;
  installed: boolean;
  on: boolean;
  crashes: number;
  error: string | null;
  settings: {
    key: string;
    label: string;
    secret: boolean;
    help: string | null;
    value: string | null;
    set: boolean;
  }[];
  color: string;
}

export interface Lookup {
  at: number;
  to: string;
  what: string;
}

export interface PlayerState {
  track_id: number | null;
  title: string | null;
  artist: string | null;
  position_ms: number;
  duration_ms: number;
  playing: boolean;
  volume: number;
}

export interface RemotePlayer {
  id: string;
  name: string;
  kind: "computer" | "web" | "phone" | "tablet" | "tv";
  state: PlayerState;
  seen_secs_ago: number;
  /** Goes up whenever the player reports; missing on older servers (no long polling then). */
  rev?: number;
}

// ---------- admin: music folders, tags, covers ----------

export interface LibraryFolder {
  path: string;
  /** Set in the server's config file (remove it there). */
  from_config: boolean;
  songs: number;
  exists: boolean;
  /** False when the OS won't let FluidMusic open it (missing on servers before 0.5.2). */
  readable?: boolean;
  writable: boolean;
}

/** The library file: what the library knows about each song, kept with the music. */
export interface LibraryFileStatus {
  /** Where it's written now. */
  path: string;
  /** True when someone chose the folder. */
  custom: boolean;
  /** The chosen folder, when there is one. */
  location: string | null;
  /** Where it goes when no folder is chosen (null with no music folder it can write to). */
  default_path: string | null;
  /** True when no music folder can be written to, so it's in the app's own data. */
  inside_app: boolean;
  /** Unix seconds of the last save. */
  saved_at: number | null;
  songs: number;
  missing: number;
  error: string | null;
  /** The music folder added songs go to. */
  add_to: string | null;
  /** The folder chosen for added songs (null: the first one). */
  add_to_choice: string | null;
  folders: string[];
}

/** A file kept out of the library (see `GET /api/hidden`). */
export interface HiddenFile {
  path: string;
  name: string;
  folder: string | null;
  title: string | null;
  artist: string | null;
  hidden_at: number;
  exists: boolean;
}

/** A deleted song kept from coming back (see `GET /api/blocked`). */
export interface BlockedSong {
  id: number;
  /** The deleted file's name. */
  name: string;
  title: string | null;
  artist: string | null;
  blocked_at: number;
}

/** A deleted song that can still be put back (see `GET /api/deleted`). */
export interface DeletedSong {
  id: string;
  /** The deleted file's name. */
  name: string;
  title: string | null;
  artist: string | null;
  duration_ms: number;
  deleted_at: number;
  /** When its file is removed for good. Unix seconds, like `deleted_at`. */
  expires_at: number;
  /** Songs deleted together, such as everything by an artist. */
  batch: { id: string; name: string } | null;
  /** Set when a phone keeps the file in its own bin. Only that phone can put it back. */
  system_path: string | null;
}

export interface AddedSong {
  track: Track | null;
  /** The music folder it went to, and its path inside it. */
  folder: string;
  path: string;
  /** The same file was already there. */
  duplicate: boolean;
}

export interface FolderListing {
  path: string;
  parent: string | null;
  folders: { path: string; name: string; songs: number }[];
}

/** Tag changes: only the fields that changed. `null` clears a number. */
export interface TagEdit {
  title?: string;
  /** The page the song came from; empty removes it. */
  source?: string;
  artist?: string;
  album?: string;
  album_artist?: string;
  genre?: string;
  track_no?: number | null;
  disc_no?: number | null;
  year?: number | null;
}

/** One possible set of details for a song, from a service (GET /api/tracks/{id}/lookup). */
export interface FoundSong {
  source: string;
  title: string;
  artist: string | null;
  album: string | null;
  album_artist: string | null;
  year: number | null;
  track_no: number | null;
  disc_no: number | null;
  genre: string | null;
  duration_ms: number | null;
  /** Picture id for mediaImageUrl(). */
  cover: string | null;
  link: string | null;
  release: string | null;
  score: number;
  /** From the song's own source (the page it was downloaded from). */
  from_source?: boolean;
}

export interface SongLookup {
  query: string;
  results: FoundSong[];
  sources: { source: string; found: number; error: string | null }[];
  lookups: Lookup[];
}

export interface TagCandidate {
  title: string;
  artist: string | null;
  album: string | null;
  album_artist: string | null;
  year: number | null;
  track_no: number | null;
  disc_no: number | null;
  /** MusicBrainz release id (for "Save cover"). */
  release: string | null;
  score: number;
}

// ---------- imports, ListenBrainz, videos ----------

export interface ImportItem {
  title: string | null;
  artist: string | null;
  album: string | null;
  /** The matching song in this library, or null when none was found. */
  track_id: number | null;
  /** How it matched: "exact", "good" or "title" (null when it didn't). */
  how: string | null;
  /** Its page (YouTube) and length, when the link or file has them. */
  url?: string | null;
  ms?: number | null;
  /** The day it was added to the playlist (2024-05-31), when the file says. */
  added?: string | null;
}

export interface ImportResult {
  format: string;
  /** `player`: the service's own player, when only that can play it. */
  playlists: { name: string; items: ImportItem[]; player?: string | null }[];
  likes: ImportItem[];
}

export interface Video {
  id: number;
  title: string | null;
  artist: string | null;
  duration_ms: number;
  /** The song it belongs to, when one matched. */
  track_id: number | null;
}

// ---------- admin: backup destinations ----------

export type Destination =
  | { kind: "folder"; path: string }
  | {
      kind: "s3";
      endpoint: string;
      region: string;
      bucket: string;
      access_key: string;
      secret_key: string;
      prefix: string;
      path_style: boolean;
    }
  | { kind: "webdav"; url: string; username: string; password: string }
  | {
      kind: "sftp";
      host: string;
      port: number;
      username: string;
      password: string;
      private_key: string;
      passphrase: string;
      path: string;
      fingerprint?: string;
    };

export interface Retention {
  last: number;
  daily: number;
  weekly: number;
  monthly: number;
}

export interface TargetRun {
  /** Seconds since 1970. */
  at: number;
  ok: boolean;
  note: string;
  size: number;
}

export interface BackupTarget {
  id: string;
  name: string;
  /** Secrets come back blank. */
  dest: Destination;
  /** "Folder", "S3", "WebDAV" or "SFTP". */
  kind: string;
  /** "hourly", "daily", "weekly", "manual" or a cron expression (UTC). */
  schedule: string;
  retention: Retention;
  encrypted: boolean;
  /** Newest first. */
  history: TargetRun[];
  last_ok: number | null;
  next: number | null;
  failing: boolean;
}

export interface TargetBody {
  name: string;
  dest: Destination;
  schedule: string;
  retention: Retention;
  /** Empty keeps the current one when editing. */
  password: string;
  encrypt: boolean;
}

export type RemoteCommand =
  | {
      action: "load";
      track_ids: number[];
      index: number;
      position_ms?: number;
      play?: boolean;
    }
  | { action: "play" | "pause" | "next" | "previous" }
  | { action: "seek"; position_ms: number }
  | { action: "volume"; volume: number };

/** Turns a suggestion into a playable track (with a negative, stable id). */
export function suggestionTrack(s: Suggestion): Track {
  return {
    id: negId(s.id),
    album_id: null,
    artist_id: null,
    title: s.title,
    artist: s.artist,
    album: null,
    album_artist: null,
    track_no: null,
    disc_no: null,
    year: null,
    genre: s.genres[0] ?? null,
    duration_ms: s.duration_ms,
    codec: "MP3",
    sample_rate: null,
    bit_depth: null,
    bitrate: null,
    external: {
      id: s.id,
      source: s.source,
      license: s.license,
      page: s.page,
      because: s.because,
      has_cover: s.has_cover,
    },
  };
}

export interface Album {
  id: number;
  title: string;
  album_artist: string | null;
  album_artist_id: number | null;
  year: number | null;
  track_count: number;
  duration_ms: number;
  cover_track_id: number | null;
  /** Made from a playlist, so its songs have covers of their own. Missing from older servers. */
  song_covers?: boolean;
}

export interface Artist {
  id: number;
  name: string;
  album_count: number;
  track_count: number;
  /** A picture was saved for the artist (artistPictureUrl). Missing from older servers. */
  has_picture?: boolean;
}

/** What people filled in about an artist. */
export interface ArtistInfo {
  bio?: string | null;
  genre?: string | null;
  /** Where they're from. */
  country?: string | null;
  /** The year they started. */
  started?: number | null;
  /** Their pages: a YouTube channel, a website… */
  links?: string[];
  /** The service the details came from (none: typed in). */
  source?: string | null;
}

/** Two artists that look like one artist under two names (GET /api/artists/same). */
export interface SameArtist {
  /** The one to keep (more songs). */
  keep: Artist;
  merge: Artist;
  why: string;
}

/** The artist as a service knows them (GET /api/artists/{id}/lookup). */
export interface FoundArtist {
  source: string;
  name: string;
  bio: string | null;
  genre: string | null;
  country: string | null;
  started: number | null;
  /** Picture id for mediaImageUrl(). */
  picture: string | null;
  link: string | null;
  website: string | null;
  about: string | null;
  score: number;
}

export interface ArtistLookup {
  query: string;
  results: FoundArtist[];
  sources: { source: string; found: number; error: string | null }[];
  lookups: Lookup[];
}

export interface AlbumDetail {
  album: Album;
  tracks: Track[];
}

export interface ArtistDetail {
  artist: Artist;
  albums: Album[];
  tracks: Track[];
  /** Missing from older servers. */
  info?: ArtistInfo;
  /** Other names merged into this artist. Missing from older servers. */
  aliases?: string[];
}

export interface SearchResults {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
}

export interface Stats {
  tracks: number;
  albums: number;
  artists: number;
  duration_ms: number;
}

export interface Health {
  ok: boolean;
  /** Stable random id of the server; likes and playlists are keyed by it. */
  id?: string;
  name: string;
  version: string;
  onion_address: string | null;
  transcoding: boolean;
  /** Someone can sign in from a browser here. */
  signin?: boolean;
}

export interface Me {
  id: number;
  name: string;
  role: "admin" | "listener";
  /** Set when this browser signed in with a password and a code. */
  expires_at?: number;
}

/** Someone who signs in from a browser. */
export interface BrowserPerson {
  id: number;
  name: string;
  role: "admin" | "listener";
  /** How many browsers they're signed in on. */
  browsers: number;
}

export interface TokenInfo {
  id: number;
  name: string;
  role: "admin" | "listener";
  created_at: number;
  last_used_at: number | null;
  expires_at?: number;
}

export interface SyncDevice {
  id: string;
  name: string;
  public_key: string;
  wrapped_key: string;
}

export interface ServerConn {
  /** Base URL without a trailing slash, e.g. `http://fluid.home.lan:8920`. */
  url: string;
  token: string;
  name?: string;
  /** This computer's own library (desktop); refreshed at each start. */
  local?: boolean;
  /** Music stored in this browser (no server). */
  browser?: boolean;
  /** Linked: `url` is on this computer and leads to the server through the encrypted channel (see linking.ts). */
  linked?: boolean;
  /** For sync: another device on the network, reached through the encrypted channel (see nearby.ts). */
  nearby?: boolean;
  /** For sync: the library in this app, which other devices sync through. */
  self?: boolean;
  /** What downloads and the kept library are filed under, when `url` changes at each start. */
  key?: string;
}

/** A device or server linked with its own key. */
export interface LinkedDevice {
  id: string;
  name: string;
  kind: string;
  permission: LinkPermission;
  /** "Security chip" or "Software key". */
  key: string;
  approved_by: string;
  added_at: number;
  last_seen: number | null;
  route: "home" | "vpn" | "public" | null;
}
/** Something a linked device or the server did. */
export interface LinkEvent {
  at: number;
  who: string;
  what: string;
  away: boolean;
}
export type LinkPermission = "full" | "listen" | "sync" | "backups";

/** A device waiting for approval. */
export interface LinkRequest {
  id: string;
  name: string;
  kind: string;
  wants: LinkPermission;
  /** Must be the same on the new device's screen. */
  digits: string;
}

export interface LinkCode {
  code: string;
  seconds: number;
  addresses: string[];
  /** The QR code, as rows of 1 (dark) and 0. */
  qr_rows: string[];
}

export type StreamQuality = "Original" | "High" | "Normal" | "Data saver";

/** Bitrates (kbit/s, Opus) for each quality; Original streams the file as is. */
export const QUALITY_KBPS: Record<StreamQuality, number | null> = {
  Original: null,
  High: 256,
  Normal: 160,
  "Data saver": 96,
};

/** Parses a JSON body; empty bodies (204, or 201 with nothing) give undefined. */
async function parseBody<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** What to say when the server can't play a song found online (same words on Android and iPhone). */
export function playProblem(id: string, status: number, said: string): string {
  if (status === 404)
    return id.startsWith("yt-")
      ? "your server needs an update to play YouTube songs"
      : "your server no longer has its link. Search for it again";
  return said || `your server answered ${status}`;
}

/** Normalises a typed server address: adds http:// and strips trailing slashes. */
export function normaliseUrl(input: string): string {
  let u = input.trim();
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = "http://" + u;
  try {
    const parsed = new URL(u);
    return (parsed.origin + parsed.pathname).replace(/\/+$/, "");
  } catch {
    return "";
  }
}

/** What a connection's downloads and kept lists are filed under. */
export const connKey = (c: ServerConn): string => c.key ?? c.url;

export class Api {
  constructor(
    public conn: ServerConn,
    private fetcher: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async req<T>(
    method: string,
    path: string,
    body?: unknown,
    confirmed = false,
  ): Promise<T> {
    let resp: Response;
    try {
      resp = await this.fetcher(this.conn.url + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.conn.token}`,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(confirmed ? { "X-Confirmed": "1" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, "Can't reach the server");
    }
    // A risky call on a linked server: ask the person, then send it again.
    if (resp.status === 428 && this.conn.linked && !confirmed) {
      if (await confirmItsYou()) return this.req<T>(method, path, body, true);
      throw new ApiError(428, "Cancelled");
    }
    // Signed in from a browser, away from home: the password and a new code again.
    if (resp.status === 428 && !this.conn.linked && !confirmed) {
      const send = (password: string, code: string) =>
        this.req<void>("POST", "/api/signin/again", { password, code }, true);
      if (await signInAgain(send)) return this.req<T>(method, path, body, true);
      throw new ApiError(428, "Cancelled");
    }
    if (!resp.ok) {
      let msg = resp.statusText || "Request failed";
      try {
        const j = await resp.json();
        if (j && typeof j.error === "string") msg = j.error;
      } catch {
        /* not JSON */
      }
      throw new ApiError(resp.status, msg);
    }
    return parseBody<T>(resp);
  }

  health = () => this.req<Health>("GET", "/api/health");
  me = () => this.req<Me>("GET", "/api/me");
  stats = () => this.req<Stats>("GET", "/api/stats");
  tracks = (limit = 5000, offset = 0) =>
    this.req<Track[]>("GET", `/api/tracks?limit=${limit}&offset=${offset}`);
  albums = () => this.req<Album[]>("GET", "/api/albums");
  album = (id: number) => this.req<AlbumDetail>("GET", `/api/albums/${id}`);
  artists = () => this.req<Artist[]>("GET", "/api/artists");
  artist = (id: number) => this.req<ArtistDetail>("GET", `/api/artists/${id}`);
  /** Pairs of artists that look like one artist under two names (admins). */
  sameArtists = () => this.req<{ same: SameArtist[] }>("GET", "/api/artists/same");
  /** "These aren't the same artist": they aren't suggested again. */
  notSameArtists = (a: number, b: number) =>
    this.req<void>("POST", "/api/artists/same/no", { a, b });
  /** Puts artist `id` into artist `into`; songs under either name show up as `into`. */
  mergeArtist = (id: number, into: number) =>
    this.req<{ artist: ArtistDetail | null }>("POST", `/api/artists/${id}/merge`, { into });
  /** Undoes a merge: songs tagged `name` get their own artist again after a scan. */
  /** Songs under `name` count as artist `id` from now on (an artist called `name` is merged in). */
  addArtistAlias = (id: number, name: string) =>
    this.req<{ artist: ArtistDetail | null }>("POST", `/api/artists/${id}/aliases`, { name });
  separateArtist = (id: number, name: string) =>
    this.req<void>("DELETE", `/api/artists/${id}/aliases?name=${encodeURIComponent(name)}`);
  /** A new name (another artist's name merges them) and details. Files aren't changed. */
  editArtist = (id: number, edit: { name?: string; info?: ArtistInfo }) =>
    this.req<{ artist: ArtistDetail | null }>("PUT", `/api/artists/${id}`, edit);
  /** The artist on MusicBrainz, Deezer, TheAudioDB, iTunes and YouTube. */
  lookupArtist = (id: number, q?: string) =>
    this.req<ArtistLookup>("GET", `/api/artists/${id}/lookup${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  /** Saves a picture from a lookup as the artist's picture. */
  setArtistPicture = (id: number, image: string) =>
    this.req<{ lookups: Lookup[] }>("PUT", `/api/artists/${id}/picture`, { image });
  removeArtistPicture = (id: number) => this.req<void>("DELETE", `/api/artists/${id}/picture`);
  search = (q: string, limit = 30) =>
    this.req<SearchResults>(
      "GET",
      `/api/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    );
  scan = () =>
    this.req<{
      libraries: {
        folder: string;
        added: number;
        updated: number;
        removed: number;
        failed: number;
      }[];
    }>("POST", "/api/scan");
  listTokens = () => this.req<TokenInfo[]>("GET", "/api/tokens");
  createToken = (name: string, admin = false) =>
    this.req<{ token: string; info: TokenInfo }>("POST", "/api/tokens", {
      name,
      admin,
    });
  // ---------- linked devices ----------
  away = () => this.req<AwayState>("GET", "/api/away");
  awayGuide = () => this.req<Guide>("GET", "/api/away/guide");
  /** Opens the listener a tunnel or proxy needs. */
  awayReady = () => this.req<{ target: string }>("POST", "/api/away/ready");
  awayAdd = (kind: WayKind, url: string) => this.req<void>("POST", "/api/away/ways", { kind, url });
  awayOff = (kind: WayKind) => this.req<{ left: AwayLeft | null }>("DELETE", `/api/away/ways/${kind}`);
  /** `patient` waits for a new address to spread. */
  awayTest = (kind: WayKind, patient: boolean) =>
    this.req<AwayRows>("POST", "/api/away/test", { kind, patient });
  awayToken = (token: string) =>
    this.req<{ domains: string[]; more: boolean }>("POST", "/api/away/cloudflare/token", { token });
  awayForget = () => this.req<void>("DELETE", "/api/away/cloudflare/token");
  awayDomain = (domain: string) =>
    this.req<{ host: string }>("POST", "/api/away/cloudflare/domain", { domain });
  awayKey = (domain: string, token: string, anyway: boolean) =>
    this.req<{ more: boolean }>("POST", "/api/away/cloudflare/key", { domain, token, anyway });
  awayStart = (domain: string, host: string, gate: boolean) =>
    this.req<void>("POST", "/api/away/cloudflare/start", { domain, host, gate });
  // Devices on the same network (only the library inside the app answers these).
  nearbyVisible = (name: string) =>
    this.req<{ requests: LinkRequest[] }>("POST", "/api/nearby/visible", { name });
  nearbyFind = () => this.req<NearbyDevice[]>("POST", "/api/nearby/find", {});
  nearbyLink = (address: string, name: string) =>
    this.req<{ digits: string }>("POST", "/api/nearby/link", { address, name, kind: "computer" });
  nearbyFinish = () => this.req<{ name: string }>("POST", "/api/nearby/finish", {});
  nearbyOpen = () => this.req<{ url: string; token: string }>("POST", "/api/nearby/open", {});
  nearbyForget = () => this.req<void>("DELETE", "/api/nearby/link");
  nearbyPair = (device: string) =>
    this.req<{ code: string; public_key: string } | null>("GET", `/api/nearby/pairs?device=${device}`);
  newLinkCode = () => this.req<LinkCode>("POST", "/api/link/code");
  linkRequests = () => this.req<LinkRequest[]>("GET", "/api/link/requests");
  approveLink = (id: string, permission: LinkPermission) =>
    this.req<{ device: string }>("POST", `/api/link/requests/${id}/approve`, { permission });
  denyLink = (id: string) => this.req<void>("POST", `/api/link/requests/${id}/deny`);
  linkedDevices = () => this.req<LinkedDevice[]>("GET", "/api/link/devices");
  renameLinked = (id: string, name: string) =>
    this.req<void>("PUT", `/api/link/devices/${id}`, { name });
  removeLinked = (id: string) => this.req<void>("DELETE", `/api/link/devices/${id}`);
  /** Takes back a removal from the last 7 days. */
  restoreLinked = (id: string) =>
    this.req<void>("POST", `/api/link/devices/${id}/restore`);
  removedLinked = () =>
    this.req<{ id: string; name: string; removed_at: number }[]>("GET", "/api/link/removed");

  /** What other linked devices did away from home, told to this one once. */
  linkNews = () => this.req<LinkEvent[]>("POST", "/api/link/news", {});

  /** Signs in from a browser; the answer's token ends after 30 days. */
  signIn = (name: string, password: string, code: string) =>
    this.req<{ token: string }>("POST", "/api/signin", { name, password, code });
  signOut = () => this.req<void>("POST", "/api/signin/out");
  browserPeople = () => this.req<{ people: BrowserPerson[]; away: boolean }>("GET", "/api/signins");
  addBrowserPerson = (name: string, password: string, admin: boolean) =>
    this.req<{ id: number; secret: string; qr_rows: string[] }>("POST", "/api/signins", { name, password, admin });
  /** The first code from their authenticator app turns the sign-in on. */
  readyBrowserPerson = (id: number, code: string) => this.req<void>("POST", `/api/signins/${id}/ready`, { code });
  removeBrowserPerson = (id: number) => this.req<void>("DELETE", `/api/signins/${id}`);
  revokeToken = (id: number) => this.req<void>("DELETE", `/api/tokens/${id}`);

  // ---------- sync ----------

  private async raw(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: BodyInit,
    confirmed = false,
  ): Promise<Response> {
    let resp: Response;
    try {
      resp = await this.fetcher(this.conn.url + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.conn.token}`,
          ...headers,
          ...(confirmed ? { "X-Confirmed": "1" } : {}),
        },
        body,
      });
    } catch {
      throw new ApiError(0, "Can't reach the server");
    }
    if (resp.status === 428 && this.conn.linked && !confirmed && (await confirmItsYou()))
      return this.raw(method, path, headers, body, true);
    return resp;
  }

  private async jsonOrThrow<T>(resp: Response): Promise<T> {
    if (!resp.ok) {
      let msg = resp.statusText;
      let extra: Record<string, unknown> = {};
      try {
        extra = await resp.json();
        if (typeof extra.error === "string") msg = extra.error;
      } catch {
        /* not JSON */
      }
      throw Object.assign(new ApiError(resp.status, msg), { extra });
    }
    return parseBody<T>(resp);
  }

  syncCreate = (body: { id: string; data: string; device: SyncDevice }) =>
    this.req<{ version: number; epoch: number }>("POST", "/api/sync", body);

  async syncGet(
    id: string,
    device: string,
  ): Promise<{ data: Uint8Array; version: number; epoch: number; newKey: boolean }> {
    const r = await this.raw("GET", `/api/sync/${id}`, { "X-Device": device });
    if (!r.ok) await this.jsonOrThrow(r);
    return {
      data: new Uint8Array(await r.arrayBuffer()),
      version: Number(r.headers.get("x-version")),
      epoch: Number(r.headers.get("x-epoch")),
      newKey: r.headers.has("x-new-key"),
    };
  }

  async syncPut(
    id: string,
    device: string,
    version: number,
    epoch: number,
    data: Uint8Array,
  ): Promise<{ version: number }> {
    const r = await this.raw(
      "PUT",
      `/api/sync/${id}`,
      {
        "X-Device": device,
        "X-Version": String(version),
        "X-Epoch": String(epoch),
        "Content-Type": "application/octet-stream",
      },
      data as unknown as BodyInit,
    );
    return this.jsonOrThrow(r);
  }

  syncDelete = async (id: string, device: string) =>
    this.jsonOrThrow<void>(
      await this.raw("DELETE", `/api/sync/${id}`, { "X-Device": device }),
    );
  syncDevices = async (id: string, device: string) =>
    this.jsonOrThrow<
      { id: string; name: string; added_at: number; last_seen: number | null }[]
    >(await this.raw("GET", `/api/sync/${id}/devices`, { "X-Device": device }));
  syncPublicKeys = async (id: string, device: string) =>
    this.jsonOrThrow<{ id: string; public_key: string }[]>(
      await this.raw("GET", `/api/sync/${id}/public-keys`, {
        "X-Device": device,
      }),
    );
  syncMyKey = async (id: string, device: string) =>
    this.jsonOrThrow<{ wrapped_key: string; epoch: number }>(
      await this.raw("GET", `/api/sync/${id}/key`, { "X-Device": device }),
    );
  /** Finds the sync space for recovery words, by the id they give. */
  syncRecover = async (id: string) =>
    this.jsonOrThrow<{ sync: string }>(
      await this.raw("GET", "/api/sync/recover", { "X-Device": id }),
    );
  syncAddDevice = async (
    id: string,
    device: string,
    epoch: number,
    newDevice: SyncDevice,
  ) =>
    this.jsonOrThrow<void>(
      await this.raw(
        "POST",
        `/api/sync/${id}/devices`,
        { "X-Device": device, "Content-Type": "application/json" },
        JSON.stringify({ epoch, device: newDevice }),
      ),
    );
  syncRotate = async (
    id: string,
    device: string,
    body: {
      version: number;
      revoke: string[];
      keys: Record<string, string>;
      data: string;
    },
  ) =>
    this.jsonOrThrow<{ version: number; epoch: number }>(
      await this.raw(
        "POST",
        `/api/sync/${id}/rotate`,
        { "X-Device": device, "Content-Type": "application/json" },
        JSON.stringify(body),
      ),
    );

  pairStart = (public_key: string, name: string) =>
    this.req<{ code: string; expires_in: number }>("POST", "/api/pair", {
      public_key,
      name,
    });
  pairGet = (code: string) =>
    this.req<{ public_key: string; name: string }>(
      "GET",
      `/api/pair/${encodeURIComponent(code)}`,
    );
  pairAnswer = (code: string, answer: string) =>
    this.req<void>("POST", `/api/pair/${encodeURIComponent(code)}/answer`, {
      answer,
    });
  async pairTake(code: string): Promise<string | null> {
    const r = await this.req<{ answer: string } | undefined>(
      "GET",
      `/api/pair/${encodeURIComponent(code)}/answer`,
    );
    return r?.answer ?? null;
  }

  // ---------- backups ----------

  backupList = (ns: string) =>
    this.req<{ name: string; size: number; created_at: number }[]>(
      "GET",
      `/api/backups/${ns}`,
    );
  backupDelete = (ns: string, name: string) =>
    this.req<void>("DELETE", `/api/backups/${ns}/${encodeURIComponent(name)}`);
  async backupPut(ns: string, name: string, data: Uint8Array): Promise<void> {
    await this.jsonOrThrow(
      await this.raw(
        "PUT",
        `/api/backups/${ns}/${encodeURIComponent(name)}`,
        { "Content-Type": "application/octet-stream" },
        data as unknown as BodyInit,
      ),
    );
  }
  async backupGet(ns: string, name: string): Promise<Uint8Array> {
    const r = await this.raw(
      "GET",
      `/api/backups/${ns}/${encodeURIComponent(name)}`,
      {},
    );
    if (!r.ok) await this.jsonOrThrow(r);
    return new Uint8Array(await r.arrayBuffer());
  }

  // ---------- discovery and remote playback ----------

  discover = (genres: string[], artists: string[], limit = 12) =>
    this.req<{ suggestions: Suggestion[]; lookups: Lookup[] }>(
      "GET",
      `/api/discover?genres=${encodeURIComponent(genres.join(","))}&artists=${encodeURIComponent(artists.join(","))}&limit=${limit}`,
    );

  /** Songs you can download for free (Jamendo, ccMixter, Wikimedia Commons, Internet Archive). */
  searchFree = (q: string, limit = 24) =>
    this.req<{ suggestions: Suggestion[]; lookups: Lookup[] }>(
      "GET",
      `/api/discover/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    );
  /** Downloads a song found on a free music site (Suggestion.id) into your music folder. */
  saveFound = (id: string) =>
    this.req<{ track: Track | null; path: string; duplicate: boolean }>(
      "POST",
      `/api/discover/save/${encodeURIComponent(id)}`,
    );

  /** YouTube, Spotify and SoundCloud search through your server (see lib/services.ts). */
  externalSearch = (r: import("./services").ExternalRequest) =>
    this.req<{
      results: ExternalHit[];
      /** Only when asked for; an older server sends none. */
      playlists?: ExternalPlaylist[];
      sources: { service: string; found: number; error: string | null }[];
      lookups: Lookup[];
      /** What YouTube thinks was meant, when the search looks misspelled. */
      corrected?: string | null;
    }>("POST", "/api/external/search", r);

  /** The songs of a playlist found online (404 or 405 from an older server). */
  externalPlaylist = (r: import("./services").PlaylistRequest) =>
    this.req<OnlinePlaylist>("POST", "/api/external/playlist", r);

  /** Finds songs from another app on YouTube, at most 10 at once; null where nothing fits. */
  findOnline = (
    songs: { title: string; artist: string | null; ms: number | null; url: string | null }[],
  ) =>
    this.req<{ songs: (ExternalHit | null)[]; lookups: Lookup[] }>(
      "POST",
      "/api/external/find",
      { songs },
    );

  /** Artists that sound like yours (Deezer, through your server), leaving out `skip`. */
  externalSimilar = (artists: string[], skip: string[] = []) =>
    this.req<{ artists: { name: string; like: string }[]; lookups: Lookup[] }>(
      "POST",
      "/api/external/similar",
      { artists, skip },
    );

  /** Songs these artists released in the last `days` days (Deezer, through your server; at most 10 artists at once). */
  externalReleases = (artists: string[], days: number) =>
    this.req<{ songs: NewSong[]; unknown: string[]; failed: string[]; pictures?: Record<string, string>; lookups: Lookup[] }>(
      "POST",
      "/api/external/releases",
      { artists, days },
    );

  /** An artist's photo and releases (Deezer, through your server), for the page of one you have no songs by. */
  externalArtist = (name: string) => this.req<ArtistProfile>("POST", "/api/external/artist", { name });

  /** Every song by an artist (Deezer, through your server), a part at a time: go on from `next` until it's null. */
  externalArtistSongs = (name: string, from = 0) =>
    this.req<{ songs: CatalogueSong[]; next: number | null; lookups: Lookup[] }>("POST", "/api/external/artist/songs", { name, from });

  /** What YouTube or SoundCloud says about a song's page, without downloading it. */
  externalAbout = (url: string) => this.req<{ about: OnlineAbout; lookups: Lookup[] }>("POST", "/api/external/about", { url });

  // ---------- downloads with yt-dlp (see lib/siteDownloads.ts) ----------

  siteDownloads = () =>
    this.req<{ tool: DownloadTool; jobs: DownloadJob[]; paused?: boolean }>("GET", "/api/downloads");
  /** Stops the downloads for now, or goes on with them. */
  pauseSiteDownloads = (paused: boolean) => this.req<{ paused: boolean }>("POST", "/api/downloads/pause", { paused });
  /** Starts every failed download again. */
  retrySiteDownloads = () => this.req<{ count: number }>("POST", "/api/downloads/retry");
  /** Turns downloads on or off, or looks for a newer yt-dlp now. */
  setDownloadTool = (body: { on?: boolean; update?: boolean }) =>
    this.req<DownloadTool>("POST", "/api/downloads/tool", body);
  startSiteDownload = (url: string, video: boolean) =>
    this.req<DownloadJob>("POST", "/api/downloads", { url, video });
  /** Stops a download, or takes a finished or failed one off the list. */
  removeSiteDownload = (id: string) => this.req<{ removed: boolean }>("DELETE", `/api/downloads/${encodeURIComponent(id)}`);
  /** Stops every download still to come, or takes the failed ones off the list. */
  removeSiteDownloads = (failed: boolean) => this.req<{ removed: number }>('DELETE', `/api/downloads?failed=${failed}`);
  /** Several songs at once (up to 1000); ones you have, or that are on their way, are skipped. */
  startSongsDownload = (songs: SongToGet[]) =>
    this.req<{ count: number; already: number; jobs: DownloadJob[]; lookups: Lookup[] }>('POST', '/api/downloads/songs', { songs });
  /** Every song of a playlist, each its own download; songs you have are skipped. */
  startPlaylistDownload = (url: string, video: boolean) =>
    this.req<PlaylistStart>(
      "POST",
      "/api/downloads/playlist",
      { url, video },
    );

  // ---------- playlists turned into albums (see lib/playlistAlbum.ts) ----------

  playlistToAlbum = (body: PlaylistToAlbum) =>
    this.req<{ album: PlaylistAlbum; count: number }>("POST", "/api/playlist-albums", body);
  undoPlaylistAlbum = (id: string) =>
    this.req<{ count: number }>("POST", `/api/playlist-albums/${encodeURIComponent(id)}/undo`);
  /** The album made from this online playlist, if there is one. */
  playlistAlbum = (url: string) =>
    this.req<{ album: PlaylistAlbum | null }>("GET", `/api/playlist-albums?url=${encodeURIComponent(url)}`);

  // ---------- plugins (see lib/plugins.ts) ----------

  plugins = () =>
    this.req<{ installed: PluginView[]; catalog: PluginView[] }>(
      "GET",
      "/api/plugins",
    );
  installPlugin = (id: string) =>
    this.req<{ ok: boolean }>("POST", `/api/plugins/${encodeURIComponent(id)}`);
  setPlugin = (
    id: string,
    body: { on?: boolean; settings?: Record<string, string> },
  ) =>
    this.req<{ ok: boolean }>(
      "PUT",
      `/api/plugins/${encodeURIComponent(id)}`,
      body,
    );
  removePlugin = (id: string) =>
    this.req<{ ok: boolean }>(
      "DELETE",
      `/api/plugins/${encodeURIComponent(id)}`,
    );
  /** Without `confirm` the server only reads the file, so you can see what it asks for. */
  async pluginFile(
    bytes: Uint8Array,
    confirm: boolean,
  ): Promise<{ installed: boolean; plugin: PluginView }> {
    const r = await this.raw(
      "POST",
      `/api/plugins/file${confirm ? "?confirm=1" : ""}`,
      { "Content-Type": "application/wasm" },
      bytes as unknown as BodyInit,
    );
    return this.jsonOrThrow(r);
  }
  pluginSearch = (q: string) =>
    this.req<{
      suggestions: Suggestion[];
      lookups: Lookup[];
      problems: { plugin: string; name: string; error: string }[];
    }>("GET", `/api/plugins/search?q=${encodeURIComponent(q)}`);
  pluginImport = (b: {
    url: string;
    spotify: import("./services").ExternalKey | null;
    soundcloud: import("./services").ExternalKey | null;
  }) =>
    this.req<ImportResult & { lookups: Lookup[] }>(
      "POST",
      "/api/plugins/import",
      b,
    );
  pluginLyrics = (title: string, artist: string) =>
    this.req<{ lyrics: string | null; source?: string; lookups: Lookup[] }>(
      "GET",
      `/api/plugins/lyrics?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`,
    );

  track = (id: number) => this.req<Track>("GET", `/api/tracks/${id}`);
  /** Lyrics from the file, or from LRCLIB through the server when `online`. */
  lyrics = (id: number, online: boolean) =>
    this.req<{ lyrics: Lyrics | null; lookups: Lookup[] }>(
      "GET",
      `/api/tracks/${id}/lyrics?online=${online ? 1 : 0}`,
    );
  /** Lyrics to choose from: LRCLIB, lyrics plugins and the song's page (YouTube description and captions). */
  findLyrics = (id: number, title?: string, artist?: string) => {
    const q = new URLSearchParams();
    if (title) q.set("title", title);
    if (artist) q.set("artist", artist);
    const qs = q.toString();
    return this.req<{ found: FoundLyrics[]; lookups: Lookup[]; transcriber: string | null; can_time?: boolean }>(
      "GET",
      `/api/tracks/${id}/lyrics/find${qs ? `?${qs}` : ""}`,
    );
  };
  /** Saves lyrics (plain or LRC) into the song's file; empty text removes them. */
  saveLyrics = (id: number, text: string) =>
    this.req<{ lyrics: Lyrics | null; saved_in: "file" | "library" }>("PUT", `/api/tracks/${id}/lyrics`, { text });
  /** Starts listening to the song for its lyrics (Whisper on the library's computer). */
  transcribe = (id: number) => this.req<TranscribeJob>("POST", `/api/tracks/${id}/lyrics/transcribe`);
  transcribeStatus = (id: number) => this.req<TranscribeJob>("GET", `/api/tracks/${id}/lyrics/transcribe`);
  /** Starts timing lyrics to the song (YouTube's captions or Whisper); `save` saves them when done. Progress: transcribeStatus. */
  timeLyrics = (id: number, text: string, save: boolean, online: boolean) =>
    this.req<TranscribeJob>("POST", `/api/tracks/${id}/lyrics/align`, { text, save, online });

  // ---------- radio and podcasts (outside lookups through the server) ----------

  radioSearch(
    o: { q?: string; tag?: string; country?: string; limit?: number } = {},
  ) {
    const p = new URLSearchParams();
    if (o.q) p.set("q", o.q);
    if (o.tag) p.set("tag", o.tag);
    if (o.country) p.set("country", o.country);
    p.set("limit", String(o.limit ?? 40));
    return this.req<{ stations: Station[]; lookups: Lookup[] }>(
      "GET",
      `/api/radio/search?${p}`,
    );
  }
  radioStation = (uuid: string) =>
    this.req<{ station: Station; lookups: Lookup[] }>(
      "GET",
      `/api/radio/station/${encodeURIComponent(uuid)}`,
    );
  podcastSearch = (q: string) =>
    this.req<{ podcasts: PodcastHit[]; lookups: Lookup[] }>(
      "GET",
      `/api/podcasts/search?q=${encodeURIComponent(q)}`,
    );
  /** Top shows, overall or in one genre (newer servers). */
  podcastTop = (genre?: number) =>
    this.req<{ podcasts: PodcastHit[]; lookups: Lookup[] }>(
      "GET",
      `/api/podcasts/top${genre ? `?genre=${genre}` : ""}`,
    );
  podcastFeed = (url: string) =>
    this.req<{ feed: Feed; lookups: Lookup[] }>(
      "GET",
      `/api/podcasts/feed?url=${encodeURIComponent(url)}`,
    );

  /** Finds a YouTube video's stream on your server, without saving anything. */
  watchYoutube = (videoId: string) =>
    this.req<WatchStream>(
      "GET",
      `/api/watch/youtube/${encodeURIComponent(videoId)}`,
    );
  watchStreamUrl(id: string): string {
    return `${this.conn.url}/api/watch/stream/${encodeURIComponent(id)}?token=${encodeURIComponent(this.conn.token)}`;
  }

  players = () => this.req<RemotePlayer[]>("GET", "/api/players");
  player = (id: string) => this.req<RemotePlayer>("GET", `/api/players/${id}`);
  /** Waits up to `wait` seconds for the player's state to pass `after` (newer servers; older ones answer at once). */
  playerAfter = (id: string, after: number, wait = 25) =>
    this.req<RemotePlayer>(
      "GET",
      `/api/players/${id}?after=${after}&wait=${wait}`,
    );
  registerPlayer = (id: string, name: string, kind: RemotePlayer["kind"]) =>
    this.req<void>("POST", "/api/players", { id, name, kind });
  unregisterPlayer = (id: string) =>
    this.req<void>("DELETE", `/api/players/${id}`);
  reportPlayer = (id: string, state: PlayerState) =>
    this.req<void>("PUT", `/api/players/${id}/state`, state);
  sendCommand = (id: string, c: RemoteCommand) =>
    this.req<{ seq: number }>("POST", `/api/players/${id}/commands`, c);
  takeCommands = (id: string, after: number, wait = 25) =>
    this.req<({ seq: number } & RemoteCommand)[]>(
      "GET",
      `/api/players/${id}/commands?after=${after}&wait=${wait}`,
    );

  // ---------- admin: music folders, tags and covers ----------

  libraries = () =>
    this.req<{
      libraries: LibraryFolder[];
      watching: boolean;
      scanning?: boolean;
    }>("GET", "/api/libraries");
  addLibrary = (path: string) =>
    this.req<{ path: string; scanning: boolean }>("POST", "/api/libraries", {
      path,
    });
  removeLibrary = (path: string) =>
    this.req<{ removed_songs: number; files_touched: boolean }>(
      "DELETE",
      `/api/libraries?path=${encodeURIComponent(path)}`,
    );
  libraryFile = () => this.req<LibraryFileStatus>("GET", "/api/library-file");
  /** `null` puts a setting back to its default; leaving a field out keeps it. */
  setLibraryFile = (b: { location?: string | null; add_to?: string | null }) =>
    this.req<LibraryFileStatus>("PUT", "/api/library-file", b);
  /** Adds a song file: the server files it as Artist/Album/01 Title in a music folder. */
  async addSong(file: Blob, name: string): Promise<AddedSong> {
    return this.jsonOrThrow<AddedSong>(
      await this.raw(
        "POST",
        `/api/songs?name=${encodeURIComponent(name)}`,
        { "Content-Type": "application/octet-stream" },
        file,
      ),
    );
  }
  /** Files kept out of the library (admin). The files themselves stay on disk. */
  hidden = () => this.req<{ hidden: HiddenFile[] }>("GET", "/api/hidden");
  hide = (trackId: number) =>
    this.req<{ hidden: HiddenFile }>("POST", "/api/hidden", {
      track_id: trackId,
    });
  unhide = (path: string) =>
    this.req<{ unhidden: boolean }>(
      "DELETE",
      `/api/hidden?path=${encodeURIComponent(path)}`,
    );
  /** Deletes a song's file (admin). `undo` puts it back (see `restoreDeleted`); older servers have none. `block` keeps the song from coming back. */
  deleteSong = (id: number, block: boolean) =>
    this.req<{ deleted: boolean; blocked: boolean; undo?: string[] }>("DELETE", `/api/tracks/${id}?block=${block}`);
  /** Deletes many songs' files (admin), listed together as `name`. One that can't be deleted doesn't stop the others. */
  deleteSongs = (ids: number[], block: boolean, name: string) =>
    this.req<{ deleted: number[]; failed: { id: number; error: string }[]; undo?: string[] }>("POST", "/api/tracks/delete", { ids, block, name });
  /** Deletes a hidden file (admin). */
  deleteHidden = (path: string, block: boolean) =>
    this.req<{ deleted: boolean; blocked: boolean; undo?: string[] }>(
      "DELETE",
      `/api/hidden/file?path=${encodeURIComponent(path)}&block=${block}`,
    );
  /** Deleted songs that can still be put back (admin). */
  deleted = () => this.req<{ deleted: DeletedSong[]; days: number }>("GET", "/api/deleted");
  restoreDeleted = (ids: string[]) =>
    this.req<{ restored: string[]; failed: { id: string; error: string }[] }>("POST", "/api/deleted/restore", { ids });
  /** Removes the files of deleted songs for good (admin). */
  removeDeleted = (ids: string[]) => this.req<{ failed: { id: string; error: string }[] }>("POST", "/api/deleted/remove", { ids });
  /** Deleted songs kept from coming back (admin). */
  blocked = () => this.req<{ blocked: BlockedSong[] }>("GET", "/api/blocked");
  unblock = (id: number) => this.req<{ unblocked: boolean }>("DELETE", `/api/blocked/${id}`);
  browse = (path?: string) =>
    this.req<FolderListing>(
      "GET",
      `/api/fs${path ? `?path=${encodeURIComponent(path)}` : ""}`,
    );
  lookupSong = (id: number, q?: string) =>
    this.req<SongLookup>("GET", `/api/tracks/${id}/lookup${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  /** Fetches the song"s details from its source again and saves them, cover included. */
  refreshFromSource = (id: number) =>
    this.req<{ track: Track; from: string; cover: boolean; lookups: Lookup[] }>("POST", `/api/tracks/${id}/refresh`);
  /** Saves a picture from a lookup into the song"s file as its cover. */
  setPicture = (id: number, image: string) =>
    this.req<{ track: Track; lookups: Lookup[] }>("PUT", `/api/tracks/${id}/picture`, { image });
  editTags = (id: number, edit: TagEdit) =>
    this.req<{ track: Track }>("PUT", `/api/tracks/${id}/tags`, edit);
  musicbrainz = (id: number) =>
    this.req<{ candidates: TagCandidate[]; lookups: Lookup[] }>(
      "GET",
      `/api/tracks/${id}/musicbrainz`,
    );
  saveCover = (albumId: number, release: string) =>
    this.req<{ saved: string; lookups: Lookup[] }>(
      "PUT",
      `/api/albums/${albumId}/cover`,
      { release },
    );

  // ---------- imports, ListenBrainz, videos ----------

  /** A playlist file or a zip full of them, matched to this library. */
  async importFile(file: Blob, name: string): Promise<ImportResult> {
    return this.jsonOrThrow<ImportResult>(
      await this.raw(
        "POST",
        `/api/import/file?name=${encodeURIComponent(name)}`,
        { "Content-Type": "application/octet-stream" },
        file,
      ),
    );
  }
  listenbrainzCheck = (token: string) =>
    this.req<{ valid: boolean; user: string | null; lookups: Lookup[] }>(
      "POST",
      "/api/listenbrainz/submit",
      { token, check: true, listens: [] },
    );
  listenbrainzSubmit = (body: {
    token: string;
    listens: {
      listened_at: number;
      track: string;
      artist: string;
      album?: string;
      duration_ms?: number;
    }[];
  }) =>
    this.req<{ sent: number; lookups: Lookup[] }>(
      "POST",
      "/api/listenbrainz/submit",
      body,
    );
  videos = () => this.req<Video[]>("GET", "/api/videos");
  videoUrl(id: number): string {
    return `${this.conn.url}/api/videos/${id}/stream?token=${encodeURIComponent(this.conn.token)}`;
  }

  // ---------- admin: backup destinations ----------

  targets = () => this.req<{ targets: BackupTarget[] }>("GET", "/api/targets");
  createTarget = (b: TargetBody) =>
    this.req<BackupTarget>("POST", "/api/targets", b);
  updateTarget = (id: string, b: TargetBody) =>
    this.req<BackupTarget>("PUT", `/api/targets/${encodeURIComponent(id)}`, b);
  deleteTarget = (id: string) =>
    this.req<void>("DELETE", `/api/targets/${encodeURIComponent(id)}`);
  testTarget = (dest: Destination) =>
    this.req<{ ok: boolean; fingerprint: string | null }>(
      "POST",
      "/api/targets/test",
      dest,
    );
  runTarget = (id: string) =>
    this.req<{ run: TargetRun }>(
      "POST",
      `/api/targets/${encodeURIComponent(id)}/run`,
    );

  /** URL for `<audio src>`; the token goes in the query because media elements can't send headers. */
  streamUrl(
    id: number,
    quality: StreamQuality = "Original",
    canTranscode = true,
    external?: ExternalSong,
  ): string {
    if (external)
      return `${this.conn.url}/api/discover/stream/${external.id}?token=${encodeURIComponent(this.conn.token)}`;
    const kbps = QUALITY_KBPS[quality];
    const q = new URLSearchParams({ token: this.conn.token });
    if (kbps && canTranscode) {
      q.set("format", "opus");
      q.set("bitrate", String(kbps));
    }
    return `${this.conn.url}/api/tracks/${id}/stream?${q}`;
  }

  /** What `<audio src>` plays for any track: a song, a suggestion, a station or an episode. */
  playUrl(
    t: Track,
    quality: StreamQuality = "Original",
    canTranscode = true,
  ): string {
    const tok = `token=${encodeURIComponent(this.conn.token)}`;
    if (t.radio)
      return `${this.conn.url}/api/radio/stream/${encodeURIComponent(t.radio.id)}?${tok}`;
    if (t.podcast)
      return `${this.conn.url}/api/podcasts/stream/${encodeURIComponent(t.podcast.id)}?${tok}`;
    return this.streamUrl(t.id, quality, canTranscode, t.external);
  }

  /**
   * Why a song found online doesn't play, in your server's words, or null
   * when your server can play it after all. Waits while the server gets it.
   */
  async whyNotPlaying(id: string): Promise<string | null> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 5 * 60_000);
    try {
      const r = await this.fetcher(
        `${this.conn.url}/api/discover/stream/${encodeURIComponent(id)}`,
        {
          headers: {
            Authorization: `Bearer ${this.conn.token}`,
            Range: "bytes=0-1",
          },
          signal: stop.signal,
        },
      );
      if (r.ok) return null;
      const said = await r
        .json()
        .then((b: { error?: unknown }) => b?.error)
        .catch(() => null);
      return playProblem(id, r.status, typeof said === "string" ? said : "");
    } catch {
      return stop.signal.aborted
        ? "your server took too long to get it"
        : "can't reach your server";
    } finally {
      clearTimeout(timer);
      // Only whether it plays matters here, not the sound itself.
      stop.abort();
    }
  }

  /** Station and podcast artwork, fetched by your server. */
  mediaImageUrl(id: string): string {
    return `${this.conn.url}/api/media/image/${encodeURIComponent(id)}?token=${encodeURIComponent(this.conn.token)}`;
  }

  /** The artist's own picture (when has_picture). `v` busts the cache after a change. */
  artistPictureUrl(id: number, v = 0): string {
    return `${this.conn.url}/api/artists/${id}/picture?token=${encodeURIComponent(this.conn.token)}${v ? `&v=${v}` : ""}`;
  }

  coverUrl(trackId: number): string {
    return `${this.conn.url}/api/tracks/${trackId}/cover?token=${encodeURIComponent(this.conn.token)}`;
  }

  /** Cover for any track, including suggested ones (null if there's none). */
  coverFor(
    t: Pick<Track, "id" | "external" | "radio" | "podcast">,
  ): string | null {
    const img = t.radio?.image ?? t.podcast?.image;
    if (t.radio || t.podcast) return img ? this.mediaImageUrl(img) : null;
    if (t.external)
      return t.external.has_cover
        ? `${this.conn.url}/api/discover/cover/${t.external.id}?token=${encodeURIComponent(this.conn.token)}`
        : null;
    return this.coverUrl(t.id);
  }
}
