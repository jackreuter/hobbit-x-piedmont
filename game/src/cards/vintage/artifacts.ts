// Vintage cube artifacts and enchantments (first batch): Power, Moxen, rocks, bombs, equipment and engines.
import type { ActivatedDef, CardDef, StaticDef } from '../../engine/def';
import { addCounters, atNextEndStep, changeController, copyPermanent, creaturesOf, dealDamage, destroy, discard, draw, firstObj, gainLife, grant, makeTokens, orderForTop, sacrifice, T, untap } from '../../engine/effects';
import { defColors, getDef, register, registerSpecial } from '../../engine/registry';
import { randInt } from '../../engine/rng';
import { chars, exists, log, moveObject, obj, snapshot } from '../../engine/state';
import type { GameObject, GameState, ManaType, ObjId, PlayerId } from '../../engine/types';
import { dies, drawDiscard, equip, equipped, etb, exileUntilLeaves, fetchCard, hasType, isCreatureObj, leaves, returnHeld, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

const isType = (s: GameState, o: GameObject, ...types: string[]) => chars(s, o).types.some((t) => types.includes(t));
const artifactsOf = (s: GameState, p: PlayerId) => s.battlefield.filter((id) => s.objects[id].controller === p && isType(s, s.objects[id], 'Artifact'));
const selfDamage = (n: number) => (s: GameState, self: GameObject, p: PlayerId) => void dealDamage(s, snapshot(s, self), { kind: 'player', id: p }, n);
const doesntUntap: StaticDef = { text: "This artifact doesn't untap during your untap step.", layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.noUntap = true; } };
const untapSelf = (cost: string): ActivatedDef => ({ text: `${cost}: Untap this artifact.`, cost: { mana: cost }, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) untap(c.s, c.sourceId); } });
const sacDraw = (cost: string): ActivatedDef => ({ text: `${cost}, Sacrifice this artifact: Draw a card.`, cost: { mana: cost, sacrificeSelf: true }, resolve: (c) => draw(c.s, c.controller) });
/** Talismans: "{T}: Add {A} or {B}. This artifact deals 1 damage to you." */
const talisman = (key: string, colors: ['U' | 'W' | 'B' | 'R' | 'G', 'U' | 'W' | 'B' | 'R' | 'G']) => vintageCard(key, {
  activated: [{ text: `{T}: Add {${colors[0]}} or {${colors[1]}}. This artifact deals 1 damage to you.`, cost: { tap: true }, mana: { produce: colors, after: selfDamage(1) } }],
});

registerSpecial('sneakAttackSacrifice', {
  text: () => 'Sacrifice the creature put onto the battlefield with Sneak Attack',
  resolve: (c, d) => { const id = Number(d.id); if (exists(c.s, id, 'battlefield')) sacrifice(c.s, id); },
});

