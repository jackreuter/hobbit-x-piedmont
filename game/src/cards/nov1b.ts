// Cards from the draft of 2026-11-01 (part 2).
import type { CardDef, TriggerDef } from '../engine/def';
import {
  addCounters, amass, attach, creaturesOf, dealDamage, destroy, discard, draw, firstObj, firstPlayer, gainLife, grant,
  loseLife, makeTokens, pump, sacrifice, scry, searchLibrary, surveil, T,
} from '../engine/effects';
import { castWithoutPaying, copySpell, payMana } from '../engine/engine';
import { stormTrigger } from './cube3';
import { parseCost } from '../engine/mana';
import { getDef, register } from '../engine/registry';
import { shuffle } from '../engine/rng';
import { chars, exists, log, moveObject, obj, opponent } from '../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../engine/types';
import {
  allTargets, anotherEnters, atYour, attacks, bounce, card, castThisTurn, connive, controls, counterTargetSpell, dies,
  equip, equipped, etb, fight, food, hasSubtype, investigate, isArtifactObj, isCreatureObj, landfall, leaves, mana, manaAny,
  secondDraw, srcSnap, treasure, TT, youCast,
} from './lib';

const counterOn = (s: GameState, id: ObjId | undefined, n = 1, kind = '+1/+1') => { if (id !== undefined && exists(s, id, 'battlefield')) addCounters(s, id, kind, n); };
const isBasicLand = (o: GameObject) => (getDef(o.def).supertypes ?? []).includes('Basic') && getDef(o.def).types.includes('Land');
const isInstantOrSorcery = (o: GameObject) => getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery');
const manaValueOf = (s: GameState, id: ObjId) => chars(s, obj(s, id)).manaValue;
const tappedLand = (entersTapped = true) => ({ entersTapped });
function fetchToBattlefield(c: Parameters<typeof searchLibrary>[0], prompt: string, pred: (o: GameObject) => boolean, tapped: boolean): void {
  const id = searchLibrary(c, c.controller, prompt, pred);
  if (id === undefined) return;
  const n = moveObject(c.s, id, 'battlefield', { controller: c.controller });
  if (n !== null && tapped) c.s.objects[n].tapped = true;
}
/** A creature you control dealing combat damage to a player. */
const yourCreatureHitsPlayer = (pred: (s: GameState, o: GameObject) => boolean = () => true) => (s: GameState, e: Parameters<TriggerDef['on']>[1], self: { controller: PlayerId }) =>
  e.kind === 'damage' && e.combat && e.target.kind === 'player' && !!s.objects[e.source.id] && s.objects[e.source.id].controller === self.controller && pred(s, s.objects[e.source.id]);
/** Web-slinging: cast for this cost and return a tapped creature you control to its owner's hand. */
const webSlinging = (cost: string) => [{
  name: 'web-slinging', cost, condition: () => true,
  returnPermanent: { count: 1, prompt: 'Return a tapped creature you control to its owner\'s hand', filter: (s: GameState, o: GameObject) => o.tapped && isCreatureObj(s, o) },
}];
/** "Spells you cast this turn" before the spell on the stack with this id (for storm). */
const spellsCastBefore = (s: GameState, stackId: number) => s.turnLog.filter((e) => e.kind === 'cast' && e.stackId < stackId).length;
/** Did a creature die this turn? */
const creatureDiedThisTurn = (s: GameState) => s.turnLog.some((e) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && getDef(e.obj.def).types.includes('Creature'));
const enteredThisTurnUnder = (s: GameState, p: PlayerId) => s.turnLog.filter((e) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && s.objects[e.newId]?.controller === p && getDef(e.obj.def).types.includes('Creature')).length;

