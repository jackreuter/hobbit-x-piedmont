// Vintage cube cards built on storm, cascade, escape, dash and ninjutsu (engine: castKeywordTriggers,
// graveyardCost and the dash resolution step in engine.ts; ninjutsu is a hand ability defined here).
import { manaValue } from '../../engine/mana';
import type { ActivatedDef, CardDef, Ctx, StaticDef, TriggerDef } from '../../engine/def';
import { addCounters, dealDamage, draw, firstObj, gainLife, makeTokens, mayPlayFromExile, sacrifice } from '../../engine/effects';
import { getDef, register } from '../../engine/registry';
import { exists, log, moveObject, nameOf, on as onEv } from '../../engine/state';
import type { GameEvent, GameObject, GameState, ObjId, PlayerId } from '../../engine/types';
import { etb, hasType, mill, srcSnap, TT } from '../lib';
import { T } from '../../engine/effects';
import { vintageCard } from './index';

const unblockedAttackers = (s: GameState, p: PlayerId): ObjId[] =>
  !s.combat || !['declareBlockers', 'firstStrikeDamage', 'combatDamage'].includes(s.step) ? []
    : s.combat.attackers.filter((id) => !s.combat!.blocked.includes(id) && s.objects[id]?.controller === p && exists(s, id, 'battlefield'));

/** Is this permanent bestowed (an Aura attached to a creature) right now? */
export const isBestowed = (o: GameObject | undefined): boolean => !!o?.memory?.bestowed && o.attachedTo !== null && o.attachedTo !== undefined;

/**
 * Bestow {cost}: it may be cast for its bestow cost as an Aura with enchant creature. While attached it's an
 * Aura enchantment, not a creature; when it becomes unattached it's a creature again (the engine handles the
 * resolution and unattaching: altCosts `bestow`). `enchanted` are its "Enchanted creature ..." statics, which
 * apply only while it's bestowed.
 */
export function bestow(cost: string, enchanted: StaticDef[]): Pick<CardDef, 'altCosts' | 'spell' | 'statics'> {
  return {
    altCosts: [{ name: 'bestow', cost, condition: () => true, bestow: true }],
    spell: { targetsFor: (extra) => (extra.alt === 'bestow' ? [T.creature('Enchant creature')] : []) },
    statics: [
      { text: "While it's bestowed, it's an Aura enchantment with enchant creature, not a creature.", layer: 4,
        affects: (_s, self, o) => self.id === o.id && isBestowed(o),
        apply: (c) => { c.types = c.types.filter((t) => t !== 'Creature'); c.subtypes = ['Aura']; } },
      ...enchanted.map((st): StaticDef => ({ ...st, affects: (s, self, o) => isBestowed(self) && self.attachedTo === o.id && st.affects(s, self, o) })),
    ],
  };
}

/**
 * Plot {cost}: a special action from your hand, any time you could cast a sorcery: pay the cost and exile the
 * card. On a later turn its owner may cast it without paying its mana cost, as a sorcery.
 */
export const plot = (cost: string): ActivatedDef => ({
  text: `Plot ${cost} (You may pay ${cost} and exile this card from your hand. Cast it as a sorcery on a later turn without paying its mana cost. Plot only as a sorcery.)`,
  zone: 'hand',
  sorcery: true,
  cost: { mana: cost, exileSelf: true },
  special: (s, p, extra) => {
    const id = extra.exiledAs;
    if (id === undefined || !s.objects[id]) return;
    s.mayPlay.push({ id, player: p, untilTurn: 1e9, fromTurn: s.turn + 1, free: true });
    log(s, `${s.players[p].name} plots ${nameOf(s, id)}`);
  },
});

/**
 * Ninjutsu {cost}: return an unblocked attacker you control to hand, put this card onto the battlefield
 * tapped and attacking. (The attacker is chosen and returned as the ability resolves.)
 */
export const ninjutsu = (cost: string): ActivatedDef => ({
  text: `Ninjutsu ${cost} (${cost}, Return an unblocked attacker you control to hand: Put this card onto the battlefield from your hand tapped and attacking.)`,
  zone: 'hand',
  cost: { mana: cost },
  condition: (s, self) => unblockedAttackers(s, self.owner).length > 0,
  resolve: (c) => {
    const options = unblockedAttackers(c.s, c.controller);
    const self = c.s.objects[c.sourceId];
    if (!options.length || self?.zone !== 'hand') return;
    const [back] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Ninjutsu: return an unblocked attacker you control to its owner’s hand', options, min: 1, max: 1 });
    const at = c.s.combat?.at?.[back];
    moveObject(c.s, back, 'hand');
    const n = moveObject(c.s, c.sourceId, 'battlefield', { controller: c.controller, tapped: true });
    if (n === null || !c.s.combat) return;
    c.s.combat.attackers.push(n);
    if (at !== undefined) c.s.combat.at = { ...(c.s.combat.at ?? {}), [n]: at };
    log(c.s, `${nameOf(c.s, n)} enters tapped and attacking`);
  },
});

/** "When this enters, sacrifice it unless it escaped." */
const unlessEscaped = (name: string): TriggerDef => etb(`When ${name} enters, sacrifice it unless it escaped.`, (c) => {
  const o = c.s.objects[c.sourceId];
  if (o?.zone === 'battlefield' && !o.memory?.escaped) sacrifice(c.s, c.sourceId);
});

/** "Whenever this enters or attacks, ..." */
const entersOrAttacks = (text: string, resolve: (c: Ctx) => void, more: Partial<TriggerDef> = {}): TriggerDef => ({
  text, on: (s: GameState, e: GameEvent, self) => onEv.selfEnters(s, e, self) || onEv.selfAttacks(s, e, self), resolve, ...more,
});

