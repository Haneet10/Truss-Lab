/**
 * Performance budget. The app re-solves the whole structure (every case,
 * every combination, every S16 check) on each pointer move, so a solve must
 * fit comfortably inside one 60 fps frame (16.7 ms) with room for drawing.
 * Budgets are about 5–10× today's timings so a slow CI runner does not flake,
 * but an accidental O(n⁴) or a re-factorisation per case would fail them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse } from "../src/solver.js";
import { buildPreset, PRESETS } from "../src/presets.js";
import { normaliseModel } from "../src/loads.js";
import { reportHtml } from "../src/report.js";
import { sizeMembers } from "../src/optimise.js";

const SOLVE_BUDGET_MS = 8; // half a frame
const REPORT_BUDGET_MS = 40;
const SIZING_BUDGET_MS = 250;

/** Median time of fn over n runs after a warm-up, ms. */
function median(fn, n = 25) {
  for (let i = 0; i < 5; i++) fn();
  const t = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    fn();
    t.push(performance.now() - t0);
  }
  return t.sort((a, b) => a - b)[n >> 1];
}

/** A long Pratt truss with n panels: 4n − 1 members, three cases. */
function longPratt(n) {
  const nodes = [];
  const members = [];
  for (let i = 0; i <= n; i++) nodes.push({ x: 2 * i, y: 0, loads: i && i < n ? { D: [0, -5], L: [0, -10], S: [0, -8] } : {} });
  for (let i = 0; i <= n; i++) nodes.push({ x: 2 * i, y: 2 });
  nodes[0].support = "pin";
  nodes[n].support = "rollerY";
  const top = (i) => n + 1 + i;
  for (let i = 0; i < n; i++) members.push({ a: i, b: i + 1, section: "SHS127x8" }, { a: top(i), b: top(i + 1), section: "SHS127x8" });
  for (let i = 0; i <= n; i++) members.push({ a: i, b: top(i), section: "SHS89x6.4" });
  for (let i = 0; i < n; i++) members.push(i < n / 2 ? { a: top(i), b: i + 1, section: "SHS89x6.4" } : { a: i, b: top(i + 1), section: "SHS89x6.4" });
  return normaliseModel({
    nodes, members,
    cases: [{ id: "D", kind: "D", name: "Dead", selfWeight: true }, { id: "L", kind: "L", name: "Live" }, { id: "S", kind: "S", name: "Snow" }],
  });
}

test(`every preset solves (all cases, combinations and checks) within ${SOLVE_BUDGET_MS} ms`, () => {
  for (const key of Object.keys(PRESETS)) {
    const m = buildPreset(key);
    if (!m.members.length) continue;
    const t = median(() => analyse(m));
    assert.ok(t < SOLVE_BUDGET_MS, `${key}: ${t.toFixed(2)} ms`);
  }
});

test(`a 40-panel truss (161 members, 82 joints, 3 cases) still solves within ${SOLVE_BUDGET_MS} ms`, () => {
  const m = longPratt(40);
  assert.equal(m.members.length, 161);
  const a = analyse(m);
  assert.ok(a.ok, a.reason);
  const t = median(() => analyse(m), 15);
  assert.ok(t < SOLVE_BUDGET_MS, `${t.toFixed(2)} ms`);
});

test(`the calculation report builds within ${REPORT_BUDGET_MS} ms and sizing within ${SIZING_BUDGET_MS} ms`, () => {
  for (const key of ["spaceRoof", "tower", "pratt", "pitchedPortal"]) {
    const m = buildPreset(key);
    const a = analyse(m);
    const tr = median(() => reportHtml(m, a), 9);
    assert.ok(tr < REPORT_BUDGET_MS, `${key} report: ${tr.toFixed(1)} ms`);
    const ts = median(() => sizeMembers(m), 3);
    assert.ok(ts < SIZING_BUDGET_MS, `${key} sizing: ${ts.toFixed(0)} ms`);
  }
});
