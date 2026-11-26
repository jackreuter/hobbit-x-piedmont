import { castDuringResolution } from '../engine/engine';
// Cards from the drafts of 2026-10-12 and 2026-10-19 (part 2).
import type { CardDef, Ctx } from '../engine/def';
import {
  addCounters, amass, atNextEndStep, creaturesOf, dealDamage, destroy, discard, draw, exile, firstObj, firstPlayer, flicker,
  gainLife, grant, loseLife, makeTokens, pump, scry, searchLibrary, surveil, T,
} from '../engine/effects';
import { getDef, register } from '../engine/registry';
import { shuffle } from '../engine/rng';
import { snapshot, chars, exists, moveObject, obj, opponent } from '../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../engine/types';
import {
  anotherEnters, attacks, card, controls, counterTargetSpell, dies, etb, isArtifactObj, isCreatureObj, leaves, mana,
  manaAny, srcSnap, treasure, TT, youCast,
} from './lib';

const counterOn = (s: GameState, id: ObjId | undefined, n = 1, kind = '+1/+1') => { if (id !== undefined && exists(s, id, 'battlefield')) addCounters(s, id, kind, n); };
const isBasicLand = (o: GameObject) => (getDef(o.def).supertypes ?? []).includes('Basic') && getDef(o.def).types.includes('Land');
const isInstantOrSorcery = (o: GameObject) => getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery');
const spellsIn = (s: GameState, p: PlayerId, zones: ('graveyard' | 'exile')[]) => zones.flatMap((z) => s.players[p][z]).filter((id) => isInstantOrSorcery(s.objects[id]) && s.objects[id].owner === p).length;
const landsOfP = (s: GameState, p: PlayerId) => s.battlefield.filter((id) => s.objects[id].controller === p && chars(s, s.objects[id]).types.includes('Land')).length;
const ferocious = (s: GameState, p: PlayerId) => controls(s, p, (o) => isCreatureObj(s, o) && chars(s, o).power >= 4).length > 0;
const castMV4ThisTurn = (s: GameState, p: PlayerId) => s.turnLog.some((e) => e.kind === 'cast' && e.controller === p && (e.manaValue ?? mvOfDef(e.def)) >= 4);
function mvOfDef(def: string): number {
  return (getDef(def).cost ?? '').match(/\{[^}]+\}/g)?.reduce((n, sym) => n + (/^\{\d+\}$/.test(sym) ? Number(sym.slice(1, -1)) : sym === '{X}' ? 0 : 1), 0) ?? 0;
}
function fetchBasicTapped(c: Ctx): void {
  const id = searchLibrary(c, c.controller, 'Search for a basic land card', isBasicLand);
  if (id === undefined) return;
  const n = moveObject(c.s, id, 'battlefield', { controller: c.controller });
  if (n !== null) c.s.objects[n].tapped = true;
}
const fractal = (s: GameState, p: PlayerId, n: number) => { for (const id of makeTokens(s, 'token-fractal', p)) addCounters(s, id, '+1/+1', n); };
/** Exile a permanent until the source leaves the battlefield (remembered on the source). */
function exileUntilLeaves(c: Ctx, id: ObjId | undefined): void {
  if (id === undefined || !exists(c.s, id, 'battlefield')) return;
  const owner = obj(c.s, id).owner;
  const n = moveObject(c.s, id, 'exile');
  const src = c.s.objects[c.sourceId];
  if (n !== null && src && src.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), held: `${src.memory?.held ?? ''}${n}:${owner},` };
  else if (n !== null) moveObject(c.s, n, 'battlefield', { controller: owner }); // the source already left: it comes right back
}
function returnHeld(c: Ctx): void {
  const held = String((c.source as { memory?: Record<string, string | number> }).memory?.held ?? '');
  for (const part of held.split(',').filter(Boolean)) {
    const [id, owner] = part.split(':').map(Number);
    if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'battlefield', { controller: owner as PlayerId });
  }
}
function recruit3(c: Ctx): void {
  draw(c.s, c.controller);
  const hand = c.s.players[c.controller].hand;
  if (!hand.length) return;
  const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Recruit: discard a card (a nonland card makes a 1/1 Human Soldier)', options: [...hand], min: 1, max: 1 });
  const land = getDef(c.s.objects[d].def).types.includes('Land');
  discard(c.s, d);
  if (!land) makeTokens(c.s, 'token-human-soldier', c.controller);
}
const landcycling = (name: string, cost: string, pred: (o: GameObject) => boolean) => ({
  text: `${name} ${cost}`, zone: 'hand' as const, cycling: true, cost: { mana: cost, discardSelf: true },
  resolve: (c: Ctx) => { const id = searchLibrary(c, c.controller, `Search for a card (${name})`, pred); if (id !== undefined) moveObject(c.s, id, 'hand'); },
});
const webSlinging = (cost: string) => [{
  name: 'web-slinging', cost, condition: () => true,
  returnPermanent: { count: 1, prompt: "Return a tapped creature you control to its owner's hand", filter: (s: GameState, o: GameObject) => o.tapped && isCreatureObj(s, o) },
}];

