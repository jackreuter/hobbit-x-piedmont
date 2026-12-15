// The companion slot every deck builder shares: a box labelled Companion that you drag a card into.
// A drag anywhere (the arranged columns, a pool of cards) ends by handing the card to the box under the
// pointer through a `companion-drop` event; the box checks it is a companion and tells its page.
// A card dragged out of a pool can also be dropped on the deck: an element spread with `dropInto`.
import { useEffect, useRef } from 'preact/hooks';
import { getDef } from '../engine/registry';
import { CardImg } from './card-views';

/** Hand a dragged card to the companion box under (x, y), if there is one. True if there was. */
export function dropOnCompanion(x: number, y: number, k: string): boolean {
  const box = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-companion-drop]');
  if (!box) return false;
  box.dispatchEvent(new CustomEvent('companion-drop', { detail: k }));
  return true;
}

/** Props for an element that takes cards dragged out of a pool (see dragToCompanion): `fn` gets the card and where it was dropped. */
export const dropInto = (fn: (k: string, x: number, y: number) => void) => ({
  'data-drop-in': '',
  oncarddrop: (e: Event) => { const d = (e as CustomEvent<{ k: string; x: number; y: number }>).detail; fn(d.k, d.x, d.y); },
});

/** Is a companion box under (x, y)? */
export const overCompanion = (x: number, y: number) => !!document.elementFromPoint(x, y)?.closest('[data-companion-drop]');

/**
 * Pointer-down on a card in a plain pool: a drag (past a few pixels) carries a copy of the card that can be
 * dropped on the companion box or, with `into`, on the deck (`dropInto`); a click stays a click.
 */
export function dragToCompanion(k: string, into = true) {
  return (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const start = { x: ev.clientX, y: ev.clientY };
    const src = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    let ghost: HTMLElement | null = null;
    const mv = (m: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(m.clientX - start.x, m.clientY - start.y) < 6) return;
        getSelection()?.removeAllRanges();
        ghost = document.createElement('div');
        ghost.className = 'arr-ghost';
        ghost.style.width = `${Math.min(src.width, 170)}px`;
        const d = getDef(k);
        ghost.innerHTML = d.image ? `<img src="${d.image}" alt="">` : '';
        document.body.appendChild(ghost);
        document.body.classList.add('dragging-card');
      }
      ghost.style.left = `${m.clientX}px`;
      ghost.style.top = `${m.clientY}px`;
    };
    const up = (u: PointerEvent) => {
      removeEventListener('pointermove', mv);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      if (!ghost) return;
      ghost.remove();
      document.body.classList.remove('dragging-card');
      // A drag isn't a click on the card it started from.
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', swallow, { capture: true }), 0);
      if (u.type !== 'pointerup' || dropOnCompanion(u.clientX, u.clientY, k) || !into) return;
      document.elementFromPoint(u.clientX, u.clientY)?.closest('[data-drop-in]')
        ?.dispatchEvent(new CustomEvent('carddrop', { detail: { k, x: u.clientX, y: u.clientY } }));
    };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };
}

/** The slot. `problem`: why the deck breaks the companion's condition, if it does. */
export function CompanionBox({ k, problem, locked = false, onSet, onClear, onHover }: {
  k: string | null;
  problem?: string | null;
  locked?: boolean;
  onSet: (k: string) => void;
  onClear: () => void;
  onHover?: (k: string | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const set = useRef(onSet);
  set.current = onSet;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const f = (e: Event) => {
      const key = (e as CustomEvent<string>).detail;
      if (locked) return;
      if (!getDef(key).companion) {
        // Not a companion: the box blushes and fades back.
        el.animate([{ borderColor: '#b0261a', backgroundColor: 'rgba(176, 38, 26, .3)' }, {}], { duration: 600, easing: 'ease-out' });
        return;
      }
      set.current(key);
    };
    el.addEventListener('companion-drop', f);
    return () => el.removeEventListener('companion-drop', f);
  }, [locked]);
  return (
    <div class={`companion-box ${k ? 'set' : ''}`} data-companion-drop ref={ref}>
      <div class="companion-head">
        <span>Companion</span>
        {k && !locked && <button type="button" class="tiny" onClick={onClear} title="Take the companion out">✕</button>}
      </div>
      {k ? <CardImg k={k} onHover={onHover} /> : <p class="companion-empty small">Drag a companion here</p>}
      {problem && <p class="warn small">{problem}</p>}
    </div>
  );
}
