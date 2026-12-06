import { useState } from 'preact/hooks';
import { api } from '../lib/store';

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
}: {
  trackId: number | null | undefined;
  seed: string;
  size?: number | string;
  radius?: number;
  round?: boolean;
}) {
  const [failed, setFailed] = useState(false);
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
  if (!a || trackId == null || failed) {
    return (
      <span class="cover" style={style} aria-hidden="true">
        <span class="cover-initial">{seed.trim().charAt(0).toUpperCase()}</span>
      </span>
    );
  }
  return (
    <img
      class="cover"
      src={a.coverUrl(trackId)}
      alt=""
      loading="lazy"
      decoding="async"
      style={style}
      onError={() => setFailed(true)}
    />
  );
}
