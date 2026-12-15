// Legal moves for a bot: the random generator from legal.ts sampled many times, plus the simple
// choices it might miss, each checked with apply() on the real state.
import { activatedOf } from '../engine/abilities';
import { apply, isAttackablePlaneswalker, mustAttackers, type Action } from '../engine/engine';
import { randomCandidates } from '../engine/legal';
import { withCharsCache } from '../engine/state';
import type { GameState, PlayerId } from '../engine/types';
import type { Rnd } from './types';

/** Whether a bot may take this action: not an ability its card keeps from bots right now (botWhen), not "yes" to a botNo question. */
export function botMayUse(s: GameState, a: Action): boolean {
  if (a.type === 'activate') {
    const o = s.objects[a.source], when = o && activatedOf(s, o)[a.ability]?.ab.botWhen;
    return !when || when(s, o);
  }
  if (a.type === 'answer' && s.pending?.kind === 'question' && s.pending.question.kind === 'yesno' && s.pending.question.botNo) return a.value === false;
  return true;
}

export function legalCandidates(s: GameState, seat: PlayerId, rnd: Rnd, samples = 24): Action[] {
  const d = s.pending;
  if (!d || d.kind === 'gameOver' || d.player !== seat) return [];
  const seen = new Set<string>();
  const out: Action[] = [];
  const add = (a: Action) => {
    const k = JSON.stringify(a);
    if (seen.has(k)) return;
    seen.add(k);
    if (!botMayUse(s, a)) return;
    try { if (!apply(s, seat, a).error) out.push(a); } catch { /* an engine error counts as illegal */ }
  };
  const answer = (value: unknown) => add({ type: 'answer', value });

  if (d.kind === 'priority') add({ type: 'pass' });
  if (d.kind === 'attackers') {
    add({ type: 'attack', attackers: [] });
    add({ type: 'attack', attackers: mustAttackers(s, d.options) }); // only what must attack
    for (const id of d.options) add({ type: 'attack', attackers: [id] });
    add({ type: 'attack', attackers: [...d.options] });
    // Attacking each planeswalker the opponent controls, alone and with everything.
    for (const pw of s.battlefield.filter((x) => isAttackablePlaneswalker(s, x))) {
      for (const id of d.options) add({ type: 'attack', attackers: [id], at: { [id]: pw } });
      add({ type: 'attack', attackers: [...d.options], at: Object.fromEntries(d.options.map((id) => [id, pw])) });
    }
  }
  if (d.kind === 'blockers') add({ type: 'block', blocks: [] });
  if (d.kind === 'question') {
    const q = d.question;
    if (q.kind === 'yesno') { answer(true); answer(false); }
    if (q.kind === 'option') q.options.forEach((_, i) => answer(i));
    if (q.kind === 'targets' || q.kind === 'objects') {
      const pickOf = (i: number) => (q.kind === 'targets' ? i : q.options[i]);
      if (q.min === 0) answer([]);
      if (q.min <= 1 && q.max >= 1 && q.options.length <= 40) q.options.forEach((_, i) => answer([pickOf(i)]));
      if (q.min === q.options.length) answer(q.options.map((_, i) => pickOf(i)));
    }
  }
  for (let i = 0; i < samples; i++) {
    const c = withCharsCache(s, () => randomCandidates(s, rnd));
    if (!c || c.player !== seat) break;
    for (const a of c.actions) add(a);
    if (d.kind === 'question' && (d.question.kind === 'yesno' || d.question.kind === 'option' || d.question.kind === 'divide') && i > 2) break;
  }
  return out;
}
