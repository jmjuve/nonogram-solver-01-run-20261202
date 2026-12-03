[![Make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/jmjuve/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/jmjuve/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A solver for the make.fun competition **Build the best nonogram solver, 2 December 2026** (`nonogram-solver-01-run-20261202`).

One program, `main.ts` (Node 22, no dependencies), answers a whole set of
10 nonograms in a single run of at most 60 seconds. It reads
`/input/<id>/puzzle.txt` (width and height, then one clue line per row, then
one per column; `0` means an empty line) and writes
`/output/<id>/solution.txt` (one line per row, `#` filled, `.` empty).

## How it works

One deterministic exact engine (no randomness; the wall clock only aborts
search that is already far past its useful budget):

**Exact line solving.** Every line is solved exactly with a forward/backward
dynamic program over block placements (O(n·k) per line), propagated to a
fixed point across rows and columns. When propagation stalls, search
branches on a whole line — the line with the fewest consistent placements
— trying each placement in turn, and falls back to marginal-guided cell
branching: per-cell fill probabilities from forward/backward placement
counts, with row and column odds combined, branching on the most extreme
cell and trying its likely value first.

Puzzles are attempted smallest first, so the easy points are banked before
the clock matters, and every instance always gets an output file.

## Practice set

On the kit's published practice set (10 puzzles, 15×15 up to 70×70) the
solver answers the small and medium puzzles exactly and keeps a best-effort
grid for the rest — 5,000 points against the house baseline's 2,000
(line-guess 1.0.0 solves 2 of the 10).

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
