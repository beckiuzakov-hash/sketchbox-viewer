import { useCallback, useEffect, useRef, useState } from 'react';
import { Pin } from 'lucide-react';
import { getVersion } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { version as packageVersion } from '../../package.json';
import { viewerChangelog } from '../data/viewerChangelog';

export function useDesktopControls(enabled: boolean, notify: (message: string) => void) {
  const [pinned, setPinned] = useState(false);
  const [update, setUpdate] = useState<Update>();
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(packageVersion);
  const [updateStatus, setUpdateStatus] = useState('');
  const operation = useRef(false);
  const pinPending = useRef(false);

  const checkUpdates = useCallback(async (manual = false) => {
    if (operation.current || update) return;
    operation.current = true;
    setBusy(true);
    if (manual) setUpdateStatus('Проверяем обновления…');
    try {
      const next = await check({ timeout: 15000 });
      if (next) setUpdate(next);
      if (manual) setUpdateStatus(next ? '' : 'Установлена последняя версия.');
    } catch {
      if (manual) setUpdateStatus('Не удалось проверить обновления.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }, [update]);

  useEffect(() => {
    if (enabled) void checkUpdates();
  }, [enabled, checkUpdates]);
  useEffect(() => {
    if (enabled) void getVersion().then(setVersion).catch(() => {});
  }, [enabled]);

  async function togglePin() {
    if (pinPending.current) return;
    pinPending.current = true;
    try {
      await getCurrentWindow().setAlwaysOnTop(!pinned);
      setPinned(!pinned);
    } catch {
      notify('Не удалось изменить режим «Поверх окон».');
    } finally {
      pinPending.current = false;
    }
  }

  async function installUpdate() {
    if (!update || operation.current) return;
    operation.current = true;
    setBusy(true);
    setUpdateStatus('');
    try {
      await update.downloadAndInstall();
      await relaunch();
    } catch {
      setUpdateStatus('Не удалось установить обновление.');
      notify('Не удалось установить обновление.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  const installButton = <button type="button" disabled={busy} onClick={() => void installUpdate()}>
    {busy ? 'Обновляем…' : 'Обновить и перезапустить'}
  </button>;

  return {
    settings: <div className="viewer-app-settings">
      <p className="viewer-settings-version">SketchBox Viewer <span>v{version}</span></p>
      <button type="button" disabled={!enabled || busy || !!update} onClick={() => void checkUpdates(true)}>
        Проверить обновления
      </button>
      {update && <div className="viewer-settings-update"><span>Доступна версия v{update.version}</span>{installButton}</div>}
      {updateStatus && <p role="status" className="viewer-settings-status">{updateStatus}</p>}
      {!enabled && <p className="viewer-settings-status">Обновления доступны в приложении для Windows.</p>}
      {enabled && <button type="button" aria-pressed={pinned} onClick={() => void togglePin()}>
        <Pin size={14} aria-hidden="true" /> Поверх окон
      </button>}
      <a target="_blank" rel="noreferrer"
        href="https://github.com/beckiuzakov-hash/sketchbox-viewer#support-the-project">Поддержать проект ↗</a>
      <section className="viewer-changelog" aria-labelledby="viewer-changelog-title">
        <h3 id="viewer-changelog-title">История обновлений</h3>
        {viewerChangelog.map(({ version: release, changes }) => <article key={release}>
          <h4>v{release}{release === version && <span>Текущая версия</span>}</h4>
          <ul>{changes.map(change => <li key={change}>{change}</li>)}</ul>
        </article>)}
      </section>
    </div>,
    banner: enabled && update ? <aside className="viewer-update" aria-label="Обновление приложения">
      <span role="status">Доступна новая версия</span>
      {installButton}
    </aside> : undefined,
  };
}
