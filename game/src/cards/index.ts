// Card definitions. Keys are the site's card ids ("{set}-{collector number}"); basics and tokens use their own keys.
// Session 1 covers basics, tokens and a first slice of Tim's and Eric's decks.
import type { CardDef } from '../engine/def';
import {
  addCounters, addMana, amass, chooseAndDiscard, creaturesOf, dealDamage, destroy, discard, draw,
  firstObj, gainLife, grant, loseLife, makeTokens, pump, scry, surveil, T,
} from '../engine/effects';
import { register } from '../engine/registry';
import { chars, exists, obj, on, opponent, snapshot } from '../engine/state';
import type { ManaType, ObjId } from '../engine/types';

const basic = (key: string, name: string, m: ManaType): CardDef => ({
  key, name, types: ['Land'], subtypes: [name], supertypes: ['Basic'],
  activated: [{ text: `{T}: Add {${m}}.`, cost: { tap: true }, mana: { produce: [m] } }],
});

export const BASICS = {
  W: 'basic-plains', U: 'basic-island', B: 'basic-swamp', R: 'basic-mountain', G: 'basic-forest',
} as const;

const tokens: CardDef[] = [
  {
    key: 'token-treasure', name: 'Treasure', token: true, types: ['Artifact'], subtypes: ['Treasure'],
    activated: [{ text: '{T}, Sacrifice this token: Add one mana of any color.', cost: { tap: true, sacrificeSelf: true }, mana: { produce: 'any' } }],
  },
  { key: 'token-human-soldier', name: 'Human Soldier', token: true, types: ['Creature'], subtypes: ['Human', 'Soldier'], colors: ['W'], power: 1, toughness: 1 },
  { key: 'token-army', name: 'Army', token: true, types: ['Creature'], subtypes: ['Army'], colors: ['B'], power: 0, toughness: 0 },
];

