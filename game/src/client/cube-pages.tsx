// The landing page, the card-list chooser (#cards) and a cube's own page (#cards=vintage): its decks, its best and
// worst cards, and every card in it. Modelled on the Hobbit cube's page (src/page.html at the repo root), which stays
// its own page because its data lives in the group's Google Sheet.
import { Fragment } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CUBES, cubeOf, type CubeId, type CubeTiers } from '../cubes';
import { normName } from '../deck-import';
import { colorsOf } from '../draft';
import { getDef } from '../engine/registry';
import type { Color } from '../engine/types';
import { isBasic } from '../preparation';
import type { DeckSummary } from '../saved-decks';
import { CardPicture, thumbUrl } from './card-image';
import { Hovered, useHover } from './hover';
import { ColorPips, COLOR_NAME, COLORS, isLandKey, SiteNav, Sym } from './card-views';
import { colorsForDeck } from './deck-pages';
import { getTiers, listDecks, setRecord, setTier } from './site-api';
import './site.css';
import './sealed.css'; // .format-card
import './cube-pages.css';

/** The Hobbit cube's page (a static page beside the app). */
export const HOBBIT_PAGE = '/hobbit.html';

export function Home() {
  return (
    <div class="site-page">
      <SiteNav here="home" />
      <h1>Cube</h1>
      <div class="format-cards two">
        <a class="format-card" href="#play"><h2>Play</h2><p>Start a game against a friend or the computer, or join one that’s open.</p></a>
        <a class="format-card" href="#draft"><h2>Draft</h2><p>Booster draft, Winston or Four Deck Sealed. Bots can fill the empty seats.</p></a>
        <a class="format-card" href="#build"><h2>Build a deck</h2><p>Pick from a whole cube, or paste a list. Saved decks are under <b>Decks</b>.</p></a>
        <a class="format-card" href="#cards"><h2>Card list</h2><p>Every card in each cube, with its decks and the best and worst cards.</p></a>
      </div>
    </div>
  );
}

