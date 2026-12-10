// What one player is allowed to see. The server sends this, never the full state.
// It keeps the GameState shape so the same UI and helper code run on it unchanged.
import { clone } from './clone';
import type { GameState, ObjId, PlayerId } from './types';

/**
 * A copy of the state with hidden information removed for player `you`:
 * - the opponent's hand and both libraries become placeholder ids (negative, no object)
 * - cards revealed to you by a pending question stay visible
 * - another player's pending question is replaced by a neutral "deciding" prompt
 * - RNG state, task bookkeeping (which holds a full earlier state) and hidden events are dropped
 *
 * `you` null is a spectator: no seat, so every question is hidden and no face-down card is shown. The
 * hands in `hands` stay visible (default: your own; a spectator of a game between bots sees both).
 */
export function redact(s: GameState, you: PlayerId | null, hands: PlayerId[] = you === null ? [] : [you]): GameState {
  const r = clone(s);
  const keep = new Set<ObjId>();
  const pend = s.pending;
  if (pend?.kind === 'question' && pend.player === you) {
    const q = pend.question;
    if (q.kind === 'objects') {
      q.options.forEach((id) => keep.add(id));
      q.reveal?.forEach((id) => keep.add(id));
    }
  }

  let fake = -1;
  const hide = (ids: ObjId[]): ObjId[] => ids.map((id) => {
    if (keep.has(id)) return id;
    delete r.objects[id];
    return fake--;
  });
  for (const p of r.players) {
    p.library = hide(p.library);
    if (!hands.includes(p.id)) p.hand = hide(p.hand);
  }

  if (pend?.kind === 'question' && pend.player !== you) {
    r.pending = { kind: 'question', player: pend.player, question: { kind: 'yesno', prompt: 'Opponent is deciding' } };
  }
  for (const o of Object.values(r.objects)) if (o.faceDown && o.controller !== you) { o.def = 'token-manifest'; delete o.memory; }
  const hideSnapshots = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (record.faceDown && record.controller !== you) { record.def = 'token-manifest'; delete record.memory; }
    for (const child of Object.values(record)) hideSnapshots(child);
  };
  hideSnapshots(r.turnLog);
  hideSnapshots(r.stack);
  hideSnapshots(r.delayed);
  hideSnapshots(r.effects);
  r.seed = 0;
  r.rng = 0;
  r.task = null;
  r.triggerQueue = [];
  // Keep only public events (used for "this turn" checks like Highspire Bell-Ringer).
  r.turnLog = r.turnLog.filter((e) => e.kind === 'cast' || e.kind === 'damage' || e.kind === 'attacks' || e.kind === 'attackersDeclared' || e.kind === 'lifeGain' || e.kind === 'lifeLoss' ||
    // Entry snapshots are taken after entry characteristics are established.
    // hideSnapshots above masks face-down identities before these public events are retained.
    (e.kind === 'zoneChange' && (e.from === 'battlefield' || e.to === 'battlefield')));
  r.stack = r.stack.map(({ event: _event, ...rest }) => rest);
  return r;
}
