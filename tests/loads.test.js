import { test } from "node:test";
import assert from "node:assert/strict";
import { generateCombos, normaliseModel, nextCaseId, caseTotal, memberWeight, caseLoadVector } from "../src/loads.js";

const cases = [
  { id: "D", kind: "D" },
  { id: "L", kind: "L" },
  { id: "S", kind: "S" },
  { id: "W1", kind: "W" },
  { id: "W2", kind: "W" },
];

test("NBCC 2020 Table 4.1.3.2-A combinations are generated", () => {
  const labels = generateCombos(cases).filter((c) => c.type === "ULS").map((c) => c.label);
  for (const want of [
    "1.4D",
    "1.25D + 1.5L",
    "1.25D + 1.5L + 1.0S",
    "1.25D + 1.5L + 0.4W1",
    "0.9D + 1.5L + 0.4W2",
    "1.25D + 1.0L + 1.5S",
    "1.25D + 1.5S + 0.4W1",
    "1.25D + 0.5L + 1.4W1",
    "0.9D + 0.5S + 1.4W2",
    "0.9D + 1.4W1",
  ]) {
    assert.ok(labels.includes(want), `missing ${want}`);
  }
  // Two wind directions are alternatives, never added together.
  assert.ok(!labels.some((l) => l.includes("W1") && l.includes("W2")));
  // No duplicates.
  assert.equal(new Set(labels).size, labels.length);
});

test("serviceability combinations use specified loads", () => {
  const sls = generateCombos(cases).filter((c) => c.type === "SLS");
  assert.deepEqual(sls.map((c) => c.label), ["1.0D", "1.0D + 1.0L", "1.0D + 1.0S", "1.0D + 1.0W1", "1.0D + 1.0W2"]);
});

test("without a dead case the principal loads still combine", () => {
  const labels = generateCombos([{ id: "L", kind: "L" }]).map((c) => c.label);
  assert.deepEqual(labels, ["1.5L", "1.0L"]);
});

test("version-1 models keep their loads as a live case", () => {
  const m = normaliseModel({
    nodes: [{ x: 0, y: 0, support: "pin", fx: 0, fy: 0 }, { x: 1, y: 0, support: "rollerY", fx: 2, fy: -5 }],
    members: [{ a: 0, b: 1, material: "steel", area: 100 }],
  });
  assert.deepEqual(m.cases.map((c) => c.id), ["D", "L"]);
  assert.equal(m.cases[0].selfWeight, false);
  assert.deepEqual(m.nodes[1].loads, { L: [2, -5] });
  assert.deepEqual(m.nodes[0].loads, {});
  assert.deepEqual(caseTotal(m, "L"), [2, -5]);
});

test("loads on deleted cases are dropped", () => {
  const m = normaliseModel({
    nodes: [{ x: 0, y: 0, loads: { D: [0, -1], X: [0, -9] } }],
    members: [],
    cases: [{ id: "D", kind: "D", selfWeight: true }],
  });
  assert.deepEqual(m.nodes[0].loads, { D: [0, -1] });
});

test("case ids count up per kind", () => {
  assert.equal(nextCaseId([{ id: "D" }], "L"), "L");
  assert.equal(nextCaseId([{ id: "L" }], "L"), "L2");
  assert.equal(nextCaseId([], "W"), "W1");
  assert.equal(nextCaseId([{ id: "W1" }], "W"), "W2");
});

test("member weight is mass × length × g", () => {
  // 18.4 kg/m over 3 m: 18.4 * 3 * 9.80665 / 1000 = 0.5413 kN
  assert.ok(Math.abs(memberWeight(18.4, 3) - 0.54133) < 1e-4);
});

test("self-weight goes half to each end joint, downward, in plane and space", () => {
  const plane = normaliseModel({
    nodes: [{ x: 0, y: 0, loads: { D: [1, -2] } }, { x: 3, y: 0 }],
    members: [{ a: 0, b: 1 }],
    cases: [{ id: "D", kind: "D", selfWeight: true }],
  });
  const w = memberWeight(18.4, 3);
  const F = caseLoadVector(plane, plane.cases[0], [{ mass: 18.4, L: 3 }]);
  assert.equal(F.length, 4);
  assert.ok(Math.abs(F[0] - 1) < 1e-12);
  assert.ok(Math.abs(F[1] - (-2 - w / 2)) < 1e-12);
  assert.ok(Math.abs(F[3] + w / 2) < 1e-12);
  // the vector adds up to the joint load plus the whole member weight
  assert.ok(Math.abs(F[1] + F[3] - (-2 - w)) < 1e-12);

  const space = normaliseModel({
    dim: 3,
    nodes: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 3 }],
    members: [{ a: 0, b: 1 }],
    cases: [{ id: "D", kind: "D", selfWeight: true }],
  });
  const F3 = caseLoadVector(space, space.cases[0], [{ mass: 18.4, L: 3 }]);
  assert.equal(F3.length, 6);
  assert.deepEqual([F3[0], F3[2], F3[3], F3[5]], [0, 0, 0, 0]);
  assert.ok(Math.abs(F3[1] + w / 2) < 1e-12 && Math.abs(F3[4] + w / 2) < 1e-12);
});

test("without self-weight the case vector holds only joint loads", () => {
  const m = normaliseModel({
    nodes: [{ x: 0, y: 0 }, { x: 3, y: 0, loads: { D: [0, -4] } }],
    members: [{ a: 0, b: 1 }],
    cases: [{ id: "D", kind: "D", selfWeight: false }],
  });
  assert.deepEqual(caseLoadVector(m, m.cases[0], [{ mass: 18.4, L: 3 }]), [0, 0, 0, -4]);
});

test("a frame's case total includes uniform member loads times length", () => {
  const m = normaliseModel({
    frame: true,
    nodes: [{ x: 0, y: 0 }, { x: 3, y: 4, loads: { L: [1, 0] } }],
    members: [{ a: 0, b: 1, loads: { L: [0, -2] } }],
    cases: [{ id: "L", kind: "L" }],
  });
  // member length 5 m, so -2 kN/m adds -10 kN
  assert.deepEqual(caseTotal(m, "L"), [1, -10]);
});
