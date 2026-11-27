[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/picusoi466-bit/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/picusoi466-bit/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# Diff two texts faster

A fast Myers line diff, byte-identical to makefun-diff 1.0.0, for the
[make.fun bounty](https://make.fun/bounty/diff-speed-01-run-20261126).

`run(input)` in `solve.js` returns make.fun's own patch of `{ old, new }`:
the common prefix, then the common suffix, then Myers's greedy search with
the deletion-preferred tie-break, rendered as `makefun-diff/1` hunks with up
to 3 kept lines of context. It is a from-scratch implementation, written for
speed:

- lines are interned once (one Map for both texts), so the search compares
  integers, not strings;
- the search keeps one `Int32Array` per depth of the furthest old-lines
  reached per diagonal, with no per-cell allocation — no path objects, no
  linked lists — and rebuilds the edit script by walking those arrays back;
- the patch is built in one pass, pushing op and line as separate pieces.

`main.ts` is the kit's driver: it reads every case from `/input/cases.json`,
answers each with `run`, and writes `/output/answers.json`.

On the practice set (4 cases, ~21k–31k lines each) it is about 3.5x faster
than the house baseline (makefun-diff 1.0.0 itself), with byte-identical
answers on every case.
