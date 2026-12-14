# Hobbit Cube game

A deterministic TypeScript rules engine for two-player games with the cube's drafted decks,
a Preact client, and online play hosted by a Cloudflare Durable Object.

```
npm install
npm run dev       # play in the browser (two players, one screen) at http://localhost:5173
npm run test:fast # scenario tests + every-card smoke test (seconds)
npm run test:fuzz # exhaustive random-bot games (~9 minutes; run in background)
npm test          # both suites
npm run demo 7    # one bot-vs-bot game, prints the log (arg = seed)
npm run arena -- basic random 20   # bot policies play each other on the cube decks, prints the score
npm run build     # static client into dist/
npm run worker    # build + run the real server locally (online play) at http://localhost:8787
npm run deploy    # build + deploy to Cloudflare (needs `npx wrangler login` once)
```

For routine UI/lobby releases, use `npm run test:fast`, `npm run typecheck`, and the
production build, plus a visual check of the changed UI. The exhaustive bot tournament
does not need to block these deployments. Run the full suite after engine/card behavior
changes or broad rules refactors; it checks crashes and state invariants, not rules correctness.
Worker/protocol changes also need the relevant two-client checks described below.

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
- `src/deck-catalog.json` holds the offline deck snapshot; `withBasics()` in `src/decks.ts` fills a deck to 40 with basics by color.

## Layout

| File | What |
|---|---|
| `src/engine/engine.ts` | turn structure, priority, stack, casting, abilities, mana payment, combat, state-based actions |
| `src/engine/state.ts` | objects, zone moves, characteristics (simplified layers), events and triggers |
| `src/engine/effects.ts` | draw, damage, destroy, tokens, counters, scry/surveil, amass, targeting helpers |
| `src/engine/legal.ts` | candidate actions (UI + bots) |
| `src/engine/protection.ts` | protection from players and attachment legality |
| `src/engine/spells.ts` | main and spliced spell text and target specifications |
| `src/engine/view.ts` | per-player redacted view |
| `src/cards/` | data-backed card definitions grouped into batches; `index.ts` registers them |
| `src/cards/data.json` | generated Scryfall data |
| `src/decks.ts` | deck catalog access, basic land fill |
| `src/engine/manual.ts` | manual overrides (move, tap, counters, life, tokens, control, remove from stack) |
| `src/engine/session.ts` | a game as options + action log; replay, undo (skips auto-passes), save/load |
| `src/client/` | Preact UI: setup screen, board, prompts, card menus, auto-pass (`logic.ts`), local/online controllers (`controller.ts`) |
| `worker/index.ts` | Cloudflare Worker + GameRoom Durable Object |

## The vintage cube

The second cube is CubeCobra's [Vintage 6 Man Cube](https://cubecobra.com/cube/list/3b734d48-beee-4856-bcf3-7ff652da0690).
Drafting happens on CubeCobra; players paste the exported deck into the lobby.

- `src/cubes/vintage.json`: the cube's 540 cards (name + engine key), snapshotted by `python3 scripts/vintage_cube.py`.
  Cards the Hobbit cube already has keep their key, so they share one definition. New cards get Scryfall data in
  `src/cards/data-vintage.json` (`python3 scripts/card_data.py --ids scripts/vintage-ids.txt --out src/cards/data-vintage.json`).
- **Manual cards.** Every vintage card without a definition gets one from `src/cards/vintage/index.ts`: cost, types, stats,
  simple "{T}: Add" mana abilities, starting loyalty and "Add {B}{B}{B}" rituals. Players carry out the rest of the text
  with the card's Manual fixes (always shown, and open, for these cards; they can also add mana by hand). Such cards show a ✋.
  Implementing a card means registering a real definition (a batch file in `src/cards/vintage/`, imported in
  `src/cards/index.ts` before `registerVintage()` runs); the manual fallback then stops applying to it.
- **`CARD_SUPPORT.md`** lists every card the engine knows, which cubes it's in, and whether it's automated, partial or
  manual. `npm run support` regenerates it; `test/support.test.ts` fails when it's stale.
