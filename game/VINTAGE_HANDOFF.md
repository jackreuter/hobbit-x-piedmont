# Handoff: the vintage cube (branch `vintage-cube`)

For an agent picking up the vintage cube work. Read this first, then `README.md` § "The vintage cube"
(architecture) and `HANDOFF.md` (Jack's notes on the engine as a whole: commands, code map, traps).

## What this is and who's who

- **Jack** owns this repo and the Hobbit Cube game (a deterministic Magic rules engine in `game/`, a
  Preact client and a Cloudflare Worker). **Joe** is adding CubeCobra's
  [Vintage 6 Man Cube](https://cubecobra.com/cube/list/3b734d48-beee-4856-bcf3-7ff652da0690) (540 cards) to it.
- Joe's decisions:
  - Hard-code this one cube; no multi-cube loader.
  - Drafting stays on CubeCobra; the game only imports exported deck lists.
  - Nothing is cut: every card should eventually work (initiative, conspiracies, Booster Tutor and so on).
  - Joe chose to leave two cards manual for good: **Advantageous Proclamation and Painter's Servant**.
- All work is on the local branch **`vintage-cube`** (about 25 commits ahead of `main`).

## Rules (important)

- **Never push or deploy without asking Joe first.** A push to `main` deploys the live site
  (hobbit.reuter.casa) through Cloudflare Workers Builds. Nothing on this branch has been pushed.
- Commit locally after each verified step: typecheck, fast tests and the cube fuzz all green.
  Commit messages end with a `Co-Authored-By:` line.
- Don't type card stats from memory. Card data comes from `src/cards/data-vintage.json` (Scryfall).
  Check a card's text there before implementing it, and also check its `keywords`, which are sometimes
  incomplete (Blightsteel's data was missing infect, for example).
- Joe isn't reading the code closely, and Jack may inherit it someday. Keep core-engine changes small and
  general, put card-specific logic in card files, and avoid slowing the engine down.

## Where things stand (2026-12-08, after batch 10)

`npm run support` regenerates `CARD_SUPPORT.md`. Vintage: **439 automated, 99 partial, 2 manual** of 540.

- **Manual on purpose (2):** Advantageous Proclamation, Painter's Servant. Nothing else is manual.
- **Chaos Orb uses Joe's house errata:** "{1}, {T}: Destroy target permanent. Then destroy Chaos Orb." (no flipping).
- **Partial (99):** each has a `partial:` note in its definition (and in `CARD_SUPPORT.md`) saying what
  players do by hand. Joe wants these automated where it's reasonable (skip only the genuinely hard ones). Plan,
  grouped so one engine piece fixes several cards:
  1. Emblems (Dack, Teferi, Tezzeret, Wrenn and Six, Kaito, Nissa).
  2. Quick fixes: missing creature types, Green Sun's Zenith shuffle, persist, battle cry, "must attack",
     **Questing Beast's "combat damage can't be prevented"** (it matters: protection from Mother/Giver of Runes
     prevents damage).
  3. Companions (Lurrus, Lutri, Zirda).
  4. Smaller mechanics: splice, overload, retrace, eternalize, miracle, crew, saddle, emerge, improvise, ward, warp.
  5. Targeting abilities on the stack (Tidebinder, Redirect Lightning, Ertai): the biggest engine change.
  - Springheart Nantuko is partial only because a bestowed spell still counts as a creature spell on the stack.
- Batch 10 (`batch10.ts`) added the last manual cards and these general pieces:
  - Kicker {X} (`kicker.x`); plot (`plot()` in `keywords.ts`, via the new `ActivatedDef.special`: a special
    action that skips the stack); bestow (`bestow()` in `keywords.ts`, altCosts `bestow` in the engine);
    Class levels (`classLevelUp()` in `batch10.ts`); `animate()` in `state.ts` (becomes a P/T creature with no
    duration); `CardDef.grantsActivated` ("planeswalkers you control have ...").
- **Not checked in a real browser yet:** Citadel's face-up top library card (`Piles` in `src/client/main.tsx`),
  Booster Tutor's 15-card pick, the deck-size warning, and batch 10's menus (Kicker X, plot from hand, bestow).
  All are covered by tests only.
- `test/vintage-manual.test.ts` now uses a test-only manual copy of Pillage the Bog (`test-manual-pillage`).
- Test gotchas met in batch 10: `scenario()` starts on turn 3 and doesn't mark token defs as tokens (use
  `makeTokens`); calling `destroy()` directly skips state-based actions (use a real action); `passUntil` stops
  at questions, so `settle` them.

## How to add a card (the pattern every batch follows)

1. Look the card up: `python3 -c "import json;d=json.load(open('src/cards/data-vintage.json'));print(d['<key>'])"`.
   Keys are listed in `src/cubes/vintage.json`. Manual cards are listed in `CARD_SUPPORT.md`.
2. Add `vintageCard('<key>', { ... })` to a batch file in `src/cards/vintage/` (`batch10.ts` is the newest; start
   a `batch11.ts` and add `import './vintage/batch11'` in `src/cards/index.ts` after `batch10`). Each batch
   ends with `register(...BATCHN)`.
   - `vintageCard` merges in the simple "{T}: Add" mana abilities parsed from the card's text, so **your
     `activated` abilities come after them** (in tests the first non-mana ability is often index 1).
   - Mark anything not fully automated with `partial: 'what players do by hand'`.
   - Back faces are separate defs: `card('<key>b', { frontFace: '<key>', ... })`.
   - Tokens are defs with `token: true`; check that the key isn't already used (`grep -rn "token-<name>" src/cards`).
3. Add a test to a `test/vintage-batchN.test.ts`. Use `scenario({ p0: { battlefield, hand, graveyard, library } })`,
   `cast`, `activate`, `settle(state, answers)` and `on/inZone/count` from `test/cardkit.ts` and `test/helpers.ts`.
   Notes:
   - `scenario` places permanents without their entry effects (no counters when entering, no ETB triggers).
   - `settle` answers questions with `defaultAnswer` unless you pass answer functions. Optional searches and
     "up to" choices default to choosing nothing, so pass something like
     `(q) => q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q)`.
   - An ETB trigger's targets can't be passed in the cast action; answer them through `settle`.
4. Verify, then commit:
   ```
   npm run support                      # regenerate CARD_SUPPORT.md (test/support.test.ts fails if stale)
   npx tsc --noEmit
   npm run test:fast                    # ~820 tests, a few minutes
   npx vitest run test/fuzz.test.ts -t "vintage cube|planeswalker-heavy|two-color cube"
   ```
   `test/vintage-manual.test.ts` and `test/planeswalkers.test.ts` use still-manual cards as examples. When you
   automate one of those cards, swap the example (or build one with `manualCard(key)`; see those files).

## Engine pieces added for the vintage cube (where to look)

Mostly in `src/engine/engine.ts`, `state.ts`, `effects.ts`, `def.ts` (the `CardDef` hooks are documented there).

- **Planeswalkers:** `loyalty()` in `src/cards/lib.ts`. **Alternative costs:** `altCosts` (pitch, evoke, dash, life,
  sneak). **Keywords** in `src/cards/vintage/keywords.ts`. The monarch, the initiative and the Undercity,
  extra turns, DFCs and transforming (`transform.ts`).
- **Protection** from colors and from players: `src/engine/protection.ts`. Also shroud, infect (poison
  counters; -1/-1 counters on creatures), shadow, energy (`PlayerState.energy`), stun counters, and
  converge/sunburst (`extra.converge`).
- **Clones:** `becomeCopy()` in `state.ts`. The object reverts when it leaves the battlefield. If
  `memory.copyUntilEot` is set, it also reverts in the cleanup step (Shifting Woodland).
- **Permission hooks on `CardDef`:**
  - Playing cards from other zones: `graveyardPermission` (Lurrus and similar), `grantsEscape` (Underworld Breach),
    `playsFromLibraryTop` (Bolas's Citadel; `libraryTopPermit()`; `src/engine/view.ts` reveals that card to its owner).
  - Restrictions: `locksActivations`, `oneSpellPerTurn`, `opponentsCantCastOnYourTurn`, `makesEnterTapped`,
    `exilesUncastCreatures`.
  - Replacements: `voidsOpponentGraveyards` (Dauthi Voidwalker), `stealsOpponentDraws` (Hullbreacher).
  - `removesAbilities`.
- **The stack:** `stackItemSpecs(item)`, `stackItemLabel()` and `changeSingleTarget()` (Redirect Lightning) are in
  `engine.ts`. `counterItem()` and `stackItemFor()` are in `effects.ts`.
- **Hidden information:** the server sends each player `redact(state, player)` from `src/engine/view.ts`. Anything
  new that reveals cards has to be added there.
- **Bots** pick moves from `src/engine/legal.ts`. **Client menus** come from `src/client/logic.ts` (`menuFor`,
  `playableCards`). A new way to play a card needs all three: the engine, `legal.ts` and `logic.ts`.

## Known limitations / good next steps

- **Abilities can't be targeted** (a `Target` is a player or an object). Tidebinder and Redirect Lightning
  choose abilities on the stack as they resolve instead. Real ability targets would need a new `Target`
  kind that the client, bots and `targetLegal` all handle.
- **Bundle size:** the client grew from ~161 KB to ~265 KB gzipped, because every vintage card definition and
  its data are bundled. Loading the vintage cards only when a game uses them would fix it. Do this before
  proposing the branch to Jack.
- **Fuzz timeouts:** the long fuzz tests (`npm run test:fuzz`; "every ready deck", "random bots finish 30 games",
  "two-color cube") take 90–115 s against a 120 s limit. They time out when the machine is busy. On `main`
  they're just as slow: it's not a regression, and they pass when run alone.
- **Merging:** Joe's plan is to keep this local for now. Later he may talk to Jack about a small engine-only PR
  first. Core-engine changes total about 400 lines; the rest is new files.
- Emblems and companions aren't modelled. Conspiracies are manual.
