import { useMemo, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import { Seg } from '../components/SettingsUi';
import { Avatar, KindSeg, PhotoButton, SecretField, ruleText } from './Profiles';
import {
  PROFILE_COLORS,
  active,
  activeProfile,
  data,
  decoyOn,
  inDecoy,
  lockAfter,
  lockNow,
  profiles,
  readDecoyData,
  removeActiveProfile,
  serverKey,
  setDecoy,
  setLock,
  setLockAfter,
  setPublic,
  startPreview,
  switchProfile,
  writeDecoyData,
  type ProfileData,
} from '../lib/profiles';
import { albums, showToast } from '../lib/store';
import { isVaultError, validateSecret, type LockKind } from '../lib/vault';

function Toggle({ on, onFlip, label }: { on: boolean; onFlip: () => void; label: string }) {
  return (
    <button class={`b toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={onFlip}>
      <span />
    </button>
  );
}

const LOCK_AFTER: Record<number, string> = { 1: '1 min', 5: '5 min', 60: '1 hour', 0: 'Never' };

/** Runs a vault action after a frame so busy text can paint (Argon2 takes a moment). */
function later(f: () => void) {
  setTimeout(f, 30);
}

export function ProfileSection() {
  const p = activeProfile.value;
  const [name, setName] = useState(p?.name ?? '');
  const [color, setColor] = useState(p?.color ?? PROFILE_COLORS[0]);
  const [photo, setPhoto] = useState<string | null>(p?.photo ?? null);
  const [err, setErr] = useState('');
  if (!p) return null;
  const decoy = inDecoy.value;
  const dirty = name !== p.name || color !== p.color || photo !== p.photo;
  const others = profiles.value.filter((x) => x.id !== p.id);
  return (
    <>
      <div class="set-block">
        <div class="prof-edit">
          <Avatar p={{ name: name || p.name, color, photo }} size={72} />
          <div class="prof-fields">
            <input class="text-in" value={name} maxLength={40} aria-label="Name" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
            <div class="swatches left" role="radiogroup" aria-label="Color">
              {PROFILE_COLORS.map((c) => (
                <button
                  role="radio"
                  aria-checked={color === c}
                  aria-label={c}
                  class={`b swatch-b sm${color === c ? ' on' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
            <PhotoButton onPhoto={setPhoto} has={!!photo} />
          </div>
        </div>
        {err && <p class="err">{err}</p>}
        <div class="row-btns">
          <button
            class="b btn primary"
            disabled={!dirty || decoy}
            onClick={() => {
              const taken = profiles.value.some((x) => x.id !== p.id && x.name.toLowerCase() === name.trim().toLowerCase());
              if (!name.trim()) return setErr('Type a name first');
              if (taken) return setErr('Someone on this device already uses that name');
              try {
                setPublic(name.trim(), color, photo);
                setErr('');
                showToast('Profile saved');
              } catch (e) {
                setErr(isVaultError(e) ? e.message : 'Couldn’t save');
              }
            }}
          >
            Save
          </button>
        </div>
      </div>
      <div class="set-block">
        <div class="set-t">Profiles on this computer</div>
        <div class="set-s">
          Each profile has its own lock, decoy mode, likes and settings on this computer. Profiles stay on this
          computer and your own servers.
        </div>
        <div class="prof-list">
          {[p, ...others].map((x) => (
            <div class="prof-row">
              <Avatar p={x} size={32} />
              <span class="prof-n">{x.name}</span>
              {x.id === p.id && <span class="tag">You</span>}
              <span class="muted prof-l">{x.lock === 'pin' ? 'PIN' : x.lock === 'password' ? 'Password' : 'No lock'}</span>
            </div>
          ))}
        </div>
        <div class="row-btns">
          <button class="b btn" onClick={switchProfile}>
            <Icon name="users" size={15} /> Switch profile
          </button>
          <button class="b btn" onClick={switchProfile}>
            <Icon name="plus" size={15} /> Add a profile
          </button>
        </div>
      </div>
      {!decoy && (
        <div class="set-row">
          <div class="set-l">
            <div class="set-t">Remove my profile</div>
            <div class="set-s">
              {profiles.value.length === 1
                ? 'This is the only profile. Add another one before removing it.'
                : 'Deletes your likes, playlists and settings from this computer. Music on your server stays.'}
            </div>
          </div>
          <button
            class="b btn danger"
            disabled={profiles.value.length === 1}
            onClick={() => {
              if (confirm(`Remove ${p.name} from this computer? This can’t be undone.`)) removeActiveProfile();
            }}
          >
            Remove
          </button>
        </div>
      )}
    </>
  );
}

function DecoyMusic({ decoyData, onSave }: { decoyData: ProfileData; onSave: (d: ProfileData) => void }) {
  const key = serverKey.value;
  const chosen = new Set(decoyData.show?.[key] ?? []);
  const [open, setOpen] = useState(false);
  const all = albums.value;
  const summary =
    chosen.size === 0 ? 'Nothing yet' : `${chosen.size} album${chosen.size === 1 ? '' : 's'} of ${all.length}`;
  const set = (ids: Set<number>) => onSave({ ...decoyData, show: { ...(decoyData.show ?? {}), [key]: [...ids] } });
  return (
    <div class="set-block">
      <div class="set-head">
        <div>
          <div class="set-t">What decoy mode shows</div>
          <div class="set-s">{summary}. Search, artists and the queue only show what's in the decoy.</div>
        </div>
        <button class="b btn sm" onClick={() => setOpen(!open)} aria-expanded={open}>
          Choose music
        </button>
      </div>
      {open && (
        <div class="pick-albums scr">
          {all.map((a) => {
            const on = chosen.has(a.id);
            return (
              <label class="pick-album">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => {
                    const n = new Set(chosen);
                    if (on) n.delete(a.id);
                    else n.add(a.id);
                    set(n);
                  }}
                />
                <Cover trackId={a.cover_track_id} seed={a.title} size={36} radius={4} />
                <span class="tt">
                  <span class="tn">{a.title}</span>
                  <span class="ta">{a.album_artist ?? 'Unknown artist'}</span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function LockSection() {
  const p = activeProfile.value;
  const [kind, setKind] = useState<LockKind>(p?.lock ?? 'pin');
  const [secret, setSecret] = useState('');
  const [decoySecret, setDecoySecret] = useState('');
  const [err, setErr] = useState('');
  const [decoyErr, setDecoyErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);
  const [decoyEditing, setDecoyEditing] = useState(false);
  const decoyIsOn = useMemo(() => (active.value?.mode === 'normal' ? decoyOn() : false), [rev, active.value?.session]);
  const decoyData = useMemo(() => (decoyIsOn ? readDecoyData() : null), [rev, decoyIsOn]);
  if (!p) return null;

  // In decoy mode, the lock settings look ordinary but only "Lock now" works.
  if (inDecoy.value && active.value?.mode === 'decoy') {
    return (
      <div class="set-row">
        <div class="set-l">
          <div class="set-t">Lock now</div>
          <div class="set-s">Playback keeps going while locked.</div>
        </div>
        <button class="b btn" onClick={lockNow}>
          <Icon name="lock" size={15} /> Lock now
        </button>
      </div>
    );
  }

  const kw = kind === 'pin' ? 'PIN' : 'password';
  const saveLock = () => {
    const code = validateSecret(kind, secret);
    if (code) return setErr(ruleText(code, kind));
    setBusy(true);
    later(() => {
      try {
        setLock({ kind, secret });
        setSecret('');
        setErr('');
        setRev(rev + 1);
        showToast(p.lock ? `${kind === 'pin' ? 'PIN' : 'Password'} changed` : `${kind === 'pin' ? 'PIN' : 'Password'} on`);
      } catch (e) {
        setErr(isVaultError(e) && e.code === 'decoy_same' ? `It has to be different from your decoy ${kw}.` : 'Couldn’t save');
      } finally {
        setBusy(false);
      }
    });
  };
  const saveDecoy = () => {
    const code = validateSecret(kind, decoySecret);
    if (code) return setDecoyErr(ruleText(code, kind));
    setBusy(true);
    later(() => {
      try {
        setDecoy(decoySecret);
        setDecoySecret('');
        setDecoyErr('');
        setDecoyEditing(false);
        setRev(rev + 1);
        showToast(decoyIsOn ? `Decoy ${kw} changed` : 'Decoy mode on');
      } catch (e) {
        setDecoyErr(isVaultError(e) && e.code === 'decoy_same' ? `It has to be different from your ${kw}.` : 'Couldn’t save');
      } finally {
        setBusy(false);
      }
    });
  };

  return (
    <>
      <div class="set-block">
        <div class="set-t">Lock</div>
        <div class="set-s">Every profile on this computer has its own lock and its own decoy mode.</div>
        <div class="set-row inner">
          <div class="set-l">
            <div class="set-t">Lock with</div>
            <div class="set-s">
              A PIN uses numbers only. A password can use letters, numbers and symbols. Switching clears your old one
              and your decoy one.
            </div>
          </div>
          <KindSeg
            kind={kind}
            onPick={(k) => {
              setKind(k);
              setSecret('');
              setErr('');
            }}
          />
        </div>
        <div class="set-t">Your {kind === 'pin' ? 'PIN' : 'password'}</div>
        <div class="set-s">
          {p.lock === kind
            ? `Set. Type a new one to change it.${decoyIsOn ? ` It has to be different from your decoy ${kw}.` : ''}`
            : p.lock
              ? `Now using a ${kw}. Set a new one to turn the lock back on.`
              : 'No lock yet. Anyone who uses this computer can open your profile.'}
        </div>
        <div class="inline-form">
          <SecretField kind={kind} value={secret} onInput={setSecret} label={`New ${kw}`} onEnter={saveLock} />
          <button class="b btn primary" disabled={!secret || busy} onClick={saveLock}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
        {err && <p class="err">{err}</p>}
        {p.lock && (
          <div class="row-btns">
            <button class="b btn" onClick={lockNow}>
              <Icon name="lock" size={15} /> Lock now
            </button>
            <button
              class="b btn danger"
              onClick={() => {
                if (!confirm('Turn off the lock? Decoy mode turns off too, because it needs a lock.')) return;
                setBusy(true);
                later(() => {
                  setLock(null);
                  setBusy(false);
                  setRev(rev + 1);
                  showToast('Lock off. Decoy mode is off too, because it needs a lock.');
                });
              }}
            >
              Turn off lock
            </button>
          </div>
        )}
        {p.lock && <p class="set-s">Playback keeps going while locked.</p>}
        {p.lock && (
          <div class="set-row">
            <div class="set-l">
              <div class="set-t">Ask again after</div>
              <div class="set-s">How long FluidMusic stays open while its window is hidden.</div>
            </div>
            <Seg
              label="Ask again after"
              value={LOCK_AFTER[lockAfter.value] ?? LOCK_AFTER[5]}
              options={Object.values(LOCK_AFTER)}
              onPick={(v) => setLockAfter(+Object.keys(LOCK_AFTER).find((k) => LOCK_AFTER[+k] === v)!)}
            />
          </div>
        )}
      </div>

      <div class="set-block">
        <div class="set-head">
          <div class="set-l">
            <div class="set-t">Decoy mode</div>
            <div class="set-s">
              {p.lock
                ? "A second PIN or password opens FluidMusic with only the music you choose. Nothing on screen says it's a decoy."
                : 'Decoy mode needs an app lock. Turn on the lock above first.'}
            </div>
          </div>
          <Toggle
            label="Decoy mode"
            on={decoyIsOn || decoyEditing}
            onFlip={() => {
              if (!p.lock) return showToast('Turn on the lock first. Decoy mode only works with a lock.');
              if (decoyIsOn) {
                setBusy(true);
                later(() => {
                  setDecoy(null);
                  setBusy(false);
                  setDecoyEditing(false);
                  setRev(rev + 1);
                  showToast('Decoy mode off');
                });
              } else setDecoyEditing(!decoyEditing);
            }}
          />
        </div>
        {p.lock && (decoyIsOn || decoyEditing) && (
          <>
            <div class="set-t">Decoy {kw}</div>
            <div class="set-s">
              {decoyIsOn ? 'Set. ' : 'Now set a decoy '}
              {decoyIsOn ? `Type a new one to change it. ` : `${kw}. `}It has to be different from your {kw}.
            </div>
            <div class="inline-form">
              <SecretField kind={kind} value={decoySecret} onInput={setDecoySecret} label={`Decoy ${kw}`} onEnter={saveDecoy} />
              <button class="b btn primary" disabled={!decoySecret || busy} onClick={saveDecoy}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            </div>
            {decoyErr && <p class="err">{decoyErr}</p>}
          </>
        )}
        {decoyIsOn && decoyData && (
          <>
            <div class="set-row inner">
              <div class="set-l">
                <div class="set-t">Preview decoy mode</div>
                <div class="set-s">See exactly what someone sees with your decoy {kw}. Nothing gets locked.</div>
              </div>
              <button class="b btn" onClick={startPreview}>
                <Icon name="eye" size={15} /> Preview
              </button>
            </div>
            <DecoyMusic
              decoyData={decoyData}
              onSave={(d) => {
                writeDecoyData(d);
                setRev(rev + 1);
              }}
            />
            <div class="set-row inner">
              <div class="set-l">
                <div class="set-t">Look and settings in decoy mode</div>
                <div class="set-s">Decoy mode has its own theme and settings.</div>
              </div>
              <button
                class="b btn sm"
                onClick={() => {
                  writeDecoyData({ ...decoyData, settings: { ...data.value.settings } });
                  setRev(rev + 1);
                  showToast('Decoy mode now looks and plays like your normal mode. Its music stays separate.');
                }}
              >
                Copy my normal setup
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
