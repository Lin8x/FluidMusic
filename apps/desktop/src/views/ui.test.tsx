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

describe('Home and Your Library', () => {
  const lib = async (n: number) => {
    const { albums, artists, tracks, libraryLoaded } = await import('../lib/store');
    const list = Array.from({ length: n }, (_, i) => ({ ...track(i + 1, `Song ${i + 1}`), album_id: (i % 4) + 1, artist_id: (i % 3) + 1, artist: `Artist ${(i % 3) + 1}` }));
    tracks.value = list;
    albums.value = [...new Set(list.map((t) => t.album_id))].map((id) => ({
      id, title: `Album ${id}`, album_artist: 'Harbor Lights', album_artist_id: 1, year: 2026, track_count: 1, duration_ms: 1000, cover_track_id: id,
    }));
    artists.value = [...new Set(list.map((t) => t.artist_id))].map((id) => ({ id, name: `Artist ${id}`, album_count: 1, track_count: 1 }));
    libraryLoaded.value = true;
  };

  it('is still a full Home with no songs: ways in, then where to add music', async () => {
    await lib(0);
    const { Home } = await import('./Home');
    const root = mount(<Home />);
    expect([...root.querySelectorAll('.tile .tile-t')].map((x) => x.textContent)).toEqual(['Add your music', 'Search', 'Live radio', 'Podcasts']);
    expect(root.textContent).toContain('Add your music');
    expect(root.textContent).not.toContain('Shuffle');
  });

  it('looks the same with one song: tiles, then shelves', async () => {
    await lib(1);
    const { Home } = await import('./Home');
    const root = mount(<Home />);
    expect(root.querySelector('.spot')).toBeNull();
    // Liked songs and the song's album.
    expect(root.querySelectorAll('.tile').length).toBe(2);
    expect(root.textContent).toContain('Recently added');
    expect(root.textContent).toContain('Your artists');
    expect(root.textContent).toContain('Add more music');
  });

  it('has no song list with a few songs, only tiles and shelves', async () => {
    await lib(5);
    const { Home } = await import('./Home');
    const root = mount(<Home />);
    expect(root.textContent).not.toContain('Your songs');
    expect(root.querySelectorAll('.tile').length).toBe(5);
    expect(root.querySelectorAll('.shelf').length).toBeGreaterThan(0);
  });

  it('switches to shelves for a big library', async () => {
    await lib(40);
    const { Home } = await import('./Home');
    const root = mount(<Home />);
    expect(root.textContent).not.toContain('Your songs');
    expect(root.textContent).toContain('Recently added');
    expect(root.querySelectorAll('.shelf').length).toBeGreaterThan(0);
  });

  it('filters Your Library with chips', async () => {
    await lib(5);
    const { YourLibrary } = await import('./YourLibrary');
    const root = mount(<YourLibrary />);
    const chips = [...root.querySelectorAll('.lib-chips .chip-b')].map((b) => b.textContent);
    expect(chips).toEqual(['Playlists', 'Albums', 'Artists', 'Songs']);
    act(() => (root.querySelector('.lib-chips .chip-b:nth-child(2)') as HTMLButtonElement).click());
    expect([...root.querySelectorAll('.lrow .tn')].map((x) => x.textContent)).toEqual(['Album 1', 'Album 4', 'Album 3', 'Album 2']); // newest song first: Album 1 has song 5
  });
});
