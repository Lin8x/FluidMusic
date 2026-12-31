// Search: one box for your library, radio and free music. Each result says
// what it is and where it's from; kind chips and a Filters panel narrow it by
// every factor the results have (see lib/searchFilters.ts).
import { isInstrumental, isInstrumentalTrack } from "../lib/instrumental";
import { artistsOf } from "../lib/credits";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { signal, type Signal } from "@preact/signals";
import { AlbumGrid, ArtistGrid, TrackList } from "../components/Lists";
import { Cover, pictures } from "../components/Cover";
import {
  suggestionTrack,
  type Album,
  type Api,
  type Artist,
  type ExternalHit,
  type ExternalPlaylist,
  type SearchResults,
  type Station,
  type Track,
} from "../lib/api";
import { discoveryAllowed } from "../lib/discovery";
import { filterSearch, visibleAlbums, visibleTracks } from "../lib/library";
import { internet } from "../lib/net";
import {
  playStation,
  radioAllowed,
  searchStations,
  stationImages,
} from "../lib/radio";
import { api, go, pages, settings, type Route } from "../lib/store";
import type { SearchRoute } from "../lib/searchKeep";
import { inDecoy, viewData, resolveKeys, type Playlist } from "../lib/profiles";
import { logLookups } from "../lib/discovery";
import { EXTERNAL_NAMES, externalRequest, inSearch } from "../lib/services";
import { FoundList, useOwned } from "../components/Found";
import { FollowButton } from "../components/Follow";
import { isBy } from "../lib/artistSongs";
import { openArtist } from "../lib/artistPages";
import { artistKey } from "../lib/owned";
import { searchTaste } from "../lib/recommend";
import { DOWNLOADABLE } from "../lib/siteDownloads";
import { DownloadArtist } from "../components/ArtistSongs";
import { PickBar, canDownload, pickHit, usePicker } from "../components/PickSongs";
import { DownloadPlaylist } from "./OnlinePlaylist";
import { visibleArtists } from "../lib/library";
import { loadSiteDownloads } from "../lib/siteDownloads";
import { plural } from "../lib/format";
import { CLOSE, isName, matchScore } from "../lib/matchScore";
import { Icon } from "../components/Icon";
import {
  FACETS,
  KIND_PLURAL,
  LENGTHS,
  activeChips,
  applyFilters,
  facetOptions,
  formatOf,
  kindCounts,
  matchesWithin,
  nameMatches,
  qualityOf,
  toggle,
  withinCounts,
  type Facet,
  type Filters,
  type Hit,
  type Length,
} from "../lib/searchFilters";

type Ref =
  | { t: "track"; v: Track }
  | { t: "album"; v: Album }
  | { t: "artist"; v: Artist }
  | { t: "station"; v: Station }
  | { t: "ext"; v: ExternalHit }
  | { t: "mylist"; v: Playlist }
  | { t: "list"; v: ExternalPlaylist };

/** Everything one search found so far, and which sources haven't answered yet. */
interface Found {
  q: string;
  lib: SearchResults | null;
  stations: Station[];
  free: Track[];
  ext: ExternalHit[];
  lists: ExternalPlaylist[];
  extErr: string[];
  /** What YouTube thinks was meant, when the search looks misspelled. */
  meant: string | null;
  /** Sources still searching: ext, free, plugins. Radio isn't waited for. */
  pending: string[];
}

const emptyFound = (q: string): Found => ({
  q,
  lib: null,
  stations: [],
  free: [],
  ext: [],
  lists: [],
  extErr: [],
  meant: null,
  pending: [],
});

/**
 * How long results wait for online sources before showing what there is.
 * Showing everything at once, instead of each source as it answers, keeps
 * sections from popping in and pushing the page around.
 */
const WAIT_MS = 2500;

const FACET_CAP = 6;
const NO_TRACKS: Track[] = [];

function useCoverForArtist() {
  return useMemo(() => {
    const m = new Map<number, number>();
    for (const a of visibleAlbums.value)
      if (
        a.album_artist_id != null &&
        a.cover_track_id != null &&
        !m.has(a.album_artist_id)
      )
        m.set(a.album_artist_id, a.cover_track_id);
    for (const t of visibleTracks.value)
      for (const a of artistsOf(t)) if (!m.has(a.id)) m.set(a.id, t.id);
    return (id: number) => m.get(id) ?? null;
  }, [visibleAlbums.value, visibleTracks.value]);
}

