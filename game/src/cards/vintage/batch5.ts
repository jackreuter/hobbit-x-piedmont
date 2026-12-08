// Vintage cube cards, batch 5.
import type { CardDef, Ctx, TriggerDef } from '../../engine/def';
import { addCounters, addMana, atNextEndStep, dealDamage, destroy, discard, draw, firstObj, gainLife, grant, loseLife, makeTokens, orderCards, pump, sacrifice, searchLibrary, stackItemFor, T, untap } from '../../engine/effects';
import { payMana } from '../../engine/engine';
import { manaValue, parseCost } from '../../engine/mana';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { randInt, shuffle } from '../../engine/rng';
import { chars, exists, log, moveObject, obj, opponent } from '../../engine/state';
import type { ObjId, PlayerId } from '../../engine/types';
import { counterTargetSpell, etb, exileUntilLeaves, fight, hasSubtype, hasType, isCreatureObj, landEnters, mill, returnHeld, srcSnap, toBottomRandom, TT } from '../lib';
import { vintageCard } from './index';

const selfDies = (text: string, resolve: (c: Ctx) => void, more: Partial<TriggerDef> = {}): TriggerDef => ({
  text, lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id, resolve, ...more,
});
const youAttack = (text: string, resolve: (c: Ctx) => void): TriggerDef => ({ text, on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller, resolve });
const attacksSelf = (text: string, resolve: (c: Ctx) => void): TriggerDef => ({ text, on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve });
const combatHit = (text: string, resolve: (c: Ctx, amount: number) => void): TriggerDef => ({
  text, on: (_s, e, self) => e.kind === 'damage' && e.combat && e.source.id === self.id && e.target.kind === 'player',
  resolve: (c) => { if (c.event?.kind === 'damage') resolve(c, c.event.amount); },
});
/** Card types among cards in graveyards (Lhurgoyfs). */
const graveyardTypes = (s: Ctx['s'], players: PlayerId[] = [0, 1]) =>
  new Set(players.flatMap((p) => s.players[p].graveyard.flatMap((id) => getDef(s.objects[id].def).types))).size;
const lhurgoyf = { text: "Its power is the number of card types among cards in all graveyards; its toughness is that plus 1.", layer: '7a' as const,
  affects: (_s: Ctx['s'], self: { id: ObjId }, o: { id: ObjId }) => self.id === o.id,
  apply: (c: { power: number; toughness: number }, s: Ctx['s']) => { const n = graveyardTypes(s); c.power = n; c.toughness = n + 1; } };
/** Play an exiled card until your next end step. */
const untilYourNextEndStep = (c: Ctx) => (c.s.active === c.controller ? c.s.turn : c.s.turn + 1);
const askYesNo = (c: Ctx, p: PlayerId, prompt: string) => c.ask<boolean>(p, { kind: 'yesno', prompt });
/** The answer if it orders exactly these cards, else them as they are. */
const permutationOf = (answer: ObjId[], ids: ObjId[]) =>
  answer.length === ids.length && new Set(answer).size === ids.length && answer.every((id) => ids.includes(id)) ? answer : ids;
/** Pay a mana cost now if the player can and wants to (used by spells that offer an optional payment). */
function offerPayment(c: Ctx, cost: string, prompt: string): boolean {
  const parsed = parseCost(cost);
  const trial = structuredClone(c.s); trial.autoPay = true;
  if (!payMana(trial, c.controller, parsed) || !askYesNo(c, c.controller, prompt)) return false;
  const auto = c.s.autoPay; c.s.autoPay = true;
  const paid = payMana(c.s, c.controller, parsed);
  c.s.autoPay = auto;
  return !!paid;
}

registerSpecial('pheliaReturn', {
  text: () => 'Return the card exiled with Phelia to the battlefield under its owner’s control',
  resolve: (c, d) => {
    const id = Number(d.id);
    if (!exists(c.s, id, 'exile')) return;
    const owner = c.s.objects[id].owner;
    moveObject(c.s, id, 'battlefield', { controller: owner });
    const phelia = Number(d.phelia);
    if (owner === c.controller && exists(c.s, phelia, 'battlefield')) addCounters(c.s, phelia, '+1/+1', 1);
  },
});

