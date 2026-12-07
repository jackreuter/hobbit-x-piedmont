// Vintage cube planeswalkers. Loyalty costs, timing and once-a-turn are the engine's (CostSpec.loyalty); these
// definitions add what each ability does. Emblems aren't modelled yet: those ultimates pay their loyalty and say
// so in the log, and the card's `partial` note tells players to track the emblem themselves.
import type { CardDef, Ctx } from '../../engine/def';
import {
  addCounters, atNextEndStep, changeController, chooseAndDiscard, creaturesOf, dealDamage, destroy, discard, draw, exile, firstObj,
  firstPlayer, gainLife, grant, loseLife, makeTokens, pump, queueAbility, sacrifice, T, untap,
} from '../../engine/effects';
import { register, registerSpecial } from '../../engine/registry';
import { chars, exists, log, moveObject, obj, opponent } from '../../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../../engine/types';
import {
  anotherEnters, bounce, card, counterOn, fetchCard, food, hasType, isArtifactObj, isCreatureObj, lookAndTake, loyalty, mill,
  mvOf, srcSnap, TT,
} from '../lib';

const isType = (s: GameState, o: GameObject, ...types: string[]) => chars(s, o).types.some((t) => types.includes(t));
const emblem = (c: Ctx, text: string) => log(c.s, `${c.s.players[c.controller].name} gets an emblem: "${text}" (not automated: track it yourselves)`);
const EMBLEM_NOTE = (what: string) => `Its ultimate's emblem (${what}) isn't automated yet: track it yourselves with the manual fixes.`;

export const PLANESWALKER_TOKENS: CardDef[] = [
  {
    key: 'token-karn-construct', name: 'Construct', token: true, colors: [], types: ['Artifact', 'Creature'], subtypes: ['Construct'], power: 0, toughness: 0,
    text: 'This token gets +1/+1 for each artifact you control.',
    statics: [{
      text: 'This token gets +1/+1 for each artifact you control.', layer: '7c',
      affects: (_s, self, o) => self.id === o.id,
      apply: (c, s, self) => {
        const n = s.battlefield.filter((id) => s.objects[id].controller === self.controller && hasType(s.objects[id], 'Artifact')).length;
        c.power += n; c.toughness += n;
      },
    }],
  },
  { key: 'token-illusion', name: 'Illusion', token: true, colors: ['U'], types: ['Creature'], subtypes: ['Illusion'], power: 1, toughness: 1 },
  { key: 'token-insect', name: 'Insect', token: true, colors: ['B', 'G'], types: ['Creature'], subtypes: ['Insect'], power: 1, toughness: 1 },
  {
    key: 'token-boo', name: 'Boo', token: true, colors: ['R'], types: ['Creature'], supertypes: ['Legendary'], subtypes: ['Hamster'],
    power: 1, toughness: 1, keywords: ['trample', 'haste'],
  },
];

// Teferi, Hero of Dominaria: "At the beginning of the next end step, untap up to two lands."
registerSpecial('teferiUntapLands', {
  text: () => 'Untap up to two lands',
  resolve: (c) => {
    const tapped = c.s.battlefield.filter((id) => c.s.objects[id].tapped && hasType(c.s.objects[id], 'Land'));
    const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Untap up to two lands', options: tapped, min: 0, max: Math.min(2, tapped.length) });
    for (const id of pick) untap(c.s, id);
  },
});
// Grist's −2: "When you do, destroy target creature or planeswalker."
registerSpecial('gristDestroy', {
  text: () => 'Destroy target creature or planeswalker',
  targets: () => [T.where('Target creature or planeswalker', (s, o) => isType(s, o, 'Creature', 'Planeswalker'))],
  resolve: (c) => { const id = firstObj(c); if (id !== undefined) destroy(c.s, id); },
});
// Minsc & Boo's −2: "When you do, Minsc & Boo deals X damage to any target ... If the sacrificed creature was a Hamster, draw X cards."
registerSpecial('minscFling', {
  text: (d) => `Deal ${Number(d.x)} damage to any target${d.hamster ? ` and draw ${Number(d.x)} cards` : ''}`,
  targets: () => [TT.any()],
  resolve: (c, d) => {
    const t = c.targets[0]?.[0];
    if (t) dealDamage(c.s, srcSnap(c), t, Number(d.x));
    if (d.hamster) draw(c.s, c.controller, Number(d.x));
  },
});

