// Reads tags and length from audio files in the browser, for the library that
// lives in the browser when there's no server. Covers MP3 (ID3v2 + Xing/Info or
// CBR estimate), FLAC (Vorbis comments, STREAMINFO, PICTURE), MP4/M4A (ilst,
// mvhd), Ogg Vorbis/Opus (comments, last granule) and WAV. Only `head` (the
// first bytes) and `tail` (the last bytes) of the file are needed.

export interface Tags {
  title: string | null;
  artist: string | null;
  album: string | null;
  album_artist: string | null;
  track_no: number | null;
  disc_no: number | null;
  year: number | null;
  genre: string | null;
  duration_ms: number;
  codec: string;
  sample_rate: number | null;
  bit_depth: number | null;
  bitrate: number | null;
  gain_track: number | null;
  gain_album: number | null;
  lyrics: string | null;
  picture: { mime: string; data: Uint8Array } | null;
}

export const HEAD_BYTES = 2 * 1024 * 1024;
export const TAIL_BYTES = 64 * 1024;

const empty = (codec: string): Tags => ({
  title: null, artist: null, album: null, album_artist: null, track_no: null, disc_no: null, year: null,
  genre: null, duration_ms: 0, codec, sample_rate: null, bit_depth: null, bitrate: null,
  gain_track: null, gain_album: null, lyrics: null, picture: null,
});

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const utf8 = (b: Uint8Array) => new TextDecoder('utf-8').decode(b);
const clean = (s: string | null | undefined) => {
  const v = (s ?? '').replace(/\0+$/g, '').trim();
  return v ? v : null;
};
const num = (s: string | null | undefined) => {
  const n = parseInt((s ?? '').split('/')[0], 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** "-7.32 dB" → -732 (hundredths of a dB). */
export function parseGain(s: string | null | undefined): number | null {
  const v = parseFloat((s ?? '').replace(/[^0-9+.-]/g, ''));
  return Number.isFinite(v) && Math.abs(v) < 60 ? Math.round(v * 100) : null;
}

/** Fills the common fields from Vorbis-style KEY=value pairs. */
function applyPairs(t: Tags, get: (k: string) => string | null) {
  t.title = clean(get('TITLE'));
  t.artist = clean(get('ARTIST'));
  t.album = clean(get('ALBUM'));
  t.album_artist = clean(get('ALBUMARTIST') ?? get('ALBUM ARTIST'));
  t.track_no = num(get('TRACKNUMBER'));
  t.disc_no = num(get('DISCNUMBER'));
  t.year = num((get('DATE') ?? get('YEAR') ?? '').slice(0, 4));
  t.genre = clean(get('GENRE'));
  t.gain_track = parseGain(get('REPLAYGAIN_TRACK_GAIN'));
  t.gain_album = parseGain(get('REPLAYGAIN_ALBUM_GAIN'));
  const r128 = get('R128_TRACK_GAIN');
  if (t.gain_track === null && r128) t.gain_track = Math.round((parseInt(r128, 10) / 256) * 100) + 500;
  t.lyrics = clean(get('LYRICS') ?? get('UNSYNCEDLYRICS'));
}

function vorbisComments(b: Uint8Array, off: number): Map<string, string> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const m = new Map<string, string>();
  const vendor = v.getUint32(off, true);
  let p = off + 4 + vendor;
  const n = v.getUint32(p, true);
  p += 4;
  for (let i = 0; i < n && p + 4 <= b.length; i++) {
    const len = v.getUint32(p, true);
    p += 4;
    const s = utf8(b.subarray(p, p + len));
    p += len;
    const eq = s.indexOf('=');
    if (eq > 0) {
      const k = s.slice(0, eq).toUpperCase();
      if (!m.has(k)) m.set(k, s.slice(eq + 1));
    }
  }
  return m;
}

/** A FLAC/Vorbis METADATA_BLOCK_PICTURE structure. */
function flacPicture(b: Uint8Array): Tags['picture'] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 4;
  const ml = v.getUint32(p);
  const mime = latin1(b.subarray(p + 4, p + 4 + ml));
  p += 4 + ml;
  const dl = v.getUint32(p);
  p += 4 + dl + 16;
  const len = v.getUint32(p);
  return { mime: mime || 'image/jpeg', data: b.slice(p + 4, p + 4 + len) };
}