function hitsOf(
  lib: SearchResults | null,
  stations: Station[],
  free: Track[],
  ext: ExternalHit[],
  mine: Playlist[],
  lists: ExternalPlaylist[],
): Hit<Ref>[] {
  const out: Hit<Ref>[] = [];
  for (const p of mine)
    out.push({
      ref: { t: "mylist", v: p },
      kind: "Playlist",
      src: "Your library",
      keep: "In your library",
    });
  for (const p of lists)
    out.push({
      ref: { t: "list", v: p },
      kind: "Playlist",
      src: EXTERNAL_NAMES[p.service] ?? p.service,
      keep: "Stream only",
      artist: p.owner ?? undefined,
    });
  for (const t of lib?.tracks ?? [])
    out.push({
      ref: { t: "track", v: t },
      kind: "Song",
      src: "Your library",
      keep: "In your library",
      quality: qualityOf(t.codec),
      dur: Math.round(t.duration_ms / 1000),
      year: t.year ?? undefined,
      genre: t.genre ?? undefined,
      title: t.title ?? undefined,
      artist: t.artist ?? t.album_artist ?? undefined,
      album: t.album ?? undefined,
      format: formatOf(t.codec),
      instrumental: isInstrumentalTrack(t),
    });
  for (const a of lib?.albums ?? [])
    out.push({
      ref: { t: "album", v: a },
      kind: "Album",
      src: "Your library",
      keep: "In your library",
      year: a.year ?? undefined,
      title: a.title,
      artist: a.album_artist ?? undefined,
      album: a.title,
    });
  for (const a of lib?.artists ?? [])
    out.push({
      ref: { t: "artist", v: a },
      kind: "Artist",
      src: "Your library",
      title: a.name,
      artist: a.name,
    });
  for (const s of stations)
    out.push({
      ref: { t: "station", v: s },
      kind: "Station",
      src: "Radio",
      keep: "Stream only",
      genre: s.tags[0],
      title: s.name,
    });
  for (const t of free)
    out.push({
      ref: { t: "track", v: t },
      kind: "Song",
      src: t.external?.source ?? "Free music",
      keep: "Free download",
      quality: "Standard",
      dur: Math.round(t.duration_ms / 1000),
      genre: t.genre ?? undefined,
      license: t.external?.license,
      title: t.title ?? undefined,
      artist: t.artist ?? undefined,
      album: t.album ?? undefined,
      instrumental: isInstrumentalTrack(t),
    });
  for (const h of ext)
    out.push({
      ref: { t: "ext", v: h },
      kind: "Song",
      src: EXTERNAL_NAMES[h.service] ?? h.service,
      keep: "Stream only",
      dur: h.duration_ms != null ? Math.round(h.duration_ms / 1000) : undefined,
      title: h.title,
      artist: h.artist ?? undefined,
      instrumental: isInstrumental(h),
    });
  return out;
}

/** One search and its answers. It goes on, and stays, while another page is open. */
interface Run {
  q: string;
  /** The library it searched. */
  a: Api | null;
  cur: Signal<Found>;
  /** It has waited long enough to show what there is. */
  waited: Signal<boolean>;
  /** What was picked on its page. */
  ui: Ui;
  timers: ReturnType<typeof setTimeout>[];
  /** Given up on: other words were typed. */
  dead: boolean;
}

interface Ui {
  f: Filters;
  loose: boolean;
  allSongs: boolean;
  /** "See more" in each part of the results. */
  open: Record<string, boolean>;
}

const closed = (f: Filters): Ui => ({ f, loose: false, allSongs: false, open: {} });

/** Searches by their place in the history, so going back finds the same results. */
const runs = new WeakMap<Route, Run>();

function askLibrary(run: Run): void {
  run.a?.search(run.q, 30).then(
    (r) => (run.cur.value = { ...run.cur.value, lib: filterSearch(r) }),
    () => (run.cur.value = { ...run.cur.value, lib: run.cur.value.lib ?? { tracks: [], albums: [], artists: [] } }),
  );
}

