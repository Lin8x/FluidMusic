import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import { publishedMs, type Episode, type Feed, type PodcastHit } from '../lib/api';
import { fmtTime } from '../lib/format';
import { t } from '../lib/i18n';
import { markEpisode, nowPlaying, playing, toggle } from '../lib/player';
import {
  feeds,
  follow,
  isFollowing,
  latestEpisodes,
  loadFeed,
  looksLikeUrl,
  playEpisode,
  podcastsAllowed,
  progressOf,
  searchPodcasts,
  subscriptions,
  topPodcasts,
  PODCAST_GENRES,
  unfollow,
} from '../lib/podcasts';
import { api, go, synced } from '../lib/store';

/** Feed descriptions are often HTML: show them as plain text. */
function plain(html: string | null | undefined): string {
  if (!html) return '';
  try {
    return (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, ' ').trim();
  } catch {
    return html;
  }
}

const img = (id: string | null | undefined) => (id && api.value ? api.value.mediaImageUrl(id) : null);

function feedOf(url: string): Feed | null {
  const st = feeds.value[url];
  return st && st !== 'loading' && 'feed' in st ? st.feed : null;
}

function Unavailable() {
  return (
    <div class="page">
      <h1>{t('podcasts.title')}</h1>
      <p class="empty-s">{t('podcasts.decoy')}</p>
    </div>
  );
}

