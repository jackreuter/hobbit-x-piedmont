// Vintage cube cards, batch 2: self-contained creatures, artifacts and spells.
import type { CardDef, Ctx, TriggerDef } from '../../engine/def';
import { addCounters, addMana, gainLife, atNextEndStep, dealDamage, destroy, discard, draw, firstObj, makeTokens, mayPlayFromExile, sacrifice, searchLibrary, T, untap } from '../../engine/effects';
import { payMana } from '../../engine/engine';
import { manaValue, parseCost } from '../../engine/mana';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { randInt, shuffle } from '../../engine/rng';
import { chars, exists, log, lostAbilities, moveObject, obj, opponent } from '../../engine/state';
import type { ManaType, ObjId, PlayerId } from '../../engine/types';
import { joinAttack, mobilize, etb, hasSubtype, hasType, isCreatureObj, landEnters, mill, mvOf, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

const firstPlayer = (c: Ctx): PlayerId | undefined => { const t = c.targets[0]?.[0]; return t?.kind === 'player' ? t.id : undefined; };
const creatureCount = (c: Ctx) => c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && isCreatureObj(c.s, c.s.objects[id])).length;
const pickColor = (c: Ctx, colors: ManaType[] = ['W', 'U', 'B', 'R', 'G']): ManaType =>
  colors.length === 1 ? colors[0] : colors[c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a color of mana', options: colors.map((k) => `{${k}}`) })] ?? colors[0];
const grantHaste = (c: Ctx, id: ObjId) => c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [id], keywords: ['haste'], until: 'eot', timestamp: c.s.timestamp++ });
const combatDamageToPlayer = (text: string, resolve: (c: Ctx, p: PlayerId) => void): TriggerDef => ({
  text, on: (_s, e, self) => e.kind === 'damage' && e.combat && e.source.id === self.id && e.target.kind === 'player',
  resolve: (c) => { const e = c.event; if (e?.kind === 'damage' && e.target.kind === 'player') resolve(c, e.target.id); },
});
const attacksSelf = (text: string, resolve: (c: Ctx) => void, more: Partial<TriggerDef> = {}): TriggerDef => ({ text, on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve, ...more });
/** The caster looks at an opponent's hand and may pick a nonland card. */
const pickFromHand = (c: Ctx, p: PlayerId, prompt: string): ObjId | undefined => {
  const hand = c.s.players[p].hand;
  const options = hand.filter((id) => !hasType(c.s.objects[id], 'Land'));
  return c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt, options, min: 0, max: Math.min(1, options.length), reveal: [...hand] })[0];
};

registerSpecial('returnHeldToHand', {
  text: () => 'Return the exiled card to its owner’s hand',
  resolve: (c, d) => { const id = Number(d.id); if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'hand'); },
});

