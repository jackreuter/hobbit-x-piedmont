// Draft formats and Four Deck Sealed (src/fds.ts has the rules).
//   #draft              choose a format
//   #sealed             Four Deck Sealed events: make one, sit down, rejoin
//   #sealed=<id>&s=<t>  one seat at an event: build four decks, steal, rework, play the matches
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BASICS } from '../cards';
import { getDef } from '../engine/registry';
import type { Color } from '../engine/types';
import {
  botDecks, deckColorsOf, FDS_DECKS, FDS_MIN_DECK, gameScore, minus, type FdsDeck, type FdsMatch, type FdsView, type SealedLobbyEntry, type SealedTableMsg, type Seat,
  deckCards, deckProblem,
} from '../fds';
import { withBasics } from '../decks';
import { deckSizeFor, deckSizeWarning, isBasic } from '../preparation';
import { arrange, MAX_COLUMNS, MIN_COLUMNS, withColumnCount } from '../pile-layout';
import { ArrangedColumns, ColumnCount } from './arrange';
import { Hovered, useHover } from './hover';
import { CompanionBox, dragToCompanion, dropInto } from './companion-box';
import { companionProblem } from '../preparation';
import {
  CardColumns, CardPreview, columnsOf, COLOR_NAME, COLORS, ColorPips, deckBreakdown, ManaCurve, mvOf, SiteNav, sortKeys, Sym, type GroupBy, type SortBy,
} from './card-views';
import { matches, NO_FILTER, type Filter } from './deck-builder';
import {
  cancelSealed, createSealed, joinSealed, listSealed, rememberSealedSeat, savedSealedSeats, SealedConnection, sealedSeatLink, setGameReturn,
} from './site-api';
import './site.css';
import { CUBES, cubeOf } from '../cubes';
import { CubePicker, CubeSelect, useCubeChoice } from './cube-choice';
import './sealed.css';

const ME_KEY = 'hobbit-me';
const me = () => { try { return localStorage.getItem(ME_KEY) ?? ''; } catch { return ''; } };
const setMe = (n: string) => { try { localStorage.setItem(ME_KEY, n); } catch { /* private */ } };
const goSealed = (id: string, token: string) => { rememberSealedSeat(id, token); location.hash = `sealed=${id}&s=${token}`; };

// ---------------------------------------------------------------------------
// Choosing a draft format.

