# Tuning the smart bot by self-play

Two tools, both local (nothing touches Cloudflare). They play games on a pool of worker processes,
one seat-swapped pair per job: the same two decks and shuffle twice, each side in each seat, so
deck strength and luck cancel. A pair scores 1, ½ or 0 for side A (an unfinished game counts half;
a game is stopped after 3 minutes).

Wrap long runs in `caffeinate -ims` so the Mac doesn't idle-sleep mid-run (an asleep Mac looks like
pairs taking 15+ minutes).

## The gate: is A really better than B?

```
npx tsx src/bot/tune/match.ts <A> <B> [--delta=0.04] [--max=1000] [--workers=9]
```

A and B: `smart`, `basic`, `learned`, `learned:<model.json>`, or `weights:<file.json>` (the smart bot
with other evaluation weights, e.g. a tuning run's `result.json`). It plays until a sequential
probability ratio test is sure, at 5% error rates either way, whether A scores 50% (no better) or
50% + delta, or until `--max` pairs ("inconclusive"). Use it to judge any bot change.

## The tuner

```
caffeinate -ims npx tsx src/bot/tune/spsa.ts --run=<name> --minutes=480
```

SPSA (how Stockfish tuned its evaluation): each pair pits the weights nudged one random way against
the same weights nudged the opposite way (±10% of each starting value, shrinking slowly), and the
weights step toward whichever side won. The answer is a running average over roughly the last third
of the run. It tunes the 25 weights in `WEIGHTS` (`src/bot/evaluate.ts`, all but `win`).

- About 30 pairs a minute on 9 workers (M1 Pro); about 1 pair in 5 has a winner, which is the signal.
- State is in `logs/tune/<run>/state.json`; rerunning with the same `--run` continues. Ctrl-C saves.
- At the end the averaged weights play the current smart bot through the gate (`gate.json`). Nothing
  in the source changes: if the gate says "better", copy `result.json`'s weights into `WEIGHTS`.
- `--a` sets the step size (0.1 units of 10% per pair at the start); `--no-gate` skips the gate.
