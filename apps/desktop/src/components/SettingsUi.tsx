// Building blocks shared by the settings screens.

export function Seg<T extends string>({ value, options, onPick, label }: { value: T; options: readonly T[]; onPick: (v: T) => void; label: string }) {
  return (
    <div class="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button class={`b seg-i${value === o ? ' on' : ''}`} aria-pressed={value === o} onClick={() => onPick(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onFlip, label }: { on: boolean; onFlip: () => void; label: string }) {
  return (
    <button class={`b toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={onFlip}>
      <span />
    </button>
  );
}

export function Row({ title, sub, children }: { title: string; sub?: string; children?: preact.ComponentChildren }) {
  return (
    <div class="set-row">
      <div class="set-l">
        <div class="set-t">{title}</div>
        {sub && <div class="set-s">{sub}</div>}
      </div>
      <div class="set-r">{children}</div>
    </div>
  );
}

