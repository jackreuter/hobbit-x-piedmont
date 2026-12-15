// Vintage cube creatures (first batch): mana creatures, value creatures and the ones built from existing helpers.
import type { ActivatedDef, CardDef, Ctx } from '../../engine/def';
import {
  addCounters, addMana, creaturesOf, dealDamage, destroy, discard, draw, exile, firstObj, gainLife, grant, loseLife, makeTokens, pump,
  sacrifice, T, untap,
} from '../../engine/effects';
import { payMana } from '../../engine/engine';
import { parseCost } from '../../engine/mana';
import { getDef, register } from '../../engine/registry';
import { animate, chars, exists, log, moveObject, obj, opponent } from '../../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../../engine/types';
import { attacks, card, counterOn, dies, drawDiscard, etb, exileUntilLeaves, fetchCard, food, hasType, investigate, isCreatureObj, landfall, leaves, mvOf, payLifeOrTapped, srcSnap, TT, typecycling, youCast } from '../lib';
import { vintageCard } from './index';

const isType = (s: GameState, o: GameObject, ...types: string[]) => chars(s, o).types.some((t) => types.includes(t));
const artOrEnch = (prompt: string, pred: (s: GameState, o: GameObject, c: PlayerId) => boolean = () => true) =>
  T.where(prompt, (s, o, c) => isType(s, o, 'Artifact', 'Enchantment') && pred(s, o, c));
const killFirst = (c: Ctx) => { const id = firstObj(c); if (id !== undefined) destroy(c.s, id); };
const beginCombat = (text: string, resolve: (c: Ctx) => void, more: Partial<NonNullable<CardDef['triggers']>[number]> = {}) =>
  ({ text, on: (_s: GameState, e: { kind: string; step?: string; active?: PlayerId }, self: { controller: PlayerId }) => e.kind === 'step' && e.step === 'beginCombat' && e.active === self.controller, resolve, ...more });
const upkeep = (text: string, resolve: (c: Ctx) => void) =>
  ({ text, on: (_s: GameState, e: { kind: string; step?: string; active?: PlayerId }, self: { controller: PlayerId }) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller, resolve });
const noncreatureCast = (s: GameState, e: { types: string[] }) => !e.types.includes('Creature');
/** "Exile this card from your hand: Add {G}." */
const spiritGuide = (color: 'G' | 'R') => ({ text: `Exile this card from your hand: Add {${color}}.`, zone: 'hand' as const, cost: { exileSelf: true }, mana: { produce: [color], fixed: { [color]: 1 } } });