export const BATCH5_TOKENS: CardDef[] = [
  { key: 'token-servo', name: 'Servo', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Servo'], power: 1, toughness: 1 },
  { key: 'token-construct-44', name: 'Construct', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Construct'], power: 4, toughness: 4 },
];

export const BATCH5: CardDef[] = [
  vintageCard('slc-90', { // Tainted Pact
    spell: { resolve: (c) => {
      const lib = c.s.players[c.controller].library;
      const names = new Set<string>();
      while (lib.length) {
        const id = lib[0];
        const name = getDef(c.s.objects[id].def).name;
        const n = moveObject(c.s, id, 'exile');
        if (n === null) return;
        if (names.has(name)) return;
        names.add(name);
        if (askYesNo(c, c.controller, `Put ${name} into your hand?`)) { moveObject(c.s, n, 'hand'); return; }
      }
    } },
  }),
  vintageCard('40k-110', { // Chaos Defiler
    triggers: (() => {
      const text = 'Battle Cannon — When this creature enters or dies, for each opponent, choose a nonland permanent that player controls. Destroy one of them chosen at random.';
      const resolve = (c: Ctx) => {
        const p = opponent(c.controller);
        const options = c.s.battlefield.filter((id) => c.s.objects[id].controller === p && !chars(c.s, c.s.objects[id]).types.includes('Land'));
        if (!options.length) return;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose a nonland permanent to destroy', options, min: 1, max: 1 });
        if (pick !== undefined) destroy(c.s, pick);
      };
      return [etb(text, resolve), selfDies(text, resolve)];
    })(),
  }),
  vintageCard('cns-16', { // Council's Judgment
    spell: { resolve: (c) => {
      const options = c.s.battlefield.filter((id) => c.s.objects[id].controller !== c.controller && !chars(c.s, c.s.objects[id]).types.includes('Land'));
      if (!options.length) return;
      const votes = new Map<ObjId, number>();
      for (const p of [c.controller, opponent(c.controller)]) {
        const [v] = c.ask<ObjId[]>(p, { kind: 'objects', prompt: "Council's Judgment: vote for a nonland permanent", options, min: 1, max: 1 });
        if (v !== undefined) votes.set(v, (votes.get(v) ?? 0) + 1);
      }
      const most = Math.max(...votes.values());
      for (const [id, n] of votes) if (n === most && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'exile');
    } },
  }),
  vintageCard('mh3-190', { // Invert Polarity
    partial: 'You keep the stolen spell’s targets (choosing new ones is by hand).',
    spell: { targets: [TT.spell()], resolve: (c) => {
      const id = firstObj(c);
      const it = id !== undefined ? stackItemFor(c.s, id) : undefined;
      if (!it || id === undefined) return;
      const won = randInt(c.s, 2) === 0;
      log(c.s, `${c.s.players[c.controller].name} ${won ? 'wins' : 'loses'} the coin flip`);
      if (won) { it.controller = c.controller; obj(c.s, id).controller = c.controller; }
      else counterTargetSpell(c);
    } },
  }),
  vintageCard('cmr-74', { stealsOpponentDraws: true }), // Hullbreacher
  vintageCard('thb-161', { // Underworld Breach
    grantsEscape: true,
    triggers: [{ text: 'At the beginning of the end step, sacrifice this enchantment.', on: (_s, e) => e.kind === 'step' && e.step === 'end',
      resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) sacrifice(c.s, c.sourceId); } }],
  }),
  vintageCard('me4-234', { // Time Vault
    partial: 'Skipping a turn to untap it is by hand.',
    entersTapped: true,
    statics: [{ text: "This artifact doesn't untap during your untap step.", layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.noUntap = true; } }],
    activated: [{ text: '{T}: Take an extra turn after this one.', cost: { tap: true }, resolve: (c) => { (c.s.extraTurns ??= []).unshift(c.controller); log(c.s, `${c.s.players[c.controller].name} will take an extra turn`); } }],
  }),
  vintageCard('pmh3-40s', { // Phelia, Exuberant Shepherd
    triggers: [{ text: 'Whenever Phelia attacks, exile up to one other target nonland permanent. At the beginning of the next end step, return that card to the battlefield under its owner’s control. If it entered under your control, put a +1/+1 counter on Phelia.',
      on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id,
      targets: [{ ...T.where('Up to one other target nonland permanent', (s, o) => !chars(s, o).types.includes('Land')), min: 0, max: 1 }],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || id === c.sourceId || !exists(c.s, id, 'battlefield')) return;
        const n = moveObject(c.s, id, 'exile');
        if (n !== null) atNextEndStep(c, { name: 'pheliaReturn', data: { id: n, phelia: c.sourceId } });
      } }],
  }),
  vintageCard('brc-81', { // Emry, Lurker of the Loch
    costReduction: (s, p) => s.battlefield.filter((id) => s.objects[id].controller === p && chars(s, s.objects[id]).types.includes('Artifact')).length,
    triggers: [etb('When Emry enters, mill four cards.', (c) => void mill(c.s, c.controller, 4))],
    activated: [{ text: '{T}: Choose target artifact card in your graveyard. You may cast that card this turn.', cost: { tap: true },
      targets: [TT.cardInGraveyard('Target artifact card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.includes('Artifact'))],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'graveyard')) c.s.mayPlay.push({ id, player: c.controller, untilTurn: c.s.turn }); } }],
  }),
  vintageCard('dsc-21', { // Metamorphosis Fanatic
    partial: 'Miracle is by hand.',
    triggers: [etb('When this creature enters, return up to one target creature card from your graveyard to the battlefield with a lifelink counter on it.', (c) => {
      const id = firstObj(c);
      if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'battlefield', { controller: c.controller, counters: { lifelink: 1 } });
    }, { targets: [{ ...TT.creatureCardInYourGraveyard(), min: 0, max: 1 }] })],
  }),
  vintageCard('big-20', { // Vaultborn Tyrant
    triggers: [
      { text: 'Whenever this creature or another creature you control with power 4 or greater enters, you gain 3 life and draw a card.',
        on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller
          && (e.newId === self.id || (isCreatureObj(s, s.objects[e.newId]) && chars(s, s.objects[e.newId]).power >= 4)),
        resolve: (c) => { gainLife(c.s, c.controller, 3); draw(c.s, c.controller, 1); } },
      selfDies("When this creature dies, if it's not a token, create a token that's a copy of it, except it's an artifact in addition to its other types.", (c) => {
        if (c.source.token) return;
        makeTokens(c.s, c.source.def, c.controller, 1, { memory: { copyAddTypes: 'Artifact' } });
      }),
    ],
  }),
  vintageCard('m3c-111', { // Pyrogoyf
    statics: [lhurgoyf],
    triggers: [{ text: 'Whenever this creature or another Lhurgoyf creature you control enters, that creature deals damage equal to its power to any target.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller
        && (e.newId === self.id || hasSubtype(s.objects[e.newId], 'Lhurgoyf')),
      targets: [TT.any()],
      resolve: (c) => {
        const e = c.event;
        const id = e?.kind === 'zoneChange' ? e.newId : null;
        const t = c.targets[0]?.[0];
        if (id === null || !t || !exists(c.s, id, 'battlefield')) return;
        const o = obj(c.s, id);
        const snap = { ...srcSnap(c), id, def: o.def };
        dealDamage(c.s, snap, t, chars(c.s, o).power);
      } }],
  }),
  vintageCard('m3c-102', { // Barrowgoyf
    statics: [lhurgoyf],
    triggers: [combatHit('Whenever this creature deals combat damage to a player, you may mill that many cards. If you do, you may put a creature card from among them into your hand.', (c, n) => {
      if (!askYesNo(c, c.controller, `Mill ${n} cards?`)) return;
      const ids = mill(c.s, c.controller, n).filter((id) => exists(c.s, id, 'graveyard') && hasType(c.s.objects[id], 'Creature'));
      if (!ids.length) return;
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a creature card into your hand', options: ids, min: 0, max: 1 });
      if (pick !== undefined) moveObject(c.s, pick, 'hand');
    })],
  }),
  vintageCard('rtr-213', { // Deathrite Shaman
    // Its first ability targets, so it isn't a mana ability (CR 605.1a): it uses the stack, as here.
    activated: [
      { text: '{T}: Exile target land card from a graveyard. Add one mana of any color.', cost: { tap: true },
        targets: [TT.cardInGraveyard('Target land card in a graveyard', (_s, o) => getDef(o.def).types.includes('Land'))],
        resolve: (c) => {
          const id = firstObj(c);
          if (id === undefined || !exists(c.s, id, 'graveyard')) return;
          moveObject(c.s, id, 'exile');
          const colors = ['W', 'U', 'B', 'R', 'G'] as const;
          addMana(c.s, c.controller, colors[c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a color of mana', options: colors.map((k) => `{${k}}`) })] ?? 'B');
        } },
      { text: '{B}, {T}: Exile target instant or sorcery card from a graveyard. Each opponent loses 2 life.', cost: { mana: '{B}', tap: true },
        targets: [TT.cardInGraveyard('Target instant or sorcery card in a graveyard', (_s, o) => getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery'))],
        resolve: (c) => { const id = firstObj(c); if (id === undefined || !exists(c.s, id, 'graveyard')) return; moveObject(c.s, id, 'exile'); loseLife(c.s, opponent(c.controller), 2); } },
      { text: '{G}, {T}: Exile target creature card from a graveyard. You gain 2 life.', cost: { mana: '{G}', tap: true },
        targets: [TT.cardInGraveyard('Target creature card in a graveyard', (_s, o) => getDef(o.def).types.includes('Creature'))],
        resolve: (c) => { const id = firstObj(c); if (id === undefined || !exists(c.s, id, 'graveyard')) return; moveObject(c.s, id, 'exile'); gainLife(c.s, c.controller, 2); } },
    ],
  }),
  vintageCard('lci-156', { // Inti, Seneschal of the Sun
    triggers: [
      youAttack('Whenever you attack, you may discard a card. When you do, put a +1/+1 counter on target attacking creature. It gains trample until end of turn.', (c) => {
        const hand = c.s.players[c.controller].hand;
        const attackers = (c.s.combat?.attackers ?? []).filter((id) => exists(c.s, id, 'battlefield'));
        if (!hand.length || !attackers.length) return;
        const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may discard a card', options: [...hand], min: 0, max: 1 });
        if (d === undefined) return;
        discard(c.s, d);
        const [a] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put a +1/+1 counter on an attacking creature', options: attackers, min: 1, max: 1 });
        if (a === undefined || !exists(c.s, a, 'battlefield')) return;
        addCounters(c.s, a, '+1/+1', 1);
        grant(c.s, [a], ['trample']);
      }),
      { text: 'Whenever you discard one or more cards, exile the top card of your library. You may play that card until your next end step.', oneOrMore: true,
        on: (_s, e, self) => e.kind === 'discard' && e.player === self.controller,
        resolve: (c) => {
          const top = c.s.players[c.controller].library[0];
          if (top === undefined) return;
          const n = moveObject(c.s, top, 'exile');
          if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: untilYourNextEndStep(c) });
        } },
    ],
  }),
  vintageCard('dsc-36', { // Ursine Monstrosity
    triggers: [{ text: 'At the beginning of combat on your turn, mill a card and choose an opponent at random. This creature attacks that player this combat if able. Until end of turn, this creature gains indestructible and gets +1/+1 for each card type among cards in your graveyard.',
      on: (_s, e, self) => e.kind === 'step' && e.step === 'beginCombat' && e.active === self.controller,
      resolve: (c) => {
        mill(c.s, c.controller, 1);
        if (!exists(c.s, c.sourceId, 'battlefield')) return;
        const o = c.s.objects[c.sourceId];
        o.memory = { ...(o.memory ?? {}), mustAttackTurn: c.s.turn }; // two players: the opponent is the random one
        const n = graveyardTypes(c.s, [c.controller]);
        grant(c.s, [c.sourceId], ['indestructible']);
        if (n) pump(c.s, [c.sourceId], n, n);
      } }],
  }),
  vintageCard('dmc-47', { // Torsten, Founder of Benalia
    triggers: [
      etb('When Torsten enters, reveal the top seven cards of your library. Put any number of creature and/or land cards from among them into your hand and the rest on the bottom of your library in a random order.', (c) => {
        const top = c.s.players[c.controller].library.slice(0, 7);
        const options = top.filter((id) => getDef(c.s.objects[id].def).types.some((t) => t === 'Creature' || t === 'Land'));
        const picks = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put any number of creature and/or land cards into your hand', options, min: 0, max: options.length, reveal: top });
        for (const id of picks) moveObject(c.s, id, 'hand');
        toBottomRandom(c.s, c.controller, top.filter((id) => !picks.includes(id)));
      }),
      selfDies('When Torsten dies, create seven 1/1 white Soldier creature tokens.', (c) => void makeTokens(c.s, 'token-soldier', c.controller, 7)),
    ],
  }),
  vintageCard('unf-107m', { // "Name Sticker" Goblin
    triggers: [{ text: 'When this creature enters from anywhere other than a graveyard or exile, roll a 20-sided die: 1–6 add {R}{R}{R}{R}; 7–14 add five {R}; 15–20 add six {R}.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId === self.id && e.from !== 'graveyard' && e.from !== 'exile'
        && s.battlefield.filter((id) => s.objects[id].controller === self.controller && getDef(s.objects[id].def).name === getDef(self.def).name).length <= 9,
      resolve: (c) => {
        const roll = randInt(c.s, 20) + 1;
        const n = roll <= 6 ? 4 : roll <= 14 ? 5 : 6;
        log(c.s, `${c.s.players[c.controller].name} rolls ${roll}`);
        addMana(c.s, c.controller, 'R', n);
      } }],
  }),
  vintageCard('c18-57', { // Retrofitter Foundry
    activated: [
      { text: '{3}: Untap this artifact.', cost: { mana: '{3}' }, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) untap(c.s, c.sourceId); } },
      { text: '{2}, {T}: Create a 1/1 colorless Servo artifact creature token.', cost: { mana: '{2}', tap: true }, resolve: (c) => void makeTokens(c.s, 'token-servo', c.controller) },
      { text: '{1}, {T}, Sacrifice a Servo: Create a 1/1 colorless Thopter artifact creature token with flying.', cost: { mana: '{1}', tap: true, sacrifice: { count: 1, prompt: 'Sacrifice a Servo', filter: (_s, o) => hasSubtype(o, 'Servo') } },
        resolve: (c) => void makeTokens(c.s, 'token-thopter', c.controller) },
      { text: '{T}, Sacrifice a Thopter: Create a 4/4 colorless Construct artifact creature token.', cost: { tap: true, sacrifice: { count: 1, prompt: 'Sacrifice a Thopter', filter: (_s, o) => hasSubtype(o, 'Thopter') } },
        resolve: (c) => void makeTokens(c.s, 'token-construct-44', c.controller) },
    ],
  }),
  vintageCard('40k-133', { // Mawloc
    triggers: [
      etb('Ravenous (This creature enters with X +1/+1 counters on it. If X is 5 or more, draw a card when it enters.)', (c) => {
        const x = Number(c.s.objects[c.sourceId]?.memory?.x ?? 0);
        if (x && exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', x);
        if (x >= 5) draw(c.s, c.controller, 1);
      }),
      etb('Terror from the Deep — When this creature enters, it fights up to one target creature an opponent controls. If that creature would die this turn, exile it instead.', (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        const o = obj(c.s, id);
        o.memory = { ...(o.memory ?? {}), exileIfDies: c.s.turn };
        fight(c.s, c.sourceId, id);
      }, { targets: [{ ...T.creatureOpponentControls(), min: 0, max: 1 }] }),
    ],
  }),
  vintageCard('ltr-193', { // Arwen, Mortal Queen
    entersWithCounters: { indestructible: 1 },
    activated: [{ text: '{1}, Remove an indestructible counter from Arwen: Another target creature gains indestructible until end of turn. Put a +1/+1 counter and a lifelink counter on that creature and a +1/+1 counter and a lifelink counter on Arwen.',
      cost: { mana: '{1}', removeCounter: { counter: 'indestructible', count: 1 } },
      targets: [T.where('Another target creature', (s, o, _p, src) => o.id !== src && isCreatureObj(s, o))],
      resolve: (c) => {
        const id = firstObj(c);
        if (id !== undefined && exists(c.s, id, 'battlefield')) { grant(c.s, [id], ['indestructible']); addCounters(c.s, id, '+1/+1', 1); addCounters(c.s, id, 'lifelink', 1); }
        if (exists(c.s, c.sourceId, 'battlefield')) { addCounters(c.s, c.sourceId, '+1/+1', 1); addCounters(c.s, c.sourceId, 'lifelink', 1); }
      } }],
  }),
  vintageCard('trk-176', { // Tasha Yar, Out of Time
    triggers: [selfDies('When Tasha Yar dies, exile the top card of your library. Until the end of your next turn, you may play that card.', (c) => {
      const top = c.s.players[c.controller].library[0];
      if (top === undefined) return;
      const n = moveObject(c.s, top, 'exile');
      if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: c.s.turn + (c.s.active === c.controller ? 2 : 1) });
    })],
    activated: [{ text: '{2}{R}, Exile this card from your graveyard: Create a token that\'s a copy of this card. Sacrifice it at the beginning of the next end step. Activate only as a sorcery.',
      zone: 'graveyard', sorcery: true, cost: { mana: '{2}{R}', exileSelf: true },
      resolve: (c) => { for (const id of makeTokens(c.s, 'trk-176', c.controller)) atNextEndStep(c, { name: 'sneakAttackSacrifice', data: { id } }); } }],
  }),
  vintageCard('clb-180', { // Gut, True Soul Zealot
    triggers: [youAttack('Whenever you attack, you may sacrifice another creature or an artifact. If you do, create a 4/1 black Skeleton creature token with menace that\'s tapped and attacking.', (c) => {
      const options = c.s.battlefield.filter((id) => id !== c.sourceId && c.s.objects[id].controller === c.controller && chars(c.s, c.s.objects[id]).types.some((t) => t === 'Creature' || t === 'Artifact'));
      if (!options.length) return;
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may sacrifice another creature or an artifact', options, min: 0, max: 1 });
      if (pick === undefined) return;
      sacrifice(c.s, pick);
      for (const id of makeTokens(c.s, 'token-skeleton-menace', c.controller, 1, { tapped: true })) c.s.combat?.attackers.push(id);
    })],
  }),
  vintageCard('znr-232', { // Omnath, Locus of Creation
    triggers: [
      etb('When Omnath enters, draw a card.', (c) => draw(c.s, c.controller, 1)),
      { text: 'Landfall — Whenever a land you control enters, you gain 4 life if this is the first time this ability has resolved this turn. If it\'s the second time, add {R}{G}{W}{U}. If it\'s the third time, Omnath deals 4 damage to each opponent and each planeswalker you don\'t control.',
        on: (s, e, self) => landEnters(s, e, self) !== null,
        resolve: (c) => {
          const key = `omnath:${c.sourceId}`;
          const n = Number(c.s.turnFlags[key] ?? 0) + 1;
          c.s.turnFlags[key] = n as never;
          if (n === 1) gainLife(c.s, c.controller, 4);
          else if (n === 2) for (const k of ['R', 'G', 'W', 'U'] as const) addMana(c.s, c.controller, k);
          else if (n === 3) {
            const p = opponent(c.controller);
            dealDamage(c.s, srcSnap(c), { kind: 'player', id: p }, 4);
            for (const id of [...c.s.battlefield]) if (c.s.objects[id]?.controller === p && chars(c.s, c.s.objects[id]).types.includes('Planeswalker')) dealDamage(c.s, srcSnap(c), { kind: 'object', id }, 4);
          }
        } },
    ],
  }),
  vintageCard('ltr-247', { // Palantír of Orthanc
    triggers: [{ text: 'At the beginning of your end step, put an influence counter on Palantír of Orthanc and scry 2. Then target opponent may have you draw a card. If that player doesn\'t, you mill X cards, where X is the number of influence counters on Palantír of Orthanc, and that player loses life equal to the total mana value of those cards.',
      on: (_s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller,
      resolve: (c) => {
        if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, 'influence', 1);
        const x = c.s.objects[c.sourceId]?.counters.influence ?? 1;
        const p = opponent(c.controller);
        if (askYesNo(c, p, `Palantír of Orthanc: let ${c.s.players[c.controller].name} draw a card? (Otherwise they mill ${x} and you lose life equal to the total mana value.)`)) { draw(c.s, c.controller, 1); return; }
        const ids = mill(c.s, c.controller, x);
        const total = ids.reduce((a, id) => a + manaValue(getDef(c.s.objects[id].def).cost), 0);
        if (total) loseLife(c.s, p, total);
      } }],
  }),
  vintageCard('nem-17', { // Parallax Wave
    entersWithCounters: { fade: 5 },
    triggers: [
      { text: 'Fading — At the beginning of your upkeep, remove a fade counter from this enchantment. If you can\'t, sacrifice it.',
        on: (_s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller,
        resolve: (c) => { const o = c.s.objects[c.sourceId]; if (!o || o.zone !== 'battlefield') return; if ((o.counters.fade ?? 0) > 0) o.counters.fade -= 1; else sacrifice(c.s, o.id); } },
      { text: 'When this enchantment leaves the battlefield, each player returns to the battlefield all cards they own exiled with it.', lookBack: true,
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id === self.id && !!self.memory?.held, resolve: (c) => returnHeld(c) },
    ],
    activated: [{ text: 'Remove a fade counter from this enchantment: Exile target creature.', cost: { removeCounter: { counter: 'fade', count: 1 } }, targets: [T.creature()],
      resolve: (c) => exileUntilLeaves(c, firstObj(c)) }],
  }),
  vintageCard('c13-197', { // Lim-Dûl's Vault
    spell: { resolve: (c) => {
      const lib = c.s.players[c.controller].library;
      for (let guard = 0; guard < 100 && lib.length; guard++) {
        const top = lib.slice(0, 5);
        const again = c.s.players[c.controller].life > 0 && c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Pay 1 life to put these on the bottom and look at the next five?', reveal: top } as never);
        if (!again) break;
        loseLife(c.s, c.controller, 1);
        const order = permutationOf(orderCards(c, top, 'Order them for the bottom (first is deepest)'), top);
        lib.splice(0, top.length);
        lib.push(...order);
      }
      const keep = lib.slice(0, Math.min(5, lib.length));
      const order = permutationOf(orderCards(c, keep, 'Put them on top in any order (first is on top)'), keep);
      lib.splice(0, keep.length);
      shuffle(c.s, lib);
      lib.unshift(...order);
    } },
  }),
  vintageCard('atq-14', { // Transmute Artifact
    spell: { resolve: (c) => {
      const mine = c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && chars(c.s, c.s.objects[id]).types.includes('Artifact'));
      if (!mine.length) return;
      const [sac] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Sacrifice an artifact', options: mine, min: 1, max: 1 });
      if (sac === undefined) return;
      const mv = chars(c.s, obj(c.s, sac)).manaValue;
      sacrifice(c.s, sac);
      const id = searchLibrary(c, c.controller, 'Search for an artifact card', (o) => hasType(o, 'Artifact'));
      if (id === undefined) return;
      const diff = manaValue(getDef(c.s.objects[id].def).cost) - mv;
      if (diff <= 0 || offerPayment(c, `{${diff}}`, `Pay {${diff}} to put ${getDef(c.s.objects[id].def).name} onto the battlefield?`)) moveObject(c.s, id, 'battlefield', { controller: c.controller });
      else moveObject(c.s, id, 'graveyard');
    } },
  }),
  vintageCard('mh3-169', { // Six
    grantsRetrace: (s, self, card) => s.active === self.controller && getDef(card.def).types.some((t) => ['Artifact', 'Creature', 'Enchantment', 'Planeswalker', 'Battle'].includes(t)) && !getDef(card.def).types.includes('Land'),
    triggers: [attacksSelf('Whenever Six attacks, mill three cards. You may put a land card from among them into your hand.', (c) => {
      const lands = mill(c.s, c.controller, 3).filter((id) => exists(c.s, id, 'graveyard') && hasType(c.s.objects[id], 'Land'));
      if (!lands.length) return;
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may put a land card into your hand', options: lands, min: 0, max: 1 });
      if (pick !== undefined) moveObject(c.s, pick, 'hand');
    })],
  }),
  vintageCard('mh3-394', { // Ocelot Pride
    ascend: true,
    triggers: [{ text: 'At the beginning of your end step, if you gained life this turn, create a 1/1 white Cat creature token. Then if you have the city\'s blessing, for each token you control that entered this turn, create a token that\'s a copy of it.',
      on: (s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller && s.turnLog.some((x) => x.kind === 'lifeGain' && x.player === self.controller),
      resolve: (c) => {
        makeTokens(c.s, 'token-cat', c.controller);
        if (!c.s.players[c.controller].citysBlessing) return;
        const entered = new Set(c.s.turnLog.flatMap((e) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null ? [e.newId] : []));
        const tokens = c.s.battlefield.filter((id) => entered.has(id) && c.s.objects[id].token && c.s.objects[id].controller === c.controller);
        for (const id of tokens) makeTokens(c.s, c.s.objects[id].def, c.controller, 1, { memory: { ...(c.s.objects[id].memory ?? {}) } });
      } }],
  }),
];

register(...BATCH5_TOKENS, ...BATCH5);
