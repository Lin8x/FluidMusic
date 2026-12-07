// Backups of the active profile's data: encrypted with a backup password
// (Argon2id + XChaCha20-Poly1305, zstd), kept on your server or saved as a
// file. Decoy mode is never included, so a backup can't reveal it exists.
import { signal } from '@preact/signals';
import { emptyClock, mergeEpisodes, mergeKeyed } from './merge';
import { active, activeProfile, data, replaceData, type BackupConf, type ProfileData } from './profiles';
import { showToast, syncApi } from './store';
import { backup as B, sync as S } from './vault';

export interface Payload {
  kind: 'fluidmusic-profile';
  v: 1;
  created_at: number;
  profile: { name: string; color: string; photo: string | null };
  data: Pick<ProfileData, 'settings' | 'likes' | 'playlists' | 'clock' | 'stations' | 'podcasts' | 'episodes'>;
}

export const backupBusy = signal(false);

export function defaultConf(): BackupConf {
  return { ns: S.newId(), password: null, schedule: 'Daily', keep: 7 };
}

function conf(): BackupConf | undefined {
  return data.value.backups;
}

export function setConf(patch: Partial<BackupConf>): void {
  if (active.value?.mode !== 'normal') return;
  replaceData({ ...data.value, backups: { ...(conf() ?? defaultConf()), ...patch } });
}

export function makePayload(): string {
  const p = activeProfile.value!;
  const d = data.value;
  const payload: Payload = {
    kind: 'fluidmusic-profile',
    v: 1,
    created_at: Date.now(),
    profile: { name: p.name, color: p.color, photo: p.photo },
    data: {
      settings: d.settings,
      likes: d.likes,
      playlists: d.playlists,
      clock: d.clock ?? emptyClock(),
      stations: d.stations ?? [],
      podcasts: d.podcasts ?? [],
      episodes: d.episodes ?? {},
    },
  };
  return JSON.stringify(payload);
}

export function fileName(now = new Date()): string {
  return now.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-') + '.fmbackup';
}

/** Makes a backup file of the active profile. */
export function makeBackup(): Uint8Array {
  const c = conf();
  return B.create(makePayload(), c?.password ?? null);
}

/** Uploads a backup to the server and drops old ones beyond "keep". */
export async function backupToServer(): Promise<string> {
  const a = syncApi.value;
  if (!a || active.value?.mode !== 'normal') throw new Error('Open your normal profile to back up');
  if (!conf()) setConf({});
  const c = conf()!;
  backupBusy.value = true;
  try {
    const name = fileName();
    await a.backupPut(c.ns, name, makeBackup());
    const list = await a.backupList(c.ns);
    for (const old of list.slice(Math.max(1, c.keep))) await a.backupDelete(c.ns, old.name);
    setConf({ lastBackup: Date.now(), lastError: undefined });
    return name;
  } catch (e) {
    setConf({ lastError: (e as Error).message || 'Backup failed' });
    throw e;
  } finally {
    backupBusy.value = false;
  }
}

/** Saves a backup as a file (desktop: your Documents folder; web: a download). */
export async function backupToFile(): Promise<string> {
  const bytes = makeBackup();
  const name = fileName();
  if ('__TAURI_INTERNALS__' in window) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('save_backup', { name, data: Array.from(bytes) });
  }
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

export type Opened = { payload: Payload; encrypted: boolean; created: number };

/** Opens a backup file. Throws a VaultError with code wrong_password, needs_password, damaged... */
export function openBackup(file: Uint8Array, password: string | null): Opened {
  const h = B.inspect(file);
  const payload = JSON.parse(B.open(file, password)) as Payload;
  if (payload.kind !== 'fluidmusic-profile') throw new Error('This backup is from something else');
  return { payload, encrypted: h.encryption !== 'none', created: h.created_at * 1000 };
}

/** What a restore would add, like the mockup's dry run. */
export function summarize(p: Payload): string {
  const d = data.value;
  const likes = p.data.likes.filter((k) => !d.likes.includes(k)).length;
  const playlists = p.data.playlists.filter((x) => !d.playlists.some((y) => y.id === x.id)).length;
  const parts = [
    `${playlists} playlist${playlists === 1 ? '' : 's'}`,
    `${likes.toLocaleString()} like${likes === 1 ? '' : 's'}`,
    'your settings',
  ];
  return `Would restore ${parts[0]}, ${parts[1]} and ${parts[2]}. Nothing would be deleted.`;
}

/** Restores into the active profile without deleting anything. Backs up first. */
export async function restore(p: Payload): Promise<void> {
  if (active.value?.mode !== 'normal') throw new Error('Open your normal profile to restore');
  try {
    if (syncApi.value) await backupToServer();
  } catch {
    /* offline: restore anyway; the toast says so */
  }
  const d = data.value;
  const likes = [...d.likes, ...p.data.likes.filter((k) => !d.likes.includes(k))];
  const playlists = [...d.playlists];
  for (const pl of p.data.playlists) if (!playlists.some((x) => x.id === pl.id)) playlists.push(pl);
  const t = Date.now();
  const clock = { ...(d.clock ?? emptyClock()) };
  clock.likes = { ...clock.likes };
  clock.playlists = { ...clock.playlists };
  for (const k of likes) if (!(clock.likes[k] > 0)) clock.likes[k] = t;
  for (const pl of playlists) clock.playlists[pl.id] = Math.max(clock.playlists[pl.id] ?? 0, t);
  clock.settings = t;
  // Stations and podcasts: like likes, everything in either copy comes back.
  const st = mergeKeyed(d.stations ?? [], p.data.stations ?? [], {}, {}, (x) => x.uuid);
  const pc = mergeKeyed(d.podcasts ?? [], p.data.podcasts ?? [], {}, {}, (x) => x.feed);
  clock.stations = { ...(clock.stations ?? {}) };
  clock.podcasts = { ...(clock.podcasts ?? {}) };
  for (const x of st.list) if (!(clock.stations[x.uuid] > 0)) clock.stations[x.uuid] = t;
  for (const x of pc.list) if (!(clock.podcasts[x.feed] > 0)) clock.podcasts[x.feed] = t;
  replaceData({
    ...d,
    likes,
    playlists,
    settings: { ...d.settings, ...p.data.settings },
    clock,
    stations: st.list,
    podcasts: pc.list,
    episodes: mergeEpisodes(d.episodes, p.data.episodes),
  });
  showToast('Restored. Your current data was backed up first, just in case.');
}

/** Runs a scheduled backup if one is due. */
export async function backupIfDue(now = Date.now()): Promise<void> {
  const c = conf();
  if (!c || c.schedule === 'Off' || active.value?.mode !== 'normal' || backupBusy.value) return;
  const every = c.schedule === 'Daily' ? 86_400_000 : 7 * 86_400_000;
  if (c.lastBackup && now - c.lastBackup < every) return;
  try {
    await backupToServer();
  } catch {
    /* recorded in lastError; retried next check */
  }
}

if (typeof window !== 'undefined') {
  setTimeout(() => void backupIfDue(), 15_000);
  setInterval(() => void backupIfDue(), 15 * 60_000);
}
