// Card pictures, loaded only when they're about to be seen. The browser's own loading="lazy" fetches everything in a
// scrolling box at once: the whole cube is some 60 MB of images, with most of a second's decoding for every hundred.
import { useEffect, useMemo, useRef } from 'preact/hooks';

/** Scryfall's 146-pixel version, for thumbnails. */
export const thumbUrl = (image: string) => image.replace('/normal/', '/small/');

/** Pictures already shown once: in the browser's cache, so drawn at once when they come back. */
const shown = new Set<string>();
let watcher: IntersectionObserver | undefined;
function watch(img: HTMLImageElement): () => void {
  watcher ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target as HTMLImageElement;
      watcher!.unobserve(el);
      shown.add(el.dataset.src!);
      el.src = el.dataset.src!;
    }
  // scrollMargin: the same head start inside a scrolling box (newer browsers; others load as cards come into view).
  }, { rootMargin: '250px', scrollMargin: '250px' } as IntersectionObserverInit);
  watcher.observe(img);
  return () => watcher!.unobserve(img);
}

export function CardPicture({ src, alt }: { src: string; alt: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const now = useMemo(() => shown.has(src), [src]);
  useEffect(() => (now ? undefined : watch(ref.current!)), [src]);
  return <img key={src} ref={ref} data-src={src} src={now ? src : undefined} alt={alt} decoding="async" draggable={false} />;
}
