// Vintage cube cards with self-contained text: rituals, Baubles, manlands, Hierarchs and the like.
import type { ActivatedDef, CardDef, Ctx, TriggerDef } from '../../engine/def';
import { addCounters, addMana, amass, atNextEndStep, copyPermanent, dealDamage, destroy, discard, draw, firstObj, grant, loseLife, makeTokens, mayPlayFromExile, pump, sacrifice, searchLibrary, shieldedFromOpponent, T, tap, transform, untap } from '../../engine/effects';
import { copyStackItem, payMana } from '../../engine/engine';
import { parseCost } from '../../engine/mana';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { randInt, shuffle } from '../../engine/rng';
import { chars, exists, log, moveObject, obj, opponent, snapshot } from '../../engine/state';
import type { GameState, ObjId, PlayerId } from '../../engine/types';
import { dies, etb, hasType, isCreatureObj, landEnters, mvOf, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

const creatureOrWalker = (prompt = 'Target creature or planeswalker') => T.where(prompt, (s, o) => chars(s, o).types.some((t) => t === 'Creature' || t === 'Planeswalker'));
const nonland = (prompt = 'Target nonland permanent') => T.where(prompt, (s, o) => !chars(s, o).types.includes('Land'));
const destroyFirst = (c: Ctx) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) destroy(c.s, id); };
const firstPlayer = (c: Ctx): PlayerId | undefined => { const t = c.targets[0]?.[0]; return t?.kind === 'player' ? t.id : undefined; };
const handDiscard = (prompt: string) => ({ count: 1, prompt, zone: 'hand' as const, filter: () => true });

/** Devotion to a color: its symbols among the mana costs of permanents p controls. */
function devotion(s: GameState, p: PlayerId, color: string): number {
  let n = 0;
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (o.controller !== p) continue;
    for (const m of (getDef(o.def).cost ?? '').matchAll(/\{([^}]+)\}/g)) if (m[1].includes(color)) n++;
  }
  return n;
}

/** p sacrifices n permanents of their choice. */
function sacrificeN(c: Ctx, p: PlayerId, n: number): void {
  if (shieldedFromOpponent(c.s, p)) { log(c.s, `${c.s.players[p].name} can't be made to sacrifice`); return; } // Tamiyo
  const mine = c.s.battlefield.filter((id) => c.s.objects[id].controller === p);
  const k = Math.min(n, mine.length);
  if (!k) return;
  for (const id of c.ask<ObjId[]>(p, { kind: 'objects', prompt: `Sacrifice ${k} permanent${k === 1 ? '' : 's'}`, options: mine, min: k, max: k })) if (exists(c.s, id, 'battlefield')) sacrifice(c.s, id);
}

/** p shuffles their graveyard into their library. */
function shuffleGraveyardIn(s: GameState, p: PlayerId): void {
  for (const id of [...s.players[p].graveyard]) moveObject(s, id, 'library');
  shuffle(s, s.players[p].library);
  log(s, `${s.players[p].name} shuffles their graveyard into their library`);
}

/** p discards n cards of their choice. */
function discardN(c: Ctx, p: PlayerId, n: number): void {
  if (shieldedFromOpponent(c.s, p)) { log(c.s, `${c.s.players[p].name} can't be made to discard`); return; } // Tamiyo
  const hand = c.s.players[p].hand;
  const k = Math.min(n, hand.length);
  if (!k) return;
  for (const id of c.ask<ObjId[]>(p, { kind: 'objects', prompt: `Discard ${k} card${k === 1 ? '' : 's'}`, options: [...hand], min: k, max: k })) discard(c.s, id);
}

/** Exalted: "Whenever a creature you control attacks alone, that creature gets +1/+1 until end of turn." */
const exalted: TriggerDef = {
  text: 'Exalted',
  on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.length === 1,
  resolve: (c) => { const e = c.event; if (e?.kind === 'attackersDeclared' && exists(c.s, e.attackers[0], 'battlefield')) pump(c.s, [e.attackers[0]], 1, 1); },
};

