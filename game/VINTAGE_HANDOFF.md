# Handoff: the vintage cube (branch `vintage-cube`)

For an agent picking up the vintage cube work. Read this first, then `README.md` § "The vintage cube"
(architecture) and `HANDOFF.md` (Jack's notes on the engine as a whole: commands, code map, traps).

## Who's who

- **Jack** owns this repo and the Hobbit Cube game: a deterministic Magic rules engine in `game/`, a Preact
  client and a Cloudflare Worker.
- **Joe** is adding CubeCobra's [Vintage 6 Man Cube](https://cubecobra.com/cube/list/3b734d48-beee-4856-bcf3-7ff652da0690)
  (540 cards) to it. The card list in `src/cubes/vintage.json` matched the live cube on 2026-12-08.
- All the work is on the local branch **`vintage-cube`** (about 70 commits ahead of `main`; nothing pushed).

## Joe's decisions

- Hard-code this one cube; no multi-cube loader. Drafting stays on CubeCobra; the game imports exported deck lists.
- Every card should work. Two stay manual for good: **Advantageous Proclamation** and **Painter's Servant**
  (but Grindstone knows about the Servant: with one in play it mills the whole library).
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

## Status (2026-12-09)

`npm run support` regenerates `CARD_SUPPORT.md`. Vintage: **537 automated, 1 partial, 2 manual** of 540.
The partial one is Booster Tutor (accepted, see above). 1024 fast tests pass.

## Running it locally

`npm run worker` (builds, then wrangler on port 8787) and `npm run dev` (vite, port 5173, proxies `/api`); open
http://localhost:5173/. Local drafts, decks and games live in `.wrangler/state` (test data from play-testing
is in there: tables "Arrange test" and "Pile test"). In development any code edit reloads the page rather than
hot-swapping modules (`main.tsx`, `vite:beforeUpdate`): re-running the card modules registers cards twice and can
leave a second table on screen. If a draft page hangs on "Joining the table…", the vite websocket proxy is wedged:
restart vite. To look at any game state in the UI, `window.__mountGame(controller)` (dev only) mounts it; a
minimal controller around `apply()` from `src/engine/engine.ts` and `scenario()` from `test/helpers.ts` is enough.

## Drafts, saved decks, deck builder (added 2026-12-08)

