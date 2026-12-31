// "Confirm it's you": asked before risky things on a linked server, such as
// deleting songs or approving a device.
import { signal } from '@preact/signals';

export const confirming = signal<((ok: boolean) => void) | null>(null);

/** Shows the question and resolves with the answer. Two at once share one question. */
let open: Promise<boolean> | null = null;
export function confirmItsYou(): Promise<boolean> {
  open ??= new Promise<boolean>((done) => {
    confirming.value = (ok) => {
      confirming.value = null;
      open = null;
      done(ok);
    };
  });
  return open;
}

type Send = (password: string, code: string) => Promise<void>;
/** The same for a browser away from home: it needs the password and a new code. */
export const signingAgain = signal<{ send: Send; done: (ok: boolean) => void } | null>(null);

let openAgain: Promise<boolean> | null = null;
export function signInAgain(send: Send): Promise<boolean> {
  openAgain ??= new Promise<boolean>((done) => {
    signingAgain.value = {
      send,
      done: (ok) => {
        signingAgain.value = null;
        openAgain = null;
        done(ok);
      },
    };
  });
  return openAgain;
}
