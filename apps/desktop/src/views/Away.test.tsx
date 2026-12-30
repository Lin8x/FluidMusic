import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import guideText from '../../../../guide/away.json?raw';
import type { AwayState, Guide } from '../lib/away';
import { api, conn } from '../lib/store';
import { AwayFromHome, ConnectAway } from './Away';

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
let root: HTMLElement | null = null;
const mount = async (ui: preact.ComponentChild) => {
  if (root) render(null, root);
  root = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(root);
  await act(async () => render(ui, root!));
  await settle();
};
const control = (name: string) => [...document.querySelectorAll<HTMLElement>('button, a')].find((b) => b.textContent!.trim().startsWith(name))!;
const tap = async (name: string) => {
  await act(async () => control(name).click());
  await settle();
};
const type = (v: string) =>
  act(async () => {
    const i = document.querySelector<HTMLInputElement>('.modal input')!;
    i.value = v;
    i.dispatchEvent(new Event('input', { bubbles: true }));
  });
const text = () => document.body.textContent!;
const none: AwayState = { ways: [], job: null, no_easy: null, container: false, home: [] };
const way = { kind: 'cloudflare' as const, name: 'Cloudflare', url: 'https://music-api.example.com', gate: true, working: true, problem: null };
const rows = ['A stranger is blocked', 'A linked device gets through'].map((what) => ({ ok: true, what, note: '' }));

const server = (st: AwayState) => {
  const a = api.value!;
  a.away = vi.fn().mockResolvedValue(st);
  a.awayGuide = vi.fn().mockResolvedValue(JSON.parse(guideText) as Guide);
  a.awayForget = vi.fn().mockResolvedValue(undefined);
  a.awayReady = vi.fn().mockResolvedValue({ target: 'x' });
  return a;
};

beforeEach(() => {
  vi.useFakeTimers();
  conn.value = { url: 'http://x', token: 'fm_x' };
});
afterEach(() => vi.useRealTimers());

it('sets Cloudflare up, and shows what it adds before it does', async () => {
  const a = server(none);
  a.awayToken = vi.fn().mockResolvedValue({ domains: ['example.com', 'example.net'], more: false });
  a.awayDomain = vi.fn().mockResolvedValue({ host: 'music-api.example.net' });
  a.awayKey = vi.fn().mockResolvedValueOnce({ more: true }).mockResolvedValue({ more: false });
  a.awayStart = vi.fn().mockResolvedValue(undefined);
  a.awayTest = vi.fn().mockResolvedValue(rows);
  const done = vi.fn();
  await mount(<ConnectAway onClose={done} />);
  await tap('My passkey is on');
  await tap('I copied it');
  expect(document.querySelector<HTMLInputElement>('.modal input')!.type).toBe('password');
  await type('the-setup-token');
  await tap('Continue');
  expect(a.awayToken).toHaveBeenCalledWith('the-setup-token');
  await tap('example.net');
  await tap('Continue');
  expect(a.awayDomain).toHaveBeenCalledWith('example.net');
  // A key that can do too much is only kept when asked again.
  await type('the-small-key');
  await tap('Continue');
  expect(text()).toContain('can do more than it needs to');
  await type('a-smaller-key');
  await tap('Continue');
  expect(a.awayKey).toHaveBeenLastCalledWith('example.net', 'a-smaller-key', false);
  expect(text()).toContain('music-api.example.net');
  expect(text()).toContain('Nothing else in your account is changed');
  expect(a.awayStart).not.toHaveBeenCalled();
  a.away = vi.fn().mockResolvedValue({ ...none, ways: [way], job: { step: 'connect', gate: true, done: true, problem: null } });
  await tap('Set it up');
  expect(a.awayStart).toHaveBeenCalledWith('example.net', 'music-api.example.net', true);
  await tap('Test it');
  expect(a.awayTest).toHaveBeenCalledWith('cloudflare', true);
  expect(text()).toContain('A stranger is blocked');
  await tap('Continue');
  expect(text()).toContain('Now delete the setup token');
  await tap('I’ll do it later');
  expect(a.awayForget).toHaveBeenCalled();
  expect(text()).toContain('You can now use FluidMusic anywhere');
});

it('goes back to the token when the server forgot it', async () => {
  const a = server(none);
  a.awayToken = vi.fn().mockResolvedValue({ domains: ['example.com'], more: false });
  a.awayDomain = vi.fn().mockRejectedValue(Object.assign(new Error('Paste it again.'), { status: 410 }));
  await mount(<ConnectAway onClose={() => undefined} />);
  await tap('My passkey is on');
  await tap('I copied it');
  await type('the-setup-token');
  await tap('Continue');
  await tap('Continue');
  expect(text()).toContain('Paste your setup token');
  expect(document.querySelector<HTMLInputElement>('.modal input')!.value).toBe('');
});

it('walks through another way, and adds its address only when it checks out', async () => {
  const a = server({ ...none, no_easy: 'It can’t.' });
  a.awayAdd = vi.fn().mockRejectedValueOnce(new Error('Nothing answers there yet.')).mockResolvedValue(undefined);
  await mount(<ConnectAway onClose={() => undefined} />);
  expect(control('Cloudflare Recommended')).toBeUndefined();
  await tap('Another tunnel');
  await tap('Continue');
  await tap('Start');
  expect(a.awayReady).toHaveBeenCalled();
  await tap('Next');
  await type('https://x.example.com');
  await tap('Check and add');
  expect(text()).toContain('Nothing answers there yet.');
  await tap('Check and add');
  expect(a.awayAdd).toHaveBeenLastCalledWith('other', 'https://x.example.com');
  expect(text()).toContain('You can now use FluidMusic anywhere');
});

it('turns a way off, and says what stays at the provider', async () => {
  const a = server({ ...none, ways: [way] });
  a.awayOff = vi.fn().mockResolvedValue({ left: { tunnel: 'FluidMusic 2', address: 'music-api.example.com', gate: true } });
  await mount(<AwayFromHome />);
  await tap('Manage');
  await tap('Turn off');
  expect(a.awayOff).not.toHaveBeenCalled();
  await tap('Turn off');
  expect(a.awayOff).toHaveBeenCalledWith('cloudflare');
  expect(text()).toContain('“FluidMusic 2”');
});

it('shows nothing where it can’t be set up', async () => {
  api.value!.away = vi.fn().mockRejectedValue(new Error('no'));
  await mount(<AwayFromHome />);
  expect(root!.textContent).toBe('');
});
