// The rest of the cube (cards not yet drafted), part 4.
import type { CardDef, Ctx } from '../engine/def';
import {
  amass, creaturesOf, dealDamage, destroy, discard, draw, firstObj, firstPlayer, gainLife, grant, loseLife, makeTokens,
  pump, sacrifice, scry, T,
} from '../engine/effects';
import { copySpell } from '../engine/engine';
import { getDef, register } from '../engine/registry';
import { shuffle } from '../engine/rng';
import { chars, exists, moveObject, obj, opponent } from '../engine/state';
import type { GameObject, ObjId } from '../engine/types';
import {
  anotherEnters, atYour, attacks, bounce, card, connive, controls, counterOn, counterTargetSpell, counterUnlessPays, dies,
  drawDiscard, equip, equipped, etb, fetchCard, food, hasSubtype, hasType, isArtifactObj, isBasicLand, isCreatureObj, leaves,
  lookAndTake, mana, manaAny, populate, srcSnap, treasure, TT, youCast,
  sneak, wasSneaked,
} from './lib';

const modified = (s: Parameters<typeof chars>[0], o: GameObject) => Object.values(o.counters).some((n) => n > 0) || s.battlefield.some((id) => s.objects[id].attachedTo === o.id && s.objects[id].controller === o.controller);
const tapped = (text = 'This land enters tapped.') => ({ entersTapped: true as const, text });

