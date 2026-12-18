import { useState } from 'preact/hooks';
import { api, artists, coverVersion } from '../lib/store';

// Deterministic gradient for items without artwork, so the grid never has holes.
function hue(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return (h >>> 0) % 360;
}

export function Cover({
  trackId,
  seed,
  size,
  radius = 6,
  round = false,
  src,
}: {
  /** Use instead of trackId for covers that aren't library tracks. */
  src?: string | null;
  trackId: number | null | undefined;
  seed: string;
  size?: number | string;
  radius?: number;
  round?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const a = api.value;
  const h = hue(seed);
  const px = (v: number | string) => (typeof v === 'number' ? `${v}px` : v);
  const style = {
    width: px(size ?? '100%'),
    height: px(size ?? 'auto'),
    aspectRatio: '1',
    borderRadius: round ? '50%' : px(radius),
    background: `linear-gradient(150deg, hsl(${h} 45% 42%), hsl(${(h + 40) % 360} 50% 22%))`,
  };
  const v = coverVersion.value;
  const url = src !== undefined ? src : a && trackId != null && trackId > 0 ? a.coverUrl(trackId) + (v ? `&v=${v}` : '') : null;
  if (!a || !url || failedUrl === url) {
    return (
      <span class="cover" style={style} aria-hidden="true">
        <span class="cover-initial">{seed.trim().charAt(0).toUpperCase()}</span>
      </span>
    );
  }
  return (
    <img
      class="cover"
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      style={style}
      onError={() => setFailedUrl(url)}
    />
  );
}

import type { Track } from '../lib/api';

/** Cover for any track, including songs suggested by discovery. */
export function TrackCover({ t, size, radius = 4 }: { t: Track; size?: number | string; radius?: number }) {
  if (t.external || t.radio || t.podcast) {
    const seed = t.podcast ? t.podcast.show : (t.title ?? '?');
    return <Cover src={api.value?.coverFor(t) ?? null} trackId={null} seed={seed} size={size} radius={radius} />;
  }
  return <Cover trackId={t.id} seed={t.album ?? t.title ?? '?'} size={size} radius={radius} />;
}

/**
 * An artist's picture: the one saved for them (Edit artist), otherwise the
 * cover of one of their songs (`trackId`).
 */
export function ArtistCover({ id, name, trackId, size, radius }: { id: number; name: string; trackId: number | null | undefined; size?: number | string; radius?: number }) {
  const own = artists.value.find((a) => a.id === id)?.has_picture;
  if (own && api.value) {
    return <Cover src={api.value.artistPictureUrl(id, coverVersion.value)} trackId={null} seed={name} size={size} radius={radius} round />;
  }
  return <Cover trackId={trackId} seed={name} size={size} radius={radius} round />;
}
