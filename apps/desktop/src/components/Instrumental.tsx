// The "Instrumental" label on a song, and the chips that show only those
// songs or none of them (see lib/instrumental.ts).
import type { Track } from '../lib/api';
import { VOCALS, isInstrumental, isInstrumentalTrack, type Vocals } from '../lib/instrumental';
import { t as tr } from '../lib/i18n';

/** The label, for a song that is one. */
export function InstrumentalTag({ t, song }: { t?: Track; song?: { title: string; artist: string | null; album?: string | null } }) {
  if (!(t ? isInstrumentalTrack(t) : song && isInstrumental(song))) return null;
  return <span class="inst-tag">{tr('instrumental.tag')}</span>;
}

/** Only instrumentals, or none; press again for all songs. Hidden while there are none to filter. */
export function VocalsChips({ any, value, onChange }: { any: boolean; value: Vocals; onChange: (v: Vocals) => void }) {
  if (!any && !value) return null;
  return (
    <div class="chips vocals-chips" role="group" aria-label={tr('instrumental.filter')}>
      {VOCALS.map((v) => (
        <button class={`b chip-b${value === v ? ' on' : ''}`} aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)}>
          {v}
        </button>
      ))}
    </div>
  );
}
