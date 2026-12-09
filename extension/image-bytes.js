/* Shared by the service worker and content scripts. */
globalThis.readSketchBoxImage = async function readSketchBoxImage(url) {
  const limit = 24 * 1024 * 1024;
  const response = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(12000) });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    throw new Error('Не удалось загрузить фото.');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new Error('Фото превышает 24 МБ.');
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!size) throw new Error('Файл пуст.');
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();

  // Split on multiples of three to avoid padding until the final chunk.
  const encoded = [];
  const blockSize = 24 * 1024;
  for (let offset = 0; offset < bytes.length; offset += blockSize) {
    encoded.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + blockSize))));
  }
  return encoded.join('');
};
