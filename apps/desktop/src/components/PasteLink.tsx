// Paste a link: download a song or video from YouTube, SoundCloud, Bandcamp
// and the other sites yt-dlp knows, into your library. Shown in Add music.
// When downloads are off it says so, with a way to turn them on.
import { useEffect, useState } from 'preact/hooks';
import { DOWNLOADABLE, dlJobs, dlTool, jobLine, loadSiteDownloads, looksLikeLink, startSiteDownload } from '../lib/siteDownloads';
import { api, conn, go, me, overlay } from '../lib/store';
import { Icon } from './Icon';

const isAdmin = () => !!conn.value?.local || me.value?.role === 'admin';

export function PasteLink() {
  const [url, setUrl] = useState('');
  const [video, setVideo] = useState(false);
  const [busy, setBusy] = useState(false);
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
  const jobs = dlJobs.value.slice(0, 5);
  return (
    <div class="paste">
      <form
        class="paste-f"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok || !api.value || busy) return;
          setBusy(true);
          void startSiteDownload(api.value, url, video).then((started) => {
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
          Download
        </button>
      </form>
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
export function SaveButtons({ service, url }: { service: string; url: string }) {
  const tool = dlTool.value;
  if (!tool?.ready || !DOWNLOADABLE.has(service) || !isAdmin() || !api.value) return null;
  return (
    <>
      <button class="b lnk" onClick={() => void startSiteDownload(api.value!, url, false)}>
        Save song
      </button>
      {service === 'youtube' && (
        <button class="b lnk" onClick={() => void startSiteDownload(api.value!, url, true)}>
          Save video
        </button>
      )}
    </>
  );
}
