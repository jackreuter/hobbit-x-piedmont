// Vintage cube Equipment, Sagas and reanimation Auras.
import type { CardDef, Ctx, StaticDef, TriggerDef } from '../../engine/def';
import { addCounters, attach, draw, firstObj, gainLife, makeTokens, pump, sacrifice, searchLibrary, T } from '../../engine/effects';
import { manaValue } from '../../engine/mana';
import { getDef, register } from '../../engine/registry';
import { chars, exists, moveObject, on } from '../../engine/state';
import type { GameEvent, GameState, ObjId } from '../../engine/types';
import { equip, equipped, etb, hasType, isCreatureObj, TT } from '../lib';
import { vintageCard } from './index';

const kw = (...ks: string[]) => (c: { keywords: Set<string> }) => { for (const k of ks) c.keywords.add(k); };

/** "Whenever equipped creature deals combat damage ..." */
const equippedDealsCombatDamage = (s: GameState, e: GameEvent, self: { attachedTo?: ObjId | null }) =>
  e.kind === 'damage' && e.combat && self.attachedTo != null && e.source.id === self.attachedTo && e.amount > 0;

/** Prowess, for tokens: "Whenever you cast a noncreature spell, this creature gets +1/+1 until end of turn." */
const prowess: TriggerDef = {
  text: 'Prowess',
  on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && !e.types.includes('Creature'),
  resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 1, 1); },
};

/** The Urza's Saga Construct: +1/+1 for each artifact you control. */
const constructSize: StaticDef = {
  text: 'This token gets +1/+1 for each artifact you control.', layer: '7c',
  affects: (_s, self, o) => o.id === self.id,
  apply: (c, s, self) => {
    const n = s.battlefield.filter((id) => s.objects[id].controller === self.controller && chars(s, s.objects[id]).types.includes('Artifact')).length;
    c.power += n; c.toughness += n;
  },
};

