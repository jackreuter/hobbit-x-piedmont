# Handoff: the vintage cube (branch `vintage-cube`)

For an agent picking up the vintage cube work. Read this first, then `README.md` § "The vintage cube"
(architecture) and `HANDOFF.md` (Jack's notes on the engine as a whole: commands, code map, traps).

## Who's who

- **Jack** owns this repo and the Hobbit Cube game: a deterministic Magic rules engine in `game/`, a Preact
  client and a Cloudflare Worker.
- **Joe** is adding CubeCobra's [Vintage 6 Man Cube](https://cubecobra.com/cube/list/3b734d48-beee-4856-bcf3-7ff652da0690)
  (540 cards) to it. The card list in `src/cubes/vintage.json` matched the live cube on 2026-12-08.
- All the work is on the local branch **`vintage-cube`** (about 60 commits ahead of `main`; nothing pushed).

## Joe's decisions

- Hard-code this one cube; no multi-cube loader. Drafting stays on CubeCobra; the game imports exported deck lists.
- Every card should work. Two stay manual for good: **Advantageous Proclamation** and **Painter's Servant**.
- **Chaos Orb uses a house errata:** "{1}, {T}: Destroy target permanent. Then destroy Chaos Orb." (no flipping).
- **Companions** are picked in the deck editor; in the game a "Companion" chip by your name pays {3} to put it
  into your hand.
- **The Mightstone and Weakstone** doesn't need to meld (its partner, Urza, Lord Protector, isn't in the cube).
- **Booster Tutor**'s booster is 15 random cards from the cube list.
- **Time Vault** asks "skip your next turn?" at the cleanup step just before that turn (the engine has no decision
  point at the start of a turn). Fine for now; revisit if something odd comes up.
- **Necromancy** cast at instant speed: it and its creature are sacrificed directly in the cleanup step (this
  engine gives no priority in cleanup). Joe likes this simplification.
- **Chain of Smog** must allow copying it on yourself many times (the Witherbloom Apprentice combo). It does:
  each copy asks the discarding player; the offer defaults to "don't copy" so automatic answers can't loop.

## Rules (important)

- **Never push or deploy without asking Joe first.** A push to `main` deploys the live site
  (hobbit.reuter.casa) through Cloudflare Workers Builds.
- Commit locally after each verified step: typecheck, fast tests and the cube fuzz all green.
  Commit messages end with a `Co-Authored-By:` line.
- Don't type card stats from memory. Card data comes from `src/cards/data-vintage.json` (Scryfall). Check a card's
  text there first, and its `keywords`, which are sometimes incomplete. Missing data (like a back face) comes from
  Scryfall too: fix `scripts/card_data.py` so a refresh keeps it.
- Joe isn't reading the code closely, and Jack may inherit it. Keep core-engine changes small and general, put
  card-specific logic in card files, and don't slow the engine down (time the long fuzz test before and after).

## Status (2026-12-08)

`npm run support` regenerates `CARD_SUPPORT.md`. Vintage: **536 automated, 2 partial, 2 manual** of 540.
The partial ones are Booster Tutor and The Mightstone and Weakstone (both accepted, see above). 945 fast tests pass.

## Drafts, saved decks, deck builder (added 2026-12-08)

