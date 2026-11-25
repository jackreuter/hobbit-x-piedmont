import { useEffect, useRef, useState } from 'preact/hooks';
import { BASICS } from '../cards';
import { getDef, hasDef } from '../engine/registry';
import { manaValue } from '../engine/mana';
import { isBasic, remainingPool, type WaitingRoom } from '../preparation';
import type { Controller } from './controller';
import './deck-editor.css';

type Zone = 'deck' | 'sideboard';
interface Piece { id: number; def: string; zone: Zone; column: number }
const HEADINGS = ['0', '1', '2', '3', '4', '5', '6+', 'Lands'];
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
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ def: string; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const me = room.players[room.seat], opponent = room.players[1 - room.seat];
  const ready = !!me?.ready, disabled = ready || pending || ctl.status !== 'open';
  const deck = pieces.filter(x => x.zone === 'deck');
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
    <div class="deck-zone-title"><h2>{zone === 'deck' ? 'Your deck' : 'Sideboard'}</h2><span>{pieces.filter(x => x.zone === zone).length} cards</span><span class="muted">{zone === 'sideboard' ? 'Drag cards between rows or click a card to move it.' : 'Columns start by mana value; arrange them however you like.'}</span></div>
    <div class="deck-columns">{HEADINGS.map((heading, column) => {
      const cards = pieces.filter(x => x.zone === zone && x.column === column);
      return <div class="deck-column" key={column} data-zone={zone} data-column={column}>
        <div class="deck-column-title">{heading}<small>{cards.length || '—'}</small></div>
        <div class="deck-column-cards">{cards.map(card => {
          const d = getDef(card.def);
          return <button key={card.id} type="button" class={`deck-piece ${selected === card.id ? 'selected' : ''}`} aria-label={`${d.name}, ${zone}`} title={`${d.name} — double-click to move ${zone === 'deck' ? 'to sideboard' : 'to deck'}`} data-piece={card.id} draggable={false}
            onPointerDown={e => {
              if (disabled || e.button !== 0) return;
              suppressClick.current = false;
              drag.current = { id: card.id, x: e.clientX, y: e.clientY, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
              const start = drag.current;
              if (!start || start.id !== card.id) return;
              if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) start.moved = true;
              if (!start.moved) return;
              setGhost({ def: card.def, x: e.clientX, y: e.clientY });
              const tray = document.elementFromPoint(e.clientX, e.clientY)?.closest('.deck-column');
              if (tray) { const r = tray.getBoundingClientRect(); if (e.clientY > r.bottom - 35) tray.scrollTop += 12; else if (e.clientY < r.top + 35) tray.scrollTop -= 12; }
            }}
            onPointerUp={e => {
              const start = drag.current;
              if (start?.moved) {
                suppressClick.current = true;
                const target = document.elementFromPoint(e.clientX, e.clientY);
                const tray = target?.closest<HTMLElement>('.deck-column');
                const before = target?.closest<HTMLElement>('[data-piece]');
                if (tray) move(card.id, tray.dataset.zone as Zone, Number(tray.dataset.column), before ? Number(before.dataset.piece) : undefined);
                setSelected(card.id);
              }
              drag.current = null; setGhost(null);
              if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
            }}
            onPointerCancel={() => { drag.current = null; setGhost(null); }}
            onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } setSelected(card.id); }} onDblClick={() => move(card.id, zone === 'deck' ? 'sideboard' : 'deck', card.column)}>
            {d.image ? <img src={d.image} alt={d.name} draggable={false} /> : <span>{d.name}</span>}
          </button>;
        })}</div>
        {!cards.length && <span class="deck-drop-hint">Drop here</span>}
      </div>;
    })}</div>
  </section>;
  return <main class="deck-workshop">
    {ghost && <div class="deck-drag-ghost" style={{ left: ghost.x + 12, top: ghost.y + 12 }}>{getDef(ghost.def).image ? <img src={getDef(ghost.def).image} alt="" /> : getDef(ghost.def).name}</div>}
    <header class="deck-workshop-header"><div><h1>Prepare your deck</h1><span>{me?.name} · {me?.deckName}</span></div><div class="deck-readiness">{opponent ? `${opponent.name}: ${opponent.ready ? 'deck confirmed' : 'building their deck'}` : 'Waiting for an opponent — you can build now.'}{ctl.status !== 'open' && <strong> Reconnecting…</strong>}</div><button onClick={onQuit}>Back to lobby</button></header>
    <div class="deck-workshop-body"><div class="deck-table">{section('sideboard')}
      <div class="deck-land-bar"><b>Basic lands</b>{Object.values(BASICS).map(def => <div class="deck-land-control" key={def}><button aria-label={`Remove ${getDef(def).name}`} disabled={disabled || !deck.some(x => x.def === def)} onClick={() => removeBasic(def)}>−</button><span>{getDef(def).name} <b>{deck.filter(x => x.def === def).length}</b></span><button aria-label={`Add ${getDef(def).name}`} disabled={disabled} onClick={() => addBasic(def)}>+</button></div>)}</div>
      {section('deck')}</div>
      <aside class="deck-inspector">{picked ? <><h2>{getDef(picked.def).name}</h2>{getDef(picked.def).image && <img src={getDef(picked.def).image} alt={getDef(picked.def).name} />}<button disabled={disabled} onClick={() => move(picked.id, picked.zone === 'deck' ? 'sideboard' : 'deck', picked.column)}>Move to {picked.zone === 'deck' ? 'sideboard' : 'deck'}</button></> : <p>Select a card to read it or move it between your deck and sideboard.</p>}</aside></div>
    <footer class="deck-confirm"><strong class={deck.length === 40 ? 'deck-count valid' : 'deck-count'}>{deck.length} / 40 cards</strong><span>{ready ? 'Deck confirmed. The game starts when both players are ready.' : deck.length < 40 ? `Add ${40 - deck.length} more cards.` : deck.length > 40 ? `Remove ${deck.length - 40} card${deck.length === 41 ? '' : 's'}.` : 'Ready for an adventure.'}</span>{error && <span class="warn" role="alert">{error}</span>}<button class="primary" disabled={pending || ctl.status !== 'open' || (!ready && deck.length !== 40)} onClick={() => confirm(!ready)}>{pending ? 'Saving…' : ready ? 'Edit deck' : 'Confirm deck'}</button></footer>
  </main>;
}
