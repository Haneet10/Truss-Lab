import { test } from "node:test";
import assert from "node:assert/strict";
import { solve, determinacy, gaussSolve } from "../src/solver.js";

const close = (a, b, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test("gaussSolve solves a small dense system", () => {
  const res = gaussSolve([[2, 1], [1, 3]], [3, 5]);
  assert.ok(res.ok);
  close(res.x[0], 0.8);
  close(res.x[1], 1.4);
});

test("gaussSolve flags a singular matrix", () => {
  assert.equal(gaussSolve([[1, 2], [2, 4]], [1, 2]).ok, false);
});

// Symmetric triangle: span 4 m, apex 2 m up, 10 kN down at apex.
// Hand calc: each support reacts 5 kN; diagonals at 45 deg carry
// 5 / sin45 = 7.071 kN compression; bottom chord carries 5 kN tension.
const triangle = () => ({
  nodes: [
    { x: 0, y: 0, support: "pin" },
    { x: 4, y: 0, support: "rollerY" },
    { x: 2, y: 2, fy: -10 },
  ],
  members: [
    { a: 0, b: 1 },
    { a: 0, b: 2 },
    { a: 1, b: 2 },
  ],
});

test("triangle truss matches method-of-joints hand calc", () => {
  const r = solve(triangle());
  assert.ok(r.ok);
  close(r.members[0].force, 5);
  close(r.members[1].force, -10 / Math.SQRT2);
  close(r.members[2].force, -10 / Math.SQRT2);
  assert.equal(r.members[0].state, "tension");
  assert.equal(r.members[1].state, "compression");
});

test("reactions balance applied loads", () => {
  const r = solve(triangle());
  const sumRy = r.reactions.reduce((s, x) => s + x.ry, 0);
  const sumRx = r.reactions.reduce((s, x) => s + x.rx, 0);
  close(sumRy, 10);
  close(sumRx, 0, 1e-9);
  close(r.reactions[0].ry, 5);
});

test("axial bar deflection equals PL/EA", () => {
  // 2 m steel bar, 1000 mm^2, 50 kN pull: delta = 50 * 2 / (200e6 * 1e-3) = 0.5 mm
  const r = solve({
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 2, y: 0, support: "rollerY", fx: 50 },
    ],
    members: [{ a: 0, b: 1, material: "steel", area: 1000 }],
  });
  assert.ok(r.ok);
  close(r.displacements[1].dx, 0.0005);
  close(r.members[0].stress, 50); // 50 kN / 1000 mm^2 = 50 MPa
  close(r.members[0].fosYield, 5);
});

test("Euler buckling governs a slender compression member", () => {
  // 3 m steel strut, A = 500 mm^2 solid round: I = A^2/(4 pi) = 1.989e-8 m^4
  // Pcr = pi^2 * 200e6 * 1.989e-8 / 9 = 4.363 kN; load 2 kN -> FoS 2.18
  const r = solve({
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 3, y: 0, support: "rollerY", fx: -2 },
    ],
    members: [{ a: 0, b: 1, material: "steel", area: 500 }],
  });
  const A = 500e-6;
  const Pcr = (Math.PI ** 2 * 200e6 * (A * A) / (4 * Math.PI)) / 9;
  close(r.members[0].fosBuckling, Pcr / 2);
  assert.ok(r.members[0].fosBuckling < r.members[0].fosYield);
  close(r.minFos, Pcr / 2);
});

test("a square without a diagonal is reported as a mechanism", () => {
  const r = solve({
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 2, y: 0, support: "rollerY" },
      { x: 2, y: 2, fx: 1 },
      { x: 0, y: 2 },
    ],
    members: [
      { a: 0, b: 1 },
      { a: 1, b: 2 },
      { a: 2, b: 3 },
      { a: 3, b: 0 },
    ],
  });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Mechanism/);
});

