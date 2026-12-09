export const maxCoverPatina = 2.5;

export type CoverSettings = {
  x: number; y: number; zoom: number;
  patina: number; grain: number; grainSize: number;
  titleColor: 'auto' | 'ivory' | 'graphite';
  showTitle: boolean; showMetadata: boolean;
};

export const defaultCover: CoverSettings = {
  x: .5, y: .5, zoom: 1, patina: 1, grain: 1, grainSize: 1,
  titleColor: 'auto', showTitle: true, showMetadata: true,
};

export function coverRect(width: number, height: number, settings: CoverSettings) {
  const scale = settings.zoom / Math.min(width, height);
  const w = width * scale, h = height * scale;
  return { w, h, x: (1 - w) * settings.x, y: (1 - h) * settings.y };
}
