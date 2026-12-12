import { describe, expect, it } from 'vitest';
import { netStateOf } from './net';

describe('network state', () => {
  it('tells no internet apart from a server that is down', () => {
    expect(netStateOf(true, 'ok')).toBe('ok');
    expect(netStateOf(false, 'ok')).toBe('no-internet-server');
    expect(netStateOf(false, 'offline')).toBe('no-connection');
    expect(netStateOf(true, 'offline')).toBe('server-down');
  });
});
