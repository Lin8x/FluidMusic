import { describe, expect, it } from 'vitest';
import { parseGain, readTags } from './tags';

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of p) {
    out.set(a, o);
    o += a.length;
  }
  return out;
};
const u32le = (n: number) => Uint8Array.of(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255);
const u32be = (n: number) => Uint8Array.of((n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255);

function vorbis(pairs: string[]) {
  return cat(u32le(4), enc('test'), u32le(pairs.length), ...pairs.flatMap((p) => [u32le(enc(p).length), enc(p)]));
}

describe('browser tag reader', () => {
  it('reads FLAC', () => {
    // STREAMINFO: 44100 Hz, 16 bit, 2 channels, 441000 samples (10 s).
    const si = new Uint8Array(34);
    const rate = 44100, ch = 2 - 1, bits = 16 - 1, samples = 441000;
    si[10] = (rate >> 12) & 0xff;
    si[11] = (rate >> 4) & 0xff;
    si[12] = ((rate & 0xf) << 4) | (ch << 1) | (bits >> 4);
    si[13] = ((bits & 0xf) << 4) | 0;
    si.set(u32be(samples), 14);
    const vc = vorbis(['TITLE=Low Tide Letters', 'ARTIST=Harbor Lights', 'ALBUM=Salt & Static', 'TRACKNUMBER=3/8', 'DATE=2026-03-01', 'REPLAYGAIN_TRACK_GAIN=-7.32 dB']);
    const block = (type: number, last: boolean, body: Uint8Array) => cat(Uint8Array.of((last ? 0x80 : 0) | type, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255), body);
    const file = cat(enc('fLaC'), block(0, false, si), block(4, true, vc), new Uint8Array(100));
    const t = readTags('x.flac', file, file, 1_000_000);
    expect(t).toMatchObject({ codec: 'FLAC', title: 'Low Tide Letters', artist: 'Harbor Lights', album: 'Salt & Static', track_no: 3, year: 2026, sample_rate: 44100, bit_depth: 16, duration_ms: 10000, gain_track: -732 });
  });

  it('reads MP3 ID3v2.3 and a CBR length', () => {
    const frame = (id: string, text: string) => {
      const body = cat(Uint8Array.of(3), enc(text));
      return cat(enc(id), u32be(body.length), Uint8Array.of(0, 0), body);
    };
    const frames = cat(frame('TIT2', 'Woodsmoke'), frame('TPE1', 'Juniper Vale'), frame('TRCK', '2'), frame('TYER', '2025'));
    const sz = frames.length;
    const hdr = cat(enc('ID3'), Uint8Array.of(3, 0, 0, (sz >> 21) & 127, (sz >> 14) & 127, (sz >> 7) & 127, sz & 127));
    // A 128 kbit/s MPEG-1 Layer III frame header at 44.1 kHz.
    const mpeg = Uint8Array.of(0xff, 0xfb, 0x90, 0x00, ...new Array(200).fill(0));
    const file = cat(hdr, frames, mpeg);
    const size = file.length - (hdr.length + frames.length) + 16000 * 10; // about 10 s of audio
    const t = readTags('x.mp3', file, file, hdr.length + frames.length + 160000);
    expect(t).toMatchObject({ codec: 'MP3', title: 'Woodsmoke', artist: 'Juniper Vale', track_no: 2, year: 2025, sample_rate: 44100 });
    expect(Math.round(t.duration_ms / 1000)).toBe(10);
    void size;
  });

  it('reads WAV and uses the file name for a title', () => {
    const fmt = cat(enc('fmt '), u32le(16), Uint8Array.of(1, 0, 2, 0), u32le(44100), u32le(176400), Uint8Array.of(4, 0, 16, 0));
    const data = cat(enc('data'), u32le(176400 * 2));
    const file = cat(enc('RIFF'), u32le(0), enc('WAVE'), fmt, data);
    const t = readTags('07 Kitchen Light.wav', file, file, file.length + 176400 * 2);
    expect(t).toMatchObject({ codec: 'PCM', title: 'Kitchen Light', duration_ms: 2000, sample_rate: 44100, bit_depth: 16 });
  });

  it('reads MP4 ilst and mvhd', () => {
    const box = (type: string, ...body: Uint8Array[]) => {
      const b = cat(...body);
      // Box types are single bytes (latin-1), like the 0xA9 in ©nam.
      return cat(u32be(b.length + 8), Uint8Array.from(type, (c) => c.charCodeAt(0)), b);
    };
    const data = (kind: number, payload: Uint8Array) => box('data', u32be(kind), u32be(0), payload);
    const mvhd = box('mvhd', Uint8Array.of(0, 0, 0, 0), u32be(0), u32be(0), u32be(1000), u32be(42_000), new Uint8Array(80));
    const ilst = box('ilst', box('©nam', data(1, enc('Grid Lines'))), box('©ART', data(1, enc('Northbound Static'))), box('trkn', data(0, Uint8Array.of(0, 0, 0, 2, 0, 6, 0, 0))));
    const meta = box('meta', u32be(0), ilst);
    const file = cat(box('ftyp', enc('M4A '), u32be(0)), box('moov', mvhd, box('udta', meta)));
    const t = readTags('x.m4a', file, file, 336_000);
    expect(t).toMatchObject({ codec: 'AAC', title: 'Grid Lines', artist: 'Northbound Static', track_no: 2, duration_ms: 42000 });
  });

  it('parses ReplayGain', () => {
    expect(parseGain('-7.32 dB')).toBe(-732);
    expect(parseGain('+1.5 dB')).toBe(150);
    expect(parseGain('loud')).toBeNull();
  });
});
