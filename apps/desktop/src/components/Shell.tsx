import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon, Logo, type IconName } from './Icon';
import {
  back,
  canBack,
  canForward,
  conn,
  forward,
  go,
  health,
  me,
  overlay,
  replace,
  route,
  serverStatus,
  type Route,
} from '../lib/store';

const NAV: { label: string; icon: IconName; to: Route }[] = [
  { label: 'Home', icon: 'home', to: { name: 'home' } },
  { label: 'Search', icon: 'search', to: { name: 'search' } },
  { label: 'Albums', icon: 'album', to: { name: 'albums' } },
  { label: 'Artists', icon: 'artist', to: { name: 'artists' } },
  { label: 'Songs', icon: 'songs', to: { name: 'songs' } },
  { label: 'Settings', icon: 'settings', to: { name: 'settings' } },
];

function isCurrent(to: Route): boolean {
  const r = route.value.name;
  if (to.name === 'albums') return r === 'albums' || r === 'album';
  if (to.name === 'artists') return r === 'artists' || r === 'artist';
  return r === to.name;
}

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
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
        {NAV.map((n) => {
          const cur = isCurrent(n.to);
          return (
            <button
              class={`b hv nav${cur ? ' cur' : ''}`}
              aria-current={cur ? 'page' : undefined}
              onClick={() => {
                go(n.to);
                onClose();
              }}
            >
              <Icon name={n.icon} />
              <span>{n.label}</span>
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
  const [q, setQ] = useState(r.name === 'search' ? (r.q ?? '') : '');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (r.name !== 'search') setQ('');
    else if (r.q !== undefined && r.q !== q) setQ(r.q);
  }, [r]);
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
    if (route.value.name === 'search') replace({ name: 'search', q: v });
    else go({ name: 'search', q: v });
  };
  const initial = (me.value?.name ?? '?').charAt(0).toUpperCase();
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
      <label class="searchbox">
        <Icon name="search" size={15} stroke={2.2} />
        <input
          ref={input}
          value={q}
          onInput={(e) => onInput((e.target as HTMLInputElement).value)}
          onFocus={() => r.name !== 'search' && go({ name: 'search', q })}
          placeholder="Songs, artists, albums"
          aria-label="Search"
        />
        {q && (
          <button class="b clear" aria-label="Clear search" onClick={() => onInput('')}>
            <Icon name="close" size={14} stroke={2.4} />
          </button>
        )}
      </label>
      <div class="top-right">
        <button class="b hv kbd-hint" onClick={() => (overlay.value = 'palette')} title="Command palette">
          <Icon name="command" size={14} />
          <span>{navigator.platform.startsWith('Mac') ? '⌘K' : 'Ctrl K'}</span>
        </button>
        <button
          class="b avatar"
          aria-label="Account and server"
          aria-expanded={overlay.value === 'profile'}
          onClick={() => (overlay.value = overlay.value === 'profile' ? null : 'profile')}
        >
          {initial}
        </button>
      </div>
    </header>
  );
}
