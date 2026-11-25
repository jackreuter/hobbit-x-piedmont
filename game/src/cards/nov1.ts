// Cards from the draft of 2026-11-01 (part 1), plus the tokens they make.
import type { CardDef, StaticDef, TriggerDef } from '../engine/def';
import {
  addCounters, amass, attach, creaturesOf, dealDamage, destroy, discard, draw, firstObj, firstPlayer, gainLife, grant,
  loseLife, makeTokens, pump, recruit, sacrifice, scry, searchLibrary, T,
} from '../engine/effects';
import { getDef, register } from '../engine/registry';
import { shuffle } from '../engine/rng';
import { chars, exists, moveObject, obj, opponent, snapshot } from '../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../engine/types';
import {
  allTargets, anotherEnters, atYour, attacks, bounce, card, connive, controls, counterTargetSpell, dies, equip,
  equipped, etb, fight, hasSubtype, investigate, isArtifactObj, isCreatureObj, landEnters, landfall, mana, manaAny,
  mill, populate, secondDraw, srcSnap, treasure, TT, youCast,
} from './lib';

// ---------- tokens ----------

const tok = (key: string, name: string, colors: CardDef['colors'], types: CardDef['types'], subtypes: string[], power?: number, toughness?: number, more: Partial<CardDef> = {}): CardDef =>
  ({ key, name, token: true, colors, types, subtypes, power, toughness, ...more });

export const NOV1_TOKENS: CardDef[] = [
  tok('token-squirrel', 'Squirrel', ['G'], ['Creature'], ['Squirrel'], 1, 1),
  tok('token-elf', 'Elf', ['G'], ['Creature'], ['Elf'], 1, 1),
  tok('token-goblin', 'Goblin', ['R'], ['Creature'], ['Goblin'], 1, 1),
  tok('token-goat', 'Goat', ['W'], ['Creature'], ['Goat'], 0, 1),
  tok('token-dwarf', 'Dwarf', ['R'], ['Creature'], ['Dwarf'], 2, 2),
  tok('token-dragon', 'Dragon', ['R'], ['Creature'], ['Dragon'], 6, 6, { keywords: ['flying'] }),
  tok('token-germ', 'Phyrexian Germ', ['B'], ['Creature'], ['Phyrexian', 'Germ'], 0, 0),
  tok('token-stone-boulder', 'Stone Boulder', [], ['Artifact', 'Creature'], ['Wall'], 3, 1, { keywords: ['defender'] }),
  // An X/X token: its size is remembered when it's made.
  tok('token-treefolk', 'Treefolk', ['G'], ['Creature'], ['Treefolk'], 0, 0, {
    statics: [{ text: 'X/X', layer: '7b', affects: (_s, self, o) => self.id === o.id, apply: (c, _s, self) => { c.power = Number(self.memory?.x ?? 0); c.toughness = Number(self.memory?.x ?? 0); } }],
  }),
  tok('token-clue', 'Clue', [], ['Artifact'], ['Clue'], undefined, undefined, {
    activated: [{ text: '{2}, Sacrifice this token: Draw a card.', cost: { mana: '{2}', sacrificeSelf: true }, resolve: (c) => draw(c.s, c.controller) }],
  }),
  tok('token-food', 'Food', [], ['Artifact'], ['Food'], undefined, undefined, {
    activated: [{ text: '{2}, {T}, Sacrifice this token: You gain 3 life.', cost: { mana: '{2}', tap: true, sacrificeSelf: true }, resolve: (c) => gainLife(c.s, c.controller, 3) }],
  }),
  tok('token-axe', 'Axe', [], ['Artifact'], ['Equipment'], undefined, undefined, {
    statics: [equipped(1, 0)], activated: [equip('{2}')],
  }),
];

// ---------- shared ----------

