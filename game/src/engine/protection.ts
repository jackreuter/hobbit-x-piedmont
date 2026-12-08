// Protection (CR 702.16) from players or colors: one predicate shared by all four restrictions.
import { defColors, getDef } from './registry';
import { chars } from './state';
import type { Color, GameObject, GameState, ObjId, PlayerId, ProtectionColor, Snapshot } from './types';

export function protectFrom(s: GameState, id: ObjId, players: PlayerId[], colors: ProtectionColor[] = [], types: string[] = []): void {
  s.effects.push({ id: s.nextId++, kind: 'protection', objs: [id], players: [...players], ...(colors.length ? { colors: [...colors] } : {}), ...(types.length ? { types: [...types] } : {}), until: 'eot', timestamp: s.timestamp++ });
}

/** The colors of a source: a live object's current colors, else its card's. */
export function colorsOfSource(s: GameState, source: GameObject | Snapshot | undefined): Color[] {
  if (!source) return [];
  const live = s.objects[source.id];
  return live && (live.zone === 'battlefield' || live.zone === 'stack') ? chars(s, live).colors : defColors(getDef(source.def));
}

/** What a source is, for protection from card types, "everything" and "colored spells". */
export interface SourceKind { types: string[]; spell: boolean }
/** The kind of a source object: a spell if it's on the stack, or `casting` (a card being cast, still in a hand or graveyard). */
export function kindOfSource(s: GameState, source: GameObject | Snapshot | undefined, casting = false): SourceKind | undefined {
  if (!source) return undefined;
  const live = s.objects[source.id];
  const zone = live?.zone ?? source.zone;
  return { types: live && (zone === 'battlefield' || zone === 'stack') ? chars(s, live).types : ('types' in source ? source.types : getDef(source.def).types), spell: zone === 'stack' || casting };
}

/** Is `object` protected from something controlled by `player` with these colors (and of this kind)? */
export function protectedFrom(s: GameState, object: GameObject, player: PlayerId, colors?: Color[], kind?: SourceKind): boolean {
  if (object.memory?.protectedFromPlayer === undefined && !object.memory?.protectedFromOpponents && !getDef(object.def).protection
    && !s.effects.some((e) => e.kind === 'protection' && e.objs.includes(object.id))) return false;
  const c = chars(s, object);
  if (c.protectionFrom.includes(player)) return true;
  const t = c.protectionFromTypes;
  if (kind && t.length) {
    if (t.includes('everything')) return true;
    if (kind.types.some((x) => t.includes(x))) return true;
    if (t.includes('colored spells') && kind.spell && !!colors?.length) return true;
  }
  if (!colors || !c.protectionFromColors.length) return false;
  return colors.length ? colors.some((k) => c.protectionFromColors.includes(k)) : c.protectionFromColors.includes('C');
}

export function canAttach(s: GameState, attachment: GameObject, host: GameObject): boolean {
  return host.zone === 'battlefield' && !protectedFrom(s, host, attachment.controller, colorsOfSource(s, attachment), { types: chars(s, attachment).types, spell: false });
}
