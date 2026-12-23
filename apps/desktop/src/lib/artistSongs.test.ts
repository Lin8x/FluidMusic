import { describe, expect, it } from 'vitest';
import { alreadyHave, bareTitle, creditable, eachOnce, isBy } from './artistSongs';

describe('adding songs to an artist', () => {
  it('reads song names without versions and accents', () => {
    expect(bareTitle('Jóga (Live at Royal Opera)')).toBe('joga');
    expect(bareTitle('Here Comes the Sun - 2019 Remaster')).toBe('here comes the sun');
  });

  it('keeps only results by the artist', () => {
    expect(isBy('Björk', 'Bjork', 'Army of Me')).toBe(true);
    expect(isBy('Björk', 'Björk & Thom Yorke', 'I\'ve Seen It All')).toBe(true);
    expect(isBy('Björk', 'Some Channel', 'Björk - Hyperballad (Official Video)')).toBe(true);
    expect(isBy('Björk', 'Covers Inc', 'Hyperballad (Björk cover)')).toBe(false);
    expect(isBy('Air', 'Airbag', 'Song')).toBe(false);
  });

  it('leaves out songs you already have', () => {
    const owned = ['Army of Me', 'Jóga'];
    expect(alreadyHave(owned, 'Army of Me (Remastered)')).toBe(true);
    expect(alreadyHave(owned, 'Joga')).toBe(true);
    expect(alreadyHave(owned, 'Hyperballad')).toBe(false);
  });

  it('offers your songs that are not by the artist yet', () => {
    const all = [
      { id: 1, title: 'Rain', artist: 'Björk', album: 'Post' },
      { id: 2, title: 'Rain', artist: null, album: 'Demos' },
      { id: 3, title: 'Sun', artist: 'bjork', album: null },
      { id: 4, title: 'Wind', artist: 'Other', album: 'Demos' },
    ];
    expect(creditable(all, 'Björk', '').map((t) => t.id)).toEqual([2, 3, 4]);
    const both = { id: 5, title: 'Dawn', artist: 'Other, Björk', artists: [{ id: 1, name: 'Other' }, { id: 2, name: 'Björk' }], album: null };
    expect(creditable([both], 'Björk', '')).toEqual([]);
    expect(creditable(all, 'Björk', 'demos rain').map((t) => t.id)).toEqual([2]);
  });

  it('lists a song once, whatever videos it has, and keeps its live version', () => {
    const list = ['Rain', 'Björk - Rain (Official Video)', 'Rain (Lyrics)', 'Rain (Live)', 'Sun'].map((title) => ({ title, artist: 'Björk' }));
    expect(eachOnce(list).map((x) => x.title)).toEqual(['Rain', 'Rain (Live)', 'Sun']);
  });
});
