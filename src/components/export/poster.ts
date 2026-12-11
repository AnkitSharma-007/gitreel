/**
 * The ready-state preview's poster: the finale's last frame, grabbed from the exported
 * MP4 with a detached `<video>` (plan §5.6 `poster=finale-frame`). Best effort: resolves
 * null when the browser won't decode a detached video (then the preview shows its own
 * first frame).
 */
const POSTER_TIMEOUT_MS = 4000;
/** Poster width in pixels (height follows the video's aspect). Small: it's a placeholder. */
const POSTER_WIDTH = 540;

export function capturePoster(url: string): Promise<Blob | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const video = document.createElement('video');
    let done = false;
    const finish = (blob: Blob | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      resolve(blob);
    };
    const timer = setTimeout(() => finish(null), POSTER_TIMEOUT_MS);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.addEventListener('error', () => finish(null), { once: true });
    video.addEventListener(
      'loadedmetadata',
      () => {
        video.currentTime = Math.max(0, video.duration - 0.05);
      },
      { once: true },
    );
    video.addEventListener(
      'seeked',
      () => {
        try {
          const w = Math.min(POSTER_WIDTH, video.videoWidth);
          const h = Math.round((video.videoHeight / video.videoWidth) * w);
          if (!w || !h) return finish(null);
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return finish(null);
          ctx.drawImage(video, 0, 0, w, h);
          canvas.toBlob((b) => finish(b), 'image/jpeg', 0.85);
        } catch {
          finish(null);
        }
      },
      { once: true },
    );
    video.src = url;
  });
}
