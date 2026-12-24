import { Intro, introSeen } from './Intro';
// First-run setup, "Who's listening?" and the lock screen. Wording follows
// the approved mockup.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { PhotoCrop, renderCrop } from '../components/PhotoCrop';
import { LinkFromDevice } from './SyncSettings';
import {
  PROFILE_COLORS,
  active,
  choose,
  createProfile,
  profiles,
  unlock,
  unlocking,
} from '../lib/profiles';
import { PASSWORD_MAX, PIN_MAX, isVaultError, validateSecret, waitText, type LockKind } from '../lib/vault';
import type { ProfileRecord } from '../lib/vault';

const DEVICE = 'computer';

export function Avatar({ p, size = 44 }: { p: Pick<ProfileRecord, 'name' | 'color' | 'photo'>; size?: number }) {
  const style = { width: `${size}px`, height: `${size}px`, backgroundColor: p.color, fontSize: `${Math.round(size * 0.42)}px` };
  if (p.photo) return <img class="pavatar" src={p.photo} alt="" style={style} />;
  return (
    <span class="pavatar" style={style} aria-hidden="true">
      {(p.name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

/** Opens an image file. The caller revokes `img.src` when done with it. */
export function loadPhoto(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => (i.naturalWidth && i.naturalHeight ? resolve(i) : reject(new Error('empty')));
    i.onerror = () => reject(new Error('That image could not be opened'));
    i.src = url;
  }).catch((e) => {
    URL.revokeObjectURL(url);
    throw e;
  });
}

export function PhotoButton({ onPhoto, has }: { onPhoto: (p: string | null) => void; has: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<HTMLImageElement | null>(null);
  const close = () => {
    if (editing) URL.revokeObjectURL(editing.src);
    setEditing(null);
  };
  return (
    <div class="photo-btns">
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          (e.target as HTMLInputElement).value = '';
          if (!f) return;
          try {
            setErr('');
            setEditing(await loadPhoto(f));
          } catch {
            setErr('That image could not be opened');
          }
        }}
      />
      <button type="button" class="b btn sm" onClick={() => input.current?.click()}>
        <Icon name="camera" size={14} /> {has ? 'Change photo' : 'Add a photo'}
      </button>
      {has && (
        <button type="button" class="b btn sm" onClick={() => onPhoto(null)}>
          Remove photo
        </button>
      )}
      {err && <span class="err">{err}</span>}
      {editing && (
        <PhotoCrop
          img={editing}
          onCancel={close}
          onDone={(c) => {
            try {
              onPhoto(renderCrop(editing, c));
            } catch {
              setErr('That image could not be opened');
            }
            close();
          }}
        />
      )}
    </div>
  );
}

/** PIN or password input with the n / max counter. No digit-range hints. */
export function SecretField({
  kind,
  value,
  onInput,
  placeholder,
  autoFocus,
  label,
  onEnter,
}: {
  kind: LockKind;
  value: string;
  onInput: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  label: string;
  onEnter?: () => void;
}) {
  const max = kind === 'pin' ? PIN_MAX : PASSWORD_MAX;
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus, kind]);
  return (
    <div class="secret">
      <input
        ref={ref}
        type="password"
        class={`secret-in${kind === 'pin' ? ' pin' : ''}`}
        inputMode={kind === 'pin' ? 'numeric' : 'text'}
        autoComplete="off"
        maxLength={max}
        value={value}
        aria-label={label}
        placeholder={placeholder ?? (kind === 'pin' ? 'PIN' : 'Password')}
        onInput={(e) => {
          let v = (e.target as HTMLInputElement).value;
          if (kind === 'pin') v = v.replace(/\D/g, '');
          v = [...v].slice(0, max).join('');
          (e.target as HTMLInputElement).value = v;
          onInput(v);
        }}
        onKeyDown={(e) => e.key === 'Enter' && onEnter?.()}
      />
      <div class="counter" aria-live="polite">
        {[...value].length} / {max}
      </div>
    </div>
  );
}