export const CUBE4: CardDef[] = [
  card('ltr-68', { spell: { targets: [TT.spell()], resolve: (c) => { counterTargetSpell(c); amass(c, 'Orc', 1); } } }), // Saruman's Trickery
  card('ltr-72', { // Storm of Saruman
    statics: [{ text: 'Ward {3}', layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.ward = Math.max(c.ward, 3); } }],
    triggers: [{
      text: "Whenever you cast your second spell each turn, copy it, except the copy isn't legendary. You may choose new targets for the copy.",
      on: (s, e, self) => e.kind === 'cast' && e.controller === self.controller && s.turnLog.filter((x) => x.kind === 'cast' && x.controller === self.controller).length === 2,
      resolve: (c) => { if (c.event?.kind === 'cast') copySpell(c, c.event.stackId, c.controller, { nonLegendary: true }); },
    }],
  }),
  card('ltr-82', { triggers: [etb('When this creature enters, amass Orcs 2.', (c) => void amass(c, 'Orc', 2))] }), // Dunland Crebain
  card('ltr-86', { triggers: [{ // Gorbag of Minas Morgul
    text: 'Whenever a Goblin or Orc you control deals combat damage to a player, you may sacrifice it. When you do, choose: draw a card, or create a Treasure.',
    on: (s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && !!s.objects[e.source.id] && s.objects[e.source.id].controller === self.controller && chars(s, s.objects[e.source.id]).subtypes.some((t) => t === 'Goblin' || t === 'Orc'),
    optional: 'Sacrifice it to draw a card or make a Treasure?',
    resolve: (c) => {
      if (c.event?.kind !== 'damage' || !exists(c.s, c.event.source.id, 'battlefield')) return;
      sacrifice(c.s, c.event.source.id);
      if (c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose one', options: ['Draw a card', 'Create a Treasure'] }) === 0) draw(c.s, c.controller); else treasure(c.s, c.controller);
    },
  }] }),
  card('ltr-87', { // Gothmog, Morgul Lieutenant
    triggers: [etb('When Gothmog enters, amass Orcs 1.', (c) => void amass(c, 'Orc', 1))],
    statics: [{ text: 'Creature tokens you control have deathtouch.', layer: 6, affects: (s, self, o) => o.token && o.controller === self.controller && isCreatureObj(s, o), apply: (c) => c.keywords.add('deathtouch') }],
  }),
  card('ltr-92', { // Lash of the Balrog
    additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice a creature', filter: (s, o) => isCreatureObj(s, o) } },
    altCosts: [{ name: 'paying {4} instead of sacrificing', cost: '{4}{B}', condition: () => true, skipAdditional: true }],
    spell: { targets: [T.creature()], resolve: (c) => destroy(c.s, firstObj(c)!) },
  }),
  card('ltr-94', { triggers: [ // March from the Black Gate
    etb('When this enchantment enters, amass Orcs 1.', (c) => void amass(c, 'Orc', 1)),
    { text: 'Whenever an Army you control attacks, amass Orcs 1.', on: (s, e, self) => e.kind === 'attacks' && !!s.objects[e.attacker] && s.objects[e.attacker].controller === self.controller && chars(s, s.objects[e.attacker]).subtypes.includes('Army'), resolve: (c) => void amass(c, 'Orc', 1) },
  ] }),
  card('ltr-95', { triggers: [{ // Mirkwood Bats
    text: 'Whenever you create or sacrifice a token, each opponent loses 1 life.',
    on: (s, e, self) => (e.kind === 'sacrifice' && e.controller === self.controller && e.obj.token) || (e.kind === 'zoneChange' && e.from === null && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId]?.token && s.objects[e.newId].controller === self.controller),
    resolve: (c) => loseLife(c.s, opponent(c.controller), 1),
  }] }),
  card('ltr-98', { // Morgul-Knife Wound
    spell: { targets: [T.creature('Enchant creature')] },
    statics: [{ text: 'Enchanted creature gets -3/-0.', layer: '7c', affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.power -= 3; } }],
    triggers: [{ text: "Enchanted creature: at the beginning of its controller's upkeep, exile it unless they pay 2 life.", on: (s, e, self) => { const h = s.objects[self.id]?.attachedTo; return e.kind === 'step' && e.step === 'upkeep' && h != null && !!s.objects[h] && e.active === s.objects[h].controller; }, resolve: (c) => {
      const h = c.s.objects[c.sourceId]?.attachedTo;
      if (h == null || !exists(c.s, h, 'battlefield')) return;
      const ctl = obj(c.s, h).controller;
      if (c.s.players[ctl].life >= 2 && c.ask<boolean>(ctl, { kind: 'yesno', prompt: 'Pay 2 life to keep your enchanted creature?' })) { loseLife(c.s, ctl, 2); return; }
      moveObject(c.s, h, 'exile');
    } }],
  }),
  card('ltr-99', { // Nasty End
    additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice a creature', filter: (s, o) => isCreatureObj(s, o) } },
    spell: { resolve: (c) => draw(c.s, c.controller, c.item?.extra?.sacrificedLegendary ? 3 : 2) },
  }),
  card('m19-101', { triggers: [attacks('Whenever this attacks, each opponent loses 2 life.', (c) => loseLife(c.s, opponent(c.controller), 2))] }), // Infectious Horror
  card('m21-211', { spell: { resolve: (c) => { // Track Down
    scry(c, 3);
    const top = c.s.players[c.controller].library[0];
    if (top !== undefined && (hasType(c.s.objects[top], 'Creature') || hasType(c.s.objects[top], 'Land'))) draw(c.s, c.controller);
  } } }),
  card('mbc-77', { statics: [equipped(0, 0, (c) => { c.keywords.add('hexproof'); c.keywords.add('haste'); })], activated: [equip('{1}')] }), // Swiftfoot Boots
  card('moc-296', { // Fertilid
    entersWithCounters: { '+1/+1': 2 },
    activated: [{ text: '{1}{G}, Remove a +1/+1 counter: Target player searches for a basic land and puts it onto the battlefield tapped.', cost: { mana: '{1}{G}', removeCounter: { counter: '+1/+1', count: 1 } }, targets: [T.player()], resolve: (c) => {
      const p = firstPlayer(c);
      if (p === undefined) return;
      void fetchCard({ ...c, controller: p }, 'Search for a basic land card', isBasicLand, 'battlefield-tapped');
    } }],
  }),
  card('msc-237', { ...tapped(), activated: [mana('U', 'B', 'R')] }), // Crumbling Necropolis
  card('msc-792', { triggers: [dies('When this creature dies, create a Treasure.', (c) => void treasure(c.s, c.controller))] }), // Common Crook
  card('msc-821', { triggers: [etb('When this creature enters, target creature you control connives.', (c) => { const t = firstObj(c); if (t !== undefined) connive(c, t); }, { targets: [T.creatureYouControl()] })] }), // Mob Lookout
  card('msh-247', { triggers: [etb('When this creature enters, draw a card, then you may put a land card from your hand onto the battlefield tapped.', (c) => { // H.E.R.B.I.E.
    draw(c.s, c.controller);
    const lands = c.s.players[c.controller].hand.filter((id) => hasType(c.s.objects[id], 'Land'));
    const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a land card onto the battlefield tapped', options: lands, min: 0, max: Math.min(1, lands.length) });
    if (pick !== undefined) { const n = moveObject(c.s, pick, 'battlefield', { controller: c.controller }); if (n !== null) c.s.objects[n].tapped = true; }
  })] }),
  card('nec-4', { // Shorikai, Genesis Engine
    activated: [
      { text: '{1}, {T}: Draw two cards, then discard a card. Create a 1/1 Pilot token.', cost: { mana: '{1}', tap: true }, resolve: (c) => { drawDiscard(c, 2, 1); makeTokens(c.s, 'token-pilot', c.controller); } },
      crew(8),
    ],
  }),
  card('neo-223', { // Invigorating Hot Spring
    entersWithCounters: { '+1/+1': 4 },
    statics: [{ text: 'Modified creatures you control have haste.', layer: 6, affects: (s, self, o) => o.controller === self.controller && isCreatureObj(s, o) && modified(s, o), apply: (c) => c.keywords.add('haste') }],
    activated: [{ text: 'Remove a +1/+1 counter: Put a +1/+1 counter on target creature you control. Sorcery speed, once each turn.', sorcery: true, oncePerTurn: true, cost: { removeCounter: { counter: '+1/+1', count: 1 } }, targets: [T.creatureYouControl()], resolve: (c) => counterOn(c.s, firstObj(c)) }],
  }),
  card('neo-228', { // Kotose, the Silent Spider
    triggers: [etb("When Kotose enters, exile target card other than a basic land card from an opponent's graveyard, and every card with the same name from that player's graveyard, hand and library. While you control Kotose, you may play one of them, spending mana as though it were any color.", (c) => {
      const t = firstObj(c);
      if (t === undefined) return;
      const opp = c.s.objects[t].owner;
      const name = getDef(c.s.objects[t].def).name;
      const pl = c.s.players[opp];
      const same = [...pl.graveyard, ...pl.hand, ...pl.library].filter((id) => getDef(c.s.objects[id].def).name === name);
      for (const id of same) {
        const n = moveObject(c.s, id, 'exile');
        if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: 1e9, anyType: true, whileControls: c.sourceId, group: `kotose:${c.sourceId}` });
      }
      shuffle(c.s, pl.library);
    }, { targets: [TT.cardInGraveyard("Target card other than a basic land card from an opponent's graveyard", (_s, o, ctl) => o.owner !== ctl && !isBasicLand(o))] })],
  }),
  card('neo-229', { triggers: ['enters', 'attacks'].map((when) => ({ // Naomi, Pillar of Order
    text: 'Whenever Naomi enters or attacks, if you control an artifact and an enchantment, create a 2/2 white Samurai with vigilance.',
    on: (s: Parameters<typeof chars>[0], e: Parameters<NonNullable<CardDef['triggers']>[number]['on']>[1], self: { id: ObjId; controller: 0 | 1 }) =>
      (when === 'enters' ? e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId === self.id : e.kind === 'attacks' && e.attacker === self.id)
      && controls(s, self.controller, (o) => isArtifactObj(s, o)).length > 0 && controls(s, self.controller, (o) => hasType(o, 'Enchantment')).length > 0,
    resolve: (c: Ctx) => void makeTokens(c.s, 'token-samurai', c.controller),
  })) }),
  card('neo-262', { // Towashi Guide-Bot
    triggers: [etb('When this creature enters, put a +1/+1 counter on target creature you control.', (c) => counterOn(c.s, firstObj(c)), { targets: [T.creatureYouControl()] })],
    activated: [{ text: '{4}, {T}: Draw a card. Costs {1} less for each modified creature you control.', cost: { mana: '{4}', tap: true }, costReduction: (s, self) => controls(s, self.controller, (o) => isCreatureObj(s, o) && modified(s, o)).length, resolve: (c) => draw(c.s, c.controller) }],
  }),
  card('ori-163', { spell: { targets: [T.where('Target artifact', (s, o) => isArtifactObj(s, o))], resolve: (c) => { const t = firstObj(c)!; const ctl = obj(c.s, t).controller; destroy(c.s, t); dealDamage(c.s, srcSnap(c), { kind: 'player', id: ctl }, 3); } } }), // Smash to Smithereens
  card('otc-215', { triggers: [etb('When this creature enters, draw a card.', (c) => draw(c.s, c.controller))] }), // Baleful Strix
  card('rtr-154', { spell: { resolve: (c) => { makeTokens(c.s, 'token-centaur', c.controller); populate(c); } } }), // Coursers' Accord
  card('rtr-168', { spell: { targets: [T.player()], resolve: (c) => { const p = firstPlayer(c); if (p !== undefined) gainLife(c.s, p, 7); } } }), // Heroes' Reunion
  card('rtr-41', { spell: { targets: [T.creatureOpponentControls()], resolve: (c) => { const t = firstObj(c); if (t !== undefined) { const o = obj(c.s, t); o.memory = { ...(o.memory ?? {}), detainedUntil: c.s.turn + 1 }; } draw(c.s, c.controller); } } }), // Inaction Injunction
  card('rtr-48', { triggers: [dies('When this creature dies, draw a card.', (c) => draw(c.s, c.controller))] }), // Runewing
  card('rvr-190', { spell: { modes: [ // Izzet Charm
    { text: 'Counter target noncreature spell unless its controller pays {2}.', targets: [TT.spell('Target noncreature spell', (_s, o) => !getDef(o.def).types.includes('Creature'))], resolve: (c) => counterUnlessPays(c, 2) },
    { text: 'Izzet Charm deals 2 damage to target creature.', targets: [T.creature()], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 2) },
    { text: 'Draw two cards, then discard two cards.', resolve: (c) => drawDiscard(c, 2, 2) },
  ] } }),
  card('soc-273', { // Kami of Whispered Hopes
    counterBonus: (_s, self, t, counter) => (counter === '+1/+1' && t.controller === self.controller ? 1 : 0),
    activated: [{ text: "{T}: Add X mana of any one color, where X is this creature's power.", cost: { tap: true }, mana: { produce: 'any', amount: (s, self) => Math.max(0, chars(s, self).power) } }],
  }),
  card('soc-344', { triggers: [{ text: 'Whenever you discard a card, you may exile it from your graveyard. If you do, you may play it this turn.', optional: 'Exile the discarded card to play it this turn?', on: (_s, e, self) => e.kind === 'discard' && e.player === self.controller, resolve: (c) => { // Containment Construct
    const g = c.s.players[c.controller].graveyard;
    const id = g[g.length - 1];
    if (id === undefined) return;
    const n = moveObject(c.s, id, 'exile');
    if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: c.s.turn });
  } }] }),
  card('spm-13', { triggers: [ // Silver Sable, Mercenary Leader
    etb('When Silver Sable enters, put a +1/+1 counter on another target creature.', (c) => counterOn(c.s, firstObj(c)), { targets: [T.where('Another target creature', (s, o, _ctl, src) => isCreatureObj(s, o) && o.id !== src)] }),
    attacks('Whenever Silver Sable attacks, target modified creature you control gains lifelink until end of turn.', (c) => grant(c.s, [firstObj(c)!], ['lifelink']), { targets: [T.where('Target modified creature you control', (s, o, ctl) => o.controller === ctl && isCreatureObj(s, o) && modified(s, o))] }),
  ] }),
  card('spm-149', { // Spider-Girl, Legacy Hero
    statics: [{ text: 'During your turn, Spider-Girl has flying.', layer: 6, affects: (s, self, o) => self.id === o.id && s.active === self.controller, apply: (c) => c.keywords.add('flying') }],
    triggers: [leaves('When Spider-Girl leaves the battlefield, create a 1/1 Human Citizen.', (c) => void makeTokens(c.s, 'token-citizen', c.controller))],
  }),
  card('spm-167', { triggers: [atYour('beginCombat', 'At the beginning of combat on your turn, target non-Equipment artifact you control becomes a 3/3 artifact creature until end of turn. Untap it.', (c) => { // Living Brain
    const t = firstObj(c);
    if (t === undefined || !exists(c.s, t, 'battlefield')) return;
    c.s.effects.push({ id: c.s.nextId++, kind: 'types', objs: [t], addTypes: ['Creature'], until: 'eot', timestamp: c.s.timestamp++ });
    c.s.effects.push({ id: c.s.nextId++, kind: 'basept', objs: [t], power: 3, toughness: 3, until: 'eot', timestamp: c.s.timestamp++ });
    obj(c.s, t).tapped = false;
  }, { targets: [T.where('Target non-Equipment artifact you control', (s, o, ctl) => o.controller === ctl && isArtifactObj(s, o) && !hasSubtype(o, 'Equipment'))] })] }),
  card('spm-44', { triggers: [etb('When Spider-Byte enters, return up to one target nonland permanent to its owner\'s hand.', (c) => { const t = firstObj(c); if (t !== undefined) bounce(c.s, t); }, { targets: [TT.upTo(T.where('Up to one target nonland permanent', (_s, o) => !hasType(o, 'Land')))] })] }), // Spider-Byte
  card('spm-89', { // Shocker, Unshakable
    statics: [{ text: 'During your turn, Shocker has first strike.', layer: 6, affects: (s, self, o) => self.id === o.id && s.active === self.controller, apply: (c) => c.keywords.add('first strike') }],
    triggers: [etb("When Shocker enters, he deals 2 damage to target creature and 2 damage to that creature's controller.", (c) => { const t = firstObj(c); if (t === undefined) return; const ctl = obj(c.s, t).controller; dealDamage(c.s, srcSnap(c), { kind: 'object', id: t }, 2); dealDamage(c.s, srcSnap(c), { kind: 'player', id: ctl }, 2); }, { targets: [T.creature()] })],
  }),
  card('stx-79', { activated: [{ text: '{1}, Sacrifice another creature: Put a +1/+1 counter on target creature. Sorcery speed.', sorcery: true, cost: { mana: '{1}', sacrifice: { count: 1, prompt: 'Sacrifice another creature', filter: (s, o) => isCreatureObj(s, o) } }, targets: [T.creature()], resolve: (c) => counterOn(c.s, firstObj(c)) }] }), // Novice Dissector
  card('tdc-278', { activated: [{ text: 'Put a -0/-1 counter on this creature: Add {G}. Activate only once each turn.', cost: { addCounter: { counter: '-0/-1', count: 1 } }, oncePerTurn: true, mana: { produce: ['G'] } }] }), // Wall of Roots
  card('tdm-191', { activated: [{ text: '{1}, Sacrifice a token: Draw a card.', cost: { mana: '{1}', sacrifice: { count: 1, prompt: 'Sacrifice a token', filter: (_s, o) => o.token } }, resolve: (c) => draw(c.s, c.controller) }] }), // Hardened Tactician
  card('tdm-234', { // Whirlwing Stormbrood // Dynamic Soar
    grantsFlash: (_s, _self, spell) => spell.types.includes('Sorcery') || (spell.subtypes ?? []).includes('Dragon'),
    adventureShuffles: true,
    adventure: { spell: { targets: [T.creatureYouControl()], resolve: (c) => counterOn(c.s, firstObj(c), 3) } },
  }),
  card('thb-103', { activated: [{ text: '{1}, Sacrifice a creature: Each opponent loses 1 life and you gain 1 life.', cost: { mana: '{1}', sacrifice: { count: 1, prompt: 'Sacrifice a creature', filter: (s, o) => isCreatureObj(s, o) } }, resolve: (c) => { loseLife(c.s, opponent(c.controller), 1); gainLife(c.s, c.controller, 1); } }] }), // Lampad of Death's Vigil
  card('thb-195', { spell: { resolve: (c) => { // Relentless Pursuit
    const top = c.s.players[c.controller].library.slice(0, 4);
    const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a creature card and/or a land card into your hand', options: top.filter((id) => hasType(c.s.objects[id], 'Creature') || hasType(c.s.objects[id], 'Land')), min: 0, max: 2, reveal: top });
    const creatures = pick.filter((id) => hasType(c.s.objects[id], 'Creature'));
    const lands = pick.filter((id) => hasType(c.s.objects[id], 'Land') && !creatures.includes(id));
    const keep = [...creatures.slice(0, 1), ...lands.slice(0, 1)];
    for (const id of top) moveObject(c.s, id, keep.includes(id) ? 'hand' : 'graveyard');
  } } }),
  card('tla-126', { // The Cave of Two Lovers
    partial: 'Earthbend (chapter III) is approximated: the land becomes a 0/0 creature with haste and three +1/+1 counters; returning it when it dies is not automated.',
    saga: [
      { at: [1], text: 'Create two 1/1 white Ally tokens.', resolve: (c) => void makeTokens(c.s, 'token-ally', c.controller, 2) },
      { at: [2], text: 'Search for a Mountain or Cave card and put it into your hand.', resolve: (c) => void fetchCard(c, 'Search for a Mountain or Cave card', (o) => hasSubtype(o, 'Mountain') || hasSubtype(o, 'Cave'), 'hand') },
      { at: [3], text: 'Earthbend 3.', targets: [T.where('Target land you control', (_s, o, ctl) => o.controller === ctl && hasType(o, 'Land'))], resolve: (c) => {
        const t = firstObj(c);
        if (t === undefined) return;
        const o = obj(c.s, t);
        o.memory = { ...(o.memory ?? {}), earthbent: 1 };
        counterOn(c.s, t, 3);
        grant(c.s, [t], ['haste']);
      } },
    ],
    statics: [{ text: 'Earthbent lands are 0/0 creatures.', layer: 4, affects: (_s, _self, o) => !!o.memory?.earthbent, apply: (c) => { if (!c.types.includes('Creature')) c.types.push('Creature'); c.power = 0; c.toughness = 0; } }],
  }),
  card('tla-172', { // The Earth King
    triggers: [
      etb('When The Earth King enters, create a 4/4 green Bear.', (c) => void makeTokens(c.s, 'token-bear4', c.controller)),
      { text: 'Whenever one or more creatures you control with power 4 or greater attack, search for up to that many basic lands and put them onto the battlefield tapped.', on: (s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.some((id) => chars(s, obj(s, id)).power >= 4), resolve: (c) => {
        if (c.event?.kind !== 'attackersDeclared') return;
        const n = c.event.attackers.filter((id) => exists(c.s, id, 'battlefield') && chars(c.s, obj(c.s, id)).power >= 4).length;
        const lib = c.s.players[c.controller].library;
        const basics = lib.filter((id) => isBasicLand(c.s.objects[id]));
        const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `Search for up to ${n} basic land cards`, options: basics, min: 0, max: Math.min(n, basics.length), reveal: basics });
        for (const id of pick) { const x = moveObject(c.s, id, 'battlefield', { controller: c.controller }); if (x !== null) c.s.objects[x].tapped = true; }
      } },
    ],
  }),
  card('tla-239', { triggers: [ // Sandbender Scavengers
    { text: 'Whenever you sacrifice another permanent, put a +1/+1 counter on this creature.', on: (_s, e, self) => e.kind === 'sacrifice' && e.controller === self.controller && e.obj.id !== self.id, resolve: (c) => counterOn(c.s, c.sourceId) },
    dies('When this creature dies, you may exile it. When you do, return target creature card with mana value at most its power from your graveyard to the battlefield.', (c) => {
      if (c.event?.kind !== 'zoneChange' || c.event.newId === null || !exists(c.s, c.event.newId, 'graveyard')) return;
      if (!c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Exile Sandbender Scavengers to return a creature card?' })) return;
      const power = c.event.obj.power;
      moveObject(c.s, c.event.newId, 'exile');
      const opts = c.s.players[c.controller].graveyard.filter((id) => hasType(c.s.objects[id], 'Creature') && chars(c.s, obj(c.s, id)).manaValue <= power);
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Return a creature card to the battlefield', options: opts, min: opts.length ? 1 : 0, max: Math.min(1, opts.length) });
      if (pick !== undefined) moveObject(c.s, pick, 'battlefield', { controller: c.controller });
    }),
  ] }),
  card('tmt-114', { activated: [manaAny(), { text: '{2}: This creature gains reach until end of turn.', cost: { mana: '{2}' }, resolve: (c) => grant(c.s, [c.sourceId], ['reach']) }] }), // Frog Butler
  card('tmt-120', { // Michelangelo, Mutant BFF
    partial: "Creatures you control with counters can't be blocked by more than one creature (not enforced).",
    triggers: [
      etb('Whenever Michelangelo enters or attacks, create a Mutagen token.', (c) => void makeTokens(c.s, 'token-mutagen', c.controller)),
      attacks('Whenever Michelangelo enters or attacks, create a Mutagen token.', (c) => void makeTokens(c.s, 'token-mutagen', c.controller)),
    ],
  }),
  card('tmt-139', { triggers: [ // Baxter Stockman
    etb('When Baxter Stockman enters, create a 1/1 Robot artifact creature.', (c) => void makeTokens(c.s, 'token-robot', c.controller)),
    atYour('beginCombat', 'At the beginning of combat on your turn, target artifact creature you control gets +3/+0 and gains first strike and vigilance until end of turn.', (c) => { const t = firstObj(c); if (t === undefined) return; pump(c.s, [t], 3, 0); grant(c.s, [t], ['first strike', 'vigilance']); }, { targets: [T.where('Target artifact creature you control', (s, o, ctl) => o.controller === ctl && isArtifactObj(s, o) && isCreatureObj(s, o))] }),
  ] }),
  card('tmt-144', { partial: 'The next noncreature spell having affinity for artifacts after Don & Raph attack is not automated.' }), // Don & Raph
  card('tmt-151', { // Karai, Future of the Foot
    altCosts: sneak('{2}{W}{B}'),
    triggers: [{ text: 'Whenever Karai deals combat damage to a player, return target creature card from your graveyard to your hand. If her sneak cost was paid this turn, instead return that card to the battlefield.', on: (_s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && e.source.id === self.id, targets: [TT.creatureCardInYourGraveyard()], resolve: (c) => { const t = firstObj(c); if (t === undefined) return; if (wasSneaked(c.s, c.s.objects[c.sourceId])) moveObject(c.s, t, 'battlefield', { controller: c.controller }); else moveObject(c.s, t, 'hand'); } }],
  }),
  card('tmt-16', { // Leonardo, Leader in Blue
    altCosts: sneak('{3}{W}{W}'),
    triggers: [{ text: 'When Leonardo enters, if his sneak cost was paid, creatures you control get +2/+0 until end of turn.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId === self.id && !!s.turnFlags[`sneak:${e.obj.id}`],
      resolve: (c) => pump(c.s, creaturesOf(c.s, c.controller), 2, 0) }],
    activated: [{ text: '{1}{W}: Leonardo gains first strike until end of turn.', cost: { mana: '{1}{W}' }, resolve: (c) => grant(c.s, [c.sourceId], ['first strike']) }],
  }),
  card('tmt-185', { entersTapped: true, activated: [mana('W', 'B')], triggers: [etb('When this land enters, you gain 1 life.', (c) => gainLife(c.s, c.controller, 1))] }), // Foot Headquarters
  card('tmt-57', { // Anchovy & Banana Pizza
    triggers: [etb('When this artifact enters, destroy target creature.', (c) => destroy(c.s, firstObj(c)!), { targets: [T.creature()] })],
    activated: [{ text: '{2}, {T}, Sacrifice this artifact: You gain 3 life.', cost: { mana: '{2}', tap: true, sacrificeSelf: true }, resolve: (c) => gainLife(c.s, c.controller, 3) }],
  }),
  card('tmt-74', { // Shredder, Unrelenting
    altCosts: sneak('{3}{B}'),
    triggers: [
      etb('Whenever Shredder enters or attacks, another target creature you control gains deathtouch until end of turn.', (c) => grant(c.s, [firstObj(c)!], ['deathtouch']), { targets: [T.where('Another target creature you control', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src)] }),
      attacks('Whenever Shredder enters or attacks, another target creature you control gains deathtouch until end of turn.', (c) => grant(c.s, [firstObj(c)!], ['deathtouch']), { targets: [T.where('Another target creature you control', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src)] }),
    ],
  }),
  card('trc-513', { ...tapped(), activated: [mana('W', 'U', 'B')] }), // Arcane Sanctum
  card('trc-543', { ...tapped(), activated: [mana('U', 'R', 'W')] }), // Mystic Monastery
  card('vow-106', { triggers: [dies('When this creature dies, create a 2/2 black Zombie.', (c) => void makeTokens(c.s, 'token-zombie', c.controller))] }), // Doomed Dissenter
  card('wwk-86', { // Quest for the Goblin Lord
    triggers: [{ text: 'Whenever a Goblin you control enters, you may put a quest counter on this enchantment.', optional: 'Put a quest counter on Quest for the Goblin Lord?', on: anotherEnters((s, o) => chars(s, o).subtypes.includes('Goblin')), resolve: (c) => counterOn(c.s, c.sourceId, 1, 'quest') }],
    statics: [{ text: 'With five or more quest counters, creatures you control get +2/+0.', layer: '7c', affects: (s, self, o) => (self.counters.quest ?? 0) >= 5 && o.controller === self.controller && isCreatureObj(s, o), apply: (c) => { c.power += 2; } }],
  }),
];

/** Crew N: becomes an artifact creature until end of turn. */
function crew(n: number) {
  return {
    text: `Crew ${n}`, cost: { tapPower: n },
    resolve: (c: Ctx) => { if (exists(c.s, c.sourceId, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'types' as const, objs: [c.sourceId], addTypes: ['Creature' as const], until: 'eot' as const, timestamp: c.s.timestamp++ }); },
  };
}

register(...CUBE4);

void [creaturesOf, discard, food, lookAndTake, youCast];
