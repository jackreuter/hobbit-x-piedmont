// The v1 decks, as saved in the sheet (main decks; the sheet doesn't store basic lands).
import { BASICS } from './cards';
import { getDef } from './engine/registry';
import type { Color } from './engine/types';

export const DECKS = {
  tim: {
    name: 'Goblins & Artifacts', pilot: 'Tim',
    cards: ['hob-173', 'hob-11', 'hob-90', 'iko-136', 'hob-98', 'hob-172', '2xm-237', 'spm-65', 'eoe-156', 'woe-249', 'msc-774', 'fdn-252', 'iko-8', 'hob-100', 'hob-112', 'rtr-99', 'hob-180', 'c21-245', 'hob-1', 'hob-20', 'hob-88', 'lci-163', 'hob-92', 'hob-185', 'hob-181'],
  },
  eric: {
    name: 'Doc Elrond', pilot: 'Eric',
    cards: ['hob-36', 'hob-126', 'spm-65', 'iko-77', 'cmm-131', 'acr-30', 'iko-50', 'spm-137', 'hob-54', 'akh-69', 'hob-168', 'iko-86', 'tdm-47', 'tdm-193', 'hob-62', 'fdn-181', 'hob-39', 'tdm-85', 'hob-85', 'hob-55', 'spm-62', 'dsk-99', 'msc-783', 'spm-179', 'dsk-263', 'dsk-268', 'ncc-444'],
  },
} as const;

/**
 * Fill a deck to `size` cards with basic lands, split by the colored mana symbols in its spells
 * (every color that appears gets at least one). A starting point the players can edit before a game.
 */
export function withBasics(cards: readonly string[], size = 40): string[] {
  const need = size - cards.length;
  if (need <= 0) return [...cards];
  const pips: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const k of cards) {
    for (const m of (getDef(k).cost ?? '').matchAll(/\{([WUBRG])\}/g)) pips[m[1] as Color]++;
  }
  const colors = (Object.keys(pips) as Color[]).filter((c) => pips[c] > 0);
  if (!colors.length) return [...cards, ...Array(need).fill(BASICS.R)];
  const total = colors.reduce((n, c) => n + pips[c], 0);
  const counts = colors.map((c) => ({ c, n: Math.max(1, Math.floor((need * pips[c]) / total)) }));
  let sum = counts.reduce((n, x) => n + x.n, 0);
  counts.sort((a, b) => pips[b.c] - pips[a.c]);
  for (let i = 0; sum < need; i = (i + 1) % counts.length, sum++) counts[i].n++;
  for (let i = counts.length - 1; sum > need; sum--) { while (counts[i].n <= 1) i--; counts[i].n--; }
  return [...cards, ...counts.flatMap((x) => Array(x.n).fill(BASICS[x.c]))];
}
