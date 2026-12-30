// Tells instrumentals (and karaoke or backing tracks) apart by what they are
// called: "(Instrumental)", "Off Vocal", "Inst.", "カラオケ" and the other ways
// music says "without the singing". Only words that say it on their own count
// anywhere in a title; ones that are also ordinary song names ("Karaoke",
// "Minus One") count only in brackets or after a dash. A genre with
// "Instrumental" in it, or an album of instrumentals, says it too. Kept free
// of the UI so it can be tested; the same rules, and the same patterns, as
// Android's Instrumental.kt and the iPhone app's Instrumental.swift.
import type { Track } from './api';

/** Words that say it wherever they are in the title. */
const SAYS = new RegExp(
  '(?:^|[^a-z])(?:' +
    '(?:in)?strumental(?:e|es|s|is|ny|na|version|versionen|fassung|musik)?' +
    '|off[ -]?vocals?|vocals?[ -]off|vocals? removed|(?:no|without|minus|w/o) (?:the )?(?:lead )?vocals?' +
    '|backing[ -]?tracks?|type beat|(?:karaoke|minus[ -]?one|playback) (?:version|ver|track|mix|edit)' +
    ')(?![a-z])' +
    '|インストゥルメンタル|インストルメンタル|インスト(?![ーラア])|オフ[ ・]?ボーカル|オフボ|歌なし' +
    '|伴奏|纯音乐|純音樂|純音楽|반주|인스트|инструментал|минусовк' +
    '|[^ ] (?:inst\\.|カラオケ|караоке)$',
);
/** Words that say it only in brackets or on their own after a dash. */
const TERMS = '(?:karaoke|instr?|minus[ -]?one|bgm|beat only|sin vo(?:z|ces)|sem vo(?:z|zes)|sans (?:voix|paroles)|senza voce|ohne gesang)';
const MARKED = new RegExp(`(?:^|[^a-z])${TERMS}(?![a-z])|カラオケ|караоке|노래방|^(?:mr|playback|минус)$`);
const ALONE = new RegExp(`^(?:${TERMS}|カラオケ|караоке|노래방|mr|playback|минус)[. ]*$`);
/** Says there is singing after all, or that the music was taken out instead. */
const NOT = new RegExp(
  'non[ -]?instrumental|not (?:an )?instrumental|(?:no|without|minus|with|w/) ?(?:an? |the )?instrumental' +
    '|with (?:lead |guide )?vocals?(?![a-z])|vocals? only|acapp?ella|a cappella|無伴奏|无伴奏|무반주',
);
const ALBUM_PART = /^(?:the |official )?(?:instrumentals?|inst\.?|karaoke|off vocal|backing tracks?)(?: (?:versions?|ver\.?|edition|album|tracks|mixes))?$/;
const ALBUM_ALL = /(?:^instrumental|(?:^|[^a-z])instrumentals)(?: (?:versions?|edition|album))?$/;
const ALBUM_MIXED = /[+&]|(?:^|[^a-z])(?:and|with|plus)(?![a-z])/;
const GENRE = /instrumental|karaoke|backing track|カラオケ/;

const BRACKETS = /[([{【「『〈《]([^)\]}】」』〉》]*)[)\]}】」』〉》]|[~〜]([^~〜]+)[~〜]/g;
const GUESTS = /[([] ?(?:feat|ft|featuring)[. ][^)\]]*[)\]]/g;
const DASH = / [-–—|] /;

/** Lower case, with full-width letters and brackets made plain, and single spaces. */
const plain = (s: string | null | undefined): string => (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const inBrackets = (s: string): string[] => [...s.matchAll(BRACKETS)].map((m) => (m[1] ?? m[2] ?? '').trim());
/** What comes after a dash, without its brackets. */
const afterDash = (s: string): string[] => s.replace(BRACKETS, ' ').replace(/ +/g, ' ').trim().split(DASH).slice(1).map((x) => x.trim());

function detect(title: string, artist: string, album: string, genre: string): boolean {
  const t = plain(title).replace(GUESTS, ' ').replace(/ +/g, ' ').trim();
  if (NOT.test(t)) return false;
  if (SAYS.test(t) || inBrackets(t).some((x) => MARKED.test(x))) return true;
  // "Drake - Karaoke" is a song called Karaoke; "Low Tide - Karaoke" is one without the singing.
  const by = plain(artist);
  if (!(by && t.startsWith(`${by} `) && DASH.test(t.slice(by.length, by.length + 3))) && afterDash(t).some((x) => ALONE.test(x))) return true;
  const g = plain(genre);
  if (GENRE.test(g) && !NOT.test(g)) return true;
  const a = plain(album);
  if (NOT.test(a)) return false;
  return [...inBrackets(a), ...afterDash(a)].some((x) => ALBUM_PART.test(x)) || (ALBUM_ALL.test(a) && !ALBUM_MIXED.test(a));
}

const known = new Map<string, boolean>();

/** Whether a song's name (or its album or genre) says it has no singing. */
export function isInstrumental(s: { title: string | null; artist?: string | null; album?: string | null; genre?: string | null }): boolean {
  const key = [s.title, s.artist, s.album, s.genre].map((x) => x ?? '').join('\n');
  let v = known.get(key);
  if (v === undefined) {
    v = detect(s.title ?? '', s.artist ?? '', s.album ?? '', s.genre ?? '');
    if (known.size > 50_000) known.clear();
    known.set(key, v);
  }
  return v;
}

/** The same for a track; a radio station or podcast never is one, whatever it's called. */
export const isInstrumentalTrack = (t: Track): boolean => !t.radio && !t.podcast && isInstrumental(t);

export const VOCALS = ['Only instrumentals', 'No instrumentals'] as const;
/** Which songs to show: only instrumentals, none of them, or (null) all. */
export type Vocals = (typeof VOCALS)[number] | null;

export function fitsVocals(instrumental: boolean, v: Vocals): boolean {
  return !v || instrumental === (v === 'Only instrumentals');
}

export function pickVocals(list: Track[], v: Vocals): Track[] {
  return v ? list.filter((t) => fitsVocals(isInstrumentalTrack(t), v)) : list;
}
