// Rubik's Cube solver entry for make.fun bounty rubiks-cube-solver-01-run-20261129.
// Herbert Kociemba's two-phase algorithm, implemented from scratch for this entry.
//
// Cube model: ported from the kit's program/generator/subject/cube.mjs, itself a port
// of cubejs 1.3.2 (MIT, "Copyright (c) 2013-2017 Petri Lehtinen <petri@digip.org>",
// "Copyright (c) 2018 Ludovic Fernandez"). The two-phase coordinates, move tables,
// pruning tables and search follow Kociemba's algorithm as cubejs implements it
// (baselines/two-phase/twophase.mjs, MIT), with the coordinate decomposition below
// (full corner permutation, UD-edge permutation, slice-edge permutation) and combined
// pruning tables, and the search optimised for the shortest solution within a
// node budget (never the clock), so two executions write the same bytes.
//
// Self-contained: Node built-ins only, no imports of kit files, no network, no clock.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Facelet string: 54 letters, faces U, R, F, D, L, B, nine facelets each, read row
// by row as the face is seen from outside with U up for R, F, L and B, F at the
// bottom of U's picture and F at the top of D's. Solved cube is U*9 R*9 F*9 D*9 L*9 B*9.
// A move is a face letter for a clockwise quarter turn as seen looking at it, the
// letter and 2 for a half turn, or the letter and ' for a counter-clockwise quarter
// turn (half-turn metric, each counts one move). Centres never move.

const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB and edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations and orientation changes (cubejs's Cube.moves, U R F D L B).
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cube in cubie form: cp, co (8 corners), ep, eo (12 edges).
class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  cornerMultiply(m) {
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  // Applies move number m (face x 3 + power: power 0 a quarter turn, 1 a half, 2 a counter-quarter).
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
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
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

// The name of move number m: U, U2, U', R, ...
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
// twist: corner orientation, 2187 (base-3 of co[0..6]; co[7] fixed by the sum).
// flip: edge orientation, 2048 (base-2 of eo[0..10]; eo[11] fixed by the sum).
// slice: which 4 of the 12 edge positions hold the middle-slice edges (FR, FL, BL,
//   BR = values 8..11), 495. Ranked so the solved positions {8,9,10,11} map to 0:
//   rank = 494 - (C(q0,1) + C(q1,2) + C(q2,3) + C(q3,4)) for the sorted positions
//   q0<q1<q2<q3 of the slice edges. (The plain sum ranks the solved set 494.)
// cornerPerm: permutation of the 8 corners, 40320 (Lehmer code of cp).
// edgeUDPerm: permutation of the 8 UD edges (values 0..7) within the 8 UD positions
//   (0..7), 40320. Only defined inside the phase-1 subgroup, where the UD edges stay
//   in the UD positions; phase 2 only ever reads it there.
// edgeSlicePerm: permutation of the 4 slice edges (values 8..11) within the 4 slice
//   positions (8..11), 24. Likewise only defined inside the subgroup.

const Cnk = (n, k) => {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];

// Lehmer code of a permutation of 0..n-1.
function permToIndex(perm) {
  const n = perm.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx, n) {
  const elems = [];
  for (let i = 0; i < n; i++) elems.push(i);
  const perm = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx %= f;
    perm[i] = elems.splice(c, 1)[0];
  }
  return perm;
}

const COORD = {
  twist: {
    set(cube, v) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; cube.co[i] = o; parity += o; }
      cube.co[7] = (3 - (parity % 3)) % 3;
      cube.cp = [0, 1, 2, 3, 4, 5, 6, 7];
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube, v) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; cube.eo[i] = o; parity += o; }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      cube.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  slice: {
    set(cube, v) {
      // Positions of the 4 slice edges for rank v; UD edges fill the rest ascending.
      let s = 494 - v;
      let q3 = 11; while (Cnk(q3, 4) > s) q3--;
      s -= Cnk(q3, 4);
      let q2 = q3 - 1; while (Cnk(q2, 3) > s) q2--;
      s -= Cnk(q2, 3);
      let q1 = q2 - 1; while (Cnk(q1, 2) > s) q1--;
      s -= Cnk(q1, 2);
      const q0 = s;
      const pos = [q0, q1, q2, q3];
      const sliceEdges = [8, 9, 10, 11];
      const udEdges = [0, 1, 2, 3, 4, 5, 6, 7];
      let si = 0, ui = 0;
      for (let i = 0; i < 12; i++) {
        if (pos.indexOf(i) >= 0) cube.ep[i] = sliceEdges[si++];
        else cube.ep[i] = udEdges[ui++];
      }
      cube.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      return cube;
    },
    get(cube) {
      const q = [];
      for (let i = 0; i < 12; i++) if (cube.ep[i] >= 8) q.push(i);
      return 494 - (Cnk(q[0], 1) + Cnk(q[1], 2) + Cnk(q[2], 3) + Cnk(q[3], 4));
    },
  },
  cornerPerm: {
    set(cube, v) { cube.cp = indexToPerm(v, 8); cube.co = [0, 0, 0, 0, 0, 0, 0, 0]; return cube; },
    get(cube) { return permToIndex(cube.cp); },
  },
  edgeUDPerm: {
    // Subgroup cube: UD edges in UD positions per v, slice edges in place.
    set(cube, v) {
      const p = indexToPerm(v, 8);
      for (let i = 0; i < 8; i++) cube.ep[i] = p[i];
      for (let i = 8; i < 12; i++) cube.ep[i] = i;
      cube.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      return cube;
    },
    get(cube) { return permToIndex(cube.ep.slice(0, 8)); },
  },
  edgeSlicePerm: {
    // Subgroup cube: slice edges in slice positions per v, UD edges in place.
    set(cube, v) {
      const p = indexToPerm(v, 4);
      for (let i = 0; i < 8; i++) cube.ep[i] = i;
      for (let i = 0; i < 4; i++) cube.ep[8 + i] = 8 + p[i];
      cube.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      return cube;
    },
    get(cube) { return permToIndex(cube.ep.slice(8, 12).map((x) => x - 8)); },
  },
};

