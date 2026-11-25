// The rest of the cube (cards not yet drafted), part 1.
import type { CardDef, Ctx } from '../engine/def';
import { payMana } from '../engine/engine';
import { parseCost } from '../engine/mana';
import {
  addCounters, amass, atNextEndStep, attach, creaturesOf, dealDamage, destroy, discard, draw, firstObj, gainLife, grant,
  loseLife, makeTokens, pump, sacrifice, scry, surveil, T,
} from '../engine/effects';
import { getDef, register } from '../engine/registry';
import { chars, exists, log, moveObject, obj, opponent } from '../engine/state';
import type { ObjId } from '../engine/types';
import {
  anotherEnters, atYour, attacks, card, controls, counterOn, creatureDiedThisTurn, dies, drawDiscard, equip, equipped, etb,
  fetchCard, ferocious, hasSubtype, hasType, isArtifactObj, isBasicLand, isCreatureObj, landfall, leaves, lookAndTake, mana,
  manaAny, mill, mvOf, populate, pumpSelf, secondDraw, spellsCastThisTurn, srcSnap, treasure, TT, typecycling, youCast,
} from './lib';

/** Brigid: may pay a mana to turn over (the same permanent, now the other face). */
function brigidTransform(c: Ctx, cost: string, to: string): boolean {
  const o = c.s.objects[c.sourceId];
  if (!o || o.zone !== 'battlefield') return false;
  if (!c.ask<boolean>(c.controller, { kind: 'yesno', prompt: `Pay ${cost} to transform ${getDef(o.def).name}?` })) return false;
  const was = c.s.autoPay;
  c.s.autoPay = true;
  const paid = payMana(c.s, c.controller, parseCost(cost));
  c.s.autoPay = was;
  if (!paid) return false;
  o.def = to;
  log(c.s, `Brigid transforms into ${getDef(to).name}`);
  return true;
}

