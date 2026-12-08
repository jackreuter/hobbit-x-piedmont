// Vintage cube cards, batch 9: Bolas's Citadel, Redirect Lightning, Shifting Woodland, Tishana's Tidebinder, Booster Tutor.
import type { CardDef, Ctx } from '../../engine/def';
import { counterItem, firstObj, loseLife, stackItemFor } from '../../engine/effects';
import { changeSingleTarget, stackItemLabel } from '../../engine/engine';
import { getDef, hasDef, register } from '../../engine/registry';
import { randInt } from '../../engine/rng';
import { becomeCopy, createObject, exists, log, moveObject, opponent } from '../../engine/state';
import type { GameState, ObjId, PlayerId, StackItem } from '../../engine/types';
import { etb, hasSubtype, hasType, TT } from '../lib';
import { VINTAGE_KEYS, vintageCard } from './index';

const PERMANENT_TYPES = ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker', 'Battle'];
const delirium = (s: GameState, p: PlayerId) => new Set(s.players[p].graveyard.flatMap((id) => getDef(s.objects[id].def).types)).size >= 4;
const singleTarget = (it: StackItem) => it.targets.flat().length === 1;

/** Let `p` pick one of the abilities on the stack (abilities can't be targeted here). */
function chooseAbility(c: Ctx, prompt: string, pred: (it: StackItem) => boolean = () => true): StackItem | undefined {
  const items = c.s.stack.filter((it) => it.kind === 'ability' && pred(it)).reverse();
  if (!items.length) return undefined;
  const k = c.ask<number>(c.controller, { kind: 'option', prompt, options: ['None', ...items.map((it) => stackItemLabel(c.s, it))] });
  return k > 0 ? items[k - 1] : undefined;
}

/**
 * Booster Tutor: "open a booster": 15 different random cards from the vintage cube list (cards already in the game
 * can show up too). Its controller puts one into their hand; the rest leave the game.
 */
export const BOOSTER_SIZE = 15;
function openBooster(c: Ctx): void {
  const s = c.s, p = c.controller;
  const pool = [...new Set(VINTAGE_KEYS)].filter((k) => hasDef(k) && !getDef(k).token && getDef(k).types.length > 0);
  const keys: string[] = [];
  while (keys.length < Math.min(BOOSTER_SIZE, pool.length)) {
    const k = pool.splice(randInt(s, pool.length), 1)[0];
    keys.push(k);
  }
  const pack = keys.map((k) => createObject(s, k, p, 'exile').id);
  log(s, `${s.players[p].name} opens a booster: ${keys.map((k) => getDef(k).name).join(', ')}`);
  const [pick] = c.ask<ObjId[]>(p, { kind: 'objects', prompt: 'Booster Tutor: put one of these cards into your hand', options: [...pack], min: 1, max: 1, reveal: [...pack] });
  for (const id of pack) {
    if (id === pick) continue;
    const ex = s.players[p].exile;
    const i = ex.indexOf(id);
    if (i >= 0) ex.splice(i, 1);
    delete s.objects[id];
  }
  if (pick !== undefined && exists(s, pick, 'exile')) {
    log(s, `${s.players[p].name} puts ${getDef(s.objects[pick].def).name} into their hand`);
    moveObject(s, pick, 'hand');
  }
}

export const BATCH9: CardDef[] = [
  vintageCard('war-79', { // Bolas's Citadel
    playsFromLibraryTop: true,
    activated: [{ text: '{T}, Sacrifice ten nonland permanents: Each opponent loses 10 life.',
      cost: { tap: true, sacrifice: { count: 10, prompt: 'Sacrifice ten nonland permanents', filter: (_s, o) => !hasType(o, 'Land') } },
      resolve: (c) => loseLife(c.s, opponent(c.controller), 10) }],
  }),
  vintageCard('tla-151', { // Redirect Lightning
    cost: '{2}{R}',
    altCosts: [{ name: 'pay 5 life', cost: '{R}', life: 5, condition: (s, p) => s.players[p].life >= 5 }],
    partial: 'It targets spells; to redirect an ability, cast it with no target and choose the ability as it resolves.',
    spell: {
      targets: [{ ...TT.spell('Target spell with a single target', (s, o) => { const it = stackItemFor(s, o.id); return !!it && singleTarget(it); }), min: 0 }],
      resolve: (c) => {
        const id = firstObj(c);
        const it = id !== undefined ? stackItemFor(c.s, id) : chooseAbility(c, 'Redirect Lightning: change the target of which ability?', singleTarget);
        if (it) changeSingleTarget(c, it.id);
      },
    },
  }),
  vintageCard('mh3-228', { // Shifting Woodland
    entersTapped: (s, p) => !s.battlefield.some((id) => s.objects[id].controller === p && hasSubtype(s.objects[id], 'Forest')),
    activated: [{ text: 'Delirium — {2}{G}{G}: This land becomes a copy of target permanent card in your graveyard until end of turn. Activate only if there are four or more card types among cards in your graveyard.',
      cost: { mana: '{2}{G}{G}' },
      condition: (s, self) => delirium(s, self.controller),
      targets: [TT.cardInGraveyard('Target permanent card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.some((t) => PERMANENT_TYPES.includes(t)))],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'graveyard') || !exists(c.s, c.sourceId, 'battlefield')) return;
        becomeCopy(c.s, c.sourceId, c.s.objects[id].def);
        const o = c.s.objects[c.sourceId];
        o.memory = { ...(o.memory ?? {}), copyUntilEot: c.s.turn };
      } }],
  }),
  vintageCard('plci-81p', { // Tishana's Tidebinder
    partial: 'The ability to counter is chosen as the trigger resolves rather than targeted.',
    removesAbilities: (_s, self, o) => self.memory?.tidebound === o.id,
    triggers: [etb('When this creature enters, counter up to one target activated or triggered ability. If an ability of an artifact, creature, or planeswalker is countered this way, that permanent loses all abilities for as long as this creature remains on the battlefield.', (c) => {
      const it = chooseAbility(c, "Tishana's Tidebinder: counter which ability?");
      if (!it || !counterItem(c.s, it.id)) return;
      const src = c.s.objects[it.obj];
      const types = it.source?.types ?? (src ? getDef(src.def).types : []);
      const self = c.s.objects[c.sourceId];
      if (src?.zone === 'battlefield' && types.some((t) => t === 'Artifact' || t === 'Creature' || t === 'Planeswalker') && self?.zone === 'battlefield') {
        self.memory = { ...(self.memory ?? {}), tidebound: src.id };
        log(c.s, `${getDef(src.def).name} loses all abilities while Tishana's Tidebinder remains`);
      }
    })],
  }),
  vintageCard('unh-51', { // Booster Tutor
    partial: 'The booster is 15 different random cards from the vintage cube list.',
    spell: { resolve: openBooster },
  }),
];

register(...BATCH9);
