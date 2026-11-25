import { useEffect, useRef, useState } from 'preact/hooks';
import { BASICS } from '../cards';
import { getDef, hasDef } from '../engine/registry';
import { manaValue } from '../engine/mana';
import { isBasic, remainingPool, type WaitingRoom } from '../preparation';
import type { Controller } from './controller';
import './deck-editor.css';
import { deckStats, DECK_COLORS } from './deck-stats';
import { insertionSlot } from './deck-drag';

type Zone = 'deck' | 'sideboard';
interface Piece { id: number; def: string; zone: Zone; column: number }
const COLUMNS = Array.from({ length: 8 }, (_, i) => i);
const COLOR_NAMES = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
const columnFor = (key: string) => {
  const d = getDef(key);
  return d.types.includes('Land') ? 7 : Math.min(6, manaValue(d.cost));
};
function initialPieces(room: WaitingRoom, storageKey: string): Piece[] {
  const make = (def: string, zone: Zone, id: number): Piece => ({ id, def, zone, column: columnFor(def) });
  const initial = [...room.deck.map((d, i) => make(d, 'deck', i)), ...remainingPool(room.pool, room.deck).map((d, i) => make(d, 'sideboard', room.deck.length + i))];
  try {
    const cached = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (cached?.pool === JSON.stringify(room.pool) && Array.isArray(cached.pieces) && cached.pieces.length < 200) {
      const p: Piece[] = cached.pieces;
      if (room.players[room.seat]?.ready && p.filter(x => x.zone === 'deck').map(x => x.def).sort().join(',') !== [...room.deck].sort().join(',')) return initial;
      const nonBasics = (keys: string[]) => keys.filter(k => !isBasic(k)).sort().join(',');
      if (new Set(p.map(x => x.id)).size === p.length && p.every(x => Number.isInteger(x.id) && hasDef(x.def) && ['deck', 'sideboard'].includes(x.zone) && Number.isInteger(x.column) && x.column >= 0 && x.column < 8) && nonBasics(p.map(x => x.def)) === nonBasics(room.pool)) return p;
    }
  } catch { /* Missing or stale local drafts fall back to the server deck. */ }
  return initial;
}

