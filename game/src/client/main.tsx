import { crewPower } from '../engine/state';
import { UNDERCITY } from '../cards/vintage/initiative';
import { DeckEditor } from './deck-editor';
import { render } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useErrorBoundary, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BASICS } from '../cards';
import { DECKS, setDeckCatalog, deckDisplayName, unbuilt, withBasics } from '../decks';
import { importDeck, type ImportedDeck } from '../deck-import';
import { companionProblem, deckSizeFor, deckSizeWarning, isBasic, remainingPool, splitCompanion } from '../preparation';
import { apply, canBlock, isAttackablePlaneswalker, manaAmount, manaCostOf, spendablePool, type Action } from '../engine/engine';
import { allDefs } from '../engine/registry';
import type { Override } from '../engine/manual';
import { getDef, hasDef } from '../engine/registry';
import { chars, hasKw, nameOf, opponent, summoningSick } from '../engine/state';
import { leftToPay, costText, canCommitMana, totalCost, poolPaysExactly, MANA_TYPES, type ManaCost } from '../engine/mana';
import type { GameState, ManaType, ObjId, PlayerId, Question, StackItem, Step, Target } from '../engine/types';
import { activatedOf, manaColorsOf } from '../engine/abilities';
import { cancelWaitingGame, createBotGame, createOnlineGame, fetchLobby, fetchPast, joinAsSeat, joinOnlineGame, OnlineController, type Controller, type LobbyGame } from './controller';
import {
  buildCandidates, buildNeed, castPT, divideStatus, skippableStep, usableFromGraveyard, targetGuidance, finishBuild, friendlyError, key, menuFor, playableCards, ptOf,
  menuItemOk, loneTarget, quickMana, shouldAutoPass, stackText, STEP_LABEL, targetLabel, turnTitle, prioritySituation, attackSummary, type Build, type MenuItem, type PhaseStops, DEFAULT_STOPS, STOP_STEPS,
} from './logic';
import './scrolling';
import './drag-popups';
import './style.css';
import './portrait.css'; // phones held upright
import './lobby.css';
import './vintage.css'; // last: the vintage cube's changes to the Hobbit look
import { BOT_CHOICES, defaultPolicyFor } from '../bot/catalog';
import { DeckBuilder } from './deck-builder';
import { DeckPage, DecksPage } from './deck-pages';
import { DraftsPage, DraftTable } from './draft-pages';
import { DraftFormats, SealedEvent, SealedLobby } from './sealed-pages';
import { gameReturn } from './site-api';
import { Pager, SiteNav } from './card-views';
import { Hovered, useHover } from './hover';
import { CardLists, CubePage, HOBBIT_PAGE, Home } from './cube-pages';
import { CUBE_IDS, CUBES, cubeOf, cubeOfCards, isCubeId, type CubeId } from '../cubes';
import { cachedDecks, listDecks } from './site-api';
import { seatDeck, type DeckSummary } from '../saved-decks';
import { parseDeckCatalog, deckRevision, type CatalogResponse } from '../deck-catalog';

/** The game's own art (public/art), served under the game's path (/play/). */
const ART = `${import.meta.env.BASE_URL}art/`;

const NO_MANA: Record<ManaType, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };

// ---------------------------------------------------------------------------
// Routing: #g=<game id>&s=<seat token> opens an online game, #g=<game id>&w=<watch token> watches one
// ('1' for anyone, or the director token of a game between bots); the site's pages have their own hashes (parseSite).

interface SavedOnline { id: string; token: string; created: string }
const ONLINE_KEY = 'hobbit-online-games';
function savedOnline(): SavedOnline[] {
  try { return JSON.parse(localStorage.getItem(ONLINE_KEY) ?? '[]') as SavedOnline[]; } catch { return []; }
}
function rememberOnline(g: SavedOnline): void {
  try { localStorage.setItem(ONLINE_KEY, JSON.stringify([g, ...savedOnline().filter((x) => x.id !== g.id)].slice(0, 30))); } catch { /* storage unavailable */ }
}

function parseHash(): { id: string; token: string; watch: boolean } | null {
  const h = new URLSearchParams(location.hash.slice(1));
  const id = h.get('g');
  if (!id || !/^[0-9a-f]{64}$/.test(id)) return null;
  const token = h.get('s'), w = h.get('w');
  if (token && /^[0-9a-f]{32}$/.test(token)) return { id, token, watch: false };
  if (w && (w === '1' || /^[0-9a-f]{32}$/.test(w))) return { id, token: w, watch: true };
  return null;
}

/** The site's pages. No (or an unknown) hash is the landing page. */
type SitePage = { page: 'play' } | { page: 'past'; n: number } | { page: 'cards' } | { page: 'cube'; cube: CubeId } | { page: 'drafts' } | { page: 'booster' } | { page: 'winston' } | { page: 'sealed' } | { page: 'event'; id: string; token: string } | { page: 'draft'; id: string; token: string } | { page: 'decks'; n: number } | { page: 'deck'; id: string } | { page: 'build'; id: string | null };
function parseSite(): SitePage | null {
  const raw = location.hash.slice(1);
  const h = new URLSearchParams(raw);
  if (raw === 'play') return { page: 'play' };
  const list = /^(past|decks)(?:=(\d{1,4}))?$/.exec(raw); // long lists: #decks, #decks=2, ...
  if (list) return { page: list[1] as 'past' | 'decks', n: Math.max(1, Number(list[2] ?? 1)) };
  if (raw === 'cards') return { page: 'cards' };
  const cube = h.get('cards');
  if (isCubeId(cube)) return { page: 'cube', cube };
  if (raw === 'draft' || raw === 'drafts') return { page: 'drafts' }; // #drafts: its old name
  if (raw === 'booster') return { page: 'booster' };
  if (raw === 'winston') return { page: 'winston' };
  if (raw === 'sealed') return { page: 'sealed' };
  const ev = h.get('sealed');
  if (ev && h.get('s') && /^[0-9a-f]{64}$/.test(ev) && /^[0-9a-f]{32}$/.test(h.get('s')!)) return { page: 'event', id: ev, token: h.get('s')! };
  if (raw === 'build') return { page: 'build', id: null };
  const draft = h.get('draft'), seat = h.get('s');
  if (draft && seat && /^[0-9a-f]{64}$/.test(draft) && /^[0-9a-f]{32}$/.test(seat)) return { page: 'draft', id: draft, token: seat };
  const deck = h.get('deck');
  if (deck && /^[a-z0-9-]{1,40}$/.test(deck)) return { page: 'deck', id: deck };
  const build = h.get('build');
  if (build && /^[a-z0-9-]{1,40}$/.test(build)) return { page: 'build', id: build };
  return null;
}

/** Director tokens of games between bots made on this device, so Watch from the lobby keeps the controls. */
const WATCH_KEY = 'hobbit-watch-tokens';
function watchTokens(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(WATCH_KEY) ?? '{}') as Record<string, string>; } catch { return {}; }
}
function rememberWatch(id: string, token: string): void {
  const all = Object.entries({ ...watchTokens(), [id]: token }).slice(-30);
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(Object.fromEntries(all))); } catch { /* storage unavailable */ }
}
const watchGame = (id: string) => { location.hash = `g=${id}&w=${watchTokens()[id] ?? '1'}`; };

function App() {
  const [route, setRoute] = useState(parseHash);
  const [site, setSite] = useState(parseSite);
  const [devCtl, setDevCtl] = useState<Controller | null>(null);
  useEffect(() => {
    const f = () => { setRoute(parseHash()); setSite(parseSite()); scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  // Dev server only: window.__mountGame(controller) shows any game (e.g. a test scenario) for checking the UI.
  useEffect(() => { if (import.meta.env.DEV) (window as unknown as { __mountGame: unknown }).__mountGame = setDevCtl; }, []);
  if (devCtl) return <GameShell ctl={devCtl} onQuit={() => setDevCtl(null)} />;
  if (route) return <OnlineGame key={`${route.id}${route.watch ? ':w' : ''}`} id={route.id} token={route.token} watch={route.watch} />;
  if (site?.page === 'drafts') return <DraftFormats />;
  if (site?.page === 'booster') return <DraftsPage key="booster" />;
  if (site?.page === 'winston') return <DraftsPage key="winston" format="winston" />;
  if (site?.page === 'sealed') return <SealedLobby />;
  if (site?.page === 'event') return <SealedEvent key={site.id + site.token} id={site.id} token={site.token} />;
  if (site?.page === 'draft') return <DraftTable key={site.id + site.token} id={site.id} token={site.token} />;
  if (site?.page === 'decks') return <DecksPage page={site.n} />;
  if (site?.page === 'deck') return <DeckPage key={site.id} id={site.id} />;
  if (site?.page === 'build') return <DeckBuilder key={site.id ?? 'new'} id={site.id} />;
  if (site?.page === 'play') return <Setup />;
  if (site?.page === 'past') return <PastGames page={site.n} />;
  if (site?.page === 'cards') return <CardLists />;
  if (site?.page === 'cube') return <CubePage key={site.cube} cube={site.cube} />;
  return <Home />;
}

function OnlineGame({ id, token, watch }: { id: string; token: string; watch: boolean }) {
  const ctl = useMemo(() => new OnlineController(id, token, watch), [id, token, watch]);
  useEffect(() => () => ctl.close(), [ctl]);
  // A Four Deck Sealed match game goes back to its event.
  return <GameShell ctl={ctl} onQuit={() => { location.hash = gameReturn(id); }} />;
}

/** Re-renders on controller updates; waits for the first state. */
function GameShell({ ctl, onQuit }: { ctl: Controller; onQuit: () => void }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const off = ctl.subscribe(() => setTick((t) => t + 1));
    setTick((t) => t + 1); // the first state may have arrived before we started listening
    return off;
  }, [ctl]);
  if (!ctl.state && ctl.waiting) {
    return <DeckEditor ctl={ctl} room={ctl.waiting} onQuit={onQuit} />;
  }
  if (!ctl.state) {
    return <div class="setup"><h2>Connecting…</h2><p class="muted">{ctl.status === 'closed' ? 'Connection lost, retrying.' : 'Joining the game.'}</p><button onClick={onQuit}>Back</button></div>;
  }
  return <GameGuard ctl={ctl} state={ctl.state}><Game ctl={ctl} s={ctl.state} onQuit={onQuit} /></GameGuard>;
}

/**
 * If drawing the table ever throws, say so and draw it again with the next update (or on request),
 * rather than leaving a frozen screen that only a reload fixes. The game itself lives on the server.
 */
function GameGuard({ ctl, state, children }: { ctl: Controller; state: GameState; children: preact.ComponentChildren }) {
  const [err, reset] = useErrorBoundary((e) => console.error('drawing the table failed', e));
  useEffect(() => { if (err) reset(); }, [state]); // a new state: try again
  if (!err) return <>{children}</>;
  return (
    <div class="setup">
      <h2>Something went wrong drawing the table</h2>
      <p class="muted small">{String((err as Error)?.message ?? err)}</p>
      <div class="row center"><button class="primary" onClick={() => reset()}>Draw it again</button><button onClick={() => location.reload()}>Reload</button></div>
      <p class="muted small">{ctl.kind === 'online' ? 'The game is safe on the server.' : ''}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Home page: pick a deck and who you are, then create a game or join an open one.

type DeckKey = string;
const NEW_PLAYER = '__new__';
/** The deck picker's choice for a pasted deck list (drafted on CubeCobra). */
const IMPORT = '__import__';
const IMPORT_KEY = 'hobbit-imported-deck';
const PLAYERS_KEY = 'hobbit-players';
const ME_KEY = 'hobbit-me';
const DECK_KEY = 'hobbit-deck';
const BOT_DECK_KEY = 'hobbit-bot-deck';
/** The bot picked last, for each cube (each starts on its own: defaultPolicyFor). */
const botPolicyKey = (cube: CubeId) => `bot-policy-${cube}`;
const OPP_MODE_KEY = 'hobbit-opponent';
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};
/** Everyone who has a deck in the cube, plus names typed on this device before. */
function knownPlayers(): string[] {
  let extra: string[] = [];
  try { extra = JSON.parse(store.get(PLAYERS_KEY) ?? '[]') as string[]; } catch { /* ignore */ }
  return [...new Set([...Object.values(DECKS).map((d) => d.pilot), ...extra])].sort((a, b) => a.localeCompare(b));
}
function rememberPlayer(name: string): void {
  if (Object.values(DECKS).some((d) => d.pilot === name)) return;
  let extra: string[] = [];
  try { extra = JSON.parse(store.get(PLAYERS_KEY) ?? '[]') as string[]; } catch { /* ignore */ }
  store.set(PLAYERS_KEY, JSON.stringify([...new Set([name, ...extra])].slice(0, 20)));
}
/** A life total, with a real minus sign when it's below zero (a hyphen reads like a dash). */
const lifeText = (n: number) => (n < 0 ? `\u2212${-n}` : String(n));
/** The last pasted deck list on this device (shared by New game and Join). */
interface SavedImport { name: string; text: string }
function savedImport(): SavedImport {
  try { return { name: '', text: '', ...JSON.parse(store.get(IMPORT_KEY) ?? '{}') as Partial<SavedImport> }; } catch { return { name: '', text: '' }; }
}
const ALL_CUBES = CUBE_IDS.flatMap((c) => CUBES[c].keys);
const readImport = (text: string): ImportedDeck => importDeck(text, ALL_CUBES);

/** Starting deck: its draft cards plus suggested basics, editable before confirmation. */
/** A deck saved on the site, chosen in the lobby as `saved:<id>`. */
const SAVED = 'saved:';
const savedDeckFor = (k: DeckKey): DeckSummary | null => (k.startsWith(SAVED) ? cachedDecks()?.find((d) => d.id === k.slice(SAVED.length)) ?? null : null);
/** The lobby's saved decks: fetched once per visit, refreshed in the background. */
function useSavedDecks(): DeckSummary[] {
  const [decks, setDecks] = useState<DeckSummary[]>(() => cachedDecks() ?? []);
  useEffect(() => { listDecks().then(setDecks).catch(() => {}); }, []);
  return decks.filter((d) => d.main.length > 0);
}

function seatFor(deck: DeckKey, name: string) {
  if (deck.startsWith(SAVED)) {
    const d = savedDeckFor(deck);
    if (!d) throw new Error('That saved deck is still loading, or was deleted. Pick it again.');
    return { name, ...seatDeck(d) };
  }
  if (deck !== IMPORT) return { name, deckKey: deck, deckName: DECKS[deck].name, deckRevision: deckRevision(DECKS[deck]), deck: withBasics(DECKS[deck].cards) };
  const saved = savedImport();
  const r = readImport(saved.text);
  if (!r.main.length) throw new Error('Paste your deck list first.');
  if (r.unknown.length) throw new Error(`Some cards in the list weren't found: ${r.unknown.map((u) => u.name).join(', ')}`);
  // The sideboard comes along as the draft pool, so cards can be swapped in at the preparation table.
  const pool = [...r.main.filter((k) => !isBasic(k)), ...r.side.filter((k) => !isBasic(k))];
  return { name, deckName: saved.name.trim() || 'Imported deck', // A short list gets basics added.
  deck: r.main.length >= deckSizeFor(r.side) ? r.main : withBasics(r.main, deckSizeFor(r.side)), pool };
}

/** Paste a deck exported from CubeCobra (any of its formats); shows what it found. */
function ImportBox() {
  const [saved, setSaved] = useState(savedImport);
  const save = (next: SavedImport) => { setSaved(next); store.set(IMPORT_KEY, JSON.stringify(next)); };
  const r = useMemo(() => readImport(saved.text), [saved.text]);
  const basics = r.main.filter(isBasic).length;
  return (
    <div class="import-box">
      <input type="text" maxLength={60} placeholder="Deck name" value={saved.name} onInput={(e) => save({ ...saved, name: (e.target as HTMLInputElement).value })} />
      <textarea rows={6} spellcheck={false} placeholder={'Paste a deck exported from CubeCobra (any format), e.g.\n1 Black Lotus\n1 Ancestral Recall\n…\n\nSideboard\n1 Mox Pearl'}
        value={saved.text} onInput={(e) => save({ ...saved, text: (e.target as HTMLTextAreaElement).value })} />
      {saved.text.trim() && (
        <p class={`small ${r.unknown.length ? 'warn' : 'muted'}`}>
          {r.main.length} in the deck{basics ? ` (${basics} basic lands)` : ''}, {r.side.length} in the sideboard
          {r.main.length && r.main.length < deckSizeFor(r.side) ? ` · basic lands will be added to make ${deckSizeFor(r.side)}` : ''}
          {r.unknown.length ? ` · not found: ${r.unknown.map((u) => u.name).join(', ')}` : ''}
        </p>
      )}
    </div>
  );
}

function DeckSelect({ value, onChange, allowImport = true }: { value: DeckKey; onChange: (k: DeckKey) => void; allowImport?: boolean }) {
  const saved = useSavedDecks();
  return (
    <select class="deck-pick" value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value)}>
      {value.startsWith(SAVED) && !saved.some((d) => SAVED + d.id === value) && <option value={value}>Saved deck (loading…)</option>}
      {CUBE_IDS.flatMap((c) => [false, true].map((bot) => {
        const decks = saved.filter((d) => cubeOf(d.cube) === c && !!d.bot === bot);
        return decks.length > 0 && (
          <optgroup key={`${c}${bot}`} label={`${CUBES[c].name}: ${bot ? 'bots’ draft decks' : 'saved decks'}`}>
            {decks.map((d) => <option key={d.id} value={SAVED + d.id}>{bot ? d.name : `${d.owner}: ${d.name}`}</option>)}
          </optgroup>
        );
      }))}
      {allowImport && <optgroup label="Drafted elsewhere"><option value={IMPORT}>Paste a deck list (CubeCobra)…</option></optgroup>}
      {[...new Set(Object.values(DECKS).map((d) => d.date))].map((date) => (
        <optgroup key={date} label={`Hobbit Cube: draft of ${date}`}>
          {Object.entries(DECKS).filter(([, d]) => d.date === date).map(([k, d]) => {
            const n = unbuilt([...d.cards, ...d.sideboard]).length;
            return <option key={k} value={k} disabled={n > 0 || d.cards.length > 40}>{d.pilot}: {d.name}{n ? ` (${n} cards not ready yet)` : d.cards.length > 40 ? ' (main deck exceeds 40 cards)' : ''}</option>;
          })}
        </optgroup>
      ))}
    </select>
  );
}

/** Pick who you are from the group, or type a new name. */
function PlayerSelect({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const names = knownPlayers();
  const [typing, setTyping] = useState(() => !!value && !names.includes(value));
  return (
    <div class="player-pick">
      <select value={typing ? NEW_PLAYER : value} onChange={(e) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v === NEW_PLAYER) { setTyping(true); onChange(''); } else { setTyping(false); onChange(v); }
      }}>
        <option value="" disabled>Who are you?</option>
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
        <option value={NEW_PLAYER}>New player…</option>
      </select>
      {typing && <input type="text" maxLength={24} placeholder="Your name" value={value} autoFocus onInput={(e) => onChange((e.target as HTMLInputElement).value)} />}
    </div>
  );
}

/** Games start with the deck as brought: an odd size, or a companion the deck doesn't allow, is confirmed before you sit down. */
function okDeck({ deck, pool = [] }: { deck: readonly string[]; pool?: readonly string[] }): boolean {
  const { main, companion } = splitCompanion(deck);
  const doubts = [deckSizeWarning(main.length, remainingPool(pool, main)), companion && companionProblem(companion, main)].filter(Boolean);
  return !doubts.length || confirm(`${doubts.join('\n')}\n\nPlay it anyway?`);
}

const playableDeck = (key: string) => Object.hasOwn(DECKS, key) && DECKS[key].cards.length <= 40 && !unbuilt([...DECKS[key].cards, ...DECKS[key].sideboard]).length;
/** A deck that can be picked: one of the drafted decks, or your own (saved or pasted: checked when you sit down). */
const pickable = (key: string) => key === IMPORT || key.startsWith(SAVED) || playableDeck(key);
/** The first deck on the list, for when the one chosen is gone. */
const firstDeck = () => Object.keys(DECKS).find(playableDeck) ?? IMPORT;
/** Which cube a deck in the picker is from (pasted lists by their cards). */
function deckCube(key: string): CubeId {
  if (key.startsWith(SAVED)) return cubeOf(savedDeckFor(key)?.cube);
  return key === IMPORT ? cubeOfCards(readImport(savedImport().text).main) : 'hobbit';
}

