// Vintage cube monarch cards. The monarch draws at the beginning of their end step; combat damage to the
// monarch steals it (engine: becomeMonarch in effects.ts).
import type { CardDef, Ctx } from '../../engine/def';
import { addCounters, becomeMonarch, creaturesOf, dealDamage, firstObj, grant, makeTokens, T } from '../../engine/effects';
import { register } from '../../engine/registry';
import { exists, moveObject, obj, opponent, snapshot } from '../../engine/state';
import type { PlayerId } from '../../engine/types';
import { attacks, etb, isCreatureObj, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

const monarchEtb = (name: string) => etb(`When ${name} enters, you become the monarch.`, (c) => becomeMonarch(c.s, c.controller));

export const MONARCH_TOKENS: CardDef[] = [
  { key: 'token-human-knight', name: 'Human Knight', token: true, colors: ['R'], types: ['Creature'], subtypes: ['Human', 'Knight'], power: 2, toughness: 2, keywords: ['trample', 'haste'] },
];

export const MONARCH: CardDef[] = [
  vintageCard('cmr-175', { // Emberwilde Captain
    triggers: [
      monarchEtb('this creature'),
      {
        text: "Whenever an opponent attacks you while you're the monarch, this creature deals damage to that player equal to the number of cards in their hand.",
        oncePerTurn: true,
        on: (s, e, self) => e.kind === 'attacks' && e.controller !== self.controller && e.at === undefined && s.monarch === self.controller,
        resolve: (c) => { const p = opponent(c.controller); dealDamage(c.s, srcSnap(c), { kind: 'player', id: p }, c.s.players[p].hand.length); },
      },
    ],
  }),
  vintageCard('cn2-18', { // Palace Jailer
    partial: 'If Palace Jailer has left the battlefield when an opponent becomes the monarch, return the exiled creature by hand.',
    triggers: [
      monarchEtb('this creature'),
      etb('When this creature enters, exile target creature an opponent controls until an opponent becomes the monarch.', (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        const owner = obj(c.s, id).owner;
        const n = moveObject(c.s, id, 'exile');
        const src = c.s.objects[c.sourceId];
        if (n !== null && src?.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), jailed: `${src.memory?.jailed ?? ''}${n}:${owner},` };
      }, { targets: [T.creatureOpponentControls()] }),
      {
        text: 'When an opponent becomes the monarch, the exiled creature returns.',
        on: (_s, e, self) => e.kind === 'monarch' && e.player !== self.controller && !!self.memory?.jailed,
        resolve: (c) => {
          const src = c.s.objects[c.sourceId];
          for (const part of String(src?.memory?.jailed ?? '').split(',').filter(Boolean)) {
            const [id, owner] = part.split(':').map(Number);
            if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'battlefield', { controller: owner as PlayerId });
          }
          if (src?.memory) delete src.memory.jailed;
        },
      },
    ],
  }),
  vintageCard('ltc-139', { // Forth Eorlingas!
    spell: { resolve: (c) => {
      makeTokens(c.s, 'token-human-knight', c.controller, Number(c.item?.extra?.x ?? 0));
      c.s.turnFlags[`monarchOnCombatDamage:${c.controller}`] = true;
    } },
  }),
  vintageCard('ltc-5', { // Aragorn, King of Gondor
    triggers: [
      monarchEtb('Aragorn'),
      attacks("Whenever Aragorn attacks, up to one target creature can't block this turn. If you're the monarch, creatures can't block this turn.", (c) => {
        const ids = c.s.monarch === c.controller ? c.s.battlefield.filter((id) => isCreatureObj(c.s, c.s.objects[id])) : (c.targets[0] ?? []).flatMap((t) => (t.kind === 'object' ? [t.id] : []));
        for (const id of ids) { const o = c.s.objects[id]; o.memory = { ...(o.memory ?? {}), cantBlockTurn: c.s.turn }; }
      }, { targets: [TT.upTo(T.creature('Up to one target creature'))] }),
    ],
  }),
  vintageCard('msc-410', { // Okoye, Mighty and Adored
    triggers: [
      monarchEtb('Okoye'),
      {
        text: 'At the beginning of combat on your turn, put a +1/+1 counter on target creature. Whenever that creature attacks the monarch this turn, it gains double strike and trample until end of turn.',
        on: (_s, e, self) => e.kind === 'step' && e.step === 'beginCombat' && e.active === self.controller,
        targets: [T.creature()],
        resolve: (c: Ctx) => {
          const id = firstObj(c);
          if (id === undefined || !exists(c.s, id, 'battlefield')) return;
          addCounters(c.s, id, '+1/+1', 1);
          // A delayed trigger for this turn (a 'watch' on trigger 2), so it works even if Okoye leaves.
          const src = 'tapped' in c.source ? snapshot(c.s, c.source) : c.source;
          c.s.effects.push({ id: c.s.nextId++, kind: 'watch', source: { ...src, memory: { ...(src.memory ?? {}), okoyeTarget: id } }, def: src.def, ability: 2, until: 'eot', timestamp: c.s.timestamp++ });
        },
      },
      { text: 'Whenever that creature attacks the monarch this turn, it gains double strike and trample until end of turn.', delayedOnly: true,
        on: (s, e, self) => e.kind === 'attacks' && e.attacker === Number(self.memory?.okoyeTarget) && e.at === undefined && s.monarch === opponent(e.controller),
        resolve: (c: Ctx) => { const e = c.event; if (e?.kind === 'attacks' && exists(c.s, e.attacker, 'battlefield')) grant(c.s, [e.attacker], ['double strike', 'trample']); } },
    ],
  }),
  vintageCard('woc-25', { // Court of Garenbrig
    triggers: [
      monarchEtb('this enchantment'),
      {
        text: "At the beginning of your upkeep, distribute two +1/+1 counters among up to two target creatures. Then if you're the monarch, double the number of +1/+1 counters on each creature you control.",
        on: (_s, e, self) => e.kind === 'step' && e.step === 'upkeep' && e.active === self.controller,
        targets: [{ ...T.creature('Up to two target creatures (two +1/+1 counters between them)'), min: 0, max: 2 }],
        resolve: (c: Ctx) => {
          const ids = (c.targets[0] ?? []).flatMap((t) => (t.kind === 'object' ? [t.id] : []));
          if (ids.length === 1) addCounters(c.s, ids[0], '+1/+1', 2);
          else for (const id of ids) addCounters(c.s, id, '+1/+1', 1);
          if (c.s.monarch === c.controller) for (const id of creaturesOf(c.s, c.controller)) { const n = c.s.objects[id].counters['+1/+1'] ?? 0; if (n) addCounters(c.s, id, '+1/+1', n); }
        },
      },
    ],
  }),
];

register(...MONARCH_TOKENS, ...MONARCH);