Joe asked for a draft table on the site (CubeCobra's draft is slow and can't add basics), a deck builder and
deck pages. Decisions: humans plus bots fill empty seats; decks stored on the server and shared; vintage cube
only (Jack's Hobbit cube pages untouched); optional pick timer set by the host. README § "Drafts, saved decks
and the deck builder" has the map. Tests: `test/draft.test.ts`. Not yet: no draft review/replay of picks (the
`log` is stored in each DraftRoom's state but not shown), no deck stats beyond curve/colors/types, no accounts.
Wrangler migration `v3` adds the `DraftRoom` and `DeckStore` classes; deploying it is a one-way step.

## Next steps

1. **Play-test in a browser.** Everything below is covered by tests but has never been clicked through:
   - Abilities on the stack as targets (Tishana's Tidebinder, Redirect Lightning, Ertai): click them on the stack.
   - Aang airbending a spell; tapping creatures/artifacts for waterbend; improvise for Kappa Cannoneer.
   - Deck editor's companion picker; the in-game Companion chip; Channel's "1 life → {C}" button; the ☀️/🌙
     day/night icon; the 🎖️ emblem badge.
   - Modal double-faced cards: "Play Witch-Blessed Meadow", "Cast The Sensational She-Hulk".
   - Mana pickers: Wizard's Rockets ("Mana k of N"), Urza's tap-an-artifact pick.
   - Prompts: Time Vault's skip, retrace's land discard, Galvanic Discharge's energy, escalate discards, Kicker X,
     plot from hand, bestow; Bolas's Citadel's face-up top card, Booster Tutor's pick, the deck-size warning.
2. **Bundle size.** The client is ~298 KB gzipped (it was ~161 KB before the vintage cube), because every vintage
   definition and its data are bundled. Load the vintage cards only when a game uses them. Do this before
   proposing the branch to Jack.
3. **Merging.** Joe plans to talk to Jack later, perhaps starting with an engine-only PR. `git diff --shortstat
   main..vintage-cube -- src/engine` is about 1,300 added lines; the rest is mostly new card and test files.

## Known approximations

- Time Vault and Necromancy timing (see Joe's decisions).
- Tamiyo, Collector of Tales works through `discard()`/`sacrifice()`/`sacrificeQuiet()`: card code that moves a card
  from hand to graveyard any other way would get past her.
- Improvise and waterbend mana is restricted, so autopay doesn't use it: players tap those artifacts/creatures
  while paying.
- Wizard's Rockets offers X = 1 to 8.
- The Sensational She-Hulk's mana value is 6 even after Jennifer Walters transforms into it.
- Conspiracies (Advantageous Proclamation) are manual; emblems have no card image, just the 🎖️ badge.
- The long fuzz tests ("two-color cube", "every ready deck", "random bots finish 30 games") take 90–125 s against a
  120 s limit and time out when the machine is busy. Rerun one alone before suspecting a regression; compare
  against the previous commit (`git stash -u`, rerun, `git stash pop`).

## How to add or change a card

1. Look the card up: `python3 -c "import json;d=json.load(open('src/cards/data-vintage.json'));print(d['<key>'])"`.
   Keys are in `src/cubes/vintage.json`.
2. Definitions live in `src/cards/vintage/` (by theme, plus `batch2.ts`…`batch10.ts`; `emblems.ts` and
   `keywords.ts` hold shared pieces). Fix a card in the file that defines it; put a new one in a new batch file
   imported in `src/cards/index.ts` after `batch10`. Each file ends with `register(...)`.
   - `vintageCard` merges in the simple "{T}: Add" mana abilities parsed from the card's text first, so **your
     `activated` abilities come after them** (the first non-mana ability is often index 1).
   - Mark anything not fully automated with `partial: 'what players do by hand'`.
   - Back faces are separate defs: `card('<key>b', { frontFace: '<key>', ... })` (modal DFC backs too).
   - Tokens are defs with `token: true`; check the key isn't taken (`grep -rn "token-<name>" src/cards`).
3. Add a test. Recent ones: `test/vintage-quickfixes.test.ts`, `vintage-emblems`, `vintage-mana`, `vintage-batch11`,
   `vintage-mdfc`, `vintage-companion`, `vintage-last`. Use `scenario`, `cast`, `activate`, `settle`, `on`, `inZone`
   from `test/cardkit.ts` and `test/helpers.ts`.
4. Verify, then commit:
   ```
   npm run support                      # regenerate CARD_SUPPORT.md (test/support.test.ts fails if stale)
   npx tsc --noEmit && npx tsc --noEmit -p worker
   npm run test:fast                    # ~945 tests, a minute or two
   npx vitest run test/fuzz.test.ts -t "vintage cube|planeswalker-heavy|two-color cube"
   ```

### Test gotchas

- `scenario()` starts on turn 3, places permanents without entry effects (no ETB triggers, no counters: a
  planeswalker has 0 loyalty and dies at once), and doesn't mark token defs as tokens (use `makeTokens`).
- `settle(state, answers)` uses each answer once, in order, then defaults (yes to yes/no, nothing for "up to").
  Pass `Array(n).fill(fn)` to answer every question the same way.
- Calling `destroy()` directly skips state-based actions (and the triggers they cause); use a real action (Chaos Orb is handy).
- `passUntil` stops at questions (`settle` them); `on()` throws when the card is missing.
- Give the other player priority (`act(s, 0, { type: 'pass' })`) before they cast; sorceries need their own turn.
- `test/vintage-manual.test.ts` uses test-only manual copies (`test-manual-pillage`, `test-manual-woodland`), and
  `test/planeswalkers.test.ts` uses `manualCard(KAITO)`: no cube card is manual by accident any more.

## Where things are in the engine

Mostly `src/engine/engine.ts`, `state.ts`, `effects.ts`, `abilities.ts`, `protection.ts`, with the hooks documented
on `CardDef`/`ActivatedDef`/`TargetSpec` in `def.ts` and on `GameState`/`PlayerState`/`StackItem`/`MayPlay` in
`types.ts`. A new way to play a card needs the engine, the bots (`src/engine/legal.ts`) and the client menus
(`src/client/logic.ts`: `menuFor`, `playableCards`). Anything that reveals hidden cards goes through
`redact()` in `src/engine/view.ts`.

- **Casting and costs:** `altCosts` (pitch, evoke, dash, life, sneak, `bestow`, overload, `reduceBySacrifice` for
  emerge), `kicker` (`multi`, `x`), `castingCost`/`canPayCastingCost` (get the mode: escalate), `spliceOnto`,
  `miracle`, `improvise`, phyrexian mana, `flashIf`, `extra.notSorceryTiming`, `PlayerState.spellsCast`.
  Modal double-faced cards: `modalBack`/`modalFace`, cast/playLand `back: true` (`useBackFace`).
- **Special actions** (no stack): `ActivatedDef.special(s, p, extra, sourceId, targets)`: plot (`plot()`),
  companions (COMPANION_ABILITY, the 'companion' zone, `companion:<key>` deck entries), prepare (`castSpellCopy`).
- **Mana:** `mana.colors` + `manaColorsOf()` (Chrome Mox, Squandered Resources), `mana.combo` (N colors, action
  `colors`), basic land types' mana abilities (`activatedOf`), `extraManaOnTap`, `CostSpec.tapOther`, restricted mana
  (`improvise`, `waterbend`, and `haste`, a rider for Arena of Glory), Channel's `channel` action.
- **Costs of abilities:** `abilityDiscount` (discounts and taxes, never below one mana), `costReduction`, `waterbend`,
  `tapIgnoresSickness`.
- **Zones and permissions:** `graveyardPermission` (`mark`: Serra Paragon), `grantsEscape`, `grantsRetrace`
  (`retraceOf`/`retracing`), `playsFromLibraryTop`, `MayPlay` (`free`, `fromTurn`, `extraCost`, `costInstead`,
  `rogueTurnsOnly`), Yawgmoth's Will (`turnFlags yawgWill:<p>` in `graveyardCost()` and `moveObject`),
  `shufflesInsteadOfGraveyard`, `memory.held` (cards that return when their exiler leaves: **don't** use it for
  permanent exiles), Palace Jailer's `memory.jailer`.
- **Protection and targeting:** `protection.ts` (`protectionFromTypes`: card types, 'everything', 'colored spells';
  `kindOfSource`; `targetLegal`/`targetCandidates` take `casting`), `PlayerState.protectedFromEverything`,
  `damageCantBePrevented`, shroud, `blocksOnly`, `blockRestriction`, `mustAttack`/`mustAttackers()`.
- **The stack:** abilities have stand-in objects (`StackItem.abilityObj`; `pushAbility`, `dropStandIn`,
  `abilityItemFor`) so `TT.ability`/`TT.spellOrAbility` can target them; `TT.spell` refuses them. `copyStackItem`
  (emits a `copy` event: magecraft), `chooseNewTargets`, `changeSingleTarget`, `counterItem`, `stackItemFor`.
  `whileResolving`/`asCost`/`shieldedFromOpponent` (Tamiyo).
- **Characteristics:** `chars()` in `state.ts` (bestowed spells are Auras on the stack; `animate()`,
  `memory.setColors`, `memory.protectedFromOpponents`, `becomeCopy` with `memory.copyUntilEot`), emblems'
  statics, `CardDef.protection`, `wardLife`.
- **Turn structure:** extra turns, `skipTurnToUntap`/`skipNextTurn` (Time Vault), day and night (`dayNight`,
  `setDayNight`, `daybound`/`nightbound`), DelayedTrigger `at: 'main'` (Mana Drain), `memory.sacrificeAtCleanup`,
  the declareBlockers `step` event (fires once blocks are known), extra combats, Comet's `extraLoyalty`.
- **Players:** `emblems` (`giveEmblem`, `emblems.ts`), `energy`, `poison`, `noLifeGain`, the monarch, the initiative.
- **Data:** `scripts/card_data.py` (Scryfall; stores transform and modal DFC back faces as `<key>b`),
  `scripts/vintage_cube.py` (the cube list from CubeCobra).
