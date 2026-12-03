// Nonogram solver (exact).
// Every line is solved exactly with a forward/backward dynamic program over
// block placements (O(n*k) per line), propagated to a fixed point across rows
// and columns. When propagation stalls, search branches on a whole line --
// the line with the fewest consistent placements -- trying each placement in
// turn, and falls back to marginal-guided cell branching: per-cell fill
// probabilities from forward/backward placement counts, with row and column
// odds combined, branching on the most extreme cell and trying its likely
// value first. Deterministic: no randomness; the wall-clock budget only
// aborts search that is already far past its useful budget.
// Input:  /input/<id>/puzzle.txt  ("<width> <height>", then one clue line per
//         row top to bottom, then one per column left to right; "0" = empty)
// Output: /output/<id>/solution.txt, one line per row, '#' filled, '.' empty.
// Env overrides (as in the kit starter): MAKEFUN_INPUT_DIR, MAKEFUN_OUTPUT_DIR.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = -1;

// Global wall-clock guard: the whole set gets 60 s; keep a safety margin.
const START = Date.now();
const DEADLINE_MS = 54_000;

type Clue = number[];

// ---------------------------------------------------------------------------
// Exact line solver, O(n*k).
// line: Int8Array of UNKNOWN/FILLED/EMPTY, length n. clue: block lengths.
// Returns false if no placement is consistent, else writes every forced
// cell into `line` and returns true.
// ---------------------------------------------------------------------------
function solveLine(line: Int8Array, clue: Clue): boolean {
  const n = line.length;
  const k = clue.length;
  const fillBad = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) fillBad[i + 1] = fillBad[i] + (line[i] === EMPTY ? 1 : 0);
  const blockFits = (s: number, b: number): boolean => fillBad[s + b] - fillBad[s] === 0;

  const W = k + 1;
  const pref = new Uint8Array((n + 1) * W);
  pref[0] = 1;
  for (let i = 1; i <= n; i++) {
    for (let j = 0; j <= k; j++) {
      let ok = 0;
      if (line[i - 1] !== FILLED && pref[(i - 1) * W + j]) ok = 1;
      if (!ok && j > 0) {
        const b = clue[j - 1]!;
        if (i >= b && blockFits(i - b, b)) {
          if (i - b === 0) ok = pref[j - 1];
          else if (line[i - b - 1] !== FILLED && pref[(i - b - 1) * W + j - 1]) ok = 1;
        }
      }
      pref[i * W + j] = ok;
    }
  }
  const suff = new Uint8Array((n + 1) * W);
  suff[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = k; j >= 0; j--) {
      let ok = 0;
      if (line[i] !== FILLED && suff[(i + 1) * W + j]) ok = 1;
      if (!ok && j < k) {
        const b = clue[j]!;
        if (i + b <= n && blockFits(i, b)) {
          if (i + b === n) ok = suff[n * W + j + 1];
          else if (line[i + b] !== FILLED && suff[(i + b + 1) * W + j + 1]) ok = 1;
        }
      }
      suff[i * W + j] = ok;
    }
  }
  if (!pref[n * W + k]) return false;

  const diff = new Int32Array(n + 1);
  for (let j = 0; j < k; j++) {
    const b = clue[j]!;
    for (let s = 0; s + b <= n; s++) {
      if (!blockFits(s, b)) continue;
      const beforeOk = s === 0 ? !!pref[j] : (line[s - 1] !== FILLED && !!pref[(s - 1) * W + j]);
      const afterOk = s + b === n ? !!suff[n * W + j + 1] : (line[s + b] !== FILLED && !!suff[(s + b + 1) * W + j + 1]);
      if (beforeOk && afterOk) { diff[s]++; diff[s + b]--; }
    }
  }
  let run = 0;
  for (let p = 0; p < n; p++) {
    run += diff[p];
    const mayFill = run > 0;
    let mayEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (pref[p * W + j] && suff[(p + 1) * W + j]) { mayEmpty = true; break; }
    }
    if (line[p] === FILLED && !mayFill) return false;
    if (line[p] === EMPTY && !mayEmpty) return false;
    if (line[p] === UNKNOWN) {
      if (!mayFill && !mayEmpty) return false;
      if (!mayFill) line[p] = EMPTY;
      else if (!mayEmpty) line[p] = FILLED;
    }
  }
  return true;
}

