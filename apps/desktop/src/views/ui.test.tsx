import { describe, expect, it, beforeEach } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { Connect } from './Connect';
import { TrackList } from '../components/Lists';
import { conn } from '../lib/store';
import type { Track } from '../lib/api';

function mount(node: preact.ComponentChild): HTMLElement {
  const root = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(root);
  act(() => render(node, root));
  return root;
}

const track = (id: number, title: string): Track => ({
  id,
  album_id: 1,
  artist_id: 1,
  title,
  artist: 'Harbor Lights',
  album: 'Salt & Static',
  album_artist: 'Harbor Lights',
  track_no: id,
  disc_no: 1,
  year: 2026,
  genre: 'Indie pop',
  duration_ms: 257_000,
  codec: 'FLAC',
  sample_rate: 96000,
  bit_depth: 24,
  bitrate: 2900,
});

describe('Connect', () => {
  beforeEach(() => {
    conn.value = null;
  });

  it('rejects a malformed token without contacting a server', async () => {
    const root = mount(<Connect />);
    const [url, token] = Array.from(root.querySelectorAll('input'));
    act(() => {
      url.value = 'fluid.home.lan:8920';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      token.value = 'not-a-token';
      token.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(root.querySelector('[role=alert]')?.textContent).toContain('starts with fm_');
    expect(conn.value).toBeNull();
    // The token field never shows the token in clear text.
    expect(token.type).toBe('password');
  });
});

describe('TrackList', () => {
  it('renders rows with titles, formats and times', () => {
    const root = mount(<TrackList list={[track(1, 'Low Tide Letters'), track(2, 'Static Bloom')]} showAlbum />);
    const rows = root.querySelectorAll('.tr.row');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Low Tide Letters');
    expect(rows[0].textContent).toContain('FLAC 24/96');
    expect(rows[0].textContent).toContain('4:17');
    expect(root.querySelector('[aria-label="Play Static Bloom"]')).not.toBeNull();
  });

  it('shows an empty state', () => {
    const root = mount(<TrackList list={[]} />);
    expect(root.textContent).toContain('No songs here yet.');
  });
});
