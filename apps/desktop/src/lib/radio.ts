// Internet radio through your server (stations from Radio Browser). Every
// lookup goes into the Privacy log; nothing is looked up in decoy mode.
import { computed, signal } from '@preact/signals';
import { negId, type Station, type Track } from './api';
import { logLookups } from './discovery';
import { t } from './i18n';
import { playTracks } from './player';
import { active, inDecoy, updateData, viewData, type SavedStation } from './profiles';
import { api, settings, showToast } from './store';
import { usable } from './services';

/** Radio may look things up: connected, a profile is open, and this isn't decoy mode. */
export const radioAllowed = computed(() => !inDecoy.value && !!api.value && !!active.value && usable(settings.value, 'radio'));

/** Your favourite stations (synced), newest first. */
export const favourites = computed<SavedStation[]>(() => (inDecoy.value ? [] : (viewData.value.stations ?? [])));

export function isFavourite(uuid: string): boolean {
  return favourites.value.some((s) => s.uuid === uuid);
}

export function toSaved(s: Station | SavedStation): SavedStation {
  return {
    uuid: s.uuid,
    name: s.name,
    tags: s.tags ?? [],
    country: s.country ?? null,
    codec: s.codec ?? null,
    bitrate: s.bitrate ?? null,
    homepage: s.homepage ?? null,
    added_at: 'added_at' in s ? s.added_at : Date.now(),
  };
}

export function toggleFavourite(s: Station | SavedStation): void {
  if (inDecoy.value) return;
  const on = isFavourite(s.uuid);
  updateData((d) => ({
    ...d,
    stations: on ? (d.stations ?? []).filter((x) => x.uuid !== s.uuid) : [{ ...toSaved(s), added_at: Date.now() }, ...(d.stations ?? [])],
  }));
  showToast(t(on ? 'radio.favRemoved' : 'radio.favAdded', { name: s.name }));
}

/** Turns a station into something the player can play. */
export function stationTrack(s: Station): Track {
  return {
    id: negId(`radio:${s.uuid}`),
    album_id: null,
    artist_id: null,
    title: s.name,
    artist: s.country || t('radio.liveRadio'),
    album: null,
    album_artist: null,
    track_no: null,
    disc_no: null,
    year: null,
    genre: s.tags.slice(0, 2).join(', ') || null,
    duration_ms: 0,
    codec: s.codec || 'Stream',
    sample_rate: null,
    bit_depth: null,
    bitrate: s.bitrate,
    radio: {
      id: s.id,
      uuid: s.uuid,
      image: s.image,
      homepage: s.homepage,
      country: s.country,
      codec: s.codec,
      bitrate: s.bitrate,
      tags: s.tags,
    },
  };
}

/** Server stream ids seen recently (they expire after a day). */
const fresh = new Map<string, { s: Station; at: number }>();
const FRESH_MS = 6 * 3600_000;
/** Images for saved stations, from the last time they were looked up. */
export const stationImages = signal<Record<string, string | null>>({});

function remember(list: Station[]): void {
  const now = Date.now();
  const imgs = { ...stationImages.value };
  for (const s of list) {
    fresh.set(s.uuid, { s, at: now });
    imgs[s.uuid] = s.image;
  }
  stationImages.value = imgs;
}

/** Looks up saved stations whose picture isn't known yet, once each. */
export async function loadStationImages(list: SavedStation[]): Promise<void> {
  const a = api.value;
  if (!a || !radioAllowed.value) return;
  for (const s of list) {
    if (s.uuid in stationImages.value) continue;
    stationImages.value = { ...stationImages.value, [s.uuid]: null };
    try {
      const r = await a.radioStation(s.uuid);
      logLookups(r.lookups, 'your server');
      remember([r.station]);
    } catch {
      /* it keeps its letter */
    }
  }
}

/** Plays a station live. Saved stations are looked up again by uuid first. */
export async function playStation(s: Station | SavedStation): Promise<void> {
  const a = api.value;
  if (!a || !radioAllowed.value) return;
  let st = fresh.get(s.uuid);
  if (!st || Date.now() - st.at > FRESH_MS) {
    try {
      const r = await a.radioStation(s.uuid);
      logLookups(r.lookups, 'your server');
      remember([r.station]);
      st = fresh.get(s.uuid)!;
    } catch {
      showToast(t('radio.cantPlay', { name: s.name }));
      return;
    }
  }
  playTracks([stationTrack(st.s)]);
}

const cache = new Map<string, { at: number; stations: Station[] }>();

/** Searches stations by text or genre (none: popular stations). Cached for 10 minutes. */
export async function searchStations(o: { q?: string; tag?: string }): Promise<Station[]> {
  const a = api.value;
  if (!a || !radioAllowed.value) return [];
  const key = JSON.stringify([o.q?.trim().toLowerCase() ?? '', o.tag ?? '']);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.stations;
  const r = await a.radioSearch({ q: o.q?.trim() || undefined, tag: o.tag, limit: 48 });
  logLookups(r.lookups, 'your server');
  remember(r.stations);
  cache.set(key, { at: Date.now(), stations: r.stations });
  return r.stations;
}

/** Genre chips: label → Radio Browser tag. */
export const GENRES: [string, string][] = [
  ['Jazz', 'jazz'],
  ['Rock', 'rock'],
  ['Classical', 'classical'],
  ['News', 'news'],
  ['Lo-fi', 'lofi'],
  ['Pop', 'pop'],
  ['Electronic', 'electronic'],
  ['Ambient', 'ambient'],
  ['Hip hop', 'hiphop'],
  ['Folk', 'folk'],
  ['Talk', 'talk'],
];
