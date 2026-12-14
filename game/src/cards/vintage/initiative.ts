// The initiative (CR 725) and the Undercity dungeon (CR 309), with the vintage cube's initiative cards.
//
// Taking the initiative ventures into the Undercity; the player with it ventures again at their upkeep, and
// combat damage to them hands it to the attacker's controller (engine: takeInitiative in effects.ts).
//
// Simplification: venturing and the new room's ability resolve as one trigger, and the room's "target"
// choices are made as that trigger resolves (so they aren't checked for hexproof or ward).
import type { CardDef, Ctx } from '../../engine/def';
import { addCounters, completedDungeon, creaturesOf, draw, firstObj, loseLife, makeTokens, mayPlayFromExile, scry, searchLibrary, takeInitiative, T } from '../../engine/effects';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { shuffle } from '../../engine/rng';
import { chars, exists, log, moveObject, nameOf, opponent } from '../../engine/state';
import type { ObjId } from '../../engine/types';
import { etb, hasType, isCreatureObj } from '../lib';
import { protectFrom } from '../../engine/protection';
import { vintageCard } from './index';
import { explore } from './spells';

interface Room { name: string; text: string; exits: number[]; run: (c: Ctx) => void }

const pickCreature = (c: Ctx, prompt: string, options: ObjId[]): ObjId | undefined =>
  options.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt, options, min: 1, max: 1 })[0] : undefined;

/** The Undercity, room by room (index = room id). */
export const UNDERCITY: Room[] = [
  { name: 'Secret Entrance', exits: [1, 2], text: 'Search your library for a basic land card, reveal it, put it into your hand, then shuffle.',
    run: (c) => {
      const id = searchLibrary(c, c.controller, 'Secret Entrance: search for a basic land card', (o) => hasType(o, 'Land') && !!getDef(o.def).supertypes?.includes('Basic'));
      if (id !== undefined) moveObject(c.s, id, 'hand');
    } },
  { name: 'Forge', exits: [3, 4], text: 'Put two +1/+1 counters on target creature.',
    run: (c) => {
      const all = c.s.battlefield.filter((id) => isCreatureObj(c.s, c.s.objects[id]));
      const mine = all.filter((id) => c.s.objects[id].controller === c.controller);
      const id = pickCreature(c, 'Forge: put two +1/+1 counters on target creature', mine.length ? [...mine, ...all.filter((x) => !mine.includes(x))] : all);
      if (id !== undefined) addCounters(c.s, id, '+1/+1', 2);
    } },
  { name: 'Lost Well', exits: [4, 5], text: 'Scry 2.', run: (c) => scry(c, 2) },
  { name: 'Trap!', exits: [6], text: 'Target player loses 5 life.', run: (c) => loseLife(c.s, opponent(c.controller), 5) },
  { name: 'Arena', exits: [6, 7], text: 'Goad target creature.',
    run: (c) => {
      const id = pickCreature(c, 'Arena: goad target creature', creaturesOf(c.s, opponent(c.controller)));
      if (id === undefined) return;
      const o = c.s.objects[id];
      o.memory = { ...(o.memory ?? {}), goadUntil: c.s.turn + (c.s.active === c.controller ? 2 : 1) }; // until your next turn
      log(c.s, `${nameOf(c.s, id)} is goaded`);
    } },
  { name: 'Stash', exits: [7], text: 'Create a Treasure token.', run: (c) => void makeTokens(c.s, 'token-treasure', c.controller) },
  { name: 'Archives', exits: [8], text: 'Draw a card.', run: (c) => draw(c.s, c.controller, 1) },
  { name: 'Catacombs', exits: [8], text: 'Create a 4/1 black Skeleton creature token with menace.', run: (c) => void makeTokens(c.s, 'token-skeleton-menace', c.controller) },
  { name: 'Throne of the Dead Three', exits: [], text: 'Reveal the top ten cards of your library. Put a creature card from among them onto the battlefield with three +1/+1 counters on it. It gains hexproof until your next turn. Then shuffle.',
    run: (c) => {
      const lib = c.s.players[c.controller].library;
      const top = lib.slice(0, 10);
      const creatures = top.filter((id) => hasType(c.s.objects[id], 'Creature'));
      const [pick] = creatures.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Throne of the Dead Three: put a creature card onto the battlefield', options: creatures, min: 1, max: 1, reveal: top }) : [];
      if (pick !== undefined) {
        const n = moveObject(c.s, pick, 'battlefield');
        if (n !== null) {
          addCounters(c.s, n, '+1/+1', 3);
          c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [n], keywords: ['hexproof'], until: `next:${c.controller}`, timestamp: c.s.timestamp++ });
        }
      }
      shuffle(c.s, c.s.players[c.controller].library);
    } },
];

