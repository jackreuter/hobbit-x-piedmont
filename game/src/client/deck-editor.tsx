import { useEffect, useRef, useState } from 'preact/hooks';
import { BASICS } from '../cards';
import { deckDisplayName } from '../decks';
import { getDef, hasDef } from '../engine/registry';
import { manaValue } from '../engine/mana';
import { companionProblem, deckSizeFor, deckSizeWarning, isBasic, MAX_DECK_SIZE, preparationStatus, remainingPool, splitCompanion, type WaitingRoom } from '../preparation';
import { COMPANION_PREFIX } from '../engine/engine';
import type { Controller } from './controller';
import './deck-editor.css';
import './scroll.css';
import { deckStats, DECK_COLORS } from './deck-stats';
import { insertionSlot } from './deck-drag';

type Zone = 'deck' | 'sideboard';
interface Piece { id: number; def: string; zone: Zone; column: number }
const COLUMNS = [7, 0, 1, 2, 3, 4, 5, 6]; // Lands, then mana values 0 through 6+.
const COLOR_NAMES = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
const columnFor = (key: string) => {
  const d = getDef(key);
  return d.types.includes('Land') ? 7 : Math.min(6, manaValue(d.cost));
};
function initialPieces(room: WaitingRoom, storageKey: string): Piece[] {
  const make = (def: string, zone: Zone, id: number): Piece => ({ id, def, zone, column: columnFor(def) });
  const main = splitCompanion(room.deck).main; // the companion stays in the sideboard (picked separately)
  const initial = [...main.map((d, i) => make(d, 'deck', i)), ...remainingPool(room.pool, main).map((d, i) => make(d, 'sideboard', main.length + i))];
  try {
    const cached = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (cached?.pool === JSON.stringify(room.pool) && Array.isArray(cached.pieces) && cached.pieces.length < 200) {
      const p: Piece[] = cached.pieces;
      if (room.players[room.seat]?.ready && p.filter(x => x.zone === 'deck').map(x => x.def).sort().join(',') !== [...main].sort().join(',')) return initial;
      const nonBasics = (keys: string[]) => keys.filter(k => !isBasic(k)).sort().join(',');
      if (new Set(p.map(x => x.id)).size === p.length && p.every(x => Number.isInteger(x.id) && hasDef(x.def) && ['deck', 'sideboard'].includes(x.zone) && Number.isInteger(x.column) && x.column >= 0 && x.column < 8) && nonBasics(p.map(x => x.def)) === nonBasics(room.pool)) return p;
    }
  } catch { /* Missing or stale local drafts fall back to the server deck. */ }
  return initial;
}

