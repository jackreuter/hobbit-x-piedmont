// Card definitions. Keys are the site's card ids ("{set}-{collector number}"); basics and tokens
// use their own keys. Names, costs, types, power/toughness, keywords and text come from
// data.json (generated from Scryfall by scripts/card_data.py) — card code only adds behaviour.
import type { ActivatedDef, CardDef, Chars, Ctx, StaticDef } from '../engine/def';
import {
  addCounters, addMana, amass, attach, atNextEndStep, chooseAndDiscard, counterItem, creaturesOf, dealDamage,
  destroy, discard, draw, exile, firstObj, flicker, gainLife, grant, landsOf, loot, loseLife, makeTokens,
  mayPlayFromExile, pump, recruit, removeAllCounters, scry, searchLibrary, stackItemFor, surveil, T, tap, untap,
} from '../engine/effects';
import { getDef, register } from '../engine/registry';
import { randInt, shuffle } from '../engine/rng';
import { chars, exists, moveObject, obj, on, opponent, snapshot } from '../engine/state';
import type { GameObject, GameState, ManaType, ObjId, PlayerId, Snapshot } from '../engine/types';
import data from './data.json';

interface CardData {
  name: string; cost: string; types: CardDef['types']; subtypes: string[]; supertypes: string[];
  text: string; keywords: string[]; image: string; power?: number; toughness?: number;
}
const DATA = data as Record<string, CardData>;

/** A card from Scryfall data plus its behaviour. */
function card(key: string, behaviour: Partial<CardDef> = {}): CardDef {
  const d = DATA[key];
  if (!d) throw new Error(`no Scryfall data for ${key}; add it to scripts/card-ids.txt and rerun card_data.py`);
  return {
    key, name: d.name, cost: d.cost || undefined, types: d.types, subtypes: d.subtypes, supertypes: d.supertypes,
    power: d.power, toughness: d.toughness, text: d.text, image: d.image,
    ...behaviour,
    keywords: [...(d.keywords as CardDef['keywords'] & object), ...(behaviour.keywords ?? [])],
  };
}

// ---------- shared pieces ----------

/** Subtype check on printed types (safe to use inside static abilities). */
const hasSubtype = (o: GameObject, t: string) => (getDef(o.def).subtypes ?? []).includes(t) || (o.extraSubtypes ?? []).includes(t);
const controls = (s: GameState, p: PlayerId, pred: (o: GameObject) => boolean) =>
  s.battlefield.map((id) => s.objects[id]).filter((o) => o.controller === p && pred(o));

function srcSnap(c: Ctx): Snapshot {
  const src = c.source;
  return 'tapped' in src ? snapshot(c.s, src as GameObject) : src;
}

const equip = (cost: string): ActivatedDef => ({
  text: `Equip ${cost}`, cost: { mana: cost }, sorcery: true, targets: [T.creatureYouControl()],
  resolve: (c) => attach(c.s, c.sourceId, firstObj(c)!),
});

const equipped = (power: number, toughness: number, more?: (c: Chars) => void): StaticDef => ({
  text: `Equipped creature gets +${power}/+${toughness}`, layer: '7c',
  affects: (_s, self, o) => self.attachedTo === o.id,
  apply: (c) => {
    c.power += power;
    c.toughness += toughness;
    more?.(c);
  },
});

const cycling = (cost: string): ActivatedDef => ({
  text: `Cycling ${cost}`, zone: 'hand', cost: { mana: cost, discardSelf: true }, cycling: true,
  resolve: (c) => draw(c.s, c.controller),
});

const mana = (...produce: ManaType[]): ActivatedDef => ({
  text: `{T}: Add ${produce.map((m) => `{${m}}`).join(' or ')}.`, cost: { tap: true }, mana: { produce },
});

const castThisTurn = (s: GameState, p: PlayerId) => s.turnLog.filter((e) => e.kind === 'cast' && e.controller === p);

/** Put all of a dead creature's counters on the chosen target (Host of the Hereafter). */
function moveCounters(c: Ctx): void {
  const t = firstObj(c);
  if (t === undefined || c.event?.kind !== 'zoneChange') return;
  for (const [k, n] of Object.entries(c.event.obj.counters)) addCounters(c.s, t, k, n);
}