registerSpecial('baubleDraw', {
  text: () => 'Draw a card (Bauble)',
  resolve: (c) => draw(c.s, c.controller, 1),
});
/** A Bauble: look at something, then draw at the beginning of the next turn's upkeep. */
const bauble = (text: string, look: (c: Ctx, p: PlayerId) => void): ActivatedDef => ({
  text, cost: { tap: true, sacrificeSelf: true }, targets: [T.player()],
  resolve: (c) => {
    look(c, firstPlayer(c) ?? opponent(c.controller));
    c.s.delayed.push({ at: 'upkeep', controller: c.controller, sourceId: c.sourceId, source: srcSnap(c), special: { name: 'baubleDraw', data: {} } });
  },
});

/** A manland: "{cost}: Until end of turn, this land becomes a P/T creature ... It's still a land." */
const manland = (cost: string, power: number, toughness: number, keywords: string[], text: string, unblockable = false): ActivatedDef => ({
  text, cost: { mana: cost },
  resolve: (c) => {
    if (!exists(c.s, c.sourceId, 'battlefield')) return;
    const objs = [c.sourceId];
    c.s.effects.push({ id: c.s.nextId++, kind: 'types', objs, addTypes: ['Creature'], until: 'eot', timestamp: c.s.timestamp++ });
    c.s.effects.push({ id: c.s.nextId++, kind: 'basept', objs, power, toughness, until: 'eot', timestamp: c.s.timestamp++ });
    if (keywords.length) c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs, keywords: keywords as never, until: 'eot', timestamp: c.s.timestamp++ });
    if (unblockable) { const o = c.s.objects[c.sourceId]; o.memory = { ...(o.memory ?? {}), cantBeBlockedTurn: c.s.turn }; }
  },
});

