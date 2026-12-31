import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { errText } from '../components/InfoPanel';
import type { NearbyDevice } from '../lib/nearby';
import { syncServer } from '../lib/store';
import { NearbySync } from './NearbySync';

const lib = vi.hoisted(() => ({
  approveNearby: vi.fn(),
  askNearby: vi.fn(),
  beVisible: vi.fn(),
  cancelNearby: vi.fn(),
  findNearby: vi.fn(),
  finishNearby: vi.fn(),
}));
vi.mock('../lib/nearby', () => lib);
vi.mock('../lib/linking', async (real) => ({ ...(await real<object>()), deviceName: () => Promise.resolve('den') }));

const phone: NearbyDevice = { id: 'p', name: 'Mira’s phone', url: 'http://192.168.1.7:8920', version: '1', app: true, reachable: true };
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const text = () => document.body.textContent!;
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent!.includes(name))!;
const tap = async (name: string) => {
  await act(async () => button(name).click());
  await settle();
};
let root: HTMLElement;
const mount = async (fresh = false) => {
  await act(async () => render(<NearbySync fresh={fresh} />, root));
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers();
  for (const f of Object.values(lib)) f.mockReset();
  lib.beVisible.mockResolvedValue([]);
  lib.findNearby.mockResolvedValue([phone]);
  syncServer.value = null;
  root = document.createElement('div');
  document.body.replaceChildren(root);
});
afterEach(() => {
  render(null, root);
  vi.useRealTimers();
});

it('finds a device, shows the digits and waits for the yes there', async () => {
  let yes = (_: string) => {};
  lib.askNearby.mockResolvedValue('482 913');
  lib.finishNearby.mockReturnValue(new Promise<string>((r) => (yes = r)));
  await mount();
  await tap('Mira’s phone');
  expect(lib.askNearby).toHaveBeenCalledWith(phone);
  expect(text()).toContain('482 913');
  await act(async () => yes('Mira’s phone'));
  expect(text()).not.toContain('482 913');
});

it('sends you to the other side when a firewall blocks this one', async () => {
  lib.findNearby.mockResolvedValue([{ ...phone, reachable: false }]);
  await mount();
  expect(button('Mira’s phone').disabled).toBe(true);
  expect(text()).toContain('Choose “den” on “Mira’s phone” instead');
});

it('leaves servers out, and says what to check when nothing is found', async () => {
  lib.findNearby.mockResolvedValue([{ ...phone, app: false }]);
  await mount();
  expect(button('Mira’s phone')).toBeUndefined();
  await settle(60_000);
  expect(text()).toContain('guest network');
  expect(lib.findNearby).toHaveBeenCalledTimes(10);
  await tap('Look again');
  expect(lib.findNearby).toHaveBeenCalledTimes(11);
});

it('asks before a device joins, and says why it failed', async () => {
  const r = { id: 'r', name: 'Tablet', kind: 'tablet', wants: 'sync', digits: '100 200' };
  lib.beVisible.mockResolvedValue([r]);
  lib.approveNearby.mockRejectedValueOnce(new Error('It stopped answering')).mockResolvedValue(undefined);
  await mount();
  expect(text()).toContain('Sync with “Tablet”?');
  expect(text()).toContain('100 200');
  await tap('Yes, it’s the same');
  expect(text()).toContain(errText(new Error('It stopped answering')));
  await tap('Yes, it’s the same');
  await settle(5000);
  expect(text()).not.toContain('Sync with “Tablet”?');
});

it('a new device only looks: it has nothing to share yet', async () => {
  await mount(true);
  expect(lib.beVisible).not.toHaveBeenCalled();
  expect(text()).toContain('Mira’s phone');
});
