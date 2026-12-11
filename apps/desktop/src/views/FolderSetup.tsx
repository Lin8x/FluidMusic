// First run, after "Use music on this computer" (or this browser): what the
// OS will ask, and which folders FluidMusic reads. Nothing is hidden: the
// Music folder it found is listed with what's in it, and any other folder can
// be added before the library opens.
import { Icon, Logo } from '../components/Icon';
import { MusicSources } from '../components/MusicSources';
import { conn, go } from '../lib/store';
import { guessOs, permissionNote, setFolderSetup } from '../lib/sources';

export function FolderSetup() {
  const browser = !!conn.value?.browser;
  const os = guessOs(navigator.userAgent);
  const done = () => {
    setFolderSetup(false);
    go({ name: 'home' });
  };
  return (
    <div class="setup scr">
      <div class="setup-card folder-setup">
        <Logo size={56} />
        <div class="fs-steps" aria-hidden="true">
          <span class="done">Welcome</span>
          <span class="now">Your music</span>
          <span>Listen</span>
        </div>
        <h1>Where’s your music?</h1>
        <p class="muted">
          {browser
            ? 'FluidMusic plays music straight from folders on this device. It reads them in place and never uploads, moves or changes a file.'
            : 'FluidMusic plays music straight from folders on this computer. It reads them in place and never uploads, moves or changes a file.'}
        </p>
        <div class="perm-card">
          <span class="perm-ic" aria-hidden="true">
            <Icon name="shield" size={18} />
          </span>
          <span>
            <b>Permission to read your music</b>
            <span class="muted">{permissionNote(os, browser)}</span>
          </span>
        </div>
        <div class="fs-folders">
          <div class="fs-label">Folders FluidMusic reads</div>
          <MusicSources variant="setup" />
        </div>
        <button class="b btn primary wide" onClick={done}>
          Continue
        </button>
        <p class="fine">You can add or remove folders any time in Settings › Library, or from Home.</p>
      </div>
    </div>
  );
}
