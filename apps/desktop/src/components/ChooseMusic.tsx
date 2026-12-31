// After an import file is read: one button brings everything. Whoever wants
// less can choose playlists and songs, a period, an order and a maximum.
import { useMemo, useState } from 'preact/hooks';
import type { ImportResult } from '../lib/api';
import { MOST, ORDERS, PERIODS, SIZES, choose, chosenAll, countOf, everything, flip, listsOf, searchItems, sizeOf, yearsOf, type Choice, type List } from '../lib/choose';
import { plural } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { useRows } from './Lists';

const fmtSize = (bytes: number) => (bytes >= 1e9 ? `${+(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

export function ChooseMusic({ r, onBring }: { r: ImportResult; onBring: (r: ImportResult) => void }) {
  const [c, setC] = useState<Choice>(() => everything(r));
  const [choosing, setChoosing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const lists = useMemo(() => listsOf(r, t('bring.likes')), [r]);
  const years = useMemo(() => yearsOf(r), [r]);
  const picked = useMemo(() => choose(r, c), [r, c]);
  const each = useMemo(() => chosenAll(lists, c), [lists, c]);
  const size = fmtSize(each.reduce((n, l) => n + sizeOf(l), 0));
  const change = (x: Partial<Choice>) => setC({ ...c, ...x });
  const set = (keys: string[], on: boolean) => change({ off: flip(c.off, keys, on) });
  const total = `${plural(lists.length, 'playlist')}, ${plural(countOf(r), 'song')}`;
  const n = countOf(picked);
  const go = (
    <button class="b btn primary big" disabled={!n} onClick={() => onBring(picked)}>
      {!n ? t('choose.none') : choosing ? t('choose.some', { n: plural(n, 'song') }) : t('choose.all')}
    </button>
  );
  const one = lists.find((l) => l.key === open);
  if (one)
    return (
      <>
        <Songs l={one} c={c} set={set} />
        <div class="choose-go">
          <button class="b btn primary big" onClick={() => setOpen(null)}>
            {t('choose.done')}
          </button>
        </div>
      </>
    );
  if (!choosing)
    return (
      <>
        <h2>{t('choose.ready')}</h2>
        <p class="muted">
          {total}. {t('choose.about', { size })}
        </p>
        {go}
        <button class="b lnk" onClick={() => setChoosing(true)}>
          {t('choose.open')}
        </button>
      </>
    );
  const pick = <T extends string | number>(label: string, value: T, all: readonly T[], name: (v: T) => string, onChange: (v: T) => void) => (
    <label class="choose-row">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(all.find((v) => `${v}` === e.currentTarget.value) ?? all[0])}>
        {all.map((v) => (
          <option value={v} selected={v === value}>
            {name(v)}
          </option>
        ))}
      </select>
    </label>
  );
  const everyYear = years ? Array.from({ length: years[1] - years[0] + 1 }, (_, i) => years[1] - i) : [];
  const allOn = lists.every((l) => !c.off.has(l.key));
  return (
    <>
      <h2>{t('choose.open')}</h2>
      <p class="muted">{total}</p>
      {years && (
        <>
          {pick(t('choose.period'), c.period, PERIODS, (v) => t(`choose.${v}`), (period) => change({ period }))}
          {c.period === 'between' && (
            <>
              {pick(t('choose.from'), c.from, everyYear, String, (from) => change({ from }))}
              {pick(t('choose.to'), c.to, everyYear, String, (to) => change({ to }))}
            </>
          )}
          {pick(t('choose.order'), c.order, ORDERS, (v) => t(`choose.${v}`), (order) => change({ order }))}
        </>
      )}
      {pick(t('choose.most'), c.most, MOST, (v) => (v ? t('choose.upTo', { n: v.toLocaleString() }) : t('choose.noMost')), (most) => change({ most }))}
      {pick(t('choose.size'), c.size, SIZES, (v) => (v ? fmtSize(v * 1e6) : t('choose.noSize')), (size) => change({ size }))}
      <p class="muted">{t('choose.about', { size })}</p>
      <div class="choose-h">
        <h3>{t('choose.lists')}</h3>
        {lists.length > 1 && (
          <button class="b lnk" onClick={() => set(lists.map((l) => l.key), !allOn)}>
            {t(allOn ? 'choose.pickNone' : 'choose.pickAll')}
          </button>
        )}
      </div>
      {lists.map((l, i) => {
        const on = !c.off.has(l.key);
        const some = each[i].length;
        return (
          <div class="choose-item">
            <label>
              <input type="checkbox" checked={on} onChange={() => set([l.key], !on)} />
              <span class="tt">
                <span class="tn">{l.name}</span>
                <span class="ta">{some === l.items.length ? plural(some, 'song') : `${some.toLocaleString()} of ${plural(l.items.length, 'song')}`}</span>
              </span>
            </label>
            {on && (
              <button class="b btn sm" onClick={() => setOpen(l.key)} aria-label={`${t('choose.songs')}: ${l.name}`}>
                {t('choose.songs')}
              </button>
            )}
          </div>
        );
      })}
      <div class="choose-go">{go}</div>
    </>
  );
}

/** One playlist's songs, with a box on each. */
function Songs({ l, c, set }: { l: List; c: Choice; set: (keys: string[], on: boolean) => void }) {
  const [words, setWords] = useState('');
  const shown = useMemo(() => searchItems(l.items, words), [l, words]);
  const { rows, end } = useRows(shown.length);
  const key = (i: number) => `${l.key}:${i}`;
  const allOn = shown.every((i) => !c.off.has(key(i)));
  return (
    <>
      <h2>{l.name}</h2>
      <p class="muted">{t('choose.songsSub')}</p>
      <div class="as-bar">
        <label class="as-find">
          <Icon name="search" size={14} />
          <input type="search" placeholder={t('bring.missingFind')} aria-label={t('bring.missingFind')} value={words} onInput={(e) => setWords(e.currentTarget.value)} />
        </label>
        {shown.length > 0 && (
          <button class="b lnk" onClick={() => set(shown.map(key), !allOn)}>
            {t(allOn ? 'choose.pickNone' : 'choose.pickAll')}
          </button>
        )}
      </div>
      {!shown.length && <p class="muted">No songs match.</p>}
      {shown.slice(0, rows).map((i) => {
        const s = l.items[i];
        const on = !c.off.has(key(i));
        return (
          <div class="choose-item" key={i}>
            <label>
              <input type="checkbox" checked={on} onChange={() => set([key(i)], !on)} />
              <span class="tt">
                <span class="tn">{s.title || t('bring.noTitle')}</span>
                <span class="ta">{[s.artist, s.added && new Date(`${s.added}T12:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })].filter(Boolean).join(' · ')}</span>
              </span>
            </label>
          </div>
        );
      })}
      {end && <div ref={end} aria-hidden="true" />}
    </>
  );
}
