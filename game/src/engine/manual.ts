// Manual overrides: fix the game by hand when the engine is wrong or a card isn't fully supported.
// Either player can use them at any time; every one is written to the log for both players.
import { draw } from './effects';
import { getDef, hasDef } from './registry';
import { shuffle } from './rng';
import { createToken, log, moveObject, nameOf, obj } from './state';
import type { GameState, ManaType, ObjId, PlayerId, ZoneName } from './types';

export type Override =
  | { op: 'move'; obj: ObjId; to: ZoneName; position?: 'top' | 'bottom' }
  | { op: 'tap'; obj: ObjId; tapped: boolean }
  | { op: 'counter'; obj: ObjId; counter: string; delta: number }
  | { op: 'damage'; obj: ObjId; delta: number }
  | { op: 'life'; player: PlayerId; delta: number }
  | { op: 'draw'; player: PlayerId; count: number }
  | { op: 'shuffle'; player: PlayerId }
  | { op: 'token'; player: PlayerId; def: string }
  | { op: 'attach'; obj: ObjId; to: ObjId | null }
  | { op: 'control'; obj: ObjId; player: PlayerId }
  | { op: 'removeFromStack'; stackId: number }
  /** Add mana to a player's pool (for cards the engine doesn't automate, like Dark Ritual). */
  | { op: 'mana'; player: PlayerId; mana: ManaType; count: number };

export function applyOverride(s: GameState, p: PlayerId, o: Override): string | undefined {
  const who = `[manual] ${s.players[p].name}`;
  const need = (id: ObjId) => (s.objects[id] ? undefined : 'no such card');
  switch (o.op) {
    case 'move': {
      const err = need(o.obj);
      if (err) return err;
      if (o.to === 'stack') return "can't move cards onto the stack";
      const name = nameOf(s, o.obj);
      const from = obj(s, o.obj).zone;
      if (from === 'stack') s.stack = s.stack.filter((it) => !(it.kind === 'spell' && it.obj === o.obj));
      moveObject(s, o.obj, o.to, { position: o.position });
      log(s, `${who} moves ${name} from ${from} to ${o.to}${o.to === 'library' ? ` (${o.position ?? 'top'})` : ''}`);
      return;
    }
    case 'tap': {
      const err = need(o.obj);
      if (err) return err;
      obj(s, o.obj).tapped = o.tapped;
      log(s, `${who} ${o.tapped ? 'taps' : 'untaps'} ${nameOf(s, o.obj)}`);
      return;
    }
    case 'counter': {
      const err = need(o.obj);
      if (err) return err;
      if (!/^[\w+\-/ ]{1,20}$/.test(o.counter)) return 'bad counter name';
      const x = obj(s, o.obj);
      x.counters[o.counter] = Math.max(0, (x.counters[o.counter] ?? 0) + o.delta);
      if (!x.counters[o.counter]) delete x.counters[o.counter];
      log(s, `${who} ${o.delta > 0 ? 'adds' : 'removes'} ${Math.abs(o.delta)} ${o.counter} counter(s) on ${nameOf(s, o.obj)}`);
      return;
    }
    case 'damage': {
      const err = need(o.obj);
      if (err) return err;
      const x = obj(s, o.obj);
      x.damage = Math.max(0, x.damage + o.delta);
      log(s, `${who} sets damage on ${nameOf(s, o.obj)} to ${x.damage}`);
      return;
    }
    case 'life':
      s.players[o.player].life += o.delta;
      log(s, `${who} changes ${s.players[o.player].name}'s life by ${o.delta > 0 ? '+' : ''}${o.delta} (now ${s.players[o.player].life})`);
      return;
    case 'draw':
      draw(s, o.player, o.count);
      log(s, `${who} makes ${s.players[o.player].name} draw ${o.count}`);
      return;
    case 'shuffle':
      shuffle(s, s.players[o.player].library);
      log(s, `${who} shuffles ${s.players[o.player].name}'s library`);
      return;
    case 'token':
      if (!hasDef(o.def) || !getDef(o.def).token) return 'unknown token';
      createToken(s, o.def, o.player);
      log(s, `${who} creates a ${getDef(o.def).name} for ${s.players[o.player].name}`);
      return;
    case 'attach': {
      const err = need(o.obj) ?? (o.to !== null ? need(o.to) : undefined);
      if (err) return err;
      obj(s, o.obj).attachedTo = o.to;
      log(s, `${who} ${o.to === null ? `unattaches ${nameOf(s, o.obj)}` : `attaches ${nameOf(s, o.obj)} to ${nameOf(s, o.to)}`}`);
      return;
    }
    case 'control': {
      const err = need(o.obj);
      if (err) return err;
      const x = obj(s, o.obj);
      if (x.zone !== 'battlefield') return 'only permanents have a controller';
      x.controller = o.player;
      x.controlSince = s.turn;
      log(s, `${who} gives control of ${nameOf(s, o.obj)} to ${s.players[o.player].name}`);
      return;
    }
    case 'mana': {
      if (!['W', 'U', 'B', 'R', 'G', 'C'].includes(o.mana) || !Number.isInteger(o.count) || o.count < 1 || o.count > 20) return 'bad mana';
      s.players[o.player].manaPool[o.mana] += o.count;
      log(s, `${who} adds ${`{${o.mana}}`.repeat(o.count)} to ${s.players[o.player].name}'s mana pool`);
      return;
    }
    case 'removeFromStack': {
      const it = s.stack.find((i) => i.id === o.stackId);
      if (!it) return 'not on the stack';
      s.stack = s.stack.filter((i) => i.id !== o.stackId);
      if (it.kind === 'ability' && it.abilityObj !== undefined) delete s.objects[it.abilityObj];
      if (it.kind === 'spell' && s.objects[it.obj]) moveObject(s, it.obj, 'graveyard');
      log(s, `${who} removes ${getDef(it.def).name}${it.kind === 'ability' ? "'s ability" : ''} from the stack`);
      return;
    }
  }
}
