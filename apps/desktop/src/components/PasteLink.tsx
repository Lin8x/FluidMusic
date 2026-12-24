// Paste a link: download a song or video from YouTube, SoundCloud, Bandcamp
// and the other sites yt-dlp knows, into your library. Shown in Add music.
// When downloads are off it says so, with a way to turn them on.
import { useEffect, useState } from 'preact/hooks';
import { DOWNLOADABLE, dlJobs, dlTool, jobFor, jobLine, loadSiteDownloads, looksLikeLink, looksLikePlaylist, startPlaylistDownload, startSiteDownload } from '../lib/siteDownloads';
import { api, conn, go, me, overlay } from '../lib/store';
import { Icon } from './Icon';

export const isAdmin = () => !!conn.value?.local || me.value?.role === 'admin';

export function PasteLink() {
  const [url, setUrl] = useState('');
  const [video, setVideo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [whole, setWhole] = useState(true);
  useEffect(() => {
    void loadSiteDownloads(api.value);
  }, [api.value]);
  const tool = dlTool.value;
  // An older server, or no server: nothing to offer.
  if (!tool || !tool.supported || !isAdmin()) return null;
  if (!tool.ready)
    return (
      <div class="paste-off">
        <Icon name="link" size={18} />
        <span>
          Download songs and videos from YouTube, SoundCloud and about 1,800 other sites by pasting a link. {tool.on ? 'yt-dlp isn’t ready yet.' : 'It’s off.'}
        </span>
        <button
          class="b btn sm"
          onClick={() => {
            overlay.value = null;
            go({ name: 'settings', section: 'services' });
          }}
        >
          Set it up
        </button>
      </div>
    );
  const ok = looksLikeLink(url);
  const list = ok && looksLikePlaylist(url);
  const jobs = dlJobs.value.slice(0, 5);
  return (
    <div class="paste">
      <form
        class="paste-f"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok || !api.value || busy) return;
          setBusy(true);
          const go = list && whole ? startPlaylistDownload : startSiteDownload;
          void go(api.value, url, video).then((started) => {
            setBusy(false);
            if (started) setUrl('');
          });
        }}
      >
        <Icon name="link" size={18} />
        <input
          value={url}
          onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
          placeholder="Paste a link from YouTube, SoundCloud, Bandcamp…"
          aria-label="Link to download"
          inputMode="url"
        />
        <div class="seg" role="group" aria-label="Save as">
          <button type="button" class={`b seg-i${video ? "" : " on"}`} aria-pressed={!video} onClick={() => setVideo(false)}>
            Song
          </button>
          <button type="button" class={`b seg-i${video ? " on" : ""}`} aria-pressed={video} onClick={() => setVideo(true)}>
            Video
          </button>
        </div>
        <button class="b btn primary sm" disabled={!ok || busy}>
          {busy && list && whole ? 'Reading the playlist…' : list && whole ? 'Download playlist' : 'Download'}
        </button>
      </form>
      {list && (
        <label class="paste-whole">
          <input type="checkbox" checked={whole} onChange={() => setWhole(!whole)} /> This is a playlist: download every song in it (songs you already
          have are skipped)
        </label>
      )}
      <p class="set-s">
        Only download what you have the right to keep. {video && !tool.ffmpeg ? 'Videos save at up to 360p, because this server has no ffmpeg.' : ''}
      </p>
      {jobs.length > 0 && <DownloadList />}
    </div>
  );
}

