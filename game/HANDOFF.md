# Handoff: Hobbit Cube game (rules engine + online play)

Context for picking this work up in a new session. Architecture details are in `README.md`; this file is
about where things stand, how the owner likes to work, and the traps.

## What this is

- A deterministic Magic rules engine for the cards in the Hobbit Cube, plus a Preact client and a Cloudflare
  Worker for two-player online games.
- Lives in `game/` on the local branch **`rules-engine`** (never pushed to GitHub; ~160 commits).
- The rest of the repo is the cube site (`src/page.html` → `index.html` via `build.py`, `cube.html`,
  `draft.html`), served by GitHub Pages from `main`.
- Live game: https://hobbit-cube-game.jack-collins-reuter.workers.dev (Worker `hobbit-cube-game` on the
  owner's personal Cloudflare account; wrangler is logged in on this Mac).

## Rules for working here (from the owner)

- Commit locally on `rules-engine` whenever it makes sense. **Never push or deploy without asking first**,
  each time.
- `gh` has two accounts. Leave **`jackreuter-vs`** active; switch to `jackreuter` only for a site push to
  `main`, then switch back.
- Never type card stats from memory: they come from `src/cards/data.json` (built by
  `scripts/card_data.py` from Scryfall).
- The owner playtests and sends screenshots with short notes; expect lots of small UI/layout iterations and
  rules questions. Answer rules questions with the actual rule (and check the engine matches it).

## Commands (run in `game/`)

| What | Command |
| --- | --- |
| Tests (~500, includes bot fuzz games; takes 2+ min, run in background) | `npx vitest run` |
| Typecheck app + worker | `npx tsc --noEmit -p . && npx tsc --noEmit -p worker` |
| Client dev server (port 5174) | preview launch config `game` (`npm run dev`) |
| Local worker with online play (port 8787) | preview launch config `worker` (`npm run worker`) |
| Deploy (ask first) | `npm run deploy` |

Launch configs are in `../.claude/launch.json`. To test online locally: "Create online game" in one tab,
then "Join game" on that game in a second tab. HMR often fails on card defs (duplicate registration),
so reload the page after engine/card edits.

## Code map

- `src/engine/` — `engine.ts` (`apply(state, player, action)`, steps, casting, combat, SBA, specials),
  `state.ts` (zones, `chars()` layer system, `emit()` trigger dispatch), `effects.ts` (damage, life,
  counters, phasing...), `abilities.ts` (`activatedOf`: printed + granted abilities), `legal.ts` (bot moves
  for fuzz tests), `types.ts`, `def.ts` (card definition schema), `manual.ts` (manual fixes).
- `src/cards/` — card definitions by batch (`cube1.ts`, `cube3.ts`, `nov1b.ts`, ...), helpers in `lib.ts`,
  token art wiring in `index.ts`. Card keys are the site's card ids (e.g. `ltr-129`).
- `src/client/` — `main.tsx` (all UI), `logic.ts` (menus, auto-pass, quick mana), `controller.ts`
  (online/local controllers, lobby API), `style.css`.
- `worker/index.ts` — GameRoom and Lobby Durable Objects, seats/presence, past results.
- `test/` — vitest; `cardkit.ts` and `helpers.ts` have the scenario helpers; `partials.test.ts` covers the
  recently completed cards.

## Current state (2026-11-25)

- **Every cube card is fully automated**: `grep -rn "partial:" src/cards` returns nothing. The last seven
  (Barrow-Blade, Dáin's attack tax, Courageous Resolve, Fell Beast's Shriek with goad + splice, Legolas's
  Quick Reflexes with split second, Galadriel's Dismissal with real phasing, Brigid transforming) landed in
  the latest commits, with tests.
- New engine pieces from the last stretch: `'phased'` zone, `tapped` events, splice (offered right after
  casting an instant/sorcery, like conspire), goad (`memory.goadUntil`), protection (`memory.protTurn`),
  fateful hour turn flags, "loses all abilities" (`memory.noAbilitiesTurn`), a `main1` step event,
  simultaneous-death look-back (rule 603.10a), Brigid's back face registered as def `ecl-7b` (transform =
  swapping `o.def`).
- Recent UI work: lobby with Join / Join as / Past games, full-height table with tucked hands, Rackham art,
  damage-assignment tickers on cards, a much louder life-change animation, equipment stacking fixes,
  pile alignment (your piles bottom-aligned, opponent's top-aligned).

## Known gaps / ideas not done

- Game results are not written back to the Google Sheet.
- The main site doesn't link to the game yet.
- Protection from Courageous Resolve is approximated (hexproof + unblockable + damage prevention); it
  doesn't stop Auras/Equipment from attaching.
- Splice copies only the spliced card's effect with no targets (fine for Fell Beast's Shriek, the only
  splice card).
- Layout is tuned around ~1024×768 and larger; on short windows a crowded opponent half spills up under
  the opponent's hand rather than over the phase bar.
