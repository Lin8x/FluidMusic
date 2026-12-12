// When a new version is out, a dialog asks once (per version): what's new,
// then Later or Update. Update downloads it, checks its signature and installs
// in one go; the app then offers to restart into it. Like FluidMessages.
import { useState } from 'preact/hooks';
import { loadJson, saveJson } from '../lib/storage';
import { showToast } from '../lib/store';
import { VERSION, available, progress, restartApp, updateInfo, updateNow, updateStatus } from '../lib/updates/updater';

const ASKED = 'fm.updateAsked';

export function UpdateNotice() {
  const a = available.value;
  const st = updateStatus.value;
  const [asked, setAsked] = useState<string | null>(loadJson<string | null>(ASKED, null));
  const [later, setLater] = useState(false);
  const info = updateInfo.value;
  const busy = st === 'downloading' || st === 'installing' || st === 'running';
  const done = st === 'done';
  // Ask once per version; once Update is pressed, stay to show progress and the restart.
  if (!a || later || (asked === a.version && !busy && !done) || !['available', 'ready', 'downloading', 'installing', 'running', 'done'].includes(st)) return null;
  const dismiss = () => {
    saveJson(ASKED, a.version);
    setAsked(a.version);
    setLater(true);
    showToast(done ? 'It finishes the next time FluidMusic starts' : 'Update any time from Settings › About and updates');
  };
  const canSelf = !!info && info.method !== 'none' && info.method !== 'command' && info.method !== 'handoff' && info.keys;
  const pct = progress.value?.total ? Math.round((100 * progress.value.done) / progress.value.total) : null;
  const notes = (a.notes ?? '').split('\n').map((l) => l.replace(/^[-*#\s]+/, '').trim()).filter(Boolean).slice(0, 3);
  return (
    <div class="modal-scrim upd-scrim">
      <div class="modal upd-dialog" role="dialog" aria-label={done ? 'Ready to restart' : 'Update available'}>
        <span class="upd-ic" aria-hidden="true">
          ♫
        </span>
        <h2>{done ? 'Ready to restart' : busy ? 'Updating FluidMusic' : 'Update available'}</h2>
        <p>
          {done
            ? 'The signature checks out. Restart to finish; the song picks up where it left off.'
            : busy
              ? `Downloading ${a.version} and checking its signature${pct !== null ? ` · ${pct}%` : ''}. Keep listening, the music won't stop.`
              : `FluidMusic ${a.version} is out. You have ${VERSION}.`}
        </p>
        {!busy && !done && notes.length > 0 && (
          <div class="upd-notes">
            <div class="upd-nt">What's new</div>
            {notes.map((n) => (
              <div>{n}</div>
            ))}
          </div>
        )}
        {busy && <div class="upd-bar" aria-hidden="true"><span /></div>}
        {!busy && !done && !canSelf && info?.command && (
          <p class="muted small">
            Installed with {info.label}, so update with: <code>{info.command}</code>
          </p>
        )}
        <div class="upd-btns">
          {!busy && (
            <button class="b btn" onClick={dismiss}>
              {done ? 'When I quit' : 'Later'}
            </button>
          )}
          {done ? (
            <button class="b btn primary" onClick={() => void restartApp()}>
              Restart now
            </button>
          ) : (
            !busy &&
            (canSelf ? (
              <button class="b btn primary" onClick={() => void updateNow()}>
                Update
              </button>
            ) : (
              info?.command && (
                <button class="b btn primary" onClick={() => void navigator.clipboard?.writeText(info.command!).then(() => showToast('Copied'))}>
                  Copy command
                </button>
              )
            ))
          )}
        </div>
      </div>
    </div>
  );
}
