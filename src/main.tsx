import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { X } from 'lucide-react';
import { startViewer, useViewerStore } from './store/useViewerStore';
import './viewer.css';
import { MoodboardWorkspace } from './components/moodboard/MoodboardWorkspace';

function Viewer() {
  const ready = useViewerStore(state => state.ready);
  const activeId = useViewerStore(state => state.activeId);
  const notice = useViewerStore(state => state.notice);
  const notify = useViewerStore(state => state.notify);
  useEffect(() => {
    void startViewer().catch(() => notify('Хранилище проектов недоступно. Разрешите IndexedDB и обновите страницу.'));
  }, [notify]);
  return <>
    {ready ? <MoodboardWorkspace key={activeId} /> : <main className="viewer-start" aria-live="polite">
      <h1>SketchBox Viewer</h1><p>{notice || 'Открываем проекты…'}</p>
    </main>}
    {ready && notice && <div className="viewer-notice" role="alert">
      {notice}<button type="button" aria-label="Закрыть уведомление" onClick={() => notify('')}><X size={16} /></button>
    </div>}
  </>;
}
createRoot(document.getElementById('root')!).render(<Viewer />);
