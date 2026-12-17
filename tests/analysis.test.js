import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, solve, luFactor, luSolve } from "../src/solver.js";
import { normaliseModel, G } from "../src/loads.js";
import { SECTIONS, checkMember } from "../src/sections.js";
import { PRESETS, buildPreset } from "../src/presets.js";

const close = (a, b, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);

const triangle = (section = "SHS102x6.4") =>
  normaliseModel({
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 4, y: 0, support: "rollerY" },
      { x: 2, y: 2, loads: { D: [0, -10], L: [0, -20], S: [0, -16] } },
    ],
    members: [{ a: 0, b: 1, section }, { a: 0, b: 2, section }, { a: 1, b: 2, section }],
    cases: [
      { id: "D", kind: "D", selfWeight: false },
      { id: "L", kind: "L" },
      { id: "S", kind: "S" },
    ],
  });

test("LU factorisation solves several right-hand sides", () => {
  const f = luFactor([[4, 1, 0], [1, 3, 1], [0, 1, 2]]);
  assert.ok(f.ok);
  const x = luSolve(f, [5, 5, 3]);
  [1, 1, 1].forEach((v, i) => close(x[i], v));
  const y = luSolve(f, [4, 1, 0]);
  [1, 0, 0].forEach((v, i) => close(y[i], v));
  assert.equal(luFactor([[1, 2], [2, 4]]).ok, false);
});

test("each case matches the method-of-joints hand calc", () => {
  const r = analyse(triangle());
  assert.ok(r.ok, r.reason);
  // 10 kN at the apex: chord +5 kN, diagonals −7.07 kN (see solver.test.js)
  close(r.cases.D.forces[0], 5);
  close(r.cases.D.forces[1], -10 / Math.SQRT2);
  close(r.cases.L.forces[0], 10);
});

test("combinations superpose the cases with NBCC factors", () => {
  const r = analyse(triangle());
  const c = r.combos.find((x) => x.label === "1.25D + 1.5L + 1.0S");
  assert.ok(c);
  const P = 1.25 * 10 + 1.5 * 20 + 1.0 * 16; // 58.5 kN at the apex
  close(c.forces[0], P / 2);
  close(c.forces[2], -P / Math.SQRT2);
  close(c.reactions.reduce((s, x) => s + x.ry, 0), P);
});

test("the envelope keeps the worst ULS force and its S16 check", () => {
  const r = analyse(triangle());
  // Governing: 1.25D + 1.5S + 1.0L = 12.5 + 24 + 20 = 56.5 vs 1.25D+1.5L+1.0S = 58.5 -> 58.5 kN
  const P = 58.5;
  const m = r.envelope.members[1];
  close(m.maxC, -P / Math.SQRT2);
  const L = Math.SQRT2 * 2;
  close(m.util, checkMember(SECTIONS["SHS102x6.4"], L, -P / Math.SQRT2).util);
  assert.equal(r.combos.find((c) => c.id === m.utilCombo).label, "1.25D + 1.5L + 1.0S");
  assert.ok(r.envelope.allOk);
});

test("self-weight: reactions carry the whole steel mass", () => {
  const model = triangle();
  model.cases[0].selfWeight = true;
  for (const n of model.nodes) n.loads = {};
  const r = analyse(model);
  const s = SECTIONS["SHS102x6.4"];
  const W = (s.mass * (4 + 2 * 2 * Math.SQRT2) * G) / 1000;
  close(r.mass, s.mass * (4 + 4 * Math.SQRT2));
  close(r.cases.D.reactions.reduce((t, x) => t + x.ry, 0), W);
  // Symmetric, so each support takes half.
  close(r.cases.D.reactions[0].ry, W / 2);
});

test("a version-1 model analyses to the same numbers as solve()", () => {
  const legacy = {
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 4, y: 0, support: "rollerY" },
      { x: 2, y: 2, fx: 3, fy: -10 },
    ],
    members: [{ a: 0, b: 1 }, { a: 0, b: 2 }, { a: 1, b: 2 }],
  };
  const a = analyse(normaliseModel(legacy));
  const s = solve(legacy);
  s.members.forEach((m, i) => close(a.cases.L.forces[i], m.force));
});

test("mechanisms and bad input are reported by analyse too", () => {
  const m = triangle();
  m.nodes[1].support = "none";
  const r = analyse(m);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Mechanism/);
  const bad = triangle();
  bad.members[0].section = "SHS999x1";
  assert.match(analyse(bad).reason, /unknown section/);
});

for (const key of Object.keys(PRESETS).filter((k) => !k.startsWith("blank"))) {
  test(`preset "${key}" passes every NBCC combination with CSA S16 checks`, () => {
    const model = buildPreset(key);
    const r = analyse(model);
    assert.ok(r.ok, r.reason);
    for (const m of r.envelope.members) assert.ok(m.ok, `member ${m.index + 1}: util ${m.util.toFixed(2)}`);
    // Equilibrium for every combination and axis: ΣR = −ΣF (frames: see frame.test.js,
    // which includes member loads).
    if (model.frame) return;
    const dim = model.dim === 3 ? 3 : 2;
    for (const c of r.combos) {
      ["rx", "ry", "rz"].slice(0, dim).forEach((k, axis) => {
        const F = c.F.filter((_, i) => i % dim === axis).reduce((s, v) => s + v, 0);
        close(c.reactions.reduce((s, x) => s + x[k], 0), -F, 1e-6);
      });
    }
  });
}

test("wind uplift reverses the roof's bottom chord under 0.9D + 1.4W", () => {
  const r = analyse(buildPreset("roof"));
  const chord = r.envelope.members[1];
  assert.ok(chord.maxT > 0 && chord.maxC < 0, "bottom chord sees both tension and compression");
  assert.equal(r.combos.find((c) => c.id === chord.maxCCombo).label, "0.9D + 1.4W1");
});
