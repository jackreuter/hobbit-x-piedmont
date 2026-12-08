// Vintage cube cards, batch 4: protection from colors, entry and casting restrictions, clones.
import type { CardDef, Ctx } from '../../engine/def';
import { dealDamage, firstObj, grant, T, transform } from '../../engine/effects';
import { protectFrom } from '../../engine/protection';
import { getDef, register } from '../../engine/registry';
import { becomeCopy, chars, exists } from '../../engine/state';
import type { ObjId, PlayerId, ProtectionColor } from '../../engine/types';
import { hasType, isCreatureObj, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

const COLOR_NAMES: Record<ProtectionColor, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };

/** "Target creature you control gains protection from the color of your choice until end of turn." */
function runes(c: Ctx, choices: ProtectionColor[]): void {
  const id = firstObj(c);
  if (id === undefined || !exists(c.s, id, 'battlefield')) return;
  const pick = c.ask<number>(c.controller, { kind: 'option', prompt: 'Protection from which color?', options: choices.map((k) => COLOR_NAMES[k]) });
  protectFrom(c.s, id, [], [choices[pick] ?? choices[0]]);
}
/** "You may have this enter as a copy of ..." from the given candidates. */
function enterAsCopy(c: Ctx, options: ObjId[], prompt: string, except: Parameters<typeof becomeCopy>[3] = {}): void {
  if (!options.length) return;
  const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt, options, min: 0, max: 1 });
  if (pick === undefined) return;
  becomeCopy(c.s, c.sourceId, c.s.objects[pick].def, except);
}
const yourCreature = (prompt: string) =>
  T.where(prompt, (s, o, p) => o.controller === p && chars(s, o).types.includes('Creature'));

export const BATCH4: CardDef[] = [
  vintageCard('ulg-14', { // Mother of Runes
    activated: [{ text: '{T}: Target creature you control gains protection from the color of your choice until end of turn.', cost: { tap: true },
      targets: [yourCreature('Target creature you control')], resolve: (c) => runes(c, ['W', 'U', 'B', 'R', 'G']) }],
  }),
  vintageCard('mh1-13', { // Giver of Runes
    activated: [{ text: '{T}: Another target creature you control gains protection from colorless or from the color of your choice until end of turn.', cost: { tap: true },
      targets: [T.where('Another target creature you control', (s, o, p, src) => o.id !== src && o.controller === p && chars(s, o).types.includes('Creature'))],
      resolve: (c) => runes(c, ['C', 'W', 'U', 'B', 'R', 'G']) }],
  }),
  vintageCard('znr-4', { // Archon of Emeria
    oneSpellPerTurn: true,
    makesEnterTapped: (s, self, o) => o.controller !== self.controller && getDef(o.def).types.includes('Land') && !(getDef(o.def).supertypes ?? []).includes('Basic') && exists(s, self.id, 'battlefield'),
  }),
  vintageCard('om1-145', { // Spider-Woman, Stunning Savior
    makesEnterTapped: (_s, self, o) => o.controller !== self.controller && getDef(o.def).types.some((t) => t === 'Artifact' || t === 'Creature'),
  }),
  vintageCard('tdm-5', { // Clarion Conqueror
    locksActivations: (s, _self, o) => chars(s, o).types.some((t) => t === 'Artifact' || t === 'Creature' || t === 'Planeswalker'),
  }),
  vintageCard('c14-5', { exilesUncastCreatures: true }), // Containment Priest
  vintageCard('msh-18', { // Jennifer Walters (a modal double-faced card that can also transform)
    opponentsCantCastOnYourTurn: true,
    activated: [{ text: '{3}{G}{W}{W}: Transform Jennifer Walters. Activate only as a sorcery.', cost: { mana: '{3}{G}{W}{W}' }, sorcery: true,
      resolve: (c) => void transform(c.s, c.sourceId) }],
  }),
  vintageCard('msh-18b', { // The Sensational She-Hulk
    frontFace: 'msh-18',
    keywords: ['reach', 'trample'],
    opponentsCantCastOnYourTurn: true,
    triggers: [{ text: 'Whenever a creature you control is dealt damage, you may have The Sensational She-Hulk deal that much damage to any target. Do this only once each turn.',
      on: (s, e, self) => e.kind === 'damage' && e.target.kind === 'object' && e.amount > 0 && !s.turnFlags[`sheHulk:${self.id}`]
        && !!s.objects[e.target.id] && s.objects[e.target.id].controller === self.controller && isCreatureObj(s, s.objects[e.target.id]),
      optional: 'Have The Sensational She-Hulk deal that much damage to any target?',
      targets: [TT.any()],
      resolve: (c) => {
        const e = c.event, t = c.targets[0]?.[0];
        if (e?.kind !== 'damage' || !t || c.s.turnFlags[`sheHulk:${c.sourceId}`]) return;
        c.s.turnFlags[`sheHulk:${c.sourceId}`] = true; // "Do this only once each turn."
        dealDamage(c.s, srcSnap(c), t, e.amount);
      } }],
  }),
  vintageCard('tsr-321', { // True-Name Nemesis
    asEnters: (c) => {
      const pick = c.ask<number>(c.controller, { kind: 'option', prompt: 'True-Name Nemesis: choose a player', options: c.s.players.map((p) => p.name) });
      const p = (c.s.players[pick] ? pick : 1 - c.controller) as PlayerId;
      const o = c.s.objects[c.sourceId];
      o.memory = { ...(o.memory ?? {}), protectedFromPlayer: p };
    },
  }),
  vintageCard('2xm-61', { // Phyrexian Metamorph
    asEnters: (c) => enterAsCopy(c, c.s.battlefield.filter((id) => id !== c.sourceId && chars(c.s, c.s.objects[id]).types.some((t) => t === 'Artifact' || t === 'Creature')),
      'You may have it enter as a copy of an artifact or creature', { addTypes: ['Artifact'] }),
  }),
  vintageCard('trc-63', { // Voq, Torchbearer
    asEnters: (c) => enterAsCopy(c, c.s.players.flatMap((p) => p.graveyard).filter((id) => hasType(c.s.objects[id], 'Creature')),
      'You may have Voq enter as a copy of a creature card in a graveyard', { addSubtypes: ['Klingon', 'Spy'], addKeywords: ['menace'] }),
  }),
  vintageCard('jud-133', { // Sylvan Safekeeper
    activated: [{ text: 'Sacrifice a land: Target creature you control gains shroud until end of turn.',
      cost: { sacrifice: { count: 1, prompt: 'Sacrifice a land', filter: (s, o) => chars(s, o).types.includes('Land') } },
      targets: [yourCreature('Target creature you control')],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) grant(c.s, [id], ['shroud']); } }],
  }),
];

register(...BATCH4);
