// Protection from players (CR 702.16): one predicate shared by all four restrictions.
import { chars } from './state';
import type { GameObject, GameState, ObjId, PlayerId } from './types';

export function protectFrom(s: GameState, id: ObjId, players: PlayerId[]): void {
  s.effects.push({ id: s.nextId++, kind: 'protection', objs: [id], players: [...players], until: 'eot', timestamp: s.timestamp++ });
}

export function protectedFrom(s: GameState, object: GameObject, player: PlayerId): boolean {
  if (!s.effects.some((e) => e.kind === 'protection' && e.objs.includes(object.id) && e.players.includes(player))) return false;
  return chars(s, object).protectionFrom.includes(player);
}

export function canAttach(s: GameState, attachment: GameObject, host: GameObject): boolean {
  return host.zone === 'battlefield' && !protectedFrom(s, host, attachment.controller);
}
