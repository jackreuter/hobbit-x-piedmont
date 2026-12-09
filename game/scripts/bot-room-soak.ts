// Plays the human seat of bot games against a local Worker and reports any stall: the bot has a
// decision but no new state arrives. Run (worker on :8789): npx tsx scripts/bot-room-soak.ts [games]
// VINTAGE=1 plays vintage cube decks (built by suggestDeck from random pools); STOPS='{"mine":[...],"theirs":[...]}'
// sets the human's phase stops (default: the client's defaults).
import '../src/cards';
import { randomAnswer } from '../src/engine/legal';
import { getDef } from '../src/engine/registry';
import { mulberry } from '../src/bot';
import { chooseBlocks } from '../src/bot/policies/basic';
import type { Action } from '../src/engine/engine';
import { DEFAULT_STOPS } from '../src/client/logic';
import type { GameState } from '../src/engine/types';
import { VINTAGE_KEYS } from '../src/cards/vintage';
import { rng, suggestDeck } from '../src/draft';

const STOPS = process.env.STOPS ? JSON.parse(process.env.STOPS) : DEFAULT_STOPS;
/** A vintage cube deck: the suggested build of a random 45-card pool. */
function vintageDeck(seed: number): string[] {
  const r = rng(seed);
  const pool = [...VINTAGE_KEYS].sort(() => r() - 0.5).slice(0, 45);
  return suggestDeck(pool).main;
}

const base = process.env.BASE ?? 'http://127.0.0.1:8789';
const post = async (path: string, body: unknown) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${await r.text()}`);
  return r.json() as Promise<any>;
};
const decks = ['d1-tim', 'kmvujchlc', 'kmvuixtqu', 'd1-furf', 'kmvujl9e0'];

/** A plain human: keeps, plays lands, attacks with everything, blocks like the basic bot, never casts. */
function human(s: GameState, r: () => number): Action {
  const p = s.pending!;
  if (p.kind === 'question') return { type: 'answer', value: p.question.kind === 'yesno' ? true : randomAnswer(p.question, r) };
  if (p.kind === 'attackers') return { type: 'attack', attackers: p.options };
  if (p.kind === 'blockers') return chooseBlocks(s, 0, () => true) ?? { type: 'block', blocks: [] };
  const land = s.active === 0 && (s.step === 'main1' || s.step === 'main2') && !s.stack.length
    ? s.players[0].hand.find((id) => (s.objects[id] as unknown as { def: string })?.def && getDef(s.objects[id].def).types.includes('Land')) : undefined;
  return land !== undefined ? { type: 'playLand', card: land } : { type: 'pass' };
}

async function game(n: number): Promise<string> {
  const policy = process.env.BOT ?? 'smart';
  const body = process.env.VINTAGE
    ? (() => { const a = vintageDeck(n * 31 + 1), b = vintageDeck(n * 31 + 2); return { name: 'Soak', deckName: 'x', deck: a, pool: a, bot: { deck: b, deckName: 'y', policy } }; })()
    : { name: 'Soak', deckName: 'x', deckKey: decks[n % decks.length], bot: { deckKey: decks[(n + 2) % decks.length], policy } };
  const { id, seat } = await post('/api/games', body);
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/games/${id}/ws?seat=${seat}`);
  return new Promise((resolve) => {
    let readySent = false;
    let last: GameState | null = null, lastAt = Date.now(), sentFor = -1, lastActions = -2, msgs = 0;
    const timer = setInterval(() => {
      const p = last?.pending;
      if (last?.over) { clearInterval(timer); ws.close(); resolve(`game ${n}: over on turn ${last.turn} after ${msgs} states`); }
      else if (p && p.kind !== 'gameOver' && (p.player === 1 || sentFor === lastActions) && Date.now() - lastAt > 6000) {
        clearInterval(timer); ws.close();
        resolve(`game ${n}: STALL turn ${last!.turn} step ${last!.step} pending ${JSON.stringify(p).slice(0, 120)} stack ${last!.stack.length} actionNo ${last!.actionNo}\n  log: ${last!.log.slice(-4).join(' | ')}`);
      } else if (Date.now() - lastAt > 30000) { clearInterval(timer); ws.close(); resolve(`game ${n}: idle 30s, pending ${JSON.stringify(p)}`); }
    }, 500);
    ws.addEventListener('message', async (e) => {
      const m = JSON.parse(String(e.data));
      if (m.t === 'waiting') { if (!m.players[0].ready && !readySent) readySent = true, ws.send(JSON.stringify({ t: 'deck', deck: m.deck, ready: true })); return; }
      if (m.t === 'error') {
        console.log(`game ${n}: error from room on turn ${last?.turn} ${last?.step}: ${m.msg}`);
        // Our simple human made an illegal move: fall back to the plainest one.
        const p = last?.pending;
        const plain: Action = p?.kind === 'attackers' ? { type: 'attack', attackers: [] } : p?.kind === 'blockers' ? { type: 'block', blocks: [] } : { type: 'pass' };
        ws.send(JSON.stringify({ t: 'act', action: plain }));
        return;
      }
      if (m.t !== 'state') return;
      msgs++;
      if (msgs === 1) ws.send(JSON.stringify({ t: 'auto', cfg: { stops: STOPS, skipTurn: null } }));
      last = m.state; lastAt = Date.now(); lastActions = m.actions;
      const s: GameState = m.state;
      const p = s.pending;
      if (!p || p.kind === 'gameOver' || p.player !== 0 || m.actions === sentFor) return;
      sentFor = m.actions;
      ws.send(JSON.stringify({ t: 'act', action: human(s, mulberry(m.actions + n * 7919)) }));
    });
  });
}

const games = Number(process.argv[2] ?? 3);
for (let i = 0; i < games; i++) console.log(await game(i));
