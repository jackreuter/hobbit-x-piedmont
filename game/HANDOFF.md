# Handoff: Hobbit Cube game (rules engine + online play)

Context for picking this work up in a new session. Architecture details are in `README.md`; this file is
about where things stand, how the owner likes to work, and the traps.

> Working on the vintage cube (branch `vintage-cube`)? Start with [`VINTAGE_HANDOFF.md`](VINTAGE_HANDOFF.md).

## What this is

- A deterministic Magic rules engine for the cards in the Hobbit Cube, plus a Preact client and a Cloudflare
  Worker for two-player online games.
- Lives in `game/` on the local branch **`rules-engine`** (never pushed to GitHub; ~160 commits).
- The rest of the repo is the cube site (`src/page.html` → `hobbit.html` via `build.py`, `cube.html`,
  `draft.html`), served by GitHub Pages from `main`.
- Live site + game: https://hobbit.reuter.casa (also https://hobbit-cube-game.jack-collins-reuter.workers.dev; Worker `hobbit-cube-game` on the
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

## Site layout and deploys

- One Worker serves everything: the app (landing page, lobby, drafts, decks, card lists) at `/`, with its files under
  `/play/` (Vite `base`; old `/play/` links still work), the Hobbit cube's pages beside it (repo-root `hobbit.html`,
  `cube.html`, `draft.html`, `cards.json`, `art/`, `data/`, copied in by `scripts/site.mjs`), and the API at `/api/*`. GitHub Pages is no longer the host.
- Cloudflare Workers Builds is connected to the GitHub repo: **every push to `main` deploys** (root
  directory `game`, build `npm run build`, deploy `npx wrangler deploy`). So a push to `main` is a release:
  ask before pushing.

## Commands (run in `game/`)

| What | Command |
| --- | --- |
| Fast tests (535 scenario/smoke tests; seconds) | `npm run test:fast` |
| Full tests (551, includes bot fuzz games; ~9 min, run in background) | `npm test` |
| Bot fuzz games only | `npm run test:fuzz` |
| Typecheck app + worker | `npx tsc --noEmit -p . && npx tsc --noEmit -p worker` |
| Client dev server (port 5174, game at `/play/`) | preview launch config `game` (`npm run dev`) |
| Local worker with online play (port 8787) | preview launch config `worker` (`npm run worker`) |
| Deploy (ask first) | push to `main` on GitHub (Cloudflare Workers Builds deploys it), or `npm run deploy` by hand |

UI check without playing to a position: on the dev server, `window.__mountGame(controller)` shows any game.
Build a state in the page console (import the engine modules by the exact `?t=` URLs listed in
`performance.getEntriesByType('resource')`, or registration throws "duplicate card def"), wrap it in
`new LocalController(new Session({ opts, actions: [] }, state))`, mount it, then drive it with `ctl.act(...)`.

Routine UI/lobby releases: fast tests, typecheck, build, and a visual check. Do not block
these deployments on the exhaustive bot tournament. Run the full suite for engine/card
behavior changes or broad rules refactors. Worker/protocol changes also need relevant
two-client checks (see README).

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

- Every stored card has a registered definition, but **not every ability is correctly implemented**.
  The [2026-11-25 audit](CARD_AUDIT.md) records a complete definition ledger, source-review notes,
  and 12 isolated failing correctness reproductions. Absence of `partial:` markers is not evidence
  of full automation. Read the audit before claiming a card/mechanic is complete.
- New engine pieces from the last stretch: `'phased'` zone, `tapped` events, splice (chosen during
  casting through a resumable task), goad (`memory.goadUntil`), protection (typed continuous effects),
  fateful hour turn flags, "loses all abilities" (`memory.noAbilitiesTurn`), a `main1` step event,
  simultaneous-death look-back (rule 603.10a), Brigid's back face registered as def `ecl-7b` (transform =
  swapping `o.def`).
- Recent UI work: lobby with Join / Join as / Past games, full-height table with tucked hands, Rackham art,
  damage-assignment tickers on cards, a much louder life-change animation, equipment stacking fixes,
  pile alignment (your piles bottom-aligned, opponent's top-aligned).

- Protection from players now uses `protection.ts` for targeting, blocking, damage prevention and
  attachment legality. Opposing Auras go to the graveyard and opposing Equipment detaches as SBAs;
  the protected players are fixed when the effect resolves, even if the creature changes controller.
- Splice is an additional casting cost, not a trigger. `StackItem.splices` stores the added definitions
  and modes; `spells.ts` supplies the ordered text and combined target specifications for resolution
  and copies. Multiple cards, target legality/fizzling, ordering, and free casts are covered by
  `test/protection-splice.test.ts`. Interactive splice uses automatic mana payment, as before.
- Deployment consideration: splice now changes the action/question sequence. Old action histories
  containing splice decisions are not guaranteed to replay, and old snapshots with a pending
  `special: splice` are unsupported. Finish existing games before deploying; future rules changes
  would benefit from an explicit saved-game rules version.

- Phone layout: `src/client/portrait.css` (loaded after `style.css`) restyles the table for phones held upright,
  `(max-width: 600px) and (orientation: portrait)`; desktop is untouched. Two behaviours in `main.tsx` use the
  same query: tapping a graveyard/exile opens a stacked viewer (`PileViewer`), and the phase bar scrolls to
  the current step. Landscape phones and the lobby/deck editor have no phone styling yet.
- Phone testing page (dev server only): `/play/mockup-portrait.html` mounts a made-up mid-game board, or a
  real hot-seat game with `?real=<deck id>,<deck id>&seed=N`. In the console, `bot(n, until)` plays random
  moves to jump ahead and `audit()` lists buttons/cards that are off-screen or covered. Use a phone viewport.

## Known gaps / ideas not done

- Crew and automatic mana payment directly set `tapped` without emitting a `tapped` event;
  centralize these through `tap()` and add Quick Reflexes interaction tests in a follow-up.
- Game results are not written back to the Google Sheet.
- The main site doesn't link to the game yet.
- Layout is tuned around ~1024×768 and larger; on short windows a crowded opponent half spills up under
  the opponent's hand rather than over the phase bar.
