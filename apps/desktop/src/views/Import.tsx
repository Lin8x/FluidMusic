// Settings › Library: bring playlists and likes over from other services.
// The file goes to your server, which matches each song to your library and
// stores nothing; the playlists and likes are saved in this profile.
import { useState } from "preact/hooks";
import { Icon } from "../components/Icon";
import { errText } from "../components/InfoPanel";
import type { ImportResult } from "../lib/api";
import { applyImport, matched, type ImportSummary } from "../lib/importer";
import { t } from "../lib/i18n";
import { inDecoy, serverKey, updateData } from "../lib/profiles";
import { api, settings, showToast } from "../lib/store";
import { importKeys, isLink } from "../lib/plugins";
import { logLookups } from "../lib/discovery";
import { plural } from "../lib/format";

const doneVars = (s: ImportSummary) => ({
  playlists: plural(s.playlists, "playlist"),
  songs: plural(s.songs, "song"),
  likes: plural(s.likes, "like"),
});

const HOWTO = ["spotify", "apple", "ytm", "tidal", "deezer", "other"] as const;
/** Big enough for a large Apple Music Library.xml; the server takes up to 64 MB. */
const MAX_BYTES = 60 * 1024 * 1024;

function newId(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function ImportSection() {
  const [res, setRes] = useState<(ImportResult & { file: string }) | null>(
    null,
  );
  const [pick, setPick] = useState<{ playlists: boolean[]; likes: boolean }>({
    playlists: [],
    likes: true,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<ImportSummary | null>(null);
  const [link, setLink] = useState("");
  if (inDecoy.value) return <p class="muted">{t("import.decoy")}</p>;

  const read = async (f: File) => {
    setErr("");
    setDone(null);
    setRes(null);
    if (f.size > MAX_BYTES) return setErr(t("import.tooBig"));
    setBusy(true);
    try {
      const text = await f.text();
      const r = await api.value!.importFile(f.name, text);
      setRes({ ...r, file: f.name });
      setPick({
        playlists: r.playlists.map((p) => matched(p.items).length > 0),
        likes: matched(r.likes).length > 0,
      });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  // A playlist or album link, read by the Playlist links plugin on your server.
  const fromLink = async () => {
    setErr("");
    setDone(null);
    setRes(null);
    setBusy(true);
    try {
      const r = await api.value!.pluginImport({
        url: link.trim(),
        ...importKeys(settings.value),
      });
      logLookups(r.lookups ?? [], "your server");
      setRes({ ...r, file: r.playlists[0]?.name || link.trim() });
      setPick({
        playlists: r.playlists.map((p) => matched(p.items).length > 0),
        likes: false,
      });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    if (!res) return;
    let summary: ImportSummary | null = null;
    updateData((d) => {
      const r = applyImport(
        d,
        res,
        serverKey.value,
        pick,
        newId,
        t("import.likedSongs"),
      );
      summary = r.summary;
      return r.data;
    });
    setDone(summary);
    setRes(null);
    if (summary) {
      const s = summary as ImportSummary;
      showToast(t("import.done", doneVars(s)));
    }
  };

  const total = res
    ? res.playlists.reduce((a, p) => a + p.items.length, 0) + res.likes.length
    : 0;
  const nothing = res && total === 0;
  return (
    <div class="set-block">
      <div class="set-t">{t("import.title")}</div>
      <div class="set-s">{t("import.sub")}</div>
      <ul class="howto">
        {HOWTO.map((k) => (
          <li>
            <b>{t(`import.how.${k}.name`)}</b> {t(`import.how.${k}`)}
          </li>
        ))}
      </ul>
      <label class={`b btn file-btn${busy ? " disabled" : ""}`}>
        <Icon name="upload" size={15} />{" "}
        {busy ? t("import.reading") : t("import.choose")}
        <input
          type="file"
          accept=".json,.csv,.xml,.m3u,.m3u8,.xspf,.txt,application/json,text/csv,text/xml"
          disabled={busy}
          onChange={(e) => {
            const input = e.target as HTMLInputElement;
            const f = input.files?.[0];
            input.value = "";
            if (f) void read(f);
          }}
        />
      </label>
      <p class="set-s">{t("import.private")}</p>
      <div class="set-t sm" style={{ marginTop: "12px" }}>
        {t("import.linkTitle")}
      </div>
      <div class="set-s">{t("import.linkSub")}</div>
      <form
        class="row-btns link-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (isLink(link) && !busy) void fromLink();
        }}
      >
        <input
          type="url"
          placeholder="https://"
          value={link}
          spellcheck={false}
          aria-label={t("import.linkTitle")}
          onInput={(e) => setLink((e.target as HTMLInputElement).value)}
        />
        <button class="b btn" type="submit" disabled={!isLink(link) || busy}>
          {busy ? t("import.reading") : t("import.linkGo")}
        </button>
      </form>
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      {nothing && <p class="muted">{t("import.empty")}</p>}
      {res && !nothing && (
        <div class="import-preview">
          <div class="set-t sm">
            {t("import.found", { file: res.file, format: res.format })}
          </div>
          {res.playlists.map((p, i) => {
            const n = matched(p.items).length;
            return (
              <label class="check import-row">
                <input
                  type="checkbox"
                  checked={pick.playlists[i]}
                  disabled={!n}
                  onChange={() =>
                    setPick({
                      ...pick,
                      playlists: pick.playlists.map((x, j) =>
                        j === i ? !x : x,
                      ),
                    })
                  }
                />
                <span class="ellip">{p.name || t("import.untitled")}</span>
                <span class={`muted${n < p.items.length ? " warn-t" : ""}`}>
                  {t("import.matched", { n, m: p.items.length })}
                </span>
              </label>
            );
          })}
          {res.likes.length > 0 && (
            <label class="check import-row">
              <input
                type="checkbox"
                checked={pick.likes}
                disabled={!matched(res.likes).length}
                onChange={() => setPick({ ...pick, likes: !pick.likes })}
              />
              <span>{t("import.likedSongs")}</span>
              <span class="muted">
                {t("import.matched", {
                  n: matched(res.likes).length,
                  m: res.likes.length,
                })}
              </span>
            </label>
          )}
          <p class="set-s">{t("import.onlyMatched")}</p>
          <div class="row-btns">
            <button
              class="b btn primary"
              onClick={apply}
              disabled={!pick.likes && !pick.playlists.some(Boolean)}
            >
              {t("import.apply")}
            </button>
            <button class="b btn" onClick={() => setRes(null)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      {done && (
        <div class="import-done" role="status">
          <p>{t("import.done", doneVars(done))}</p>
          {done.playlists > 0 && <p class="set-s">{t("import.seeSidebar")}</p>}
          {done.missing.length > 0 && (
            <details class="import-missing">
              <summary>
                {t("import.missing", {
                  n: plural(
                    done.missing.reduce((a, m) => a + m.items.length, 0),
                    "song",
                  ),
                })}
              </summary>
              {done.missing.map((m) => (
                <div>
                  <div class="set-t sm">{m.list}</div>
                  <ul>
                    {m.items.map((x) => (
                      <li>
                        {x.title ?? t("import.unknownSong")}
                        <span class="muted">
                          {x.artist ? ` · ${x.artist}` : ""}
                          {x.album ? ` · ${x.album}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </details>
          )}
        </div>
      )}
    </div>
  );
}