// Per-cell fill probability over all consistent placements of a line,
// via forward/backward placement counts (floats). Null if inconsistent.
function lineMarginals(line: Int8Array, clue: Clue): Float64Array | null {
  const n = line.length;
  const k = clue.length;
  const fillBad = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) fillBad[i + 1] = fillBad[i] + (line[i] === EMPTY ? 1 : 0);
  const blockFits = (s: number, b: number): boolean => fillBad[s + b] - fillBad[s] === 0;
  const W = k + 1;
  const alpha = new Float64Array((n + 1) * W);
  alpha[0] = 1;
  for (let i = 1; i <= n; i++) {
    for (let j = 0; j <= k; j++) {
      let v = 0;
      if (line[i - 1] !== FILLED) v += alpha[(i - 1) * W + j];
      if (j > 0) {
        const b = clue[j - 1]!;
        if (i >= b && blockFits(i - b, b)) {
          if (i - b === 0) v += alpha[j - 1];
          else if (line[i - b - 1] !== FILLED) v += alpha[(i - b - 1) * W + j - 1];
        }
      }
      alpha[i * W + j] = v;
    }
  }
  const total = alpha[n * W + k];
  if (total === 0) return null;
  const beta = new Float64Array((n + 1) * W);
  beta[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = k; j >= 0; j--) {
      let v = 0;
      if (line[i] !== FILLED) v += beta[(i + 1) * W + j];
      if (j < k) {
        const b = clue[j]!;
        if (i + b <= n && blockFits(i, b)) {
          if (i + b === n) v += beta[n * W + j + 1];
          else if (line[i + b] !== FILLED) v += beta[(i + b + 1) * W + j + 1];
        }
      }
      beta[i * W + j] = v;
    }
  }
  const diff = new Float64Array(n + 1);
  for (let j = 0; j < k; j++) {
    const b = clue[j]!;
    for (let s = 0; s + b <= n; s++) {
      if (!blockFits(s, b)) continue;
      const before = s === 0 ? alpha[j] : (line[s - 1] !== FILLED ? alpha[(s - 1) * W + j] : 0);
      const after = s + b === n ? beta[n * W + j + 1] : (line[s + b] !== FILLED ? beta[(s + b + 1) * W + j + 1] : 0);
      const mass = before * after;
      if (mass > 0) { diff[s] += mass; diff[s + b] -= mass; }
    }
  }
  const out = new Float64Array(n);
  let run = 0;
  for (let p = 0; p < n; p++) { run += diff[p]; out[p] = run / total; }
  return out;
}

// Count consistent placements of a line, capped at cap+1.
function countPlacements(line: Int8Array, clue: Clue, cap: number): number {
  const n = line.length;
  const k = clue.length;
  const fillBad = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) fillBad[i + 1] = fillBad[i] + (line[i] === EMPTY ? 1 : 0);
  const W = k + 1;
  const cnt = new Int32Array((n + 1) * W);
  cnt[0] = 1;
  for (let i = 1; i <= n; i++) {
    for (let j = 0; j <= k; j++) {
      let v = 0;
      if (line[i - 1] !== FILLED) v += cnt[(i - 1) * W + j];
      if (j > 0) {
        const b = clue[j - 1]!;
        if (i >= b && fillBad[i] - fillBad[i - b] === 0) {
          if (i - b === 0) v += cnt[j - 1];
          else if (line[i - b - 1] !== FILLED) v += cnt[(i - b - 1) * W + j - 1];
        }
      }
      cnt[i * W + j] = v > cap ? cap + 1 : v;
    }
  }
  return cnt[n * W + k];
}