- **Importing a deck**: Deck → "Paste a deck list (CubeCobra)…" in the lobby. `src/deck-import.ts` reads CubeCobra's
  export formats (plain/MTGO text, Arena, XMage, Forge, MTGO .dek, Cockatrice); the sideboard becomes the draft pool for
  the preparation table, and a short list gets basics added up to 40 (not if it has a conspiracy). The Worker checks the
  deck against that pool. A deck that isn't 40 cards gets a warning but can still be confirmed (Advantageous Proclamation).
- **Planeswalkers.** Loyalty abilities are `loyalty(n, text, resolve)` in `src/cards/lib.ts`; the engine charges the
  loyalty and enforces once per turn at sorcery speed (`loyaltyAnyTime` for The Wandering Emperor). Damage to a
  planeswalker removes loyalty and one with none goes to the graveyard. Attackers can be sent at a planeswalker
  (`attack.at`; in the UI, pick the attacker, then click the planeswalker). `src/cards/vintage/planeswalkers.ts` has the
  automated ones; manual planeswalkers get loyalty abilities that only pay loyalty. Emblems are `PlayerState.emblems`
  (`giveEmblem`, definitions in `src/cards/vintage/emblems.ts`; 🎖️ in the UI).
- **Alternative costs** (`altCosts` in `src/engine/def.ts`): pitch spells (`exileFromHand`: Force of Will), life
  (`life`), evoke (`evoke`: sacrificed on entering), dash (`dash`), and sacrifice or discard costs (`sacrifice`, with
  `zone: 'hand'` for a discard). Phyrexian mana ({U/P}) can be paid with 2 life each: the cast action's `phyrexian`
  count says how many.
- **Keywords**: `escape` (cast from the graveyard, exiling other cards; the permanent remembers `memory.escaped`),
  `storm`, `cascade`, and ninjutsu (`ninjutsu(cost)` in `src/cards/vintage/keywords.ts`, a hand ability).
- **The monarch** (`s.monarch`, `becomeMonarch`): draws at their end step; combat damage to them takes it. 👑 in the UI.
- **The initiative** (`s.initiative`, `takeInitiative`) and the Undercity (`src/cards/vintage/initiative.ts`): taking it
  and each upkeep with it venture into the next room; combat damage to its holder takes it. Room choices are made as
  the venture resolves. 🗝️ and 🏰 in the UI.
- **Extra turns** (`s.extraTurns`, Time Walk).
- **Companions**: picked in the deck editor (a `companion:<key>` deck entry checked against its condition); in the
  game the card waits in its owner's companion zone, and the "Companion" chip by their name pays {3} to put it in hand.
- **Modal double-faced cards**: the back face can be played or cast (cast/playLand `back: true`), e.g. Witch-Blessed
  Meadow. **Day and night** (`s.dayNight`, ☀️/🌙) for daybound cards.