export function DeckEditor({ ctl, room, onQuit }: { ctl: Controller; room: WaitingRoom; onQuit: () => void }) {
  const storageKey = `hobbit-preparation:${location.hash}:${room.seat}`;
  const [pieces, setPieces] = useState(() => initialPieces(room, storageKey));
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; offsetX: number; offsetY: number; width: number; height: number; moved: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ id: number; def: string; x: number; y: number; width: number; height: number } | null>(null);
  const [drop, setDrop] = useState<{ zone: Zone; column: number; before?: number; left: number; top: number; width: number } | null>(null);
  const suppressClick = useRef(false);
  const me = room.players[room.seat], opponent = room.players[1 - room.seat];
  const ready = !!me?.ready, disabled = ready || pending || ctl.status !== 'open';
  const deck = pieces.filter(x => x.zone === 'deck');
  const stats = deckStats(deck.map(x => x.def));
  const picked = pieces.find(x => x.id === selected);
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify({ pool: JSON.stringify(room.pool), pieces })); } catch { /* private mode */ } }, [pieces, storageKey]);
  useEffect(() => { setPending(false); }, [room, ctl.status]);
  useEffect(() => {
    const previous = ctl.onError;
    ctl.onError = msg => { setError(msg); setPending(false); };
    return () => { ctl.onError = previous; };
  }, [ctl]);
  const move = (id: number, zone: Zone, column: number, before?: number) => {
    if (disabled) return;
    setPieces(old => {
      const card = old.find(x => x.id === id);
      if (!card || before === id) return old;
      const rest = old.filter(x => x.id !== id);
      const index = before === undefined ? rest.length : rest.findIndex(x => x.id === before);
      rest.splice(index < 0 ? rest.length : index, 0, { ...card, zone, column });
      return rest;
    });
  };
  const dropAt = (x: number, y: number, id: number) => {
    const tray = document.elementFromPoint(x, y)?.closest<HTMLElement>('.deck-column');
    if (!tray) return null;
    const rect = tray.getBoundingClientRect();
    const cards = Array.from(tray.querySelectorAll<HTMLElement>('[data-piece]')).filter(el => Number(el.dataset.piece) !== id).map(el => {
      const r = el.getBoundingClientRect();
      return { id: Number(el.dataset.piece), top: r.top, bottom: r.bottom };
    });
    const slot = insertionSlot(cards, y, tray.querySelector('.deck-column-cards')!.getBoundingClientRect().top);
    return { zone: tray.dataset.zone as Zone, column: Number(tray.dataset.column), before: slot.before, left: rect.left + 5, top: Math.max(rect.top + 28, Math.min(rect.bottom - 5, slot.top)), width: rect.width - 10 };
  };
  useEffect(() => {
    const cancel = (e: KeyboardEvent) => { if (e.key === 'Escape') { drag.current = null; setGhost(null); setDrop(null); } };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, []);
  const addBasic = (def: string) => {
    if (disabled || pieces.length >= 150) return;
    setPieces(old => [...old, { id: Math.max(-1, ...old.map(x => x.id)) + 1, def, zone: 'deck', column: 7 }]);
  };
  const removeBasic = (def: string) => {
    if (disabled) return;
    const card = [...pieces].reverse().find(x => x.def === def && x.zone === 'deck');
    if (card) setPieces(old => old.filter(x => x.id !== card.id));
  };
  const confirm = (value: boolean) => { setError(null); setPending(true); ctl.prepareDeck?.(deck.map(x => x.def), value); };
  const section = (zone: Zone) => <section class={`deck-zone ${zone}`} aria-label={zone === 'deck' ? 'Your deck' : 'Your sideboard'}>
    <div class="deck-zone-title"><h2>{zone === 'deck' ? 'Your deck' : 'Sideboard'}</h2><span>{pieces.filter(x => x.zone === zone).length} cards</span><span class="muted">{zone === 'sideboard' ? 'Drag cards between rows, or double-click to move them.' : 'Arrange your cards into columns.'}</span></div>
    <div class="deck-columns">{COLUMNS.map(column => {
      const cards = pieces.filter(x => x.zone === zone && x.column === column);
      return <div class="deck-column" key={column} data-zone={zone} data-column={column}>
        <div class="deck-column-title" aria-label={`${cards.length} cards in column`}>{cards.length}</div>
        <div class="deck-column-cards">{cards.map(card => {
          const d = getDef(card.def);
          return <button key={card.id} type="button" class={`deck-piece ${selected === card.id ? 'selected' : ''} ${ghost?.id === card.id ? 'lifted' : ''}`} aria-label={`${d.name}, ${zone}`} title={`${d.name} — double-click to move ${zone === 'deck' ? 'to sideboard' : 'to deck'}`} data-piece={card.id} draggable={false}
            onPointerDown={e => {
              if (disabled || e.button !== 0) return;
              suppressClick.current = false;
              const rect = e.currentTarget.getBoundingClientRect();
              drag.current = { id: card.id, x: e.clientX, y: e.clientY, offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top, width: rect.width, height: rect.height, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
              const start = drag.current;
              if (!start || start.id !== card.id) return;
              if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) start.moved = true;
              if (!start.moved) return;
              setGhost({ id: card.id, def: card.def, x: e.clientX - start.offsetX, y: e.clientY - start.offsetY, width: start.width, height: start.height });
              const tray = document.elementFromPoint(e.clientX, e.clientY)?.closest('.deck-column');
              if (tray) { const r = tray.getBoundingClientRect(); if (e.clientY > r.bottom - 35) tray.scrollTop += 12; else if (e.clientY < r.top + 35) tray.scrollTop -= 12; }
              setDrop(dropAt(e.clientX, e.clientY, card.id));
            }}
            onPointerUp={e => {
              const start = drag.current;
              if (start?.moved) {
                suppressClick.current = true;
                const target = dropAt(e.clientX, e.clientY, card.id);
                if (target) move(card.id, target.zone, target.column, target.before);
                setSelected(card.id);
              }
              drag.current = null; setGhost(null); setDrop(null);
              if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
            }}
            onPointerCancel={() => { drag.current = null; setGhost(null); setDrop(null); }}
            onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } setSelected(card.id); }} onDblClick={() => move(card.id, zone === 'deck' ? 'sideboard' : 'deck', card.column)}>
            {d.image ? <img src={d.image} alt={d.name} draggable={false} /> : <span>{d.name}</span>}
          </button>;
        })}</div>
      </div>;
    })}</div>
  </section>;
  return <main class="deck-workshop">
    {drop && <div class="deck-insertion-marker" style={{ left: drop.left, top: drop.top, width: drop.width }} />}
    {ghost && <div class="deck-drag-ghost" style={{ left: ghost.x, top: ghost.y, width: ghost.width, height: ghost.height }}>{getDef(ghost.def).image ? <img src={getDef(ghost.def).image} alt="" /> : getDef(ghost.def).name}</div>}

    <div class="deck-workshop-body"><div class="deck-table">{section('sideboard')}
      <div class="deck-land-bar"><b>Basic lands</b>{DECK_COLORS.map(color => { const def = BASICS[color]; return <div class="deck-land-control" key={def}><span class={`mana-sym ${color.toLowerCase()}`} title={getDef(def).name}><i role="img" aria-label={COLOR_NAMES[color]} /></span><div class="deck-land-ticker"><button aria-label={`Add ${getDef(def).name}`} title={`Add ${getDef(def).name}`} disabled={disabled} onClick={() => addBasic(def)}><span class="land-caret up" aria-hidden="true" /></button><b>{deck.filter(x => x.def === def).length}</b><button aria-label={`Remove ${getDef(def).name}`} title={`Remove ${getDef(def).name}`} disabled={disabled || !deck.some(x => x.def === def)} onClick={() => removeBasic(def)}><span class="land-caret down" aria-hidden="true" /></button></div></div>; })}</div>
      {section('deck')}</div>
      <aside class="deck-inspector" aria-label="Card preview and mana information">
    <header class="deck-workshop-header"><div><h1>Prepare your deck</h1><span>{me?.name} · {me?.deckName}</span></div><div class="deck-readiness">{opponent ? `${opponent.name}: ${opponent.ready ? 'deck confirmed' : 'building their deck'}` : 'Waiting for an opponent — you can build now.'}{ctl.status !== 'open' && <strong> Reconnecting…</strong>}</div></header>
        <div class="deck-card-preview">{picked ? (getDef(picked.def).image ? <img src={getDef(picked.def).image} alt={getDef(picked.def).name} /> : <div><h2>{getDef(picked.def).name}</h2><p>{getDef(picked.def).text}</p></div>) : <p>Select a card to see it here.</p>}</div>
        <strong class={deck.length === 40 ? 'deck-count valid' : 'deck-count'}>{deck.length} / 40 cards</strong>
        <div class="deck-composition">{stats.nonlands} nonlands · {stats.lands} lands</div>
        <div class="deck-mana-summary"><table aria-label="Mana pips and land sources"><thead><tr><th scope="col">Color</th><th scope="col" title="Printed mana costs; hybrid symbols count for both colors.">Mana pips</th><th scope="col">Land sources</th></tr></thead><tbody>
          {DECK_COLORS.map(c => <tr key={c}><th scope="row"><span class={`mana-sym ${c.toLowerCase()}`} title={COLOR_NAMES[c]}><i role="img" aria-label={COLOR_NAMES[c]} /></span></th><td>{stats.pips[c]}</td><td title={stats.details[c].join(', ') || `No ${COLOR_NAMES[c].toLowerCase()} land sources`}>{stats.sources[c]}{stats.conditional[c] > 0 && <span class="conditional-source" title="Additional conditional land sources"> +{stats.conditional[c]}</span>}</td></tr>)}
        </tbody></table></div>
        <div class="deck-confirm">
          {ready && <span>Deck confirmed — waiting for both players.</span>}{error && <span class="warn" role="alert">{error}</span>}
          <div class="deck-actions"><button onClick={onQuit}>Back to lobby</button><button class="primary" disabled={pending || ctl.status !== 'open' || (!ready && deck.length !== 40)} onClick={() => confirm(!ready)}>{pending ? 'Saving…' : ready ? 'Edit deck' : 'Confirm deck'}</button></div>
        </div>
      </aside>
    </div>

  </main>;
}
