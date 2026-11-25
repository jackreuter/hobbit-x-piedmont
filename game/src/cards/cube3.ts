// The rest of the cube (cards not yet drafted), part 3.
import type { CardDef, Ctx } from '../engine/def';
import {
  amass, attach, creaturesOf, dealDamage, destroy, discard, draw, firstObj, firstPlayer, gainLife, grant, loseLife,
  makeTokens, pump, sacrifice, scry, T,
} from '../engine/effects';
import { castWithoutPaying, copySpell } from '../engine/engine';
import { getDef, register } from '../engine/registry';
import { shuffle } from '../engine/rng';
import { chars, exists, moveObject, obj, opponent } from '../engine/state';
import type { GameObject, ObjId } from '../engine/types';
import {
  allTargets, anotherEnters, atYour, attacks, biteDamage, card, controls, counterOn, counterTargetSpell, dies, drawDiscard,
  equip, equipped, etb, fetchCard, food, hasSubtype, hasType, isArtifactObj, isBasicLand, isCreatureObj, isInstantOrSorcery,
  landfall, lookAndTake, mana, manaAny, mill, spellsCastThisTurn, srcSnap, treasure, TT, youCast,
  mvOf,
} from './lib';

const legendary = (s: Parameters<typeof chars>[0], o: GameObject) => chars(s, o).supertypes.includes('Legendary');
const human = (s: Parameters<typeof chars>[0], o: GameObject) => chars(s, o).subtypes.includes('Human');
const greatestPower = (s: Parameters<typeof chars>[0]) => Math.max(0, ...s.battlefield.filter((id) => isCreatureObj(s, s.objects[id])).map((id) => chars(s, s.objects[id]).power));
const exileTopMayPlay = (c: Ctx, n: number, untilTurn: number) => {
  for (let i = 0; i < n; i++) {
    const top = c.s.players[c.controller].library[0];
    if (top === undefined) return;
    const id = moveObject(c.s, top, 'exile');
    if (id !== null) c.s.mayPlay.push({ id, player: c.controller, untilTurn });
  }
};