export const MISC_TOKENS: CardDef[] = [
  // Incubate's Incubator, simplified: it's already the 0/0 Phyrexian artifact creature (transforming isn't modelled).
  { key: 'token-wurm-trample', name: 'Wurm', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Wurm'], power: 5, toughness: 5, keywords: ['trample'] },
  { key: 'token-incubator', name: 'Incubator', token: true, colors: [], types: ['Artifact'], subtypes: ['Incubator'], back: 'token-incubator-phyrexian',
    text: '{2}: Transform this token.', activated: [{ text: '{2}: Transform this token.', cost: { mana: '{2}' }, resolve: (c) => void transform(c.s, c.sourceId) }] },
  { key: 'token-incubator-phyrexian', name: 'Phyrexian Token', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Phyrexian'], power: 0, toughness: 0, frontFace: 'token-incubator' },
];

export const MISC: CardDef[] = [
  vintageCard('lea-98', { spell: { resolve: (c) => addMana(c.s, c.controller, 'B', 3) } }), // Dark Ritual
  vintageCard('tla-46', { // Boomerang Basics
    spell: { targets: [nonland()], resolve: (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      const mine = obj(c.s, id).controller === c.controller;
      moveObject(c.s, id, 'hand');
      if (mine) draw(c.s, c.controller, 1);
    } },
  }),
  vintageCard('lci-91', { // Bitter Triumph
    additionalCost: { sacrifice: handDiscard('Discard a card') },
    altCosts: [{ name: 'pay 3 life', cost: '{1}{B}', condition: () => true, life: 3, skipAdditional: true }],
    spell: { targets: [creatureOrWalker()], resolve: destroyFirst },
  }),
  vintageCard('mh2-395', { // Bone Shards
    additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice a creature', filter: (s, o) => isCreatureObj(s, o) } },
    altCosts: [{ name: 'discard a card', cost: '{B}', condition: () => true, skipAdditional: true, sacrifice: handDiscard('Discard a card') }],
    spell: { targets: [creatureOrWalker()], resolve: destroyFirst },
  }),
  vintageCard('con-87', { triggers: [exalted] }), // Noble Hierarch
  vintageCard('mh2-166', { triggers: [exalted] }), // Ignoble Hierarch
  vintageCard('ltr-158', { // Delighted Halfling
    activated: [{ text: '{T}: Add one mana of any color. Spend this mana only to cast a legendary spell, and that spell can’t be countered.', cost: { tap: true }, mana: { produce: 'any', restrict: 'legendary' } }],
  }),
  vintageCard('csp-138', { // Mishra's Bauble
    activated: [bauble("{T}, Sacrifice this artifact: Look at the top card of target player's library. Draw a card at the beginning of the next turn's upkeep.", (c, p) => {
      const top = c.s.players[p].library[0];
      if (top !== undefined) c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `The top card of ${c.s.players[p].name}'s library`, options: [], min: 0, max: 0, reveal: [top] });
    })],
  }),
  vintageCard('me1-170', { // Urza's Bauble
    activated: [bauble("{T}, Sacrifice this artifact: Look at a card at random in target player's hand. You draw a card at the beginning of the next turn's upkeep.", (c, p) => {
      const hand = c.s.players[p].hand;
      if (hand.length) c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `A random card from ${c.s.players[p].name}'s hand`, options: [], min: 0, max: 0, reveal: [hand[randInt(c.s, hand.length)]] });
    })],
  }),
  vintageCard('mir-141', { // Shallow Grave
    spell: { resolve: (c) => {
      const gy = c.s.players[c.controller].graveyard;
      const top = [...gy].reverse().find((id) => hasType(c.s.objects[id], 'Creature'));
      if (top === undefined) return;
      const n = moveObject(c.s, top, 'battlefield', { controller: c.controller });
      if (n === null) return;
      c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [n], keywords: ['haste'], until: 'eot', timestamp: c.s.timestamp++ });
      c.s.delayed.push({ at: 'end', controller: c.controller, sourceId: n, source: snapshot(c.s, c.s.objects[n]), special: { name: 'exileTokens', data: { ids: [n] } } });
    } },
  }),
  vintageCard('tmt-83', { // Super Shredder
    triggers: [{ text: 'Whenever another permanent leaves the battlefield, put a +1/+1 counter on Super Shredder.', on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id !== self.id, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', 1); } }],
  }),
  vintageCard('otj-157', { // Bristly Bill, Spine Sower
    triggers: [{ text: 'Landfall — Whenever a land you control enters, put a +1/+1 counter on target creature.', on: (s, e, self) => landEnters(s, e, self) !== null, targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined) addCounters(c.s, id, '+1/+1', 1); } }],
    activated: [{ text: '{3}{G}{G}: Double the number of +1/+1 counters on each creature you control.', cost: { mana: '{3}{G}{G}' }, resolve: (c) => {
      for (const id of c.s.battlefield) { const o = c.s.objects[id]; if (o.controller === c.controller && isCreatureObj(c.s, o) && o.counters['+1/+1']) addCounters(c.s, id, '+1/+1', o.counters['+1/+1']); }
    } }],
  }),
  vintageCard('trk-91', { // Armus, Skin of Evil
    triggers: [{ text: 'At the beginning of your end step, target opponent discards two cards.', on: (_s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller, targets: [T.opponent()], resolve: (c) => discardN(c, firstPlayer(c) ?? opponent(c.controller), 2) }],
    activated: [{ text: '{2}{B}, Discard this card: Target creature gets -4/-4 until end of turn.', zone: 'hand', cost: { mana: '{2}{B}', discardSelf: true }, targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined) pump(c.s, [id], -4, -4); } }],
  }),
  vintageCard('ecl-108', { // Iron-Shield Elf
    activated: [{ text: 'Discard a card: This creature gains indestructible until end of turn. Tap it.', cost: { discard: 1 }, resolve: (c) => {
      if (!exists(c.s, c.sourceId, 'battlefield')) return;
      c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [c.sourceId], keywords: ['indestructible'], until: 'eot', timestamp: c.s.timestamp++ });
      tap(c.s, c.sourceId);
    } }],
  }),
  vintageCard('mh3-122', { // Galvanic Discharge
    spell: { targets: [creatureOrWalker()], resolve: (c) => {
      const pl = c.s.players[c.controller];
      pl.energy = (pl.energy ?? 0) + 3;
      // "then you may pay any amount of {E}": the most first, so a quick answer deals the most damage.
      const options = Array.from({ length: pl.energy + 1 }, (_, i) => pl.energy! - i);
      const pay = options[c.ask<number>(c.controller, { kind: 'option', prompt: `Galvanic Discharge: pay how much energy? (you have ${pl.energy})`, options: options.map(String) })] ?? 0;
      pl.energy -= pay;
      log(c.s, `${pl.name} pays ${pay} energy (${pl.energy} left)`);
      const t = c.targets[0]?.[0];
      if (t && pay > 0) dealDamage(c.s, srcSnap(c), t, pay);
    } },
  }),
  vintageCard('2xm-6', { // Auriok Salvagers
    activated: [{ text: '{1}{W}: Return target artifact card with mana value 1 or less from your graveyard to your hand.', cost: { mana: '{1}{W}' },
      targets: [TT.cardInGraveyard('Target artifact card with mana value 1 or less in your graveyard', (_s, o, c) => o.owner === c && getDef(o.def).types.includes('Artifact') && mvOf(o.def) <= 1)],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'hand'); } }],
  }),
  vintageCard('dsk-157', { // Screaming Nemesis
    triggers: [{
      text: "Whenever this creature is dealt damage, it deals that much damage to any other target. If a player is dealt damage this way, they can't gain life for the rest of the game.",
      on: (_s, e, self) => e.kind === 'damage' && e.target.kind === 'object' && e.target.id === self.id && e.amount > 0,
      targets: [{ ...TT.any('Any other target'), filter: (s, t, c, src) => TT.any().filter(s, t, c, src) && !(t.kind === 'object' && t.id === src) }],
      resolve: (c) => {
        const e = c.event; const t = c.targets[0]?.[0];
        if (!t || e?.kind !== 'damage') return;
        if (dealDamage(c.s, srcSnap(c), t, e.amount) > 0 && t.kind === 'player') {
          c.s.players[t.id].noLifeGain = true;
          log(c.s, `${c.s.players[t.id].name} can't gain life for the rest of the game`);
        }
      },
    }],
  }),
  vintageCard('wwk-133', { // Celestial Colonnade
    entersTapped: true,
    activated: [manland('{3}{W}{U}', 4, 4, ['flying', 'vigilance'], '{3}{W}{U}: Until end of turn, this land becomes a 4/4 white and blue Elemental creature with flying and vigilance. It’s still a land.')],
  }),
  vintageCard('wwk-134', { // Creeping Tar Pit
    entersTapped: true,
    activated: [manland('{1}{U}{B}', 3, 2, [], '{1}{U}{B}: Until end of turn, this land becomes a 3/2 blue and black Elemental creature. It’s still a land. It can’t be blocked this turn.', true)],
  }),
  vintageCard('c17-37', { // Fractured Identity
    spell: { targets: [nonland()], resolve: (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      const o = obj(c.s, id);
      const snap = snapshot(c.s, o);
      moveObject(c.s, id, 'exile');
      if (!o.token) copyPermanent(c.s, snap, opponent(snap.controller));
      else log(c.s, `${getDef(snap.def).name} was a token: no copy`);
    } },
  }),
  vintageCard('ons-132', { // Chain of Smog
    spell: { targets: [T.player()], resolve: (c) => {
      const p = firstPlayer(c) ?? opponent(c.controller);
      discardN(c, p, 2);
      // "That player may copy this spell and may choose a new target for that copy."
      // (An option with "don't" first, so a default answer ends the chain rather than copying forever.)
      if (c.item && c.ask<number>(p, { kind: 'option', prompt: 'Copy Chain of Smog?', options: ["Don't copy it", 'Copy it'] }) === 1) copyStackItem(c, c.item, p);
    } },
  }),
  vintageCard('fra-338', { // Sphinx of False Conclusions
    triggers: [
      dies("When this creature dies, if it isn't a token, create a token that's a copy of it.", (c) => { if (!c.source.token) copyPermanent(c.s, c.source, c.controller); }),
      { text: 'Whenever this creature attacks, draw a card, then discard a card.', on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve: (c) => { draw(c.s, c.controller, 1); discardN(c, c.controller, 1); } }],
  }),
  vintageCard('leg-137', { // Chain Lightning
    spell: { targets: [TT.any()], resolve: (c) => {
      const t = c.targets[0]?.[0];
      if (!t) return;
      const p = t.kind === 'player' ? t.id : c.s.objects[t.id]?.controller;
      dealDamage(c.s, srcSnap(c), t, 3);
      // "Then that player or that permanent's controller may pay {R}{R}. If the player does, they may copy this spell
      // and may choose a new target for that copy."
      if (p === undefined || !c.item) return;
      const trial = structuredClone(c.s); trial.autoPay = true;
      if (!payMana(trial, p, parseCost('{R}{R}'))) return;
      if (!c.ask<boolean>(p, { kind: 'yesno', prompt: 'Pay {R}{R} to copy Chain Lightning?' })) return;
      const auto = c.s.autoPay; c.s.autoPay = true;
      const paid = payMana(c.s, p, parseCost('{R}{R}'));
      c.s.autoPay = auto;
      if (paid) copyStackItem(c, c.item, p);
    } },
  }),
  vintageCard('lea-3', { // Balance
    spell: { resolve: (c) => {
      const ps = [c.controller, opponent(c.controller)];
      const mine = (p: PlayerId, pred: (id: ObjId) => boolean) => c.s.battlefield.filter((id) => c.s.objects[id].controller === p && pred(id));
      const isLand = (id: ObjId) => chars(c.s, c.s.objects[id]).types.includes('Land');
      const isCreature = (id: ObjId) => isCreatureObj(c.s, c.s.objects[id]);
      const trim = (kind: string, pick: (p: PlayerId) => ObjId[], act: (id: ObjId) => void) => {
        const least = Math.min(...ps.map((p) => pick(p).length));
        for (const p of ps) {
          const have = pick(p);
          const n = have.length - least;
          if (n <= 0) continue;
          for (const id of c.ask<ObjId[]>(p, { kind: 'objects', prompt: `Balance: choose ${n} ${kind} to ${kind === 'cards' ? 'discard' : 'sacrifice'}`, options: have, min: n, max: n })) act(id);
        }
      };
      trim('lands', (p) => mine(p, isLand), (id) => sacrifice(c.s, id));
      trim('cards', (p) => [...c.s.players[p].hand], (id) => discard(c.s, id));
      trim('creatures', (p) => mine(p, isCreature), (id) => sacrifice(c.s, id));
    } },
  }),
  vintageCard('lea-259', { // Mana Vault
    statics: [{ text: "This artifact doesn't untap during your untap step.", layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (ch) => { ch.noUntap = true; } }],
    triggers: [
      { text: 'At the beginning of your upkeep, you may pay {4}. If you do, untap this artifact.',
        on: (s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller && !!s.objects[self.id]?.tapped,
        resolve: (c) => {
          const o = c.s.objects[c.sourceId];
          if (!o || o.zone !== 'battlefield' || !o.tapped) return;
          const trial = structuredClone(c.s); trial.autoPay = true;
          if (!payMana(trial, c.controller, parseCost('{4}'))) return;
          if (!c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Pay {4} to untap Mana Vault?' })) return;
          const auto = c.s.autoPay; c.s.autoPay = true;
          const paid = payMana(c.s, c.controller, parseCost('{4}'));
          c.s.autoPay = auto;
          if (paid) untap(c.s, c.sourceId);
        } },
      { text: 'At the beginning of your draw step, if this artifact is tapped, it deals 1 damage to you.',
        on: (s, e, self) => e.kind === 'step' && e.step === 'draw' && e.active === self.controller && !!s.objects[self.id]?.tapped,
        resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'player', id: c.controller }, 1) },
    ],
  }),
  vintageCard('bok-67', { // Goryo's Vengeance
    splice: '{2}{B}', spliceOnto: 'Arcane',
    spell: { targets: [TT.cardInGraveyard('Target legendary creature card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.includes('Creature') && !!getDef(o.def).supertypes?.includes('Legendary'))],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'graveyard')) return;
        const n = moveObject(c.s, id, 'battlefield', { controller: c.controller });
        if (n === null) return;
        grant(c.s, [n], ['haste']);
        atNextEndStep(c, { name: 'exileTokens', data: { ids: [n] } });
      } },
  }),
  vintageCard('chk-193', { // Through the Breach
    splice: '{2}{R}{R}', spliceOnto: 'Arcane',
    spell: { resolve: (c) => {
      const options = c.s.players[c.controller].hand.filter((id) => hasType(c.s.objects[id], 'Creature'));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put a creature card from your hand onto the battlefield', options, min: 0, max: Math.min(1, options.length) });
      if (pick === undefined) return;
      const n = moveObject(c.s, pick, 'battlefield', { controller: c.controller });
      if (n === null) return;
      grant(c.s, [n], ['haste']);
      atNextEndStep(c, { name: 'sneakAttackSacrifice', data: { id: n } });
    } },
  }),
  vintageCard('thb-73', { // Thassa's Oracle
    triggers: [etb("When Thassa's Oracle enters, look at the top X cards of your library, where X is your devotion to blue. Put up to one of them on top of your library and the rest on the bottom in a random order. If X is greater than or equal to the number of cards in your library, you win the game.", (c) => {
      const lib = c.s.players[c.controller].library;
      const x = devotion(c.s, c.controller, 'U');
      log(c.s, `Devotion to blue: ${x}`);
      if (x >= lib.length) { c.s.turnFlags[`wins:${c.controller}`] = true; return; }
      const top = lib.slice(0, x);
      if (!top.length) return;
      const [keep] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put up to one card back on top (the rest go to the bottom)', options: top, min: 0, max: 1, reveal: top });
      lib.splice(0, top.length);
      const rest = top.filter((id) => id !== keep);
      shuffle(c.s, rest);
      if (keep !== undefined) lib.unshift(keep);
      lib.push(...rest);
    })],
  }),
  vintageCard('isd-78', { // Snapcaster Mage
    triggers: [etb('When this creature enters, target instant or sorcery card in your graveyard gains flashback until end of turn. The flashback cost is equal to its mana cost.', (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'graveyard')) return;
      c.s.mayPlay.push({ id, player: c.controller, untilTurn: c.s.turn, exileAfter: true });
      log(c.s, `${getDef(c.s.objects[id].def).name} gains flashback until end of turn`);
    }, { targets: [TT.cardInGraveyard('Target instant or sorcery card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery'))] })],
  }),
  vintageCard('eld-169', { // Once Upon a Time
    altCosts: [{ name: 'free (your first spell this game)', cost: '{0}', condition: (s, p) => !s.players[p].spellsCast }],
    spell: { resolve: (c) => {
      const lib = c.s.players[c.controller].library;
      const top = lib.slice(0, 5);
      const options = top.filter((id) => hasType(c.s.objects[id], 'Creature') || hasType(c.s.objects[id], 'Land'));
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may reveal a creature or land card and put it into your hand', options, min: 0, max: Math.min(1, options.length), reveal: top });
      lib.splice(0, top.length);
      const rest = top.filter((id) => id !== pick);
      shuffle(c.s, rest);
      lib.push(...rest);
      if (pick !== undefined) moveObject(c.s, pick, 'hand');
    } },
  }),
  vintageCard('mh1-37', { // Winds of Abandon
    altCosts: [{ name: 'overload', cost: '{4}{W}{W}', condition: () => true }],
    spell: {
      // Overload: "target" becomes "each", so no target.
      targetsFor: (extra) => (extra.alt === 'overload' ? [] : [T.where("Target creature you don't control", (s, o, p) => isCreatureObj(s, o) && o.controller !== p)]),
      resolve: (c) => {
        const ids = c.item?.alt === 'overload'
          ? c.s.battlefield.filter((id) => c.s.objects[id].controller !== c.controller && isCreatureObj(c.s, c.s.objects[id]))
          : [firstObj(c)].filter((id): id is number => id !== undefined && exists(c.s, id, 'battlefield'));
        const count = new Map<PlayerId, number>();
        for (const id of ids) { const p = obj(c.s, id).controller; if (moveObject(c.s, id, 'exile') !== null) count.set(p, (count.get(p) ?? 0) + 1); }
        // "For each creature exiled this way, its controller searches their library for a basic land card."
        for (const [p, n] of count) {
          const lib = c.s.players[p].library;
          const options = lib.filter((id) => !!getDef(c.s.objects[id].def).supertypes?.includes('Basic') && hasType(c.s.objects[id], 'Land'));
          const picks = c.ask<ObjId[]>(p, { kind: 'objects', prompt: `Search for up to ${n} basic land card${n === 1 ? '' : 's'}`, options, min: 0, max: Math.min(n, options.length), library: p });
          for (const id of picks) moveObject(c.s, id, 'battlefield', { controller: p, tapped: true });
          shuffle(c.s, lib);
        }
      },
    },
  }),

  vintageCard('ltr-103', { // Orcish Bowmasters
    triggers: [
      etb('When this creature enters, it deals 1 damage to any target. Then amass Orcs 1.', (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 1); amass(c, 'Orc', 1); }, { targets: [TT.any()] }),
      {
        text: 'Whenever an opponent draws a card except the first one they draw in each of their draw steps, this creature deals 1 damage to any target. Then amass Orcs 1.',
        on: (s, e, self) => {
          if (e.kind !== 'draw' || e.player === self.controller) return false;
          if (s.step !== 'draw' || s.active !== e.player) return true;
          return s.turnLog.filter((x) => x.kind === 'draw' && x.player === e.player).length > 1;
        },
        targets: [TT.any()],
        resolve: (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 1); amass(c, 'Orc', 1); },
      },
    ],
  }),
  vintageCard('kld-235', { // Smuggler's Copter
    activated: [{ text: 'Crew 1', cost: { tapPower: 1 }, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'types', objs: [c.sourceId], addTypes: ['Creature'], until: 'eot', timestamp: c.s.timestamp++ }); } }],
    triggers: [{
      text: 'Whenever this Vehicle attacks or blocks, you may draw a card. If you do, discard a card.',
      optional: 'Draw a card, then discard a card?',
      on: (_s, e, self) => (e.kind === 'attacks' && e.attacker === self.id) || (e.kind === 'blocked' && e.blockers.includes(self.id)),
      resolve: (c) => { draw(c.s, c.controller, 1); discardN(c, c.controller, 1); },
    }],
  }),
  vintageCard('mom-40', { // Sunfall
    spell: { resolve: (c) => {
      const ids = c.s.battlefield.filter((id) => isCreatureObj(c.s, c.s.objects[id]));
      for (const id of ids) moveObject(c.s, id, 'exile');
      const n = ids.length;
      log(c.s, `Sunfall exiles ${n} creature${n === 1 ? '' : 's'} and incubates ${n}`);
      // Incubate X: an Incubator token with X +1/+1 counters and "{2}: Transform this token."
      const [t] = makeTokens(c.s, 'token-incubator', c.controller);
      if (t !== undefined && n) addCounters(c.s, t, '+1/+1', n);
    } },
  }),

  vintageCard('one-196', { // Atraxa, Grand Unifier
    triggers: [etb('When Atraxa enters, reveal the top ten cards of your library. For each card type, you may put a card of that type from among the revealed cards into your hand. Put the rest on the bottom of your library in a random order.', (c) => {
      const lib = c.s.players[c.controller].library;
      const top = lib.slice(0, 10);
      const taken: ObjId[] = [];
      for (const type of ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']) {
        const options = top.filter((id) => !taken.includes(id) && getDef(c.s.objects[id].def).types.includes(type as never));
        if (!options.length) continue;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `Atraxa: you may put a ${type.toLowerCase()} card into your hand`, options, min: 0, max: 1, reveal: top });
        if (pick !== undefined) taken.push(pick);
      }
      lib.splice(0, top.length);
      const rest = top.filter((id) => !taken.includes(id));
      shuffle(c.s, rest);
      lib.push(...rest);
      for (const id of taken) moveObject(c.s, id, 'hand');
    })],
  }),
  vintageCard('roe-4', { // Emrakul, the Aeons Torn
    protection: () => ['colored spells'],
    keywords: ['flying', "can't be countered"],
    triggers: [
      { text: 'When you cast this spell, take an extra turn after this one.', onCast: true, on: () => false, resolve: (c) => { (c.s.extraTurns ??= []).unshift(c.controller); log(c.s, `${c.s.players[c.controller].name} will take an extra turn`); } },
      { text: 'Annihilator 6 (Whenever this creature attacks, defending player sacrifices six permanents.)', on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve: (c) => sacrificeN(c, opponent(c.controller), 6) },
      { text: 'When Emrakul is put into a graveyard from anywhere, its owner shuffles their graveyard into their library.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.to === 'graveyard' && e.obj.id === self.id, resolve: (c) => shuffleGraveyardIn(c.s, c.source.owner) },
    ],
  }),
  vintageCard('rtr-140', { // Worldspine Wurm
    triggers: [
      { text: 'When this creature dies, create three 5/5 green Wurm creature tokens with trample.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id, resolve: (c) => void makeTokens(c.s, 'token-wurm-trample', c.controller, 3) },
      { text: 'When Worldspine Wurm is put into a graveyard from anywhere, shuffle it into its owner’s library.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.to === 'graveyard' && e.obj.id === self.id, resolve: (c) => {
        const e = c.event;
        const id = e?.kind === 'zoneChange' ? e.newId : null;
        if (id !== null && id !== undefined && exists(c.s, id, 'graveyard')) { moveObject(c.s, id, 'library'); shuffle(c.s, c.s.players[c.source.owner].library); }
      } },
    ],
  }),
  vintageCard('ltr-246', { // The One Ring
    triggers: [
      { text: 'When The One Ring enters, if you cast it, you gain protection from everything until your next turn.',
        on: (_s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.from === 'stack' && e.newId === self.id,
        resolve: (c) => { c.s.players[c.controller].protectedFromEverything = true; log(c.s, `${c.s.players[c.controller].name} has protection from everything until their next turn`); } },{ text: 'At the beginning of your upkeep, you lose 1 life for each burden counter on The One Ring.', on: (s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller && (s.objects[self.id]?.counters.burden ?? 0) > 0, resolve: (c) => loseLife(c.s, c.controller, c.s.objects[c.sourceId]?.counters.burden ?? 0) }],
    activated: [{ text: '{T}: Put a burden counter on The One Ring, then draw a card for each burden counter on The One Ring.', cost: { tap: true }, resolve: (c) => {
      if (!exists(c.s, c.sourceId, 'battlefield')) return;
      addCounters(c.s, c.sourceId, 'burden', 1);
      draw(c.s, c.controller, c.s.objects[c.sourceId].counters.burden ?? 0);
    } }],
  }),
  vintageCard('stx-186', { // Expressive Iteration
    spell: { resolve: (c) => {
      const lib = c.s.players[c.controller].library;
      const top = lib.slice(0, 3);
      if (!top.length) return;
      const [hand] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put one into your hand', options: top, min: 1, max: 1, reveal: top });
      const left = top.filter((id) => id !== hand);
      const [bottom] = left.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put one on the bottom of your library', options: left, min: 1, max: 1, reveal: left }) : [];
      const ex = left.find((id) => id !== bottom);
      lib.splice(0, top.length);
      if (bottom !== undefined) lib.push(bottom);
      if (hand !== undefined) moveObject(c.s, hand, 'hand');
      if (ex !== undefined) { const n = moveObject(c.s, ex, 'exile'); if (n !== null) mayPlayFromExile(c.s, n, c.controller, c.s.turn); }
    } },
  }),
  vintageCard('mh1-75', { // Urza, Lord High Artificer
    activated: [
      { text: 'Tap an untapped artifact you control: Add {U}.', cost: { tapOther: { count: 1, prompt: 'Tap an untapped artifact you control', filter: (s, o) => !o.tapped && chars(s, o).types.includes('Artifact') } }, mana: { produce: ['U'] } },
      { text: '{5}: Shuffle your library, then exile the top card. Until end of turn, you may play that card without paying its mana cost.', cost: { mana: '{5}' },
        resolve: (c) => {
          const lib = c.s.players[c.controller].library;
          shuffle(c.s, lib);
          const top = lib[0];
          if (top === undefined) return;
          const n = moveObject(c.s, top, 'exile');
          if (n !== null) { c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: c.s.turn, free: true }); log(c.s, `Urza exiles ${getDef(c.s.objects[n].def).name}: it may be played free this turn`); }
        } },
    ],
    triggers: [etb('When Urza enters, create a 0/0 colorless Construct artifact creature token with "This token gets +1/+1 for each artifact you control."', (c) => void makeTokens(c.s, 'token-construct-urza', c.controller))],
  }),

];

register(...MISC_TOKENS, ...MISC);
