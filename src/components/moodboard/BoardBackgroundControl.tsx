import { useEffect, useRef, type ReactNode } from 'react';
import { Settings } from 'lucide-react';
import type { BoardBackground } from '../../types/moodboard';
import { defaultKeys, keyChoices, keyLabel, type BoardKeys, type BoardPreferences } from './moodboardPreferences';
import type { useTactileAudio } from './tactileAudio';

export const DEFAULT_BOARD_BACKGROUND: BoardBackground = { color: '#f4f3ef', dots: true };

const PRESETS = [
  { name: 'Светлая бумага', color: DEFAULT_BOARD_BACKGROUND.color },
  { name: 'Тёмно-серый', color: '#242625' },
];
const actions: Record<keyof BoardKeys, string> = {
  inspect: 'Полноэкранный просмотр', crop: 'Кроп', pack: 'Выровнять', chat: 'Чат', tools: 'Инструменты просмотра',
  favorite: 'Избранное', undo: 'Отменить', redo: 'Повторить',
};

export function isDarkBoard(color: string) {
  const rgb = [1, 3, 5].map(offset => {
    const channel = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 < .23;
}

export function MoodboardSettings({ background, change, preferences, save, audio, readOnly, appSettings }: {
  background: BoardBackground;
  change: (next: BoardBackground) => void;
  preferences: BoardPreferences;
  save: (next: BoardPreferences) => void;
  audio: ReturnType<typeof useTactileAudio>;
  readOnly: boolean;
  appSettings: ReactNode;
}) {
  const host = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (host.current?.open && event.target instanceof Node && !host.current.contains(event.target)) host.current.open = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !host.current?.open || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      host.current.open = false;
      summary.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  return <details ref={host} className="ed-settings" data-board-settings>
    <summary ref={summary} aria-label="Настройки мудборда" title="Настройки мудборда"><Settings size={17} /></summary>
    <div className="ed-settings-panel mood-background-panel" aria-label="Настройки мудборда">
      <strong>Настройки</strong>
      {appSettings}
      <fieldset disabled={readOnly}><legend>Фон холста</legend>
      <div className="mood-background-presets">
        {PRESETS.map(({ name, color }) => <button type="button" key={name} aria-pressed={background.color.toLowerCase() === color}
          onClick={() => change({ ...background, color })}>
          <span style={{ backgroundColor: color }} />{name}
        </button>)}
      </div>
      <label>Свой цвет <input aria-label="Свой цвет фона" type="color" value={background.color}
        onChange={event => change({ ...background, color: event.currentTarget.value })} /></label>
      <label>Сетка точек <input type="checkbox" checked={background.dots}
        onChange={event => change({ ...background, dots: event.currentTarget.checked })} /></label>
      </fieldset>
      <fieldset><legend>Звук</legend>
        <label>Щелчок <input type="checkbox" checked={audio.enabled} onChange={audio.toggle} /></label>
      </fieldset>
      <fieldset><legend>Оптимизация фото</legend>
        <label>WebP · до 1600 px <input type="checkbox" checked={preferences.optimize}
          onChange={e => save({ ...preferences, optimize: e.currentTarget.checked })} /></label>
      </fieldset>
      <fieldset><legend>Горячие клавиши</legend>
        {(Object.keys(actions) as (keyof BoardKeys)[]).map(action => {
          const modified = action === 'undo' || action === 'redo';
          const other = modified ? [action === 'undo' ? 'redo' : 'undo'] : ['inspect', 'crop', 'pack', 'chat', 'tools', 'favorite'].filter(key => key !== action);
          return <label key={action}>{actions[action]} <select aria-label={actions[action]} value={preferences.keys[action]}
            onChange={e => save({ ...preferences, keys: { ...preferences.keys, [action]: e.currentTarget.value } })}>
            {keyChoices.filter(code => modified ? code.startsWith('Key') : code !== 'Tab' || action === 'chat').map(code => <option key={code} value={code}
              disabled={other.some(key => preferences.keys[key as keyof BoardKeys] === code)}>
              {modified ? 'Ctrl/⌘+' : ''}{keyLabel(code)}
            </option>)}
          </select></label>;
        })}
        <label>Выбор в сетке <select value={String(preferences.swapSelection)}
          onChange={e => save({ ...preferences, swapSelection: e.currentTarget.value === 'true' })}>
          <option value="false">Ctrl/⌘ / Shift + клик</option>
          <option value="true">Shift / Ctrl/⌘ + клик</option>
        </select></label>
        <button type="button" onClick={() => save({ ...preferences, keys: defaultKeys, swapSelection: false })}>Сбросить сочетания</button>
      </fieldset>
    </div>
  </details>;
}
