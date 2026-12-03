// Nonogram solver — written in-session for make.fun nonogram-solver-01.
// Reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt ('#' / '.').
// Deterministic: every budget is counted in work units (line solves), never wall clock.
//
// Approach: exact line solving by forward/backward DP, propagation to a fixed
// point, probing (each unknown cell tried both ways; a value that contradicts
// is ruled out), and depth-first search over the remaining unknowns. A puzzle
// is only scored when the whole grid satisfies every clue.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Puzzle = { width: number; height: number; rows: number[][]; cols: number[][] };

// ---------------------------------------------------------------------------
// Exact line solver
// ---------------------------------------------------------------------------

// Solve one line against its clue. `line` holds UNKNOWN/FILLED/EMPTY per cell;
// `out` receives the forced value per cell (UNKNOWN where not forced).
// Returns false when no arrangement of the blocks fits the line (contradiction).
function solveLine(line: Int8Array, clue: number[], out: Int8Array): boolean {
  const L = line.length;
  const k = clue.length;

  // Prefix counts so a range query ("any EMPTY in [a,b)?") is O(1).
  const emptyBefore = new Int32Array(L + 1);
  const filledBefore = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const rangeHasEmpty = (a: number, b: number) => emptyBefore[b] - emptyBefore[a] > 0;
  const rangeHasFilled = (a: number, b: number) => filledBefore[b] - filledBefore[a] > 0;

  // fwd[j][i]: the first j blocks fit inside cells [0, i).
  const stride = L + 1;
  const fwd = new Uint8Array((k + 1) * stride);
  for (let i = 0; i <= L; i++) fwd[i] = rangeHasFilled(0, i) ? 0 : 1;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const row = j * stride;
    const prev = (j - 1) * stride;
    for (let i = 1; i <= L; i++) {
      // Cell i-1 left empty, j blocks already placed in [0, i-1).
      let ok = fwd[row + i - 1] === 1 && line[i - 1] !== FILLED;
      // Or block j-1 ends exactly at i (occupies [i-len, i)).
      const s = i - len;
      if (!ok && s >= 0 && !rangeHasEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[row + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * stride + L] !== 1) return false;

  // bwd[j][i]: blocks j..k-1 fit inside cells [i, L).
  const stride2 = L + 2;
  const bwd = new Uint8Array((k + 1) * stride2);
  for (let i = 0; i <= L; i++) bwd[k * stride2 + i] = rangeHasFilled(i, L) ? 0 : 1;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const row = j * stride2;
    const next = (j + 1) * stride2;
    for (let i = L - 1; i >= 0; i--) {
      // Cell i left empty, blocks j..k-1 fit in [i+1, L).
      let ok = line[i] !== FILLED && bwd[row + i + 1] === 1;
      // Or block j starts exactly at i (occupies [i, i+len)).
      const e = i + len;
      if (!ok && e <= L && !rangeHasEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * stride2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[row + i] = ok ? 1 : 0;
    }
  }

  // A cell can be empty when some split of the blocks leaves it uncovered.
  const canBeEmpty = new Uint8Array(L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * stride + c] === 1 && bwd[j * stride2 + c + 1] === 1) {
        canBeEmpty[c] = 1;
        break;
      }
    }
  }

  // A cell can be filled when some valid placement of some block covers it.
  // Difference array: every valid placement adds +1 over its span.
  const cover = new Int32Array(L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (rangeHasEmpty(s, s + len)) continue;
      const leftOk =
        j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * stride + s - 1] === 1;
      if (!leftOk) continue;
      const e = s + len;
      const rightOk =
        j === k - 1
          ? bwd[k * stride2 + e] === 1
          : e < L && line[e] !== FILLED && bwd[(j + 1) * stride2 + e + 1] === 1;
      if (!rightOk) continue;
      cover[s]++;
      cover[e]--;
    }
  }

  let running = 0;
  for (let c = 0; c < L; c++) {
    running += cover[c];
    const canFill = running > 0;
    const canEmptyHere = canBeEmpty[c] === 1;
    if (!canFill && !canEmptyHere) return false;
    out[c] = canFill && canEmptyHere ? UNKNOWN : canFill ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Propagation to a fixed point
// ---------------------------------------------------------------------------

// The clues of one line of cells.
function lineClue(cells: ArrayLike<number>): number[] {
  const out: number[] = [];
  let run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

// Whether a complete grid satisfies every clue.
function verifyGrid(p: Puzzle, grid: Int8Array): boolean {
  const { width: W, height: H } = p;
  const same = (a: number[], b: number[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), p.rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col: number[] = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!same(lineClue(col), p.cols[x])) return false;
  }
  return true;
}

// Line-solve every dirty line until nothing changes. Returns
// 'solved' | 'stuck' | 'contradiction' and the line solves spent.
// `budget` is a hard cap on line solves; hitting it returns 'stuck'.
function propagate(
  p: Puzzle,
  grid: Int8Array,
  budget: number,
  dirtyRows: Uint8Array | null = null,
  dirtyCols: Uint8Array | null = null,
): { status: "solved" | "stuck" | "contradiction"; work: number } {
  const { width: W, height: H } = p;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  let work = 0;

  for (let changed = true; changed; ) {
    changed = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: "stuck", work };
      if (!solveLine(rowBuf, p.rows[y], rowOut)) return { status: "contradiction", work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          changed = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: "stuck", work };
      if (!solveLine(colBuf, p.cols[x], colOut)) return { status: "contradiction", work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          changed = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return { status: "stuck", work };
  }
  return { status: verifyGrid(p, grid) ? "solved" : "contradiction", work };
}

// ---------------------------------------------------------------------------
// Probing: try each unknown cell both ways
// ---------------------------------------------------------------------------

// Line-solve a copy of `grid` with one cell set to `value`.
function trial(
  p: Puzzle,
  grid: Int8Array,
  cell: number,
  value: number,
  budget: number,
): { grid: Int8Array; status: "solved" | "stuck" | "contradiction"; work: number } {
  const g = grid.slice();
  g[cell] = value;
  const { width: W, height: H } = p;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[Math.floor(cell / W)] = 1;
  dc[cell % W] = 1;
  const r = propagate(p, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

// Probe every unknown cell: a value that contradicts is ruled out (the other
// value is set); cells both trials agree on are set too. Repeats until a
// full pass moves nothing.
function probe(
  p: Puzzle,
  grid: Int8Array,
  budget: number,
): { status: "solved" | "stuck" | "contradiction"; work: number } {
  let work = 0;
  let r = propagate(p, grid, budget);
  work += r.work;
  if (r.status !== "stuck" || work > budget) return { status: r.status, work };

  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(p, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === "solved") {
        grid.set(a.grid);
        return { status: "solved", work };
      }
      const b = trial(p, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: "stuck", work };
      if (b.status === "solved" && a.status === "contradiction") {
        grid.set(b.grid);
        return { status: "solved", work };
      }
      if (a.status === "contradiction" && b.status === "contradiction") {
        return { status: "contradiction", work };
      }
      let changed = false;
      if (a.status === "contradiction") {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === "contradiction") {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          r = propagate(p, grid, budget - work);
          work += r.work;
          if (r.status !== "stuck") return { status: r.status, work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: "stuck", work };
}

// ---------------------------------------------------------------------------
// Depth-first search
// ---------------------------------------------------------------------------

// Branch on the first unknown cell of the line (row or column) with the
// fewest unknown cells — the most constrained line first.
function branchCell(p: Puzzle, grid: Int8Array): number {
  const { width: W, height: H } = p;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

// DFS for one solution, within a work budget. Probing runs at every node
// when `probeEveryNode` is true; otherwise only at the root (depth 0), which
// is far cheaper and often enough for planted random puzzles.
function search(
  p: Puzzle,
  budget: number,
  probeEveryNode: boolean,
): { solution: Int8Array | null; work: number; complete: boolean } {
  let work = 0;
  let over = false;
  let found: Int8Array | null = null;

  const settle = (grid: Int8Array, depth: number) => {
    const useProbe = probeEveryNode || depth === 0;
    const r = useProbe ? probe(p, grid, budget - work) : propagate(p, grid, budget - work);
    work += r.work;
    if (work > budget) over = true;
    return r.status;
  };

  const visit = (grid: Int8Array, depth: number): void => {
    if (over || found) return;
    const status = settle(grid, depth);
    if (over || status === "contradiction") return;
    if (status === "solved") {
      found = grid;
      return;
    }
    const cell = branchCell(p, grid);
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      visit(g, depth + 1);
      if (over || found) return;
    }
  };

  visit(new Int8Array(p.width * p.height), 0);
  return { solution: found, work, complete: !over };
}

// ---------------------------------------------------------------------------
// Puzzle I/O
// ---------------------------------------------------------------------------

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split("\n");
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const parseClue = (s: string): number[] => {
    const t = s.trim();
    if (t === "0") return [];
    return t.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < height; y++) rows.push(parseClue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(parseClue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

function gridToText(p: Puzzle, grid: Int8Array): string {
  const out: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let line = "";
    for (let x = 0; x < p.width; x++) line += grid[y * p.width + x] === FILLED ? "#" : ".";
    out.push(line);
  }
  return out.join("\n") + "\n";
}

function main(): void {
  const inDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  // Work budget per puzzle, in line solves. Deterministic across runs and
  // machines; the whole set is sized to finish well inside 60s.
  // Small/medium puzzles solve in <100k work; the 60-70 tier needs far more
  // than any budget that fits 60s, so it fails fast and the set stays in time.
  const perPuzzleBudget = Number(process.env.NONOGRAM_BUDGET ?? "150000");
  const probeEveryNode = (process.env.NONOGRAM_PROBE ?? "full") === "full";
  const ids = readdirSync(inDir)
    .filter((name) => existsSync(join(inDir, name, "puzzle.txt")))
    .sort();
  let solved = 0;
  for (const id of ids) {
    const text = readFileSync(join(inDir, id, "puzzle.txt"), "utf8");
    const p = parsePuzzle(text);
    const { solution, work } = search(p, perPuzzleBudget, probeEveryNode);
    const dir = join(outDir, id);
    mkdirSync(dir, { recursive: true });
    if (solution) {
      writeFileSync(join(dir, "solution.txt"), gridToText(p, solution));
      solved++;
    } else {
      // Every instance must be answered in format (correct size, '#' / '.'),
      // or the entry ranks below all passing entries. Fall back to the
      // line-solved grid (best effort) so the format is always valid.
      const grid = new Int8Array(p.width * p.height);
      propagate(p, grid, perPuzzleBudget);
      for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) grid[i] = EMPTY;
      writeFileSync(join(dir, "solution.txt"), gridToText(p, grid));
    }
    process.stderr.write(`${id}: ${p.width}x${p.height} ${solution ? "solved" : "unsolved"} work=${work}\n`);
  }
  process.stderr.write(`solved ${solved}/${ids.length}\n`);
}

main();