function Setup() {
  const [deck, setDeck] = useState<DeckKey>(() => (store.get(DECK_KEY) && (DECKS[store.get(DECK_KEY)!] || store.get(DECK_KEY) === IMPORT || store.get(DECK_KEY)!.startsWith(SAVED)) ? store.get(DECK_KEY)! : 'd1-tim'));
  const [me, setMe] = useState(() => store.get(ME_KEY) ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [games, setGames] = useState<LobbyGame[] | null>(null);
  const [past, setPast] = useState<LobbyGame[]>([]);
  const [morePast, setMorePast] = useState(false);
  const [joining, setJoining] = useState<string | null>(null);
  const [joinDeck, setJoinDeck] = useState<DeckKey>(deck);
  const [joinMe, setJoinMe] = useState(me);
  /** Who you'll play: null = another person (an open seat), else a bot with this deck. */
  const [botDeck, setBotDeck] = useState<DeckKey | null>(() => (store.get(BOT_DECK_KEY) === 'none' ? null : store.get(BOT_DECK_KEY) && (DECKS[store.get(BOT_DECK_KEY)!] || store.get(BOT_DECK_KEY)!.startsWith(SAVED)) ? store.get(BOT_DECK_KEY)! : null));
  /** Watch two bots play instead (`deck` is then the first bot's deck, `botDeck` the second's). */
  const [botsOnly, setBotsOnly] = useState(() => store.get(OPP_MODE_KEY) === 'bots');
  const botCube = botDeck ? deckCube(botDeck) : 'hobbit';
  const [, setPolicyPicked] = useState(0);
  const botPolicy = BOT_CHOICES.find((b) => b.id === store.get(botPolicyKey(botCube)))?.id ?? defaultPolicyFor(botCube);
  const pickPolicy = (id: string) => { store.set(botPolicyKey(botCube), id); setPolicyPicked((n) => n + 1); };
  const botSpec = (k: DeckKey) => {
    if (playableDeck(k)) return { deckKey: k, deckRevision: deckRevision(DECKS[k]), policy: botPolicy };
    const { deck: cards, deckName } = seatFor(k, 'bot');
    return { deck: cards, deckName, policy: botPolicy };
  };

  const [, setCatalogVersion] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogNote, setCatalogNote] = useState('Loading decks…');
  useEffect(() => {
    let live = true, pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const res = await fetch('/api/catalog', { cache: 'no-store' });
        if (!res.ok) throw new Error('Deck list unavailable');
        const data = await res.json() as CatalogResponse;
        const decks = parseDeckCatalog(data);
        if (!live) return;
        setDeckCatalog(decks);
        setCatalogVersion(v => v + 1);
        setDeck(k => pickable(k) ? k : firstDeck());
        setJoinDeck(k => pickable(k) ? k : firstDeck());
        setBotDeck(k => k === null || k !== IMPORT && pickable(k) ? k : firstDeck());
        setCatalogNote(data.stale ? 'Showing saved decks; the latest deck list is temporarily unavailable.' : '');
      } catch {
        if (live) setCatalogNote('Showing saved decks; the latest deck list is temporarily unavailable.');
      } finally {
        pending = false;
        if (live) setCatalogLoading(false);
      }
    };
    void load();
    const timer = setInterval(load, 60_000);
    addEventListener('focus', load);
    return () => { live = false; clearInterval(timer); removeEventListener('focus', load); };
  }, []);

  useEffect(() => {
    let live = true;
    const load = () => fetchLobby().then((l) => { if (live) { setGames(l.games); setPast(l.past); setMorePast(l.morePast); } }).catch(() => { if (live) setGames((x) => x ?? []); });
    load();
    const t = setInterval(load, 4000);
    return () => { live = false; clearInterval(t); };
  }, []);

  const enter = (id: string, token: string, name: string, k: DeckKey) => {
    rememberOnline({ id, token, created: new Date().toISOString() });
    rememberPlayer(name);
    store.set(ME_KEY, name);
    store.set(DECK_KEY, k);
    location.hash = `g=${id}&s=${token}`;
  };
  const create = async () => {
    if (!me.trim()) { setErr('Choose who you are first.'); return; }
    setBusy(true);
    setErr(null);
    try {
      if (!okDeck(seatFor(deck, me.trim()))) return;
      const { id, seat } = await createOnlineGame({ ...seatFor(deck, me.trim()), ...(botDeck ? { bot: botSpec(botDeck) } : {}) });
      store.set(BOT_DECK_KEY, botDeck ?? 'none');
      enter(id, seat, me.trim(), deck);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const createBots = async () => {
    const second = botDeck ?? deck;
    setBusy(true);
    setErr(null);
    try {
      const { id, watch } = await createBotGame([botSpec(deck), botSpec(second)]);
      store.set(DECK_KEY, deck);
      store.set(BOT_DECK_KEY, second);
      rememberWatch(id, watch);
      location.hash = `g=${id}&w=${watch}`;
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const setOpponent = (v: string) => {
    store.set(OPP_MODE_KEY, v);
    setBotsOnly(v === 'bots');
    setBotDeck(v === 'human' ? null : (botDeck ?? (deck === IMPORT ? firstDeck() : deck)));
  };
  /** Join as a player who already sat down (on another device, or after leaving). */
  const joinAs = async (g: LobbyGame, seat: PlayerId) => {
    setBusy(true);
    setErr(null);
    try {
      await rejoin(g, seat);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const cancelRoom = async (id: string) => {
    setBusy(true);
    setErr(null);
    try {
      await cancelWaitingGame(id);
      setGames(old => old?.filter(game => game.id !== id) ?? []);
      if (joining === id) setJoining(null);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const join = async (id: string) => {
    if (!joinMe.trim()) { setErr('Choose who you are first.'); return; }
    setBusy(true);
    setErr(null);
    try {
      const seat0 = seatFor(joinDeck, joinMe.trim());
      if (!okDeck(seat0)) return;
      const { seat } = await joinOnlineGame(id, seat0);
      enter(id, seat, joinMe.trim(), joinDeck);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div class="setup lobby-setup">
      <SiteNav here="play" />
      <h1>Lobby</h1>

      <div class="setup-side new-game">
        <h2>New game</h2>
        <div class="lobby-play-form">
          <label class="setup-field"><span>{botsOnly ? 'Bot 1 deck' : 'Deck'}</span><DeckSelect value={deck} onChange={setDeck} /></label>
          {deck === IMPORT && <ImportBox />}
          {!botsOnly && <label class="setup-field"><span>Player</span><PlayerSelect value={me} onChange={setMe} /></label>}
          <label class="setup-field"><span>Opponent</span>
            <select value={botsOnly && botDeck ? 'bots' : botDeck ? 'bot' : 'human'} onChange={(e) => setOpponent((e.target as HTMLSelectElement).value)}>
              <option value="human">Another player</option>
              <option value="bot">Computer</option>
              <option value="bots">Computer vs computer (watch)</option>
            </select>
          </label>
          {botDeck && <label class="setup-field"><span>{botsOnly ? 'Bot 2 deck' : 'Bot deck'}</span><DeckSelect value={botDeck} onChange={setBotDeck} allowImport={false} /></label>}
          {botDeck && BOT_CHOICES.length > 1 && (
            <label class="setup-field"><span>Bot</span>
              <select value={botPolicy} onChange={(e) => pickPolicy((e.target as HTMLSelectElement).value)}>
                {BOT_CHOICES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          )}
          <button class="primary big" disabled={busy || catalogLoading || !pickable(deck) || !!botDeck && !pickable(botDeck)} onClick={botsOnly && botDeck ? createBots : create}>{busy && !joining ? 'Creating…' : botsOnly && botDeck ? 'Watch' : 'Create'}</button>
        </div>
      </div>
      {catalogNote && <p class="muted">{catalogNote}</p>}
      {err && <p class="warn">{err}</p>}

      <div class="setup-side lobby">
        <h2>Open games</h2>
        {games === null && <p class="muted">Loading…</p>}
        {games?.length === 0 && <p class="muted">No games yet. Create one above.</p>}
        {games?.map((g) => {
          const here = (g.online ?? [false, false]).filter(Boolean).length;
          const open = g.players.findIndex((p) => !p);
          return (
            <div class="lobby-row" key={g.id}>
              <div class="lobby-main">
                <span class={`seats s${here}`} title={`${here} of 2 players in the game right now`}>{here}/2</span>
                <span class="lobby-players">
                  {g.players.map((p, i) => (
                    <span key={i} class={p ? 'who' : 'who open'}>
                      {p ? <><span class={`dot ${g.online?.[i] ? 'on' : ''}`} title={g.online?.[i] ? 'In the game' : 'Not connected'} /><b>{p.name}</b>{p.deckName && <span class="muted small"> · {deckDisplayName(p.deckName)}</span>}</> : 'open seat'}
                    </span>
                  ))}
                </span>
                <span class="muted small">{new Date(g.created).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                <span class="lobby-acts">
                  {/* Always offered: "who's here" can be stale (a server restart drops connections silently); the room refuses if someone is really in it. */}
                  {<button class="tiny" disabled={busy} title="Remove this game from the lobby" onClick={() => (g.status === 'open' || confirm('Close this game? It ends here and leaves the lobby.')) && cancelRoom(g.id)}>{g.status === 'open' ? 'Cancel lobby' : 'Close game'}</button>}
                  {g.players.map((p, i) => p && !g.online?.[i] && g.bot !== i && !g.bots && <button key={i} class="tiny" disabled={busy} onClick={() => joinAs(g, i as PlayerId)}>Join as {p.name}</button>)}
                  {g.status !== 'open' && <button class="tiny" onClick={() => watchGame(g.id)}>Watch</button>}
                  {open >= 0 && <button class="tiny primary" onClick={() => { setJoining(joining === g.id ? null : g.id); setJoinDeck(deck); setJoinMe(me); }}>{joining === g.id ? 'Cancel' : 'Join'}</button>}
                </span>
              </div>
              {joining === g.id && (
                <div class="join-form">
                  <label class="setup-field"><span>Your deck</span><DeckSelect value={joinDeck} onChange={setJoinDeck} /></label>
                  {joinDeck === IMPORT && <ImportBox />}
                  <label class="setup-field"><span>You are</span><PlayerSelect value={joinMe} onChange={setJoinMe} /></label>
                  <button class="primary" disabled={busy || catalogLoading || !pickable(joinDeck)} onClick={() => join(g.id)}>{busy ? 'Joining…' : 'Join game'}</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {past.length > 0 && (
        <div class="setup-side lobby past">
          <h2>Past games</h2>
          {past.map((g) => <PastRow key={g.id} g={g} busy={busy} onJoin={joinAs} />)}
          {morePast && <p class="past-more"><a class="button-link" href="#past">More</a></p>}
        </div>
      )}
    </div>
  );
}

/** Sit back down in a game as a player who's already in it. */
async function rejoin(g: LobbyGame, seat: PlayerId): Promise<void> {
  const { seat: token } = await joinAsSeat(g.id, seat);
  rememberOnline({ id: g.id, token, created: new Date().toISOString() });
  location.hash = `g=${g.id}&s=${token}`;
}

/** A finished game: who won, with what, and the way back to its final board. */
function PastRow({ g, busy, onJoin }: { g: LobbyGame; busy: boolean; onJoin: (g: LobbyGame, seat: PlayerId) => void }) {
  const r = g.result;
  const names = g.players.map((p, i) => p?.name ?? `Player ${i + 1}`);
  return (
    <div class="lobby-row past-row">
      <span class="who">{r?.winner === null || r?.winner === undefined ? <b>Draw</b> : <><b>{names[r.winner]}</b> beat {names[1 - r.winner]}</>}</span>
      <span class="muted small past-when">{new Date(r?.ended ?? g.created).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
      <span class="muted small past-info">
        {g.players.map((p) => p?.deckName ? deckDisplayName(p.deckName) : '').filter(Boolean).join(' vs ')}
        {r && <span class="past-life" title="Final life">Final life: {names[0]} {lifeText(r.life[0])}, {names[1]} {lifeText(r.life[1])}</span>}
      </span>
      {/* Back into the finished game (the final board and log), from either side. */}
      <span class="lobby-acts">
        {g.players.map((p, i) => p && !g.online?.[i] && g.bot !== i && !g.bots && <button key={i} class="tiny" disabled={busy} onClick={() => onJoin(g, i as PlayerId)}>Join as {p.name}</button>)}
        <button class="tiny" onClick={() => watchGame(g.id)}>Watch</button>
      </span>
    </div>
  );
}

/** Every finished game, a page at a time (#past, #past=2, ...). */
function PastGames({ page }: { page: number }) {
  const [list, setList] = useState<Awaited<ReturnType<typeof fetchPast>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetchPast(page).then((l) => { if (live) { setList(l); setErr(null); } }).catch((e) => { if (live) setErr((e as Error).message); });
    return () => { live = false; };
  }, [page]);
  const join = async (g: LobbyGame, seat: PlayerId) => {
    setBusy(true);
    try { await rejoin(g, seat); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div class="site-page">
      <SiteNav here="play" />
      <h1>Past games</h1>
      {err && <p class="warn">{err}</p>}
      {!list && !err && <p class="muted">Loading…</p>}
      {list?.games.length === 0 && <p class="muted">No games yet.</p>}
      {list?.games.map((g) => <PastRow key={g.id} g={g} busy={busy} onJoin={join} />)}
      {list && <Pager hash="past" page={list.page} pages={list.pages} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

interface UIState {
  build: Build | null;
  /** The card picked up to look at / play, shown at the staging spot beside the stack. */
  menu: { id: ObjId; x: number; y: number; from?: { left: number; top: number; width: number; height: number } } | null;
  stackMenu: { id: number; x: number; y: number } | null;
  attackers: ObjId[];
  /** Attackers sent at a planeswalker (attacker -> planeswalker); the rest attack the player. */
  attackAt: Record<ObjId, ObjId>;
  /** The attacker picked last: clicking an opponent's planeswalker sends it there. */
  lastAttacker: ObjId | null;
  blocks: { blocker: ObjId; attacker: ObjId }[];
  blocker: ObjId | null;
  picked: unknown[]; // selections for a question
  zoneView: { player: PlayerId; zone: 'graveyard' | 'exile' } | null;
}
const EMPTY_UI: UIState = { build: null, menu: null, stackMenu: null, attackers: [], attackAt: {}, lastAttacker: null, blocks: [], blocker: null, picked: [], zoneView: null };

/** The attack to declare from the attackers picked so far (and where each goes). */
function attackAction(ui: UIState): Action {
  const at = Object.fromEntries(Object.entries(ui.attackAt).filter(([a]) => ui.attackers.includes(Number(a))));
  return { type: 'attack', attackers: ui.attackers, ...(Object.keys(at).length ? { at } : {}) };
}

function Game({ ctl, s, onQuit }: { ctl: Controller; s: GameState; onQuit: () => void }) {
  const [ui, setUi] = useState<UIState>(EMPTY_UI);
  const [error, setError] = useState<string | null>(null);
  // Each player's phase stops (kept on this device).
  const [allStops, setAllStops] = useState<[PhaseStops, PhaseStops]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('hobbit-stops-v3') ?? 'null');
      if (Array.isArray(v) && v.length === 2) return v as [PhaseStops, PhaseStops];
    } catch { /* storage unavailable */ }
    return [DEFAULT_STOPS, DEFAULT_STOPS];
  });
  const toggleStop = (p: PlayerId, side: 'mine' | 'theirs', step: Step) => {
    const cur = allStops[p][side];
    const next = [...allStops] as [PhaseStops, PhaseStops];
    next[p] = { ...allStops[p], [side]: cur.includes(step) ? cur.filter((x) => x !== step) : [...cur, step] };
    setAllStops(next);
    try { localStorage.setItem('hobbit-stops-v3', JSON.stringify(next)); } catch { /* storage unavailable */ }
  };
  const [lock, setLock] = useState<'auto' | PlayerId>('auto');
  const [peek, setPeek] = useState(false);
  const [skipTurn, setSkipTurn] = useState<number | null>(null);
  const [skipBy, setSkipBy] = useState<PlayerId | null>(null); // who asked to skip to their next turn
  const [seenRev, setSeenRev] = useState(ctl.rev);
  const [paused, setPaused] = useState(false);
  // What's under the pointer: only the preview follows it, not the whole table.
  const hover = useHover();
  const hoverObj = useHover<ObjId>();
  // A triggered ability with no legal target never goes on the stack (it just does nothing): say so.
  const [notice, setNotice] = useState<string | null>(null);
  /** The stack item under the pointer: what it targets is marked on the table. */
  const [stackHover, setStackHover] = useState<number | null>(null);
  /** The permanent under the pointer: an attacker marks what it's attacking, a blocker what it's blocking. */
  const [, setCombatHover] = useState<ObjId | null>(null); // pointing at one of them does redraw the table (see `aimed`)
  /** Bot moves (action indexes) reported as mistakes in this session. */
  const [reported, setReported] = useState<Set<number>>(() => new Set());
  // A notice (e.g. "reported") goes away by itself after a few seconds.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);
  /** The end-of-game window was closed to look at the table. */
  const [resultClosed, setResultClosed] = useState(false);
  /** "Turn 7 · Eric", shown across the table for a moment when a turn starts. */
  const [banner, setBanner] = useState<{ turn: number; text: string } | null>(null);
  /** A spell/ability you tried to play without enough mana: tap lands and it goes ahead once paid. */
  const [paying, setPaying] = useState<Build | null>(null);
  /** Floating mana the player has put toward the cost, by clicking the symbols by their name. */
  const [committed, setCommitted] = useState<Record<ManaType, number>>(NO_MANA);
  /** Lands tapped while paying, so Cancel can untap them. */
  const payTaps = useRef<ObjId[]>([]);
  /** What each land tapped while paying put toward the cost (untapping it takes that back). */
  const payGave = useRef(new Map<ObjId, Partial<Record<ManaType, number>>>());
  const startPaying = (b: Build | null) => { payTaps.current = []; payGave.current.clear(); setCommitted(NO_MANA); setPaying(b); };
  const cancelPay = () => {
    for (const id of [...payTaps.current].reverse()) ctl.freeUntap(viewer, id);
    startPaying(null);
  };
  const [showManual, setShowManual] = useState(() => { try { return localStorage.getItem('hobbit-manual') === 'on'; } catch { return false; } });
  const toggleManual = () => {
    const next = !showManual;
    setShowManual(next);
    try { localStorage.setItem('hobbit-manual', next ? 'on' : 'off'); } catch { /* storage unavailable */ }
  };
  const [panelOpen, setPanelOpen] = useState(() => { try { return localStorage.getItem('hobbit-panel') !== 'closed'; } catch { return true; } });
  const cancelRequestedBy = ctl.kind === 'online' ? (ctl as OnlineController).cancelBy : null;
  useEffect(() => {
    if (cancelRequestedBy !== null && cancelRequestedBy !== ctl.seat) setPanelOpen(true);
  }, [cancelRequestedBy, ctl.seat]);
  const togglePanel = () => {
    const next = !panelOpen;
    setPanelOpen(next);
    try { localStorage.setItem('hobbit-panel', next ? 'open' : 'closed'); } catch { /* storage unavailable */ }
  };
  const isOnline = ctl.kind === 'online';
  /** Only watching: look and leave (and run a game between bots, for its director). */
  const watching = ctl.watching ?? null;
  const decider = s.pending && 'player' in s.pending ? s.pending.player : s.active;
  // On a shared screen the view follows whoever decides, but not a player who is about to auto-pass:
  // otherwise the table flips back and forth for a moment on every pass.
  const lastViewer = useRef<PlayerId>(decider);
  const passingThrough = s.pending?.kind === 'priority' && !paused && shouldAutoPass(s, decider, allStops[decider], decider === skipBy ? skipTurn : null);
  const viewer: PlayerId = ctl.seat ?? (lock === 'auto' ? (passingThrough ? lastViewer.current : decider) : lock);
  lastViewer.current = viewer;
  const opp: PlayerId = viewer === 0 ? 1 : 0;
  const canAct = (p: PlayerId) => !watching && (ctl.seat === null || ctl.seat === p);
  /** Show a refused move's reason, except "not your decision": clicking out of turn just does nothing. */
  // Refusals that explain themselves (out of turn, a second land, a land outside your main phase) show
  // nothing: the card just doesn't go.
  const showError = (m: string) => { if (!/not your decision|already played a land|can only play lands|declare attackers first/.test(m)) setError(friendlyError(m)); };

  useEffect(() => {
    ctl.onError = (m) => { lastSent.current = null; showError(m); };
    if (ctl instanceof OnlineController) ctl.onReported = (at) => { setReported((r) => new Set(r).add(at)); setNotice('Thanks: reported. Flagged moves are used to train the bot.'); };
    return () => { ctl.onError = undefined; if (ctl instanceof OnlineController) ctl.onReported = undefined; };
  }, [ctl]);
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 3500);
    return () => clearTimeout(t);
  }, [error]);
  // A new state clears half-made selections.
  useEffect(() => { setUi(EMPTY_UI); }, [s]);
  // Warm the image cache so cards don't pop in late.
  useEffect(() => {
    for (const d of allDefs()) if (d.image) new Image().src = d.image;
    new Image().src = 'https://backs.scryfall.io/normal/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
  }, []);
  // Keyboard: Space/Enter = the prompt's main button, Esc = cancel, Z = undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return; // leave browser shortcuts alone
      if (e.key === 'Escape') { setUi(EMPTY_UI); cancelRef.current(); return; }
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoRef.current();
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        if (e.repeat) { e.preventDefault(); return; } // holding Space sends the attackers; a second press confirms
        const open = document.querySelector('.staging, .card-view');
        const b = open ? open.querySelector<HTMLButtonElement>('button.primary:not(:disabled)') : document.querySelector<HTMLButtonElement>('.prompt button.primary:not(:disabled)');
        if (b) { e.preventDefault(); b.click(); }
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  // Auto-pass runs inside the game (this screen's controller, or the server online): after each move it
  // passes for everyone until someone reaches one of their stops, so the table jumps straight there.
  // This keeps it told each player's stops; "Skip to my turn" counts until that player's next turn.
  useEffect(() => {
    // After going back in time: pause auto-pass once, and drop "pass until next turn" (see clearSkips).
    if (ctl.rev !== seenRev) { setSeenRev(ctl.rev); setPaused(true); setSkipTurn(null); setSkipBy(null); }
    if (skipTurn !== null && s.turn > skipTurn) setSkipTurn(null);
  }, [s, ctl.rev]);
  for (const p of [0, 1] as PlayerId[]) if (canAct(p)) ctl.setAutoPass(p, { stops: allStops[p], skipTurn: p === skipBy ? skipTurn : null });

  // The same move sent twice before the game has moved on (a double-click on Attack or Pass) is sent
  // once: the second would be refused ("... can't attack") or, for Pass, skip a step.
  const lastSent = useRef<{ s: GameState; key: string } | null>(null);
  const act = (p: PlayerId, a: Action): boolean => {
    const key = `${p}:${JSON.stringify(a)}`;
    if (a.type !== 'override' && lastSent.current?.s === s && lastSent.current.key === key) return true;
    lastSent.current = { s, key };
    const err = ctl.act(p, a);
    if (err) {
      lastSent.current = null; // refused: trying again is allowed
      showError(err);
      return false;
    }
    setPaused(false);
    return true;
  };
  const override = (o: Override) => act(viewer, { type: 'override', override: o });
  // Z: undo your own mana tap instantly; anything bigger needs the other player's OK.
  const quickUndo = () => {
    if (watching) return;
    const me = ctl.seat ?? decider;
    if (ctl.canFreeUndo(me)) { ctl.freeUndo(me); return; }
    if (ctl.seat === null && ctl.canFreeUndo(me === 0 ? 1 : 0)) { ctl.freeUndo(me === 0 ? 1 : 0); return; }
    setError('Only tapping for mana can be undone instantly. Use "Undo last move" to ask.');
  };
  const cancelRef = useRef(() => {});
  cancelRef.current = () => { if (paying) cancelPay(); };
  const undoRef = useRef(quickUndo);
  undoRef.current = quickUndo;
  const rewind = (to: number, label: string) => {
    if (watching) return;
    if (isOnline && !confirm(`Ask ${s.players[opp].name} to go back to before:\n\n${label}`)) return;
    ctl.propose(to, label);
  };

  if (import.meta.env.DEV) (window as unknown as { __game: unknown }).__game = { ctl, flyCard };

  // When a spell leaves the stack, fly its card to wherever it went (battlefield, graveyard, exile, hand).
  const prevState = useRef(s);
  const staged = useRef<{ id: ObjId; def: string; rect: DOMRect } | null>(null);
  // Where every card and pile was drawn after the last render, so moves can fly from there.
  const cardRects = useRef(new Map<number, Geom>());
  const pileRects = useRef(new Map<string, Geom>());
  const stackRects = useRef(new Map<number, Geom>());
  const hidRects = useRef(new Map<number, Geom>()); // face-down cards in an opponent's hand
  useLayoutEffect(() => {
    const prev = prevState.current;
    prevState.current = s;
    if (prev === s) return;
    // A new turn: announce it, untap the active player's cards one after another, then draw.
    let drawDelay = 0;
    if (prev.turn !== s.turn) {
      setBanner({ turn: s.turn, text: `Turn ${Math.ceil(s.turn / 2)} · ${s.players[s.active].name}` });
      setTimeout(() => setBanner((b) => (b?.turn === s.turn ? null : b)), 1700);
      let i = 0;
      for (const id of s.battlefield) {
        if (!prev.objects[id]?.tapped || s.objects[id].tapped) continue;
        const card = document.querySelector<HTMLElement>(`[data-id="${id}"]`);
        if (!card) continue;
        card.style.transition = `transform .45s cubic-bezier(.3,.7,.3,1) ${250 + i * 70}ms`;
        setTimeout(() => { card.style.transition = ''; }, 1200 + i * 70);
        i++;
      }
      drawDelay = 450 + (i ? 450 + i * 70 : 0);
    }
    // The card shown at the staging spot was played: the pop-up closes and the card flies from where it
    // actually sat (hand, graveyard...) onto the stack (or battlefield, for a land).
    const st = staged.current;
    const playedFromStaging = st && !s.objects[st.id] ? st.id : null;
    if (st && !s.objects[st.id]) {
      staged.current = null;
      const onStack = [...s.stack].reverse().find((x) => x.kind === 'spell' && x.def === st.def && !prev.stack.some((y) => y.id === x.id));
      const newPerm = Object.keys(s.objects).map(Number).find((k) => !prev.objects[k] && s.objects[k].def === st.def && s.objects[k].zone === 'battlefield');
      const sel = onStack ? `.stack-card[data-stack-id="${onStack.id}"]` : newPerm !== undefined ? `[data-id="${newPerm}"]` : null;
      const el = sel ? document.querySelector<HTMLElement>(sel) : null;
      const from = cardRects.current.get(st.id);
      if (el && from) flyCard(getDef(st.def).image, from, el, true);
    }
    // Mulligans are a whole-hand exchange, even if the library size is unchanged or the same cards
    // are redrawn. Online library identities are hidden, so don't infer these flights by card name.
    const redealt = new Set<PlayerId>();
    for (const p of [0, 1] as PlayerId[]) {
      if (s.players[p].mulligans <= prev.players[p].mulligans) continue;
      redealt.add(p);
      const library = document.querySelector<HTMLElement>(`[data-pile="${p}-library"]`);
      const fromLibrary = pileRects.current.get(`${p}-library`);
      if (!library || !fromLibrary) continue;
      const oldHand = prev.players[p].hand;
      oldHand.forEach((id, i) => {
        const face = cardRects.current.get(id);
        const from = face ?? hidRects.current.get(id);
        if (from) flyCard(face ? getDef(prev.objects[id].def).image : CARD_BACK, from, library, false, 60 * i, true);
      });
      const dealAfter = 660 + 60 * Math.max(0, oldHand.length - 1);
      s.players[p].hand.forEach((id, i) => {
        const face = document.querySelector<HTMLElement>(`[data-id="${id}"]`);
        const back = document.querySelector<HTMLElement>(`[data-hid="${id}"]`);
        const target = face ?? back ?? document.querySelector<HTMLElement>(`[data-pile="${p}-hand"]`);
        if (target) flyCard(face ? getDef(s.objects[id].def).image : CARD_BACK, fromLibrary, target, !!(face || back), dealAfter + 110 * i);
      });
    }
    // Any other card that changed zones (destroyed, bounced, exiled, drawn, played as a land...):
    // pair each card that disappeared with the new card of the same name, and fly it across.
    const gone = Object.keys(prev.objects).map(Number).filter((k) => !s.objects[k] && prev.objects[k].zone !== 'stack' && k !== playedFromStaging);
    const used = new Set<number>();
    // Several cards drawn at once are dealt one after another.
    let dealt = 0;
    let returned = 0;
    for (const k of Object.keys(s.objects).map(Number)) {
      if (prev.objects[k]) continue;
      const now = s.objects[k];
      if (now.zone === 'stack') continue;
      if (redealt.has(now.owner) && (now.zone === 'hand' || now.zone === 'library')) continue;
      const g = gone.find((x) => !used.has(x) && prev.objects[x].def === now.def && prev.objects[x].owner === now.owner);
      // A drawn card whose library copy was hidden from us (online): it came off the top of the library.
      const drawn = g === undefined && now.zone === 'hand' && s.players[now.owner].library.length < prev.players[now.owner].library.length;
      if (g === undefined && !drawn) continue;
      if (g !== undefined) used.add(g);
      const from = g !== undefined
        ? cardRects.current.get(g) ?? hidRects.current.get(g) ?? pileRects.current.get(`${prev.objects[g].owner}-${prev.objects[g].zone}`)
        : pileRects.current.get(`${now.owner}-library`);
      const fromLibrary = drawn || (g !== undefined && prev.objects[g].zone === 'library');
      const back = document.querySelector<HTMLElement>(`[data-hid="${k}"]`); // lands face down in an opponent's hand
      const el = document.querySelector<HTMLElement>(`[data-id="${k}"]`) ?? back ?? document.querySelector<HTMLElement>(`[data-pile="${now.owner}-${now.zone}"]`);
      if (!from || !el) continue;
      // A card you could see in your hand going back into the library (a mulligan, cards to the bottom)
      // flies there face up, so you see which ones went.
      const shownBefore = g !== undefined && prev.objects[g].zone === 'hand' && cardRects.current.has(g);
      const hidden = (now.zone === 'library' && !shownBefore) || (now.zone === 'hand' && !document.querySelector(`[data-id="${k}"]`));
      const delay = fromLibrary && now.zone === 'hand' ? drawDelay + 110 * dealt++
        : now.zone === 'library' && shownBefore ? 60 * returned++ : 0;
      flyCard(hidden || back ? CARD_BACK : getDef(now.def).image, from, el, !!document.querySelector(`[data-id="${k}"]`) || !!back, delay, now.zone === 'library' && (shownBefore || hidRects.current.has(g!)));
    }
    for (const it of prev.stack) {
      if (it.kind !== 'spell' || s.stack.some((x) => x.id === it.id)) continue;
      const from = stackRects.current.get(it.id);
      const dest = destinationOf(prev, s, it);
      const el = dest ? document.querySelector<HTMLElement>(dest.selector) : null;
      if (from && el) flyCard(getDef(it.def).image, from, el, dest!.hide);
    }
  }, [s]);
  const measure = () => {
    cardRects.current.clear();
    document.querySelectorAll<HTMLElement>('.tablewrap [data-id]').forEach((el) => cardRects.current.set(Number(el.dataset.id), geomOf(el)));
    pileRects.current.clear();
    document.querySelectorAll<HTMLElement>('[data-pile]').forEach((el) => pileRects.current.set(el.dataset.pile!, geomOf(cardIn(el))));
    hidRects.current.clear();
    document.querySelectorAll<HTMLElement>('.tablewrap [data-hid]').forEach((el) => hidRects.current.set(Number(el.dataset.hid), geomOf(el)));
  };
  useLayoutEffect(measure);
  // Measure again once a tap / step-forward finishes, so a card that moves next flies from where it rests.
  useEffect(() => {
    const again = (e: Event) => { if ((e.target as Element).closest?.('.tablewrap')) measureRef.current(); };
    addEventListener('transitionend', again);
    addEventListener('animationend', again);
    return () => { removeEventListener('transitionend', again); removeEventListener('animationend', again); };
  }, []);
  const measureRef = useRef(measure);
  measureRef.current = measure;
  // A brand-new game: deal both opening hands from the libraries, one card at a time (before the
  // first paint, so the hands never show before they're dealt).
  useLayoutEffect(() => {
    const fresh = s.turn === 1 && s.players.every((pl) => pl.mulligans === 0) && pend?.kind === 'question' && pend.question.kind === 'yesno' && pend.question.mulligan === 0;
    if (!fresh) return;
    let n = 0;
    for (const p of [viewer, opp]) {
      const from = pileRects.current.get(`${p}-library`);
      if (!from) continue;
      for (const id of s.players[p].hand) {
        const card = document.querySelector<HTMLElement>(`[data-id="${id}"]`);
        const back = document.querySelector<HTMLElement>(`[data-hid="${id}"]`);
        const el = card ?? back ?? document.querySelector<HTMLElement>(`[data-pile="${p}-hand"]`);
        if (el) flyCard(card ? getDef(s.objects[id].def).image : CARD_BACK, from, el, !!(card || back), 250 + 110 * n++);
      }
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // ----- building multi-step actions -----
  const build = ui.build;
  const candidates = useMemo(() => (build ? buildCandidates(s, viewer, build) : []), [build, s, viewer]);
  const candKeys = new Set(candidates.map(key));

  /**
   * Play a finished build. Anything with a mana cost goes to the pay step first: tap lands, then click
   * the mana by your name to put it toward the cost, then Confirm.
   */
  const submit = (b: Build) => {
    setUi({ ...ui, build: null, menu: null });
    const a = finishBuild(b);
    const cost = a.type === 'playLand' ? null : manaCostOf(s, viewer, a);
    // A mana ability with a cost (e.g. Prophetic Prism) used mid-payment just pays from the pool.
    const manaAbility = a.type === 'activate' && !!activatedOf(s, s.objects[a.source])[a.ability]?.ab.mana;
    if (cost && totalCost(cost) > 0 && !(paying && manaAbility)) {
      // Check everything but the mana now, so a bad play is refused before any paying.
      try {
        const err = apply({ ...s, autoPay: true, players: s.players.map((pl, i) => (i === viewer ? { ...pl, manaPool: { W: 99, U: 99, B: 99, R: 99, G: 99, C: 99 } } : pl)) as GameState['players'] }, viewer, a).error;
        if (err) { showError(err); return; }
      } catch { /* our copy lacks hidden cards online: the server decides */ }
      startPaying(b);
      return;
    }
    const err = ctl.act(viewer, a);
    if (err) { showError(err); return; }
    if (paying && a.type === 'activate') {
      payTaps.current.push(a.source);
      // Mana tapped while paying goes straight toward the cost (as much of it as the cost still needs).
      const mab = activatedOf(s, s.objects[a.source])[a.ability]?.ab;
      const m = mab?.mana;
      const only = mab && m ? manaColorsOf(s, mab, s.objects[a.source]) : [];
      const k = a.color ?? (only.length === 1 ? only[0] : undefined);
      // Fixed mana ({U}{B}, {C}{C}...) and a second chosen color (Great Hall) go toward the cost too.
      const extraMana: [ManaType, number][] = m?.fixed ? (Object.entries(m.fixed) as [ManaType, number][]) : a.type === 'activate' && a.color2 ? [[a.color2, 1]] : a.type === 'activate' && a.colors?.length ? a.colors.map((k): [ManaType, number] => [k, 1]) : [];
      // Remember what this tap put toward the cost, so untapping the land takes exactly that back.
      const record = (prev: Record<ManaType, number>, next: Record<ManaType, number>) => {
        const gave: Partial<Record<ManaType, number>> = {};
        for (const kk of Object.keys(next) as ManaType[]) if (next[kk] > prev[kk]) gave[kk] = next[kk] - prev[kk];
        payGave.current.set(a.source, gave);
        return next;
      };
      if (extraMana.length && payCost) {
        setCommitted((prev) => {
          const next = { ...prev };
          for (const [kk, n] of extraMana) for (let i = 0; i < n; i++) { if (canCommitMana(payCost, next, kk)) next[kk]++; }
          if (!m?.fixed && k) { if (canCommitMana(payCost, next, k)) next[k]++; }
          return record(prev, next);
        });
      } else if (m && k && payCost) {
        setCommitted((prev) => {
          const next = { ...prev };
          for (let i = 0; i < manaAmount(s, mab!, s.objects[a.source]); i++) {
            if (canCommitMana(payCost, next, k)) next[k]++;
          }
          return record(prev, next);
        });
      }
    }
    setPaused(false);
  };
  // Online, share attackers and blocks as they're picked, so the other player sees them move.
  const draftKey = s.pending?.kind === 'attackers' || s.pending?.kind === 'blockers' ? `${s.pending.kind}:${s.pending.player}:${JSON.stringify(ui.attackers)}:${JSON.stringify(ui.blocks)}` : '';
  useEffect(() => {
    const d = s.pending;
    if (!draftKey || ctl.kind !== 'online' || !d || (d.kind !== 'attackers' && d.kind !== 'blockers') || !canAct(d.player)) return;
    ctl.sendDraft(d.kind === 'attackers' ? { attackers: ui.attackers, blocks: [] } : { attackers: [], blocks: ui.blocks });
  }, [draftKey]);
  // While paying: once the tapped mana covers it, a confirm button appears (nothing plays by itself).
  useEffect(() => {
    if (!paying) return;
    const a = finishBuild(paying);
    const src = a.type === 'activate' ? a.source : (a as { card: ObjId }).card;
    if (!s.objects[src] || s.pending?.kind !== 'priority' || s.pending.player !== viewer) startPaying(null);
  }, [s, paying]);
  const payCost = paying ? manaCostOf(s, viewer, finishBuild(paying)) : null;
  // Never count more mana toward the cost than is floating (e.g. after untapping a land). Worked out
  // fresh each time rather than trimmed, because online the tap's mana arrives a moment after the click.
  const used = { ...committed };
  // Nor mana this can't be paid with (Mishra's Workshop's, on anything but an artifact spell).
  const spendable = paying ? spendablePool(s, viewer, finishBuild(paying)) : s.players[viewer].manaPool;
  for (const k of Object.keys(used) as ManaType[]) used[k] = Math.min(used[k], spendable[k]);
  const payLeft = payCost ? leftToPay(payCost, used) : null;
  const payReady = !!payLeft && totalCost(payLeft) === 0;
  const freePool = (() => {
    const pool = { ...s.players[viewer].manaPool };
    if (paying) for (const k of Object.keys(pool) as ManaType[]) pool[k] -= used[k];
    return pool;
  })();
  const freeSpendable = Object.fromEntries(MANA_TYPES.map((k) => [k, spendable[k] - used[k]])) as Record<ManaType, number>;
  /** Click a mana symbol by your name: put one of it toward the cost (if the cost still needs it). */
  const commitMana = (k: ManaType) => {
    if (!paying || !payLeft || freePool[k] <= 0) return;
    if (freeSpendable[k] <= 0) { setError(`That {${k}} can't be spent on this.`); return; }
    if (!payCost || !canCommitMana(payCost, used, k)) { setError(`The cost doesn't need {${k}}.`); return; }
    setCommitted({ ...used, [k]: used[k] + 1 });
  };
  const confirmPay = () => {
    if (!paying || !payReady) return;
    const b = paying;
    const pay = { ...used };
    startPaying(null);
    const err = ctl.act(viewer, { ...finishBuild(b), pay } as Action);
    if (err) showError(err); else setPaused(false);
  };
  // Mana already floating that covers the rest of the cost is spent without clicking the symbols, when
  // there's no choice of colors to make (see poolPaysExactly); otherwise the player clicks them.
  const freeKey = MANA_TYPES.map((k) => freeSpendable[k]).join(',');
  const leftKey = payLeft ? costText(payLeft) : '';
  useEffect(() => {
    if (!paying || !payLeft || totalCost(payLeft) === 0) return;
    const auto = poolPaysExactly(payLeft, freeSpendable);
    if (!auto) return;
    setCommitted(Object.fromEntries(MANA_TYPES.map((k) => [k, used[k] + auto[k]])) as Record<ManaType, number>);
  }, [paying, freeKey, leftKey]);
  // Once the tapped mana covers the cost, cast it: no separate Confirm click.
  useEffect(() => { if (paying && payReady) confirmPay(); }, [paying, payReady]);
  // A trigger (or a redirect) that needs one target and has only one legal choice ("target opponent"): take it.
  useEffect(() => {
    const q = s.pending?.kind === 'question' && s.pending.player === viewer ? s.pending.question : null;
    if (q?.kind === 'targets' && q.options.length === 1 && q.min === 1 && q.max === 1 && canAct(viewer)) act(viewer, { type: 'answer', value: [0] });
  }, [s]);

  const advanceBuild = (b: Build) => {
    let next = b;
    const need = buildNeed(next);
    if (need === 'ready') {
      submit(next);
      return;
    }
    // Escape with exactly enough other cards: there's nothing to choose.
    if (need === 'escape' && !next.escapeExile?.length) {
      const others = buildCandidates(s, viewer, next).flatMap((t) => (t.kind === 'object' ? [t.id] : []));
      if (others.length === next.escape) return advanceBuild({ ...next, escapeExile: others });
    }
    if (need === 'targets' && skippableStep(s, viewer, next)) return advanceBuild({ ...next, step: next.step + 1 });
    // A single required target with only one legal choice ("target opponent"): take it.
    const lone = need === 'targets' ? loneTarget(s, viewer, next) : null;
    if (lone) return advanceBuild({ ...next, targets: next.targets.map((l, i) => (i === next.step ? [lone] : l)), step: next.step + 1 });
    setUi({ ...ui, build: next });
  };

  const clickTarget = (t: Target) => {
    if (!build) return false;
    const need = buildNeed(build);
    if (!candKeys.has(key(t))) return false;
    if (need === 'sacrifice' && t.kind === 'object') {
      const sac = build.sacrifice.includes(t.id) ? build.sacrifice.filter((x) => x !== t.id) : [...build.sacrifice, t.id];
      const crewSum = build.crew !== undefined ? sac.reduce((n, id) => n + crewPower(s, s.objects[id]), 0) : undefined;
      let next: Build = { ...build, sacrifice: sac, ...(crewSum !== undefined ? { crewSum } : {}) };
      // Squandered Resources: the land is chosen first; then only the mana it could make is offered
      // (none to pick when it makes one kind).
      if (build.colorsFromSacrifice && build.action.type === 'activate' && sac.length >= (build.sac?.count ?? 1)) {
        const ab = activatedOf(s, s.objects[build.sourceId])[build.action.ability]?.ab;
        const cs = ab ? manaColorsOf(s, ab, s.objects[build.sourceId], sac) : [];
        next = cs.length === 1 ? { ...next, colors: undefined, action: { ...next.action, color: cs[0] } as Build['action'] } : cs.length ? { ...next, colors: cs } : next;
      }
      advanceBuild(next);
      return true;
    }
    if (need === 'escape' && t.kind === 'object') {
      const cur = build.escapeExile ?? [];
      advanceBuild({ ...build, escapeExile: cur.includes(t.id) ? cur.filter((x) => x !== t.id) : [...cur, t.id] });
      return true;
    }
    if (need === 'targets') {
      const spec = build.specs[build.step];
      const cur = build.targets[build.step];
      const has = cur.some((x) => key(x) === key(t));
      const list = has ? cur.filter((x) => key(x) !== key(t)) : [...cur, t];
      const targets = build.targets.map((l, i) => (i === build.step ? list : l));
      const max = spec.max ?? 1;
      // Divided damage: each chosen target gets a 0 to set with its arrows; Done moves on.
      if (spec.divide) {
        const divide = { ...build.divide };
        if (has) delete divide[key(t)]; else if (list.length <= max) divide[key(t)] = 0;
        if (!has && list.length > max) { setError(`At most ${max} targets.`); return true; }
        setUi({ ...ui, build: { ...build, targets, divide } });
        return true;
      }
      if (list.length >= max) advanceBuild({ ...build, targets, step: build.step + 1 });
      else setUi({ ...ui, build: { ...build, targets } });
      return true;
    }
    return false;
  };

  // ----- clicks on cards -----
  const pend = s.pending;
  /** While choosing attackers: send the one picked last (after Select all, all of them) at a planeswalker, or at the player (null). */
  const sendAttackers = (at: ObjId | null) => {
    const who = ui.lastAttacker !== null && ui.attackers.includes(ui.lastAttacker) ? [ui.lastAttacker] : ui.attackers;
    const back = at !== null && who.every((a) => ui.attackAt[a] === at); // the same planeswalker again: back to the player
    const attackAt = { ...ui.attackAt };
    for (const a of who) if (at === null || back) delete attackAt[a]; else attackAt[a] = at;
    setUi({ ...ui, attackAt });
  };
  const clickCard = (id: ObjId, e: MouseEvent) => {
    if (watching) return;
    if (build && clickTarget({ kind: 'object', id })) return;
    if (build && id === build.sourceId && buildNeed(build) === 'escape') { setUi({ ...ui, build: null }); return; } // clicked again: put it back
    if (build) { notATarget(id); return; } // keep the spell or ability; only Cancel (or Esc) drops it
    if (pend?.kind === 'attackers' && pend.options.includes(id) && canAct(pend.player)) {
      const removing = ui.attackers.includes(id);
      const a = removing ? ui.attackers.filter((x) => x !== id) : [...ui.attackers, id];
      const attackAt = { ...ui.attackAt };
      if (removing) delete attackAt[id];
      setUi({ ...ui, attackers: a, attackAt, lastAttacker: removing ? (a.at(-1) ?? null) : id });
      return;
    }
    if (pend?.kind === 'attackers' && canAct(pend.player) && ui.attackers.length && isAttackablePlaneswalker(s, id)) { sendAttackers(id); return; }
    if (pend?.kind === 'blockers' && canAct(pend.player)) {
      const o = s.objects[id];
      if (pend.options.includes(id) && o.controller === pend.player) {
        setUi({ ...ui, blocker: ui.blocker === id ? null : id, blocks: ui.blocks.filter((b) => b.blocker !== id) });
        return;
      }
      if (ui.blocker !== null && s.combat?.attackers.includes(id)) {
        if (!canBlock(s, s.objects[ui.blocker], o)) { setError(`${getDef(s.objects[ui.blocker].def).name} can't block that`); return; }
        setUi({ ...ui, blocks: [...ui.blocks, { blocker: ui.blocker, attacker: id }], blocker: null });
        return;
      }
    }
    if (pend?.kind === 'question' && pend.question.kind === 'objects' && pend.question.options.includes(id)) {
      pickOne(id);
      return;
    }
    if (pend?.kind === 'question' && pend.question.kind === 'targets') {
      const i = pend.question.options.findIndex((t) => t.kind === 'object' && t.id === id);
      if (i >= 0) { pickOne(i); return; }
    }
    // Clicking a land you just tapped for mana untaps it (if nothing has used that mana yet).
    const clicked = s.objects[id];
    if (!build && clicked?.zone === 'battlefield' && clicked.tapped && clicked.controller === viewer && canAct(viewer) && getDef(clicked.def).types.includes('Land')) {
      if (!ctl.freeUntap(viewer, id)) {
        payTaps.current = payTaps.current.filter((x) => x !== id);
        const gave = payGave.current.get(id);
        payGave.current.delete(id);
        if (gave) setCommitted((prev) => {
          const next = { ...prev };
          for (const [kk, n] of Object.entries(gave) as [ManaType, number][]) next[kk] = Math.max(0, next[kk] - n);
          return next;
        });
      }
      return; // a land whose mana is already spent stays tapped (don't pop it up mid-payment)
    }
    const q = !build ? quickMana(s, viewer, id) : null;
    if (q?.build && canAct(viewer)) { advanceBuild(q.build); return; } // click a land to tap it for mana
    // A card in your hand with just one thing to do with it: the click does it (choose targets, then tap mana;
    // it's cast once the mana is there). With several (alternative costs, two faces, cycling, a Spirit Guide's
    // mana), the menu opens.
    if (clicked?.zone === 'hand' && clicked.owner === viewer && canAct(viewer) && !paying) {
      const can = menuFor(s, viewer, id).filter((m) => m.group !== 'manual' && menuItemOk(s, viewer, m));
      if (can.length === 1 && can[0].group === 'cast' && !can[0].amounts) { setUi({ ...ui, menu: null }); chooseMenu(can[0]); return; }
    }
    // A card that escapes from your graveyard: straight to choosing the cards to exile for it.
    if (clicked?.zone === 'graveyard' && clicked.owner === viewer && canAct(viewer) && !paying) {
      const can = menuFor(s, viewer, id).filter((m) => m.group !== 'manual' && menuItemOk(s, viewer, m));
      if (can.length === 1 && can[0].build?.escape && !can[0].amounts) { setUi({ ...ui, menu: null }); chooseMenu(can[0]); return; }
    }
    const r = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    setUi({ ...ui, build: null, menu: { id, x: e.clientX, y: e.clientY, from: r ? { left: r.left, top: r.top, width: r.width, height: r.height } : undefined } });
  };



  /** A click on something that isn't a legal choice while building a cast or activation: say why, keep going. */
  const notATarget = (id: ObjId | { player: PlayerId }) => {
    if (!build) return;
    const need = buildNeed(build);
    const what = need === 'sacrifice' ? build.sac!.prompt : need === 'escape' ? `Choose ${build.escape} other cards in your graveyard to exile` : need === 'targets' ? build.specs[build.step].prompt : null;
    const name = typeof id === 'number' ? nameOf(s, id) : s.players[id.player].name;
    if (what) setError(`${name} isn't a legal choice. ${what}.`);
  };

  const togglePick = (v: unknown) => {
    const picked = ui.picked.includes(v) ? ui.picked.filter((x) => x !== v) : [...ui.picked, v];
    setUi({ ...ui, picked });
  };
  /** A pick for the question being asked: when only one thing can be chosen, the click is the answer (no Confirm). */
  const pickOne = (v: unknown) => {
    const q = pend?.kind === 'question' ? pend.question : null;
    if (pend?.kind === 'question' && q && (q.kind === 'targets' || q.kind === 'objects') && q.max === 1 && canAct(pend.player)) {
      setUi({ ...ui, picked: [] });
      act(pend.player, { type: 'answer', value: [v] });
      return;
    }
    togglePick(v);
  };

  const clickPlayer = (p: PlayerId) => {
    if (watching) return;
    if (build) { if (!clickTarget({ kind: 'player', id: p })) notATarget({ player: p }); return; }
    if (pend?.kind === 'attackers') { if (playerTargets.has(p)) sendAttackers(null); return; }
    if (pend?.kind === 'question' && pend.question.kind === 'targets') {
      const i = pend.question.options.findIndex((t) => t.kind === 'player' && t.id === p);
      if (i >= 0) pickOne(i);
    }
  };

  const chooseMenu = (m: MenuItem) => {
    if (m.override) { setUi({ ...ui, menu: null }); override(m.override); return; }
    if (m.build) advanceBuild(m.build);
  };

  /** A card dragged out of your hand onto the table: play it (or, with several ways, show them). */
  const dragPlay = (id: ObjId, x: number, y: number) => {
    if (!canAct(viewer) || build) return;
    const casts = menuFor(s, viewer, id).filter((m) => m.group === 'cast' && menuItemOk(s, viewer, m));
    if (casts.length === 1 && !casts[0].amounts) { setUi({ ...ui, menu: null }); chooseMenu(casts[0]); return; }
    if (casts.length) { setUi({ ...ui, build: null, menu: { id, x, y } }); return; }
    // Nothing to do with it now: it just goes back to the hand.
  };

  // highlight sets
  const highlight = new Set<ObjId>();
  const selected = new Set<ObjId>();
  if (build) {
    candidates.forEach((t) => t.kind === 'object' && highlight.add(t.id));
    build.sacrifice.forEach((id) => selected.add(id));
    build.escapeExile?.forEach((id) => selected.add(id));
    build.targets.flat().forEach((t) => t.kind === 'object' && selected.add(t.id));
  } else if (pend?.kind === 'attackers' && canAct(pend.player)) {
    pend.options.forEach((id) => highlight.add(id));
    ui.attackers.forEach((id) => selected.add(id));
    if (ui.attackers.length) s.battlefield.filter((id) => isAttackablePlaneswalker(s, id)).forEach((id) => highlight.add(id));
  } else if (pend?.kind === 'blockers' && canAct(pend.player)) {
    pend.options.forEach((id) => highlight.add(id));
    if (ui.blocker !== null) { selected.add(ui.blocker); s.combat?.attackers.forEach((id) => highlight.add(id)); }
    ui.blocks.forEach((b) => selected.add(b.blocker));
  } else if (pend?.kind === 'question' && pend.question.kind === 'targets') {
    const q = pend.question;
    q.options.forEach((t, i) => { if (t.kind === 'object') (ui.picked.includes(i) ? selected : highlight).add(t.id); });
  } else if (pend?.kind === 'question' && pend.question.kind === 'objects') {
    pend.question.options.forEach((id) => (ui.picked.includes(id) ? selected : highlight).add(id));
  }
  // Attackers step forward as they're picked (yours as you click; the other player's as their picks
  // arrive online); they tap when the attack is confirmed. Blocks show the same way.
  const draft = pend && (pend.kind === 'attackers' || pend.kind === 'blockers') && !canAct(pend.player) && ctl.draft?.seat === pend.player ? ctl.draft : null;
  const picking = (k: 'attackers' | 'blockers') => pend?.kind === k && canAct(pend.player);
  const attacking = new Set([...(s.combat?.attackers ?? []), ...(picking('attackers') ? ui.attackers : []), ...(pend?.kind === 'attackers' && draft ? draft.attackers.filter((id) => pend.options.includes(id)) : [])]);
  // Which planeswalker each attacker goes after, shown on the attacker.
  const attackAt = new Map<ObjId, string>(Object.entries(pend?.kind === 'attackers' ? ui.attackAt : s.combat?.at ?? {})
    .filter(([a]) => attacking.has(Number(a)) && s.objects[Number(a)]?.zone === 'battlefield')
    .map(([a, pw]) => [Number(a), s.objects[pw] ? nameOf(s, pw) : 'a planeswalker']));
  const blockPairs = [...(s.combat?.blocks ?? []), ...(picking('blockers') ? ui.blocks : []), ...(pend?.kind === 'blockers' && draft ? draft.blocks.filter((b) => s.objects[b.blocker] && s.objects[b.attacker]) : [])];
  const blockingIds = new Set(blockPairs.map((b) => b.blocker));
  // Center each row of the field on the table itself (not just the space beside the piles), as far
  // as it can shift without running under the piles.
  useLayoutEffect(() => {
    const center = () => {
      const table = document.querySelector('.table')?.getBoundingClientRect();
      if (!table) return;
      const mid = table.left + table.width / 2;
      document.querySelectorAll<HTMLElement>('.half .row-field').forEach((row) => {
        const field = row.parentElement!.getBoundingClientRect();
        const want = mid - (field.left + field.width / 2);
        const kids = Array.from(row.children) as HTMLElement[];
        const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
        const content = kids.reduce((a, k) => a + k.offsetWidth, 0) + gap * Math.max(0, kids.length - 1);
        const room = Math.max(0, (field.width - content) / 2 - 4); // a little slack so rounding never wraps the row
        const shift = Math.sign(want) * Math.min(Math.abs(want), room);
        row.style.paddingLeft = shift > 0 ? `${Math.round(2 * shift)}px` : '';
        row.style.paddingRight = shift < 0 ? `${Math.round(-2 * shift)}px` : '';
      });
    };
    center();
    addEventListener('resize', center);
    return () => removeEventListener('resize', center);
  });
  // Blockers step forward and line up with the attacker they block (several share it side by side).
  useLayoutEffect(() => {
    const want = new Map<number, { attacker: number; i: number; n: number }>();
    const byAtk = new Map<number, number[]>();
    for (const b of blockPairs) {
      if (want.has(b.blocker)) continue;
      const list = byAtk.get(b.attacker) ?? [];
      list.push(b.blocker);
      byAtk.set(b.attacker, list);
      want.set(b.blocker, { attacker: b.attacker, i: 0, n: 0 });
    }
    for (const list of byAtk.values()) list.forEach((id, i) => { const w = want.get(id)!; w.i = i; w.n = list.length; });
    document.querySelectorAll<HTMLElement>('[data-perm]').forEach((perm) => {
      const inner = perm.querySelector<HTMLElement>('.perm-cards');
      if (!inner) return;
      const w = want.get(Number(perm.dataset.perm));
      const atkCard = w && document.querySelector<HTMLElement>(`[data-perm="${w.attacker}"] .slot > .card`);
      if (!w || !atkCard) { inner.style.transform = ''; perm.classList.remove('lined-up'); return; }
      const a = atkCard.getBoundingClientRect();
      const me = perm.getBoundingClientRect(); // the perm itself never moves; its cards do
      const card = perm.querySelector<HTMLElement>('.slot > .card');
      const cw = card?.offsetWidth ?? me.width;
      const dx = a.left + a.width / 2 - (me.left + cw / 2) + (w.i - (w.n - 1) / 2) * cw * 1.08;
      const forward = cw * 0.32 * (perm.closest('.half.top') ? 1 : -1); // same step as attackers (--step)
      inner.style.transform = `translate(${Math.round(dx)}px, ${Math.round(forward)}px)`;
      perm.classList.add('lined-up');
    });
  });


  const playerTargets = new Set<PlayerId>();
  if (build) candidates.forEach((t) => t.kind === 'player' && playerTargets.add(t.id));
  if (pend?.kind === 'question' && pend.question.kind === 'targets') pend.question.options.forEach((t) => t.kind === 'player' && playerTargets.add(t.id));
  // Choosing attackers with a planeswalker about: the player is one of the things to attack.
  if (pend?.kind === 'attackers' && canAct(pend.player) && ui.attackers.length && s.battlefield.some((id) => isAttackablePlaneswalker(s, id))) playerTargets.add(opponent(pend.player));
  const showPlayable = !build && canAct(decider) && decider === viewer;
  const playable = useMemo(() => (showPlayable ? playableCards(s, viewer) : new Set<ObjId>()), [s, viewer, showPlayable]);
  // A click on a pile of identical creatures: while choosing attackers, the next one that can attack (or, on a
  // pile of attackers, the last one, to take it back); while choosing blockers, the next one not yet blocking.
  const pileClick = (pile: ObjId[], clicked: ObjId): ObjId => {
    if (pend?.kind === 'attackers') {
      const out = pile.filter((id) => ui.attackers.includes(id));
      if (out.length === pile.length) return out[out.length - 1];
      return pile.find((id) => pend.options.includes(id) && !ui.attackers.includes(id)) ?? clicked;
    }
    if (pend?.kind === 'blockers' && ui.blocker === null) return pile.find((id) => pend.options.includes(id) && !ui.blocks.some((b) => b.blocker === id)) ?? clicked;
    // A blocker chosen, then a pile of attackers clicked: an attacker nobody blocks yet, if any.
    if (pend?.kind === 'blockers') return pile.find((id) => s.combat?.attackers.includes(id) && !ui.blocks.some((b) => b.attacker === id)) ?? clicked;
    return clicked;
  };
  // Hovering a spell or ability on the stack marks what it targets.
  const hovered = s.stack.find((x) => x.id === stackHover);
  const aimed = new Set<ObjId>(hovered?.targets.flat().flatMap((t) => (t.kind === 'object' ? [t.id] : [])) ?? []);
  const aimedPlayers = new Set<PlayerId>(hovered?.targets.flat().flatMap((t) => (t.kind === 'player' ? [t.id] : [])) ?? []);
  // Hovering an attacker marks the planeswalker or player it's attacking.
  const objHover = hoverObj.get();
  if (objHover !== null && attacking.has(objHover) && s.objects[objHover]?.zone === 'battlefield') {
    const at = (pend?.kind === 'attackers' ? ui.attackAt : s.combat?.at ?? {})[objHover];
    if (at !== undefined && s.objects[at]?.zone === 'battlefield') aimed.add(at);
    else aimedPlayers.add(s.objects[objHover].controller === 0 ? 1 : 0);
  }
  // Hovering a blocker marks what it's blocking.
  if (objHover !== null) for (const b of blockPairs) if (b.blocker === objHover && s.objects[b.attacker]?.zone === 'battlefield') aimed.add(b.attacker);
  const cardProps: CardProps = { s, highlight, selected, attacking, attackAt, blocking: blockingIds, onClick: clickCard, playerTargets, playable, onHover: hover.set,
    onHoverObj: (id) => { hoverObj.set(id); setCombatHover(id !== null && (attacking.has(id) || blockingIds.has(id)) ? id : null); }, aimed, aimedPlayers, pileClick };

  return (
    <div class={`game ${panelOpen ? '' : 'panel-closed'}`} onClick={(e) => {
      // Clicking empty table puts a picked-up card back (but not while choosing its targets).
      if ((e.target as HTMLElement).closest('.menu, .card, .player-badge, .pile, .stack-card, .staging, .prompt, .banner, .side, .card-view, .panel-toggle')) return;
      if (ui.stackMenu || (ui.menu && !build)) { staged.current = null; setUi({ ...ui, menu: null, stackMenu: null }); }
    }}>
      <div class="tablewrap">
        <div class="banners">
          {ctl.proposal && <ProposalBanner s={s} ctl={ctl} viewer={viewer} />}
          {isOnline && ctl.status !== 'open' && <div class="banner warn-bg">Reconnecting…</div>}
          {watching && <WatchBar ctl={ctl as OnlineController} s={s} onQuit={onQuit} />}
        </div>
        <OppHand s={s} p={opp} show={peek || !!watching?.bots} cardProps={cardProps} onPlayer={clickPlayer} />
        <div class="badge-slot top"><PlayerBadge s={s} p={opp} cardProps={cardProps} onPlayer={clickPlayer} /></div>
        <div class="badge-slot bottom"><PlayerBadge s={s} p={viewer} cardProps={cardProps} onPlayer={clickPlayer} onChannel={() => act(viewer, { type: 'channel' })}
          pool={paying ? freePool : undefined} onMana={paying ? commitMana : undefined}
          useful={payCost ? (k) => freeSpendable[k] > 0 && canCommitMana(payCost, used, k) : undefined} /></div>
        <div class="table">
          <Half s={s} p={opp} side="top" viewer={viewer} cardProps={cardProps} onPlayer={clickPlayer} onZone={(z) => setUi({ ...ui, zoneView: { player: opp, zone: z } })} />
          {banner && <div class="turn-banner" key={banner.turn}>{banner.text}</div>}
          <div class="band">
            <img class="band-orn" src={`${ART}knotband.png`} alt="" />
            <Phases s={s} stops={allStops[viewer]} onToggle={(side, st) => toggleStop(viewer, side, st)} />
            <img class="band-orn flip" src={`${ART}knotband.png`} alt="" />
          </div>
          <Half s={s} p={viewer} side="bottom" viewer={viewer} cardProps={cardProps} onPlayer={clickPlayer} onZone={(z) => setUi({ ...ui, zoneView: { player: viewer, zone: z } })} />
        </div>
        <StackPile s={s} rects={stackRects.current} highlight={highlight} selected={selected} onHover={hover.set} onHoverItem={setStackHover} hoverId={stackHover} onClick={(id, e) => {
          if (watching) return;
          // A spell or ability on the stack can be a target too: click it (an ability by its stand-in object).
          const it = s.stack.find((x) => x.id === id);
          const tid = it?.kind === 'spell' ? it.obj : it?.abilityObj;
          if (it && tid !== undefined) {
            if (build && clickTarget({ kind: 'object', id: tid })) return;
            if (build && it.kind === 'spell') { notATarget(tid); return; }
            if (pend?.kind === 'question' && pend.question.kind === 'targets') {
              const i = pend.question.options.findIndex((t) => t.kind === 'object' && t.id === tid);
              if (i >= 0) { pickOne(i); return; }
            }
          }
          setUi({ ...ui, stackMenu: { id, x: e.clientX, y: e.clientY } });
        }} />
        <div class="prompt-dock">
          <Prompt s={s} ui={ui} setUi={setUi} build={build} act={act} viewer={viewer} decider={decider} canAct={canAct(decider)}
            submit={submit} paying={paying} payReady={payReady} onCancelPay={cancelPay} onConfirmPay={confirmPay}
            payLeft={payLeft} onShowResult={() => setResultClosed(false)}
            onPassTurn={() => { setSkipTurn(s.turn); setSkipBy(decider); setPaused(false); ctl.setAutoPass(decider, { stops: allStops[decider], skipTurn: s.turn }); act(decider, { type: 'pass' }); }}
            onStopSkip={skipTurn !== null && skipBy !== null && s.turn <= skipTurn ? () => { const by = skipBy; setSkipTurn(null); ctl.setAutoPass(by, { stops: allStops[by], skipTurn: null }); } : undefined} />
        </div>
        <Hand s={s} p={viewer} cardProps={cardProps} mulligan={s.players[viewer].kept === false} onPlay={canAct(viewer) && !build ? dragPlay : undefined} />
        {s.pending?.kind === 'gameOver' && !resultClosed && (
          <GameResult s={s} winner={s.pending.winner} you={watching ? null : ctl.seat} onLook={() => setResultClosed(true)} onQuit={onQuit} online={isOnline} next={watching ? null : <NextGame ctl={ctl} />} />
        )}
        {s.pending?.kind === 'gameOver' && resultClosed && (
          <div class="over-bar">
            <div class="over-title">{s.pending.winner === null ? 'Draw!' : `${s.players[s.pending.winner].name} wins!`}</div>
            <div class="row center">
              <button class="primary" onClick={() => setResultClosed(false)}>Show result</button>
              {!watching && <NextGame ctl={ctl} />}
              <button onClick={onQuit}>Leave game</button>
            </div>
          </div>
        )}
        {!ui.menu && !ui.stackMenu && pend?.kind === 'question' && <SourceCard s={s} q={pend.question} />}
        {ui.menu && s.objects[ui.menu.id] && (
          <Staging s={s} viewer={viewer} id={ui.menu.id} from={ui.menu.from} choosing={!!build} showManual={showManual}
            onRect={(rect) => { staged.current = { id: ui.menu!.id, def: s.objects[ui.menu!.id].def, rect }; }}
            onChoose={chooseMenu} onClose={() => { staged.current = null; setUi({ ...ui, menu: null, build: null }); }} />
        )}
      </div>
      <button class="panel-toggle" onClick={togglePanel} title={panelOpen ? 'Hide the side panel' : 'Show the card preview, controls and log'}>{panelOpen ? '›' : '‹'}</button>
      <div class="game-scroll-frame scroll-frame"><aside class="side scroll-paper">
        <Hovered hover={hover}>{(def) => <Hovered hover={hoverObj}>{(id) => <Preview def={def} pt={id !== null && s.objects[id]?.def === def ? castPT(s, id) : null} />}</Hovered>}</Hovered>
        {watching ? <div class="controls"><div class="row tight"><button class="primary" onClick={onQuit}>Leave</button></div></div> : <div class="controls">
          <div class="row tight">
            {isOnline && <button onClick={() => (ctl as OnlineController).requestCancellation('propose')} disabled={s.over || (ctl as OnlineController).cancelBy !== null || ctl.status !== 'open'}>Cancel game</button>}
            <button onClick={() => { if (confirm('Concede this game?')) act(viewer, { type: 'concede' }); }} disabled={s.over}>Concede</button>
            <button class={isOnline ? 'primary' : undefined} onClick={onQuit}>{isOnline ? 'Leave' : 'New game'}</button>
          </div>
          {!isOnline && (
            <div class="row tight">
              <select value={String(lock)} onChange={(e) => { const v = (e.target as HTMLSelectElement).value; setLock(v === 'auto' ? 'auto' : (Number(v) as PlayerId)); }}>
                <option value="auto">View: whoever decides</option>
                <option value="0">View: {s.players[0].name}</option>
                <option value="1">View: {s.players[1].name}</option>
              </select>
              <label class="small"><input type="checkbox" checked={peek} onChange={() => setPeek(!peek)} /> Both hands</label>
            </div>
          )}
          <label class="small" title="Show manual fixes (move cards, change life, counters…) for fixing mistakes"><input type="checkbox" checked={showManual} onChange={toggleManual} /> Show manual fixes</label>
          {isOnline && <OnlineInfo ctl={ctl as OnlineController} s={s} viewer={viewer} />}
        </div>}
        <div class="log">{s.log.map((l, i) => ({ l, i })).reverse().slice(0, 120).map(({ l, i }) => {
          const m = l.match(/^T(\d+) \w+: (.*)$/);
          const at = s.logAt[i];
          const text = m ? m[2] : l;
          const bot = isOnline ? (ctl as OnlineController).bot : null;
          // Bot moves can be flagged: by the bot's opponent, or by anyone watching (both seats, between bots).
          const bots = watching?.bots ? [0, 1] : bot !== null && (watching || bot !== viewer) ? [bot] : [];
          const botMove = at !== undefined && bots.some((p) => text.startsWith(`${s.players[p].name} `));
          return (
            <div key={i} class={`logline ${l.includes('[manual]') ? 'manual' : ''} ${watching ? 'still' : ''}`} title={watching ? undefined : 'Go back to before this'}
              onClick={() => at !== undefined && rewind(at, text)}>
              <span class="lt">T{m?.[1]}</span> <SymText text={text} />
              {botMove && (
                <button class={`report-move ${reported.has(at) ? 'done' : ''}`} title={reported.has(at) ? 'Reported' : 'Report this bot move as a mistake'}
                  aria-label="Report this bot move as a mistake"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (reported.has(at)) return;
                    const note = prompt(`Report as a bot mistake:\n\n${text}\n\nWhat looks wrong? (optional)`);
                    if (note !== null) (ctl as OnlineController).reportBotMove(at, note);
                  }}>⚑</button>
              )}
            </div>
          );
        })}</div>
      </aside></div>

      {ui.stackMenu && <StackMenu s={s} id={ui.stackMenu.id} x={ui.stackMenu.x} y={ui.stackMenu.y} showManual={showManual}
        onRemove={(id) => { setUi({ ...ui, stackMenu: null }); override({ op: 'removeFromStack', stackId: id }); }}
        onClose={() => setUi({ ...ui, stackMenu: null })} />}

      {error && <div class="toast"><SymText text={error} /><button class="toast-x" aria-label="Close" onClick={() => setError(null)}>✕</button></div>}
      {/* Watchers read these in the log: a toast would sit over the playback controls. */}
      {!error && notice && !watching && <div class="toast notice" key={notice}><SymText text={notice} /><button class="toast-x" aria-label="Close" onClick={() => setNotice(null)}>✕</button></div>}
    </div>
  );
}

const WATCH_HIDE_KEY = 'hobbit-watch-bar-hidden';

/**
 * Shown while watching: who is playing, and for the director of a game between bots, the playback
 * controls: run or hold (Space), play just the next move (→), or go back one move (←). The bar can be
 * tucked away; the keys still work.
 */
function WatchBar({ ctl, s, onQuit }: { ctl: OnlineController; s: GameState; onQuit: () => void }) {
  const w = ctl.watching!;
  const off = ctl.status !== 'open' || s.over;
  const controls = w.director && w.bots;
  const [hidden, setHidden] = useState(() => store.get(WATCH_HIDE_KEY) === '1');
  const hide = (v: boolean) => { setHidden(v); store.set(WATCH_HIDE_KEY, v ? '1' : '0'); };
  const latest = useRef({ w, off });
  latest.current = { w, off };
  useEffect(() => {
    if (!controls) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      const { w: now, off: disabled } = latest.current;
      const cmd = e.key === ' ' ? (now.paused ? 'play' : 'pause') : e.key === 'ArrowRight' ? 'step' : e.key === 'ArrowLeft' ? 'back' : null;
      if (!cmd) return;
      e.preventDefault(); // also keeps Space from clicking a focused button
      e.stopImmediatePropagation();
      if (!disabled) ctl.playback(cmd);
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [ctl, controls]);
  if (hidden) {
    return <button class="tiny watch-show" onClick={() => hide(false)} title="Show the watching controls">▾ {w.bots && w.paused && !s.over ? 'Paused' : 'Watching'}</button>;
  }
  return (
    <div class="banner watch-bar">
      <span>Watching <b>{s.players[0].name}</b> vs <b>{s.players[1].name}</b>{w.bots && w.paused && !s.over ? ' · paused' : ''}</span>
      {controls && (
        <span class="watch-controls">
          <button class="tiny" disabled={off} onClick={() => ctl.playback('back')} title="Go back one move (←)">‹ Back</button>
          {w.paused
            ? <button class="tiny primary" disabled={off} onClick={() => ctl.playback('play')} title="Let the bots play on (Space)">▶ Play</button>
            : <button class="tiny" disabled={off} onClick={() => ctl.playback('pause')} title="Hold the game here (Space)">❚❚ Pause</button>}
          <button class="tiny" disabled={off} onClick={() => ctl.playback('step')} title="Play the next move, then hold (→)">Step ›</button>
        </span>
      )}
      <button class="tiny" onClick={() => hide(true)} title="Tuck the bar away (the keys still work)">Hide</button>
      <button class="tiny" onClick={onQuit}>Leave</button>
    </div>
  );
}

function ProposalBanner({ s, ctl, viewer }: { s: GameState; ctl: Controller; viewer: PlayerId }) {
  const p = ctl.proposal!;
  const name = s.players[p.by].name;
  if (p.by === viewer) {
    return <div class="banner">Waiting for {s.players[p.by === 0 ? 1 : 0].name} to agree to go back to before: <b><SymText text={p.label} /></b> <button class="tiny" onClick={() => ctl.cancelProposal()}>Cancel</button></div>;
  }
  return (
    <div class="banner ask">
      {name} wants to go back to before: <b><SymText text={p.label} /></b>
      <button class="primary tiny" onClick={() => ctl.reply(true)}>Allow</button>
      <button class="tiny" onClick={() => ctl.reply(false)}>Deny</button>
    </div>
  );
}

function OnlineInfo({ ctl, s, viewer }: { ctl: OnlineController; s: GameState; viewer: PlayerId }) {
  const opp: PlayerId = viewer === 0 ? 1 : 0;
  return (
    <div class="online-info small">
      <div>You are <b>{s.players[viewer].name}</b>. {s.players[opp].name} is {ctl.online[opp] ? <span class="ok">online</span> : <span class="muted">not connected</span>}.</div>
      {!s.over && ctl.cancelBy !== null && <div class="cancel-game-request" role="status">
        {ctl.cancelBy === viewer ? <><p>Waiting for {s.players[opp].name} to agree to cancel.</p><button class="primary" disabled={ctl.status !== 'open'} onClick={() => ctl.requestCancellation('withdraw')}>Withdraw request</button></> : <><p>{s.players[opp].name} wants to cancel this game. No result will be recorded.</p><div class="row tight"><button class="primary" disabled={ctl.status !== 'open'} onClick={() => ctl.requestCancellation('accept')}>Agree to cancel</button><button disabled={ctl.status !== 'open'} onClick={() => ctl.requestCancellation('decline')}>Keep playing</button></div></>}
      </div>}
    </div>
  );
}

// ---------------------------------------------------------------------------

interface CardProps {
  s: GameState;
  highlight: Set<ObjId>;
  /** Targeted by the stack item under the pointer. */
  aimed?: Set<ObjId>;
  aimedPlayers?: Set<PlayerId>;
  /** The permanent under the pointer (null when it leaves). */
  onHoverObj?: (id: ObjId | null) => void;
  /** Which card of a pile of identical creatures a click on it means (the next one to attack, block...). */
  pileClick?: (pile: ObjId[], clicked: ObjId) => ObjId;
  selected: Set<ObjId>;
  attacking: Set<ObjId>;
  /** Attackers going after a planeswalker, with its name. */
  attackAt?: Map<ObjId, string>;
  blocking: Set<ObjId>;
  onClick: (id: ObjId, e: MouseEvent) => void;
  playerTargets?: Set<PlayerId>;
  playable?: Set<ObjId>;
  onHover?: (def: string) => void;
}

type CardSize = 'bf' | 'land' | 'hand' | 'choice' | 'pile';

function Card({ id, p, size = 'bf' }: { id: ObjId; p: CardProps; size?: CardSize }) {
  const { s } = p;
  const o = s.objects[id];
  if (!o) return <div class={`card back ${size}`} />;
  // Exiled face down (hideaway): a card back. Its owner can hover it to see the card; nobody else is sent it.
  if (o.zone === 'exile' && o.memory?.hiddenExile) {
    const known = o.def !== 'token-manifest';
    return <div class={`card back ${size} hidden-exile ${p.selected.has(id) ? 'sel' : ''}`} data-id={id}
      title={known ? `Exiled face down: ${getDef(o.def).name} (only you can see it)` : 'A card exiled face down'}
      onMouseEnter={() => known && p.onHover?.(o.def)} onClick={(e) => { e.stopPropagation(); p.onClick(id, e as MouseEvent); }} />;
  }
  const d = getDef(o.faceDown ? 'token-manifest' : o.def);
  const onBf = o.zone === 'battlefield';
  const pt = onBf ? ptOf(s, id) : null;
  const landType = chosenLandType(o);
  // Mark creatures that have not been controlled since their controller's turn began.
  const sick = onBf && chars(s, o).types.includes('Creature') && summoningSick(s, o) && !hasKw(s, o, 'haste');
  const cls = [
    'card', size, p.highlight.has(id) ? 'hl' : '', p.selected.has(id) ? 'sel' : '',
    p.attacking.has(id) ? 'attacking' : '', p.blocking.has(id) ? 'blocking' : '', p.playable?.has(id) ? 'playable' : '',
    p.aimed?.has(id) ? 'aimed' : '',
  ].join(' ');
  return (
    <div class={cls} data-id={id} onMouseEnter={() => { p.onHover?.(o.def); p.onHoverObj?.(id); }} onMouseLeave={() => p.onHoverObj?.(null)} onClick={(e) => { e.stopPropagation(); p.onClick(id, e as MouseEvent); }}>
      {d.image ? <img src={d.image} alt={d.name} draggable={false} /> : (
        <div class="textcard"><div class="tc-name">{d.name}</div><div class="tc-type">{d.types.join(' ')}</div>{d.power !== undefined && <div class="tc-pt">{d.power}/{d.toughness}</div>}</div>
      )}
      {pt && <div class={`pt ${pt.power !== pt.base?.[0] || pt.toughness !== pt.base?.[1] ? 'mod' : ''}`}>{pt.power}/{pt.toughness}</div>}
      <Counters counters={o.counters} />
      {landType && <div class="land-type" title={`The chosen type: ${landType}`}><span class={`mana-sym ${BASIC_TYPE_MANA[landType]}`}><i /></span>{landType}</div>}
      {sick && <div class="sick" title="Summoning sickness: can’t attack or use abilities with a tap/untap cost"><img src={`${ART}summoning-sickness.svg`} alt="Summoning sickness" draggable={false} /></div>}
      {d.partial ? <div class="partial" title={d.partial}>!</div> : d.manual && <div class="partial manual" title={MANUAL_NOTE}>✋</div>}
      {p.attackAt?.has(id) && <div class="attack-at" title={`Attacking ${p.attackAt.get(id)}`}>⚔ {p.attackAt.get(id)}</div>}
    </div>
  );
}

/** Shown on cards the engine doesn't automate yet (most of the vintage cube for now). */
const MANUAL_NOTE = "Not automated yet: the game knows this card's cost, types and stats only. Do what its text says by hand with the Manual fixes under it.";

const KEYWORD_COUNTERS = new Set(['flying', 'first strike', 'deathtouch', 'lifelink', 'trample', 'vigilance', 'reach', 'menace', 'hexproof', 'indestructible', 'haste']);
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
/** Keyword counters that show their whole name (on a pill-shaped coin) instead of the first four letters. */
const FULL_NAME_COUNTERS = new Set(['menace', 'lifelink']);

/** Counters as physical tokens: a coin per kind, stacked to show how many. */
function Counters({ counters }: { counters: Record<string, number> }) {
  const list = Object.entries(counters).filter(([, n]) => n > 0);
  if (!list.length) return null;
  return (
    <div class="counters">
      {list.map(([k, n]) => {
        const kind = k === '+1/+1' ? 'plus' : k === '-1/-1' ? 'minus' : k === 'lore' ? 'lore' : k === 'loyalty' ? 'loyalty' : k === 'charge' ? 'charge' : KEYWORD_COUNTERS.has(k) ? 'keyword' : 'other';
        const face = kind === 'plus' ? `+${n}` : kind === 'minus' ? `−${n}` : kind === 'lore' ? (ROMAN[n] ?? n) : kind === 'loyalty' ? n : kind === 'keyword' ? (FULL_NAME_COUNTERS.has(k) ? k : k.slice(0, 4)) : kind === 'charge' ? '⚡' : k.slice(0, 3);
        return (
          <div class="coin-stack" key={k} title={`${n} ${k} counter${n > 1 ? 's' : ''}`}>
            <div class={`coin k-${kind} ${FULL_NAME_COUNTERS.has(k) ? 'wide' : ''} ${k === 'menace' ? 'menace' : ''}`} style={{ '--n': kind === 'loyalty' ? 1 : n } as Record<string, number>}>{face}</div>
            {n > 1 && kind !== 'lore' && kind !== 'loyalty' && kind !== 'plus' && kind !== 'minus' && <div class="coin-n">×{n}</div>}
          </div>
        );
      })}
    </div>
  );
}

function MiniCard({ s, def }: { s: GameState; def: string }) {
  const d = getDef(def);
  return d.image ? <img class="mini" src={d.image} alt={d.name} /> : <div class="mini textmini">{d.name}</div>;
}

/** Large image of the last card you hovered. */
function Preview({ def, pt }: { def: string | null; /** A Lhurgoyf in hand or a graveyard: its size if cast now. */ pt?: { power: number; toughness: number } | null }) {
  if (!def) return <div class="preview empty"><div class="preview-placeholder"><span>Hover a card to see it here</span></div></div>;
  const d = getDef(def);
  return (
    <div class="preview">
      {d.image ? <img src={d.image} alt={d.name} /> : <div class="preview-text"><b>{d.name}</b><p><SymText text={d.text ?? ''} /></p></div>}
      {pt && <div class="preview-pt" title="Its power and toughness if you cast it now">If cast: <b>{pt.power}/{pt.toughness}</b></div>}
      {(d.partial || d.manual) && <div class="warn small">⚠ <SymText text={d.partial ?? MANUAL_NOTE} /></div>}
    </div>
  );
}

/** The cards' standard width on the table (the CSS `--bf-w`: clamp(56px, 10.2vh, 132px)). */
const baseCardWidth = () => Math.min(132, Math.max(56, innerHeight * 0.102));
/** Never shrink cards below this to fit a row; past it, rows wrap. */
const MIN_CARD_W = 38;

/**
 * Cards a permanent holds in exile, shown tucked under it rather than in the exile pile: one exiled face down
 * (hideaway: Shelldock Isle...), ones exiled until it leaves (Tidehollow Sculler's `heldCard`; Banisher
 * Priest-style `held` lists "id:owner,"), and one it keeps for good (`under`: Chrome Mox's imprint).
 */
function tuckedUnder(s: GameState, host: ObjId): ObjId[] {
  const m = s.objects[host].memory;
  if (!m) return [];
  const out: ObjId[] = [];
  const h = Number(m.hidden);
  if (Number.isInteger(h) && s.objects[h]?.zone === 'exile') out.push(h);
  for (const part of [String(m.heldCard ?? ''), String(m.under ?? ''), ...String(m.held ?? '').split(',')]) {
    const id = Number(part.split(':')[0]);
    if (part && Number.isInteger(id) && s.objects[id]?.zone === 'exile' && !out.includes(id)) out.push(id);
  }
  return out;
}

const BASIC_TYPE_MANA: Record<string, string> = { Plains: 'w', Island: 'u', Swamp: 'b', Mountain: 'r', Forest: 'g' };
/** The basic land type chosen for a land as it entered (Multiversal Passage). */
const chosenLandType = (o: GameState['objects'][number]) => (o.zone === 'battlefield' ? o.extraSubtypes?.find((t) => BASIC_TYPE_MANA[t]) : undefined);

function Field({ s, p, side, cardProps }: { s: GameState; p: PlayerId; side: 'top' | 'bottom'; cardProps: CardProps }) {
  // The field's width, to shrink every card on this side when a row wouldn't fit on one line.
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const mine = s.battlefield.filter((id) => s.objects[id].controller === p);
  const attached = (host: ObjId) => s.battlefield.filter((id) => s.objects[id].attachedTo === host);
  const under = (host: ObjId) => tuckedUnder(s, host);
  const roots = mine.filter((id) => { const a = s.objects[id].attachedTo; return a === null || !s.objects[a] || s.objects[a].zone !== 'battlefield'; });
  const isLand = (id: ObjId) => { const c = chars(s, s.objects[id]); return c.types.includes('Land') && !c.types.includes('Creature'); };
  const blocks = s.combat?.blocks ?? [];

  const perm = (id: ObjId, size: CardSize, props: CardProps = cardProps) => {
    const o = s.objects[id];
    const atk = cardProps.attacking.has(id);
    const blk = blocks.find((b) => b.blocker === id);
    return (
      <div class={`perm ${atk ? 'atk' : ''} ${blk ? 'blk' : ''}`} key={id} data-perm={id} style={{ '--att': attached(id).length + under(id).length } as Record<string, number>}>
        <div class="perm-cards" style={{ '--att': attached(id).length + under(id).length } as Record<string, number>}>
          <div class={`slot ${size} ${o.tapped ? 'tapped' : ''}`}><Card id={id} p={props} size={size} /></div>
          {attached(id).map((a, i) => <div class={`attached slot ${size} ${s.objects[a].tapped ? 'tapped' : ''}`} key={a} style={{ '--i': i + 1 } as Record<string, number>}><Card id={a} p={cardProps} size={size} /></div>)}
          {under(id).map((h, i) => <div class={`attached slot ${size} ${h === Number(o.memory?.hidden) ? 'hideaway' : 'held'}`} key={`h${h}`} title={h === Number(o.memory?.hidden) ? undefined : `Exiled by ${getDef(o.def).name}`} style={{ '--i': attached(id).length + i + 1 } as Record<string, number>}><Card id={h} p={cardProps} size={size} /></div>)}
        </div>
      </div>
    );
  };

  // How much of each extra card in a pile shows (in card widths): a strip, thinner as the pile grows, so even
  // 40 tokens take about two card widths; the count badge says how many.
  const strip = (n: number) => (n > 1 ? Math.min(0.3, 1 / (n - 1)) : 0.3);
  // Identical plain lands (same card, same tapped state, nothing on them) sit in one overlapping pile.
  const lands = roots.filter(isLand);
  const groups: ObjId[][] = [];
  for (const id of lands) {
    const o = s.objects[id];
    const plain = !Object.keys(o.counters).length && !attached(id).length && !under(id).length;
    // Group by card only (not tapped state), so tapping one never reshuffles the pile.
    const g = plain && groups.find((x) => { const f = s.objects[x[0]]; return f.def === o.def && chosenLandType(f) === chosenLandType(o) && !Object.keys(f.counters).length && !attached(x[0]).length && !under(x[0]).length; });
    if (g) g.push(id); else groups.push([id]);
  }
  // Front row: creatures. Back row: other permanents (artifacts, enchantments, tokens) in one group beside
  // the lands. Identical plain tokens (e.g. Treasures, Food) pile up like lands.
  const isCreature = (id: ObjId) => chars(s, s.objects[id]).types.includes('Creature');
  const nonlands = roots.filter((id) => !isLand(id));
  const others = nonlands.filter((id) => !isCreature(id));
  const otherGroups: ObjId[][] = [];
  const plainToken = (id: ObjId) => { const o = s.objects[id]; return o.token && !Object.keys(o.counters).length && !attached(id).length; };
  for (const id of others) {
    const g = plainToken(id) && otherGroups.find((x) => plainToken(x[0]) && s.objects[x[0]].def === s.objects[id].def);
    if (g) g.push(id); else otherGroups.push([id]);
  }
  // The most equipment/auras on any one permanent in a row: the top half reserves that much room above the row.
  const maxAtt = (ids: ObjId[]) => Math.max(0, ...ids.map((id) => attached(id).length));
  const creatureIds = nonlands.filter(isCreature);
  // Identical creatures (tokens especially) share a pile with a count, like lands: same card, nothing on
  // them, no damage, not blocking. Attackers make their own pile, which steps forward; clicking a pile while
  // choosing attackers or blockers takes the next creature in it (see pileClick).
  const plainCreature = (id: ObjId) => {
    const o = s.objects[id];
    return !Object.keys(o.counters).length && !attached(id).length && !under(id).length && !o.damage
      && !blocks.some((b) => b.blocker === id) && !cardProps.blocking.has(id);
  };
  const sameGroup = (a: ObjId, b: ObjId) => s.objects[a].def === s.objects[b].def && cardProps.attacking.has(a) === cardProps.attacking.has(b) && s.objects[a].tapped === s.objects[b].tapped;
  const creatureGroups: ObjId[][] = [];
  for (const id of creatureIds) {
    const g = plainCreature(id) && creatureGroups.find((x) => plainCreature(x[0]) && sameGroup(x[0], id));
    if (g) g.push(id); else creatureGroups.push([id]);
  }
  // A click on any card of a pile acts on the pile: the game decides which of them (pileClick).
  const pileProps = (g: ObjId[]): CardProps => (g.length > 1 && cardProps.pileClick ? { ...cardProps, onClick: (id, e) => cardProps.onClick(cardProps.pileClick!(g, id), e) } : cardProps);
  const countBadge = (g: ObjId[]) => (g.length > 1 ? <span class="pile-count" title={`${g.length} × ${getDef(s.objects[g[0]].def).name}`}>×{g.length}</span> : null);
  // Fit: how wide each row is in card widths (a creature keeps room to lie on its side; each extra card in
  // a pile shows a strip), and the card width at which both rows fit on one line.
  const pileUnits = (g: ObjId[], solo: number) => solo + strip(g.length) * (g.length - 1);
  const creatureUnits = creatureGroups.reduce((n, g) => n + pileUnits(g, 1.4), 0);
  const landUnits = [...otherGroups, ...groups].reduce((n, g) => n + pileUnits(g, g.some((id) => s.objects[id].tapped) ? 1.4 : 1), 0);
  const gapsPx = (n: number) => Math.max(0, n - 1) * 10;
  const fitFor = (units: number, items: number, extra = 0) => (units ? (width - gapsPx(items) - extra) / units : Infinity);
  const fit = width ? Math.min(fitFor(creatureUnits, creatureGroups.length), fitFor(landUnits, otherGroups.length + groups.length, otherGroups.length && groups.length ? 35 : 0)) : Infinity;
  const cardW = Math.max(MIN_CARD_W, Math.floor(Math.min(baseCardWidth(), fit)));
  const sizeStyle = cardW < baseCardWidth() - 1 ? { '--bf-w': `${cardW}px`, '--land-w': `${cardW}px`, '--step': `${Math.round(cardW * 0.32)}px` } : {};
  const creatures = (
    <div class="row-field creatures" style={{ '--maxatt': maxAtt(creatureIds) } as Record<string, number>}>
      {creatureGroups.map((g) => (g.length === 1 ? perm(g[0], 'bf') : (
        <div class="land-pile creature-pile" key={g[0]} style={{ '--n': g.length, '--strip': strip(g.length) } as Record<string, number>}>
          {g.map((id) => perm(id, 'bf', pileProps(g)))}
          {countBadge(g)}
        </div>
      )))}
    </div>
  );
  const landRow = (
    <div class="row-field lands" style={{ '--maxatt': maxAtt(roots.filter((id) => !isCreature(id))) } as Record<string, number>}>
      {s.players[p].enduringStory && (
        <div class="bf-group emblems">
          <div class="slot land emblem" title="Enduring Story" onMouseEnter={() => cardProps.onHover?.('emblem-enduring-story')}>
            <div class="card land"><img src={getDef('emblem-enduring-story').image} alt="Enduring Story" draggable={false} /></div>
          </div>
        </div>
      )}
      {otherGroups.length > 0 && (
        <div class="bf-group others">
          {otherGroups.map((g) => (
            <div class="land-pile" key={g[0]} style={{ '--n': g.length, '--strip': strip(g.length) } as Record<string, number>} title={g.length > 1 ? `${g.length} × ${getDef(s.objects[g[0]].def).name}` : undefined}>
              {g.map((id) => perm(id, 'land'))}
              {countBadge(g)}
            </div>
          ))}
        </div>
      )}
      {groups.length > 0 && (
        <div class="bf-group lands-group">
          {groups.map((g) => (
            <div class="land-pile" key={g[0]} style={{ '--n': g.length, '--strip': strip(g.length) } as Record<string, number>}>
              {g.map((id) => perm(id, 'land'))}
              {countBadge(g)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
  // The top half lays its rows out from the middle up (column-reverse), so if a row grows (equipment
  // peeking above a creature) the extra spills up under the hand, never down over the phase bar.
  return <div class={`field ${side}`} ref={box} style={sizeStyle as Record<string, string>}>{creatures}{landRow}</div>;
}

/** A pile drawn as a real stack: one card edge per couple of cards, so its height shows how many there are. */
function stackStyle(n: number, edge: [string, string]): Record<string, string> {
  const layers = Math.min(30, Math.ceil(n / 2));
  const shadows: string[] = [];
  for (let i = 1; i <= layers; i++) shadows.push(`${(i * 0.45).toFixed(2)}px ${(i * 0.9).toFixed(2)}px 0 ${i % 2 ? edge[0] : edge[1]}`);
  shadows.push(`${(layers * 0.45 + 2).toFixed(1)}px ${(layers * 0.9 + 4).toFixed(1)}px 8px rgba(0,0,0,.45)`);
  // The card edges fall down-right of the top card. Your piles lift the top card up-left by that much so the
  // stack's base sits on the slot outline; the opponent's keep the top card in the slot, clear of the label.
  return { boxShadow: shadows.join(', '), '--lift-x': `${-(layers * 0.45).toFixed(1)}px`, '--lift-y': `${-(layers * 0.9).toFixed(1)}px` };
}

const FAN_MAX = 8;

/** Graveyard / exile on the table: the cards fanned so every name shows, most recent fully visible. */
/** Phone held upright: the portrait layout (style rules under the same media query) is in effect. */
const PORTRAIT = '(max-width: 600px) and (orientation: portrait)';
function usePortrait() {
  const [on, setOn] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(PORTRAIT).matches);
  useEffect(() => {
    const q = matchMedia(PORTRAIT);
    const f = () => setOn(q.matches);
    q.addEventListener('change', f);
    return () => q.removeEventListener('change', f);
  }, []);
  return on;
}

function FanPile({ s, p, zone, cardProps, viewer }: { s: GameState; p: PlayerId; zone: 'graveyard' | 'exile'; cardProps: CardProps; viewer?: PlayerId }) {
  const tucked = new Set(zone === 'exile' ? s.battlefield.flatMap((id) => tuckedUnder(s, id)) : []);
  const ids = s.players[p][zone].filter((id) => !tucked.has(id));
  const faceDown = (id: ObjId) => !!s.objects[id].memory?.hiddenExile && p !== viewer;
  // On a phone the pile shows only its top card: tapping it opens the whole pile, stacked, instead.
  // On a computer, clicking the pile opens it all in a window.
  const portrait = usePortrait();
  const [open, setOpen] = useState(false);
  const viewing = open && portrait && ids.length > 0;
  // Normally just the latest few; when you're choosing a card here (a target, a card to exile...),
  // fan out the whole pile so every candidate can be clicked: in the window when it's too big to fan.
  // A hovered spell or ability that targets a card here fans the pile out too, so the target shows.
  const choosing = ids.some((id) => cardProps.highlight.has(id) || cardProps.selected.has(id));
  const aimed = ids.some((id) => cardProps.aimed?.has(id));
  const [closed, setClosed] = useState(false); // the window, opened for choosing, closed by hand
  useEffect(() => { if (!choosing) setClosed(false); }, [choosing]);
  const big = ids.length > FAN_MAX;
  const windowed = !portrait && ids.length > 0 && (open || (choosing && big && !closed));
  const shown = (choosing || aimed) && !windowed ? ids : ids.slice(-FAN_MAX);
  const older = ids.length - shown.length;
  return (
    <div class={`pile fan-pile ${zone} ${choosing ? 'choosing' : ''}`} data-pile={`${p}-${zone}`}
      onClick={ids.length ? (e) => { e.stopPropagation(); setOpen(true); } : undefined}>
      <div class="fan" style={older ? stackStyle(older, ['#3a3836', '#1c1b1a']) : undefined}>
        {shown.length ? shown.map((id) => (
          <div key={id} class="fan-item" title={s.objects[id].memory?.hiddenExile ? (faceDown(id) ? 'Exiled face down' : 'Exiled face down: only you see it') : undefined}
            onMouseEnter={() => { if (faceDown(id)) return; cardProps.onHover?.(s.objects[id].def); cardProps.onHoverObj?.(id); }} onMouseLeave={() => cardProps.onHoverObj?.(null)}
            onClick={(e) => {
              e.stopPropagation();
              // A card you can do something with (or pick) takes the click; any other opens the whole pile.
              const act = choosing || cardProps.playable?.has(id) || usableFromGraveyard(s, p, id) || s.mayPlay.some((m) => m.id === id && m.untilTurn >= s.turn);
              if (portrait || !act) setOpen(true); else if (!faceDown(id)) cardProps.onClick(id, e as MouseEvent);
            }}>
            <MiniPileCard s={s} id={id} faceUp={!faceDown(id)} cls={`${s.mayPlay.some((m) => m.id === id && m.untilTurn >= s.turn) ? 'may-play' : ''} ${zone === 'graveyard' && usableFromGraveyard(s, p, id) ? 'gy-usable' : ''} ${cardProps.playable?.has(id) ? 'playable' : ''} ${cardProps.highlight.has(id) ? 'hl' : ''} ${cardProps.selected.has(id) ? 'sel' : ''} ${cardProps.aimed?.has(id) ? 'aimed' : ''}`} />
          </div>
        )) : <div class="pile-empty" />}
      </div>
      <div class="pile-label">{zone === 'graveyard' ? 'Graveyard' : 'Exile'} {ids.length}</div>
      {viewing && <PileViewer s={s} p={p} viewer={viewer} zone={zone} cardProps={cardProps} onClose={() => setOpen(false)} />}
      {windowed && <PileWindow s={s} p={p} viewer={viewer} zone={zone} ids={ids} cardProps={cardProps} choosing={choosing}
        onClose={() => { setOpen(false); setClosed(true); }} />}
    </div>
  );
}

/** A computer: a whole graveyard / exile in a window over the table, fanned in columns like a library search.
 *  Hover a card to see it; click one to act on it (or pick it, while choosing). While choosing, the window sits
 *  to the left so the prompt stays in view. */
function PileWindow({ s, p, zone, ids, cardProps, viewer, choosing, onClose }: {
  s: GameState; p: PlayerId; zone: 'graveyard' | 'exile'; ids: ObjId[]; cardProps: CardProps; viewer?: PlayerId; choosing: boolean; onClose: () => void;
}) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [onClose]);
  const w = Math.min(innerWidth * (choosing ? 0.6 : 0.9), 1300) - 40;
  const { lw, per } = libraryLayout(ids.length, w, innerHeight * 0.88 - 90);
  const cols = Array.from({ length: Math.ceil(ids.length / per) }, (_, i) => ids.slice(i * per, (i + 1) * per));
  const hidden = (id: ObjId) => !!s.objects[id].memory?.hiddenExile && p !== viewer;
  return createPortal(
    <div class={`lib-overlay pile-window ${choosing ? 'choosing' : ''}`} onClick={(e) => { e.stopPropagation(); if (!choosing) onClose(); }}>
      <div class="prompt lib-window" onClick={(e) => e.stopPropagation()}>
        <div class="row"><b class="ptitle">{s.players[p].name}'s {zone === 'graveyard' ? 'graveyard' : 'exile'}</b> <span class="muted">{ids.length}</span>
          <span class="spacer" /><button class="tiny" onClick={onClose}>Close</button></div>
        <div class="lib-search" style={{ '--lw': `${lw}px` } as Record<string, string>}>
          {cols.map((col, c) => (
            <div class="lib-col" key={c}>
              {col.map((id) => {
                const can = !choosing || cardProps.highlight.has(id) || cardProps.selected.has(id);
                return (
                  <div key={id} class={`lib-item ${can ? 'can' : 'dim'} ${cardProps.selected.has(id) ? 'picked' : ''}`}
                    onMouseEnter={() => { if (!hidden(id)) cardProps.onHover?.(s.objects[id].def); }}
                    onClick={(e) => { e.stopPropagation(); if (hidden(id) || !can) return; if (!choosing) onClose(); cardProps.onClick(id, e as MouseEvent); }}>
                    <MiniPileCard s={s} id={id} faceUp={!hidden(id)} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Phone only: a whole graveyard / exile, stacked so each name bar shows, newest at the bottom in full.
 *  Tap a card to pick it up (look at it, flashback it...); putting it back returns to the pile. */
function PileViewer({ s, p, zone, cardProps, viewer, onClose }: { viewer?: PlayerId; s: GameState; p: PlayerId; zone: 'graveyard' | 'exile'; cardProps: CardProps; onClose: () => void }) {
  const ids = s.players[p][zone];
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, []);
  const host = document.querySelector('.tablewrap');
  if (!host) return null;
  return createPortal(
    <div class="pile-viewer" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div class="pv-head" onClick={(e) => e.stopPropagation()}>
        <b>{s.players[p].name}'s {zone === 'graveyard' ? 'graveyard' : 'exile'}</b> <span class="muted">{ids.length}</span>
        <button class="pv-close" onClick={onClose} title="Close">✕</button>
      </div>
      <div class="pv-stack" ref={list}>
        {ids.map((id, i) => (
          <div key={id} class="pv-item" style={{ zIndex: i + 1 }}
            onClick={(e) => { e.stopPropagation(); cardProps.onClick(id, e as MouseEvent); }}>
            <MiniPileCard s={s} id={id} faceUp={p === viewer || !s.objects[id].memory?.hiddenExile} cls={`${zone === 'graveyard' && usableFromGraveyard(s, p, id) ? 'gy-usable' : ''} ${cardProps.playable?.has(id) ? 'playable' : ''} ${cardProps.highlight.has(id) ? 'hl' : ''} ${cardProps.selected.has(id) ? 'sel' : ''}`} />
          </div>
        ))}
      </div>
    </div>,
    host,
  );
}

function Piles({ s, p, viewer, cardProps }: { s: GameState; p: PlayerId; viewer?: PlayerId; cardProps: CardProps; onZone?: unknown }) {
  const pl = s.players[p];
  // The top card lies face up for whoever may see it: Bolas's Citadel's controller (who can play it too), or a player
  // an effect has shown it to (Mishra's Bauble, scry...), until it moves or the library is shuffled.
  const top = pl.library[0];
  const citadel = p === viewer && s.battlefield.some((id) => s.objects[id].controller === p && getDef(s.objects[id].def).playsFromLibraryTop);
  const showTop = top !== undefined && !!s.objects[top] && (citadel || (viewer !== undefined && !!s.objects[top].memory?.[`seen${viewer}`]));
  return (
    <div class="piles">
      <div class="pile library" data-pile={`${p}-library`} title={`Library: ${pl.library.length} cards`}>
        {showTop ? <div class="fan-item library-top" title={citadel ? 'Top of your library (Bolas’s Citadel)' : 'Top of the library: you’ve been shown it. Only you see it.'} onMouseEnter={() => cardProps.onHover?.(s.objects[top].def)} onClick={citadel ? (e) => { e.stopPropagation(); cardProps.onClick(top, e as MouseEvent); } : undefined}>
          <MiniPileCard s={s} id={top} cls={`${cardProps.playable?.has(top) ? 'playable' : ''} ${cardProps.highlight.has(top) ? 'hl' : ''}`} />
        </div>
          : pl.library.length ? <div class="card back pile" style={stackStyle(pl.library.length, ['#2a2a2a', '#0e0e0e'])} /> : <div class="pile-empty" />}
        <div class="pile-label">Library {pl.library.length}</div>
      </div>
      <FanPile s={s} p={p} zone="graveyard" cardProps={cardProps} viewer={viewer} />
      <FanPile s={s} p={p} zone="exile" cardProps={cardProps} viewer={viewer} />
    </div>
  );
}

function MiniPileCard({ s, id, cls = '', faceUp }: { s: GameState; id: ObjId; cls?: string; /** Its owner looking at a card exiled face down. */ faceUp?: boolean }) {
  const o = s.objects[id];
  const d = o && (faceUp || !o.memory?.hiddenExile) ? getDef(o.def) : null;
  return d?.image ? <img class={`card pile ${cls}`} data-id={id} src={d.image} alt={d.name} /> : <div class={`card back pile ${cls}`} data-id={id} />;
}

function PlayerBadge({ s, p, cardProps, onPlayer, pool, onMana, useful, onChannel }: {
  s: GameState; p: PlayerId; cardProps: CardProps; onPlayer: (p: PlayerId) => void; onChannel?: () => void;
  pool?: Record<ManaType, number>; onMana?: (k: ManaType) => void; useful?: (k: ManaType) => boolean;
}) {
  const pl = s.players[p];
  const shown = pool ?? pl.manaPool; // while paying, mana committed to the spell isn't shown as free
  const targetable = !!cardProps.playerTargets?.has(p);
  return (
    <div class={`player-badge ${s.active === p ? 'active' : ''} ${targetable ? 'hl' : ''} ${cardProps.aimedPlayers?.has(p) ? 'aimed' : ''}`} data-player={p} onClick={() => onPlayer(p)} title={targetable ? 'Click to target' : undefined}>
      <LifeTotal life={pl.life} />
      <div class="badge-info">
        <div class="pname">{pl.name}{s.monarch === p ? <span class="status-chip" title="The monarch: draws a card at the beginning of their end step. Only one player is the monarch.">👑 Monarch</span> : null}{s.initiative === p ? <span class="status-chip" title="Has the initiative: ventures into the Undercity at their upkeep. Only one player has it.">🗝️ Initiative</span> : null}{s.undercity?.[p] !== undefined || s.dungeonsCompleted?.[p] ? <span class="dungeon-progress" title={`Dungeon progress (not the initiative). Undercity: ${s.undercity?.[p] !== undefined ? UNDERCITY[s.undercity[p]!].name : 'not in it'}; dungeons completed: ${s.dungeonsCompleted?.[p] ?? 0}`}>🏰{s.undercity?.[p] !== undefined ? s.undercity[p]! + 1 : '✓'}</span> : null}{onChannel && s.turnFlags[`channel:${p}`] ? <button type="button" class="companion-chip channel-chip" title="Channel: until end of turn, pay 1 life to add {C}" onClick={(e) => { e.stopPropagation(); onChannel(); }}>1 life → {'{C}'}</button> : null}{(pl.companion ?? []).map((id) => s.objects[id] && <button key={id} type="button" class={`companion-chip ${cardProps.playable?.has(id) ? 'playable' : ''}`} title={`Companion: ${getDef(s.objects[id].def).name}. {3}: put it into your hand (as a sorcery).`} onClick={(e) => { e.stopPropagation(); cardProps.onClick(id, e as unknown as MouseEvent); }} onMouseEnter={() => cardProps.onHover?.(s.objects[id].def)}>{getDef(s.objects[id].def).name}</button>)}{(pl.emblems ?? []).map((em) => <span key={em.id} class="monarch emblem" title={`Emblem (${getDef(em.def).name.replace(/ emblem$/, '')}): ${getDef(em.def).text ?? ''}`}>🎖️</span>)}{s.active === p ? <span class="turn-dot" title="Their turn" /> : null}{s.active === p && s.dayNight ? <span class="monarch" title={s.dayNight === 'day' ? 'Day: if the active player casts no spells this turn, it becomes night' : 'Night: if the active player casts two or more spells this turn, it becomes day'}>{s.dayNight === 'day' ? '☀️' : '🌙'}</span> : null}<span class="hand-count" title={`${pl.hand.length} ${pl.hand.length === 1 ? 'card' : 'cards'} in hand`}>✋{pl.hand.length}</span></div>
        <div class="mana-pool" title="Floating mana (empties at the end of each step)">
          {(['W', 'U', 'B', 'R', 'G', 'C'] as const).map((k) => (
            <span key={k} class={`mana-sym ${k.toLowerCase()} ${shown[k] ? '' : 'zero'} ${onMana && shown[k] > 0 && useful?.(k) ? 'spendable' : ''}`}
            onClick={onMana ? (e) => { e.stopPropagation(); onMana(k); } : undefined} title={onMana ? 'Click to spend one' : undefined}><i />{shown[k]}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function Half({ s, p, side, viewer, cardProps, onPlayer, onZone }: {
  s: GameState; p: PlayerId; side: 'top' | 'bottom'; viewer: PlayerId; cardProps: CardProps;
  onPlayer: (p: PlayerId) => void; onZone: (z: 'graveyard' | 'exile') => void;
}) {
  return (
    <div class={`half ${side}`}>
      <Field s={s} p={p} side={side} cardProps={cardProps} />
      <Piles s={s} p={p} viewer={viewer} cardProps={cardProps} onZone={onZone} />
    </div>
  );
}

/** Your hand: fanned along the bottom edge, or raised (straight, bigger, all in view). The cards glide between the two. */
/** Room kept beside the hand: your life badge (and the scroll arrow) on the left, the same on the right. */
const HAND_SIDE = 240;
function Hand({ s, p, cardProps, mulligan, onPlay }: { s: GameState; p: PlayerId; cardProps: CardProps; mulligan: boolean; onPlay?: (id: ObjId, x: number, y: number) => void }) {
  const ids = s.players[p].hand; // exiled cards you may play stay in exile, outlined there
  // Your own order, by dragging cards within the hand; new cards go on the right.
  const [order, setOrder] = useState<ObjId[]>([]);
  const sorted = useMemo(() => [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))], [order, ids.join(',')]);
  // More cards than fit across the table: only a stretch of them shows, with an arrow at each end.
  const portrait = usePortrait();
  const [fits, setFits] = useState(99);
  const [from, setFrom] = useState(0);
  // Dragging a card up out of the hand plays it (see dragPlay); a short press is still a click.
  const drag = useRef<{ id: ObjId; x: number; y: number; moved: boolean } | null>(null);
  const swallowClick = useRef(false);
  const lastScroll = useRef(0);
  const [ghost, setGhost] = useState<{ id: ObjId; x: number; y: number; w: number } | null>(null);
  const dragHandlers = (id: ObjId) => ({
    // The drag follows the pointer on the whole window rather than through pointer capture: capturing
    // on press retargets the click to the fan wrapper, so a plain click (e.g. choosing a card to
    // discard) never reached the card; and a quick flick can leave the card before its first move.
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0) return;
      const el = e.currentTarget as HTMLElement;
      const d = { id, x: e.clientX, y: e.clientY, moved: false };
      drag.current = d;
      const move = (ev: PointerEvent) => {
        if (drag.current !== d) return;
        if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 10) return;
        if (!d.moved) getSelection()?.removeAllRanges();
        d.moved = true;
        const w = el.querySelector('.card')?.getBoundingClientRect().width ?? 120;
        setGhost({ id, x: ev.clientX, y: ev.clientY, w: Math.min(w, 160) });
        if (!abovehand(ev.clientY)) live.current.place(id, ev.clientX, ev.clientY);
      };
      const done = (ev: PointerEvent) => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', done);
        removeEventListener('pointercancel', done);
        if (drag.current !== d) return;
        drag.current = null;
        setGhost(null);
        if (!d.moved || ev.type === 'pointercancel') return;
        swallowClick.current = true; // the click that follows a drag isn't a click
        setTimeout(() => { swallowClick.current = false; }, 0);
        if (abovehand(ev.clientY)) live.current.onPlay?.(d.id, ev.clientX, ev.clientY);
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', done);
      addEventListener('pointercancel', done);
    },
  });
  const [raised, setRaised] = useState(mulligan);
  const fan = useRef<HTMLDivElement>(null);
  const paged = !raised && !mulligan && !portrait && sorted.length > fits;
  const start = paged ? Math.max(0, Math.min(from, sorted.length - fits)) : 0;
  const shown = paged ? sorted.slice(start, start + fits) : sorted;
  const n = shown.length;
  const mid = (n - 1) / 2;
  const spread = Math.min(5, 34 / Math.max(1, n));
  const sag = Math.min(1.6, 34 / Math.max(1, mid) ** 2); // the outer cards of a wide hand don't sink off the screen
  const scroll = (by: number) => setFrom(Math.max(0, Math.min(sorted.length - fits, start + by)));
  const arrow = (side: 'left' | 'right', hidden: number, cards: ObjId[]) => hidden > 0 && (
    <button class={`hand-arrow ${side} ${cards.some((id) => cardProps.highlight.has(id)) ? 'hl' : ''}`} onClick={() => scroll((side === 'left' ? -1 : 1) * Math.max(1, fits - 2))}
      title={`${hidden} more`} aria-label={`${hidden} more cards to the ${side}`}>{side === 'left' ? '‹' : '›'}<small>{hidden}</small></button>
  );
  // How many overlapping cards fit between the life badge and the same room on the right.
  useLayoutEffect(() => {
    const table = fan.current?.parentElement;
    if (!table) return;
    const measure = () => {
      const w = fan.current?.querySelector<HTMLElement>('.fan-card')?.offsetWidth;
      if (w && !fan.current!.classList.contains('raised')) setFits(Math.max(4, Math.floor((table.clientWidth - 2 * HAND_SIDE - w) / (w * 0.72)) + 1));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(table);
    measure();
    return () => ro.disconnect();
  }, [raised, sorted.length > 0]);
  /** A dragged card takes the place in the hand it's held over; held at an arrow, the hand scrolls. */
  const place = (id: ObjId, x: number, y: number) => {
    const box = fan.current;
    if (!box) return;
    const els = Array.from(box.querySelectorAll<HTMLElement>('.fan-card'));
    const r = box.getBoundingClientRect();
    if (paged && performance.now() - lastScroll.current > 300) {
      const first = els[0], last = els[els.length - 1];
      const by = x < r.left + first.offsetLeft && start > 0 ? -1 : x > r.left + last.offsetLeft + last.offsetWidth && start + n < sorted.length ? 1 : 0;
      if (by) { lastScroll.current = performance.now(); scroll(by); }
    }
    // Places as laid out (offsetLeft/Top), not as drawn: a card sliding or lifted doesn't count as elsewhere.
    let at = start;
    for (const el of els) {
      if (Number(el.dataset.key) === id) continue;
      const left = r.left + el.offsetLeft, top = r.top + el.offsetTop;
      if (raised && y > top + el.offsetHeight) at++;
      else if ((!raised || y >= top) && x > left + el.offsetWidth / 2) at++;
    }
    const rest = sorted.filter((k) => k !== id);
    const next = [...rest.slice(0, at), id, ...rest.slice(at)];
    if (next.join(',') !== sorted.join(',')) { slideFrom.current = new Map(els.map((el) => [el.dataset.key!, [el.offsetLeft, el.offsetTop]])); setOrder(next); }
  };
  // The others slide over to make room.
  const slideFrom = useRef<Map<string, [number, number]> | null>(null);
  useLayoutEffect(() => {
    const was = slideFrom.current;
    slideFrom.current = null;
    if (!was || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    fan.current?.querySelectorAll<HTMLElement>('.fan-card').forEach((el) => {
      const a = was.get(el.dataset.key!);
      if (a && (a[0] !== el.offsetLeft || a[1] !== el.offsetTop)) el.animate([{ translate: `${a[0] - el.offsetLeft}px ${a[1] - el.offsetTop}px` }, { translate: '0 0' }], { duration: 160, easing: 'ease-out' });
    });
  }, [order]);
  const live = useRef({ place, onPlay });
  live.current = { place, onPlay: mulligan ? undefined : onPlay };
  const abovehand = (y: number) => y < Math.min(fan.current?.getBoundingClientRect().top ?? innerHeight, innerHeight - 160);
  // A card arriving in hand (a draw): the fan opens a gap for it smoothly, then the card flies in
  // from the library (flyCard) and settles there. No bounce afterwards.
  const seen = useRef<Set<ObjId> | null>(null);
  useLayoutEffect(() => {
    const prev = seen.current;
    seen.current = new Set(ids);
    if (prev && ids.some((id) => !prev.has(id))) setFrom(Infinity); // scroll to a card just drawn
    if (!prev || mulligan || raised || !fan.current) return;
    for (const id of ids) {
      if (prev.has(id)) continue;
      const slot = fan.current.querySelector<HTMLElement>(`.fan-card[data-key="${id}"]`);
      if (!slot) continue;
      const to = getComputedStyle(slot).marginLeft;
      const w = slot.getBoundingClientRect().width;
      slot.animate([{ marginLeft: `${-w}px` }, { marginLeft: to }], { duration: 380, easing: 'ease-out' });
      // With reduced motion there's no flight from the library (flyCard skips it), so the card itself
      // slides up into its place instead of just appearing.
      const card = slot.querySelector<HTMLElement>('.card');
      if (card && matchMedia('(prefers-reduced-motion: reduce)').matches) {
        card.animate([{ transform: 'translateY(45%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, delay: 150, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'backwards' });
      }
    }
  }, [ids.join(',')]); // deciding whether to keep: the hand starts raised
  const before = useRef<Map<string, { cx: number; cy: number; w: number }> | null>(null);
  const toggle = (to = !raised) => {
    // Remember where every card is, so after the switch each one can slide from there to its new spot.
    const m = new Map<string, { cx: number; cy: number; w: number }>();
    fan.current?.querySelectorAll<HTMLElement>('.fan-card').forEach((el) => {
      const r = el.getBoundingClientRect(); // a rotated card's box is bigger than the card: keep its center and real width
      m.set(el.dataset.key!, { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: el.offsetWidth });
    });
    before.current = m;
    setRaised(to);
  };
  // The button sits beside your life badge; ↑ / ↓ raise and lower the hand too.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setSlot(document.querySelector<HTMLElement>('.badge-slot.bottom')); }, []);
  useEffect(() => {
    if (mulligan || !n) return;
    const f = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'ArrowUp' && !raised) { e.preventDefault(); toggle(true); }
      if (e.key === 'ArrowDown' && raised) { e.preventDefault(); toggle(false); }
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  });
  // Raise for the keep-or-mulligan decision; lower once the hand is kept.
  const wasMulligan = useRef(mulligan);
  useLayoutEffect(() => {
    if (wasMulligan.current === mulligan) return;
    wasMulligan.current = mulligan;
    toggle(mulligan);
  }, [mulligan]);
  useLayoutEffect(() => {
    const m = before.current;
    before.current = null;
    if (!m || !fan.current) return;
    const box = fan.current;
    box.classList.add('animating'); // no hover lift and above the badges while the cards travel
    setTimeout(() => box.classList.remove('animating'), 320);
    box.querySelectorAll<HTMLElement>('.fan-card').forEach((el) => {
      const a = m.get(el.dataset.key!);
      if (!a || !el.offsetWidth) return;
      // Where the card sits untransformed in its new place, and the point it scales/rotates around.
      const final = el.style.transform || 'none';
      el.style.transform = 'none';
      const r = el.getBoundingClientRect();
      el.style.transform = final;
      const cs = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat);
      const ox = r.left + cs[0], oy = r.top + cs[1];
      const bx = r.left + r.width / 2, by = r.top + r.height / 2;
      const k = a.w / el.offsetWidth;
      // translate(d) scale(k) about the origin puts this card's center exactly where the old one was.
      const dx = a.cx - ox - k * (bx - ox), dy = a.cy - oy - k * (by - oy);
      el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${k})` }, { transform: final }],
        { duration: 300, easing: 'cubic-bezier(.2,.8,.3,1)' });
    });
  }, [raised]);
  return (
    <>
      {n > 0 && !mulligan && slot && createPortal(
        <button class={`hand-toggle ${raised ? 'on' : ''}`} onClick={() => toggle()} title={raised ? 'Lower your hand (↓)' : 'Raise your hand so every card is in view (↑)'} aria-label={raised ? 'Lower hand' : 'Raise hand'}>
          <span class="hand-toggle-caret" aria-hidden="true" />
        </button>,
        slot,
      )}
      {ghost && s.objects[ghost.id] && <div class="hand-drag-ghost" style={{ left: ghost.x, top: ghost.y, width: ghost.w }}>
        <img src={getDef(s.objects[ghost.id].def).image} alt="" draggable={false} />
      </div>}
      <div ref={fan} class={`hand-fan ${raised ? 'raised' : ''}`} data-pile={`${p}-hand`} style={{ '--n': n } as Record<string, number>}
        onWheel={paged ? (e) => { const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; if (Math.abs(d) > 3 && e.timeStamp - lastScroll.current > 70) { lastScroll.current = e.timeStamp; scroll(Math.sign(d)); } } : undefined}
        onClickCapture={(e) => { if (swallowClick.current) { e.stopPropagation(); e.preventDefault(); } }}>
        {shown.map((id, i) => (
          <div class={`fan-card ${ghost?.id === id ? 'dragging' : ''}`} key={id} data-key={id} {...dragHandlers(id)}
            style={{ transform: raised ? 'none' : `rotate(${(i - mid) * spread}deg) translateY(${Math.abs(i - mid) ** 2 * sag}px)`, zIndex: i }}>
            <Card id={id} p={cardProps} size="hand" />
          </div>
        ))}
        {paged && arrow('left', start, sorted.slice(0, start))}
        {paged && arrow('right', sorted.length - start - n, sorted.slice(start + n))}
      </div>
    </>
  );
}

function OppHand({ s, p, show, cardProps, onPlayer }: { s: GameState; p: PlayerId; show: boolean; cardProps: CardProps; onPlayer: (p: PlayerId) => void }) {
  // While a player can be targeted, clicking their hand targets them.
  const targetable = !!cardProps.playerTargets?.has(p);
  const ids = s.players[p].hand;
  const n = ids.length;
  const mid = (n - 1) / 2;
  const spread = Math.min(5, 34 / Math.max(1, n));
  return (
    <div class={`opp-fan ${targetable ? 'hl' : ''}`} data-pile={`${p}-hand`} title={targetable ? 'Click to target' : undefined}
      onClickCapture={targetable ? (e) => { e.stopPropagation(); onPlayer(p); } : undefined}>
      {ids.map((id, i) => (
        <div class="fan-card" key={id} style={{ transform: `rotate(${(mid - i) * spread}deg) translateY(${-(Math.abs(i - mid) ** 2) * 1.6}px)`, zIndex: i }}>
          {show ? <Card id={id} p={cardProps} size="hand" />
            // Cards you've seen there (Thoughtseize, Gitaxian Probe...) stay face up until the hand is mixed with the library.
            : s.objects[id]?.memory?.known ? <div class="known-card" title="Seen in their hand" onMouseEnter={() => cardProps.onHover?.(s.objects[id].def)}><Card id={id} p={{ ...cardProps, onClick: () => {} }} size="hand" /></div>
            : <div class="card back hand" data-hid={id} /* not data-id: never shown face up */ />}
        </div>
      ))}
    </div>
  );
}

/** Split an attacker's damage among its blockers (and the player, with trample). */
/** The card size and columns that fit n cards (fanned, name bars showing) into a w × h box, as big as possible. */
function libraryLayout(n: number, w: number, h: number): { lw: number; per: number } {
  const ratio = 88 / 63, strip = 0.16, gap = 10;
  let best = { lw: 0, per: Math.max(1, n) };
  for (let cols = 1; cols <= Math.max(1, n); cols++) {
    const per = Math.ceil(n / cols);
    const byW = (w - (cols - 1) * gap) / cols;
    const byH = h / (ratio * (1 + strip * (per - 1)));
    const lw = Math.min(byW, byH, 150);
    if (lw > best.lw) best = { lw, per };
  }
  return { lw: Math.floor(best.lw), per: best.per };
}

/** A library search: the whole library, top to bottom, fanned in columns like the graveyard, in a window
 *  over the table sized so every card fits without scrolling. Cards you can't choose are dimmed; picked
 *  cards stay lifted in front and glow yellow. */
function LibrarySearch({ s, q, lib: owner, name, picked, ok, toggle, onConfirm }: {
  s: GameState; q: Extract<Question, { kind: 'objects' }>; lib: PlayerId; name: string; picked: ObjId[]; ok: boolean;
  toggle: (id: ObjId) => void; onConfirm: () => void;
}) {
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const f = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener('resize', f);
    return () => removeEventListener('resize', f);
  }, []);
  // Cards you can choose come first (sorted by name), then the rest of the library.
  const all = s.players[owner].library.filter((id) => s.objects[id]);
  const byName = (a: ObjId, b: ObjId) => getDef(s.objects[a].def).name.localeCompare(getDef(s.objects[b].def).name);
  const lib = [...all.filter((id) => q.options.includes(id)).sort(byName), ...all.filter((id) => !q.options.includes(id)).sort(byName)];
  // The window takes up to 94% × 92% of the screen; its title and button row take ~110px.
  const { lw, per } = libraryLayout(lib.length, Math.min(size.w * 0.94, 1400) - 40, size.h * 0.92 - 110);
  const cols = Array.from({ length: Math.ceil(lib.length / per) }, (_, i) => lib.slice(i * per, (i + 1) * per));
  const range = q.min === q.max ? `${q.max}` : q.min === 0 ? `up to ${q.max}` : `${q.min}–${q.max}`;
  return createPortal(
    <div class="lib-overlay" onClick={(e) => e.stopPropagation()}>
      <div class="prompt lib-window">
        <div class="ptitle">{name}</div><div class="small"><SymText text={q.prompt} /></div>
        {!q.options.length && <div class="muted small">No cards match.</div>}
        <div class="lib-search" style={{ '--lw': `${lw}px` } as Record<string, string>}>
          {cols.map((col, c) => (
            <div class="lib-col" key={c}>
              {col.map((id, i) => {
                const can = q.options.includes(id);
                const isPicked = picked.includes(id);
                // A choosable card's hover/click area runs down over the dimmed cards below it, to the next choosable one.
                let reach = 1;
                if (can) while (i + reach < col.length && !q.options.includes(col[i + reach])) reach++;
                return (
                  <div key={id} class={`lib-item ${can ? 'can' : 'dim'} ${isPicked ? 'picked' : ''}`} title={getDef(s.objects[id].def).name}
                    style={{ '--reach': reach } as Record<string, number>}
                    onClick={(e) => { e.stopPropagation(); if (can && (isPicked || picked.length < q.max || q.max === 1)) toggle(id); }}>
                    <MiniPileCard s={s} id={id} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div class="row"><button class="primary" disabled={!ok} onClick={onConfirm}>Confirm ({picked.length})</button><span class="muted small">Choose {range}</span></div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * While casting a "damage divided as you choose" spell: a 0 with − and + on each chosen target, and the
 * running total (Fire Covenant: the life you'll pay; Pyrokinesis: how much of its 4 is left).
 */
function DivideTickers({ s, build, life, onChange }: { s: GameState; build: Build; life: number; onChange: (b: Build) => void }) {
  const st = divideStatus(build, life)!;
  const list = build.targets[build.step];
  const [hosts, setHosts] = useState<(HTMLElement | null)[]>([]);
  const listKey = list.map(key).join(',');
  useEffect(() => {
    const find = () => setHosts(list.map((t) => document.querySelector<HTMLElement>(t.kind === 'object' ? `.tablewrap [data-id="${t.id}"]` : `.player-badge[data-player="${t.id}"]`)));
    find();
    const id = setInterval(find, 500);
    return () => clearInterval(id);
  }, [listKey]);
  const bump = (i: number, d: number) => {
    const k = key(list[i]);
    const next = Math.max(0, (build.divide?.[k] ?? 0) + d);
    if (d > 0 && st.sum >= st.max) return;
    onChange({ ...build, divide: { ...build.divide, [k]: next } });
  };
  return (
    <div class="divide-status">
      {st.total !== null
        ? <b>{st.sum} of {st.total} damage assigned{st.sum < st.total ? `: ${st.total - st.sum} left` : ''}</b>
        : <b>X = {st.sum}: you'll pay {st.sum} life</b>}
      <span class="muted small"> Click targets, then set each one's damage with − and +. Targets left at 0 aren't targeted.</span>
      {list.map((t, i) => hosts[i] && createPortal(
        <div class={`dmg-ticker ${t.kind === 'player' ? 'on-player' : ''}`} key={key(t)} onClick={(e) => e.stopPropagation()}>
          <button onClick={() => bump(i, -1)} disabled={st.amounts[i] === 0} aria-label="Less damage">−</button>
          <b>{st.amounts[i]}</b>
          <button onClick={() => bump(i, 1)} disabled={st.sum >= st.max} aria-label="More damage">+</button>
        </div>,
        hosts[i]!,
      ))}
    </div>
  );
}

function DividePrompt({ s, q, name, onAnswer }: { s: GameState; q: Extract<Question, { kind: 'divide' }>; name: string; onAnswer: (v: unknown) => void }) {
  // Start from lethal damage to each blocker in order, the rest on the last one.
  const start = (): number[] => {
    const out = q.options.map(() => 0);
    let left = q.total;
    const last = q.mustKillFirst ? q.options.length - 1 : q.options.length - 1;
    q.options.forEach((_, i) => { const k = i === last ? left : Math.min(left, q.lethal[i]); out[i] = k; left -= k; });
    return out;
  };
  const [split, setSplit] = useState<number[]>(start);
  const used = split.reduce((a, b) => a + b, 0);
  const killedAll = q.lethal.slice(0, -1).every((l, i) => split[i] >= l);
  const ok = used === q.total && split.every(n => n >= (q.minimum ?? 0)) && (!q.mustKillFirst || split[split.length - 1] === 0 || killedAll);
  const bump = (i: number, d: number) => {
    const next = [...split];
    next[i] = Math.max(0, next[i] + d);
    if (next.reduce((a, b) => a + b, 0) > q.total) return;
    setSplit(next);
  };
  // The +/− tickers sit on the cards themselves (and on the player's badge for trample).
  const [hosts, setHosts] = useState<(HTMLElement | null)[]>([]);
  useEffect(() => {
    const find = () => setHosts(q.options.map((t) => document.querySelector<HTMLElement>(t.kind === 'object' ? `.tablewrap [data-id="${t.id}"]` : `.player-badge[data-player="${t.id}"]`)));
    find();
    const id = setInterval(find, 500); // cards can re-render; keep the tickers attached
    return () => clearInterval(id);
  }, [q]);
  const left = q.total - used;
  return (
    <div class="prompt">
      <div class="ptitle">{name}</div><div class="small"><SymText text={q.prompt} /></div>
      <div class="muted small">{left ? `${left} damage left to assign: use + and − on each card.` : q.mustKillFirst && !ok ? 'Each blocker needs lethal damage before any goes to the player.' : 'All damage assigned.'}</div>
      <div class="row"><button class="primary" disabled={!ok} onClick={() => onAnswer(split)}>Confirm</button></div>
      {q.options.map((t, i) => hosts[i] && createPortal(
        <div class={`dmg-ticker ${t.kind === 'player' ? 'on-player' : ''}`} key={i} onClick={(e) => e.stopPropagation()} title={t.kind === 'object' ? `${q.lethal[i]} is lethal` : undefined}>
          <button onClick={() => bump(i, -1)} disabled={split[i] === 0} aria-label="Less damage">−</button>
          <b>{split[i]}</b>
          <button onClick={() => bump(i, 1)} disabled={used >= q.total} aria-label="More damage">+</button>
        </div>,
        hosts[i]!,
      ))}
    </div>
  );
}

/** The life total. Each change flashes the whole badge (red and a shake for damage or loss, green for a gain),
 *  pulses the number, and floats a big −N / +N up from it. */
function LifeTotal({ life }: { life: number }) {
  const last = useRef(life);
  const [pops, setPops] = useState<{ key: number; d: number }[]>([]);
  useEffect(() => {
    const d = life - last.current;
    last.current = life;
    if (!d) return;
    const key = Date.now() + Math.random();
    setPops((p) => [...p, { key, d }]);
    setTimeout(() => setPops((p) => p.filter((x) => x.key !== key)), 2200);
  }, [life]);
  const latest = pops[pops.length - 1];
  const dir = latest ? (latest.d < 0 ? 'down' : 'up') : '';
  return (
    <>
      {/* Keyed so a new change restarts the animations. */}
      {latest && <span key={`f${latest.key}`} class={`life-flash ${dir}`} />}
      <div key={latest ? `l${latest.key}` : 'l'} class={`life ${latest ? `hit ${dir}` : ''}`} title="Life">
        {life}
        {pops.map((p) => <span key={p.key} class={`life-pop ${p.d < 0 ? 'down' : 'up'}`}>{p.d < 0 ? `−${-p.d}` : `+${p.d}`}</span>)}
      </div>
    </>
  );
}

/** The end of the game: who won and how, both players' final life, and what next. */
/**
 * After an online game: a rematch with the same decks where both players may sideboard first (games
 * themselves start as brought). Not for Four Deck Sealed games: the event starts its own next game.
 */
function NextGame({ ctl }: { ctl: Controller }) {
  const [asked, setAsked] = useState(false);
  const next = ctl.next ?? null;
  const go = () => {
    if (!next) return;
    rememberOnline({ id: next.id, token: next.token, created: new Date().toISOString() });
    location.hash = `g=${next.id}&s=${next.token}`;
  };
  useEffect(() => { if (asked && next) go(); }, [asked, next?.id]);
  if (ctl.kind !== 'online' || ctl.event || ctl.seat === null || !ctl.requestNextGame) return null;
  if (next && !asked) return <button class="primary" onClick={go} title="Your opponent started a rematch">Join the next game</button>;
  return <button disabled={asked} onClick={() => { setAsked(true); ctl.requestNextGame!(); }} title="Same decks; both of you can sideboard before it starts">{asked ? 'Starting…' : 'Next game (sideboard)'}</button>;
}

function GameResult({ s, winner, you, online, onLook, onQuit, next }: {
  s: GameState; winner: PlayerId | null; you: PlayerId | null; online: boolean; onLook: () => void; onQuit: () => void; next?: preact.ComponentChildren;
}) {
  const loser = winner === null ? null : (winner === 0 ? 1 : 0) as PlayerId;
  const title = winner === null ? 'A draw' : you !== null ? (winner === you ? 'You win!' : `${s.players[winner].name} wins`) : `${s.players[winner].name} wins!`;
  const how = (() => {
    if (loser === null) return 'Both players lost at once.';
    const l = s.players[loser];
    if (s.log.some((x) => x.endsWith(`${l.name} concedes`))) return `${l.name} conceded.`;
    if (l.life <= 0) return `${l.name} was brought to ${l.life} life.`;
    if (l.drewFromEmpty) return `${l.name} had to draw from an empty library.`;
    return `${l.name} lost the game.`;
  })();
  return (
    <div class="result-backdrop">
      <div class="result" role="dialog" aria-label={title}>
        <img class="result-art" src={winner === null ? `${ART}ring.png` : `${ART}hoard.jpg`} alt="" />
        <div class="result-body">
          <div class="result-title">{title}</div>
          <img class="result-orn" src={`${ART}band.png`} alt="" />
          <div class="result-how">{how}</div>
          <div class="result-lives">
            {s.players.map((pl) => (
              <div key={pl.id} class={`result-life ${pl.id === winner ? 'won' : ''}`}>
                <div class="result-num">{pl.life}</div>
                <div class="result-name">{pl.name}{pl.id === winner ? ' · winner' : ''}</div>
              </div>
            ))}
          </div>
          <div class="result-turn">After {Math.ceil(s.turn / 2)} turn{s.turn <= 2 ? '' : 's'}</div>
          <div class="row">
            <button class="primary" onClick={onQuit}>{online ? 'Leave game' : 'New game'}</button>
            {next}
            <button onClick={onLook}>Look at the table</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The phase bar. The small marks above / below each step are your stops for your turn / your opponent's. */
function Phases({ s, stops, onToggle }: { s: GameState; stops: PhaseStops; onToggle: (side: 'mine' | 'theirs', step: Step) => void }) {
  // Where the bar is too wide for the screen (phones) it scrolls sideways: keep the current step in the middle.
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const band = bar.current?.parentElement;
    const on = bar.current?.querySelector<HTMLElement>('.on');
    if (!band || band.scrollWidth <= band.clientWidth + 1) return;
    const left = on ? on.offsetLeft - band.clientWidth / 2 + on.offsetWidth / 2 : 0;
    band.scrollTo({ left, behavior: 'smooth' });
  }, [s.step, s.turn]);
  return (
    <div class="phases" ref={bar}>
      <span class="turn">Turn {Math.ceil(s.turn / 2)} · {s.players[s.active].name}</span>
      {STOP_STEPS.map((st) => (
        <span key={st} class={`phase ${s.step === st || (st === 'combatDamage' && s.step === 'firstStrikeDamage') ? 'on' : ''}`}>
          <i class={`stop mine ${stops.mine.includes(st) ? 'set' : ''}`} title={`${stops.mine.includes(st) ? 'Stops' : "Doesn't stop"} here on your turn (click to change)`}
            onClick={(e) => { e.stopPropagation(); onToggle('mine', st); }} />
          {STEP_LABEL[st]}
          <i class={`stop theirs ${stops.theirs.includes(st) ? 'set' : ''}`} title={`${stops.theirs.includes(st) ? 'Stops' : "Doesn't stop"} here on your opponent's turn (click to change)`}
            onClick={(e) => { e.stopPropagation(); onToggle('theirs', st); }} />
        </span>
      ))}
    </div>
  );
}

function Prompt({ s, ui, setUi, build, act, viewer, decider, canAct, onPassTurn, onStopSkip, submit, paying, payReady, onCancelPay, onConfirmPay, payLeft, onShowResult }: {
  s: GameState; ui: UIState; setUi: (u: UIState) => void; build: Build | null;
  act: (p: PlayerId, a: Action) => boolean; viewer: PlayerId; decider: PlayerId; canAct: boolean; onPassTurn: () => void;
  /** While "pass until next turn" is on: turn it off. */ onStopSkip?: () => void;
  submit: (b: Build) => void; paying: Build | null; payReady: boolean; onCancelPay: () => void; onConfirmPay: () => void;
  payLeft: ManaCost | null; onShowResult: () => void;
}) {
  const pend = s.pending;
  const name = s.players[decider].name;
  if (!canAct && pend && pend.kind !== 'gameOver' && !build) {
    const what = pend.kind === 'attackers' ? 'choosing attackers' : pend.kind === 'blockers' ? 'choosing blockers'
      : pend.kind === 'question' ? pend.question.prompt.replace(/^Opponent is deciding: /, '') : s.stack.length ? 'deciding whether to respond' : `playing (${STEP_LABEL[s.step]})`;
    return (
      <div class="prompt waiting">
        <div class="ptitle">Waiting for {name}…</div><div class="muted small"><SymText text={what} /></div>
        {/* Changed your mind about "pass until next turn" while they think: your stops apply again. */}
        {onStopSkip && <div class="row"><button class="tiny" onClick={onStopSkip} title="Your stops apply again for the rest of this turn">Stop passing until next turn</button></div>}
      </div>
    );
  }
  if (paying && !build) {
    return (
      <div class="prompt building">
        <div class="ptitle"><SymText text={paying.label} /></div>
        {!payReady && payLeft && <div>Pay <SymText text={costText(payLeft)} />: tap lands, or click floating mana by your name.</div>}
        <div class="row">
          {payReady && <button class="primary" onClick={onConfirmPay}>Confirm</button>}
          <button onClick={onCancelPay}>Cancel</button>
        </div>
      </div>
    );
  }
  if (build) {
    const need = buildNeed(build);
    const spec = build.specs[build.step];
    if (need === 'color') {
      // Just the mana symbols to pick from.
      const second = !!build.pair && build.action.type === 'activate' && !!build.action.color;
      const comboAt = build.combo && build.action.type === 'activate' ? (build.action.color ? 1 + (build.action.colors?.length ?? 0) : 0) : -1; // which mana of a combo
      const pick = (c: ManaType) => {
        const act = build.action as Extract<Action, { type: 'activate' }>;
        const b = { ...build, action: comboAt > 0 ? { ...act, colors: [...(act.colors ?? []), c] } : { ...build.action, ...(second ? { color2: c } : { color: c }) } } as Build;
        if (buildNeed(b) === 'ready') submit(b); else setUi({ ...ui, build: b });
      };
      return (
        <div class="prompt building color-pick">
          <span class="color-label">{comboAt >= 0 ? `Mana ${comboAt + 1} of ${build.combo}:` : build.pair ? (second ? 'Second mana:' : 'First mana:') : 'Choose:'}</span>
          {build.colors!.map((c) => <button key={c} class={`mana-btn mana-sym ${c.toLowerCase()}`} onClick={() => pick(c)} title={c}><i /></button>)}
          <button class="tiny color-cancel" onClick={() => setUi({ ...ui, build: null })} title="Cancel">✕</button>
        </div>
      );
    }
    return (
      <div class="prompt building">
        <div class="ptitle"><SymText text={build.label} /></div>
        {need === 'sacrifice' && <div>{build.sac!.prompt}{build.crew !== undefined ? ` (so far ${build.crewSum ?? 0})` : `: click ${build.sac!.count === 1 ? 'one' : build.sac!.count} of your highlighted ${build.sac!.zone === 'hand' ? 'cards in hand' : 'permanents'}`}.</div>}
        {need === 'escape' && <div><b>Exile {build.escape} other cards from your graveyard</b> <span class="muted">({build.escapeExile?.length ?? 0} of {build.escape})</span></div>}
        {need === 'targets' && spec.divide && <DivideTickers s={s} build={build} life={s.players[viewer].life} onChange={(b) => setUi({ ...ui, build: b })} />}
        {need === 'targets' && (() => {
          const g = targetGuidance(s, viewer, build);
          const extra = [g.count, g.step].filter(Boolean).join(' · ');
          return <div><b>{g.title}</b>{extra && <span class="muted"> ({extra})</span>}<div class="muted">{g.where}</div></div>;
        })()}
        <div class="row">
          {need === 'targets' && build.targets[build.step].length >= (spec.min ?? 1) && (divideStatus(build, s.players[viewer].life)?.ok ?? true) && (
            <button class="primary" onClick={() => {
              let b = { ...build, step: build.step + 1 };
              while (buildNeed(b) === 'targets' && skippableStep(s, viewer, b)) b = { ...b, step: b.step + 1 };
              if (buildNeed(b) === 'ready') submit(b); else setUi({ ...ui, build: b });
            }}>Done choosing</button>
          )}
          <button onClick={() => setUi({ ...ui, build: null })}>Cancel</button>
        </div>
      </div>
    );
  }
  if (!pend) return <div class="prompt" />;
  switch (pend.kind) {
    case 'gameOver':
      return null; // the game-over panel sits in the middle of the table instead

    case 'priority':
      return (
        <div class="prompt">
          <div class="ptitle">{turnTitle(s, decider)}</div>
          {decider !== viewer && <div class="muted small">{name} to act</div>}
          <div class="small"><SymText text={prioritySituation(s, decider)} /></div>
          <div class="row">
            <button class="primary" onClick={() => act(decider, { type: 'pass' })}>Pass</button>
            <button onClick={onPassTurn} title="Pass everything until the next turn starts">Pass until next turn</button>
          </div>
        </div>
      );
    case 'attackers':
      return (
        <div class="prompt bare">
          <div class="row">
            {/* Like Arena: the first press (or Space) sends everyone forward, the second confirms. */}
            {ui.attackers.length
              ? <button class="primary" onClick={() => act(decider, attackAction(ui))}>Attack with {ui.attackers.length}</button>
              : <button class="primary" onClick={() => setUi({ ...ui, attackers: [...pend.options], lastAttacker: null })}>Attack with all</button>}
            {ui.attackers.length
              ? <button onClick={() => setUi({ ...ui, attackers: [], attackAt: {}, lastAttacker: null })}>Clear</button>
              : <button onClick={() => act(decider, attackAction(ui))}>No attack</button>}
          </div>
        </div>
      );
    case 'blockers':
      return (
        <div class="prompt">
          <div class="ptitle">{turnTitle(s, decider)}</div>
          {decider !== viewer && <div class="muted small">{name} to act</div>}
          <div class="small">{attackSummary(s, decider)}</div>
          <div class="muted small">{ui.blocker === null ? (ui.blocks.length ? 'Click a blocker again to take it back.' : 'Click one of your creatures, then the attacker it blocks.') : `Now click the attacker ${getDef(s.objects[ui.blocker].def).name} blocks.`}</div>
          <div class="row"><button class="primary" onClick={() => act(decider, { type: 'block', blocks: ui.blocks })}>{ui.blocks.length ? 'Done blocking' : 'No blocks'}</button></div>
        </div>
      );
    case 'question':
      return <QuestionPrompt s={s} q={pend.question} player={pend.player} ui={ui} setUi={setUi} act={act} />;
  }
}

function QuestionPrompt({ s, q, player, ui, setUi, act }: {
  s: GameState; q: Question; player: PlayerId; ui: UIState; setUi: (u: UIState) => void; act: (p: PlayerId, a: Action) => boolean;
}) {
  const title = (q as { mulligan?: number }).mulligan !== undefined ? `${s.players[player].name}: opening hand` : turnTitle(s, player);
  const answer = (v: unknown) => act(player, { type: 'answer', value: v });
  // Picking a card when only one can be chosen swaps the choice to it.
  const single = q.kind === 'objects' && q.max === 1;
  const toggle = (v: unknown) => {
    // Choosing exactly one thing: the click is the answer (no Confirm).
    if ((q.kind === 'objects' || q.kind === 'targets') && q.max === 1) { setUi({ ...ui, picked: [] }); answer([v]); return; }
    setUi({ ...ui, picked: ui.picked.includes(v) ? ui.picked.filter((x) => x !== v) : single ? [v] : [...ui.picked, v] });
  };
  const noop = { s, highlight: new Set<ObjId>(), selected: new Set<ObjId>(), attacking: new Set<ObjId>(), blocking: new Set<ObjId>(), onClick: () => {} };
  switch (q.kind) {
    case 'yesno':
      if (q.preferNo) return <div class="prompt"><div class="ptitle">{title}</div><div class="small"><SymText text={q.prompt} /></div><div class="row"><button class="primary" onClick={() => answer(false)}>No</button><button onClick={() => answer(true)}>Yes</button></div></div>;
      return <div class="prompt"><div class="ptitle">{title}</div><div class="small"><SymText text={q.prompt} /></div><div class="row"><button class="primary" onClick={() => answer(true)}>{q.mulligan !== undefined ? 'Keep' : 'Yes'}</button><button onClick={() => answer(false)}>{q.mulligan !== undefined ? 'Mulligan' : 'No'}</button></div></div>;
    case 'option': {
      // A number ("pay X life", "Choose X"): a number box instead of a button for each.
      if (q.options.length > 1 && q.options.every((o) => /^\d+$/.test(o))) return <NumberOption name={title} prompt={q.prompt} options={q.options} onAnswer={answer} />;
      const buttons = q.options.map((o, i) => {
        const card = q.cards?.[i] && hasDef(q.cards[i]) ? getDef(q.cards[i]) : null;
        return <button key={i} class={card ? 'option-with-card' : ''} onClick={() => answer(i)}>
          {card && (card.image ? <img class="option-card" src={card.image} alt={card.name} title={card.name} /> : <b class="option-card-name">{card.name}</b>)}
          <span><SymText text={o} /></span>
        </button>;
      });
      // Cards to look at while deciding (Ponder's top three): shown big in the middle of the table.
      if (q.reveal?.length) {
        return (
          <div class="lib-overlay" onClick={(e) => e.stopPropagation()}>
            <div class="prompt lib-window">
              <div class="ptitle">{title}</div><div class="small"><SymText text={q.prompt} /></div>
              <div class="choices reveal-cards">{q.reveal.map((id) => <div key={id} class="choice"><Card id={id} p={noop} size="choice" /></div>)}</div>
              <div class="row center">{buttons}</div>
            </div>
          </div>
        );
      }
      return <div class="prompt"><div class="ptitle">{title}</div><div class="small"><SymText text={q.prompt} /></div><div class="col">{buttons}</div></div>;
    }
    case 'objects': {
      const ok = ui.picked.length >= q.min && ui.picked.length <= q.max;
      // A library search: the whole library, top to bottom, fanned in columns like the graveyard;
      // the cards you can't choose are dimmed; picked cards stay lifted in front and glow yellow.
      if (q.library !== undefined) {
        return <LibrarySearch s={s} q={q} lib={q.library} name={title} picked={ui.picked as ObjId[]} ok={ok} toggle={toggle} onConfirm={() => answer(ui.picked)} />;
      }
      // Cards you can already see and click (your hand, the table, graveyards): pick them right there.
      const onTable = !(q.reveal ?? []).length && q.options.every((id) => {
        const o = s.objects[id];
        return o && (o.zone === 'battlefield' || o.zone === 'graveyard' || o.zone === 'exile' || (o.zone === 'hand' && o.owner === player));
      });
      if (onTable) {
        const inHand = q.options.every((id) => s.objects[id].zone === 'hand');
        const n = q.min === q.max ? (q.min === 1 ? 'a card' : `${q.min} cards`) : `${q.min}–${q.max} cards`;
        return (
          <div class="prompt">
            <div class="ptitle">{title}</div><div class="small"><SymText text={q.prompt} /></div>
            {/* Exactly one card: clicking it is the answer, so there's nothing to confirm. */}
            {!(inHand && q.min === 1 && q.max === 1) && <div>Choose {n} {inHand ? 'from your hand' : 'on the table'}.</div>}
            {!(q.min === 1 && q.max === 1) && <div class="row"><button class="primary" disabled={!ok} onClick={() => answer(ui.picked)}>Confirm{q.max > 1 ? ` (${ui.picked.length})` : ''}</button></div>}
          </div>
        );
      }
      return (
        <div class="prompt">
          <div class="ptitle">{title}</div><div class="small"><SymText text={q.prompt} />{q.min !== q.max ? ` (${q.min}–${q.max})` : ''}</div>
          <div class="choices">
            {q.options.map((id) => (
              <div key={id} class={`choice ${ui.picked.includes(id) ? 'picked' : ''}`} onClick={() => toggle(id)}>
                <Card id={id} p={{ ...noop, onClick: () => toggle(id) }} size="choice" />
              </div>
            ))}
            {(q.reveal ?? []).filter((id) => !q.options.includes(id)).map((id) => <div key={id} class="choice dim"><Card id={id} p={noop} size="choice" /></div>)}
          </div>
          <div class="row"><button class="primary" disabled={!ok} onClick={() => answer(ui.picked)}>Confirm ({ui.picked.length})</button></div>
        </div>
      );
    }
    case 'divide':
      return <DividePrompt s={s} q={q} name={title} onAnswer={answer} />;
    case 'targets': {
      const ok = ui.picked.length >= q.min && ui.picked.length <= q.max;
      return (
        <div class="prompt">
          <div class="ptitle">{title}</div><div class="small"><SymText text={q.prompt} />{q.min !== q.max ? ` (${q.min}–${q.max})` : ''}</div>
          {/* Exactly one: clicking it is the answer. */}
          {!(q.min === 1 && q.max === 1) && <><div>{chooseTargets(q.min, q.max)}</div>
            <div class="row"><button class="primary" disabled={!ok} onClick={() => answer(ui.picked)}>Confirm</button></div></>}
        </div>
      );
    }
  }
}

/**
 * A picked-up card waits at the staging spot beside the stack, large and readable, with what you can
 * do with it. Playing it (after any targets) slides it onto the stack; ✕ puts it back.
 */
function Staging({ s, viewer, id, from, choosing, showManual, onRect, onChoose, onClose }: {
  s: GameState; viewer: PlayerId; id: ObjId; from?: { left: number; top: number; width: number; height: number }; choosing: boolean; showManual: boolean;
  onRect: (r: DOMRect) => void; onChoose: (m: MenuItem) => void; onClose: () => void;
}) {
  const o = s.objects[id];
  const d = getDef(o.def);
  // Cards the engine doesn't automate are played with the manual fixes, so theirs are always offered (and open).
  const manualOk = showManual || !!d.manual;
  const [manual, setManual] = useState(!!d.manual);
  const img = useRef<HTMLDivElement>(null);
  // Remember which card is up here, so playing it flies from its spot on the table.
  useLayoutEffect(() => {
    const el = img.current;
    if (el && !el.getAnimations().length) onRect(el.getBoundingClientRect());
  });
  const items = menuFor(s, viewer, id).filter((m) => menuItemOk(s, viewer, m)); // only what you could do right now
  const casts = items.filter((i) => i.group === 'cast');
  // Hide abilities that would do nothing useful here: anything needing {T} on a tapped card, and the
  // single free mana ability of a land or Treasure (clicking it on the table uses it: see quickMana). One that
  // costs mana (Chromatic Star's {1}) is only reachable from here, so it stays; so does one used from the hand (Spirit Guides).
  const defAbilities = activatedOf(s, o).map((x) => x.ab);
  const onlyMana = o.zone === 'battlefield' && defAbilities.length === 1 && !!defAbilities[0].mana && !defAbilities[0].cost.mana;
  const abilities = items.filter((i) => {
    if (i.group !== 'ability' || i.build?.action.type !== 'activate') return false;
    const ab = defAbilities[i.build.action.ability];
    if (!ab) return false;
    if (o.zone === 'battlefield' && o.tapped && ab.cost.tap) return false;
    if (onlyMana && ab.mana) return false;
    return true;
  });
  const playLabel = (m: MenuItem) => (m.label === 'Cast' ? 'Play' : m.label.replace(/^Cast — /, 'Play: ').replace(/^Cast for /, 'Play for '));
  return (
    <>
      {!choosing && <div class="staging-backdrop" onClick={onClose} />}
      <div class={`staging ${choosing ? 'choosing' : ''}`}>
        <div class="staging-card" ref={img}>
          {d.image ? <img src={d.image} alt={d.name} /> : <div class="textcard big"><b>{d.name}</b><p><SymText text={d.text ?? ''} /></p></div>}
          <button class="staging-close" onClick={onClose} title="Put it back (Esc)">✕</button>
        </div>
        {choosing ? null : (
          <div class="staging-actions">
            {casts.filter((m) => !m.modes).map((m, i) => (m.amounts
              ? <AmountCast key={`c${i}`} item={m} label={playLabel(m)} onChoose={onChoose} />
              : <button key={`c${i}`} class="primary" onClick={() => onChoose(m)}><SymText text={playLabel(m)} /></button>))}
            {[...new Set(casts.flatMap((m) => (m.modes ? [m.modes.key] : [])))].map((k) => <ModePicker key={k} items={casts.filter((m) => m.modes?.key === k)} onChoose={onChoose} />)}
            {abilities.map((m, i) => (m.amounts
              ? <AmountCast key={`a${i}`} item={m} label="Activate" onChoose={onChoose} />
              : <button key={`a${i}`} class="ability-btn" onClick={() => onChoose(m)}><SymText text={m.label} /></button>))}
            {(d.partial || d.manual) && <div class="staging-note warn">⚠ <SymText text={d.partial ?? MANUAL_NOTE} /></div>}
            {manualOk && <button class="manual-toggle" onClick={() => setManual(!manual)}>{manual ? '▾' : '▸'} Manual fixes</button>}
            {manualOk && manual && <div class="card-view-manual">{items.filter((i) => i.group === 'manual').map((m, i) => <button key={i} class="tiny" onClick={() => onChoose(m)}>{m.label}</button>)}</div>}
          </div>
        )}
      </div>
    </>
  );
}

/** A question whose options are numbers: type or step to one of them. */
function NumberOption({ name, prompt, options, onAnswer }: { name: string; prompt: string; options: string[]; onAnswer: (i: number) => void }) {
  const nums = options.map(Number);
  const lo = Math.min(...nums), hi = Math.max(...nums);
  const [v, setV] = useState(nums[0]);
  const set = (n: number) => setV(Math.max(lo, Math.min(hi, Math.floor(n) || 0)));
  const ok = () => { const i = nums.indexOf(v); if (i >= 0) onAnswer(i); };
  return (
    <div class="prompt">
      <div class="ptitle">{name}</div><div class="small"><SymText text={prompt} /> <span class="muted small">({lo}–{hi})</span></div>
      <div class="amount-field">
        <button class="tiny" aria-label="Less" onClick={() => set(v - 1)}>−</button>
        <input type="number" min={lo} max={hi} value={v} onInput={(e) => set(Number((e.target as HTMLInputElement).value))} onKeyDown={(e) => { if (e.key === 'Enter') ok(); }} />
        <button class="tiny" aria-label="More" onClick={() => set(v + 1)}>+</button>
        <button class="primary" disabled={!nums.includes(v)} onClick={ok}>OK</button>
      </div>
    </div>
  );
}

/** Casting with numbers to choose first (X, replicate/multikicker counts): a number box for each, then Play. */
function AmountCast({ item, label, onChoose }: { item: MenuItem; label: string; onChoose: (m: MenuItem) => void }) {
  const { fields, make } = item.amounts!;
  const [vals, setVals] = useState<Record<string, number>>(() => Object.fromEntries(fields.map((f) => [f.key, f.start])));
  const set = (k: string, v: number) => setVals({ ...vals, [k]: Math.max(fields.find((f) => f.key === k)!.min, Math.min(fields.find((f) => f.key === k)!.max ?? 99, Math.floor(v) || 0)) });
  return (
    <div class="amount-cast">
      {fields.map((f) => (
        <label key={f.key} class="amount-field">
          <span>{f.label}</span>
          <button class="tiny" aria-label={`Less ${f.label}`} onClick={() => set(f.key, vals[f.key] - 1)}>−</button>
          <input type="number" min={f.min} max={f.max ?? 99} value={vals[f.key]} onInput={(e) => set(f.key, Number((e.target as HTMLInputElement).value))}
            onKeyDown={(e) => { if (e.key === 'Enter') onChoose(make(vals)); }} />
          <button class="tiny" aria-label={`More ${f.label}`} onClick={() => set(f.key, vals[f.key] + 1)}>+</button>
        </label>
      ))}
      <button class="primary" onClick={() => onChoose(make(vals))}><SymText text={label} /></button>
    </div>
  );
}

/**
 * A spell whose modes combine ("choose three; you may choose the same mode more than once", escalate,
 * Commands): click the modes one at a time (again to repeat one), Z or ↶ takes the last back. Once the
 * picks make a whole combination it's cast; for "one or more" a Cast button appears as soon as they do.
 * Only combinations that could be cast right now (targets available...) are offered.
 */
function ModePicker({ items, onChoose }: { items: MenuItem[]; onChoose: (m: MenuItem) => void }) {
  const [picks, setPicks] = useState<number[]>([]);
  const { from, label } = items[0].modes!;
  const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b).join(',');
  const extends_ = (m: MenuItem, xs: number[]) => {
    const rest = [...m.modes!.picks];
    for (const x of xs) { const i = rest.indexOf(x); if (i < 0) return false; rest.splice(i, 1); }
    return true;
  };
  const exact = items.find((m) => sorted(m.modes!.picks) === sorted(picks));
  const longer = items.some((m) => m.modes!.picks.length > picks.length && extends_(m, picks));
  const pick = (i: number) => {
    const next = [...picks, i];
    const done = items.find((m) => sorted(m.modes!.picks) === sorted(next));
    const more = items.some((m) => m.modes!.picks.length > next.length && extends_(m, next));
    if (done && !more) { onChoose(done); return; }
    setPicks(next);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.key === 'z' || e.key === 'Z') && !e.metaKey && !e.ctrlKey && picks.length) { e.preventDefault(); e.stopImmediatePropagation(); setPicks(picks.slice(0, -1)); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [picks]);
  const need = Math.max(...items.map((m) => m.modes!.picks.length));
  return (
    <div class="mode-picker">
      <div class="mode-picker-head"><SymText text={label === 'Cast' ? 'Choose modes' : `${label}: choose modes`} /> <span class="muted">({picks.length}/{need})</span>
        {picks.length > 0 && <button class="tiny" title="Take the last one back (Z)" onClick={() => setPicks(picks.slice(0, -1))}>↶</button>}</div>
      {from.map((t, i) => {
        const n = picks.filter((x) => x === i).length;
        const ok = items.some((m) => extends_(m, [...picks, i]));
        return <button key={i} class={`mode-btn ${n ? 'chosen' : ''}`} disabled={!ok} onClick={() => pick(i)}>{n > 0 && <b class="mode-n">×{n}</b>}<SymText text={t} /></button>;
      })}
      {exact && longer && <button class="primary" onClick={() => onChoose(exact)}>Cast with {picks.length === 1 ? 'this mode' : 'these modes'}</button>}
    </div>
  );
}

function StackMenu({ s, id, showManual, onRemove, onClose }: { s: GameState; id: number; x: number; y: number; showManual: boolean; onRemove: (id: number) => void; onClose: () => void }) {
  // A spell or ability on the stack opens in the staging spot like any card, with ✕ to put it back.
  const [manual, setManual] = useState(false);
  const it = s.stack.find((i) => i.id === id);
  if (!it) return null;
  const d = getDef(it.def);
  return (
    <>
      <div class="staging-backdrop" onClick={onClose} />
      <div class="staging">
        <div class="staging-card">
          {it.kind === 'spell' && d.image ? <img src={d.image} alt={d.name} /> : <div class="stack-face-staging"><StackFace s={s} it={it} /></div>}
          <button class="staging-close" onClick={onClose} title="Close (Esc)">✕</button>
        </div>
        {showManual && (
          <div class="staging-actions">
            <button class="manual-toggle" onClick={() => setManual(!manual)}>{manual ? '▾' : '▸'} Manual fixes</button>
            {manual && <button class="tiny" onClick={() => onRemove(id)}>Remove from stack (a spell goes to the graveyard)</button>}
          </div>
        )}
      </div>
    </>
  );
}

/** The stack as an actual pile of cards; the top one resolves first, and resolved ones lift away. */
function StackPile({ s, rects, highlight, selected, onHover, onHoverItem, hoverId, onClick }: { s: GameState; rects: Map<number, Geom>; highlight: Set<ObjId>; selected: Set<ObjId>; onHover: (def: string) => void; onHoverItem: (id: number | null) => void; hoverId: number | null; onClick: (id: number, e: MouseEvent) => void }) {
  const prev = useRef<StackItem[]>(s.stack);
  const box = useRef<HTMLDivElement>(null);
  // Remember where each stack card is drawn, so a resolving spell can fly from there.
  useLayoutEffect(() => {
    box.current?.querySelectorAll<HTMLElement>('.stack-card[data-stack-id]').forEach((el) => rects.set(Number(el.dataset.stackId), geomOf(el)));
  });
  const [leaving, setLeaving] = useState<StackItem[]>([]);
  useEffect(() => {
    const ids = new Set(s.stack.map((i) => i.id));
    const gone = prev.current.filter((i) => !ids.has(i.id) && i.kind !== 'spell'); // spells fly to their destination instead
    prev.current = s.stack;
    if (!gone.length) return;
    // Each resolved item plays its lift-away animation, then disappears (not cancelled by later updates).
    const goneIds = new Set(gone.map((i) => i.id));
    setLeaving((l) => [...l.filter((x) => !goneIds.has(x.id)), ...gone]);
    setTimeout(() => setLeaving((l) => l.filter((x) => !goneIds.has(x.id))), 480);
  }, [s.stack]);
  if (!s.stack.length && !leaving.length) return null;
  const top = s.stack[s.stack.length - 1];
  // The caption describes the item under the pointer, else the top one.
  const shown = s.stack.find((x) => x.id === hoverId) ?? top;
  // A hovered counterspell (or anything aimed at the stack) marks the spell it targets too.
  const aimedHere = new Set(s.stack.find((x) => x.id === hoverId)?.targets.flat().flatMap((t) => (t.kind === 'object' ? [t.id] : [])) ?? []);
  return (
    <div class="stack-pile" ref={box}>
      <div class="stack-head">The stack{s.stack.length > 1 ? ` · ${s.stack.length}` : ''}</div>
      <div class="stack-cards" style={{ '--n': s.stack.length + leaving.length } as Record<string, number>}>
        {s.stack.map((it, i) => (
          <div class={`stack-card ${it === top ? 'top' : ''} ${aimedHere.has(it.kind === 'spell' ? it.obj : it.abilityObj ?? -1) ? 'aimed' : ''} ${highlight.has(it.kind === 'spell' ? it.obj : it.abilityObj ?? -1) ? 'hl' : ''} ${selected.has(it.kind === 'spell' ? it.obj : it.abilityObj ?? -1) ? 'sel' : ''}`} key={it.id} data-stack-id={it.id} style={{ '--i': i } as Record<string, number>}
            onMouseEnter={() => { onHover(it.def); onHoverItem(it.id); }} onMouseLeave={() => onHoverItem(null)} onClick={(e) => { e.stopPropagation(); onClick(it.id, e as MouseEvent); }}>
            <StackFace s={s} it={it} />
          </div>
        ))}
        {leaving.map((it, k) => (
          <div class="stack-card leaving" key={`l${it.id}`} style={{ '--i': s.stack.length + k } as Record<string, number>}><StackFace s={s} it={it} /></div>
        ))}
      </div>
      {shown && (
        <div class="stack-caption">
          <b><SymText text={stackText(s, shown)} /></b>
          <div>{s.players[shown.controller].name}{shown.targets.flat().length ? ` → ${shown.targets.flat().map((t) => targetLabel(s, t)).join(', ')}` : ''}</div>
        </div>
      )}
    </div>
  );
}

/**
 * While a question is about a triggered ability being put on the stack (its targets), or about the spell
 * or ability that's resolving, show that card in the staging spot so it's clear what's asking.
 */
function SourceCard({ s, q }: { s: GameState; q: Question }) {
  let face: preact.JSX.Element | null = null;
  if (q.kind === 'targets' && q.from) {
    const d = getDef(q.from.def);
    face = (
      <div class="stack-face-staging">
        <div class="ability-card triggered">
          <div class="ability-name">{d.name}</div>
          <div class="ability-art" style={d.image ? { backgroundImage: `url(${d.image})` } : undefined} />
          <div class="ability-type">Triggered Ability</div>
          <div class="ability-text"><SymText text={q.from.text.replace(`${d.name}: `, '')} /></div>
        </div>
      </div>
    );
  } else if (s.task?.kind === 'resolve' && s.stack.length) {
    const it = s.stack[s.stack.length - 1];
    const d = getDef(it.def);
    face = it.kind === 'spell' && d.image ? <img src={d.image} alt={d.name} /> : <div class="stack-face-staging"><StackFace s={s} it={it} /></div>;
  }
  if (!face) return null;
  return <div class="staging choosing source-card"><div class="staging-card">{face}</div></div>;
}

function StackFace({ s, it }: { s: GameState; it: StackItem }) {
  const d = getDef(it.def);
  if (it.kind === 'spell') return d.image ? <img src={d.image} alt={d.name} draggable={false} /> : <div class="textcard"><b>{d.name}</b></div>;
  // An ability is drawn like a card of its own, as on MTGO: its source's name and art, what kind of
  // ability it is, and the ability's text.
  const kind = it.abilityKind === 'activated' ? 'Activated Ability' : 'Triggered Ability';
  return (
    <div class={`ability-card ${it.abilityKind === 'activated' ? 'activated' : 'triggered'}`}>
      <div class="ability-name">{d.name}</div>
      <div class="ability-art" style={d.image ? { backgroundImage: `url(${d.image})` } : undefined} />
      <div class="ability-type">{kind}</div>
      <div class="ability-text"><SymText text={stackText(s, it).replace(`${d.name}: `, '')} /></div>
    </div>
  );
}

// Links from before the landing page (/?draft=2026-10-12#decks) meant the Hobbit cube's page.
if (new URLSearchParams(location.search).has('draft')) location.replace(HOBBIT_PAGE + location.search + location.hash);
else render(<App />, document.getElementById('app')!);
// In development, any code edit reloads the page rather than swapping modules in place: running the
// card modules again registered every card twice, and could leave a second copy of the table on screen.
// (Games and drafts live on the server, so a reload loses nothing.)
if (import.meta.hot) import.meta.hot.on('vite:beforeUpdate', () => location.reload());

/** Where a spell's card ended up after leaving the stack, as a selector for its new spot on screen. */
function destinationOf(prev: GameState, next: GameState, it: StackItem): { selector: string; hide: boolean } | null {
  const owner = prev.objects[it.obj]?.owner ?? it.controller;
  for (const [k, o] of Object.entries(next.objects)) {
    const id = Number(k);
    if (prev.objects[id] || o.def !== it.def) continue;
    if (o.zone === 'battlefield') return { selector: `[data-id="${id}"]`, hide: true };
    // Graveyard / exile / your hand: land exactly on the new card (hidden until it lands); library: on the pile.
    if ((o.zone === 'graveyard' || o.zone === 'exile' || o.zone === 'hand') && document.querySelector(`[data-id="${id}"]`)) return { selector: `[data-id="${id}"]`, hide: true };
    if (o.zone === 'graveyard' || o.zone === 'exile' || o.zone === 'library' || o.zone === 'hand') return { selector: `[data-pile="${o.owner}-${o.zone}"]`, hide: false };
  }
  // Hidden from this player (e.g. returned to an opponent's hand): fly toward that hand.
  if (next.players[owner].hand.length > prev.players[owner].hand.length) return { selector: `[data-pile="${owner}-hand"]`, hide: false };
  return null;
}

/** Card text with {T}, {2}, {R}… drawn as the official symbols (Scryfall's images, as printed on cards). */
function SymText({ text }: { text: string }) {
  const parts = text.split(/(\{[^}]+\})/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/^\{([^}]+)\}$/);
        if (!m) return part;
        const code = m[1].replace(/\//g, '').toUpperCase();
        return <img key={i} class="sym" src={`https://svgs.scryfall.io/card-symbols/${encodeURIComponent(code)}.svg`} alt={`{${m[1]}}`} title={`{${m[1]}}`} />;
      })}
    </>
  );
}

/** "Choose target", "Choose targets" or "Choose up to 2 targets". */
function chooseTargets(min: number, max: number): string {
  if (max <= 1) return min === 0 ? 'Choose up to one target' : 'Choose target';
  return min === max ? `Choose ${max} targets` : min === 0 ? `Choose up to ${max} targets` : `Choose ${min}–${max} targets`;
}

const CARD_BACK = 'https://backs.scryfall.io/normal/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';

/** Where a card is drawn: its centre, true (unrotated) size and angle on screen. */
interface Geom { cx: number; cy: number; w: number; h: number; angle: number }

/** Measure a card as drawn, including the tilt and scale its parents give it (a fanned hand, a tapped slot). */
function geomOf(el: HTMLElement): Geom {
  const r = el.getBoundingClientRect();
  let m = new DOMMatrix();
  for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
    const tr = getComputedStyle(e).transform;
    if (tr && tr !== 'none') m = new DOMMatrix(tr).multiply(m);
  }
  const scale = Math.hypot(m.a, m.b) || 1;
  return {
    cx: r.left + r.width / 2, cy: r.top + r.height / 2,
    w: (el.offsetWidth || r.width) * scale, h: (el.offsetHeight || r.height) * scale,
    angle: (Math.atan2(m.b, m.a) * 180) / Math.PI,
  };
}

/** The card picture inside a pile or slot (so a pile's label doesn't count as card). */
function cardIn(el: HTMLElement): HTMLElement {
  return el.matches('.card, .stack-card') ? el : el.querySelector<HTMLElement>('.card') ?? el;
}

/** Let any animation still moving the target (or its parents) finish, so we measure where it will rest. */
function settle(el: HTMLElement): void {
  for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
    for (const a of e.getAnimations()) {
      try { a.finish(); } catch { /* endless animation: leave it */ }
    }
  }
}

/**
 * Animate a copy of a card from where it was to where it is now; the real card appears when it lands.
 * It starts at the card's true angle and size (tilted in a fanned hand, sideways when tapped) and ends at
 * the destination's, so nothing snaps at either end.
 */
function flyCard(image: string | undefined, from: Geom, target: HTMLElement, hideTarget: boolean, delay = 0, hold = false, waiting?: HTMLImageElement): void {
  if (!image || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const make = () => {
    const g = document.createElement('img');
    g.src = image;
    g.className = 'fly-card';
    Object.assign(g.style, {
      left: `${from.cx - from.w / 2}px`, top: `${from.cy - from.h / 2}px`, width: `${from.w}px`, height: `${from.h}px`,
      transform: `rotate(${from.angle}deg)`,
    });
    document.body.appendChild(g);
    return g;
  };
  if (delay > 0) {
    // Keep the arriving card out of sight until its flight starts; a card leaving (hold) waits where it was.
    if (hideTarget) target.style.visibility = 'hidden';
    const held = hold ? make() : undefined;
    setTimeout(() => flyCard(image, from, target, hideTarget, 0, false, held), delay);
    return;
  }
  const ghost = waiting ?? make();
  if (hideTarget) target.style.visibility = 'hidden';
  const done = () => { ghost.remove(); target.style.visibility = ''; };
  // Start once the browser is painting frames again; after a busy update the animation clock would
  // otherwise run out before the first frame and the card would just jump.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const card = cardIn(target);
    settle(card);
    const to = geomOf(card);
    const dx = to.cx - from.cx;
    const dy = to.cy - from.cy;
    let turn = to.angle - from.angle;
    turn = ((turn + 540) % 360) - 180; // the short way round
    const end = from.angle + turn;
    const k = Math.max(0.3, to.w / from.w); // one scale for both axes: the card keeps its shape
    const anim = ghost.animate(
      [
        { transform: `rotate(${from.angle}deg)`, offset: 0 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 30}px) rotate(${from.angle + turn / 2}deg) scale(${(1 + k) / 2 + 0.06})`, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) rotate(${end}deg) scale(${k})`, offset: 1 },
      ],
      { duration: 560, easing: 'cubic-bezier(.35,.1,.25,1)', fill: 'forwards' },
    );
    anim.onfinish = done;
    anim.oncancel = done;
  }));
  setTimeout(done, 3000); // never leave a stray copy behind
}
