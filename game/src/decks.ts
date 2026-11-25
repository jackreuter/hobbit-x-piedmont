// The drafted decks, copied from the sheet (main decks; the sheet doesn't store basic lands).
// Sideboards are snapshotted in sideboards.json; the preparation table adjusts cards and basics.
import { BASICS } from './cards';
import { getDef, hasDef } from './engine/registry';
import type { Color } from './engine/types';

/** Every drafted deck, as saved in the sheet (key = the sheet's deck key). Newest draft first. */
export const DECKS: Record<string, { name: string; pilot: string; date: string; cards: readonly string[] }> = {
  'kmw4cce1z': { name: "Three Gollums", pilot: "Angela", date: '2026-11-01', cards: ['ltr-164', 'tdm-193', 'neo-175', 'hob-72', 'hob-70', 'ecl-104', 'hob-60', 'hob-130', 'spm-115', 'c19-203', 'hob-133', 'hob-84', 'hob-77', 'iko-102', 'hob-62', 'hob-1', 'hob-71', 'hob-139', 'spm-64', 'hoc-190', 'hob-78', 'eld-249', 'dsk-99', 'hob-188', 'msc-224'] },
  'kmw4c0xn5': { name: "My Precious Aragorn", pilot: "Shalmiyev", date: '2026-11-01', cards: ['hob-17', 'ltc-496', 'msc-777', 'cmr-299', 'hob-177', 'hob-13', 'hob-15', 'hob-14', 'jmp-100', 'spm-84', 'hob-172', 'spm-161', 'hob-165', 'fra-199', 'spm-183', 'hob-8', 'hob-185', 'ltc-492', 'lci-163', 'hob-95', 'hob-28', 'hob-176', 'hob-21', 'hob-16', 'hob-106', 'tmc-82'] },
  'kmw4bsmb9': { name: "Army of Mordor", pilot: "Eric", date: '2026-11-01', cards: ['uma-197', 'ltr-254', 'iko-136', 'hob-91', 'ltr-129', 'spm-77', 'hob-173', 'hob-89', 'tla-259', 'hob-113', 'hob-99', 'iko-56', 'hob-92', 'ltr-128', 'stx-117', 'ltr-74', 'ltc-501', 'iko-121', '2xm-52', 'hob-32', 'ltr-150', 'ltr-119', 'hob-49', 'plst-dmr-118'] },
  'kmw00rdvk': { name: "Galadriel & Bombadil", pilot: "Furf", date: '2026-11-01', cards: ['2xm-157', 'ltr-26', 'msc-575', 'ltc-500', 'hob-27', 'hob-18', 'hob-116', 'msc-820', 'hob-142', 'iko-160', 'nec-147', 'ltr-249', 'hob-22', 'hob-124', 'tmt-182', 'hob-50', 'cmm-906', 'ltr-25', 'ltr-234', 'ltc-498', 'spm-151', 'ltc-497', 'hob-126', 'dsk-267', 'dsk-258', 'hob-182', 'spm-186'] },
  'kmvzmfbo4': { name: "Double Donatello", pilot: "Jack", date: '2026-11-01', cards: ['tdm-46', 'eoc-137', 'hob-179', 'spm-164', 'hob-104', 'ltc-491', 'sos-47', 'cn2-157', 'clb-66', 'w17-10', 'hob-55', 'ltr-57', 'dds-58', 'inr-45', 'iko-50', 'tmt-38', 'hob-52', 'tmt-35', 'ltr-219', 'hob-145', 'hob-45', 'tdm-265', 'tmt-136', 'hob-144', 'tdm-263', 'ncc-444'] },
  'kmvujo425': { name: "Bird Tokens", pilot: "Furf", date: '2026-10-19', cards: ['hob-8', 'cmm-12', 'tdm-25', 'dsk-77', 'msc-777', 'cmr-499', 'spm-164', 'fdn-694', 'hob-2', 'hob-177', 'hob-130', 'hob-20', 'hob-29', 'msc-820', 'msc-776', 'ddk-14', 'hob-45', 'spm-186', 'hob-155', 'hob-184', 'ima-61', 'c21-249', 'hob-146', 'tdm-239', 'moc-336', 'dsk-264', 'hob-38', 'hob-33'] },
  'kmvujl9e0': { name: "Guy In The Chair", pilot: "Tim", date: '2026-10-19', cards: ['spm-115', 'hob-120', 'hob-123', 'tdm-147', 'hob-150', 'dsk-110', 'hob-116', 'hob-127', 'spm-102', 'jmp-229', 'hob-158', 'hob-65', 'hob-71', '2x2-42', 'hob-74', 'hob-132', 'hob-68', 'hob-156', 'moc-309', 'hob-137', 'hob-75', 'hob-69', 'hob-138'] },
  'kmvujcwmn': { name: "Draw that Bird", pilot: "Shalmiyev", date: '2026-10-19', cards: ['spm-140', 'spm-132', 'hob-99', 'hob-51', 'hob-179', 'tdc-99', 'hob-163', 'hob-43', 'hob-41', '2xm-157', 'tdc-229', 'woe-249', 'hob-135', 'hob-52', 'spm-148', 'hob-32', 'eoe-129', 'hob-134', 'stx-136', 'hob-34', 'spm-77', 'dds-25', 'dsk-191', 'hob-188'] },
  'kmvujchlc': { name: "Doc Elrond", pilot: "Eric", date: '2026-10-19', cards: ['hob-36', 'hob-126', 'spm-65', 'iko-77', 'cmm-131', 'acr-30', 'iko-50', 'spm-137', 'hob-54', 'akh-69', 'hob-168', 'iko-86', 'tdm-47', 'tdm-193', 'hob-62', 'fdn-181', 'hob-39', 'tdm-85', 'hob-85', 'hob-55', 'spm-62', 'dsk-99', 'msc-783', 'spm-179', 'dsk-263', 'dsk-268', 'ncc-444'] },
  'kmvuixtqu': { name: "Equipped Dwarves", pilot: "Jack", date: '2026-10-19', cards: ['hob-16', 'hob-172', 'hob-88', 'lci-163', 'thb-16', 'hob-6', 'hob-104', 'cmr-299', 'hob-102', 'hob-187', 'hob-7', 'jmp-100', 'hob-94', 'hob-26', 'hob-147', 'hob-14', 'hob-108', 'hob-114', 'msh-41', 'hob-10', 'acr-36', 'dds-58', 'hob-4', 'hob-152'] },
  'd1-tim': { name: "Goblins & Artifacts", pilot: "Tim", date: '2026-10-12', cards: ['hob-173', 'hob-11', 'hob-90', 'iko-136', 'hob-98', 'hob-172', '2xm-237', 'spm-65', 'eoe-156', 'woe-249', 'msc-774', 'fdn-252', 'iko-8', 'hob-100', 'hob-112', 'rtr-99', 'hob-180', 'c21-245', 'hob-1', 'hob-20', 'hob-88', 'lci-163', 'hob-92', 'hob-185', 'hob-181'] },
  'd1-jack': { name: "Dwarf Control", pilot: "Jack", date: '2026-10-12', cards: ['iko-137', 'hob-101', 'hob-162', '2xm-52', 'fdn-691', 'hob-43', 'hob-55', 'eoe-129', 'dsk-265', 'sos-47', 'spm-148', 'thb-133', 'iko-50', 'dsk-77', 'hob-53', 'stx-52', 'hob-91', 'tdc-99', 'hob-32', 'hob-39', 'hob-114', 'spm-179', 'hob-51', 'hob-87', 'acr-36', 'tmc-82', 'hob-177'] },
  'd1-furf': { name: "Big Bear", pilot: "Furf", date: '2026-10-12', cards: ['hob-135', 'hob-127', 'spm-164', 'hob-116', 'hob-33', 'hob-132', 'iko-143', 'hob-130', 'hob-126', 'hob-125', 'hob-144', 'hob-123', 'spm-115', 'hob-179', 'hob-16', 'hob-142', 'cmr-252', 'hob-56', 'hob-120', 'msc-776', 'hob-3', 'rtr-151', 'hob-137', 'msc-240', 'dsk-262', 'fdn-694', 'cmr-499', 'ncc-444', 'ncc-445'] },
  'd1-eric': { name: "Fliers & Sacrifice", pilot: "Eric", date: '2026-10-12', cards: ['hob-6', 'spm-67', 'hob-69', 'tdm-85', 'hob-64', 'iko-77', 'hob-26', 'hob-80', 'spm-64', 'soc-310', 'hob-71', 'hob-156', 'hob-84', 'mid-40', 'hob-60', 'jmp-100', 'fdn-662', 'tdm-9', 'ogw-153', 'eoe-10', 'hob-79', 'inr-45', 'iko-86', 'tdm-263'] },
};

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

/** Cards in a deck the game can't play yet (not built). Empty means the deck is ready. */
export function unbuilt(cards: readonly string[]): string[] {
  return [...new Set(cards.filter((k) => !hasDef(k)))];
}

/** Hide legacy owner suffixes outside the deck picker, including saved rooms/results. */
export function deckDisplayName(label: string): string {
  return Object.values(DECKS).find(d => `${d.name} (${d.pilot})` === label)?.name ?? label;
}
