// Protection (CR 702.16) from players or colors: one predicate shared by all four restrictions.
import { defColors, getDef } from './registry';
import { chars } from './state';
import type { Color, GameObject, GameState, ObjId, PlayerId, ProtectionColor, Snapshot } from './types';

export function protectFrom(s: GameState, id: ObjId, players: PlayerId[], colors: ProtectionColor[] = []): void {
  s.effects.push({ id: s.nextId++, kind: 'protection', objs: [id], players: [...players], ...(colors.length ? { colors: [...colors] } : {}), until: 'eot', timestamp: s.timestamp++ });
}

/** The colors of a source: a live object's current colors, else its card's. */
export function colorsOfSource(s: GameState, source: GameObject | Snapshot | undefined): Color[] {
  if (!source) return [];
  const live = s.objects[source.id];
  return live && (live.zone === 'battlefield' || live.zone === 'stack') ? chars(s, live).colors : defColors(getDef(source.def));
}

/** Is `object` protected from something controlled by `player` with these colors? */
export function protectedFrom(s: GameState, object: GameObject, player: PlayerId, colors?: Color[]): boolean {
  if (object.memory?.protectedFromPlayer === undefined && !object.memory?.protectedFromOpponents && !s.effects.some((e) => e.kind === 'protection' && e.objs.includes(object.id))) return false;
  const c = chars(s, object);
  if (c.protectionFrom.includes(player)) return true;
  if (!colors || !c.protectionFromColors.length) return false;
  return colors.length ? colors.some((k) => c.protectionFromColors.includes(k)) : c.protectionFromColors.includes('C');
}

export function canAttach(s: GameState, attachment: GameObject, host: GameObject): boolean {
  return host.zone === 'battlefield' && !protectedFrom(s, host, attachment.controller, colorsOfSource(s, attachment));
}
