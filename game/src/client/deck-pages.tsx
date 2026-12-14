// Saved decks: #decks lists them (search, filters, grouped by draft); #deck=<id> shows one.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { eloOf } from '../draft';
import { getDef } from '../engine/registry';
import { isBasic } from '../preparation';
import { deckText, type DeckSummary, type SavedDeck } from '../saved-decks';
import type { Color } from '../engine/types';
import {
  CardColumns, CardImg, CardPreview, ColorPips, columnsOf, COLOR_NAME, COLORS, deckBreakdown, deckColors, ManaCurve, Pager, poolColors, SiteNav, Sym,
  type GroupBy,
} from './card-views';
import { CUBE_IDS, CUBES, cubeOf } from '../cubes';
import { cachedDecks, deleteDeck, getDeck, listDecks, restoreDeck, saveDeck, setRecord } from './site-api';
import { thumbUrl } from './card-image';
import { Hovered, useHover } from './hover';
import { pageGroups } from '../paginate';
import { arrange } from '../pile-layout';
import './site.css';

const SOURCE_LABEL = { draft: 'Drafted', built: 'Built', import: 'Pasted' } as const;
const DATE = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric', year: 'numeric' }); // one formatter: making one is slow
const when = (iso: string) => DATE.format(new Date(iso));

/** The colors a deck shows: its main deck's, or (nothing built yet) its pool's. */
export const colorsForDeck = (d: Pick<DeckSummary, 'main' | 'side'>): Color[] =>
  d.main.some((k) => !isBasic(k)) ? deckColors(d.main) : poolColors(d.side).slice(0, 2);

/** The strongest few cards (by CubeCobra rating) to show as a deck's face. */
const faceCards = (d: Pick<DeckSummary, 'main' | 'side'>, n = 4) =>
  [...new Set((d.main.some((k) => !isBasic(k)) ? d.main : d.side).filter((k) => !isBasic(k)))].sort((a, b) => eloOf(b) - eloOf(a)).slice(0, n);

/** "Play this deck": the lobby preselects it (main.tsx reads this key). */
export function playDeck(id: string): void {
  try { localStorage.setItem('hobbit-deck', `saved:${id}`); } catch { /* private */ }
  location.hash = 'play';
}

const DECKS_PER_PAGE = 20;

export function DecksPage({ page }: { page: number }) {
  const [decks, setDecks] = useState<DeckSummary[] | null>(cachedDecks); // the last list at once, then the current one
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const [source, setSource] = useState('');
  const [cube, setCube] = useState('');
  const [colors, setColors] = useState<Color[]>([]);
  const [bots, setBots] = useState(false);
  const [groupDrafts, setGroupDrafts] = useState(true);

  useEffect(() => { listDecks().then(setDecks).catch((e) => setErr((e as Error).message)); }, []);

  const owners = useMemo(() => [...new Set((decks ?? []).filter((d) => !d.bot).map((d) => d.owner))].sort(), [decks]);
  const shown = useMemo(() => (decks ?? []).filter((d) => {
    if (d.bot && !bots) return false;
    if (owner && d.owner !== owner) return false;
    if (source && d.source !== source) return false;
    if (cube && cubeOf(d.cube) !== cube) return false;
    const cs = colorsForDeck(d);
    if (colors.length && !colors.every((c) => cs.includes(c))) return false;
    if (q.trim()) {
      const s = q.trim().toLowerCase();
      const inCards = [...d.main, ...d.side].some((k) => getDef(k).name.toLowerCase().includes(s));
      if (!d.name.toLowerCase().includes(s) && !d.owner.toLowerCase().includes(s) && !(d.draft?.name.toLowerCase().includes(s)) && !inCards) return false;
    }
    return true;
  }), [decks, q, owner, source, cube, colors, bots]);

  const groups = useMemo(() => {
    if (!groupDrafts) return [{ key: 'all', title: '', items: shown }];
    const out: { key: string; title: string; items: DeckSummary[] }[] = [];
    for (const d of shown) {
      const key = d.draft ? `draft:${d.draft.id}` : 'other';
      let g = out.find((x) => x.key === key);
      if (!g) { g = { key, title: d.draft ? `${d.draft.name} · ${d.draft.date}` : 'Built and pasted decks', items: [] }; out.push(g); }
      g.items.push(d);
    }
    for (const g of out) if (g.key !== 'other') g.items.sort((a, b) => (a.draft?.seat ?? 0) - (b.draft?.seat ?? 0));
    return out;
  }, [shown, groupDrafts]);
  const pages = useMemo(() => pageGroups<DeckSummary, (typeof groups)[number]>(groups, DECKS_PER_PAGE), [groups]);
  const at = Math.min(page, Math.max(1, pages.length));
  // A changed filter starts again from the first page.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else if (page > 1) location.replace('#decks');
  }, [q, owner, source, cube, colors, bots, groupDrafts]);

  return (
    <div class="site-page">
      <SiteNav here="decks" />
      <h1>Decks</h1>
      <div class="deck-filters">
        <input type="search" placeholder="Search decks, players or cards" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <select value={owner} onChange={(e) => setOwner((e.target as HTMLSelectElement).value)}>
          <option value="">Everyone</option>
          {owners.map((o) => <option key={o}>{o}</option>)}
        </select>
        <select value={cube} onChange={(e) => setCube((e.target as HTMLSelectElement).value)}>
          <option value="">Either cube</option>
          {CUBE_IDS.map((c) => <option key={c} value={c}>{CUBES[c].name}</option>)}
        </select>
        <select value={source} onChange={(e) => setSource((e.target as HTMLSelectElement).value)}>
          <option value="">Drafted, built and pasted</option>
          <option value="draft">Drafted</option><option value="built">Built</option><option value="import">Pasted</option>
        </select>
        <span class="color-filter">
          {COLORS.map((c) => <button key={c} class={`chip ${colors.includes(c) ? 'on' : ''}`} title={COLOR_NAME[c]} onClick={() => setColors(colors.includes(c) ? colors.filter((x) => x !== c) : [...colors, c])}><Sym c={c} /></button>)}
        </span>
        <label class="small"><input type="checkbox" checked={bots} onChange={() => setBots(!bots)} /> Bots' decks</label>
        <label class="small"><input type="checkbox" checked={groupDrafts} onChange={() => setGroupDrafts(!groupDrafts)} /> Group by draft</label>
        <a class="button-link primary" href="#build">New deck</a>
      </div>
      {err && <p class="warn">{err}</p>}
      {!decks && !err && <p class="muted">Loading…</p>}
      {decks && shown.length === 0 && <p class="muted">No decks{decks.length ? ' match' : ' yet. Draft one, or build one'}.</p>}
      {pages[at - 1]?.map((g) => (
        <section key={g.key} class="deck-group">
          {g.title && <h2>{g.title}</h2>}
          {g.items.map((d) => <DeckRow key={d.id} d={d} />)}
        </section>
      ))}
      <Pager hash="decks" page={at} pages={pages.length} />
    </div>
  );
}

