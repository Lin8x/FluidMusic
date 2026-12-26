// Your Library › Hidden: every file kept out of your music, grouped by why,
// each with Put back and Delete, the songs deleted in the last 30 days with
// Restore, and the deleted songs kept from coming back. Files you said aren't songs (per profile) and files
// hidden on the server (admin) used to live in two Settings pages.
import { ArtistNames, TrackArtists } from '../components/ArtistLink';
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { TrackCover } from '../components/Cover';
import { fmtTime, plural, trackTitle } from '../lib/format';
import { playTracks } from '../lib/player';
import { allowAgain, askDeleteFile, askDeleteForGood, askDeleteSong } from '../lib/deleteSong';
import { KIND_GROUPS, blockedSongs, canHideFiles, deletedSongs, hiddenCount, hiddenFiles, loadHidden, notSongs, putBackFile, putBackSong, restoreDeleted } from '../lib/hidden';
import { back, canBack, go } from '../lib/store';
import type { DeletedSong } from '../lib/api';
import type { FileKind } from '../lib/fileKinds';

type Group = Exclude<FileKind, 'song'> | 'hidden' | 'deleted' | 'blocked';

/** Deleted songs as the page lists them: the ones deleted together under one heading. */
export function deletedGroups(list: DeletedSong[]): { name: string | null; songs: DeletedSong[] }[] {
  const out: { id: string; name: string | null; songs: DeletedSong[] }[] = [];
  for (const d of list) {
    const id = d.batch?.id ?? d.id;
    const g = out.find((x) => x.id === id);
    if (g) g.songs.push(d);
    else out.push({ id, name: d.batch?.name ?? null, songs: [d] });
  }
  return out.map((g) => ({ name: g.songs.length > 1 ? g.name : null, songs: g.songs }));
}

/** "12 days left". */
const daysLeft = (d: DeletedSong): string => `${plural(Math.max(1, Math.ceil((d.expires_at - Date.now() / 1000) / 86400)), 'day')} left`;

export function HiddenPage() {
  const [only, setOnly] = useState<Group | null>(null);
  useEffect(() => {
    void loadHidden();
  }, []);
  const songs = notSongs.value;
  const files = hiddenFiles.value ?? [];
  const blocked = blockedSongs.value;
  const deleted = deletedSongs.value;
  const groups: { id: Group; title: string; n: number }[] = [
    ...KIND_GROUPS.map(([k, title]) => ({ id: k as Group, title, n: songs.filter((x) => x.kind === k).length })),
    { id: 'hidden' as Group, title: 'Just hidden', n: files.length },
    { id: 'deleted' as Group, title: 'Recently deleted', n: deleted.length },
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
        Files kept out of Home, mixes and your music. They stay on disk until you delete them. Put one back to make it a song again. Deleted songs stay here for 30 days, so you can restore them.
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
            <span class="sec-s">{plural(g.n, g.id === 'blocked' || g.id === 'deleted' ? 'song' : 'file')}</span>
          </div>
          <ul class="hid-list">
            {g.id === 'deleted' &&
              deletedGroups(deleted).map(({ name, songs: list }) => (
                <>
                  {name && (
                    <li class="hid-row hid-batch">
                      <span class="tt">
                        <span class="tn">{name}</span>
                        <span class="ta">{plural(list.length, 'song')} deleted together</span>
                      </span>
                      <button
                        class="b btn sm danger"
                        aria-label={`Delete all ${list.length} songs by ${name} for good`}
                        onClick={() => askDeleteForGood(list, `${list.length} songs by ${name}`)}
                      >
                        Delete all…
                      </button>
                      <button
                        class="b btn sm"
                        aria-label={`Restore all ${list.length} songs by ${name}`}
                        onClick={() =>
                          void restoreDeleted(
                            list.map((d) => d.id),
                            `${list.length} songs by ${name}`,
                          )
                        }
                      >
                        Restore all
                      </button>
                    </li>
                  )}
                  {list.map((d) => (
                    <li class="hid-row">
                      <span class="hid-ic" aria-hidden="true">
                        <Icon name="clock" size={16} />
                      </span>
                      <span class="tt">
                        <span class="tn">{d.title || d.name}</span>
                        <span class="ta">
                          <ArtistNames name={d.artist} rest={[d.system_path ? 'Restore it on the phone it was on' : daysLeft(d)]} />
                        </span>
                      </span>
                      <button class="b btn sm danger" aria-label={`Delete ${d.title || d.name} for good`} onClick={() => askDeleteForGood([d], d.title || d.name)}>
                        Delete…
                      </button>
                      <button class="b btn sm" aria-label={`Restore ${d.title || d.name}`} onClick={() => void restoreDeleted([d.id], d.title || d.name)}>
                        Restore
                      </button>
                    </li>
                  ))}
                </>
              ))}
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
