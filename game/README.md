# Game engine (work in progress)

A rules engine for two-player games with the cube's drafted decks. Session 1 of the v1 plan:
Tim's Goblins & Artifacts vs Eric's Doc Elrond, with manual overrides, then online play on a
Cloudflare Durable Object.

```
npm install
npm test          # scenario tests + random-bot fuzz games
npm run demo 7    # one bot-vs-bot game, prints the log (arg = seed)
```

## How it works

- `newGame()` and `apply(state, player, action)` are the whole API. State is plain JSON; each call
  returns a new state. Shuffles use a seeded RNG stored in the state, so games replay exactly.
- `state.pending` says who must act and how: `priority`, `attackers`, `blockers`, a `question`
  (target, scry, discard, may…), or `gameOver`.
- Effects that stop to ask a question run as **tasks**. A task re-runs from its saved starting
  state with the answers so far, so card code can just call `ctx.ask(...)` in the middle of resolving.
- `viewFor(state, player)` is what a client may see: no opponent hand, no library order, no RNG.
- Cards are in `src/cards/`, keyed by the site's card ids (`hob-100`). Effects are built from the
  helpers in `src/engine/effects.ts`.

## Layout

| File | What |
|---|---|
| `src/engine/engine.ts` | turn structure, priority, stack, casting, abilities, mana payment, combat, state-based actions |
| `src/engine/state.ts` | objects, zone moves, characteristics (simplified layers), events and triggers |
| `src/engine/effects.ts` | draw, damage, destroy, tokens, counters, scry/surveil, amass, targeting helpers |
| `src/engine/legal.ts` | candidate actions (UI + bots) |
| `src/engine/view.ts` | per-player redacted view |
| `src/cards/index.ts` | card definitions |

## Not done yet

Trigger ordering choice, legend rule choice, damage assignment choice (auto for now), auras,
equipment attach, sagas, flicker, extra combats, cost choices beyond the basics, manual
override panel, UI, server.
