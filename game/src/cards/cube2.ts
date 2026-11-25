// The rest of the cube (cards not yet drafted), part 2.
import type { CardDef, Ctx } from '../engine/def';
import {
  amass, attach, creaturesOf, dealDamage, destroy, discard, draw, firstObj, firstPlayer, gainLife, grant, loseLife,
  makeTokens, pump, sacrifice, scry, T,
} from '../engine/effects';
import { getDef, register } from '../engine/registry';
import { chars, exists, moveObject, obj, opponent, snapshot } from '../engine/state';
import type { ObjId, Target } from '../engine/types';
import {
  allTargets, anotherEnters, atYour, attacks, card, controls, counterOn, counterUnlessPays, creatureDiedThisTurn, dies,
  drawDiscard, equip, equipped, etb, ferocious, hasSubtype, hasType, isArtifactObj, isCreatureObj, landCount, landfall,
  landcycling, lookAndTake, mana, manaAny, mill, recruitC, secondDraw, srcSnap, treasure, TT, youCast,
} from './lib';

const isElf = (s: Parameters<typeof controls>[0], o: Parameters<typeof isCreatureObj>[1]) => chars(s, o).subtypes.includes('Elf');
const goblinOrc = (sub: string[]) => sub.some((t) => ['Goblin', 'Orc', 'Army'].includes(t));
const legendaryCreature = (s: Parameters<typeof controls>[0], p: 0 | 1) => controls(s, p, (o) => isCreatureObj(s, o) && chars(s, o).supertypes.includes('Legendary')).length > 0;
const gyAtLeast7 = (s: Parameters<typeof controls>[0]) => s.players.filter((p) => p.graveyard.length >= 7).length;