function DeckRow({ d }: { d: DeckSummary }) {
  const nonBasics = d.main.filter((k) => !isBasic(k)).length;
  return (
    <div class="deck-row">
      <a class="deck-row-face" href={`#deck=${d.id}`}>
        {faceCards(d).map((k) => <img key={k} src={thumbUrl(getDef(k).image ?? '')} alt={getDef(k).name} title={getDef(k).name} loading="lazy" decoding="async" />)}
      </a>
      <div class="deck-row-info">
        <a class="deck-row-name" href={`#deck=${d.id}`}>{d.name}</a>
        <span class="muted small">
          {d.owner} · {CUBES[cubeOf(d.cube)].name} · {SOURCE_LABEL[d.source]} · {d.main.length ? `${d.main.length} cards` : 'not built yet'}{d.side.length ? `, ${d.side.length} in sideboard` : ''}
          {d.record && ` · ${d.record.w}–${d.record.l}`} · updated {when(d.updated)}
        </span>
      </div>
      <ColorPips colors={colorsForDeck(d)} />
      <span class="deck-row-acts">
        <a class="button-link tiny" href={`#build=${d.id}`}>{d.source === 'draft' && !nonBasics ? 'Build' : 'Edit'}</a>
        <button class="tiny primary" disabled={d.main.length === 0} onClick={() => playDeck(d.id)}>Play</button>
      </span>
    </div>
  );
}

