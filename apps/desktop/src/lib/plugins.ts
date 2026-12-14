// Plugins: import tools, free music sources and lyrics sites that your
// server runs (see server/src/plugins). This app only shows them, turns them
// on and off, and asks them for songs, playlists and lyrics. Plugins are
// never used in decoy mode, and every site they reach is listed in Privacy.
import { signal } from "@preact/signals";
import type { Api, PluginView } from "./api";
import { hasKey, prefs, type ExternalKey } from "./services";
import type { Settings } from "./store";

export const KIND_LABEL: Record<PluginView["kind"], string> = {
  Import: "Import",
  Source: "Music source",
  Lyrics: "Lyrics",
};

export type PluginStatus = {
  text: string;
  kind: "ok" | "wait" | "off" | "err";
};

/** What its row says: on, off, needs settings, or stopped after errors. */
export function pluginStatus(p: PluginView): PluginStatus {
  if (p.error && !p.on)
    return {
      text: `Turned off after ${p.crashes} errors in a row: ${p.error}`,
      kind: "err",
    };
  if (!p.on) return { text: "Off", kind: "off" };
  if (p.settings.some((f) => !f.set))
    return { text: "Needs its settings", kind: "wait" };
  if (p.error) return { text: `Last try failed: ${p.error}`, kind: "wait" };
  return { text: "On", kind: "ok" };
}

/** Spotify and SoundCloud keys from Settings › Services, for playlist links. */
export function importKeys(s: Settings): {
  spotify: ExternalKey | null;
  soundcloud: ExternalKey | null;
} {
  const key = (id: string): ExternalKey | null => {
    const p = prefs(s, id);
    return p.on && hasKey(p)
      ? { client_id: p.clientId.trim(), client_secret: p.clientSecret.trim() }
      : null;
  };
  return { spotify: key("spotify"), soundcloud: key("soundcloud") };
}

/** Looks like a playlist or album link someone pasted. */
export const isLink = (s: string) =>
  /^https:\/\/[^\s/]+\.[^\s/]+\/\S+$/.test(s.trim());

export const pluginList = signal<{
  installed: PluginView[];
  catalog: PluginView[];
} | null>(null);
export const pluginsError = signal("");

export async function loadPlugins(a: Api | null): Promise<void> {
  if (!a) return;
  try {
    pluginList.value = await a.plugins();
    pluginsError.value = "";
  } catch (e) {
    pluginsError.value = (e as Error).message || "Couldn't load plugins";
  }
}