// ---------- basics and tokens ----------

const basic = (key: string, name: string, m: ManaType): CardDef => ({
  key, name, types: ['Land'], subtypes: [name], supertypes: ['Basic'], activated: [mana(m)],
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
  { key: 'token-warrior', name: 'Warrior', token: true, types: ['Creature'], subtypes: ['Warrior'], colors: ['R'], power: 1, toughness: 1 },
];

// ---------- Tim: Goblins & Artifacts ----------

const tim: CardDef[] = [
  card('hob-173', { // Giant's Boulder
    triggers: [{ text: 'When this enters, scry 2.', on: on.selfEnters, resolve: (c) => scry(c, 2) }],
    activated: [
      { text: '{1}, {T}: Add one mana of any color.', cost: { tap: true, mana: '{1}' }, mana: { produce: 'any' } },
      { text: '{7}, {T}, Sacrifice: Destroy target permanent.', cost: { tap: true, mana: '{7}', sacrificeSelf: true }, targets: [T.permanent()], resolve: (c) => destroy(c.s, firstObj(c)!) },
    ],
  }),
  card('hob-11', { // Eagle of the Great Shelf
    triggers: [{
      text: 'Whenever this attacks, it gets +1/+1 for each other creature you control.', on: on.selfAttacks,
      resolve: (c) => {
        if (!exists(c.s, c.sourceId, 'battlefield')) return;
        const n = creaturesOf(c.s, c.controller).filter((id) => id !== c.sourceId).length;
        pump(c.s, [c.sourceId], n, n);
      },
    }],
  }),
  card('hob-90', { // Burn, Burn, Tree and Fern
    saga: [
      { at: [1], text: 'This Saga deals 6 damage to target creature an opponent controls.', targets: [T.creatureOpponentControls()], resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'object', id: firstObj(c)! }, 6) },
      { at: [2], text: 'Destroy target artifact an opponent controls.', targets: [T.artifactOpponentControls()], resolve: (c) => destroy(c.s, firstObj(c)!) },
      { at: [3, 4], text: 'Add {R}.', resolve: (c) => addMana(c.s, c.controller, 'R') },
    ],
  }),
  card('iko-136', { // Shredded Sails
    spell: {
      modes: [
        { text: 'Destroy target artifact.', targets: [T.where('Target artifact', (s, o) => chars(s, o).types.includes('Artifact'))], resolve: (c) => destroy(c.s, firstObj(c)!) },
        { text: '4 damage to target creature with flying.', targets: [T.where('Target creature with flying', (s, o) => chars(s, o).types.includes('Creature') && chars(s, o).keywords.has('flying'))], resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'object', id: firstObj(c)! }, 4) },
      ],
    },
    activated: [cycling('{2}')],
  }),
  card('hob-98', { // Getaway Barrel
    triggers: [{
      text: 'When this is put into a graveyard from the battlefield, put a random creature from your top 13 onto the battlefield.',
      lookBack: true, on: on.selfDies,
      resolve: (c) => {
        const lib = c.s.players[c.controller].library;
        const top = lib.slice(0, 13);
        const creatures = top.filter((id) => chars(c.s, obj(c.s, id)).types.includes('Creature'));
        let rest = top;
        if (creatures.length) {
          const pick = creatures[randInt(c.s, creatures.length)];
          rest = top.filter((id) => id !== pick);
          moveObject(c.s, pick, 'battlefield', { controller: c.controller });
        }
        shuffle(c.s, rest);
        const remaining = lib.filter((id) => !rest.includes(id));
        lib.splice(0, lib.length, ...remaining, ...rest);
      },
    }],
  }),
  card('hob-172', { // Dwarven Mattock
    triggers: [{
      text: 'When this enters, attach it to target Dwarf you control.', on: on.selfEnters,
      targets: [T.where('Target Dwarf you control', (s, o, ctl) => o.controller === ctl && chars(s, o).types.includes('Creature') && hasSubtype(o, 'Dwarf'))],
      resolve: (c) => attach(c.s, c.sourceId, firstObj(c)!),
    }],
    statics: [equipped(2, 2, (ch) => { ch.ward = Math.max(ch.ward, 1); })],
    activated: [equip('{3}')],
  }),
  card('hob-112', { // Snowslope Hunter
    activated: [{
      text: 'Sacrifice another creature or artifact: Exile the top card of your library. You may play it until the end of your next turn.',
      cost: { sacrifice: { count: 1, prompt: 'Sacrifice another creature or artifact', filter: (s, o) => chars(s, o).types.includes('Creature') || chars(s, o).types.includes('Artifact') } },
      condition: (s, self) => s.active === self.controller, oncePerTurn: true,
      resolve: (c) => {
        const top = c.s.players[c.controller].library[0];
        if (top === undefined) return;
        const id = moveObject(c.s, top, 'exile');
        if (id !== null) mayPlayFromExile(c.s, id, c.controller, c.s.turn + 2);
      },
    }],
  }),
  card('hob-180', { // Well-Worn Spatula
    triggers: [{ text: 'When this enters, you gain 2 life.', on: on.selfEnters, resolve: (c) => gainLife(c.s, c.controller, 2) }],
    statics: [equipped(1, 1)],
    activated: [equip('{1}')],
  }),
  card('hob-88', { // Bombur, Gentle Dreamer
    storied: true,
    statics: [{
      text: "Doesn't untap unless you have an enduring story.", layer: 6,
      affects: (_s, self, o) => self.id === o.id,
      apply: (c, s, self) => { if (!s.players[self.controller].enduringStory) c.noUntap = true; },
    }],
  }),
  card('lci-163', { // Rumbling Rockslide
    spell: { targets: [T.creature()], resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'object', id: firstObj(c)! }, landsOf(c.s, c.controller).length) },
  }),
  card('hob-92', { // Desert Were-Worm
    statics: [{
      text: '+2/+0 for each Mountain you control.', layer: '7c',
      affects: (_s, self, o) => self.id === o.id,
      apply: (c, s, self) => { c.power += 2 * controls(s, self.controller, (o) => hasSubtype(o, 'Mountain')).length; },
    }],
    triggers: [{
      text: 'Attack with total power 12+ for the first time each turn: untap attackers, additional combat phase.',
      oncePerTurn: true,
      on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.totalPower >= 12,
      resolve: (c) => {
        for (const id of c.s.combat?.attackers ?? []) untap(c.s, id);
        c.s.extraCombats++;
      },
    }],
  }),
  card('hob-185', { // Iron Hills
    entersTapped: true,
    activated: [
      mana('R', 'W'),
      {
        text: '{2}{R}{W}, {T}, Sacrifice: two +1/+1 counters on target Dwarf you control.', sorcery: true,
        cost: { tap: true, mana: '{2}{R}{W}', sacrificeSelf: true },
        targets: [T.where('Target Dwarf you control', (s, o, ctl) => o.controller === ctl && chars(s, o).types.includes('Creature') && hasSubtype(o, 'Dwarf'))],
        resolve: (c) => addCounters(c.s, firstObj(c)!, '+1/+1', 2),
      },
    ],
  }),
  card('hob-181', { // Elven Passage
    activated: [{
      text: '{T}, Pay 1 life, Sacrifice: search for a basic land, put it onto the battlefield tapped. You may behold an Elf to untap it.',
      cost: { tap: true, payLife: 1, sacrificeSelf: true },
      resolve: (c) => {
        const id = searchLibrary(c, c.controller, 'Search for a basic land card', (o) => {
          const d = DATA[o.def];
          return o.def.startsWith('basic-') || (!!d && d.types.includes('Land') && d.supertypes.includes('Basic'));
        });
        if (id === undefined) return;
        const land = moveObject(c.s, id, 'battlefield', { controller: c.controller, tapped: true });
        const elves = [
          ...controls(c.s, c.controller, (o) => hasSubtype(o, 'Elf')).map((o) => o.id),
          ...c.s.players[c.controller].hand.filter((h) => hasSubtype(obj(c.s, h), 'Elf')),
        ];
        if (!elves.length || land === null) return;
        const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Behold an Elf to untap the land? (optional)', options: elves, min: 0, max: 1 });
        if (pick.length) untap(c.s, land);
      },
    }],
  }),
  card('iko-8', { // Daysquad Marshal
    triggers: [{ text: 'When this enters, create a 1/1 Human Soldier.', on: on.selfEnters, resolve: (c) => void makeTokens(c.s, 'token-human-soldier', c.controller) }],
  }),
  card('hob-100', { // Goblin-town Flunkies
    triggers: [{ text: 'When this enters, amass Goblins 1.', on: on.selfEnters, resolve: (c) => amass(c, 'Goblin', 1) }],
  }),
  card('spm-65', { // Scorpion's Sting
    spell: { targets: [T.creature()], resolve: (c) => pump(c.s, [firstObj(c)!], -3, -3) },
  }),
  card('eoe-156', { // Rig for War
    spell: {
      targets: [T.creature()],
      resolve: (c) => {
        const id = firstObj(c)!;
        pump(c.s, [id], 3, 0);
        grant(c.s, [id], ['reach', 'first strike']);
      },
    },
  }),
  card('hob-20', { // Magnificent End
    costReduction: (s, _p, targets) => {
      const t = targets[0]?.[0];
      return t?.kind === 'object' && s.objects[t.id]?.tapped ? 3 : 0;
    },
    spell: { targets: [T.creature()], resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'object', id: firstObj(c)! }, 5) },
  }),
  card('2xm-237', { // Cathodion
    triggers: [{ text: 'When this dies, add {C}{C}{C}.', lookBack: true, on: on.selfDies, resolve: (c) => addMana(c.s, c.controller, 'C', 3) }],
  }),
  card('fdn-252', { // Gleaming Barrier
    triggers: [{ text: 'When this dies, create a Treasure.', lookBack: true, on: on.selfDies, resolve: (c) => void makeTokens(c.s, 'token-treasure', c.controller) }],
  }),
  card('hob-1', { // Long-Bodied Grey Dog
    triggers: [{ text: 'When this enters, create a tapped Treasure.', on: on.selfEnters, resolve: (c) => void makeTokens(c.s, 'token-treasure', c.controller, 1, { tapped: true }) }],
  }),
  card('woe-249', { // Prophetic Prism
    triggers: [{ text: 'When this enters, draw a card.', on: on.selfEnters, resolve: (c) => draw(c.s, c.controller) }],
    activated: [{ text: '{1}, {T}: Add one mana of any color.', cost: { tap: true, mana: '{1}' }, mana: { produce: 'any' } }],
  }),
  card('c21-245', { // Ichor Wellspring
    triggers: [
      { text: 'When this enters, draw a card.', on: on.selfEnters, resolve: (c) => draw(c.s, c.controller) },
      { text: 'When this is put into a graveyard from the battlefield, draw a card.', lookBack: true, on: on.selfDies, resolve: (c) => draw(c.s, c.controller) },
    ],
  }),
  card('msc-774', { // Selfless Police Captain
    entersWithCounters: { '+1/+1': 1 },
    triggers: [{
      text: 'When this leaves the battlefield, put its +1/+1 counters on target creature you control.',
      lookBack: true, on: on.selfLeaves, targets: [T.creatureYouControl()],
      resolve: (c) => {
        const n = c.event?.kind === 'zoneChange' ? c.event.obj.counters['+1/+1'] ?? 0 : 0;
        addCounters(c.s, firstObj(c)!, '+1/+1', n);
      },
    }],
  }),
  card('rtr-99', { // Lobber Crew
    activated: [{ text: '{T}: 1 damage to each opponent.', cost: { tap: true }, resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'player', id: opponent(c.controller) }, 1) }],
    triggers: [{
      text: 'Whenever you cast a multicolored spell, untap this.',
      on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && e.colors.length >= 2,
      resolve: (c) => untap(c.s, c.sourceId),
    }],
  }),
];