function when(e: Episode): string {
  const ms = publishedMs(e.published);
  return ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

function EpisodeRow({ feedUrl, feed, ep, showName = false }: { feedUrl: string; feed: Feed; ep: Episode; showName?: boolean }) {
  const p = progressOf(feedUrl, ep.guid);
  const np = nowPlaying.value?.podcast;
  const on = !!np && np.feed === feedUrl && np.guid === ep.guid;
  const len = ep.duration_s ?? 0;
  const pos = p && !p.done ? p.pos_s : 0;
  const state = p?.done ? t('podcasts.played') : pos > 0 && len ? t('podcasts.left', { time: fmtTime(len - pos) }) : '';
  const meta = [showName ? feed.title : null, when(ep), len ? t('podcasts.min', { n: Math.max(1, Math.round(len / 60)) }) : null].filter(Boolean).join(' · ');
  return (
    <div class={`ep-row${on ? ' on' : ''}${p?.done ? ' done' : ''}`}>
      {showName && (
        <button class="b ep-art" aria-hidden="true" tabIndex={-1} onClick={() => go({ name: 'podcast', feed: feedUrl })}>
          <Cover src={img(feed.image)} trackId={null} seed={feed.title} size={48} radius={6} />
        </button>
      )}
      <div class="ep-text">
        <button class="b lnk ep-t" onClick={() => (on ? toggle() : playEpisode(feedUrl, feed, ep))}>
          {ep.title}
        </button>
        <div class="ep-s">
          {meta}
          {state && <span class={`ep-state${p?.done ? '' : ' left'}`}>{state}</span>}
        </div>
        {!showName && ep.description && <div class="ep-d">{plain(ep.description)}</div>}
        {pos > 0 && len > 0 && (
          <span class="ep-bar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, (pos / len) * 100)}%` }} />
          </span>
        )}
      </div>
      <button
        class={`b hv round sm ep-mark${p?.done ? ' on' : ''}`}
        aria-label={p?.done ? t('podcasts.markUnplayed') : t('podcasts.markPlayed')}
        title={p?.done ? t('podcasts.markUnplayed') : t('podcasts.markPlayed')}
        aria-pressed={!!p?.done}
        onClick={() => markEpisode(feedUrl, ep.guid, !p?.done)}
      >
        <Icon name="check" size={16} stroke={2.4} />
      </button>
      <button class="b ep-play" aria-label={t('podcasts.play', { name: ep.title })} onClick={() => (on ? toggle() : playEpisode(feedUrl, feed, ep))}>
        <Icon name={on && playing.value ? 'pause' : 'play'} size={16} fill />
      </button>
    </div>
  );
}

function ShowList({ hits }: { hits: PodcastHit[] }) {
  return (
    <div class="pod-hits">
      {hits.map((h) => {
        const f = isFollowing(h.feed);
        return (
          <div class="pod-hit">
            <button class="b pod-hit-main" onClick={() => go({ name: 'podcast', feed: h.feed })}>
              <Cover src={img(h.image)} trackId={null} seed={h.title} size={56} radius={8} />
              <span class="tt">
                <span class="tn">{h.title}</span>
                <span class="ta">{h.author}</span>
              </span>
            </button>
            <button class={`b btn sm${f ? '' : ' primary'}`} onClick={() => (f ? unfollow(h.feed) : void follow(h.feed, { title: h.title, author: h.author }))}>
              {f ? t('podcasts.following') : t('podcasts.follow')}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Browse: top shows, overall or by category, from the free public directory. */
function Browse() {
  const [genre, setGenre] = useState<number | undefined>(undefined);
  const [list, setList] = useState<PodcastHit[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setList(null);
    setErr('');
    topPodcasts(genre).then(
      (r) => live && setList(r),
      (e) => live && setErr((e as Error).message || 'The podcast directory didn’t answer.'),
    );
    return () => {
      live = false;
    };
  }, [genre, synced.value]);
  const name = PODCAST_GENRES.find(([g]) => g === genre)?.[1];
  return (
    <section>
      <div class="chips pod-genres" role="group" aria-label="Categories">
        <button class={`b chip-b${genre === undefined ? ' on' : ''}`} aria-pressed={genre === undefined} onClick={() => setGenre(undefined)}>
          Top shows
        </button>
        {PODCAST_GENRES.map(([g, label]) => (
          <button class={`b chip-b${genre === g ? ' on' : ''}`} aria-pressed={genre === g} onClick={() => setGenre(g)}>
            {label}
          </button>
        ))}
      </div>
      <div class="sec-h">
        <h2>{name ? `Top in ${name}` : 'Top shows'}</h2>
        <span class="sec-s">Free · from Apple’s public directory</span>
      </div>
      {err ? <p class="empty-s">{err}</p> : list === null ? <p class="empty-s">{t('podcasts.loading')}</p> : list.length ? <ShowList hits={list} /> : <p class="empty-s">{t('podcasts.noResults')}</p>}
    </section>
  );
}

export function PodcastsPage() {
  const [tab, setTab] = useState<'following' | 'browse'>(() => (subscriptions.value.length ? 'following' : 'browse'));
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PodcastHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = podcastsAllowed.value;
  const subs = subscriptions.value;

  // Fetch the feeds of the shows you follow, for New episodes and artwork.
  useEffect(() => {
    if (!allowed) return;
    void (async () => {
      for (const s of subs.slice(0, 12)) await loadFeed(s.feed);
    })();
  }, [allowed, subs.length, synced.value]);

  if (!allowed) return <Unavailable />;

  const submit = async (e?: Event) => {
    e?.preventDefault();
    const v = q.trim();
    if (!v) return;
    setBusy(true);
    try {
      if (looksLikeUrl(v)) {
        if (await follow(v)) {
          setQ('');
          go({ name: 'podcast', feed: v });
        }
      } else setHits(await searchPodcasts(v));
    } catch {
      setHits([]);
    } finally {
      setBusy(false);
    }
  };
  const url = looksLikeUrl(q);
  const latest = latestEpisodes.value;
  return (
    <div class="page podcasts">
      <div class="page-h">
        <h1>{t('podcasts.title')}</h1>
      </div>
      <form class="inline-form" onSubmit={submit}>
        <input value={q} placeholder={t('podcasts.search')} aria-label={t('podcasts.search')} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <button class="b btn primary" type="submit" disabled={!q.trim() || busy}>
          <Icon name={url ? 'plus' : 'search'} size={15} stroke={2.2} /> {url ? t('podcasts.follow') : 'Search'}
        </button>
      </form>
      {busy && <p class="empty-s">{t('podcasts.searching')}</p>}
      {hits && !busy && (
        <section>
          <div class="sec-h">
            <h2>{t('podcasts.results')}</h2>
            <button class="b lnk see" onClick={() => setHits(null)}>
              Clear
            </button>
          </div>
          {hits.length === 0 && <p class="empty-s">{t('podcasts.noResults')}</p>}
          <ShowList hits={hits} />
        </section>
      )}
      {!hits && (
        <div class="seg pod-tabs" role="tablist" aria-label="Podcasts">
          <button role="tab" aria-selected={tab === 'following'} class={`b seg-i${tab === 'following' ? ' on' : ''}`} onClick={() => setTab('following')}>
            Following{subs.length ? ` ${subs.length}` : ''}
          </button>
          <button role="tab" aria-selected={tab === 'browse'} class={`b seg-i${tab === 'browse' ? ' on' : ''}`} onClick={() => setTab('browse')}>
            Browse
          </button>
        </div>
      )}
      {!hits && tab === 'browse' && <Browse />}
      {!hits && tab === 'following' && latest.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>{t('podcasts.newEpisodes')}</h2>
          </div>
          <div class="eps">
            {latest.map((x) => (
              <EpisodeRow feedUrl={x.feedUrl} feed={x.feed} ep={x.ep} showName />
            ))}
          </div>
        </section>
      )}
      {!hits && tab === 'following' && (
      <section>
        <div class="sec-h">
          <h2>{t('podcasts.shows')}</h2>
        </div>
        {subs.length === 0 ? (
          <p class="empty-s">
            {t('podcasts.noShows')}{' '}
            <button class="b lnk" onClick={() => setTab('browse')}>
              Browse top shows
            </button>
          </p>
        ) : (
          <div class="grid">
            {subs.map((s) => {
              const f = feedOf(s.feed);
              return (
                <div class="card">
                  <button class="b card-main" onClick={() => go({ name: 'podcast', feed: s.feed })}>
                    <span class="card-art">
                      <Cover src={img(f?.image)} trackId={null} seed={s.title} radius={8} />
                    </span>
                    <span class="card-t">{s.title}</span>
                    <span class="card-s">{[s.author, f ? t('podcasts.episodeCount', { n: f.episodes.length }) : null].filter(Boolean).join(' · ')}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}
      <p class="footnote">{t('podcasts.footnote')}</p>
    </div>
  );
}

export function PodcastPage({ feed: url }: { feed: string }) {
  const allowed = podcastsAllowed.value;
  useEffect(() => {
    if (allowed) void loadFeed(url);
  }, [url, allowed]);
  if (!allowed) return <Unavailable />;
  const st = feeds.value[url];
  const f = feedOf(url);
  const following = isFollowing(url);
  if (!f) {
    return (
      <div class="page">
        <h1>{subscriptions.value.find((s) => s.feed === url)?.title ?? t('podcasts.podcast')}</h1>
        <p class="empty-s">{!st || st === 'loading' ? t('podcasts.loading') : t('podcasts.feedError', { error: 'error' in st ? st.error : '' })}</p>
        {st && st !== 'loading' && (
          <button class="b btn" onClick={() => void loadFeed(url, true)}>
            <Icon name="refresh" size={15} /> {t('podcasts.refresh')}
          </button>
        )}
      </div>
    );
  }
  const inProgress = f.episodes.find((e) => {
    const p = progressOf(url, e.guid);
    return p && !p.done && p.pos_s > 0;
  });
  const first = inProgress ?? f.episodes[0];
  return (
    <div class="page podcast">
      <div class="hero">
        <div class="hero-art">
          <Cover src={img(f.image)} trackId={null} seed={f.title} radius={12} />
        </div>
        <div class="hero-info">
          <div class="eyebrow">{t('podcasts.podcast')}</div>
          <h1 class="hero-t">{f.title}</h1>
          {f.author && <div class="hero-a">{f.author}</div>}
          {f.description && <p class="pod-desc">{plain(f.description)}</p>}
          <div class="row-btns">
            {first && (
              <button class="b btn primary" onClick={() => playEpisode(url, f, first)}>
                <Icon name="play" size={15} fill /> {inProgress ? t('podcasts.continue') : t('podcasts.playLatest')}
              </button>
            )}
            <button class="b btn" onClick={() => (following ? unfollow(url) : void follow(url, { title: f.title, author: f.author }))}>
              {following ? t('podcasts.unfollow') : t('podcasts.follow')}
            </button>
            <button class="b btn" onClick={() => void loadFeed(url, true)}>
              <Icon name="refresh" size={15} /> {t('podcasts.refresh')}
            </button>
          </div>
        </div>
      </div>
      <section>
        <div class="sec-h">
          <h2>{t('podcasts.episodes')}</h2>
          <span class="sec-s">{t('podcasts.episodeCount', { n: f.episodes.length })}</span>
        </div>
        <div class="eps">
          {f.episodes.map((ep) => (
            <EpisodeRow feedUrl={url} feed={f} ep={ep} />
          ))}
        </div>
      </section>
    </div>
  );
}
