// Rubik's Cube solver — my own two-phase (Kociemba) implementation.
// Cube model (facelet string, cubie moves) follows the competition's published
// model: make.fun's cube.mjs, ported from cubejs 1.3.2 (MIT, "Copyright (c) 2013-2017
// Petri Lehtinen", "Copyright (c) 2018 Ludovic Fernandez"). The search
// (coordinates, pruning tables, two-phase IDA*) is written here from scratch.
// Plain JavaScript, no dependencies, no randomness, no clock. Deterministic:
// the search is budgeted by node counts and depths, never by time.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
export const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
export const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

export const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
export const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
export const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
export const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
export const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations and orientation changes (U R F D L B).
export const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export function newCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
export function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
// Apply one basic face turn (0..5) to cube c, in place.
export function applyBasic(c, face) {
  const m = BASIC[face];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + m.eo[to]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}
// Move number m: face x 3 + power (0 quarter, 1 half, 2 counter-quarter).
export function applyMove(c, m) {
  const face = (m / 3) | 0;
  for (let k = 0; k <= m % 3; k++) applyBasic(c, face);
  return c;
}
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}
export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = newCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---- Part 2: coordinates, move tables, pruning tables (all generated at startup by BFS; deterministic) ----

// Combination C(n,k), 0 when k<0 or k>n.
export function Cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
export const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// --- twist: corner orientation as base-3 of co[0..6]; co[7] follows from sum%3==0.
export function twistOf(c) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i]; return t; }
export function twistToCube(t) {
  const c = newCube();
  let s = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
// --- flip: edge orientation as base-2 of eo[0..10]; eo[11] follows from even parity.
export function flipOf(c) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + c.eo[i]; return f; }
export function flipToCube(f) {
  const c = newCube();
  let s = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = f % 2; s += c.eo[i]; f = (f / 2) | 0; }
  c.eo[11] = s % 2;
  return c;
}
// --- slice: combination index of the positions holding the 4 UD-slice edges (FR=8,FL=9,BL=10,BR=11),
// ranked so the solved positions {8,9,10,11} map to 0.
export function sliceOf(c) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return 494 - (Cnk(pos[0], 1) + Cnk(pos[1], 2) + Cnk(pos[2], 3) + Cnk(pos[3], 4));
}
export function sliceToCube(s) {
  const c = newCube();
  // Unrank the raw index 494 - s: largest p3 with C(p3,4)<=rem, then p2, p1, p0.
  let rem = 494 - s; const pos = [];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (Cnk(p + 1, k) <= rem) p++;
    pos.push(p); rem -= Cnk(p, k);
  }
  pos.sort((a, b) => a - b);
  // Place slice edges 8..11 at those positions (in order), UD edges 0..7 elsewhere (in order).
  const sliceEdges = [8, 9, 10, 11]; const udEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0, ui = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = pos.includes(i) ? sliceEdges[si++] : udEdges[ui++];
  return c;
}
// --- corner permutation: factorial number system over cp.
export function cornerPermOf(c) {
  let p = 0;
  for (let i = 0; i < 7; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) smaller++;
    p += smaller * FACT[7 - i];
  }
  return p;
}
export function cornerPermToCube(p) {
  const c = newCube();
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 7; i++) {
    const f = FACT[7 - i];
    const idx = (p / f) | 0;
    c.cp[i] = avail.splice(idx, 1)[0];
    p %= f;
  }
  c.cp[7] = avail[0];
  return c;
}
// --- UD edge permutation (edges 0..7 among positions 0..7) and slice edge permutation (edges 8..11 among positions 8..11).
export function edgeUDPermOf(c) {
  const seq = c.ep.slice(0, 8);
  let p = 0;
  for (let i = 0; i < 7; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (seq[j] < seq[i]) smaller++;
    p += smaller * FACT[7 - i];
  }
  return p;
}
export function edgeUDPermToCube(p) {
  const c = newCube();
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 7; i++) {
    const f = FACT[7 - i];
    const idx = (p / f) | 0;
    c.ep[i] = avail.splice(idx, 1)[0];
    p %= f;
  }
  c.ep[7] = avail[0];
  return c;
}
export function edgeSlicePermOf(c) {
  const seq = c.ep.slice(8, 12).map((e) => e - 8);
  let p = 0;
  for (let i = 0; i < 3; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (seq[j] < seq[i]) smaller++;
    p += smaller * FACT[3 - i];
  }
  return p;
}
export function edgeSlicePermToCube(p) {
  const c = newCube();
  const avail = [0, 1, 2, 3];
  for (let i = 0; i < 3; i++) {
    const f = FACT[3 - i];
    const idx = (p / f) | 0;
    c.ep[8 + i] = avail.splice(idx, 1)[0] + 8;
    p %= f;
  }
  c.ep[11] = avail[0] + 8;
  return c;
}

