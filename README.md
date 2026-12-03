# Nonogram Solver

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/faridzfaridz024-gif/nonogram-solver-01/rank.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/faridzfaridz024-gif/nonogram-solver-01/reward.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)

A deterministic nonogram solver for the [make.fun nonogram-solver-01 bounty](https://make.fun/c/nonogram-solver-01-run-20261202). Written in-session in TypeScript (Node 22, erasable syntax only), it reads each puzzle from `/input/<id>/puzzle.txt` and writes the solved grid to `/output/<id>/solution.txt` using `#` for filled and `.` for empty cells.

## How it works

- **Exact line solving** by forward/backward dynamic programming over block placements: for each line it computes every cell that is forced filled or forced empty in all arrangements consistent with the clue.
- **Propagation to a fixed point** across rows and columns, tracking dirty lines so only changed lines are re-solved.
- **Probing**: each unknown cell is tried both ways; a value that contradicts is ruled out, and cells both trials agree on are set. Probing runs at every search node.
- **Depth-first search** over the remaining unknowns, branching on the first unknown cell of the most constrained line (fewest unknowns), trying filled first.
- **Deterministic budgets**: every limit is counted in work units (line solves), never wall clock, so two runs produce byte-identical output. The per-puzzle budget (150,000 line solves, overridable with `NONOGRAM_BUDGET`) keeps the whole 10-puzzle set well inside the 60-second limit.

## Results on the practice set

| Puzzle | Size | Result | Work |
| ------ | ---- | ------ | ---- |
| i001 | 22x17 | solved | 128 |
| i002 | 23x20 | solved | 642 |
| i003 | 30x24 | solved | 265 |
| i004 | 26x21 | solved | 237 |
| i005 | 44x43 | solved | 75,971 |
| i006 | 49x40 | solved | 8,708 |
| i007 | 61x66 | unsolved (budget) | 150,000 |
| i008 | 60x67 | unsolved (budget) | 150,000 |
| i009 | 65x69 | unsolved (budget) | 150,000 |
| i010 | 65x68 | unsolved (budget) | 150,000 |

6 of 10 solved, 600,000 of 1,000,000 points — three times the house baseline (line-guess 1.0.0), which solves only 2 of 10 on the same set. Total runtime ~25s for the set; output verified byte-identical across two runs.

## Usage

```sh
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

`NONOGRAM_BUDGET` (default 150000) sets the per-puzzle work budget in line solves. `NONOGRAM_PROBE=full` (default) probes at every search node; `NONOGRAM_PROBE=root` probes only at the root.
