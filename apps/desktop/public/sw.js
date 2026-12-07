// FluidMusic service worker: the web app works offline and updates itself in
// the background. The build fills in VERSION and ASSETS (see vite.config.ts).
//
// - The app's own files are cached when a version installs; a new version
//   waits until the app says "Reload" (skip-waiting), so nothing changes
//   under you mid-song.
// - Library pages (albums, artists, songs, covers) are network-first with the
//   last copy as the offline fallback.
// - Songs you download play from this device, with or without a connection.
// - Songs you've played are kept for offline listening (the newest 200), and
//   seeking works on them offline too.
// Tokens are never part of a cache key.

const VERSION = '__VERSION__';
const ASSETS = __ASSETS__;
const APP = `fm-app-${VERSION}`;
const DATA = 'fm-data';
const AUDIO = 'fm-audio';
const AUDIO_KEEP = 200;
// Songs you chose to download (see src/lib/downloads.ts); never evicted here.
const DOWNLOADS = 'fm-downloads';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(['./', ...ASSETS])));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fm-app-') && k !== APP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  const m = e.data || {};
  if (m.type === 'skip-waiting') self.skipWaiting();
  if (m.type === 'keep-song' && typeof m.url === 'string') e.waitUntil(keepSong(m.url, m.token));
  if (m.type === 'forget-songs') e.waitUntil(caches.delete(AUDIO));
});

/** The URL without credentials, so cached copies never hold a token. */
function key(url) {
  const u = new URL(url);
  u.searchParams.delete('token');
  return u.toString();
}

async function keepSong(url, token) {
  const k = key(url);
  const cache = await caches.open(AUDIO);
  if (await cache.match(k)) return;
  const r = await fetch(url, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  if (!r.ok || r.status !== 200) return;
  await cache.put(k, r);
  const all = await cache.keys();
  for (const old of all.slice(0, Math.max(0, all.length - AUDIO_KEEP))) await cache.delete(old);
}

/** Serves a Range request from a whole cached song. */
async function ranged(req, whole) {
  const range = req.headers.get('range');
  if (!range) return whole;
  const buf = await whole.arrayBuffer();
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const size = buf.byteLength;
  let start = m && m[1] ? Number(m[1]) : 0;
  let end = m && m[2] ? Number(m[2]) : size - 1;
  if (m && !m[1] && m[2]) {
    start = size - Number(m[2]);
    end = size - 1;
  }
  if (start >= size || end < start) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  end = Math.min(end, size - 1);
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      'content-type': whole.headers.get('content-type') || 'audio/mpeg',
      'content-range': `bytes ${start}-${end}/${size}`,
      'content-length': String(end - start + 1),
      'accept-ranges': 'bytes',
    },
  });
}

// ---------- music stored in this browser (no server) ----------
// Reads the same IndexedDB keys as src/lib/browserlib/storage.ts.

function kv(key) {
  return new Promise((ok, no) => {
    const r = indexedDB.open('fm-browserlib', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => no(r.error);
    r.onsuccess = () => {
      const g = r.result.transaction('kv').objectStore('kv').get(key);
      g.onsuccess = () => ok(g.result);
      g.onerror = () => no(g.error);
    };
  });
}

async function localFile(ref) {
  const sources = (await kv('sources')) || [];
  const s = sources.find((x) => x.id === ref.source);
  if (!s) throw new Error('gone');
  let dir = s.kind === 'imported' ? await (await navigator.storage.getDirectory()).getDirectoryHandle('imported') : s.handle;
  for (const part of ref.path.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(ref.path[ref.path.length - 1])).getFile();
}

const AUDIO_TYPES = { flac: 'audio/flac', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' };

/** A file (or its Range) as a response, without reading the whole file. */
function fileResponse(req, file, type) {
  const size = file.size;
  const range = req.headers.get('range');
  const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) return new Response(file, { headers: { 'content-type': type, 'content-length': String(size), 'accept-ranges': 'bytes' } });
  let start = m[1] ? Number(m[1]) : size - Number(m[2]);
  let end = m[1] && m[2] ? Number(m[2]) : size - 1;
  end = Math.min(end, size - 1);
  if (start >= size || end < start) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  return new Response(file.slice(start, end + 1), {
    status: 206,
    headers: { 'content-type': type, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1), 'accept-ranges': 'bytes' },
  });
}

async function local(req, id, what) {
  try {
    const ix = await kv('index');
    if (!ix) return new Response(null, { status: 404 });
    if (what === 'stream') {
      const ref = ix.files[id];
      if (!ref) return new Response(null, { status: 404 });
      const file = await localFile(ref);
      const ext = (ref.path[ref.path.length - 1].split('.').pop() || '').toLowerCase();
      return fileResponse(req, file, AUDIO_TYPES[ext] || 'application/octet-stream');
    }
    const t = ix.tracks.find((x) => x.id === id);
    if (!t || t.album_id == null) return new Response(null, { status: 404 });
    const blob = await kv('cover:' + t.album_id);
    if (blob) return new Response(blob, { headers: { 'content-type': blob.type || 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
    const c = ix.covers[t.album_id];
    if (c && c.file) {
      const f = await localFile(c.file);
      return new Response(f, { headers: { 'content-type': /\.png$/i.test(f.name) ? 'image/png' : 'image/jpeg' } });
    }
    return new Response(null, { status: 404 });
  } catch (err) {
    // Usually: the folder needs permission again (the app asks on its next start).
    return new Response(null, { status: 403 });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const path = url.pathname;

  const lm = url.origin === self.location.origin && /\/local\/api\/tracks\/(\d+)\/(stream|cover)$/.exec(path);
  if (lm) {
    e.respondWith(local(req, Number(lm[1]), lm[2]));
    return;
  }

  if (/\/api\/tracks\/[^/]+\/stream$/.test(path) && !url.searchParams.has('format')) {
    e.respondWith(
      caches
        .open(DOWNLOADS)
        .then((c) => c.match(key(req.url)))
        .then((hit) => hit || caches.open(AUDIO).then((c) => c.match(key(req.url))))
        .then((hit) => (hit ? ranged(req, hit) : fetch(req))),
    );
    return;
  }

  if (/\/api\/(albums|artists|tracks|playlists|stats|search)\b|\/cover$/.test(path)) {
    e.respondWith(
      fetch(req)
        .then((r) => {
          if (r.ok) {
            const copy = r.clone();
            caches.open(DATA).then((c) => c.put(key(req.url), copy));
          }
          return r;
        })
        .catch(() => caches.open(DATA).then((c) => c.match(key(req.url))).then((hit) => hit || Response.error())),
    );
    return;
  }

  if (url.origin === self.location.origin && !path.includes('/api/')) {
    // The app itself: cached copy first (it's versioned), network for anything new.
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then(
        (hit) => hit || fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('./') : Response.error())),
      ),
    );
  }
});
