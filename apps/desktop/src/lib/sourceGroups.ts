// Settings › Sources: services (switches kept in your profile) and plugins
// (run by your server) in one list, grouped by what they do for you rather
// than by how they're built. Same groups as the Android app's Sources.kt.

export interface SourceGroup {
  id: string;
  title: string;
  sub: string;
  /** Service ids (lib/services.ts), in order. */
  services: string[];
  /** Plugin ids (server/src/plugins/builtin.rs), in order. */
  plugins: string[];
}

export const SOURCE_GROUPS: SourceGroup[] = [
  {
    id: 'stream',
    title: 'Search and play online',
    sub: 'Songs, live radio and podcasts that play from the internet.',
    services: ['youtube', 'spotify', 'soundcloud', 'radio', 'podcasts'],
    plugins: [],
  },
  {
    id: 'free',
    title: 'Free music you can keep',
    sub: 'Free and Creative Commons songs you can download into your library, with the license saved in the tags.',
    services: ['free'],
    plugins: ['archive', 'jamendo', 'ccmixter', 'audius', 'fma', 'soundcloud-free'],
  },
  {
    id: 'import',
    title: 'Import playlists',
    sub: 'Copies a playlist from another app and matches it to your music.',
    services: [],
    plugins: ['links'],
  },
  {
    id: 'lyrics',
    title: 'Lyrics and song details',
    sub: 'Fills in what your files are missing.',
    services: ['lyrics', 'details'],
    plugins: ['lyrics-ovh'],
  },
  {
    id: 'own',
    title: 'Your own servers',
    sub: 'Music you keep somewhere else, such as Nextcloud.',
    services: [],
    plugins: ['nextcloud'],
  },
];

/** Plugin ids that belong to a group; any other installed plugin came from a file. */
export const GROUPED_PLUGINS = new Set(SOURCE_GROUPS.flatMap((g) => g.plugins));

/** The group a service or plugin is shown in, or undefined for a plugin from a file. */
export function groupOf(kind: 'service' | 'plugin', id: string): SourceGroup | undefined {
  return SOURCE_GROUPS.find((g) => (kind === 'service' ? g.services : g.plugins).includes(id));
}