// Wall bracket: pin at the wall foot A (0,0), horizontal roller B (0,1.5)
// higher up the wall, tip C (2,0) carrying 10 kN down.
// Joint C: BC has slope 3-4-5, so 0.6 N_BC = 10 -> N_BC = 16.67 kN tension,
// and AC balances its horizontal part: N_AC = -0.8 * 16.67 = -13.33 kN.
// Joint B: BC pulls it down by 10 kN, so the wall post AB is in 10 kN
// compression and the roller only pushes back horizontally (-13.33 kN).
test("a rollerX support reacts horizontally only (wall bracket)", () => {
  const r = solve({
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 0, y: 1.5, support: "rollerX" },
      { x: 2, y: 0, fy: -10 },
    ],
    members: [
      { a: 0, b: 1 },
      { a: 0, b: 2 },
      { a: 1, b: 2 },
    ],
  });
  assert.ok(r.ok);
  assert.equal(r.determinacy.degree, 0);
  close(r.members[0].force, -10);
  close(r.members[1].force, -40 / 3);
  close(r.members[2].force, 50 / 3);

  const [a, b] = r.reactions;
  close(a.rx, 40 / 3);
  close(a.ry, 10);
  close(b.rx, -40 / 3);
  assert.equal(b.ry, 0);
});

test("a member pointing at a missing joint is rejected, not thrown", () => {
  const model = triangle();
  model.members.push({ a: 2, b: 7 });
  const r = solve(model);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Member 4 connects to joint 8/);
});

test("a zero-length member is rejected", () => {
  const model = triangle();
  model.nodes.push({ x: 2, y: 2 });
  model.members.push({ a: 2, b: 3 });
  const r = solve(model);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Member 4 has zero length/);
});

test("non-positive or non-numeric member areas are rejected", () => {
  for (const area of [0, -500, NaN, Infinity, "4000"]) {
    const model = triangle();
    model.members[1].area = area;
    const r = solve(model);
    assert.equal(r.ok, false, `area ${String(area)} should be rejected`);
    assert.match(r.reason, /Member 2 needs a positive cross-section area/);
  }
});

test("non-finite joint coordinates are rejected instead of returning NaN", () => {
  for (const x of [NaN, Infinity, undefined, "2"]) {
    const model = triangle();
    model.nodes[2].x = x;
    const r = solve(model);
    assert.equal(r.ok, false, `x ${String(x)} should be rejected`);
    assert.match(r.reason, /Joint 3 needs a finite x coordinate/);
  }
});

test("non-numeric joint loads are rejected", () => {
  for (const fy of [NaN, -Infinity, "-10"]) {
    const model = triangle();
    model.nodes[2].fy = fy;
    const r = solve(model);
    assert.equal(r.ok, false, `fy ${String(fy)} should be rejected`);
    assert.match(r.reason, /Joint 3 has a non-numeric fy load/);
  }
});

test("an unknown material is rejected instead of silently using steel", () => {
  const model = triangle();
  model.members[2].material = "unobtainium";
  const r = solve(model);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Member 3 uses unknown material "unobtainium"/);
});

test("an unknown support type is rejected instead of leaving the joint free", () => {
  const model = triangle();
  model.nodes[0].support = "fixed";
  const r = solve(model);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Joint 1 has unknown support "fixed"/);
});

test("determinacy uses m + r = 2j", () => {
  const d = determinacy(triangle());
  assert.equal(d.degree, 0);
  assert.equal(d.label, "Statically determinate");
});

test("indeterminate truss still solves and satisfies equilibrium", () => {
  // Triangle with an extra vertical from apex to a midspan joint, both supports pinned.
  const r = solve({
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 4, y: 0, support: "pin" },
      { x: 2, y: 2, fy: -10 },
      { x: 2, y: 0 },
    ],
    members: [
      { a: 0, b: 3 },
      { a: 3, b: 1 },
      { a: 0, b: 2 },
      { a: 1, b: 2 },
      { a: 2, b: 3 },
    ],
  });
  assert.ok(r.ok);
  assert.ok(r.determinacy.degree > 0);
  close(r.reactions.reduce((s, x) => s + x.ry, 0), 10);
});

