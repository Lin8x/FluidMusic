// Songs on their way into the library (yt-dlp downloads), above the songs in
// Your Library: a bar for each one, and a menu to stop it or try it again.
import { useEffect, useState } from 'preact/hooks';
import type { DownloadJob } from '../lib/api';
import { plural } from '../lib/format';
import { inDecoy } from '../lib/profiles';
import { dlJobs, dlPaused, jobLine, loadSiteDownloads, pauseDownloads, pendingJobs, removeSiteDownload, removeSiteDownloads, retryAllDownloads, retrySiteDownload } from '../lib/siteDownloads';
import { t } from '../lib/i18n';
import { fold } from '../lib/searchFilters';
import { api, go } from '../lib/store';
import { FloatMenu } from './FloatMenu';
import { Icon } from './Icon';
import { useRows } from './Lists';
import { isAdmin } from './PasteLink';

/** How many show in Your Library: a long playlist shouldn't push your songs away. */
const FIRST = 4;

/** What's on its way, or nothing for who can't see it. Decoy mode never shows it. */
function useJobs(): DownloadJob[] {
  const may = isAdmin() && !inDecoy.value;
  useEffect(() => {
    if (may) void loadSiteDownloads(api.value);
  }, [api.value, may]);
  return may ? pendingJobs(dlJobs.value) : [];
}

export function LibDownloads() {
  const jobs = useJobs();
  if (!jobs.length) return null;
  const live = jobs.filter((j) => j.state !== 'failed').length;
  return (
    <section class="lib-dl">
      <div class="sec-h">
        <h2>{live ? (dlPaused.value ? 'Stopped' : 'Downloading') : 'Didn’t download'}</h2>
        {live > 0 && <span class="sec-s">{plural(live, 'song')} to go</span>}
        <button class="b lnk see" onClick={() => go({ name: 'downloads' })}>
          See all {jobs.length > FIRST ? jobs.length.toLocaleString() : ''}
        </button>
      </div>
      <Actions live={live} failed={jobs.length - live} />
      <ul class="dl-jobs" aria-label="Downloads">
        {jobs.slice(0, FIRST).map((j) => (
          <JobRow j={j} key={j.id} />
        ))}
      </ul>
    </section>
  );
}

/** Stop or Continue, Try again and Remove all. */
function Actions({ live, failed }: { live: number; failed: number }) {
  const stopped = dlPaused.value;
  const a = api.value!;
  return (
    <div class="row-btns dl-act">
      {live > 0 && stopped !== null && (
        <button class={`b btn${stopped ? ' primary' : ''}`} onClick={() => void pauseDownloads(a, !stopped)}>
          {stopped ? 'Continue' : 'Stop'}
        </button>
      )}
      {failed > 0 && stopped !== null && (
        <button class="b btn" onClick={() => void retryAllDownloads(a)}>
          Try {failed === 1 ? 'the failed one' : `the ${failed.toLocaleString()} failed ones`} again
        </button>
      )}
      <button class="b lnk bad" onClick={() => void removeSiteDownloads(a, !live)}>
        {/* An older server can only take them off the list. */}
        {!live ? 'Remove all' : stopped === null ? 'Stop all' : t('bring.cancelRest')}
      </button>
    </div>
  );
}