export const OCT_B: CardDef[] = [
  card('hob-33', { // Bilbo, Thief in the Night
    spellCostReduction: (_s, self, caster, _spell, from) => (caster === self.controller && from !== 'hand' ? 1 : 0),
    triggers: [attacks('Whenever Bilbo attacks, you may cast an artifact, instant, or sorcery spell from your graveyard.', (c) => {
      const opts = c.s.players[c.controller].graveyard.filter((id) => getDef(c.s.objects[id].def).types.some((t) => t === 'Artifact' || t === 'Instant' || t === 'Sorcery'));
      const [id] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may cast an artifact, instant, or sorcery from your graveyard now', options: opts, min: 0, max: Math.min(1, opts.length) });
      if (id !== undefined) castDuringResolution(c, id, isInstantOrSorcery(c.s.objects[id]));
    })],
  }),
  card('hob-34', { // Bilbo Baggins, Burglar // Take a Glance
    triggers: [etb('When Bilbo Baggins enters, draw a card.', (c) => draw(c.s, c.controller))],
    adventure: { spell: { resolve: (c) => scry(c, 2) } },
  }),
  card('hob-38', { activated: [{ text: "{4}{U}: Target creature can't be blocked this turn.", cost: { mana: '{4}{U}' }, targets: [T.creature()], resolve: (c) => grant(c.s, [firstObj(c)!], ['unblockable' as never]) }] }), // Elvenking's Harper
  card('hob-4', { // Belladonna Took
    triggers: [{
      text: 'Whenever a token you control enters: the first time each turn gain 1 life; the second, draw a card; the third, put a +1/+1 counter on each creature you control.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId]?.token && s.objects[e.newId].controller === self.controller,
      resolve: (c) => {
        const k = `belladonna:${c.sourceId}`;
        const n = (Number(c.s.turnFlags[k]) || 0) + 1;
        c.s.turnFlags[k] = n;
        if (n === 1) gainLife(c.s, c.controller, 1);
        else if (n === 2) draw(c.s, c.controller);
        else if (n === 3) for (const id of creaturesOf(c.s, c.controller)) counterOn(c.s, id);
      },
    }],
  }),
  card('hob-41', { // Gandalf, Wandering Wizard
    statics: [{ text: 'Ward {3}', layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.wardCosts.push(3); c.ward += 3; } }],
    activated: [{ text: "{6}: Gandalf's owner shuffles him into their library and draws three cards.", cost: { mana: '{6}' }, resolve: (c) => {
      const o = c.s.objects[c.sourceId];
      const owner = c.source.owner;
      if (o?.zone === 'battlefield') moveObject(c.s, o.id, 'library');
      shuffle(c.s, c.s.players[owner].library);
      draw(c.s, owner, 3);
    } }],
  }),
  card('hob-43', { triggers: [{ text: 'Whenever you draw your second card each turn, put a +1/+1 counter on this creature.', on: (s, e, self) => e.kind === 'draw' && e.player === self.controller && Number(s.turnFlags[`draws:${self.controller}`]) === 2, resolve: (c) => counterOn(c.s, c.sourceId) }] }), // Lakeshore Apothecary
  card('hob-51', { flashback: '{3}{U}', spell: { resolve: (c) => draw(c.s, c.controller, c.item?.extra?.fromGraveyard ? 2 : 1) } }), // Plunder the Trollshaws
  card('hob-53', { // Riddles in the Dark
    spell: {
      resolve: (c) => {
        const top = c.s.players[c.controller].library.slice(0, 4);
        if (!top.length) return;
        const down = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose the cards for the face-down pile (the rest are face up)', options: top, min: 0, max: top.length, reveal: top });
        const up = top.filter((id) => !down.includes(id));
        const pick = c.ask<number>(opponent(c.controller), {
          kind: 'option', prompt: 'Choose a pile for your opponent to put into their hand (the other goes to their graveyard)',
          options: [`Face-down pile (${down.length} card${down.length === 1 ? '' : 's'})`, `Face-up pile: ${up.map((id) => getDef(c.s.objects[id].def).name).join(', ') || 'empty'}`],
        });
        const [hand, gy] = pick === 0 ? [down, up] : [up, down];
        for (const id of hand) moveObject(c.s, id, 'hand');
        for (const id of gy) moveObject(c.s, id, 'graveyard');
      },
    },
  }),
  card('hob-56', { // Thranduil's Decree
    spell: {
      targets: [TT.spell()],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined) return;
        if (chars(c.s, obj(c.s, id)).keywords.has("can't be countered")) return;
        const permanent = chars(c.s, obj(c.s, id)).types.some((t) => t !== 'Instant' && t !== 'Sorcery');
        const it = c.s.stack.find((x) => x.kind === 'spell' && x.obj === id);
        if (!permanent || !it) { counterTargetSpell(c); return; }
        c.s.stack = c.s.stack.filter((x) => x !== it);
        const n = moveObject(c.s, id, 'exile');
        if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: 1e9, free: true });
      },
    },
  }),
  card('hob-6', { // Bofur, Reliable Guardian // Concerted Care
    adventure: { spell: { targets: [T.where('Target artifact or creature you control', (s, o, ctl) => o.controller === ctl && (isCreatureObj(s, o) || isArtifactObj(s, o)))], resolve: (c) => grant(c.s, [firstObj(c)!], ['hexproof', 'indestructible']) } },
  }),
  card('hob-64', { activated: [{ text: 'Pay 2 life: This creature gets +2/+2 until end of turn. Activate only once each turn.', cost: { payLife: 2 }, oncePerTurn: true, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 2, 2); } }] }), // Desolation Prowler
  card('hob-65', { // Down, Down to Goblin-town
    saga: [
      {
        at: [1], text: 'Target opponent reveals their hand. You choose a nonland card from it. That player discards that card.', targets: [T.opponent()],
        resolve: (c) => {
          const opp = opponent(c.controller);
          const hand = c.s.players[opp].hand;
          const ok = hand.filter((id) => !getDef(c.s.objects[id].def).types.includes('Land'));
          const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose a nonland card to discard', options: ok, min: ok.length ? 1 : 0, max: ok.length ? 1 : 0, reveal: [...hand] });
          for (const id of pick) discard(c.s, id);
        },
      },
      { at: [2], text: 'Amass Goblins 1.', resolve: (c) => void amass(c, 'Goblin', 1) },
      { at: [3, 4], text: 'Target opponent loses 1 life and you gain 1 life.', targets: [T.opponent()], resolve: (c) => { loseLife(c.s, opponent(c.controller), 1); gainLife(c.s, c.controller, 1); } },
    ],
  }),
  card('hob-68', { // Gathering of Darkness
    spell: {
      targets: [TT.upTo(TT.creatureCardInYourGraveyard())],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined) moveObject(c.s, id, 'hand'); amass(c, 'Goblin', 3); },
    },
  }),
  card('hob-69', { // Gnashing of Teeth
    spell: {
      modes: [
        {
          text: 'Target creature gets -5/-5 until end of turn. If it would die this turn, exile it instead.', targets: [T.creature()],
          resolve: (c) => { const id = firstObj(c)!; const o = obj(c.s, id); o.memory = { ...(o.memory ?? {}), exileIfDies: c.s.turn }; pump(c.s, [id], -5, -5); },
        },
        { text: 'Creatures target player controls get -1/-1 until end of turn.', targets: [T.player()], resolve: (c) => { const p = firstPlayer(c); if (p !== undefined) pump(c.s, creaturesOf(c.s, p), -1, -1); } },
      ],
    },
  }),
  card('hob-7', { // Celebrate the Mountain-king
    triggers: [
      etb('When this enters, exile up to one target nonland permanent an opponent controls until this leaves the battlefield.', (c) => exileUntilLeaves(c, firstObj(c)), {
        targets: [TT.upTo(T.where('Up to one target nonland permanent an opponent controls', (s, o, ctl) => o.controller !== ctl && !chars(s, o).types.includes('Land')))],
      }),
      etb('When this enters, recruit.', (c) => recruit3(c)),
      leaves('When this leaves the battlefield, the exiled card returns.', (c) => returnHeld(c)),
    ],
  }),
  card('hob-74', { // Great Ugly-Looking Goblin // Clap! Snap!
    statics: [{ text: 'Each creature you control with a +1/+1 counter on it has menace.', layer: 6, affects: (s, self, o) => o.controller === self.controller && isCreatureObj(s, o) && (o.counters['+1/+1'] ?? 0) > 0, apply: (c) => c.keywords.add('menace') }],
    adventure: { spell: { resolve: (c) => void amass(c, 'Goblin', 2) } },
  }),
  card('hob-75', { // Head of the Hunt
    replaceDies: (s, self, dying) => {
      if (dying.controller === self.controller) return false;
      s.triggerQueue.push({ def: self.def, ability: -1, controller: self.controller, sourceId: self.id, source: snapshot(s, self), event: { kind: 'zoneChange', obj: snapshot(s, dying), newId: null, from: 'battlefield', to: 'exile' }, special: { name: 'createWolves', data: {} } });
      return true;
    },
  }),
  card('hob-79', { spell: { resolve: (c) => { draw(c.s, c.controller); loseLife(c.s, c.controller, 1); amass(c, 'Goblin', 2); } } }), // Rage into the Valley
  card('hob-80', { // Ravening Warg
    triggers: [attacks('Ferocious — Whenever this attacks while you control a creature with power 4 or greater, you gain 2 life.', (c) => gainLife(c.s, c.controller, 2), {
      on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && ferocious(s, self.controller),
    })],
  }),
  card('hob-87', { // Balin, Loremaster
    storied: true,
    triggers: [{
      text: 'Whenever Balin or another Dwarf you control enters, you may discard your hand and draw that many. With an enduring story, Balin deals that much damage to each opponent.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].controller === self.controller && (e.newId === self.id || chars(s, s.objects[e.newId]).subtypes.includes('Dwarf')),
      optional: 'Discard your hand and draw that many cards?',
      resolve: (c) => {
        const hand = [...c.s.players[c.controller].hand];
        for (const id of hand) discard(c.s, id);
        draw(c.s, c.controller, hand.length);
        if (c.s.players[c.controller].enduringStory && hand.length) dealDamage(c.s, srcSnap(c), { kind: 'player', id: opponent(c.controller) }, hand.length);
      },
    }],
  }),
  card('hob-94', { triggers: [etb('When Dori enters, create a Treasure.', (c) => void treasure(c.s, c.controller))] }), // Dori, Bearer of Friends
  card('iko-137', { statics: [{ text: 'Double strike with three or more instant and/or sorcery cards in your graveyard.', layer: 6, affects: (s, self, o) => self.id === o.id && spellsIn(s, self.controller, ['graveyard']) >= 3, apply: (c) => c.keywords.add('double strike') }] }), // Spelleater Wolverine
  card('iko-143', { activated: [{ text: '{3}{G}: This creature gets +3/+3 until end of turn.', cost: { mana: '{3}{G}' }, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 3, 3); } }] }), // Almighty Brushwagg
  card('ima-61', { // Jhessian Thief
    triggers: [
      { text: 'Prowess', on: youCast((_s, e) => !e.types.includes('Creature')), resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) pump(c.s, [c.sourceId], 1, 1); } },
      { text: 'Whenever this creature deals combat damage to a player, draw a card.', on: (_s, e, self) => e.kind === 'damage' && e.combat && e.target.kind === 'player' && e.source.id === self.id, resolve: (c) => draw(c.s, c.controller) },
    ],
  }),
  card('jmp-229', { // Eternal Thirst
    spell: { targets: [T.creature('Enchant creature')] },
    statics: [{ text: 'Enchanted creature has lifelink.', layer: 6, affects: (_s, self, o) => self.attachedTo === o.id, apply: (c) => c.keywords.add('lifelink') }],
    grantsTriggersTo: (_s, provider, host) => provider.attachedTo === host.id,
    grantedTriggers: [{
      text: 'Whenever a creature an opponent controls dies, put a +1/+1 counter on enchanted creature.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.types.includes('Creature') && e.obj.controller !== self.controller,
      resolve: (c) => counterOn(c.s, c.sourceId),
    }],
  }),
  card('mid-40', { triggers: [{ text: 'Whenever another creature you control dies, put a +1/+1 counter on this creature.', on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id && e.obj.controller === self.controller && e.obj.types.includes('Creature'), resolve: (c) => counterOn(c.s, c.sourceId) }] }), // Unruly Mob
  card('moc-309', { // Return to Nature
    spell: {
      modes: [
        { text: 'Destroy target artifact.', targets: [T.where('Target artifact', (s, o) => isArtifactObj(s, o))], resolve: (c) => destroy(c.s, firstObj(c)!) },
        { text: 'Destroy target enchantment.', targets: [T.where('Target enchantment', (s, o) => chars(s, o).types.includes('Enchantment'))], resolve: (c) => destroy(c.s, firstObj(c)!) },
        { text: 'Exile target card from a graveyard.', targets: [TT.cardInGraveyard('Target card in a graveyard', () => true)], resolve: (c) => { const id = firstObj(c); if (id !== undefined) moveObject(c.s, id, 'exile'); } },
      ],
    },
  }),
  card('moc-336', { // Migratory Route
    spell: { resolve: (c) => void makeTokens(c.s, 'token-bird', c.controller, 4) },
    activated: [landcycling('Basic landcycling', '{2}', isBasicLand)],
  }),
  card('msc-240', { activated: [{ text: '{T}, Sacrifice this land: Search for a basic land and put it onto the battlefield tapped.', cost: { tap: true, sacrificeSelf: true }, resolve: (c) => fetchBasicTapped(c) }] }), // Evolving Wilds
  card('msc-776', { altCosts: webSlinging('{W}') }), // Spider-Man, Web-Slinger
  card('msh-41', { // Web Up
    triggers: [
      etb('When this enters, exile target nonland permanent an opponent controls until this leaves the battlefield.', (c) => exileUntilLeaves(c, firstObj(c)), {
        targets: [T.where('Target nonland permanent an opponent controls', (s, o, ctl) => o.controller !== ctl && !chars(s, o).types.includes('Land'))],
      }),
      leaves('When this leaves the battlefield, the exiled card returns.', (c) => returnHeld(c)),
    ],
  }),
  card('ncc-445', { // Vivid Grove
    entersTapped: true, entersWithCounters: { charge: 2 },
    activated: [mana('G'), { text: '{T}, Remove a charge counter: Add one mana of any color.', cost: { tap: true, removeCounter: { counter: 'charge', count: 1 } }, mana: { produce: 'any' } }],
  }),
  card('ogw-153', { triggers: [{ text: 'Whenever you gain life, each opponent loses 1 life.', on: (_s, e, self) => e.kind === 'lifeGain' && e.player === self.controller && e.amount > 0, resolve: (c) => loseLife(c.s, opponent(c.controller), 1) }] }), // Cliffhaven Vampire
  card('rtr-151', { spell: { targets: [T.creature(), T.creature()], resolve: (c) => { counterOn(c.s, firstObj(c, 0)); counterOn(c.s, firstObj(c, 1)); } } }), // Common Bond
  card('soc-310', { spell: { targets: [T.where('Target artifact, enchantment, or planeswalker', (s, o) => chars(s, o).types.some((t) => t === 'Artifact' || t === 'Enchantment' || t === ('Planeswalker' as never)))], resolve: (c) => destroy(c.s, firstObj(c)!) } }), // Fracture
  card('spm-102', { // Guy in the Chair
    activated: [manaAny(), { text: 'Web Support — {2}{G}, {T}: Put a +1/+1 counter on target Spider. Activate only as a sorcery.', sorcery: true, cost: { mana: '{2}{G}', tap: true }, targets: [T.where('Target Spider', (s, o) => chars(s, o).subtypes.includes('Spider'))], resolve: (c) => counterOn(c.s, firstObj(c)) }],
  }),
  card('spm-132', { statics: [{ text: "Power equal to the greatest mana value among permanents you control.", layer: '7a', affects: (_s, self, o) => self.id === o.id, apply: (c, s, self) => { c.power = Math.max(0, ...controls(s, self.controller, () => true).map((o) => mvOfDef(o.def))); } }] }), // Kraven, Proud Predator
  card('spm-140', { triggers: [attacks("Whenever Rhino attacks, if you've cast a spell with mana value 4 or greater this turn, draw a card.", (c) => draw(c.s, c.controller), { on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && castMV4ThisTurn(s, self.controller) })] }), // Rhino
  card('spm-148', { // Spider Manifestation
    activated: [mana('R', 'G')],
    triggers: [{ text: 'Whenever you cast a spell with mana value 4 or greater, untap this creature.', on: youCast((_s, e) => (e.manaValue ?? mvOfDef(e.def)) >= 4), resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) obj(c.s, c.sourceId).tapped = false; } }],
  }),
  card('spm-67', { // Spider-Man Noir
    triggers: [{
      text: 'Whenever a creature you control attacks alone, put a +1/+1 counter on it. Then surveil X, where X is the number of counters on it.',
      on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.length === 1,
      resolve: (c) => {
        if (c.event?.kind !== 'attackersDeclared') return;
        const id = c.event.attackers[0];
        counterOn(c.s, id);
        const o = c.s.objects[id];
        if (o) surveil(c, Object.values(o.counters).reduce((a, b) => a + b, 0));
      },
    }],
  }),
  card('stx-136', { spell: { resolve: (c) => fractal(c.s, c.controller, landsOfP(c.s, c.controller)) } }), // Leyline Invocation
  card('stx-52', { spell: { resolve: (c) => fractal(c.s, c.controller, 1 + spellsIn(c.s, c.controller, ['graveyard', 'exile'])) } }), // Serpentine Curve
  card('tdc-229', { triggers: [etb('When this creature enters, create two Treasure tokens.', (c) => void treasure(c.s, c.controller, 2))] }), // Rapacious Dragon
  card('tdc-99', { spellCostReduction: (_s, self, caster, spell) => (caster === self.controller && spell.types.some((t) => t === 'Instant' || t === 'Sorcery') ? 1 : 0) }), // Goblin Electromancer
  card('tdm-147', { // Knockout Maneuver
    spell: {
      targets: [T.creatureYouControl(), T.creatureOpponentControls()],
      resolve: (c) => {
        const a = firstObj(c, 0), b = firstObj(c, 1);
        if (a === undefined) return;
        counterOn(c.s, a);
        if (b === undefined || !exists(c.s, a, 'battlefield')) return;
        const ao = obj(c.s, a);
        dealDamage(c.s, { ...srcSnap(c), id: a, def: ao.def, controller: ao.controller, keywords: [...chars(c.s, ao).keywords] }, { kind: 'object', id: b }, chars(c.s, ao).power);
      },
    },
  }),
  card('tdm-239', { triggers: [attacks('Whenever this creature attacks, surveil 1.', (c) => surveil(c, 1))] }), // Boulderborn Dragon
  card('tdm-25', { // Starry-Eyed Skyrider
    triggers: [attacks('Whenever this attacks, another target creature you control gains flying until end of turn.', (c) => grant(c.s, [firstObj(c)!], ['flying']), {
      targets: [T.where('Another target creature you control', (s, o, ctl, src) => o.controller === ctl && isCreatureObj(s, o) && o.id !== src)],
    })],
    statics: [{ text: 'Attacking tokens you control have flying.', layer: 6, affects: (s, self, o) => o.token && o.controller === self.controller && !!s.combat?.attackers.includes(o.id), apply: (c) => c.keywords.add('flying') }],
  }),
  card('tdm-9', { // Dragonback Lancer
    triggers: [attacks('Mobilize 1 — create a tapped and attacking 1/1 red Warrior; sacrifice it at the next end step.', (c) => {
      const ids = makeTokens(c.s, 'token-warrior', c.controller, 1, { tapped: true });
      c.s.combat?.attackers.push(...ids);
      atNextEndStep(c, { name: 'sacrifice', data: { ids } });
    })],
  }),
  card('thb-133', { spell: { targets: [TT.any()], resolve: (c) => { dealDamage(c.s, srcSnap(c), c.targets[0][0], 3); scry(c, 1); } } }), // Fateful End
  card('thb-16', { spell: { targets: [T.where('Target creature or enchantment', (s, o) => chars(s, o).types.some((t) => t === 'Creature' || t === 'Enchantment'))], resolve: (c) => {
    // Exile it, then return it right away under its owner's control.
    const id = firstObj(c)!;
    if (!exists(c.s, id, 'battlefield')) return;
    const owner = obj(c.s, id).owner;
    const n = moveObject(c.s, id, 'exile');
    if (n !== null) moveObject(c.s, n, 'battlefield', { controller: owner });
  } } }), // Flicker of Fate
];

register(...OCT_B);

void [exile, anotherEnters, dies, flicker];
