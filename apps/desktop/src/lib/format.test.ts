import { describe, expect, it } from 'vitest';
import { fmtFormat, fmtLength, fmtTime, greeting } from './format';

describe('format', () => {
  it('formats times', () => {
    expect(fmtTime(257)).toBe('4:17');
    expect(fmtTime(3725)).toBe('1:02:05');
    expect(fmtTime(NaN)).toBe('0:00');
    expect(fmtLength(31 * 60000)).toBe('31 min');
    expect(fmtLength(72 * 60000)).toBe('1 hr 12 min');
  });
  it('formats audio formats like the mockup', () => {
    expect(fmtFormat({ codec: 'FLAC', bit_depth: 24, sample_rate: 96000, bitrate: 2900 })).toBe('FLAC 24/96');
    expect(fmtFormat({ codec: 'ALAC', bit_depth: 16, sample_rate: 44100, bitrate: 1010 })).toBe('ALAC 16/44');
    expect(fmtFormat({ codec: 'MP3', bit_depth: null, sample_rate: 44100, bitrate: 320 })).toBe('MP3 320');
    expect(fmtFormat({ codec: 'Opus', bit_depth: null, sample_rate: null, bitrate: null })).toBe('Opus');
  });
  it('greets', () => {
    expect(greeting(9)).toBe('Good morning');
    expect(greeting(14)).toBe('Good afternoon');
    expect(greeting(21)).toBe('Good evening');
  });
});
