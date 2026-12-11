import { describe, expect, it } from 'vitest';
import { folderName, folderState, guessOs, permissionNote, rowsFromFolders, sourcesSummary } from './sources';

describe('music sources', () => {
  it('names folders by their last part', () => {
    expect(folderName('/home/sam/Music')).toBe('Music');
    expect(folderName('/home/sam/Music/')).toBe('Music');
    expect(folderName('C:\\Users\\sam\\Music')).toBe('Music');
    expect(folderName('/')).toBe('/');
  });

  it('tells reading, empty, missing and blocked folders apart', () => {
    expect(folderState({ exists: false, songs: 0 }, false)).toBe('missing');
    expect(folderState({ exists: true, readable: false, songs: 0 }, true)).toBe('blocked');
    expect(folderState({ exists: true, songs: 0 }, true)).toBe('scanning');
    expect(folderState({ exists: true, songs: 0 }, false)).toBe('empty');
    expect(folderState({ exists: true, readable: true, songs: 4 }, true)).toBe('songs');
  });

  it('sums up the library', () => {
    expect(sourcesSummary([])).toMatch(/No music folders yet/);
    const f = (path: string, songs: number) => ({ path, songs, exists: true, readable: true, writable: true, from_config: false });
    expect(sourcesSummary(rowsFromFolders([f('/m', 0)], false))).toBe('No music found in this folder yet.');
    expect(sourcesSummary(rowsFromFolders([f('/m', 0), f('/n', 0)], true))).toBe('Reading 2 folders…');
    expect(sourcesSummary(rowsFromFolders([f('/m', 1)], false))).toBe('1 song from 1 folder');
    expect(sourcesSummary(rowsFromFolders([f('/m', 1200), f('/n', 0)], false))).toBe(`${(1200).toLocaleString()} songs from 2 folders`);
  });

  it('explains each OS’s permission', () => {
    expect(guessOs('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)')).toBe('macos');
    expect(guessOs('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(guessOs('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    expect(permissionNote('macos', false)).toMatch(/Privacy & Security/);
    expect(permissionNote('linux', true)).toMatch(/browser/);
  });
});