export function DownloadList() {
  return (
    <ul class="dl-jobs" aria-label="Downloads">
      {dlJobs.value.slice(0, 5).map((j) => (
        <li class={`dl-job ${j.state}`}>
          <Icon name={j.video ? 'video' : 'download'} size={16} />
          <span class="tt">
            <span class="tn">{j.title ?? j.url}</span>
            <span class="ta">{jobLine(j)}</span>
          </span>
          {j.state === 'running' && (
            <span class="dl-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(4, j.progress)}%` }} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Save song / Save video for a search result from a site yt-dlp can read. */
/** Whether songs from this service can be saved: downloads are ready, and you manage this library. */
export const canSave = (service: string) => !!dlTool.value?.ready && DOWNLOADABLE.has(service) && isAdmin() && !!api.value;

/** Why saving from a site isn't possible right now, when it's only because the downloader is off. */
export function saveOffReason(service: string): string | null {
  const tool = dlTool.value;
  if (!DOWNLOADABLE.has(service) || !tool?.supported || tool.ready || !isAdmin()) return null;
  return 'Turn on the YouTube downloader in Settings › Services to save songs and videos';
}

export function SaveButtons({ service, url }: { service: string; url: string }) {
  const off = saveOffReason(service);
  if (off)
    return (
      <>
        <button class="b lnk" disabled title={off} aria-disabled="true">
          Save song
        </button>
        {service === 'youtube' && (
          <button class="b lnk" disabled title={off} aria-disabled="true">
            Save video
          </button>
        )}
        <button class="b lnk" title={off} onClick={() => go({ name: 'settings', section: 'services' })}>
          Turn on downloads
        </button>
      </>
    );
  if (!canSave(service)) return null;
  return (
    <>
      <SaveSong url={url} />
      {service === 'youtube' && (
        <button class="b lnk" onClick={() => void startSiteDownload(api.value!, url, true)}>
          Save video
        </button>
      )}
    </>
  );
}

/** Save song, then how it's going: Saving 40%, Saved, or already yours. */
export function SaveSong({ url }: { url: string }) {
  const j = jobFor(url);
  if (j && !j.video && j.state !== 'failed') {
    const text = j.state === 'done' ? (j.duplicate ? 'Already in your library' : 'Saved') : j.state === 'running' && j.progress > 0 ? `Saving ${Math.round(j.progress)}%` : 'Saving…';
    return (
      <span class="b lnk saving" aria-live="polite">
        {text}
      </span>
    );
  }
  return (
    <button class="b lnk" onClick={() => void startSiteDownload(api.value!, url, false)}>
      {j?.state === 'failed' ? 'Try again' : 'Save song'}
    </button>
  );
}

/** A round Save button for a card on Home: a download arrow, then how the save is going. */
export function SaveIcon({ service, url, title }: { service: string; url: string; title: string }) {
  const tool = dlTool.value;
  if (!tool?.ready || !DOWNLOADABLE.has(service) || !isAdmin() || !api.value) return null;
  const j = jobFor(url);
  const live = j && !j.video && j.state !== 'failed';
  const done = live && j.state === 'done';
  const pct = live && j.state === 'running' ? Math.round(j.progress) : 0;
  return (
    <button
      class={`b card-save${live ? ' on' : ''}${done ? ' done' : ''}`}
      style={{ '--pct': `${pct}%` }}
      disabled={!!live}
      aria-label={done ? `${title} is saved` : live ? `Saving ${title}` : `Save ${title} to your library`}
      title={done ? 'Saved to your library' : live ? (pct ? `Saving ${pct}%` : 'Saving…') : 'Save to your library'}
      onClick={(e) => {
        e.stopPropagation();
        void startSiteDownload(api.value!, url, false);
      }}
    >
      <Icon name={done ? 'check' : 'download'} size={15} />
    </button>
  );
}

/** Download song and Download video, for a song from YouTube in a song's menu. Shown turned off, with a pointer to Settings, while the downloader is off. */
export function YoutubeSaveItems({ page, act }: { page: string; act: (f: () => void) => () => void }) {
  const off = saveOffReason('youtube');
  const can = canSave('youtube');
  if (!off && !can) return null;
  const save = (video: boolean) => act(() => void startSiteDownload(api.value!, page, video));
  return (
    <>
      <div class="menu-sep" role="separator" />
      <button role="menuitem" class="b hv menu-i" disabled={!!off} title={off ?? undefined} onClick={save(false)}>
        Download song
      </button>
      <button role="menuitem" class="b hv menu-i" disabled={!!off} title={off ?? undefined} onClick={save(true)}>
        Download video
      </button>
      {off && (
        <button role="menuitem" class="b hv menu-i menu-hint" onClick={act(() => go({ name: 'settings', section: 'services' }))}>
          Turn on the YouTube downloader in Settings
        </button>
      )}
    </>
  );
}
