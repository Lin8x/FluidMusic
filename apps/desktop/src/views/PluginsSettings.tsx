// A plugin's row parts, its own page and Install from a file, for
// Settings › Sources (SourcesSettings.tsx).
// Your server runs them in a sandbox; only an admin can add or change them.
import { useState } from "preact/hooks";
import { Row, Toggle } from "../components/SettingsUi";
import { errText } from "../components/InfoPanel";
import type { PluginView } from "../lib/api";
import { KIND_LABEL, loadPlugins, pluginStatus } from "../lib/plugins";
import { api, showToast } from "../lib/store";

export function PluginTile({ p, big }: { p: PluginView; big?: boolean }) {
  const size = big ? 44 : 32;
  return (
    <span
      class="svc-tile"
      style={{ backgroundColor: p.color, width: `${size}px`, height: `${size}px` }}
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

export async function act(f: () => Promise<unknown>, done?: string) {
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

export function PluginPage({
  p,
  admin,
  back,
  backTo = "Sources",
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
        <PluginTile p={p} big />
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

export function FromFile({ back, backTo = "Sources" }: { back: () => void; backTo?: string }) {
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
        ‹ {backTo}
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
            <PluginTile p={file.plugin} big />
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
