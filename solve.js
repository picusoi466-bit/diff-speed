// Fast Myers line diff, byte-identical to makefun-diff 1.0.0.
//
// The reference (vendor/makefun-diff in the kit, derived from jsdiff 9.0.0) spends its time allocating one path
// object and one component object per (depth, diagonal) cell of the search, plus a fresh string per line in
// tokenize. This module does the same search with no per-cell allocation at all:
//
//   - Lines are interned once: each distinct line string gets an integer id (one Map for both texts, so a line
//     shared by the two texts has one id), the texts become Int32Arrays of ids, and every comparison in the
//     search is an integer compare. The sliced line strings are the reference's own tokens (a line with its
//     "\n", the last one without when the text does not end in one), so equality is exact.
//   - The search keeps, per depth d, one Int32Array V[d] of the furthest old-lines-consumed per diagonal
//     (index j = (k + d) / 2), with -1 for a diagonal no path reached. A cell reads its two candidates from
//     V[d - 1], applies make.fun's tie-break (the deletion when the deletion's and the insertion's post-move
//     positions are equal), then follows the snake of equal lines. No path objects, no linked lists.
//   - The edit script is rebuilt by walking the stored V arrays back from the first depth that reaches both
//     ends, applying the same candidate rule at every step, so the script is the forward search's own.
//   - The patch is built in one pass, pushing op and line as separate pieces (no per-line string concat).
//
// Correctness first: every rule of the reference is mirrored, including the deletion-preferred tie-break, the
// no-pruning of edge diagonals, and the bound checks on both texts.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Intern one line string, returning its id (shared by both texts). */
function intern(str, table, strs) {
  let id = table.get(str);
  if (id === undefined) {
    id = strs.length;
    table.set(str, id);
    strs.push(str);
  }
  return id;
}

/**
 * A text's lines as ids into `strs`, one entry per line: a line is the text up to and including its "\n",
 * and a last line with no "\n" is a line too. The empty text has no lines.
 */
function tokenizeIds(text, table, strs) {
  const ids = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      if (start < text.length) ids.push(intern(text.slice(start), table, strs));
      break;
    }
    ids.push(intern(text.slice(start, nl + 1), table, strs));
    start = nl + 1;
  }
  return Int32Array.from(ids);
}

/**
 * The edit script of A into B as a flat op array (KEEP/DELETE/INSERT, one per line), in order.
 * A and B are the middle slices (common prefix and suffix already stripped).
 */
function myersOps(A, B) {
  const N = A.length;
  const M = B.length;
  if (N === 0 && M === 0) return new Int8Array(0);

  // V[d][j], j = (k + d) / 2, is the old lines consumed on diagonal k = 2j - d after the snake, -1 when no
  // path reached that diagonal at that depth.
  const V = [];
  // Depth 0: the snake from (0, 0).
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[x] === B[y]) {
    x++;
    y++;
  }
  V.push(new Int32Array([x]));
  if (x === N && y === M) return new Int8Array(x); // all kept

  let D = -1;
  let KD = 0;
  const maxEdit = N + M;
  for (let d = 1; d <= maxEdit; d++) {
    const prev = V[d - 1];
    const cur = new Int32Array(d + 1);
    let done = false;
    for (let j = 0; j <= d; j++) {
      const k = 2 * j - d;
      // The deletion candidate (diagonal k - 1 at depth d - 1) and the insertion candidate (k + 1).
      let delValid = false;
      let insValid = false;
      let xd = -1;
      let xi = -1;
      if (j > 0) {
        const v = prev[j - 1];
        if (v !== -1 && v < N) {
          delValid = true;
          xd = v;
        }
      }
      if (j < d) {
        const v = prev[j];
        if (v !== -1 && v - 1 - k < M) {
          insValid = true;
          xi = v;
        }
      }
      if (!delValid && !insValid) {
        cur[j] = -1;
        continue;
      }
      // make.fun's tie-break: the candidate further into the old text, the deletion when both reach one
      // point. byDeletion is the deletion's old position after its move, byInsertion the insertion's.
      const byDel = delValid ? xd : -2;
      const byIns = insValid ? xi - 1 : -2;
      let xv = byDel >= byIns ? xd + 1 : xi;
      // The snake: every run of lines equal in both, as far as it goes.
      let xx = xv;
      let yy = xv - k;
      while (xx < N && yy < M && A[xx] === B[yy]) {
        xx++;
        yy++;
      }
      cur[j] = xx;
      if (xx === N && yy === M) {
        D = d;
        KD = k;
        done = true;
        break;
      }
    }
    V.push(cur);
    if (done) break;
  }
  if (D === -1) throw new Error('diff: the search ended without reaching both ends');

  // Walk back from (D, KD), applying the same candidate rule at every step, so the script is the forward
  // search's own. Collected backwards (the snake after each move, then the move), then reversed.
  const rev = [];
  let d = D;
  let j = (KD + D) / 2;
  x = V[D][j];
  while (d > 0) {
    const k = 2 * j - d;
    const prev = V[d - 1];
    let delValid = false;
    let insValid = false;
    let xd = -1;
    let xi = -1;
    if (j > 0) {
      const v = prev[j - 1];
      if (v !== -1 && v < N) {
        delValid = true;
        xd = v;
      }
    }
    if (j < d) {
      const v = prev[j];
      if (v !== -1 && v - 1 - k < M) {
        insValid = true;
        xi = v;
      }
    }
    const byDel = delValid ? xd : -2;
    const byIns = insValid ? xi - 1 : -2;
    const isDel = byDel >= byIns;
    const xMove = isDel ? xd + 1 : xi;
    const snake = x - xMove;
    for (let t = 0; t < snake; t++) rev.push(KEEP);
    rev.push(isDel ? DELETE : INSERT);
    if (isDel) {
      j -= 1;
      x = xd;
    } else {
      x = xi;
    }
    d--;
  }
  // Depth 0: the opening snake.
  for (let t = 0; t < x; t++) rev.push(KEEP);
  rev.reverse();
  return Int8Array.from(rev);
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function pushWritten(out, op, line) {
  if (line.endsWith('\n')) {
    out.push(op, line);
  } else {
    out.push(op, line, '\n%\n');
  }
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const table = new Map();
  const strs = [];
  const a = tokenizeIds(input.old, table, strs);
  const b = tokenizeIds(input.new, table, strs);
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  // The runs: the kept prefix, the middle's edit script, the kept suffix.
  const mid = myersOps(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix));
  const ops = new Int8Array(prefix + mid.length + suffix);
  ops.fill(KEEP, 0, prefix);
  ops.set(mid, prefix);
  ops.fill(KEEP, prefix + mid.length);
  const runs = [];
  for (let i = 0; i < ops.length; ) {
    const kind = ops[i];
    let j = i + 1;
    while (j < ops.length && ops[j] === kind) j++;
    runs.push({ kind, count: j - i });
    i = j;
  }

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and
  // new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushWritten(out, '=', strs[a[at]]);
      for (let i = 0; i < c.dels; i++) pushWritten(out, '-', strs[a[c.o + i]]);
      for (let i = 0; i < c.ins; i++) pushWritten(out, '+', strs[b[c.p + i]]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushWritten(out, '=', strs[a[at]]);
  }
  return out.join('');
}