registerSpecial('ventureUndercity', {
  text: () => 'Venture into the Undercity',
  resolve: (c) => {
    const p = c.controller;
    const at = c.s.undercity?.[p];
    const exits = at === undefined ? [0] : UNDERCITY[at].exits;
    let next = exits[0];
    if (exits.length > 1) {
      const options = exits.map((i) => `${UNDERCITY[i].name}: ${UNDERCITY[i].text}`);
      const choice = c.ask<number>(p, { kind: 'option', prompt: 'Venture into the Undercity: choose the next room', options });
      next = exits[choice] ?? exits[0];
    }
    c.s.undercity = { ...(c.s.undercity ?? {}), [p]: next };
    log(c.s, `${c.s.players[p].name} ventures into ${UNDERCITY[next].name}`);
    UNDERCITY[next].run(c);
    if (!UNDERCITY[next].exits.length) {
      const u = { ...(c.s.undercity ?? {}) }; delete u[p]; c.s.undercity = u;
      c.s.dungeonsCompleted = { ...(c.s.dungeonsCompleted ?? {}), [p]: (c.s.dungeonsCompleted?.[p] ?? 0) + 1 };
      log(c.s, `${c.s.players[p].name} completes the Undercity`);
    }
  },
});

export const INITIATIVE_TOKENS: CardDef[] = [
  { key: 'dungeon-undercity', name: 'Undercity', token: true, types: [], text: UNDERCITY.map((r) => `${r.name} — ${r.text}`).join('\n') } as unknown as CardDef,
  { key: 'token-skeleton-menace', name: 'Skeleton', token: true, colors: ['B'], types: ['Creature'], subtypes: ['Skeleton'], power: 4, toughness: 1, keywords: ['menace'] },
  { key: 'token-faerie-dragon', name: 'Faerie Dragon', token: true, colors: ['U'], types: ['Creature'], subtypes: ['Faerie', 'Dragon'], power: 1, toughness: 1, keywords: ['flying'] },
];

const initiativeEtb = etb('When this creature enters, you take the initiative.', (c) => takeInitiative(c.s, c.controller));

export const INITIATIVE: CardDef[] = [
  vintageCard('clb-167', { // Caves of Chaos Adventurer
    triggers: [initiativeEtb, {
      text: "Whenever this creature attacks, exile the top card of your library. If you've completed a dungeon, you may play that card this turn without paying its mana cost. Otherwise, you may play that card this turn.",
      on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id,
      resolve: (c) => {
        const top = c.s.players[c.controller].library[0];
        if (top === undefined) return;
        const n = moveObject(c.s, top, 'exile');
        if (n === null) return;
        mayPlayFromExile(c.s, n, c.controller, c.s.turn);
        if (completedDungeon(c.s, c.controller)) { const m = c.s.mayPlay[c.s.mayPlay.length - 1]; if (m?.id === n) m.free = true; }
      },
    }],
  }),
  vintageCard('clb-260', { // Undermountain Adventurer
    triggers: [initiativeEtb],
    activated: [{ text: "{T}: Add {G}{G}. If you've completed a dungeon, add six {G} instead.", cost: { tap: true }, mana: { produce: ['G'], amount: (s, self) => (completedDungeon(s, self.controller) ? 6 : 2) } }],
  }),
  vintageCard('clb-49', { // White Plume Adventurer
    triggers: [initiativeEtb, {
      text: "At the beginning of each opponent's upkeep, untap a creature you control. If you've completed a dungeon, untap all creatures you control instead.",
      on: (_s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active !== self.controller,
      resolve: (c) => {
        const tapped = creaturesOf(c.s, c.controller).filter((id) => c.s.objects[id].tapped);
        const ids = completedDungeon(c.s, c.controller) ? tapped : [pickCreature(c, 'Untap a creature you control', tapped)].filter((x): x is ObjId => x !== undefined);
        for (const id of ids) c.s.objects[id].tapped = false;
      },
    }],
  }),
  vintageCard('clb-660', { // Seasoned Dungeoneer
    triggers: [initiativeEtb, {
      text: 'Whenever you attack, target attacking Cleric, Rogue, Warrior, or Wizard gains protection from creatures until end of turn. It explores.',
      on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller,
      targets: [T.where('Target attacking Cleric, Rogue, Warrior, or Wizard', (s, o) => !!s.combat?.attackers.includes(o.id) && chars(s, o).subtypes.some((t) => ['Cleric', 'Rogue', 'Warrior', 'Wizard'].includes(t)))],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        protectFrom(c.s, id, [], [], ['Creature']);
        log(c.s, `${nameOf(c.s, id)} gains protection from creatures until end of turn`);
        explore(c, id);
      },
    }],
  }),
  vintageCard('clb-69', { // Feywild Caretaker
    triggers: [initiativeEtb, {
      text: 'At the beginning of your end step, if you have the initiative, create a 1/1 blue Faerie Dragon creature token with flying.',
      on: (s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller && s.initiative === self.controller,
      resolve: (c) => void makeTokens(c.s, 'token-faerie-dragon', c.controller),
    }],
  }),
];

register(...INITIATIVE_TOKENS, ...INITIATIVE);
