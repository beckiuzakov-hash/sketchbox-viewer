import { useCallback, useEffect, useRef, useState } from 'react';
import { Pin } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';

export function useDesktopControls(enabled: boolean, notify: (message: string) => void) {
  const [pinned, setPinned] = useState(false);
  const [update, setUpdate] = useState<Update>();
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const pinPending = useRef(false);

  const checkUpdates = useCallback(async (manual = false) => {
    if (operation.current || update) return;
    operation.current = true;
    setBusy(true);
    try {
      const next = await check({ timeout: 15000 });
      if (next) setUpdate(next);
      else if (manual) notify('Установлена последняя версия.');
    } catch {
      if (manual) notify('Не удалось проверить обновления.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }, [notify, update]);

  useEffect(() => {
    if (enabled) void checkUpdates();
  }, [enabled, checkUpdates]);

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
    try {
      await update.downloadAndInstall();
      await relaunch();
    } catch {
      notify('Не удалось установить обновление.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return {
    settings: enabled ? <fieldset><legend>Приложение</legend>
      <button type="button" aria-pressed={pinned} onClick={() => void togglePin()}>
        <Pin size={14} aria-hidden="true" /> Поверх окон
      </button>
      <button type="button" disabled={busy || !!update} onClick={() => void checkUpdates(true)}>Проверить обновления</button>
    </fieldset> : undefined,
    banner: enabled && update ? <aside className="viewer-update" aria-label="Обновление приложения">
      <span role="status">Доступна новая версия</span>
      <button type="button" disabled={busy} onClick={() => void installUpdate()}>
        {busy ? 'Обновляем…' : 'Обновить и перезапустить'}
      </button>
    </aside> : undefined,
  };
}
