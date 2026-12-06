// FluidMusic service worker: the web app works offline and updates itself in
// the background. The build fills in VERSION and ASSETS (see vite.config.ts).
//
// - The app's own files are cached when a version installs; a new version
//   waits until the app says "Reload" (skip-waiting), so nothing changes
//   under you mid-song.
// - Library pages (albums, artists, songs, covers) are network-first with the
//   last copy as the offline fallback.
// - Songs you've played are kept for offline listening (the newest 200), and
//   seeking works on them offline too.
// Tokens are never part of a cache key.

const VERSION = '__VERSION__';
const ASSETS = __ASSETS__;
const APP = `fm-app-${VERSION}`;
const DATA = 'fm-data';
const AUDIO = 'fm-audio';
const AUDIO_KEEP = 200;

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

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const path = url.pathname;

  if (/\/api\/tracks\/[^/]+\/stream$/.test(path) && !url.searchParams.has('format')) {
    e.respondWith(
      caches
        .open(AUDIO)
        .then((c) => c.match(key(req.url)))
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