function flac(head: Uint8Array, size: number): Tags {
  const t = empty('FLAC');
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let p = 4;
  let last = false;
  while (!last && p + 4 <= head.length) {
    const hdr = head[p];
    last = (hdr & 0x80) !== 0;
    const type = hdr & 0x7f;
    const len = (head[p + 1] << 16) | (head[p + 2] << 8) | head[p + 3];
    const body = head.subarray(p + 4, p + 4 + len);
    if (type === 0 && body.length >= 18) {
      const rate = (body[10] << 12) | (body[11] << 4) | (body[12] >> 4);
      const bits = (((body[12] & 1) << 4) | (body[13] >> 4)) + 1;
      const samples = (body[13] & 0x0f) * 2 ** 32 + new DataView(body.buffer, body.byteOffset + 14, 4).getUint32(0);
      t.sample_rate = rate;
      t.bit_depth = bits;
      if (rate) t.duration_ms = Math.round((samples / rate) * 1000);
    } else if (type === 4 && body.length === len) {
      const m = vorbisComments(body, 0);
      applyPairs(t, (k) => m.get(k) ?? null);
    } else if (type === 6 && body.length === len && !t.picture) {
      t.picture = flacPicture(body);
    }
    p += 4 + len;
  }
  if (t.duration_ms) t.bitrate = Math.round((size * 8) / t.duration_ms);
  void v;
  return t;
}

// ---------- MP3 ----------

const ID3_MAP: Record<string, keyof Tags> = { TIT2: 'title', TPE1: 'artist', TALB: 'album', TPE2: 'album_artist', TCON: 'genre' };

function syncsafe(b: Uint8Array, p: number) {
  return (b[p] << 21) | (b[p + 1] << 14) | (b[p + 2] << 7) | b[p + 3];
}

function id3Text(b: Uint8Array): string {
  const enc = b[0];
  const body = b.subarray(1);
  if (enc === 1 || enc === 2) {
    const le = enc === 1 ? !(body[0] === 0xfe && body[1] === 0xff) : false;
    const start = enc === 1 ? 2 : 0;
    return new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(body.subarray(start)).replace(/\0+$/, '');
  }
  return enc === 3 ? utf8(body).replace(/\0+$/, '') : latin1(body).replace(/\0+$/, '');
}

function id3(head: Uint8Array, t: Tags): number {
  if (latin1(head.subarray(0, 3)) !== 'ID3') return 0;
  const ver = head[3];
  const size = syncsafe(head, 6) + 10;
  let p = 10;
  if (head[5] & 0x40) p += ver === 4 ? syncsafe(head, 10) : new DataView(head.buffer, head.byteOffset + 10, 4).getUint32(0) + 4;
  while (p + 10 < Math.min(size, head.length)) {
    const id = latin1(head.subarray(p, p + 4));
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const len = ver === 4 ? syncsafe(head, p + 4) : new DataView(head.buffer, head.byteOffset + p + 4, 4).getUint32(0);
    const body = head.subarray(p + 10, p + 10 + len);
    if (ID3_MAP[id]) (t as unknown as Record<string, string | null>)[ID3_MAP[id]] = clean(id3Text(body));
    else if (id === 'TRCK') t.track_no = num(id3Text(body));
    else if (id === 'TPOS') t.disc_no = num(id3Text(body));
    else if (id === 'TYER' || id === 'TDRC') t.year = num(id3Text(body).slice(0, 4));
    else if (id === 'TXXX') {
      const s = id3Text(body);
      const [k, val] = s.split('\0');
      if (/replaygain_track_gain/i.test(k ?? '')) t.gain_track = parseGain(val);
      if (/replaygain_album_gain/i.test(k ?? '')) t.gain_album = parseGain(val);
    } else if (id === 'USLT' && body.length > 4) {
      const enc = body[0];
      const rest = body.subarray(4);
      const z = enc === 1 || enc === 2 ? findDoubleZero(rest) + 2 : rest.indexOf(0) + 1;
      t.lyrics = clean(id3Text(Uint8Array.of(enc, ...rest.subarray(z))));
    } else if (id === 'APIC' && !t.picture && body.length > 4) {
      const enc = body[0];
      const mEnd = body.indexOf(0, 1);
      const mime = latin1(body.subarray(1, mEnd)) || 'image/jpeg';
      let q = mEnd + 2;
      q = enc === 1 || enc === 2 ? q + findDoubleZero(body.subarray(q)) + 2 : body.indexOf(0, q) + 1;
      t.picture = { mime: mime.includes('/') ? mime : `image/${mime.toLowerCase()}`, data: body.slice(q) };
    }
    p += 10 + len;
  }
  return size;
}

