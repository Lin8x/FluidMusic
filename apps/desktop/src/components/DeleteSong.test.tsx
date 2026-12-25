import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { DeleteSong } from './DeleteSong';
import { askDeleteSong, deleteAsk } from '../lib/deleteSong';
import { ApiError, type Track } from '../lib/api';
import { api, conn, settings } from '../lib/store';

const song = { id: 7, album_id: 1, artist_id: 1, title: 'Low Tide', artist: 'Harbor Lights', duration_ms: 1000 } as Track;
const open = () => {
  const root = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(root);
  act(() => render(<DeleteSong />, root));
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
