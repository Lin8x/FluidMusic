import { useEffect, useRef, useState } from 'preact/hooks';
import { RecentSearches } from './RecentSearches';
import { SETTLE_MS, recentFor, rememberSearch, searches } from '../lib/searchHistory';
import { lastSearch, openSearch } from '../lib/searchKeep';
import { Icon, Logo, type IconName } from './Icon';
import { activeProfile, createPlaylist, viewData, active, inDecoy } from '../lib/profiles';
import { t } from '../lib/i18n';
import { dlJobs, dlTool, loadSiteDownloads, pendingJobs } from '../lib/siteDownloads';
import { isAdmin } from './PasteLink';
import { visibleVideos } from '../lib/videos';
import { Avatar } from '../views/Profiles';
import {
  api,
  back,
  canBack,
  canForward,
  conn,
  forward,
  go,
  health,
  me,
  overlay,
  privateSession,
  replace,
  route,
  serverStatus,
  type Route,
} from '../lib/store';

/**
 * `outside`: looks things up outside your server, so it's hidden in decoy mode.
 * `when`: shown only when this is true.
 */
const NAV: { label: () => string; icon: IconName; to: Route; outside?: boolean; when?: () => boolean }[] = [
  { label: () => 'Home', icon: 'home', to: { name: 'home' } },
  { label: () => 'Search', icon: 'search', to: { name: 'search' } },
  { label: () => 'Your Library', icon: 'library', to: { name: 'library' } },
  { label: () => 'Downloads', icon: 'download', to: { name: 'downloads' }, outside: true, when: () => isAdmin() && (!!dlTool.value?.ready || pendingJobs(dlJobs.value).length > 0) },
  { label: () => t('videos.title'), icon: 'video', to: { name: 'videos' }, outside: true, when: () => visibleVideos.value.length > 0 },
  { label: () => t('nav.radio'), icon: 'radio', to: { name: 'radio' }, outside: true },
  { label: () => t('nav.podcasts'), icon: 'podcast', to: { name: 'podcasts' }, outside: true },
  { label: () => 'Settings', icon: 'settings', to: { name: 'settings' } },
];

function isCurrent(to: Route): boolean {
  const r = route.value.name;
  // Albums, artists and songs are all reached from Your Library.
  if (to.name === 'library') return ['library', 'albums', 'album', 'artists', 'artist', 'artistNamed', 'songs', 'hidden'].includes(r);
  if (to.name === 'search') return r === 'search' || r === 'onlinePlaylist';
  if (to.name === 'podcasts') return r === 'podcasts' || r === 'podcast';
  return r === to.name;
}

/** Opens a place from the menu. Search comes back as you left it, and starts over when it's already open. */
function openPlace(to: Route): void {
  if (to.name === 'search' && route.value.name !== 'search') openSearch();
  else go(to);
}

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (isAdmin() && !inDecoy.value) void loadSiteDownloads(api.value);
  }, [api.value, me.value, inDecoy.value]);
  const st = serverStatus.value;
  const dot = st === 'ok' ? 'var(--ok)' : st === 'checking' ? 'var(--warn)' : 'var(--bad)';
  const name = health.value?.name ?? conn.value?.name ?? 'Server';
  const text =
    st === 'ok' ? `${name} · connected` : st === 'checking' ? `${name} · connecting` : st === 'denied' ? `${name} · sign in again` : `${name} · offline`;
  return (
    <>
      {open && <div class="scrim side-scrim" onClick={onClose} />}
      <nav class={`side scr${open ? ' open' : ''}`} aria-label="Library">
        <div class="brand">
          <Logo />
          <span>FluidMusic</span>
        </div>
        {NAV.filter((n) => !(n.outside && inDecoy.value) && (!n.when || n.when())).map((n) => {
          const cur = isCurrent(n.to);
          return (
            <button
              class={`b hv nav${cur ? ' cur' : ''}`}
              aria-current={cur ? 'page' : undefined}
              onClick={() => {
                openPlace(n.to);
                onClose();
              }}
            >
              <Icon name={n.icon} />
              <span>{n.label()}</span>
            </button>
          );
        })}
        <div class="side-h">
          <span>Playlists</span>
          {!active.value?.preview && (
            <button
              class="b hv round xs"
              aria-label="New playlist"
              onClick={() => {
                const name = prompt('Name the new playlist', 'New playlist');
                if (name !== null) go({ name: 'playlist', id: createPlaylist(name) });
              }}
            >
              <Icon name="plus" size={14} stroke={2.4} />
            </button>
          )}
        </div>
        <button
          class={`b hv nav pl${route.value.name === 'liked' ? ' cur' : ''}`}
          onClick={() => {
            go({ name: 'liked' });
            onClose();
          }}
        >
          <span class="pl-ic liked">
            <Icon name="heart" size={14} fill />
          </span>
          <span>Liked songs</span>
        </button>
        {viewData.value.playlists.map((pl) => {
          const r = route.value;
          const cur = r.name === 'playlist' && r.id === pl.id;
          return (
            <button
              class={`b hv nav pl${cur ? ' cur' : ''}`}
              onClick={() => {
                go({ name: 'playlist', id: pl.id });
                onClose();
              }}
            >
              <span class="pl-ic">
                <Icon name="list" size={14} />
              </span>
              <span class="ellip">{pl.name}</span>
            </button>
          );
        })}
        <div class="side-foot">
          <button
            class="b hv srv"
            onClick={() => {
              go({ name: 'settings', section: 'server' });
              onClose();
            }}
          >
            <span class="dot" style={{ background: dot }} />
            <span>{text}</span>
          </button>
        </div>
      </nav>
    </>
  );
}

