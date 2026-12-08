import { useEffect, useState } from 'react';
import { desktopThumbnail } from '../../services/desktopThumbnail';
import type { DesktopImage } from '../../types/moodboard';

export function useDesktopThumbnail(image: DesktopImage | undefined, priority: 'cover' | 'grid') {
  const [preview, setPreview] = useState<{ image: DesktopImage; url: string }>();
  useEffect(() => {
    if (!image) return;
    const request = new AbortController();
    void desktopThumbnail(image, request.signal, priority).then(url => {
      if (!request.signal.aborted) setPreview({ image, url });
    }).catch(() => {});
    return () => request.abort();
  }, [image, priority]);

  return preview?.image === image ? preview?.url : undefined;
}