Joe asked for a draft table on the site (CubeCobra's draft is slow and can't add basics), a deck builder and
deck pages. Decisions: humans plus bots fill empty seats; decks stored on the server and shared; vintage cube
only (Jack's Hobbit cube pages untouched); optional pick timer set by the host. README § "Drafts, saved decks
and the deck builder" has the map. Tests: `test/draft.test.ts`. Not yet: no draft review/replay of picks (the
`log` is stored in each DraftRoom's state but not shown), no deck stats beyond curve/colors/types, no accounts.
Wrangler migration `v3` adds the `DraftRoom` and `DeckStore` classes; deploying it is a one-way step.

## Four Deck Sealed (added 2026-12-09)

Joe's second draft format; README § "Four Deck Sealed" has the map. Decisions: friend or bot opponent; decks are
normal 40-card decks but smaller ones can be locked in after a warning (30 is the game room's floor); decks lock
at Ready, the die is rolled, both steal simultaneously from the other's unused cards, then rework, where only the
locked decks' cards and the stolen ones can be used (the rest of the unused cards are out); between
games there is **no sideboarding at all**; games start and record themselves, with a by-hand result/restart fallback. Deploying adds wrangler
migration `v4` (`SealedRoom`), a one-way step. Not yet: no spectating, no undo of a hand-recorded result.

## Winston drafts, and no pre-game sideboarding (added 2026-12-09)

- Winston: Draft → Winston, 2–4 players, pool size set by the host (default 100). README § "Winston drafts".
  Lives in the existing `DraftRoom` (format `winston`), so no new migration.
- Joe: **no "pre-sideboarding" in any game mode.** Every game starts as soon as both seats are filled, with the
  decks as brought (this changes Jack's Hobbit-cube lobby games too). Sideboarding happens only in a rematch
  (Next game, after a game ends). Four Deck Sealed never sideboards.

## Play-test rounds with Joe (2026-12-08/09)

Joe plays in the browser and sends lists of fixes; each round is one commit (`git log` from `1e4230a`). What exists
now, so nothing gets rebuilt:
- **Hand:** drag a card onto the table to play it (window pointer listeners, not pointer capture, which retargets
  clicks); drawn cards slide in; an exact payment confirms itself.
- **Draft picks** are arranged by hand: `src/pile-layout.ts` (pure layout logic, `arrange()` keeps every card once)
  and `src/client/arrange.tsx` (drag between/within columns, column count 4–14, a sideboard pile; double-click
  swaps a card between columns and pile). The layout is saved on the DraftRoom and becomes the saved deck's
  `main`/`side`/`layout`; the builder and deck page show it "as arranged".
- **Stack and log:** the log names targets and the chosen mode ("casts Sheoldred's Edict — Each opponent
  sacrifices..."). Hovering a stack item outlines its targets (`.aimed`); hovering an attacker outlines the player
  or planeswalker it attacks.
- **Prompts:** planeswalker attack targets, card thumbnails when ordering triggers, a lone legal target is chosen
  automatically (builds: `loneTarget()` in `logic.ts`; trigger questions: an effect in `main.tsx`). Planeswalker
  menus hide loyalty abilities that can't be used (the `HARD` error list in `logic.ts`).
- **Quieter UI:** no banner for a second land, a land outside the main phase or a trigger with no targets; the
  same action sent twice before the state changes is sent once (`lastSent` in `main.tsx`).
- **Rewind** clears "pass until next turn" (server `rewind()`, local `propose()`, and the screen).
- **Hidden cards:** Shelldock Isle's exiled card has `memory.hiddenExile`; `redact()` turns it into a face-down card
  for the opponent, and it's drawn face down under the land (owner sees it on hover).
- Loyalty is a plain numbered coin.

Not yet seen in a live game (unit-tested or checked with a mounted scenario only): the rewind fix, Shelldock's
face-down card, the lone-target auto pick, the quieter banners.

## The vintage theme (added 2026-12-11)

`src/client/vintage.css`, on through `<html data-theme="vintage">` in `index.html`. Joe's decision: closely match the
Hobbit design (parchment, type, red titles) without its storybook pictures, and add no decoration of our own (he turned
down a version with a lotus crest, gems, a nav bar and a different font). The game table keeps its look, except that
Time Walk and Black Lotus outlines replace the wizard and dragon.

## One site for both cubes (added 2026-12-11)

Joe's decision: the tabs are shared, and the cube is a choice inside Draft, Build a deck and Card list. README § "Two
cubes, one site" has the map. This replaces the earlier "vintage cube only" decision. Not yet: decks drafted here with
the Hobbit cube are under Decks, not on Jack's page (its decks live in the Google Sheet), and the Hobbit list in the
game is a snapshot that has to be refreshed by hand.

Joe wants as little helper text as possible: no subheadings under page titles, no "click a card to..." lines. Show
feedback instead of writing it (a wrong card dropped on the companion slot flashes it red). Long lists are paged through
the hash (`#past=2`, `#decks=2`; `Pager` in `card-views.tsx`); the Decks page keeps a draft's decks on one page
(`src/paginate.ts`).

## Play-test round (2026-12-11)

- **Targeting a player:** clicking the opponent's hand counts as clicking their name (`OppHand`). Not your own hand: a
  slip there would aim your own spell at you.
- **Known cards in the opponent's hand** are drawn upside down, so the half that shows is the name and picture.
- **Pitch costs** (Force of Will...) ask in the hand itself: the question has no `reveal`, so there's no window.
- **Tamiyo, Seasoned Scholar** is automated: the +2 is a `watch` effect until your next turn, the emblem is `noMaxHandSize`.
- **Four Deck Sealed stuck on "Setting up the game…":** any deck with a companion was turned away by the game room, since
  `gameSeat`'s pool left the companion out. A failed setup is retried when someone opens the event, and shows why.
- **Illegal companions and odd deck sizes are warnings, never blocks** (Joe's decision): every place that starts a game
  asks "... anyway?" and then plays the deck as it is.
- **Advantageous Proclamation works from the sideboard** (in sealed: your cards that are in no deck, for all four decks):
  `deckSizeFor(side)` is 35 with it, and a pasted list puts it there.

Second list, same day:
- **Creatures that enter attacking** (mobilize, Gut, Adeline, Raph & Mikey...) ask what each attacks when there's a
  planeswalker: `joinAttack()` in `lib.ts`; use it for any new one. `mobilize()` sacrifices its tokens with one trigger.
- **Choosing attackers** has no panel, only its buttons: click a creature, then the planeswalker or the opponent's hand or
  name it attacks (after Select all, all of them).
- **A library card an effect shows you** (Mishra's Bauble, scry, Top, Ponder) lies face up on top of that library for you
  alone until it moves or the library is shuffled: `memory.seen0/seen1`, set by `markSeen`. A question with nothing to
  pick is answered automatically, so it never shows anything by itself.
- **Numbers are number boxes**, never a button each: `amounts` for casting and activating (`x` on an ActivatedDef groups
  one ability per X), `NumberOption` for questions.
- Tokens are shared by key: check a token's size and color against the card before reusing one (Ocelot Pride and Thopter
  Foundry had the wrong ones).

## Second play-test round (2026-12-11)

Tests: `test/vintage-playtest3.test.ts`.

- **Escape** (Breach, Uro, Phlage...): the player picks what to exile. Click the card in the graveyard, then the others.
  The cast action's `escapeExile` lists them; left out (bots), the oldest go. `escaping()` says whether a card escapes.
- **Attacking works like Arena:** with nobody chosen the main button is "Attack with all" (Space: everyone steps
  forward), then "Attack with N" (Space again). A held-down Space or Enter counts once.
- **Cards tucked under a permanent** (`tuckedUnder` in `main.tsx`) aren't in the exile pile too. `memory.under`: kept for
  good (Chrome Mox).
- **Hand:** drag to reorder (only on your screen, lost on reload); when it's wider than the table, arrows or the wheel
  scroll it. The raised hand shows every card.
- **Popups drag** by the title, empty space or big card (`drag-popups.ts`). The prompt keeps its place for the game.
- `TriggerDef.intoGraveyard`: "put into a graveyard from anywhere" (Worldspine Wurm, Emrakul). `lookBack` only sees
  cards leaving the battlefield. `ifKicked`: with `onCast`, only when kicked (Sowing Mycospawn).
- Batroc and Sowing Mycospawn had no `kicker`; every card whose text has kicker, squad or replicate now does.
- Scarlett's exiled card is face down (`hiddenExile`). Multiversal Passage shows its chosen type.

## Third play-test round (2026-12-12)

Tests: `test/vintage-playtest4.test.ts`.

- **Ordering cards for a library works as by hand:** they're put there one at a time in the order clicked, so the last is
  the top card (or the very bottom one). Use `orderForTop()` / `orderCards()` in `effects.ts` for any new one.
- **Restricted mana** (Mishra's Workshop): the pay step only offers mana the action can be paid with (`spendablePool()`),
  and restricted mana that qualifies is spent before mana that's good for anything.
- **Yes/no questions** with `preferNo` make "No" the main button, Space and the basic bot's answer (Time Vault).
- Hovering a blocker outlines what it blocks.

## The expert bot (2026-12-12)

README § "Playing against a bot" has the map. Joe asked for a first attempt before giving guiding principles. Known gaps:
no plan beyond its own turn (combos happen by accident), it doesn't hold mana up for counterspells or guess what the
opponent holds, and its drafting and deck building are unchanged (`botPick`, `suggestDeck`).

**Combat** (Joe's suggestions: work out the best blocks and the result of an attack, chump to survive, attack for the
monarch or initiative, attack planeswalkers): `combat.ts`, with puzzles in `test/bot-combat.test.ts`. Most of this already
worked; new are double blocks and splitting attackers between a player and a planeswalker. Against the version before it:
206-194 on vintage decks (52% +/- 5), so no measurable gain in wins. An earlier build got 87-73 on the Hobbit cube; the
final one wasn't measured there. Not considered: combat tricks, either side's. Next ideas: holding up counterspells,
known combos (Painter's Servant with Grindstone, Time Vault with Manifold Key), better bot drafting. Joe's answers on
these are still open. Slow spot: boards of 45+ permanents take it up to about 2 s a move.

Found on the way: automatic payment (the bots') ignored Ancient Tomb's damage, Gemstone Mine's counters and Workshop's
restriction; `apply()` is about 3x faster (`clone.ts` instead of `structuredClone`, so a game state must stay plain data).

## Merged with Jack's main (2026-12-14)

On branch `merge-jack-main` (not pushed). Choices made where the two sides met; the bot default is Joe's and Jack's to change:

- **Bots:** the picker has Jack's Deep and our Expert. Deep is the default for Hobbit decks, Expert for vintage
  (`defaultPolicyFor` in `src/bot/catalog.ts`); the last pick is remembered per cube.
- **Deck lists:** Jack's Google Sheet decks moved from `/api/decks` to `/api/catalog`; `/api/decks` is our saved decks.
- **Guessing hidden cards** (Deep, `src/bot/worlds.ts`): only from the cube being played (`cubeOfCards`).
- **Bots' automatic payment** may sacrifice Treasures, Petals and Lotuses, never mana with a side effect (Lion's Eye Diamond).
- **Prompts:** Jack's titles ("Your turn - Main 1"); choosing attackers keeps our bare buttons.
- **Watching** works for vintage games too, with saved decks for either bot; a spectator sees no hands or library tops.

## Keeping the pages fast (added 2026-12-11)

Joe's laptop is a 1.4 GHz i5 with integrated graphics and a Retina screen, so drawing costs show. What was slow, and the
rules that came out of it:
- **Nothing large repaints on scroll.** No `background-attachment: fixed` (the felt is a fixed layer, `vintage.css`); no
  hover effects while scrolling (`scrolling.ts`). A page should scroll with no Paint events in a performance trace.
- **The parchment is a picture** (`public/art/parchment.webp`), not drawn by script: that took 300 ms on every page.
- **Pointing at a card redraws only its preview** (`hover.tsx`: `useHover`, `<Hovered>`), never a page's own state.
- **Card pictures** go through `CardPicture` (`card-image.tsx`), which loads only what's near the screen; `thumbUrl` for
  anything shown under about 105 px wide.
- **List keys** are the card and which copy it is, not its position, so removing one card leaves the rest alone.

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
- Wizard's Rockets offers X = 1 to 15.
- The Sensational She-Hulk's mana value is 6 even after Jennifer Walters transforms into it.
- Emblems have no card image, just the 🎖️ badge.
- The long fuzz tests ("two-color cube", "every ready deck", "random bots finish 30 games") take 90–145 s on Joe's laptop (limit 400 s; it was
  120 s, which failed them for nothing). Rerun one alone before suspecting a regression; compare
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
