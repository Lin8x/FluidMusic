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

export function Row({ title, sub, art, children }: { title: preact.ComponentChildren; sub?: string; art?: preact.ComponentChildren; children?: preact.ComponentChildren }) {
  return (
    <div class="set-row">
      {art}
      <div class="set-l">
        <div class="set-t">{title}</div>
        {sub && <div class="set-s">{sub}</div>}
      </div>
      <div class="set-r">{children}</div>
    </div>
  );
}


/**
 * A titled card of rows, like a group in system settings: a small heading
 * above, the rows inside one rounded card, and an optional note under it.
 */
export function Group({ title, foot, children }: { title?: string; foot?: string; children?: preact.ComponentChildren }) {
  return (
    <section class="set-group">
      {title && <h3 class="set-group-h">{title}</h3>}
      <div class="set-card">{children}</div>
      {foot && <p class="set-foot">{foot}</p>}
    </section>
  );
}
