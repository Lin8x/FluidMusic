import { describe, expect, it } from 'vitest';
import type { Track } from './api';
import { isInstrumental, isInstrumentalTrack, pickVocals } from './instrumental';

const says = (title: string, more: { artist?: string; album?: string; genre?: string } = {}) => isInstrumental({ title, ...more });

// The same names as Android's InstrumentalTest.kt and the iPhone app's InstrumentalTests.swift.
const YES = [
  'Low Tide (Instrumental)',
  'Low Tide - Instrumental',
  'Low Tide [Official Instrumental Version]',
  'LOW TIDE INSTRUMENTAL',
  'Instrumental #4',
  'Low Tide (Instrumentals)',
  'Marea (Versione Strumentale)',
  'Ebbe (Instrumentalversion)',
  'Low Tide (Inst.)',
  'Low Tide Inst.',
  'Low Tide (Inst. Ver.)',
  'Low Tide - Inst',
  'Low Tide (Karaoke)',
  'Low Tide - Karaoke',
  'Low Tide Karaoke Version',
  'Low Tide (Off Vocal)',
  'Low Tide ~off vocal ver.~',
  'Low Tide (No Vocals)',
  'Low Tide without vocals',
  'Low Tide (Backing Track)',
  'Low Tide (Minus One)',
  'Low Tide (MR)',
  'Dark Rain Type Beat',
  'Marea (Sin Voz)',
  '潮（カラオケ）',
  '潮 カラオケ',
  '潮 (インスト)',
  '潮 (オフボーカル)',
  '潮 (伴奏)',
  '썰물 (반주)',
  'Отлив (минусовка)',
  'Low Tide (feat. Okon) [Instrumental]',
];
const NO = [
  'Low Tide',
  'Karaoke',
  'Karaoke Queen',
  'Minus One',
  'Institute',
  'Instant Crush',
  'Instructions (Live)',
  'Mr Low Tide',
  'Playback',
  'Sin Voz',
  'Low Tide (Acapella)',
  'Low Tide (Vocals Only, No Instrumental)',
  'Low Tide (with Instrumental)',
  'Low Tide (Non-Instrumental Version)',
  'Low Tide (Karaoke with Vocals)',
  'Low Tide (feat. Instrumental Core)',
  'インストール',
  'Dub Be Good',
  'Low Tide (Piano Version)',
  '',
];

describe('instrumentals', () => {
  it.each(YES)('is one: %s', (t) => expect(says(t)).toBe(true));
  it.each(NO)('is not one: %s', (t) => expect(says(t)).toBe(false));

  it('knows a song called Karaoke from a karaoke version', () => {
    expect(says('Okon - Karaoke', { artist: 'Okon' })).toBe(false);
    expect(says('Low Tide - Karaoke', { artist: 'Okon' })).toBe(true);
    expect(says('Okon - Low Tide (Karaoke)', { artist: 'Okon' })).toBe(true);
  });

  it('goes by the genre and the album too', () => {
    expect(says('Low Tide', { genre: 'Instrumental Rock' })).toBe(true);
    expect(says('Low Tide', { genre: 'Folk' })).toBe(false);
    expect(says('Low Tide', { album: 'Harbour (Instrumentals)' })).toBe(true);
    expect(says('Low Tide', { album: 'Harbour - Instrumental Version' })).toBe(true);
    expect(says('Low Tide', { album: 'Harbour Instrumentals' })).toBe(true);
    // An album with both kinds says nothing about one song.
    expect(says('Low Tide', { album: 'Harbour + Instrumentals' })).toBe(false);
    expect(says('Low Tide', { album: 'Harbour (With Instrumentals)' })).toBe(false);
    expect(says('Low Tide (Acapella)', { album: 'Harbour (Instrumentals)' })).toBe(false);
  });

  it('filters for and against them, and leaves stations alone', () => {
    const t = (id: number, title: string, more: Partial<Track> = {}) => ({ id, title, artist: null, album: null, genre: null, ...more }) as Track;
    const list = [t(1, 'Low Tide'), t(2, 'Low Tide (Instrumental)')];
    expect(pickVocals(list, null)).toBe(list);
    expect(pickVocals(list, 'Only instrumentals').map((x) => x.id)).toEqual([2]);
    expect(pickVocals(list, 'No instrumentals').map((x) => x.id)).toEqual([1]);
    expect(isInstrumentalTrack(t(3, 'Instrumental FM', { radio: {} as Track['radio'] }))).toBe(false);
  });
});
