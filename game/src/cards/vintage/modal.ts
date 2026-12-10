// "Choose two" and "choose three" spells. The engine casts a spell with one mode, so each allowed combination of
// modes becomes a mode of its own ("Draw a card + Return target creature..."), its targets in order.
import type { CardDef, Ctx, ModeDef } from '../../engine/def';
import { dealDamage, destroy, discard, draw, firstObj, T } from '../../engine/effects';
import { register } from '../../engine/registry';
import { chars, exists, moveObject, opponent } from '../../engine/state';
import type { ObjId, PlayerId } from '../../engine/types';
import { counterUnlessPays, isCreatureObj, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

/** Every way to choose k of the modes (with repeats if allowed), each as one combined mode. */
export function chooseModes(modes: ModeDef[], k: number, repeat = false): ModeDef[] {
  const out: ModeDef[] = [];
  const pick = (start: number, chosen: number[]) => {
    if (chosen.length === k) {
      const parts = chosen.map((i) => modes[i]);
      out.push({
        text: parts.map((m) => m.text).join(' + '),
        combo: { picks: chosen, from: modes.map((m) => m.text) },
        targets: parts.flatMap((m) => m.targets ?? []),
        resolve: (c: Ctx) => {
          let at = 0;
          for (const m of parts) {
            const n = m.targets?.length ?? 0;
            m.resolve({ ...c, targets: c.targets.slice(at, at + n) });
            at += n;
          }
        },
      });
      return;
    }
    for (let i = start; i < modes.length; i++) pick(repeat ? i : i + 1, [...chosen, i]);
  };
  pick(0, []);
  return out;
}

const firstPlayer = (c: Ctx): PlayerId | undefined => { const t = c.targets[0]?.[0]; return t?.kind === 'player' ? t.id : undefined; };
const artifact = (prompt = 'Target artifact') => T.where(prompt, (s, o) => chars(s, o).types.includes('Artifact'));

export const MODAL: CardDef[] = [
  vintageCard('dtk-224', { // Kolaghan's Command
    spell: { modes: chooseModes([
      { text: 'Return target creature card from your graveyard to your hand', targets: [TT.creatureCardInYourGraveyard()], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'hand'); } },
      { text: 'Target player discards a card', targets: [T.player()], resolve: (c) => {
        const p = firstPlayer(c) ?? opponent(c.controller);
        const hand = c.s.players[p].hand;
        if (!hand.length) return;
        const [d] = c.ask<ObjId[]>(p, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: 1, max: 1 });
        if (d !== undefined) discard(c.s, d);
      } },
      { text: 'Destroy target artifact', targets: [artifact()], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) destroy(c.s, id); } },
      { text: 'Deal 2 damage to any target', targets: [TT.any()], resolve: (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 2); } },
    ], 2) },
  }),
  vintageCard('c15-26', { // Fiery Confluence
    spell: { modes: chooseModes([
      { text: '1 damage to each creature', resolve: (c) => { for (const id of c.s.battlefield.filter((x) => isCreatureObj(c.s, c.s.objects[x]))) dealDamage(c.s, srcSnap(c), { kind: 'object', id }, 1); } },
      { text: '2 damage to each opponent', resolve: (c) => dealDamage(c.s, srcSnap(c), { kind: 'player', id: opponent(c.controller) }, 2) },
      { text: 'Destroy target artifact', targets: [artifact()], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) destroy(c.s, id); } },
    ], 3, true) },
  }),
  vintageCard('c15-14', { // Mystic Confluence
    spell: { modes: chooseModes([
      { text: 'Counter target spell unless its controller pays {3}', targets: [TT.spell()], resolve: (c) => counterUnlessPays(c, 3) },
      { text: "Return target creature to its owner's hand", targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'hand'); } },
      { text: 'Draw a card', resolve: (c) => draw(c.s, c.controller, 1) },
    ], 3, true) },
  }),
];

register(...MODAL);
