// Vintage cube cards, batch 8: prepare and split cards, infect and poison, shadow, energy, and more.
import { castSpellCopy, castWithoutPaying } from '../../engine/engine';
import { COMPANIONS } from './keywords';
import type { ActivatedDef, CardDef, Ctx, TargetSpec, TriggerDef } from '../../engine/def';
import { addCounters, dealDamage, draw, firstObj, gainLife, loseLife, makeTokens, sacrifice, searchLibrary, T, transform, untap } from '../../engine/effects';
import { manaValue } from '../../engine/mana';
import { getDef, register } from '../../engine/registry';
import { shuffle } from '../../engine/rng';
import { chars, exists, giveEmblem, log, moveObject, nameOf, obj, opponent } from '../../engine/state';
import type { ObjId, PlayerId } from '../../engine/types';
import { card, etb, exileUntilLeaves, hasSubtype, hasType, isCreatureObj, landEnters, loyalty, returnHeld, TT } from '../lib';
import { vintageCard } from './index';

const yourEntersTrigger = (text: string, pred: (s: Ctx['s'], id: ObjId, self: { id: ObjId; controller: PlayerId }) => boolean, resolve: (c: Ctx) => void): TriggerDef => ({
  text, on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller && pred(s, e.newId, self), resolve,
});
const enteredId = (c: Ctx) => (c.event?.kind === 'zoneChange' ? c.event.newId : null);

/**
 * Prepare: "This creature enters prepared." While it's prepared, its controller may cast a copy of the card's
 * spell half; doing so unprepares it. Modelled as an activated ability that pays the spell's cost and does its effect.
 */
/**
 * Prepare: "This creature enters prepared." While prepared, its controller may cast a copy of its spell (the card's
 * other half), which makes it unprepared. The copy is a real spell (castSpellCopy: it can be countered); its
 * definition is registered as `<key>-prepared`. Casting it is a special action from the creature (its cost paid, then
 * the copy goes on the stack with the chosen targets).
 */
const PREPARED_SPELLS: CardDef[] = [];
function prepared(key: string, spellName: string, cost: string, text: string, resolve: (c: Ctx) => void, more: { targets?: TargetSpec[] } = {}): { asEnters: CardDef['asEnters']; activated: ActivatedDef[] } {
  const def = `${key}-prepared`;
  PREPARED_SPELLS.push({ key: def, name: spellName, cost, types: ['Sorcery'], text, token: true, spell: { targets: more.targets, resolve } });
  return {
    asEnters: (c) => { const o = c.s.objects[c.sourceId]; o.memory = { ...(o.memory ?? {}), prepared: 1 }; },
    activated: [{ text: `Prepared — cast a copy of ${spellName} (${cost}): ${text} This creature becomes unprepared.`, cost: { mana: cost }, sorcery: true,
      condition: (_s, self) => !!self.memory?.prepared, targets: more.targets,
      special: (s, p, _extra, id, targets) => {
        const o = s.objects[id];
        if (o?.zone === 'battlefield') o.memory = { ...(o.memory ?? {}), prepared: 0 };
        castSpellCopy(s, p, def, targets);
      } }],
  };
}
/** "Each player exiles cards from the top of their library until they exile a nonland card." */
function exileUntilNonland(c: Ctx, p: PlayerId): ObjId | null {
  const lib = c.s.players[p].library;
  while (lib.length) {
    const land = hasType(c.s.objects[lib[0]], 'Land');
    const n = moveObject(c.s, lib[0], 'exile');
    if (!land) return n;
  }
  return null;
}
const energy = (s: Ctx['s'], p: PlayerId) => s.players[p].energy ?? 0;
const addEnergy = (s: Ctx['s'], p: PlayerId, n: number) => { s.players[p].energy = (s.players[p].energy ?? 0) + n; log(s, `${s.players[p].name} has ${s.players[p].energy} energy`); };

