// Decks drafted elsewhere (CubeCobra), pasted into the lobby. Reads the export formats CubeCobra offers:
// plain names, "1 Name" (MTGO text), Arena ("Deck" / "Sideboard", "1 Name (SET) 123"), XMage ("SB: 1 [SET:1] Name"),
// Forge ("[Main]" / "[Sideboard]", "1 Name|SET"), MTGO .dek and Cockatrice .cod XML.
import { BASICS } from './cards';
import { allDefs, getDef } from './engine/registry';

export interface DeckLine { name: string; count: number }
export interface ParsedDeck { main: DeckLine[]; side: DeckLine[] }
export interface ImportedDeck {
  /** Engine keys, basics included. */
  main: string[];
  side: string[];
  /** Names nothing matched (with how many copies). */
  unknown: DeckLine[];
}

const SIDE = /^(?:\/\/\s*)?(?:sideboard|side board|side|\[sideboard\]|sb)\s*:?$/i;
const MAIN = /^(?:\/\/\s*)?(?:deck|main|maindeck|main deck|mainboard|\[main\]|\[deck\])\s*:?$/i;
const SKIP_SECTION = /^\[(?!main\]|sideboard\]|deck\])[^\]]*\]$|^(?:commander|companion|about|maybeboard)\s*:?$/i;

const decodeXml = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const attr = (tag: string, name: string) => { const m = new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(tag); return m ? decodeXml(m[1]) : undefined; };

/** One line of a text list: "2 Name", "2x Name", "SB: 1 Name", "1 [SET:12] Name", "1 Name (SET) 12", "1 Name|SET". */
function parseLine(raw: string): { line: DeckLine; side: boolean } | null {
  let s = raw.trim();
  if (!s || s.startsWith('#') || s.startsWith('//')) return null;
  let side = false;
  if (/^SB:\s*/i.test(s)) { side = true; s = s.replace(/^SB:\s*/i, ''); }
  let count = 1;
  const n = /^(\d+)\s*x?\s+/i.exec(s);
  if (n) { count = Number(n[1]); s = s.slice(n[0].length); }
  s = s.replace(/^\[[^\]]*\]\s*/, '')     // XMage: [SET:number]
    .replace(/\|.*$/, '')                  // Forge: |SET|art
    .replace(/\s+\([A-Za-z0-9]{2,6}\)(\s+\S+)?\s*$/, '') // Arena: (SET) number
    .replace(/\s+\*[A-Z]+\*\s*$/, '')      // *F* foil marks
    .trim();
  if (!s || count < 1) return null;
  return { line: { name: s, count: Math.min(count, 99) }, side };
}

export function parseDeckList(text: string): ParsedDeck {
  const out: ParsedDeck = { main: [], side: [] };
  const t = text.trim();
  if (t.startsWith('<')) {
    // Cockatrice: <zone name="main"><card number="1" name="..."/></zone>
    for (const z of t.matchAll(/<zone\b([^>]*)>([\s\S]*?)<\/zone>/gi)) {
      const into = /side/i.test(attr(z[1], 'name') ?? '') ? out.side : out.main;
      for (const c of z[2].matchAll(/<card\b[^>]*>/gi)) {
        const name = attr(c[0], 'name');
        if (name) into.push({ name, count: Number(attr(c[0], 'number') ?? 1) || 1 });
      }
    }
    // MTGO .dek: <Cards CatID="..." Quantity="1" Sideboard="false" Name="..." />
    for (const c of t.matchAll(/<Cards\b[^>]*>/g)) {
      const name = attr(c[0], 'Name');
      if (name) (attr(c[0], 'Sideboard') === 'true' ? out.side : out.main).push({ name, count: Number(attr(c[0], 'Quantity') ?? 1) || 1 });
    }
    return out;
  }
  const lines = t.split(/\r?\n/);
  const marked = lines.some((l) => SIDE.test(l.trim()) || MAIN.test(l.trim()) || /^SB:/i.test(l.trim()));
  let section: 'main' | 'side' | 'skip' = 'main';
  for (const raw of lines) {
    const l = raw.trim();
    if (SIDE.test(l)) { section = 'side'; continue; }
    if (MAIN.test(l)) { section = 'main'; continue; }
    if (SKIP_SECTION.test(l)) { section = 'skip'; continue; }
    if (!l) {
      // MTGO-style lists without headings put the sideboard after a blank line.
      if (!marked && out.main.length) section = 'side';
      continue;
    }
    if (section === 'skip' || /^\w+=/.test(l)) continue; // Forge [metadata] Name=...
    const p = parseLine(l);
    if (p) (p.side || section === 'side' ? out.side : out.main).push(p.line);
  }
  return out;
}

/** Card names compared without case, accents, punctuation or spaces (as on the cube site). */
export const normName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const BASIC_NAMES: Record<string, string> = {
  plains: BASICS.W, island: BASICS.U, swamp: BASICS.B, mountain: BASICS.R, forest: BASICS.G,
  snowcoveredplains: BASICS.W, snowcoveredisland: BASICS.U, snowcoveredswamp: BASICS.B, snowcoveredmountain: BASICS.R, snowcoveredforest: BASICS.G,
};

const indexes = new WeakMap<readonly string[], Map<string, string>>();
/** Name -> engine key, built once per `prefer` list. `prefer` keys win when two cards share a name (e.g. the cube's printing). */
function nameIndex(prefer: readonly string[]): Map<string, string> {
  const done = indexes.get(prefer);
  if (done) return done;
  const m = new Map<string, string>(Object.entries(BASIC_NAMES));
  const add = (name: string, key: string) => { const k = normName(name); if (!m.has(k)) m.set(k, key); };
  const preferred = new Set(prefer);
  const defs = allDefs().filter((d) => !d.token && !d.key.startsWith('basic-'));
  for (const d of [...defs.filter((d) => preferred.has(d.key)), ...defs.filter((d) => !preferred.has(d.key))]) {
    add(d.name, d.key);
    if (d.name.includes(' // ')) add(d.name.split(' // ')[0], d.key);
  }
  indexes.set(prefer, m);
  return m;
}

/** Match a parsed list to engine cards. `prefer`: keys to choose first when a name is ambiguous. */
const NO_KEYS: readonly string[] = [];
export function resolveDeck(parsed: ParsedDeck, prefer: readonly string[] = NO_KEYS): ImportedDeck {
  const idx = nameIndex(prefer);
  const out: ImportedDeck = { main: [], side: [], unknown: [] };
  const take = (lines: DeckLine[], into: string[]) => {
    for (const l of lines) {
      const key = idx.get(normName(l.name)) ?? idx.get(normName(l.name.split(' // ')[0]));
      // A conspiracy (Advantageous Proclamation) is never in the deck itself: it works from the sideboard.
      if (key) for (let i = 0; i < l.count; i++) (getDef(key).types.length ? into : out.side).push(key);
      else out.unknown.push(l);
    }
  };
  take(parsed.main, out.main);
  take(parsed.side, out.side);
  return out;
}

export const importDeck = (text: string, prefer: readonly string[] = NO_KEYS) => resolveDeck(parseDeckList(text), prefer);