/** Put a library card third from the top (or as deep as the library goes). */
function thirdFromTop(s: GameState, id: ObjId): void {
  const owner = obj(s, id).owner;
  const n = moveObject(s, id, 'library', { position: 'top' });
  if (n === null) return;
  const lib = s.players[owner].library;
  lib.splice(lib.indexOf(n), 1);
  lib.splice(Math.min(2, lib.length), 0, n);
}

const artifactOrCreature = (prompt: string, pred: (s: GameState, o: GameObject, c: PlayerId) => boolean = () => true) =>
  T.where(prompt, (s, o, c) => isType(s, o, 'Artifact', 'Creature') && pred(s, o, c));

export const PLANESWALKERS: CardDef[] = [
  card('pneo-42p', { // The Wandering Emperor
    loyaltyAnyTime: (s, self) => self.controlSince === s.turn,
    activated: [
      loyalty(1, 'Put a +1/+1 counter on up to one target creature. It gains first strike until end of turn.', (c) => {
        const id = firstObj(c);
        if (id === undefined) return;
        counterOn(c.s, id);
        grant(c.s, [id], ['first strike']);
      }, { targets: [TT.upTo(T.creature('Up to one target creature'))] }),
      loyalty(-1, 'Create a 2/2 white Samurai creature token with vigilance.', (c) => void makeTokens(c.s, 'token-samurai', c.controller)),
      loyalty(-2, 'Exile target tapped creature. You gain 2 life.', (c) => {
        const id = firstObj(c);
        if (id !== undefined) exile(c.s, id);
        gainLife(c.s, c.controller, 2);
      }, { targets: [T.where('Target tapped creature', (s, o) => isCreatureObj(s, o) && o.tapped)] }),
    ],
  }),
  card('mh1-217', { // Wrenn and Six
    partial: EMBLEM_NOTE('instants and sorceries in your graveyard have retrace'),
    activated: [
      loyalty(1, 'Return up to one target land card from your graveyard to your hand.', (c) => {
        const id = firstObj(c);
        if (id !== undefined) moveObject(c.s, id, 'hand');
      }, { targets: [TT.upTo(TT.cardInGraveyard('Up to one target land card in your graveyard', (_s, o, ctl) => o.owner === ctl && hasType(o, 'Land')))] }),
      loyalty(-1, 'Wrenn and Six deals 1 damage to any target.', (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 1); }, { targets: [TT.any()] }),
      loyalty(-7, 'You get an emblem with "Instant and sorcery cards in your graveyard have retrace."', (c) => emblem(c, 'Instant and sorcery cards in your graveyard have retrace.')),
    ],
  }),
  card('eld-197', { // Oko, Thief of Crowns
    activated: [
      loyalty(2, 'Create a Food token.', (c) => void food(c.s, c.controller)),
      loyalty(1, 'Target artifact or creature loses all abilities and becomes a green Elk creature with base power and toughness 3/3.', (c) => {
        const id = firstObj(c);
        if (id === undefined) return;
        const o = obj(c.s, id);
        o.memory = { ...(o.memory ?? {}), elk: c.s.timestamp++ };
        log(c.s, `${chars(c.s, o).name} becomes a 3/3 Elk`);
      }, { targets: [artifactOrCreature('Target artifact or creature')] }),
      loyalty(-5, 'Exchange control of target artifact or creature you control and target creature an opponent controls with power 3 or less.', (c) => {
        const mine = firstObj(c, 0), theirs = firstObj(c, 1);
        // An exchange needs both: if either target is gone, nothing happens (CR 701.12b).
        if (mine === undefined || theirs === undefined) return;
        const a = obj(c.s, mine).controller, b = obj(c.s, theirs).controller;
        changeController(c.s, mine, b);
        changeController(c.s, theirs, a);
        log(c.s, `Oko exchanges control of ${chars(c.s, obj(c.s, mine)).name} and ${chars(c.s, obj(c.s, theirs)).name}`);
      }, { targets: [
        artifactOrCreature('Target artifact or creature you control', (_s, o, ctl) => o.controller === ctl),
        T.where('Target creature an opponent controls with power 3 or less', (s, o, ctl) => isCreatureObj(s, o) && o.controller !== ctl && chars(s, o).power <= 3),
      ] }),
    ],
  }),
  card('dom-1', { // Karn, Scion of Urza
    activated: [
      loyalty(1, 'Reveal the top two cards of your library. An opponent chooses one of them. Put that card into your hand and exile the other with a silver counter on it.', (c) => {
        const top = c.s.players[c.controller].library.slice(0, 2);
        if (!top.length) return;
        log(c.s, `Karn reveals ${top.map((id) => chars(c.s, obj(c.s, id)).name).join(' and ')}`);
        const [chosen] = top.length === 1 ? top : c.ask<ObjId[]>(opponent(c.controller), {
          kind: 'objects', prompt: "Karn: choose the card that goes to its controller's hand (the other is exiled with a silver counter)", options: top, min: 1, max: 1, reveal: top,
        });
        moveObject(c.s, chosen, 'hand');
        for (const id of top.filter((x) => x !== chosen)) {
          const n = moveObject(c.s, id, 'exile');
          if (n !== null) c.s.objects[n].counters.silver = 1;
        }
      }),
      loyalty(-1, 'Put a card you own with a silver counter on it from exile into your hand.', (c) => {
        const silver = c.s.players[c.controller].exile.filter((id) => (c.s.objects[id].counters.silver ?? 0) > 0);
        if (!silver.length) return;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put a card with a silver counter into your hand', options: silver, min: 1, max: 1, reveal: silver });
        moveObject(c.s, pick, 'hand');
      }),
      loyalty(-2, 'Create a 0/0 colorless Construct artifact creature token with "This token gets +1/+1 for each artifact you control."', (c) => void makeTokens(c.s, 'token-karn-construct', c.controller)),
    ],
  }),
  card('mb2-90', { // Teferi, Hero of Dominaria
    partial: EMBLEM_NOTE('whenever you draw a card, exile target permanent an opponent controls'),
    activated: [
      loyalty(1, 'Draw a card. At the beginning of the next end step, untap up to two lands.', (c) => {
        draw(c.s, c.controller);
        atNextEndStep(c, { name: 'teferiUntapLands', data: {} });
      }),
      loyalty(-3, "Put target nonland permanent into its owner's library third from the top.", (c) => {
        const id = firstObj(c);
        if (id !== undefined) thirdFromTop(c.s, id);
      }, { targets: [T.where('Target nonland permanent', (s, o) => !isType(s, o, 'Land'))] }),
      loyalty(-8, 'You get an emblem with "Whenever you draw a card, exile target permanent an opponent controls."', (c) => emblem(c, 'Whenever you draw a card, exile target permanent an opponent controls.')),
    ],
  }),
  card('war-221', { // Teferi, Time Raveler
    opponentsSorcerySpeed: true,
    activated: [
      loyalty(1, 'Until your next turn, you may cast sorcery spells as though they had flash.', (c) => {
        c.s.effects.push({ id: c.s.nextId++, kind: 'sorceryFlash', players: [c.controller], until: `next:${c.controller}`, timestamp: c.s.timestamp++ });
      }),
      loyalty(-3, "Return up to one target artifact, creature, or enchantment to its owner's hand. Draw a card.", (c) => {
        const id = firstObj(c);
        if (id !== undefined) bounce(c.s, id);
        draw(c.s, c.controller);
      }, { targets: [TT.upTo(T.where('Up to one target artifact, creature, or enchantment', (s, o) => isType(s, o, 'Artifact', 'Creature', 'Enchantment')))] }),
    ],
  }),
  card('war-61', { // Narset, Parter of Veils
    limitsOpponentDraws: true,
    activated: [
      loyalty(-2, 'Look at the top four cards of your library. You may reveal a noncreature, nonland card from among them and put it into your hand. Put the rest on the bottom of your library in a random order.', (c) => {
        lookAndTake(c, 4, (o) => !hasType(o, 'Creature') && !hasType(o, 'Land'), 'You may take a noncreature, nonland card', 1, 'bottom');
      }),
    ],
  }),
  card('plst-war-54', { // Jace, Wielder of Mysteries
    winsDrawingFromEmpty: true,
    activated: [
      loyalty(1, 'Target player mills two cards. Draw a card.', (c) => {
        const p = firstPlayer(c);
        if (p !== undefined) mill(c.s, p, 2);
        draw(c.s, c.controller);
      }, { targets: [T.player()] }),
      loyalty(-8, 'Draw seven cards. Then if your library has no cards in it, you win the game.', (c) => {
        draw(c.s, c.controller, 7);
        if (!c.s.players[c.controller].library.length) c.s.turnFlags[`wins:${c.controller}`] = true;
      }),
    ],
  }),
  card('tdm-11', { // Elspeth, Storm Slayer
    tokenMultiplier: 2,
    activated: [
      loyalty(1, 'Create a 1/1 white Soldier creature token.', (c) => void makeTokens(c.s, 'token-soldier', c.controller)),
      loyalty(0, 'Put a +1/+1 counter on each creature you control. Those creatures gain flying until your next turn.', (c) => {
        const ids = creaturesOf(c.s, c.controller);
        for (const id of ids) counterOn(c.s, id);
        grant(c.s, ids, ['flying'], `next:${c.controller}`);
      }),
      loyalty(-3, 'Destroy target creature an opponent controls with mana value 3 or greater.', (c) => {
        const id = firstObj(c);
        if (id !== undefined) destroy(c.s, id);
      }, { targets: [T.where('Target creature an opponent controls with mana value 3 or greater', (s, o, ctl) => isCreatureObj(s, o) && o.controller !== ctl && chars(s, o).manaValue >= 3)] }),
    ],
  }),
  card('fra-242', { // Ajani Unrelenting
    triggers: [{
      text: 'Whenever you activate a loyalty ability, create a 2/2 colorless Wizard Soldier creature token named Cadet.',
      on: (_s, e, self) => e.kind === 'activated' && !!e.loyalty && e.controller === self.controller,
      resolve: (c) => void makeTokens(c.s, 'token-cadet', c.controller),
    }],
    activated: [
      loyalty(1, 'Creatures you control get +1/+0 and gain haste until end of turn.', (c) => {
        const ids = creaturesOf(c.s, c.controller);
        pump(c.s, ids, 1, 0);
        grant(c.s, ids, ['haste']);
      }),
      loyalty(-2, 'Discard your hand, then draw a card for each creature you control.', (c) => {
        for (const id of [...c.s.players[c.controller].hand]) discard(c.s, id);
        draw(c.s, c.controller, creaturesOf(c.s, c.controller).length);
      }),
      loyalty(-3, 'Ajani deals 4 damage to each creature except for tokens you control.', (c) => {
        const ids = c.s.battlefield.filter((id) => isCreatureObj(c.s, c.s.objects[id]) && !(c.s.objects[id].token && c.s.objects[id].controller === c.controller));
        const src = srcSnap(c);
        for (const id of ids) dealDamage(c.s, src, { kind: 'object', id }, 4);
      }),
    ],
  }),
  card('fra-443', { // The Theorist, Jace Beleren
    triggers: [{
      text: "At the beginning of each opponent's draw step, you draw a card.",
      on: (_s, e, self) => e.kind === 'step' && e.step === 'draw' && e.active !== self.controller,
      resolve: (c) => draw(c.s, c.controller),
    }],
    activated: [
      loyalty(1, 'Create a 1/1 blue Illusion creature token.', (c) => void makeTokens(c.s, 'token-illusion', c.controller)),
      loyalty(-2, "For each opponent, return up to one target artifact or creature that player controls to its owner's hand.", (c) => {
        const id = firstObj(c);
        if (id !== undefined) bounce(c.s, id);
      }, { targets: [TT.upTo(artifactOrCreature('Up to one target artifact or creature an opponent controls', (_s, o, ctl) => o.controller !== ctl))] }),
      loyalty(-6, 'Draw three cards. Then put X +1/+1 counters on each creature you control, where X is the number of cards in your hand.', (c) => {
        draw(c.s, c.controller, 3);
        const x = c.s.players[c.controller].hand.length;
        for (const id of creaturesOf(c.s, c.controller)) counterOn(c.s, id, x);
      }),
    ],
  }),
  card('cns-42', { // Dack Fayden
    partial: EMBLEM_NOTE('whenever you cast a spell that targets one or more permanents, gain control of those permanents'),
    activated: [
      loyalty(1, 'Target player draws two cards, then discards two cards.', (c) => {
        const p = firstPlayer(c);
        if (p === undefined) return;
        draw(c.s, p, 2);
        chooseAndDiscard(c, p, 2);
      }, { targets: [T.player()] }),
      loyalty(-2, 'Gain control of target artifact.', (c) => {
        const id = firstObj(c);
        if (id !== undefined) changeController(c.s, id, c.controller);
      }, { targets: [T.where('Target artifact', (s, o) => isType(s, o, 'Artifact'))] }),
      loyalty(-6, 'You get an emblem with "Whenever you cast a spell that targets one or more permanents, gain control of those permanents."', (c) => emblem(c, 'Whenever you cast a spell that targets one or more permanents, gain control of those permanents.')),
    ],
  }),
  card('mh2-202', { // Grist, the Hunger Tide
    statics: [{
      text: "As long as Grist isn't on the battlefield, it's a 1/1 Insect creature in addition to its other types.", layer: '7a',
      affects: (_s, self, o) => self.id === o.id && o.zone !== 'battlefield',
      apply: (c) => {
        if (!c.types.includes('Creature')) c.types.push('Creature');
        if (!c.subtypes.includes('Insect')) c.subtypes.push('Insect');
        c.power = 1; c.toughness = 1;
      },
    }],
    activated: [
      loyalty(1, 'Create a 1/1 black and green Insect creature token, then mill a card. If an Insect card was milled this way, put a loyalty counter on Grist and repeat this process.', (c) => {
        for (let guard = 0; guard < 100; guard++) {
          makeTokens(c.s, 'token-insect', c.controller);
          const [milled] = mill(c.s, c.controller, 1);
          if (milled === undefined || !chars(c.s, obj(c.s, milled)).subtypes.includes('Insect')) return;
          if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, 'loyalty', 1);
        }
      }),
      loyalty(-2, 'You may sacrifice a creature. When you do, destroy target creature or planeswalker.', (c) => {
        const mine = creaturesOf(c.s, c.controller);
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may sacrifice a creature (then destroy target creature or planeswalker)', options: mine, min: 0, max: Math.min(1, mine.length) });
        if (pick === undefined) return;
        sacrifice(c.s, pick);
        queueAbility(c, 'gristDestroy');
      }),
      loyalty(-5, 'Each opponent loses life equal to the number of creature cards in your graveyard.', (c) => {
        const n = c.s.players[c.controller].graveyard.filter((id) => chars(c.s, obj(c.s, id)).types.includes('Creature')).length;
        loseLife(c.s, opponent(c.controller), n);
      }),
    ],
  }),
  card('clb-285', { // Minsc & Boo, Timeless Heroes
    triggers: [{
      text: 'When Minsc & Boo enters and at the beginning of your upkeep, you may create Boo, a legendary 1/1 red Hamster creature token with trample and haste.',
      optional: 'Create Boo, a legendary 1/1 red Hamster with trample and haste?',
      on: (s, e, self) => (e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId === self.id) || (e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller),
      resolve: (c) => void makeTokens(c.s, 'token-boo', c.controller),
    }],
    activated: [
      loyalty(1, 'Put three +1/+1 counters on up to one target creature with trample or haste.', (c) => counterOn(c.s, firstObj(c), 3), {
        targets: [TT.upTo(T.where('Up to one target creature with trample or haste', (s, o) => isCreatureObj(s, o) && (chars(s, o).keywords.has('trample') || chars(s, o).keywords.has('haste'))))],
      }),
      loyalty(-2, "Sacrifice a creature. When you do, Minsc & Boo deals X damage to any target, where X is that creature's power. If the sacrificed creature was a Hamster, draw X cards.", (c) => {
        const mine = creaturesOf(c.s, c.controller);
        if (!mine.length) return;
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Sacrifice a creature', options: mine, min: 1, max: 1 });
        const ch = chars(c.s, obj(c.s, pick));
        const x = Math.max(0, ch.power), hamster = ch.subtypes.includes('Hamster');
        sacrifice(c.s, pick);
        queueAbility(c, 'minscFling', { x, ...(hamster ? { hamster: 1 } : {}) });
      }),
    ],
  }),
  card('eoe-2', { // Tezzeret, Cruel Captain
    partial: EMBLEM_NOTE('three +1/+1 counters on an artifact at the beginning of your combat'),
    triggers: [{
      text: 'Whenever an artifact you control enters, put a loyalty counter on Tezzeret.',
      on: anotherEnters((s, o) => isArtifactObj(s, o)),
      resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, 'loyalty', 1); },
    }],
    activated: [
      loyalty(0, "Untap target artifact or creature. If it's an artifact creature, put a +1/+1 counter on it.", (c) => {
        const id = firstObj(c);
        if (id === undefined) return;
        untap(c.s, id);
        if (isType(c.s, obj(c.s, id), 'Artifact') && isCreatureObj(c.s, obj(c.s, id))) counterOn(c.s, id);
      }, { targets: [artifactOrCreature('Target artifact or creature')] }),
      loyalty(-3, 'Search your library for an artifact card with mana value 1 or less, reveal it, put it into your hand, then shuffle.', (c) => {
        fetchCard(c, 'Search for an artifact card with mana value 1 or less', (o) => hasType(o, 'Artifact') && mvOf(o.def) <= 1, 'hand');
      }),
      loyalty(-7, 'You get an emblem with "At the beginning of combat on your turn, put three +1/+1 counters on target artifact you control. If it\'s not a creature, it becomes a 0/0 Robot artifact creature."',
        (c) => emblem(c, "At the beginning of combat on your turn, put three +1/+1 counters on target artifact you control. If it's not a creature, it becomes a 0/0 Robot artifact creature.")),
    ],
  }),
];

register(...PLANESWALKER_TOKENS, ...PLANESWALKERS);
