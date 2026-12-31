import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { SignInAgain } from '../components/ConfirmYou';
import { Api } from '../lib/api';
import { signingAgain } from '../lib/confirm';
import { api, conn } from '../lib/store';
import { BrowserSignIns } from './BrowserSignIns';

let root: HTMLElement | null = null;
const mount = async (ui: preact.ComponentChild) => {
  if (root) render(null, root);
  root = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(root);
  await act(async () => render(ui, root!));
};
const text = () => document.body.textContent!;
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent!.trim() === name)!;
const tap = (name: string) => act(async () => button(name).click());
const type = (label: string, value: string) =>
  act(async () => {
    const field = [...document.querySelectorAll('label')].find((l) => l.textContent!.includes(label))!;
    const input = field.querySelector('input')!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  conn.value = { url: 'http://x', token: 'fm_x' };
});

describe('Signing in from a browser', () => {
  it('adds a person once their first code is right', async () => {
    const a = api.value!;
    a.browserPeople = vi.fn().mockResolvedValue({ people: [], away: false });
    a.addBrowserPerson = vi.fn().mockResolvedValue({ id: 4, secret: 'MADEUPKEY', qr_rows: ['10', '01'] });
    a.readyBrowserPerson = vi.fn().mockResolvedValue(undefined);
    await mount(<BrowserSignIns />);
    await tap('Add a person');
    await type('Name', 'Mira');
    await type('Password', 'short');
    expect(button('Next').disabled).toBe(true);
    await type('Password', 'a made-up password');
    await tap('Next');
    expect(a.addBrowserPerson).toHaveBeenCalledWith('Mira', 'a made-up password', false);
    expect(text()).toContain('MADEUPKEY');
    await type('The code it shows now', '123456');
    await tap('Finish');
    expect(a.readyBrowserPerson).toHaveBeenCalledWith(4, '123456');
    expect(text()).not.toContain('MADEUPKEY');
  });

  it('asks for the password and a code again, then repeats the call', async () => {
    const calls: string[] = [];
    let proved = false;
    const server = async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`);
      if (url.endsWith('/again')) {
        proved = (JSON.parse(init.body as string) as { code: string }).code === '654321';
        return new Response(proved ? null : JSON.stringify({ error: 'not right' }), { status: proved ? 204 : 403 });
      }
      return new Response(proved ? null : '{}', { status: proved ? 204 : 428 });
    };
    await mount(<SignInAgain />);
    const done = new Api({ url: 'http://x', token: 'fm_x' }, server as unknown as typeof fetch).revokeToken(7);
    await act(async () => void (await vi.waitFor(() => expect(signingAgain.value).not.toBeNull())));
    await type('Password', 'a made-up password');
    await type('Code', '111111');
    await tap('Confirm');
    // Outside `act`: rendering waits for its end.
    await vi.waitFor(() => expect(text()).toContain('not right'));
    await type('Code', '654321');
    await tap('Confirm');
    await done;
    expect(signingAgain.value).toBeNull();
    expect(calls.at(-1)).toBe('DELETE http://x/api/tokens/7');
    expect(calls).toHaveLength(4);
  });
});
