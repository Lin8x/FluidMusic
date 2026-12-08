import { useEffect, useState } from 'preact/hooks';
import { Intro } from './Intro';
import { Row } from '../components/SettingsUi';
import { t } from '../lib/i18n';
import { formatAgo } from '../lib/format';
import { conn, me, showToast } from '../lib/store';
import {
  available,
  checkForUpdates,
  diagnostics,
  output,
  progress,
  refreshServerUpdate,
  restartApp,
  serverUpdate,
  setUpdatePrefs,
  updateError,
  updateInfo,
  updateNow,
  updatePrefs,
  updateServerNow,
  updateStatus,
  verification,
  VERSION,
} from '../lib/updates/updater';
import type { CheckInterval } from '../lib/updates/schedule';

function Choice<T extends string>({ value, options, onPick, label }: { value: T; options: [T, string][]; onPick: (v: T) => void; label: string }) {
  return (
    <div class="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button class={`b seg-i${value === v ? ' on' : ''}`} aria-pressed={value === v} onClick={() => onPick(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(t('updates.copied'));
  } catch {
    showToast(text);
  }
}

export function AboutUpdates() {
  const info = updateInfo.value;
  const st = updateStatus.value;
  const a = available.value;
  const p = updatePrefs.value;
  const v = verification.value;
  const c = conn.value;
  const admin = me.value?.role === 'admin';
  const [intro, setIntro] = useState(false);
  useEffect(() => {
    if (c && admin) void refreshServerUpdate(c.url, c.token);
  }, [c?.url, admin]);

  const statusText = {
    idle: t('updates.check'),
    checking: t('updates.checking'),
    'up-to-date': t('updates.upToDate'),
    available: a ? t('updates.available', { version: a.version }) : t('updates.check'),
    downloading: t('updates.downloading'),
    ready: t('updates.ready'),
    installing: t('updates.installing'),
    running: t('updates.running'),
    done: t('updates.done'),
    error: t('updates.check'),
  }[st];
  const pct = progress.value?.total ? Math.round((100 * progress.value.done) / progress.value.total) : null;
  const method = info?.method ?? 'none';
  const canUpdate = method !== 'none' && (info?.keys ?? false);
  const su = serverUpdate.value;

  return (
    <div class="set-block about">
      {intro && <Intro onDone={() => setIntro(false)} />}
      <div class="set-t">FluidMusic {VERSION}</div>
      <p class="set-s">{t('about.tagline')}</p>
      <button class="b lnk" onClick={() => setIntro(true)}>
        Watch the intro again
      </button>
      {info && <p class="set-s">{t('about.version', { version: VERSION, label: info.label })}</p>}

      <h3 class="set-h">{t('updates.header')}</h3>
      <Row
        title={statusText + (st === 'downloading' && pct !== null ? ` · ${pct}%` : '')}
        sub={p.lastCheck ? t('updates.lastChecked', { when: formatAgo(p.lastCheck) }) : t('updates.never')}
      >
        {(st === 'idle' || st === 'up-to-date' || st === 'error') && (
          <button class="b btn" onClick={() => void checkForUpdates()} disabled={method === 'none'}>
            {t('updates.check')}
          </button>
        )}
        {(st === 'available' || st === 'ready') && canUpdate && (
          <button class="b btn primary" onClick={() => void updateNow()}>
            {method === 'reload' ? t('updates.reload') : st === 'ready' ? t('updates.install') : t('updates.updateNow')}
          </button>
        )}
        {st === 'done' && (
          <button class="b btn primary" onClick={() => void restartApp()}>
            {t('updates.restart')}
          </button>
        )}
      </Row>
      {updateError.value && <p class="set-s warn" role="alert">{updateError.value}</p>}
      {method === 'none' && <p class="set-s">{t('updates.dev')}</p>}
      {method !== 'none' && info && !info.keys && <p class="set-s warn">{t('updates.noKeys')}</p>}
      {method === 'command' && info?.command && <p class="set-s">{t('updates.command', { label: info.label, command: info.command })}</p>}
      {method === 'handoff' && info?.command && <p class="set-s">{t('updates.handoff', { label: info.label, command: info.command })}</p>}
      {method === 'reload' && <p class="set-s">{t('updates.web')}</p>}
      {a?.notes && (st === 'available' || st === 'ready') && (
        <details class="notes" open>
          <summary>{t('updates.notes')}</summary>
          <pre class="set-s">{a.notes}</pre>
        </details>
      )}
      {output.value.length > 0 && <pre class="update-log mono">{output.value.join('\n')}</pre>}

      <Row title={t('updates.auto')} sub={t('updates.autoSub')}>
        <Choice<CheckInterval>
          label={t('updates.auto')}
          value={p.auto ? p.interval : 'manual'}
          options={[
            ['daily', t('updates.interval.daily')],
            ['weekly', t('updates.interval.weekly')],
            ['manual', t('updates.interval.manual')],
          ]}
          onPick={(interval) => setUpdatePrefs({ interval, auto: interval !== 'manual' })}
        />
      </Row>
      <Row title={t('updates.mode')}>
        <Choice
          label={t('updates.mode')}
          value={p.mode}
          options={[
            ['notify', t('updates.mode.notify')],
            ['download', t('updates.mode.download')],
          ]}
          onPick={(mode) => setUpdatePrefs({ mode })}
        />
      </Row>
      <Row title={t('updates.channel')} sub={t('updates.channelSub')}>
        <Choice
          label={t('updates.channel')}
          value={p.channel}
          options={[
            ['stable', t('updates.channel.stable')],
            ['beta', t('updates.channel.beta')],
          ]}
          onPick={(channel) => setUpdatePrefs({ channel })}
        />
      </Row>
      <p class="set-s">{t('updates.how')}</p>

      {su && c && (
        <>
          <h3 class="set-h">Server</h3>
          <Row
            title={su.latest ? `FluidMusic server ${su.latest} is ready` : `FluidMusic server ${su.current}`}
            sub={su.latest ? su.notes || undefined : t('updates.upToDate')}
          >
            {su.latest && su.canUpdate && (
              <button
                class="b btn primary"
                onClick={() =>
                  updateServerNow(c.url, c.token)
                    .then(() => refreshServerUpdate(c.url, c.token))
                    .catch((e) => showToast(String(e)))
                }
              >
                {t('updates.updateNow')}
              </button>
            )}
            {su.latest && !su.canUpdate && (
              <button class="b btn" onClick={() => void copy(su.command)}>
                {t('updates.copy')}
              </button>
            )}
          </Row>
          {su.latest && !su.canUpdate && <p class="set-s mono">{su.command}</p>}
        </>
      )}

      <h3 class="set-h">{t('verify.header')}</h3>
      <Row
        title={
          {
            official: t('verify.official'),
            mismatch: t('verify.mismatch'),
            store: t('verify.store'),
            'unsigned-build': t('verify.unsigned'),
            unknown: t('verify.unknown'),
            https: t('verify.https'),
          }[v?.status ?? 'unknown']
        }
        sub={[v?.detail, v?.fingerprint && `Key ${v.fingerprint}`].filter(Boolean).join(' · ')}
      />

      <h3 class="set-h">{t('privacy.header')}</h3>
      <Row title={t('privacy.analytics')} sub={t('privacy.analyticsSub')}>
        <span class="ok">{t('privacy.none')}</span>
      </Row>
      <Row title={t('lang.title')} sub={t('lang.sub')}>
        <span>English</span>
      </Row>
      <Row title={t('diag.title')} sub={t('diag.sub')}>
        <button class="b btn" onClick={() => void copy(diagnostics({ 'Connected to a server': !!c, 'Server admin': admin }))}>
          {t('updates.copy')}
        </button>
      </Row>
    </div>
  );
}
