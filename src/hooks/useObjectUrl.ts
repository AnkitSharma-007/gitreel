'use client';
/**
 * `useObjectUrl(blob)`: an object URL for `blob`, revoked when `blob` changes and on
 * unmount (the export preview's poster).
 *
 * The export result and PNG-card URLs are created by the engine; `useExport` revokes
 * those on unmount (`controller.close()`).
 */
import { useEffect, useState } from 'react';

export function useObjectUrl(blob: Blob | null): string | null {
  const [entry, setEntry] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL is an external resource created here
    setEntry({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return entry && entry.blob === blob ? entry.url : null;
}
