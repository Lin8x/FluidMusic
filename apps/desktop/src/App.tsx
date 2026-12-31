import { useEffect, useRef, useState } from 'preact/hooks';
import { EmbedPlayer } from './components/EmbedPlayer';
import { PlayerBar } from './components/PlayerBar';
import { Sidebar, TabBar, TopBar } from './components/Shell';
import { CommandPalette, NowPlaying, PlayOn, ProfileMenu, Toast } from './components/Overlays';
import { LyricsTools } from './components/LyricsTools';
import { DeleteSong } from './components/DeleteSong';
import { PlaylistToAlbum } from './components/PlaylistToAlbum';
import { UpdateNotice } from './components/UpdateNotice';
import { BrowserAccess } from './components/BrowserLibrary';
import { AddMusic } from './views/AddMusic';
import { AlbumPage, Albums, ArtistPage, Artists, NamedArtistPage, QueuePage, Search, Songs } from './views/Library';
import { Home } from './views/Home';
import { YourLibrary } from './views/YourLibrary';
import { HiddenPage } from './views/Hidden';
import { SettingsPage } from './views/Settings';
import { ConfirmYou, SignInAgain } from './components/ConfirmYou';
import { LinkNews } from './views/LinkedDevices';
import { Connect } from './views/Connect';
import { FolderSetup } from './views/FolderSetup';
import { folderSetupPending } from './lib/sources';
import { ProfileGate } from './views/Profiles';
import { LikedPage, PlaylistPage } from './views/Playlists';
import { OnlinePlaylistPage } from './views/OnlinePlaylist';
import { RadioPage } from './views/Radio';
import { PodcastPage, PodcastsPage } from './views/Podcasts';
import { VideosPage } from './views/Videos';
import { InfoPanel } from './components/InfoPanel';
import { RewindOverlay } from './components/Rewind';
import { VideoPlayer } from './components/VideoPlayer';
import { infoTrack } from './lib/info';
import './lib/listening';
import './lib/videos';
import { startFollowChecks } from './lib/following';
import { startReconnecting } from './lib/net';
import { exitPreview, inDecoy, active, startAutoLock } from './lib/profiles';
import { initMediaSession, nextTrack, prevTrack, toggle } from './lib/player';
import { back, conn, forward, overlay, prefersLight, refreshLibrary, route, scrollOf, settings } from './lib/store';
import { isLight, themeVars } from './lib/theme';

function applyTheme(): void {
  const s = settings.value;
  const vars = themeVars(s.theme, s.themeCustom, isLight(s.appear, prefersLight.value));
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.calm = s.calm ? 'true' : 'false';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', vars['--bg']);
}

function isTyping(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);
}

function View() {
  const r = route.value;
  switch (r.name) {
    case 'home':
      return <Home />;
    case 'library':
      return <YourLibrary key={r.filter ?? 'all'} filter={r.filter} />;
    case 'search':
      return <Search r={r} />;
    case 'albums':
      return <Albums />;
    case 'album':
      return <AlbumPage id={r.id} />;
    case 'artists':
      return <Artists />;
    case 'artist':
      return <ArtistPage id={r.id} />;
    case 'artistNamed':
      return <NamedArtistPage key={r.artist} name={r.artist} />;
    case 'songs':
      return <Songs />;
    case 'hidden':
      return <HiddenPage />;
    case 'queue':
      return <QueuePage />;
    case 'liked':
      return <LikedPage />;
    case 'playlist':
      return <PlaylistPage id={r.id} />;
    case 'onlinePlaylist':
      return <OnlinePlaylistPage key={`${r.list.service}:${r.list.id}`} p={r.list} />;
    case 'settings':
      return <SettingsPage section={r.section} />;
    case 'radio':
      return <RadioPage />;
    case 'podcasts':
      return <PodcastsPage />;
    case 'podcast':
      return <PodcastPage feed={r.feed} />;
    case 'videos':
      return <VideosPage />;
  }
}

export function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  applyTheme();

  useEffect(() => {
    initMediaSession();
    if (conn.value) void refreshLibrary();
    startFollowChecks();
    const stopReconnecting = startReconnecting();
    const stopAutoLock = startAutoLock();
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        overlay.value = overlay.value === 'palette' ? null : 'palette';
        return;
      }
      if (isTyping(e.target)) return;
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        toggle();
      } else if (mod && e.key === 'ArrowRight') nextTrack();
      else if (mod && e.key === 'ArrowLeft') prevTrack();
      else if (e.altKey && e.key === 'ArrowLeft') back();
      else if (e.altKey && e.key === 'ArrowRight') forward();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      stopReconnecting();
      stopAutoLock();
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // Scroll when you go to another page, and only then: a library
  // refresh (after a download, say) keeps you where you were.
  const lastPage = useRef('');
  useEffect(() => {
    const k = JSON.stringify(route.value);
    if (k === lastPage.current) return;
    lastPage.current = k;
    // Going back to a page puts it where you left it.
    document.querySelector('.content')?.scrollTo({ top: scrollOf(route.value) });
  }, [route.value]);

  return (
    <ProfileGate>
      {conn.value && folderSetupPending.value ? (
        <div class="app">
          <FolderSetup />
          <Toast />
        </div>
      ) : conn.value ? (
        <Main menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
      ) : (
        <div class="app">
          <Connect />
          <Toast />
        </div>
      )}
    </ProfileGate>
  );
}

function Main({ menuOpen, setMenuOpen }: { menuOpen: boolean; setMenuOpen: (v: boolean) => void }) {
  const ov = overlay.value;
  const previewing = active.value?.preview && inDecoy.value;
  return (
    <div class="app">
      {previewing && (
        <div class="preview-bar" role="status">
          <span>
            <b>Previewing decoy mode.</b> This is what someone sees with your decoy PIN. Press Exit preview to come back.
          </span>
          <button class="b btn sm" onClick={exitPreview}>
            Exit preview
          </button>
        </div>
      )}
      <div class="body">
        <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} />
        <main class="main">
          <TopBar onMenu={() => setMenuOpen(true)} />
          <div class="content scr">
            <View />
          </div>
        </main>
      </div>
      <PlayerBar />
      <TabBar />
      <UpdateNotice />
      <BrowserAccess />
      {ov === 'playon' && <PlayOn />}
      {ov === 'palette' && <CommandPalette />}
      {ov === 'profile' && <ProfileMenu />}
      {ov === 'nowplaying' && <NowPlaying />}
      {ov === 'rewind' && <RewindOverlay />}
      {ov === 'addmusic' && <AddMusic />}
      {infoTrack.value && <InfoPanel />}
      <VideoPlayer />
      <EmbedPlayer />
      <LyricsTools />
      <DeleteSong />
      <ConfirmYou />
      <SignInAgain />
      <LinkNews />
      <PlaylistToAlbum />
      <Toast />
    </div>
  );
}