// ---------- Eric: Doc Elrond ----------

const eric: CardDef[] = [
  card('hob-36', { // Elrond, Moon-Reader
    triggers: [{
      text: 'Whenever you activate an ability of a creature, draw a card. (Once each turn.)', oncePerTurn: true,
      on: (_s, e, self) => e.kind === 'activated' && e.controller === self.controller && e.creature,
      resolve: (c) => draw(c.s, c.controller),
    }],
    activated: [{
      text: '{5}{U}{U}: Exile up to two other target nonland permanents you control; return them at the next end step.',
      cost: { mana: '{5}{U}{U}' },
      targets: [T.where('Up to two other nonland permanents you control', (s, o, ctl, src) => o.controller === ctl && o.id !== src && !chars(s, o).types.includes('Land'), { min: 0, max: 2 })],
      resolve: (c) => flicker(c, c.targets[0].map((t) => t.id as ObjId)),
    }],
  }),
  card('cmm-131', { // Vizier of Tumbling Sands
    activated: [
      { text: '{T}: Untap another target permanent.', cost: { tap: true }, targets: [T.where('Another target permanent', (_s, o, _c, src) => o.id !== src)], resolve: (c) => untap(c.s, firstObj(c)!) },
      cycling('{1}{U}'),
    ],
    triggers: [{ text: 'When you cycle this card, untap target permanent.', onCycle: true, on: () => false, targets: [T.permanent()], resolve: (c) => untap(c.s, firstObj(c)!) }],
  }),
  card('acr-30', { // Restart Sequence
    altCosts: [{
      name: 'freerunning', cost: '{1}{B}',
      condition: (s, p) => s.turnLog.some((e) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && e.source.controller === p && e.source.subtypes.includes('Assassin')),
    }],
    spell: {
      targets: [{ prompt: 'Target creature card in your graveyard', zone: 'graveyard', filter: (s, t, ctl) => t.kind === 'object' && s.objects[t.id]?.owner === ctl && chars(s, obj(s, t.id)).types.includes('Creature') }],
      resolve: (c) => void moveObject(c.s, firstObj(c)!, 'battlefield', { controller: c.controller }),
    },
  }),
  card('iko-50', { // Facet Reader
    activated: [{ text: '{1}, {T}: Draw a card, then discard a card.', cost: { tap: true, mana: '{1}' }, resolve: (c) => void loot(c) }],
  }),
  card('hob-54', { // Roll-Roll-Roll-Roll
    saga: [{
      at: [1, 2, 3, 4], text: 'Exile up to one target creature or land you control; return it at the next end step.',
      targets: [T.where('Up to one creature or land you control', (s, o, ctl) => o.controller === ctl && (chars(s, o).types.includes('Creature') || chars(s, o).types.includes('Land')), { min: 0, max: 1 })],
      resolve: (c) => flicker(c, c.targets[0].map((t) => t.id as ObjId)),
    }],
  }),
  card('akh-69', { // Seeker of Insight
    activated: [{
      text: "{T}: Draw a card, then discard a card. Activate only if you've cast a noncreature spell this turn.", cost: { tap: true },
      condition: (s, self) => castThisTurn(s, self.controller).some((e) => e.kind === 'cast' && !e.types.includes('Creature')),
      resolve: (c) => void loot(c),
    }],
  }),
  card('hob-168', { // Thranduil's Company
    extraLands: (s, self) => (controls(s, self.controller, (o) => o.id !== self.id && hasSubtype(o, 'Elf')).length ? 1 : 0),
    triggers: [{
      text: 'Landfall — two +1/+1 counters on target creature you control; it gains vigilance until end of turn.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && e.obj.types.includes('Land') && s.objects[e.newId]?.controller === self.controller,
      targets: [T.creatureYouControl()],
      resolve: (c) => {
        const id = firstObj(c)!;
        addCounters(c.s, id, '+1/+1', 2);
        grant(c.s, [id], ['vigilance']);
      },
    }],
  }),
  card('iko-86', { // Duskfang Mentor
    triggers: [{
      text: 'When this enters, put a lifelink counter on target non-Human creature you control.', on: on.selfEnters,
      targets: [T.where('Target non-Human creature you control', (s, o, ctl) => o.controller === ctl && chars(s, o).types.includes('Creature') && !chars(s, o).subtypes.includes('Human'))],
      resolve: (c) => addCounters(c.s, firstObj(c)!, 'lifelink', 1),
    }],
    activated: [{
      text: '{1}{B}, {T}: +1/+1 counter on each creature you control with lifelink.', cost: { tap: true, mana: '{1}{B}' },
      resolve: (c) => {
        for (const id of creaturesOf(c.s, c.controller)) if (chars(c.s, obj(c.s, id)).keywords.has('lifelink')) addCounters(c.s, id, '+1/+1', 1);
      },
    }],
  }),
  card('tdm-47', { // Highspire Bell-Ringer
    spellCostReduction: (s, self, caster) => (caster === self.controller && castThisTurn(s, caster).length === 1 ? 1 : 0),
  }),
  card('tdm-193', { // Host of the Hereafter
    entersWithCounters: { '+1/+1': 2 },
    triggers: [
      {
        text: 'When this dies, if it had counters, put them on up to one target creature you control.', lookBack: true,
        on: (s, e, self) => on.selfDies(s, e, self) && e.kind === 'zoneChange' && Object.values(e.obj.counters).some((n) => n > 0),
        targets: [T.where('Up to one creature you control', (s, o, ctl) => o.controller === ctl && chars(s, o).types.includes('Creature'), { min: 0, max: 1 })],
        resolve: moveCounters,
      },
      {
        text: 'Whenever another creature you control dies, if it had counters, put them on up to one target creature you control.',
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id
          && e.obj.controller === self.controller && e.obj.types.includes('Creature') && Object.values(e.obj.counters).some((n) => n > 0),
        targets: [T.where('Up to one creature you control', (s, o, ctl) => o.controller === ctl && chars(s, o).types.includes('Creature'), { min: 0, max: 1 })],
        resolve: moveCounters,
      },
    ],
  }),
  card('hob-39', { // Enchanted River's Grasp
    spell: { targets: [T.creature('Enchant creature')] },
    triggers: [{
      text: 'When this enters, tap enchanted creature and remove all counters from it.', on: on.selfEnters,
      resolve: (c) => {
        const host = c.s.objects[c.sourceId]?.attachedTo;
        if (host == null) return;
        tap(c.s, host);
        removeAllCounters(c.s, host);
      },
    }],
    removesAbilities: (_s, self, o) => self.attachedTo === o.id,
    statics: [{ text: "Enchanted creature doesn't untap.", layer: 6, affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.noUntap = true; } }],
  }),
  card('hob-55', { // Sound the Trumpets
    spell: {
      targets: [{ prompt: 'Target spell', zone: 'stack', filter: (s, t) => t.kind === 'object' && s.objects[t.id]?.zone === 'stack' }],
      resolve: (c) => {
        const cardId = firstObj(c)!;
        const it = stackItemFor(c.s, cardId);
        const mv = chars(c.s, obj(c.s, cardId)).manaValue;
        if (it) counterItem(c.s, it.id);
        if (mv <= 2) recruit(c);
      },
    },
  }),
  card('dsk-99', { // Final Vengeance
    additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice a creature or enchantment', filter: (s, o) => chars(s, o).types.includes('Creature') || chars(s, o).types.includes('Enchantment') } },
    spell: { targets: [T.creature()], resolve: (c) => exile(c.s, firstObj(c)!) },
  }),
  card('msc-783', { // Doc Ock, Sinister Scientist
    statics: [
      {
        text: '8+ cards in your graveyard: base power and toughness 8/8.', layer: '7b',
        affects: (_s, self, o) => self.id === o.id,
        apply: (c, s, self) => {
          if (s.players[self.controller].graveyard.length >= 8) {
            c.power = 8;
            c.toughness = 8;
          }
        },
      },
      {
        text: 'Hexproof while you control another Villain.', layer: 6,
        affects: (_s, self, o) => self.id === o.id,
        apply: (c, s, self) => { if (controls(s, self.controller, (o) => o.id !== self.id && hasSubtype(o, 'Villain')).length) c.keywords.add('hexproof'); },
      },
    ],
  }),
  card('spm-137', { // Morbius the Living Vampire
    partial: 'The other two cards go to the bottom in their current order (you can\'t reorder them yet).',
    activated: [{
      text: '{U}{B}, Exile this card from your graveyard: Look at the top three; put one into your hand and the rest on the bottom.',
      zone: 'graveyard', cost: { mana: '{U}{B}', exileSelf: true },
      resolve: (c) => {
        const lib = c.s.players[c.controller].library;
        const top = lib.slice(0, 3);
        if (!top.length) return;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put one into your hand', options: top, min: 1, max: 1, reveal: top });
        moveObject(c.s, pick, 'hand');
        const rest = top.filter((id) => id !== pick);
        lib.splice(0, lib.length, ...lib.filter((id) => !rest.includes(id)), ...rest);
      },
    }],
  }),
  card('spm-179', { // Daily Bugle Building
    activated: [
      mana('C'),
      { text: '{1}, {T}: Add one mana of any color.', cost: { tap: true, mana: '{1}' }, mana: { produce: 'any' } },
      {
        text: 'Smear Campaign — {1}, {T}: Target legendary creature gains menace until end of turn.', sorcery: true, cost: { tap: true, mana: '{1}' },
        targets: [T.where('Target legendary creature', (s, o) => chars(s, o).types.includes('Creature') && chars(s, o).supertypes.includes('Legendary'))],
        resolve: (c) => grant(c.s, [firstObj(c)!], ['menace']),
      },
    ],
  }),
  card('dsk-263', { entersTapped: (s) => !s.players.some((p) => p.life <= 13), activated: [mana('U', 'B')] }), // Murky Sewer
  card('dsk-268', { entersTapped: (s) => !s.players.some((p) => p.life <= 13), activated: [mana('B', 'G')] }), // Strangled Cemetery
  card('ncc-444', { // Vivid Creek
    entersTapped: true, entersWithCounters: { charge: 2 },
    activated: [
      mana('U'),
      { text: '{T}, Remove a charge counter: Add one mana of any color.', cost: { tap: true, removeCounter: { counter: 'charge', count: 1 } }, mana: { produce: 'any' } },
    ],
  }),
  card('hob-62', { spell: { targets: [T.creature()], resolve: (c) => destroy(c.s, firstObj(c)!) } }), // Bilbo's Deadly Slice
  card('hob-126', { keywords: ["can't be countered"] }), // Gigantic Big Bear (hexproof, haste come from data)
  card('tdm-85', { // Nightblade Brigade
    triggers: [
      {
        text: 'Mobilize 1 — create a tapped and attacking 1/1 red Warrior; sacrifice it at the next end step.', on: on.selfAttacks,
        resolve: (c) => {
          const [id] = makeTokens(c.s, 'token-warrior', c.controller, 1, { tapped: true });
          c.s.combat?.attackers.push(id);
          atNextEndStep(c, { name: 'sacrifice', data: { ids: [id] } });
        },
      },
      { text: 'When this enters, surveil 1.', on: on.selfEnters, resolve: (c) => surveil(c, 1) },
    ],
  }),
  card('hob-85', { // Stony-Voiced Goblins
    triggers: [{ text: 'When this enters, each opponent discards a card.', on: on.selfEnters, resolve: (c) => chooseAndDiscard(c, opponent(c.controller), 1) }],
  }),
  card('fdn-181', { // Pilfer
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
  }),
  card('spm-62', { // Risky Research
    spell: { resolve: (c) => { surveil(c, 2); draw(c.s, c.controller, 2); loseLife(c.s, c.controller, 2); } },
  }),
  card('iko-77', { // Bushmeat Poacher
    activated: [{
      text: "{1}, {T}, Sacrifice another creature: gain life equal to its toughness, draw a card.",
      cost: { tap: true, mana: '{1}', sacrifice: { count: 1, prompt: 'Sacrifice another creature', filter: (s, o) => chars(s, o).types.includes('Creature') } },
      resolve: (c) => { gainLife(c.s, c.controller, Math.max(0, c.item?.extra?.sacrificedToughness ?? 0)); draw(c.s, c.controller); },
    }],
  }),
];

/** Basics and tokens get the Hobbit printings' art from data.json. */
const withArt = (d: CardDef): CardDef => ({ ...d, image: DATA[d.key]?.image || d.image });

register(
  ...[basic(BASICS.W, 'Plains', 'W'), basic(BASICS.U, 'Island', 'U'), basic(BASICS.B, 'Swamp', 'B'),
    basic(BASICS.R, 'Mountain', 'R'), basic(BASICS.G, 'Forest', 'G'), ...tokens].map(withArt),
  ...tim, ...eric,
);

export const TIM_IDS = tim.map((c) => c.key);
export const ERIC_IDS = eric.map((c) => c.key);
