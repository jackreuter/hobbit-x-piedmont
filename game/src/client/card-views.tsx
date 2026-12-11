// Shared pieces for the deck and draft pages: card images in columns, a mana curve, color counts,
// a large preview of the hovered card, and sorting/grouping helpers.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { getDef } from '../engine/registry';
import { manaValue } from '../engine/mana';
import { colorsOf, eloOf } from '../draft';
import { isBasic } from '../preparation';
import type { Color } from '../engine/types';
import { applyLobbyParchment } from './lobby-parchment';

export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
export const COLOR_NAME: Record<Color, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };

export const isLandKey = (k: string) => getDef(k).types.includes('Land');
export const mvOf = (k: string) => manaValue(getDef(k).cost);
/** A card's colors from its mana cost (lands: none). */
export function costColors(k: string): Color[] {
  const cost = getDef(k).cost ?? '';
  return COLORS.filter((c) => new RegExp(`\\{[^}]*${c}[^}]*\\}`).test(cost));
}

export type GroupBy = 'mv' | 'color' | 'type' | 'none';
export type SortBy = 'mv' | 'name' | 'rating' | 'color';

const TYPE_ORDER = ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Battle', 'Land'];
export function mainType(k: string): string {
  const t = getDef(k).types;
  if (t.includes('Land')) return 'Land';
  return TYPE_ORDER.find((x) => (t as readonly string[]).includes(x)) ?? 'Other';
}
export function colorGroup(k: string): string {
  if (isLandKey(k)) return 'Land';
  const cs = costColors(k);
  if (!cs.length) return 'Colorless';
  return cs.length > 1 ? 'Multicolor' : COLOR_NAME[cs[0]];
}

export function sortKeys(keys: readonly string[], by: SortBy): string[] {
  const name = (k: string) => getDef(k).name;
  const colorIx = (k: string) => ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Land'].indexOf(colorGroup(k));
  return [...keys].sort((a, b) => {
    if (by === 'name') return name(a).localeCompare(name(b));
    if (by === 'rating') return eloOf(b) - eloOf(a) || name(a).localeCompare(name(b));
    if (by === 'color') return colorIx(a) - colorIx(b) || mvOf(a) - mvOf(b) || name(a).localeCompare(name(b));
    return Number(isLandKey(a)) - Number(isLandKey(b)) || mvOf(a) - mvOf(b) || colorIx(a) - colorIx(b) || name(a).localeCompare(name(b));
  });
}

export interface Column { label: string; keys: string[] }
/** Split cards into labelled columns (empty columns dropped, except mana values 1–5). */
export function columnsOf(keys: readonly string[], by: GroupBy, sort: SortBy = 'mv'): Column[] {
  const sorted = sortKeys(keys, sort === 'mv' && by === 'mv' ? 'color' : sort);
  if (by === 'none') return [{ label: `${keys.length} cards`, keys: sorted }];
  const groups = new Map<string, string[]>();
  const order: string[] = by === 'mv' ? ['0', '1', '2', '3', '4', '5', '6+', 'Land']
    : by === 'color' ? ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Land']
    : [...TYPE_ORDER, 'Other'];
  for (const g of order) groups.set(g, []);
  for (const k of sorted) {
    const g = by === 'mv' ? (isLandKey(k) ? 'Land' : String(Math.min(6, mvOf(k))).replace('6', '6+')) : by === 'color' ? colorGroup(k) : mainType(k);
    groups.get(g)!.push(k);
  }
  return order.map((label) => ({ label, keys: groups.get(label)! })).filter((c) => c.keys.length || (by === 'mv' && ['1', '2', '3', '4', '5'].includes(c.label)));
}

/** One card image (or its name, if there's no image). */
export function CardImg({ k, onClick, onHover, onPointerDown, title, class: cls = '', children }: {
  k: string; onClick?: (e: MouseEvent) => void; onHover?: (k: string | null) => void; onPointerDown?: (e: PointerEvent) => void; title?: string; class?: string; children?: ComponentChildren;
}) {
  const d = getDef(k);
  return (
    <button type="button" class={`card-img ${cls}`} title={title ?? d.name} onClick={onClick} onPointerDown={onPointerDown}
      onPointerEnter={() => onHover?.(k)} onFocus={() => onHover?.(k)}>
      {d.image ? <img src={d.image} alt={d.name} loading="lazy" draggable={false} /> : <span class="card-img-name">{d.name}</span>}
      {children}
    </button>
  );
}