export function DeckPage({ id }: { id: string }) {
  const [d, setD] = useState<SavedDeck | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hover = useHover();
  const [group, setGroup] = useState<GroupBy | 'custom'>('custom');
  const [copied, setCopied] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [siblings, setSiblings] = useState<DeckSummary[]>([]);

  useEffect(() => {
    setD(null); setErr(null); setDeleted(false);
    getDeck(id).then(setD).catch((e) => setErr((e as Error).message));
  }, [id]);
  useEffect(() => {
    if (!d?.draft) { setSiblings([]); return; }
    listDecks().then((all) => setSiblings(all.filter((x) => x.draft?.id === d.draft!.id && x.id !== d.id).sort((a, b) => (a.draft!.seat - b.draft!.seat)))).catch(() => {});
  }, [d?.id]);

  if (err) return <div class="site-page"><SiteNav here="decks" /><p class="warn">{err}</p><a href="#decks">All decks</a></div>;
  if (!d) return <div class="site-page"><SiteNav here="decks" /><p class="muted">Loading…</p></div>;
  if (deleted) {
    return (
      <div class="site-page"><SiteNav here="decks" />
        <p>“{d.name}” was deleted. <button class="tiny" onClick={async () => { const back = await restoreDeck(d.id); setD(back); setDeleted(false); }}>Undo</button> <a href="#decks">All decks</a></p>
      </div>
    );
  }

  const b = deckBreakdown(d.main);
  const record = async (w: number, l: number) => setD(await setRecord(d, w, l));
  const copy = async () => {
    try { await navigator.clipboard.writeText(deckText(d)); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setErr('Copying needs clipboard permission.'); }
  };
  const duplicate = async () => {
    const copyDeck = await saveDeck({ name: `${d.name} (copy)`, owner: d.owner, main: d.main, side: d.side, companion: d.companion, notes: d.notes, layout: d.layout, cube: cubeOf(d.cube) });
    location.hash = `build=${copyDeck.id}`;
  };
  const remove = async () => {
    if (!confirm(`Delete “${d.name}”? It stays in the trash for 30 days.`)) return;
    await deleteDeck(d.id);
    setDeleted(true);
  };
  const rec = d.record ?? { w: 0, l: 0 };

  return (
    <div class="site-page wide">
      <SiteNav here="decks" />
      <div class="deck-page-head">
        <div>
          <h1>{d.name}</h1>
          <p class="muted">
            {d.owner} · {CUBES[cubeOf(d.cube)].name} · {SOURCE_LABEL[d.source]}{d.draft && <> at <a href={`#decks`}>{d.draft.name}</a> ({d.draft.date}, seat {d.draft.seat + 1})</>} · updated {when(d.updated)}
          </p>
        </div>
        <ColorPips colors={colorsForDeck(d)} />
      </div>
      <div class="deck-page-acts">
        <a class="button-link" href={`#build=${d.id}`}>{d.main.length ? 'Edit' : 'Build this deck'}</a>
        <button class="primary" disabled={!d.main.length} onClick={() => playDeck(d.id)}>Play this deck</button>
        <button onClick={copy}>{copied ? 'Copied' : 'Copy list'}</button>
        <button onClick={duplicate}>Duplicate</button>
        <button onClick={remove}>Delete</button>
        <span class="record">
          Record <button class="tiny" onClick={() => record(rec.w + 1, rec.l)}>+ win</button> <b>{rec.w}–{rec.l}</b> <button class="tiny" onClick={() => record(rec.w, rec.l + 1)}>+ loss</button>
          {(rec.w > 0 || rec.l > 0) && <button class="tiny" title="Reset" onClick={() => confirm('Reset the record to 0–0?') && record(0, 0)}>reset</button>}
        </span>
      </div>

      <div class="deck-page-body">
        <div class="deck-page-cards">
          <div class="section-head">
            <h2>Main deck <span class="muted">({d.main.length})</span></h2>
            <label class="small">Show <select value={group} onChange={(e) => setGroup((e.target as HTMLSelectElement).value as GroupBy | 'custom')}>
              <option value="custom">as arranged</option><option value="mv">by mana value</option><option value="color">by color</option><option value="type">by type</option>
            </select></label>
          </div>
          <div class="felt">
            {d.main.length ? <CardColumns columns={group === 'custom' ? arrange({ cols: d.layout }, d.main, { sideAllowed: false }).cols.map((keys) => ({ label: '', keys })).filter((c) => c.keys.length) : columnsOf(d.main, group)} onHover={hover.set} /> : <p class="empty-note">Not built yet. <a href={`#build=${d.id}`}>Build it</a> from the {d.side.length} cards in its pool.</p>}
          </div>
          {d.side.length > 0 && <>
            <div class="section-head"><h2>Sideboard <span class="muted">({d.side.length})</span></h2></div>
            <div class="felt"><CardColumns columns={columnsOf(d.side, group === 'custom' ? 'mv' : group)} onHover={hover.set} /></div>
          </>}
          {d.notes && <><h2>Notes</h2><p class="notes">{d.notes}</p></>}
        </div>
        <aside class="deck-page-side">
          <Hovered hover={hover}>{(k) => <CardPreview k={k} counts={{ 'main deck': d.main, sideboard: d.side }} />}</Hovered>
          {d.main.length > 0 && <>
            <h3>Curve</h3>
            <ManaCurve keys={d.main} />
            <p class="small muted">{b.spells} spells · {b.lands} lands · average mana value {b.avgMv.toFixed(2)}</p>
            <table class="small breakdown"><tbody>
              {Object.entries(b.types).map(([t, n]) => <tr key={t}><td>{t}</td><td>{n}</td></tr>)}
            </tbody></table>
            <h3>Colored symbols</h3>
            <p class="pips-line">{COLORS.filter((c) => b.pips[c]).map((c) => <span key={c}><Sym c={c} /> {b.pips[c]} </span>)}</p>
            {d.companion && <p class="small">Companion: <b>{getDef(d.companion).name}</b></p>}
          </>}
          <h3>Best cards</h3>
          <div class="face-grid">{faceCards(d, 6).map((k) => <CardImg key={k} k={k} onHover={hover.set} small />)}</div>
          {siblings.length > 0 && <>
            <h3>The rest of the table</h3>
            <ul class="siblings">{siblings.map((s) => <li key={s.id}><a href={`#deck=${s.id}`}>{s.owner}{s.bot ? ` (${s.name.split(': ').pop()})` : ''}</a> <ColorPips colors={colorsForDeck(s)} /></li>)}</ul>
          </>}
        </aside>
      </div>
    </div>
  );
}
