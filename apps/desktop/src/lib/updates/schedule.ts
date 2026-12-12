// When to check for updates, the way FluidMessages does it: about once a day while the app is
// open, with one switch to turn that off. Pure functions, so they can be tested without timers.

export interface UpdatePrefs {
  /** "Check automatically". On by default. */
  auto: boolean;
  /** When the last check was tried (ms), or null. */
  lastCheck: number | null;
  /** The last version the "Update available" popup asked about, so Later isn't asked again. */
  prompted: string | null;
}

export const UPDATE_DEFAULTS: UpdatePrefs = { auto: true, lastCheck: null, prompted: null };

export const DAY = 24 * 60 * 60 * 1000;

/** Settings saved by older versions (interval, mode, channel) become the one switch. */
export function migratePrefs(saved: Partial<UpdatePrefs> & { interval?: string }): UpdatePrefs {
  return {
    auto: saved.auto !== false && saved.interval !== 'manual',
    lastCheck: typeof saved.lastCheck === 'number' ? saved.lastCheck : null,
    prompted: typeof saved.prompted === 'string' ? saved.prompted : null,
  };
}

/** Whether an automatic check is due: it's on, and the last one was a day or more ago. */
export function checkDue(now: number, lastCheck: number | null, enabled: boolean): boolean {
  if (!enabled) return false;
  if (!lastCheck || lastCheck > now) return true; // never checked, or the clock went backwards
  return now - lastCheck >= DAY;
}

/**
 * Milliseconds until the next automatic check. A due check waits a few seconds after start so it
 * doesn't slow opening the app; otherwise it's when a day has passed since the last one.
 */
export function nextCheckIn(now: number, lastCheck: number | null, enabled: boolean): number | null {
  if (!enabled) return null;
  if (checkDue(now, lastCheck, enabled)) return 5_000;
  return Math.max(5_000, (lastCheck ?? now) + DAY - now);
}

/** Whether to show "Update available" for this version: always after Check for updates, otherwise once per version. */
export function shouldPrompt(version: string, prompted: string | null, manual: boolean): boolean {
  return manual || version !== prompted;
}

/** Compares two semantic versions. Returns >0 if a is newer. Pre-releases sort before releases. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre = ''] = v.replace(/^v/, '').split('-', 2);
    return { nums: core.split('.').map((n) => Number(n) || 0), pre };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.nums[i] ?? 0) !== (y.nums[i] ?? 0)) return (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre.localeCompare(y.pre, undefined, { numeric: true });
}
