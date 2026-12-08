import type { CropRect, PhotoColor } from '../types/moodboard';

type Triple = [number, number, number];
const linear = (value: number) => {
  const channel = value / 255;
  return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
};
const labCurve = (value: number) => value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116;

export function rgbToLab(rgb: Triple): Triple {
  const [r, g, b] = rgb.map(linear);
  const x = labCurve((.4124564 * r + .3575761 * g + .1804375 * b) / .95047);
  const y = labCurve(.2126729 * r + .7151522 * g + .072175 * b);
  const z = labCurve((.0193339 * r + .119192 * g + .9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

export function hexToLab(hex: string): Triple {
  return rgbToLab([1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16)) as Triple);
}

const distanceSquared = (a: Triple, b: Triple) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const hexColor = (rgb: Triple) => '#' + rgb.map(value => Math.round(value).toString(16).padStart(2, '0')).join('');
const emptyCluster = () => ({ rgb: [0, 0, 0] as Triple, lab: [0, 0, 0] as Triple, count: 0 });

export async function extractPhotoColors(source: string, crop?: CropRect): Promise<PhotoColor[]> {
  const image = new Image();
  if (/^(?:asset:|https?:\/\/asset\.localhost\/)/.test(source)) image.crossOrigin = 'anonymous';
  image.src = source;
  await image.decode();
  const bounds = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const width = bounds.w * image.naturalWidth, height = bounds.h * image.naturalHeight;
  const scale = Math.min(1, 48 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d')!;
  context.drawImage(image, bounds.x * image.naturalWidth, bounds.y * image.naturalHeight, width, height, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);

  // Quantize before clustering so pixels in near-identical sRGB bins share a single Lab conversion.
  const bins = new Map<number, { rgb: Triple; count: number }>();
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    if (!alpha) continue;
    const key = (data[i] >> 4) * 256 + (data[i + 1] >> 4) * 16 + (data[i + 2] >> 4);
    const bin = bins.get(key) ?? { rgb: [0, 0, 0], count: 0 };
    for (let channel = 0; channel < 3; channel++) bin.rgb[channel] += data[i + channel] * alpha;
    bin.count += alpha;
    total += alpha;
    bins.set(key, bin);
  }
  if (!total) return [];

  const samples = [...bins.values()].sort((a, b) => b.count - a.count).map(({ rgb, count }) => {
    const mean = rgb.map(channel => channel / count) as Triple;
    return { rgb: mean, lab: rgbToLab(mean), count };
  });
  const centers = [samples[0].lab];
  while (centers.length < Math.min(5, samples.length)) {
    let best = samples[0], spread = 0;
    for (const sample of samples) {
      const separation = Math.min(...centers.map(center => distanceSquared(center, sample.lab))) * Math.sqrt(sample.count);
      if (separation > spread) { best = sample; spread = separation; }
    }
    if (!spread) break;
    centers.push(best.lab);
  }

  let clusters = centers.map(emptyCluster);
  for (let pass = 0; pass < 7; pass++) {
    clusters = centers.map(emptyCluster);
    for (const sample of samples) {
      let nearest = 0, error = Infinity;
      centers.forEach((center, index) => {
        const candidate = distanceSquared(center, sample.lab);
        if (candidate < error) { error = candidate; nearest = index; }
      });
      const cluster = clusters[nearest];
      cluster.count += sample.count;
      for (let channel = 0; channel < 3; channel++) {
        cluster.lab[channel] += sample.lab[channel] * sample.count;
        cluster.rgb[channel] += sample.rgb[channel] * sample.count;
      }
    }
    clusters.forEach((cluster, index) => {
      if (cluster.count) centers[index] = cluster.lab.map(value => value / cluster.count) as Triple;
    });
  }
  return clusters.filter(cluster => cluster.count).sort((a, b) => b.count - a.count).map(cluster => {
    const rgb = cluster.rgb.map(value => value / cluster.count) as Triple;
    return { hex: hexColor(rgb), lab: cluster.lab.map(value => value / cluster.count) as Triple, weight: Math.min(1, cluster.count / total) };
  });
}

export const COLOR_MATCH_THRESHOLD = 28;

export function photoColorScore(target: Triple, palette: readonly PhotoColor[]) {
  return Math.min(...palette.map(({ lab, weight }) => Math.sqrt(distanceSquared(target, lab)) + 12 * (1 - Math.sqrt(weight))));
}

export function representativeColors(palette: readonly PhotoColor[]) {
  const representatives: PhotoColor[] = [];
  for (const color of [...palette].sort((a, b) => b.weight - a.weight)) {
    if (representatives.every(known => distanceSquared(known.lab, color.lab) >= 11 ** 2)) representatives.push(color);
    if (representatives.length === 12) break;
  }
  return representatives.map(color => color.hex);
}
