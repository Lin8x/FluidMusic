import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';

const start = vi.fn();
vi.mock('../lib/local', () => ({ canUseThisComputer: true, startThisComputer: () => start(), pickFolder: async () => null }));

const { Welcome } = await import('./Welcome');
const { active, activeProfile, profiles } = await import('../lib/profiles');
const { conn } = await import('../lib/store');
const { initVault } = await import('../lib/vault');

beforeAll(() => initVault(readFileSync(path.resolve('src/vault-wasm/fluidmusic_vault_bg.wasm'))));

let root: HTMLElement;
const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;
const press = (text: string) => act(async () => button(text).click());

beforeEach(() => {
  conn.value = null;
  start.mockReset();
  document.body.innerHTML = '<div></div>';
  root = document.body.firstElementChild as HTMLElement;
});

describe('Welcome', () => {
  it('stays put, and says so, when the library can’t start', async () => {
    start.mockRejectedValue(new Error('no'));
    act(() => render(<Welcome />, root));
    await press('Start listening');
    expect(root.querySelector('[role=alert]')?.textContent).toContain('try again');
    expect(profiles.value).toHaveLength(0);
    expect(button('Start listening').getAttribute('aria-busy')).toBe('false');
  });

  it('keeps the other ways in behind one quiet link', async () => {
    act(() => render(<Welcome />, root));
    expect(root.querySelectorAll('button')).toHaveLength(2);
    await press('I already use FluidMusic');
    expect(button('On another phone or computer')).toBeTruthy();
    await press('On a home server');
    await press('Back');
    await press('Back');
    expect(button('Start listening')).toBeTruthy();
  });

  it('opens the app in one press, with nothing typed and no lock', async () => {
    start.mockResolvedValue({ url: 'http://127.0.0.1:9', token: 'fm_x', local: true });
    act(() => render(<Welcome />, root));
    await press('Start listening');
    expect(conn.value?.local).toBe(true);
    expect(active.value).not.toBeNull();
    expect(activeProfile.value).toMatchObject({ name: 'Me', lock: null });
  });
});