export function DraftFormats() {
  const [cube, setCube] = useCubeChoice();
  return (
    <div class="site-page">
      <SiteNav here="drafts" />
      <h1>Draft</h1>
      <CubePicker value={cube} onChange={setCube} />
      <div class="format-cards">
        <a class="format-card" href="#booster">
          <h2>Booster draft</h2>
          <p>2–8 seats. Three packs of fifteen, passed left, right, left. Bots fill the empty seats. Everyone builds one deck.</p>
          <span class="button-link primary">Draft tables</span>
        </a>
        <a class="format-card" href="#winston">
          <h2>Winston</h2>
          <p>2–4 players (usually 2) share a pool, 100 cards by default. On your turn, look at three face-down piles one at a time: take a pile, or pass it and it grows. Pass all three and you draw blind.</p>
          <span class="button-link primary">Winston tables</span>
        </a>
        <a class="format-card" href="#sealed">
          <h2>Four Deck Sealed</h2>
          <p>Two players. The whole cube is split in half; each builds four decks from their half. Roll a die and steal that many of the other's unused cards, then the decks are paired off for four best-of-three matches. A 2–2 tie ends in a one-game showdown.</p>
          <span class="button-link primary">Sealed events</span>
        </a>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The event list.

const PHASE: Record<SealedLobbyEntry['status'], string> = {
  open: 'Waiting for an opponent', build: 'Building decks', steal: 'Stealing cards', rework: 'Reworking decks',
  matches: 'Playing matches', showdown: 'Showdown', done: 'Finished',
};

export function SealedLobby() {
  const [events, setEvents] = useState<SealedLobbyEntry[] | null>(null);
  const [name, setName] = useState(me);
  const [title, setTitle] = useState('');
  const [cube, setCube] = useCubeChoice();
  const [bot, setBot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mine = savedSealedSeats();

  useEffect(() => {
    let live = true;
    const load = () => listSealed().then((d) => live && setEvents(d)).catch(() => live && setEvents((x) => x ?? []));
    load();
    const t = setInterval(load, 4000);
    return () => { live = false; clearInterval(t); };
  }, []);

  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const needName = () => { if (!name.trim()) throw new Error('Enter your name first.'); setMe(name.trim()); };
  const create = () => run(async () => {
    needName();
    const { id, seat } = await createSealed({ name: title.trim(), host: name.trim(), bot, cube });
    goSealed(id, seat);
  });
  const join = (e: SealedLobbyEntry) => run(async () => { needName(); goSealed(e.id, (await joinSealed(e.id, name.trim())).seat); });
  const rejoinAs = (e: SealedLobbyEntry, seat: number) => run(async () => goSealed(e.id, (await sealedSeatLink(e.id, seat)).seat));

  const live = (events ?? []).filter((e) => e.status !== 'done');
  const done = (events ?? []).filter((e) => e.status === 'done');
  const who = (e: SealedLobbyEntry) => (e.bot ? [...e.humans, 'a bot'] : e.humans).join(' vs ');

  return (
    <div class="site-page">
      <SiteNav here="drafts" />
      <h1>Four Deck Sealed</h1>
      <p><a href="#draft">Other formats</a></p>

      <section class="panel">
        <h2>New event</h2>
        <div class="form-grid sealed-form">
          <label>Your name<input type="text" maxLength={24} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} placeholder="Who are you?" /></label>
          <label>Event name<input type="text" maxLength={60} value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} placeholder={`Four Deck Sealed ${new Date().toISOString().slice(0, 10)}`} /></label>
          <label>Cube<CubeSelect value={cube} onChange={setCube} /></label>
          <label>Opponent<select value={bot ? 'bot' : 'friend'} onChange={(e) => setBot((e.target as HTMLSelectElement).value === 'bot')}>
            <option value="friend">A friend</option><option value="bot">The computer</option>
          </select></label>
          <button class="primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create event'}</button>
        </div>
        <p class="small muted">{bot ? 'The bot builds its four decks at once, steals the best-rated cards and plays the matches.' : 'Your friend sits down from this page; the cube is dealt as soon as they do.'}</p>
      </section>
      {err && <p class="warn">{err}</p>}

      <section class="panel">
        <h2>Events</h2>
        {events === null && <p class="muted">Loading…</p>}
        {events && live.length === 0 && <p class="muted">No events right now. Create one above.</p>}
        {live.map((e) => (
          <div class="table-row" key={e.id}>
            <div>
              <b>{e.name}</b> <span class="muted small">· {CUBES[cubeOf(e.cube)].name} · {PHASE[e.status]}{e.score ? ` (${e.score[0]}–${e.score[1]})` : ''}</span>
              <div class="small">{who(e)}</div>
            </div>
            <span class="row-acts">
              {mine[e.id] && <button class="tiny primary" onClick={() => goSealed(e.id, mine[e.id])}>Back to your seat</button>}
              {!mine[e.id] && e.status === 'open' && <button class="tiny primary" disabled={busy} onClick={() => join(e)}>Sit down</button>}
              {!mine[e.id] && e.humans.map((h, i) => <button key={i} class="tiny" disabled={busy} onClick={() => rejoinAs(e, i)}>Rejoin as {h}</button>)}
              {e.status === 'open' && <button class="tiny" disabled={busy} onClick={() => confirm(`Cancel “${e.name}”?`) && run(async () => { await cancelSealed(e.id); setEvents((x) => x?.filter((y) => y.id !== e.id) ?? null); })}>Cancel</button>}
            </span>
          </div>
        ))}
      </section>

      {done.length > 0 && (
        <section class="panel">
          <h2>Finished events</h2>
          {done.map((e) => (
            <div class="table-row" key={e.id}>
              <div><b>{e.name}</b> <span class="muted small">· {CUBES[cubeOf(e.cube)].name} · {new Date(e.created).toLocaleDateString()} · {who(e)}{e.score ? ` · ${e.score[0]}–${e.score[1]}` : ''}</span></div>
              <span class="row-acts">
                {mine[e.id] && <button class="tiny" onClick={() => goSealed(e.id, mine[e.id])}>Results</button>}
                <a class="button-link tiny" href="#decks">Decks</a>
              </span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One seat at an event.

function useConnection(id: string, token: string): SealedConnection {
  const conn = useMemo(() => new SealedConnection(id, token), [id, token]);
  const [, tick] = useState(0);
  useEffect(() => {
    const off = conn.subscribe(() => tick((t) => t + 1));
    tick((t) => t + 1); // the first message may have arrived before we started listening
    return () => { off(); conn.close(); };
  }, [conn]);
  return conn;
}

export function SealedEvent({ id, token }: { id: string; token: string }) {
  const conn = useConnection(id, token);
  const t = conn.table;
  if (!t) {
    return <div class="site-page"><SiteNav here="drafts" /><p class="muted">{conn.error ?? (conn.status === 'closed' ? 'Connection lost, retrying…' : 'Joining the event…')}</p><a href="#sealed">All events</a></div>;
  }
  const v = t.view;
  if (!v) {
    return (
      <div class="site-page">
        <SiteNav here="drafts" />
        <h1>{t.name}</h1>
        <p class="muted">Four Deck Sealed. Waiting for an opponent to sit down: they join from <a href="#sealed">Draft → Four Deck Sealed</a>. The cube is dealt as soon as they do.</p>
        <p><button class="tiny" onClick={() => navigator.clipboard?.writeText(`${location.origin}${location.pathname}#sealed`).catch(() => {})}>Copy the link to the events page</button></p>
        {conn.error && <p class="warn">{conn.error}</p>}
      </div>
    );
  }
  if (v.phase === 'build' || v.phase === 'rework') return <FourDeckBuilder key={v.phase} conn={conn} t={t} v={v} />;
  if (v.phase === 'steal') return <StealPicker key={v.die} conn={conn} t={t} v={v} />;
  return <MatchBoard conn={conn} t={t} v={v} />;
}

const opp = (v: FdsView): Seat => (v.you === 0 ? 1 : 0);

function EventHead({ t, v, conn, children }: { t: SealedTableMsg; v: FdsView; conn: SealedConnection; children?: ComponentChildren }) {
  const o = opp(v);
  return (
    <header class="builder-head">
      <SiteNav here="drafts" />
      <div class="builder-title">
        <h1 class="fds-title">{t.name}</h1>
        <ol class="fds-steps">
          {(['build', 'steal', 'rework', 'matches'] as const).map((p, i) => {
            const at = ['build', 'steal', 'rework', 'matches', 'showdown', 'done'].indexOf(v.phase);
            return <li key={p} class={i === Math.min(at, 3) ? 'now' : i < at ? 'past' : ''}>{['Build', 'Steal', 'Rework', 'Matches'][i]}</li>;
          })}
        </ol>
        <span class="muted small"><span class={`dot ${t.online[o] ? 'on' : ''}`} />{v.players[o].name}</span>
        <span class="spacer" />
        {conn.status !== 'open' && <span class="warn small">Reconnecting…</span>}
        {conn.error && <span class="warn small">{conn.error}</span>}
        {children}
      </div>
    </header>
  );
}

/** Search, colors, type, mana value; grouping and sorting. */
function PoolBar({ filter, setFilter, group, setGroup, sort, setSort, children }: {
  filter: Filter; setFilter: (f: Filter) => void; group: GroupBy; setGroup: (g: GroupBy) => void; sort: SortBy; setSort: (s: SortBy) => void; children?: ComponentChildren;
}) {
  return (
    <div class="pool-bar">
      {children}
      <input type="search" placeholder="Search name, type, text" value={filter.text} onInput={(e) => setFilter({ ...filter, text: (e.target as HTMLInputElement).value })} />
      <span class="color-filter">
        {[...COLORS, 'C' as const, 'M' as const].map((c) => (
          <button key={c} class={`chip ${filter.colors.includes(c) ? 'on' : ''}`} title={c === 'C' ? 'Colorless' : c === 'M' ? 'Multicolor' : COLOR_NAME[c]}
            onClick={() => setFilter({ ...filter, colors: filter.colors.includes(c) ? filter.colors.filter((x) => x !== c) : [...filter.colors, c] })}>
            {c === 'M' ? 'Multi' : <Sym c={c} />}
          </button>
        ))}
      </span>
      <select value={filter.type} onChange={(e) => setFilter({ ...filter, type: (e.target as HTMLSelectElement).value })}>
        <option value="">Any type</option>
        {['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'].map((x) => <option key={x}>{x}</option>)}
      </select>
      <select value={filter.mv} onChange={(e) => setFilter({ ...filter, mv: (e.target as HTMLSelectElement).value })}>
        <option value="">Any mana value</option>
        {['0', '1', '2', '3', '4', '5', '6+'].map((x) => <option key={x} value={x}>Mana value {x}</option>)}
      </select>
      <label class="small">Group <select value={group} onChange={(e) => setGroup((e.target as HTMLSelectElement).value as GroupBy)}>
        <option value="color">by color</option><option value="mv">by mana value</option><option value="type">by type</option><option value="none">none</option>
      </select></label>
      <label class="small">Sort <select value={sort} onChange={(e) => setSort((e.target as HTMLSelectElement).value as SortBy)}>
        <option value="mv">mana value</option><option value="name">name</option><option value="rating">CubeCobra rating</option><option value="color">color</option>
      </select></label>
      {(filter.text || filter.colors.length || filter.type || filter.mv) ? <button class="tiny" onClick={() => setFilter(NO_FILTER)}>Clear filters</button> : null}
    </div>
  );
}

/** `side`: the cards in no deck, where Advantageous Proclamation works for all four. */
const sizeClass = (n: number, side: readonly string[]) => (!deckSizeWarning(n, side) ? 'ok' : n < FDS_MIN_DECK ? 'bad' : 'off');

/** Building (or reworking) four decks from your pile. */
function FourDeckBuilder({ conn, t, v }: { conn: SealedConnection; t: SealedTableMsg; v: FdsView }) {
  const [decks, setDecksState] = useState<FdsDeck[]>(() => v.decks);
  const [active, setActive] = useState(0);
  const [overview, setOverview] = useState(false);
  const [show, setShow] = useState<'unused' | 'all'>('unused');
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [group, setGroup] = useState<GroupBy>('color');
  const [sort, setSort] = useState<SortBy>('mv');
  const hover = useHover();
  const pointer = useRef<string | null>(null); // the card under the pointer right now (for the number keys)
  const sendTimer = useRef<number | undefined>(undefined);
  const locked = v.ready[v.you];
  const o = opp(v);

  const send = (d: FdsDeck[]) => {
    clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(() => conn.send({ t: 'decks', decks: d }), 400) as unknown as number;
  };
  const flush = () => { clearTimeout(sendTimer.current); conn.send({ t: 'decks', decks }); };
  useEffect(() => () => clearTimeout(sendTimer.current), []);
  const update = (f: (d: FdsDeck[]) => FdsDeck[]) => {
    if (locked) return;
    setDecksState((d) => { const next = f(d); send(next); return next; });
  };

  /** Which deck each card in your pile is in (cards are single copies in this cube). */
  const where = useMemo(() => {
    const m = new Map<string, number>();
    decks.forEach((d, i) => { d.main.forEach((k) => { if (!isBasic(k)) m.set(k, i); }); if (d.companion) m.set(d.companion, i); });
    return m;
  }, [decks]);
  const pile = v.buildPool;
  const unused = useMemo(() => minus(pile, decks.flatMap(deckCards)), [pile, decks]);
  const took = useMemo(() => new Set(v.took ?? []), [v.took]);
  // Everything you own that's in no deck (in rework too, when those cards can't be built with any more).
  const side = useMemo(() => minus(v.pile, decks.flatMap(deckCards)), [v.pile, decks]);
  const deckSize = deckSizeFor(side);
  const poolKeys = useMemo(() => (show === 'unused' ? unused : pile).filter((k) => matches(k, filter)), [show, unused, pile, filter]);
  const columns = useMemo(() => columnsOf(poolKeys, group, sort), [poolKeys, group, sort]);

  /** Move a card to a deck (or back to the unused cards, with null); `layout`: that deck's columns with it placed. */
  const moveTo = (k: string, to: number | null, from?: number, layout?: string[][]) => update((ds) => {
    const at = from ?? (isBasic(k) ? active : where.get(k));
    const next = ds.map((d) => ({ ...d, main: [...d.main] }));
    if (at !== undefined) {
      const i = next[at].main.lastIndexOf(k);
      if (next[at].companion === k) delete next[at].companion; // the companion goes too
      else if (i >= 0) next[at].main.splice(i, 1);
      else if (to === null) return ds;
    } else if (to === null) return ds;
    if (to !== null) next[to].main.push(k);
    if (to !== null && layout) next[to].layout = layout;
    return next;
  });
  /** Make k the active deck's companion, taking it from wherever it is (the old one goes back to unused). */
  const setCompanion = (k: string) => update((ds) => {
    const next = ds.map((d) => ({ ...d, main: [...d.main] }));
    const at = where.get(k);
    if (at !== undefined) {
      if (next[at].companion === k) delete next[at].companion;
      else next[at].main.splice(next[at].main.lastIndexOf(k), 1);
    } else if (!unused.includes(k)) return ds;
    next[active].companion = k;
    return next;
  });
  const clearCompanion = () => update((ds) => ds.map((d, i) => { if (i !== active) return d; const { companion: _, ...rest } = d; return rest; }));

  // Number keys: 1–4 send the card under the pointer to that deck, 0 sends it back to the unused cards.
  // With no card under the pointer, 1–4 switch decks.
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      const n = '01234'.indexOf(e.key);
      if (n < 0) return;
      const k = pointer.current;
      if (k) { e.preventDefault(); moveTo(k, n === 0 ? null : n - 1); return; }
      if (n > 0) { setActive(n - 1); setOverview(false); }
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  });
  const hov = (k: string | null) => { pointer.current = k; if (k) hover.set(k); };

  const deck = decks[active];
  const arranged = arrange({ cols: deck.layout }, deck.main, { sideAllowed: false });
  const b = deckBreakdown(deck.main);
  const setName = (name: string) => update((ds) => ds.map((d, i) => (i === active ? { ...d, name } : d)));
  const addBasic = (k: string, n: 1 | -1) => update((ds) => ds.map((d, i) => {
    if (i !== active) return d;
    if (n > 0) return { ...d, main: [...d.main, k] };
    const at = d.main.lastIndexOf(k);
    return at < 0 ? d : { ...d, main: [...d.main.slice(0, at), ...d.main.slice(at + 1)] };
  }));
  const fillBasics = () => update((ds) => ds.map((d, i) => (i === active ? { ...d, main: withBasics(d.main.filter((k) => !isBasic(k)), deckSize) } : d)));
  const clearDeck = () => { if (confirm(`Move every card in ${deck.name} back to your unused cards?`)) update((ds) => ds.map((d, i) => (i === active ? { ...d, main: [], layout: undefined } : d))); };
  const suggest = () => {
    if (!confirm(`Replace all four decks with suggested builds from ${rework ? "your decks' cards and the stolen ones" : 'your whole pile'} (each the best two colors of what is left, 17 lands)?`)) return;
    update((ds) => botDecks(pile).map((d, i) => ({ ...d, name: ds[i].name.startsWith('Deck ') ? d.name : ds[i].name })));
  };

  const problems = decks.map(deckProblem).filter(Boolean);
  // Allowed, but asked about first.
  const doubts = decks.flatMap((d) => {
    const size = deckSizeWarning(d.main.length, side), companion = d.companion && companionProblem(d.companion, d.main);
    return [...(size ? [`${d.name} has ${d.main.length} cards, not ${deckSize}.`] : []), ...(companion ? [`${d.name}: ${companion}`] : [])];
  });
  const lockIn = () => {
    if (problems.length) { alert(`Not yet:\n${problems.join('\n')}`); return; }
    if (doubts.length && !confirm(`${doubts.join('\n')}\n\nLock in anyway?`)) return;
    flush();
    conn.send({ t: 'ready', ready: true });
  };

  const rework = v.phase === 'rework';
  return (
    <div class="builder fds">
      <EventHead t={t} v={v} conn={conn}>
        <span class="small">{v.ready[o] ? <b>{v.players[o].name} is locked in</b> : <span class="muted">{v.players[o].name} is {rework ? 'reworking' : 'building'}…</span>}</span>
        {locked
          ? <><b class="small">Locked in{v.ready[o] ? '' : ' · waiting'}</b><button onClick={() => conn.send({ t: 'ready', ready: false })}>Unlock</button></>
          : <button class="primary" onClick={lockIn}>{rework ? 'Lock in for the matches' : 'Lock in my decks'}</button>}
      </EventHead>

      {rework && (v.took?.length || v.lost?.length) ? (
        <div class="fds-banner">
          The die showed <b>{v.die}</b>. You took {nameList(v.took ?? [])}<span class="muted"> (marked ★ below)</span>. {v.players[o].name} took {nameList(v.lost ?? [])} from you. Fit the stolen cards into your decks: only your decks' cards and the stolen ones can be used now (cards you cut come back here). Then lock in again.
        </div>
      ) : !rework && (
        <div class="fds-banner">
          Build four decks from your {v.pile.length} cards; basic lands are free. When both of you lock in, a die decides how many of each other's <i>unused</i> cards you get to take.
        </div>
      )}

      <nav class="fds-tabs">
        {decks.map((d, i) => (
          <button key={i} class={`fds-tab ${!overview && i === active ? 'on' : ''}`} onClick={() => { setActive(i); setOverview(false); }} title={`Deck ${i + 1} (key ${i + 1})`}>
            <span class="fds-tab-key">{i + 1}</span>
            <span class="fds-tab-name">{d.name}</span>
            <ColorPips colors={deckColorsOf(d.main)} />
            <b class={`fds-size ${sizeClass(d.main.length, side)}`}>{d.main.length}</b>
          </button>
        ))}
        <button class={`fds-tab overview ${overview ? 'on' : ''}`} onClick={() => setOverview(!overview)}>All four</button>
        <span class="fds-unused">{unused.length} unused</span>
      </nav>

      <div class="builder-body fds-body">
        <section class="builder-pool felt" data-drop-out onPointerLeave={() => { pointer.current = null; }}>
          <PoolBar filter={filter} setFilter={setFilter} group={group} setGroup={setGroup} sort={sort} setSort={setSort}>
            <div class="tabs">
              <button class={show === 'unused' ? 'on' : ''} onClick={() => setShow('unused')}>Unused ({unused.length})</button>
              <button class={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>{rework ? 'Decks + stolen' : 'All my cards'} ({pile.length})</button>
            </div>
          </PoolBar>
          <p class="hint small">
            {locked ? 'Your decks are locked. Unlock to change them.' : <>Keys <kbd>1</kbd>–<kbd>4</kbd> send the card under the pointer to that deck, <kbd>0</kbd> back to unused.</>}
            {' '}{poolKeys.length} shown.
          </p>
          {poolKeys.length === 0
            ? <p class="empty-note">{show === 'unused' && !unused.length ? (rework ? 'Every stolen card is in a deck. Cards you take out of a deck come back here.' : 'Every card is in a deck.') : 'No cards match.'}</p>
            : <CardColumns columns={columns} onHover={hov} stackBasics={false} onCardDown={locked ? undefined : dragToCompanion}
              cardClass={(k) => `${took.has(k) ? 'stolen' : ''} ${show === 'all' && where.has(k) ? `in-deck in-${where.get(k)}` : ''}`}
              onCard={(k) => { const w = where.get(k); if (w === active) moveTo(k, null); else moveTo(k, active); }} />}
        </section>

        <section class="builder-main felt" onPointerLeave={() => { pointer.current = null; }} {...(locked || overview ? {} : dropInto((k) => moveTo(k, active)))}>
          {overview ? (
            <div class="fds-overview">
              {decks.map((d, i) => <DeckList key={i} d={d} i={i} side={side} onHover={hov} onPick={() => { setActive(i); setOverview(false); }} onCard={(k) => moveTo(k, null, i)} />)}
            </div>
          ) : (
            <>
              <div class="pool-bar">
                <input class="fds-deck-name" type="text" maxLength={40} value={deck.name} disabled={locked} onInput={(e) => setName((e.target as HTMLInputElement).value)} aria-label="Deck name" />
                <strong class={`deck-total ${deckSizeWarning(deck.main.length, side) ? '' : 'ok'}`}>{deck.main.length} / {deckSize}</strong>
                <span class="spacer" />
                <ColumnCount n={arranged.cols.length} min={MIN_COLUMNS} max={MAX_COLUMNS} onChange={(n) => update((ds) => ds.map((d, i) => (i === active ? { ...d, layout: withColumnCount(arranged, n).cols } : d)))} />
              </div>
              <div class="picks-with-companion">
                {deck.main.length === 0
                  ? <p class="empty-note">Empty. Click cards above to add them, or try “Suggest four decks”.</p>
                  : <ArrangedColumns layout={arranged} onHover={hov} onCard={(k) => moveTo(k, null)} onDropOut={(keys) => keys.forEach((k) => moveTo(k, null))}
                    onDropIn={locked ? undefined : (k, l) => { if (where.get(k) !== active || isBasic(k)) moveTo(k, active, undefined, l.cols); }}
                    onChange={(l) => update((ds) => ds.map((d, i) => (i === active ? { ...d, main: l.cols.flat(), layout: l.cols } : d)))} />}
                <CompanionBox k={deck.companion ?? null} locked={locked} onHover={hov} onSet={setCompanion} onClear={clearCompanion}
                  problem={deck.companion ? companionProblem(deck.companion, deck.main) : null} />
              </div>
            </>
          )}
        </section>

        <aside class="builder-side paper">
          <Hovered hover={hover}>{(k) => <>
            <CardPreview k={k} />
            {k && !isBasic(k) && <p class="small fds-where">{where.has(k) ? <>In <b>{decks[where.get(k)!].name}</b></> : pile.includes(k) ? 'Unused' : ''}{took.has(k) ? ' · ★ taken from ' + v.players[o].name : ''}</p>}
          </>}</Hovered>
          <div class="side-block">
            <h3>{deck.name}: basic lands</h3>
            <div class="basic-lands">
              {COLORS.map((c) => {
                const k = BASICS[c] as string;
                const n = deck.main.filter((x) => x === k).length;
                return (
                  <div class="basic-row" key={c}>
                    <button class="tiny" aria-label={`Remove ${getDef(k).name}`} disabled={!n || locked} onClick={() => addBasic(k, -1)}>−</button>
                    <Sym c={c} /><b>{n}</b>
                    <button class="tiny" aria-label={`Add ${getDef(k).name}`} disabled={locked} onClick={() => addBasic(k, 1)}>+</button>
                    <span class="muted small">{b.pips[c] ? `${b.pips[c]} symbols` : ''}</span>
                  </div>
                );
              })}
            </div>
            <div class="row-buttons">
              <button class="tiny" disabled={locked || !deck.main.some((k) => !isBasic(k))} onClick={fillBasics} title={`Replace the basic lands with a split by colored symbols, up to ${deckSize} cards`}>Fill to {deckSize} with basics</button>
              <button class="tiny" disabled={locked || !deck.main.length} onClick={clearDeck}>Empty this deck</button>
            </div>
          </div>
          <div class="side-block">
            <h3>Curve</h3>
            <ManaCurve keys={deck.main} />
            <p class="small muted">{b.spells} spells · {b.lands} lands · average mana value {b.avgMv.toFixed(2)}</p>
          </div>
          <div class="side-block">
            <h3>Tools</h3>
            <div class="row-buttons">
              <button class="tiny" disabled={locked} onClick={suggest}>Suggest four decks</button>
            </div>
            <p class="small muted">Suggestions use each card's rating. A deck under {deckSize} cards is allowed (you'll be asked), down to {FDS_MIN_DECK}.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

const nameList = (keys: readonly string[]) => (keys.length ? keys.map((k) => getDef(k).name).join(', ') : 'nothing');

/** A compact text list of one deck (the "All four" view). */
function DeckList({ d, i, side = [], onHover, onPick, onCard }: { d: FdsDeck; i: number; side?: readonly string[]; onHover: (k: string | null) => void; onPick: () => void; onCard: (k: string) => void }) {
  const spells = sortKeys(d.main.filter((k) => !isBasic(k)), 'mv');
  const basics = new Map<string, number>();
  for (const k of d.main) if (isBasic(k)) basics.set(k, (basics.get(k) ?? 0) + 1);
  return (
    <div class="fds-list">
      <button class="fds-list-head" onClick={onPick} title="Open this deck">
        <span class="fds-tab-key">{i + 1}</span> <b>{d.name}</b> <ColorPips colors={deckColorsOf(d.main)} /> <span class={`fds-size ${sizeClass(d.main.length, side)}`}>{d.main.length}</span>
      </button>
      <ManaCurve keys={d.main} />
      <ul>
        {spells.map((k) => (
          <li key={k} onPointerEnter={() => onHover(k)} onPointerLeave={() => onHover(null)} onClick={() => onCard(k)} title="Click: back to unused">
            <span class="fds-mv">{getDef(k).types.includes('Land') ? 'L' : mvOf(k)}</span>{getDef(k).name}
          </li>
        ))}
        {[...basics].map(([k, n]) => <li key={k} class="muted" onPointerEnter={() => onHover(k)} onPointerLeave={() => onHover(null)}><span class="fds-mv">L</span>{n} {getDef(k).name}</li>)}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The steal.

function Die({ n }: { n: number }) {
  const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  return <div class="fds-die" role="img" aria-label={`A die showing ${n}`}>{Array.from({ length: 9 }, (_, i) => <span key={i} class={PIPS[n]?.includes(i) ? 'pip' : ''} />)}</div>;
}

function StealPicker({ conn, t, v }: { conn: SealedConnection; t: SealedTableMsg; v: FdsView }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [group, setGroup] = useState<GroupBy>('color');
  const [sort, setSort] = useState<SortBy>('rating');
  /** The opponent's cards to steal from, or one of your decks to look at. */
  const [tab, setTab] = useState<'steal' | number>('steal');
  const hover = useHover();
  const o = opp(v);
  const pool = v.stealFrom ?? [];
  const side = useMemo(() => minus(v.pile, v.decks.flatMap(deckCards)), [v.pile, v.decks]);
  const shown = tab === 'steal' ? null : v.decks[tab];
  const n = v.stealCount;
  const done = v.stealChosen[v.you];
  const keys = useMemo(() => pool.filter((k) => matches(k, filter)), [pool, filter]);
  const columns = useMemo(() => columnsOf(keys, group, sort), [keys, group, sort]);
  const toggle = (k: string) => {
    if (done) return;
    setChosen((c) => (c.includes(k) ? c.filter((x) => x !== k) : c.length < n ? [...c, k] : n === 1 ? [k] : c));
  };
  return (
    <div class="builder fds">
      <EventHead t={t} v={v} conn={conn}>
        <span class="small">{v.stealChosen[o] ? <b>{v.players[o].name} has chosen</b> : <span class="muted">{v.players[o].name} is choosing…</span>}</span>
      </EventHead>
      <div class="fds-steal-top">
        <Die n={v.die ?? 1} />
        <div>
          <h2>The die shows {v.die}.</h2>
          {done
            ? <p>You're taking {nameList(chosen.length ? chosen : [])}. Waiting for {v.players[o].name} to choose {n} of your unused cards…</p>
            : <p>Take <b>{n}</b> card{n === 1 ? '' : 's'} from the {pool.length} cards {v.players[o].name} isn't using. At the same time, they take {v.die} from yours. Then everyone reworks their decks.</p>}
        </div>
        <div class="fds-chosen">
          {chosen.map((k) => <button key={k} class="tiny" disabled={done} onClick={() => toggle(k)} onPointerEnter={() => hover.set(k)}>{getDef(k).name} ×</button>)}
          {Array.from({ length: Math.max(0, n - chosen.length) }, (_, i) => <span key={i} class="fds-slot">?</span>)}
          {!done && <button class="primary" disabled={chosen.length !== n} onClick={() => conn.send({ t: 'steal', cards: chosen })}>Take {chosen.length === n ? 'these' : n} card{n === 1 ? '' : 's'}</button>}
        </div>
      </div>
      <nav class="fds-tabs">
        <button class={`fds-tab ${tab === 'steal' ? 'on' : ''}`} onClick={() => setTab('steal')}>{v.players[o].name}'s unused cards</button>
        {v.decks.map((d, i) => (
          <button key={i} class={`fds-tab ${tab === i ? 'on' : ''}`} onClick={() => setTab(i)}>
            <span class="fds-tab-key">{i + 1}</span>
            <span class="fds-tab-name">{d.name}</span>
            <ColorPips colors={deckColorsOf(d.main)} />
            <b class={`fds-size ${sizeClass(d.main.length, side)}`}>{d.main.length}</b>
          </button>
        ))}
      </nav>
      <div class="builder-body fds-body steal">
        {shown ? (
          <section class="builder-pool felt">
            <div class="pool-bar"><h2>{shown.name}</h2></div>
            <CardColumns columns={columnsOf(shown.companion ? [shown.companion, ...shown.main] : shown.main, 'mv')} onHover={hover.set} />
          </section>
        ) : <section class="builder-pool felt">
          <PoolBar filter={filter} setFilter={setFilter} group={group} setGroup={setGroup} sort={sort} setSort={setSort}>
            <h2>{v.players[o].name}'s unused cards</h2>
          </PoolBar>
          <p class="hint small">Click cards to choose them ({chosen.length} of {n}). {keys.length} shown.</p>
          <CardColumns columns={columns} onHover={hover.set} stackBasics={false} cardClass={(k) => (chosen.includes(k) ? 'chosen' : '')} onCard={(k, e) => { if (e.detail < 2) toggle(k); }} />
        </section>}
        <aside class="builder-side paper"><Hovered hover={hover}>{(k) => <CardPreview k={k} />}</Hovered></aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The matches.

function MatchBoard({ conn, t, v }: { conn: SealedConnection; t: SealedTableMsg; v: FdsView }) {
  const o = opp(v);
  const [fix, setFix] = useState(false);
  const theirs = v.theirDecks ?? [];
  const cur = v.phase === 'done' ? null : v.matches[v.current] ?? null;
  const showdown = v.phase === 'showdown';
  const choosing = showdown && v.matches.length === FDS_DECKS;
  const play = () => {
    if (!t.game) return;
    setGameReturn(t.game.id, location.hash.slice(1));
    location.hash = `g=${t.game.id}&s=${t.game.token}`;
  };
  const myName = v.players[v.you].name, theirName = v.players[o].name;
  const recordOf = (i: number) => {
    const r = { w: 0, l: 0 };
    for (const m of v.matches.slice(0, FDS_DECKS)) if (m.decks[v.you] === i && m.winner !== null) r[m.winner === v.you ? 'w' : 'l']++;
    return r;
  };
  const matchLabel = (m: FdsMatch, i: number) => (m.bestOf === 1 ? 'Showdown' : `Match ${i + 1}`);
  return (
    <div class="site-page wide fds-matches">
      <SiteNav here="drafts" />
      <h1>{t.name}</h1>
      <div class="fds-score">
        <span class={v.winner === v.you ? 'win' : ''}>{myName}</span>
        <b>{v.score[v.you]} – {v.score[o]}</b>
        <span class={v.winner === o ? 'win' : ''}>{theirName}</span>
      </div>
      {conn.error && <p class="warn">{conn.error}</p>}

      {v.phase === 'done' && (
        <section class="panel fds-current">
          <h2>{v.winner === v.you ? 'You win the event!' : `${theirName} wins the event.`}</h2>
          <p>All eight decks are saved on the <a href="#decks">Decks</a> page, with their match records.</p>
        </section>
      )}

      {choosing && (
        <section class="panel fds-current">
          <h2>Sudden death</h2>
          <p>The matches ended {v.score[0]}–{v.score[1]}. Choose your best deck for one game; {theirName} chooses too, without seeing yours.</p>
          {v.showdownPick === null ? (
            <div class="fds-pick">
              {v.decks.map((d, i) => { const r = recordOf(i); return (
                <button key={i} class="fds-pick-deck" onClick={() => conn.send({ t: 'showdown', deck: i })}>
                  <b>{d.name}</b> <ColorPips colors={deckColorsOf(d.main)} /><span class="muted small">{r.w}–{r.l} in matches</span>
                </button>
              ); })}
            </div>
          ) : <p>You chose <b>{v.decks[v.showdownPick].name}</b>. {v.theyPicked ? '' : `Waiting for ${theirName}…`}</p>}
        </section>
      )}

      {cur && !choosing && (() => {
        const s = gameScore(cur);
        const mine = v.decks[cur.decks[v.you]], their = theirs[cur.decks[o]];
        const gameNo = cur.games.filter((g) => !g.void && g.winner !== undefined).length + 1;
        return (
          <section class="panel fds-current">
            <h2>{cur.bestOf === 1 ? 'Sudden death: one game' : `Match ${v.current + 1} of ${FDS_DECKS}: best of three`}</h2>
            <div class="fds-vs">
              <div><b>{mine.name}</b> <ColorPips colors={deckColorsOf(mine.main)} /><div class="muted small">your deck · {mine.main.length} cards</div></div>
              <div class="fds-vs-score">{s[v.you]} – {s[o]}</div>
              <div><b>{their?.name}</b> <ColorPips colors={(their?.colors ?? []) as Color[]} /><div class="muted small">{theirName}'s deck · {their?.size} cards</div></div>
            </div>
            {t.game
              ? <p><button class="primary big" onClick={play}>Play game {gameNo}</button></p>
              : t.problem ? <p class="warn">The game couldn’t be set up: {t.problem}. <button class="tiny" onClick={() => conn.send({ t: 'retryGame' })}>Try again</button></p>
                : <p class="muted">Setting up the game…</p>}
            <p class="small muted">Decks are played as locked in: no sideboarding between games.</p>
            {t.game && (
              <details class="fds-fix" open={fix} onToggle={(e) => setFix((e.target as HTMLDetailsElement).open)}>
                <summary class="small">Game broke, or played it elsewhere?</summary>
                <div class="row-buttons">
                  <button class="tiny" onClick={() => confirm(`Record game ${gameNo} as a win for ${myName}?`) && conn.send({ t: 'result', game: t.game!.id, winner: v.you })}>{myName} won</button>
                  <button class="tiny" onClick={() => confirm(`Record game ${gameNo} as a win for ${theirName}?`) && conn.send({ t: 'result', game: t.game!.id, winner: o })}>{theirName} won</button>
                  <button class="tiny" onClick={() => confirm('Record it as a draw? (It doesn\'t count; another game is played.)') && conn.send({ t: 'result', game: t.game!.id, winner: null })}>Draw</button>
                  <button class="tiny" onClick={() => confirm('Throw this game away and start it again?') && conn.send({ t: 'restartGame', game: t.game!.id })}>Start this game over</button>
                </div>
              </details>
            )}
          </section>
        );
      })()}

      <section class="panel">
        <h2>Matches</h2>
        <table class="fds-table">
          <thead><tr><th /><th>Your deck</th><th>{theirName}'s deck</th><th>Games</th><th>Winner</th></tr></thead>
          <tbody>
            {v.matches.map((m, i) => {
              const s = gameScore(m);
              const now = i === v.current && v.phase !== 'done';
              return (
                <tr key={i} class={now ? 'now' : ''}>
                  <td>{matchLabel(m, i)}</td>
                  <td>{v.decks[m.decks[v.you]].name}</td>
                  <td>{theirs[m.decks[o]]?.name}</td>
                  <td>{m.games.some((g) => g.winner !== undefined && !g.void) || now ? `${s[v.you]}–${s[o]}` : ''}</td>
                  <td>{m.winner === null ? (now ? 'playing' : '') : m.winner === v.you ? <b>{myName}</b> : theirName}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section class="panel">
        <h2>Your decks</h2>
        <div class="fds-overview paper-lists">
          {v.decks.map((d, i) => <DeckList key={i} d={d} i={i} onHover={() => {}} onPick={() => {}} onCard={() => {}} />)}
        </div>
      </section>
    </div>
  );
}
