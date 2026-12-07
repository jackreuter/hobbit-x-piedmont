import type { ManaType } from '../engine/types';

// Effects that cannot be inferred from ActivatedDef.mana. Audited against cards/data.json
// and the card implementations. Counts describe source cards, not mana/token quantities.
export const TREASURE_MAKERS = new Set([
  'fdn-252', 'fdn-253', 'hob-1', 'hob-104', 'hob-15', 'hob-164', 'hob-177',
  'hob-83', 'hob-94', 'ltr-101', 'ltr-150', 'ltr-42', 'ltr-86', 'msc-792', 'tdc-229',
  // Vintage cube
  'big-11', 'cmr-74', 'hob-305', 'khm-142', 'mh2-138', 'ncc-81', 'neo-141',
]);
export const BASIC_FETCHES = new Set([
  'tmc-82', 'hob-184', 'msc-240', 'hob-181', 'cmm-906', 'hob-124', 'hob-179',
  'hob-2', 'hob-3', 'inr-273', 'moc-296', 'moc-336', 'spm-115', 'tla-172', 'hob-26',
]);
export const TYPED_FETCHES: Record<string, { types: string[]; basic?: boolean }> = {
  'hob-103': { types: ['Mountain'] }, 'hob-142': { types: ['Forest'] },
  'hoc-164': { types: ['Plains'] }, 'hoc-191': { types: ['Swamp'] },
  'hoc-199': { types: ['Mountain'] }, 'spm-84': { types: ['Mountain'], basic: true },
  'tla-126': { types: ['Mountain', 'Cave'] },
};
export const OTHER_MANA: Record<string, { colors: ManaType[]; reason: string }> = {
  'dmr-196': { colors: ['R'], reason: 'attack trigger' },
  'hob-90': { colors: ['R'], reason: 'Saga chapters' },
  'hob-99': { colors: ['R'], reason: 'first main phase' },
  'ltc-498': { colors: ['G'], reason: 'another creature must enter' },
  '2xm-237': { colors: ['C'], reason: 'dies trigger' },
  'fra-1': { colors: ['C'], reason: 'grants a land a mana ability' },
  'ecl-7': { colors: ['W', 'G'], reason: 'transform and control other creatures' },
};
