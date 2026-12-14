// Settings › Plugins: what's installed, the catalog, and plugins from a file.
// Your server runs them in a sandbox; only an admin can add or change them.
import { useEffect, useState } from "preact/hooks";
import { Row, Toggle } from "../components/SettingsUi";
import { errText } from "../components/InfoPanel";
import type { PluginView } from "../lib/api";
import {
  KIND_LABEL,
  loadPlugins,
  pluginList,
  pluginsError,
  pluginStatus,
} from "../lib/plugins";
import { inDecoy } from "../lib/profiles";
import { api, conn, me, showToast } from "../lib/store";

function Tile({ p, big }: { p: PluginView; big?: boolean }) {
  const size = big ? 44 : 32;
  return (
    <span
      class="svc-tile"
      style={{ background: p.color, width: `${size}px`, height: `${size}px` }}
      aria-hidden="true"
    >
      {p.name[0]}
    </span>
  );
}

function Perms({ p }: { p: PluginView }) {
  return (
    <div class="svc-caps">
      <span>{KIND_LABEL[p.kind]}</span>
      {p.perms.map((x) => (
        <span>{x}</span>
      ))}
      <span>
        {p.reviewed ? "Comes with FluidMusic" : "From a file, not reviewed"}
      </span>
    </div>
  );
}

async function act(f: () => Promise<unknown>, done?: string) {
  try {
    await f();
    if (done) showToast(done);
  } catch (e) {
    showToast(errText(e));
  }
  await loadPlugins(api.value);
}

function Fields({ p, admin }: { p: PluginView; admin: boolean }) {
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries(p.settings.map((f) => [f.key, f.value ?? ""])),
  );
  if (!p.settings.length) return null;
  const changed = p.settings.some(
    (f) => (vals[f.key] ?? "") !== (f.secret ? "" : (f.value ?? "")),
  );
  return (
    <div class="set-block">
      <div class="set-t">Settings</div>
      {p.settings.map((f) => (
        <label class="field">
          <span>
            {f.label}
            {f.secret && f.set ? " (saved, type to replace)" : ""}
          </span>
          {f.secret ? (
            <input
              type="password"
              value={vals[f.key] ?? ""}
              disabled={!admin}
              autoComplete="off"
              onInput={(e) =>
                setVals({
                  ...vals,
                  [f.key]: (e.target as HTMLInputElement).value,
                })
              }
            />
          ) : (
            <input
              spellcheck={false}
              value={vals[f.key] ?? ""}
              disabled={!admin}
              autoComplete="off"
              onInput={(e) =>
                setVals({
                  ...vals,
                  [f.key]: (e.target as HTMLInputElement).value,
                })
              }
            />
          )}
          {f.help && <span class="set-s">{f.help}</span>}
        </label>
      ))}
      {admin && (
        <div class="row-btns">
          <button
            class="b btn primary"
            disabled={!changed}
            onClick={() => {
              // Secrets left empty stay as they are.
              const settings = Object.fromEntries(
                p.settings
                  .filter((f) => !(f.secret && !vals[f.key]))
                  .map((f) => [f.key, vals[f.key] ?? ""]),
              );
              void act(() => api.value!.setPlugin(p.id, { settings }), "Saved");
            }}
          >
            Save
          </button>
        </div>
      )}
      <div class="set-s">Kept on your server only.</div>
    </div>
  );
}

function PluginPage({
  p,
  admin,
  back,
  backTo = "Plugins",
}: {
  p: PluginView;
  admin: boolean;
  back: () => void;
  backTo?: string;
}) {
  const st = pluginStatus(p);
  return (
    <>
      <button class="b lnk" onClick={back}>
        ‹ {backTo}
      </button>
      <div class="svc-row">
        <Tile p={p} big />
        <div class="svc-l">
          <div class="set-t">{p.name}</div>
          <div class="set-s">
            {p.version}
            {p.by ? ` · by ${p.by}` : ""}
          </div>
          <div
            class={
              st.kind === "ok"
                ? "svc-ok"
                : st.kind === "off"
                  ? "muted"
                  : "svc-wait"
            }
          >
            {st.text}
          </div>
        </div>
      </div>
      <p class="set-s">{p.about}</p>
      <Perms p={p} />
      <Row
        title={`Use ${p.name}`}
        sub={
          admin
            ? "For everyone who uses this server"
            : "Only an admin of this server can change this"
        }
      >
        <Toggle
          on={p.on}
          label={`Use ${p.name}`}
          onFlip={() =>
            admin && void act(() => api.value!.setPlugin(p.id, { on: !p.on }))
          }
        />
      </Row>
      {st.kind === "err" && admin && (
        <Row
          title="It stopped after errors"
          sub="Turning it back on tries again."
        >
          <button
            class="b btn"
            onClick={() =>
              void act(
                () => api.value!.setPlugin(p.id, { on: true }),
                `${p.name} is on again`,
              )
            }
          >
            Try again
          </button>
        </Row>
      )}
      <Fields p={p} admin={admin} />
      {admin && (
        <Row
          title="Remove"
          sub={
            p.reviewed
              ? "You can add it back from Browse plugins."
              : "Deletes the plugin file from your server."
          }
        >
          <button
            class="b btn danger"
            onClick={() => {
              void act(
                () => api.value!.removePlugin(p.id),
                `${p.name} removed`,
              );
              back();
            }}
          >
            Remove
          </button>
        </Row>
      )}
    </>
  );
}