export const BATCH8_TOKENS: CardDef[] = [
  { key: 'token-construct-44-fh', name: 'Construct', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Construct'], power: 4, toughness: 4, keywords: ['flying', 'haste'] },
];

export const BATCH8: CardDef[] = [
  vintageCard('eld-122', { // Embereth Shieldbreaker
    adventure: { spell: { targets: [T.where('Target artifact', (s, o) => chars(s, o).types.includes('Artifact'))], resolve: (c: Ctx) => {
      const id = firstObj(c);
      if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'graveyard');
    } } },
  }),
  vintageCard('fra-100', { // Carnivorous Cultivator // Enroot
    keywords: ['deathtouch'],
    ...prepared('fra-100', 'Enroot', '{G}', 'Search your library for a land card, put it into your graveyard, then shuffle.', (c) => {
      const id = searchLibrary(c, c.controller, 'Search for a land card', (o) => hasType(o, 'Land'));
      if (id !== undefined) moveObject(c.s, id, 'graveyard');
    }),
    triggers: [{ text: 'Whenever this creature deals combat damage to a player, return target land card from your graveyard to your hand.',
      on: (_s, e, self) => e.kind === 'damage' && e.combat && e.source.id === self.id && e.target.kind === 'player',
      targets: [TT.cardInGraveyard('Target land card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.includes('Land'))],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'hand'); } }],
  }),
  vintageCard('sos-339', { // Emeritus of Abundance // Regrowth
    keywords: ['vigilance'],
    ...prepared('sos-339', 'Regrowth', '{1}{G}', 'Return target card from your graveyard to your hand.', (c) => {
      const id = firstObj(c);
      if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'hand');
    }, { targets: [TT.cardInGraveyard('Target card in your graveyard', (_s, o, p) => o.owner === p)] }),
    triggers: [{ text: 'Whenever this creature attacks, if you control eight or more lands, this creature becomes prepared.',
      on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && s.battlefield.filter((id) => s.objects[id].controller === self.controller && hasType(s.objects[id], 'Land')).length >= 8,
      resolve: (c) => { const o = c.s.objects[c.sourceId]; if (o?.zone === 'battlefield') o.memory = { ...(o.memory ?? {}), prepared: 1 }; } }],
  }),
  vintageCard('apc-130', { // Life // Death
    cost: '{G}',
    altCosts: [{ name: 'Death', cost: '{1}{B}', condition: () => true }],
    spell: {
      targetsFor: (extra) => (extra.alt === 'Death' ? [TT.creatureCardInYourGraveyard()] : []),
      resolve: (c) => {
        if (c.item?.alt === 'Death') {
          const id = firstObj(c);
          if (id === undefined || !exists(c.s, id, 'graveyard')) return;
          const mv = manaValue(getDef(c.s.objects[id].def).cost);
          moveObject(c.s, id, 'battlefield', { controller: c.controller });
          loseLife(c.s, c.controller, mv);
          return;
        }
        const objs = c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && hasType(c.s.objects[id], 'Land'));
        if (!objs.length) return;
        c.s.effects.push({ id: c.s.nextId++, kind: 'types', objs, addTypes: ['Creature'], until: 'eot', timestamp: c.s.timestamp++ });
        c.s.effects.push({ id: c.s.nextId++, kind: 'basept', objs, power: 1, toughness: 1, until: 'eot', timestamp: c.s.timestamp++ });
      },
    },
  }),
  vintageCard('mom-137', { // Etali, Primal Conqueror
    triggers: [etb('When Etali enters, each player exiles cards from the top of their library until they exile a nonland card. You may cast any number of spells from among the nonland cards exiled this way without paying their mana costs.', (c) => {
      const exiled: ObjId[] = [];
      for (const p of [c.controller, opponent(c.controller)]) { const n = exileUntilNonland(c, p); if (n !== null) exiled.push(n); }
      // "You may cast any number of spells from among them without paying their mana costs" (now, as it resolves).
      for (;;) {
        const options = exiled.filter((id) => exists(c.s, id, 'exile'));
        if (!options.length) break;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Etali: cast a spell from among these without paying its mana cost?', options, min: 0, max: 1, reveal: options });
        if (pick === undefined) break;
        exiled.splice(exiled.indexOf(pick), 1);
        if (!castWithoutPaying(c, pick)) log(c.s, `${nameOf(c.s, pick)} can't be cast now`);
      }
    })],
    // {G/P}: pay {G} or 2 life.
    activated: [
      { text: '{9}{G/P}: Transform Etali. Activate only as a sorcery. (Paying {G}.)', cost: { mana: '{9}{G}' }, sorcery: true, resolve: (c) => void transform(c.s, c.sourceId) },
      { text: '{9}{G/P}: Transform Etali. Activate only as a sorcery. (Paying 2 life for {G/P}.)', cost: { mana: '{9}', payLife: 2 }, sorcery: true, resolve: (c) => void transform(c.s, c.sourceId) },
    ],
  }),
  card('mom-137b', { // Etali, Primal Sickness
    frontFace: 'mom-137',
    triggers: [{ text: 'Whenever Etali deals combat damage to a player, they get that many poison counters.',
      on: (_s, e, self) => e.kind === 'damage' && e.combat && e.source.id === self.id && e.target.kind === 'player',
      resolve: (c) => {
        const e = c.event;
        if (e?.kind !== 'damage' || e.target.kind !== 'player') return;
        const p = c.s.players[e.target.id];
        p.poison = (p.poison ?? 0) + e.amount;
        log(c.s, `${p.name} gets ${e.amount} poison counters (${p.poison} total)`);
      } }],
  }),
  vintageCard('mbs-99', { // Blightsteel Colossus
    keywords: ['trample', 'infect', 'indestructible'],
    shufflesInsteadOfGraveyard: true, // a replacement effect (moveObject)
  }),
  vintageCard('mh2-397', { // Dauthi Voidwalker
    keywords: ['shadow'],
    voidsOpponentGraveyards: true,
    activated: [{ text: '{T}, Sacrifice this creature: Choose an exiled card an opponent owns with a void counter on it. You may play it this turn without paying its mana cost.',
      cost: { tap: true, sacrificeSelf: true },
      resolve: (c) => {
        const p = opponent(c.controller);
        const options = c.s.players[p].exile.filter((id) => (c.s.objects[id].counters.void ?? 0) > 0);
        if (!options.length) return;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose an exiled card with a void counter', options, min: 1, max: 1 });
        if (pick !== undefined) c.s.mayPlay.push({ id: pick, player: c.controller, untilTurn: c.s.turn, free: true });
      } }],
  }),
  vintageCard('msh-419', { // Cloak and Dagger, Entwined
    triggers: [
      etb('When Cloak and Dagger enter, choose target opponent and up to one target creature they control. They reveal their hand. You may exile a nonland card from their hand or the chosen creature until Cloak and Dagger leave the battlefield.', (c) => {
        const t = c.targets[0]?.[0];
        const p = t?.kind === 'player' ? t.id : opponent(c.controller);
        const creature = c.targets[1]?.[0];
        const hand = [...c.s.players[p].hand];
        const options = hand.filter((id) => !hasType(c.s.objects[id], 'Land'));
        if (creature?.kind === 'object' && exists(c.s, creature.id, 'battlefield') && obj(c.s, creature.id).controller === p) options.push(creature.id);
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may exile a nonland card from their hand or the chosen creature', options, min: 0, max: Math.min(1, options.length), reveal: hand });
        if (pick === undefined) return;
        if (exists(c.s, pick, 'battlefield')) { exileUntilLeaves(c, pick); return; }
        const n = moveObject(c.s, pick, 'exile');
        const src = c.s.objects[c.sourceId];
        if (n !== null && src?.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), heldCard: n };
        else if (n !== null) moveObject(c.s, n, 'hand');
      }, { targets: [T.opponent(), { ...T.creatureOpponentControls('Up to one target creature they control'), min: 0, max: 1 }] }),
      { text: 'When Cloak and Dagger leave the battlefield, the exiled card returns.', lookBack: true,
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id === self.id && (!!self.memory?.held || !!self.memory?.heldCard),
        resolve: (c) => { returnHeld(c); const id = Number(c.source.memory?.heldCard); if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'hand'); } },
    ],
  }),
  vintageCard('mh3-193', { // Nadu, Winged Wisdom
    grantsTriggersTo: (s, provider, host) => host.controller === provider.controller && !!s.objects[host.id] && isCreatureObj(s, s.objects[host.id]),
    grantedTriggers: [{ text: 'Whenever this creature becomes the target of a spell or ability, reveal the top card of your library. If it\'s a land card, put it onto the battlefield. Otherwise, put it into your hand. This ability triggers only twice each turn.',
      on: (s, e, self) => e.kind === 'targeted' && e.targets.includes(self.id) && Number(s.turnFlags[`nadu:${self.id}`] ?? 0) < 2,
      resolve: (c) => {
        const host = c.event?.kind === 'targeted' ? c.sourceId : c.sourceId;
        c.s.turnFlags[`nadu:${host}`] = (Number(c.s.turnFlags[`nadu:${host}`] ?? 0) + 1) as never;
        const top = c.s.players[c.controller].library[0];
        if (top === undefined) return;
        moveObject(c.s, top, hasType(c.s.objects[top], 'Land') ? 'battlefield' : 'hand', { controller: c.controller });
      } }],
  }),
  vintageCard('otj-82', { // Caustic Bronco
    activated: [{ text: 'Saddle 3 (Tap any number of other creatures you control with total power 3 or more: This Mount becomes saddled until end of turn. Saddle only as a sorcery.)',
      cost: { tapPower: 3 }, sorcery: true,
      resolve: (c) => { const o = c.s.objects[c.sourceId]; if (o?.zone === 'battlefield') o.memory = { ...(o.memory ?? {}), saddledTurn: c.s.turn }; } }],
    triggers: [{ text: "Whenever this creature attacks, reveal the top card of your library and put it into your hand. You lose life equal to that card's mana value if this creature isn't saddled. Otherwise, each opponent loses that much life.",
      on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id,
      resolve: (c) => {
        const top = c.s.players[c.controller].library[0];
        if (top === undefined) return;
        const mv = manaValue(getDef(c.s.objects[top].def).cost);
        moveObject(c.s, top, 'hand');
        const saddled = Number(c.s.objects[c.sourceId]?.memory?.saddledTurn ?? (c.source as { memory?: Record<string, number> }).memory?.saddledTurn) === c.s.turn;
        if (mv) loseLife(c.s, saddled ? opponent(c.controller) : c.controller, mv);
      } }],
  }),
  vintageCard('mkm-57', { // Forensic Gadgeteer
    abilityDiscount: (s, self, source) => (source.controller === self.controller && source.zone === 'battlefield' && chars(s, source).types.includes('Artifact') ? 1 : 0),
    triggers: [{ text: 'Whenever you cast an artifact spell, investigate.', on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && e.types.includes('Artifact'),
      resolve: (c) => void makeTokens(c.s, 'token-clue', c.controller) }],
  }),
  vintageCard('mh3-29', { // Guide of Souls
    triggers: [
      yourEntersTrigger('Whenever another creature you control enters, you gain 1 life and get {E}.', (s, id, self) => id !== self.id && isCreatureObj(s, s.objects[id]),
        (c) => { gainLife(c.s, c.controller, 1); addEnergy(c.s, c.controller, 1); }),
      { text: 'Whenever you attack, you may pay {E}{E}{E}. When you do, put two +1/+1 counters and a flying counter on target attacking creature. It becomes an Angel in addition to its other types.',
        on: (s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && energy(s, self.controller) >= 3,
        resolve: (c) => {
          const attackers = (c.s.combat?.attackers ?? []).filter((id) => exists(c.s, id, 'battlefield'));
          if (!attackers.length || (c.s.players[c.controller].energy ?? 0) < 3) return;
          const [a] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may pay {E}{E}{E}: choose an attacking creature', options: attackers, min: 0, max: 1 });
          if (a === undefined) return;
          c.s.players[c.controller].energy = (c.s.players[c.controller].energy ?? 0) - 3;
          addCounters(c.s, a, '+1/+1', 2);
          addCounters(c.s, a, 'flying', 1);
          const o = c.s.objects[a];
          if (!(o.extraSubtypes ?? []).includes('Angel')) o.extraSubtypes = [...(o.extraSubtypes ?? []), 'Angel']; // "It becomes an Angel in addition to its other types."
        } },
    ],
  }),
  vintageCard('nec-14', { // Kappa Cannoneer
    improvise: true,
    statics: [{ text: 'Ward {4}', layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.wardCosts.push(4); c.ward += 4; } }],
    triggers: [yourEntersTrigger('Whenever this creature or another artifact you control enters, put a +1/+1 counter on this creature. It can\'t be blocked this turn.',
      (s, id, self) => id === self.id || chars(s, s.objects[id]).types.includes('Artifact'),
      (c) => {
        const o = c.s.objects[c.sourceId];
        if (o?.zone !== 'battlefield') return;
        addCounters(c.s, o.id, '+1/+1', 1);
        o.memory = { ...(o.memory ?? {}), cantBeBlockedTurn: c.s.turn };
      })],
  }),
  vintageCard('war-169', { // Nissa, Who Shakes the World
    extraManaOnTap: (s, _self, tapped) => (chars(s, tapped).subtypes.includes('Forest') ? 'G' : undefined),
    activated: [
      loyalty(1, 'Put three +1/+1 counters on up to one target noncreature land you control. Untap it. It becomes a 0/0 Elemental creature with vigilance and haste that\'s still a land.', (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        const o = obj(c.s, id);
        o.memory = { ...(o.memory ?? {}), earthbent: 1, earthbendTimestamp: c.s.timestamp++, copyAddKeywords: 'vigilance' }; // haste comes with earthbent
        addCounters(c.s, id, '+1/+1', 3);
        untap(c.s, id);
      }, { targets: [{ ...T.where('Up to one target noncreature land you control', (s, o, p) => o.controller === p && chars(s, o).types.includes('Land') && !chars(s, o).types.includes('Creature')), min: 0, max: 1 }] }),
      loyalty(-8, 'You get an emblem with "Lands you control have indestructible." Search your library for any number of Forest cards, put them onto the battlefield tapped, then shuffle.', (c) => {
        const lib = c.s.players[c.controller].library;
        const options = lib.filter((id) => hasSubtype(c.s.objects[id], 'Forest'));
        const picks = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put any number of Forest cards onto the battlefield tapped', options, min: 0, max: options.length, reveal: [...lib] });
        for (const id of picks) moveObject(c.s, id, 'battlefield', { controller: c.controller, tapped: true });
        shuffle(c.s, lib);
        giveEmblem(c.s, c.controller, 'emblem-nissa');
      }),
    ],
  }),
  vintageCard('msc-433', { // The Fantasticar
    triggers: [
      { text: 'Whenever you cast a noncreature spell, you may have The Fantasticar become an artifact creature until end of turn.', optional: 'Make The Fantasticar an artifact creature until end of turn?',
        on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && !e.types.includes('Creature'),
        resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'types', objs: [c.sourceId], addTypes: ['Creature'], until: 'eot', timestamp: c.s.timestamp++ }); } },
      { text: 'Whenever you cast your fourth noncreature spell each turn, you may sacrifice The Fantasticar. If you do, create four 4/4 colorless Construct artifact creature tokens with flying and haste.', optional: 'Sacrifice The Fantasticar for four 4/4 Constructs?',
        on: (s, e, self) => e.kind === 'cast' && e.controller === self.controller && !e.types.includes('Creature') && s.turnLog.filter((x) => x.kind === 'cast' && x.controller === self.controller && !x.types.includes('Creature')).length === 4,
        resolve: (c) => { if (!exists(c.s, c.sourceId, 'battlefield')) return; sacrifice(c.s, c.sourceId); makeTokens(c.s, 'token-construct-44-fh', c.controller, 4); } },
    ],
  }),
  vintageCard('plst-uma-254', { // Urborg, Tomb of Yawgmoth
    statics: [{ text: 'Each land is a Swamp in addition to its other land types.', layer: 4, affects: (s, _self, o) => o.zone === 'battlefield' && chars(s, o).types.includes('Land'), apply: (c) => { if (!c.subtypes.includes('Swamp')) c.subtypes.push('Swamp'); } }],
    // Being a Swamp gives it (and every other land) "{T}: Add {B}." (basic land types' abilities: activatedOf).
  }),
  vintageCard('spm-180', { // Multiversal Passage
    asEnters: (c) => {
      const types = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
      const pick = types[c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a basic land type', options: types })] ?? 'Island';
      const o = c.s.objects[c.sourceId];
      o.extraSubtypes = [...(o.extraSubtypes ?? []), pick];
      const pay = c.s.players[c.controller].life > 2 && c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Pay 2 life to have it enter untapped?' });
      if (pay) loseLife(c.s, c.controller, 2); else o.tapped = true;
    },
    // "This land is the chosen type": that basic land type gives it its mana ability (activatedOf).
  }),
  vintageCard('pdsk-42p', { // Abhorrent Oculus
    additionalCost: { sacrifice: { count: 6, zone: 'graveyard', prompt: 'Exile six cards from your graveyard', filter: () => true } },
    triggers: [{ text: "At the beginning of each opponent's upkeep, manifest dread.",
      on: (_s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active !== self.controller,
      resolve: (c) => {
        const top = c.s.players[c.controller].library.slice(0, 2);
        if (!top.length) return;
        const [pick] = top.length === 1 ? top : c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Manifest dread: put one face down onto the battlefield as a 2/2', options: top, min: 1, max: 1, reveal: top });
        for (const id of top) if (id !== pick) moveObject(c.s, id, 'graveyard');
        if (pick !== undefined) moveObject(c.s, pick, 'battlefield', { controller: c.controller, faceDown: true });
      } }],
  }),
  vintageCard('dmu-383', { // Anointed Peacekeeper
    spellCostReduction: (_s, self, caster, spell) => (caster !== self.controller && self.memory?.chosenName === spell.name ? -2 : 0),
    abilityDiscount: (s, self, source, ab) => (!ab.mana && self.memory?.chosenName !== undefined && chars(s, source).name === self.memory.chosenName ? -2 : 0),
    asEnters: (c) => {
      const p = opponent(c.controller);
      const hand = [...c.s.players[p].hand];
      c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: "Look at your opponent's hand", options: [], min: 0, max: 0, reveal: hand });
      const names = [...new Set(hand.map((id) => getDef(c.s.objects[id].def).name))].sort();
      if (!names.length) return;
      const name = names[c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a card name', options: names })] ?? names[0];
      const o = c.s.objects[c.sourceId];
      o.memory = { ...(o.memory ?? {}), chosenName: name };
      log(c.s, `Anointed Peacekeeper names ${name}`);
    },
  }),
  vintageCard('tla-326', { // Badgermole Cub
    extraManaOnTap: (s, _self, tapped) => (isCreatureObj(s, tapped) ? 'G' : undefined),
    triggers: [etb('When this creature enters, earthbend 1.', (c) => {
      const t = firstObj(c);
      if (t === undefined || !exists(c.s, t, 'battlefield')) return;
      const o = obj(c.s, t);
      o.memory = { ...(o.memory ?? {}), earthbent: 1, earthbendTimestamp: c.s.timestamp++ };
      addCounters(c.s, t, '+1/+1', 1);
    }, { targets: [T.where('Target land you control', (s, o, p) => o.controller === p && chars(s, o).types.includes('Land'))] })],
  }),
  vintageCard('iko-233', { // Zirda, the Dawnwaker
    companion: COMPANIONS.zirda.companion,
    abilityDiscount: (_s, self, source, ab) => (!ab.mana && (source.zone === 'battlefield' ? source.controller : source.owner) === self.controller ? 2 : 0),
    activated: [{ text: "{1}, {T}: Target creature can't block this turn.", cost: { mana: '{1}', tap: true }, targets: [T.creature()],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) { const o = obj(c.s, id); o.memory = { ...(o.memory ?? {}), cantBlockTurn: c.s.turn }; } } }],
  }),
];

register(...BATCH8_TOKENS, ...BATCH8, ...PREPARED_SPELLS);
void dealDamage; void draw; void landEnters; void enteredId;