export function TopBar({ onMenu }: { onMenu: () => void }) {
  const r = route.value;
  // On other pages the box keeps the search you were doing.
  const kept = r.name === 'search' ? (r.q ?? '') : (lastSearch.value?.q ?? '');
  const [q, setQ] = useState(kept);
  const wasSearch = useRef(r.name === 'search');
  const input = useRef<HTMLInputElement>(null);
  // Recent searches under the box: open while you type, closed once a search settles.
  const [recentOpen, setRecentOpen] = useState(false);
  const [picked, setPicked] = useState(-1);
  const recent = recentOpen ? recentFor(searches.value, q) : [];
  const settle = (v: string) => {
    rememberSearch(v);
    setRecentOpen(false);
    setPicked(-1);
  };
  useEffect(() => {
    if (r.name !== 'search' || !q.trim()) return;
    const timer = setTimeout(() => settle(q), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [q, r.name]);
  useEffect(() => {
    // Leaving the page counts as done typing.
    if (r.name !== 'search' && wasSearch.current && q) settle(q);
    wasSearch.current = r.name === 'search';
    if (kept !== q) setQ(kept);
  }, [r, kept]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const onInput = (v: string) => {
    setQ(v);
    setRecentOpen(true);
    setPicked(-1);
    if (route.value.name === 'search') replace({ name: 'search', q: v });
    else go({ name: 'search', q: v });
  };
  const pick = (v: string) => {
    onInput(v);
    settle(v);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !recentOpen) {
      setRecentOpen(true);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && recent.length) {
      e.preventDefault();
      // -1 is the box itself, between the last row and the first.
      const n = recent.length + 1;
      setPicked(((picked + 1 + (e.key === 'ArrowDown' ? 1 : n - 1)) % n) - 1);
    } else if (e.key === 'Enter') {
      if (recent[picked]) pick(recent[picked].q);
      else settle(q);
    } else if (e.key === 'Escape' && recent.length) {
      e.stopPropagation();
      setRecentOpen(false);
      setPicked(-1);
    }
  };
  const prof = activeProfile.value;
  return (
    <header class="top">
      <button class="b hv round menu-btn" aria-label="Menu" onClick={onMenu}>
        <Icon name="menu" />
      </button>
      <button class="b hv round" aria-label="Back" disabled={!canBack.value} onClick={back}>
        <Icon name="back" stroke={2.2} />
      </button>
      <button class="b hv round" aria-label="Forward" disabled={!canForward.value} onClick={forward}>
        <Icon name="fwd" stroke={2.2} />
      </button>
      <div class="search-wrap" onFocusOut={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setRecentOpen(false)}>
        <label class="searchbox">
          <Icon name="search" size={15} stroke={2.2} />
          <input
            ref={input}
            value={q}
            onInput={(e) => onInput((e.target as HTMLInputElement).value)}
            onFocus={(e) => {
              if (r.name !== 'search') {
                openSearch();
                // Typing starts a new search; the old one is there until you do.
                e.currentTarget.select();
              }
              setRecentOpen(true);
            }}
            onClick={() => setRecentOpen(true)}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={recent.length > 0}
            aria-controls="recent-searches"
            aria-activedescendant={recent[picked] ? `recent-${picked}` : undefined}
            placeholder="Songs, artists, albums, playlists"
            aria-label="Search"
          />
          {q && (
            <button class="b clear" aria-label="Clear search" onClick={() => onInput('')}>
              <Icon name="close" size={14} stroke={2.4} />
            </button>
          )}
        </label>
        {recent.length > 0 && <RecentSearches list={recent} picked={picked} onPick={pick} onClose={() => setRecentOpen(false)} />}
      </div>
      {!inDecoy.value && (
        <button class="b add-music-btn" onClick={() => (overlay.value = 'addmusic')}>
          <span aria-hidden="true">+</span> Add music
        </button>
      )}
      <div class="top-right">
        {privateSession.value && !inDecoy.value && (
          <button
            class="b private-pill"
            title={t('privacy.privatePill')}
            onClick={() => go({ name: 'settings', section: 'privacy' })}
          >
            <Icon name="eye" size={13} /> {t('privacy.private')}
          </button>
        )}
        <button class="b hv kbd-hint" onClick={() => (overlay.value = 'palette')} title="Command palette">
          <Icon name="command" size={14} />
          <span>{navigator.platform.startsWith('Mac') ? '⌘K' : 'Ctrl K'}</span>
        </button>
        <button
          class="b avatar-btn"
          aria-label="Account and profiles"
          aria-expanded={overlay.value === 'profile'}
          data-opens="profile"
          onClick={() => (overlay.value = overlay.value === 'profile' ? null : 'profile')}
        >
          {prof ? <Avatar p={prof} size={34} /> : <span class="avatar">?</span>}
        </button>
      </div>
    </header>
  );
}

/**
 * Bottom navigation for the phone layout (narrow and tall windows on any
 * platform). Everything else in the sidebar stays reachable from the menu
 * button in the top bar, so nothing is lost on a small window.
 */
const TABS: Route['name'][] = ['home', 'search', 'library', 'radio', 'podcasts'];

export function TabBar() {
  const items = NAV.filter((n) => TABS.includes(n.to.name) && !(n.outside && inDecoy.value) && (!n.when || n.when()));
  return (
    <nav class="tabbar" aria-label="Main">
      {items.map((n) => {
        const cur = isCurrent(n.to);
        return (
          <button class={`b tab${cur ? ' cur' : ''}`} aria-current={cur ? 'page' : undefined} onClick={() => openPlace(n.to)}>
            <span class="tab-ic">
              <Icon name={n.icon} size={22} stroke={cur ? 2.4 : 1.9} />
            </span>
            <span>{n.to.name === 'library' ? 'Library' : n.label()}</span>
          </button>
        );
      })}
    </nav>
  );
}
