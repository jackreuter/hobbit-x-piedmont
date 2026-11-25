// Every card in the cube, cast every way the play menu offers and every ability used once, on a
// busy board. Catches crashes, illegal states and cards that can never be played — not wrong rules
// (the per-card tests check behaviour).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { finishBuild, menuFor } from '../src/client/logic';
import { apply, targetCandidates } from '../src/engine/engine';
import { allDefs, getDef } from '../src/engine/registry';
import { obj } from '../src/engine/state';
import type { GameState, ObjId } from '../src/engine/types';
import { scenario } from './helpers';
import { B, G, R, settle, U, W } from './cardkit';

const LANDS = [W, W, W, W, W, W, U, U, U, U, U, U, B, B, B, B, B, B, R, R, R, R, R, R, G, G, G, G, G, G];

function board(key: string): GameState {
  const s = scenario({
    p0: {
      battlefield: [...LANDS, 'hob-133', 'hob-18', 'woe-249', 'cmr-299'],
      hand: [key, 'hob-130', W],
      graveyard: ['hob-133', 'cn2-157', W, 'woe-249'],
      library: [W, 'hob-133', G, 'cn2-157', R, 'woe-249', U, B, W, G, R, U],
    },
    p1: {
      battlefield: [W, W, 'hob-133', 'hob-52', 'woe-249', 'msc-575'],
      hand: ['hob-18', W],
      graveyard: ['hob-130', 'w17-10'],
      library: [B, B, B, B, B, B, B, B],
    },
  });
  for (const id of s.battlefield) obj(s, id).controlSince = 0;
  return s;
}

const stats = { ok: 0, skipped: [] as string[] };

/** Try every cast/ability option for card `id` with first legal choices; settle; return errors. */
function tryAll(s0: GameState, id: ObjId, label: string): string[] {
  const errs: string[] = [];
  for (const m of menuFor(s0, 0, id)) {
    if (m.group === 'manual' || !m.build) continue;
    const b = m.build;
    const targets = b.specs.map((sp) => targetCandidates(s0, sp, 0, id).slice(0, sp.min ?? 1));
    if (targets.some((t, i) => t.length < (b.specs[i].min ?? 1))) continue;
    let chosen: ObjId[] = [];
    if (b.sac) {
      const pool = b.sac.zone === 'hand' ? s0.players[0].hand : s0.battlefield;
      const opts = pool.filter((x) => x !== id && s0.objects[x].controller === 0 && b.sac!.filter(s0, s0.objects[x], id));
      if (b.crew !== undefined) {
        let sum = 0;
        for (const x of opts) { if (sum >= b.crew) break; chosen.push(x); sum += getDef(s0.objects[x].def).power ?? 0; }
      } else chosen = opts.slice(0, b.sac.count);
    }
    const a = finishBuild({ ...b, targets, sacrifice: chosen, step: b.specs.length, crewSum: 999 });
    const color = b.colors ? { color: b.colors[0] } : {};
    const r = apply(s0, 0, { ...a, ...color } as never);
    if (r.error) { stats.skipped.push(`${label} — ${m.label}: ${r.error}`); continue; } // not possible on this board (timing, costs)
    stats.ok++;
    try {
      settle(r.state, [], 200);
    } catch (e) {
      errs.push(`${label} — ${m.label}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  return errs;
}

describe('cube smoke test', () => {
  const cards = allDefs().filter((d) => !d.token && !d.key.startsWith('basic-'));
  it(`every one of the ${cards.length} cards can be played and used without errors`, () => {
    const errors: string[] = [];
    const neverPlayable: string[] = [];
    for (const d of cards) {
      try {
        const s = board(d.key);
        const id = s.players[0].hand.find((x) => s.objects[x].def === d.key)!;
        const before = errors.length;
        // Cast it every way.
        errors.push(...tryAll(s, id, d.name));
        // Put it onto the battlefield (and into the graveyard) and use its abilities.
        let played = false;
        for (const m of menuFor(s, 0, id)) if (m.group === 'cast' && m.build) played = true;
        if (!played && !d.types.includes('Land')) neverPlayable.push(d.name);
        const onBf = apply(s, 0, { type: 'override', override: { op: 'move', obj: id, to: 'battlefield' } }).state;
        const s2 = settle(onBf, [], 200);
        const bid = s2.battlefield.find((x) => s2.objects[x].def === d.key);
        if (bid !== undefined) errors.push(...tryAll(s2, bid, `${d.name} (on the battlefield)`));
        const inGy = apply(s, 0, { type: 'override', override: { op: 'move', obj: id, to: 'graveyard' } }).state;
        const gid = inGy.players[0].graveyard.find((x) => inGy.objects[x].def === d.key);
        if (gid !== undefined) errors.push(...tryAll(inGy, gid, `${d.name} (in the graveyard)`));
        void before;
      } catch (e) {
        errors.push(`${d.name}: ${(e as Error).message.split('\n')[0]}`);
      }
    }
    console.log(`played ${stats.ok} options; skipped ${stats.skipped.length}`);
    console.log(stats.skipped.filter((x) => !/sorcery speed|already played a land|summoning sick|has summoning sickness|once each turn|only during/.test(x)).slice(0, 80).join('\n'));
    expect(errors).toEqual([]);
    expect(neverPlayable).toEqual([]);
  });
});
