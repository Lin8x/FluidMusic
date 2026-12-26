// The picture of your year to save or share: 1080 by 1350 pixels.
import type { Rewind } from '../lib/rewind';
import { t } from '../lib/i18n';

export const CARD_W = 1080;
export const CARD_H = 1350;

const COLORS = ['#FF4B1F', '#FFCB2E', '#FF9BD2', '#8FCBFF', '#C6F62E'];

function fit(g: CanvasRenderingContext2D, s: string, max: number): string {
  if (g.measureText(s).width <= max) return s;
  let x = s;
  while (x.length > 1 && g.measureText(x + '…').width > max) x = x.slice(0, -1);
  return x.trimEnd() + '…';
}

function load(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((done) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
}

export async function drawCard(canvas: HTMLCanvasElement, r: Rewind, coverUrl: (trackId: number) => string | null, font: string): Promise<void> {
  const top = r.topSongs[0];
  const cover = await load(top?.track_id != null ? coverUrl(top.track_id) : null);
  await document.fonts?.ready;
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const g = canvas.getContext('2d');
  if (!g) return;
  const ink = '#17120E';
  const cream = '#FFF1D6';
  g.fillStyle = ink;
  g.fillRect(0, 0, CARD_W, CARD_H);

  // Tape looping round the cover and off the side.
  const cx = 742;
  const cy = 330;
  g.lineWidth = 27;
  COLORS.forEach((c, i) => {
    const R = 236 + i * 26;
    g.strokeStyle = c;
    g.beginPath();
    g.moveTo(-20, cy + R);
    g.lineTo(cx, cy + R);
    g.arc(cx, cy, R, Math.PI / 2, -Math.PI / 2, true);
    g.lineTo(CARD_W + 20, cy - R);
    g.stroke();
  });
  g.save();
  g.beginPath();
  g.arc(cx, cy, 216, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = COLORS[0];
  g.fillRect(cx - 216, cy - 216, 432, 432);
  if (cover) {
    const s = Math.min(cover.naturalWidth, cover.naturalHeight);
    g.drawImage(cover, (cover.naturalWidth - s) / 2, (cover.naturalHeight - s) / 2, s, s, cx - 216, cy - 216, 432, 432);
  } else {
    g.fillStyle = ink;
    g.font = `900 260px ${font}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText((top?.title ?? '?').charAt(0).toUpperCase(), cx, cy + 10);
  }
  g.restore();

  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillStyle = cream;
  g.font = `900 118px ${font}`;
  g.fillText(String(r.year), 64, 160);
  g.font = `700 40px ${font}`;
  g.fillText('Rewind', 68, 212);

  const list = (title: string, items: string[], x: number) => {
    g.fillStyle = COLORS[1];
    g.font = `700 34px ${font}`;
    g.fillText(title, x, 806);
    g.fillStyle = cream;
    g.font = `800 38px ${font}`;
    items.forEach((s, i) => {
      g.fillText(String(i + 1), x, 868 + i * 56);
      g.fillText(fit(g, s, 400), x + 42, 868 + i * 56);
    });
  };
  list(t('rewind.topArtists'), r.topArtists.map((a) => a.name), 64);
  list(t('rewind.topSongs'), r.topSongs.map((s) => s.title), 560);

  g.fillStyle = COLORS[1];
  g.font = `700 34px ${font}`;
  g.fillText(t('rewind.minutes'), 64, 1206);
  g.fillText(t('rewind.style'), 560, 1206);
  g.fillStyle = cream;
  g.font = `900 84px ${font}`;
  g.fillText(r.minutes.toLocaleString(), 64, 1286);
  g.font = `900 46px ${font}`;
  g.fillText(fit(g, t(`rewind.style.${r.style}`), 460), 560, 1274);
}

export const cardBlob = (canvas: HTMLCanvasElement): Promise<Blob | null> => new Promise((done) => canvas.toBlob(done, 'image/png'));
