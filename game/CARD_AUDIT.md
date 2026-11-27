# Card implementation audit — 2026-11-25

**Remediation: all 116 recorded audit entries have been addressed.** The ledger records the implementation or review disposition for each entry. This means the known findings are closed; it is not a guarantee that every possible interaction is bug-free.

Original audited gameplay revision: `90088d0` (includes the deployed Glóin fix). The first remediation checkpoint is `528befd`; the subsequent local changes complete the ledger. Those fixes were deployed on November 25; no GitHub push was made.

## Remediation

- Shared characteristics now support changeling, all-zone characteristic abilities, timestamp-aware ability removal, real manifest/turn-face-up, and copiable entry exceptions.
- Casting and triggers now distinguish additional costs, modes, target selection, damage division, reflexive triggers, granted abilities, and casting during resolution.
- Zone changes preserve exact identity and last-known information. Simultaneous returns, token entry, mass destruction, death look-back, and one-or-more death triggers use shared handling.
- Until-leaves returns support entry choices during costs and state-based actions. Detain and skip-untap effects track the relevant player.
- Brigid’s green back face is now stored data, and its transform has a separate trigger. Mana payment during resolution can use Treasures and other mana abilities.

Validation: **574 fast tests passed**, including **37 focused audit regression tests** and the original 12 failures. **All 16 fuzz checks passed** across the 14 ready decks and random decks, run in three disjoint groups (5 + 5 + 6 checks). App, Worker, and audit-script typechecks, production build, inventory generation (zero missing registrations), and `git diff --check` passed. The final Beorn layer-7b adjustment additionally passes its timestamp regression and the full fast suite. The build retains the existing large-bundle advisory.

## Scope and evidence

- Source review of all **506 card definitions**, including their Adventure text, against `src/cards/data.json`, across all nine card-definition files.
- Inventory of **550 runtime definitions**: 506 cards, 5 basics, 38 tokens, and Brigid's back face. All 549 current stored-data entries are registered. The extra runtime entry is `token-manifest`, used to display face-down characteristics; real face-down objects retain their hidden card identity.
- Review of the shared paths implicated by these cards: characteristics, targeting, costs, damage, tokens, zone changes, triggers, attachment, and library choices. This is not a formal verification of every engine path or every possible card interaction.
- **12 isolated reproductions failed at the original revision.** They now pass within the normal test suite, alongside added regressions.
- **116 definition entries have review notes** in the ledger. This is not a count of independently confirmed bugs: notes include overlapping shared problems and questions needing further reproduction.
- **39 regular cards have no literal ID reference in the test files.** This is only a search metric: generic tests can exercise them, and an ID reference does not prove that every ability is tested.

The stored card text is the comparison baseline; the audit did not refresh all cards from Scryfall or verify every custom card's text against its artwork. Supporting token characteristics were compared with stored data and their creating abilities. The original generic manifest substitute has been replaced by actual face-down cards with turn-face-up actions and hidden-information handling.

## Artifacts and commands

- [Complete card ledger](audit/cards.csv): every registered definition, source location, stored rules text, Adventure text, review status, notes, and literal test references.
- [Review notes](audit/findings.json): machine-readable findings and follow-up candidates. `reproduced` means at least the principal defect has an executable reproduction; additional observations in that entry may still need separate tests. `source-review-note` is not a reproduced finding.
- [Inventory summary](audit/summary.json).
- [Correct-behavior reproductions](audit/reproductions.ts).

Run from `game/`:

```sh
node --import tsx audit/inventory.ts
npx vitest run --config audit/vitest.config.ts
npm run test:fast
```

The original 12 failures now pass and live in `test/audit-regressions.test.ts`, included in the normal release suite. The separate audit command remains a compatibility entry point. Ledger status `implemented` records a code change, not a claim that all interactions are formally verified; `partial` and `open` identify remaining work (currently both zero). Regenerating the inventory updates locations and test references; it does not perform a new human review or advance the dated review baseline.

Historical validation of the original documentation-only audit: inventory generation completed with zero missing registrations; all **537 existing fast tests passed in 4.65 seconds**; the audit scripts/config/reproductions passed a strict TypeScript check; `git diff --check` passed. The long fuzz tournament was not rerun for this documentation/test-only change.

## Original reproduced failures (fixed)

