# Game engine (work in progress)

A rules engine for two-player games with the cube's drafted decks. Session 1 of the v1 plan:
Tim's Goblins & Artifacts vs Eric's Doc Elrond, with manual overrides, then online play on a
Cloudflare Durable Object.

```
npm install
npm run dev       # play in the browser (two players, one screen) at http://localhost:5173
npm test          # scenario tests + random-bot fuzz games
npm run demo 7    # one bot-vs-bot game, prints the log (arg = seed)
npm run build     # static client into dist/
npm run worker    # build + run the real server locally (online play) at http://localhost:8787
npm run deploy    # build + deploy to Cloudflare (needs `npx wrangler login` once)
```

Online play: the Worker in `worker/index.ts` serves the built client and `/api`. `POST /api/games`
creates a game (one Durable Object per game) and returns two secret seat tokens; each player opens
`/#g=<id>&s=<token>` and talks to the room over a websocket. The room keeps the action log and a
gzipped snapshot of the state in its storage, and sends each player `redact(state, seat)`.
Going back in time: every log line carries the action number that produced it (`state.logAt`);
a player proposes a rewind, the other must allow it, and the room replays to that point.

## How it works

- `newGame()` and `apply(state, player, action)` are the whole API. State is plain JSON; each call
  returns a new state. Shuffles use a seeded RNG stored in the state, so games replay exactly.
- `state.pending` says who must act and how: `priority`, `attackers`, `blockers`, a `question`
  (target, scry, discard, may…), or `gameOver`.
- Effects that stop to ask a question run as **tasks**. A task re-runs from its saved starting
  state with the answers so far, so card code can just call `ctx.ask(...)` in the middle of resolving.
- `viewFor(state, player)` is what a client may see: no opponent hand, no library order, no RNG.
- Cards are in `src/cards/`, keyed by the site's card ids (`hob-100`). Names, costs, types,
  power/toughness, keywords and text come from `src/cards/data.json`, generated from Scryfall by
  `python3 scripts/card_data.py` (ids listed in `scripts/card-ids.txt`). Card code only adds
  behaviour, built from the helpers in `src/engine/effects.ts`. Never type stats by hand.
- `src/decks.ts` holds the v1 decks; `withBasics()` fills a deck to 40 with basics by color.

## Layout

| File | What |
|---|---|
| `src/engine/engine.ts` | turn structure, priority, stack, casting, abilities, mana payment, combat, state-based actions |
| `src/engine/state.ts` | objects, zone moves, characteristics (simplified layers), events and triggers |
| `src/engine/effects.ts` | draw, damage, destroy, tokens, counters, scry/surveil, amass, targeting helpers |
| `src/engine/legal.ts` | candidate actions (UI + bots) |
| `src/engine/view.ts` | per-player redacted view |
| `src/cards/index.ts` | card behaviour (all 51 cards in Tim's and Eric's decks) |
| `src/cards/data.json` | generated Scryfall data |
| `src/decks.ts` | v1 deck lists, basic land fill |
| `src/engine/manual.ts` | manual overrides (move, tap, counters, life, tokens, control, remove from stack) |
| `src/engine/session.ts` | a game as options + action log; replay, undo (skips auto-passes), save/load |
| `src/client/` | Preact UI: setup screen, board, prompts, card menus, auto-pass (`logic.ts`), local/online controllers (`controller.ts`) |
| `worker/index.ts` | Cloudflare Worker + GameRoom Durable Object |

## Supported so far

Turn structure, mulligans, priority, stack, mana (auto-pay), triggers with ordering, look-back
triggers, delayed triggers, combat keywords, extra combats, equipment, auras, ward, sagas, flicker,
modal spells, cycling, alternative and additional costs, counterspells, cost reductions, playing
cards from exile, extra land plays, storied, keyword counters, "loses all abilities", base P/T.

## Not done yet

- Choices the engine makes automatically: legend rule (keeps newest), combat damage assignment
  order, order of cards put on the bottom (Morbius).
- Live at https://hobbit-cube-game.jack-collins-reuter.workers.dev (Cloudflare account Jack.collins.reuter@gmail.com's Account). Redeploy with `npm run deploy`. Wrangler is pinned to 4.86 (last version that runs on Node 20).
- The main site doesn't link to it yet.
- Results are not written back to the sheet yet.
- Basic lands and tokens show as text cards (no images).
