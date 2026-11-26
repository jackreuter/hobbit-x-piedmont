import { canAttach } from '../engine/protection';
import { sacrifice } from '../engine/effects';
import { tap } from '../engine/effects';
import { CREATURE_TYPES } from '../engine/creature-types';
// Cards from the drafts of 2026-10-12 and 2026-10-19 (part 1).
import type { CardDef, Ctx } from '../engine/def';
import {
  addCounters, amass, atNextEndStep, attach, creaturesOf, dealDamage, destroy, discard, draw, exile, firstObj, firstPlayer,
  gainLife, grant, loseLife, makeTokens, pump, scry, searchLibrary, surveil, T,
} from '../engine/effects';
import { payMana } from '../engine/engine';
import { parseCost } from '../engine/mana';
import { getDef, register } from '../engine/registry';
import { shuffle } from '../engine/rng';
import { chars, exists, log, moveObject, obj, opponent } from '../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../engine/types';
import {
  allTargets, anotherEnters, atYour, attacks, card, controls, counterTargetSpell, dies, equip, equipped, etb, fight,
  hasSubtype, isArtifactObj, isCreatureObj, landfall, leaves, mana, manaAny, srcSnap, treasure, TT, youCast,
} from './lib';

const counterOn = (s: GameState, id: ObjId | undefined, n = 1, kind = '+1/+1') => { if (id !== undefined && exists(s, id, 'battlefield')) addCounters(s, id, kind, n); };
const isBasicLand = (o: GameObject) => (getDef(o.def).supertypes ?? []).includes('Basic') && getDef(o.def).types.includes('Land');
const isInstantOrSorcery = (o: GameObject) => getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery');
const dual13 = (s: GameState) => !s.players.some((p) => p.life <= 13);
const enduring = (s: GameState, p: PlayerId) => s.players[p].enduringStory;
const landsOfP = (s: GameState, p: PlayerId) => s.battlefield.filter((id) => s.objects[id].controller === p && chars(s, s.objects[id]).types.includes('Land')).length;
const spellsInGraveyard = (s: GameState, p: PlayerId) => s.players[p].graveyard.filter((id) => isInstantOrSorcery(s.objects[id])).length;
function fetchTo(c: Ctx, prompt: string, pred: (o: GameObject) => boolean, where: 'battlefield-tapped' | 'battlefield' | 'hand' | 'top'): void {
  const id = searchLibrary(c, c.controller, prompt, pred);
  if (id === undefined) return;
  if (where === 'hand') { moveObject(c.s, id, 'hand'); return; }
  if (where === 'top') { const lib = c.s.players[c.controller].library; lib.splice(lib.indexOf(id), 1); lib.unshift(id); return; }
  const n = moveObject(c.s, id, 'battlefield', { controller: c.controller });
  if (n !== null && where === 'battlefield-tapped') c.s.objects[n].tapped = true;
}
/** Put cards on the bottom of a library in random order. */
function toBottomRandom(s: GameState, p: PlayerId, ids: ObjId[]): void {
  const lib = s.players[p].library;
  const rest = ids.filter((id) => lib.includes(id));
  shuffle(s, rest);
  for (const id of rest) { lib.splice(lib.indexOf(id), 1); lib.push(id); }
}
/** Exile a permanent until the source leaves the battlefield (remembered on the source). */
function exileUntilLeaves(c: Ctx, id: ObjId): void {
  if (!exists(c.s, id, 'battlefield')) return;
  const owner = obj(c.s, id).owner;
  const n = moveObject(c.s, id, 'exile');
  const src = c.s.objects[c.sourceId];
  if (n !== null && src && src.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), held: `${src.memory?.held ?? ''}${n}:${owner},` };
}
/** Return what exileUntilLeaves took (in a leaves-the-battlefield trigger). */
function returnHeld(c: Ctx): void {
  const held = String((c.source as { memory?: Record<string, string | number> }).memory?.held ?? '');
  for (const part of held.split(',').filter(Boolean)) {
    const [id, owner] = part.split(':').map(Number);
    if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'battlefield', { controller: owner as PlayerId });
  }
}
/** Equipment that makes a token and attaches to it when it enters. */
const makesBearer = (token: string) => etb('When this Equipment enters, create a token, then attach this to it.', (c) => {
  const [t] = makeTokens(c.s, token, c.controller);
  if (t !== undefined) attach(c.s, c.sourceId, t);
});
/** "Ferocious": you control a creature with power 4 or greater. */
const ferocious = (s: GameState, p: PlayerId) => controls(s, p, (o) => isCreatureObj(s, o) && chars(s, o).power >= 4).length > 0;
/** A fractal 0/0 with n +1/+1 counters. */
const fractal = (s: GameState, p: PlayerId, n: number) => { for (const id of makeTokens(s, 'token-fractal', p)) addCounters(s, id, '+1/+1', n); };

