import { useCallback, useEffect, useRef, useState } from 'react';
import { Pin } from 'lucide-react';
import { getVersion } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { version as packageVersion } from '../../package.json';
import { ViewerAbout } from './ViewerAbout';

export function useDesktopControls(enabled: boolean, notify: (message: string) => void) {
  const [pinned, setPinned] = useState(false);
  const [update, setUpdate] = useState<Update>();
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(packageVersion);
  const [updateStatus, setUpdateStatus] = useState('');
  const about = useRef<HTMLDialogElement>(null);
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

  const openAbout = () => about.current?.showModal();
  const installButton = <button type="button" disabled={busy} onClick={() => void installUpdate()}>
    {busy ? 'Обновляем…' : 'Обновить и перезапустить'}
  </button>;

  return {
    settings: <fieldset><legend>Приложение</legend>
      {enabled && <button type="button" aria-pressed={pinned} onClick={() => void togglePin()}>
        <Pin size={14} aria-hidden="true" /> Поверх окон
      </button>}
      <button type="button" aria-haspopup="dialog" onClick={openAbout}>О программе</button>
    </fieldset>,
    versionPill: <button type="button" className="viewer-version" aria-label={`О программе, версия ${version}`}
      aria-haspopup="dialog" onClick={openAbout}>v{version}</button>,
    about: <ViewerAbout dialog={about} version={version} updates={<div className="viewer-about-updates">
      <button type="button" disabled={!enabled || busy || !!update} onClick={() => void checkUpdates(true)}>
        Проверить обновления
      </button>
      {update && <><span>Доступна версия v{update.version}</span>{installButton}</>}
      {updateStatus && <p role="status">{updateStatus}</p>}
      {!enabled && <p>Обновления доступны в приложении для Windows.</p>}
    </div>} />,
    banner: enabled && update ? <aside className="viewer-update" aria-label="Обновление приложения">
      <span role="status">Доступна новая версия</span>
      {installButton}
    </aside> : undefined,
  };
}
