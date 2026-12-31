// Songs on their way into the library (yt-dlp downloads), above the songs in
// Your Library: a bar for each one, and a menu to stop it or try it again.
import { useEffect, useState } from 'preact/hooks';
import type { DownloadJob } from '../lib/api';
import { plural } from '../lib/format';
import { inDecoy } from '../lib/profiles';
import { dlJobs, jobLine, loadSiteDownloads, pendingJobs, removeSiteDownload, removeSiteDownloads, retrySiteDownload } from '../lib/siteDownloads';
import { api } from '../lib/store';
import { FloatMenu } from './FloatMenu';
import { Icon } from './Icon';
import { isAdmin } from './PasteLink';

/** How many show before "Show all": a long playlist shouldn't push your songs away. */
const FIRST = 4;

export function LibDownloads() {
  const [open, setOpen] = useState(false);
  const may = isAdmin() && !inDecoy.value;
  useEffect(() => {
    if (may) void loadSiteDownloads(api.value);
  }, [api.value, may]);
  // Decoy mode never shows what's really being downloaded.
  const jobs = may ? pendingJobs(dlJobs.value) : [];
  if (!jobs.length) return null;
  const live = jobs.filter((j) => j.state !== 'failed').length;
  return (
    <section class="lib-dl">
      <div class="sec-h">
        <h2>{live ? 'Downloading' : 'Didn’t download'}</h2>
        {live > 0 && <span class="sec-s">{plural(live, 'song')} to go</span>}
        {jobs.length > FIRST && (
          <button class="b lnk see" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Show fewer' : `Show all ${jobs.length}`}
          </button>
        )}
        {jobs.length > 1 && (
          <button class="b lnk" onClick={() => api.value && void removeSiteDownloads(api.value, !live)}>
            {live ? 'Stop all' : 'Clear all'}
          </button>
        )}
      </div>
      <ul class="dl-jobs" aria-label="Downloads">
        {(open ? jobs : jobs.slice(0, FIRST)).map((j) => (
          <JobRow j={j} key={j.id} />
        ))}
      </ul>
    </section>
  );
}

function JobRow({ j }: { j: DownloadJob }) {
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
      <button
        class="b hv round sm dl-more"
        aria-label={`More for ${name}`}
        aria-haspopup="menu"
        aria-expanded={!!from}
        onClick={(e) => setFrom(from ? null : e.currentTarget)}
      >
        <Icon name="more" size={18} stroke={3} />
      </button>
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