// Corner parity: inversions of cp mod 2 (quarter turns flip it, half turns keep it).
function cornerParity(cube) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_CORNER = 40320;
const N_EDGEUD = 40320;
const N_EDGESLICE = 24;
const N_PARITY = 2;

// Phase 2's moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const MOVES2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// PARITY_MOVE[parity][m]: quarter turns flip corner parity, half turns keep it.
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// The moves allowed after a move of face f (no face twice running, opposite faces
// only in the order U D, R L, F B).
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));

const T = {};

function moveTable(coord, size, isCorner) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = isCorner ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = [0];
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const d = table[i];
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (table[j] === 255) { table[j] = d + 1; queue.push(j); }
    }
  }
  return table;
}

function initTables() {
  if (T.ready) return;
  T.twist = moveTable('twist', N_TWIST, true);
  T.flip = moveTable('flip', N_FLIP, false);
  T.slice = moveTable('slice', N_SLICE, false);
  T.cornerPerm = moveTable('cornerPerm', N_CORNER, true);
  T.edgeUDPerm = moveTable('edgeUDPerm', N_EDGEUD, false);
  T.edgeSlicePerm = moveTable('edgeSlicePerm', N_EDGESLICE, false);
  const all = Array.from({ length: 18 }, (_, m) => m);
  // Phase 1: (flip, slice) and (twist, slice) pair distances.
  T.sliceFlip = pruningTable(N_FLIP * N_SLICE, all, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  T.sliceTwist = pruningTable(N_TWIST * N_SLICE, all, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  // Phase 2: (edgeUDPerm, edgeSlicePerm, parity) and (cornerPerm, edgeSlicePerm, parity).
  T.sliceURtoDFParity = pruningTable(N_EDGEUD * N_EDGESLICE * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_EDGESLICE;
    const c = ((i / 2 / N_EDGESLICE) | 0);
    return (T.edgeUDPerm[c * 18 + m] * N_EDGESLICE + T.edgeSlicePerm[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURFtoDLFParity = pruningTable(N_CORNER * N_EDGESLICE * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_EDGESLICE;
    const c = ((i / 2 / N_EDGESLICE) | 0);
    return (T.cornerPerm[c * 18 + m] * N_EDGESLICE + T.edgeSlicePerm[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ---------------------------------------------------------------- search
// The shortest two-phase solution the search finds within the node budget:
// phase 1 by iterative deepening into the subgroup <U, D, R2, F2, L2, B2>, then
// for each phase-1 solution phase 2 inside the moves left. Deterministic: it
// counts nodes, never the clock.
const NODES_PER_CUBE = 8000000;
const MAX_TOTAL = 22;

function solve(cube) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const slice0 = COORD.slice.get(cube);
  const path = new Int8Array(64);
  let best = null;
  let bestLen = MAX_TOTAL + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) => Math.max(T.sliceFlip[flip * N_SLICE + slice], T.sliceTwist[twist * N_SLICE + slice]);
  const dist2 = (ud, corner, slice, parity) =>
    Math.max(T.sliceURtoDFParity[(ud * N_EDGESLICE + slice) * 2 + parity], T.sliceURFtoDLFParity[(corner * N_EDGESLICE + slice) * 2 + parity]);

  function phase2(depth, togo, ud, corner, slice, parity, last) {
    if (++spent > NODES_PER_CUBE) { stop = true; return false; }
    if (togo === 0) return dist2(ud, corner, slice, parity) === 0;
    if (dist2(ud, corner, slice, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.edgeUDPerm[ud * 18 + m], T.cornerPerm[corner * 18 + m], T.edgeSlicePerm[slice * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Replay the phase-1 path on a cube to read the phase-2 coordinates (the cube
    // is in the subgroup here, so they are defined).
    const c = cube.clone();
    for (let i = 0; i < d1; i++) c.turn(path[i]);
    const ud = COORD.edgeUDPerm.get(c);
    const corner = COORD.cornerPerm.get(c);
    const slice = COORD.edgeSlicePerm.get(c);
    const parity = cornerParity(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(ud, corner, slice, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, ud, corner, slice, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > NODES_PER_CUBE) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.slice[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ---------------------------------------------------------------- driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  let moves = [];
  try {
    const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) moves = solve(cube) ?? [];
  } catch (e) {
    moves = [];
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