const enduring = (s: GameState, p: PlayerId) => s.players[p].enduringStory;
const counterOn = (c: { s: GameState }, id: ObjId | undefined, n = 1, kind = '+1/+1') => { if (id !== undefined && exists(c.s, id, 'battlefield')) addCounters(c.s, id, kind, n); };
const isLandObj = (s: GameState, o: GameObject) => chars(s, o).types.includes('Land');
const isBasicLand = (o: GameObject) => (getDef(o.def).supertypes ?? []).includes('Basic') && getDef(o.def).types.includes('Land');
/** Search for a land and put it onto the battlefield (optionally tapped). */
function fetchLand(c: Parameters<typeof searchLibrary>[0], prompt: string, pred: (o: GameObject) => boolean, tapped: boolean, toHand = false): void {
  const id = searchLibrary(c, c.controller, prompt, pred);
  if (id === undefined) return;
  if (toHand) { moveObject(c.s, id, 'hand'); return; }
  const n = moveObject(c.s, id, 'battlefield', { controller: c.controller });
  if (n !== null && tapped) c.s.objects[n].tapped = true;
}
const dualEntersTapped13 = (s: GameState) => !s.players.some((p) => p.life <= 13);
/** "Equipped creature gets +N/+M" for statics already defined elsewhere, plus "whenever equipped creature attacks". */
const equippedAttacks = (text: string, resolve: Parameters<typeof attacks>[1]): TriggerDef => ({
  text, on: (s, e, self) => e.kind === 'attacks' && s.objects[self.id]?.attachedTo === e.attacker, resolve,
});
/** Sharing a creature type (changelings have them all). */
const creatureTypes = (o: GameObject): string[] | 'all' => (getDef(o.def).text ?? '').startsWith('Changeling') ? 'all' : [...(getDef(o.def).subtypes ?? []), ...(o.extraSubtypes ?? [])];
const shareType = (a: GameObject, b: GameObject) => {
  const x = creatureTypes(a), y = creatureTypes(b);
  if (x === 'all') return y === 'all' || y.length > 0;
  if (y === 'all') return x.length > 0;
  return x.some((t) => y.includes(t));
};

// ---------- the cards ----------