export const BATCH2_TOKENS: CardDef[] = [
  { key: 'token-eldrazi-spawn', name: 'Eldrazi Spawn', token: true, colors: [], types: ['Creature'], subtypes: ['Eldrazi', 'Spawn'], power: 0, toughness: 1,
    activated: [{ text: 'Sacrifice this token: Add {C}.', cost: { sacrificeSelf: true }, mana: { produce: ['C'] } }] },
  { key: 'token-rabbit', name: 'Rabbit', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Rabbit'], power: 1, toughness: 1 },
  { key: 'token-elemental-53', name: 'Elemental', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Elemental'], power: 5, toughness: 3 },
  { key: 'token-pest-2', name: 'Pest', token: true, colors: ['B', 'G'], types: ['Creature'], subtypes: ['Pest'], power: 1, toughness: 1,
    triggers: [{ text: 'When this token dies, you gain 1 life.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id, resolve: (c) => gainLife(c.s, c.controller, 1) }] },
];

export const BATCH2: CardDef[] = [
  vintageCard('pip-619', { // Alpha Deathclaw
    triggers: [
      etb('When this creature enters, destroy target permanent.', (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) destroy(c.s, id); }, { targets: [T.permanent()] }),
    ],
    activated: [{ text: '{5}{B}{G}: Monstrosity 4.', cost: { mana: '{5}{B}{G}' }, targets: [T.permanent('Target permanent to destroy if it becomes monstrous')], resolve: (c) => {
      const o = c.s.objects[c.sourceId];
      if (!o || o.zone !== 'battlefield' || o.memory?.monstrous) return;
      addCounters(c.s, c.sourceId, '+1/+1', 4);
      o.memory = { ...(o.memory ?? {}), monstrous: 1 };
      log(c.s, 'Alpha Deathclaw becomes monstrous');
      const id = firstObj(c);
      if (id !== undefined && exists(c.s, id, 'battlefield')) destroy(c.s, id);
    } }],
  }),
  vintageCard('eld-39', { // Brazen Borrower
    blocksOnly: (s, _blocker, attacker) => chars(s, attacker).keywords.has('flying'),
    adventure: { spell: { targets: [T.where('Target nonland permanent an opponent controls', (s, o, p) => o.controller !== p && !chars(s, o).types.includes('Land'))], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'hand'); } } },
  }),
  vintageCard('hob-305', { // Bejeweled Warg
    triggers: [combatDamageToPlayer('Whenever this creature deals combat damage to a player, choose one — put a +1/+1 counter on target Wolf you control; or create a Treasure token.', (c) => {
      const wolves = c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && hasSubtype(c.s.objects[id], 'Wolf'));
      const mode = wolves.length ? c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose one', options: ['Put a +1/+1 counter on a Wolf you control', 'Create a Treasure token'] }) : 1;
      if (mode === 1) { makeTokens(c.s, 'token-treasure', c.controller); return; }
      const [w] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose a Wolf you control', options: wolves, min: 1, max: 1 });
      if (w !== undefined) addCounters(c.s, w, '+1/+1', 1);
    })],
  }),
  vintageCard('fut-161', { // Coalition Relic
    activated: [{ text: '{T}: Put a charge counter on this artifact.', cost: { tap: true }, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, 'charge', 1); } }],
    triggers: [{ text: 'At the beginning of your first main phase, remove all charge counters from this artifact. Add one mana of any color for each charge counter removed this way.',
      on: (s, e, self) => e.kind === 'step' && e.step === 'main1' && e.active === self.controller && (s.objects[self.id]?.counters.charge ?? 0) > 0,
      resolve: (c) => {
        const o = c.s.objects[c.sourceId];
        const n = o?.counters.charge ?? 0;
        if (!o || !n) return;
        o.counters.charge = 0;
        for (let i = 0; i < n; i++) addMana(c.s, c.controller, pickColor(c));
      } }],
  }),
  vintageCard('cns-58', {}), // Cogwork Librarian (its text is about drafting)
  vintageCard('cns-61', { activated: [{ text: '{T}: Draw a card, then discard a card.', cost: { tap: true }, resolve: (c) => {
    draw(c.s, c.controller, 1);
    const hand = c.s.players[c.controller].hand;
    if (hand.length) { const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: 1, max: 1 }); if (d !== undefined) discard(c.s, d); }
  } }] }), // Deal Broker (the drafting part is outside the game)
  vintageCard('lci-102', { // Deep-Cavern Bat
    triggers: [
      etb("When this creature enters, look at target opponent's hand. You may exile a nonland card from it until this creature leaves the battlefield.", (c) => {
        const p = firstPlayer(c) ?? opponent(c.controller);
        const pick = pickFromHand(c, p, 'You may exile a nonland card until this creature leaves the battlefield');
        if (pick === undefined) return;
        const n = moveObject(c.s, pick, 'exile');
        const src = c.s.objects[c.sourceId];
        if (n === null) return;
        if (src?.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), heldCard: n };
        else moveObject(c.s, n, 'hand');
      }, { targets: [T.opponent()] }),
      { text: 'When it leaves, the exiled card returns to its owner’s hand.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id === self.id && !!self.memory?.heldCard,
        resolve: (c) => { const id = Number(c.source.memory?.heldCard); if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'hand'); } },
    ],
  }),
  vintageCard('mom-58', { // Faerie Mastermind
    triggers: [{ text: 'Whenever an opponent draws their second card each turn, you draw a card.',
      on: (s, e, self) => e.kind === 'draw' && e.player !== self.controller && s.turnLog.filter((x) => x.kind === 'draw' && x.player === e.player).length === 2,
      resolve: (c) => draw(c.s, c.controller, 1) }],
    activated: [{ text: '{3}{U}: Each player draws a card.', cost: { mana: '{3}{U}' }, resolve: (c) => { draw(c.s, c.controller, 1); draw(c.s, opponent(c.controller), 1); } }],
  }),
  vintageCard('mir-66', { // Flash
    spell: { resolve: (c) => {
      const options = c.s.players[c.controller].hand.filter((id) => hasType(c.s.objects[id], 'Creature'));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a creature card from your hand onto the battlefield', options, min: 0, max: Math.min(1, options.length) });
      if (pick === undefined) return;
      const cost = parseCost(getDef(c.s.objects[pick].def).cost);
      cost.generic = Math.max(0, cost.generic - 2);
      const n = moveObject(c.s, pick, 'battlefield', { controller: c.controller });
      if (n === null) return;
      const trial = structuredClone(c.s); trial.autoPay = true;
      const can = payMana(trial, c.controller, cost);
      if (can && c.ask<boolean>(c.controller, { kind: 'yesno', prompt: `Pay its mana cost reduced by {2} to keep ${getDef(c.s.objects[n].def).name}?` })) {
        const auto = c.s.autoPay; c.s.autoPay = true; const paid = payMana(c.s, c.controller, cost); c.s.autoPay = auto;
        if (paid) return;
      }
      sacrifice(c.s, n);
    } },
  }),
  vintageCard('big-11', { // Generous Plunderer
    triggers: [
      { text: 'At the beginning of your upkeep, you may create a Treasure token. When you do, target opponent creates a tapped Treasure token.', optional: 'Create a Treasure (and give your opponent a tapped one)?',
        on: (_s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller,
        resolve: (c) => { makeTokens(c.s, 'token-treasure', c.controller); makeTokens(c.s, 'token-treasure', opponent(c.controller), 1, { tapped: true }); } },
      attacksSelf('Whenever this creature attacks, it deals damage to defending player equal to the number of artifacts they control.', (c) => {
        const p = opponent(c.controller);
        const n = c.s.battlefield.filter((id) => c.s.objects[id].controller === p && chars(c.s, c.s.objects[id]).types.includes('Artifact')).length;
        if (n) dealDamage(c.s, srcSnap(c), { kind: 'player', id: p }, n);
      }),
    ],
  }),
  vintageCard('tmp-290', { // Grindstone
    activated: [{ text: '{3}, {T}: Target player mills two cards. If two cards that share a color were milled this way, repeat this process.', cost: { mana: '{3}', tap: true }, targets: [T.player()], resolve: (c) => {
      const p = firstPlayer(c) ?? opponent(c.controller);
      // Painter's Servant (a manual card) makes every card share its color: with one in play, the whole library goes.
      const painted = c.s.battlefield.some((id) => c.s.objects[id].def === 'shm-257' && !lostAbilities(c.s, c.s.objects[id]));
      for (let guard = 0; guard < 200; guard++) {
        // Looked at before they move: a card that shuffles itself back in (Blightsteel Colossus) counts as milled too.
        const two = c.s.players[p].library.slice(0, 2);
        const colors = two.map((id) => new Set(chars(c.s, c.s.objects[id]).colors));
        mill(c.s, p, two.length);
        if (two.length < 2 || !(painted || [...colors[0]].some((k) => colors[1].has(k)))) return;
      }
    } }],
  }),
  vintageCard('clu-4', { // Headliner Scarlett
    triggers: [
      etb("When Headliner Scarlett enters, creatures target player controls can't block this turn.", (c) => {
        const p = firstPlayer(c) ?? opponent(c.controller);
        for (const id of c.s.battlefield) { const o = c.s.objects[id]; if (o.controller === p && isCreatureObj(c.s, o)) o.memory = { ...(o.memory ?? {}), cantBlockTurn: c.s.turn }; }
      }, { targets: [T.player()] }),
      { text: 'At the beginning of your upkeep, exile the top card of your library face down. You may look at and play that card this turn.',
        on: (_s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller,
        resolve: (c) => { const top = c.s.players[c.controller].library[0]; if (top === undefined) return; const n = moveObject(c.s, top, 'exile'); if (n === null) return;
          c.s.objects[n].memory = { ...(c.s.objects[n].memory ?? {}), hiddenExile: 1 }; // face down: only they see it (redact)
          mayPlayFromExile(c.s, n, c.controller, c.s.turn); } },
    ],
  }),
  vintageCard('blc-9', { // Jacked Rabbit
    triggers: [
      etb('Ravenous (This creature enters with X +1/+1 counters on it. If X is 5 or more, draw a card when it enters.)', (c) => {
        const x = Number(c.s.objects[c.sourceId]?.memory?.x ?? 0);
        if (x && exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', x);
        if (x >= 5) draw(c.s, c.controller, 1);
      }),
      attacksSelf("Whenever this creature attacks, create a number of 1/1 white Rabbit creature tokens equal to this creature's power.", (c) => {
        const o = c.s.objects[c.sourceId];
        const n = o?.zone === 'battlefield' ? chars(c.s, o).power : 0;
        if (n > 0) makeTokens(c.s, 'token-rabbit', c.controller, n);
      }),
    ],
  }),
  vintageCard('trk-204', { // Jadzia Dax, Living Legacy
    triggers: [{ text: 'At the beginning of your first main phase, put a +1/+1 counter on Jadzia Dax, then add an amount of {G} equal to the number of counters on her.',
      on: (_s, e, self) => e.kind === 'step' && e.step === 'main1' && e.active === self.controller,
      resolve: (c) => {
        if (!exists(c.s, c.sourceId, 'battlefield')) return;
        addCounters(c.s, c.sourceId, '+1/+1', 1);
        const n = Object.values(c.s.objects[c.sourceId].counters).reduce((a, b) => a + b, 0);
        if (n) addMana(c.s, c.controller, 'G', n);
      } }],
    activated: [{ text: 'Transfer Symbiont — {2}{G}, Discard this card: Put two +1/+1 counters on target creature.', zone: 'hand', cost: { mana: '{2}{G}', discardSelf: true }, targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined) addCounters(c.s, id, '+1/+1', 2); } }],
  }),
  vintageCard('blb-181', { // Keen-Eyed Curator
    activated: [{ text: '{1}: Exile target card from a graveyard.', cost: { mana: '{1}' }, targets: [TT.cardInGraveyard('Target card in a graveyard', () => true)], resolve: (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'graveyard')) return;
      const types = getDef(c.s.objects[id].def).types;
      moveObject(c.s, id, 'exile');
      const src = c.s.objects[c.sourceId];
      if (src?.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), curated: [...new Set([...String(src.memory?.curated ?? '').split(',').filter(Boolean), ...types])].join(',') };
    } }],
    statics: [{ text: 'As long as there are four or more card types among cards exiled with this creature, it gets +4/+4 and has trample.', layer: '7c',
      affects: (_s, self, o) => self.id === o.id && String(self.memory?.curated ?? '').split(',').filter(Boolean).length >= 4,
      apply: (c) => { c.power += 4; c.toughness += 4; c.keywords.add('trample'); } }],
  }),
  vintageCard('c21-53', { // Laelia, the Blade Reforged
    triggers: [
      attacksSelf('Whenever Laelia attacks, exile the top card of your library. You may play that card this turn.', (c) => {
        const top = c.s.players[c.controller].library[0];
        if (top === undefined) return;
        const n = moveObject(c.s, top, 'exile');
        if (n !== null) mayPlayFromExile(c.s, n, c.controller, c.s.turn);
      }),
      { text: 'Whenever one or more cards are put into exile from your library and/or your graveyard, put a +1/+1 counter on Laelia.', oneOrMore: true,
        on: (_s, e, self) => e.kind === 'zoneChange' && e.to === 'exile' && (e.from === 'library' || e.from === 'graveyard') && e.obj.owner === self.controller,
        resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', 1); } },
    ],
  }),
  vintageCard('dft-212', { // Loot, the Pathfinder
    activated: [
      { text: 'Exhaust — {G}, {T}: Add three mana of any one color.', cost: { mana: '{G}', tap: true }, condition: (_s, self) => !self.memory?.exhaustG, resolve: (c) => {
        const o = c.s.objects[c.sourceId]; if (o) o.memory = { ...(o.memory ?? {}), exhaustG: 1 };
        addMana(c.s, c.controller, pickColor(c), 3);
      } },
      { text: 'Exhaust — {U}, {T}: Draw three cards.', cost: { mana: '{U}', tap: true }, condition: (_s, self) => !self.memory?.exhaustU, resolve: (c) => {
        const o = c.s.objects[c.sourceId]; if (o) o.memory = { ...(o.memory ?? {}), exhaustU: 1 };
        draw(c.s, c.controller, 3);
      } },
      { text: 'Exhaust — {R}, {T}: Loot deals 3 damage to any target.', cost: { mana: '{R}', tap: true }, targets: [TT.any()], condition: (_s, self) => !self.memory?.exhaustR, resolve: (c) => {
        const o = c.s.objects[c.sourceId]; if (o) o.memory = { ...(o.memory ?? {}), exhaustR: 1 };
        const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 3);
      } },
    ],
  }),
  vintageCard('mh3-161', { // Malevolent Rumble
    spell: { resolve: (c) => {
      const lib = c.s.players[c.controller].library;
      const top = lib.slice(0, 4);
      const options = top.filter((id) => getDef(c.s.objects[id].def).types.some((t) => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t)));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a permanent card into your hand', options, min: 0, max: Math.min(1, options.length), reveal: top });
      if (pick !== undefined) moveObject(c.s, pick, 'hand');
      for (const id of top) if (id !== pick && c.s.objects[id]?.zone === 'library') moveObject(c.s, id, 'graveyard');
      makeTokens(c.s, 'token-eldrazi-spawn', c.controller);
    } },
  }),
  vintageCard('pecl-110p', { // Moonshadow
    entersWithCounters: { '-1/-1': 6 },
    triggers: [{ text: 'Whenever one or more permanent cards are put into your graveyard from anywhere while this creature has a -1/-1 counter on it, remove a -1/-1 counter from this creature.', oneOrMore: true,
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'graveyard' && e.obj.owner === self.controller && !e.obj.token && (s.objects[self.id]?.counters['-1/-1'] ?? 0) > 0
        && getDef(e.obj.def).types.some((t) => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t)),
      resolve: (c) => { const o = c.s.objects[c.sourceId]; if (o?.zone === 'battlefield' && (o.counters['-1/-1'] ?? 0) > 0) o.counters['-1/-1'] -= 1; } }],
  }),
  vintageCard('voc-14', { // Occult Epiphany
    spell: { resolve: (c) => {
      const x = Number(c.item?.extra?.x ?? 0);
      if (!x) return;
      draw(c.s, c.controller, x);
      const hand = c.s.players[c.controller].hand;
      const k = Math.min(x, hand.length);
      const picked = k ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `Discard ${k} cards`, options: [...hand], min: k, max: k }) : [];
      const types = new Set(picked.flatMap((id) => getDef(c.s.objects[id].def).types));
      for (const id of picked) discard(c.s, id);
      if (types.size) makeTokens(c.s, 'token-spirit', c.controller, types.size);
    } },
  }),
  vintageCard('c21-65', { // Pest Infestation
    spell: {
      targetsFor: (extra) => [{ ...T.where('Up to X target artifacts and/or enchantments', (s, o) => chars(s, o).types.some((t) => t === 'Artifact' || t === 'Enchantment')), min: 0, max: Number(extra.x ?? 0) }],
      resolve: (c) => {
        for (const t of c.targets[0] ?? []) if (t.kind === 'object' && exists(c.s, t.id, 'battlefield')) destroy(c.s, t.id);
        const x = Number(c.item?.extra?.x ?? 0);
        if (x) makeTokens(c.s, 'token-pest-2', c.controller, 2 * x);
      },
    },
  }),
  vintageCard('tmt-167', { // Raph & Mikey, Troublemakers
    triggers: [attacksSelf('Whenever Raph & Mikey attack, reveal cards from the top of your library until you reveal a creature card. Put that card onto the battlefield tapped and attacking and the rest on the bottom of your library in a random order.', (c) => {
      const lib = c.s.players[c.controller].library;
      const i = lib.findIndex((id) => hasType(c.s.objects[id], 'Creature'));
      const revealed = i < 0 ? [...lib] : lib.slice(0, i);
      const hit = i < 0 ? undefined : lib[i];
      lib.splice(0, i < 0 ? lib.length : i + 1);
      shuffle(c.s, revealed);
      lib.push(...revealed);
      if (hit === undefined) return;
      c.s.players[c.controller].library.unshift(hit);
      const n = moveObject(c.s, hit, 'battlefield', { controller: c.controller, tapped: true });
      if (n !== null) joinAttack(c, [n]);
    })],
  }),
  vintageCard('trk-127', { // Salt Vampire
    triggers: [etb("When this creature enters, look at target opponent's hand. You may choose a nonland card from it. If you do, that player exiles that card, then draws a card.", (c) => {
      const p = firstPlayer(c) ?? opponent(c.controller);
      const pick = pickFromHand(c, p, 'You may choose a nonland card for them to exile');
      if (pick === undefined) return;
      moveObject(c.s, pick, 'exile');
      draw(c.s, p, 1);
    }, { targets: [T.opponent()] })],
  }),
  vintageCard('j25-24', { // Scythecat Cub
    triggers: [{ text: 'Landfall — Whenever a land you control enters, put a +1/+1 counter on target creature you control. If this is the second time this ability has resolved this turn, double the number of +1/+1 counters on that creature instead.',
      on: (s, e, self) => landEnters(s, e, self) !== null, targets: [T.creatureYouControl()],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        const key = `scythecat:${c.sourceId}`;
        c.s.turnFlags[key] = (Number(c.s.turnFlags[key] ?? 0) + 1) as never;
        if (Number(c.s.turnFlags[key]) === 2) { const n = c.s.objects[id].counters['+1/+1'] ?? 0; if (n) addCounters(c.s, id, '+1/+1', n); }
        else addCounters(c.s, id, '+1/+1', 1);
      } }],
  }),
  vintageCard('fra-93', { // Stingcaster Mage
    triggers: [etb('When this creature enters, target instant or sorcery card in your graveyard gains flashback until end of turn. The flashback cost is equal to its mana cost.', (c) => {
      const id = firstObj(c);
      if (id !== undefined && exists(c.s, id, 'graveyard')) c.s.mayPlay.push({ id, player: c.controller, untilTurn: c.s.turn, exileAfter: true });
    }, { targets: [TT.cardInGraveyard('Target instant or sorcery card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery'))] })],
  }),
  vintageCard('tdm-127', { // Tersa Lightshatter
    triggers: [
      etb('When Tersa Lightshatter enters, discard up to two cards, then draw that many cards.', (c) => {
        const hand = c.s.players[c.controller].hand;
        const picked = hand.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard up to two cards, then draw that many', options: [...hand], min: 0, max: Math.min(2, hand.length) }) : [];
        for (const id of picked) discard(c.s, id);
        if (picked.length) draw(c.s, c.controller, picked.length);
      }),
      attacksSelf('Whenever Tersa Lightshatter attacks, if there are seven or more cards in your graveyard, exile a card at random from your graveyard. You may play that card this turn.', (c) => {
        const gy = c.s.players[c.controller].graveyard;
        if (gy.length < 7) return;
        const n = moveObject(c.s, gy[randInt(c.s, gy.length)], 'exile');
        if (n !== null) mayPlayFromExile(c.s, n, c.controller, c.s.turn);
      }),
    ],
  }),
  vintageCard('usg-103', { // Time Spiral
    spell: { resolve: (c) => {
      for (const p of [c.controller, opponent(c.controller)]) {
        for (const id of [...c.s.players[p].hand, ...c.s.players[p].graveyard]) moveObject(c.s, id, 'library');
        shuffle(c.s, c.s.players[p].library);
        draw(c.s, p, 7);
      }
      const lands = c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && c.s.objects[id].tapped && hasType(c.s.objects[id], 'Land'));
      const pick = lands.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Untap up to six lands', options: lands, min: 0, max: Math.min(6, lands.length) }) : [];
      for (const id of pick) untap(c.s, id);
      if (c.item) c.item.extra = { ...(c.item.extra ?? {}), flashback: 1 }; // "Exile Time Spiral"
    } },
  }),
  vintageCard('c14-50', { // Titania, Protector of Argoth
    triggers: [
      etb('When Titania enters, return target land card from your graveyard to the battlefield.', (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'battlefield', { controller: c.controller }); },
        { targets: [TT.cardInGraveyard('Target land card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.includes('Land'))] }),
      { text: 'Whenever a land you control is put into a graveyard from the battlefield, create a 5/3 green Elemental creature token.',
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.controller === self.controller && (e.obj.types ?? []).includes('Land'),
        resolve: (c) => void makeTokens(c.s, 'token-elemental-53', c.controller) },
    ],
  }),
  vintageCard('fin-248', { // Vivi Ornitier
    activated: [{ text: '{0}: Add X mana in any combination of {U} and/or {R}, where X is Vivi Ornitier’s power. Activate only during your turn and only once each turn.', cost: {}, oncePerTurn: true,
      condition: (s, self) => s.active === self.controller,
      resolve: (c) => {
        const o = c.s.objects[c.sourceId];
        const x = o?.zone === 'battlefield' ? chars(c.s, o).power : 0;
        for (let i = 0; i < x; i++) addMana(c.s, c.controller, pickColor(c, ['U', 'R']));
      } }],
    triggers: [{ text: 'Whenever you cast a noncreature spell, put a +1/+1 counter on Vivi Ornitier and it deals 1 damage to each opponent.',
      on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && !e.types.includes('Creature'),
      resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', 1); dealDamage(c.s, srcSnap(c), { kind: 'player', id: opponent(c.controller) }, 1); } }],
  }),
  vintageCard('tdm-33', { // Voice of Victory
    opponentsCantCastOnYourTurn: true,
    triggers: [attacksSelf('Mobilize 2 (Whenever this creature attacks, create two tapped and attacking 1/1 red Warrior creature tokens. Sacrifice them at the beginning of the next end step.)', (c) => mobilize(c, 2))],
  }),
  vintageCard('peld-110p', { // Wishclaw Talisman
    entersWithCounters: { wish: 3 },
    activated: [{ text: '{1}, {T}, Remove a wish counter from this artifact: Search your library for a card, put it into your hand, then shuffle. An opponent gains control of this artifact. Activate only during your turn.',
      cost: { mana: '{1}', tap: true, removeCounter: { counter: 'wish', count: 1 } }, condition: (s, self) => s.active === self.controller,
      resolve: (c) => {
        const id = searchLibrary(c, c.controller, 'Search your library for a card', () => true);
        if (id !== undefined) moveObject(c.s, id, 'hand');
        const o = c.s.objects[c.sourceId];
        if (o?.zone === 'battlefield') { o.controller = opponent(c.controller); o.controlSince = c.s.turn; log(c.s, `${c.s.players[o.controller].name} gains control of Wishclaw Talisman`); }
      } }],
  }),
  vintageCard('tmt-53', { // Sewer-veillance Cam
    triggers: [
      etb('When this artifact enters, you may tap or untap target creature.', (c) => toggleTap(c), { targets: [{ ...T.creature(), min: 0, max: 1 }] }),
      { text: 'When this artifact leaves the battlefield, you may tap or untap target creature.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id === self.id, targets: [{ ...T.creature(), min: 0, max: 1 }], resolve: (c) => toggleTap(c) },
    ],
    activated: [{ text: '{3}{U}, Sacrifice this artifact: Draw two cards.', cost: { mana: '{3}{U}', sacrificeSelf: true }, resolve: (c) => draw(c.s, c.controller, 2) }],
  }),
];

function toggleTap(c: Ctx): void {
  const id = firstObj(c);
  if (id === undefined || !exists(c.s, id, 'battlefield')) return;
  const o = obj(c.s, id);
  o.tapped = !o.tapped;
  log(c.s, `${getDef(o.def).name} becomes ${o.tapped ? 'tapped' : 'untapped'}`);
}

register(...BATCH2_TOKENS, ...BATCH2);
void manaValue; void mvOf; void grantHaste;