// Build a move table: table[coord][move] = coord after the move, by decoding, applying, encoding.
export function buildMoveTable(size, moves, toCube, ofCoord) {
  const table = new Array(size);
  for (let i = 0; i < size; i++) {
    const row = new Array(moves.length);
    for (let m = 0; m < moves.length; m++) {
      const c = toCube(i);
      applyMove(c, moves[m]);
      row[m] = ofCoord(c);
    }
    table[i] = row;
  }
  return table;
}
// BFS pruning table: prun[coord] = min moves to reach 0 using the move table.
export function buildPrunTable(size, moveTable) {
  const prun = new Int8Array(size).fill(-1);
  prun[0] = 0;
  let depth = 0;
  let frontier = [0];
  while (frontier.length) {
    const next = [];
    for (const s of frontier) {
      const row = moveTable[s];
      for (let m = 0; m < row.length; m++) {
        const t = row[m];
        if (prun[t] < 0) { prun[t] = depth + 1; next.push(t); }
      }
    }
    frontier = next;
    depth++;
  }
  return prun;
}

export const MOVES18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase-2 moves: U,U2,U',D,D2,D',R2,L2,F2,B2.
export const MOVES10 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---- Combined pruning tables (tighter lower bounds; the key to a fast search) ----
// dist1: max of (flip,slice) and (twist,slice) pair distances.
// dist2: max of (edgePerm,slicePerm,parity) and (cornerPerm,slicePerm,parity) triple distances.
export function parityOfCorners(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}
// A quarter turn (power 0 or 2) flips corner parity; a half turn (power 1) keeps it.
export function parityFlip(m) { return (m % 3 !== 1) ? 1 : 0; }

// BFS over pairs (a,b): index a*sizeB + b; transitions from the two move tables.
export function buildPairPrun(sizeA, sizeB, moveA, moveB) {
  const n = sizeA * sizeB;
  const prun = new Int8Array(n).fill(-1);
  prun[0] = 0;
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s];
    const a = (s / sizeB) | 0, b = s % sizeB;
    const rowA = moveA[a], rowB = moveB[b];
    for (let m = 0; m < 18; m++) {
      const t = rowA[m] * sizeB + rowB[m];
      if (prun[t] < 0) { prun[t] = d + 1; queue[tail++] = t; }
    }
  }
  return prun;
}

// BFS over triples (perm, slicePerm, parity) for phase 2: index (perm*24 + slicePerm)*2 + parity.
export function buildTriplePrun(movePerm, moveSlice) {
  const n = 40320 * 24 * 2;
  const prun = new Int8Array(n).fill(-1);
  prun[0] = 0;
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s];
    const parity = s % 2;
    const tmp = (s / 2) | 0;
    const slicePerm = tmp % 24;
    const perm = (tmp / 24) | 0;
    const rowP = movePerm[perm], rowS = moveSlice[slicePerm];
    for (let k = 0; k < 10; k++) {
      const t = (rowP[k] * 24 + rowS[k]) * 2 + (parity ^ parityFlip(MOVES10[k]));
      if (prun[t] < 0) { prun[t] = d + 1; queue[tail++] = t; }
    }
  }
  return prun;
}

export let SLICE_FLIP, SLICE_TWIST, SLICE_URTODF_PARITY, SLICE_URFTODLF_PARITY;
export function dist1(flip, twist, slice) {
  return Math.max(SLICE_FLIP[flip * 495 + slice], SLICE_TWIST[twist * 495 + slice]);
}
export function dist2(urtodf, urftodlf, slicePerm, parity) {
  return Math.max(
    SLICE_URTODF_PARITY[(urtodf * 24 + slicePerm) * 2 + parity],
    SLICE_URFTODLF_PARITY[(urftodlf * 24 + slicePerm) * 2 + parity]
  );
}

// Moves allowed after a move of face `last` (6 = none): no face twice running,
// and opposite faces only in the order U D, R L, F B.
export function nextMoves(last, moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6) { out.push(m); continue; }
    if (face === last) continue;
    if (face === last - 3) continue;
    out.push(m);
  }
  return out;
}
export const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(last, MOVES18));
export const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, MOVES10));
export const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES10) IN_MOVES2[m] = 1;

