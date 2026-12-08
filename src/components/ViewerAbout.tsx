import type { ReactNode, RefObject } from 'react';
import { X } from 'lucide-react';
import { viewerChangelog } from '../data/viewerChangelog';

export function ViewerAbout({ dialog, version, updates }: {
  dialog: RefObject<HTMLDialogElement>;
  version: string;
  updates: ReactNode;
}) {
  return <dialog ref={dialog} className="viewer-about" aria-labelledby="viewer-about-title">
    <header className="viewer-about-header">
      <div>
        <h2 id="viewer-about-title">О программе и обновления</h2>
        <p>SketchBox Viewer <span className="viewer-version">v{version}</span></p>
      </div>
      <button type="button" aria-label="Закрыть окно «О программе»" onClick={() => dialog.current?.close()}>
        <X size={19} />
      </button>
    </header>
    <p>Просмотрщик изображений и доска референсов для Windows на Tauri v2 и Rust. Установщик первого релиза весил 3,6 МБ.</p>
    {updates}
    <a className="viewer-about-support" target="_blank" rel="noreferrer"
      href="https://github.com/beckiuzakov-hash/sketchbox-viewer#support-the-project">Поддержать проект ↗</a>
    <section className="viewer-changelog" aria-labelledby="viewer-changelog-title">
      <h3 id="viewer-changelog-title">История обновлений</h3>
      {viewerChangelog.map(({ version: release, changes }) => <article key={release}>
        <h4>v{release}{release === version && <span>Текущая версия</span>}</h4>
        <ul>{changes.map(change => <li key={change}>{change}</li>)}</ul>
      </article>)}
    </section>
  </dialog>;
}
