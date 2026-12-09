type NoiseOptions = { width: number; height: number; ink: string; seed: number };
const textures = new Map<string, string>();

function noiseSampler(seed: number) {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/** The random sample at each pixel is independent, so the grain tile has no seam. */
export function stippleNoise({ width, height, ink, seed }: NoiseOptions) {
  const key = JSON.stringify([width, height, ink, seed]);
  const cached = textures.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const image = ctx.createImageData(width, height);
  const rgb = [1, 3, 5].map(i => parseInt(ink.slice(i, i + 2), 16));
  const sample = noiseSampler(seed);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const random = sample();
      if (random >= .55) continue;
      const i = (y * width + x) * 4;
      image.data[i] = rgb[0]; image.data[i + 1] = rgb[1]; image.data[i + 2] = rgb[2];
      image.data[i + 3] = 125 + (Math.floor(random * 4294967296) & 127);
    }
  }
  ctx.putImageData(image, 0, 0);
  const url = 'url("' + canvas.toDataURL('image/png') + '")';
  textures.set(key, url);
  return url;
}

export function editorialTextures() {
  return {
    '--paper-grain': stippleNoise({ width: 256, height: 256, ink: '#211913', seed: 71 }),
    '--charcoal-grain': stippleNoise({ width: 256, height: 256, ink: '#f5ead9', seed: 79 }),
  };
}
