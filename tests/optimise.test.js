import { test } from "node:test";
import assert from "node:assert/strict";
import { sizeMembers, sizingGroups, candidates, liveDeflection, DEFLECTION_RATIO } from "../src/optimise.js";
import { analyse } from "../src/solver.js";
import { normaliseModel } from "../src/loads.js";
import { SECTIONS } from "../src/sections.js";
import { PRESETS, buildPreset } from "../src/presets.js";

const triangle = (P, chord = "CHS114.3x6.4", diag = "SHS102x6.4") =>
  normaliseModel({
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 4, y: 0, support: "rollerY" },
      { x: 2, y: 2, loads: { D: [0, -P] } },
    ],
    members: [{ a: 0, b: 1, section: chord }, { a: 0, b: 2, section: diag }, { a: 1, b: 2, section: diag }],
    cases: [{ id: "D", kind: "D", selfWeight: false }],
  });

test("a tension chord is sized by hand: A ≥ Tf / φFy and L/r ≤ 300", () => {
  // Apex load 300 kN on a 4 m × 2 m triangle: Tf = 1.4 × 300 / 2 = 210 kN in the chord.
  // A ≥ 210 000 / (0.9 × 350) = 667 mm². CHS 48.3×3.7 has 518 mm²; CHS 60.3×3.9 has 691 mm²
  // and r = 19.9 mm, so L/r = 4000 / 19.9 = 201 ≤ 300.
  const r = sizeMembers(triangle(300));
  assert.ok(r.ok);
  const chord = r.groups.find((g) => g.members.includes(0));
  assert.equal(chord.to, "CHS60.3x3.9");
  const s = SECTIONS["CHS60.3x3.9"];
  assert.ok(Math.abs(s.A - (Math.PI / 4) * (60.3 ** 2 - 52.5 ** 2)) < 1e-9);
  assert.ok(s.A >= 210000 / (0.9 * 350) && SECTIONS["CHS48.3x3.7"].A < 210000 / (0.9 * 350));
  assert.ok(r.after.strengthOk);
});

test("a compression diagonal gets the lightest square HSS with Cf ≤ Cr", () => {
  // Diagonals: Cf = 1.4 × 300 / 2 / sin 45° = 297 kN over L = 2.83 m.
  const r = sizeMembers(triangle(300));
  const diag = r.groups.find((g) => g.members.includes(1));
  const a = analyse(r.model);
  const Cf = -a.envelope.members[1].maxC;
  assert.ok(Math.abs(Cf - (1.4 * 300) / 2 / Math.SQRT1_2) < 1e-6);
  const list = candidates("square");
  const i = list.findIndex((s) => s.key === diag.to);
  assert.ok(a.envelope.members[1].util <= 1);
  assert.ok(i > 0, "a heavier section than the lightest is needed");
  // The next lighter square section must fail in compression or slenderness.
  const lighter = structuredClone(r.model);
  lighter.members[1].section = lighter.members[2].section = list[i - 1].key;
  const la = analyse(lighter);
  assert.ok(!la.envelope.members[1].ok);
});

test("members that share a section form one group, generic members are left alone", () => {
  const m = buildPreset("pratt");
  m.members[0] = { a: m.members[0].a, b: m.members[0].b, material: "aluminium", area: 3000 };
  const groups = sizingGroups(m);
  assert.equal(groups.reduce((n, g) => n + g.members.length, 0), m.members.length - 1);
  assert.ok(groups.every((g) => g.members.every((i) => m.members[i].section === g.key)));
  const r = sizeMembers(m);
  assert.deepEqual(r.model.members[0], m.members[0]);
});

test("nothing to size is reported, not thrown", () => {
  const m = triangle(100);
  m.members = m.members.map(({ a, b }) => ({ a, b, material: "steel", area: 4000 }));
  const r = sizeMembers(m);
  assert.equal(r.ok, false);
  assert.match(r.reason, /nothing to size/);
});

for (const key of Object.keys(PRESETS).filter((k) => !k.startsWith("blank"))) {
  test(`preset "${key}" sizes to a passing, lighter, locally minimal design`, () => {
    const r = sizeMembers(buildPreset(key));
    assert.ok(r.ok, r.reason);
    assert.ok(r.after.strengthOk && r.after.deflectionOk);
    assert.ok(r.after.mass <= r.before.mass + 1e-9);
    // Stepping any group down one size must break strength or deflection.
    for (const g of r.groups) {
      const list = candidates(SECTIONS[g.to].shape);
      const i = list.findIndex((s) => s.key === g.to);
      if (i === 0) continue;
      const m = structuredClone(r.model);
      for (const k of g.members) m.members[k].section = list[i - 1].key;
      const a = analyse(m);
      const ok = a.envelope.members.every((e) => e.ok) && liveDeflection(m, a).ok;
      assert.ok(!ok, `${g.to} → ${list[i - 1].key} should not pass`);
    }
  });
}

test("an indeterminate truss with crossed diagonals converges and passes", () => {
  const m = buildPreset("pratt");
  // Counter-diagonals in the two middle panels make it internally indeterminate.
  m.members.push({ a: 2, b: 10, section: "CHS60.3x3.9" }, { a: 4, b: 10, section: "CHS60.3x3.9" });
  assert.ok(analyse(m).determinacy.degree > 0);
  const r = sizeMembers(m);
  assert.ok(r.ok, r.reason);
  assert.ok(r.after.strengthOk);
});

test("a shallow truss is stiffened until live deflection is within span / 360", () => {
  const m = buildPreset("warren");
  for (const n of m.nodes) n.y *= 0.2; // 0.52 m deep over 15 m: span/depth 29
  const strengthOnly = sizeMembers(m, { deflection: false });
  assert.ok(strengthOnly.after.strengthOk);
  assert.ok(!strengthOnly.after.deflectionOk, "strength sizing alone should be too flexible here");
  const r = sizeMembers(m);
  assert.ok(r.after.deflectionOk && r.after.strengthOk);
  assert.ok(r.after.deflection <= 15 / DEFLECTION_RATIO + 1e-12);
  assert.ok(r.after.mass > strengthOnly.after.mass);
  assert.ok(r.history.some((h) => h.phase === "deflection"));
});

test("live deflection ignores dead load and uses span / 360", () => {
  const m = triangle(100);
  const a = analyse(m);
  const d = liveDeflection(m, a);
  assert.equal(d.value, 0);
  assert.equal(d.limit, 4 / 360);
  m.cases.push({ id: "L", kind: "L", name: "Live" });
  m.nodes[2].loads.L = [0, -50];
  const d2 = liveDeflection(m, analyse(m));
  assert.equal(d2.caseId, "L");
  assert.ok(d2.value > 0);
});
