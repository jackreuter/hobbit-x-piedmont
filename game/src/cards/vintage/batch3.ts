// Vintage cube cards, batch 3.
import type { CardDef, Ctx, TriggerDef } from '../../engine/def';
import { addCounters, addMana, atNextEndStep, counterItem, dealDamage, destroy, discard, draw, firstObj, loseLife, makeTokens, mayPlayFromExile, searchLibrary, T, tap, untap } from '../../engine/effects';
import { copySpell, stackItemLabel } from '../../engine/engine';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { shuffle } from '../../engine/rng';
import { chars, exists, log, moveObject, obj, opponent } from '../../engine/state';
import type { GameObject, GameState, ManaType, ObjId, PlayerId } from '../../engine/types';
import { castThisTurn, counterTargetSpell, etb, exileUntilLeaves, hasSubtype, hasType, isCreatureObj, returnHeld, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

const BASIC_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
const FOREVER = 1_000_000;
const selfCombatDamageToPlayer = (text: string, resolve: (c: Ctx) => void): TriggerDef => ({
  text, on: (_s, e, self) => e.kind === 'damage' && e.combat && e.source.id === self.id && e.target.kind === 'player', resolve,
});
const leavesReturnsHeld: TriggerDef = {
  text: 'When this leaves the battlefield, return the exiled card to the battlefield under its owner’s control.', lookBack: true,
  on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id === self.id && !!self.memory?.held,
  resolve: (c) => returnHeld(c),
};
/** Elite Spellbinder / Zero: look at an opponent's hand, exile a nonland card; its owner may still play it. */
const spellbind = (text: string): TriggerDef => etb(text, (c) => {
  const t = c.targets[0]?.[0];
  const p = t?.kind === 'player' ? t.id : opponent(c.controller);
  const hand = c.s.players[p].hand;
  const options = hand.filter((id) => !hasType(c.s.objects[id], 'Land'));
  const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may exile a nonland card', options, min: 0, max: Math.min(1, options.length), reveal: [...hand] });
  if (pick === undefined) return;
  const n = moveObject(c.s, pick, 'exile');
  if (n !== null) c.s.mayPlay.push({ id: n, player: p, untilTurn: FOREVER, extraCost: 2 }); // "A spell cast this way costs {2} more to cast."
}, { targets: [T.opponent()] });
/** "Whenever you or a permanent you control becomes the target of a spell or ability an opponent controls" (permanents only). */
const targetedByOpponent = (s: Parameters<TriggerDef['on']>[0], e: Parameters<TriggerDef['on']>[1], self: { controller: PlayerId }, pred: (id: ObjId) => boolean) =>
  e.kind === 'targeted' && e.controller !== self.controller && e.targets.some((id) => s.objects[id]?.controller === self.controller && pred(id));

registerSpecial('memoryJarReturn', {
  text: () => 'Each player discards their hand and returns the cards exiled with Memory Jar to their hand',
  resolve: (c, d) => {
    for (const p of [0, 1] as PlayerId[]) for (const id of [...c.s.players[p].hand]) discard(c.s, id);
    for (const id of String(d.ids ?? '').split(',').filter(Boolean).map(Number)) if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'hand');
  },
});