export const NOV1_B: CardDef[] = [
  card('hob-70', { // Gollum, Riddle Master
    triggers: [
      etb('As Gollum enters, choose odd or even.', (c) => {
        const i = c.ask<number>(c.controller, { kind: 'option', prompt: 'Gollum: choose odd or even (zero is even)', options: ['Odd', 'Even'] });
        const o = c.s.objects[c.sourceId];
        if (o) o.memory = { ...(o.memory ?? {}), parity: i };
      }),
      {
        text: 'Whenever an opponent casts a spell with mana value of the chosen quality, choose one that hasn\'t been chosen.',
        on: (s, e, self) => {
          const o = s.objects[self.id];
          if (e.kind !== 'cast' || e.controller === self.controller || o?.memory?.parity === undefined) return false;
          const mv = chars(s, obj(s, e.card)).manaValue;
          return (mv % 2 === 1 ? 0 : 1) === o.memory.parity;
        },
        resolve: (c) => {
          const o = c.s.objects[c.sourceId];
          if (!o) return;
          const used = String(o.memory?.used ?? '');
          const all = ['Put a +1/+1 counter on Gollum.', 'Each opponent loses 2 life and you gain 2 life.', 'Draw a card.'];
          const open = all.map((t, i) => ({ t, i })).filter((x) => !used.includes(String(x.i)));
          if (!open.length) return;
          const k = open[c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose one that hasn\'t been chosen', options: open.map((x) => x.t) })].i;
          o.memory = { ...(o.memory ?? {}), used: used + k };
          if (k === 0) counterOn(c.s, o.id);
          else if (k === 1) { loseLife(c.s, opponent(c.controller), 2); gainLife(c.s, c.controller, 2); }
          else draw(c.s, c.controller);
        },
      },
    ],
  }),
  card('hob-71', { // Gollum, Silent Slinker // Meager Meal
    adventure: {
      spell: {
        targets: [TT.upTo(T.creature()), T.player()],
        resolve: (c) => { counterOn(c.s, firstObj(c, 0)); const p = firstPlayer(c, 1); if (p !== undefined) gainLife(c.s, p, 2); },
      },
    },
  }),
  card('hob-72', { // Gollum the Abandoned
    statics: [{ text: "Gollum can't block.", layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.cantBlock = true; } }],
    triggers: [etb("When Gollum enters, exile up to one target card from an opponent's graveyard. Each opponent loses 2 life.", (c) => {
      const id = firstObj(c);
      if (id !== undefined) moveObject(c.s, id, 'exile');
      loseLife(c.s, opponent(c.controller), 2);
    }, { targets: [TT.cardInGraveyard("Up to one target card in an opponent's graveyard", (s, o, ctl) => o.owner !== ctl, { min: 0, max: 1 })] })],
    activated: [{
      text: '{2}, Sacrifice an artifact or creature: Return this card from your graveyard to your hand.', zone: 'graveyard', sorcery: true,
      cost: { mana: '{2}', sacrifice: { count: 1, prompt: 'Sacrifice an artifact or creature', filter: (s, o) => isArtifactObj(s, o) || isCreatureObj(s, o) } },
      resolve: (c) => { if (exists(c.s, c.sourceId, 'graveyard')) moveObject(c.s, c.sourceId, 'hand'); },
    }],
  }),
  card('hob-77', { // The Master of Lake-town
    triggers: [
      { text: 'Whenever a player loses life, that player mills that many cards.', on: (_s, e) => e.kind === 'lifeLoss', resolve: (c) => { if (c.event?.kind === 'lifeLoss') millN(c.s, c.event.player, c.event.amount); } },
      dies('When The Master of Lake-town dies, draw a card for each graveyard with seven or more cards in it.', (c) => draw(c.s, c.controller, c.s.players.filter((p) => p.graveyard.length >= 7).length)),
    ],
  }),
  card('hob-78', { // Nighthowl Pursuer
    triggers: [attacks('Ferocious — Whenever this attacks while you control a creature with power 4 or greater, it gets +2/+2 until end of turn.', (c) => {
      if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 2, 2);
    }, { on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && controls(s, self.controller, (o) => isCreatureObj(s, o) && chars(s, o).power >= 4).length > 0 })],
  }),
  card('hob-8', { // Dáin, Lord of the Iron Hills
    storied: true,
    partial: "With an enduring story, creatures can't attack you unless their controller pays {1} each: the attacker should pay it by hand (or undo the attack).",
  }),
  card('hob-84', { // Stir Up Trouble
    additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice an artifact or creature', filter: (s, o) => isArtifactObj(s, o) || isCreatureObj(s, o) } },
    altCosts: [{ name: 'paying {4} instead of sacrificing', cost: '{4}{B}', condition: () => true, skipAdditional: true }],
    spell: { targets: [T.creature()], resolve: (c) => destroy(c.s, firstObj(c)!) },
  }),
  card('hob-89', { // Bothersome Noisemaker
    triggers: [{ text: 'Whenever you cast a noncreature spell, amass Goblins 1.', on: youCast((_s, e) => !e.types.includes('Creature')), resolve: (c) => void amass(c, 'Goblin', 1) }],
  }),
  card('hob-91', { // Dáin Ironfoot
    triggers: [
      etb('When Dáin enters, create an Axe Equipment token and attach it to target creature you control.', (c) => {
        const [axe] = makeTokens(c.s, 'token-axe', c.controller);
        const t = firstObj(c);
        if (t !== undefined && axe !== undefined) attach(c.s, axe, t);
      }, { targets: [T.creatureYouControl()] }),
      attacks('Whenever Dáin attacks, each equipped attacking creature gains double strike until end of turn.', (c) => {
        const atk = c.s.combat?.attackers ?? [];
        grant(c.s, atk.filter((id) => c.s.battlefield.some((x) => c.s.objects[x].attachedTo === id && hasSubtype(c.s.objects[x], 'Equipment'))), ['double strike']);
      }),
    ],
  }),
  card('hob-95', { equipDiscount: 2 }), // Dwarven Mauler
  card('hob-99', { // Glóin the Mighty // Easy Pickings
    adventure: {
      spell: { resolve: (c) => { for (const id of creaturesOf(c.s, opponent(c.controller))) dealDamage(c.s, srcSnap(c), { kind: 'object', id }, 1); } },
    },
  }),
  card('hoc-190', { // Shadow of the Enemy
    partial: 'Mana of any type can be spent on the exiled cards: tap for the colors you need (or use a manual fix).',
    spell: {
      targets: [T.player()],
      resolve: (c) => {
        const p = firstPlayer(c);
        if (p === undefined) return;
        for (const id of [...c.s.players[p].graveyard]) {
          if (!getDef(c.s.objects[id].def).types.includes('Creature')) continue;
          const n = moveObject(c.s, id, 'exile');
          if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: 1e9 });
        }
      },
    },
  }),
  card('iko-102', { // Unexpected Fangs
    spell: { targets: [T.creature()], resolve: (c) => { const id = firstObj(c)!; counterOn(c.s, id); counterOn(c.s, id, 1, 'lifelink'); } },
  }),
  card('iko-121', { // Frillscare Mentor
    triggers: [etb('When this enters, put a menace counter on target non-Human creature you control.', (c) => counterOn(c.s, firstObj(c), 1, 'menace'), {
      targets: [T.where('Target non-Human creature you control', (s, o, ctl) => o.controller === ctl && isCreatureObj(s, o) && !chars(s, o).subtypes.includes('Human'))],
    })],
    activated: [{ text: '{2}{R}, {T}: Put a +1/+1 counter on each creature you control with menace.', cost: { mana: '{2}{R}', tap: true }, resolve: (c) => { for (const id of creaturesOf(c.s, c.controller)) if (chars(c.s, obj(c.s, id)).keywords.has('menace')) counterOn(c.s, id); } }],
  }),
  card('iko-160', { // Humble Naturalist
    partial: 'Its mana should only be spent on creature spells (not enforced).',
    activated: [manaAny('{T}: Add one mana of any color. Spend this mana only to cast a creature spell.')],
  }),
  card('iko-56', { // Keep Safe
    spell: {
      targets: [TT.spell('Target spell that targets a permanent you control', (s, o, ctl) => {
        const it = s.stack.find((x) => x.obj === o.id && x.kind === 'spell');
        return !!it && it.targets.flat().some((t) => t.kind === 'object' && s.objects[t.id]?.zone === 'battlefield' && s.objects[t.id].controller === ctl);
      })],
      resolve: (c) => { counterTargetSpell(c); draw(c.s, c.controller); },
    },
  }),
  card('inr-45', { triggers: [etb('When this enters, investigate.', (c) => void investigate(c.s, c.controller))] }), // Thraben Inspector
  card('jmp-100', { // Divine Arrow
    spell: {
      targets: [T.where('Target attacking or blocking creature', (s, o) => isCreatureObj(s, o) && !!s.combat && (s.combat.attackers.includes(o.id) || s.combat.blocks.some((b) => b.blocker === o.id)))],
      resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 4),
    },
  }),
  card('ltc-491', { // Andúril, Narsil Reforged
    activated: [equip('{3}')],
    triggers: [{
      text: "Ascend. Whenever equipped creature attacks, put a +1/+1 counter on each creature you control (two with the city's blessing).",
      on: (s, e, self) => e.kind === 'attacks' && s.objects[self.id]?.attachedTo === e.attacker,
      resolve: (c) => {
        const pl = c.s.players[c.controller] as typeof c.s.players[number] & { citysBlessing?: boolean };
        if (c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller).length >= 10) pl.citysBlessing = true;
        for (const id of creaturesOf(c.s, c.controller)) counterOn(c.s, id, pl.citysBlessing ? 2 : 1);
      },
    }],
  }),
  card('ltc-492', { // Aragorn, Hornburg Hero
    statics: [{ text: 'Attacking creatures you control have first strike and renown 1.', layer: 6, affects: (s, self, o) => o.controller === self.controller && !!s.combat?.attackers.includes(o.id), apply: (c) => c.keywords.add('first strike') }],
    triggers: [
      {
        text: 'Renown 1: when an attacking creature you control deals combat damage to a player, if it isn\'t renowned, put a +1/+1 counter on it and it becomes renowned.',
        on: (s, e, self) => yourCreatureHitsPlayer((st, o) => !!st.combat?.attackers.includes(o.id) && !o.memory?.renowned)(s, e, self),
        resolve: (c) => { if (c.event?.kind !== 'damage') return; const o = c.s.objects[c.event.source.id]; if (o && !o.memory?.renowned) { addCounters(c.s, o.id, '+1/+1', 1); o.memory = { ...(o.memory ?? {}), renowned: 1 }; } },
      },
      {
        text: 'Whenever a renowned creature you control deals combat damage to a player, double the number of +1/+1 counters on it.',
        on: yourCreatureHitsPlayer((_s, o) => !!o.memory?.renowned),
        resolve: (c) => { if (c.event?.kind !== 'damage') return; const o = c.s.objects[c.event.source.id]; if (o) counterOn(c.s, o.id, o.counters['+1/+1'] ?? 0); },
      },
    ],
  }),
  card('ltc-496', { // Rohirrim Chargers
    triggers: [attacks('You may exert this as it attacks. Whenever you exert a creature, reveal until an Equipment and put it onto the battlefield attached to it.', (c) => {
      const o = c.s.objects[c.sourceId];
      if (!o) return;
      o.memory = { ...(o.memory ?? {}), exerted: c.s.turn };
      log(c.s, `${getDef(o.def).name} is exerted`);
      const lib = c.s.players[c.controller].library;
      const i = lib.findIndex((id) => hasSubtype(c.s.objects[id], 'Equipment'));
      const revealed = i < 0 ? [...lib] : lib.slice(0, i);
      if (i >= 0) {
        const n = moveObject(c.s, lib[i], 'battlefield', { controller: c.controller });
        if (n !== null) attach(c.s, n, o.id);
      }
      const rest = revealed.filter((id) => lib.includes(id));
      shuffle(c.s, rest);
      for (const id of rest) { lib.splice(lib.indexOf(id), 1); lib.push(id); }
    }, { optional: 'Exert Rohirrim Chargers? (it won\'t untap during your next untap step)' })],
    statics: [{ text: "Exerted: doesn't untap during your next untap step.", layer: 6, affects: (s, self, o) => self.id === o.id && self.memory?.exerted !== undefined && s.turn === Number(self.memory.exerted) + 2, apply: (c) => { c.noUntap = true; } }],
  }),
  card('ltc-497', { // Arboreal Alliance
    triggers: [
      etb('When this enters, create an X/X green Treefolk.', (c) => {
        const x = Number(c.s.objects[c.sourceId]?.memory?.x ?? 0);
        for (const id of makeTokens(c.s, 'token-treefolk', c.controller)) c.s.objects[id].memory = { x };
      }),
      { text: 'Whenever you attack with one or more Elves, populate.', on: (s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.some((id) => chars(s, obj(s, id)).subtypes.includes('Elf')), resolve: (c) => populateCopy(c) },
    ],
  }),
  card('ltc-498', { // Galadriel, Light of Valinor
    triggers: [{
      text: 'Alliance — Whenever another creature you control enters, choose one that hasn\'t been chosen this turn.',
      on: anotherEnters((s, o) => isCreatureObj(s, o)),
      resolve: (c) => {
        const key = `galadriel:${c.sourceId}`;
        const used = String(c.s.turnFlags[key] ?? '');
        const all = ['Add {G}{G}{G}.', 'Put a +1/+1 counter on each creature you control.', 'Scry 2, then draw a card.'];
        const open = all.map((t, i) => ({ t, i })).filter((x) => !used.includes(String(x.i)));
        if (!open.length) return;
        const k = open[c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose one that hasn\'t been chosen this turn', options: open.map((x) => x.t) })].i;
        c.s.turnFlags[key] = (used + k) as never;
        if (k === 0) c.s.players[c.controller].manaPool.G += 3;
        else if (k === 1) for (const id of creaturesOf(c.s, c.controller)) counterOn(c.s, id);
        else { scry(c, 2); draw(c.s, c.controller); }
      },
    }],
  }),
  card('ltc-500', { // Galadriel's Dismissal
    kicker: { cost: '{2}{W}' },
    partial: "Phasing isn't automated: move the phased-out creature(s) to exile with a manual fix and back at their controller's next untap.",
    spell: { targets: [T.creature()] },
  }),
  card('ltc-501', { // Mists of Lórien
    kicker: { cost: '{U}', multi: true, name: 'Replicate' },
    triggers: [{
      text: 'Replicate — copy it for each time you paid its replicate cost. You may choose new targets for the copies.', onCast: true, on: () => false,
      resolve: (c) => {
        if (c.event?.kind !== 'cast') return;
        const id = c.event.stackId;
        const times = c.s.stack.find((x) => x.id === id)?.extra?.kicked ?? 0;
        for (let i = 0; i < times; i++) copySpell(c, id, c.controller);
      },
    }],
    spell: {
      targets: [T.where('Target nonland permanent', (s, o) => !chars(s, o).types.includes('Land'))],
      resolve: (c) => {
        const t = firstObj(c);
        if (t === undefined || !exists(c.s, t, 'battlefield')) return;
        const mv = manaValueOf(c.s, t);
        const all = c.s.battlefield.filter((id) => id === t || (!chars(c.s, obj(c.s, id)).types.includes('Land') && manaValueOf(c.s, id) === mv));
        for (const id of all) bounce(c.s, id);
      },
    },
  }),
  card('ltr-119', { // Display of Power
    uncopyable: true,
    spell: {
      targets: [{ ...TT.spell('Any number of target instant and/or sorcery spells', (_s, o) => isInstantOrSorcery(o)), min: 0, max: 99 }],
      resolve: (c) => {
        for (const t of c.targets[0] ?? []) {
          const it = t.kind === 'object' ? c.s.stack.find((x) => x.kind === 'spell' && x.obj === t.id) : undefined;
          if (it) copySpell(c, it.id, c.controller);
        }
      },
    },
  }),
  card('ltr-128', { // Foray of Orcs
    spell: {
      targets: [T.creatureOpponentControls()],
      resolve: (c) => {
        const army = amass(c, 'Orc', 2);
        const t = firstObj(c);
        if (t !== undefined && exists(c.s, army, 'battlefield')) dealDamage(c.s, srcSnap(c), { kind: 'object', id: t }, chars(c.s, obj(c.s, army)).power);
      },
    },
  }),
  card('ltr-129', { // Gimli, Counter of Kills
    triggers: [{
      text: "Whenever a creature an opponent controls dies, Gimli deals 1 damage to that creature's controller.",
      on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.controller !== self.controller && getDef(e.obj.def).types.includes('Creature'),
      resolve: (c) => { if (c.event?.kind === 'zoneChange') dealDamage(c.s, srcSnap(c), { kind: 'player', id: c.event.obj.controller }, 1); },
    }],
  }),
  card('ltr-150', { spell: { resolve: (c) => { treasure(c.s, c.controller); amass(c, 'Orc', 2); } } }), // Swarming of Moria
  card('ltr-164', { // Ent's Fury
    spell: {
      targets: [T.creatureYouControl(), T.where("Target creature you don't control", (s, o, ctl) => isCreatureObj(s, o) && o.controller !== ctl)],
      resolve: (c) => {
        const a = firstObj(c, 0), b = firstObj(c, 1);
        if (a === undefined) return;
        if (chars(c.s, obj(c.s, a)).power >= 4) counterOn(c.s, a);
        pump(c.s, [a], 1, 1);
        if (b !== undefined) fight(c.s, a, b);
      },
    },
  }),
  card('ltr-219', { triggers: [{ text: 'Whenever you draw your second card each turn, create a 1/1 Human Soldier.', on: secondDraw('you'), resolve: (c) => void makeTokens(c.s, 'token-human-soldier', c.controller) }] }), // Prince Imrahil the Fair
  card('ltr-234', { // Tom Bombadil
    statics: [{
      text: 'With four or more lore counters among Sagas you control: hexproof and indestructible.', layer: 6,
      affects: (s, self, o) => self.id === o.id && controls(s, self.controller, (x) => !!getDef(x.def).saga).reduce((n, x) => n + (x.counters.lore ?? 0), 0) >= 4,
      apply: (c) => { c.keywords.add('hexproof'); c.keywords.add('indestructible'); },
    }],
    triggers: [{
      text: "Whenever the final chapter ability of a Saga you control resolves, reveal until a Saga and put it onto the battlefield. This ability triggers only once each turn.",
      oncePerTurn: true,
      on: (s, e, self) => {
        if (e.kind !== 'counters' || e.counter !== 'lore') return false;
        const o = s.objects[e.obj];
        const d = o && getDef(o.def);
        if (!d?.saga || o.controller !== self.controller) return false;
        const last = Math.max(...d.saga.flatMap((ch) => ch.at));
        return e.before < last && e.before + e.amount >= last;
      },
      resolve: (c) => {
        const lib = c.s.players[c.controller].library;
        const i = lib.findIndex((id) => !!getDef(c.s.objects[id].def).saga);
        const revealed = i < 0 ? [...lib] : lib.slice(0, i);
        if (i >= 0) moveObject(c.s, lib[i], 'battlefield', { controller: c.controller });
        const rest = revealed.filter((id) => lib.includes(id));
        shuffle(c.s, rest);
        for (const id of rest) { lib.splice(lib.indexOf(id), 1); lib.push(id); }
      },
    }],
  }),
  card('ltr-249', { activated: [{ text: '{1}: Add one mana of any color. Activate only once each turn.', cost: { mana: '{1}' }, mana: { produce: 'any' }, oncePerTurn: true }] }), // Shire Scarecrow
  card('ltr-25', { triggers: [etb('When this creature enters, create a 1/1 Human Soldier.', (c) => void makeTokens(c.s, 'token-human-soldier', c.controller))] }), // Protector of Gondor
  card('ltr-254', { // Great Hall of the Citadel
    partial: 'The two mana should be spent only on legendary spells and can be any combination of colors (here: two of one color).',
    activated: [mana('C'), { text: '{1}, {T}: Add two mana in any combination of colors. Spend this mana only to cast legendary spells.', cost: { mana: '{1}', tap: true }, mana: { produce: 'any', amount: 2 } }],
  }),
  card('ltr-26', { // Reprieve
    spell: {
      targets: [TT.spell()],
      resolve: (c) => {
        const id = firstObj(c);
        const i = id !== undefined ? c.s.stack.findIndex((x) => x.obj === id && x.kind === 'spell') : -1;
        if (i >= 0) { const name = getDef(c.s.objects[id!].def).name; c.s.stack.splice(i, 1); moveObject(c.s, id!, 'hand'); log(c.s, `${name} returns to its owner's hand`); }
        draw(c.s, c.controller);
      },
    },
  }),
  card('ltr-57', { // Isolation at Orthanc
    spell: {
      targets: [T.creature()],
      resolve: (c) => {
        const id = firstObj(c)!;
        const owner = obj(c.s, id).owner;
        const n = moveObject(c.s, id, 'library');
        const lib = c.s.players[owner].library;
        if (n !== null && lib.includes(n)) { lib.splice(lib.indexOf(n), 1); lib.splice(Math.min(1, lib.length), 0, n); }
      },
    },
  }),
  card('ltr-74', { // Treason of Isengard
    spell: {
      targets: [TT.cardInGraveyard('Up to one target instant or sorcery card in your graveyard', (_s, o, ctl) => o.owner === ctl && isInstantOrSorcery(o), { min: 0, max: 1 })],
      resolve: (c) => {
        const id = firstObj(c);
        if (id !== undefined) {
          const n = moveObject(c.s, id, 'library');
          const lib = c.s.players[c.controller].library;
          if (n !== null && lib.includes(n)) { lib.splice(lib.indexOf(n), 1); lib.unshift(n); }
        }
        amass(c, 'Orc', 2);
      },
    },
  }),
  card('msc-224', { // Trading Post
    activated: [
      { text: '{1}, {T}, Discard a card: You gain 4 life.', cost: { mana: '{1}', tap: true, discard: 1 }, resolve: (c) => gainLife(c.s, c.controller, 4) },
      { text: '{1}, {T}, Pay 1 life: Create a 0/1 white Goat creature token.', cost: { mana: '{1}', tap: true, payLife: 1 }, resolve: (c) => void makeTokens(c.s, 'token-goat', c.controller) },
      {
        text: '{1}, {T}, Sacrifice a creature: Return target artifact card from your graveyard to your hand.',
        cost: { mana: '{1}', tap: true, sacrifice: { count: 1, prompt: 'Sacrifice a creature', filter: (s, o) => isCreatureObj(s, o) } },
        targets: [TT.cardInGraveyard('Target artifact card in your graveyard', (_s, o, ctl) => o.owner === ctl && getDef(o.def).types.includes('Artifact'))],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined) moveObject(c.s, id, 'hand'); },
      },
      { text: '{1}, {T}, Sacrifice an artifact: Draw a card.', cost: { mana: '{1}', tap: true, sacrifice: { count: 1, prompt: 'Sacrifice an artifact', filter: (s, o) => isArtifactObj(s, o) } }, resolve: (c) => draw(c.s, c.controller) },
    ],
  }),
  card('msc-575', { // Pacifism
    spell: { targets: [T.creature('Enchant creature')] },
    statics: [{ text: "Enchanted creature can't attack or block.", layer: 6, affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.cantAttack = true; c.cantBlock = true; } }],
  }),
  card('msc-777', { // Spider-UK
    altCosts: webSlinging('{2}{W}'),
    triggers: [atYour('end', 'At the beginning of your end step, if two or more creatures entered under your control this turn, draw a card and gain 2 life.', (c) => {
      draw(c.s, c.controller); gainLife(c.s, c.controller, 2);
    }, { on: (s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller && enteredThisTurnUnder(s, self.controller) >= 2 })],
  }),
  card('msc-820', { triggers: [etb('When this creature enters, draw a card.', (c) => draw(c.s, c.controller))] }), // Gallant Citizen
  card('nec-147', { // Bonehoard
    statics: [{
      text: 'Equipped creature gets +X/+X, where X is the number of creature cards in all graveyards.', layer: '7c', affects: (_s, self, o) => self.attachedTo === o.id,
      apply: (c, s) => { const n = s.players.flatMap((p) => p.graveyard).filter((id) => getDef(s.objects[id].def).types.includes('Creature')).length; c.power += n; c.toughness += n; },
    }],
    activated: [equip('{2}')],
    triggers: [etb('Living weapon (create a 0/0 Germ and attach this to it).', (c) => { const [g] = makeTokens(c.s, 'token-germ', c.controller); if (g !== undefined) attach(c.s, c.sourceId, g); })],
  }),
  card('neo-175', { // Blossom Prancer
    triggers: [etb('When this enters, look at the top five; you may reveal a creature or enchantment card and put it into your hand. If you didn\'t, gain 4 life.', (c) => {
      const lib = c.s.players[c.controller].library;
      const top = lib.slice(0, 5);
      const ok = top.filter((id) => getDef(c.s.objects[id].def).types.some((t) => t === 'Creature' || t === 'Enchantment'));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a creature or enchantment card into your hand', options: ok, min: 0, max: Math.min(1, ok.length), reveal: top });
      if (pick !== undefined) moveObject(c.s, pick, 'hand');
      const rest = top.filter((id) => id !== pick && lib.includes(id));
      shuffle(c.s, rest);
      for (const id of rest) { lib.splice(lib.indexOf(id), 1); lib.push(id); }
      if (pick === undefined) gainLife(c.s, c.controller, 4);
    })],
  }),
  card('plst-dmr-118', { // Empty the Warrens
    triggers: [stormTrigger()],
    spell: { resolve: (c) => void makeTokens(c.s, 'token-goblin', c.controller, 2) },
  }),
  card('sos-47', { spell: { targets: [TT.spell('Target creature spell', (_s, o) => getDef(o.def).types.includes('Creature'))], resolve: (c) => void counterTargetSpell(c) } }), // Essence Scatter
  card('spm-115', { // Spider-Man, Brooklyn Visionary
    altCosts: webSlinging('{2}{G}'),
    triggers: [etb('When Spider-Man enters, search for a basic land and put it onto the battlefield tapped.', (c) => fetchToBattlefield(c, 'Search for a basic land card', isBasicLand, true))],
  }),
  card('spm-151', { // Spider-Man India
    altCosts: webSlinging('{1}{G}{W}'),
    triggers: [{
      text: "Pavitr's Sevā — Whenever you cast a creature spell, put a +1/+1 counter on target creature you control. It gains flying until end of turn.",
      on: youCast((_s, e) => e.types.includes('Creature')), targets: [T.creatureYouControl()],
      resolve: (c) => { const id = firstObj(c)!; counterOn(c.s, id); grant(c.s, [id], ['flying']); },
    }],
  }),
  card('spm-161', { // Bagel and Schmear
    activated: [
      { text: 'Share — {W}, {T}, Sacrifice: +1/+1 counter on up to one target creature. Draw a card.', sorcery: true, cost: { mana: '{W}', tap: true, sacrificeSelf: true }, targets: [TT.upTo(T.creature())], resolve: (c) => { counterOn(c.s, firstObj(c)); draw(c.s, c.controller); } },
      { text: 'Nosh — {2}, {T}, Sacrifice: You gain 3 life and draw a card.', cost: { mana: '{2}', tap: true, sacrificeSelf: true }, resolve: (c) => { gainLife(c.s, c.controller, 3); draw(c.s, c.controller); } },
    ],
  }),
  card('spm-164', { triggers: [etb('When this artifact enters, create a Food token.', (c) => void food(c.s, c.controller))], activated: [manaAny()] }), // Hot Dog Cart
  card('spm-183', { ...tappedLand(), activated: [mana('R', 'G'), { text: '{4}, {T}: Surveil 1.', cost: { mana: '{4}', tap: true }, resolve: (c) => surveil(c, 1) }] }), // Savage Mansion
  card('spm-186', { ...tappedLand(), activated: [mana('W', 'U'), { text: '{4}, {T}: Surveil 1.', cost: { mana: '{4}', tap: true }, resolve: (c) => surveil(c, 1) }] }), // University Campus
  card('spm-64', { // Scorpion, Seething Striker
    triggers: [atYour('end', 'At the beginning of your end step, if a creature died this turn, target creature you control connives.', (c) => { const id = firstObj(c); if (id !== undefined) connive(c, id); }, {
      targets: [T.creatureYouControl()], on: (s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller && creatureDiedThisTurn(s),
    })],
  }),
  card('spm-77', { mayhem: '{1}{R}', spell: { targets: [T.creature()], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 4) } }), // Electro's Bolt
  card('spm-84', { // Molten Man, Inferno Incarnate
    triggers: [
      etb('When Molten Man enters, search for a basic Mountain card and put it onto the battlefield tapped.', (c) => fetchToBattlefield(c, 'Search for a basic Mountain card', (o) => isBasicLand(o) && hasSubtype(o, 'Mountain'), true)),
      leaves('When Molten Man leaves the battlefield, sacrifice a land.', (c) => {
        const lands = c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && chars(c.s, c.s.objects[id]).types.includes('Land'));
        if (!lands.length) return;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Sacrifice a land', options: lands, min: 1, max: 1 });
        sacrifice(c.s, pick);
      }),
    ],
    statics: [{ text: 'Molten Man gets +1/+1 for each Mountain you control.', layer: '7c', affects: (_s, self, o) => self.id === o.id, apply: (c, s, self) => { const n = controls(s, self.controller, (o) => hasSubtype(o, 'Mountain')).length; c.power += n; c.toughness += n; } }],
  }),
  card('stx-117', { // Tome Shredder
    activated: [{
      text: '{T}, Exile an instant or sorcery card from your graveyard: Put a +1/+1 counter on this creature.', cost: { tap: true },
      condition: (s, self) => s.players[self.controller].graveyard.some((id) => isInstantOrSorcery(s.objects[id])),
      resolve: (c) => {
        const opts = c.s.players[c.controller].graveyard.filter((id) => isInstantOrSorcery(c.s.objects[id]));
        if (!opts.length) return;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Exile an instant or sorcery card from your graveyard', options: opts, min: 1, max: 1 });
        moveObject(c.s, pick, 'exile');
        counterOn(c.s, c.sourceId);
      },
    }],
  }),
  card('tdm-263', { ...tappedLand(), activated: [mana('R', 'W', 'B')] }), // Nomad Outpost
  card('tdm-265', { ...tappedLand(), activated: [mana('R', 'G')], triggers: [etb('When this land enters, you gain 1 life.', (c) => gainLife(c.s, c.controller, 1))] }), // Rugged Highlands
  card('tdm-46', { // Fresh Start
    spell: { targets: [T.creature('Enchant creature')] },
    removesAbilities: (_s, self, o) => self.attachedTo === o.id,
    statics: [{ text: 'Enchanted creature gets -5/-0 and loses all abilities.', layer: '7c', affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.power -= 5; } }],
  }),
  card('tla-259', { // Planetarium of Wan Shi Tong
    activated: [{ text: '{1}, {T}: Scry 2.', cost: { mana: '{1}', tap: true }, resolve: (c) => scry(c, 2) }],
    triggers: [{
      text: 'Whenever you scry or surveil, look at the top card of your library. You may cast that card without paying its mana cost. Do this only once each turn.',
      on: (s, e, self) => e.kind === 'scry' && e.player === self.controller && !s.turnFlags[`planetarium:${self.id}`],
      resolve: (c) => {
        const top = c.s.players[c.controller].library[0];
        if (top === undefined) return;
        const d = getDef(c.s.objects[top].def);
        if (d.types.includes('Land')) { c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `The top card is ${d.name} (a land: it can't be cast)`, options: [], min: 0, max: 0, reveal: [top] }); return; }
        const yes = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `You may cast ${d.name} without paying its mana cost`, options: [top], min: 0, max: 1, reveal: [top] });
        if (yes.length && castWithoutPaying(c, top)) c.s.turnFlags[`planetarium:${c.sourceId}`] = true;
      },
    }],
  }),
  card('tmc-82', { // Vibrant Cityscape
    activated: [{ text: '{T}, Sacrifice this land: Search for a basic land and put it onto the battlefield tapped.', cost: { tap: true, sacrificeSelf: true }, resolve: (c) => fetchToBattlefield(c, 'Search for a basic land card', isBasicLand, true) }],
  }),
  card('tmt-136', { // Venus, Torn Between Worlds
    triggers: [
      { text: 'Whenever Venus is dealt damage, put that many +1/+1 counters on her.', on: (_s, e, self) => e.kind === 'damage' && e.target.kind === 'object' && e.target.id === self.id, resolve: (c) => { if (c.event?.kind === 'damage') counterOn(c.s, c.sourceId, c.event.amount); } },
      {
        text: 'Whenever a creature you control with a counter on it deals combat damage to a player, you may pay {U}. If you do, draw a card.',
        on: yourCreatureHitsPlayer((_s, o) => Object.values(o.counters).some((n) => n > 0)),
        resolve: (c) => {
          if (!c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Pay {U} to draw a card? (tap an Island first)' })) return;
          if (payMana(c.s, c.controller, parseCost('{U}'))) draw(c.s, c.controller);
        },
      },
    ],
  }),
  card('tmt-182', { // Weather Maker
    triggers: [landfall('Landfall — put a charge counter on this artifact.', (c) => counterOn(c.s, c.sourceId, 1, 'charge'))],
    activated: [
      manaAny(),
      { text: '{T}, Remove two charge counters: Add {C}{C}.', cost: { tap: true, removeCounter: { counter: 'charge', count: 2 } }, mana: { produce: ['C'], amount: 2 } },
      { text: '{T}, Remove three charge counters: It deals 3 damage to any target.', cost: { tap: true, removeCounter: { counter: 'charge', count: 3 } }, targets: [TT.any()], resolve: (c) => dealDamage(c.s, srcSnap(c), c.targets[0][0], 3) },
    ],
  }),
  card('tmt-35', { // Donatello, Gadget Master
    partial: 'Sneak (cast for {1}{U} by returning an unblocked attacker) is not automated: use manual fixes.',
    triggers: [{
      text: 'Whenever Donatello deals combat damage to a player, create a token that\'s a copy of target artifact you control.',
      on: (_s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && e.source.id === self.id,
      targets: [T.where('Target artifact you control', (s, o, ctl) => o.controller === ctl && isArtifactObj(s, o))],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined) makeTokens(c.s, c.s.objects[id].def, c.controller); },
    }],
  }),
  card('tmt-38', { triggers: [{ text: 'Whenever an artifact you control enters, put a +1/+1 counter on Donatello.', on: anotherEnters((s, o) => isArtifactObj(s, o)), resolve: (c) => counterOn(c.s, c.sourceId) }] }), // Donatello, Way with Machines
  card('uma-197', { // Blast of Genius
    spell: {
      targets: [TT.any()],
      resolve: (c) => {
        draw(c.s, c.controller, 3);
        const hand = c.s.players[c.controller].hand;
        if (!hand.length) return;
        const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card (Blast of Genius deals damage equal to its mana value)', options: [...hand], min: 1, max: 1 });
        const mv = manaValueOf(c.s, d);
        discard(c.s, d);
        dealDamage(c.s, srcSnap(c), c.targets[0][0], mv);
      },
    },
  }),
  card('w17-10', { spell: { targets: [T.player()], resolve: (c) => { const p = firstPlayer(c); if (p !== undefined) draw(c.s, p, 2); } } }), // Inspiration
];

/** Mill helper local to this file (Master of Lake-town). */
function millN(s: GameState, p: PlayerId, n: number): void {
  for (let i = 0; i < n && s.players[p].library.length; i++) moveObject(s, s.players[p].library[0], 'graveyard');
}

/** Populate (Arboreal Alliance): copies keep an X/X token's size. */
function populateCopy(c: Parameters<typeof connive>[0]): void {
  const toks = c.s.battlefield.filter((id) => { const o = c.s.objects[id]; return o.token && o.controller === c.controller && isCreatureObj(c.s, o); });
  if (!toks.length) return;
  const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Populate: choose a creature token to copy', options: toks, min: 1, max: 1 });
  const src = c.s.objects[pick];
  for (const id of makeTokens(c.s, src.def, c.controller)) if (src.memory) c.s.objects[id].memory = { ...src.memory };
}

register(...NOV1_B);

void [allTargets, castThisTurn, equipped];