export function CardLists() {
  return (
    <div class="site-page">
      <SiteNav here="cards" />
      <h1>Card list</h1>
      <div class="format-cards two">
        <a class="format-card" href="#cards=vintage"><h2>Vintage Cube</h2><p>{CUBES.vintage.keys.length} cards, from CubeCobra’s Vintage 6 Man Cube.</p></a>
        <a class="format-card" href={HOBBIT_PAGE}><h2>Hobbit Cube</h2><p>{CUBES.hobbit.keys.length} cards from The Hobbit and other sets.</p></a>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A cube's page.

type Group = Color | 'M' | 'C' | 'L';
const ORDER: Group[] = ['W', 'U', 'B', 'R', 'G', 'M', 'C', 'L'];
const groupOf = (k: string): Group => {
  if (isLandKey(k)) return 'L';
  const cs = colorsOf(k);
  return cs.length > 1 ? 'M' : cs[0] ?? 'C';
};
const byColor = (a: string, b: string) => ORDER.indexOf(groupOf(a)) - ORDER.indexOf(groupOf(b)) || getDef(a).name.localeCompare(getDef(b).name);

type Chip = Color | 'C' | 'L';
/** Picked colors match cards of exactly those colors: spells, or with Lands picked too, lands. Same as the Hobbit page. */
function matchesChips(k: string, on: Chip[]): boolean {
  if (!on.length) return true;
  const land = isLandKey(k), cs = colorsOf(k);
  if (land !== on.includes('L')) return false;
  if (on.includes('C')) return cs.length === 0;
  const want = on.filter((c) => c !== 'L');
  return !want.length || (cs.length === want.length && cs.every((c) => want.includes(c)));
}

export function CubePage({ cube }: { cube: CubeId }) {
  const { name, keys } = CUBES[cube];
  const [tiers, setTiers] = useState<CubeTiers | null>(null);
  const [status, setStatus] = useState('');
  const peek = useHover<{ k: string; at: DOMRect }>();
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => { getTiers(cube).then(setTiers).catch(() => setStatus('Couldn’t load the best and worst cards. Try refreshing.')); }, [cube]);
  useEffect(() => {
    const hide = () => peek.set(null);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { peek.set(null); setOpen(null); } };
    addEventListener('scroll', hide, { passive: true });
    addEventListener('keydown', key);
    return () => { removeEventListener('scroll', hide); removeEventListener('keydown', key); };
  }, []);

  const move = async (k: string, tier: 'top' | 'bottom' | null) => {
    setOpen(null); setStatus('Saving…');
    try { setTiers(await setTier(cube, k, tier)); setStatus('Saved for everyone.'); } catch { setStatus('Couldn’t save. Check your connection and try again.'); }
  };
  // Kept until the best and worst cards change, so the grid below isn't redrawn for anything else.
  const thumb = useCallback((k: string) => (
    <button key={k} aria-label={getDef(k).name}
      class={`cube-thumb ${tiers?.top.includes(k) ? 'top' : tiers?.bottom.includes(k) ? 'bottom' : ''}`}
      onMouseEnter={(e) => peek.set({ k, at: e.currentTarget.getBoundingClientRect() })} onMouseLeave={() => peek.set(null)}
      onClick={() => { peek.set(null); setOpen(k); }}>
      {getDef(k).image ? <CardPicture src={thumbUrl(getDef(k).image!)} alt="" /> : getDef(k).name}
    </button>
  ), [tiers]);
  const cards = useMemo(() => <CubeCards keys={keys} thumb={thumb} />, [keys, thumb]);
  const decks = useMemo(() => <CubeDecks cube={cube} thumb={thumb} />, [cube, thumb]);
  const tierList = (list: string[] | undefined) => (!list ? <p class="muted">{status || 'Loading…'}</p>
    : list.length ? <div class="cube-thumbs">{list.filter((k) => keys.includes(k)).map(thumb)}</div> : <p class="muted">No cards here yet.</p>);

  return (
    <div class="site-page">
      <SiteNav here="cards" />
      <h1>{name}</h1>
      {decks}

      <section class="panel">
        <h2>Power rankings</h2>
        <div class="cube-tiers">
          <div><h3>Best</h3>{tierList(tiers?.top)}</div>
          <div><h3>Worst</h3>{tierList(tiers?.bottom)}</div>
        </div>
        {tiers && status && <p class="small muted">{status}</p>}
      </section>

      {cards}

      <Hovered hover={peek}>{(x) => x && !open && <Peek {...x} />}</Hovered>
      {open && (
        <div class="cube-sheet" role="dialog" aria-modal="true" aria-label={getDef(open).name} onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}>
          <div>
            <img src={getDef(open).image} alt={getDef(open).name} />
            {tiers && (
              <div class="cube-sheet-acts">
                {(['top', 'bottom'] as const).map((t) => {
                  const on = tiers[t].includes(open);
                  return <button key={t} class={on ? 'primary' : ''} aria-pressed={on} onClick={() => move(open, on ? null : t)}>{t === 'top' ? 'Best' : 'Worst'}</button>;
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** A large view of the hovered card, beside it. */
function Peek({ k, at }: { k: string; at: DOMRect }) {
  const w = 290, h = w * 680 / 488, m = 12;
  const left = at.right + m + w <= innerWidth - m ? at.right + m : Math.max(m, at.left - m - w);
  const top = Math.max(m, Math.min(innerHeight - h - m, at.top + at.height / 2 - h / 2));
  return getDef(k).image ? <img class="cube-peek" src={getDef(k).image} alt="" style={{ left, top, width: w }} /> : null;
}

/** The cube's decks, one draft at a time, best record first. */
function CubeDecks({ cube, thumb }: { cube: CubeId; thumb: (k: string) => preact.JSX.Element }) {
  const [decks, setDecks] = useState<DeckSummary[] | null>(null);
  const [err, setErr] = useState('');
  const [picked, setPicked] = useState('');
  const [shown, setShown] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => { listDecks().then((all) => setDecks(all.filter((d) => !d.bot && cubeOf(d.cube) === cube))).catch((e) => setErr((e as Error).message)); }, [cube]);

  const groups = useMemo(() => {
    const m = new Map<string, { key: string; label: string; date: string; decks: DeckSummary[] }>();
    for (const d of decks ?? []) {
      const key = d.draft?.id ?? 'other';
      if (!m.has(key)) m.set(key, { key, label: d.draft ? `${d.draft.name} · ${d.draft.date}` : 'Built and pasted decks', date: d.draft?.date ?? '', decks: [] });
      m.get(key)!.decks.push(d);
    }
    return [...m.values()].sort((a, b) => b.date.localeCompare(a.date)); // built decks last
  }, [decks]);
  const group = groups.find((g) => g.key === picked) ?? groups[0];
  const rec = (d: DeckSummary) => d.record ?? { w: 0, l: 0 };
  const pct = (d: DeckSummary) => { const { w, l } = rec(d); return w + l ? w / (w + l) : -1; };
  // The order holds still while a record is being changed.
  const order = useMemo(() => [...(group?.decks ?? [])].sort((a, b) => pct(b) - pct(a) || rec(b).w - rec(a).w || a.name.localeCompare(b.name)).map((d) => d.id),
    [group?.key, decks?.length, editing]);
  const rows = order.map((id) => group?.decks.find((d) => d.id === id)).filter((d): d is DeckSummary => !!d);

  const bump = (d: DeckSummary, side: 'w' | 'l', by: number) => {
    const next = { ...rec(d), [side]: Math.max(0, rec(d)[side] + by) };
    setDecks((all) => all?.map((x) => (x.id === d.id ? { ...x, record: next } : x)) ?? null);
    setErr('');
    saving.current = saving.current.then(() => setRecord(d, next.w, next.l)).catch(() => setErr('Couldn’t save the record. Check your connection and try again.'));
  };
  const toggle = (id: string) => setShown(shown.includes(id) ? shown.filter((x) => x !== id) : [...shown, id]);

  return (
    <section class="panel">
      <div class="cube-head">
        <h2>Decks</h2>
        {groups.length > 0 && (
          <select aria-label="Draft" value={group?.key} onChange={(e) => { setPicked((e.target as HTMLSelectElement).value); setEditing(null); }}>
            {groups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
          </select>
        )}
      </div>
      {err && <p class="warn">{err}</p>}
      {!decks && !err && <p class="muted">Loading…</p>}
      {decks && !decks.length && <p class="muted">No decks yet. <a href="#draft">Draft one</a> or <a href="#build">build one</a>.</p>}
      {rows.length > 0 && (
        <table class="cube-decks">
          <thead><tr><th>Name</th><th>Pilot</th><th>Record</th></tr></thead>
          <tbody>
            {rows.map((d) => {
              const spells = d.main.filter((k) => !isBasic(k)).sort(byColor), side = d.side.filter((k) => !isBasic(k)).sort(byColor);
              return (
                <Fragment key={d.id}>
                  <tr>
                    <td>
                      <a class="deck-row-name" href={`#deck=${d.id}`}>{d.name}</a> <ColorPips colors={colorsForDeck(d)} />{' '}
                      <button class="tiny" aria-expanded={shown.includes(d.id)} onClick={() => toggle(d.id)}>{d.main.length} cards {shown.includes(d.id) ? '▴' : '▾'}</button>{' '}
                      <a class="button-link tiny" href={`#build=${d.id}`}>Edit</a>
                    </td>
                    <td>{d.owner}</td>
                    <td><button class="cube-record" title="Change the record" aria-expanded={editing === d.id} onClick={() => setEditing(editing === d.id ? null : d.id)}>{rec(d).w}–{rec(d).l}</button></td>
                  </tr>
                  {editing === d.id && (
                    <tr class="cube-more"><td colSpan={3}>
                      <div class="cube-steppers">
                        {(['w', 'l'] as const).map((s) => (
                          <span key={s}>{s === 'w' ? 'Wins' : 'Losses'} <button class="tiny" aria-label={`One fewer ${s === 'w' ? 'win' : 'loss'}`} onClick={() => bump(d, s, -1)}>−</button> <b>{rec(d)[s]}</b> <button class="tiny" aria-label={`One more ${s === 'w' ? 'win' : 'loss'}`} onClick={() => bump(d, s, 1)}>+</button></span>
                        ))}
                        <button class="tiny" onClick={() => setEditing(null)}>Done</button>
                      </div>
                    </td></tr>
                  )}
                  {shown.includes(d.id) && (
                    <tr class="cube-more"><td colSpan={3}>
                      <div class="cube-thumbs">{spells.map(thumb)}</div>
                      {side.length > 0 && <><h4>Sideboard · {side.length}</h4><div class="cube-thumbs">{side.map(thumb)}</div></>}
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function CubeCards({ keys, thumb }: { keys: readonly string[]; thumb: (k: string) => preact.JSX.Element }) {
  const [q, setQ] = useState('');
  const [on, setOn] = useState<Chip[]>([]);
  const sorted = useMemo(() => [...keys].sort(byColor), [keys]);
  const query = normName(q);
  const shown = sorted.filter((k) => matchesChips(k, on) && (!query || normName(getDef(k).name).includes(query)));
  const toggle = (c: Chip) => {
    if (on.includes(c)) return setOn(on.filter((x) => x !== c));
    // Colors combine with each other, Colorless replaces them, and either goes with Lands.
    setOn([...on.filter((x) => c === 'L' || x === 'L' || (c === 'C') === (x === 'C')), c]);
  };
  return (
    <section class="panel">
      <div class="cube-head"><h2>The cube</h2><span class="muted">{shown.length === keys.length ? `${keys.length} cards` : `${shown.length} of ${keys.length} cards`}</span></div>
      <div class="deck-filters">
        <input type="search" placeholder="Search by name" aria-label="Search the cube by name" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <span class="color-filter">
          {([...COLORS, 'C', 'L'] as Chip[]).map((c) => {
            const label = c === 'L' ? 'Lands' : c === 'C' ? 'Colorless' : COLOR_NAME[c];
            return <button key={c} class={`chip ${on.includes(c) ? 'on' : ''}`} title={label} aria-label={label} aria-pressed={on.includes(c)} onClick={() => toggle(c)}>{c === 'L' ? 'Lands' : <Sym c={c} />}</button>;
          })}
        </span>
      </div>
      {shown.length ? <div class="cube-grid">{shown.map(thumb)}</div> : <p class="muted">No cards match.</p>}
    </section>
  );
}