/** Every download still to come, in order, and the ones that didn't work. Any of them can be taken out. */
export function DownloadsPage() {
  const all = useJobs();
  const [words, setWords] = useState('');
  const want = fold(words).split(/\s+/).filter(Boolean);
  const jobs = want.length ? all.filter((j) => want.every((w) => fold(`${j.title ?? j.url} ${j.wanted?.artist ?? ''}`).includes(w))) : all;
  const failed = jobs.filter((j) => j.state === 'failed');
  const live = jobs.filter((j) => j.state !== 'failed');
  const { rows, end } = useRows(live.length);
  const bad = useRows(failed.length);
  const count = all.filter((j) => j.state !== 'failed').length;
  return (
    <div class="page lib-dl">
      <h1>Downloads</h1>
      {!all.length ? (
        <p class="muted">Nothing is downloading. Songs you download wait here, and end up in Your Library.</p>
      ) : (
        <>
          <p class="muted" aria-live="polite">
            {count ? `${dlPaused.value ? 'Stopped' : 'Downloading'}: ${plural(count, 'song')} to go.` : 'Nothing is downloading.'}
          </p>
          <Actions live={count} failed={all.length - count} />
          <div class="as-bar">
            <label class="as-find">
              <Icon name="search" size={14} />
              <input type="search" placeholder={t('bring.missingFind')} aria-label={t('bring.missingFind')} value={words} onInput={(e) => setWords(e.currentTarget.value)} />
            </label>
          </div>
          {!jobs.length && <p class="muted">No songs match.</p>}
          {live.length > 0 && (
            <>
              <h2>Up next</h2>
              <ul class="dl-jobs" aria-label="Up next">
                {live.slice(0, rows).map((j) => (
                  <JobRow j={j} key={j.id} out />
                ))}
              </ul>
              {end && <div ref={end} aria-hidden="true" />}
            </>
          )}
          {failed.length > 0 && (
            <>
              <h2>Didn’t download</h2>
              <ul class="dl-jobs" aria-label="Didn’t download">
                {failed.slice(0, bad.rows).map((j) => (
                  <JobRow j={j} key={j.id} out />
                ))}
              </ul>
              {bad.end && <div ref={bad.end} aria-hidden="true" />}
            </>
          )}
        </>
      )}
    </div>
  );
}

/** One download. `out` shows its buttons instead of a menu. */
function JobRow({ j, out }: { j: DownloadJob; out?: boolean }) {
  const [from, setFrom] = useState<HTMLElement | null>(null);
  const name = j.title ?? j.url;
  const live = j.state !== 'failed';
  const act = (f: (a: NonNullable<typeof api.value>) => Promise<void>) => () => {
    setFrom(null);
    if (api.value) void f(api.value);
  };
  return (
    <li class={`dl-job ${j.state}`}>
      <Icon name={j.video ? 'video' : 'download'} size={16} />
      <span class="tt">
        <span class="tn">{name}</span>
        <span class="ta">{jobLine(j)}</span>
        {live && (
          <span class="dl-track" role="progressbar" aria-label={`Downloading ${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(j.progress)}>
            <span style={{ width: `${j.state === 'running' ? Math.max(2, j.progress) : 0}%` }} />
          </span>
        )}
      </span>
      {out && !live && (
        <button class="b btn sm" onClick={act((a) => retrySiteDownload(a, j))} aria-label={`Try ${name} again`}>
          Try again
        </button>
      )}
      {out ? (
        <button class="b hv miss-x" aria-label={live ? `Don’t download ${name}` : `Remove ${name}`} onClick={act((a) => removeSiteDownload(a, j))}>
          <Icon name="close" size={14} />
        </button>
      ) : (
        <button
          class="b hv round sm dl-more"
          aria-label={`More for ${name}`}
          aria-haspopup="menu"
          aria-expanded={!!from}
          onClick={(e) => setFrom(from ? null : e.currentTarget)}
        >
          <Icon name="more" size={18} stroke={3} />
        </button>
      )}
      {from && (
        <FloatMenu from={from} onClose={() => setFrom(null)} head={<span class="tn">{name}</span>}>
          {!live && (
            <button role="menuitem" class="b hv menu-i" onClick={act((a) => retrySiteDownload(a, j))}>
              Try again
            </button>
          )}
          <button role="menuitem" class="b hv menu-i bad" onClick={act((a) => removeSiteDownload(a, j))}>
            {live ? 'Stop and remove' : 'Remove'}
          </button>
        </FloatMenu>
      )}
    </li>
  );
}
