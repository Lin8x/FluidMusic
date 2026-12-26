import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { DeleteSong } from './DeleteSong';
import { askDeleteArtist, askDeleteSong, deleteAsk } from '../lib/deleteSong';
import { ApiError, type ArtistDetail, type Track } from '../lib/api';
import { api, conn, settings } from '../lib/store';

const song = { id: 7, album_id: 1, artist_id: 1, title: 'Low Tide', artist: 'Harbor Lights', duration_ms: 1000 } as Track;
let root: HTMLElement | null = null;
/** A fresh page with the dialog, and the one before it gone. */
const mount = () => {
  if (root) render(null, root);
  root = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(root);
  act(() => render(<DeleteSong />, root!));
};
const open = () => {
  mount();
  act(() => askDeleteSong(song));
};
const box = () => document.querySelector<HTMLInputElement>('.del-dialog input')!;
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.del-dialog button')].find((b) => b.textContent === name)!;

describe('Delete song', () => {
  let del: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    conn.value = { url: 'http://x', token: 'fm_x' } as typeof conn.value;
    del = vi.fn().mockResolvedValue({ deleted: true });
    api.value!.deleteSong = del as never;
    settings.value = { ...settings.value, blockDeleted: undefined };
    deleteAsk.value = null;
  });

  it('asks first, with Cancel focused and the box off', () => {
    open();
    expect(document.body.textContent).toContain('Delete “Low Tide”?');
    expect(box().checked).toBe(false);
    expect(document.activeElement).toBe(button('Cancel'));
    expect(del).not.toHaveBeenCalled();
    act(() => button('Cancel').click());
    expect(document.querySelector('.del-dialog')).toBeNull();
    expect(del).not.toHaveBeenCalled();
  });

  it('deletes once confirmed, and blocks only when ticked', async () => {
    open();
    await act(async () => button('Delete song').click());
    expect(del).toHaveBeenLastCalledWith(7, false);
    open();
    act(() => box().click());
    await act(async () => button('Delete song').click());
    expect(del).toHaveBeenLastCalledWith(7, true);
    // The next time it's off again.
    open();
    expect(box().checked).toBe(false);
  });

  it('starts ticked when the setting is on', () => {
    settings.value = { ...settings.value, blockDeleted: true };
    open();
    expect(box().checked).toBe(true);
  });

  it('stays open and says why when the file cannot be deleted', async () => {
    del.mockRejectedValue(new ApiError(409, "FluidMusic isn't allowed to delete files in that folder"));
    open();
    await act(async () => button('Delete song').click());
    await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain("isn't allowed"));
    expect(box()).toBeTruthy();
  });
});

describe('Delete artist', () => {
  const both = { ...song, id: 8, title: 'Both', artist: 'Harbor Lights, Mira Vale', artists: [{ id: 1, name: 'Harbor Lights' }, { id: 2, name: 'Mira Vale' }] } as Track;
  const detail = (over: Partial<ArtistDetail> = {}) =>
    ({ artist: { id: 1, name: 'Harbor Lights', track_count: 2, album_count: 1 }, albums: [{ id: 1, title: 'Salt', track_count: 2 }], tracks: [song, both], ...over }) as ArtistDetail;
  let del: ReturnType<typeof vi.fn>;
  let done: ReturnType<typeof vi.fn>;
  const ask = async (d = detail()) => {
    api.value!.artist = vi.fn().mockResolvedValue(d) as never;
    mount();
    await act(() => askDeleteArtist(1, done as never));
  };
  beforeEach(() => {
    conn.value = { url: 'http://x', token: 'fm_x' } as typeof conn.value;
    del = vi.fn().mockResolvedValue({ deleted: [7, 8], failed: [] });
    done = vi.fn();
    api.value!.deleteSongs = del as never;
    settings.value = { ...settings.value, blockDeleted: undefined };
    deleteAsk.value = null;
  });

  it('says how many songs go, and which are with other artists', async () => {
    await ask();
    expect(document.querySelector('.del-dialog h2')!.textContent).toBe('Delete Harbor Lights and all 2 songs?');
    expect([...document.querySelectorAll('.del-shared li')].map((l) => l.textContent)).toEqual(['Both with Mira Vale']);
    expect(document.activeElement).toBe(button('Cancel'));
    expect(box().checked).toBe(false);
    act(() => button('Cancel').click());
    expect(del).not.toHaveBeenCalled();
  });

  it('deletes the songs it showed, once confirmed', async () => {
    await ask();
    act(() => box().click());
    await act(async () => button('Delete 2 songs').click());
    expect(del).toHaveBeenCalledExactlyOnceWith([7, 8], true);
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(true));
  });

  it("says when others' songs keep the artist in the library", async () => {
    await ask(detail({ albums: [{ id: 1, title: 'Salt', track_count: 5 }] as ArtistDetail['albums'] }));
    expect(document.body.textContent).toContain("3 songs by others on Harbor Lights's albums stay");
    await act(async () => button('Delete 2 songs').click());
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(false));
  });

  it('stays open and says how far it got when some cannot be deleted', async () => {
    del.mockResolvedValue({ deleted: [7], failed: [{ id: 8, error: "FluidMusic isn't allowed to delete files in that folder" }] });
    await ask();
    await act(async () => button('Delete 2 songs').click());
    await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain("Deleted 1 of 2 songs. The rest couldn't be deleted: FluidMusic isn't allowed"));
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(false));
  });

  it('says to update a server that is too old', async () => {
    del.mockRejectedValue(new ApiError(405, ''));
    await ask();
    await act(async () => button('Delete 2 songs').click());
    await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain('too old'));
  });
});
