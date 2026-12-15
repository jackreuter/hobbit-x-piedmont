// Columns of cards you arrange by hand: drag a card to another column, or up and down within one,
// and (where there is one) onto the sideboard pile. Used for draft picks and the builders' main decks.
//
// Several at once: drag a box over empty space to select cards (shift adds to the selection), then
// drag any selected card to move them all, or click one to act on them all. Esc clears the selection.
// Dropping cards on an element marked `data-drop-out` (the builder's card pool) hands them to `onDropOut`;
// a card dragged in from the pool lands where it is dropped (`onDropIn`).
import { useEffect, useRef, useState } from 'preact/hooks';
import { getDef } from '../engine/registry';
import { isBasic } from '../preparation';
import { bucketOf, defaultColumn, type PileLayout } from '../pile-layout';
import { CardImg } from './card-views';
import { dropInto, dropOnCompanion, overCompanion } from './companion-box';

type Where = number | 'side';
interface Entry { k: string; n: number; at: number; /** Which copy of the card in its column this is: with the name, a key that outlives moves around it. */ copy: number }
/** A shown entry: its place (column or pile) and index there. */
const idOf = (w: Where, at: number) => `${w}|${at}`;

/** A column's cards as shown: copies of a basic land in one column stack into one entry (×n). */
function entriesOf(keys: string[], stack: boolean): Entry[] {
  const out: Entry[] = [];
  const copies = new Map<string, number>();
  keys.forEach((k, at) => {
    const same = stack && isBasic(k) ? out.find((e) => e.k === k) : undefined;
    if (same) { same.n++; return; }
    const copy = (copies.get(k) ?? 0) + 1;
    copies.set(k, copy);
    out.push({ k, n: 1, at, copy });
  });
  return out;
}