export let TWIST_MOVE, FLIP_MOVE, SLICE_MOVE, TWIST_PRUN, FLIP_PRUN, SLICE_PRUN;
export let CORNER_MOVE, EDGEUD_MOVE, EDGESLICE_MOVE, CORNER_PRUN, EDGEUD_PRUN, EDGESLICE_PRUN;
export function initTables() {
  TWIST_MOVE = buildMoveTable(2187, MOVES18, twistToCube, twistOf);
  FLIP_MOVE = buildMoveTable(2048, MOVES18, flipToCube, flipOf);
  SLICE_MOVE = buildMoveTable(495, MOVES18, sliceToCube, sliceOf);
  TWIST_PRUN = buildPrunTable(2187, TWIST_MOVE);
  FLIP_PRUN = buildPrunTable(2048, FLIP_MOVE);
  SLICE_PRUN = buildPrunTable(495, SLICE_MOVE);
  CORNER_MOVE = buildMoveTable(40320, MOVES10, cornerPermToCube, cornerPermOf);
  EDGEUD_MOVE = buildMoveTable(40320, MOVES10, edgeUDPermToCube, edgeUDPermOf);
  EDGESLICE_MOVE = buildMoveTable(24, MOVES10, edgeSlicePermToCube, edgeSlicePermOf);
  CORNER_PRUN = buildPrunTable(40320, CORNER_MOVE);
  EDGEUD_PRUN = buildPrunTable(40320, EDGEUD_MOVE);
  EDGESLICE_PRUN = buildPrunTable(24, EDGESLICE_MOVE);
  SLICE_FLIP = buildPairPrun(2048, 495, FLIP_MOVE, SLICE_MOVE);
  SLICE_TWIST = buildPairPrun(2187, 495, TWIST_MOVE, SLICE_MOVE);
  SLICE_URTODF_PARITY = buildTriplePrun(EDGEUD_MOVE, EDGESLICE_MOVE);
  SLICE_URFTODLF_PARITY = buildTriplePrun(CORNER_MOVE, EDGESLICE_MOVE);
}

// ---- Part 3: two-phase search (Kociemba's algorithm; budgets are node counts, never the clock) ----

export const NODES_PER_CUBE = 8000000; // max search nodes per cube
export const MAX_TOTAL = 22;           // accept totals up to 22 moves (the house baseline's max)

// Phase-2 DFS: is there a completion of exactly `togo` moves from this state?
// Fills path[depth..depth+togo) on success.
export function phase2DFS(depth, togo, urtodf, urftodlf, slicePerm, parity, lastFace, path, state) {
  if (state.nodes >= state.cap) { state.stop = true; return false; }
  state.nodes++;
  if (togo === 0) return dist2(urtodf, urftodlf, slicePerm, parity) === 0;
  if (dist2(urtodf, urftodlf, slicePerm, parity) > togo) return false;
  for (const m of NEXT2[lastFace]) {
    const k = MOVES10.indexOf(m);
    path[depth] = m;
    if (phase2DFS(depth + 1, togo - 1, EDGEUD_MOVE[urtodf][k], CORNER_MOVE[urftodlf][k], EDGESLICE_MOVE[slicePerm][k], parity ^ parityFlip(m), (m / 3) | 0, path, state)) return true;
    if (state.stop) return false;
  }
  return false;
}

// Try phase 2 after a phase-1 path of length d1; update state.best when a shorter total is found.
export function startPhase2(cube, d1, path, state) {
  const c1 = cloneCube(cube);
  for (let i = 0; i < d1; i++) applyMove(c1, path[i]);
  const urtodf = edgeUDPermOf(c1), urftodlf = cornerPermOf(c1), slicePerm = edgeSlicePermOf(c1), parity = parityOfCorners(c1);
  const lastFace = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
  const d2min = dist2(urtodf, urftodlf, slicePerm, parity);
  for (let d2 = d2min; d1 + d2 < state.bestLen; d2++) {
    if (phase2DFS(d1, d2, urtodf, urftodlf, slicePerm, parity, lastFace, path, state)) {
      state.best = Array.from(path.subarray(0, d1 + d2));
      state.bestLen = d1 + d2;
      return;
    }
    if (state.stop) return;
  }
}

// Phase-1 DFS to exactly `togo` more moves; at the subgroup, try phase 2.
export function phase1DFS(cube, depth, togo, flip, twist, slice, lastFace, path, state) {
  if (state.nodes >= state.cap) { state.stop = true; return; }
  state.nodes++;
  if (togo === 0) {
    if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(cube, depth, path, state);
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  for (const m of NEXT1[lastFace]) {
    path[depth] = m;
    phase1DFS(cube, depth + 1, togo - 1, FLIP_MOVE[flip][m], TWIST_MOVE[twist][m], SLICE_MOVE[slice][m], (m / 3) | 0, path, state);
    if (state.stop) return;
  }
}

// Solve one cube (facelet string) -> array of move indices (shortest found within budget), or null.
export function solveCube(faceletString) {
  const cube = fromFacelets(faceletString);
  if (cube === null) return null;
  if (isSolved(cube)) return [];
  const state = { nodes: 0, cap: NODES_PER_CUBE, stop: false, best: null, bestLen: MAX_TOTAL + 1 };
  const path = new Int8Array(64);
  const flip0 = flipOf(cube), twist0 = twistOf(cube), slice0 = sliceOf(cube);
  for (let d1 = 0; d1 < state.bestLen && !state.stop; d1++) {
    phase1DFS(cube, 0, d1, flip0, twist0, slice0, 6, path, state);
  }
  return state.best;
}

// ---- Part 4: driver — /input/<id>/cube.txt -> /output/<id>/solution.txt ----
export const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
export const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  let moves = [];
  try {
    const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const sol = solveCube(s);
    if (sol !== null) moves = sol;
  } catch (e) {
    moves = [];
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