function findDoubleZero(b: Uint8Array) {
  for (let i = 0; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i;
  return b.length;
}

const MP3_RATES = [
  [11025, 12000, 8000],
  [0, 0, 0],
  [22050, 24000, 16000],
  [44100, 48000, 32000],
];
const MP3_KBPS_V1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_KBPS_V2L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

function mp3(head: Uint8Array, size: number): Tags {
  const t = empty('MP3');
  const tagEnd = id3(head, t);
  let p = tagEnd;
  while (p + 4 < head.length && !(head[p] === 0xff && (head[p + 1] & 0xe0) === 0xe0)) p++;
  if (p + 4 >= head.length) return t;
  const verBits = (head[p + 1] >> 3) & 3;
  const rate = MP3_RATES[verBits]?.[(head[p + 2] >> 2) & 3] ?? 0;
  const kbps = (verBits === 3 ? MP3_KBPS_V1L3 : MP3_KBPS_V2L3)[head[p + 2] >> 4] ?? 0;
  const mono = (head[p + 3] >> 6) === 3;
  t.sample_rate = rate || null;
  const side = verBits === 3 ? (mono ? 17 : 32) : mono ? 9 : 17;
  const x = p + 4 + side;
  const tag = latin1(head.subarray(x, x + 4));
  if ((tag === 'Xing' || tag === 'Info') && rate) {
    const flags = new DataView(head.buffer, head.byteOffset + x + 4, 4).getUint32(0);
    if (flags & 1) {
      const frames = new DataView(head.buffer, head.byteOffset + x + 8, 4).getUint32(0);
      const per = verBits === 3 ? 1152 : 576;
      t.duration_ms = Math.round(((frames * per) / rate) * 1000);
    }
  }
  if (!t.duration_ms && kbps) t.duration_ms = Math.round(((size - tagEnd) * 8) / kbps);
  t.bitrate = t.duration_ms ? Math.round(((size - tagEnd) * 8) / t.duration_ms) : kbps || null;
  return t;
}

// ---------- MP4 ----------

function boxes(b: Uint8Array, start: number, end: number, visit: (type: string, s: number, e: number) => void) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = start;
  while (p + 8 <= end) {
    let len = v.getUint32(p);
    const type = latin1(b.subarray(p + 4, p + 8));
    let hdr = 8;
    if (len === 1 && p + 16 <= end) {
      len = Number(v.getBigUint64(p + 8));
      hdr = 16;
    }
    if (len === 0) len = end - p;
    if (len < hdr) break;
    visit(type, p + hdr, Math.min(p + len, end));
    p += len;
  }
}

function mp4(head: Uint8Array, tail: Uint8Array, size: number): Tags {
  const t = empty('AAC');
  const read = (b: Uint8Array) => {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    boxes(b, 0, b.length, (type, s, e) => {
      if (type !== 'moov') return;
      boxes(b, s, e, (t2, s2, e2) => {
        if (t2 === 'mvhd') {
          const ver = b[s2];
          const scale = v.getUint32(s2 + (ver === 1 ? 20 : 12));
          const dur = ver === 1 ? Number(v.getBigUint64(s2 + 24)) : v.getUint32(s2 + 16);
          if (scale) t.duration_ms = Math.round((dur / scale) * 1000);
        }
        if (t2 === 'trak') {
          const s3 = latin1(b.subarray(s2, e2));
          if (s3.includes('alac')) t.codec = 'ALAC';
        }
        if (t2 !== 'udta') return;
        boxes(b, s2, e2, (t3, s3, e3) => {
          if (t3 !== 'meta') return;
          boxes(b, s3 + 4, e3, (t4, s4, e4) => {
            if (t4 !== 'ilst') return;
            boxes(b, s4, e4, (key, s5, e5) => {
              let freeName = '';
              boxes(b, s5, e5, (dt, s6, e6) => {
                if (dt === 'name') freeName = utf8(b.subarray(s6 + 4, e6));
                if (dt !== 'data') return;
                const kind = v.getUint32(s6) & 0xffffff;
                const data = b.subarray(s6 + 8, e6);
                const str = () => clean(utf8(data));
                switch (key) {
                  case '©nam': t.title = str(); break;
                  case '©ART': t.artist = str(); break;
                  case '©alb': t.album = str(); break;
                  case 'aART': t.album_artist = str(); break;
                  case '©gen': t.genre = str(); break;
                  case '©day': t.year = num((str() ?? '').slice(0, 4)); break;
                  case '©lyr': t.lyrics = str(); break;
                  case 'trkn': t.track_no = data.length >= 4 ? (data[2] << 8) | data[3] || null : null; break;
                  case 'disk': t.disc_no = data.length >= 4 ? (data[2] << 8) | data[3] || null : null; break;
                  case 'covr':
                    if (!t.picture) t.picture = { mime: kind === 14 ? 'image/png' : 'image/jpeg', data: data.slice() };
                    break;
                  case '----':
                    if (/replaygain_track_gain/i.test(freeName)) t.gain_track = parseGain(str());
                    if (/replaygain_album_gain/i.test(freeName)) t.gain_album = parseGain(str());
                    break;
                }
              });
            });
          });
        });
      });
    });
  };
  read(head);
  // "moov" can be at the end of the file.
  if (!t.duration_ms) {
    const i = latin1(tail).indexOf('moov');
    if (i >= 4) read(tail.subarray(i - 4));
  }
  if (t.duration_ms) t.bitrate = Math.round((size * 8) / t.duration_ms);
  return t;
}

