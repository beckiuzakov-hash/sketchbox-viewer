let tile: string | undefined;

export function getFilmGrainTile() {
  if (tile) return tile;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) return '';
  const image = context.createImageData(128, 128);
  for (let offset = 0; offset < image.data.length; offset += 4) {
    const value = 128 + Math.floor(Math.random() * 65);
    image.data[offset] = value;
    image.data[offset + 1] = value;
    image.data[offset + 2] = value;
    image.data[offset + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  tile = canvas.toDataURL('image/png');
  return tile;
}