export const CUBE2: CardDef[] = [
  card('hob-12', { // The Eagles Are Coming!
    kicker: { cost: '{2}{W}{W}' },
    spell: {
      targets: [T.where('Target creature you own', (s, o, ctl) => isCreatureObj(s, o) && o.owner === ctl)],
      resolve: (c) => {
        let ids = allTargets(c).filter((t) => t.kind === 'object').map((t) => t.id);
        if (c.item?.extra?.kicked) {
          const more = c.s.battlefield.filter((id) => c.s.objects[id].owner === c.controller && isCreatureObj(c.s, c.s.objects[id]) && !ids.includes(id));
          ids = [...ids, ...c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Kicked: choose any number of other creatures you own to return', options: more, min: 0, max: more.length })];
        }
        let n = 0;
        for (const id of ids) if (exists(c.s, id, 'battlefield')) { moveObject(c.s, id, 'hand'); n++; }
        if (n) c.s.delayed.push({ at: 'upkeep', controller: c.controller, sourceId: c.sourceId, source: srcSnap(c), special: { name: 'eagles', data: { n } } });
      },
    },
  }),
  card('hob-121', { // Boughside Wanderers
    triggers: [
      etb('When this enters, look at the top four; you may reveal a permanent card and put it into your hand.', (c) => void lookAndTake(c, 4, (o) => getDef(o.def).types.some((t) => t !== 'Instant' && t !== 'Sorcery'), 'You may put a permanent card into your hand')),
      landfall('Landfall — this creature gets +2/+2 until end of turn.', (c) => { if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 2, 2); }),
    ],
  }),
  card('hob-122', { // Cantankerous Keepers
    costReduction: (s, p) => controls(s, p, (o) => isElf(s, o)).length,
    triggers: [etb('When this enters, mill four cards, then put all Elf cards from among them into your hand.', (c) => { for (const id of mill(c.s, c.controller, 4)) if ((getDef(c.s.objects[id].def).subtypes ?? []).includes('Elf') || (getDef(c.s.objects[id].def).text ?? '').startsWith('Changeling')) moveObject(c.s, id, 'hand'); })],
  }),
  card('hob-128', { triggers: [etb('When this enters, untap another target creature you control. If it\'s a Bear, put a +1/+1 counter on it.', (c) => { const t = firstObj(c); if (t === undefined) return; obj(c.s, t).tapped = false; if (chars(c.s, obj(c.s, t)).subtypes.includes('Bear')) counterOn(c.s, t); }, { targets: [T.where('Another target creature you control', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src)] })] }), // Little Bear
  card('hob-129', { statics: [{ text: 'Power and toughness equal to the number of lands you control.', layer: '7b', affects: (_s, self, o) => self.id === o.id, apply: (c, s, self) => { c.power = c.toughness = landCount(s, self.controller); } }] }), // Mirkwood Pathmaker
  card('hob-131', { // The Notary Hobbits
    triggers: [etb("When they enter, if they're not a token, create two non-legendary token copies.", (c) => {
      const me = c.s.objects[c.sourceId];
      if (!me || me.token) return;
      for (const id of makeTokens(c.s, me.def, c.controller, 2)) c.s.objects[id].memory = { nonlegendary: 1 };
    })],
    statics: [{ text: "The copies aren't legendary.", layer: 4, affects: (_s, self, o) => self.id === o.id && !!self.memory?.nonlegendary, apply: (c) => { c.supertypes = c.supertypes.filter((x) => x !== 'Legendary'); } }],
    activated: [{ text: '{T}: Add {C} for each Halfling you control.', cost: { tap: true }, mana: { produce: ['C'], amount: (s, self) => controls(s, self.controller, (o) => chars(s, o).subtypes.includes('Halfling')).length } }],
  }),
  card('hob-140', { triggers: [attacks('Ferocious — whenever this attacks while you control power 4+, it gets +1/+0 and your creatures gain trample until end of turn.', (c) => { if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 1, 0); grant(c.s, creaturesOf(c.s, c.controller), ['trample']); }, { on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && ferocious(s, self.controller) })] }), // Wargling
  card('hob-141', { triggers: [attacks('Ferocious — whenever this attacks while you control power 4+, put a +1/+1 counter on each creature you control.', (c) => { for (const id of creaturesOf(c.s, c.controller)) counterOn(c.s, id); }, { on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && ferocious(s, self.controller) })] }), // Wilderland Scrounger
  card('hob-143', { // Woodland Weavemaster
    triggers: [{ text: 'Whenever another Elf you control enters, this creature gets +1/+1 until end of turn.', on: anotherEnters((s, o) => isElf(s, o)), resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 1, 1); } }],
    activated: [{ text: "{T}: Add X mana of any one color, where X is this creature's power. Spend this mana only to cast Elf spells and activate abilities of Elf sources.", cost: { tap: true }, mana: { produce: 'any', amount: (s, self) => Math.max(0, chars(s, self).power), restrict: 'elf' } }],
  }),
  card('hob-148', { // Bolg of the North
    triggers: [etb('When Bolg enters, you may sacrifice another creature. When you do, Bolg deals that much damage to another target creature; excess amasses Goblins.', (c) => {
      const opts = creaturesOf(c.s, c.controller).filter((id) => id !== c.sourceId);
      const [sac] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may sacrifice another creature', options: opts, min: 0, max: Math.min(1, opts.length) });
      if (sac === undefined) return;
      const power = chars(c.s, obj(c.s, sac)).power;
      sacrifice(c.s, sac);
      const victims = c.s.battlefield.filter((id) => id !== c.sourceId && isCreatureObj(c.s, c.s.objects[id]));
      const [v] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `Bolg deals ${power} damage to another creature`, options: victims, min: victims.length ? 1 : 0, max: Math.min(1, victims.length) });
      if (v === undefined) return;
      const vo = obj(c.s, v);
      const lethal = Math.max(0, chars(c.s, vo).toughness - vo.damage);
      dealDamage(c.s, srcSnap(c), { kind: 'object', id: v }, power);
      if (power > lethal) amass(c, 'Goblin', power - lethal);
    })],
  }),
  card('hob-149', { // Bolg's Company
    statics: [{ text: 'Haste as long as you control another Goblin.', layer: 6, affects: (s, self, o) => self.id === o.id && controls(s, self.controller, (x) => x.id !== self.id && chars(s, x).subtypes.includes('Goblin')).length > 0, apply: (c) => c.keywords.add('haste') }],
    activated: [{ text: '{T}, Sacrifice another Goblin: Add {B}{R}.', cost: { tap: true, sacrifice: { count: 1, prompt: 'Sacrifice another Goblin', filter: (s, o) => chars(s, o).subtypes.includes('Goblin') } }, mana: { produce: ['B', 'R'], fixed: { B: 1, R: 1 } } }],
  }),
  card('hob-151', { // Chief Warg's Company
    statics: [{ text: "Can't attack unless you control two or more other Wolves.", layer: 6, affects: (s, self, o) => self.id === o.id && controls(s, self.controller, (x) => x.id !== self.id && chars(s, x).subtypes.includes('Wolf')).length < 2, apply: (c) => { c.cantAttack = true; } }],
    triggers: [atYour('upkeep', 'At the beginning of your upkeep, create a 2/2 green Wolf.', (c) => void makeTokens(c.s, 'token-wolf', c.controller))],
  }),
  card('hob-153', { // Duskwatch Hunter
    blockRestriction: (_s, _a, b) => !b.token,
    triggers: [etb('When this enters, put a +1/+1 counter on target creature.', (c) => counterOn(c.s, firstObj(c)), { targets: [T.creature()] })],
  }),
  card('hob-154', { // Dwalin, Weaponmaster
    triggers: [
      etb('Whenever Dwalin enters or attacks, put a hone counter on each Equipment you control.', (c) => { for (const o of controls(c.s, c.controller, (x) => hasSubtype(x, 'Equipment'))) counterOn(c.s, o.id, 1, 'hone'); }),
      attacks('Whenever Dwalin enters or attacks, put a hone counter on each Equipment you control.', (c) => { for (const o of controls(c.s, c.controller, (x) => hasSubtype(x, 'Equipment'))) counterOn(c.s, o.id, 1, 'hone'); }),
    ],
  }),
  card('hob-157', { // Goblin Plate Mail
    statics: [equipped(1, 0, (c) => c.keywords.add('menace'))], activated: [equip('{4}')],
    triggers: [etb('When this enters, amass Goblins 1, then attach this to the amassed Army.', (c) => { const army = amass(c, 'Goblin', 1); attach(c.s, c.sourceId, army); })],
  }),
  card('hob-159'), // Large Bear
  card('hob-160', { triggers: [etb('When this enters, return up to one other target permanent you control to its owner\'s hand. If you do, put a +1/+1 counter on this creature.', (c) => { const t = firstObj(c); if (t === undefined || !exists(c.s, t, 'battlefield')) return; moveObject(c.s, t, 'hand'); counterOn(c.s, c.sourceId); }, { targets: [TT.upTo(T.where('Up to one other target permanent you control', (_s, o, ctl, src) => o.controller === ctl && o.id !== src))] })] }), // Mirkwood Nurturer
  card('hob-161', { triggers: [attacks('Whenever Nori attacks, target attacking creature gains first strike until end of turn.', (c) => grant(c.s, [firstObj(c)!], ['first strike']), { targets: [T.where('Target attacking creature', (s, o) => !!s.combat?.attackers.includes(o.id))] })] }), // Nori, Teller of Tales
  card('hob-164', { // Smaug, Wicked Worm
    triggers: [
      { text: 'Whenever you cast a spell, if mana from a Treasure was spent to cast it, you draw a card and lose 1 life.',
        on: (s, e, self) => e.kind === 'cast' && e.controller === self.controller && !!s.turnFlags[`treasureMana:${self.controller}`],
        resolve: (c) => { delete c.s.turnFlags[`treasureMana:${c.controller}`]; draw(c.s, c.controller); loseLife(c.s, c.controller, 1); } },
etb('When Smaug enters, create X tapped Treasures, where X is the number of artifacts your opponents control.', (c) => void makeTokens(c.s, 'token-treasure', c.controller, controls(c.s, opponent(c.controller), (o) => isArtifactObj(c.s, o)).length, { tapped: true }))],
  }),
  card('hob-166', { // Thranduil, Sindarin Liege // Silvan Rally
    statics: [{ text: 'Other Elves you control get +1/+1.', layer: '7c', affects: (s, self, o) => o.id !== self.id && o.controller === self.controller && isCreatureObj(s, o) && isElf(s, o), apply: (c) => { c.power += 1; c.toughness += 1; } }],
    triggers: [landfall('Landfall — create a 1/1 green Elf.', (c) => void makeTokens(c.s, 'token-elf', c.controller))],
    adventure: { spell: { resolve: (c) => {
      const lands = mill(c.s, c.controller, 4).filter((id) => hasType(c.s.objects[id], 'Land'));
      const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put up to two land cards into your hand', options: lands, min: 0, max: Math.min(2, lands.length), reveal: lands });
      for (const id of pick) moveObject(c.s, id, 'hand');
    } } },
  }),
  card('hob-167', { // Thranduil, the Elvenking
    borrowsElfAbilities: true,
    triggers: [{ text: 'Whenever another legendary Elf you control enters, draw two cards, then discard a card.', on: anotherEnters((s, o) => isElf(s, o) && chars(s, o).supertypes.includes('Legendary')), resolve: (c) => drawDiscard(c, 2, 1) }],
  }),
  card('hob-169', { // Tom, Bert, and William
    activated: [{
      text: "{1}, Sacrifice another creature: Draw cards equal to its power, then discard a card.", cost: { mana: '{1}', sacrifice: { count: 1, prompt: 'Sacrifice another creature', filter: (s, o) => isCreatureObj(s, o) } },
      resolve: (c) => drawDiscard(c, Math.max(0, c.item?.extra?.sacrificedPower ?? 0), 1),
    }],
    triggers: [dies('When they die, if they were a creature, return them to the battlefield. They\'re an artifact.', (c) => {
      if (c.event?.kind !== 'zoneChange' || c.event.newId === null || !exists(c.s, c.event.newId, 'graveyard')) return;
      const n = moveObject(c.s, c.event.newId, 'battlefield', { controller: c.controller });
      if (n !== null) c.s.objects[n].memory = { artifactOnly: 1 };
    }, { on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id && e.obj.types.includes('Creature') })],
    statics: [{ text: "Returned: an artifact, no longer a creature.", layer: 4, affects: (_s, self, o) => self.id === o.id && !!self.memory?.artifactOnly, apply: (c) => { c.types = ['Artifact']; } }],
  }),
  card('hob-171', { // The Black Arrow
    statics: [equipped(1, 1, (c) => c.keywords.add('reach'))], activated: [equip('{1}')],
    triggers: [etb('When The Black Arrow enters, it deals 1 damage to any target. If a Dragon is dealt damage this way, destroy it.', (c) => {
      const t = c.targets[0]?.[0];
      if (!t) return;
      dealDamage(c.s, srcSnap(c), t, 1);
      if (t.kind === 'object' && exists(c.s, t.id, 'battlefield') && chars(c.s, obj(c.s, t.id)).subtypes.includes('Dragon')) destroy(c.s, t.id);
    }, { targets: [TT.any()] })],
  }),
  card('hob-178', { // Sting, Bilbo's Sword
    statics: [equipped(0, 0)], activated: [equip('{3}')],
    triggers: [etb('When Sting enters, put a hone counter on it for each creature target opponent controls. Attach it to up to one target creature you control.', (c) => {
      counterOn(c.s, c.sourceId, creaturesOf(c.s, opponent(c.controller)).length, 'hone');
      const t = firstObj(c, 1);
      if (t !== undefined) attach(c.s, c.sourceId, t);
    }, { targets: [T.opponent(), TT.upTo(T.creatureYouControl())] })],
  }),
  card('hob-183', { entersTapped: true, activated: [mana('B', 'R'), { text: '{2}{B}{R}, {T}, Sacrifice this land: Put two +1/+1 counters on target Goblin or Orc you control.', sorcery: true, cost: { mana: '{2}{B}{R}', tap: true, sacrificeSelf: true }, targets: [T.where('Target Goblin or Orc you control', (s, o, ctl) => o.controller === ctl && chars(s, o).subtypes.some((t) => t === 'Goblin' || t === 'Orc'))], resolve: (c) => counterOn(c.s, firstObj(c), 2) }] }), // Goblin-town
  card('hob-186', { entersTapped: true, activated: [mana('W', 'U'), { text: '{2}{W}{U}, {T}, Sacrifice this land: Put two +1/+1 counters on target Human you control.', sorcery: true, cost: { mana: '{2}{W}{U}', tap: true, sacrificeSelf: true }, targets: [T.where('Target Human you control', (s, o, ctl) => o.controller === ctl && chars(s, o).subtypes.includes('Human'))], resolve: (c) => counterOn(c.s, firstObj(c), 2) }] }), // Lake-town
  card('hob-19', { triggers: [atYour('beginCombat', "At the beginning of combat on your turn, if you've drawn two or more cards this turn, another target creature you control gets +3/+0 and first strike.", (c) => { const t = firstObj(c); if (t === undefined) return; pump(c.s, [t], 3, 0); grant(c.s, [t], ['first strike']); }, {
    targets: [T.where('Another target creature you control', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src)],
    on: (s, e, self) => e.kind === 'step' && e.step === 'beginCombat' && e.active === self.controller && Number(s.turnFlags[`draws:${self.controller}`]) >= 2,
  })] }), // Lake-town Toymaker
  card('hob-23', { storied: true, statics: [{ text: 'With an enduring story, +1/+0 and vigilance.', layer: '7c', affects: (s, self, o) => self.id === o.id && s.players[self.controller].enduringStory, apply: (c) => { c.power += 1; c.keywords.add('vigilance'); } }] }), // Ori, Keeper of Songs
  card('hob-30', { adventure: { spell: { targets: [{ ...T.creature('One or two target creatures'), min: 1, max: 2 }], resolve: (c) => { for (const t of allTargets(c)) if (t.kind === 'object' && exists(c.s, t.id, 'battlefield')) obj(c.s, t.id).tapped = true; } } } }), // Velvetwing Butterflies // Gaze in Wonder
  card('hob-31', { spell: { targets: [T.creatureYouControl()], resolve: (c) => { // Vow to Erebor
    const t = firstObj(c)!;
    obj(c.s, t).tapped = false;
    pump(c.s, [t], 2, 2);
    if (!chars(c.s, obj(c.s, t)).subtypes.includes('Dwarf')) return;
    const eq = controls(c.s, c.controller, (o) => hasSubtype(o, 'Equipment')).map((o) => o.id);
    const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may attach an Equipment you control to it', options: eq, min: 0, max: Math.min(1, eq.length) });
    if (pick !== undefined) attach(c.s, pick, t);
  } } }),
  card('hob-35', { spell: { modes: [ // Confusticate and Bebother
    { text: 'Counter target spell unless its controller pays {4}.', targets: [TT.spell()], resolve: (c) => counterUnlessPays(c, 4) },
    { text: 'Draw two cards, then discard a card.', resolve: (c) => drawDiscard(c, 2, 1) },
  ] } }),
  card('hob-37', { triggers: [landfall('Landfall — choose one: tap target creature an opponent controls, or untap target creature you control.', (c) => { // Elven Raft-Steerer
    const i = c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose one', options: ['Tap a creature an opponent controls', 'Untap a creature you control'] });
    const opts = i === 0 ? creaturesOf(c.s, opponent(c.controller)) : creaturesOf(c.s, c.controller);
    const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: i === 0 ? 'Tap target creature an opponent controls' : 'Untap target creature you control', options: opts, min: opts.length ? 1 : 0, max: Math.min(1, opts.length) });
    if (pick !== undefined) obj(c.s, pick).tapped = i === 0;
  })] }),
  card('hob-40', { triggers: [{ text: 'Whenever an artifact you control enters, draw a card.', on: anotherEnters((s, o) => isArtifactObj(s, o)), resolve: (c) => draw(c.s, c.controller) }] }), // Fateful Discovery
  card('hob-42', { // Great Gilded Boat
    activated: [crew(2)],
    triggers: [{ text: 'Whenever you attack, recruit.', on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.length > 0, resolve: (c) => recruitC(c) }],
  }),
  card('hob-44', { // Lake-town Mariners // Gone Fishing
    statics: [{ text: 'Ward {2}', layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.ward = Math.max(c.ward, 2); } }],
    adventure: { spell: { targets: [{ ...T.where('Two target creatures and/or lands you control', (s, o, ctl) => o.controller === ctl && (isCreatureObj(s, o) || hasType(o, 'Land'))), min: 2, max: 2 }], resolve: (c) => {
      for (const t of allTargets(c)) { if (t.kind !== 'object' || !exists(c.s, t.id, 'battlefield')) continue; const owner = obj(c.s, t.id).owner; const n = moveObject(c.s, t.id, 'exile'); if (n !== null) moveObject(c.s, n, 'battlefield', { controller: owner }); }
    } } },
  }),
  card('hob-46', { costReduction: (s, p) => controls(s, p, (o) => isCreatureObj(s, o) && chars(s, o).keywords.has('flying')).reduce((n, o) => n + Math.max(0, chars(s, o).power), 0) }), // The Lord of the Eagles
  card('hob-47', { // Master's Councillors
    statics: [{ text: 'Gets +2/+0 for each graveyard with seven or more cards in it.', layer: '7c', affects: (_s, self, o) => self.id === o.id, apply: (c, s) => { c.power += 2 * gyAtLeast7(s); } }],
    triggers: [{ text: 'Whenever you draw your second card each turn, target player mills three cards.', on: secondDraw('you'), targets: [T.player()], resolve: (c) => { const p = firstPlayer(c); if (p !== undefined) mill(c.s, p, 3); } }],
  }),
  card('hob-48', { triggers: [landfall("Landfall — you may have this creature's base power and toughness become 4/2 until end of turn.", (c) => { if (exists(c.s, c.sourceId, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'basept', objs: [c.sourceId], power: 4, toughness: 2, until: 'eot', timestamp: c.s.timestamp++ }); }, { optional: 'Make Mirkwood Meditator 4/2 until end of turn?' })] }), // Mirkwood Meditator
  card('hob-57', { triggers: [{ text: 'Whenever you cast a noncreature spell, you may draw X cards, where X is the mana spent on it. If you do, discard two cards.', optional: 'Draw cards equal to the mana spent, then discard two?', on: youCast((_s, e) => !e.types.includes('Creature')), resolve: (c) => { if (c.event?.kind !== 'cast') return; const x = (getDef(c.event.def).cost ?? '').match(/\{[^}]+\}/g)?.reduce((n, sym) => n + (/^\{\d+\}$/.test(sym) ? Number(sym.slice(1, -1)) : sym === '{X}' ? 0 : 1), 0) ?? 0; drawDiscard(c, x, 2); } }] }), // Uncover the Moon-Letters
  card('hob-58', { // Uneasy Partings
    costReduction: (s, _p, targets) => { const t = targets[0]?.[0]; return t?.kind === 'object' && s.objects[t.id] && !s.objects[t.id].token && s.combat?.attackers.includes(t.id) ? 1 : 0; },
    spell: { targets: [T.creature()], resolve: (c) => {
      const id = firstObj(c)!;
      const owner = obj(c.s, id).owner;
      const top = c.ask<number>(owner, { kind: 'option', prompt: 'Put it on the top or bottom of your library?', options: ['Top', 'Bottom'] }) === 0;
      moveObject(c.s, id, 'library', { position: top ? 'top' : 'bottom' });
    } },
  }),
  card('hob-61', { triggers: [etb('When Azog enters, destroy up to one other target creature. Its controller amasses Goblins X (its power). If you controlled it, draw a card.', (c) => { // Azog, Moria's Ruin
    const t = firstObj(c);
    if (t === undefined || !exists(c.s, t, 'battlefield')) return;
    const o = obj(c.s, t);
    const power = chars(c.s, o).power, ctl = o.controller;
    destroy(c.s, t);
    if (power > 0) amass({ ...c, controller: ctl } as Ctx, 'Goblin', power);
    if (ctl === c.controller) draw(c.s, c.controller);
  }, { targets: [TT.upTo(T.where('Up to one other target creature', (s, o, _ctl, src) => isCreatureObj(s, o) && o.id !== src))] })] }),
  card('hob-63', { // Crude Bent Blade
    statics: [equipped(2, 1)], activated: [equip('{2}')],
    triggers: [etb('When this enters, target opponent sacrifices a creature of their choice.', (c) => { const opp = opponent(c.controller); const opts = creaturesOf(c.s, opp); const [pick] = c.ask<ObjId[]>(opp, { kind: 'objects', prompt: 'Sacrifice a creature', options: opts, min: opts.length ? 1 : 0, max: Math.min(1, opts.length) }); if (pick !== undefined) sacrifice(c.s, pick); }, { targets: [T.opponent()] })],
  }),
  card('hob-66', { costReduction: (s) => (creatureDiedThisTurn(s) ? 3 : 0) }), // Dreaded Bat-Cloud
  card('hob-67', { triggers: [dies('When this creature dies, target creature an opponent controls gets -1/-1 until end of turn.', (c) => { const t = firstObj(c); if (t !== undefined) pump(c.s, [t], -1, -1); }, { targets: [T.creatureOpponentControls()] })] }), // Front Porch Sentries
  card('hob-73', { triggers: [{ text: 'Whenever one or more other creatures die, scry 1.', on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id && getDef(e.obj.def).types.includes('Creature'), resolve: (c) => scry(c, 1) }] }), // Great Fierce Bee
  card('hob-81', { spell: { modes: [ // Reverent Howl
    { text: 'Target player draws two cards and loses 2 life.', targets: [T.player()], resolve: (c) => { const p = firstPlayer(c); if (p !== undefined) { draw(c.s, p, 2); loseLife(c.s, p, 2); } } },
    { text: 'Target creature gets +2/+2 and gains lifelink until end of turn.', targets: [T.creature()], resolve: (c) => { const t = firstObj(c)!; pump(c.s, [t], 2, 2); grant(c.s, [t], ['lifelink']); } },
  ] } }),
  card('hob-83', { // The Sackville-Bagginses
    triggers: [
      etb('When they enter, you may sacrifice another creature or artifact. If you do, draw a card and create a Treasure.', (c) => {
        const opts = c.s.battlefield.filter((id) => id !== c.sourceId && c.s.objects[id].controller === c.controller && (isCreatureObj(c.s, c.s.objects[id]) || isArtifactObj(c.s, c.s.objects[id])));
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may sacrifice another creature or artifact', options: opts, min: 0, max: Math.min(1, opts.length) });
        if (pick === undefined) return;
        sacrifice(c.s, pick);
        draw(c.s, c.controller);
        treasure(c.s, c.controller);
      }),
      { text: 'Whenever you sacrifice a token, target opponent loses 1 life.', on: (_s, e, self) => e.kind === 'sacrifice' && e.controller === self.controller && e.obj.token, targets: [T.opponent()], resolve: (c) => loseLife(c.s, opponent(c.controller), 1) },
    ],
  }),
  card('hob-86', { spell: { resolve: (c) => { // Supper for Spiders: creature cards that went to opponents' graveyards from the battlefield this turn come over as Food
    const died = new Set(c.s.turnLog.filter((e) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.newId !== null && e.obj.owner !== c.controller && getDef(e.obj.def).types.includes('Creature')).map((e) => (e.kind === 'zoneChange' ? e.newId : null)));
    for (const id of [...died]) {
      if (id === null || !exists(c.s, id, 'graveyard')) continue;
      const n = moveObject(c.s, id, 'battlefield', { controller: c.controller });
      if (n !== null) c.s.objects[n].memory = { ...(c.s.objects[n].memory ?? {}), food: 1, foodCopy: 1 };
    }
  } } }), // Supper for Spiders
  card('hob-9', { activated: [{ text: '{3}{W}: Creatures you control get +1/+1 until end of turn.', cost: { mana: '{3}{W}' }, resolve: (c) => pump(c.s, creaturesOf(c.s, c.controller), 1, 1) }] }), // Dwarven Provisioner
  card('hob-97', { triggers: [etb('When Gandalf enters, he deals 3 damage divided as you choose among one, two, or three targets.', (c) => { // Gandalf, Spark Starter
    const ts = allTargets(c);
    if (!ts.length) return;
    let split = [3];
    if (ts.length > 1) split = c.ask<number[]>(c.controller, { kind: 'divide', prompt: 'Divide 3 damage among the targets', source: c.sourceId, options: ts, lethal: ts.map(() => 1), total: 3 });
    ts.forEach((t: Target, i) => { if (split[i] > 0) dealDamage(c.s, srcSnap(c), t, split[i]); });
  }, { targets: [{ ...TT.any('One, two, or three targets'), min: 1, max: 3 }] })] }),
  card('hoc-164', { // Eagles of the North
    triggers: [etb('When this enters, creatures you control get +1/+0 and gain first strike until end of turn.', (c) => { const ids = creaturesOf(c.s, c.controller); pump(c.s, ids, 1, 0); grant(c.s, ids, ['first strike']); })],
    activated: [landcycling('Plains', '{1}')],
  }),
  card('hoc-165', { triggers: [etb("When this enters, draw a card. Then if you don't control a legendary creature, put a card from your hand on the bottom of your library.", (c) => { // Errand-Rider of Gondor
    draw(c.s, c.controller);
    if (legendaryCreature(c.s, c.controller)) return;
    const hand = c.s.players[c.controller].hand;
    if (!hand.length) return;
    const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put a card from your hand on the bottom of your library', options: [...hand], min: 1, max: 1 });
    moveObject(c.s, pick, 'library', { position: 'bottom' });
  })] }),
  card('hoc-168', { spell: { targets: [T.creature('Enchant creature')] }, statics: [{ text: "Enchanted creature is a Spirit and can't attack or block.", layer: 4, affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.subtypes = ['Spirit']; c.cantAttack = true; c.cantBlock = true; } }] }), // Fog on the Barrow-Downs
  card('hoc-171', { triggers: [etb('When this enters, target creature gets +2/+0 until end of turn.', (c) => pump(c.s, [firstObj(c)!], 2, 0), { targets: [T.creature()] })] }), // Soldier of the Grey Host
  card('hoc-178', { triggers: [{ text: 'Whenever you draw your second card each turn, put a +1/+1 counter on this creature.', on: secondDraw('you'), resolve: (c) => counterOn(c.s, c.sourceId) }] }), // Knights of Dol Amroth
  card('hoc-191', { minBlockers: 3, activated: [landcycling('Swamp', '{1}')] }), // Troll of Khazad-dûm
  card('hoc-192', { triggers: [{ text: 'Whenever this creature becomes blocked, it deals 1 damage to each creature blocking it.', on: (_s, e, self) => e.kind === 'blocked' && e.attacker === self.id, resolve: (c) => { if (c.event?.kind === 'blocked') for (const b of c.event.blockers) dealDamage(c.s, srcSnap(c), { kind: 'object', id: b }, 1); } }] }), // Battle-Scarred Goblin
  card('hoc-193', { spell: { targets: [T.where('Target artifact or land', (s, o) => isArtifactObj(s, o) || hasType(o, 'Land'))], resolve: (c) => { destroy(c.s, firstObj(c)!); c.s.turnFlags.groundCantBlock = true; } } }), // Fire of Orthanc
  card('hoc-199', { // Oliphaunt
    triggers: [attacks('Whenever this attacks, another target creature you control gets +2/+0 and gains trample until end of turn.', (c) => { const t = firstObj(c)!; pump(c.s, [t], 2, 0); grant(c.s, [t], ['trample']); }, { targets: [T.where('Another target creature you control', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src)] })],
    activated: [landcycling('Mountain', '{1}')],
  }),
  card('hoc-202', { spell: { targets: [T.creature()], resolve: (c) => { // Smite the Deathless
    const id = firstObj(c)!;
    const o = obj(c.s, id);
    o.memory = { ...(o.memory ?? {}), exileIfDies: c.s.turn, noIndestructible: c.s.turn };
    dealDamage(c.s, srcSnap(c), { kind: 'object', id }, 3);
  } } }),
  card('hoc-208', { spell: { targets: [T.creature('Enchant creature')] }, statics: [{ text: 'Enchanted creature gets +3/+3.', layer: '7c', affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.power += 3; c.toughness += 3; } }], triggers: [etb('When this Aura enters, scry 2.', (c) => scry(c, 2))] }), // Gift of Strands
  card('iko-108', { // Blisterspit Gremlin
    activated: [{ text: '{1}, {T}: This creature deals 1 damage to each opponent.', cost: { mana: '{1}', tap: true }, resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'player', id: opponent(c.controller) }, 1) }],
    triggers: [{ text: 'Whenever you cast a noncreature spell, untap this creature.', on: youCast((_s, e) => !e.types.includes('Creature')), resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) obj(c.s, c.sourceId).tapped = false; } }],
  }),
  card('iko-14', { triggers: [dies('When this creature dies, create a 1/1 Human Soldier.', (c) => void makeTokens(c.s, 'token-human-soldier', c.controller))] }), // Garrison Cat
  card('iko-142', { spell: { resolve: (c) => void lookAndTake(c, 3, (o) => hasType(o, 'Creature') || hasType(o, 'Land'), 'You may put a creature or land card into your hand') } }), // Adventurous Impulse
  card('iko-173', { spell: { resolve: (c) => { c.s.turnFlags[`preventFrom:${opponent(c.controller)}`] = true; } } }), // Thwart the Enemy
  card('iko-176', { // Wilt
    spell: { targets: [T.where('Target artifact or enchantment', (s, o) => chars(s, o).types.some((t) => t === 'Artifact' || t === 'Enchantment'))], resolve: (c) => destroy(c.s, firstObj(c)!) },
    activated: [{ text: 'Cycling {2}', zone: 'hand', cycling: true, cost: { mana: '{2}', discardSelf: true }, resolve: (c) => draw(c.s, c.controller) }],
  }),
];

/** Crew N: becomes an artifact creature until end of turn. */
function crew(n: number) {
  return {
    text: `Crew ${n}`, cost: { tapPower: n },
    resolve: (c: Ctx) => { if (exists(c.s, c.sourceId, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'types' as const, objs: [c.sourceId], addTypes: ['Creature' as const], until: 'eot' as const, timestamp: c.s.timestamp++ }); },
  };
}

register(...CUBE2);

void [discard, gainLife, manaAny, goblinOrc, dies, equip, snapshot];