// Enumerate all consistent placements of a line (caller only calls this
// when the count is small). Each placement is a full FILLED/EMPTY line.
function enumPlacements(line: Int8Array, clue: Clue, cap: number, out: Int8Array[]): void {
  const n = line.length;
  const k = clue.length;
  const cur = new Int8Array(n).fill(EMPTY);
  const minStart = new Int32Array(k + 1);
  for (let j = 1; j <= k; j++) minStart[j] = minStart[j - 1] + clue[j - 1]! + 1;
  const rec = (j: number, pos: number): void => {
    if (out.length > cap) return;
    if (j === k) {
      for (let t = pos; t < n; t++) if (line[t] === FILLED) return;
      out.push(cur.slice());
      return;
    }
    const b = clue[j]!;
    let rem = 0;
    for (let t = j + 1; t < k; t++) rem += clue[t]! + 1;
    const last = n - b - rem;
    for (let s = Math.max(pos, minStart[j]); s <= last; s++) {
      let ok = true;
      for (let t = pos; t < s; t++) if (line[t] === FILLED) { ok = false; break; }
      if (!ok) break;
      if (s > 0 && line[s - 1] === FILLED) continue;
      for (let t = s; t < s + b; t++) if (line[t] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      for (let t = s; t < s + b; t++) cur[t] = FILLED;
      rec(j + 1, s + b + 1);
      for (let t = s; t < s + b; t++) cur[t] = EMPTY;
      if (out.length > cap) return;
    }
  };
  rec(0, 0);
}

// ---------------------------------------------------------------------------
// Puzzle state.
// ---------------------------------------------------------------------------
class Puzzle {
  w: number;
  h: number;
  rows: Clue[];
  cols: Clue[];
  g: Int8Array;

  constructor(w: number, h: number, rows: Clue[], cols: Clue[]) {
    this.w = w; this.h = h; this.rows = rows; this.cols = cols;
    this.g = new Int8Array(w * h);
  }
  clone(): Puzzle {
    const p = new Puzzle(this.w, this.h, this.rows, this.cols);
    p.g.set(this.g);
    return p;
  }
  rowLine(y: number): Int8Array {
    return this.g.subarray(y * this.w, (y + 1) * this.w);
  }
  colLine(x: number): Int8Array {
    const out = new Int8Array(this.h);
    for (let y = 0; y < this.h; y++) out[y] = this.g[y * this.w + x]!;
    return out;
  }
  writeCol(x: number, line: Int8Array): void {
    for (let y = 0; y < this.h; y++) this.g[y * this.w + x] = line[y]!;
  }
  unknownCount(): number {
    let c = 0;
    for (let i = 0; i < this.g.length; i++) if (this.g[i] === UNKNOWN) c++;
    return c;
  }
  solved(): boolean {
    return this.unknownCount() === 0;
  }
  propagate(): boolean {
    const dirtyR = new Uint8Array(this.h).fill(1);
    const dirtyC = new Uint8Array(this.w).fill(1);
    for (;;) {
      let anyChange = false;
      for (let y = 0; y < this.h; y++) {
        if (!dirtyR[y]) continue;
        dirtyR[y] = 0;
        const line = this.rowLine(y);
        const before = this.g.slice(y * this.w, (y + 1) * this.w);
        if (!solveLine(line, this.rows[y]!)) return false;
        for (let x = 0; x < this.w; x++) if (line[x] !== before[x]) { dirtyC[x] = 1; anyChange = true; }
      }
      for (let x = 0; x < this.w; x++) {
        if (!dirtyC[x]) continue;
        dirtyC[x] = 0;
        const line = this.colLine(x);
        const before = line.slice();
        if (!solveLine(line, this.cols[x]!)) return false;
        let ch = false;
        for (let y = 0; y < this.h; y++) if (line[y] !== before[y]) { dirtyR[y] = 1; ch = true; }
        if (ch) { this.writeCol(x, line); anyChange = true; }
      }
      if (!anyChange) return true;
    }
  }
}

// ---------------------------------------------------------------------------
// Search: propagate, then branch on a whole line -- the line (row or column)
// with the fewest consistent placements -- trying each placement in turn.
// Fallback: marginal-guided single-cell branch.
// ---------------------------------------------------------------------------
let nodes = 0;
const NODE_LIMIT = 500_000;
const PLACEMENT_CAP = 64;
let puzzleDeadline = 0;

function outOfTime(): boolean {
  return Date.now() > puzzleDeadline || Date.now() - START > DEADLINE_MS;
}

function search(p: Puzzle): Puzzle | null {
  if (outOfTime()) return null;
  if (!p.propagate()) return null;
  if (p.solved()) return p;
  if (++nodes > NODE_LIMIT) return null;

  // Line with the fewest consistent placements (> 1): branch over each.
  let bestKind = -1;
  let bestIdx = -1;
  let bestCount = PLACEMENT_CAP + 1;
  for (let y = 0; y < p.h; y++) {
    const line = p.rowLine(y);
    let unk = 0;
    for (let x = 0; x < p.w; x++) if (line[x] === UNKNOWN) unk++;
    if (unk === 0) continue;
    const c = countPlacements(line, p.rows[y]!, PLACEMENT_CAP);
    if (c > 1 && c < bestCount) { bestCount = c; bestKind = 0; bestIdx = y; if (c === 2) break; }
  }
  if (bestCount > 2) {
    for (let x = 0; x < p.w; x++) {
      const line = p.colLine(x);
      let unk = 0;
      for (let y = 0; y < p.h; y++) if (line[y] === UNKNOWN) unk++;
      if (unk === 0) continue;
      const c = countPlacements(line, p.cols[x]!, PLACEMENT_CAP);
      if (c > 1 && c < bestCount) { bestCount = c; bestKind = 1; bestIdx = x; if (c === 2) break; }
    }
  }

  if (bestKind >= 0 && bestCount <= PLACEMENT_CAP) {
    const isRow = bestKind === 0;
    const line = isRow ? p.rowLine(bestIdx).slice() : p.colLine(bestIdx);
    const clue = isRow ? p.rows[bestIdx]! : p.cols[bestIdx]!;
    const placements: Int8Array[] = [];
    enumPlacements(line, clue, PLACEMENT_CAP, placements);
    for (const pl of placements) {
      const child = p.clone();
      if (isRow) child.g.set(pl, bestIdx * p.w);
      else child.writeCol(bestIdx, pl);
      const r = search(child);
      if (r) return r;
      if (outOfTime()) return null;
    }
    return null;
  }

  // Fallback: marginal-guided single-cell branch. Combine each unknown
  // cell's row and column fill probabilities (product of odds) and branch
  // on the most extreme cell, trying its likely value first.
  const comb = new Float64Array(p.w * p.h);
  for (let y = 0; y < p.h; y++) {
    const m = lineMarginals(p.rowLine(y), p.rows[y]!);
    if (!m) return null;
    for (let x = 0; x < p.w; x++) {
      const v = Math.min(1 - 1e-6, Math.max(1e-6, m[x]!));
      comb[y * p.w + x] = v / (1 - v);
    }
  }
  for (let x = 0; x < p.w; x++) {
    const m = lineMarginals(p.colLine(x), p.cols[x]!);
    if (!m) return null;
    for (let y = 0; y < p.h; y++) {
      const v = Math.min(1 - 1e-6, Math.max(1e-6, m[y]!));
      const odds = comb[y * p.w + x]! * (v / (1 - v));
      comb[y * p.w + x] = odds / (1 + odds);
    }
  }
  let bx = -1, by = -1, best = -1, bestProb = 0.5;
  for (let y = 0; y < p.h; y++) {
    for (let x = 0; x < p.w; x++) {
      if (p.g[y * p.w + x] !== UNKNOWN) continue;
      const pr = comb[y * p.w + x]!;
      const ext = Math.abs(pr - 0.5);
      if (ext > best) { best = ext; bx = x; by = y; bestProb = pr; }
    }
  }
  const idx = by * p.w + bx;
  const order = bestProb >= 0.5 ? [FILLED, EMPTY] : [EMPTY, FILLED];
  for (const v of order) {
    const child = p.clone();
    child.g[idx] = v;
    const r = search(child);
    if (r) return r;
    if (outOfTime()) return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Driver: solve every instance, smallest first (bank the easy points early),
// each written as soon as it is solved. Unsolved instances still get a
// best-effort grid (unknowns written as '.') so every output file exists.
// ---------------------------------------------------------------------------
function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [w, h] = lines[0]!.trim().split(/\s+/).map(Number);
  const clue = (l: string): Clue => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + h).map(clue);
  const cols = lines.slice(1 + h, 1 + h + w).map(clue);
  return new Puzzle(w!, h!, rows, cols);
}

function render(p: Puzzle): string {
  const out: string[] = [];
  for (let y = 0; y < p.h; y++) {
    let s = '';
    for (let x = 0; x < p.w; x++) s += p.g[y * p.w + x] === FILLED ? '#' : '.';
    out.push(s);
  }
  return out.join('\n') + '\n';
}

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  const jobs: { id: string; p: Puzzle }[] = [];
  for (const id of ids) {
    const p = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    jobs.push({ id, p });
  }
  // Smallest area first: easy puzzles banked before the clock matters.
  jobs.sort((a, b) => a.p.w * a.p.h - b.p.w * b.p.h);
  const done = new Set<string>();
  for (let ji = 0; ji < jobs.length; ji++) {
    const { id, p } = jobs[ji]!;
    nodes = 0;
    // Fair share of the remaining budget for this puzzle; leftover time
    // from fast puzzles rolls forward to the later (bigger) ones.
    const remaining = jobs.length - ji;
    puzzleDeadline = Math.min(START + DEADLINE_MS, Date.now() + Math.max(500, (START + DEADLINE_MS - Date.now()) / remaining));
    const solved = search(p);
    const finalGrid = solved ?? p;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), render(finalGrid));
    done.add(id);
    if (Date.now() - START > DEADLINE_MS) {
      // Out of time: only the not-yet-written instances still need files.
      for (const rest of jobs) {
        if (done.has(rest.id)) continue;
        mkdirSync(join(O, rest.id), { recursive: true });
        writeFileSync(join(O, rest.id, 'solution.txt'), render(rest.p));
      }
      break;
    }
  }
}

main();