// ---------- Ogg ----------

function ogg(head: Uint8Array, tail: Uint8Array, size: number): Tags {
  const s = latin1(head.subarray(0, 4096));
  const opus = s.includes('OpusHead');
  const t = empty(opus ? 'Opus' : 'Vorbis');
  let rate = 48000;
  if (!opus) {
    const i = s.indexOf('\x01vorbis');
    if (i >= 0) rate = new DataView(head.buffer, head.byteOffset + i + 12, 4).getUint32(0, true);
  }
  t.sample_rate = rate;
  const tagAt = opus ? latin1(head).indexOf('OpusTags') : latin1(head).indexOf('\x03vorbis');
  if (tagAt >= 0) {
    try {
      const m = vorbisComments(head, tagAt + (opus ? 8 : 7));
      applyPairs(t, (k) => m.get(k) ?? null);
      const pic = m.get('METADATA_BLOCK_PICTURE');
      if (pic) t.picture = flacPicture(Uint8Array.from(atob(pic), (c) => c.charCodeAt(0)));
    } catch {
      /* comments cut off by the head size */
    }
  }
  // Duration from the last page's granule position.
  const ts = latin1(tail);
  const last = ts.lastIndexOf('OggS');
  if (last >= 0 && last + 14 <= tail.length) {
    const g = Number(new DataView(tail.buffer, tail.byteOffset + last + 6, 8).getBigUint64(0, true));
    const pre = opus ? new DataView(head.buffer, head.byteOffset + s.indexOf('OpusHead') + 10, 2).getUint16(0, true) : 0;
    if (g > 0) t.duration_ms = Math.round(((g - pre) / rate) * 1000);
  }
  if (t.duration_ms) t.bitrate = Math.round((size * 8) / t.duration_ms);
  return t;
}

function wav(head: Uint8Array, size: number): Tags {
  const t = empty('PCM');
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let p = 12;
  let byteRate = 0;
  while (p + 8 <= head.length) {
    const id = latin1(head.subarray(p, p + 4));
    const len = v.getUint32(p + 4, true);
    if (id === 'fmt ') {
      t.sample_rate = v.getUint32(p + 12, true);
      byteRate = v.getUint32(p + 16, true);
      t.bit_depth = v.getUint16(p + 22, true);
    }
    if (id === 'data') {
      if (byteRate) t.duration_ms = Math.round((Math.min(len, size - p - 8) / byteRate) * 1000);
      break;
    }
    p += 8 + len + (len & 1);
  }
  if (t.duration_ms) t.bitrate = Math.round((size * 8) / t.duration_ms);
  return t;
}

export const AUDIO_EXT = ['flac', 'm4a', 'mp3', 'ogg', 'opus', 'wav'];

/** Reads a file's tags from its first and last bytes. */
export function readTags(name: string, head: Uint8Array, tail: Uint8Array, size: number): Tags {
  const magic = latin1(head.subarray(0, 12));
  let t: Tags;
  if (magic.startsWith('fLaC')) t = flac(head, size);
  else if (magic.startsWith('OggS')) t = ogg(head, tail, size);
  else if (magic.startsWith('RIFF') && magic.slice(8, 12) === 'WAVE') t = wav(head, size);
  else if (magic.slice(4, 8) === 'ftyp') t = mp4(head, tail, size);
  else t = mp3(head, size);
  if (!t.title) t.title = name.replace(/\.[^.]+$/, '').replace(/^\d+[\s.-]+/, '');
  return t;
}