export const ARTIFACT_TOKENS: CardDef[] = [
  { key: 'token-knight-vigilance', name: 'Knight', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Knight'], power: 2, toughness: 2, keywords: ['vigilance'] },
  { key: 'token-golem', name: 'Golem', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Golem'], power: 3, toughness: 3 },
  { key: 'token-thopter', name: 'Thopter', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Thopter'], power: 1, toughness: 1, keywords: ['flying'] },
  { key: 'token-thopter-u', name: 'Thopter', token: true, colors: ['U'], types: ['Artifact', 'Creature'], subtypes: ['Thopter'], power: 1, toughness: 1, keywords: ['flying'] },
  { key: 'token-cat-w', name: 'Cat', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Cat'], power: 1, toughness: 1 }, // Ocelot Pride
  { key: 'token-cat', name: 'Cat', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Cat'], power: 2, toughness: 2 },
];

export const ARTIFACTS: CardDef[] = [
  // ---- Power and Moxen: their mana abilities come from their text
  ...['lea-232', 'lea-261', 'lea-262', 'lea-263', 'lea-264', 'lea-265', 'lea-269', 'tmp-294', 'prm-26584'].map((k) => vintageCard(k)),
  vintageCard('som-179', { // Mox Opal
    activated: [{ text: 'Metalcraft — {T}: Add one mana of any color. Activate only if you control three or more artifacts.', cost: { tap: true }, condition: (s, self) => artifactsOf(s, self.controller).length >= 3, mana: { produce: 'any' } }],
  }),
  vintageCard('sth-138', { // Mox Diamond
    asEnters: (c) => {
      const lands = c.s.players[c.controller].hand.filter((id) => hasType(c.s.objects[id], 'Land'));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Mox Diamond: discard a land card, or it goes to the graveyard', options: lands, min: 0, max: Math.min(1, lands.length) });
      if (pick !== undefined) discard(c.s, pick);
      else c.source.memory = { ...(c.source.memory ?? {}), noLand: 1 };
    },
    // The object isn't on the battlefield yet while it asks, so a Mox Diamond that discarded nothing leaves right after it enters.
    triggers: [etb('If you discarded no land card, Mox Diamond goes to the graveyard.', (c) => {
      const o = c.s.objects[c.sourceId];
      if (o?.zone === 'battlefield' && o.memory?.noLand) { log(c.s, 'Mox Diamond goes to the graveyard'); moveObject(c.s, c.sourceId, 'graveyard'); }
    })],
  }),
  vintageCard('mrd-152', { // Chrome Mox
    triggers: [etb('Imprint — When this artifact enters, you may exile a nonartifact, nonland card from your hand.', (c) => {
      const options = c.s.players[c.controller].hand.filter((id) => !hasType(c.s.objects[id], 'Artifact') && !hasType(c.s.objects[id], 'Land'));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Imprint: you may exile a nonartifact, nonland card from your hand', options, min: 0, max: Math.min(1, options.length) });
      if (pick === undefined) return;
      log(c.s, `Chrome Mox imprints ${getDef(c.s.objects[pick].def).name}`);
      const imprint = c.s.objects[pick].def;
      const exiled = moveObject(c.s, pick, 'exile');
      const self = c.s.objects[c.sourceId];
      // `under`: the table shows the exiled card tucked under the Mox.
      if (self?.zone === 'battlefield') self.memory = { ...(self.memory ?? {}), imprint, ...(exiled !== null ? { under: exiled } : {}) };
    })],
    activated: [{ text: "{T}: Add one mana of any of the exiled card's colors.", cost: { tap: true },
      mana: { produce: 'any', colors: (_s, self) => (self.memory?.imprint ? defColors(getDef(String(self.memory.imprint))) as ManaType[] : []) } }],
  }),
  vintageCard('lea-231', { statics: [doesntUntap], activated: [untapSelf('{3}')] }), // Basalt Monolith
  vintageCard('ulg-126', { statics: [doesntUntap], activated: [untapSelf('{4}')] }), // Grim Monolith
  vintageCard('ema-225', { // Mana Crypt
    triggers: [{
      text: 'At the beginning of your upkeep, flip a coin. If you lose the flip, this artifact deals 3 damage to you.',
      on: (_s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller,
      resolve: (c) => {
        const win = randInt(c.s, 2) === 0;
        log(c.s, `Mana Crypt: ${c.s.players[c.controller].name} ${win ? 'wins' : 'loses'} the flip`);
        if (!win) dealDamage(c.s, srcSnap(c), { kind: 'player', id: c.controller }, 3);
      },
    }],
  }),
  vintageCard('mir-307', { // Lion's Eye Diamond
    // A combo piece: bots use it only with nothing left to discard, or with Underworld Breach to escape what they discard.
    activated: [{ text: 'Discard your hand, Sacrifice this artifact: Add three mana of any one color.', cost: { sacrificeSelf: true },
      botWhen: (s, self) => !s.players[self.controller].hand.length || s.battlefield.some((id) => s.objects[id].def === 'thb-161' && s.objects[id].controller === self.controller),
      mana: { produce: 'any', amount: 3, after: (s, _self, p) => { for (const id of [...s.players[p].hand]) discard(s, id); } } }],
  }),
  talisman('mh1-231', ['U', 'R']), talisman('mrd-253', ['U', 'B']), talisman('mrd-256', ['W', 'U']),
  vintageCard('c18-54', { // Coveted Jewel ("{T}: Add three mana of any one color." is parsed from its text)
    triggers: [
      etb('When this artifact enters, draw three cards.', (c) => draw(c.s, c.controller, 3)),
      { text: 'Whenever one or more creatures an opponent controls attack you and aren\'t blocked, that player draws three cards and gains control of this artifact. Untap it.',
        on: (s, e, self) => e.kind === 'step' && e.step === 'declareBlockers' && e.active !== self.controller && !!s.combat
          && s.combat.attackers.some((a) => !s.combat!.blocked.includes(a) && s.combat!.at?.[a] === undefined && s.objects[a]?.controller === e.active),
        resolve: (c) => {
          const e = c.event;
          if (e?.kind !== 'step') return;
          draw(c.s, e.active, 3);
          if (!exists(c.s, c.sourceId, 'battlefield')) return;
          changeController(c.s, c.sourceId, e.active);
          untap(c.s, c.sourceId);
          log(c.s, `${c.s.players[e.active].name} gains control of Coveted Jewel`);
        } },
    ],
  }),
  vintageCard('mh1-220', { // Arcum's Astrolabe
    triggers: [etb('When this artifact enters, draw a card.', (c) => draw(c.s, c.controller))],
    activated: [{ text: '{1}, {T}: Add one mana of any color.', cost: { mana: '{1}', tap: true }, mana: { produce: 'any' } }],
  }),
  vintageCard('ltc-79', { // Relic of Sauron
    activated: [
      { text: '{T}: Add two mana in any combination of {U}, {B}, and/or {R}.', cost: { tap: true }, mana: { produce: ['U', 'B', 'R'], pair: true } },
      { text: '{3}, {T}: Draw two cards, then discard a card.', cost: { mana: '{3}', tap: true }, resolve: (c) => drawDiscard(c, 2, 1) },
    ],
  }),
  vintageCard('tsp-251', { // Chromatic Star
    activated: [{ text: '{1}, {T}, Sacrifice this artifact: Add one mana of any color.', cost: { mana: '{1}', tap: true, sacrificeSelf: true }, mana: { produce: 'any' } }],
    triggers: [dies('When this artifact is put into a graveyard from the battlefield, draw a card.', (c) => draw(c.s, c.controller))],
  }),
  vintageCard('ltr-252', { // Wizard's Rockets
    entersTapped: true,
    // One ability per X (the menu shows them as one, with a number box): X = 1 is one color, 2 a pair, 3+ a combination
    // picked one mana at a time.
    activated: Array.from({ length: 15 }, (_, i) => i + 1).map((x): ActivatedDef => ({
      x, text: '{X}, {T}, Sacrifice this artifact: Add X mana in any combination of colors.', cost: { mana: `{${x}}`, tap: true, sacrificeSelf: true },
      mana: { produce: 'any', ...(x === 2 ? { pair: true } : x >= 3 ? { combo: x } : {}) },
    })),
    triggers: [dies('When this artifact is put into a graveyard from the battlefield, draw a card.', (c) => draw(c.s, c.controller))],
  }),
  // ---- spellbombs, maps and utility
  vintageCard('mrd-141', { activated: [{ text: "{U}, Sacrifice this artifact: Return target creature to its owner's hand.", cost: { mana: '{U}', sacrificeSelf: true }, targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'hand'); } }, sacDraw('{1}')] }), // Aether Spellbomb
  vintageCard('2xm-283', { activated: [{ text: '{R}, Sacrifice this artifact: It deals 2 damage to any target.', cost: { mana: '{R}', sacrificeSelf: true }, targets: [TT.any()], resolve: (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 2); } }, sacDraw('{1}')] }), // Pyrite Spellbomb
  vintageCard('j22-765', { activated: [{ text: '{2}, {T}, Sacrifice this artifact: Search your library for a land card, reveal it, put it into your hand, then shuffle.', cost: { mana: '{2}', tap: true, sacrificeSelf: true }, resolve: (c) => void fetchCard(c, 'Search for a land card', (o) => hasType(o, 'Land'), 'hand') }] }), // Expedition Map
  vintageCard('chk-268', { // Sensei's Divining Top
    activated: [
      { text: '{1}: Look at the top three cards of your library, then put them back in any order.', cost: { mana: '{1}' }, resolve: (c) => {
        const top = c.s.players[c.controller].library.slice(0, 3);
        if (top.length < 2) return;
        const order = orderForTop(c, top, undefined, true);
        c.s.players[c.controller].library.splice(0, top.length, ...order);
      } },
      { text: '{T}: Draw a card, then put this artifact on top of its owner\'s library.', cost: { tap: true }, resolve: (c) => {
        draw(c.s, c.controller);
        if (exists(c.s, c.sourceId, 'battlefield')) moveObject(c.s, c.sourceId, 'library', { position: 'top' });
      } },
    ],
  }),
  vintageCard('fra-169', { // The Echoverse Fulcrum
    triggers: [etb('When The Echoverse Fulcrum enters, draw a card, then discard a card.', (c) => drawDiscard(c, 1, 1))],
    activated: [{ text: '{5}, {T}, Exile The Echoverse Fulcrum: Destroy all creatures. Activate only as a sorcery.', sorcery: true, cost: { mana: '{5}', tap: true, exileSelf: true }, resolve: (c) => { for (const id of c.s.battlefield.filter((x) => isCreatureObj(c.s, c.s.objects[x]))) destroy(c.s, id); } }],
  }),
  vintageCard('big-12', { // Legion Extruder
    triggers: [etb('When this artifact enters, it deals 2 damage to any target.', (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 2); }, { targets: [TT.any()] })],
    activated: [{ text: '{2}, {T}, Sacrifice another artifact: Create a 3/3 colorless Golem artifact creature token.', cost: { mana: '{2}', tap: true, sacrifice: { count: 1, another: true, prompt: 'Sacrifice another artifact', filter: (s, o) => isType(s, o, 'Artifact') } }, resolve: (c) => void makeTokens(c.s, 'token-golem', c.controller) }],
  }),
  vintageCard('brr-54', { // Soul-Guide Lantern
    triggers: [etb('When this artifact enters, exile target card from a graveyard.', (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'exile'); }, { targets: [TT.cardInGraveyard('Target card in a graveyard', () => true)] })],
    activated: [
      { text: "{T}, Sacrifice this artifact: Exile each opponent's graveyard.", cost: { tap: true, sacrificeSelf: true }, resolve: (c) => { for (const id of [...c.s.players[1 - c.controller as PlayerId].graveyard]) moveObject(c.s, id, 'exile'); } },
      { text: '{1}, {T}, Sacrifice this artifact: Draw a card.', cost: { mana: '{1}', tap: true, sacrificeSelf: true }, resolve: (c) => draw(c.s, c.controller) },
    ],
  }),
  vintageCard('arb-133', { // Thopter Foundry
    activated: [{ text: '{1}, Sacrifice a nontoken artifact: Create a 1/1 blue Thopter artifact creature token with flying. You gain 1 life.', cost: { mana: '{1}', sacrifice: { count: 1, prompt: 'Sacrifice a nontoken artifact', filter: (s, o) => isType(s, o, 'Artifact') && !o.token } }, resolve: (c) => { makeTokens(c.s, 'token-thopter-u', c.controller); gainLife(c.s, c.controller, 1); } }],
  }),
  vintageCard('c13-110', { // Goblin Bombardment
    activated: [{ text: 'Sacrifice a creature: This enchantment deals 1 damage to any target.', cost: { sacrifice: { count: 1, prompt: 'Sacrifice a creature', filter: (s, o) => isCreatureObj(s, o) } }, targets: [TT.any()], resolve: (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 1); } }],
  }),
  vintageCard('ice-350', { activated: [{ text: 'Sacrifice a land: You gain 2 life.', cost: { sacrifice: { count: 1, prompt: 'Sacrifice a land', filter: (_s, o) => hasType(o, 'Land') } }, resolve: (c) => gainLife(c.s, c.controller, 2) }] }), // Zuran Orb
  vintageCard('lea-192', { // Fastbond
    extraLands: () => 99,
    triggers: [{ text: "Whenever you play a land, if it wasn't the first land you played this turn, this enchantment deals 1 damage to you.",
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.obj.id === s.turnFlags.landPlayed && s.players[self.controller].landsPlayed >= 2 && e.newId !== null && s.objects[e.newId]?.controller === self.controller,
      resolve: (c) => void dealDamage(c.s, srcSnap(c), { kind: 'player', id: c.controller }, 1) }],
  }),
  vintageCard('usg-218', { // Sneak Attack
    activated: [{ text: '{R}: You may put a creature card from your hand onto the battlefield. That creature gains haste. Sacrifice the creature at the beginning of the next end step.', cost: { mana: '{R}' }, resolve: (c) => {
      const options = c.s.players[c.controller].hand.filter((id) => hasType(c.s.objects[id], 'Creature'));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put a creature card from your hand onto the battlefield', options, min: 0, max: Math.min(1, options.length) });
      if (pick === undefined) return;
      const n = moveObject(c.s, pick, 'battlefield', { controller: c.controller });
      if (n === null) return;
      grant(c.s, [n], ['haste']);
      atNextEndStep(c, { name: 'sneakAttackSacrifice', data: { id: n } });
    } }],
  }),
  vintageCard('woe-38', { // Virtue of Loyalty
    adventure: { spell: { resolve: (c) => void makeTokens(c.s, 'token-knight-vigilance', c.controller) } }, // Ardenvale Fealty
    triggers: [{
      text: 'At the beginning of your end step, put a +1/+1 counter on each creature you control. Untap those creatures.',
      on: (_s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller,
      resolve: (c) => { for (const id of creaturesOf(c.s, c.controller)) { addCounters(c.s, id, '+1/+1', 1); untap(c.s, id); } },
    }],
  }),
  vintageCard('afr-33', { // Portable Hole
    triggers: [
      etb('When this artifact enters, exile target nonland permanent an opponent controls with mana value 2 or less until this artifact leaves the battlefield.', (c) => exileUntilLeaves(c, firstObj(c)), {
        targets: [T.where('Target nonland permanent an opponent controls with mana value 2 or less', (s, o, c) => o.controller !== c && !isType(s, o, 'Land') && chars(s, o).manaValue <= 2)],
      }),
      leaves('When this artifact leaves the battlefield, return the exiled card.', (c) => returnHeld(c)),
    ],
  }),
  vintageCard('neo-40', { // Touch the Spirit Realm
    activated: [{ text: "Channel — {1}{W}, Discard this card: Exile target artifact or creature. Return it to the battlefield under its owner's control at the beginning of the next end step.",
      zone: 'hand', cost: { mana: '{1}{W}', discardSelf: true }, targets: [T.where('Target artifact or creature', (s, o) => isType(s, o, 'Artifact', 'Creature'))],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        const n = moveObject(c.s, id, 'exile');
        if (n !== null) atNextEndStep(c, { name: 'returnFromExile', data: { ids: [n] } });
      } }],
    triggers: [
      etb('When this enchantment enters, exile up to one target artifact or creature until this enchantment leaves the battlefield.', (c) => exileUntilLeaves(c, firstObj(c)), {
        targets: [TT.upTo(T.where('Up to one target artifact or creature', (s, o) => isType(s, o, 'Artifact', 'Creature')))],
      }),
      leaves('When this enchantment leaves the battlefield, return the exiled card.', (c) => returnHeld(c)),
    ],
  }),
  vintageCard('eoe-52', { // Cryogen Relic
    activated: [{ text: '{1}{U}, Sacrifice this artifact: Put a stun counter on up to one target tapped creature.', cost: { mana: '{1}{U}', sacrificeSelf: true },
      targets: [TT.upTo(T.where('Up to one target tapped creature', (s, o) => isCreatureObj(s, o) && o.tapped))],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) addCounters(c.s, id, 'stun', 1); } }],
    triggers: [
      etb('When this artifact enters, draw a card.', (c) => draw(c.s, c.controller)),
      leaves('When this artifact leaves the battlefield, draw a card.', (c) => draw(c.s, c.controller)),
    ],
  }),
  vintageCard('khm-169', { // Esika's Chariot
    activated: [{ text: 'Crew 4', cost: { tapPower: 4 }, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'types', objs: [c.sourceId], addTypes: ['Creature'], until: 'eot', timestamp: c.s.timestamp++ }); } }],
    triggers: [
      etb("When Esika's Chariot enters, create two 2/2 green Cat creature tokens.", (c) => void makeTokens(c.s, 'token-cat', c.controller, 2)),
      { text: "Whenever Esika's Chariot attacks, create a token that's a copy of target token you control.",
        on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id,
        targets: [T.where('Target token you control', (_s, o, p) => o.token && o.controller === p)],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) copyPermanent(c.s, obj(c.s, id), c.controller); } },
    ],
  }),
  // ---- equipment
  vintageCard('mrd-199', { // Lightning Greaves
    statics: [{ text: 'Equipped creature has haste and shroud.', layer: 6, affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => { c.keywords.add('haste'); c.keywords.add('shroud'); } }],
    activated: [equip('{0}')],
  }),
  vintageCard('dst-140', { // Skullclamp
    statics: [equipped(1, -1)],
    triggers: [{
      text: 'Whenever equipped creature dies, draw two cards.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && (s.objects[self.id]?.attachedTo === e.obj.id || self.attachedTo === e.obj.id),
      resolve: (c) => draw(c.s, c.controller, 2),
    }],
    activated: [equip('{1}')],
  }),
];

register(...ARTIFACT_TOKENS, ...ARTIFACTS);