export const OCT_TOKENS: CardDef[] = [
  {
    key: 'token-assassin', name: 'Assassin', token: true, colors: ['B'], types: ['Creature'], subtypes: ['Assassin'], power: 1, toughness: 1, keywords: ['menace'],
    // Origin of the Hidden Ones, chapter III: this turn, attacking Assassins bring another.
    triggers: [{
      text: 'Whenever an Assassin you control attacks this turn (Origin of the Hidden Ones III), create a tapped and attacking 1/1 Assassin with menace.',
      on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && !!s.turnFlags[`assassins:${self.controller}`],
      resolve: (c) => { const [id] = makeTokens(c.s, 'token-assassin', c.controller, 1, { tapped: true }); if (id !== undefined) c.s.combat?.attackers.push(id); },
    }],
  },
  { key: 'token-soldier', name: 'Soldier', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Soldier'], power: 1, toughness: 1 },
  { key: 'token-bear', name: 'Bear', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Bear'], power: 2, toughness: 2 },
  { key: 'token-wolf', name: 'Wolf', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Wolf'], power: 2, toughness: 2 },
  { key: 'token-bird', name: 'Bird', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Bird'], power: 1, toughness: 1, keywords: ['flying'] },
  { key: 'token-fractal', name: 'Fractal', token: true, colors: ['G', 'U'], types: ['Creature'], subtypes: ['Fractal'], power: 0, toughness: 0 },
  { key: 'token-manifest', name: 'Face-down creature', token: true, colors: [], types: ['Creature'], subtypes: [], power: 2, toughness: 2,
    image: 'https://backs.scryfall.io/normal/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg' }, // shown face down
];

export const OCT_A: CardDef[] = [
  card('2x2-42', { // Capture Sphere
    spell: { targets: [T.creature('Enchant creature')] },
    triggers: [etb('When this Aura enters, tap enchanted creature.', (c) => { const h = c.s.objects[c.sourceId]?.attachedTo; if (h != null && exists(c.s, h, 'battlefield')) tap(c.s, h); })],
    statics: [{ text: "Enchanted creature doesn't untap during its controller's untap step.", layer: 6, affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.noUntap = true; } }],
  }),
  card('acr-36', { // Origin of the Hidden Ones
    saga: [
      { at: [1], text: 'This Saga deals 4 damage to any target.', targets: [TT.any()], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 4) },
      { at: [2], text: 'Create two 1/1 black Assassins with menace.', resolve: (c) => void makeTokens(c.s, 'token-assassin', c.controller, 2) },
      { at: [3], text: 'This turn, whenever an Assassin you control attacks, create a tapped and attacking 1/1 Assassin with menace.', resolve: (c) => { const o = c.s.objects[c.sourceId]; if (o) o.memory = { ...(o.memory ?? {}), iii: c.s.turn }; c.s.turnFlags[`assassins:${c.controller}`] = true; } },
    ],
  }),
  card('c21-249', { statics: [equipped(3, 0, (c) => { c.keywords.add('trample'); c.keywords.add('lifelink'); })], activated: [equip('{3}')] }), // Loxodon Warhammer
  card('cmm-12', { statics: [equipped(1, 1)], activated: [equip('{1}')], triggers: [makesBearer('token-soldier')] }), // Ancestral Blade
  card('cmr-252', { // Scrounging Bandar
    entersWithCounters: { '+1/+1': 2 },
    triggers: [atYour('upkeep', 'At the beginning of your upkeep, you may move any number of +1/+1 counters from this creature onto another target creature.', (c) => {
      const t = firstObj(c);
      const me = c.s.objects[c.sourceId];
      if (t === undefined || !me || t === me.id) return;
      const have = me.counters['+1/+1'] ?? 0;
      if (!have) return;
      const opts = Array.from({ length: have + 1 }, (_, i) => `${i}`);
      const n = c.ask<number>(c.controller, { kind: 'option', prompt: 'Move how many +1/+1 counters?', options: opts });
      if (!n) return;
      me.counters['+1/+1'] = have - n;
      addCounters(c.s, t, '+1/+1', n);
    }, {
      // "May": the target is optional (moving none is the same as not choosing one), and with no counters there's nothing to do.
      targets: [TT.upTo(T.where('Up to one other target creature', (s, o, _ctl, src) => isCreatureObj(s, o) && o.id !== src))],
      on: (s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller && (s.objects[self.id]?.counters['+1/+1'] ?? 0) > 0,
    })],
  }),
  card('cmr-499', { // Transguild Promenade
    entersTapped: true, activated: [manaAny()],
    triggers: [etb('When this land enters, sacrifice it unless you pay {1}.', (c) => {
      const pay = c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Pay {1} to keep Transguild Promenade? (have the mana floating)' });
      if (!(pay && payMana(c.s, c.controller, parseCost('{1}'))) && exists(c.s, c.sourceId, 'battlefield') && obj(c.s, c.sourceId).controller === c.controller) sacrifice(c.s, c.sourceId);
    })],
  }),
  card('ddk-14', { statics: [{ text: 'Creature tokens you control get +1/+1.', layer: '7c', affects: (s, self, o) => o.token && o.controller === self.controller && isCreatureObj(s, o), apply: (c) => { c.power += 1; c.toughness += 1; } }] }), // Phantom General
  card('dds-25', { statics: [{ text: "Power equal to the number of instant and sorcery cards in your graveyard.", layer: '7a', affects: (_s, self, o) => self.id === o.id, apply: (c, s, self) => { c.power = spellsInGraveyard(s, self.controller); } }] }), // Spellheart Chimera
  card('dsk-110', { spell: { targets: [T.creature()], resolve: (c) => destroy(c.s, firstObj(c)!) } }), // Murder
  card('dsk-191', { // Monstrous Emergence
    canPayCastingCost: (s, p) => creaturesOf(s, p).length > 0 || s.players[p].hand.some(id => chars(s, obj(s, id)).types.includes('Creature')),
    castingCost: c => {
      const hand = c.s.players[c.controller].hand.filter(id => chars(c.s, obj(c.s, id)).types.includes('Creature'));
      const [id] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Additional cost: choose a creature you control or reveal a creature card from your hand', options: [...creaturesOf(c.s, c.controller), ...hand], min: 1, max: 1, reveal: hand });
      if (hand.includes(id)) log(c.s, `${c.s.players[c.controller].name} reveals ${getDef(obj(c.s, id).def).name}`);
      return { chosenPowerSource: id, chosenPower: chars(c.s, obj(c.s, id)).power };
    },
    spell: { targets: [T.creature()], resolve: c => {
      const id = c.item?.extra?.chosenPowerSource;
      const o = id === undefined ? undefined : c.s.objects[id];
      const power = o ? chars(c.s, o).power : c.item?.extra?.chosenPower ?? 0;
      if (c.targets[0]?.[0]) dealDamage(c.s, srcSnap(c), c.targets[0][0], power);
    } },
  }),
  card('dsk-262', { entersTapped: dual13, activated: [mana('G', 'U')] }), // Lakeside Shack
  card('dsk-264', { entersTapped: dual13, activated: [mana('W', 'B')] }), // Neglected Manor
  card('dsk-265', { entersTapped: dual13, activated: [mana('U', 'R')] }), // Peculiar Lighthouse
  card('dsk-77', { // Twist Reality
    spell: {
      modes: [
        { text: 'Counter target spell.', targets: [TT.spell()], resolve: (c) => void counterTargetSpell(c) },
        {
          text: 'Manifest dread.', resolve: (c) => {
            const lib = c.s.players[c.controller].library;
            const top = lib.slice(0, 2);
            if (!top.length) return;
            const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Manifest dread: choose the card to put onto the battlefield face down (the other goes to your graveyard)', options: top, min: 1, max: 1, reveal: top });
            moveObject(c.s, pick, 'battlefield', { controller: c.controller, faceDown: true });
            for (const id of top) if (id !== pick) moveObject(c.s, id, 'graveyard');
          },
        },
      ],
    },
  }),
  card('eoe-10', { // Dawnstrike Vanguard
    triggers: [atYour('end', 'At the beginning of your end step, if you control two or more tapped creatures, put a +1/+1 counter on each other creature you control.', (c) => {
      if (controls(c.s, c.controller, (o) => isCreatureObj(c.s, o) && o.tapped).length < 2) return;
      for (const id of creaturesOf(c.s, c.controller)) if (id !== c.sourceId) counterOn(c.s, id);
    }, { on: (s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller && controls(s, self.controller, (o) => isCreatureObj(s, o) && o.tapped).length >= 2 })],
  }),
  card('eoe-129', { spell: { targets: [T.creature()], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 4) } }), // Bombard
  card('fdn-662', { spell: { targets: [T.where('Target creature or enchantment', (s, o) => chars(s, o).types.some((t) => t === 'Creature' || t === 'Enchantment'))], resolve: (c) => destroy(c.s, firstObj(c)!) } }), // Mortify
  card('fdn-691', { entersTapped: true, activated: [mana('U', 'R')] }), // Izzet Guildgate
  card('fdn-694', { entersTapped: true, activated: [mana('G', 'W')] }), // Selesnya Guildgate
  card('hob-10', { statics: [equipped(1, 2)], activated: [equip('{2}')], triggers: [makesBearer('token-dwarf')] }), // Dwarven Shortsword
  card('hob-101', { // Gundabad Opportunist
    triggers: [etb('When this creature enters, exile the top card of your library. Until the end of your next turn, you may play that card.', (c) => {
      const top = c.s.players[c.controller].library[0];
      if (top === undefined) return;
      const n = moveObject(c.s, top, 'exile');
      if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: c.s.turn + 2 });
    })],
  }),
  card('hob-102', { // Iron Hills Stalwart
    triggers: [etb('When this creature enters, attach target Equipment you control to up to one target creature you control.', (c) => {
      const e = firstObj(c, 0), t = firstObj(c, 1);
      if (e !== undefined && t !== undefined) attach(c.s, e, t);
    }, { targets: [T.where('Target Equipment you control', (_s, o, ctl) => o.controller === ctl && hasSubtype(o, 'Equipment')), TT.upTo(T.creatureYouControl())] })],
  }),
  card('hob-108', { // Ragged Short Spear
    statics: [equipped(2, 0)], activated: [equip('{3}')],
    triggers: [etb('When this Equipment enters, you may discard a card. If you do, draw two cards.', (c) => {
      const hand = c.s.players[c.controller].hand;
      const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may discard a card to draw two', options: [...hand], min: 0, max: Math.min(1, hand.length) });
      if (d === undefined) return;
      discard(c.s, d);
      draw(c.s, c.controller, 2);
    })],
  }),
  card('hob-114', { // Thorin, Mountain-king
    triggers: [etb('When Thorin enters, attach any number of target Equipment you control to target creature you control; then it deals damage equal to its power to up to one target creature.', (c) => {
      const host = firstObj(c, 1);
      if (host === undefined) return;
      // Only Equipment that actually becomes attached counts (one already on that creature doesn't).
      const eq = allTargets(c, 0).filter((t) => t.kind === 'object' && c.s.objects[t.id]?.attachedTo !== host).map((t) => (t as { id: ObjId }).id);
      for (const e of eq) attach(c.s, e, host);
      const victim = firstObj(c, 2);
      if (eq.length && victim !== undefined && exists(c.s, host, 'battlefield')) dealDamage(c.s, { ...srcSnap(c), id: host, def: obj(c.s, host).def, keywords: [...chars(c.s, obj(c.s, host)).keywords] }, { kind: 'object', id: victim }, chars(c.s, obj(c.s, host)).power);
    }, { targets: [T.where('Any number of target Equipment you control', (_s, o, ctl) => o.controller === ctl && hasSubtype(o, 'Equipment'), { min: 0, max: Number.MAX_SAFE_INTEGER }), T.creatureYouControl(), TT.upTo(T.creature('Up to one target creature to be dealt damage'))] })],
  }),
  card('hob-120', { // Beorn's Hospitality
    triggers: [landfall('Landfall — put a +1/+1 counter on target creature you control.', (c) => counterOn(c.s, firstObj(c)), { targets: [T.creatureYouControl()] })],
    activated: [{ text: '{5}{G}{G}: This becomes a Bear creature with power and toughness each equal to the number of lands you control.', cost: { mana: '{5}{G}{G}' }, resolve: (c) => { const o = c.s.objects[c.sourceId]; if (o) o.memory = { ...(o.memory ?? {}), bear: 1 }; } }],
    statics: [
      { text: 'A Bear creature (once animated).', layer: 4, affects: (_s, self, o) => self.id === o.id && !!self.memory?.bear, apply: (c) => { if (!c.types.includes('Creature')) c.types.push('Creature'); c.subtypes.push('Bear'); } },
      { text: 'Power and toughness equal to the number of lands you control.', layer: '7b', affects: (_s, self, o) => self.id === o.id && !!self.memory?.bear, apply: (c, s, self) => { c.power = c.toughness = landsOfP(s, self.controller); } },
    ],
  }),
  card('hob-123', { // Dancing from Dark to Dawn
    triggers: [
      { text: 'Whenever you cast a creature spell, put X +1/+1 counters on target creature you control, where X is its mana value.', on: youCast((_s, e) => e.types.includes('Creature')), targets: [T.creatureYouControl()], resolve: (c) => { if (c.event?.kind === 'cast') counterOn(c.s, firstObj(c), c.event.manaValue ?? manaValueOfDef(c.event.def)); } },
      landfall('Landfall — create a 2/2 green Bear.', (c) => void makeTokens(c.s, 'token-bear', c.controller)),
    ],
  }),
  card('hob-125', { // Galion, Elvenking's Butler
    triggers: [attacks("Whenever Galion attacks, choose up to one other target creature you control; its base power and toughness become Galion's until end of turn.", (c) => {
      const t = firstObj(c);
      if (t === undefined) return;
      const g = srcSnap(c);
      c.s.effects.push({ id: c.s.nextId++, kind: 'basept', objs: [t], power: g.power, toughness: g.toughness, until: 'eot', timestamp: c.s.timestamp++ });
    }, { targets: [TT.upTo(T.where('Up to one other target creature you control', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src))] })],
  }),
  card('hob-127', { activated: [{ text: '{5}{G}{G}: Put three +1/+1 counters on this creature.', cost: { mana: '{5}{G}{G}' }, resolve: (c) => counterOn(c.s, c.sourceId, 3) }] }), // Guardian of the Halls
  card('hob-132', { // Old Fat Spider
    blockRestriction: (s, _a, b) => chars(s, b).power > 2,
    triggers: [{
      text: 'Whenever this creature becomes the target of a spell or ability an opponent controls, draw a card.',
      on: (_s, e, self) => e.kind === 'targeted' && e.controller !== self.controller && e.targets.includes(self.id),
      resolve: (c) => draw(c.s, c.controller),
    }],
  }),
  card('hob-134', { // Part in Friendship
    triggers: [{
      text: 'Whenever a nontoken creature you control dies, reveal until a creature card: onto the battlefield if its mana value is at most your land count, else to hand. Once each turn.',
      oncePerTurn: true,
      on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && !e.obj.token && e.obj.controller === self.controller && e.obj.types.includes('Creature'),
      resolve: (c) => {
        const lib = c.s.players[c.controller].library;
        const i = lib.findIndex((id) => getDef(c.s.objects[id].def).types.includes('Creature'));
        const revealed = i < 0 ? [...lib] : lib.slice(0, i);
        if (i >= 0) {
          const id = lib[i];
          if (chars(c.s, obj(c.s, id)).manaValue <= landsOfP(c.s, c.controller)) moveObject(c.s, id, 'battlefield', { controller: c.controller });
          else moveObject(c.s, id, 'hand');
        }
        toBottomRandom(c.s, c.controller, revealed);
      },
    }],
  }),
  card('hob-135', { // Quarrel
    spell: {
      targets: [T.creatureYouControl(), T.creatureOpponentControls()],
      resolve: (c) => {
        const a = firstObj(c, 0), b = firstObj(c, 1);
        if (a === undefined || b === undefined) return;
        const ao = obj(c.s, a);
        dealDamage(c.s, { ...srcSnap(c), id: a, def: ao.def, controller: ao.controller, keywords: [...chars(c.s, ao).keywords] }, { kind: 'object', id: b }, chars(c.s, ao).power);
      },
    },
  }),
  card('hob-137', { // Through the Forest Gate
    spell: {
      resolve: (c) => {
        const lib = c.s.players[c.controller].library;
        const top = lib.slice(0, 20);
        const lands = top.filter((id) => getDef(c.s.objects[id].def).types.includes('Land'));
        const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put any number of lands onto the battlefield tapped', options: lands, min: 0, max: lands.length, reveal: top });
        for (const id of pick) { const n = moveObject(c.s, id, 'battlefield', { controller: c.controller }); if (n !== null) c.s.objects[n].tapped = true; }
        shuffle(c.s, c.s.players[c.controller].library);
        gainLife(c.s, c.controller, 8);
      },
    },
  }),
  card('hob-138', { // Troll Negotiations
    spell: {
      targets: [T.creatureYouControl(), T.creatureOpponentControls()],
      resolve: (c) => { const a = firstObj(c, 0), b = firstObj(c, 1); counterOn(c.s, a, 2); if (a !== undefined && b !== undefined) fight(c.s, a, b); },
    },
  }),
  card('hob-146', { // Bard's Company
    flashIf: (s, p) => controls(s, p, (o) => chars(s, o).subtypes.includes('Human')).length > 0,
    statics: [{ text: 'Other creatures you control get +1/+1.', layer: '7c', affects: (s, self, o) => o.id !== self.id && o.controller === self.controller && isCreatureObj(s, o), apply: (c) => { c.power += 1; c.toughness += 1; } }],
    triggers: [
      etb('Whenever this enters or attacks, recruit.', (c) => recruit2(c)),
      attacks('Whenever this enters or attacks, recruit.', (c) => recruit2(c)),
    ],
  }),
  card('hob-147', { // Bifur, Melodic Rider
    storied: true,
    doublesTriggers: (s, self, source) => enduring(s, self.controller) && chars(s, source).subtypes.includes('Dwarf'),
    triggers: [
      etb('Whenever Bifur enters or attacks, put a +1/+1 counter on target creature.', (c) => counterOn(c.s, firstObj(c)), { targets: [T.creature()] }),
      attacks('Whenever Bifur enters or attacks, put a +1/+1 counter on target creature.', (c) => counterOn(c.s, firstObj(c)), { targets: [T.creature()] }),
    ],
  }),
  card('hob-150', { // The Chief Warg
    triggers: [{
      text: 'Ferocious — Whenever you attack while you control a creature with power 4 or greater, draw a card and lose 1 life.',
      on: (s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && ferocious(s, self.controller),
      resolve: (c) => { draw(c.s, c.controller); loseLife(c.s, c.controller, 1); },
    }],
  }),
  card('hob-152', { // Dáin's Company
    statics: [{ text: 'Lifelink as long as you control another Dwarf.', layer: 6, affects: (s, self, o) => self.id === o.id && controls(s, self.controller, (x) => x.id !== self.id && chars(s, x).subtypes.includes('Dwarf')).length > 0, apply: (c) => c.keywords.add('lifelink') }],
    triggers: [etb('When this enters, look at the top four; you may reveal a Dwarf or Equipment card and put it into your hand.', (c) => {
      const top = c.s.players[c.controller].library.slice(0, 4);
      const ok = top.filter((id) => chars(c.s, obj(c.s, id)).subtypes.includes('Dwarf') || hasSubtype(c.s.objects[id], 'Equipment'));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a Dwarf or Equipment card into your hand', options: ok, min: 0, max: Math.min(1, ok.length), reveal: top });
      if (pick !== undefined) moveObject(c.s, pick, 'hand');
      toBottomRandom(c.s, c.controller, top.filter((id) => id !== pick));
    })],
  }),
  card('hob-155', { // Eagle's Rescue
    spell: { targets: [T.creature('Enchant creature')] },
    statics: [equippedAura(2, 2, 'flying')],
    activated: [{
      text: '{2}{W/U}{W/U}: Return this card from your graveyard to the battlefield attached to target creature you control with power 1 or less.', zone: 'graveyard', sorcery: true,
      cost: { mana: '{2}{W/U}{W/U}' },
      targets: [T.where('Target creature you control with power 1 or less', (s, o, ctl) => o.controller === ctl && isCreatureObj(s, o) && chars(s, o).power <= 1)],
      resolve: (c) => {
        const t = firstObj(c);
        if (t === undefined || !exists(c.s, c.sourceId, 'graveyard')) return;
        if (!canAttach(c.s, obj(c.s, c.sourceId), obj(c.s, t))) return;
        moveObject(c.s, c.sourceId, 'battlefield', { controller: c.controller, attachedTo: t });
      },
    }],
  }),
  card('hob-156', { triggers: [dies('When this creature dies, amass Goblins 4.', (c) => void amass(c, 'Goblin', 4))] }), // Fearsome Goblin Pair
  card('hob-158', { // The Great Goblin
    triggers: [
      {
        text: 'Whenever you put one or more counters on a Goblin, Orc, or Army you control, The Great Goblin deals 2 damage to target opponent.',
        on: (s, e, self) => e.kind === 'counters' && e.amount > 0 && !!s.objects[e.obj] && s.objects[e.obj].controller === self.controller && chars(s, s.objects[e.obj]).subtypes.some((t) => ['Goblin', 'Orc', 'Army'].includes(t)),
        targets: [T.opponent()], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 2),
      },
      {
        text: 'Whenever another Goblin, Orc, or Army you control dies, exile the top card of your library. You may play it until the end of your next turn.',
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id && e.obj.controller === self.controller && [...(e.obj.subtypes ?? []), ...((e.obj as { extraSubtypes?: string[] }).extraSubtypes ?? [])].some((t) => ['Goblin', 'Orc', 'Army'].includes(t)),
        resolve: (c) => {
          const top = c.s.players[c.controller].library[0];
          if (top === undefined) return;
          const n = moveObject(c.s, top, 'exile');
          if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: c.s.turn + 2 });
        },
      },
    ],
  }),
  card('hob-162', { triggers: [etb('When this creature enters, recruit.', (c) => recruit2(c))] }), // Patient Instructor
  card('hob-163', { // Silvan Reveler
    triggers: [
      etb('When this enters, draw a card, then discard a card. If you discard a land card this way, put it onto the battlefield tapped.', (c) => {
        draw(c.s, c.controller);
        const hand = c.s.players[c.controller].hand;
        if (!hand.length) return;
        const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card (a land goes onto the battlefield tapped)', options: [...hand], min: 1, max: 1 });
        const land = getDef(c.s.objects[d].def).types.includes('Land');
        discard(c.s, d);
        if (land) {
          const g = c.s.players[c.controller].graveyard;
          const id = g[g.length - 1];
          const n = id !== undefined ? moveObject(c.s, id, 'battlefield', { controller: c.controller }) : null;
          if (n !== null) c.s.objects[n].tapped = true;
        }
      }),
      {
        text: 'Landfall — you may pay {1}{G}{U}. If you do, return this card from your graveyard to your hand.', zone: 'graveyard',
        on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.owner && chars(s, s.objects[e.newId]).types.includes('Land'),
        resolve: (c) => {
          if (!exists(c.s, c.sourceId, 'graveyard')) return;
          if (!c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Pay {1}{G}{U} to return Silvan Reveler to your hand? (have the mana floating)' })) return;
          if (payMana(c.s, c.controller, parseCost('{1}{G}{U}'))) moveObject(c.s, c.sourceId, 'hand');
        },
      },
    ],
  }),
  card('hob-184', { // Hobbit Hole
    activated: [
      { text: '{T}, Sacrifice this land: Search for a basic land and put it onto the battlefield tapped.', cost: { tap: true, sacrificeSelf: true }, resolve: (c) => fetchTo(c, 'Search for a basic land card', isBasicLand, 'battlefield-tapped') },
      { text: 'Halflingcycling {4}', zone: 'hand', cycling: true, cost: { mana: '{4}', discardSelf: true }, resolve: (c) => fetchTo(c, 'Search for a Halfling card', (o) => (getDef(o.def).subtypes ?? []).includes('Halfling'), 'hand') },
    ],
  }),
  card('hob-187', { // The Lonely Mountain
    activated: [mana('R'), {
      text: '{4}{R}, {T}: Create a 2/2 red Dwarf. Costs {1} less for each Equipment you control. Sorcery speed.', sorcery: true, cost: { mana: '{4}{R}', tap: true },
      costReduction: (s, self) => controls(s, self.controller, (o) => hasSubtype(o, 'Equipment')).length,
      resolve: (c) => void makeTokens(c.s, 'token-dwarf', c.controller),
    }],
    entersTapped: (s, p) => controls(s, p, (o) => hasSubtype(o, 'Equipment')).length === 0,
  }),
  card('hob-2', { // Old Thrush
    triggers: [etb('When this enters, you gain 2 life. You may search for a basic land card and put it on top of your library.', (c) => {
      gainLife(c.s, c.controller, 2);
      fetchTo(c, 'You may search for a basic land card to put on top', isBasicLand, 'top');
    })],
  }),
  card('hob-26', { // Settle the Wreckage
    spell: {
      targets: [T.player()],
      resolve: (c) => {
        const p = firstPlayer(c);
        if (p === undefined) return;
        const atk = (c.s.combat?.attackers ?? []).filter((id) => exists(c.s, id, 'battlefield') && obj(c.s, id).controller === p);
        for (const id of atk) exile(c.s, id);
        const lib = c.s.players[p].library;
        const basics = lib.filter((id) => isBasicLand(c.s.objects[id]));
        const pick = c.ask<ObjId[]>(p, { kind: 'objects', prompt: `You may search for up to ${atk.length} basic land cards (onto the battlefield tapped)`, options: basics, min: 0, max: Math.min(atk.length, basics.length), reveal: basics });
        for (const id of pick) { const n = moveObject(c.s, id, 'battlefield', { controller: p }); if (n !== null) c.s.objects[n].tapped = true; }
        shuffle(c.s, c.s.players[p].library);
      },
    },
  }),
  card('hob-29', { // An Unexpected Party // At the Door
    asEnters: (c) => {
      const types = CREATURE_TYPES;
      const i = c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a creature type', options: types });
      const o = c.s.objects[c.sourceId];
      if (o) o.memory = { ...(o.memory ?? {}), type: types[i] };
    },
    statics: [{ text: 'Creatures you control of the chosen type get +2/+2.', layer: '7c', affects: (s, self, o) => !!self.memory?.type && o.controller === self.controller && isCreatureObj(s, o) && hasSubtype(o, String(self.memory.type)), apply: (c) => { c.power += 2; c.toughness += 2; } }],
    adventure: { spell: { resolve: (c) => void makeTokens(c.s, 'token-dwarf', c.controller, c.item?.extra?.x ?? 0) } },
  }),
  card('hob-3', { // Troop of Ponies
    activated: [{
      text: '{2}, {T}, Sacrifice this creature: Search for up to two basic lands; one onto the battlefield tapped, the other into your hand.',
      cost: { mana: '{2}', tap: true, sacrificeSelf: true },
      resolve: (c) => {
        const lib = c.s.players[c.controller].library;
        const basics = lib.filter((id) => isBasicLand(c.s.objects[id]));
        const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Search for up to two basic land cards', options: basics, min: 0, max: Math.min(2, basics.length), reveal: basics });
        const [field] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose a land to put onto the battlefield tapped; the other goes to hand', options: pick, min: pick.length === 2 ? 1 : 0, max: Math.min(1, pick.length), reveal: pick });
        for (const id of pick) moveObject(c.s, id, id === field ? 'battlefield' : 'hand', { controller: c.controller, tapped: true });
        shuffle(c.s, c.s.players[c.controller].library);
      },
    }],
  }),
];

