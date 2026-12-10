import { useState } from 'react';

export const defaultKeys = { inspect: 'Digit1', crop: 'KeyC', pack: 'KeyA', chat: 'Tab', tools: 'KeyI', favorite: 'KeyF', undo: 'KeyZ', redo: 'KeyY' };
export type BoardKeys = typeof defaultKeys;
export const gridLayoutModes = ['contain', 'masonry', 'cover'] as const;
export const gridCoverRatios = { '4:5': 4 / 5, '1:1': 1, '3:2': 3 / 2 } as const;
export type GridLayoutMode = typeof gridLayoutModes[number];
export type GridCoverRatio = keyof typeof gridCoverRatios;
export const visualProfiles = ['economy', 'balanced', 'maximum'] as const;
type VisualProfile = typeof visualProfiles[number];
export type VisualPreferences = {
  profile: VisualProfile | 'custom';
  rendering: VisualProfile;
  clearing: boolean;
  intensity: number;
  sensitivity: number;
  fieldSize: number;
  membrane: boolean;
  airDissolve: boolean;
  signatureSplash: boolean;
};

export function visualPreset(profile: VisualProfile): VisualPreferences {
  const enabled = profile !== 'economy';
  return { profile, rendering: profile, clearing: enabled, intensity: 100, sensitivity: 100, fieldSize: 100,
    membrane: enabled, airDissolve: enabled, signatureSplash: enabled };
}

function loadVisualPreferences(value: unknown): VisualPreferences {
  const fallback = visualPreset('maximum');
  if (!value || typeof value !== 'object') return fallback;
  const stored = value as Partial<VisualPreferences> & { noir?: unknown };
  if (stored.profile !== 'custom') {
    return stored.profile && visualProfiles.includes(stored.profile) ? visualPreset(stored.profile) : fallback;
  }
  const rendering = stored.rendering && visualProfiles.includes(stored.rendering) ? stored.rendering : fallback.rendering;
  const base = visualPreset(rendering);
  const toggle = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;
  const percent = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : 100;
  return {
    ...base, profile: 'custom',
    clearing: toggle(stored.clearing, base.clearing),
    intensity: percent(stored.intensity, 0, 100),
    sensitivity: percent(stored.sensitivity, 25, 200),
    fieldSize: percent(stored.fieldSize, 50, 200),
    membrane: toggle(stored.membrane, base.membrane),
    airDissolve: toggle(stored.airDissolve, base.airDissolve),
    signatureSplash: toggle(stored.signatureSplash, typeof stored.noir === 'boolean' ? stored.noir : base.signatureSplash),
  };
}

export type BoardPreferences = {
  keys: BoardKeys;
  optimize: boolean;
  swapSelection: boolean;
  confirmSingleTrash: boolean;
  gridLayoutMode: GridLayoutMode;
  gridCoverRatio: GridCoverRatio;
  visual: VisualPreferences;
};
const storageKey = 'sketchbox.moodboard.preferences';
const startupSplashKey = 'sketchbox.signature-splash.enabled';
const defaults: BoardPreferences = { keys: defaultKeys, optimize: true, swapSelection: false, confirmSingleTrash: false,
  gridLayoutMode: 'masonry', gridCoverRatio: '4:5', visual: visualPreset('maximum') };

export const keyChoices = ['Tab', ...Array.from('1234567890', n => 'Digit' + n),
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', letter => 'Key' + letter)];
export const keyLabel = (code: string) => code.replace(/^(Digit|Key)/, '');

export function loadPreferences(): BoardPreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (typeof window !== 'undefined' && typeof stored?.visual?.signatureSplash === 'boolean') {
      localStorage.setItem(startupSplashKey, String(stored.visual.signatureSplash));
    } else if (typeof window !== 'undefined' && typeof stored?.visual?.noir === 'boolean') {
      localStorage.setItem(startupSplashKey, String(stored.visual.noir));
    }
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
      confirmSingleTrash: stored.confirmSingleTrash === true,
      gridLayoutMode: gridLayoutModes.includes(stored.gridLayoutMode) ? stored.gridLayoutMode : defaults.gridLayoutMode,
      gridCoverRatio: Object.hasOwn(gridCoverRatios, stored.gridCoverRatio) ? stored.gridCoverRatio : defaults.gridCoverRatio,
      visual: loadVisualPreferences(stored.visual),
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

export function startupSplashEnabled() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    const value = stored?.visual?.signatureSplash ?? stored?.visual?.noir;
    if (typeof value === 'boolean') {
      localStorage.setItem(startupSplashKey, String(value));
      return value;
    }
    return true;
  } catch { return true; }
}
