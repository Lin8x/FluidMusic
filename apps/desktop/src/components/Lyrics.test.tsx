import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { LyricsState } from '../lib/lyrics';
import { position } from '../lib/player';
import { LyricsCard } from './Lyrics';

let opened = 0;
function mount(st: LyricsState | null): HTMLElement {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  // jsdom has no scrolling.
  HTMLElement.prototype.scrollTo ??= () => {};
  act(() => render(<LyricsCard st={st} onExpand={() => opened++} />, root));
  return root;
}

const synced: LyricsState = {
  status: 'ok',
  lyrics: { synced: 'x', plain: null, source: 'file' },
  synced: [
    { t: 1, text: 'Paper boats along the pier' },
    { t: 5, text: 'Salt in the radio' },
    { t: 9, text: '' },
  ],
  plain: null,
};

describe('Lyrics card under the cover', () => {
  afterEach(() => {
    opened = 0;
    position.value = 0;
  });

  it('shows nothing until a song has lyrics', () => {
    expect(mount(null).querySelector('.np-card')).toBeNull();
    expect(mount({ status: 'loading' }).querySelector('.np-card')).toBeNull();
    expect(mount({ status: 'none', online: true }).querySelector('.np-card')).toBeNull();
    expect(mount({ status: 'error' }).querySelector('.np-card')).toBeNull();
  });

  it('follows the song', async () => {
    const root = mount(synced);
    expect(root.querySelector('.on')).toBeNull();
    await act(async () => void (position.value = 6));
    expect(root.querySelector('[aria-current]')?.textContent).toBe('Salt in the radio');
    expect(root.querySelector('.past')?.textContent).toBe('Paper boats along the pier');
  });

  it('shows lyrics without times too', () => {
    const root = mount({ status: 'ok', lyrics: { synced: null, plain: 'x', source: 'LRCLIB' }, synced: null, plain: ['Hold the line', '', 'Until morning'] });
    expect(Array.from(root.querySelectorAll('.np-card-lines p')).map((p) => p.textContent)).toEqual(['Hold the line', 'Until morning']);
  });

  it('opens the full lyrics once from the button or the card', () => {
    const root = mount(synced);
    act(() => root.querySelector<HTMLElement>('.np-card-x')!.click());
    expect(opened).toBe(1);
    act(() => root.querySelector<HTMLElement>('.np-card')!.click());
    expect(opened).toBe(2);
  });
});