/** Starts a search in your library and every online source that's on. */
function startRun(query: string, ui: Ui): Run {
  const a = api.value;
  const run: Run = { q: query, a, cur: signal(emptyFound(query)), waited: signal(false), ui, timers: [], dead: false };
  if (!query) return run;
  const upd = (fn: (r: Found) => Found) => (run.cur.value = fn(run.cur.value));
  const done = (k: string) => (r: Found) => ({
    ...r,
    pending: r.pending.filter((x) => x !== k),
  });
  const useFree = !!a && discoveryAllowed.value && internet.value;
  const usePlugins = !!a && !inDecoy.value && internet.value;
  const req = inDecoy.value ? null : externalRequest(settings.value, query);
  const useExt = !!a && !!req && internet.value;
  run.cur.value = {
    ...emptyFound(query),
    pending: [
      ...(useExt ? ["ext"] : []),
      ...(useFree ? ["free"] : []),
      ...(usePlugins ? ["plugins"] : []),
    ],
  };
  const start = setTimeout(() => {
    askLibrary(run);
    if (radioAllowed.value && internet.value)
      searchStations({ q: query }).then(
        (s) => upd((x) => ({ ...x, stations: s.slice(0, 40) })),
        () => undefined,
      );
    if (a && useFree)
      a.discover([query], [query], 12).then(
        (r) =>
          upd((x) =>
            done("free")({
              ...x,
              free: [...r.suggestions.map(suggestionTrack), ...x.free],
            }),
          ),
        () => upd(done("free")),
      );
    // Free music sources from Settings › Sources (an older server has none).
    if (a && usePlugins)
      a.pluginSearch(query).then(
        (r) => {
          if (!run.dead) logLookups(r.lookups ?? [], "your server");
          upd((x) =>
            done("plugins")({
              ...x,
              free: [...x.free, ...r.suggestions.map(suggestionTrack)],
            }),
          );
        },
        () => upd(done("plugins")),
      );
    if (a && req && useExt)
      a.externalSearch({ ...req, playlists: true, ...searchTaste() }).then(
        (r) => {
          if (!run.dead) logLookups(r.lookups ?? [], "your server");
          upd((x) =>
            done("ext")({
              ...x,
              ext: r.results,
              lists: r.playlists ?? [],
              meant: r.corrected ?? null,
              extErr: r.sources
                .filter((s) => s.error)
                .map(
                  (s) =>
                    `${EXTERNAL_NAMES[s.service] ?? s.service} ${s.error}.`,
                ),
            }),
          );
        },
        () =>
          upd((x) =>
            done("ext")({
              ...x,
              extErr: [
                "YouTube, Spotify and SoundCloud couldn't be searched. Your server may need updating.",
              ],
            }),
          ),
      );
  }, 150);
  run.timers = [start, setTimeout(() => (run.waited.value = true), WAIT_MS)];
  return run;
}

