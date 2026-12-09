// Columns of cards you arrange by hand: drag a card to another column, or up and down within one,
// and (where there is one) onto the sideboard pile. Used for draft picks and the builder's main deck.
import { useRef, useState } from 'preact/hooks';
import { getDef } from '../engine/registry';
import { isBasic } from '../preparation';
import { bucketOf, defaultColumn, type PileLayout } from '../pile-layout';
import { CardImg } from './card-views';

type Where = number | 'side';
interface Entry { k: string; n: number; at: number }

/** A column's cards as shown: copies of a basic land in one column stack into one entry (×n). */
function entriesOf(keys: string[], stack: boolean): Entry[] {
  const out: Entry[] = [];
  keys.forEach((k, at) => {
    const same = stack && isBasic(k) ? out.find((e) => e.k === k) : undefined;
    if (same) same.n++; else out.push({ k, n: 1, at });
  });
  return out;
}

/** Take an entry's cards out of a list (all copies of a stacked basic, else the one at `at`). */
function without(keys: string[], e: Entry, stack: boolean): string[] {
  if (stack && isBasic(e.k)) return keys.filter((k) => k !== e.k);
  return [...keys.slice(0, e.at), ...keys.slice(e.at + 1)];
}

export function ArrangedColumns({ layout, onChange, onHover, onCard, withSide = false, sideLabel = 'Sideboard', stackBasics = true }: {
  layout: PileLayout;
  onChange: (l: PileLayout) => void;
  onHover?: (k: string | null) => void;
  /** A click (not a drag) on a card. */
  onCard?: (k: string, where: Where) => void;
  withSide?: boolean;
  sideLabel?: string;
  stackBasics?: boolean;
}) {
  const [sideOpen, setSideOpen] = useState(false);
  const [ghost, setGhost] = useState<{ k: string; x: number; y: number; w: number } | null>(null);
  const [over, setOver] = useState<Where | null>(null);
  const dragging = useRef<{ from: Where; e: Entry } | null>(null);
  const swallow = useRef(false);

  const listOf = (w: Where) => (w === 'side' ? layout.side : layout.cols[w]);

  /** Where a pointer at (x, y) would drop: the column (or pile) under it and the index to insert at. */
  const dropAt = (x: number, y: number): { to: Where; index: number } | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
    if (!el) return null;
    const to: Where = el.dataset.drop === 'side' ? 'side' : Number(el.dataset.drop);
    const d = dragging.current!;
    // Count the cards above the pointer, leaving out the one being moved.
    let index = 0;
    el.querySelectorAll<HTMLElement>('[data-entry]').forEach((c) => {
      const at = Number(c.dataset.entry);
      const n = Number(c.dataset.n);
      if (to === d.from && at === d.e.at) return;
      const r = c.getBoundingClientRect();
      const above = to === 'side' && sideOpen ? r.left + r.width / 2 < x && r.top < y : r.top + 16 < y;
      if (above) index += n;
    });
    return { to, index };
  };

  const move = (from: Where, e: Entry, to: Where, index: number) => {
    const moved = stackBasics && isBasic(e.k) ? listOf(from).filter((k) => k === e.k) : [e.k];
    const next: PileLayout = { cols: layout.cols.map((c) => [...c]), side: [...layout.side] };
    const set = (w: Where, v: string[]) => { if (w === 'side') next.side = v; else next.cols[w] = v; };
    set(from, without(listOf(from), e, stackBasics));
    const target = to === 'side' ? next.side : next.cols[to];
    const i = Math.max(0, Math.min(index, target.length));
    set(to, [...target.slice(0, i), ...moved, ...target.slice(i)]);
    onChange(next);
  };

  const down = (from: Where, e: Entry) => (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const start = { x: ev.clientX, y: ev.clientY };
    const w = (ev.currentTarget as HTMLElement).getBoundingClientRect().width;
    let moved = false;
    dragging.current = { from, e };
    const mv = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 6) return;
      if (!moved) getSelection()?.removeAllRanges();
      moved = true;
      setGhost({ k: e.k, x: m.clientX, y: m.clientY, w });
      setOver(dropAt(m.clientX, m.clientY)?.to ?? null);
    };
    const up = (u: PointerEvent) => {
      removeEventListener('pointermove', mv);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      setGhost(null); setOver(null);
      if (moved && u.type === 'pointerup') {
        swallow.current = true;
        setTimeout(() => { swallow.current = false; }, 0);
        const t = dropAt(u.clientX, u.clientY);
        if (t) move(from, e, t.to, t.index);
      }
      dragging.current = null;
    };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };

  /** Double-click: a card in the columns goes to the sideboard pile; one in the pile goes back to the columns. */
  const swap = (w: Where, e: Entry) => {
    if (!withSide) return;
    if (w !== 'side') { move(w, e, 'side', layout.side.length); return; }
    const b = bucketOf(e.k);
    let to = defaultColumn(e.k, layout.cols.length), most = 0;
    layout.cols.forEach((c, i) => { const like = c.filter((x) => bucketOf(x) === b).length; if (like > most) { most = like; to = i; } });
    move('side', e, to, layout.cols[to].length);
  };

  const card = (w: Where, e: Entry) => (
    <div key={`${e.k}:${e.at}`} class={`arr-card ${ghost && dragging.current?.from === w && dragging.current.e.at === e.at ? 'lifted' : ''}`}
      data-entry={e.at} data-n={e.n} onPointerDown={down(w, e)}>
      <CardImg k={e.k} onHover={onHover} onClick={(ev) => {
        if (swallow.current) return;
        if (ev.detail === 2) swap(w, e); // the second click of a double-click
        else if (ev.detail < 2) onCard?.(e.k, w);
      }}>
        {e.n > 1 && <span class="card-count">×{e.n}</span>}
      </CardImg>
    </div>
  );

  const sideEntries = entriesOf(layout.side, stackBasics);
  return (
    <div class="arranged">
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
          <button type="button" class="side-pile-head" onClick={() => setSideOpen(!sideOpen)} title={sideOpen ? 'Collapse' : 'Show the sideboard'}>
            <span>{sideLabel}</span> <b>{layout.side.length}</b> <span class="muted">{sideOpen ? '▾' : '▸'}</span>
          </button>
          {sideOpen
            ? <div class="side-pile-cards">{sideEntries.length ? sideEntries.map((e) => card('side', e)) : <p class="muted small">Drag cards here to set them aside.</p>}</div>
            : <div class="side-pile-stack" onClick={() => setSideOpen(true)}>
              {sideEntries.length ? sideEntries.slice(-3).map((e) => <div key={e.at} class="side-pile-card">{getDef(e.k).image ? <img src={getDef(e.k).image} alt="" draggable={false} /> : null}</div>)
                : <span class="muted small">Drop cards here</span>}
            </div>}
        </div>
      )}
      {ghost && (
        <div class="arr-ghost" style={{ left: `${ghost.x}px`, top: `${ghost.y}px`, width: `${ghost.w}px` }}>
          {getDef(ghost.k).image ? <img src={getDef(ghost.k).image} alt="" /> : <span class="card-img-name">{getDef(ghost.k).name}</span>}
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
