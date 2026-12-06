import { describe, expect, it } from 'vitest';
import { classifyOutput } from './player';

describe('outputs', () => {
  it('classifies OS output names', () => {
    expect(classifyOutput('Pebble Buds (Bluetooth)')).toBe('bluetooth');
    expect(classifyOutput('AirPods Pro')).toBe('bluetooth');
    expect(classifyOutput('Headphones (Realtek)')).toBe('headphones');
    expect(classifyOutput('HDMI / DisplayPort 1')).toBe('hdmi');
    expect(classifyOutput('Speakers (USB Audio)')).toBe('speaker');
    expect(classifyOutput('Line out')).toBe('other');
  });
});