export const CREATURE_TOKENS: CardDef[] = [
  { key: 'token-illusion-x', name: 'Illusion', token: true, colors: ['U'], types: ['Creature'], subtypes: ['Illusion'], variableTokenPT: true },
  { key: 'token-bat', name: 'Bat', token: true, colors: ['B'], types: ['Creature'], subtypes: ['Bat'], power: 1, toughness: 1, keywords: ['flying'] },
  { key: 'token-elemental-red', name: 'Elemental', token: true, colors: ['R'], types: ['Creature'], subtypes: ['Elemental'], power: 1, toughness: 1 },
  { key: 'token-soldier-artifact', name: 'Soldier', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Soldier'], power: 1, toughness: 1 },
  { key: 'token-myr', name: 'Myr', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Myr'], power: 1, toughness: 1 },
];

/** Outland Liberator / Frenzied Trapbreaker: "{1}, Sacrifice this creature: Destroy target artifact or enchantment." */
const liberatorSac: ActivatedDef = { text: '{1}, Sacrifice this creature: Destroy target artifact or enchantment.', cost: { mana: '{1}', sacrificeSelf: true }, targets: [artOrEnch('Target artifact or enchantment')], resolve: killFirst };

export const CREATURES: CardDef[] = [
  // ---- mana
  ...['isd-170', 'lea-186', 'ths-180'].map((k) => vintageCard(k)), // Avacyn's Pilgrim, Birds of Paradise, Sylvan Caryatid
  vintageCard('me2-159', { activated: [spiritGuide('G')] }), // Elvish Spirit Guide
  vintageCard('plc-122', { activated: [spiritGuide('R')] }), // Simian Spirit Guide
  vintageCard('mh3-152', { // Fanatic of Rhonas
    activated: [
      { text: "Eternalize {2}{G}{G} ({2}{G}{G}, Exile this card from your graveyard: Create a token that's a copy of it, except it's a 4/4 black Zombie Snake Druid with no mana cost. Eternalize only as a sorcery.)",
        zone: 'graveyard', sorcery: true, cost: { mana: '{2}{G}{G}', exileSelf: true },
        resolve: (c) => {
          for (const id of makeTokens(c.s, 'mh3-152', c.controller, 1)) { animate(c.s, id, 4, 4, 'Zombie'); c.s.objects[id].memory = { ...(c.s.objects[id].memory ?? {}), setColors: 'B' }; }
        } },
      {
      text: 'Ferocious — {T}: Add {G}{G}{G}{G}. Activate only if you control a creature with power 4 or greater.', cost: { tap: true },
      condition: (s, self) => creaturesOf(s, self.controller).some((id) => chars(s, s.objects[id]).power >= 4), mana: { produce: ['G'], fixed: { G: 4 } },
      },
    ],
  }),
  vintageCard('zen-168', { // Lotus Cobra
    triggers: [landfall('Landfall — Whenever a land you control enters, add one mana of any color.', (c) => {
      const colors = ['W', 'U', 'B', 'R', 'G'] as const;
      addMana(c.s, c.controller, colors[c.ask<number>(c.controller, { kind: 'option', prompt: 'Lotus Cobra: add one mana of which color?', options: ['White', 'Blue', 'Black', 'Red', 'Green'] })]);
    })],
  }),
  // ---- enters-the-battlefield value
  vintageCard('vma-160', { triggers: [etb('When this creature enters, it deals 4 damage to target creature.', (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 4); }, { targets: [T.creature()] })] }), // Flametongue Kavu
  vintageCard('mh3-239b', { frontFace: 'mh3-239', asEnters: payLifeOrTapped(3) }), // Witch-Blessed Meadow (modal back face; "{T}: Add {W}." is parsed)
  vintageCard('mh3-239', { triggers: [etb('When this creature enters, destroy target artifact or enchantment an opponent controls.', killFirst, { targets: [artOrEnch('Target artifact or enchantment an opponent controls', (_s, o, c) => o.controller !== c)] })] }), // Witch Enchanter
  vintageCard('bro-12', { // Loran of the Third Path
    triggers: [etb('When Loran enters, destroy up to one target artifact or enchantment.', killFirst, { targets: [TT.upTo(artOrEnch('Up to one target artifact or enchantment'))] })],
    activated: [{ text: '{T}: You and target opponent each draw a card.', cost: { tap: true }, targets: [T.opponent()], resolve: (c) => { draw(c.s, c.controller); draw(c.s, opponent(c.controller)); } }],
  }),
  vintageCard('5dn-39', { triggers: [etb('When this creature enters, you may search your library for an artifact card with mana value 1 or less.', (c) => void fetchCard(c, 'Search for an artifact card with mana value 1 or less', (o) => hasType(o, 'Artifact') && mvOf(o.def) <= 1, 'hand'))] }), // Trinket Mage
  vintageCard('wwk-20', { // Stoneforge Mystic
    triggers: [etb('When this creature enters, you may search your library for an Equipment card, reveal it, put it into your hand, then shuffle.', (c) => void fetchCard(c, 'Search for an Equipment card', (o) => (getDef(o.def).subtypes ?? []).includes('Equipment'), 'hand'))],
    activated: [{
      text: '{1}{W}, {T}: You may put an Equipment card from your hand onto the battlefield.', cost: { mana: '{1}{W}', tap: true },
      resolve: (c) => {
        const options = c.s.players[c.controller].hand.filter((id) => (getDef(c.s.objects[id].def).subtypes ?? []).includes('Equipment'));
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put an Equipment card from your hand onto the battlefield', options, min: 0, max: Math.min(1, options.length) });
        if (pick !== undefined) moveObject(c.s, pick, 'battlefield', { controller: c.controller });
      },
    }],
  }),
  vintageCard('ecl-176', { // Formidable Speaker
    triggers: [etb('When this creature enters, you may discard a card. If you do, search your library for a creature card, reveal it, put it into your hand, then shuffle.', (c) => {
      const hand = c.s.players[c.controller].hand;
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may discard a card to search for a creature card', options: [...hand], min: 0, max: Math.min(1, hand.length) });
      if (pick === undefined) return;
      discard(c.s, pick);
      void fetchCard(c, 'Search for a creature card', (o) => hasType(o, 'Creature'), 'hand');
    })],
    activated: [{ text: '{1}, {T}: Untap another target permanent.', cost: { mana: '{1}', tap: true }, targets: [T.where('Another target permanent', (_s, o, _c, src) => o.id !== src)], resolve: (c) => { const id = firstObj(c); if (id !== undefined) untap(c.s, id); } }],
  }),
  vintageCard('ltr-169', { // Generous Ent
    triggers: [etb('When this creature enters, create a Food token.', (c) => void food(c.s, c.controller))],
    activated: [typecycling('Forestcycling', '{1}', (o) => (getDef(o.def).subtypes ?? []).includes('Forest'))],
  }),
  vintageCard('shm-135', { // Woodfall Primus
    triggers: [
      etb('When this creature enters, destroy target noncreature permanent.', killFirst, { targets: [T.where('Target noncreature permanent', (s, o) => !isCreatureObj(s, o))] }),
      dies("Persist (When this creature dies, if it had no -1/-1 counters on it, return it to the battlefield under its owner's control with a -1/-1 counter on it.)", (c) => {
        const e = c.event;
        if (e?.kind !== 'zoneChange' || e.newId === null || !exists(c.s, e.newId, 'graveyard') || (e.obj.counters['-1/-1'] ?? 0) > 0) return;
        const n = moveObject(c.s, e.newId, 'battlefield', { controller: e.obj.owner });
        if (n !== null) addCounters(c.s, n, '-1/-1', 1);
      }),
    ],
  }),
  vintageCard('ala-202', { // Tidehollow Sculler
    triggers: [
      etb("When this creature enters, target opponent reveals their hand and you choose a nonland card from it. Exile that card.", (c) => {
        const p = opponent(c.controller);
        const hand = [...c.s.players[p].hand];
        const ok = hand.filter((id) => !hasType(c.s.objects[id], 'Land'));
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose a nonland card to exile', options: ok, min: ok.length ? 1 : 0, max: ok.length ? 1 : 0, reveal: hand });
        if (pick === undefined || !exists(c.s, c.sourceId, 'battlefield')) { if (pick !== undefined) moveObject(c.s, pick, 'exile'); return; }
        const n = moveObject(c.s, pick, 'exile');
        const src = c.s.objects[c.sourceId];
        if (n !== null) src.memory = { ...(src.memory ?? {}), heldCard: n };
      }, { targets: [T.opponent()] }),
      leaves("When this creature leaves the battlefield, return the exiled card to its owner's hand.", (c) => {
        const held = Number((c.source as { memory?: Record<string, string | number> }).memory?.heldCard ?? -1);
        if (held >= 0 && exists(c.s, held, 'exile')) moveObject(c.s, held, 'hand');
      }),
    ],
  }),
  vintageCard('znr-39', { // Skyclave Apparition
    triggers: [
      leaves("When this creature leaves the battlefield, the exiled card's owner creates an X/X blue Illusion creature token, where X is the mana value of the exiled card.", (c) => {
        // memory.skyclave: "<mana value>:<owner>" of the card it exiled (the exile is permanent, so not `held`).
        const exiled = String((c.source as { memory?: Record<string, string | number> }).memory?.skyclave ?? '');
        if (!exiled) return;
        const [x, owner] = exiled.split(':').map(Number);
        makeTokens(c.s, 'token-illusion-x', owner as PlayerId, 1, { memory: { x } });
      }),
      etb("When this creature enters, exile up to one target nonland, nontoken permanent you don't control with mana value 4 or less.", (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        const o = obj(c.s, id), x = chars(c.s, o).manaValue, owner = o.owner;
        moveObject(c.s, id, 'exile');
        const self = c.s.objects[c.sourceId];
        if (self?.zone === 'battlefield') self.memory = { ...(self.memory ?? {}), skyclave: `${x}:${owner}` };
      }, {
        targets: [TT.upTo(T.where("Up to one target nonland, nontoken permanent you don't control with mana value 4 or less", (s, o, c) => o.controller !== c && !o.token && !isType(s, o, 'Land') && chars(s, o).manaValue <= 4))],
      }),
    ],
  }),
  vintageCard('mh1-145', { // Seasoned Pyromancer
    activated: [{ text: '{3}{R}{R}, Exile this card from your graveyard: Create two 1/1 red Elemental creature tokens.', zone: 'graveyard',
      cost: { mana: '{3}{R}{R}', exileSelf: true }, resolve: (c) => void makeTokens(c.s, 'token-elemental-red', c.controller, 2) }],
    triggers: [etb('When this creature enters, discard two cards, then draw two cards. For each nonland card discarded this way, create a 1/1 red Elemental creature token.', (c) => {
      const hand = c.s.players[c.controller].hand;
      const k = Math.min(2, hand.length);
      const pick = k ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `Discard ${k} card${k === 1 ? '' : 's'}`, options: [...hand], min: k, max: k }) : [];
      const nonland = pick.filter((id) => !hasType(c.s.objects[id], 'Land')).length;
      for (const id of pick) discard(c.s, id);
      draw(c.s, c.controller, 2);
      if (nonland) makeTokens(c.s, 'token-elemental-red', c.controller, nonland);
    })],
  }),
  vintageCard('big-9', { // Harvester of Misery
    triggers: [etb('When this creature enters, other creatures get -2/-2 until end of turn.', (c) => {
      pump(c.s, c.s.battlefield.filter((id) => id !== c.sourceId && isCreatureObj(c.s, c.s.objects[id])), -2, -2);
    })],
    activated: [{ text: '{1}{B}, Discard this card: Target creature gets -2/-2 until end of turn.', zone: 'hand', cost: { mana: '{1}{B}', discardSelf: true }, targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined) pump(c.s, [id], -2, -2); } }],
  }),
  vintageCard('frc-15', { // Memnarch, the Warden
    triggers: [
      etb('When Memnarch enters, create two 1/1 colorless Myr artifact creature tokens.', (c) => void makeTokens(c.s, 'token-myr', c.controller, 2)),
      attacks('Whenever Memnarch attacks, draw a card for each artifact you control.', (c) => draw(c.s, c.controller, c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && isType(c.s, c.s.objects[id], 'Artifact')).length)),
    ],
  }),
  vintageCard('lci-34', { // Sanguine Evangelist
    triggers: [
      attacks('Battle cry (Whenever this creature attacks, each other attacking creature gets +1/+0 until end of turn.)', (c) =>
        pump(c.s, (c.s.combat?.attackers ?? []).filter((id) => id !== c.sourceId && exists(c.s, id, 'battlefield')), 1, 0)),
      etb('When this creature enters, create a 1/1 black Bat creature token with flying.', (c) => void makeTokens(c.s, 'token-bat', c.controller)),
      dies('When this creature dies, create a 1/1 black Bat creature token with flying.', (c) => void makeTokens(c.s, 'token-bat', c.controller)),
    ],
  }),
  vintageCard('lci-211', { // Sentinel of the Nameless City
    triggers: [
      etb('When this creature enters, create a Map token.', (c) => void makeTokens(c.s, 'token-map', c.controller)),
      attacks('Whenever this creature attacks, create a Map token.', (c) => void makeTokens(c.s, 'token-map', c.controller)),
    ],
  }),
  vintageCard('mh2-75', { // Archon of Cruelty
    triggers: [archon('enters'), archon('attacks')],
  }),
  vintageCard('eoe-72', { // Quantum Riddler
    drawsPlusOne: true,
    warp: '{1}{U}',
    triggers: [etb('When this creature enters, draw a card.', (c) => draw(c.s, c.controller))],
  }),
  // ---- triggers
  vintageCard('rav-81', { // Dark Confidant
    triggers: [upkeep('At the beginning of your upkeep, reveal the top card of your library and put that card into your hand. You lose life equal to its mana value.', (c) => {
      const top = c.s.players[c.controller].library[0];
      if (top === undefined) return;
      const mv = mvOf(c.s.objects[top].def);
      log(c.s, `Dark Confidant reveals ${getDef(c.s.objects[top].def).name}`);
      moveObject(c.s, top, 'hand');
      loseLife(c.s, c.controller, mv);
    })],
  }),
  vintageCard('znr-24', { // Luminarch Aspirant
    triggers: [beginCombat('At the beginning of combat on your turn, put a +1/+1 counter on target creature you control.', (c) => { const id = firstObj(c); if (id !== undefined) addCounters(c.s, id, '+1/+1', 1); }, { targets: [T.creatureYouControl()] })],
  }),
  vintageCard('tmt-258', { // Agent Bishop, Man in Black
    triggers: [beginCombat('At the beginning of combat on your turn, put a +1/+1 counter on each of up to two target creatures.', (c) => { for (const t of c.targets[0] ?? []) if (t.kind === 'object') addCounters(c.s, t.id, '+1/+1', 1); }, { targets: [TT.upTo(T.creature('Up to two target creatures'), 2)] })],
  }),
  vintageCard('eoe-201', { // Ouroboroid
    triggers: [beginCombat('At the beginning of combat on your turn, put X +1/+1 counters on each creature you control, where X is this creature\'s power.', (c) => {
      const x = exists(c.s, c.sourceId, 'battlefield') ? Math.max(0, chars(c.s, obj(c.s, c.sourceId)).power) : 0;
      if (x) for (const id of creaturesOf(c.s, c.controller)) addCounters(c.s, id, '+1/+1', x);
    })],
  }),
  vintageCard('soi-233', { // Tireless Tracker
    triggers: [
      landfall('Landfall — Whenever a land you control enters, investigate.', (c) => void investigate(c.s, c.controller)),
      { text: 'Whenever you sacrifice a Clue, put a +1/+1 counter on this creature.',
        on: (_s, e, self) => e.kind === 'sacrifice' && e.controller === self.controller && e.obj.subtypes.includes('Clue'),
        resolve: (c) => counterOn(c.s, c.sourceId) },
    ],
  }),
  vintageCard('bro-223', { triggers: [{ text: 'Whenever you cast a noncreature spell, create a 1/1 colorless Soldier artifact creature token.', on: youCast(noncreatureCast), resolve: (c) => void makeTokens(c.s, 'token-soldier-artifact', c.controller) }] }), // Third Path Iconoclast
  vintageCard('plst-stx-247', { triggers: [{ text: 'Magecraft — Whenever you cast or copy an instant or sorcery spell, each opponent loses 1 life and you gain 1 life.', on: (_s, e, self) => (e.kind === 'cast' || e.kind === 'copy') && e.controller === self.controller && e.types.some((t) => t === 'Instant' || t === 'Sorcery'), resolve: (c) => { loseLife(c.s, opponent(c.controller), 1); gainLife(c.s, c.controller, 1); } }] }), // Witherbloom Apprentice
  vintageCard('tla-109', { triggers: [{ text: 'Whenever a player casts a noncreature spell, they lose 2 life.', on: (_s, e) => e.kind === 'cast' && !e.types.includes('Creature'), resolve: (c) => { if (c.event?.kind === 'cast') loseLife(c.s, c.event.controller, 2); } }] }), // Mai, Scornful Striker
  vintageCard('dmu-107', { // Sheoldred, the Apocalypse
    triggers: [
      { text: 'Whenever you draw a card, you gain 2 life.', on: (_s, e, self) => e.kind === 'draw' && e.player === self.controller, resolve: (c) => gainLife(c.s, c.controller, 2) },
      { text: 'Whenever an opponent draws a card, they lose 2 life.', on: (_s, e, self) => e.kind === 'draw' && e.player !== self.controller, resolve: (c) => loseLife(c.s, opponent(c.controller), 2) },
    ],
  }),
  vintageCard('mh2-12', { // Esper Sentinel
    triggers: [{
      text: 'Whenever an opponent casts their first noncreature spell each turn, draw a card unless that player pays {X}, where X is this creature\'s power.',
      on: (s, e, self) => e.kind === 'cast' && e.controller !== self.controller && !e.types.includes('Creature')
        && s.turnLog.filter((x) => x.kind === 'cast' && x.controller === e.controller && !x.types.includes('Creature')).length === 1,
      resolve: (c) => {
        const x = exists(c.s, c.sourceId, 'battlefield') ? Math.max(0, chars(c.s, obj(c.s, c.sourceId)).power) : 1;
        const p = opponent(c.controller);
        const pays = x > 0 && c.ask<boolean>(p, { kind: 'yesno', prompt: `Pay {${x}} so the Esper Sentinel's controller doesn't draw? (have the mana floating)` });
        if (pays && payMana(c.s, p, parseCost(`{${x}}`))) return;
        draw(c.s, c.controller);
      },
    }],
  }),
  // ---- activated
  vintageCard('phel-106', { activated: [{ text: 'Pay 7 life: Draw seven cards.', cost: { payLife: 7 }, resolve: (c) => draw(c.s, c.controller, 7) }] }), // Griselbrand
  vintageCard('mid-10', { activated: [{ text: '{1}, Sacrifice this creature: Destroy target artifact or enchantment.', cost: { mana: '{1}', sacrificeSelf: true }, targets: [artOrEnch('Target artifact or enchantment')], resolve: killFirst }] }), // Cathar Commando
  vintageCard('dbl-190', { // Outland Liberator
    daybound: true,
    activated: [liberatorSac],
  }),
  card('dbl-190b', { // Frenzied Trapbreaker (nightbound)
    frontFace: 'dbl-190', nightbound: true,
    activated: [liberatorSac],
    triggers: [{ text: 'Whenever this creature attacks, destroy target artifact or enchantment defending player controls.',
      on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id,
      targets: [artOrEnch('Target artifact or enchantment defending player controls', (_s, o, p) => o.controller !== p)],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) destroy(c.s, id); } }],
  }),
  vintageCard('bro-199', { // Haywire Mite
    triggers: [dies('When this creature dies, you gain 2 life.', (c) => gainLife(c.s, c.controller, 2))],
    activated: [{
      text: '{G}, Sacrifice this creature: Exile target noncreature artifact or noncreature enchantment.', cost: { mana: '{G}', sacrificeSelf: true },
      targets: [artOrEnch('Target noncreature artifact or noncreature enchantment', (s, o) => !isCreatureObj(s, o))],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined) exile(c.s, id); },
    }],
  }),
  vintageCard('mh3-199', { // Psychic Frog
    triggers: [{ text: 'Whenever this creature deals combat damage to a player or planeswalker, draw a card.', on: (_s, e, self) => e.kind === 'damage' && e.combat === true && e.source.id === self.id && (e.target.kind === 'player' || (_s.objects[e.target.id] && isType(_s, _s.objects[e.target.id], 'Planeswalker'))), resolve: (c) => draw(c.s, c.controller) }],
    activated: [
      { text: 'Discard a card: Put a +1/+1 counter on this creature.', cost: { discard: 1 }, botWhen: frogFights, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', 1); } },
      { text: 'Exile three cards from your graveyard: This creature gains flying until end of turn.', cost: { exile: { count: 3, prompt: 'Exile three cards from your graveyard', zone: 'graveyard', filter: () => true } }, botWhen: frogFlies, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) grant(c.s, [c.sourceId], ['flying']); } },
    ],
  }),
  vintageCard('aer-181', { // Walking Ballista
    onResolve: (s, id, item) => { const x = Number(item.extra?.x ?? 0); if (x) addCounters(s, id, '+1/+1', x); },
    activated: [
      { text: '{4}: Put a +1/+1 counter on this creature.', cost: { mana: '{4}' }, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', 1); } },
      { text: 'Remove a +1/+1 counter from this creature: It deals 1 damage to any target.', cost: { removeCounter: { counter: '+1/+1', count: 1 } }, targets: [TT.any()], resolve: (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 1); } },
    ],
  }),
  vintageCard('ori-60', { // Jace, Vryn's Prodigy
    activated: [{ text: '{T}: Draw a card, then discard a card. If there are five or more cards in your graveyard, exile Jace, then return him to the battlefield transformed under his owner’s control.', cost: { tap: true }, resolve: (c) => {
      drawDiscard(c, 1, 1);
      const o = c.s.objects[c.sourceId];
      if (c.s.players[c.controller].graveyard.length < 5 || !o || o.zone !== 'battlefield') return;
      const n = moveObject(c.s, c.sourceId, 'exile');
      if (n !== null) moveObject(c.s, n, 'battlefield', { controller: o.owner, transformed: true });
    } }],
  }),
  // ---- statics
  vintageCard('dka-24', { spellCostReduction: (_s, _self, _caster, spell) => (spell.types.includes('Creature') ? 0 : -1) }), // Thalia, Guardian of Thraben
  vintageCard('fra-251', { // Samut, Hazoret's Champion
    statics: [{ text: 'Creatures you control have haste.', layer: 6, affects: (s, self, o) => o.zone === 'battlefield' && o.controller === self.controller && isCreatureObj(s, o), apply: (c) => c.keywords.add('haste') }],
  }),
];