- **Abilities on the stack can be targeted** (Tishana's Tidebinder): each has a stand-in object (`StackItem.abilityObj`).
- `npm run test:fuzz` includes random games with decks of the automated vintage cards.
- Not yet: conspiracies are manual (Advantageous Proclamation), and so is Painter's Servant.
- Status, conventions and next steps for this work: [`VINTAGE_HANDOFF.md`](VINTAGE_HANDOFF.md).

### Two cubes, one site

`src/cubes/index.ts` lists the cubes (`vintage`, `hobbit`). Draft tables, sealed events and saved decks each record
theirs; ones from before the choice have none and are vintage (`cubeOf`). Draft and Build a deck ask which cube
(`src/client/cube-choice.tsx`).

- **Landing page and card lists** (`src/client/cube-pages.tsx`): no hash = the landing page, `#play` = the lobby, `#past` = every past game,
  `#cards` = choose a cube, `#cards=vintage` = its page (decks, best and worst cards, every card). Best and worst are
  kept in the `DeckStore` (`GET/POST /api/tiers/<cube>`). The Hobbit cube's page is still the static `hobbit.html`
  with its data in the Google Sheet; its tabs are a copy of `SiteNav`.
- **Hobbit list**: `python3 scripts/hobbit_cube.py` snapshots the sheet's newest cube version into
  `src/cubes/hobbit.json`, with estimated ratings for the bots (`hobbit-ratings.json`). Rerun it when the cube changes.

### Drafts, saved decks and the deck builder

The game client has pages beside the lobby (links at the top of each): **Draft** (`#draft`), **Decks**
(`#decks`) and **Build a deck** (`#build`).

- **Draft tables** (`worker/draft-room.ts`, one `DraftRoom` Durable Object each; logic in `src/draft.ts`).
  The host picks 2–8 seats and an optional pick timer; friends sit down from the Draft page; at the start,
  bots fill the open seats. Three packs of 15 dealt from the cube, passed left/right/left. Picks are
  asynchronous (each seat has a queue of packs). Bots pick by CubeCobra's Elo rating
  (`src/cubes/vintage-ratings.json`, written by `scripts/vintage_cube.py`) plus a pull toward their colors.
  A timed-out pick takes the bot's choice. At the end every seat's picks are saved as a deck: people's with an
  empty main deck to build, bots' built by `suggestDeck` (23 spells, 17 lands).
- **Saved decks** (`worker/deck-store.ts`, one `DeckStore` named "main"; types and checks in
  `src/saved-decks.ts`). API: `GET/POST /api/decks`, `GET/POST /api/decks/<id>`, `POST /api/decks/<id>/delete`
  (to a 30-day trash) and `/restore`. No accounts: like games, anyone can edit any deck.
- **Pages** (`src/client/`): `draft-pages.tsx`, `deck-pages.tsx` (list and one deck: curve, colors, record,
  copy as text, duplicate), `deck-builder.tsx` (pool or whole cube, filters, basics, suggest a build, paste
  a list), sharing `card-views.tsx`, `site-api.ts` and `site.css`.
- In the game lobby, saved decks appear in the deck pickers (`saved:<id>`), for you and for the computer.

### Four Deck Sealed

Draft (`#draft`) asks for a format: **Booster draft** (`#booster`, the tables above) or **Four Deck Sealed**
(`#sealed`). FDS is two players (a friend, or a bot): the cube is split into two halves; each player builds
four decks (basics free; under 40 is allowed with a warning, down to 30, the game's minimum) and locks in. A die
is rolled; each player takes that many of the other's unused cards (both choose at once), everyone reworks and
locks in again (in rework only the cards in your locked decks and the ones you stole can be used: the
rest of your unused cards are out), then the decks are paired at random and four best-of-three matches are played in a random
order, with no sideboarding at all. 2–2 → each secretly picks a deck for a one-game showdown. At the end all eight decks are saved to Decks.

- Rules: `src/fds.ts` (pure; also the bot: `botDecks`, `runFdsBot`; and `fdsView`, which hides the opponent's
  cards). Tests: `test/fds.test.ts`.
- Server: `worker/sealed-room.ts` (`SealedRoom`, one per event, migration `v4`). It creates each match game as an
  ordinary GameRoom (`/init` with an `event` id, then `/join`, or a bot seat); it starts at once. A GameRoom with an
  `event` tells it when it ends (`/game-over` with the winner) or is cancelled (the game is void and replayed);
  `/event-close` closes a room whose result was recorded by hand. Lobby keys `s:<id>`; API `/api/sealed…`.
- Client: `src/client/sealed-pages.tsx` (+ `sealed.css`): the format chooser, the event list, and one seat at an
  event: the four-deck builder (deck tabs, “All four” lists, unused/all-cards pool, number keys 1–4 send the card
  under the pointer to a deck and 0 back), the steal picker, the match board (play, or record a result by hand).
  “Back to lobby” in a match game returns to its event (`setGameReturn`/`gameReturn` in `site-api.ts`).
- Two-client check: start a local worker, then `npx tsx scripts/test-sealed.mts <port>`.

### Winston drafts

Draft → **Winston** (`#winston`): 2–4 players (default 2; bots fill open seats) share a pool (default 100
cards, from 30 up to the whole cube, set by the host). Three face-down piles of one card; on your turn you turn over pile 1: take it
(a new card from the deck replaces it) or pass (it grows by one card from the deck) and look at the next. Passing
pile 3 draws the top card of the deck blind (it shows face up on the deck for a moment, then joins your picks). Empty piles are skipped once the deck runs out; with the deck empty
you must take the last pile you have left. Picks are arranged like a booster draft's and saved as decks to build
when every card is taken; players then face each other from the lobby. The builder offers a drafted deck
(booster or Winston) only its own cards: no "Whole cube" tab.

- Rules: `src/winston.ts` (pure; bots take a pile when its rated cards are worth enough, `winstonBotTakes`).
  `winstonView` shows the pile you're looking at only on your turn, and the cards you've seen that are still
  in each pile (added cards stay hidden). Tests: `test/winston.test.ts`.
- Server: the same `DraftRoom` as booster drafts (`format: 'winston'`, `poolSize`; `m.winston` instead of
  `m.state`; message `{ t: 'winston', move: 'take' | 'pass' }`). No migration needed. No pick timer.
- Client: `DraftsPage format="winston"` (the lobby), `src/client/winston-pages.tsx` + `winston.css` (the table).
- Two-client check (also covers lobby games starting at once and Next game): `npx tsx scripts/test-winston.mts <port>`.

## Playing against a bot

In the lobby, set Opponent to Computer and pick the bot's deck. The bot takes seat 2, already confirmed.

- `src/bot/types.ts`: a `BotPolicy` gets a `BotContext` (its redacted `view`, seeded `rnd`, lazy
  `candidates()` of legal actions, `isLegal()`) and returns one Action. `decide` may be async, so a
  policy can call out to a search or a model later.
- `src/bot/driver.ts`: `chooseAction()` runs a policy for one decision and falls back to a legal move
  (pass, or the first candidate) if it errors or answers something illegal.
- `src/bot/candidates.ts`: legal moves, from `randomCandidates` sampled many times plus the simple ones.
- `src/bot/policies/`: `random` (baseline), `basic` (rule-based), `smart` (one move ahead) and `expert` (the default). Register new ones
  in `src/bot/index.ts`; they show in the lobby's Bot menu and the arena.
- `expert` (`policies/expert.ts`): in its main phases it tries sequences of up to three plays (Black Lotus, then what it
  pays for), and it answers questions (searches, discards, scry...) by playing each answer out. It does this on
  `ctx.imagined()` (`imagine.ts`): the real state with the opponent's hidden cards blanked and its own library
  reshuffled, so it never peeks (`test/bot-expert.test.ts` checks this). `position.ts` scores positions: mana from any
  permanent, card quality from the draft ratings, and what each side threatens to do in its next attack. Outside its
  main phases a play is compared with passing at the same later moment; otherwise acting always looks better, since
  passing lets the opponent draw.
- `combat.ts`: the expert's combat math. A quick estimate from power, toughness and combat keywords searches attacks
  (including splits between the player and planeswalkers) against the best blocks (including double blocks), counting
  creatures, life, the monarch, the initiative, planeswalkers and the attack back; the engine then plays out only the
  best few. `test/bot-combat.test.ts` has combat puzzles with clear right answers: add one for any silly attack or block.
- `driver.ts` stops any bot that activates the same thing more than six times in a turn (Basalt Monolith untapping itself).
- `smart`: for each legal move, `src/bot/sim.ts` fills the hidden cards of its view with blank placeholders
  (`determinize`), plays the move on to its next real decision (`simulate`; the opponent passes), and
  `src/bot/evaluate.ts` scores the board (plain weights in `WEIGHTS`). Attacks are judged against the worst
  of several ways to block. Each decision has a step budget (`STEP_BUDGET`, counted in engine steps since
  Workers don't advance the clock while code runs), with the most promising options tried first.
- `src/bot/arena.ts`: `npm run arena -- <a> <b> <games> <seed> [--save]` to compare policies (games come
  in seat-swapped pairs with the same decks and shuffle; prints decision times). `--save` writes each game as a
  training record to `logs/selfplay/`.
- `npm run versus -- expert smart --games=200 --cube=vintage` plays many games on several cores and prints the score with
  its margin of error: the way to tell whether a change helps (80 games: ±10 points, 200: ±7). Vintage decks come from
  simulated drafts (`arena-decks.ts`). Keep `smart` as it is, as the yardstick.
  To measure a change against the version it replaces: `git worktree add <dir> HEAD`, link `node_modules` into its `game/`,
  then `PREVIOUS=<dir>/game npm run versus -- expert previous`.
- `scripts/bot-room-soak.ts`: plays bot games through a local Worker (port 8789) and reports stalls.
- Server: `Meta.bot` marks the seat. `GameRoom.alarm()` plays the bot's decisions, pausing
  `BOT_DELAY_MS` before each visible move (passes are instant). The bot's mana is paid automatically
  (`autoPayFor`); it agrees to every rewind and cancel at once.
- While the other side is deciding, the client sends `sync` every ~5s of silence: the room resends the
  state if the client is behind and restarts a stalled bot; no answer makes the client reconnect.

## Game logs (training data for bots)

Every online game saves a record to the R2 bucket `hobbit-game-logs` (binding `GAME_LOGS`) at the end of
each turn and when it ends: `games/<YYYY-MM>/<game id>.json.gz`, gzipped JSON of the starting options
(full deck lists, seed, who went first), every action, the result, and which seat was a bot
(`src/gamelog.ts`). About 1 KB per game. The engine is deterministic, so `replayRecord()` rebuilds every
position, from either seat's view.

Records are deliberately unversioned. A rules change that alters the order of decisions can stop old
records from replaying; that's accepted: such games are skipped, or used up to where they break.

- `node scripts/pull-logs.mjs` (token in `game/.logs-token` or `LOGS_TOKEN=…`) downloads new and changed records into `logs/` (gitignored)
  through `/api/logs`, which needs the `LOGS_TOKEN` Worker secret (`npx wrangler secret put LOGS_TOKEN`).
- `--backfill` (once) also saves games played before logging existed, as far as the lobby still lists them.
- `npx tsx scripts/check-logs.ts` replays everything in `logs/` with the current engine and lists what broke.
- Locally, put `LOGS_TOKEN=…` in `.dev.vars` (gitignored); `wrangler dev` simulates the bucket.
- The ⚑ on the bot's lines in the game log reports a bad-looking move: the game so far, the move and a note
  go to `reports/<YYYY-MM>/<game id>-<move>.json.gz`, and `pull-logs` downloads them into `logs/reports/`.
- R2 bills writes past its free tier (Workers and Durable Objects just stop at theirs), so logs and
  reports stop saving for the month after 500,000 writes, half the free allowance (`R2_WRITES_PER_MONTH`).

## Training the learned bot

The "learned" bot is the smart bot's lookahead scoring positions with a small neural network
(`src/bot/learn/`) instead of hand-set weights. Everything below runs on your computer, not Cloudflare.

- `npm run improve -- --minutes=60` is the training loop. Each round it plays `--games=200` self-play
  games with the current best bot (`logs/selfplay/`), trains a fresh model on every recorded game
  (stopping when held-out accuracy stops improving), and plays it against the smart bot on fixed seeds.
  A model that wins more often than the best so far (and more than half its games) is copied to
  `src/bot/learn/model.json`, which ships with the app. It stops after `--patience=2` rounds without
  a better model, or at the time cap. Progress is in `logs/improve/state.json`; rerun to continue.
  The run's summary is printed and saved to `logs/improve/summary.md`.
- Reported mistakes (the ⚑) are picked up by the next `improve` run. It first downloads new games and
  reports (with the token in `game/.logs-token`, gitignored; `--no-pull` skips this). Then it plays each
  new report out from the flagged position with the best bot on both sides: the flagged move and up to
  five alternatives (tapping for mana doesn't count as one). Every move plays the same games (game k has
  the same shuffle and random seed for each), so moves are compared game by game, in batches of 20 until
  the answer is clear, up to 160 (`JUDGE` in `reports.ts`). Each report gets a verdict:
  - **confirmed**: another move wins more often by more than 2.5 standard errors, over at least 40
    games. The flagged and better moves' playout positions are saved to `logs/playouts/` and train
    with 3× weight.
  - **holds up**: no alternative is plausibly 10 or more points better.
  - **unclear**: still undecided at the cap.
  Verdicts are kept in `logs/improve/reports.json`, so a report is played out once. After training, each
  round reports how many confirmed mistakes the candidate no longer makes ("fixes N of M").
- The pieces on their own: `npm run selfplay -- --games=200 --bots=smart:smart,smart:basic`,
  `npm run train` (prints how often the model and the hand-written scoring call the winner),
  `npm run arena -- learned smart 40`.
- Positions are encoded from one player's view only (`features.ts`; tests check hidden cards don't
  leak). Changing the features means retraining: an old model refuses to load.
- The model starts from the hand-written evaluation (a direct link from it to the output) and learns
  corrections. Which card is where is left out by default (`--cards=1` puts it back): with the cube's 14
  decks the network learned to recognise the deck, which predicts the winner but not the right move, and
  it lost far more to the smart bot. Encoded positions are cached in `logs/train-cache-*.bin`.
- `npx tsx src/bot/learn/rank.ts` asks the smart and learned bots for their move on the same recorded
  positions, reports how often they agree, and plays out the disagreements (slow: about an hour).

## Supported so far

Turn structure, mulligans, priority, stack, mana (auto-pay), triggers with ordering, look-back
triggers, delayed triggers, combat keywords, extra combats, equipment, auras, ward, sagas, flicker,
modal spells, cycling, alternative and additional costs, counterspells, cost reductions, playing
cards from exile, extra land plays, storied, keyword counters, "loses all abilities", base P/T.

## Not done yet

- Choices the engine makes automatically: legend rule (keeps newest), combat damage assignment
  order, order of cards put on the bottom (Morbius).
- Live at https://mtg.reuter.casa (the old address, hobbit.reuter.casa, redirects there), a Custom Domain on the Worker set in `wrangler.jsonc` (the workers.dev address https://hobbit-cube-game.jack-collins-reuter.workers.dev also stays on; Cloudflare account Jack.collins.reuter@gmail.com's Account). The cube site is served from the same Worker at `/`, the game at `/play/`. Pushes to `main` deploy through Cloudflare Workers Builds; `npm run deploy` also works by hand. Dev tools need Node 22+ (Vite 8, Vitest 5, Wrangler 4.170); `ws` is overridden in package.json to a patched version until Wrangler picks it up.
- The main site doesn't link to it yet.
- Results are not written back to the sheet yet.
- Basic lands and tokens show as text cards (no images).

## Maintaining the engine

The useful foundation is already in place: plain serializable state, seeded randomness, one
`apply()` entry point, reusable effect helpers, scenario tests, and randomized bot games. Keep those
boundaries. A broad rewrite would make regressions harder to isolate.

The largest modules are `engine.ts` (casting, resolution, priority, combat and state-based actions)
and `client/main.tsx` (setup, board rendering, prompts, animation and interaction state). Extract
one cohesive responsibility when changing it, retaining the public API and running the relevant
scenarios plus the full suite for engine changes. Good next boundaries are targeting/mana payment
and combat in the engine; setup/lobby, card/board rendering and question prompts in the client.
Avoid introducing an elaborate framework just to make files shorter.

One concrete follow-up from this review: crew and automatic mana payment currently write
`tapped = true` directly in `engine.ts`, unlike activated tap costs and attacking, which emit a
`tapped` event. Route those actual tapping actions through the shared `tap()` helper and test
Legolas's Quick Reflexes on crew/mana creatures. Entering the battlefield tapped should remain
separate, since that is not a tapping event.

For correctness, shared rules matter more than file size. New mechanics should use typed state
and shared targeting, damage and attachment checks rather than card-specific flags and duplicate
legality checks. Give regression tests names describing interactions (control changes, zone
changes, copies, invalid targets, cleanup), not just the card's ordinary happy path. Passing bot
fuzz games proves useful consistency properties, not complete adherence to Magic's rules.

Splice now runs during casting: decisions are resumable, the full additional cost is paid before
cast/target events, and spliced text travels with spell copies. Protection from players is a typed
continuous effect shared by targeting, blocking, damage and attachment checks. See
`test/protection-splice.test.ts` for interaction tests. Existing saves use no rules version:
changing decision order can invalidate old action histories, so finish live games before deploying
this change. Versioned saves/replay fixtures are a worthwhile next improvement.

### Preparing an online deck

**A game starts as soon as both seats are filled, with the decks as brought: there is no
pre-game sideboarding** (Joe, 2026-12-09). The lobby asks before you sit down with a deck that isn't 40 cards;
a saved deck's companion comes along as its `companion:<key>` entry. After an online game, **Next game
(sideboard)** (`nextGame` message, `GameRoom.makeNextGame`) makes a rematch with the same players and decks
whose room has `sideboarding` set: that room opens the preparation table below. Four Deck Sealed games never
offer it (their event starts the next game).

The preparation table (rematches only): sideboard is above the deck;
players drag cards into columns or click a card to move it between deck and sideboard; confirming fewer than 40 cards asks first. The initial columns use mana value.
Basic lands have +/− controls. Any size from 1 card is accepted (a warning only), validated on the Worker
against the seat’s original pool and unlimited basics. Both seats must confirm before the game starts.
A confirmed player can choose Edit deck until the other player confirms. Ongoing games are unchanged.

`src/client/deck-editor.tsx` and its CSS contain this screen; `src/preparation.ts` contains shared
validation and protocol types. Unconfirmed arrangements are saved per room/seat in local storage;
confirmed decks and readiness are saved in the Durable Object and survive reconnects.
Main decks and sideboards come from the same Google Sheets catalog. The lobby loads `/api/catalog`
on opening, on window focus, and once a minute while open. The existing Lobby Durable Object caches
one validated copy for five minutes; it retains the last good copy on failure and falls back to
`src/deck-catalog.json` on first-run failure. Failed refreshes also back off for five minutes. There
are no scheduled fetches or R2 writes for this catalog. The UI indicates when it is using a saved copy.
New seats are resolved against this server catalog, including sideboards. A changed deck revision is
rejected rather than silently substituting a different pool. Seated players keep their saved pool,
and ongoing games keep their original deck lists. Decks containing unavailable cards remain visible
but disabled. Opponents never receive your prepared private pool.

`npm run sync:catalog` updates the checked-in snapshot from Sheets (or `-- --input=<file>` from a
saved response). Arena, self-play and training read the local snapshot and never fetch Sheets.

Run `npx vitest run test/preparation.test.ts` for validation tests. For two-client protocol coverage,
start `npx wrangler dev --port 8788 --persist-to /tmp/hobbit-editor-test` after building, then run
`node --experimental-websocket scripts/test-preparation.mjs`. This creates disposable local rooms only.

The preparation sidebar shows the selected card above counts of lands/nonlands, printed colored mana symbols (hybrid symbols count
for each color), and land sources. `src/client/deck-stats.ts` uses the engine's mana ability data;
fetch lands count only for basics present in the deck. Conditional sources are separate `+N`
counts, deduplicated per land/color. Nonland mana and Treasure generation are not included yet.