test("Pratt bridge: symmetric loading gives symmetric forces", () => {
  // 4-panel Pratt truss, 3 m panels, 3 m deep, 20 kN at each interior bottom joint.
  const nodes = [0, 3, 6, 9, 12].map((x) => ({ x, y: 0 }));
  nodes[0].support = "pin";
  nodes[4].support = "rollerY";
  [1, 2, 3].forEach((i) => (nodes[i].fy = -20));
  [3, 6, 9].forEach((x) => nodes.push({ x, y: 3 }));
  const members = [
    [0, 1], [1, 2], [2, 3], [3, 4], // bottom chord
    [5, 6], [6, 7], // top chord
    [0, 5], [7, 4], // end posts
    [1, 5], [2, 6], [3, 7], // verticals
    [5, 2], [7, 2], // diagonals
  ].map(([a, b]) => ({ a, b }));
  const r = solve({ nodes, members });
  assert.ok(r.ok);
  assert.equal(r.determinacy.degree, 0);
  close(r.members[0].force, r.members[3].force);
  close(r.members[1].force, r.members[2].force);
  // Method of sections, R = 30 kN. Cut panel 2, moments about top joint (3,3):
  // bottom chord T = 30*3 / 3 = 30 kN. Moments about bottom joint (6,0):
  // top chord C = (30*6 - 20*3) / 3 = 40 kN.
  close(r.members[1].force, 30);
  close(r.members[4].force, -40);
});

import { PRESETS, buildPreset } from "../src/presets.js";

for (const key of Object.keys(PRESETS).filter((k) => k !== "blank")) {
  test(`preset "${key}" is stable and in equilibrium`, () => {
    const model = buildPreset(key);
    const r = solve(model);
    assert.ok(r.ok, r.reason);
    const Fy = model.nodes.reduce((s, n) => s + n.fy, 0);
    const Fx = model.nodes.reduce((s, n) => s + n.fx, 0);
    close(r.reactions.reduce((s, x) => s + x.ry, 0), -Fy);
    close(r.reactions.reduce((s, x) => s + x.rx, 0), -Fx, 1e-9);
  });
}

test("Pratt diagonals carry tension and Howe diagonals compression", () => {
  // Both bridges list their interior diagonals last (panels - 2 = 4 of them).
  // Under gravity loads a Pratt slopes its diagonals so they hang in tension,
  // while a Howe flips them into compression; the generator must get that right.
  const diagonals = (key) => {
    const r = solve(buildPreset(key));
    assert.ok(r.ok, r.reason);
    return r.members.slice(-4);
  };
  for (const m of diagonals("pratt")) assert.equal(m.state, "tension", `Pratt member ${m.index + 1}`);
  for (const m of diagonals("howe")) assert.equal(m.state, "compression", `Howe member ${m.index + 1}`);
  // Panel shears are 30, 10, 10, 30 kN (R = 50 kN, 20 kN per joint) and the
  // 3 m x 3 m panels put each diagonal at 45 deg, so |F| = V * sqrt(2).
  const expected = [30, 10, 10, 30].map((v) => v * Math.SQRT2);
  diagonals("pratt").forEach((m, i) => close(m.force, expected[i]));
});

test("a load applied at a pin goes straight into its reaction", () => {
  // 7 kN down and 3 kN sideways right on the pinned joint: the restrained
  // dofs absorb it, so no member force and no deflection anywhere.
  const model = triangle();
  model.nodes[2].fy = 0;
  model.nodes[0].fx = 3;
  model.nodes[0].fy = -7;
  const r = solve(model);
  assert.ok(r.ok);
  for (const m of r.members) {
    close(m.force, 0, 1e-9);
    assert.equal(m.state, "zero");
  }
  close(r.maxDisplacement, 0, 1e-12);
  close(r.reactions[0].rx, -3);
  close(r.reactions[0].ry, 7);
  close(r.reactions[1].ry, 0, 1e-9);
});