export const EQUIPMENT_TOKENS: CardDef[] = [
  { key: 'token-rebel', name: 'Rebel', token: true, colors: ['R'], types: ['Creature'], subtypes: ['Rebel'], power: 2, toughness: 2 },
  { key: 'token-monk-prowess', name: 'Monk', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Monk'], power: 1, toughness: 1, triggers: [prowess] },
  { key: 'token-construct-urza', name: 'Construct', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Construct'], power: 0, toughness: 0, statics: [constructSize] },
];

/** Animate Dead / Necromancy: return the targeted creature card, attach this to it. */
function reanimate(s: GameState, aura: ObjId, item: { controller: 0 | 1; targets: { kind: string; id?: number }[][] }): void {
  const t = item.targets[0]?.[0];
  const a = s.objects[aura];
  if (!a || a.zone !== 'battlefield') return;
  if (!t || t.kind !== 'object' || !exists(s, t.id!, 'graveyard')) { a.attachedTo = null; moveObject(s, aura, 'graveyard'); return; }
  const n = moveObject(s, t.id!, 'battlefield', { controller: item.controller });
  if (n === null) return;
  a.attachedTo = n;
  a.memory = { ...(a.memory ?? {}), animated: n };
}
const reanimationAura = (penalty: boolean): Partial<CardDef> => ({
  spell: { targets: [TT.cardInGraveyard('Target creature card in a graveyard', (s, o) => getDef(o.def).types.includes('Creature'))], resolve: () => {} },
  onResolve: (s, id, item) => reanimate(s, id, item as never),
  statics: penalty ? [{ text: 'Enchanted creature gets -1/-0.', layer: '7c', affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.power -= 1; } }] : [],
  triggers: [{
    text: "When this leaves the battlefield, that creature's controller sacrifices it.", lookBack: true, on: on.selfLeaves,
    resolve: (c) => { const id = Number(c.source.memory?.animated ?? c.source.attachedTo); if (id && exists(c.s, id, 'battlefield')) sacrifice(c.s, id); },
  }],
});

export const EQUIPMENT: CardDef[] = [
  vintageCard('bok-163', { // Umezawa's Jitte
    triggers: [{ text: 'Whenever equipped creature deals combat damage, put two charge counters on Umezawa’s Jitte.', on: equippedDealsCombatDamage, resolve: (c) => addCounters(c.s, c.sourceId, 'charge', 2) }],
    activated: [
      { text: 'Remove a charge counter: Equipped creature gets +2/+2 until end of turn.', cost: { removeCounter: { counter: 'charge', count: 1 } }, resolve: (c) => { const host = c.s.objects[c.sourceId]?.attachedTo; if (host != null) pump(c.s, [host], 2, 2); } },
      { text: 'Remove a charge counter: Target creature gets -1/-1 until end of turn.', cost: { removeCounter: { counter: 'charge', count: 1 } }, targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined) pump(c.s, [id], -1, -1); } },
      { text: 'Remove a charge counter: You gain 2 life.', cost: { removeCounter: { counter: 'charge', count: 1 } }, resolve: (c) => gainLife(c.s, c.controller, 2) },
      equip('{2}'),
    ],
  }),
  vintageCard('mh2-227', { // Kaldra Compleat
    statics: [equipped(5, 5, kw('first strike', 'trample', 'indestructible', 'haste'))],
    triggers: [
      etb('Living weapon (When this Equipment enters, create a 0/0 black Phyrexian Germ creature token, then attach this to it.)', (c) => { const [g] = makeTokens(c.s, 'token-germ', c.controller); if (g !== undefined) attach(c.s, c.sourceId, g); }),
      {
        text: 'Whenever equipped creature deals combat damage to a creature, exile that creature.',
        on: (s, e, self) => equippedDealsCombatDamage(s, e, self) && e.kind === 'damage' && e.target.kind === 'object',
        resolve: (c) => { const e = c.event; if (e?.kind === 'damage' && e.target.kind === 'object' && exists(c.s, e.target.id, 'battlefield')) moveObject(c.s, e.target.id, 'exile'); },
      },
    ],
    activated: [equip('{7}')],
  }),
  vintageCard('onc-6', { // Glimmer Lens
    triggers: [
      etb('For Mirrodin! (When this Equipment enters, create a 2/2 red Rebel creature token, then attach this to it.)', (c) => { const [r] = makeTokens(c.s, 'token-rebel', c.controller); if (r !== undefined) attach(c.s, c.sourceId, r); }),
      { text: 'Whenever equipped creature and at least one other creature attack, draw a card.', on: (_s, e, self) => e.kind === 'attackersDeclared' && self.attachedTo != null && e.attackers.includes(self.attachedTo) && e.attackers.length >= 2, resolve: (c) => draw(c.s, c.controller, 1) },
    ],
    activated: [equip('{1}{W}')],
  }),
  vintageCard('fut-165', { // Sword of the Meek
    statics: [equipped(1, 2)],
    activated: [equip('{2}')],
    triggers: [{
      text: 'Whenever a 1/1 creature you control enters, you may return this card from your graveyard to the battlefield, then attach it to that creature.',
      zone: 'graveyard', optional: 'Return Sword of the Meek and attach it?',
      on: (s, e, self) => {
        if (e.kind !== 'zoneChange' || e.to !== 'battlefield' || e.newId === null || !s.objects[e.newId]) return false;
        const o = s.objects[e.newId];
        const c = chars(s, o);
        return o.controller === self.owner && c.types.includes('Creature') && c.power === 1 && c.toughness === 1;
      },
      resolve: (c) => {
        const e = c.event;
        if (e?.kind !== 'zoneChange' || e.newId === null || !exists(c.s, c.sourceId, 'graveyard')) return;
        const n = moveObject(c.s, c.sourceId, 'battlefield', { controller: c.controller });
        if (n !== null && exists(c.s, e.newId, 'battlefield')) attach(c.s, n, e.newId);
      },
    }],
  }),
  vintageCard('tdm-103', { // Cori-Steel Cutter
    statics: [equipped(1, 1, kw('trample', 'haste'))],
    activated: [equip('{1}{R}')],
    triggers: [{
      text: 'Flurry — Whenever you cast your second spell each turn, create a 1/1 white Monk creature token with prowess. You may attach this Equipment to it.',
      on: (s, e, self) => e.kind === 'cast' && e.controller === self.controller && s.turnLog.filter((x) => x.kind === 'cast' && x.controller === self.controller).length === 2,
      resolve: (c) => {
        const [m] = makeTokens(c.s, 'token-monk-prowess', c.controller);
        if (m !== undefined && exists(c.s, c.sourceId, 'battlefield') && c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Attach Cori-Steel Cutter to the Monk?' })) attach(c.s, c.sourceId, m);
      },
    }],
  }),
  vintageCard('lea-92', reanimationAura(true)), // Animate Dead
  vintageCard('vis-64', { ...reanimationAura(false), flashIf: () => true, // Necromancy: "You may cast this spell as though it had flash."
    onResolve: (s, id, item) => {
      reanimate(s, id, item as never);
      // "If you cast it any time a sorcery couldn't have been cast, the controller of the permanent it becomes sacrifices it at
      // the beginning of the next cleanup step" (and its leaves trigger takes the creature with it: both go then).
      if (!item.extra?.notSorceryTiming) return;
      const aura = s.objects[id];
      const creature = aura ? Number(aura.memory?.animated ?? aura.attachedTo) : NaN;
      for (const x of [id, creature]) if (s.objects[x]?.zone === 'battlefield') s.objects[x].memory = { ...(s.objects[x].memory ?? {}), sacrificeAtCleanup: 1 };
    },
  } as Partial<CardDef>), // Necromancy
  vintageCard('mh2-259', { // Urza's Saga
    activated: [
      { text: '{T}: Add {C}.', cost: { tap: true }, mana: { produce: ['C'] }, condition: (_s, self) => (self.counters.lore ?? 0) >= 1 },
      { text: "{2}, {T}: Create a 0/0 colorless Construct artifact creature token with 'This token gets +1/+1 for each artifact you control.'", cost: { tap: true, mana: '{2}' }, condition: (_s, self) => (self.counters.lore ?? 0) >= 2, resolve: (c) => void makeTokens(c.s, 'token-construct-urza', c.controller) },
    ],
    saga: [
      { at: [1], text: 'This Saga gains "{T}: Add {C}."', resolve: () => {} },
      { at: [2], text: 'This Saga gains "{2}, {T}: Create a Construct token."', resolve: () => {} },
      { at: [3], text: 'Search your library for an artifact card with mana cost {0} or {1}, put it onto the battlefield, then shuffle.', resolve: (c: Ctx) => {
        const id = searchLibrary(c, c.controller, "Urza's Saga: search for an artifact card with mana cost {0} or {1}", (o) => { const d = getDef(o.def); return d.types.includes('Artifact') && d.cost !== undefined && d.cost !== '' && !d.cost.includes('X') && manaValue(d.cost) <= 1; });
        if (id !== undefined) moveObject(c.s, id, 'battlefield', { controller: c.controller });
      } },
    ],
  }),
  vintageCard('trk-159', { // The Naked Time
    saga: [
      { at: [1], text: 'Search your library for a basic Mountain card, put it onto the battlefield tapped, then shuffle.', resolve: (c: Ctx) => {
        const id = searchLibrary(c, c.controller, 'Search for a basic Mountain card', (o) => !!getDef(o.def).supertypes?.includes('Basic') && !!getDef(o.def).subtypes?.includes('Mountain'));
        if (id !== undefined) moveObject(c.s, id, 'battlefield', { controller: c.controller, tapped: true });
      } },
      { at: [2], text: 'Whenever a creature you control enters this turn, put a +1/+1 counter on it and it gains haste until end of turn.', resolve: (c: Ctx) => { c.s.turnFlags[`nakedTime:${c.sourceId}`] = true; } },
      { at: [3], text: 'Sacrifice a land.', resolve: (c: Ctx) => {
        const lands = c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && hasType(c.s.objects[id], 'Land'));
        const [l] = lands.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Sacrifice a land', options: lands, min: 1, max: 1 }) : [];
        if (l !== undefined) sacrifice(c.s, l);
      } },
    ],
    triggers: [{
      text: 'Chapter II: a creature you control entering this turn gets a +1/+1 counter and haste until end of turn.',
      on: (s, e, self) => !!s.turnFlags[`nakedTime:${self.id}`] && e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller && isCreatureObj(s, s.objects[e.newId]),
      resolve: (c) => {
        const e = c.event;
        if (e?.kind !== 'zoneChange' || e.newId === null || !exists(c.s, e.newId, 'battlefield')) return;
        addCounters(c.s, e.newId, '+1/+1', 1);
        c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [e.newId], keywords: ['haste'], until: 'eot', timestamp: c.s.timestamp++ });
      },
    }],
  }),
];

register(...EQUIPMENT_TOKENS, ...EQUIPMENT);