function FromFile({ back }: { back: () => void }) {
  const [file, setFile] = useState<{
    bytes: Uint8Array;
    plugin: PluginView;
  } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const read = async (f: File) => {
    setErr("");
    setFile(null);
    setBusy(true);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const r = await api.value!.pluginFile(bytes, false);
      setFile({ bytes, plugin: r.plugin });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button class="b lnk" onClick={back}>
        ‹ Plugins
      </button>
      <div class="set-block">
        <div class="set-t">Install a plugin from a file</div>
        <p class="warn-box" role="note">
          Only install plugins from people you trust. A plugin from a file
          hasn't been reviewed. It runs in a sandbox on your server, can only
          reach the sites it lists, and is stopped if it runs too long, but it
          sees the searches, links and songs you give it.
        </p>
        <label class={`b btn file-btn${busy ? " disabled" : ""}`}>
          {busy ? "Reading…" : "Choose a .wasm file…"}
          <input
            type="file"
            accept=".wasm,application/wasm"
            disabled={busy}
            onChange={(e) => {
              const input = e.target as HTMLInputElement;
              const f = input.files?.[0];
              input.value = "";
              if (f) void read(f);
            }}
          />
        </label>
        {err && (
          <p class="err" role="alert">
            {err}
          </p>
        )}
      </div>
      {file && (
        <div
          class="set-block"
          role="dialog"
          aria-label={`Install ${file.plugin.name}?`}
        >
          <div class="svc-row">
            <Tile p={file.plugin} big />
            <div class="svc-l">
              <div class="set-t">Install {file.plugin.name}?</div>
              <div class="set-s">
                {file.plugin.version}
                {file.plugin.by ? ` · by ${file.plugin.by}` : ""}
              </div>
            </div>
          </div>
          <p class="set-s">{file.plugin.about}</p>
          <div class="set-t sm">It will be able to:</div>
          <ul class="howto">
            {file.plugin.perms.map((x) => (
              <li>{x}</li>
            ))}
          </ul>
          <div class="row-btns">
            <button
              class="b btn primary"
              onClick={async () => {
                await act(
                  () => api.value!.pluginFile(file.bytes, true),
                  `${file.plugin.name} installed`,
                );
                back();
              }}
            >
              Install
            </button>
            <button class="b btn" onClick={() => setFile(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function PluginsSection() {
  const [open, setOpen] = useState<string | null>(null);
  const [page, setPage] = useState<"list" | "browse" | "file">("list");
  useEffect(() => {
    if (!inDecoy.value) void loadPlugins(api.value);
  }, [api.value]);
  if (inDecoy.value)
    return <p class="muted">Plugins aren't used in this mode.</p>;
  const admin = !!conn.value?.local || me.value?.role === "admin";
  const list = pluginList.value;
  if (!list) {
    const old = pluginsError.value && /not found|404/i.test(pluginsError.value);
    return (
      <p class="muted">
        {pluginsError.value
          ? old
            ? "Your server needs updating to use plugins."
            : pluginsError.value
          : "Loading plugins…"}
      </p>
    );
  }
  const cur = open ? list.installed.find((p) => p.id === open) : undefined;
  if (cur)
    return <PluginPage p={cur} admin={admin} back={() => setOpen(null)} />;
  if (page === "file") return <FromFile back={() => setPage("list")} />;
  if (page === "browse")
    return (
      <>
        <button class="b lnk" onClick={() => setPage("list")}>
          ‹ Plugins
        </button>
        <p class="set-s">
          Plugins that come with FluidMusic. Each was reviewed, and works
          without an account.
        </p>
        {list.catalog.length === 0 && <p class="muted">You have them all.</p>}
        {list.catalog.map((p) => (
          <div class="set-block">
            <div class="svc-row">
              <Tile p={p} />
              <div class="svc-l">
                <div class="set-t">{p.name}</div>
                <div class="set-s">{p.about}</div>
              </div>
              {admin && (
                <button
                  class="b btn primary"
                  onClick={() =>
                    void act(
                      () => api.value!.installPlugin(p.id),
                      `${p.name} added`,
                    )
                  }
                >
                  Add
                </button>
              )}
            </div>
            <Perms p={p} />
          </div>
        ))}
      </>
    );
  return (
    <>
      <p class="set-s">
        Plugins add import tools, free music sources and lyrics sites. Your
        server runs them in a sandbox, each one can only reach the sites it
        lists, and every lookup is listed in Privacy.
        {admin ? "" : " Only an admin of this server can add or change them."}
      </p>
      {list.installed.length === 0 && <p class="muted">No plugins yet.</p>}
      {list.installed.map((p) => {
        const st = pluginStatus(p);
        return (
          <div class="svc-row">
            <Tile p={p} />
            <button
              class="b svc-l"
              style={{ textAlign: "left" }}
              onClick={() => setOpen(p.id)}
              aria-label={`${p.name} details`}
            >
              <div class="set-t">{p.name}</div>
              <div class="set-s">
                {KIND_LABEL[p.kind]} · {p.perms.join(" · ")}
              </div>
              <div
                class={
                  st.kind === "ok"
                    ? "svc-ok"
                    : st.kind === "off"
                      ? "muted"
                      : "svc-wait"
                }
              >
                {st.text}
              </div>
            </button>
            <Toggle
              on={p.on}
              label={`Use ${p.name}`}
              onFlip={() =>
                admin &&
                void act(() => api.value!.setPlugin(p.id, { on: !p.on }))
              }
            />
            {st.kind === "err" && admin && (
              <button
                class="b btn sm"
                onClick={() =>
                  void act(
                    () => api.value!.setPlugin(p.id, { on: true }),
                    `${p.name} is on again`,
                  )
                }
              >
                Try again
              </button>
            )}
          </div>
        );
      })}
      {admin && (
        <div class="row-btns" style={{ marginTop: "14px" }}>
          <button class="b btn primary" onClick={() => setPage("browse")}>
            Browse plugins
          </button>
          <button class="b btn" onClick={() => setPage("file")}>
            Install from a file…
          </button>
        </div>
      )}
    </>
  );
}

/** Free download sources run as plugins on your server, shown in Settings › Services. */
export const FREE_DOWNLOADS = ["fma", "soundcloud-free", "nextcloud"];

const isAdmin = () => !!conn.value?.local || me.value?.role === "admin";

/**
 * Free Music Archive, SoundCloud free downloads and Nextcloud in Settings ›
 * Services: added from here, set up on the plugin's own page. Shows nothing
 * on a server without plugins.
 */
export function FreeDownloads({
  open,
  setOpen,
}: {
  open: string | null;
  setOpen: (id: string | null) => void;
}) {
  useEffect(() => {
    void loadPlugins(api.value);
  }, [api.value]);
  const list = pluginList.value;
  if (!list) return null;
  const admin = isAdmin();
  const cur = open ? list.installed.find((p) => p.id === open) : undefined;
  if (open && !cur) setTimeout(() => setOpen(null));
  if (cur)
    return (
      <PluginPage
        p={cur}
        admin={admin}
        back={() => setOpen(null)}
        backTo="Services"
      />
    );
  const mine = FREE_DOWNLOADS.map((id) =>
    list.installed.find((p) => p.id === id),
  ).filter((p): p is PluginView => !!p);
  const more = FREE_DOWNLOADS.map((id) =>
    list.catalog.find((p) => p.id === id),
  ).filter((p): p is PluginView => !!p);
  if (!mine.length && !more.length) return null;
  return (
    <>
      <div class="set-t" style={{ marginTop: "18px" }}>
        Free downloads
      </div>
      <p class="set-s">
        Songs you can play and keep: free and Creative Commons music, SoundCloud
        tracks whose artist allows downloads, and the music in your own
        Nextcloud. They run as plugins on your server and show up in Search.
      </p>
      {mine.map((p) => {
        const st = pluginStatus(p);
        return (
          <div class="svc-row">
            <Tile p={p} />
            <button
              class="b svc-l"
              style={{ textAlign: "left" }}
              onClick={() => setOpen(p.id)}
              aria-label={`${p.name} settings`}
            >
              <div class="set-t">{p.name}</div>
              <div
                class={
                  st.kind === "ok"
                    ? "svc-ok"
                    : st.kind === "off"
                      ? "muted"
                      : "svc-wait"
                }
              >
                {st.text}
              </div>
            </button>
            <Toggle
              on={p.on}
              label={`Use ${p.name}`}
              onFlip={() =>
                admin &&
                void act(() => api.value!.setPlugin(p.id, { on: !p.on }))
              }
            />
            <button class="b btn sm" onClick={() => setOpen(p.id)}>
              Settings
            </button>
          </div>
        );
      })}
      {more.map((p) => (
        <div class="svc-row">
          <Tile p={p} />
          <div class="svc-l">
            <div class="set-t">{p.name}</div>
            <div class="set-s">{p.about}</div>
          </div>
          {admin ? (
            <button
              class="b btn primary"
              onClick={() =>
                void act(
                  () => api.value!.installPlugin(p.id),
                  `${p.name} added`,
                ).then(() => {
                  const added = pluginList.value?.installed.some(
                    (x) => x.id === p.id,
                  );
                  if (added && p.settings.length) setOpen(p.id);
                })
              }
            >
              Add
            </button>
          ) : (
            <span class="muted">Ask an admin</span>
          )}
        </div>
      ))}
    </>
  );
}