export function KindSeg({ kind, onPick }: { kind: LockKind; onPick: (k: LockKind) => void }) {
  return (
    <div class="seg" role="group" aria-label="Lock with">
      {(['pin', 'password'] as LockKind[]).map((k) => (
        <button type="button" class={`b seg-i${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => onPick(k)}>
          {k === 'pin' ? 'PIN' : 'Password'}
        </button>
      ))}
    </div>
  );
}

/** Messages for rule errors. */
export function ruleText(code: string, kind: LockKind): string {
  if (code === 'password_length') return 'Use at least 8 characters';
  if (code === 'pin_digits') return 'A PIN uses numbers only';
  if (code === 'pin_length') return 'Type a PIN first';
  return kind === 'pin' ? 'That PIN can’t be used' : 'That password can’t be used';
}

// ---------- first run and "Add a profile" ----------

export function Setup({ mode, onCancel }: { mode: 'first' | 'add'; onCancel?: () => void }) {
  const [step, setStep] = useState<'name' | 'pin' | 'link'>('name');
  const [name, setName] = useState('');
  const [color, setColor] = useState(PROFILE_COLORS[0]);
  const [photo, setPhoto] = useState<string | null>(null);
  const [kind, setKind] = useState<LockKind>('pin');
  const [secret, setSecret] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => nameRef.current?.focus(), []);

  const taken = profiles.value.some((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  const next = (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return setErr('Type a name first');
    if (taken) return setErr('Someone on this device already uses that name');
    setErr('');
    setStep('pin');
  };
  const finish = (withLock: boolean) => {
    setErr('');
    if (withLock) {
      const code = validateSecret(kind, secret);
      if (code) return setErr(ruleText(code, kind));
    }
    setBusy(true);
    // Let the button show its busy state before the key derivation runs.
    setTimeout(() => {
      try {
        createProfile({ name: name.trim(), color, photo, lock: withLock ? { kind, secret } : null });
      } catch (ex) {
        setErr(isVaultError(ex) ? ex.message : 'Something went wrong');
        setBusy(false);
      }
    }, 30);
  };

  const title = mode === 'first' ? 'Welcome to FluidMusic' : 'Add a profile';
  if (step === 'link') return <LinkFromDevice onCancel={() => setStep('name')} />;
  return (
    <div class="setup scr" role="dialog" aria-label={title}>
      {step === 'name' ? (
        <form class="setup-card" onSubmit={next}>
          <Avatar p={{ name: name || '?', color, photo }} size={76} />
          <h1>{title}</h1>
          <p class="muted">
            What should we call you? Each person who uses this {DEVICE} gets their own profile, with their own likes,
            settings and PIN.
          </p>
          <input
            ref={nameRef}
            class="big-in"
            value={name}
            maxLength={40}
            placeholder="Your name"
            aria-label="Your name"
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
          />
          <div class="swatches" role="radiogroup" aria-label="Color">
            {PROFILE_COLORS.map((c) => (
              <button
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={c}
                class={`b swatch-b${color === c ? ' on' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
          <PhotoButton onPhoto={setPhoto} has={!!photo} />
          {err && (
            <p class="err" role="alert">
              {err}
            </p>
          )}
          <div class="row-btns center">
            {onCancel && (
              <button type="button" class="b btn" onClick={onCancel}>
                Cancel
              </button>
            )}
            <button type="submit" class="b btn primary">
              Continue
            </button>
          </div>
          <p class="fine">Your name stays on this device and your own servers. FluidMusic has no accounts with us.</p>
          <button type="button" class="b lnk link-other" onClick={() => setStep('link')}>
            Already use FluidMusic on another device? Get your profile from it
          </button>
        </form>
      ) : (
        <form
          class="setup-card"
          onSubmit={(e) => {
            e.preventDefault();
            finish(secret.length > 0);
          }}
        >
          <Avatar p={{ name, color, photo }} size={76} />
          <h1>{title}</h1>
          <h2 class="sub-h">Add a PIN or password?</h2>
          <p class="muted">
            A PIN or password keeps this profile private. A PIN uses numbers only. A password can use letters, numbers
            and symbols. You can change it later in Settings.
          </p>
          <KindSeg
            kind={kind}
            onPick={(k) => {
              setKind(k);
              setSecret('');
              setErr('');
            }}
          />
          <SecretField kind={kind} value={secret} onInput={setSecret} label={kind === 'pin' ? 'PIN' : 'Password'} autoFocus />
          {err && (
            <p class="err" role="alert">
              {err}
            </p>
          )}
          <div class="row-btns center">
            <button type="button" class="b btn" onClick={() => setStep('name')} disabled={busy}>
              Back
            </button>
            <button type="submit" class="b btn primary" disabled={busy}>
              {busy ? 'Setting up…' : secret ? 'Continue' : 'Skip for now'}
            </button>
          </div>
          <p class="fine">Your name stays on this device and your own servers. FluidMusic has no accounts with us.</p>
        </form>
      )}
    </div>
  );
}

// ---------- Who's listening? ----------

export function Picker({ onAdd }: { onAdd: () => void }) {
  return (
    <div class="picker scr" role="dialog" aria-label="Who is listening?">
      <h1>Who's listening?</h1>
      <div class="picker-list">
        {profiles.value.map((p) => (
          <button class="b pick" aria-label={p.name} onClick={() => choose(p.id)}>
            <Avatar p={p} size={96} />
            <span class="pick-n">{p.name}</span>
            <span class="pick-s">{p.lock === 'pin' ? 'PIN' : p.lock === 'password' ? 'Password' : ' '}</span>
          </button>
        ))}
        <button class="b pick" aria-label="Add a profile" onClick={onAdd}>
          <span class="pavatar add" style={{ width: '96px', height: '96px' }}>
            <Icon name="plus" size={34} />
          </span>
          <span class="pick-n">Add a profile</span>
          <span class="pick-s">&nbsp;</span>
        </button>
      </div>
      <p class="fine picker-note">
        Each profile has its own lock, decoy mode, likes and settings on this {DEVICE}. Add everyone who listens here.
        Profiles stay on this {DEVICE} and your own servers.
      </p>
    </div>
  );
}

// ---------- lock screen ----------

export function LockScreen({ id }: { id: string }) {
  const p = profiles.value.find((x) => x.id === id);
  const [secret, setSecret] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  if (!p || !p.lock) return null;
  const kind = p.lock;
  const kw = kind === 'pin' ? 'PIN' : 'password';
  const wait = Math.max(0, p.locked_until - now);

  const submit = () => {
    if (!secret || busy || wait > 0) return;
    setBusy(true);
    setTimeout(() => {
      const e = unlock(id, secret);
      setBusy(false);
      if (!e) return;
      setSecret('');
      setShake(true);
      setTimeout(() => setShake(false), 400);
      setMsg(e.code === 'wait' || (e.code === 'wrong' && e.wait_secs > 0) ? null : `Wrong ${kw}. Try again.`);
    }, 30);
  };

  return (
    <div class="picker scr" role="dialog" aria-label={`Unlock ${p.name}`}>
      <form
        class={`lockcard${shake ? ' shake' : ''}`}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Avatar p={p} size={88} />
        <div class="lock-n">{p.name}</div>
        <div class="lock-s" role="status">
          {wait > 0 ? `Too many tries. Try again in ${waitText(wait)}.` : (msg ?? `Enter your ${kw}`)}
        </div>
        <SecretField kind={kind} value={secret} onInput={setSecret} label={kind === 'pin' ? 'PIN' : 'Password'} autoFocus onEnter={submit} />
        <p class="hint center">
          {kind === 'pin' ? 'Type your PIN, then press Unlock' : 'Type your password, then press Enter'}
        </p>
        <div class="row-btns center">
          <button type="button" class="b btn" onClick={() => (unlocking.value = null)}>
            Switch profile
          </button>
          <button type="submit" class="b btn primary" disabled={!secret || busy || wait > 0}>
            {busy ? 'Checking…' : 'Unlock'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Decides which profile screen (if any) the app shows. */
export function ProfileGate({ children }: { children: preact.ComponentChildren }) {
  const [adding, setAdding] = useState(false);
  const [showIntro, setShowIntro] = useState(() => !introSeen());
  const list = profiles.value;
  const open = active.value;
  useEffect(() => {
    if (open || unlocking.value || adding) return;
    // One profile: go straight to it (its lock screen if it has one).
    if (list.length === 1) choose(list[0].id);
  }, [list.length, open, adding]);
  // A new profile opens itself; leave the add screen when it does.
  useEffect(() => {
    if (open) setAdding(false);
  }, [open?.id]);
  if (list.length === 0) return showIntro ? <Intro onDone={() => setShowIntro(false)} /> : <Setup mode="first" />;
  if (adding) return <Setup mode="add" onCancel={() => setAdding(false)} />;
  if (unlocking.value) return <LockScreen id={unlocking.value} />;
  if (!open) return list.length === 1 ? null : <Picker onAdd={() => setAdding(true)} />;
  return <>{children}</>;
}