export const CUBE_TOKENS: CardDef[] = [
  { key: 'token-zombie', name: 'Zombie', token: true, colors: ['B'], types: ['Creature'], subtypes: ['Zombie'], power: 2, toughness: 2 },
  { key: 'token-cadet', name: 'Cadet', token: true, colors: [], types: ['Creature'], subtypes: ['Wizard', 'Soldier'], power: 2, toughness: 2 },
  { key: 'token-mowu', name: 'Mowu', token: true, colors: ['G'], types: ['Creature'], supertypes: ['Legendary'], subtypes: ['Dog'], power: 3, toughness: 3 },
  { key: 'token-kithkin', name: 'Kithkin', token: true, colors: ['G', 'W'], types: ['Creature'], subtypes: ['Kithkin'], power: 1, toughness: 1 },
  { key: 'token-bird-soldier', name: 'Bird Soldier', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Bird', 'Soldier'], power: 4, toughness: 4, keywords: ['flying'] },
  { key: 'token-wall', name: 'Wall', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Wall'], power: 0, toughness: 3, keywords: ['defender'] },
  { key: 'token-spirit', name: 'Spirit', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Spirit'], power: 1, toughness: 1, keywords: ['flying'] },
  { key: 'token-centaur', name: 'Centaur', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Centaur'], power: 3, toughness: 3 },
  { key: 'token-samurai', name: 'Samurai', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Samurai'], power: 2, toughness: 2, keywords: ['vigilance'] },
  { key: 'token-citizen', name: 'Human Citizen', token: true, colors: ['G', 'W'], types: ['Creature'], subtypes: ['Human', 'Citizen'], power: 1, toughness: 1 },
  { key: 'token-ally', name: 'Ally', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Ally'], power: 1, toughness: 1 },
  { key: 'token-bear4', name: 'Bear', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Bear'], power: 4, toughness: 4 },
  { key: 'token-robot', name: 'Robot', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Robot'], power: 1, toughness: 1 },
  { key: 'token-pilot', name: 'Pilot', token: true, colors: [], types: ['Creature'], subtypes: ['Pilot'], power: 1, toughness: 1 },
  {
    key: 'token-mutagen', name: 'Mutagen', token: true, colors: [], types: ['Artifact'], subtypes: ['Mutagen'],
    activated: [{ text: '{1}, {T}, Sacrifice this token: Put a +1/+1 counter on target creature. Activate only as a sorcery.', sorcery: true, cost: { mana: '{1}', tap: true, sacrificeSelf: true }, targets: [T.creature()], resolve: (c) => counterOn(c.s, firstObj(c)) }],
  },
];

const assassins = (s: Parameters<typeof controls>[0], p: number) => controls(s, p as 0 | 1, (o) => chars(s, o).subtypes.includes('Assassin'));
const hasCounteredCreature = (s: Parameters<typeof controls>[0], p: 0 | 1) => controls(s, p, (o) => isCreatureObj(s, o) && (o.counters['+1/+1'] ?? 0) > 0).length > 0;
const isHistoric = (d: CardDef) => d.types.includes('Artifact') || (d.supertypes ?? []).includes('Legendary') || (d.subtypes ?? []).includes('Saga');

export const CUBE1: CardDef[] = [
  card('2x2-193', { triggers: [etb('When this enters, draw a card if you control a creature with a +1/+1 counter on it.', (c) => { if (hasCounteredCreature(c.s, c.controller)) draw(c.s, c.controller); })] }), // Chronicler of Heroes
  card('2xm-105', { // Silumgar Scavenger
    triggers: [
      etb('Exploit (you may sacrifice a creature).', (c) => {
        const mineIds = creaturesOf(c.s, c.controller);
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Exploit: you may sacrifice a creature', options: mineIds, min: 0, max: Math.min(1, mineIds.length) });
        if (pick === undefined) return;
        const o = c.s.objects[c.sourceId];
        if (o) o.memory = { ...(o.memory ?? {}), exploited: pick === c.sourceId ? -1 : 1, exploitTurn: c.s.turn };
        sacrifice(c.s, pick);
      }),
      {
        text: 'Whenever another creature you control dies, put a +1/+1 counter on this creature. It gains haste this turn if it exploited that creature.',
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id && e.obj.controller === self.controller && getDef(e.obj.def).types.includes('Creature'),
        resolve: (c) => { counterOn(c.s, c.sourceId); const o = c.s.objects[c.sourceId]; if (o?.memory?.exploitTurn === c.s.turn) grant(c.s, [o.id], ['haste']); },
      },
    ],
  }),
  card('2xm-220', { triggers: [etb('When this enters, you may search for an artifact creature card and put it into your hand.', (c) => void fetchCard(c, 'Search for an artifact creature card', (o) => hasType(o, 'Artifact') && hasType(o, 'Creature'), 'hand'))] }), // Sphinx Summoner
  card('2xm-247', { statics: [equipped(2, 0)], activated: [equip('{2}')] }), // Darksteel Axe
  card('2xm-277', { triggers: [dies('When this creature dies, return another target artifact card from your graveyard to your hand.', (c) => { const id = firstObj(c); if (id !== undefined) moveObject(c.s, id, 'hand'); }, { targets: [TT.cardInGraveyard('Another target artifact card in your graveyard', (_s, o, ctl) => o.owner === ctl && hasType(o, 'Artifact'))] })] }), // Myr Retriever
  card('2xm-78', { costReduction: (s) => (creatureDiedThisTurn(s) ? 3 : 0) }), // Bone Picker
  card('acr-12', { // Assassin Gauntlet
    statics: [equipped(1, 1)], activated: [equip('{2}')],
    triggers: [
      etb('When this enters, attach it to up to one target creature you control. Tap all creatures target opponent controls.', (c) => {
        const t = firstObj(c, 0);
        if (t !== undefined) attach(c.s, c.sourceId, t);
        for (const id of creaturesOf(c.s, opponent(c.controller))) obj(c.s, id).tapped = true;
      }, { targets: [TT.upTo(T.creatureYouControl()), T.opponent()] }),
      { text: 'Equipped creature: whenever it deals combat damage to a player, draw a card, then discard a card.', on: (s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && e.source.id === s.objects[self.id]?.attachedTo, resolve: (c) => drawDiscard(c, 1, 1) },
    ],
  }),
  card('acr-13', { // Ballad of the Black Flag
    saga: [
      { at: [1, 2, 3], text: 'Mill three cards. You may put a historic card from among them into your hand.', resolve: (c) => {
        const milled = mill(c.s, c.controller, 3).filter((id) => isHistoric(getDef(c.s.objects[id].def)));
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a historic card into your hand', options: milled, min: 0, max: Math.min(1, milled.length), reveal: milled });
        if (pick !== undefined) moveObject(c.s, pick, 'hand');
      } },
      { at: [4], text: 'Historic spells you cast this turn cost {2} less to cast.', resolve: (c) => { c.s.turnFlags[`historic2:${c.controller}`] = true; } },
    ],
  }),
  card('acr-31', { // The Revelations of Ezio
    saga: [
      { at: [1], text: 'Destroy target tapped creature an opponent controls.', targets: [T.where('Target tapped creature an opponent controls', (s, o, ctl) => o.tapped && o.controller !== ctl && isCreatureObj(s, o))], resolve: (c) => destroy(c.s, firstObj(c)!) },
      { at: [2], text: 'Whenever an Assassin you control attacks this turn, put a +1/+1 counter on it.', resolve: (c) => { c.s.turnFlags[`ezio:${c.controller}`] = true; } },
      { at: [3], text: 'Return target Assassin creature card from your graveyard to the battlefield with an additional +1/+1 counter.', targets: [TT.creatureCardInYourGraveyard('Target Assassin creature card in your graveyard', (_s, o) => (getDef(o.def).subtypes ?? []).includes('Assassin'))], resolve: (c) => { const id = firstObj(c); if (id === undefined) return; const n = moveObject(c.s, id, 'battlefield', { controller: c.controller }); counterOn(c.s, n); } },
    ],
    triggers: [{ text: 'Assassins you control that attack this turn get a +1/+1 counter (chapter II).', on: (s, e, self) => e.kind === 'attacks' && !!s.turnFlags[`ezio:${self.controller}`] && !!s.objects[e.attacker] && s.objects[e.attacker].controller === self.controller && chars(s, s.objects[e.attacker]).subtypes.includes('Assassin'), resolve: (c) => { if (c.event?.kind === 'attacks') counterOn(c.s, c.event.attacker); } }],
  }),
  card('afc-233', { // Desert
    activated: [mana('C'), {
      text: '{T}: This land deals 1 damage to target attacking creature. Activate only during the end of combat step.', cost: { tap: true },
      condition: (s) => s.step === 'endCombat' || s.step === 'combatDamage',
      targets: [T.where('Target attacking creature', (s, o) => !!s.combat?.attackers.includes(o.id))], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 1),
    }],
  }),
  card('akh-201', { statics: [{ text: 'Other creatures you control have trample.', layer: 6, affects: (s, self, o) => o.id !== self.id && o.controller === self.controller && isCreatureObj(s, o), apply: (c) => c.keywords.add('trample') }] }), // Khenra Charioteer
  card('bfz-210', { triggers: [atYour('upkeep', 'At the beginning of your upkeep, each opponent loses 1 life and you gain 1 life.', (c) => { loseLife(c.s, opponent(c.controller), 1); gainLife(c.s, c.controller, 1); })] }), // Drana's Emissary
  card('blb-390', { triggers: [{ text: 'Whenever this creature deals damage to an opponent, draw a card.', on: (_s, e, self) => e.kind === 'damage' && e.target.kind === 'player' && e.target.id !== self.controller && e.source.id === self.id, resolve: (c) => draw(c.s, c.controller) }] }), // Thieving Otter
  card('c16-51', { // Armory Automaton
    triggers: [
      etb('Whenever this enters or attacks, you may attach any number of target Equipment to it.', (c) => { for (const t of c.targets[0] ?? []) if (t.kind === 'object') attach(c.s, t.id, c.sourceId); }, { targets: [T.where('Any number of target Equipment', (_s, o) => hasSubtype(o, 'Equipment'), { min: 0, max: 20 })] }),
      attacks('Whenever this enters or attacks, you may attach any number of target Equipment to it.', (c) => { for (const t of c.targets[0] ?? []) if (t.kind === 'object') attach(c.s, t.id, c.sourceId); }, { targets: [T.where('Any number of target Equipment', (_s, o) => hasSubtype(o, 'Equipment'), { min: 0, max: 20 })] }),
    ],
  }),
  card('clb-119', { spell: { targets: [T.where('Target nonlegendary creature', (s, o) => isCreatureObj(s, o) && !chars(s, o).supertypes.includes('Legendary'))], resolve: (c) => destroy(c.s, firstObj(c)!) } }), // Cast Down
  card('cm2-151', { triggers: [{ text: 'Whenever a creature you control with a +1/+1 counter deals combat damage to a player, you may draw a card.', optional: 'Draw a card?', on: (s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && !!s.objects[e.source.id] && s.objects[e.source.id].controller === self.controller && (s.objects[e.source.id].counters['+1/+1'] ?? 0) > 0, resolve: (c) => draw(c.s, c.controller) }] }), // Bred for the Hunt
  card('cmm-831', { // Omen of the Sun
    triggers: [etb('When this enters, create two 1/1 Human Soldiers and gain 2 life.', (c) => { makeTokens(c.s, 'token-human-soldier', c.controller, 2); gainLife(c.s, c.controller, 2); })],
    activated: [{ text: '{2}{W}, Sacrifice: Scry 2.', cost: { mana: '{2}{W}', sacrificeSelf: true }, resolve: (c) => scry(c, 2) }],
  }),
  card('cmr-221', { spell: { modes: [ // Crushing Vines
    { text: 'Destroy target creature with flying.', targets: [T.where('Target creature with flying', (s, o) => isCreatureObj(s, o) && chars(s, o).keywords.has('flying'))], resolve: (c) => destroy(c.s, firstObj(c)!) },
    { text: 'Destroy target artifact.', targets: [T.where('Target artifact', (s, o) => isArtifactObj(s, o))], resolve: (c) => destroy(c.s, firstObj(c)!) },
  ] } }),
  card('cmr-340', { activated: [{ text: '{T}: Add {C}{C}.', cost: { tap: true }, mana: { produce: ['C'], amount: 2 } }] }), // Sisay's Ring
  card('cmr-46', { spell: { targets: [T.where('Target creature with power 3 or greater', (s, o) => isCreatureObj(s, o) && chars(s, o).power >= 3)], resolve: (c) => { destroy(c.s, firstObj(c)!); scry(c, 1); } } }), // Skywhaler's Shot
  card('cns-151', { kicker: { cost: '{1}{R}', multi: true }, entersWithCounters: { '+1/+1': 1 }, onResolve: (s, id, item) => { if (item.extra?.kicked) addCounters(s, id, '+1/+1', item.extra.kicked); } }), // Skitter of Lizards
  card('dds-23', { triggers: [{ text: 'Whenever you cast your second spell each turn, draw a card.', on: (s, e, self) => e.kind === 'cast' && e.controller === self.controller && spellsCastThisTurn(s, self.controller) === 2, resolve: (c) => draw(c.s, c.controller) }] }), // Jori En
  card('ddt-49', { activated: [{ text: '{T}: Target creature with power 2 or less can\'t be blocked this turn.', cost: { tap: true }, targets: [T.where('Target creature with power 2 or less', (s, o) => isCreatureObj(s, o) && chars(s, o).power <= 2)], resolve: (c) => grant(c.s, [firstObj(c)!], ['unblockable' as never]) }] }), // Goblin Tunneler
  card('dgm-117', { spell: { targets: [T.creature()], resolve: (c) => { const x = c.s.players[c.controller].hand.length; pump(c.s, [firstObj(c)!], x, -x); } } }), // Warped Physique
  card('dgm-76', { statics: [{ text: 'Creatures your opponents control get -1/-0.', layer: '7c', affects: (s, self, o) => o.controller !== self.controller && isCreatureObj(s, o), apply: (c) => { c.power -= 1; } }] }), // Haunter of Nightveil
  card('dmr-196', { // Radha, Heir to Keld
    triggers: [attacks('Whenever Radha attacks, you may add {R}{R}.', (c) => { c.s.players[c.controller].manaPool.R += 2; }, { optional: 'Add {R}{R}?' })],
    activated: [mana('G')],
  }),
  card('dmu-118', { triggers: [attacks('Enlist — as this attacks, you may tap a nonattacking creature you control without summoning sickness; it adds its power to this creature until end of turn.', (c) => { // Coalition Warbrute
    const opts = creaturesOf(c.s, c.controller).filter((id) => id !== c.sourceId && !obj(c.s, id).tapped && !c.s.combat?.attackers.includes(id) && obj(c.s, id).controlSince < c.s.turn);
    const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Enlist: you may tap a nonattacking creature to add its power', options: opts, min: 0, max: Math.min(1, opts.length) });
    if (pick === undefined || !exists(c.s, c.sourceId, 'battlefield')) return;
    obj(c.s, pick).tapped = true;
    pump(c.s, [c.sourceId], Math.max(0, chars(c.s, obj(c.s, pick)).power), 0);
  })] }),
  card('dmu-232', { // Inscribed Tablet
    activated: [{ text: '{1}, {T}, Sacrifice: Reveal the top five; a land to hand, the rest on the bottom; if none, draw a card.', cost: { mana: '{1}', tap: true, sacrificeSelf: true }, resolve: (c) => {
      const got = lookAndTake(c, 5, (o) => hasType(o, 'Land'), 'Put a land card into your hand');
      if (!got.length) draw(c.s, c.controller);
    } }],
  }),
  card('dom-64', { activated: [{ text: '{T}, Sacrifice an artifact: Draw a card.', cost: { tap: true, sacrifice: { count: 1, prompt: 'Sacrifice an artifact', filter: (s, o) => isArtifactObj(s, o) } }, resolve: (c) => draw(c.s, c.controller) }] }), // Sage of Lat-Nam
  card('dsc-270', { // Dimir Aqueduct
    entersTapped: true,
    activated: [{ text: '{T}: Add {U}{B}.', cost: { tap: true }, mana: { produce: ['U', 'B'], fixed: { U: 1, B: 1 } } }],
    triggers: [etb('When this land enters, return a land you control to its owner\'s hand.', (c) => {
      const lands = c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && hasType(c.s.objects[id], 'Land'));
      if (!lands.length) return;
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Return a land you control to your hand', options: lands, min: 1, max: 1 });
      moveObject(c.s, pick, 'hand');
    })],
  }),
  card('dsk-185', { triggers: [atYour('main2', 'Survival — at the beginning of your second main phase, if this is tapped, reveal until a land card; put it into your hand and the rest on the bottom.', (c) => {
    const lib = c.s.players[c.controller].library;
    const i = lib.findIndex((id) => hasType(c.s.objects[id], 'Land'));
    const revealed = i < 0 ? [...lib] : lib.slice(0, i);
    if (i >= 0) moveObject(c.s, lib[i], 'hand');
    const rest = revealed.filter((id) => lib.includes(id));
    for (const id of rest) { lib.splice(lib.indexOf(id), 1); lib.push(id); }
  }, { on: (s, e, self) => e.kind === 'step' && e.step === 'main2' && e.active === self.controller && !!s.objects[self.id]?.tapped })] }), // House Cartographer
  card('dsk-266', { entersTapped: (s) => !s.players.some((p) => p.life <= 13), activated: [mana('R', 'W')] }), // Raucous Carnival
  card('ecl-218', { triggers: [etb('When this enters, look at the top four; you may reveal an Elf, Swamp, or Forest card and put it into your hand.', (c) => void lookAndTake(c, 4, (o) => (getDef(o.def).subtypes ?? []).some((t) => ['Elf', 'Swamp', 'Forest'].includes(t)), 'You may put an Elf, Swamp, or Forest card into your hand'))] }), // Eclipsed Elf
  card('ecl-226'), // Gangly Stompling (changeling, trample)
  card('ecl-35', { // Slumbering Walker
    entersWithCounters: { '-1/-1': 2 },
    triggers: [atYour('end', 'At the beginning of your end step, you may remove a counter from this; when you do, return target creature card with power 2 or less from your graveyard to the battlefield.', (c) => {
      const o = c.s.objects[c.sourceId];
      if (!o) return;
      const k = Object.keys(o.counters).find((x) => o.counters[x] > 0);
      if (!k) return;
      if (!c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Remove a counter from Slumbering Walker to return a small creature card?' })) return;
      o.counters[k]--;
      const opts = c.s.players[c.controller].graveyard.filter((id) => hasType(c.s.objects[id], 'Creature') && (getDef(c.s.objects[id].def).power ?? 0) <= 2);
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Return a creature card with power 2 or less', options: opts, min: 0, max: Math.min(1, opts.length) });
      if (pick !== undefined) moveObject(c.s, pick, 'battlefield', { controller: c.controller });
    })],
  }),
  card('ecl-7', { // Brigid, Clachan's Heart
    triggers: [
      etb('Whenever this creature enters, create a 1/1 Kithkin.', (c) => void makeTokens(c.s, 'token-kithkin', c.controller)),
      atYour('main1', 'At the beginning of your first main phase, you may pay {G}. If you do, transform Brigid.', (c) => brigidTransform(c, '{G}', 'ecl-7b')),
    ],
  }),
  { // Brigid's back face
    key: 'ecl-7b', name: "Brigid, Doun's Mind", colors: ['W'], types: ['Creature'], supertypes: ['Legendary'], subtypes: ['Kithkin', 'Soldier'], power: 3, toughness: 2,
    text: "{T}: Add X {G} or X {W}, where X is the number of other creatures you control.\nAt the beginning of your first main phase, you may pay {W}. If you do, transform Brigid.",
    image: 'https://cards.scryfall.io/normal/back/c/b/cb7d5bbb-4f68-4e38-8bb0-a95af21b24c8.jpg?1783904517',
    activated: [{ ...mana('G', 'W'), text: '{T}: Add X {G} or X {W}, where X is the number of other creatures you control.', mana: { produce: ['G', 'W'], amount: (s, self) => controls(s, self.controller, (o) => o.id !== self.id && isCreatureObj(s, o)).length } }],
    triggers: [atYour('main1', 'At the beginning of your first main phase, you may pay {W}. If you do, transform Brigid.', (c) => {
      // Transforming into Brigid, Clachan's Heart makes a Kithkin.
      if (brigidTransform(c, '{W}', 'ecl-7')) makeTokens(c.s, 'token-kithkin', c.controller);
    })],
  },
  card('emn-192', { statics: [equipped(0, 3, (c) => c.keywords.add('vigilance'))], activated: [equip('{3}')] }), // Cathar's Shield
  card('eoe-118', { // Susurian Voidborn
    altCosts: [{ name: 'warp', cost: '{B}', condition: () => true }],
    triggers: [{
      text: 'Whenever this creature or another creature or artifact you control dies, target opponent loses 1 life and you gain 1 life.', lookBack: true,
      on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.controller === self.controller && (getDef(e.obj.def).types.includes('Creature') || getDef(e.obj.def).types.includes('Artifact')),
      targets: [T.opponent()], resolve: (c) => { loseLife(c.s, opponent(c.controller), 1); gainLife(c.s, c.controller, 1); },
    }],
  }),
  card('eoe-150', { triggers: [{ text: 'Whenever another artifact you control enters, you may pay {1}. If you do, put a +1/+1 counter on this creature.', on: anotherEnters((s, o) => isArtifactObj(s, o)), resolve: (c) => {
    if (!c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Pay {1} to put a +1/+1 counter on Oreplate Pangolin? (have the mana floating)' })) return;
    if (payOne(c)) counterOn(c.s, c.sourceId);
  } }] }), // Oreplate Pangolin
  card('eoe-178', { // Drix Fatemaker
    altCosts: [{ name: 'warp', cost: '{1}{G}', condition: () => true }],
    triggers: [etb('When this enters, put a +1/+1 counter on target creature.', (c) => counterOn(c.s, firstObj(c)), { targets: [T.creature()] })],
    statics: [{ text: 'Each creature you control with a +1/+1 counter on it has trample.', layer: 6, affects: (s, self, o) => o.controller === self.controller && isCreatureObj(s, o) && (o.counters['+1/+1'] ?? 0) > 0, apply: (c) => c.keywords.add('trample') }],
  }),
  card('eoe-36', { // Squire's Lightblade
    statics: [equipped(1, 0)], activated: [equip('{3}')],
    triggers: [etb('When this enters, attach it to target creature you control. That creature gains first strike until end of turn.', (c) => { const t = firstObj(c); if (t === undefined) return; attach(c.s, c.sourceId, t); grant(c.s, [t], ['first strike']); }, { targets: [T.creatureYouControl()] })],
  }),
  card('fdn-151', { spell: { resolve: (c) => { for (const id of [...(c.s.combat?.attackers ?? [])]) if (exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'hand'); } } }), // Aetherize
  card('fdn-178', { triggers: [{ text: 'Whenever you gain life, each opponent loses 1 life.', on: (_s, e, self) => e.kind === 'lifeGain' && e.player === self.controller && e.amount > 0, resolve: (c) => loseLife(c.s, opponent(c.controller), 1) }] }), // Marauding Blight-Priest
  card('fdn-227', { activated: [mana('G')] }), // Llanowar Elves
  card('fdn-253', { // Goldvein Pick
    statics: [equipped(1, 1)], activated: [equip('{1}')],
    triggers: [{ text: 'Whenever equipped creature deals combat damage to a player, create a Treasure.', on: (s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && e.source.id === s.objects[self.id]?.attachedTo, resolve: (c) => void treasure(c.s, c.controller) }],
  }),
  card('fdn-523', { triggers: [dies('When this creature dies, create two 2/2 black Zombies.', (c) => void makeTokens(c.s, 'token-zombie', c.controller, 2))] }), // Maalfeld Twins
  card('fdn-65', { // Midnight Snack
    triggers: [atYour('end', 'Raid — at the beginning of your end step, if you attacked this turn, create a Food.', (c) => void makeTokens(c.s, 'token-food', c.controller), {
      on: (s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller && s.turnLog.some((x) => x.kind === 'attackersDeclared' && x.controller === self.controller && x.attackers.length > 0),
    })],
    activated: [{ text: '{2}{B}, Sacrifice: Target opponent loses X life, where X is the life you gained this turn.', cost: { mana: '{2}{B}', sacrificeSelf: true }, targets: [T.opponent()], resolve: (c) => loseLife(c.s, opponent(c.controller), c.s.turnLog.filter((e) => e.kind === 'lifeGain' && e.player === c.controller).reduce((n, e) => n + (e.kind === 'lifeGain' ? e.amount : 0), 0)) }],
  }),
  card('fra-1', { // Emrakul, the Exigent Doom
    statics: [{ text: 'Ward—Sacrifice three permanents.', layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.wardSac = 3; } }],
    activated: [{
      text: '{3}, Exile this card from your hand: Target land gains "{T}: Add {C}{C}" until this card is cast from exile. You may cast this card for as long as it remains exiled.',
      zone: 'hand', cost: { mana: '{3}', exileSelf: true }, targets: [T.where('Target land', (_s, o) => hasType(o, 'Land'))],
      resolve: (c) => {
        const ex = c.item?.extra?.exiledAs;
        if (ex === undefined || !exists(c.s, ex, 'exile')) return;
        c.s.mayPlay.push({ id: ex, player: c.controller, untilTurn: 1e9 });
        const t = firstObj(c);
        if (t !== undefined && exists(c.s, t, 'battlefield')) { const o = c.s.objects[t]; o.memory = { ...(o.memory ?? {}), grantCC: ex }; }
      },
    }],
    triggers: [{ text: 'When you cast this spell, untap all lands you control.', onCast: true, on: () => false, resolve: (c) => { for (const id of c.s.battlefield) { const o = c.s.objects[id]; if (o.controller === c.controller && hasType(o, 'Land')) o.tapped = false; } } }],
  }),
  card('fra-144', { triggers: [etb('When this enters, mill four cards. When you do, return target land card from your graveyard to the battlefield tapped.', (c) => {
    mill(c.s, c.controller, 4);
    const lands = c.s.players[c.controller].graveyard.filter((id) => hasType(c.s.objects[id], 'Land'));
    const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Return a land card to the battlefield tapped', options: lands, min: lands.length ? 1 : 0, max: Math.min(1, lands.length) });
    if (pick !== undefined) { const n = moveObject(c.s, pick, 'battlefield', { controller: c.controller }); if (n !== null) c.s.objects[n].tapped = true; }
  })] }), // Primal Witchstalker
  card('fra-145', { // Proctor of Potential
    triggers: [{ text: 'Whenever this or another creature you control enters, surveil 1.', on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller && isCreatureObj(s, s.objects[e.newId]), resolve: (c) => surveil(c, 1) }],
    activated: [{ text: '{W}{U}: Return this card from your graveyard to the battlefield with a finality counter on it. Activate only if you\'ve scried or surveilled this turn.', zone: 'graveyard', cost: { mana: '{W}{U}' }, condition: (s, o) => !!s.turnFlags[`scried:${o.owner}`], resolve: (c) => { if (!exists(c.s, c.sourceId, 'graveyard')) return; const n = moveObject(c.s, c.sourceId, 'battlefield', { controller: c.controller }); counterOn(c.s, n, 1, 'finality'); } }],
  }),
  card('fra-147', { // Recursive Recruitment
    flashback: '{6}{U}{B}',
    spell: { resolve: (c) => {
      const ids = makeTokens(c.s, 'token-cadet', c.controller, 2);
      if (c.item?.extra?.fromGraveyard) { const n = Math.floor(c.s.players[c.controller].graveyard.length / 3); for (const id of ids) counterOn(c.s, id, n); }
    } },
  }),
  card('fra-261', { // Jiang Yanggu, Never Alone
    triggers: [
      etb('When Jiang Yanggu enters, create Mowu, a legendary 3/3 Dog.', (c) => void makeTokens(c.s, 'token-mowu', c.controller)),
      atYour('end', 'At the beginning of your end step, untap all tokens you control.', (c) => { for (const id of c.s.battlefield) { const o = c.s.objects[id]; if (o.token && o.controller === c.controller) o.tapped = false; } }),
    ],
  }),
  card('fra-270', { // Edgar, Ancient Bloodlord
    triggers: [{ text: 'Whenever another creature you control dies, you gain 1 life.', on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id && e.obj.controller === self.controller && getDef(e.obj.def).types.includes('Creature'), resolve: (c) => gainLife(c.s, c.controller, 1) }],
    activated: [{ text: '{2}, Sacrifice another creature: Put a +1/+1 counter on Edgar. He gains menace until end of turn.', cost: { mana: '{2}', sacrifice: { count: 1, prompt: 'Sacrifice another creature', filter: (s, o) => isCreatureObj(s, o) } }, resolve: (c) => { counterOn(c.s, c.sourceId); if (exists(c.s, c.sourceId, 'battlefield')) grant(c.s, [c.sourceId], ['menace']); } }],
  }),
  card('fra-46', { spell: { targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'hand'); } } }), // Unsummon
  card('hob-103', { // Last Light of Durin's Day
    triggers: [{
      text: 'Whenever a Mountain you control enters, put a quest counter on this. At six or more, sacrifice it and put a Dragon card from your hand or library onto the battlefield.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller && hasSubtype(s.objects[e.newId], 'Mountain'),
      resolve: (c) => {
        counterOn(c.s, c.sourceId, 1, 'quest');
        const o = c.s.objects[c.sourceId];
        if (!o || (o.counters.quest ?? 0) < 6) return;
        sacrifice(c.s, o.id);
        const opts = [...c.s.players[c.controller].hand, ...c.s.players[c.controller].library].filter((id) => (getDef(c.s.objects[id].def).subtypes ?? []).includes('Dragon'));
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put a Dragon card onto the battlefield', options: opts, min: 0, max: Math.min(1, opts.length), reveal: opts });
        if (pick !== undefined) moveObject(c.s, pick, 'battlefield', { controller: c.controller });
      },
    }],
    activated: [typecycling('Mountaincycling', '{2}', (o) => hasSubtype(o, 'Mountain'))],
  }),
  card('hob-105', { triggers: [{ text: 'Whenever you attack, amass Goblins 2.', on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.length > 0, resolve: (c) => void amass(c, 'Goblin', 2) }] }), // Misty Mountains Raider
  card('hob-109', { adventure: { spell: { targets: [T.creature()], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 5) } } }), // Smaug, the Great Calamity // Spew Flame
  card('hob-111', { spell: { targets: [T.creature()], resolve: (c) => { const id = firstObj(c)!; pump(c.s, [id], 3, 0); grant(c.s, [id], ['reach', 'first strike']); } } }), // Smaug's Fury
  card('hob-115', { flashback: '{3}{R}', spell: { resolve: (c) => void amass(c, 'Goblin', c.item?.extra?.fromGraveyard ? 3 : 1) } }), // Tidings of War
  card('hob-118', { adventure: { spell: { resolve: (c) => { c.s.turnFlags[`extraLand:${c.controller}`] = (Number(c.s.turnFlags[`extraLand:${c.controller}`]) || 0) + 1; } } } }), // Beorn, Reluctant Host // Till and Tend
];

/** Pay {1} from floating mana (inside a resolving ability). */
function payOne(c: Parameters<typeof drawDiscard>[0]): boolean {
  const pool = c.s.players[c.controller].manaPool;
  for (const k of ['C', 'W', 'U', 'B', 'R', 'G'] as const) if (pool[k] > 0) { pool[k]--; return true; }
  return false;
}

register(...CUBE_TOKENS, ...CUBE1);

void [atNextEndStep, discard, ferocious, isBasicLand, landfall, leaves, manaAny, mvOf, populate, pumpSelf, secondDraw, youCast, assassins];