export const NOV1_A: CardDef[] = [
  card('2xm-157', { // Chatter of the Squirrel
    flashback: '{1}{G}',
    spell: { resolve: (c) => void makeTokens(c.s, 'token-squirrel', c.controller) },
  }),
  card('2xm-52', { // Frogify
    spell: { targets: [T.creature('Enchant creature')] },
    removesAbilities: (_s, self, o) => self.attachedTo === o.id,
    statics: [
      { text: 'Enchanted creature is a blue Frog creature', layer: 4, affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.types = ['Creature']; c.subtypes = ['Frog']; c.colors = ['U']; } },
      { text: 'base power and toughness 1/1', layer: '7b', affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.power = 1; c.toughness = 1; } },
    ],
  }),
  card('c19-203', { // Sundering Growth
    spell: {
      targets: [T.where('Target artifact or enchantment', (s, o) => chars(s, o).types.some((t) => t === 'Artifact' || t === 'Enchantment'))],
      resolve: (c) => { destroy(c.s, firstObj(c)!); populate(c); },
    },
  }),
  card('clb-66', { // Dream Fracture
    spell: {
      targets: [TT.spell()],
      resolve: (c) => {
        const id = firstObj(c);
        const ctl = id !== undefined ? c.s.objects[id]?.controller : undefined;
        counterTargetSpell(c);
        if (ctl !== undefined) draw(c.s, ctl);
        draw(c.s, c.controller);
      },
    },
  }),
  card('cmm-906', { // Omen of the Hunt
    triggers: [etb('When this enters, you may search for a basic land, put it onto the battlefield tapped.', (c) => fetchLand(c, 'Search for a basic land card', isBasicLand, true), { optional: 'Search your library for a basic land?' })],
    activated: [{ text: '{2}{G}, Sacrifice this enchantment: Scry 2.', cost: { mana: '{2}{G}', sacrificeSelf: true }, resolve: (c) => scry(c, 2) }],
  }),
  card('cmr-299', { // Armory of Iroas
    triggers: [equippedAttacks('Whenever equipped creature attacks, put a +1/+1 counter on it.', (c) => counterOn(c, c.event?.kind === 'attacks' ? c.event.attacker : undefined))],
    activated: [equip('{2}')],
  }),
  card('cn2-157', { // Flame Slash
    spell: { targets: [T.creature()], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 4) },
  }),
  card('dds-58', { // Coat of Arms
    statics: [{
      text: 'Each creature gets +1/+1 for each other creature that shares a creature type with it.', layer: '7c',
      affects: (s, _self, o) => isCreatureObj(s, o),
      apply: (c, s, _self, o) => {
        const n = s.battlefield.filter((id) => id !== o.id && getDef(s.objects[id].def).types.includes('Creature') && shareType(o, s.objects[id])).length;
        c.power += n; c.toughness += n;
      },
    }],
  }),
  card('dsk-258', { entersTapped: dualEntersTapped13, activated: [mana('G', 'W')] }), // Etched Cornfield
  card('dsk-267', { entersTapped: dualEntersTapped13, activated: [mana('B', 'R')] }), // Razortrap Gorge
  card('ecl-104', { // Graveshifter
    triggers: [etb('When this enters, you may return target creature card from your graveyard to your hand.', (c) => { const id = firstObj(c); if (id !== undefined) moveObject(c.s, id, 'hand'); }, { targets: [TT.upTo(TT.creatureCardInYourGraveyard())] })],
  }),
  card('eld-249', { // Witch's Cottage
    activated: [mana('B')],
    entersTapped: (s, p) => s.battlefield.filter((id) => s.objects[id].controller === p && hasSubtype(s.objects[id], 'Swamp')).length < 3,
    triggers: [{
      text: 'When this land enters untapped, you may put target creature card from your graveyard on top of your library.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId === self.id && !s.objects[self.id]?.tapped,
      targets: [TT.upTo(TT.creatureCardInYourGraveyard())],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined) return;
        const n = moveObject(c.s, id, 'library');
        const lib = c.s.players[c.controller].library;
        if (n !== null && lib.includes(n)) { lib.splice(lib.indexOf(n), 1); lib.unshift(n); }
      },
    }],
  }),
  card('eoc-137', { // Everflowing Chalice
    kicker: { cost: '{2}', multi: true },
    onResolve: (s, id, item) => { if (item.extra?.kicked) addCounters(s, id, 'charge', item.extra.kicked); },
    activated: [{ text: '{T}: Add {C} for each charge counter on this artifact.', cost: { tap: true }, mana: { produce: ['C'], amount: (_s, self) => self.counters.charge ?? 0 } }],
  }),
  card('fra-199', { // Koth of the Homestead
    triggers: [
      landfall('Landfall — Whenever a land you control enters, you gain 1 life.', (c) => gainLife(c.s, c.controller, 1)),
      {
        text: 'Whenever a Plains you control enters, put a +1/+1 counter on target creature.',
        on: (s, e, self) => { const id = landEnters(s, e, self); return id !== null && hasSubtype(s.objects[id], 'Plains'); },
        targets: [T.creature()], resolve: (c) => counterOn(c, firstObj(c)),
      },
    ],
  }),
  card('hob-104', { // The Misty Mountains Cold
    saga: [{
      at: [1, 2, 3, 4], text: 'Create a Treasure. Then if you control four or more Treasures, sacrifice this Saga; if you do, create a 6/6 Dragon with flying.',
      resolve: (c) => {
        treasure(c.s, c.controller);
        const n = controls(c.s, c.controller, (o) => hasSubtype(o, 'Treasure')).length;
        if (n >= 4 && exists(c.s, c.sourceId, 'battlefield')) {
          sacrifice(c.s, c.sourceId);
          makeTokens(c.s, 'token-dragon', c.controller);
        }
      },
    }],
  }),
  card('hob-106', { // Óin the Brave
    storied: true,
    statics: [{ text: 'With an enduring story: +1/+0 and haste', layer: '7c', affects: (s, self, o) => self.id === o.id && enduring(s, self.controller), apply: (c) => { c.power += 1; c.keywords.add('haste'); } }],
    activated: [{
      text: '{1}, {T}, Discard a card: Draw a card.', cost: { mana: '{1}', tap: true, discard: 1 },
      resolve: (c) => draw(c.s, c.controller),
    }],
  }),
  card('hob-113', { // Stone-Giant of High Pass
    triggers: [
      etb('Whenever this enters, create a 3/1 Stone Boulder Wall with defender.', (c) => void makeTokens(c.s, 'token-stone-boulder', c.controller)),
      attacks('Whenever this attacks, create a 3/1 Stone Boulder Wall with defender.', (c) => void makeTokens(c.s, 'token-stone-boulder', c.controller)),
    ],
    activated: [{
      text: '{2}{R}, Sacrifice an artifact: 4 damage to any target.', targets: [TT.any()],
      cost: { mana: '{2}{R}', sacrifice: { count: 1, prompt: 'Sacrifice an artifact', filter: (s, o) => isArtifactObj(s, o) } },
      resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 4),
    }],
  }),
  card('hob-116', { // Attercop
    triggers: [landfall('Landfall — this creature gets +1/+1 until end of turn.', (c) => { if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 1, 1); })],
  }),
  card('hob-124', { // Down in the Valley
    saga: [
      { at: [1], text: 'Search your library for a basic land card, reveal it, put it into your hand.', resolve: (c) => fetchLand(c, 'Search for a basic land card', isBasicLand, false, true) },
      { at: [2], text: 'This Saga gains "Landfall — create a 1/1 Elf."', resolve: (c) => { const o = c.s.objects[c.sourceId]; if (o) o.memory = { ...(o.memory ?? {}), landfall: 1 }; } },
      { at: [3, 4], text: 'Elves you control get +1/+0 and gain vigilance until end of turn.', resolve: (c) => { const ids = controls(c.s, c.controller, (o) => chars(c.s, o).subtypes.includes('Elf')).map((o) => o.id); pump(c.s, ids, 1, 0); grant(c.s, ids, ['vigilance']); } },
    ],
    triggers: [{
      text: 'Landfall — create a 1/1 green Elf (after chapter II).',
      on: (s, e, self) => !!s.objects[self.id]?.memory?.landfall && landEnters(s, e, self) !== null,
      resolve: (c) => void makeTokens(c.s, 'token-elf', c.controller),
    }],
  }),
  card('hob-13', { // Esgaroth Garrison
    statics: [{ text: 'Power equal to the number of creatures you control', layer: '7b', affects: (_s, self, o) => self.id === o.id, apply: (c, s, self) => { c.power = s.battlefield.filter((id) => s.objects[id].controller === self.controller && getDef(s.objects[id].def).types.includes('Creature')).length; } }],
    triggers: [etb('When this creature enters, recruit.', (c) => recruit(c))],
  }),
  card('hob-130', { // Nasty Little Rabbit
    triggers: [atYour('beginCombat', 'Ferocious — at the beginning of combat on your turn, if you control a creature with power 4 or greater, put a +1/+1 counter on this.', (c) => {
      if (controls(c.s, c.controller, (o) => isCreatureObj(c.s, o) && chars(c.s, o).power >= 4).length) counterOn(c, c.sourceId);
    }, { on: (s, e, self) => e.kind === 'step' && e.step === 'beginCombat' && e.active === self.controller && controls(s, self.controller, (o) => isCreatureObj(s, o) && chars(s, o).power >= 4).length > 0 })],
  }),
  card('hob-133'), // Ordinary Bear
  card('hob-139', { // Warg Tactics
    spell: {
      modes: [
        { text: 'Destroy target creature with flying.', targets: [T.where('Target creature with flying', (s, o) => isCreatureObj(s, o) && chars(s, o).keywords.has('flying'))], resolve: (c) => destroy(c.s, firstObj(c)!) },
        { text: '+1/+1 counter on target creature you control; it gains trample and hexproof until end of turn.', targets: [T.creatureYouControl()], resolve: (c) => { const id = firstObj(c)!; counterOn(c, id); grant(c.s, [id], ['trample', 'hexproof']); } },
      ],
    },
  }),
  card('hob-14', { // Fíli the Pathfinder
    storied: true,
    statics: [{ text: 'With an enduring story, creatures you control get +1/+1.', layer: '7c', affects: (s, self, o) => enduring(s, self.controller) && o.controller === self.controller && isCreatureObj(s, o), apply: (c) => { c.power += 1; c.toughness += 1; } }],
    triggers: [{
      text: 'Whenever Fíli or another nontoken Dwarf you control enters, create a 2/2 red Dwarf.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller
        && (e.newId === self.id || (!s.objects[e.newId].token && chars(s, s.objects[e.newId]).subtypes.includes('Dwarf'))),
      resolve: (c) => void makeTokens(c.s, 'token-dwarf', c.controller),
    }],
  }),
  card('hob-142', { // Wood Elves
    triggers: [etb('When this enters, search for a Forest card and put it onto the battlefield.', (c) => fetchLand(c, 'Search for a Forest card', (o) => hasSubtype(o, 'Forest'), false))],
  }),
  card('hob-144', { drawsTwo: true, tokenMultiplier: 2 }), // Bard, King of Dale
  card('hob-145', { // Bard the Bowman
    triggers: [{
      text: 'Whenever you draw your second card each turn, put a +1/+1 counter on target creature. It gains lifelink until end of turn.',
      on: secondDraw('you'), targets: [T.creature()],
      resolve: (c) => { const id = firstObj(c)!; counterOn(c, id); grant(c.s, [id], ['lifelink']); },
    }],
  }),
  card('hob-15', { // Gleaming Splendor
    triggers: [{ text: 'Whenever an opponent draws their second card each turn, you create a Treasure.', on: secondDraw('opponent'), resolve: (c) => void treasure(c.s, c.controller) }],
    activated: [{
      text: '{2}{W}: Two target players each draw a card.', cost: { mana: '{2}{W}' }, targets: [{ ...T.player('Two target players'), min: 2, max: 2 }],
      resolve: (c) => { for (const t of allTargets(c)) if (t.kind === 'player') draw(c.s, t.id); },
    }],
  }),
  card('hob-16', { // Iron Hills Blacksmith
    triggers: [etb('When this enters, create an Axe Equipment token.', (c) => void makeTokens(c.s, 'token-axe', c.controller))],
  }),
  card('hob-165', { // Thorin Oakenshield
    storied: true,
    statics: [{ text: 'With an enduring story, artifacts and creatures you control have ward {1}.', layer: 6, affects: (s, self, o) => enduring(s, self.controller) && o.controller === self.controller && (isCreatureObj(s, o) || getDef(o.def).types.includes('Artifact')), apply: (c) => { c.ward = Math.max(c.ward, 1); } }],
  }),
  card('hob-17', { // Kíli the Resourceful
    storied: true,
    freeFirstEquip: true,
    triggers: [{
      text: 'Whenever another Dwarf or Equipment you control enters, draw a card. This ability triggers only once each turn.', oncePerTurn: true,
      on: anotherEnters((s, o) => chars(s, o).subtypes.includes('Dwarf') || hasSubtype(o, 'Equipment')),
      resolve: (c) => draw(c.s, c.controller),
    }],
  }),
  card('hob-176', { // My Precious // Allure of Power
    statics: [equipped(0, 0, (c) => { c.keywords.add('hexproof'); c.cantBeBlocked = true; })],
    activated: [{ ...equip('{2}'), text: 'Equip—{2}, Pay 2 life.', cost: { mana: '{2}', payLife: 2 } }],
    adventure: {
      spell: { resolve: (c) => draw(c.s, c.controller, 2) },
      additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice a creature', filter: (s, o) => isCreatureObj(s, o) } },
    },
  }),
  card('hob-177', { // Orcrist, Goblin-cleaver
    statics: [equipped(2, 2, (c) => c.keywords.add('trample'))],
    activated: [equip('{3}')],
    triggers: [{
      text: 'Whenever equipped creature deals combat damage to a player, choose a creature type; create a Treasure for each creature you control of that type.',
      on: (s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && e.source.id === s.objects[self.id]?.attachedTo,
      resolve: (c) => {
        const mine = controls(c.s, c.controller, (o) => isCreatureObj(c.s, o));
        const types = [...new Set(mine.flatMap((o) => chars(c.s, o).subtypes))];
        if (!types.length) return;
        const i = c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a creature type', options: types.map((t) => `${t} (${mine.filter((o) => chars(c.s, o).subtypes.includes(t)).length})`) });
        treasure(c.s, c.controller, mine.filter((o) => chars(c.s, o).subtypes.includes(types[i])).length);
      },
    }],
  }),
  card('hob-179', { // Thrór's Map
    triggers: [etb("When Thrór's Map enters, search for a basic land card and put it into your hand.", (c) => fetchLand(c, 'Search for a basic land card', isBasicLand, false, true))],
    activated: [{ text: '{2}, {T}: Draw a card, then discard a card.', cost: { mana: '{2}', tap: true }, resolve: (c) => { draw(c.s, c.controller); discardOne(c); } }],
  }),
  card('hob-18', { triggers: [dies('When this creature dies, recruit.', (c) => recruit(c))] }), // Lake-town Lookout
  card('hob-182', { // Elvenking's Halls
    entersTapped: true,
    activated: [mana('G', 'U'), {
      text: '{2}{G}{U}, {T}, Sacrifice this land: Put two +1/+1 counters on target Elf you control.', sorcery: true,
      cost: { mana: '{2}{G}{U}', tap: true, sacrificeSelf: true },
      targets: [T.where('Target Elf you control', (s, o, ctl) => o.controller === ctl && chars(s, o).subtypes.includes('Elf'))],
      resolve: (c) => counterOn(c, firstObj(c), 2),
    }],
  }),
  card('hob-188', { // Mirkwood
    entersTapped: true,
    activated: [mana('B', 'G'), {
      text: '{2}{B}{G}, {T}, Sacrifice this land: Put two +1/+1 counters on target Bear, Spider, or Wolf you control.', sorcery: true,
      cost: { mana: '{2}{B}{G}', tap: true, sacrificeSelf: true },
      targets: [T.where('Target Bear, Spider, or Wolf you control', (s, o, ctl) => o.controller === ctl && chars(s, o).subtypes.some((t) => ['Bear', 'Spider', 'Wolf'].includes(t)))],
      resolve: (c) => counterOn(c, firstObj(c), 2),
    }],
  }),
  card('hob-21', { // Moment of Glory
    flashback: '{4}{W}',
    spell: {
      targets: [T.creatureYouControl()],
      resolve: (c) => {
        const id = firstObj(c)!;
        counterOn(c, id);
        if (c.item?.extra?.fromGraveyard) for (const o of creaturesOf(c.s, c.controller)) if (o !== id) counterOn(c, o);
      },
    },
  }),
  card('hob-22', { // The Mountain-king's Return
    saga: [
      { at: [1], text: 'Recruit.', resolve: (c) => recruit(c) },
      { at: [2], text: 'Return target creature card with mana value 3 or less from your graveyard to the battlefield.', targets: [TT.creatureCardInYourGraveyard('Target creature card with mana value 3 or less in your graveyard', (s, o) => chars(s, o).manaValue <= 3)], resolve: (c) => { const id = firstObj(c); if (id !== undefined) moveObject(c.s, id, 'battlefield', { controller: c.controller }); } },
      { at: [3], text: 'Put a +1/+1 counter on up to one target creature.', targets: [TT.upTo(T.creature())], resolve: (c) => counterOn(c, firstObj(c)) },
    ],
  }),
  card('hob-27', { // Stone by Sunlight
    spell: {
      modes: [
        { text: 'Destroy target creature with power 4 or greater.', targets: [T.where('Target creature with power 4 or greater', (s, o) => isCreatureObj(s, o) && chars(s, o).power >= 4)], resolve: (c) => destroy(c.s, firstObj(c)!) },
        { text: 'Target creature becomes an artifact and gains indestructible until end of turn.', targets: [T.creature()], resolve: (c) => { const id = firstObj(c)!; grant(c.s, [id], ['indestructible']); becomeArtifactEot(c.s, id); } },
      ],
    },
  }),
  card('hob-28', { // Thorin's Last Stand
    spell: {
      modes: [
        { text: 'Creatures you control get +2/+1 until end of turn.', resolve: (c) => pump(c.s, creaturesOf(c.s, c.controller), 2, 1) },
        { text: 'Destroy target artifact or enchantment. You gain 2 life.', targets: [T.where('Target artifact or enchantment', (s, o) => chars(s, o).types.some((t) => t === 'Artifact' || t === 'Enchantment'))], resolve: (c) => { destroy(c.s, firstObj(c)!); gainLife(c.s, c.controller, 2); } },
      ],
    },
  }),
  card('hob-32', { // Bilbo, Luckwearer // Burglar's Plot
    statics: [{ text: "Bilbo can't be blocked.", layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.cantBeBlocked = true; } }],
    triggers: [{
      text: 'Whenever Bilbo deals combat damage to a player, draw a card, then discard a card.',
      on: (_s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && e.source.id === self.id,
      resolve: (c) => {
        draw(c.s, c.controller);
        const hand = c.s.players[c.controller].hand;
        const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: Math.min(1, hand.length), max: Math.min(1, hand.length) });
        if (d !== undefined) discard(c.s, d);
      },
    }],
    adventure: {
      spell: {
        targets: [T.where('Target nonland permanent', (s, o) => !isLandObj(s, o)), T.where('Another target nonland permanent that shares a card type', (s, o) => !isLandObj(s, o))],
        resolve: (c) => {
          const a = firstObj(c, 0), b = firstObj(c, 1);
          if (a === undefined || b === undefined || a === b) return;
          const A = obj(c.s, a), B = obj(c.s, b);
          if (!chars(c.s, A).types.some((t) => chars(c.s, B).types.includes(t))) return;
          const ca = A.controller;
          A.controller = B.controller; B.controller = ca;
          A.controlSince = c.s.turn; B.controlSince = c.s.turn;
        },
      },
    },
  }),
  card('hob-45', { triggers: [etb('When this creature enters, recruit.', (c) => recruit(c))] }), // Long Lake Nuisance
  card('hob-49', { // Most Decrepit Old Bird // Speak Secrets
    adventure: {
      spell: {
        resolve: (c) => {
          const milled = mill(c.s, c.controller, 4).filter((id) => chars(c.s, obj(c.s, id)).types.some((t) => t === 'Instant' || t === 'Sorcery'));
          if (!milled.length) return;
          const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put an instant or sorcery card into your hand', options: milled, min: 1, max: 1, reveal: milled });
          moveObject(c.s, pick, 'hand');
        },
      },
    },
  }),
  card('hob-50', { // Old Fat Spider Can't See Me
    saga: [
      { at: [1], text: 'Target creature you control gains hexproof for as long as this Saga remains.', targets: [T.creatureYouControl()], resolve: (c) => { const o = c.s.objects[c.sourceId]; const t = firstObj(c); if (o && t !== undefined) o.memory = { ...(o.memory ?? {}), hexproof: t }; } },
      { at: [2], text: 'Prevent all damage that would be dealt by up to one target creature for as long as this Saga remains.', targets: [TT.upTo(T.creature())], resolve: (c) => { const o = c.s.objects[c.sourceId]; const t = firstObj(c); if (o && t !== undefined) o.memory = { ...(o.memory ?? {}), prevent: t }; } },
      { at: [3, 4], text: 'Draw a card.', resolve: (c) => draw(c.s, c.controller) },
    ],
    statics: [
      { text: 'The chosen creature has hexproof.', layer: 6, affects: (_s, self, o) => self.memory?.hexproof === o.id, apply: (c) => c.keywords.add('hexproof') },
      { text: 'Damage the chosen creature would deal is prevented.', layer: 6, affects: (_s, self, o) => self.memory?.prevent === o.id, apply: (c) => { c.preventDamageDealt = true; } },
    ],
  }),
  card('hob-52', { // Ravenhill Flock
    triggers: [{ text: 'Whenever you draw a card, put a +1/+1 counter on this creature.', on: (_s, e, self) => e.kind === 'draw' && e.player === self.controller, resolve: (c) => counterOn(c, c.sourceId) }],
  }),
  card('hob-60', { // Along the Crooked Way
    triggers: [
      etb('When this enters, return target creature card from your graveyard to your hand.', (c) => { const id = firstObj(c); if (id !== undefined) moveObject(c.s, id, 'hand'); }, { targets: [TT.creatureCardInYourGraveyard()] }),
      {
        text: 'Whenever a creature card leaves your graveyard, amass Goblins 1.',
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'graveyard' && e.obj.owner === self.controller && getDef(e.obj.def).types.includes('Creature'),
        resolve: (c) => void amass(c, 'Goblin', 1),
      },
    ],
    activated: [{ text: '{1}{B}: Goblins and Orcs you control gain menace until end of turn.', cost: { mana: '{1}{B}' }, resolve: (c) => grant(c.s, controls(c.s, c.controller, (o) => chars(c.s, o).subtypes.some((t) => t === 'Goblin' || t === 'Orc')).map((o) => o.id), ['menace']) }],
  }),
];

/** Draw-then-discard helper's second half: the controller discards a card of their choice. */
function discardOne(c: Parameters<typeof recruit>[0]): void {
  const hand = c.s.players[c.controller].hand;
  if (!hand.length) return;
  const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: 1, max: 1 });
  discard(c.s, d);
}

/** Until end of turn, a permanent is also an artifact. */
function becomeArtifactEot(s: GameState, id: ObjId): void {
  s.effects.push({ id: s.nextId++, kind: 'types', objs: [id], addTypes: ['Artifact'], until: 'eot', timestamp: s.timestamp++ });
}

register(...NOV1_TOKENS, ...NOV1_A);

void [loseLife, opponent, snapshot, firstPlayer, fight, connive, bounce, shuffle, manaAny, youCast, attach];
