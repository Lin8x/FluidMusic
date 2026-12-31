// After an import file is read: one button brings everything. Whoever wants
// less can choose playlists and songs, a period, an order and a maximum.
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ImportResult } from '../lib/api';
import { MOST, ORDERS, PERIODS, SIZES, choose, chosenAll, countOf, everything, flip, listsOf, searchItems, sizeOf, yearsOf, type Choice, type List } from '../lib/choose';
import { plural } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { useRows } from './Lists';

const fmtSize = (bytes: number) => (bytes >= 1e9 ? `${+(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

const page = () => document.querySelector('.content');

/** What stays at the top while you scroll: Back, and what's next to it. */
const Top = ({ onBack, children }: { onBack: () => void; children?: ComponentChildren }) => (
  <div class="choose-top">
    <button class="b lnk" onClick={onBack}>
      <Icon name="back" size={15} /> {t('bring.back')}
    </button>
    {children}
  </div>
);

export function ChooseMusic({ r, onBring, onBack }: { r: ImportResult; onBring: (r: ImportResult) => void; onBack: () => void }) {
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
  // Each part starts at its top, and the playlists come back where you left them.
  const left = useRef(0);
  useLayoutEffect(() => {
    if (page()) page()!.scrollTop = open === null && choosing ? left.current : 0;
  }, [open, choosing]);
  const openList = (key: string) => {
    left.current = page()?.scrollTop ?? 0;
    setOpen(key);
  };
  if (one)
    return (
      <>
        <Songs l={one} c={c} set={set} onBack={() => setOpen(null)} />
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
        <Top onBack={onBack} />
        <h1>{t('choose.ready')}</h1>
        <p class="muted">
          {total}. {t('choose.about', { size })}
        </p>
        {go}
        <button
          class="b lnk"
          onClick={() => {
            left.current = 0;
            setChoosing(true);
          }}
        >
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
      <Top onBack={() => setChoosing(false)} />
      <h1>{t('choose.open')}</h1>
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
              <button class="b btn sm" onClick={() => openList(l.key)} aria-label={`${t('choose.songs')}: ${l.name}`}>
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
function Songs({ l, c, set, onBack }: { l: List; c: Choice; set: (keys: string[], on: boolean) => void; onBack: () => void }) {
  const [words, setWords] = useState('');
  const shown = useMemo(() => searchItems(l.items, words), [l, words]);
  const { rows, end } = useRows(shown.length);
  const key = (i: number) => `${l.key}:${i}`;
  const allOn = shown.every((i) => !c.off.has(key(i)));
  return (
    <>
      <Top onBack={onBack}>
        <h1>{l.name}</h1>
        {shown.length > 0 && (
          <button class="b lnk" onClick={() => set(shown.map(key), !allOn)}>
            {t(allOn ? 'choose.pickNone' : 'choose.pickAll')}
          </button>
        )}
        <label class="as-find">
          <Icon name="search" size={14} />
          <input type="search" placeholder={t('bring.missingFind')} aria-label={t('bring.missingFind')} value={words}
            onInput={(e) => {
              setWords(e.currentTarget.value);
              if (page()) page()!.scrollTop = 0;
            }}
          />
        </label>
      </Top>
      <p class="muted">{t('choose.songsSub')}</p>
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