export const BATCH3: CardDef[] = [
  vintageCard('atq-43', { // Candelabra of Tawnos
    activated: [{ text: '{X}, {T}: Untap X target lands.', cost: { tap: true },
      targets: [{ ...T.where('Target lands to untap', (s, o) => chars(s, o).types.includes('Land')), min: 0, max: 30 }],
      costFor: (_s, targets) => `{${targets[0]?.length ?? 0}}`,
      resolve: (c) => { for (const t of c.targets[0] ?? []) if (t.kind === 'object' && exists(c.s, t.id, 'battlefield')) untap(c.s, t.id); } }],
  }),
  vintageCard('ice-210', { // Orcish Lumberjack
    // "Any combination of {R} and/or {G}": one ability per combination.
    activated: (['RRR', 'RRG', 'RGG', 'GGG'] as const).map((combo) => ({
      text: `{T}, Sacrifice a Forest: Add three mana in any combination of {R} and/or {G}. (${combo.split('').map((k) => `{${k}}`).join('')})`,
      cost: { tap: true, sacrifice: { count: 1, prompt: 'Sacrifice a Forest', filter: (s: GameState, o: GameObject) => hasSubtype(o, 'Forest') && s.objects[o.id]?.zone === 'battlefield' } },
      mana: { produce: [...new Set(combo.split(''))] as ManaType[], fixed: { R: combo.split('R').length - 1, G: combo.split('G').length - 1 } },
    })),
  }),
  vintageCard('tsr-398', { // Manifold Key
    activated: [
      { text: '{1}, {T}: Untap another target artifact.', cost: { mana: '{1}', tap: true }, targets: [T.where('Another target artifact', (s, o) => chars(s, o).types.includes('Artifact'))],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined && id !== c.sourceId && exists(c.s, id, 'battlefield')) untap(c.s, id); } },
      { text: "{3}, {T}: Target creature can't be blocked this turn.", cost: { mana: '{3}', tap: true }, targets: [T.creature()],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) { const o = obj(c.s, id); o.memory = { ...(o.memory ?? {}), cantBeBlockedTurn: c.s.turn }; } } },
    ],
  }),
  vintageCard('tmt-158', { // Mikey & Leo, Chaos & Order
    triggers: [{ text: 'Whenever you put a counter on a creature you control, draw a card. This ability triggers only once each turn.', oncePerTurn: true,
      on: (s, e, self) => e.kind === 'counters' && e.amount > 0 && !!s.objects[e.obj] && s.objects[e.obj].controller === self.controller && isCreatureObj(s, s.objects[e.obj]),
      resolve: (c) => draw(c.s, c.controller, 1) }],
  }),
  vintageCard('sos-359', { // Vicious Rivalry
    castingCost: (c) => {
      const max = c.s.players[c.controller].life;
      const x = c.ask<number>(c.controller, { kind: 'option', prompt: 'Vicious Rivalry: pay X life', options: Array.from({ length: Math.min(max, 20) + 1 }, (_, i) => String(i)) });
      loseLife(c.s, c.controller, x);
      log(c.s, `${c.s.players[c.controller].name} pays ${x} life`);
      return { x };
    },
    spell: { resolve: (c) => {
      const x = Number(c.item?.extra?.x ?? 0);
      for (const id of [...c.s.battlefield]) {
        const ch = chars(c.s, c.s.objects[id]);
        if ((ch.types.includes('Artifact') || ch.types.includes('Creature')) && ch.manaValue <= x) destroy(c.s, id);
      }
    } },
  }),
  vintageCard('akh-134', { // Glorybringer
    exertOnAttack: true,
    triggers: [{ text: 'When you exert this creature, it deals 4 damage to target non-Dragon creature an opponent controls.',
      on: (_s, e, self) => e.kind === 'exert' && e.source.id === self.id,
      targets: [T.where('Target non-Dragon creature an opponent controls', (s, o, p) => o.controller !== p && isCreatureObj(s, o) && !hasSubtype(o, 'Dragon'))],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) dealDamage(c.s, srcSnap(c), { kind: 'object', id }, 4); } }],
  }),
  vintageCard('onc-10', { // Staff of the Storyteller
    triggers: [
      etb('When this artifact enters, create a 1/1 white Spirit creature token with flying.', (c) => void makeTokens(c.s, 'token-spirit', c.controller)),
      { text: 'Whenever you create one or more creature tokens, put a story counter on this artifact.', oneOrMore: true,
        on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.from === null && e.obj.controller === self.controller && !!e.obj.token && getDef(e.obj.def).types.includes('Creature') && exists(s, self.id, 'battlefield'),
        resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, 'story', 1); } },
    ],
    activated: [{ text: '{W}, {T}, Remove a story counter from this artifact: Draw a card.', cost: { mana: '{W}', tap: true, removeCounter: { counter: 'story', count: 1 } }, resolve: (c) => draw(c.s, c.controller, 1) }],
  }),
  vintageCard('stx-17', { // Elite Spellbinder
    triggers: [spellbind("When this creature enters, look at target opponent's hand. You may exile a nonland card from it. For as long as that card remains exiled, its owner may play it. A spell cast this way costs {2} more to cast.")],
  }),
  vintageCard('trk-258', { // Zero, Incorporeal Sensate
    triggers: [spellbind("When Zero enters, look at target opponent's hand. You may exile a nonland card from it. For as long as that card remains exiled, its owner may play it. A spell cast this way costs {2} more to cast.")],
  }),
  vintageCard('lcc-86', { // Broadside Bombardiers
    activated: [{ text: "Boast — Sacrifice another creature or artifact: This creature deals damage equal to 2 plus the sacrificed permanent's mana value to any target. (Activate only if this creature attacked this turn and only once each turn.)",
      cost: { sacrifice: { count: 1, another: true, prompt: 'Sacrifice another creature or artifact', filter: (s, o) => chars(s, o).types.some((t) => t === 'Creature' || t === 'Artifact') } },
      oncePerTurn: true, targets: [TT.any()],
      condition: (s, self) => s.turnLog.some((e) => e.kind === 'attacks' && e.attacker === self.id),
      resolve: (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 2 + Number(c.item?.extra?.sacrificedManaValue ?? 0)); } }],
  }),
  vintageCard('j25-50', { // Ivora, Insatiable Heir
    triggers: [
      etb('When Ivora enters, create a Blood token.', (c) => void makeTokens(c.s, 'token-blood', c.controller)),
      selfCombatDamageToPlayer('Whenever Ivora deals combat damage to a player, create a Blood token.', (c) => void makeTokens(c.s, 'token-blood', c.controller)),
      { text: 'Whenever you discard a card, put a +1/+1 counter on Ivora.', on: (_s, e, self) => e.kind === 'discard' && e.player === self.controller,
        resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', 1); } },
    ],
  }),
  vintageCard('khm-142', { // Magda, Brazen Outlaw
    statics: [{ text: 'Other Dwarves you control get +1/+0.', layer: '7c', affects: (_s, self, o) => o.id !== self.id && o.controller === self.controller && hasSubtype(o, 'Dwarf'), apply: (c) => { c.power += 1; } }],
    triggers: [{ text: 'Whenever a Dwarf you control becomes tapped, create a Treasure token.',
      on: (s, e, self) => e.kind === 'tapped' && !!s.objects[e.id] && s.objects[e.id].controller === self.controller && hasSubtype(s.objects[e.id], 'Dwarf') && isCreatureObj(s, s.objects[e.id]),
      resolve: (c) => void makeTokens(c.s, 'token-treasure', c.controller) }],
    activated: [{ text: 'Sacrifice five Treasures: Search your library for an artifact or Dragon card, put that card onto the battlefield, then shuffle.',
      cost: { sacrifice: { count: 5, prompt: 'Sacrifice five Treasures', filter: (_s, o) => hasSubtype(o, 'Treasure') } },
      resolve: (c) => {
        const id = searchLibrary(c, c.controller, 'Search for an artifact or Dragon card', (o) => hasType(o, 'Artifact') || hasSubtype(o, 'Dragon'));
        if (id !== undefined) moveObject(c.s, id, 'battlefield', { controller: c.controller });
      } }],
  }),
  vintageCard('ulg-129', { // Memory Jar
    activated: [{ text: '{T}, Sacrifice this artifact: Each player exiles all cards from their hand face down and draws seven cards. At the beginning of the next end step, each player discards their hand and returns to their hand each card they exiled this way.',
      cost: { tap: true, sacrificeSelf: true },
      resolve: (c) => {
        const held: ObjId[] = [];
        for (const p of [c.controller, opponent(c.controller)]) {
          for (const id of [...c.s.players[p].hand]) { const n = moveObject(c.s, id, 'exile'); if (n !== null) held.push(n); }
          draw(c.s, p, 7);
        }
        atNextEndStep(c, { name: 'memoryJarReturn', data: { ids: held.join(',') } });
      } }],
  }),
  vintageCard('lci-63', { // Malcolm, Alluring Scoundrel
    triggers: [selfCombatDamageToPlayer('Whenever Malcolm deals combat damage to a player, put a chorus counter on it. Draw a card, then discard a card. If there are four or more chorus counters on Malcolm, you may cast the discarded card without paying its mana cost.', (c) => {
      if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, 'chorus', 1);
      draw(c.s, c.controller, 1);
      const hand = c.s.players[c.controller].hand;
      if (!hand.length) return;
      const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: 1, max: 1 });
      if (d === undefined) return;
      discard(c.s, d);
      const chorus = c.s.objects[c.sourceId]?.counters.chorus ?? 0;
      const gy = c.s.players[c.controller].graveyard;
      const card = gy[gy.length - 1];
      if (chorus >= 4 && card !== undefined && !hasType(c.s.objects[card], 'Land')) c.s.mayPlay.push({ id: card, player: c.controller, untilTurn: c.s.turn, free: true });
    })],
  }),
  vintageCard('ice-121', { // Demonic Consultation
    spell: { resolve: (c) => {
      const lib = c.s.players[c.controller].library;
      const names = [...new Set(lib.map((id) => getDef(c.s.objects[id].def).name))].sort();
      const options = [...names, 'Something not in my library'];
      const pick = c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a card name', options });
      const name = options[pick] ?? options[options.length - 1];
      for (const id of lib.slice(0, 6)) moveObject(c.s, id, 'exile');
      while (lib.length) {
        const id = lib[0];
        if (getDef(c.s.objects[id].def).name === name) { moveObject(c.s, id, 'hand'); return; }
        moveObject(c.s, id, 'exile');
      }
    } },
  }),
  vintageCard('dmu-24', { // Leyline Binding
    costReduction: (s, p) => new Set(s.battlefield.filter((id) => s.objects[id].controller === p && hasType(s.objects[id], 'Land'))
      .flatMap((id) => chars(s, s.objects[id]).subtypes.filter((t) => BASIC_TYPES.includes(t)))).size,
    triggers: [
      etb('When this enchantment enters, exile target nonland permanent an opponent controls until this enchantment leaves the battlefield.', (c) => exileUntilLeaves(c, firstObj(c)),
        { targets: [T.where('Target nonland permanent an opponent controls', (s, o, p) => o.controller !== p && !chars(s, o).types.includes('Land'))] }),
      leavesReturnsHeld,
    ],
  }),
  vintageCard('tdm-22', { // Sage of the Skies
    triggers: [{ text: "When you cast this spell, if you've cast another spell this turn, copy this spell.", onCast: true, on: () => false,
      resolve: (c) => {
        const e = c.event;
        if (e?.kind !== 'cast' || castThisTurn(c.s, c.controller).length < 2) return;
        copySpell(c, e.stackId, c.controller);
      } }],
  }),
  vintageCard('cn2-77', { // Leovold, Emissary of Trest
    limitsOpponentDraws: true,
    triggers: [{ text: 'Whenever you or a permanent you control becomes the target of a spell or ability an opponent controls, you may draw a card.', optional: 'Draw a card?',
      on: (s, e, self) => targetedByOpponent(s, e, self, () => true) || (e.kind === 'targeted' && e.controller !== self.controller && !!e.players?.includes(self.controller)),
      resolve: (c) => draw(c.s, c.controller, 1) }],
  }),
  vintageCard('tdm-161', { // Surrak, Elusive Hunter
    triggers: [{ text: 'Whenever a creature you control or a creature spell you control becomes the target of a spell or ability an opponent controls, draw a card.',
      on: (s, e, self) => targetedByOpponent(s, e, self, (id) => getDef(s.objects[id].def).types.includes('Creature')), resolve: (c) => draw(c.s, c.controller, 1) }],
  }),
  vintageCard('clb-63', { // Displacer Kitten
    triggers: [{ text: "Avoidance — Whenever you cast a noncreature spell, exile up to one target nonland permanent you control, then return that card to the battlefield under its owner's control.",
      on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && !e.types.includes('Creature'),
      targets: [{ ...T.where('Up to one target nonland permanent you control', (s, o, p) => o.controller === p && !chars(s, o).types.includes('Land')), min: 0, max: 1 }],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        const owner = obj(c.s, id).owner;
        const n = moveObject(c.s, id, 'exile');
        if (n !== null) moveObject(c.s, n, 'battlefield', { controller: owner });
      } }],
  }),
  vintageCard('msh-84', { // The Wondrous Wasp
    removesAbilities: (_s, self, o) => self.memory?.stung === o.id,
    triggers: [etb('Wasp’s Sting — When The Wondrous Wasp enters, tap up to one target creature. It loses all abilities for as long as The Wondrous Wasp remains on the battlefield.', (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      tap(c.s, id);
      const src = c.s.objects[c.sourceId];
      if (src?.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), stung: id };
    }, { targets: [{ ...T.creature(), min: 0, max: 1 }] })],
  }),
  vintageCard('usg-171', { // Yawgmoth's Will
    partial: 'Only the cards in your graveyard as it resolves become playable, and only cards cast or played that way are exiled.',
    spell: { resolve: (c) => {
      for (const id of c.s.players[c.controller].graveyard) if (id !== c.item?.obj) c.s.mayPlay.push({ id, player: c.controller, untilTurn: c.s.turn, exileAfter: true });
      log(c.s, `${c.s.players[c.controller].name} may play cards from their graveyard this turn`);
    } },
  }),
  vintageCard('dmu-199', { // Ertai Resurrected
    partial: 'To counter an ability, choose no target for the first mode and pick the ability as it resolves (abilities can\'t be targeted here).',
    triggers: [etb('When Ertai Resurrected enters, choose up to one — counter target spell (its controller draws a card); or destroy another target creature or planeswalker (its controller draws a card).', () => {}, {
      modes: [
        { text: 'Counter target spell, activated ability, or triggered ability. Its controller draws a card.', targets: [{ ...TT.spell(), min: 0 }], resolve: (c) => {
          const id = firstObj(c);
          if (id !== undefined) {
            const p = c.s.objects[id]?.controller;
            if (counterTargetSpell(c) && p !== undefined) draw(c.s, p, 1);
            return;
          }
          // No spell targeted: an ability on the stack, chosen now.
          const items = c.s.stack.filter((it) => it.kind === 'ability').reverse();
          if (!items.length) return;
          const k = c.ask<number>(c.controller, { kind: 'option', prompt: 'Ertai: counter which ability?', options: ['None', ...items.map((it) => stackItemLabel(c.s, it))] });
          const it = k > 0 ? items[k - 1] : undefined;
          if (it && counterItem(c.s, it.id)) draw(c.s, it.controller, 1);
        } },
        { text: 'Destroy another target creature or planeswalker. Its controller draws a card.',
          targets: [T.where('Another target creature or planeswalker', (s, o) => chars(s, o).types.some((t) => t === 'Creature' || t === 'Planeswalker'))],
          resolve: (c) => {
            const id = firstObj(c);
            if (id === undefined || id === c.sourceId || !exists(c.s, id, 'battlefield')) return;
            const p = obj(c.s, id).controller;
            destroy(c.s, id);
            draw(c.s, p, 1);
          } },
        { text: 'Choose no mode.', resolve: () => {} }, // "choose up to one"
      ],
    })],
  }),
];

register(...BATCH3);
void shuffle; void addMana; void mayPlayFromExile;
