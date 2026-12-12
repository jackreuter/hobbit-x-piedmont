// Any popup over the table can be dragged out of the way by its title, its empty space or its big card
// picture, to see the cards behind it. The position is the CSS variable --drag (see "dragged popups" in style.css).
const POPUPS = '.prompt:not(.bare), .staging, .result';
/** These keep their own clicks and drags. */
const OWN = 'button, input, select, textarea, label, a, .lib-item, .choice, .card, .pile, .player-badge, .stack-card';
/** How much of a popup always stays on the screen. */
const KEEP = 70;

/** What moves: the prompt's dock remembers its place from one prompt to the next; anything else moves itself. */
const hostOf = (popup: HTMLElement) => (popup.parentElement?.classList.contains('prompt-dock') ? popup.parentElement : popup);

function popupAt(e: PointerEvent): HTMLElement | null {
  const t = e.target as HTMLElement;
  if (t.closest(OWN)) return null;
  const direct = t.closest<HTMLElement>(POPUPS);
  if (direct) {
    const r = direct.getBoundingClientRect();
    return e.clientX - r.left > direct.clientLeft + direct.clientWidth && direct.scrollHeight > direct.clientHeight ? null : direct; // its scrollbar
  }
  // The card shown while choosing lets clicks through to the table, so it's found by where it is.
  if (!t.closest('.tablewrap')) return null;
  const shown = Array.from(document.querySelectorAll<HTMLElement>('.staging.choosing .staging-card')).find((c) => {
    const r = c.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  });
  return shown?.closest<HTMLElement>('.staging') ?? null;
}

addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || (e.pointerType === 'touch' && innerWidth <= 600)) return;
  const popup = popupAt(e);
  if (!popup) return;
  const host = hostOf(popup);
  const [x0, y0] = (host.style.getPropertyValue('--drag') || '0px 0px').split(' ').map(parseFloat);
  const r = popup.getBoundingClientRect();
  let moved = false;
  const move = (ev: PointerEvent) => {
    let dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    if (!moved) { moved = true; getSelection()?.removeAllRanges(); document.documentElement.classList.add('dragging-popup'); popup.closest('.lib-overlay')?.classList.add('moved'); }
    dx = Math.max(KEEP - r.right, Math.min(innerWidth - KEEP - r.left, dx));
    dy = Math.max(-r.top, Math.min(innerHeight - KEEP - r.top, dy)); // the title never goes off the top
    host.style.setProperty('--drag', `${Math.round(x0 + dx)}px ${Math.round(y0 + dy)}px`);
  };
  const done = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', done);
    removeEventListener('pointercancel', done);
    document.documentElement.classList.remove('dragging-popup');
    if (!moved) return;
    // The click that ends a drag isn't a click.
    const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
    addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', swallow, { capture: true }), 0);
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', done);
  addEventListener('pointercancel', done);
});
// A picture in a popup moves the popup; the browser's own picture drag would take over.
addEventListener('dragstart', (e) => { if ((e.target as HTMLElement).closest?.(POPUPS)) e.preventDefault(); });
