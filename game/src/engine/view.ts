// What one player is allowed to see. The server sends this, never the full state.
import { chars } from './state';
import type { Decision, GameObject, GameState, ObjId, PlayerId, StackItem, Step } from './types';

export interface ObjectView extends GameObject {
  power: number;
  toughness: number;
  keywords: string[];
}

export interface PlayerView {
  id: PlayerId;
  name: string;
  life: number;
  libraryCount: number;
  handCount: number;
  hand: ObjId[] | null;        // only your own
  graveyard: ObjId[];
  exile: ObjId[];
  manaPool: Record<string, number>;
}

export interface GameView {
  you: PlayerId;
  turn: number;
  active: PlayerId;
  step: Step;
  players: [PlayerView, PlayerView];
  objects: Record<number, ObjectView>;
  battlefield: ObjId[];
  stack: Omit<StackItem, 'event'>[];
  combat: GameState['combat'];
  pending: Decision | null;
  log: string[];
  over: boolean;
  winner: PlayerId | null;
}

export function viewFor(s: GameState, you: PlayerId): GameView {
  const visible = new Set<ObjId>([...s.battlefield, ...s.players[you].hand]);
  for (const p of s.players) [...p.graveyard, ...p.exile].forEach((id) => visible.add(id));
  for (const it of s.stack) if (it.kind === 'spell') visible.add(it.obj);
  const pend = s.pending;
  if (pend?.kind === 'question' && pend.player === you) {
    if ('reveal' in pend.question) pend.question.reveal?.forEach((id) => visible.add(id));
    if (pend.question.kind === 'objects') pend.question.options.forEach((id) => visible.add(id));
  }

  const objects: Record<number, ObjectView> = {};
  for (const id of visible) {
    const o = s.objects[id];
    if (!o) continue;
    const c = chars(s, o);
    objects[id] = { ...o, power: c.power, toughness: c.toughness, keywords: [...c.keywords] };
  }

  const player = (p: PlayerId): PlayerView => {
    const pl = s.players[p];
    return {
      id: p, name: pl.name, life: pl.life, libraryCount: pl.library.length, handCount: pl.hand.length,
      hand: p === you ? [...pl.hand] : null, graveyard: [...pl.graveyard], exile: [...pl.exile], manaPool: { ...pl.manaPool },
    };
  };

  // Another player's question is hidden except for who is deciding.
  let pending: Decision | null = pend;
  if (pend?.kind === 'question' && pend.player !== you) {
    pending = { kind: 'question', player: pend.player, question: { kind: 'yesno', prompt: 'Opponent is deciding…' } };
  }

  // Deliberately left out: rng/seed (would reveal library order), task (its saved base state
  // contains hidden zones), and the full turn log of events.
  return {
    you, turn: s.turn, active: s.active, step: s.step, players: [player(0), player(1)], objects,
    battlefield: [...s.battlefield], stack: s.stack.map(({ event: _e, ...rest }) => rest), combat: s.combat,
    pending, log: s.log.slice(-50), over: s.over, winner: s.winner,
  };
}
