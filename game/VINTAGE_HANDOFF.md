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

## Where things stand (2026-12-08, end of day)

`npm run support` regenerates `CARD_SUPPORT.md`. Vintage: **536 automated, 2 partial, 2 manual** of 540.

- **Manual on purpose (2):** Advantageous Proclamation, Painter's Servant. Nothing else is manual.
- **Chaos Orb uses Joe's house errata:** "{1}, {T}: Destroy target permanent. Then destroy Chaos Orb." (no flipping).
- **Joe's decisions today:** companions are picked in the deck editor (done); The Mightstone and Weakstone's meld is
  left alone (Urza, Lord Protector isn't in the cube); Time Vault's skip prompt at the previous cleanup is OK for now;
  Chain of Smog must support copying it on yourself many times (with Witherbloom Apprentice) — it does, and
  magecraft now triggers on copies.
- **Partial (2), both accepted by Joe:** Booster Tutor (our booster is 15 random cube cards: a design choice) and
  The Mightstone and Weakstone (no meld partner in the cube). Everything else is automated.
- General pieces added today (look here before writing something new):
  - Batch 10: Kicker {X} (`kicker.x`); plot (`plot()` in `keywords.ts`, via `ActivatedDef.special`: a special
    action that skips the stack); bestow (`bestow()`, altCosts `bestow`; a bestowed spell is an Aura spell on the
    stack via `chars()`); Class levels (`classLevelUp()`); `animate()` in `state.ts`; `CardDef.grantsActivated`.
  - Emblems: `PlayerState.emblems`, `giveEmblem()`, definitions in `emblems.ts` (triggers fire from `emit()`,
    statics apply in `chars()`); the client shows a 🎖️ per emblem.
  - Retrace: `CardDef.grantsRetrace` (permanent or emblem), `retraceOf()`/`retracing()`/`RETRACE_DISCARD`.
  - Protection: `Chars.protectionFromTypes` (card types, 'everything', 'colored spells'), `CardDef.protection`,
    `protectFrom(..., types)`, `kindOfSource()`; `targetLegal`/`targetCandidates` take `casting` (a spell being
    cast); `PlayerState.protectedFromEverything` (The One Ring).
  - `CardDef.damageCantBePrevented` (Questing Beast), `mustAttack` + `mustAttackers()` (also goad;
    `memory.mustAttackTurn`), `blocksOnly`, `PlayerState.noLifeGain`, `PlayerState.spellsCast`,
    `graveyardPermission.mark` (Serra Paragon), `turnFlags.landPlayed` (Fastbond), DelayedTrigger `at: 'main'`
    (Mana Drain), `memory.sacrificeAtCleanup` (Necromancy), `extra.notSorceryTiming`, `memory.protectedFromOpponents`.
  - Spell filters ("noncreature spell" etc.) and cast events read types through `chars()`.
  - Later the same day: mana (`mana.colors` + `manaColorsOf()`, basic land types' mana abilities, `extraManaOnTap`,
    `CostSpec.tapOther`); `abilityDiscount` (discounts and taxes), `wardLife`, `shufflesInsteadOfGraveyard`,
    `skipTurnToUntap`/`skipNextTurn` (Time Vault), Comet's `extraLoyalty`, `targeted` events list players,
    Palace Jailer's `memory.jailer`, `MayPlay.extraCost`/`rogueTurnsOnly`, `drawsPlusOne`, the declareBlockers
    `step` event (after blocks), `spliceOnto`, overload/emerge (`altCosts.reduceBySacrifice`), eternalize
    (`memory.setColors`), `miracle`, improvise (ManaRestriction 'improvise'), reconfigure, `copyStackItem`,
    double-faced tokens (Incubator), and **modal double-faced cards** (`modalBack`/`modalFace`, cast/playLand
    `back`; `scripts/card_data.py` now stores their back faces).
  - **Modal DFC lands were never playable before** (Witch Enchanter, Sink into Stupor): now they are.
  - End of day: magecraft triggers on spell copies (a `copy` event from copyStackItem); **companions**
    (`companion:<key>` deck entries, the 'companion' zone, COMPANION_ABILITY, companion() conditions, deck-editor
    picker, a "Companion" chip by your name); **day/night** (`dayNight`, `setDayNight`, daybound/nightbound);
    `chooseNewTargets()`; Channel's `channel` action (a "1 life → {C}" button); Etali casts its spells as it resolves.
  - **Abilities on the stack can be targeted:** each activated/triggered ability on the stack has a stand-in object
    (`StackItem.abilityObj`, zone 'stack', `memory.abilityOf`; `pushAbility`/`dropStandIn`/`abilityItemFor`);
    `TargetSpec.abilities`, `TT.ability`, `TT.spellOrAbility`; `TT.spell` refuses stand-ins; `targeted` events
    leave them out; the client highlights/clicks them on the stack (Tidebinder, Redirect Lightning, Ertai).
  - Yawgmoth's Will (`turnFlags yawgWill:<p>`: `graveyardCost()` and a moveObject replacement); escalate as a
    cast-time cost (`Ctx.mode` for `castingCost`, `canPayCastingCost(..., mode)`, checked only before paying).
  - Tamiyo, Collector of Tales (`CardDef.shieldsDiscardSacrifice`): the engine records who controls the resolving
    spell or ability (`whileResolving`); `discard`/`sacrifice`/`sacrificeQuiet` refuse when that's an opponent of a
    shielded player (`shieldedFromOpponent`); costs paid during resolution use `asCost` (ward's sacrifice).
    Card code that moves cards from hand to graveyard without `discard()` would bypass it.
  - Last batch: prepare as real spell copies (`castSpellCopy`, `<key>-prepared` spell defs; the `special` hook gets
    targets); airbend (`MayPlay.costInstead`, `TargetSpec.alsoBattlefield` for "creature or spell"); waterbend
    (`ActivatedDef.waterbend`, WATERBEND_ABILITY; improvise/waterbend taps ignore summoning sickness:
    `tapIgnoresSickness`); Arena of Glory (ManaRestriction 'haste' is a rider: spendable on anything, `extra.hasteRider`);
    `mana.combo` (N colors, action `colors`, client picker "Mana k of N") for Wizard's Rockets X = 3..8.
- **Bugs found and fixed today:** Skyclave Apparition returned the exiled card when it left (it used
  `exileUntilLeaves`; the engine returns `memory.held` cards automatically, so use another key for permanent
  exiles). Necromancy couldn't be cast at instant speed (a nonexistent `flash` field; use `flashIf`).
- **Not checked in a real browser yet:** Citadel's face-up top library card, Booster Tutor's 15-card pick, the
  deck-size warning, batch 10's menus (Kicker X, plot from hand, bestow), the emblem badge, retrace's discard
  prompt, Galvanic Discharge's energy choice, modal DFC "Play/Cast <back face>" menu items, the deck editor's
  companion picker and the in-game Companion chip, Channel's button, the ☀️/🌙 indicator, Urza's tap-an-artifact
  pick, improvise's artifact mana while paying, Time Vault's skip prompt. All are covered by tests only.
- Test gotchas: `scenario()` starts on turn 3 and doesn't mark token defs as tokens (use `makeTokens`);
  calling `destroy()` directly skips state-based actions (use a real action); `passUntil` stops at questions, so
  `settle` them; `on()` throws when the card is missing; give the other player priority (`act(s, 0, { type:
  'pass' })`) before they cast. The long fuzz tests sometimes time out under load (rerun one alone: ~45–90 s).
- Tests for today's partial-card fixes: `test/vintage-quickfixes.test.ts`, `vintage-emblems.test.ts`, `vintage-mana.test.ts`,
  `vintage-batch11.test.ts`, `vintage-mdfc.test.ts`, `vintage-companion.test.ts`.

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