| Card / mechanic | Expected | Actual at audited revision |
| --- | --- | --- |
| Skitter of Lizards (`cns-151`) | No +1/+1 counters when not kicked | Enters with one anyway |
| Most Decrepit Old Bird (`hob-49`) | Threshold adds +1/+1 with seven graveyard cards | Remains its base 1/1 |
| Graveshifter (`ecl-104`) | Changeling includes Dwarf and other creature types | Characteristics list only Shapeshifter |
| Mirkwood Pathmaker (`hob-129`) | Land-count power/toughness works in the graveyard | Reports 0/0 with three lands controlled |
| Shorikai / Pilot (`nec-4`) | Three Pilots can crew 8 using their crew bonus | Activation rejected as insufficient power |
| Foray of Orcs (`ltr-128`) | Castable without an opposing creature; damage targeting belongs to the later reflexive trigger | Casting rejected before amassing |
| Galadriel's Dismissal (`ltc-500`) | Kicked spell uses its alternative player target | Still requires a creature target |
| Inaction Injunction (`rtr-41`) | Detain prohibits activated abilities | Detained, animated Shorikai can activate its draw ability |
| Bard + amass (`hob-144`, `hob-89`) | Creation replacement produces two Army tokens; counters go on a chosen Army | Only one Army is created |
| Lampad of Death's Vigil (`thb-103`) | Can sacrifice itself to its ability | Generic sacrifice validation rejects the source |
| Containment Construct (`soc-344`) | Exiles the card that was discarded | Exiles a different card put into the graveyard afterward |
| Courageous Resolve (`ltc-506`) | No life loss still allows damage and lifelink consequences | Damage helper returns early, also suppressing lifelink |

These demonstrate why the passing release tests are insufficient evidence of full correctness. Some tests validate the common path while missing another ability entirely; others never exercise the relevant interaction.

## Original high-priority source findings (addressed)

These are direct implementation mismatches identified in source, but do not yet have dedicated reproductions in this audit suite. The ledger contains the broader set, including lower-confidence candidates.

| Area | Evidence / affected examples |
| --- | --- |
| Manifest dread | Twist Reality (`dsk-77`) exiles the real card and creates a generic token. It cannot turn face up as the original card. |
| Actual mana spent | Uncover the Moon-Letters (`hob-57`) totals printed cost symbols. Discounts, extra costs, free casts, and alternative spell faces produce incorrect draw counts. |
| Mana provenance | Smaug, Wicked Worm (`hob-164`) uses a turn-wide Treasure flag rather than tracking mana spent on that particular spell. |
| Final chapter resolution | Tom Bombadil (`ltr-234`) observes lore counters reaching the final chapter, not the chapter ability resolving. |
| Damage prevention | Isengard Unleashed (`ltc-495`) sets the tripling flag but does not disable prevention. |
| Cost timing | Channeled Force (`iko-180`), Tome Shredder (`stx-117`), Monstrous Emergence (`dsk-191`), and Rally the Galadhrim's conspire (`ltc-499`) defer cost-related choices/payment into resolution. |
| Entry timing | Devour on Fell Beast of Mordor (`ltc-513`), Unexpected Party's type choice (`hob-29`), and Gollum's odd/even choice (`hob-70`) use ETB triggers for choices that belong before entry. |
| Missing shuffle | Last Light of Durin's Day (`hob-103`) and The Earth King (`tla-172`) search without the required shuffle. |
| Earthbend | Cave of Two Lovers (`tla-126`) ties animated land characteristics to its Saga static ability and grants haste only for the turn. |
| Ascend | Andúril (`ltc-491`) checks ten permanents during attack-trigger resolution rather than providing the ongoing ascend check. |
| Uncounterable interaction | Thranduil's Decree (`hob-56`) directly removes/exiles permanent spells without using the cannot-be-countered check. |
| Token multiplier consequences | Dragonback Lancer (`tdm-9`) and Nightblade Brigade (`tdm-85`) apply attacking/delayed-sacrifice behavior only to the first token returned by token creation. |

## Original shared-mechanic findings (addressed)