export function Search({ r }: { r: SearchRoute }) {
  const query = (r.q ?? "").trim();
  const { within } = r;
  const last = useRef<Run | null>(null);
  const run = useMemo(() => {
    const kept = runs.get(r);
    if (kept && kept.q === query && kept.a === api.value && !kept.dead) return kept;
    const prev = last.current;
    // Only a space more: the same search.
    if (!kept && prev && prev.q === query && prev.a === api.value) return prev;
    // Filters stay on while you type.
    return startRun(query, closed(kept ? kept.ui.f : { ...prev?.ui.f, ...(within ? { within } : {}) }));
  }, [r, query, api.value]);
  const [, redraw] = useState(0);
  if (last.current !== run) {
    const prev = last.current;
    // Typed on: the words before this don't need an answer any more. A search
    // that's still in the history does.
    if (prev && !pages().some((p) => runs.get(p) === prev)) {
      prev.dead = true;
      prev.timers.forEach(clearTimeout);
    }
    last.current = run;
  }
  runs.set(r, run);
  const change = (p: Partial<Ui>) => {
    run.ui = { ...run.ui, ...p };
    redraw((n) => n + 1);
  };
  const { f, loose, allSongs, open } = run.ui;
  const setF = (v: Filters) => change({ f: v });
  const setLoose = (v: boolean) => change({ loose: v });
  const setAllSongs = (v: boolean) => change({ allSongs: v });
  const opener = (k: string) => (v: boolean) => change({ open: { ...run.ui.open, [k]: v } });
  const pick = usePicker();
  // Other words, other songs.
  useEffect(() => pick.stop(), [run]);
  const [panel, setPanel] = useState(false);
  const [more, setMore] = useState<Partial<Record<Facet, boolean>>>({});
  const [find, setFind] = useState<Partial<Record<Facet, string>>>({});
  useEffect(() => {
    if (!inDecoy.value) void loadSiteDownloads(api.value);
  }, [api.value]);
  // Back at a search: your library may have changed since.
  useEffect(() => {
    if (run.cur.value.lib) askLibrary(run);
  }, [run]);
  const cur = run.cur.value;
  const waited = run.waited.value;
  // What's on screen: this search once it's ready, or the last one (dimmed)
  // while it gets there, so typing doesn't flash the page empty.
  const ready = cur.q === query && !!cur.lib && (waited || cur.pending.length === 0);
  const lastReady = useRef<Found | null>(null);
  if (ready) lastReady.current = cur;
  const view = ready ? cur : lastReady.current;
  const stale = !ready;
  const { lib, stations, free, ext, lists, extErr, meant } = view ?? emptyFound(query);
  const coverFor = useCoverForArtist();
  const owned = useOwned();

  if (!query) {
    return (
      <div class="page">
        <h1>Search</h1>
        <p class="muted">
          Find songs, albums, artists and playlists in your library and online,
          live radio and free music, all at once. Press / to search from
          anywhere.
        </p>
        <p class="muted">
          For playlists on YouTube, type a name and choose Playlists under
          “Search in”.
        </p>
        <div class="sec-h">
          <h2>Browse</h2>
        </div>
        <div class="row-btns">
          <button class="b btn" onClick={() => go({ name: "albums" })}>
            Albums
          </button>
          <button class="b btn" onClick={() => go({ name: "artists" })}>
            Artists
          </button>
          <button class="b btn" onClick={() => go({ name: "songs" })}>
            Songs
          </button>
          <button class="b btn" onClick={() => go({ name: "radio" })}>
            Radio
          </button>
        </div>
      </div>
    );
  }
  if (!lib || !view)
    return (
      <div class="page search-wait" aria-busy="true">
        <h1>Results for “{query}”</h1>
        <p class="muted">Searching…</p>
        {[0, 1, 2, 3, 4].map(() => (
          <div class="skel row-skel" />
        ))}
      </div>
    );
  const mine = viewData.value.playlists.filter((p) => nameMatches(p.name, query));

  // Searching in one part (artists, say) looks through your whole library,
  // not only the first results the server sends.
  const fq: Filters = { ...f, q: query };
  const inPart = f.within && f.within !== "Everything";
  const libAll: SearchResults = inPart
    ? {
        ...lib,
        tracks: [
          ...lib.tracks,
          ...visibleTracks.value.filter(
            (t) =>
              !lib.tracks.some((x) => x.id === t.id) &&
              matchesWithin(
                { title: t.title ?? undefined, artist: t.artist ?? t.album_artist ?? undefined, album: t.album ?? undefined },
                f.within,
                query,
                false,
              ),
          ),
        ],
      }
    : lib;
  const hits = hitsOf(libAll, stations, free, ext, mine, lists);
  const shown = applyFilters(hits, fq);
  const kinds = kindCounts(hits, fq);
  const chips = activeChips(f);
  const parts = withinCounts(hits, fq);
  const allLists = open.lists || f.within === "Playlists";
  const of = (t: Ref["t"]) => shown.filter((h) => h.ref.t === t);
  const freeShown = of("track")
    .filter((h) => h.src !== "Your library")
    .map((h) => h.ref.v as Track);
  const albums = of("album").map((h) => h.ref.v as Album);
  const artists = of("artist").map((h) => h.ref.v as Artist);
  const sts = of("station").map((h) => h.ref.v as Station);
  const myLists = of("mylist").map((h) => h.ref.v as Playlist);
  const extLists = of("list").map((h) => h.ref.v as ExternalPlaylist);
  // Best first, across every source; loose matches fold away (see matchScore.ts).
  const score = (title: string | null | undefined, artist?: string | null) =>
    Math.max(matchScore(query, title, artist), meant ? matchScore(meant, title, artist) : 0);
  // Your server also weighs plays, songs over other videos, and your taste.
  const extScore = (h: ExternalHit) =>
    h.score != null ? h.score / 100 : score(h.title, h.artist);
  const byScore = <T,>(list: T[], sc: (x: T) => number) =>
    list
      .map((v) => ({ v, n: sc(v) }))
      .sort((a, b) => b.n - a.n);
  const songsRanked = byScore(
    of("track")
      .filter((h) => h.src === "Your library")
      .map((h) => h.ref.v as Track),
    (t) => score(t.title, t.artist),
  );
  const songs = songsRanked.map((x) => x.v);
  const songTop = songsRanked[0]?.n ?? 0;
  // Searching for an artist: the one in your library with that name, or the
  // one most results online are by (a typo in the name is fine). Their songs
  // you don't have come first.
  const qk = artistKey(query);
  const libArtist = visibleArtists.value.find((a) => artistKey(a.name) === qk);
  const allExt = of("ext").map((h) => h.ref.v as ExternalHit);
  const named = (n: string | null | undefined) =>
    isName(query, n) || (!!meant && isName(meant, n));
  const typedArtist =
    allExt.find((h) => artistKey(h.artist) === qk)?.artist ??
    visibleArtists.value.find((a) => named(a.name) && allExt.some((h) => isBy(a.name, h.artist)))?.name ??
    allExt.find((h) => named(h.artist))?.artist ??
    query;
  const byQuery = allExt.filter((h) => isBy(typedArtist, h.artist, h.title)).length;
  const artistName =
    libArtist?.name ??
    (byQuery >= 3 && byQuery >= allExt.length * 0.4
      ? typedArtist
      : null);
  const artistNew = artistName
    ? allExt.filter((h) => isBy(artistName, h.artist, h.title) && !owned(h))
    : [];
  const artistFree = artistName
    ? freeShown.filter(
        (t) =>
          isBy(artistName, t.artist, t.title) &&
          !owned({ title: t.title, artist: t.artist, duration_ms: t.duration_ms }),
      )
    : [];
  const inArtist = new Set(artistNew);
  const inArtistFree = new Set(artistFree);
  const extRanked = byScore(
    allExt.filter((h) => !inArtist.has(h)),
    extScore,
  );
  const freeRanked = byScore(
    freeShown.filter((t) => !inArtistFree.has(t)),
    (t) => score(t.title, t.artist),
  );
  const extClose = extRanked.filter((x) => x.n >= CLOSE).map((x) => x.v);
  const freeClose = freeRanked.filter((x) => x.n >= CLOSE).map((x) => x.v);
  const looseCount =
    extRanked.length - extClose.length + (freeRanked.length - freeClose.length);
  const extShown = loose ? extRanked.map((x) => x.v) : extClose;
  // Songs yt-dlp can save (YouTube, SoundCloud) show first, as songs; the
  // rest (Spotify) under On other services.
  const extSongs = extShown.filter((h) => DOWNLOADABLE.has(h.service));
  const extOther = extShown.filter((h) => !DOWNLOADABLE.has(h.service));
  // Everything that can be picked to download.
  const pickable = [...artistNew, ...extSongs].map((h) => pickHit(h, owned(h))).filter((x) => x !== null);
  const selectButton = canDownload() && !pick.on && pickable.length > 0 && (
    <button
      class="b lnk"
      onClick={() => {
        pick.start();
        // Every song that can be picked is there to see.
        change({ open: { ...run.ui.open, artist: true, ext: true } });
      }}
    >
      Select songs
    </button>
  );
  const libTracks = libArtist ? visibleTracks.value.filter((t) => artistsOf(t).some((x) => x.id === libArtist.id)) : NO_TRACKS;
  const songSites = [...new Set(extSongs.map((h) => EXTERNAL_NAMES[h.service] ?? h.service))].join(" and ");
  const freeList = loose ? freeRanked.map((x) => x.v) : freeClose;
  // The words alone, as for your own songs.
  const bestOnline = extRanked.find((x) => DOWNLOADABLE.has(x.v.service))?.v;
  const topOnline = bestOnline ? score(bestOnline.title, bestOnline.artist) : 0;
  // Your own copy comes before the ones online when it fits what you typed at least as well.
  const libFirst = songTop >= CLOSE && songTop >= topOnline;
  const sources = new Set(hits.map((h) => h.src)).size;

  const librarySection = songs.length > 0 && (
    <section>
      <div class="sec-h">
        <h2>{extSongs.length ? "In your library" : "Songs"}</h2>
        <span class="sec-s">Your library</span>
      </div>
      <TrackList list={allSongs ? songs : songs.slice(0, 10)} showAlbum />
      {songs.length > 10 && (
        <button class="b lnk" onClick={() => setAllSongs(!allSongs)}>
          {allSongs ? "Show fewer" : `Show all ${songs.length}`}
        </button>
      )}
    </section>
  );

  return (
    <div class={`page search-res${stale ? " stale" : ""}`} aria-busy={stale}>
      <h1>Results for “{query}”</h1>
      <div class="chips search-in" role="radiogroup" aria-label="Search in">
        <span class="muted">Search in</span>
        {parts.map(([w, n]) => (
          <button
            class={`b chip-b${(f.within ?? "Everything") === w ? " on" : ""}`}
            role="radio"
            aria-checked={(f.within ?? "Everything") === w}
            onClick={() => setF({ ...f, within: w })}
          >
            {w} {n}
          </button>
        ))}
      </div>
      <div class="chips search-bar" role="group" aria-label="Show">
        <button
          class={`b chip-b filt-btn${chips.length ? " on" : ""}`}
          aria-expanded={panel}
          onClick={() => setPanel(!panel)}
        >
          {chips.length ? `Filters · ${chips.length}` : "Filters"}
        </button>
        {kinds.length > 1 &&
          [
            [
              "All",
              hits.filter(
                (h) => applyFilters([h], { ...fq, kind: "All" }).length,
              ).length,
            ] as const,
            ...kinds,
          ].map(([k, n]) => (
            <button
              class={`b chip-b${(f.kind ?? "All") === k ? " on" : ""}`}
              aria-pressed={(f.kind ?? "All") === k}
              onClick={() => setF({ ...f, kind: k as Filters["kind"] })}
            >
              {k === "All" ? "All" : KIND_PLURAL[k]} {n}
            </button>
          ))}
        {chips.map((c) => (
          <button
            class="b chip-b active-f"
            aria-label={`Remove filter ${c.label}`}
            onClick={() => setF(c.clear(f))}
          >
            {c.label} ×
          </button>
        ))}
        {chips.length > 0 && (
          <button class="b lnk" onClick={() => setF({ kind: f.kind, within: f.within })}>
            Clear all
          </button>
        )}
      </div>
      {panel && (
        <div class="filt-panel">
          <div class="filt-grid">
            {FACETS.map(({ k, title }) => {
              const all = facetOptions(hits, fq, k);
              if (!all.length) return null;
              const q2 = (find[k] ?? "").trim().toLowerCase();
              const hit = q2
                ? all.filter((o) => o.v.toLowerCase().includes(q2))
                : all;
              const list = q2 || more[k] ? hit : hit.slice(0, FACET_CAP);
              return (
                <div class="filt-sec">
                  <div class="filt-t">{title}</div>
                  {all.length > FACET_CAP && (
                    <input
                      class="filt-find"
                      placeholder="Find"
                      aria-label={`Find in ${title}`}
                      value={find[k] ?? ""}
                      onInput={(e) =>
                        setFind({
                          ...find,
                          [k]: (e.target as HTMLInputElement).value,
                        })
                      }
                    />
                  )}
                  {list.map((o) => (
                    <button
                      class="b filt-o"
                      role="checkbox"
                      aria-checked={o.on}
                      onClick={() => setF(toggle(f, k, o.v))}
                    >
                      <span class={`filt-box${o.on ? " on" : ""}`}>
                        {o.on ? "✓" : ""}
                      </span>
                      <span class="filt-v">{o.v}</span>
                      <span class="muted">{o.n}</span>
                    </button>
                  ))}
                  {!q2 && hit.length > FACET_CAP && (
                    <button
                      class="b lnk"
                      onClick={() => setMore({ ...more, [k]: !more[k] })}
                    >
                      {more[k] ? "Show fewer" : `Show all ${hit.length}`}
                    </button>
                  )}
                </div>
              );
            })}
            <div class="filt-sec">
              <div class="filt-t">Length</div>
              {LENGTHS.map((l) => (
                <button
                  class="b filt-o"
                  role="radio"
                  aria-checked={(f.length ?? "Any length") === l}
                  onClick={() => setF({ ...f, length: l as Length })}
                >
                  <span
                    class={`filt-box round${(f.length ?? "Any length") === l ? " on" : ""}`}
                  >
                    {(f.length ?? "Any length") === l ? "●" : ""}
                  </span>
                  <span class="filt-v">{l}</span>
                </button>
              ))}
            </div>
          </div>
          <div class="filt-foot">
            <span class="muted">
              {plural(shown.length, "result")} from {plural(sources, "source")}
            </span>
            <button class="b btn primary sm" onClick={() => setPanel(false)}>
              Done
            </button>
          </div>
        </div>
      )}
      {shown.length === 0 && (
        <p class="muted">
          {f.within === "Playlists"
            ? "No playlists match. Try fewer words."
            : "Nothing matches. Check the spelling, try fewer words, or clear a filter."}
        </p>
      )}
      {f.within === "Playlists" && !inDecoy.value && !inSearch(settings.value, "youtube") && (
        <p class="muted">
          Playlists on YouTube aren't searched, because YouTube is off.{" "}
          <button class="b lnk" onClick={() => go({ name: "settings", section: "services" })}>
            Open Sources
          </button>
        </p>
      )}
      {artistName && (artistNew.length > 0 || artistFree.length > 0) && (
        <section>
          <div class="sec-h">
            <h2>More by {artistName}</h2>
            <span class="sec-s">Songs you don't have yet</span>
            <span class="sec-acts">
              <button class="b lnk" onClick={() => openArtist({ id: libArtist?.id, name: artistName })}>
                Artist page
              </button>
              <DownloadArtist name={artistName} owned={libTracks} />
              {selectButton}
              <FollowButton name={artistName} sm />
            </span>
          </div>
          {artistNew.length > 0 && (
            <FoundList list={artistNew} first={10} open={!!open.artist} onOpen={opener("artist")} pick={pick} />
          )}
          {artistFree.length > 0 && (
            <TrackList list={open.artistFree ? artistFree : artistFree.slice(0, 5)} />
          )}
          {artistFree.length > 5 && (
            <button class="b lnk see-more" onClick={() => opener("artistFree")(!open.artistFree)}>
              {open.artistFree ? "Show fewer" : `See ${artistFree.length - 5} more free songs`}
            </button>
          )}
        </section>
      )}
      {libFirst && librarySection}
      {extSongs.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Songs</h2>
            <span class="sec-s">From {songSites}. Save one to keep it in your library</span>
            {!artistNew.length && selectButton && <span class="sec-acts">{selectButton}</span>}
          </div>
          <FoundList list={extSongs} first={8} open={!!open.ext} onOpen={opener("ext")} pick={pick} />
        </section>
      )}
      {!libFirst && librarySection}
      {(myLists.length > 0 || extLists.length > 0) && (
        <section>
          <div class="sec-h">
            <h2>Playlists</h2>
            <span class="sec-s">
              {myLists.length && extLists.length
                ? "Yours, and from the services you search"
                : myLists.length
                  ? "Yours"
                  : "Click one to see its songs, or download it into your library"}
            </span>
          </div>
          <div class="found-list">
            {myLists.map((p) => (
              <MyPlaylistRow p={p} />
            ))}
            {(allLists ? extLists : extLists.slice(0, 6)).map((p) => (
              <PlaylistRow key={`${p.service}:${p.id}`} p={p} />
            ))}
          </div>
          {extLists.length > 6 && f.within !== "Playlists" && (
            <button class="b lnk see-more" onClick={() => opener("lists")(!open.lists)}>
              {open.lists ? "Show fewer" : `See ${extLists.length - 6} more playlists`}
            </button>
          )}
        </section>
      )}
      {albums.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Albums</h2>
          </div>
          <AlbumGrid list={albums} />
        </section>
      )}
      {artists.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Artists</h2>
          </div>
          <ArtistGrid list={artists} coverFor={coverFor} />
        </section>
      )}
      {sts.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Radio</h2>
            <span class="sec-s">Live stations from Radio Browser</span>
          </div>
          <div class="st-grid">
            {(open.radio ? sts : sts.slice(0, 12)).map((s) => (
              <button
                class="b hv st-row"
                onClick={() => void playStation(s)}
                aria-label={`Play ${s.name}`}
              >
                <span class="st-art">
                  <Cover
                    src={pictures([stationImages.value[s.uuid] ?? s.image])}
                    trackId={null}
                    seed={s.name}
                    radius={8}
                  />
                </span>
                <span class="tt">
                  <span class="tn">{s.name}</span>
                  <span class="ta">
                    Station ·{" "}
                    {s.tags.slice(0, 2).join(", ") || s.country || "Live"}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {sts.length > 12 && (
            <button class="b lnk see-more" onClick={() => opener("radio")(!open.radio)}>
              {open.radio ? "Show fewer" : `See ${sts.length - 12} more stations`}
            </button>
          )}
        </section>
      )}
      {(extOther.length > 0 || extErr.length > 0) && (
        <section>
          <div class="sec-h">
            <h2>On other services</h2>
            <span class="sec-s">Plays in each service's own player</span>
          </div>
          {extErr.map((e) => (
            <p class="muted">{e}</p>
          ))}
          <FoundList list={extOther} first={8} open={!!open.other} onOpen={opener("other")} />
        </section>
      )}
      {looseCount > 0 && (
        <p class="loose-note">
          {extClose.length + freeClose.length === 0
            ? "No close match on other services or free music. "
            : ""}
          {loose
            ? `Showing ${plural(looseCount, "loose match", "loose matches")} too. `
            : `${plural(looseCount, "loose match", "loose matches")} hidden. `}
          <button class="b lnk" onClick={() => setLoose(!loose)}>
            {loose ? "Hide them" : "Show them"}
          </button>
        </p>
      )}
      {freeList.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Free music</h2>
            <span class="sec-s">
              Free to play and keep, from free catalogues and your plugins
            </span>
          </div>
          <TrackList list={open.free ? freeList : freeList.slice(0, 10)} />
          {freeList.length > 10 && (
            <button class="b lnk see-more" onClick={() => opener("free")(!open.free)}>
              {open.free ? "Show fewer" : `See ${freeList.length - 10} more`}
            </button>
          )}
        </section>
      )}
      <PickBar p={pick} all={pickable} />
    </div>
  );
}

