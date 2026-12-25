// Your Library › Hidden: every file kept out of your music, grouped by why,
// each with Put back and Delete, and the deleted songs kept from coming back. Files you said aren't songs (per profile) and files
// hidden on the server (admin) used to live in two Settings pages.
import { ArtistNames, TrackArtists } from '../components/ArtistLink';
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { TrackCover } from '../components/Cover';
import { fmtTime, plural, trackTitle } from '../lib/format';
import { playTracks } from '../lib/player';
import { allowAgain, askDeleteFile, askDeleteSong } from '../lib/deleteSong';
import { KIND_GROUPS, blockedSongs, canHideFiles, hiddenCount, hiddenFiles, loadHidden, notSongs, putBackFile, putBackSong } from '../lib/hidden';
import { back, canBack, go } from '../lib/store';
import type { FileKind } from '../lib/fileKinds';

type Group = Exclude<FileKind, 'song'> | 'hidden' | 'blocked';

export function HiddenPage() {
  const [only, setOnly] = useState<Group | null>(null);
  useEffect(() => {
    void loadHidden();
  }, []);
  const songs = notSongs.value;
  const files = hiddenFiles.value ?? [];
  const blocked = blockedSongs.value;
  const groups: { id: Group; title: string; n: number }[] = [
    ...KIND_GROUPS.map(([k, title]) => ({ id: k as Group, title, n: songs.filter((x) => x.kind === k).length })),
    { id: 'hidden' as Group, title: 'Just hidden', n: files.length },
    { id: 'blocked' as Group, title: 'Deleted, kept from coming back', n: blocked.length },
  ].filter((g) => g.n > 0);
  const shown = groups.filter((g) => !only || g.id === only);
  const total = hiddenCount.value;
  return (
    <div class="page hidden-page">
      <div class="page-h">
        <h1>Hidden</h1>
        <button class="b btn sm" onClick={() => (canBack.value ? back() : go({ name: 'library' }))}>
          <Icon name="back" size={14} stroke={2.4} /> Your Library
        </button>
      </div>
      <p class="muted hid-lead">
        Files kept out of Home, mixes and your music. They stay on disk until you delete them. Put one back to make it a song again.
      </p>
      {total === 0 && hiddenFiles.value !== null && (
        <p class="empty-s">
          Nothing is hidden. To hide a voice memo, a podcast episode or a sound, open a song’s menu and choose Move out of music or Hide from library.
        </p>
      )}
      {groups.length > 1 && (
        <div class="chips" role="group" aria-label="Show">
          <button class={`b chip-b${!only ? ' on' : ''}`} aria-pressed={!only} onClick={() => setOnly(null)}>
            All {total}
          </button>
          {groups.map((g) => (
            <button class={`b chip-b${only === g.id ? ' on' : ''}`} aria-pressed={only === g.id} onClick={() => setOnly(only === g.id ? null : g.id)}>
              {g.title} {g.n}
            </button>
          ))}
        </div>
      )}
      {shown.map((g) => (
        <section>
          <div class="sec-h">
            <h2>{g.title}</h2>
            <span class="sec-s">{plural(g.n, g.id === 'blocked' ? 'song' : 'file')}</span>
          </div>
          <ul class="hid-list">
            {g.id === 'blocked' &&
              blocked.map((b) => (
                <li class="hid-row">
                  <span class="hid-ic" aria-hidden="true">
                    <Icon name="close" size={16} />
                  </span>
                  <span class="tt">
                    <span class="tn">{b.title || b.name}</span>
                    <span class="ta">{b.artist ? <ArtistNames name={b.artist} /> : b.name}</span>
                  </span>
                  <button class="b btn sm" onClick={() => void allowAgain(b)}>
                    Allow again
                  </button>
                </li>
              ))}
            {g.id === 'hidden'
              ? files.map((f) => (
                  <li class="hid-row">
                    <span class="hid-ic" aria-hidden="true">
                      <Icon name="eye" size={16} />
                    </span>
                    <span class="tt">
                      <span class="tn">{f.title || f.name}</span>
                      <span class="ta">
                        <ArtistNames name={f.artist} rest={[f.exists ? f.name : 'File not found']} />
                      </span>
                    </span>
                    <button class="b btn sm danger" aria-label={`Delete ${f.title || f.name}`} onClick={() => askDeleteFile(f)}>
                      Delete…
                    </button>
                    <button class="b btn sm" onClick={() => void putBackFile(f)}>
                      Put back
                    </button>
                  </li>
                ))
              : songs
                  .filter((x) => x.kind === g.id)
                  .map(({ t }) => (
                    <li class="hid-row">
                      <button class="b hid-play" aria-label={`Play ${trackTitle(t)}`} onClick={() => playTracks([t])}>
                        <TrackCover t={t} size={40} />
                      </button>
                      <span class="tt">
                        <span class="tn">{trackTitle(t)}</span>
                        <span class="ta">
                          <TrackArtists t={t} /> · {fmtTime(t.duration_ms / 1000)}
                        </span>
                      </span>
                      {canHideFiles.value && (
                        <button class="b btn sm danger" aria-label={`Delete ${trackTitle(t)}`} onClick={() => askDeleteSong(t)}>
                          Delete…
                        </button>
                      )}
                      <button class="b btn sm" onClick={() => putBackSong(t)}>
                        Put back
                      </button>
                    </li>
                  ))}
          </ul>
        </section>
      ))}
      {!canHideFiles.value && files.length === 0 && total > 0 && (
        <p class="fine muted">Files hidden on the server are listed for its admin only.</p>
      )}
    </div>
  );
}