function archon(when: 'enters' | 'attacks') {
  const text = 'Whenever this creature enters or attacks, target opponent sacrifices a creature or planeswalker of their choice, discards a card, and loses 3 life. You draw a card and gain 3 life.';
  const resolve = (c: Ctx) => {
    const p = opponent(c.controller);
    const options = c.s.battlefield.filter((id) => c.s.objects[id].controller === p && isType(c.s, c.s.objects[id], 'Creature', 'Planeswalker'));
    const [sac] = c.ask<ObjId[]>(p, { kind: 'objects', prompt: 'Sacrifice a creature or planeswalker', options, min: options.length ? 1 : 0, max: options.length ? 1 : 0 });
    if (sac !== undefined) sacrifice(c.s, sac);
    const hand = c.s.players[p].hand;
    const [d] = c.ask<ObjId[]>(p, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: hand.length ? 1 : 0, max: hand.length ? 1 : 0 });
    if (d !== undefined) discard(c.s, d);
    loseLife(c.s, p, 3);
    draw(c.s, c.controller);
    gainLife(c.s, c.controller, 3);
  };
  return when === 'enters' ? etb(text, resolve, { targets: [T.opponent()] }) : attacks(text, resolve, { targets: [T.opponent()] });
}

register(...CREATURE_TOKENS, ...CREATURES);

/** Psychic Frog, for bots: grow it only in a fight (blocks declared and it's in one) or in answer to something on the stack. */
function frogFights(s: GameState, self: GameObject): boolean {
  if (s.stack.length) return true;
  const c = s.combat;
  return !!c && s.step === 'declareBlockers' && (c.attackers.includes(self.id) || c.blocks.some((b) => b.blocker === self.id));
}

/** ...and fly only to get past blockers (attacking, before blocks) or to block a flier (untapped, flying attackers coming). */
function frogFlies(s: GameState, self: GameObject): boolean {
  const c = s.combat;
  if (!c || s.step !== 'declareAttackers' || chars(s, self).keywords.has('flying')) return false;
  if (c.attackers.includes(self.id)) return true;
  return s.active !== self.controller && !self.tapped && c.attackers.some((a) => s.objects[a] && chars(s, s.objects[a]).keywords.has('flying'));
}