/** One of your playlists in the results. */
function MyPlaylistRow({ p }: { p: Playlist }) {
  const n = resolveKeys(p.tracks, visibleTracks.value).length;
  return (
    <div class="found-row">
      <button
        class="b hv found-main"
        onClick={() => go({ name: "playlist", id: p.id })}
        aria-label={`Open your playlist ${p.name}`}
      >
        <span class="st-art pl-mini">
          <Icon name="list" size={20} />
        </span>
        <span class="tt">
          <span class="tn">{p.name}</span>
          <span class="ta">Your playlist · {plural(n, "song")}</span>
        </span>
      </button>
    </div>
  );
}

/** A playlist found online: open it to see its songs, or save every one. */
function PlaylistRow({ p }: { p: ExternalPlaylist }) {
  const name = EXTERNAL_NAMES[p.service] ?? p.service;
  return (
    <div class="found-row">
      <button
        class="b hv found-main"
        onClick={() => go({ name: "onlinePlaylist", list: p })}
        aria-label={`Open the playlist ${p.title} from ${name}`}
      >
        <span class="st-art">
          <Cover
            src={p.image ? (api.value?.mediaImageUrl(p.image) ?? null) : null}
            trackId={null}
            seed={p.title}
            radius={8}
          />
        </span>
        <span class="tt">
          <span class="tn">{p.title}</span>
          <span class="ta">
            {["Playlist", p.owner, name, p.count != null ? plural(p.count, "song") : null]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </button>
      <span class="found-acts">
        <DownloadPlaylist p={p} />
      </span>
    </div>
  );
}
