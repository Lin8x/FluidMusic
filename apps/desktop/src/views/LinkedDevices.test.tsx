import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { ConfirmYou } from '../components/ConfirmYou';
import { Api, connKey, type LinkRequest, type LinkedDevice } from '../lib/api';
import { confirmItsYou, confirming } from '../lib/confirm';
import { api, conn } from '../lib/store';
import { LinkADevice, LinkNews, LinkedDevices, Qr } from './LinkedDevices';

let root: HTMLElement | null = null;
const mount = async (ui: preact.ComponentChild) => {
  if (root) render(null, root);
  root = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(root);
  await act(async () => render(ui, root!));
};
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent!.trim().startsWith(name))!;
const tap = (name: string) => act(async () => button(name).click());
const text = () => document.body.textContent!;

const code = { code: 'K7MQ-4XRD', seconds: 600, addresses: ['http://192.168.1.20:8920'], qr_rows: ['10', '01'] };
const old: LinkRequest = { id: 'old', name: 'Someone else', kind: 'phone', wants: 'full', digits: '000 000' };
const phone: LinkRequest = { id: 'new', name: 'Test phone', kind: 'phone', wants: 'full', digits: '417 902' };
const device: LinkedDevice = { id: 'd1', name: 'Test tablet', kind: 'phone', permission: 'full', key: 'Software key', approved_by: 'this server', added_at: 1, last_seen: null, route: null };

beforeEach(() => {
  vi.useFakeTimers();
  conn.value = { url: 'http://x', token: 'fm_x' };
});
afterEach(() => vi.useRealTimers());

describe('Link a device', () => {
  const start = async () => {
    const a = api.value!;
    a.newLinkCode = vi.fn().mockResolvedValue(code);
    a.linkRequests = vi.fn().mockResolvedValueOnce([old]).mockResolvedValue([old, phone]);
    a.approveLink = vi.fn().mockResolvedValue({ device: 'new' });
    a.denyLink = vi.fn().mockResolvedValue(undefined);
    await mount(<LinkADevice onClose={() => undefined} onLinked={() => undefined} />);
    expect(text()).not.toContain('K7MQ');
    await tap('Show the code');
    expect(text()).toContain('K7MQ-4XRD');
    // One that waited before this code was made isn't offered.
    expect(text()).not.toContain('Someone else');
    await act(async () => void (await vi.advanceTimersByTimeAsync(1600)));
    expect(text()).toContain('Link “Test phone”?');
    expect(text()).toContain('417 902');
    return a;
  };

  it('approves only after the number was compared', async () => {
    const a = await start();
    expect(a.approveLink).not.toHaveBeenCalled();
    await tap('Yes, it’s the same');
    expect(a.approveLink).toHaveBeenCalledWith('new', 'full');
    expect(text()).toContain('“Test phone” is linked');
  });

  it('links nothing when the number is different', async () => {
    const a = await start();
    await tap('No, it’s different');
    expect(a.denyLink).toHaveBeenCalledWith('new');
    expect(a.approveLink).not.toHaveBeenCalled();
    expect(text()).toContain('nothing was linked');
  });
});

it('draws the QR code dark on white, with a border', async () => {
  await mount(<Qr rows={['10', '01']} />);
  expect(document.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 10 10');
  expect(document.querySelector('path')!.getAttribute('d')).toBe('M4 4h1v1h-1zM5 5h1v1h-1z');
});

it('cuts off a lost device, and can undo it', async () => {
  const a = api.value!;
  a.linkedDevices = vi.fn().mockResolvedValue([device]);
  a.removeLinked = vi.fn().mockResolvedValue(undefined);
  a.restoreLinked = vi.fn().mockResolvedValue(undefined);
  await mount(<LinkedDevices />);
  await tap('Test tablet');
  await tap('I lost this device');
  expect(a.removeLinked).toHaveBeenCalledWith('d1');
  expect(text()).toContain('is cut off');
  await tap('Undo');
  expect(a.restoreLinked).toHaveBeenCalledWith('d1');
});

it('says once what another device did away from home', async () => {
  const was = conn.value;
  conn.value = { url: 'http://127.0.0.1:1', token: 'fm_x', linked: true };
  const a = api.value!;
  a.linkNews = vi.fn().mockResolvedValueOnce([{ at: 1, who: 'Test phone', what: 'deleted songs', away: true }]).mockResolvedValue([]);
  await mount(<LinkNews />);
  await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
  expect(text()).toContain('Test phone deleted songs');
  await tap('Done');
  window.dispatchEvent(new Event('focus'));
  await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
  expect(a.linkNews).toHaveBeenCalledTimes(2);
  expect(text()).not.toContain('deleted songs');
  conn.value = was;
});

describe('Confirm it’s you', () => {
  const linked = (status: number) => {
    const f = vi.fn(async (_: string, init: RequestInit) =>
      (init.headers as Record<string, string>)['X-Confirmed'] ? new Response('{}') : new Response('{"error":"confirm"}', { status }),
    );
    return { f, a: new Api({ url: 'http://127.0.0.1:1', token: 'fm_x', linked: true }, f as never) };
  };

  it('sends a risky call again once confirmed', async () => {
    await mount(<ConfirmYou />);
    const { f, a } = linked(428);
    const done = a.removeLinked('d1');
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(f).toHaveBeenCalledTimes(1);
    await tap('Confirm');
    await done;
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('sends nothing more when cancelled', async () => {
    await mount(<ConfirmYou />);
    const { f, a } = linked(428);
    const done = a.removeLinked('d1').catch((e) => e.status);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    await tap('Cancel');
    expect(await done).toBe(428);
    expect(f).toHaveBeenCalledTimes(1);
    expect(confirming.value).toBeNull();
  });

  it('asks once for two calls at the same time', () => {
    expect(confirmItsYou()).toBe(confirmItsYou());
    confirming.value!(false);
  });
});

it('files downloads under a name that stays when the port changes', () => {
  expect(connKey({ url: 'http://127.0.0.1:5', token: '', linked: true, key: 'http://d.linked' })).toBe('http://d.linked');
  expect(connKey({ url: 'http://x', token: '' })).toBe('http://x');
});
