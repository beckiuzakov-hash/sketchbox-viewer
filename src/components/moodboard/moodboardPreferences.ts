import { useState } from 'react';

export const defaultKeys = { inspect: 'Digit1', crop: 'KeyC', pack: 'KeyA', chat: 'Tab', tools: 'KeyI', favorite: 'KeyF', undo: 'KeyZ', redo: 'KeyY' };
export type BoardKeys = typeof defaultKeys;
export const gridLayoutModes = ['contain', 'masonry', 'cover'] as const;
export const gridCoverRatios = { '4:5': 4 / 5, '1:1': 1, '3:2': 3 / 2 } as const;
export type GridLayoutMode = typeof gridLayoutModes[number];
export type GridCoverRatio = keyof typeof gridCoverRatios;
export type BoardPreferences = {
  keys: BoardKeys;
  optimize: boolean;
  swapSelection: boolean;
  gridLayoutMode: GridLayoutMode;
  gridCoverRatio: GridCoverRatio;
};
const storageKey = 'sketchbox.moodboard.preferences';
const defaults: BoardPreferences = { keys: defaultKeys, optimize: true, swapSelection: false, gridLayoutMode: 'masonry', gridCoverRatio: '4:5' };

export const keyChoices = ['Tab', ...Array.from('1234567890', n => 'Digit' + n),
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', letter => 'Key' + letter)];
export const keyLabel = (code: string) => code.replace(/^(Digit|Key)/, '');

function loadPreferences(): BoardPreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!stored) return defaults;
    const keys = { ...defaultKeys };
    for (const action of Object.keys(keys) as (keyof BoardKeys)[]) {
      if (keyChoices.includes(stored.keys?.[action])) keys[action] = stored.keys[action];
    }
    for (const action of ['tools', 'favorite'] as const) {
      if (stored.keys?.[action]) continue;
      const taken = (Object.keys(keys) as (keyof BoardKeys)[]).filter(key => key !== action && key !== 'undo' && key !== 'redo').map(key => keys[key]);
      keys[action] = [defaultKeys[action], ...keyChoices.filter(code => code.startsWith('Key'))].find(code => !taken.includes(code))!;
    }
    return {
      keys, optimize: stored.optimize !== false, swapSelection: stored.swapSelection === true,
      gridLayoutMode: gridLayoutModes.includes(stored.gridLayoutMode) ? stored.gridLayoutMode : defaults.gridLayoutMode,
      gridCoverRatio: Object.hasOwn(gridCoverRatios, stored.gridCoverRatio) ? stored.gridCoverRatio : defaults.gridCoverRatio,
    };
  } catch { return defaults; }
}

export function useMoodboardPreferences() {
  const [preferences, setPreferences] = useState(loadPreferences);
  return [preferences, (next: BoardPreferences) => {
    setPreferences(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep the session settings. */ }
  }] as const;
}