export function DeckEditor({ ctl, room, onQuit }: { ctl: Controller; room: WaitingRoom; onQuit: () => void }) {
  const storageKey = `hobbit-preparation:${location.hash}:${room.seat}`;
  const [pieces, setPieces] = useState(() => initialPieces(room, storageKey));
  const [companion, setCompanion] = useState<string | null>(() => splitCompanion(room.deck).companion);
  const [groupCreatures, setGroupCreatures] = useState(() => {
    try { return localStorage.getItem(`${storageKey}:group-creatures`) === 'true'; } catch { return false; }
  });
  const [previewDef, setPreviewDef] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; offsetX: number; offsetY: number; width: number; height: number; moved: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ id: number; def: string; x: number; y: number; width: number; height: number } | null>(null);
  const [drop, setDrop] = useState<{ zone: Zone; column: number; before?: number; left: number; top: number; width: number } | null>(null);
  const me = room.players[room.seat], opponent = room.players[1 - room.seat];
  const ready = !!me?.ready, disabled = ready || pending || ctl.status !== 'open';
  const deck = pieces.filter(x => x.zone === 'deck');
  const stats = deckStats(deck.map(x => x.def));
  const preview = previewDef ? getDef(previewDef) : null;
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify({ pool: JSON.stringify(room.pool), pieces })); } catch { /* private mode */ } }, [pieces, storageKey]);
  useEffect(() => { try { localStorage.setItem(`${storageKey}:group-creatures`, String(groupCreatures)); } catch { /* private mode */ } }, [groupCreatures, storageKey]);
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
    const viewport = tray.closest('.deck-zone')!.getBoundingClientRect();
    const dragged = pieces.find(card => card.id === id);
    const kind = dragged && getDef(dragged.def).types.includes('Creature') ? 'creature' : 'other';
    const pile = (groupCreatures && tray.dataset.zone === 'deck' ? tray.querySelector<HTMLElement>(`[data-pile="${kind}"]`) : tray.querySelector<HTMLElement>('.deck-column-cards'))!;
    const cards = Array.from(pile.querySelectorAll<HTMLElement>('[data-piece]')).filter(el => Number(el.dataset.piece) !== id).map(el => {
      const r = el.getBoundingClientRect();
      return { id: Number(el.dataset.piece), top: r.top, bottom: r.bottom };
    });
    const slot = insertionSlot(cards, y, pile.getBoundingClientRect().top);
    return { zone: tray.dataset.zone as Zone, column: Number(tray.dataset.column), before: slot.before, left: rect.left + 5, top: Math.max(Math.max(rect.top, viewport.top) + 5, Math.min(Math.min(rect.bottom, viewport.bottom) - 5, slot.top)), width: rect.width - 10 };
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
  const sortByManaValue = () => {
    if (disabled) return;
    setPieces(old => old.map(card => ({ ...card, column: columnFor(card.def) })).sort((a, b) => {
      const da = getDef(a.def), db = getDef(b.def);
      return a.column - b.column || manaValue(da.cost) - manaValue(db.cost) || da.name.localeCompare(db.name);
    }));
  };
  // Companion: a companion card from your sideboard, chosen here; it starts the game outside it ({3}: put it into your hand).
  const companionOptions = [...new Set(pieces.filter(x => x.zone === 'sideboard' && getDef(x.def).companion).map(x => x.def))];
  const chosenCompanion = companion && companionOptions.includes(companion) ? companion : null;
  const companionIssue = chosenCompanion ? companionProblem(chosenCompanion, deck.map(x => x.def)) : null;
  const side = pieces.filter(x => x.zone === 'sideboard').map(x => x.def);
  const deckSize = deckSizeFor(side), sizeWarning = deckSizeWarning(deck.length, side);
  const confirm = (value: boolean) => {
    const doubts = [deck.length < deckSize ? `Your deck has ${deck.length} cards, fewer than ${deckSize}.` : null, companionIssue].filter(Boolean);
    if (value && doubts.length && !window.confirm(`${doubts.join('\n')}\n\nConfirm it anyway?`)) return;
    setError(null); setPending(true); ctl.prepareDeck?.([...deck.map(x => x.def), ...(chosenCompanion ? [COMPANION_PREFIX + chosenCompanion] : [])], value); };
  const section = (zone: Zone) => <section class={`deck-zone ${zone}`} aria-label={zone === 'deck' ? 'Deck' : 'Your sideboard'}>
    <div class="deck-zone-title"><h2>{zone === 'deck' ? 'Deck' : 'Sideboard'}</h2></div>
    <div class="deck-columns">{COLUMNS.map(column => {
      const cards = pieces.filter(x => x.zone === zone && x.column === column);
      const grouped = groupCreatures && zone === 'deck';
      const piles = grouped ? [
        { kind: 'creature', cards: cards.filter(card => getDef(card.def).types.includes('Creature')) },
        { kind: 'other', cards: cards.filter(card => !getDef(card.def).types.includes('Creature')) },
      ] : [{ kind: 'all', cards }];
      return <div class="deck-column-slot" key={column}>
        <div class="deck-column-title" aria-label={`${cards.length} cards in column`}>{cards.length}</div>
        <div class={`deck-column ${grouped ? 'grouped' : ''}`} data-zone={zone} data-column={column}>{piles.map(pile => <div key={pile.kind} class={`deck-column-cards ${pile.cards.length ? 'populated' : ''}`} data-pile={pile.kind}>{pile.cards.map(card => {
          const d = getDef(card.def);
          return <button key={card.id} type="button" class={`deck-piece ${ghost?.id === card.id ? 'lifted' : ''}`} aria-label={`${d.name}, ${zone}`} title={d.name} data-piece={card.id} draggable={false}
            onPointerDown={e => {
              if (disabled || e.button !== 0) return;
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
              const tray = document.elementFromPoint(e.clientX, e.clientY)?.closest('.deck-zone');
              if (tray) { const r = tray.getBoundingClientRect(); if (e.clientY > r.bottom - 35) tray.scrollTop += 12; else if (e.clientY < r.top + 35) tray.scrollTop -= 12; }
              setDrop(dropAt(e.clientX, e.clientY, card.id));
            }}
            onPointerUp={e => {
              const start = drag.current;
              if (start?.moved) {
                const target = dropAt(e.clientX, e.clientY, card.id);
                if (target) move(card.id, target.zone, target.column, target.before);
              } else if (start?.id === card.id) {
                // A click (no drag) moves the card between the deck and the sideboard.
                move(card.id, zone === 'deck' ? 'sideboard' : 'deck', columnFor(card.def));
              }
              drag.current = null; setGhost(null); setDrop(null);
              if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
            }}
            onPointerCancel={() => { drag.current = null; setGhost(null); setDrop(null); }}
            onPointerEnter={() => { if (!drag.current?.moved) setPreviewDef(card.def); }} onFocus={() => setPreviewDef(card.def)}>
            {d.image ? <img src={d.image} alt={d.name} draggable={false} /> : <span>{d.name}</span>}
          </button>;
        })}</div>)}</div>
      </div>;
    })}</div>
  </section>;
  return <main class="deck-workshop">
    {drop && <div class="deck-insertion-marker" style={{ left: drop.left, top: drop.top, width: drop.width }} />}
    {ghost && <div class="deck-drag-ghost" style={{ left: ghost.x, top: ghost.y, width: ghost.width, height: ghost.height }}>{getDef(ghost.def).image ? <img src={getDef(ghost.def).image} alt="" /> : getDef(ghost.def).name}</div>}

    <div class="deck-workshop-body"><div class="deck-table">{section('sideboard')}
      <div class="deck-divider" aria-hidden="true" />
      {section('deck')}</div>
      <div class="deck-scroll-frame scroll-frame"><aside class="deck-inspector scroll-paper" aria-label="Card preview and mana information">
    <header class="deck-workshop-header"><div><h1>Prepare your deck</h1><span>{me?.name} · {deckDisplayName(me?.deckName ?? '')}</span></div><div class="deck-readiness">{preparationStatus(opponent)}{ctl.status !== 'open' && <strong> Reconnecting…</strong>}</div></header>
        <div class="deck-card-preview">{preview ? (preview.image ? <img src={preview.image} alt={preview.name} /> : <div><h2>{preview.name}</h2><p>{preview.text}</p></div>) : <div class="preview-placeholder">Hover a card to see it here</div>}</div>
        <strong class={sizeWarning ? 'deck-count' : 'deck-count valid'}>{deck.length} / {deckSize} cards</strong>
        {sizeWarning && <span class="warn deck-size-warning">{sizeWarning} You can still confirm it.</span>}
        <div class="deck-composition">{stats.nonlands} spells · {stats.lands} lands</div>
        {companionOptions.length > 0 && <label class="deck-companion">Companion{' '}
          <select disabled={disabled} value={chosenCompanion ?? ''} onChange={e => setCompanion((e.currentTarget as HTMLSelectElement).value || null)}>
            <option value="">None</option>
            {companionOptions.map(k => <option key={k} value={k}>{getDef(k).name}</option>)}
          </select>
          {chosenCompanion && <span class="deck-companion-rule" title={getDef(chosenCompanion).companion!.text}>{getDef(chosenCompanion).companion!.text}</span>}
        </label>}
        {companionIssue && <span class="warn" role="alert">{companionIssue} You can still confirm it.</span>}
        <div class="deck-mana-summary"><table aria-label="Mana pips and sources"><thead><tr><th scope="col">Color</th><th scope="col" title="Printed mana costs; hybrid symbols count for both colors.">Pips</th><th scope="col" title="Source cards, once per mana type, including conditional sources such as Treasure makers and land searches.">Sources</th></tr></thead><tbody>
          {DECK_COLORS.map(c => { const def = BASICS[c], name = getDef(def).name; return <tr key={c}><th scope="row"><div class="deck-land-adjust">{def && <button aria-label={`Remove ${name}`} title={`Remove ${name}`} disabled={disabled || !deck.some(x => x.def === def)} onClick={() => removeBasic(def)}>−</button>}<span class={`mana-sym ${c.toLowerCase()}`} title={COLOR_NAMES[c]}><i role="img" aria-label={COLOR_NAMES[c]} /></span>{def && <button aria-label={`Add ${name}`} title={`Add ${name}`} disabled={disabled} onClick={() => addBasic(def)}>+</button>}</div></th><td>{stats.pips[c]}</td><td title={stats.details[c].join(', ') || `No ${COLOR_NAMES[c].toLowerCase()} sources`}>{stats.sources[c] + stats.conditional[c]}</td></tr>; })}
        </tbody></table></div>
        <div class="deck-confirm">
          {error && <span class="warn" role="alert">{error}</span>}
          <button class="deck-sort" disabled={disabled} onClick={sortByManaValue}>Sort by mana value</button>
          <button class="deck-sort" aria-pressed={groupCreatures} disabled={disabled} onClick={() => setGroupCreatures(value => !value)}>Group creatures separately</button>
        </div>
        <div class="deck-sidebar-art" aria-hidden="true" />
        <div class="deck-footer">
          {ready && <div class="deck-ready-message">Deck confirmed, waiting for opponent</div>}
          <div class="deck-actions"><button onClick={onQuit}>Back to lobby</button><button class="primary" disabled={pending || ctl.status !== 'open' || (!ready && (deck.length < 1 || deck.length > MAX_DECK_SIZE))} onClick={() => confirm(!ready)}>{pending ? 'Saving…' : ready ? 'Edit deck' : 'Confirm deck'}</button></div>
        </div>
      </aside></div>
    </div>

  </main>;
}
