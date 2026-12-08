import { useEffect, useState } from 'react';

export function useImageUrl(blob?: Blob) {
  const [preview, setPreview] = useState<{ blob: Blob; url: string }>();

  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setPreview({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  return preview && preview.blob === blob ? preview.url : undefined;
}
