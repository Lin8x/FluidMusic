import { describe, expect, it } from 'vitest';
import { artistKey, ownedCopy, ownedIndex, sameArtist, songKey, songOf, sourceKey } from './owned';

const lib = [
  { id: 1, title: 'Midnight Bloom', artist: 'Paper Lanterns', duration_ms: 200_000, source: null },
  { id: 2, title: 'Other', artist: 'Someone', duration_ms: 100_000, source: 'https://www.youtube.com/watch?v=abcdefghijk' },
  { id: 3, title: 'Jóga', artist: 'Björk', duration_ms: 300_000, source: null },
];

describe('songs you already have', () => {
  it('reads names without the noise, but keeps versions', () => {
    expect(songKey('Midnight Bloom (Official Video)')).toBe('midnight bloom');
    expect(songKey('Midnight Bloom [HD] - 2011 Remaster')).toBe('midnight bloom');
    expect(songKey('Midnight Bloom (Live)')).toBe('midnight bloom live');
    expect(artistKey('Paper Lanterns - Topic')).toBe('paper lanterns');
    expect(sameArtist('Björk', 'Bjork & Thom Yorke')).toBe(true);
    expect(sameArtist('Air', 'Airbag')).toBe(false);
  });

  it('knows a page however its address is written', () => {
    expect(sourceKey('https://youtu.be/abcdefghijk')).toBe('youtube:abcdefghijk');
    expect(sourceKey('https://music.youtube.com/watch?v=abcdefghijk&list=x')).toBe('youtube:abcdefghijk');
    expect(sourceKey('https://m.soundcloud.com/a/b/')).toBe(sourceKey('https://soundcloud.com/a/b?in=x'));
  });

  it('reads "Artist - Song" titles', () => {
    expect(songOf('Paper Lanterns - Midnight Bloom (Official Video)', 'PaperLanternsVEVO')).toEqual({ title: 'Midnight Bloom (Official Video)', artist: 'Paper Lanterns' });
    expect(songOf('Midnight Bloom', 'Paper Lanterns')).toEqual({ title: 'Midnight Bloom', artist: 'Paper Lanterns' });
  });

  it('finds your copy by page, or by name and artist', () => {
    const idx = ownedIndex(lib);
    expect(ownedCopy(idx, { url: 'https://youtu.be/abcdefghijk', title: 'whatever' })?.id).toBe(2);
    expect(ownedCopy(idx, { title: 'Paper Lanterns - Midnight Bloom (Official Video)', artist: 'Some Channel', duration_ms: 215_000 })?.id).toBe(1);
    expect(ownedCopy(idx, { title: 'Joga', artist: 'Bjork - Topic' })?.id).toBe(3);
    expect(ownedCopy(idx, { title: 'Midnight Bloom (Live)', artist: 'Paper Lanterns' })).toBeNull();
    expect(ownedCopy(idx, { title: 'Midnight Bloom', artist: 'Another Band' })).toBeNull();
    expect(ownedCopy(idx, { title: 'Midnight Bloom', artist: 'Paper Lanterns', duration_ms: 600_000 })).toBeNull();
  });
});
