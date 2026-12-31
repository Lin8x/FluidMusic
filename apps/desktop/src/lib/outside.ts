import { showToast } from './store';

/** The desktop app hands outside links to the browser (src-tauri/src/outside.rs). Says so when none opened. */
export async function watchOutsideLinks(): Promise<void> {
  if (!('__TAURI_INTERNALS__' in window)) return;
  const { listen } = await import('@tauri-apps/api/event');
  await listen<string>('open-failed', ({ payload }) =>
    showToast('Your browser didn’t open.', { label: 'Copy the link', run: () => navigator.clipboard.writeText(payload) }),
  );
}
