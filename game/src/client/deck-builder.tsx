// Build or edit a saved deck: pick cards from the sideboard (a draft pool) or from the
// whole cube, add basic lands, and save. #build = a new deck, #build=<id> = edit that deck.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BASICS } from '../cards';
import { CUBES, cubeOf, type CubeId } from '../cubes';
import { CubeSelect, useCubeChoice } from './cube-choice';
import { importDeck } from '../deck-import';
import { suggestDeck } from '../draft';
import { getDef } from '../engine/registry';
import { withBasics } from '../decks';
import { companionProblem, deckSizeFor, deckSizeWarning, isBasic } from '../preparation';
import type { SavedDeck } from '../saved-decks';
import type { Color } from '../engine/types';
import {
  CardColumns, CardPreview, columnsOf, COLOR_NAME, COLORS, costColors, deckBreakdown, isLandKey, mainType, ManaCurve, mvOf, SiteNav, Sym,
  type GroupBy, type SortBy,
} from './card-views';
import { Hovered, useHover } from './hover';
import { getDeck, saveDeck } from './site-api';
import { ArrangedColumns, ColumnCount } from './arrange';
import { CompanionBox, dragToCompanion, dropInto } from './companion-box';
import { arrange, MAX_COLUMNS, MIN_COLUMNS, withColumnCount } from '../pile-layout';
import './site.css';

type Source = 'side' | 'cube';
interface Work { cube: CubeId; name: string; owner: string; main: string[]; side: string[]; companion: string | null; notes: string; /** The main deck arranged by hand (columns). */ layout?: string[][] | null }

const ME_KEY = 'hobbit-me';
/** Each cube keeps its own unsaved new deck on this device, so switching cubes loses nothing. */
const unsavedKey = (cube: CubeId) => `${cube}-build-unsaved`;
const me = () => { try { return localStorage.getItem(ME_KEY) ?? ''; } catch { return ''; } };
const BASIC_KEYS = Object.values(BASICS) as string[];

function removeOne(list: string[], k: string): string[] {
  const i = list.lastIndexOf(k);
  return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
}

/** Filters for the card pool. */
export interface Filter { text: string; colors: (Color | 'C' | 'M')[]; type: string; mv: string }
export const NO_FILTER: Filter = { text: '', colors: [], type: '', mv: '' };
export function matches(k: string, f: Filter): boolean {
  const d = getDef(k);
  if (f.text) {
    const q = f.text.toLowerCase();
    if (!`${d.name}\n${d.types.join(' ')} ${(d.subtypes ?? []).join(' ')}\n${d.text ?? ''}`.toLowerCase().includes(q)) return false;
  }
  if (f.colors.length) {
    const cs = costColors(k);
    const ok = f.colors.some((c) => (c === 'C' ? cs.length === 0 : c === 'M' ? cs.length > 1 : cs.includes(c)));
    if (!ok) return false;
  }
  if (f.type && mainType(k) !== f.type) return false;
  if (f.mv) {
    if (isLandKey(k)) return false;
    const mv = mvOf(k);
    if (f.mv === '6+' ? mv < 6 : mv !== Number(f.mv)) return false;
  }
  return true;
}

