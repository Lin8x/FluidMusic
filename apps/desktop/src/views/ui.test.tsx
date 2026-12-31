import { describe, expect, it, beforeEach } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { Connect } from './Connect';
import { Cover } from '../components/Cover';
import { TrackList } from '../components/Lists';
import { conn, libraryLoaded, tracks } from '../lib/store';
import { Songs } from './Library';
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

describe('Cover', () => {
  it('shows the next picture when one does not load, then the letter', () => {
    conn.value = { url: 'http://x', token: 'fm_x' } as typeof conn.value;
    const root = mount(<Cover src={['http://x/a', 'http://x/b']} trackId={null} seed="Low Tide" />);
    const img = () => root.querySelector('img');
    expect(img()?.getAttribute('src')).toBe('http://x/a');
    act(() => void img()!.dispatchEvent(new Event('error')));
    expect(img()?.getAttribute('src')).toBe('http://x/b');
    act(() => void img()!.dispatchEvent(new Event('error')));
    expect(img()).toBeNull();
    expect(root.textContent).toBe('L');
    conn.value = null;
  });
});

describe('TrackList', () => {
  it('shows covers next to the numbers only for an album made from a playlist', () => {
    const list = [{ ...track(1, 'Low Tide Letters'), track_no: 4 }];
    const rows = (covers: boolean) => mount(<TrackList list={list} numbered showCover={covers} />).querySelector('.tr.row')!;
    expect(rows(false).querySelector('.cover')).toBeNull();
    expect(rows(true).querySelector('.cover')).not.toBeNull();
    expect(rows(true).querySelector('.rn')?.textContent).toBe('4');
  });

  it('renders rows with titles, formats and times', () => {
    const root = mount(<TrackList list={[track(1, 'Low Tide Letters'), track(2, 'Static Bloom')]} showAlbum />);
    const rows = root.querySelectorAll('.tr.row');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Low Tide Letters');
    expect(rows[0].textContent).toContain('FLAC 24/96');
    expect(rows[0].textContent).toContain('4:17');
    expect(root.querySelector('[aria-label="Play Static Bloom"]')).not.toBeNull();
  });

  it('has a search over a longer list, and plays what it finds from the whole list', () => {
    const list = Array.from({ length: 12 }, (_, i) => track(i + 1, i === 7 ? 'Café Lights' : `Tide ${i}`));
    expect(mount(<TrackList find list={list.slice(0, 5)} />).querySelector('input')).toBeNull();
    const play: number[] = [];
    const root = mount(<TrackList find list={list} play={(i) => play.push(i)} />);
    const box = root.querySelector('input')!;
    act(() => {
      box.value = 'cafe';
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([...root.querySelectorAll('.tn')].map((x) => x.textContent)).toEqual(['Café Lights']);
    act(() => root.querySelector<HTMLButtonElement>('.rp')!.click());
    expect(play).toEqual([7]);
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

  it('lays out one song like a full library: a tile and shelves', async () => {
    await lib(1);
    const { Home } = await import('./Home');
    const root = mount(<Home />);
    expect(root.querySelectorAll('.tile').length).toBe(1);
    expect(root.textContent).toContain('Recently added');
    expect(root.textContent).toContain('Your artists');
    expect(root.textContent).toContain('Add more music');
  });

  it('gives a few songs tiles and shelves too', async () => {
    await lib(5);
    const { Home } = await import('./Home');
    const root = mount(<Home />);
    expect(root.textContent).not.toContain('Your songs');
    expect(root.querySelectorAll('.tile').length).toBe(4);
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
    // Only Album 1 has two of its songs (1 and 5); the others have one each, so they're listed as songs.
    expect([...root.querySelectorAll('.lrow .tn')].map((x) => x.textContent)).toEqual(['Album 1']);
  });
});

describe('Songs and downloads in Your Library', () => {
  const page = async () => {
    const { YourLibrary } = await import('./YourLibrary');
    return mount(<YourLibrary />);
  };
  const setup = async () => {
    const { albums, artists, tracks, libraryLoaded, me } = await import('../lib/store');
    // Three songs of one album: it used to stand for them, hiding the songs.
    tracks.value = [1, 2, 3].map((i) => track(i, `Tide ${i}`));
    albums.value = [{ id: 1, title: 'Salt & Static', album_artist: 'Harbor Lights', album_artist_id: 1, year: 2026, track_count: 3, duration_ms: 1000, cover_track_id: 1 }];
    artists.value = [{ id: 1, name: 'Harbor Lights', album_count: 1, track_count: 3 }];
    libraryLoaded.value = true;
    me.value = { id: 1, name: 'admin', role: 'admin' } as never;
  };
  const titles = (root: HTMLElement, s: string) => [...root.querySelectorAll(s)].map((x) => x.textContent);

  it('lists every song, also the ones in albums, each with its menu', async () => {
    await setup();
    const root = await page();
    expect(titles(root, '.tr.row .tn').sort()).toEqual(['Tide 1', 'Tide 2', 'Tide 3']);
    expect(titles(root, '.lrow .tn')).toContain('Salt & Static');
    act(() => (root.querySelector('[aria-label="More for Tide 2"]') as HTMLButtonElement).click());
    // The menu is on the page's body, so nothing in the list can cut it off.
    const menu = titles(document.body, '[role=menuitem]');
    expect(menu).toContain('Song info and edit');
    expect(menu).toContain('Hide from library…');
    expect(menu).toContain('Delete song…');
  });

  it('shows a bar for each song on its way, but never in decoy mode', async () => {
    await setup();
    const { dlJobs } = await import('../lib/siteDownloads');
    const { active } = await import('../lib/profiles');
    const j = { url: 'https://x.example/v', video: false, error: null, path: null, duplicate: false };
    dlJobs.value = [
      { ...j, id: 'b', state: 'queued', progress: 0, title: 'Later Song' },
      { ...j, id: 'a', state: 'running', progress: 40, title: 'New Song' },
    ];
    const root = await page();
    expect(titles(root, '.dl-job .tn')).toEqual(['New Song', 'Later Song']);
    expect(root.querySelector('.dl-job [role=progressbar]')?.getAttribute('aria-valuenow')).toBe('40');
    const was = active.value;
    act(() => (active.value = { ...(was ?? {}), mode: 'decoy' } as never));
    expect(root.textContent).not.toContain('New Song');
    act(() => {
      active.value = was;
    });
    dlJobs.value = [];
  });
});

describe('Add music', () => {
  it('lists every way to add music, with the reason when one cannot work', async () => {
    const { AddMusic } = await import('./AddMusic');
    const root = mount(<AddMusic />);
    expect(root.textContent).toContain('From services');
    expect(root.querySelectorAll('.am-tile').length).toBe(4);
    // Without a server connection radio isn't offered, and it says why.
    expect(root.textContent).toContain("Your server doesn't offer radio");
  });
});

describe('Settings › Sources', () => {
  it('groups services and plugins by what they do, and offers the rest', async () => {
    const { SourcesSection } = await import('./SourcesSettings');
    const { pluginList } = await import('../lib/plugins');
    conn.value = { url: 'http://localhost:8920', token: 't', local: true } as never;
    const p = (id: string, name: string, extra: object = {}) => ({
      id, name, by: 'FluidMusic', version: '1.0.0', kind: 'Source' as const, about: `${name} songs`,
      perms: [], reviewed: true, installed: false, on: false, crashes: 0, error: null, settings: [], color: '#000', ...extra,
    });
    pluginList.value = {
      installed: [p('fma', 'Free Music Archive', { installed: true, on: true }), p('made-up', 'Made-up plugin', { installed: true, reviewed: false })],
      catalog: [p('soundcloud-free', 'SoundCloud free downloads'), p('nextcloud', 'Nextcloud'), p('audius', 'Audius')],
    };
    const root = mount(<SourcesSection />);
    const groups = [...root.querySelectorAll('.src-group')].map((g) => g.getAttribute('aria-label'));
    expect(groups).toEqual(['Search and play online', 'Free music you can keep', 'Lyrics and song details', 'Your own servers', 'Added from a file']);
    const free = root.querySelector('[aria-label="Free music you can keep"]')!.textContent ?? '';
    expect(free).toContain('Free Music Archive');
    expect(free).toContain('Audius');
    expect(free).toContain('SoundCloud free downloads');
    expect(root.querySelector('[aria-label="Added from a file"]')!.textContent).toContain('Made-up plugin');
    // YouTube, Spotify and SoundCloud are opt-in: offered with Add, in their group.
    expect(root.querySelector('[aria-label="Search and play online"]')!.textContent).toContain('YouTube');
    pluginList.value = null;
  });
});

describe('Instrumentals', () => {
  it('labels them, and All songs shows only them or leaves them out', () => {
    tracks.value = [track(1, 'Low Tide'), track(2, 'Low Tide (Instrumental)')];
    libraryLoaded.value = true;
    const root = mount(<Songs />);
    const names = () => Array.from(root.querySelectorAll('.tr.row .tn')).map((x) => x.textContent);
    const press = (label: string) => act(() => Array.from(root.querySelectorAll<HTMLButtonElement>('.vocals-chips button')).find((b) => b.textContent === label)!.click());
    expect(root.querySelectorAll('.inst-tag').length).toBe(1);
    press('No instrumentals');
    expect(names()).toEqual(['Low Tide']);
    press('Only instrumentals');
    expect(names()).toEqual(['Low Tide (Instrumental)']);
    press('Only instrumentals');
    expect(names().length).toBe(2);
    act(() => void (tracks.value = [track(1, 'Low Tide')]));
    expect(root.querySelector('.vocals-chips')).toBeNull();
  });
});
