// While something scrolls, what's in it ignores the pointer (`.scrolling` in site.css). Otherwise every card or link
// that slides under a still pointer lights up in turn, and each one repaints (and decodes again) everything around it.
// The wait after the last scroll is short, so that a click right after stopping still lands.
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
addEventListener('scroll', (e) => {
  const el = e.target instanceof Element ? e.target : document.documentElement;
  const t = timers.get(el);
  if (t === undefined) el.classList.add('scrolling'); else clearTimeout(t);
  timers.set(el, setTimeout(() => { timers.delete(el); el.classList.remove('scrolling'); }, 70));
}, { capture: true, passive: true });
