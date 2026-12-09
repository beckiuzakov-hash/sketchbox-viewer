import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Grid2X2, Info, Keyboard, Settings, Volume2, X } from 'lucide-react';
import type { BoardBackground } from '../../types/moodboard';
import { defaultKeys, gridCoverRatios, gridLayoutModes, keyChoices, keyLabel, type BoardKeys, type BoardPreferences, type GridCoverRatio } from './moodboardPreferences';
import type { useTactileAudio } from './tactileAudio';

export const DEFAULT_BOARD_BACKGROUND: BoardBackground = { color: '#f4f3ef', dots: true };

const PRESETS = [
  { name: 'Светлая бумага', color: DEFAULT_BOARD_BACKGROUND.color },
  { name: 'Тёмно-серый', color: '#242625' },
];
const gridLayoutLabels = {
  contain: 'С полями',
  masonry: 'Пазл (оригинал)',
  cover: 'Единый кроп',
};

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

export function MoodboardSettings({ background, change, preferences, save, audio, readOnly, appSettings, grainTile, open, onOpenChange }: {
  background: BoardBackground;
  change: (next: BoardBackground) => void;
  preferences: BoardPreferences;
  save: (next: BoardPreferences) => void;
  audio: ReturnType<typeof useTactileAudio>;
  readOnly: boolean;
  appSettings: ReactNode;
  grainTile?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState(0);
  const sections = [
    { label: 'Холст и фото', icon: Grid2X2 },
    { label: 'Звук', icon: Volume2 },
    { label: 'Клавиши', icon: Keyboard },
    { label: 'О программе', icon: Info },
  ];

  useLayoutEffect(() => {
    const drawer = panel.current;
    if (!drawer) return;
    drawer.inert = !open;
    if (open) drawer.querySelector<HTMLButtonElement>('button[aria-current="true"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const { target } = event;
      if (target instanceof Node && !panel.current?.contains(target) && !trigger.current?.contains(target)) {
        onOpenChange(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      onOpenChange(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onOpenChange]);

  return <>
    <button ref={trigger} className="ed-settings-trigger ed-header-action" type="button" aria-label="Настройки"
      title="Настройки" aria-expanded={open} aria-controls="moodboard-settings"
      onPointerDown={event => event.stopPropagation()} onClick={event => {
        event.stopPropagation();
        onOpenChange(!open);
      }}><Settings size={17} aria-hidden="true" /></button>
    {createPortal(<div ref={panel} id="moodboard-settings" className="ed-settings-panel" role="region"
      aria-label="Настройки" aria-hidden={!open} data-board-settings data-open={open}
      style={{ '--ed-grain-tile': grainTile ?? 'none' } as CSSProperties}
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      <nav className="ed-settings-rail" aria-label="Разделы настроек">
        {sections.map(({ label, icon: Icon }, index) => <button type="button" key={label}
          aria-label={label} title={label} aria-current={activeSection === index} onClick={() => {
            if (activeSection !== index && content.current) content.current.scrollTop = 0;
            setActiveSection(index);
          }}>
          <Icon size={19} strokeWidth={1.6} aria-hidden="true" /><span aria-hidden="true">0{index + 1}</span>
        </button>)}
      </nav>
      <header className="ed-settings-header">
        <h2>{sections[activeSection].label}</h2>
        <button className="ed-settings-close" type="button" aria-label="Закрыть настройки" onClick={() => {
          onOpenChange(false);
          trigger.current?.focus();
        }}>
          <X size={20} strokeWidth={1.6} aria-hidden="true" />
        </button>
      </header>
      <div ref={content} className="ed-settings-content">
      {activeSection === 0 && <>
      <fieldset disabled={readOnly}><legend>Фон холста</legend>
      <div className="ed-settings-presets">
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
      <fieldset>
        <legend>Вид сетки</legend>
        <div className="ed-settings-grid-modes">
          {gridLayoutModes.map(mode => <button type="button" key={mode} aria-pressed={preferences.gridLayoutMode === mode}
            onClick={() => save({ ...preferences, gridLayoutMode: mode })}>{gridLayoutLabels[mode]}</button>)}
        </div>
        {preferences.gridLayoutMode === 'cover' && <label>Пропорции кадра
          <select value={preferences.gridCoverRatio} onChange={event =>
            save({ ...preferences, gridCoverRatio: event.currentTarget.value as GridCoverRatio })}>
            {Object.keys(gridCoverRatios).map(ratio => <option key={ratio}>{ratio}</option>)}
          </select>
        </label>}
      </fieldset>
      <fieldset>
        <label>Оптимизация фото (WebP · до 1600 px) <input type="checkbox" checked={preferences.optimize}
          onChange={event => save({ ...preferences, optimize: event.currentTarget.checked })} /></label>
      </fieldset>
      </>}
      {activeSection === 1 && <fieldset aria-label="Звук">
        <label>Щелчок <input type="checkbox" checked={audio.enabled} onChange={audio.toggle} /></label>
      </fieldset>}
      {activeSection === 2 && <fieldset aria-label="Сочетания клавиш">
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
      }
      {activeSection === 3 && <>{appSettings}</>}
      </div>
    </div>, document.body)}
  </>;
}
