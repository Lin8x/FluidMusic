// Before an update installs, FluidMusic saves everything it keeps in this
// browser or window (profiles are already encrypted by the vault). After an
// update, migrations run once; if one fails, the snapshot is put back so the
// app opens with the data it had before.

export interface Snapshot {
  version: string;
  takenAt: number;
  data: Record<string, string>;
}

const PREFIX = 'fm.';
const RAN_KEY = 'fm.version';

/** Data migrations by the version that introduced them. Each runs once, in order. */
export const MIGRATIONS: { version: string; run: () => void }[] = [];

export function takeSnapshot(version: string, store: Storage = localStorage): Snapshot {
  const data: Record<string, string> = {};
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && k.startsWith(PREFIX)) data[k] = store.getItem(k) ?? '';
  }
  return { version, takenAt: Date.now(), data };
}

export function restoreSnapshot(s: Snapshot, store: Storage = localStorage): void {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && k.startsWith(PREFIX)) keys.push(k);
  }
  for (const k of keys) store.removeItem(k);
  for (const [k, v] of Object.entries(s.data)) store.setItem(k, v);
}

/**
 * Runs the migrations newer than the version that last ran here. On failure,
 * restores the snapshot taken before updating from that version.
 */
export async function runStartupMigrations(
  current: string,
  compare: (a: string, b: string) => number,
  loadSnapshot: (from: string) => Promise<Snapshot | null>,
  store: Storage = localStorage,
  migrations = MIGRATIONS,
): Promise<{ from: string | null; ran: string[]; rolledBack?: string }> {
  const from = store.getItem(RAN_KEY);
  const ran: string[] = [];
  if (from && compare(from, current) < 0) {
    try {
      for (const m of migrations) {
        if (compare(m.version, from) > 0 && compare(m.version, current) <= 0) {
          m.run();
          ran.push(m.version);
        }
      }
    } catch (e) {
      const snap = await loadSnapshot(from);
      if (snap) restoreSnapshot(snap, store);
      return { from, ran, rolledBack: String(e) };
    }
  }
  store.setItem(RAN_KEY, current);
  return { from, ran };
}