export function DeckBuilder({ id }: { id: string | null }) {
  const [newCube, setNewCube] = useCubeChoice();
  const [work, setWork] = useState<Work | null>(null);
  const [saved, setSaved] = useState<SavedDeck | null>(null);
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hover = useHover();
  const [source, setSource] = useState<Source>('side');
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [poolGroup, setPoolGroup] = useState<GroupBy>('color');
  const [poolSort, setPoolSort] = useState<SortBy>('mv');
  const [deckGroup, setDeckGroup] = useState<GroupBy | 'custom'>('custom');
  const [importing, setImporting] = useState<string | null>(null);

  // Load the deck (or the unsaved new one on this device).
  useEffect(() => {
    setErr(null);
    if (!id) {
      let w: Work = { cube: newCube, name: '', owner: me(), main: [], side: [], companion: null, notes: '' };
      try { const x = JSON.parse(localStorage.getItem(unsavedKey(newCube)) ?? 'null'); if (x && Array.isArray(x.main)) w = { ...w, ...x, cube: newCube }; } catch { /* none */ }
      setWork(w); setSaved(null); setDirty(false); setSource(w.side.length ? 'side' : 'cube');
      return;
    }
    getDeck(id).then((d) => {
      setSaved(d);
      setWork({ cube: cubeOf(d.cube), name: d.name, owner: d.owner, main: d.main, side: d.side, companion: d.companion ?? null, notes: d.notes ?? '', layout: d.layout ?? null });
      setDirty(false);
      // A drafted deck builds from its draft pool only (main deck + sideboard), never the whole cube.
      setSource(d.side.length || d.source === 'draft' ? 'side' : 'cube');
    }).catch((e) => setErr((e as Error).message));
  }, [id, id ? null : newCube]);

  // A new deck is kept on this device until it's saved.
  useEffect(() => {
    if (!id && work) try { localStorage.setItem(unsavedKey(work.cube), JSON.stringify(work)); } catch { /* private mode */ }
  }, [id, work]);

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    addEventListener('beforeunload', f);
    return () => removeEventListener('beforeunload', f);
  }, [dirty]);

  const update = (f: (w: Work) => Work) => { setWork((w) => (w ? f(w) : w)); setDirty(true); };

  const used = useMemo(() => new Set([...(work?.main ?? []), ...(work?.side ?? [])]), [work?.main, work?.side]);
  const poolKeys = useMemo(() => {
    if (!work) return [];
    // The companion sits in its own box (it's kept in the sideboard), so the pool leaves one copy of it out.
    const keys = source === 'side' || saved?.source === 'draft' ? (work.companion ? removeOne(work.side, work.companion) : work.side) : CUBES[work.cube].keys.filter((k) => !used.has(k));
    return keys.filter((k) => matches(k, filter));
  }, [work?.cube, work?.side, work?.companion, source, filter, used, saved]);
  // The pool can be the whole cube, so it's redrawn only when its cards change (not while you type the deck's name).
  const onPoolCard = useRef<(k: string, e: MouseEvent) => void>(() => {});
  const poolCards = useMemo(() => (
    <CardColumns columns={columnsOf(poolKeys, poolGroup, poolSort)} onHover={hover.set} stackBasics={false} onCardDown={dragToCompanion} onCard={(k, e) => onPoolCard.current(k, e)} />
  ), [poolKeys, poolGroup, poolSort]);

  if (err && !work) return <div class="site-page"><SiteNav here="build" /><p class="warn">{err}</p><a href="#decks">Back to decks</a></div>;
  if (!work) return <div class="site-page"><SiteNav here="build" /><p class="muted">Loading…</p></div>;

  const fromDraft = saved?.source === 'draft';
  const toMain = (k: string, from: Source) => update((w) => ({
    ...w, main: [...w.main, k], side: from === 'side' ? removeOne(w.side, k) : w.side,
  }));
  const toSide = (k: string) => update((w) => ({
    ...w, main: removeOne(w.main, k), side: isBasic(k) ? w.side : [...w.side, k],
  }));
  /** Make k the companion: from the main deck or the cube it joins the sideboard first (it's kept there). */
  const setCompanion = (k: string) => update((w) => {
    if (w.side.includes(k)) return { ...w, companion: k };
    if (w.main.includes(k)) return { ...w, main: removeOne(w.main, k), side: [...w.side, k], companion: k };
    return fromDraft ? w : { ...w, side: [...w.side, k], companion: k };
  });
  const dropFromSide = (k: string) => update((w) => ({ ...w, side: removeOne(w.side, k), companion: w.companion === k ? null : w.companion }));
  const addBasic = (k: string) => update((w) => ({ ...w, main: [...w.main, k] }));
  const removeBasic = (k: string) => update((w) => ({ ...w, main: removeOne(w.main, k) }));
  const nonBasicMain = work.main.filter((k) => !isBasic(k));
  const autoBasics = () => update((w) => ({ ...w, main: withBasics(w.main.filter((k) => !isBasic(k)), deckSizeFor(w.side)) }));
  const suggest = () => {
    if (!confirm('Replace the main deck with a suggested build from all your cards (best two colors, 17 lands)?')) return;
    update((w) => {
      const pool = [...w.main, ...w.side].filter((k) => !isBasic(k));
      return { ...w, ...suggestDeck(pool) };
    });
  };
  const clearMain = () => {
    if (!confirm('Move every card in the main deck to the sideboard (basic lands are removed)?')) return;
    update((w) => ({ ...w, main: [], side: [...w.side, ...w.main.filter((k) => !isBasic(k))] }));
  };
  const doImport = () => {
    const { keys, name } = CUBES[work.cube];
    const r = importDeck(importing ?? '', keys);
    const bad = [...r.main, ...r.side].filter((k) => !isBasic(k) && !keys.includes(k));
    if (r.unknown.length || bad.length) {
      setErr(`Not in the ${name}: ${[...r.unknown.map((u) => u.name), ...bad.map((k) => getDef(k).name)].join(', ')}`);
      return;
    }
    update((w) => ({ ...w, main: r.main, side: r.side.filter((k) => !isBasic(k)), companion: null }));
    setImporting(null);
    setErr(null);
  };

  const save = async () => {
    setErr(null);
    if (!work.name.trim()) { setErr('Give the deck a name.'); return; }
    if (!work.owner.trim()) { setErr('Say whose deck it is.'); return; }
    setBusy(true);
    try {
      const d = await saveDeck({ name: work.name, owner: work.owner, main: work.main, side: work.side, companion: work.companion, notes: work.notes, layout: arranged.cols, cube: work.cube }, saved?.id);
      setSaved(d); setDirty(false);
      try { localStorage.setItem(ME_KEY, work.owner.trim()); } catch { /* private */ }
      if (!saved) { try { localStorage.removeItem(unsavedKey(work.cube)); } catch { /* private */ } location.hash = `build=${d.id}`; }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  onPoolCard.current = (k, e) => { if (source === 'side' && e.shiftKey && !fromDraft) dropFromSide(k); else toMain(k, source); };
  const companionIssue = work.companion ? companionProblem(work.companion, work.main) : null;
  const b = deckBreakdown(work.main);
  const arranged = arrange({ cols: work.layout ?? undefined }, work.main, { sideAllowed: false });
  const deckSize = deckSizeFor(work.side);
  const sizeWarn = deckSizeWarning(work.main.length, work.side);

  return (
    <div class="builder">
      <header class="builder-head">
        <SiteNav here="build" />
        <div class="builder-title">
          {id ? <span class="muted">{CUBES[work.cube].name}</span> : <CubeSelect value={newCube} onChange={setNewCube} />}
          <input class="deck-name" type="text" maxLength={60} placeholder="Deck name" value={work.name} onInput={(e) => update((w) => ({ ...w, name: (e.target as HTMLInputElement).value }))} />
          <input class="deck-owner" type="text" maxLength={24} placeholder="Whose deck" value={work.owner} onInput={(e) => update((w) => ({ ...w, owner: (e.target as HTMLInputElement).value }))} />
          {fromDraft && saved?.draft && <span class="muted small">Drafted at {saved.draft.name}, {saved.draft.date}</span>}
          <span class="spacer" />
          {err && <span class="warn small">{err}</span>}
          <span class="muted small">{dirty ? 'Unsaved changes' : saved ? 'Saved' : ''}</span>
          {saved && <a class="button-link" href={`#deck=${saved.id}`}>View</a>}
          <button class="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : saved ? 'Save' : 'Save deck'}</button>
        </div>
      </header>

      <div class="builder-body">
        <section class="builder-pool felt" data-drop-out>
          <div class="pool-bar">
            <div class="tabs">
              <button class={source === 'side' ? 'on' : ''} title={fromDraft ? undefined : 'Shift-click a card here to remove it from the deck entirely'} onClick={() => setSource('side')}>{fromDraft ? 'Draft pool' : 'Sideboard'} ({work.side.length})</button>
              {!fromDraft && <button class={source === 'cube' ? 'on' : ''} onClick={() => setSource('cube')}>Whole cube</button>}
            </div>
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
              {['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'].map((t) => <option key={t}>{t}</option>)}
            </select>
            <select value={filter.mv} onChange={(e) => setFilter({ ...filter, mv: (e.target as HTMLSelectElement).value })}>
              <option value="">Any mana value</option>
              {['0', '1', '2', '3', '4', '5', '6+'].map((t) => <option key={t} value={t}>Mana value {t}</option>)}
            </select>
            <label class="small">Group <select value={poolGroup} onChange={(e) => setPoolGroup((e.target as HTMLSelectElement).value as GroupBy)}>
              <option value="color">by color</option><option value="mv">by mana value</option><option value="type">by type</option><option value="none">none</option>
            </select></label>
            <label class="small">Sort <select value={poolSort} onChange={(e) => setPoolSort((e.target as HTMLSelectElement).value as SortBy)}>
              <option value="mv">mana value</option><option value="name">name</option><option value="rating">rating</option><option value="color">color</option>
            </select></label>
          </div>
          {poolKeys.length === 0
            ? <p class="empty-note">{source === 'side' ? (work.side.length ? 'No sideboard cards match.' : fromDraft ? 'Every card you drafted is in the main deck. Click a main-deck card to move it here.' : 'The sideboard is empty. Add cards from the whole cube.') : 'No cube cards match.'}</p>
            : poolCards}
        </section>

        <section class="builder-main felt" {...dropInto((k) => toMain(k, source))}>
          <div class="pool-bar">
            <h2>Main deck</h2>
            <strong class={`deck-total ${sizeWarn ? '' : 'ok'}`}>{work.main.length} / {deckSize}</strong>
            {sizeWarn && <span class="small warn-light">{sizeWarn}</span>}
            <span class="spacer" />
            {deckGroup === 'custom' && <ColumnCount n={arranged.cols.length} min={MIN_COLUMNS} max={MAX_COLUMNS} onChange={(n) => update((w) => ({ ...w, layout: withColumnCount(arranged, n).cols }))} />}
            <label class="small">Show <select value={deckGroup} onChange={(e) => setDeckGroup((e.target as HTMLSelectElement).value as GroupBy | 'custom')}>
              <option value="custom">as you arranged it</option><option value="mv">by mana value</option><option value="color">by color</option><option value="type">by type</option>
            </select></label>
          </div>
          <div class="picks-with-companion">
            {work.main.length === 0
              ? <p class="empty-note">Empty. Click cards above to add them{fromDraft ? ', or use “Suggest a build”' : ''}.</p>
              : deckGroup === 'custom'
                ? <ArrangedColumns layout={arranged} onChange={(l) => update((w) => ({ ...w, layout: l.cols }))} onHover={hover.set} onCard={(k) => toSide(k)} onDropOut={(keys) => keys.forEach(toSide)}
                  onDropIn={(k, l) => update((w) => ({ ...w, main: [...w.main, k], side: source === 'side' ? removeOne(w.side, k) : w.side, layout: l.cols }))} />
                : <CardColumns columns={columnsOf(work.main, deckGroup)} onHover={hover.set} onCard={(k) => toSide(k)} onCardDown={(k) => dragToCompanion(k, false)} />}
            <CompanionBox k={work.companion} problem={companionIssue} onHover={hover.set} onSet={setCompanion} onClear={() => update((w) => ({ ...w, companion: null }))} />
          </div>
        </section>

        <aside class="builder-side paper">
          <Hovered hover={hover}>{(k) => <CardPreview k={k} counts={{ 'main deck': work.main, sideboard: work.side }} />}</Hovered>
          <div class="side-block">
            <h3>Basic lands</h3>
            <div class="basic-lands">
              {COLORS.map((c) => {
                const k = BASICS[c] as string;
                const n = work.main.filter((x) => x === k).length;
                return (
                  <div class="basic-row" key={c}>
                    <button class="tiny" aria-label={`Remove ${getDef(k).name}`} disabled={!n} onClick={() => removeBasic(k)}>−</button>
                    <Sym c={c} /><b>{n}</b>
                    <button class="tiny" aria-label={`Add ${getDef(k).name}`} onClick={() => addBasic(k)}>+</button>
                    <span class="muted small">{b.pips[c] ? `${b.pips[c]} symbols` : ''}</span>
                  </div>
                );
              })}
            </div>
            <div class="row-buttons">
              <button class="tiny" disabled={!nonBasicMain.length} onClick={autoBasics} title={`Replace the basic lands with a split by colored symbols, up to ${deckSize} cards`}>Fill to {deckSize} with basics</button>
              <button class="tiny" disabled={!work.main.some((k) => BASIC_KEYS.includes(k))} onClick={() => update((w) => ({ ...w, main: w.main.filter((k) => !isBasic(k)) }))}>Remove basics</button>
            </div>
          </div>
          <div class="side-block">
            <h3>Curve</h3>
            <ManaCurve keys={work.main} />
            <p class="small muted">{b.spells} spells · {b.lands} lands · average mana value {b.avgMv.toFixed(2)}</p>
            <p class="small muted">{Object.entries(b.types).filter(([t]) => t !== 'Land').map(([t, n]) => `${n} ${t.toLowerCase()}${n > 1 && !t.endsWith('y') ? 's' : ''}`).join(' · ')}</p>
          </div>
          <div class="side-block">
            <h3>Tools</h3>
            <div class="row-buttons">
              <button class="tiny" disabled={![...work.main, ...work.side].some((k) => !isBasic(k))} onClick={suggest}>Suggest a build</button>
              <button class="tiny" disabled={!work.main.length} onClick={clearMain}>Clear main deck</button>
              <button class="tiny" onClick={() => setImporting(importing === null ? '' : null)}>{importing === null ? 'Paste a list…' : 'Cancel paste'}</button>
            </div>
            {importing !== null && (
              <div class="paste-box">
                <textarea rows={8} spellcheck={false} placeholder={`1 ${getDef(CUBES[work.cube].keys[0]).name}\n1 ${getDef(CUBES[work.cube].keys[1]).name}\n…\n\nSideboard\n1 ${getDef(CUBES[work.cube].keys[2]).name}`} value={importing} onInput={(e) => setImporting((e.target as HTMLTextAreaElement).value)} />
                <button class="tiny primary" disabled={!importing.trim()} onClick={doImport}>Replace deck with this list</button>
              </div>
            )}
          </div>
          <div class="side-block">
            <h3>Notes</h3>
            <textarea rows={3} maxLength={4000} placeholder="Plan, sideboarding, how it went…" value={work.notes} onInput={(e) => update((w) => ({ ...w, notes: (e.target as HTMLTextAreaElement).value }))} />
          </div>
        </aside>
      </div>
    </div>
  );
}