/** "Whenever this creature deals combat damage to a player, ..." (the player is passed on). */
const combatDamageToPlayer = (text: string, resolve: (c: Ctx, player: PlayerId) => void): TriggerDef => ({
  text,
  on: (_s, e, self) => e.kind === 'damage' && e.combat && e.source.id === self.id && e.target.kind === 'player',
  resolve: (c) => { const e = c.event; if (e?.kind === 'damage' && e.target.kind === 'player') resolve(c, e.target.id); },
});

export const KEYWORD_CARDS: CardDef[] = [
  vintageCard('scg-29', { // Brain Freeze
    storm: true,
    spell: { targets: [T.player()], resolve: (c) => { const t = c.targets[0]?.[0]; if (t?.kind === 'player') mill(c.s, t.id, 3); } },
  }),
  vintageCard('plst-thb-229', { // Uro, Titan of Nature's Wrath
    escape: { cost: '{G}{G}{U}{U}', exile: 5 },
    triggers: [
      unlessEscaped('Uro'),
      entersOrAttacks('Whenever Uro enters or attacks, you gain 3 life and draw a card, then you may put a land card from your hand onto the battlefield.', (c) => {
        const me = c.s.players[c.controller];
        gainLife(c.s, c.controller, 3);
        draw(c.s, c.controller, 1);
        const lands = me.hand.filter((id) => hasType(c.s.objects[id], 'Land'));
        const [land] = lands.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Uro: you may put a land card from your hand onto the battlefield', options: lands, min: 0, max: 1 }) : [];
        if (land !== undefined) moveObject(c.s, land, 'battlefield', { controller: c.controller });
      }),
    ],
  }),
  vintageCard('mh3-197', { // Phlage, Titan of Fire's Fury
    escape: { cost: '{R}{R}{W}{W}', exile: 5 },
    triggers: [
      unlessEscaped('Phlage'),
      entersOrAttacks('Whenever Phlage enters or attacks, it deals 3 damage to any target and you gain 3 life.', (c) => {
        const t = c.targets[0]?.[0];
        if (t) dealDamage(c.s, srcSnap(c), t, 3);
        gainLife(c.s, c.controller, 3);
      }, { targets: [TT.any()] }),
    ],
  }),
  vintageCard('mh2-138', { // Ragavan, Nimble Pilferer
    altCosts: [{ name: 'dash', cost: '{1}{R}', condition: () => true, dash: true }],
    triggers: [combatDamageToPlayer('Whenever Ragavan deals combat damage to a player, create a Treasure token and exile the top card of that player’s library. Until end of turn, you may cast that card.', (c, p) => {
      makeTokens(c.s, 'token-treasure', c.controller);
      const top = c.s.players[p].library[0];
      if (top === undefined) return;
      const n = moveObject(c.s, top, 'exile');
      if (n !== null && !hasType(c.s.objects[n], 'Land')) mayPlayFromExile(c.s, n, c.controller, c.s.turn);
    })],
  }),
  vintageCard('m3c-122', { cascade: true, escape: { cost: '{3}{R}{G}', exile: 3 } }), // Bloodbraid Challenger
  vintageCard('moc-30', { // Death-Greeter's Champion
    altCosts: [{ name: 'dash', cost: '{3}{R}', condition: () => true, dash: true }],
    triggers: [etb('Backup 1 (When this creature enters, put a +1/+1 counter on target creature. If that’s another creature, it gains double strike until end of turn.)', (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      addCounters(c.s, id, '+1/+1', 1);
      if (id !== c.sourceId) c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [id], keywords: ['double strike'], until: 'eot', timestamp: c.s.timestamp++ });
    }, { targets: [T.creature()] })],
  }),
  vintageCard('mh1-199', { // Fallen Shinobi
    activated: [ninjutsu('{2}{U}{B}')],
    triggers: [combatDamageToPlayer('Whenever this creature deals combat damage to a player, that player exiles the top two cards of their library. Until end of turn, you may play those cards without paying their mana costs.', (c, p) => {
      for (const id of c.s.players[p].library.slice(0, 2)) {
        const n = moveObject(c.s, id, 'exile');
        if (n === null) continue;
        mayPlayFromExile(c.s, n, c.controller, c.s.turn);
        const m = c.s.mayPlay[c.s.mayPlay.length - 1];
        if (m?.id === n) m.free = true;
      }
    })],
  }),
];

register(...KEYWORD_CARDS);

const PERMANENT_TYPES = ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker', 'Battle'];
const isPermanentDef = (k: string) => getDef(k).types.some((t) => PERMANENT_TYPES.includes(t));

/**
 * Companion: the deckbuilding condition. A deck names its companion with a `companion:<key>` entry; in the game the
 * card waits in its owner's companion zone (the {3} special action is COMPANION_ABILITY in engine/abilities.ts).
 */
export function companion(text: string, ok: (deck: string[]) => boolean): Pick<CardDef, 'companion'> {
  return { companion: { text, ok } };
}
export const COMPANIONS = {
  lurrus: companion('Each permanent card in your starting deck has mana value 2 or less.', (deck) => deck.every((k) => !isPermanentDef(k) || manaValue(getDef(k).cost) <= 2)),
  lutri: companion('Each nonland card in your starting deck has a different name.', (deck) => {
    const names = deck.filter((k) => !getDef(k).types.includes('Land')).map((k) => getDef(k).name);
    return new Set(names).size === names.length;
  }),
  zirda: companion('Each permanent card in your starting deck has an activated ability.', (deck) => deck.every((k) => !isPermanentDef(k) || (getDef(k).activated?.length ?? 0) > 0)),
};