const cards: CardDef[] = [
  basic(BASICS.W, 'Plains', 'W'),
  basic(BASICS.U, 'Island', 'U'),
  basic(BASICS.B, 'Swamp', 'B'),
  basic(BASICS.R, 'Mountain', 'R'),
  basic(BASICS.G, 'Forest', 'G'),

  // ---- Tim: Goblins & Artifacts ----
  {
    key: 'iko-8', name: 'Daysquad Marshal', cost: '{3}{W}', types: ['Creature'], subtypes: ['Human', 'Soldier'], power: 3, toughness: 2,
    text: 'When this creature enters, create a 1/1 white Human Soldier creature token.',
    triggers: [{ text: 'ETB: create a 1/1 Human Soldier', on: on.selfEnters, resolve: (c) => void makeTokens(c.s, 'token-human-soldier', c.controller) }],
  },
  {
    key: 'hob-100', name: 'Goblin-town Flunkies', cost: '{1}{R}', types: ['Creature'], subtypes: ['Goblin', 'Soldier'], power: 2, toughness: 1,
    keywords: ['haste'], text: 'Haste. When this creature enters, amass Goblins 1.',
    triggers: [{ text: 'ETB: amass Goblins 1', on: on.selfEnters, resolve: (c) => amass(c, 'Goblin', 1) }],
  },
  {
    key: 'spm-65', name: "Scorpion's Sting", cost: '{1}{B}', types: ['Instant'],
    text: 'Target creature gets -3/-3 until end of turn.',
    spell: { targets: [T.creature()], resolve: (c) => pump(c.s, [firstObj(c)!], -3, -3) },
  },
  {
    key: 'eoe-156', name: 'Rig for War', cost: '{1}{R}', types: ['Instant'],
    text: 'Target creature gets +3/+0 and gains reach and first strike until end of turn.',
    spell: {
      targets: [T.creature()],
      resolve: (c) => {
        const id = firstObj(c)!;
        pump(c.s, [id], 3, 0);
        grant(c.s, [id], ['reach', 'first strike']);
      },
    },
  },
  {
    key: 'hob-20', name: 'Magnificent End', cost: '{4}{W}', types: ['Instant'],
    text: 'This spell costs {3} less to cast if it targets a tapped creature. Magnificent End deals 5 damage to target creature.',
    costReduction: (s, _p, targets) => {
      const t = targets[0]?.[0];
      return t?.kind === 'object' && s.objects[t.id]?.tapped ? 3 : 0;
    },
    spell: { targets: [T.creature()], resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'object', id: firstObj(c)! }, 5) },
  },
  {
    key: '2xm-237', name: 'Cathodion', cost: '{3}', types: ['Artifact', 'Creature'], subtypes: ['Construct'], power: 3, toughness: 3,
    text: 'When this creature dies, add {C}{C}{C}.',
    triggers: [{ text: 'Dies: add {C}{C}{C}', lookBack: true, on: on.selfDies, resolve: (c) => addMana(c.s, c.controller, 'C', 3) }],
  },
  {
    key: 'fdn-252', name: 'Gleaming Barrier', cost: '{2}', types: ['Artifact', 'Creature'], subtypes: ['Wall'], power: 0, toughness: 4,
    keywords: ['defender'], text: 'Defender. When this creature dies, create a Treasure token.',
    triggers: [{ text: 'Dies: create a Treasure', lookBack: true, on: on.selfDies, resolve: (c) => void makeTokens(c.s, 'token-treasure', c.controller) }],
  },
  {
    key: 'hob-1', name: 'Long-Bodied Grey Dog', cost: '{3}', types: ['Creature'], subtypes: ['Dog'], power: 2, toughness: 3,
    keywords: ['flash', 'reach'], text: 'Flash. Reach. When this creature enters, create a tapped Treasure token.',
    triggers: [{ text: 'ETB: create a tapped Treasure', on: on.selfEnters, resolve: (c) => void makeTokens(c.s, 'token-treasure', c.controller, 1, { tapped: true }) }],
  },
  {
    key: 'woe-249', name: 'Prophetic Prism', cost: '{2}', types: ['Artifact'],
    text: 'When this artifact enters, draw a card. {1}, {T}: Add one mana of any color.',
    triggers: [{ text: 'ETB: draw a card', on: on.selfEnters, resolve: (c) => draw(c.s, c.controller) }],
    activated: [{ text: '{1}, {T}: Add one mana of any color.', cost: { tap: true, mana: '{1}' }, mana: { produce: 'any' } }],
  },
  {
    key: 'hob-173', name: "Giant's Boulder", cost: '{1}', types: ['Artifact'],
    text: 'When this artifact enters, scry 2. {1}, {T}: Add one mana of any color. {7}, {T}, Sacrifice this artifact: Destroy target permanent.',
    triggers: [{ text: 'ETB: scry 2', on: on.selfEnters, resolve: (c) => scry(c, 2) }],
    activated: [
      { text: '{1}, {T}: Add one mana of any color.', cost: { tap: true, mana: '{1}' }, mana: { produce: 'any' } },
      { text: '{7}, {T}, Sacrifice: Destroy target permanent.', cost: { tap: true, mana: '{7}', sacrificeSelf: true }, targets: [T.permanent()], resolve: (c) => destroy(c.s, firstObj(c)!) },
    ],
  },
  {
    key: 'c21-245', name: 'Ichor Wellspring', cost: '{2}', types: ['Artifact'],
    text: 'When this artifact enters or is put into a graveyard from the battlefield, draw a card.',
    triggers: [
      { text: 'ETB: draw a card', on: on.selfEnters, resolve: (c) => draw(c.s, c.controller) },
      { text: 'To graveyard: draw a card', lookBack: true, on: on.selfDies, resolve: (c) => draw(c.s, c.controller) },
    ],
  },
  {
    key: 'msc-774', name: 'Selfless Police Captain', cost: '{1}{W}', types: ['Creature'], subtypes: ['Human', 'Detective'], power: 1, toughness: 1,
    entersWithCounters: { '+1/+1': 1 },
    text: 'This creature enters with a +1/+1 counter on it. When this creature leaves the battlefield, put its +1/+1 counters on target creature you control.',
    triggers: [{
      text: 'Leaves: move its +1/+1 counters', lookBack: true, on: on.selfLeaves, targets: [T.creatureYouControl()],
      resolve: (c) => {
        const n = c.event?.kind === 'zoneChange' ? c.event.obj.counters['+1/+1'] ?? 0 : 0;
        addCounters(c.s, firstObj(c)!, '+1/+1', n);
      },
    }],
  },
  {
    key: 'rtr-99', name: 'Lobber Crew', cost: '{2}{R}', types: ['Creature'], subtypes: ['Goblin', 'Warrior'], power: 0, toughness: 4,
    keywords: ['defender'], text: 'Defender. {T}: This creature deals 1 damage to each opponent. Whenever you cast a multicolored spell, untap this creature.',
    activated: [{ text: '{T}: 1 damage to each opponent', cost: { tap: true }, resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'player', id: opponent(c.controller) }, 1) }],
    triggers: [{
      text: 'Multicolored spell: untap', on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && e.colors.length >= 2,
      resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) obj(c.s, c.sourceId).tapped = false; },
    }],
  },
  {
    key: 'hob-11', name: 'Eagle of the Great Shelf', cost: '{4}{W}', types: ['Creature'], subtypes: ['Bird', 'Soldier'], power: 3, toughness: 3,
    keywords: ['flying'], text: 'Flying. Whenever this creature attacks, it gets +1/+1 until end of turn for each other creature you control.',
    triggers: [{
      text: 'Attacks: +1/+1 per other creature', on: on.selfAttacks,
      resolve: (c) => {
        if (!exists(c.s, c.sourceId, 'battlefield')) return;
        const n = creaturesOf(c.s, c.controller).filter((id) => id !== c.sourceId).length;
        pump(c.s, [c.sourceId], n, n);
      },
    }],
  },

  // ---- Eric: Doc Elrond ----
  {
    key: 'hob-62', name: "Bilbo's Deadly Slice", cost: '{1}{B}{B}', types: ['Instant'],
    text: 'Destroy target creature.',
    spell: { targets: [T.creature()], resolve: (c) => destroy(c.s, firstObj(c)!) },
  },
  {
    key: 'hob-126', name: 'Gigantic Big Bear', cost: '{5}{G}{G}', types: ['Creature'], subtypes: ['Bear'], power: 7, toughness: 7,
    keywords: ["can't be countered", 'hexproof', 'haste'], text: "This spell can't be countered. Hexproof, haste.",
  },
  {
    key: 'tdm-85', name: 'Nightblade Brigade', cost: '{2}{B}', types: ['Creature'], subtypes: ['Goblin', 'Soldier'], power: 1, toughness: 3,
    keywords: ['deathtouch'], text: 'Deathtouch. Mobilize 1 (not yet implemented). When this creature enters, surveil 1.',
    triggers: [{ text: 'ETB: surveil 1', on: on.selfEnters, resolve: (c) => surveil(c, 1) }],
  },
  {
    key: 'hob-85', name: 'Stony-Voiced Goblins', cost: '{1}{B}', types: ['Creature'], subtypes: ['Goblin', 'Bard'], power: 2, toughness: 1,
    text: 'When this creature enters, each opponent discards a card.',
    triggers: [{ text: 'ETB: each opponent discards a card', on: on.selfEnters, resolve: (c) => chooseAndDiscard(c, opponent(c.controller), 1) }],
  },
  {
    key: 'fdn-181', name: 'Pilfer', cost: '{1}{B}', types: ['Sorcery'],
    text: 'Target opponent reveals their hand. You choose a nonland card from it. That player discards that card.',
    spell: {
      targets: [T.opponent()],
      resolve: (c) => {
        const opp = opponent(c.controller);
        const hand = c.s.players[opp].hand;
        const nonland = hand.filter((id) => !chars(c.s, obj(c.s, id)).types.includes('Land'));
        const pick = c.ask<ObjId[]>(c.controller, {
          kind: 'objects', prompt: 'Choose a nonland card to discard', options: nonland, min: nonland.length ? 1 : 0, max: nonland.length ? 1 : 0, reveal: [...hand],
        });
        for (const id of pick) discard(c.s, id);
      },
    },
  },
  {
    key: 'spm-137', name: 'Morbius the Living Vampire', cost: '{2}{U}{B}', types: ['Creature'], subtypes: ['Vampire', 'Scientist', 'Villain'], supertypes: ['Legendary'],
    power: 3, toughness: 1, keywords: ['flying', 'vigilance', 'lifelink'],
    text: 'Flying, vigilance, lifelink. (Graveyard ability not yet implemented.)',
  },
  {
    key: 'spm-62', name: 'Risky Research', cost: '{2}{B}', types: ['Sorcery'],
    text: 'Surveil 2, then draw two cards. You lose 2 life.',
    spell: { resolve: (c) => { surveil(c, 2); draw(c.s, c.controller, 2); loseLife(c.s, c.controller, 2); } },
  },
  {
    key: 'iko-77', name: 'Bushmeat Poacher', cost: '{3}{B}', types: ['Creature'], subtypes: ['Human', 'Soldier'], power: 2, toughness: 3,
    text: "{1}, {T}, Sacrifice another creature: You gain life equal to the sacrificed creature's toughness. Draw a card.",
    activated: [{
      text: '{1}, {T}, Sacrifice another creature: gain life, draw',
      cost: { tap: true, mana: '{1}', sacrifice: { count: 1, prompt: 'Sacrifice another creature', filter: (s, o) => chars(s, o).types.includes('Creature') } },
      resolve: (c) => { gainLife(c.s, c.controller, Math.max(0, c.item?.extra?.sacrificedToughness ?? 0)); draw(c.s, c.controller); },
    }],
  },
];

/** Source snapshot for damage/lifelink, whether the source is still around or not. */
function srcSnap(c: Parameters<NonNullable<CardDef['spell']>['resolve']>[0]) {
  const src = c.source;
  return 'tapped' in src ? snapshot(c.s, src) : src;
}

register(...tokens, ...cards);

