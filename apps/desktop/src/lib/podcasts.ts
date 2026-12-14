// Podcasts through your server: search (Apple's directory), follow a show by
// its RSS feed, play episodes and remember where you got to. Every lookup goes
// into the Privacy log; nothing is looked up in decoy mode.
import { computed, signal } from '@preact/signals';
import { negId, publishedMs, type Episode, type Feed, type PodcastHit, type Track } from './api';
import { logLookups } from './discovery';
import { t } from './i18n';
import { playTracks } from './player';
import { active, episodeKey, inDecoy, updateData, viewData, type EpisodeProgress, type PodcastSub } from './profiles';
import { api, settings, showToast } from './store';
import { usable } from './services';

export const podcastsAllowed = computed(() => !inDecoy.value && !!api.value && !!active.value && usable(settings.value, 'podcasts'));

/** Shows you follow (synced), newest first. */
export const subscriptions = computed<PodcastSub[]>(() => (inDecoy.value ? [] : (viewData.value.podcasts ?? [])));

export const isFollowing = (feed: string) => subscriptions.value.some((p) => p.feed === feed);

export type FeedState = { feed: Feed; at: number } | { error: string; at: number } | 'loading';
/** Feeds fetched this session, by URL. */
export const feeds = signal<Record<string, FeedState>>({});

/** Looks like a feed link someone pasted. */
export const looksLikeUrl = (s: string) => /^https?:\/\/\S+\.\S+/i.test(s.trim());

const FEED_MS = 30 * 60_000;

/** Fetches a show's feed (cached for 30 minutes unless forced). */
export async function loadFeed(url: string, force = false): Promise<Feed | null> {
  const a = api.value;
  if (!a || !podcastsAllowed.value) return null;
  const cur = feeds.value[url];
  if (cur === 'loading') return null;
  if (cur && 'feed' in cur && !force && Date.now() - cur.at < FEED_MS) return cur.feed;
  feeds.value = { ...feeds.value, [url]: 'loading' };
  try {
    const r = await a.podcastFeed(url);
    logLookups(r.lookups, 'your server');
    feeds.value = { ...feeds.value, [url]: { feed: r.feed, at: Date.now() } };
    return r.feed;
  } catch (e) {
    feeds.value = { ...feeds.value, [url]: { error: (e as Error).message || t('podcasts.badFeed'), at: Date.now() } };
    return null;
  }
}

export async function searchPodcasts(q: string): Promise<PodcastHit[]> {
  const a = api.value;
  if (!a || !podcastsAllowed.value || !q.trim()) return [];
  const r = await a.podcastSearch(q.trim());
  logLookups(r.lookups, 'your server');
  return r.podcasts;
}

/** Browse categories: Apple's podcast genre ids, the same list as the server's. */
export const PODCAST_GENRES: [number, string][] = [
  [1303, 'Comedy'],
  [1489, 'News'],
  [1488, 'True crime'],
  [1324, 'Society and culture'],
  [1318, 'Technology'],
  [1533, 'Science'],
  [1487, 'History'],
  [1310, 'Music'],
  [1545, 'Sports'],
  [1321, 'Business'],
  [1512, 'Health and fitness'],
  [1304, 'Education'],
  [1301, 'Arts'],
  [1309, 'TV and film'],
  [1483, 'Fiction'],
  [1305, 'Kids and family'],
  [1502, 'Leisure'],
  [1314, 'Religion and spirituality'],
];

/** Top free shows, overall (no genre) or in one category. Falls back to a search on older servers. */
export async function topPodcasts(genre?: number): Promise<PodcastHit[]> {
  const a = api.value;
  if (!a || !podcastsAllowed.value) return [];
  try {
    const r = await a.podcastTop(genre);
    logLookups(r.lookups, 'your server');
    return r.podcasts;
  } catch (e) {
    if ((e as { status?: number }).status !== 404) throw e;
    const name = PODCAST_GENRES.find(([g]) => g === genre)?.[1] ?? 'podcast';
    return searchPodcasts(name);
  }
}

/** Follows a show. Without a title (a pasted link), the feed is read first to check it. */
export async function follow(feedUrl: string, known?: { title: string; author: string | null }): Promise<boolean> {
  if (inDecoy.value) return false;
  const url = feedUrl.trim();
  let info = known;
  if (!info) {
    const f = await loadFeed(url);
    if (!f) {
      const st = feeds.value[url];
      showToast(st && st !== 'loading' && 'error' in st ? t('podcasts.feedError', { error: st.error }) : t('podcasts.badFeed'));
      return false;
    }
    info = { title: f.title, author: f.author };
  }
  if (!isFollowing(url)) {
    const sub: PodcastSub = { feed: url, title: info.title, author: info.author ?? null, added_at: Date.now() };
    updateData((d) => ({ ...d, podcasts: [sub, ...(d.podcasts ?? []).filter((p) => p.feed !== url)] }));
  }
  showToast(t('podcasts.followed', { name: info.title }));
  return true;
}

export function unfollow(feedUrl: string): void {
  const p = subscriptions.value.find((x) => x.feed === feedUrl);
  updateData((d) => ({ ...d, podcasts: (d.podcasts ?? []).filter((x) => x.feed !== feedUrl) }));
  if (p) showToast(t('podcasts.unfollowed', { name: p.title }));
}

export function progressOf(feedUrl: string, guid: string): EpisodeProgress | undefined {
  return viewData.value.episodes?.[episodeKey(feedUrl, guid)];
}

/** Turns an episode into something the player can play. */
export function episodeTrack(feedUrl: string, f: Feed, e: Episode): Track {
  return {
    id: negId(`podcast:${feedUrl}|${e.guid}`),
    album_id: null,
    artist_id: null,
    title: e.title,
    artist: f.title,
    album: f.author,
    album_artist: f.author,
    track_no: null,
    disc_no: null,
    year: publishedMs(e.published) ? new Date(publishedMs(e.published)!).getFullYear() : null,
    genre: null,
    duration_ms: (e.duration_s ?? 0) * 1000,
    codec: e.mime?.split('/')[1]?.toUpperCase() ?? 'Audio',
    sample_rate: null,
    bit_depth: null,
    bitrate: null,
    podcast: { id: e.id, feed: feedUrl, guid: e.guid, show: f.title, image: f.image, published: e.published },
  };
}

export function playEpisode(feedUrl: string, f: Feed, e: Episode): void {
  playTracks([episodeTrack(feedUrl, f, e)]);
}

/** Latest episodes across the shows you follow (from feeds loaded so far). */
export const latestEpisodes = computed(() => {
  const out: { feedUrl: string; feed: Feed; ep: Episode }[] = [];
  for (const s of subscriptions.value) {
    const st = feeds.value[s.feed];
    if (!st || st === 'loading' || !('feed' in st)) continue;
    for (const ep of st.feed.episodes.slice(0, 5)) out.push({ feedUrl: s.feed, feed: st.feed, ep });
  }
  return out.sort((a, b) => (publishedMs(b.ep.published) ?? 0) - (publishedMs(a.ep.published) ?? 0)).slice(0, 12);
});