export function ArrangedColumns({ layout, onChange, onHover, onCard, onCards, onDropOut, onDropIn, withSide = false, sideLabel = 'Sideboard', stackBasics = true }: {
  layout: PileLayout;
  onChange: (l: PileLayout) => void;
  onHover?: (k: string | null) => void;
  /** A click (not a drag) on a card. */
  onCard?: (k: string, where: Where) => void;
  /** A click on one of several selected cards: all of them (defaults to onCard for each). */
  onCards?: (keys: string[]) => void;
  /** Cards dropped on a `data-drop-out` element outside the columns (taken out of the layout by the caller). */
  onDropOut?: (keys: string[]) => void;
  /** A card dragged in from the pool, with the layout it would make. */
  onDropIn?: (k: string, l: PileLayout) => void;
  withSide?: boolean;
  sideLabel?: string;
  stackBasics?: boolean;
}) {
  const [sideOpen, setSideOpen] = useState(false);
  const [ghost, setGhost] = useState<{ k: string; x: number; y: number; w: number; n: number } | null>(null);
  const [over, setOver] = useState<Where | 'out' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /** The entries being dragged, and where from. */
  const dragging = useRef<{ items: { w: Where; e: Entry }[] } | null>(null);
  const swallow = useRef(false);

  const listOf = (w: Where) => (w === 'side' ? layout.side : layout.cols[w]);
  const entriesAt = (w: Where) => entriesOf(listOf(w), stackBasics);
  const places: Where[] = [...layout.cols.map((_, i) => i), ...(withSide ? ['side' as const] : [])];
  /** The selected entries, in column order. */
  const selectedItems = () => places.flatMap((w) => entriesAt(w).filter((e) => selected.has(idOf(w, e.at))).map((e) => ({ w, e })));
  /** The cards an entry stands for (a stacked basic is all its copies in that column). */
  const keysOf = (w: Where, e: Entry) => (stackBasics && isBasic(e.k) ? listOf(w).filter((k) => k === e.k) : [e.k]);

  // A new layout (a move, a click elsewhere) ends the selection; so does Esc.
  const layoutKey = JSON.stringify(layout);
  useEffect(() => { setSelected(new Set()); }, [layoutKey]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected(new Set()); };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, []);

  /** Where a pointer at (x, y) would drop: a column (or pile) and the index to insert at, or outside. */
  const dropAt = (x: number, y: number): { to: Where; index: number } | { out: true } | null => {
    const hit = document.elementFromPoint(x, y);
    const el = hit?.closest<HTMLElement>('[data-drop]');
    if (!el || !root.current?.contains(el)) return hit?.closest('[data-drop-out]') && onDropOut ? { out: true } : null;
    const to: Where = el.dataset.drop === 'side' ? 'side' : Number(el.dataset.drop);
    const moving = new Set((dragging.current?.items ?? []).map((m) => idOf(m.w, m.e.at)));
    // Count the cards above the pointer, leaving out the ones being moved.
    let index = 0;
    el.querySelectorAll<HTMLElement>('[data-entry]').forEach((c) => {
      const at = Number(c.dataset.entry);
      if (moving.has(idOf(to, at))) return;
      const r = c.getBoundingClientRect();
      const above = to === 'side' && sideOpen ? r.left + r.width / 2 < x && r.top < y : r.top + 16 < y;
      if (above) index += Number(c.dataset.n);
    });
    return { to, index };
  };

  /** Move entries (in order) to `to` at `index` (counted without the moved cards). */
  const move = (items: { w: Where; e: Entry }[], to: Where, index: number) => {
    const next: PileLayout = { cols: layout.cols.map((c) => [...c]), side: [...layout.side] };
    const get = (w: Where) => (w === 'side' ? next.side : next.cols[w]);
    const set = (w: Where, v: string[]) => { if (w === 'side') next.side = v; else next.cols[w] = v; };
    const moved: string[] = [];
    for (const w of places) {
      const mine = items.filter((m) => m.w === w);
      if (!mine.length) continue;
      const drop = new Set<number>();
      for (const { e } of mine) {
        if (stackBasics && isBasic(e.k)) listOf(w).forEach((k, i) => { if (k === e.k) drop.add(i); });
        else drop.add(e.at);
      }
      moved.push(...listOf(w).filter((_, i) => drop.has(i)));
      set(w, get(w).filter((_, i) => !drop.has(i)));
    }
    const target = get(to);
    const i = Math.max(0, Math.min(index, target.length));
    set(to, [...target.slice(0, i), ...moved, ...target.slice(i)]);
    onChange(next);
  };

  const down = (from: Where, e: Entry) => (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    ev.stopPropagation(); // not the start of a selection box
    const start = { x: ev.clientX, y: ev.clientY };
    const w = (ev.currentTarget as HTMLElement).getBoundingClientRect().width;
    let moved = false;
    const group = selected.has(idOf(from, e.at)) && selected.size > 1;
    const items = group ? selectedItems() : [{ w: from, e }];
    const n = items.reduce((t, m) => t + keysOf(m.w, m.e).length, 0);
    dragging.current = { items };
    const mv = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 6) return;
      if (!moved) getSelection()?.removeAllRanges();
      moved = true;
      document.body.classList.add('dragging-card');
      setGhost({ k: e.k, x: m.clientX, y: m.clientY, w, n });
      const t = dropAt(m.clientX, m.clientY);
      setOver(t && 'out' in t ? 'out' : t?.to ?? null);
    };
    const up = (u: PointerEvent) => {
      removeEventListener('pointermove', mv);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      setGhost(null); setOver(null);
      document.body.classList.remove('dragging-card');
      if (moved && u.type === 'pointerup') {
        swallow.current = true;
        setTimeout(() => { swallow.current = false; }, 0);
        // Onto a companion box: the card it started from (a companion is one card).
        if (overCompanion(u.clientX, u.clientY)) { dropOnCompanion(u.clientX, u.clientY, e.k); dragging.current = null; return; }
        const t = dropAt(u.clientX, u.clientY);
        if (t && 'out' in t) onDropOut?.(items.flatMap((m) => keysOf(m.w, m.e)));
        else if (t) move(items, t.to, t.index);
      }
      dragging.current = null;
    };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };

  /** A pool card dropped at (x, y): into the column under it, else where a new card would go. */
  const dropIn = (k: string, x: number, y: number) => {
    const t = dropAt(x, y);
    const next: PileLayout = { cols: layout.cols.map((c) => [...c]), side: [...layout.side] };
    if (t && !('out' in t)) {
      const list = t.to === 'side' ? next.side : next.cols[t.to];
      list.splice(Math.min(t.index, list.length), 0, k);
    } else next.cols[defaultColumn(k, next.cols.length)].push(k);
    onDropIn?.(k, next);
  };

  /** Drag on empty space: a box that selects the cards it touches. */
  const boxDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const x0 = ev.clientX, y0 = ev.clientY;
    const keep = ev.shiftKey ? new Set(selected) : new Set<string>();
    let moved = false;
    const mv = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
      if (!moved) getSelection()?.removeAllRanges();
      moved = true;
      setBox({ x0, y0, x1: m.clientX, y1: m.clientY });
      const [l, r] = [Math.min(x0, m.clientX), Math.max(x0, m.clientX)];
      const [t, b] = [Math.min(y0, m.clientY), Math.max(y0, m.clientY)];
      const next = new Set(keep);
      root.current?.querySelectorAll<HTMLElement>('[data-entry]').forEach((c) => {
        // Only the visible strip of a card in a column counts (the rest is under the card below it).
        const rc = c.getBoundingClientRect();
        const strip = c.nextElementSibling ? Math.min(rc.bottom, (c.nextElementSibling as HTMLElement).getBoundingClientRect().top) : rc.bottom;
        if (rc.left < r && rc.right > l && rc.top < b && strip > t) next.add(idOf(c.dataset.where === 'side' ? 'side' : Number(c.dataset.where), Number(c.dataset.entry)));
      });
      setSelected(next);
    };
    const up = () => {
      removeEventListener('pointermove', mv);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      setBox(null);
      if (!moved) setSelected(keep); // a plain click on empty space clears it
    };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };

  /** Double-click (draft picks only): a card in the columns goes to the sideboard pile; one in the pile goes back. */
  const swap = (w: Where, e: Entry) => {
    if (w !== 'side') { move([{ w, e }], 'side', layout.side.length); return; }
    const b = bucketOf(e.k);
    let to = defaultColumn(e.k, layout.cols.length), most = 0;
    layout.cols.forEach((c, i) => { const like = c.filter((x) => bucketOf(x) === b).length; if (like > most) { most = like; to = i; } });
    move([{ w: 'side', e }], to, layout.cols[to].length);
  };

  const click = (w: Where, e: Entry, ev: MouseEvent) => {
    if (swallow.current) return;
    // With several cards selected, clicking one of them acts on them all.
    if (selected.size > 1 && selected.has(idOf(w, e.at))) {
      const keys = selectedItems().flatMap((m) => (stackBasics && isBasic(m.e.k) ? [m.e.k] : keysOf(m.w, m.e)));
      setSelected(new Set());
      if (onCards) onCards(keys); else keys.forEach((k) => onCard?.(k, w));
      return;
    }
    if (selected.size) setSelected(new Set());
    // Only the draft picks have a sideboard pile to double-click cards into; elsewhere every click counts
    // (clicking a stack of basics quickly takes one off each time).
    if (withSide && ev.detail === 2) { swap(w, e); return; }
    if (withSide && ev.detail > 2) return;
    onCard?.(e.k, w);
  };

  const card = (w: Where, e: Entry) => (
    <div key={`${e.k}:${e.copy}`} class={`arr-card ${ghost && dragging.current?.items.some((m) => m.w === w && m.e.at === e.at) ? 'lifted' : ''} ${selected.has(idOf(w, e.at)) ? 'picked' : ''}`}
      data-entry={e.at} data-n={e.n} data-where={w} onPointerDown={down(w, e)}>
      <CardImg k={e.k} onHover={onHover} onClick={(ev) => click(w, e, ev)}>
        {e.n > 1 && <span class="card-count">×{e.n}</span>}
      </CardImg>
    </div>
  );

  const sideEntries = entriesOf(layout.side, stackBasics);
  return (
    <div class={`arranged ${over === 'out' ? 'dropping-out' : ''}`} ref={root} onPointerDown={boxDown} {...(onDropIn ? dropInto(dropIn) : {})}>
      <div class="card-columns arranged-cols" style={{ '--cols': layout.cols.length }}>
        {layout.cols.map((col, i) => (
          <div class={`card-column ${over === i ? 'drop-here' : ''}`} key={i} data-drop={i}>
            <div class="card-column-head"><span /><b>{col.length || ''}</b></div>
            <div class="card-column-cards">{entriesOf(col, stackBasics).map((e) => card(i, e))}</div>
          </div>
        ))}
      </div>
      {withSide && (
        <div class={`side-pile ${sideOpen ? 'open' : ''} ${over === 'side' ? 'drop-here' : ''}`} data-drop="side">
          <button type="button" class="side-pile-head" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSideOpen(!sideOpen)} title={sideOpen ? 'Collapse' : 'Show the sideboard'}>
            <span>{sideLabel}</span> <b>{layout.side.length}</b> <span class="muted">{sideOpen ? '▾' : '▸'}</span>
          </button>
          {sideOpen
            ? <div class="side-pile-cards">{sideEntries.length ? sideEntries.map((e) => card('side', e)) : <p class="muted small">Drag cards here to set them aside.</p>}</div>
            : <div class="side-pile-stack" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSideOpen(true)}>
              {sideEntries.length ? sideEntries.slice(-3).map((e) => <div key={e.at} class="side-pile-card">{getDef(e.k).image ? <img src={getDef(e.k).image} alt="" draggable={false} /> : null}</div>)
                : <span class="muted small">Drop cards here</span>}
            </div>}
        </div>
      )}
      {selected.size > 1 && !ghost && <div class="arr-selection small">{selectedItems().reduce((t, m) => t + keysOf(m.w, m.e).length, 0)} selected: drag one to move them all{onCard || onCards ? ', or click one' : ''}. Esc clears.</div>}
      {box && <div class="arr-box" style={{ left: `${Math.min(box.x0, box.x1)}px`, top: `${Math.min(box.y0, box.y1)}px`, width: `${Math.abs(box.x1 - box.x0)}px`, height: `${Math.abs(box.y1 - box.y0)}px` }} />}
      {ghost && (
        <div class="arr-ghost" style={{ left: `${ghost.x}px`, top: `${ghost.y}px`, width: `${ghost.w}px` }}>
          {getDef(ghost.k).image ? <img src={getDef(ghost.k).image} alt="" /> : <span class="card-img-name">{getDef(ghost.k).name}</span>}
          {ghost.n > 1 && <span class="card-count">×{ghost.n}</span>}
        </div>
      )}
    </div>
  );
}

/** − and + for the number of columns. */
export function ColumnCount({ n, min, max, onChange }: { n: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <span class="column-count small">
      Columns
      <button class="tiny" aria-label="Fewer columns" disabled={n <= min} onClick={() => onChange(n - 1)}>−</button>
      <b>{n}</b>
      <button class="tiny" aria-label="More columns" disabled={n >= max} onClick={() => onChange(n + 1)}>+</button>
    </span>
  );
}