/** Columns of overlapping cards, like a deck laid out on a table. Repeated basics show as one with a count. */
export function CardColumns({ columns, onCard, onHover, onCardDown, stackBasics = true, cardClass }: {
  columns: Column[]; onCard?: (k: string, e: MouseEvent) => void; onHover?: (k: string | null) => void; stackBasics?: boolean; cardClass?: (k: string) => string;
  /** Pointer-down on a card (to start a drag: see dragToCompanion). */
  onCardDown?: (k: string) => (e: PointerEvent) => void;
}) {
  return (
    <div class="card-columns">
      {columns.map((col, ci) => {
        const shown: { k: string; n: number }[] = [];
        for (const k of col.keys) {
          const prev = stackBasics && isBasic(k) ? shown.find((x) => x.k === k) : undefined;
          if (prev) prev.n++; else shown.push({ k, n: 1 });
        }
        return (
          <div class="card-column" key={`${col.label}:${ci}`}>
            <div class="card-column-head"><span>{col.label}</span><b>{col.keys.length}</b></div>
            <div class="card-column-cards">
              {shown.map(({ k, n }, i) => (
                <CardImg key={`${k}:${i}`} k={k} onHover={onHover} class={cardClass?.(k) ?? ''} onClick={onCard ? (e) => onCard(k, e) : undefined} onPointerDown={onCardDown?.(k)}>
                  {n > 1 && <span class="card-count">×{n}</span>}
                </CardImg>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** A colored mana symbol. */
export const Sym = ({ c }: { c: Color | 'C' }) => <span class={`mana-sym ${c.toLowerCase()}`}><i role="img" aria-label={c} /></span>;

/** Nonland cards by mana value, creatures darker. */
export function ManaCurve({ keys }: { keys: readonly string[] }) {
  const spells = keys.filter((k) => !isLandKey(k));
  const bins = Array.from({ length: 8 }, () => ({ creature: 0, other: 0 }));
  for (const k of spells) bins[Math.min(7, mvOf(k))][getDef(k).types.includes('Creature') ? 'creature' : 'other']++;
  const max = Math.max(1, ...bins.map((b) => b.creature + b.other));
  return (
    <div class="mana-curve" aria-label="Mana curve">
      {bins.map((b, i) => (
        <div class="curve-bin" key={i} title={`${i === 7 ? '7+' : i}: ${b.creature} creatures, ${b.other} other`}>
          <span class="curve-n">{b.creature + b.other || ''}</span>
          <div class="curve-bar">
            <div class="curve-other" style={{ height: `${(b.other / max) * 100}%` }} />
            <div class="curve-creature" style={{ height: `${(b.creature / max) * 100}%` }} />
          </div>
          <span class="curve-label">{i === 7 ? '7+' : i}</span>
        </div>
      ))}
    </div>
  );
}

/** How many cards of each kind, and colored symbols per color. */
export function deckBreakdown(keys: readonly string[]) {
  const types: Record<string, number> = {};
  const pips: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  let lands = 0, mvSum = 0, spells = 0;
  for (const k of keys) {
    const t = mainType(k);
    types[t] = (types[t] ?? 0) + 1;
    if (t === 'Land') { lands++; continue; }
    spells++;
    mvSum += mvOf(k);
    for (const m of (getDef(k).cost ?? '').matchAll(/\{([^}]+)\}/g)) for (const c of COLORS) if (m[1].includes(c)) pips[c]++;
  }
  return { types, pips, lands, spells, avgMv: spells ? mvSum / spells : 0 };
}

/** Colors a deck plays: from its spells' costs. */
export function deckColors(keys: readonly string[]): Color[] {
  const { pips } = deckBreakdown(keys);
  return COLORS.filter((c) => pips[c] > 0);
}

/** Identity colors of a pool, strongest first (for drafted pools with nothing in the main deck yet). */
export function poolColors(keys: readonly string[]): Color[] {
  const w: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const k of keys) for (const c of colorsOf(k)) w[c]++;
  return COLORS.filter((c) => w[c] > 0).sort((a, b) => w[b] - w[a]);
}

export function ColorPips({ colors }: { colors: readonly Color[] }) {
  return <span class="color-pips">{colors.map((c) => <Sym key={c} c={c} />)}</span>;
}

/** The hovered card, large, with its text. */
export function CardPreview({ k, placeholder = 'Hover a card to see it here', counts }: {
  k: string | null; placeholder?: string;
  /** Where copies of the card are, e.g. { 'main deck': 7, sideboard: 0 }: shown under the card. */
  counts?: Record<string, readonly string[]>;
}) {
  if (!k) return <div class="card-preview empty">{placeholder}</div>;
  const d = getDef(k);
  const where = counts ? Object.entries(counts).map(([z, keys]) => [z, keys.filter((x) => x === k).length] as const).filter(([, n]) => n > 0) : [];
  return (
    <div class="card-preview">
      {where.length > 0 && <div class="preview-count">{where.map(([z, n]) => <span key={z}><b>×{n}</b> in {z}</span>)}</div>}
      {d.image ? <img src={d.image} alt={d.name} /> : <div class="card-preview-text"><h3>{d.name}</h3><p class="muted">{d.cost}</p><p>{d.text}</p></div>}
    </div>
  );
}

/** The site's main navigation. The Hobbit cube's page (src/page.html) has the same tabs: keep them in step. */
export function SiteNav({ here }: { here: 'home' | 'play' | 'drafts' | 'decks' | 'build' | 'cards' }) {
  // Every page with this navigation is a parchment sheet, like the Hobbit site (not the builder or draft table's header).
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const sheet = nav.current?.closest<HTMLElement>('.site-page, .lobby-setup');
    if (!sheet) return;
    const stop = applyLobbyParchment(sheet);
    // The same element can become the builder or draft table once loaded: don't leave the paper on it.
    return () => { stop(); sheet.style.backgroundImage = ''; };
  }, []);
  const link = (id: typeof here, href: string, label: string) => <a class={here === id ? 'here' : ''} href={href}>{label}</a>;
  return (
    <nav class="site-nav" ref={nav}>
      {link('home', '#', 'Home')}
      {link('play', '#play', 'Play')}
      {link('drafts', '#draft', 'Draft')}
      {link('decks', '#decks', 'Decks')}
      {link('build', '#build', 'Build a deck')}
      {link('cards', '#cards', 'Card list')}
    </nav>
  );
}

/** Links between the pages of a long list: `#decks`, `#decks=2`, ... Nothing for a single page. */
export function Pager({ hash, page, pages }: { hash: string; page: number; pages: number }) {
  if (pages < 2) return null;
  const to = (n: number) => `#${hash}${n > 1 ? `=${n}` : ''}`;
  return (
    <nav class="pager" aria-label="Pages">
      {page > 1 ? <a class="button-link" href={to(page - 1)}>← Previous</a> : <span />}
      <span class="muted">{page} of {pages}</span>
      {page < pages ? <a class="button-link" href={to(page + 1)}>Next →</a> : <span />}
    </nav>
  );
}
