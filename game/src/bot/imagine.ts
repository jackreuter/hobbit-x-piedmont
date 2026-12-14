// The game as a seat can honestly imagine it: a playable copy of the real state with everything the seat can't see
// replaced. The opponent's hidden cards are blanks; the seat's own library is its remaining cards (it knows its deck)
// in a random order. Unlike a redacted view it can be played on from the middle of a resolution, so a bot can try
// out its answers to questions.
import { clone } from '../engine/clone';
import { hasDef } from '../engine/registry';
import type { GameState, ObjId, PlayerId } from '../engine/types';
import { UNKNOWN } from './sim';
import type { Rnd } from './types';

/** `view` is the seat's redacted view of `s`: whatever it shows is kept, whatever it lacks is replaced. */
export function imagine(s: GameState, view: GameState, seat: PlayerId, rnd: Rnd): GameState {
  const w = clone(s);
  const base = w.task?.base ?? null;
  const opp = (1 - seat) as PlayerId;
  const visible = (id: ObjId) => !!view.objects[id];

  // Our own library: the cards left in it, shuffled. Sorted first, so the real order can't show through.
  const mine = w.players[seat].library.filter((id) => !visible(id));
  const defs = mine.map((id) => w.objects[id].def).sort();
  for (let i = defs.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [defs[i], defs[j]] = [defs[j], defs[i]]; }
  const become = new Map<ObjId, string>(mine.map((id, i) => [id, defs[i]]));
  for (const id of [...w.players[opp].library, ...w.players[opp].hand]) if (!visible(id)) become.set(id, UNKNOWN);

  if (base) {
    // A question stopped a resolution: answering runs it again from `base`. Cards that left a hidden zone since then
    // have new ids. Ours are known to us by now; the opponent's only if a new object we can see is that card.
    const shown = new Map<string, number>();
    for (const o of Object.values(view.objects)) if (o.owner === opp && o.id >= base.nextId) shown.set(o.def, (shown.get(o.def) ?? 0) + 1);
    for (const id of [...base.players[opp].library, ...base.players[opp].hand]) {
      if (become.has(id) || w.objects[id]) continue;
      const d = base.objects[id].def, n = shown.get(d) ?? 0;
      if (n) shown.set(d, n - 1); else become.set(id, UNKNOWN);
    }
  }
  for (const x of base ? [w, base] : [w]) {
    for (const [id, def] of become) {
      const o = x.objects[id];
      if (!o || (o.zone !== 'library' && o.zone !== 'hand')) continue;
      o.def = def;
      delete o.memory;
    }
    for (const o of Object.values(x.objects)) {
      if (o.owner === opp && o.zone === 'exile' && o.memory?.hiddenExile) o.def = UNKNOWN;
      if (o.faceDown && o.controller !== seat && hasDef('token-manifest')) o.def = 'token-manifest';
    }
    x.seed = 0;
  }
  // Shuffles and coin flips still to come are anyone's guess. (Mid-resolution, the ones already made must come out the same.)
  if (!base) w.rng = Math.floor(rnd() * 2 ** 31);
  return w;
}
