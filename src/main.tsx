import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FolderOpen, X } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useDesktopControls } from './components/DesktopControls';
import { pickDesktopFolder, readDesktopFolder } from './services/desktopFolder';
import { startViewer, useViewerStore } from './store/useViewerStore';
import { directoryFromFiles, droppedDirectory, pickDirectory, readFolder, type FolderSession } from './services/folderSession';
import './viewer.css';
import { MoodboardWorkspace } from './components/moodboard/MoodboardWorkspace';

const desktop = isTauri();

function Viewer() {
  const ready = useViewerStore(state => state.ready);
  const activeId = useViewerStore(state => state.activeId);
  const notice = useViewerStore(state => state.notice);
  const notify = useViewerStore(state => state.notify);
  const desktopControls = useDesktopControls(desktop, notify);
  const [folder, setFolder] = useState<FolderSession>();
  const [fallback, setFallback] = useState(false);
  const directoryInput = useRef<HTMLInputElement | null>(null);
  const request = useRef<AbortController>();
  const current = useRef<FolderSession>();
  const updateFolder = useCallback((next?: FolderSession) => {
    if (next?.id !== current.current?.id) current.current?.release();
    current.current = next;
    setFolder(next);
  }, []);

  const openDesktopFolder = useCallback(async (path?: string) => {
    request.current?.abort();
    const operation = new AbortController();
    request.current = operation;
    notify('');
    try {
      const selected = path ?? await pickDesktopFolder();
      if (!selected || operation.signal.aborted) return;
      const next = await readDesktopFolder(selected, operation.signal);
      if (!operation.signal.aborted) updateFolder(next);
    } catch {
      if (!operation.signal.aborted) notify('Не удалось открыть папку или изображение.');
    }
  }, [notify, updateFolder]);

  const openFolder = useCallback(async (
    pick: () => Promise<Awaited<ReturnType<typeof pickDirectory>>> | undefined,
    fromPicker = false,
  ) => {
    request.current?.abort();
    const operation = new AbortController();
    request.current = operation;
    notify('');
    setFallback(false);
    try {
      const pending = pick();
      if (!pending && fromPicker) {
        directoryInput.current?.click();
        return;
      }
      const directory = await pending;
      if (!directory || operation.signal.aborted) return;
      const next = await readFolder(directory, operation.signal, updateFolder);
      if (operation.signal.aborted) {
        if (current.current?.id !== next.id) next.release();
        return;
      }
      updateFolder(next);
    } catch (error) {
      if (operation.signal.aborted) return;
      const name = error instanceof DOMException ? error.name : '';
      if (fromPicker && ['SecurityError', 'NotAllowedError', 'AbortError'].includes(name)) {
        notify('Для системной папки выберите подпапку или перетащите папку прямо в окно');
        setFallback(true);
      } else {
        notify('Не удалось прочитать папку. Попробуйте выбрать подпапку.');
      }
    }
  }, [notify, updateFolder]);

  useEffect(() => {
    if (desktop) {
      let active = true;
      let unlisten: (() => void) | undefined;
      let dropped = false;
      void getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (active && payload.type === 'drop' && payload.paths[0]) {
          dropped = true;
          void openDesktopFolder(payload.paths[0]);
        }
      }).then(stop => {
        if (active) unlisten = stop;
        else stop();
      }).catch(() => {
        if (active) notify('Перетаскивание файлов недоступно.');
      });
      void invoke<string | null>('launch_image_path').then(path => {
        if (active && path && !dropped && !request.current) void openDesktopFolder(path);
      }).catch(() => {
        if (active) notify('Не удалось прочитать путь к изображению.');
      });
      return () => {
        active = false;
        unlisten?.();
        request.current?.abort();
      };
    }
    function dragOver(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
    function drop(event: DragEvent) {
      const transfer = event.dataTransfer;
      if (!transfer?.types.includes('Files')) return;
      event.preventDefault();
      const directory = droppedDirectory(transfer);
      if (!directory) return;
      event.stopPropagation();
      void openFolder(() => directory);
    }
    window.addEventListener('dragover', dragOver, true);
    window.addEventListener('drop', drop, true);
    return () => {
      window.removeEventListener('dragover', dragOver, true);
      window.removeEventListener('drop', drop, true);
      request.current?.abort();
      current.current?.release();
    };
  }, [notify, openDesktopFolder, openFolder]);
  useEffect(() => {
    void startViewer().catch(() => notify('Хранилище проектов недоступно. Разрешите IndexedDB и обновите страницу.'));
  }, [notify]);
  return <>
    <input ref={node => { directoryInput.current = node; node?.setAttribute('webkitdirectory', ''); }}
      type="file" multiple hidden onChange={event => {
        const selected = directoryFromFiles([...event.currentTarget.files ?? []]);
        event.currentTarget.value = '';
        if (selected) void openFolder(() => Promise.resolve(selected));
      }} />
    {ready ? <MoodboardWorkspace key={folder?.id ?? activeId} folder={folder}
      openFolder={() => void (desktop ? openDesktopFolder() : openFolder(pickDirectory, true))}
      appSettings={desktopControls.settings} versionPill={desktopControls.versionPill}
      closeFolder={() => { request.current?.abort(); updateFolder(); }} /> : <main className="viewer-start" aria-live="polite">
      <h1>SketchBox Viewer</h1><p>{notice || 'Открываем проекты…'}</p>
    </main>}
    {desktopControls.banner}
    {desktopControls.about}
    {ready && notice && <div className="viewer-notice" role="alert">
      {notice}{fallback && <button type="button" className="viewer-directory-fallback" onClick={() => directoryInput.current?.click()}><FolderOpen size={16} /> Выбрать папку</button>}<button type="button" aria-label="Закрыть уведомление" onClick={() => notify('')}><X size={16} /></button>
    </div>}
  </>;
}
createRoot(document.getElementById('root')!).render(<Viewer />);