/** A card's printed mana value. */
function manaValueOfDef(def: string): number {
  return (getDef(def).cost ?? '').match(/\{[^}]+\}/g)?.reduce((n, sym) => n + (/^\{\d+\}$/.test(sym) ? Number(sym.slice(1, -1)) : sym === '{X}' ? 0 : 1), 0) ?? 0;
}

/** Recruit (local copy so this file stands alone). */
function recruit2(c: Ctx): void {
  draw(c.s, c.controller);
  const hand = c.s.players[c.controller].hand;
  if (!hand.length) return;
  const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Recruit: discard a card (a nonland card makes a 1/1 Human Soldier)', options: [...hand], min: 1, max: 1 });
  const land = getDef(c.s.objects[d].def).types.includes('Land');
  discard(c.s, d);
  if (!land) makeTokens(c.s, 'token-human-soldier', c.controller);
}

/** An Aura's "enchanted creature gets +N/+M and has <keyword>". */
function equippedAura(power: number, toughness: number, kw: string) {
  return { text: `Enchanted creature gets +${power}/+${toughness} and has ${kw}.`, layer: '7c' as const, affects: (_s: GameState, self: GameObject, o: GameObject) => self.attachedTo === o.id, apply: (c: Parameters<NonNullable<CardDef['statics']>[number]['apply']>[0]) => { c.power += power; c.toughness += toughness; c.keywords.add(kw as never); } };
}

register(...OCT_TOKENS, ...OCT_A);

void [atNextEndStep, grant, pump, scry, surveil, treasure, anotherEnters, leaves, isArtifactObj, opponent, exileUntilLeaves, returnHeld];