export const CUBE3: CardDef[] = [
  card('iko-180', { spell: { // Channeled Force
    targets: [T.player(), TT.upTo(T.creature('Up to one target creature'))],
    resolve: (c) => {
      // The discard is an additional cost; here it's chosen as the spell resolves.
      const hand = c.s.players[c.controller].hand;
      const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard X cards (X = how many you choose)', options: [...hand], min: 0, max: hand.length });
      for (const id of pick) discard(c.s, id);
      const x = pick.length;
      const p = firstPlayer(c, 0);
      if (p !== undefined) draw(c.s, p, x);
      const t = c.targets[1]?.[0];
      if (t && x) dealDamage(c.s, srcSnap(c), t, x);
    },
  } }),
  card('iko-45', { spell: { targets: [TT.spell()], resolve: (c) => counterUnless(c, 4) } }), // Convolute
  card('iko-82', { spell: { resolve: (c) => { // Dark Bargain
    const top = c.s.players[c.controller].library.slice(0, 3);
    const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put two into your hand (the other goes to your graveyard)', options: top, min: Math.min(2, top.length), max: Math.min(2, top.length), reveal: top });
    for (const id of top) moveObject(c.s, id, pick.includes(id) ? 'hand' : 'graveyard');
    dealDamage(c.s, srcSnap(c), { kind: 'player', id: c.controller }, 2);
  } } }),
  card('inr-273', { activated: [{ text: '{1}, Sacrifice: Search for a basic land card and put it into your hand.', cost: { mana: '{1}', sacrificeSelf: true }, resolve: (c) => void fetchCard(c, 'Search for a basic land card', isBasicLand, 'hand') }] }), // Traveler's Amulet
  card('inr-42', { spell: { targets: [T.creature()], resolve: (c) => { pump(c.s, [firstObj(c)!], 2, 2); if (controls(c.s, c.controller, (o) => hasSubtype(o, 'Equipment')).length) makeTokens(c.s, 'token-human-soldier', c.controller); } } }), // Strength of Arms
  card('jmp-329', { spell: { resolve: (c) => void makeTokens(c.s, 'token-goblin', c.controller, 4) } }), // Goblin Rally
  card('ltc-493', { // Legolas's Quick Reflexes
    splitSecond: true,
    spell: { targets: [T.creature()], resolve: (c) => {
      const t = firstObj(c)!;
      const o = obj(c.s, t);
      o.tapped = false;
      grant(c.s, [t], ['reach', 'hexproof']);
      o.memory = { ...(o.memory ?? {}), quickReflexes: c.s.turn };
    } },
  }),
  card('ltc-494', { // Gimli's Reckless Might
    statics: [{ text: 'Creatures you control have haste.', layer: 6, affects: (s, self, o) => o.controller === self.controller && isCreatureObj(s, o), apply: (c) => c.keywords.add('haste') }],
    triggers: [{
      text: 'Formidable — whenever you attack, if your creatures have total power 8 or greater, target attacking creature you control fights up to one target creature you don\'t control.',
      on: (s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && creaturesOf(s, self.controller).reduce((n, id) => n + chars(s, obj(s, id)).power, 0) >= 8,
      targets: [T.where('Target attacking creature you control', (s, o, ctl) => o.controller === ctl && !!s.combat?.attackers.includes(o.id)), TT.upTo(T.where("Up to one target creature you don't control", (s, o, ctl) => isCreatureObj(s, o) && o.controller !== ctl))],
      resolve: (c) => { const a = firstObj(c, 0), b = firstObj(c, 1); if (a === undefined || b === undefined) return; biteDamage(c, a, { kind: 'object', id: b }); biteDamage(c, b, { kind: 'object', id: a }); },
    }],
  }),
  card('ltc-495', { flashback: '{4}{R}{R}{R}', spell: { resolve: (c) => { c.s.turnFlags[`triple:${c.controller}`] = true; } } }), // Isengard Unleashed
  card('ltc-499', { // Rally the Galadhrim
    spell: { targets: [T.creatureYouControl()], resolve: (c) => { const t = firstObj(c); if (t !== undefined) makeTokens(c.s, c.s.objects[t].def, c.controller); } },
    triggers: [{
      // Conspire is paid as you cast; here you choose right after casting (before anyone can respond to it).
      text: 'Conspire — you may tap two untapped creatures you control that share a color with it. When you do, copy it (you may choose a new target).',
      onCast: true, on: () => false,
      resolve: (c) => {
        if (c.event?.kind !== 'cast') return;
        const colors = c.event.colors;
        const opts = creaturesOf(c.s, c.controller).filter((id) => !obj(c.s, id).tapped && chars(c.s, obj(c.s, id)).colors.some((x) => colors.includes(x)));
        if (opts.length < 2) return;
        const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Conspire: you may tap two untapped green or blue creatures you control to copy Rally the Galadhrim', options: opts, min: 0, max: 2 });
        if (pick.length !== 2) return;
        for (const id of pick) obj(c.s, id).tapped = true;
        copySpell(c, c.event.stackId, c.controller);
      },
    }],
  }),
  card('ltc-502', { // Galadhrim Brigade
    kicker: { cost: '{1}{G}', multi: true, name: 'Squad' },
    onResolve: (s, id, item) => { if (item.extra?.kicked) makeTokens(s, s.objects[id].def, s.objects[id].controller, item.extra.kicked); },
    statics: [{ text: 'Other Elves you control get +1/+1.', layer: '7c', affects: (s, self, o) => o.id !== self.id && o.controller === self.controller && isCreatureObj(s, o) && chars(s, o).subtypes.includes('Elf'), apply: (c) => { c.power += 1; c.toughness += 1; } }],
  }),
  card('ltc-503', { spell: { resolve: (c) => { // Olórin's Searing Light
    const opp = opponent(c.controller);
    const theirs = creaturesOf(c.s, opp);
    if (!theirs.length) return;
    const top = Math.max(...theirs.map((id) => chars(c.s, obj(c.s, id)).power));
    const opts = theirs.filter((id) => chars(c.s, obj(c.s, id)).power === top);
    const [pick] = c.ask<ObjId[]>(opp, { kind: 'objects', prompt: 'Exile a creature with the greatest power among your creatures', options: opts, min: 1, max: 1 });
    moveObject(c.s, pick, 'exile');
    if (c.s.players[c.controller].graveyard.filter((id) => isInstantOrSorcery(c.s.objects[id])).length >= 2) dealDamage(c.s, srcSnap(c), { kind: 'player', id: opp }, top);
  } } }),
  card('ltc-504', { // Sorcerous Squall
    delve: true,
    spell: { targets: [T.opponent()], resolve: (c) => {
      const opp = opponent(c.controller);
      mill(c.s, opp, 9);
      const opts = c.s.players[opp].graveyard.filter((id) => isInstantOrSorcery(c.s.objects[id]));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: "You may cast an instant or sorcery from their graveyard without paying its mana cost (it's exiled afterwards)", options: opts, min: 0, max: Math.min(1, opts.length), reveal: opts });
      if (pick !== undefined) castWithoutPaying(c, pick, { exileAfter: true });
    } },
  }),
  card('ltc-505', { // Rammas Echor, Ancient Shield
    triggers: [
      atYour('beginCombat', 'At the beginning of combat on your turn, creatures you control with defender gain exalted until end of turn.', (c) => {
        const ids = controls(c.s, c.controller, (o) => isCreatureObj(c.s, o) && chars(c.s, o).keywords.has('defender')).map((o) => o.id);
        const me = c.s.objects[c.sourceId];
        if (me) me.memory = { ...(me.memory ?? {}), exalted: ids.join(','), exaltedTurn: c.s.turn };
      }),
      { text: 'Whenever you cast your second spell each turn, draw a card, then create a 0/3 Wall with defender.', on: (s, e, self) => e.kind === 'cast' && e.controller === self.controller && spellsCastThisTurn(s, self.controller) === 2, resolve: (c) => { draw(c.s, c.controller); makeTokens(c.s, 'token-wall', c.controller); } },
      { text: 'Exalted — whenever a creature you control attacks alone, it gets +1/+1 for each instance of exalted.', on: (s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.length === 1 && exaltedCount(s, self.id) > 0, resolve: (c) => { if (c.event?.kind !== 'attackersDeclared') return; const n = exaltedCount(c.s, c.sourceId); pump(c.s, c.event.attackers, n, n); } },
    ],
  }),
  card('ltc-506', { // Courageous Resolve
    // Protection from your opponents: can't be targeted (hexproof) or blocked by them, and damage from them is prevented.
    spell: { targets: [TT.upTo(T.creatureYouControl())], resolve: (c) => {
      const t = firstObj(c);
      if (t !== undefined) { grant(c.s, [t], ['hexproof', 'unblockable' as never]); const o = obj(c.s, t); o.memory = { ...(o.memory ?? {}), protTurn: c.s.turn }; }
      draw(c.s, c.controller);
      if (c.s.players[c.controller].life <= 5) { // Fateful hour
        c.s.turnFlags[`noLifeLoss:${c.controller}`] = true;
        c.s.turnFlags[`cantLose:${c.controller}`] = true;
      }
    } },
  }),
  card('ltc-508', { splice: '{2}{U}{R}', spell: { resolve: (c) => { // Fell Beast's Shriek
    const opp = opponent(c.controller);
    const opts = creaturesOf(c.s, opp);
    const [pick] = c.ask<ObjId[]>(opp, { kind: 'objects', prompt: 'Choose a creature you control (it is tapped and goaded)', options: opts, min: opts.length ? 1 : 0, max: Math.min(1, opts.length) });
    if (pick === undefined) return;
    const o = obj(c.s, pick);
    o.tapped = true;
    o.memory = { ...(o.memory ?? {}), goadUntil: c.s.turn + (c.s.active === c.controller ? 2 : 1) }; // until your next turn
  } } }),
  card('ltc-509', { triggers: [cascadeTrigger(), cascadeTrigger()], spell: { resolve: (c) => { // Call Forth the Tempest
    const total = c.s.turnLog.filter((e) => e.kind === 'cast' && e.controller === c.controller && e.stackId !== c.item?.id).reduce((n, e) => n + (e.kind === 'cast' ? chars(c.s, { ...(c.s.objects[e.card] ?? { def: e.def, zone: 'hand', counters: {} }) } as GameObject).manaValue : 0), 0);
    for (const id of creaturesOf(c.s, opponent(c.controller))) dealDamage(c.s, srcSnap(c), { kind: 'object', id }, total);
  } } }),
  card('ltc-510', { // Nazgûl Battle-Mace
    statics: [equipped(0, 0, (c) => { c.keywords.add('menace'); c.keywords.add('deathtouch'); })], activated: [equip('{3}')],
    triggers: [{ text: 'Annihilator 1 — whenever equipped creature attacks, defending player sacrifices a permanent.', on: (s, e, self) => e.kind === 'attacks' && s.objects[self.id]?.attachedTo === e.attacker, resolve: (c) => {
      const opp = opponent(c.controller);
      const opts = c.s.battlefield.filter((id) => c.s.objects[id].controller === opp);
      const [pick] = c.ask<ObjId[]>(opp, { kind: 'objects', prompt: 'Sacrifice a permanent', options: opts, min: opts.length ? 1 : 0, max: Math.min(1, opts.length) });
      if (pick !== undefined) sacrifice(c.s, pick);
    } }, {
      text: 'Equipped creature has "Whenever an opponent sacrifices a nontoken permanent, put that card onto the battlefield under your control unless that player pays 3 life."',
      on: (s, e, self) => e.kind === 'sacrifice' && e.controller !== self.controller && !e.obj.token && s.objects[self.id]?.attachedTo != null,
      resolve: (c) => {
        if (c.event?.kind !== 'sacrifice') return;
        const ev = c.event;
        const opp = ev.controller;
        const card = c.s.players[ev.obj.owner].graveyard.slice().reverse().find((id) => c.s.objects[id].def === ev.obj.def);
        if (card === undefined) return;
        if (c.s.players[opp].life >= 3 && c.ask<boolean>(opp, { kind: 'yesno', prompt: `Pay 3 life to keep ${getDef(ev.obj.def).name} from the Battle-Mace's wielder?` })) { loseLife(c.s, opp, 3); return; }
        moveObject(c.s, card, 'battlefield', { controller: c.controller });
      },
    }],
  }),
  card('ltc-511', { // Witch-king, Sky Scourge
    triggers: [
      { text: 'Whenever you attack with one or more Wraiths, exile the top X cards (their total power). You may play them this turn.', on: (s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.some((id) => chars(s, obj(s, id)).subtypes.includes('Wraith')), resolve: (c) => {
        if (c.event?.kind !== 'attackersDeclared') return;
        const x = c.event.attackers.filter((id) => exists(c.s, id, 'battlefield') && chars(c.s, obj(c.s, id)).subtypes.includes('Wraith')).reduce((n, id) => n + chars(c.s, obj(c.s, id)).power, 0);
        exileTopMayPlay(c, x, c.s.turn);
      } },
      dies('Undying (if it had no +1/+1 counters, return it with one).', (c) => {
        if (c.event?.kind !== 'zoneChange' || c.event.newId === null || (c.event.obj.counters['+1/+1'] ?? 0) > 0) return;
        const n = moveObject(c.s, c.event.newId, 'battlefield', { controller: c.event.obj.owner });
        counterOn(c.s, n);
      }),
    ],
  }),
  card('ltc-512', { triggers: [stormTrigger()], spell: { resolve: (c) => { // Mordor on the March
    for (let i = 0; i < 1; i++) {
      const opts = c.s.players[c.controller].graveyard.filter((id) => hasType(c.s.objects[id], 'Creature'));
      if (!opts.length) return;
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Exile a creature card from your graveyard to copy it', options: opts, min: 1, max: 1 });
      const def = c.s.objects[pick].def;
      moveObject(c.s, pick, 'exile');
      const [tok] = makeTokens(c.s, def, c.controller);
      if (tok === undefined) continue;
      grant(c.s, [tok], ['haste']);
      c.s.delayed.push({ at: 'end', controller: c.controller, sourceId: tok, source: srcSnap(c), special: { name: 'exileTokens', data: { ids: [tok] } } });
    }
  } } }),
  card('ltc-513', { // Fell Beast of Mordor
    triggers: [
      etb('Devour 1 (as it enters, you may sacrifice any number of creatures; it gets that many +1/+1 counters). Then drain X.', (c) => {
        const opts = creaturesOf(c.s, c.controller).filter((id) => id !== c.sourceId);
        const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Devour: sacrifice any number of creatures', options: opts, min: 0, max: opts.length });
        for (const id of pick) sacrifice(c.s, id);
        counterOn(c.s, c.sourceId, pick.length);
        drainCounters(c);
      }, { targets: [T.opponent()] }),
      attacks('Whenever this attacks, target opponent loses X life and you gain X life (X = its +1/+1 counters).', (c) => drainCounters(c), { targets: [T.opponent()] }),
    ],
  }),
  card('ltc-514', { // Minas Morgul, Dark Fortress
    entersTapped: true,
    activated: [mana('B'), { text: '{3}{B}, {T}: Put a shadow counter on target creature; it\'s a Wraith while it has one.', cost: { mana: '{3}{B}', tap: true }, targets: [T.creature()], resolve: (c) => counterOn(c.s, firstObj(c), 1, 'shadow') }],
  }),
  card('ltr-101', { saga: [ // Oath of the Grey Host
    { at: [1], text: 'You and target opponent each create a Food.', targets: [T.opponent()], resolve: (c) => { food(c.s, c.controller); food(c.s, opponent(c.controller)); } },
    { at: [2], text: 'Each opponent loses 3 life. Create a Treasure.', resolve: (c) => { loseLife(c.s, opponent(c.controller), 3); treasure(c.s, c.controller); } },
    { at: [3], text: 'Create three tapped 1/1 white Spirits with flying.', resolve: (c) => void makeTokens(c.s, 'token-spirit', c.controller, 3, { tapped: true }) },
  ] }),
  card('ltr-104', { spell: { targets: [T.creature()], resolve: (c) => { // Orcish Medicine
    const t = firstObj(c)!;
    const i = c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose', options: ['Lifelink', 'Indestructible'] });
    grant(c.s, [t], [i === 0 ? 'lifelink' : 'indestructible']);
    amass(c, 'Orc', 1);
  } } }),
  card('ltr-118', { spell: { modes: [ // Cast into the Fire
    { text: '1 damage to each of up to two target creatures.', targets: [{ ...T.creature('Up to two target creatures'), min: 0, max: 2 }], resolve: (c) => { for (const t of allTargets(c)) dealDamage(c.s, srcSnap(c), t, 1); } },
    { text: 'Exile target artifact.', targets: [T.where('Target artifact', (s, o) => isArtifactObj(s, o))], resolve: (c) => { const t = firstObj(c); if (t !== undefined) moveObject(c.s, t, 'exile'); } },
  ] } }),
  card('ltr-12', { spell: { targets: [T.creature()], resolve: (c) => { const t = firstObj(c)!; pump(c.s, [t], 1, 3); grant(c.s, [t], ['flying']); obj(c.s, t).tapped = false; } } }), // Escape from Orthanc
  card('ltr-121', { triggers: [attacks('Whenever Éomer attacks, if you control a creature with the greatest power, create a 1/1 Human Soldier.', (c) => void makeTokens(c.s, 'token-human-soldier', c.controller), { on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && controls(s, self.controller, (o) => isCreatureObj(s, o) && chars(s, o).power === greatestPower(s)).length > 0 })] }), // Éomer
  card('ltr-123', { triggers: [{ text: 'Whenever Erkenbrand or another Human you control enters, creatures you control get +1/+0 until end of turn.', on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller && (e.newId === self.id || human(s, s.objects[e.newId])), resolve: (c) => pump(c.s, creaturesOf(c.s, c.controller), 1, 0) }] }), // Erkenbrand
  card('ltr-130', { statics: [{ text: 'Equipped creature gets +3/+0 and has menace if it\'s legendary.', layer: '7c', affects: (_s, self, o) => self.attachedTo === o.id, apply: (c, s, self, o) => { c.power += 3 + (self.counters.hone ?? 0); if (legendary(s, o)) c.keywords.add('menace'); } }], activated: [equip('{2}')] }), // Gimli's Axe
  card('ltr-131', { spell: { targets: [T.creature()], resolve: (c) => { const t = firstObj(c)!; pump(c.s, [t], 3, 2); if (legendary(c.s, obj(c.s, t))) grant(c.s, [t], ['trample']); } } }), // Gimli's Fury
  card('ltr-135', { triggers: [atYour('beginCombat', 'At the beginning of combat on your turn, another target creature you control gets +1/+0 until end of turn.', (c) => pump(c.s, [firstObj(c)!], 1, 0), { targets: [T.where('Another target creature you control', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src)] })] }), // Haradrim Spearmaster
  card('ltr-145', { statics: [ // Rising of the Day
    { text: 'Creatures you control have haste.', layer: 6, affects: (s, self, o) => o.controller === self.controller && isCreatureObj(s, o), apply: (c) => c.keywords.add('haste') },
    { text: 'Legendary creatures you control get +1/+0.', layer: '7c', affects: (s, self, o) => o.controller === self.controller && isCreatureObj(s, o) && legendary(s, o), apply: (c) => { c.power += 1; } },
  ] }),
  card('ltr-152', { triggers: [{ text: 'Whenever this or another creature you control with power 4 or greater dies, amass Orcs 2.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.controller === self.controller && e.obj.types.includes('Creature') && e.obj.power >= 4, resolve: (c) => void amass(c, 'Orc', 2) }] }), // Warbeast of Gorgoroth
  card('ltr-167', { // Galadhrim Bow
    statics: [equipped(1, 2, (c) => c.keywords.add('reach'))], activated: [equip('{2}')],
    triggers: [etb('When this enters, attach it to target creature you control. Untap that creature.', (c) => { const t = firstObj(c); if (t === undefined) return; attach(c.s, c.sourceId, t); obj(c.s, t).tapped = false; }, { targets: [T.creatureYouControl()] })],
  }),
  card('ltr-183', { triggers: [{ text: 'Whenever Quickbeam or another Treefolk you control enters, up to two target creatures each get +2/+2 and gain trample until end of turn.', on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller && (e.newId === self.id || chars(s, s.objects[e.newId]).subtypes.includes('Treefolk')), targets: [{ ...T.creature('Up to two target creatures'), min: 0, max: 2 }], resolve: (c) => { const ids = allTargets(c).filter((t) => t.kind === 'object').map((t) => t.id); pump(c.s, ids, 2, 2); grant(c.s, ids, ['trample']); } }] }), // Quickbeam
  card('ltr-185', { spell: { targets: [TT.cardInGraveyard('Target permanent card in your graveyard', (_s, o, ctl) => o.owner === ctl && getDef(o.def).types.some((t) => t !== 'Instant' && t !== 'Sorcery'))], resolve: (c) => { const t = firstObj(c); if (t !== undefined) moveObject(c.s, t, 'hand'); food(c.s, c.controller); } } }), // Revive the Shire
  card('ltr-188', { spell: { targets: [T.where('Target artifact, enchantment, or creature with flying', (s, o) => isArtifactObj(s, o) || hasType(o, 'Enchantment') || (isCreatureObj(s, o) && chars(s, o).keywords.has('flying')))], resolve: (c) => { destroy(c.s, firstObj(c)!); scry(c, 1); } } }), // Shower of Arrows
  card('ltr-189', { spell: { targets: [T.creatureYouControl(), T.where("Target creature you don't control", (s, o, ctl) => isCreatureObj(s, o) && o.controller !== ctl)], resolve: (c) => { const b = firstObj(c, 1); biteDamage(c, firstObj(c, 0), b !== undefined ? { kind: 'object', id: b } : undefined); food(c.s, c.controller); } } }), // Stew the Coneys
  card('ltr-190', { activated: [manaAny(), { text: '{6}{G}, {T}: Another target creature gets +3/+3 and gains trample until end of turn.', cost: { mana: '{6}{G}', tap: true }, targets: [T.where('Another target creature', (s, o, _ctl, src) => isCreatureObj(s, o) && o.id !== src)], resolve: (c) => { const t = firstObj(c)!; pump(c.s, [t], 3, 3); grant(c.s, [t], ['trample']); } }] }), // Wose Pathfinder
  card('ltr-2', { spell: { resolve: (c) => { // The Battle of Bywater
    for (const id of c.s.battlefield.filter((x) => isCreatureObj(c.s, c.s.objects[x]) && chars(c.s, c.s.objects[x]).power >= 3)) destroy(c.s, id);
    makeTokens(c.s, 'token-food', c.controller, creaturesOf(c.s, c.controller).length);
  } } }),
  card('ltr-204', { spell: { // Friendly Rivalry
    targets: [T.creatureYouControl(), TT.upTo(T.where('Up to one other target legendary creature you control', (s, o, ctl) => o.controller === ctl && isCreatureObj(s, o) && legendary(s, o))), T.where("Target creature you don't control", (s, o, ctl) => isCreatureObj(s, o) && o.controller !== ctl)],
    resolve: (c) => { const v = firstObj(c, 2); if (v === undefined) return; const to = { kind: 'object' as const, id: v }; biteDamage(c, firstObj(c, 0), to); const b = firstObj(c, 1); if (b !== undefined && b !== firstObj(c, 0)) biteDamage(c, b, to); },
  } }),
  card('ltr-212', { // Legolas, Counter of Kills
    triggers: [
      { text: 'Whenever you scry, if Legolas is tapped, you may untap it. Do this only once each turn.', optional: 'Untap Legolas?', oncePerTurn: true,
        on: (s, e, self) => e.kind === 'scry' && !e.surveil && e.player === self.controller && !!s.objects[self.id]?.tapped,
        resolve: (c) => { const o = c.s.objects[c.sourceId]; if (o) o.tapped = false; } },
{ text: 'Whenever a creature an opponent controls dies, put a +1/+1 counter on Legolas.', on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.controller !== self.controller && getDef(e.obj.def).types.includes('Creature'), resolve: (c) => counterOn(c.s, c.sourceId) }],
  }),
  card('ltr-214', { counterBonus: (s, self, t, counter) => (counter === '+1/+1' && t.controller === self.controller && chars(s, t).subtypes.some((x) => ['Army', 'Goblin', 'Orc'].includes(x)) ? 1 : 0) }), // Mauhúr
  card('ltr-216', { triggers: [etb('When The Mouth of Sauron enters, target player mills three cards. Then amass Orcs X (instants and sorceries in that graveyard).', (c) => { // The Mouth of Sauron
    const p = firstPlayer(c);
    if (p === undefined) return;
    mill(c.s, p, 3);
    const x = c.s.players[p].graveyard.filter((id) => isInstantOrSorcery(c.s.objects[id])).length;
    if (x) amass(c, 'Orc', x);
  }, { targets: [T.player()] })] }),
  card('ltr-227', { // Shadowfax, Lord of Horses
    statics: [{ text: 'Horses you control have haste.', layer: 6, affects: (s, self, o) => o.controller === self.controller && chars(s, o).subtypes.includes('Horse'), apply: (c) => c.keywords.add('haste') }],
    triggers: [attacks('Whenever Shadowfax attacks, you may put a creature card with lesser power from your hand onto the battlefield tapped and attacking.', (c) => {
      const me = c.s.objects[c.sourceId];
      if (!me) return;
      const p = chars(c.s, me).power;
      const opts = c.s.players[c.controller].hand.filter((id) => hasType(c.s.objects[id], 'Creature') && (getDef(c.s.objects[id].def).power ?? 0) < p);
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a creature card with lesser power onto the battlefield tapped and attacking', options: opts, min: 0, max: Math.min(1, opts.length) });
      if (pick === undefined) return;
      const n = moveObject(c.s, pick, 'battlefield', { controller: c.controller, tapped: true });
      if (n !== null) c.s.combat?.attackers.push(n);
    })],
  }),
  card('ltr-230', { // Shelob, Child of Ungoliant
    triggers: [{
      text: "Whenever another creature dealt damage this turn by a Spider you controlled dies, create a token that's a copy of that creature, except it's a Food artifact with \"{2}, {T}, Sacrifice this token: You gain 3 life,\" and it loses all other card types.",
      on: (s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id && getDef(e.obj.def).types.includes('Creature')
        && Number(e.obj.memory?.spiderTurn) === s.turn && Number(e.obj.memory?.spiderBy) === self.controller,
      resolve: (c) => {
        if (c.event?.kind !== 'zoneChange') return;
        for (const id of makeTokens(c.s, c.event.obj.def, c.controller)) c.s.objects[id].memory = { ...(c.s.objects[id].memory ?? {}), food: 1, foodCopy: 1 };
      },
    }],
    statics: [
      { text: 'Ward {2}', layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.ward = Math.max(c.ward, 2); } },
      { text: 'Other Spiders you control have deathtouch and ward {2}.', layer: 6, affects: (s, self, o) => o.id !== self.id && o.controller === self.controller && chars(s, o).subtypes.includes('Spider'), apply: (c) => { c.keywords.add('deathtouch'); c.ward = Math.max(c.ward, 2); } },
    ],
  }),
  card('ltr-232', { triggers: [landfall('Landfall — target creature gets +1/+1 until end of turn; then if its power is 4 or greater, it gains first strike.', (c) => { const t = firstObj(c); if (t === undefined) return; pump(c.s, [t], 1, 1); if (chars(c.s, obj(c.s, t)).power >= 4) grant(c.s, [t], ['first strike']); }, { targets: [T.creature()] })] }), // Strider
  card('ltr-233', { triggers: [{ text: 'Whenever Théoden or another Human you control enters, target creature gains double strike until end of turn.', on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller && (e.newId === self.id || human(s, s.objects[e.newId])), targets: [T.creature()], resolve: (c) => grant(c.s, [firstObj(c)!], ['double strike']) }] }), // Théoden
  card('ltr-235', { triggers: [{ text: 'Whenever another creature you control dies, put a +1/+1 counter on Uglúk (two if it was a Goblin or Orc).', on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id && e.obj.controller === self.controller && getDef(e.obj.def).types.includes('Creature'), resolve: (c) => { if (c.event?.kind !== 'zoneChange') return; counterOn(c.s, c.sourceId, c.event.obj.subtypes.some((t) => t === 'Goblin' || t === 'Orc') ? 2 : 1); } }] }), // Uglúk
  card('ltr-237', { // Barrow-Blade
    statics: [equipped(1, 1)], activated: [equip('{1}')],
    triggers: [{
      text: 'Whenever equipped creature blocks or becomes blocked by a creature, that creature loses all abilities until end of turn.',
      on: (s, e, self) => { const h = s.objects[self.id]?.attachedTo; return e.kind === 'blocked' && h != null && (e.attacker === h || e.blockers.includes(h)); },
      resolve: (c) => {
        if (c.event?.kind !== 'blocked') return;
        const h = c.s.objects[c.sourceId]?.attachedTo;
        const others = c.event.attacker === h ? c.event.blockers : [c.event.attacker];
        for (const id of others) { const o = c.s.objects[id]; if (o?.zone === 'battlefield') o.memory = { ...(o.memory ?? {}), noAbilitiesTurn: c.s.turn }; }
      },
    }],
  }),
  card('ltr-238', { // Ent-Draught Basin
    activated: [{ text: '{X}, {T}: Put a +1/+1 counter on target creature with power X. Activate only as a sorcery.', sorcery: true, cost: { tap: true },
      costFor: (s, targets) => { const t = targets[0]?.[0]; return `{${t?.kind === 'object' && s.objects[t.id] ? Math.max(0, chars(s, s.objects[t.id]).power) : 0}}`; },
      targets: [T.creature()], resolve: (c) => {
      const t = firstObj(c);
      if (t === undefined) return;
      counterOn(c.s, t);
    } }],
  }),
  card('ltr-240', { // Horn of Gondor
    triggers: [etb('When Horn of Gondor enters, create a 1/1 Human Soldier.', (c) => void makeTokens(c.s, 'token-human-soldier', c.controller))],
    activated: [{ text: '{3}, {T}: Create X 1/1 Human Soldiers, where X is the number of Humans you control.', cost: { mana: '{3}', tap: true }, resolve: (c) => void makeTokens(c.s, 'token-human-soldier', c.controller, controls(c.s, c.controller, (o) => human(c.s, o)).length) }],
  }),
  card('ltr-27', { // Rosie Cotton of South Lane
    triggers: [
      etb('When Rosie Cotton enters, create a Food.', (c) => void food(c.s, c.controller)),
      { text: 'Whenever you create a token, put a +1/+1 counter on target creature you control other than Rosie Cotton.', on: (s, e, self) => e.kind === 'zoneChange' && e.from === null && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId]?.token && s.objects[e.newId].controller === self.controller, targets: [T.where('Target creature you control other than Rosie Cotton', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src)], resolve: (c) => counterOn(c.s, firstObj(c)) },
    ],
  }),
  card('ltr-3', { // Bill the Pony
    triggers: [etb('When Bill the Pony enters, create two Food tokens.', (c) => void makeTokens(c.s, 'token-food', c.controller, 2))],
    activated: [{ text: 'Sacrifice a Food: Until end of turn, target creature you control assigns combat damage equal to its toughness rather than its power.',
      cost: { sacrifice: { count: 1, prompt: 'Sacrifice a Food', filter: (s, o) => chars(s, o).subtypes.includes('Food') } }, targets: [T.creatureYouControl()],
      resolve: (c) => { const t = firstObj(c); if (t !== undefined) { const o = obj(c.s, t); o.memory = { ...(o.memory ?? {}), damageByToughness: c.s.turn }; } } }],
  }),
  card('ltr-30', { triggers: [ // Shire Shirriff
    etb('When this enters, you may sacrifice a token. When you do, exile target creature an opponent controls until this leaves.', (c) => {
      const toks = c.s.battlefield.filter((id) => c.s.objects[id].token && c.s.objects[id].controller === c.controller);
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may sacrifice a token', options: toks, min: 0, max: Math.min(1, toks.length) });
      if (pick === undefined) return;
      sacrifice(c.s, pick);
      const opts = creaturesOf(c.s, opponent(c.controller));
      const [v] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Exile a creature an opponent controls until Shire Shirriff leaves', options: opts, min: opts.length ? 1 : 0, max: Math.min(1, opts.length) });
      if (v === undefined) return;
      const owner = obj(c.s, v).owner;
      const n = moveObject(c.s, v, 'exile');
      const src = c.s.objects[c.sourceId];
      if (n !== null && src) src.memory = { ...(src.memory ?? {}), held: `${n}:${owner},` };
    }),
    { text: 'When this leaves the battlefield, the exiled card returns.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id === self.id, resolve: (c) => {
      const held = String((c.source as { memory?: Record<string, string | number> }).memory?.held ?? '');
      for (const part of held.split(',').filter(Boolean)) { const [id, owner] = part.split(':').map(Number); if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'battlefield', { controller: owner as 0 | 1 }); }
    } },
  ] }),
  card('ltr-42', { // Bill Ferny, Bree Swindler
    triggers: [{ text: 'Whenever Bill Ferny becomes blocked, choose one — create a Treasure; or target opponent gains control of target Horse you control, and if they do, remove Bill Ferny from combat and create three Treasures.', on: (_s, e, self) => e.kind === 'blocked' && e.attacker === self.id, resolve: (c) => {
      const horses = controls(c.s, c.controller, (o) => chars(c.s, o).subtypes.includes('Horse')).map((o) => o.id);
      const mode = horses.length ? c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose one', options: ['Create a Treasure', 'Give an opponent control of a Horse you control; remove Bill Ferny from combat and create three Treasures'] }) : 0;
      if (mode === 0) { treasure(c.s, c.controller); return; }
      const [h] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose a Horse you control', options: horses, min: 1, max: 1 });
      const ho = c.s.objects[h];
      if (!ho) return;
      ho.controller = opponent(c.controller);
      ho.controlSince = c.s.turn;
      if (c.s.combat) { c.s.combat.attackers = c.s.combat.attackers.filter((x) => x !== c.sourceId && x !== h); c.s.combat.blocks = c.s.combat.blocks.filter((b) => b.attacker !== c.sourceId && b.blocker !== h); }
      for (let i = 0; i < 3; i++) treasure(c.s, c.controller);
    } }],
  }),
  card('ltr-44', { spell: { resolve: (c) => { c.s.turnFlags[`flashAll:${c.controller}`] = true; draw(c.s, c.controller); } } }), // Borne Upon a Wind
  card('ltr-47', { spell: { targets: [T.creature()], resolve: (c) => { pump(c.s, [firstObj(c)!], -3, 0); amass(c, 'Orc', 1); } } }), // Deceive the Messenger
];

function counterUnless(c: Ctx, n: number): void {
  const id = firstObj(c);
  const it = id !== undefined ? c.s.stack.find((x) => x.kind === 'spell' && x.obj === id) : undefined;
  if (!it) return;
  const pays = c.ask<boolean>(it.controller, { kind: 'yesno', prompt: `Pay {${n}} so your spell isn't countered? (have the mana floating)` });
  if (pays) {
    const pool = c.s.players[it.controller].manaPool;
    const total = Object.values(pool).reduce((a, b) => a + b, 0);
    if (total >= n) { let left = n; for (const k of ['C', 'W', 'U', 'B', 'R', 'G'] as const) { const m = Math.min(left, pool[k]); pool[k] -= m; left -= m; } return; }
  }
  counterTargetSpell(c);
}

function drainCounters(c: Ctx): void {
  const me = c.s.objects[c.sourceId];
  const x = me?.counters['+1/+1'] ?? 0;
  if (!x) return;
  loseLife(c.s, opponent(c.controller), x);
  gainLife(c.s, c.controller, x);
}

/**
 * Cascade: when you cast it, exile cards from the top of your library until a nonland card with lower mana
 * value; you may cast that card without paying its mana cost. The rest go on the bottom in a random order.
 */
export function cascadeTrigger(): NonNullable<CardDef['triggers']>[number] {
  return {
    text: 'Cascade — exile from the top until a nonland card that costs less; you may cast it free. The rest go to the bottom in a random order.', onCast: true, on: () => false,
    resolve: (c) => {
      if (c.event?.kind !== 'cast') return;
      const mv = mvOf(c.event.def);
      const lib = c.s.players[c.controller].library;
      const exiled: ObjId[] = [];
      let hit: ObjId | undefined;
      while (lib.length) {
        const n = moveObject(c.s, lib[0], 'exile');
        if (n === null) break;
        exiled.push(n);
        const d = getDef(c.s.objects[n].def);
        if (!d.types.includes('Land') && mvOf(d.key) < mv) { hit = n; break; }
      }
      if (hit !== undefined) {
        const name = getDef(c.s.objects[hit].def).name;
        const cast = c.ask<boolean>(c.controller, { kind: 'yesno', prompt: `Cascade: cast ${name} without paying its mana cost?` });
        if (cast && castWithoutPaying(c, hit)) exiled.splice(exiled.indexOf(hit), 1);
      }
      const rest = exiled.filter((id) => exists(c.s, id, 'exile'));
      for (const id of rest) moveObject(c.s, id, 'library', { position: 'bottom' });
      shuffleBottom(c.s, c.controller, rest.length);
    },
  };
}

/** Put the bottom n cards of p's library in a random order. */
function shuffleBottom(s: Parameters<typeof chars>[0], p: 0 | 1, n: number): void {
  if (n < 2) return;
  const lib = s.players[p].library;
  const tail = lib.splice(lib.length - n, n);
  shuffle(s, tail);
  lib.push(...tail);
}

/** Storm: when you cast it, copy it once for each spell cast before it this turn. */
export function stormTrigger(): NonNullable<CardDef['triggers']>[number] {
  return {
    text: 'Storm — copy it for each spell cast before it this turn.', onCast: true, on: () => false,
    resolve: (c) => {
      if (c.event?.kind !== 'cast') return;
      const id = c.event.stackId;
      const n = c.s.turnLog.filter((e) => e.kind === 'cast' && e.stackId < id).length;
      for (let i = 0; i < n; i++) copySpell(c, id, c.controller);
    },
  };
}

/** Instances of exalted from Rammas Echor this turn: the defenders it gave exalted that are still yours. */
function exaltedCount(s: Parameters<typeof chars>[0], rammas: ObjId): number {
  const me = s.objects[rammas];
  if (!me || Number(me.memory?.exaltedTurn) !== s.turn) return 0;
  const ids = String(me.memory?.exalted ?? '').split(',').filter(Boolean).map(Number);
  return ids.filter((id) => s.objects[id]?.zone === 'battlefield' && s.objects[id].controller === me.controller).length;
}

register(...CUBE3);

void [anotherEnters, drawDiscard, equip, lookAndTake, youCast];