1. **Characteristics and abilities.** `chars()` immediately returns base characteristics outside the battlefield. Its recursive-static guard also intentionally ignores other statics during dependent calculations. Changeling is largely just a keyword string. Keyword counters are reapplied after ability removal without general timestamp handling. Establish a consistent characteristic query and test type changes, dependencies, timestamps, all-zone abilities, and copies.
2. **Casting, activation, and triggers.** Represent costs, modes, targets, damage division, reflexive triggers, and entry replacements explicitly. An object-selection question during resolution is not interchangeable with a target chosen before responses. Preserve the event's exact object identity and use last-known information where appropriate.
3. **Central event-producing operations.** Crew and automatic mana paths directly set `tapped`, bypassing Quick Reflexes. Amass bypasses the normal token multiplier. Some sacrifice paths merely move cards. Route actions through shared operations and test those operations across their callers.
4. **Simultaneous events and entry characteristics.** Sequential loops can expose partially changed boards to observers. Review mass death, token batches, one-or-more triggers, fight/damage, and copying exceptions. Food copies and X/X tokens currently acquire some characteristics after their entry event.
5. **Durations, attachments, and granted abilities.** Several granted creature triggers are implemented on the granting Equipment/Aura. Until-leaves exile uses an ordinary return trigger; if the source already left, its helper briefly exiles and returns the target instead of leaving it untouched. Turn arithmetic and attachment changes need explicit lifecycle tests.
6. **Library choices and information.** Scry/surveil keep remaining top cards in fixed order; `lookAndTake` always permits taking zero and randomizes the rest even when a card requires a different choice. Review public reveals separately from private question visibility.

These are risk groups, not a claim that every listed interaction has been executed. The ledger's no-specific-finding status must never be read as “fully verified.”

## Rules references

Rules checked against the [official November 6, 2026 Comprehensive Rules](https://media.wizards.com/2026/downloads/MagicCompRules%2020261106.txt): casting and alternative targets (601.2), reflexive triggers (603.12), characteristic-defining abilities (604.3), layers (613), detain (701.35), and Changeling (702.73). The [official LOTR release notes](https://magic.wizards.com/en/news/feature/the-lord-of-the-rings-tales-of-middle-earth-release-notes) also clarify that Courageous Resolve does not prevent damage and that conspire is an additional cost plus a cast trigger. Card-specific comparisons otherwise use the checked-in text.

## Maintainability recommendation

This is not one monster JavaScript file. It has TypeScript modules for cards, engine operations, targeting, mana, spells, sessions, and UI. The large concentrations are `engine.ts` (~1,731 lines) and `client/main.tsx` (~1,970 lines).

A rewrite would be disproportionate for a friends-only game. Refactor incrementally while repairing rules: extract casting/cost handling, trigger scheduling, characteristics, and zone/event operations behind clear interfaces. Replace repeated ad hoc card code with tested helpers that encode the actual rules distinction. Splitting files alone will not fix the missing semantics.

For each mechanic, add focused tests covering its ordinary use, refusal/illegal choices, source or target leaving, controller changes, and applicable interactions with protection, ability removal, and token doubling. Keep the fast regression suite as the iteration loop; use longer fuzz runs after shared engine changes. Fuzzing catches crashes and invariants, but cannot establish that a card's printed ability is implemented.

Continue marking verification only for specifically documented scenarios, never merely because a card has a definition or appears in a smoke test. The ledger preserves the original evidence separately from remediation status.

## November 27 follow-up: hybrid mana payment

A user report exposed a UI gap in the original audit. Spider Manifestation's test put it directly on the battlefield, bypassing casting. Engine-focused tests did not exercise the client payment calculation, which discarded hybrid symbols from both the remaining cost and its display. All 19 stored cards with hybrid casting costs were affected. Automatic payment also omitted hybrid colors when choosing outputs from flexible mana sources.

The payment helpers now live in the shared mana module and preserve hybrid requirements; committing mana re-evaluates assignments across the full selection. Floating-mana highlights use the same eligibility calculation. Automatic payment considers every required hybrid color. New tests cover Spider's manual casting with either color, insufficient/wrong-color payment, overlapping hybrid reassignment, and flexible-source automatic payment. A data-driven check compares payment completion with engine acceptance for every registered printed/Adventure cost across exact-sized single- and two-color pools.

Validation: 580 fast tests passed, app/Worker typechecks passed. These are calculation and engine regressions, not browser interaction tests. This follow-up is a targeted payment audit, not a renewed claim that all gameplay interactions have been verified. Restricted-source selection, complex additional costs, and networked UI timing remain useful areas for browser-level coverage.
