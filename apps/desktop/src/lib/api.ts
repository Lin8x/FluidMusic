// Client for the fluidmusic-server HTTP API.

export interface Track {
  id: number;
  album_id: number | null;
  artist_id: number | null;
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
}

export interface Artist {
  id: number;
  name: string;
  album_count: number;
  track_count: number;
}

export interface AlbumDetail {
  album: Album;
  tracks: Track[];
}

export interface ArtistDetail {
  artist: Artist;
  albums: Album[];
  tracks: Track[];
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
  name: string;
  version: string;
  onion_address: string | null;
  transcoding: boolean;
}

export interface Me {
  id: number;
  name: string;
  role: 'admin' | 'listener';
}

export interface TokenInfo {
  id: number;
  name: string;
  role: 'admin' | 'listener';
  created_at: number;
  last_used_at: number | null;
}

export interface ServerConn {
  /** Base URL without a trailing slash, e.g. `http://fluid.home.lan:8920`. */
  url: string;
  token: string;
  name?: string;
}

export type StreamQuality = 'Original' | 'High' | 'Normal' | 'Data saver';

/** Bitrates (kbit/s, Opus) for each quality; Original streams the file as is. */
export const QUALITY_KBPS: Record<StreamQuality, number | null> = {
  Original: null,
  High: 256,
  Normal: 160,
  'Data saver': 96,
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Normalises a typed server address: adds http:// and strips trailing slashes. */
export function normaliseUrl(input: string): string {
  let u = input.trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  try {
    const parsed = new URL(u);
    return (parsed.origin + parsed.pathname).replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export class Api {
  constructor(
    public conn: ServerConn,
    private fetcher: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    let resp: Response;
    try {
      resp = await this.fetcher(this.conn.url + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.conn.token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, "Can't reach the server");
    }
    if (!resp.ok) {
      let msg = resp.statusText || 'Request failed';
      try {
        const j = await resp.json();
        if (j && typeof j.error === 'string') msg = j.error;
      } catch {
        /* not JSON */
      }
      throw new ApiError(resp.status, msg);
    }
    if (resp.status === 204) return undefined as T;
    return (await resp.json()) as T;
  }

  health = () => this.req<Health>('GET', '/api/health');
  me = () => this.req<Me>('GET', '/api/me');
  stats = () => this.req<Stats>('GET', '/api/stats');
  tracks = (limit = 5000, offset = 0) => this.req<Track[]>('GET', `/api/tracks?limit=${limit}&offset=${offset}`);
  albums = () => this.req<Album[]>('GET', '/api/albums');
  album = (id: number) => this.req<AlbumDetail>('GET', `/api/albums/${id}`);
  artists = () => this.req<Artist[]>('GET', '/api/artists');
  artist = (id: number) => this.req<ArtistDetail>('GET', `/api/artists/${id}`);
  search = (q: string, limit = 30) =>
    this.req<SearchResults>('GET', `/api/search?q=${encodeURIComponent(q)}&limit=${limit}`);
  scan = () => this.req<{ libraries: { folder: string; added: number; updated: number; removed: number; failed: number }[] }>('POST', '/api/scan');
  listTokens = () => this.req<TokenInfo[]>('GET', '/api/tokens');
  createToken = (name: string, admin = false) =>
    this.req<{ token: string; info: TokenInfo }>('POST', '/api/tokens', { name, admin });
  revokeToken = (id: number) => this.req<void>('DELETE', `/api/tokens/${id}`);

  /** URL for `<audio src>`; the token goes in the query because media elements can't send headers. */
  streamUrl(id: number, quality: StreamQuality = 'Original', canTranscode = true): string {
    const kbps = QUALITY_KBPS[quality];
    const q = new URLSearchParams({ token: this.conn.token });
    if (kbps && canTranscode) {
      q.set('format', 'opus');
      q.set('bitrate', String(kbps));
    }
    return `${this.conn.url}/api/tracks/${id}/stream?${q}`;
  }

  coverUrl(trackId: number): string {
    return `${this.conn.url}/api/tracks/${trackId}/cover?token=${encodeURIComponent(this.conn.token)}`;
  }
}
