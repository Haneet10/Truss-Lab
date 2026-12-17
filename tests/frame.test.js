import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse } from "../src/solver.js";
import { normaliseModel } from "../src/loads.js";
import { buildPreset, PRESETS } from "../src/presets.js";
import { SECTIONS, checkBeamColumn, momentResistance, shearResistance, flexure, compressionResistance, PHI } from "../src/sections.js";
import { peakMoment, momentAt, shearAt, frameDeterminacy, diagram } from "../src/frame.js";
import { decodeModel, encodeModel } from "../src/link.js";
import { sizeMembers, liveDeflection } from "../src/optimise.js";

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const EI = (key) => 200e6 * SECTIONS[key].I * 1e-12; // kN·m²

/** A one-member beam from (0,0) to (L,0) with a uniform load w (kN/m, down) in case L. */
function beam(L, w, left, right, { section = "SHS203x9.5", ra = false, rb = false } = {}) {
  return normaliseModel({
    frame: true,
    nodes: [{ x: 0, y: 0, support: left }, { x: L, y: 0, support: right }],
    members: [{ a: 0, b: 1, section, ra, rb, loads: { L: [0, -w] } }],
    cases: [{ id: "L", kind: "L", name: "Load" }],
  });
}

test("propped cantilever under UDL: R = 3wL/8, M_A = wL²/8, M+ = 9wL²/128, δ = wL⁴/185EI", () => {
  const w = 12, L = 7.5;
  const r = analyse(beam(L, w, "fixed", "rollerY"));
  assert.ok(r.ok, r.reason);
  const c = r.cases.L;
  const [A, B] = c.reactions;
  close(B.ry, (3 * w * L) / 8);
  close(A.ry, (5 * w * L) / 8);
  close(A.mz, (w * L * L) / 8); // anticlockwise on the beam's left end: hogging
  const m = c.members[0];
  close(momentAt(m, 0), (-w * L * L) / 8);
  const peak = peakMoment(m, L);
  close(peak.M, -(w * L * L) / 8); // largest magnitude is the fixed-end hogging moment
  close(momentAt(m, (5 * L) / 8), (9 * w * L * L) / 128);
  close(shearAt(m, (5 * L) / 8), 0, 1e-9);
  // Exact peak deflection: wL⁴/(184.6 EI) at x = 0.4215 L.
  close(c.memberDefl[0], (w * L ** 4) / (184.6 * EI("SHS203x9.5")), 2e-3);
});

test("fixed-fixed beam: end moments wL²/12, midspan wL²/24, δ = wL⁴/384EI", () => {
  const w = 20, L = 6;
  const r = analyse(beam(L, w, "fixed", "fixed"));
  assert.ok(r.ok, r.reason);
  const m = r.cases.L.members[0];
  close(momentAt(m, 0), (-w * L * L) / 12);
  close(momentAt(m, L), (-w * L * L) / 12);
  close(momentAt(m, L / 2), (w * L * L) / 24);
  close(r.cases.L.memberDefl[0], (w * L ** 4) / (384 * EI("SHS203x9.5")), 1e-4);
});

test("pin and roller beam: wL²/8 and 5wL⁴/384EI; a hinge release on a fixed end gives the propped cantilever", () => {
  const w = 8, L = 5;
  const ss = analyse(beam(L, w, "pin", "rollerY")).cases.L;
  close(momentAt(ss.members[0], L / 2), (w * L * L) / 8);
  close(ss.memberDefl[0], (5 * w * L ** 4) / (384 * EI("SHS203x9.5")), 1e-4);

  const hinged = analyse(beam(L, w, "fixed", "fixed", { rb: true }));
  assert.ok(hinged.ok, hinged.reason);
  const m = hinged.cases.L.members[0];
  close(momentAt(m, 0), (-w * L * L) / 8);
  close(momentAt(m, L), 0, 1e-9);
  close(hinged.cases.L.reactions[1].mz, 0, 1e-9); // nothing reaches the fixed support through the hinge
  close(hinged.cases.L.reactions[1].ry, (3 * w * L) / 8);
});

/**
 * Fixed-base portal frame, columns h with I_c, beam L with I_b,
 * k = I_b h / (I_c L) (Kleinlogel; also Hibbeler, Structural Analysis, ch. 12 tables):
 *   horizontal load H at the eaves:  M_base = Hh(3k + 1) / (2(6k + 1)), M_knee = 3kHh / (2(6k + 1))
 *   uniform load w on the beam:       M_knee = wL² / (6(k + 2)),  M_base = wL² / (12(k + 2))
 * Axial shortening is not in the closed form, so the members are made axially stiff
 * relative to bending (short, stocky sections), and the tolerance is 0.5 %.
 */
function portal({ h = 4, L = 6, H = 0, w = 0, col = "SHS203x12.7", bm = "SHS254x12.7" } = {}) {
  return normaliseModel({
    frame: true,
    nodes: [
      { x: 0, y: 0, support: "fixed" },
      { x: 0, y: h, loads: H ? { W1: [H, 0] } : {} },
      { x: L, y: h },
      { x: L, y: 0, support: "fixed" },
    ],
    members: [
      { a: 0, b: 1, section: col },
      { a: 1, b: 2, section: bm, loads: w ? { L: [0, -w] } : {} },
      { a: 3, b: 2, section: col },
    ],
    cases: [{ id: "L", kind: "L", name: "Roof" }, { id: "W1", kind: "W", name: "Wind" }],
  });
}

test("fixed-base portal under an eaves load matches the closed form", () => {
  const h = 4, L = 6, H = 50;
  const r = analyse(portal({ h, L, H }));
  assert.ok(r.ok, r.reason);
  const k = (SECTIONS["SHS254x12.7"].I * h) / (SECTIONS["SHS203x12.7"].I * L);
  const base = (H * h * (3 * k + 1)) / (2 * (6 * k + 1));
  const knee = (3 * k * H * h) / (2 * (6 * k + 1));
  const c = r.cases.W1;
  for (const rx of c.reactions) close(Math.abs(rx.mz), base, 5e-3);
  close(Math.abs(momentAt(c.members[1], 0)), knee, 5e-3);
  close(Math.abs(momentAt(c.members[1], L)), knee, 5e-3);
  // Horizontal equilibrium: the two bases share H.
  close(c.reactions[0].rx + c.reactions[1].rx, -H);
});

test("fixed-base portal under a beam UDL matches the closed form", () => {
  const h = 4, L = 6, w = 15;
  const r = analyse(portal({ h, L, w }));
  const k = (SECTIONS["SHS254x12.7"].I * h) / (SECTIONS["SHS203x12.7"].I * L);
  const m = r.cases.L.members[1];
  close(momentAt(m, 0), (-w * L * L) / (6 * (k + 2)), 5e-3);
  close(momentAt(m, L / 2), (w * L * L) / 8 - (w * L * L) / (6 * (k + 2)), 5e-3);
  close(Math.abs(r.cases.L.reactions[0].mz), (w * L * L) / (12 * (k + 2)), 5e-3);
});

test("global equilibrium holds with member loads, sloped members and self-weight", () => {
  const model = buildPreset("pitchedPortal");
  const r = analyse(model);
  assert.ok(r.ok, r.reason);
  for (const c of model.cases) {
    const res = r.cases[c.id];
    let fx = 0, fy = 0, mz = 0;
    model.nodes.forEach((n, i) => {
      const l = n.loads[c.id] ?? [0, 0];
      fx += l[0]; fy += l[1]; mz += n.x * l[1] - n.y * l[0];
    });
    model.members.forEach((m, i) => {
      const a = model.nodes[m.a], b = model.nodes[m.b];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const ml = res.memberLoads[i];
      const [cx, cy] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      fx += ml.wx * L; fy += ml.wy * L; mz += cx * ml.wy * L - cy * ml.wx * L;
    });
    for (const rx of res.reactions) {
      const n = model.nodes[rx.node];
      fx += rx.rx; fy += rx.ry; mz += rx.mz + n.x * rx.ry - n.y * rx.rx;
    }
    close(fx, 0, 1e-8);
    close(fy, 0, 1e-8);
    close(mz, 0, 1e-8);
  }
});

test("a joint where every member is hinged is not a mechanism", () => {
  // Two beams meeting at a hinged joint over a column: a pinned connection.
  const model = normaliseModel({
    frame: true,
    nodes: [{ x: 0, y: 0, support: "pin" }, { x: 4, y: 0 }, { x: 8, y: 0, support: "pin" }, { x: 4, y: -3, support: "pin" }],
    members: [
      { a: 0, b: 1, section: "SHS152x8", rb: true, loads: { L: [0, -10] } },
      { a: 1, b: 2, section: "SHS152x8", ra: true, loads: { L: [0, -10] } },
      { a: 3, b: 1, section: "SHS152x8", rb: true },
    ],
    cases: [{ id: "L", kind: "L" }],
  });
  const r = analyse(model);
  assert.ok(r.ok, r.reason);
  // Each span is simply supported: wL²/8 at midspan, the post carries wL.
  close(momentAt(r.cases.L.members[0], 2), (10 * 16) / 8);
  close(r.cases.L.forces[2], -40);
  // 3m + r − 3j − c + 1 (joint 2 is hinged on every member): the beams are tied between two pins.
  assert.equal(frameDeterminacy(model).degree, 9 + 6 - 12 - 3 + 1);
});

test("a hinge at both ends of a lone member over free rotations is reported as a mechanism", () => {
  const model = normaliseModel({
    frame: true,
    nodes: [{ x: 0, y: 0, support: "pin" }, { x: 0, y: 3 }, { x: 4, y: 3 }, { x: 4, y: 0, support: "pin" }],
    members: [{ a: 0, b: 1, section: "SHS152x8" }, { a: 1, b: 2, section: "SHS152x8", ra: true, rb: true }, { a: 3, b: 2, section: "SHS152x8" }],
    cases: [{ id: "L", kind: "L" }],
  });
  const r = analyse(model);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Mechanism/);
});

test("S16 beam-column check by hand: SHS 152×8, L = 4 m, Cf = 300 kN, Mf = 25 kN·m, ω1 = 0.6", () => {
  const s = SECTIONS["SHS152x8"];
  const L = 4;
  const { Mr } = momentResistance(s);
  const f = flexure(s);
  close(Mr, (PHI * f.Z * 350) / 1e6);
  const { Cr } = compressionResistance(s, L * 1000);
  const Cr0 = (PHI * s.A * 350) / 1000;
  const Ce = (Math.PI ** 2 * 200_000 * s.I) / (L * 1000) ** 2 / 1000;
  const U1 = 0.6 / (1 - 300 / Ce);
  const chk = checkBeamColumn(s, L, { N: -300, M: 25, V: 10, kappa: 0, transverse: false });
  close(chk.parts.section, 300 / Cr0 + Math.max(U1, 1) * (25 / Mr));
  close(chk.parts.member, 300 / Cr + U1 * (25 / Mr));
  close(chk.util, Math.max(chk.parts.section, chk.parts.member));
  // Tension + bending is a straight sum.
  const t = checkBeamColumn(s, L, { N: 200, M: 25, V: 0 });
  close(t.util, 200 / ((PHI * s.A * 350) / 1000) + 25 / Mr);
  // Shear: two webs of b − 4t.
  close(shearResistance(s).Vr, (PHI * 2 * (152 - 32) * 8 * 0.66 * 350) / 1000);
});

test("plastic modulus matches closed forms for round sections", () => {
  const c = SECTIONS["CHS168.3x6.4"];
  close(flexure(c).Z, (168.3 ** 3 - (168.3 - 12.8) ** 3) / 6);
  const b = SECTIONS.RB30;
  close(flexure(b).Z, 30 ** 3 / 6);
  // Square HSS: shape factor Z/S of a thin square tube is about 1.15–1.2.
  const sq = flexure(SECTIONS["SHS203x9.5"]);
  assert.ok(sq.Z / sq.S > 1.1 && sq.Z / sq.S < 1.25, `${sq.Z / sq.S}`);
});

test("frame presets solve, and the envelope reports moments and beam-column checks", () => {
  for (const [key, p] of Object.entries(PRESETS)) {
    if (!p.frame || key.startsWith("blank")) continue;
    const model = buildPreset(key);
    assert.equal(model.frame, true);
    const r = analyse(model);
    assert.ok(r.ok, `${key}: ${r.reason}`);
    assert.ok(r.envelope.members.some((m) => Math.abs(m.maxM) > 1), key);
    assert.ok(r.envelope.members.every((m) => Number.isFinite(m.util)), key);
  }
});

test("frame share links keep fixed supports, releases and member loads", () => {
  const model = buildPreset("portal");
  model.members[1].rb = true;
  const back = decodeModel(encodeModel(model));
  assert.equal(back.frame, true);
  assert.deepEqual(back.nodes.map((n) => n.support), model.nodes.map((n) => n.support));
  assert.deepEqual(back.members, model.members);
  // A truss link has no frame fields.
  const truss = decodeModel(encodeModel(buildPreset("pratt")));
  assert.equal(truss.frame, undefined);
  assert.ok(truss.members.every((m) => m.loads === undefined && m.ra === undefined));
});

test("diagrams include the parabola's peak", () => {
  const r = analyse(beam(5, 10, "pin", "rollerY"));
  const pts = diagram(r.cases.L.members[0], 5);
  const top = pts.reduce((b, p) => (p.M > b.M ? p : b));
  close(top.M, (10 * 25) / 8);
  close(top.x, 2.5);
});

test("sizing a frame uses the beam-column check and the deflection includes mid-span", () => {
  const model = buildPreset("propped");
  const sized = sizeMembers(model);
  assert.ok(sized.ok, sized.reason);
  const a = analyse(sized.model);
  assert.ok(a.envelope.allOk);
  assert.ok(liveDeflection(sized.model, a).ok);
  // Mid-span deflection governs a beam with joints only at its supports.
  assert.ok(liveDeflection(sized.model, a).value > 0);
});

test("revisions name hinge and member-load edits, and frames group as beams and columns", async () => {
  const { describeChange } = await import("../src/revisions.js");
  const { groupByRole } = await import("../src/roles.js");
  const a = buildPreset("portal");
  const b = structuredClone(a);
  b.members[1].rb = true;
  assert.equal(describeChange(a, b), "Member 2: hinge at joint 3");
  const c = structuredClone(a);
  c.members[1].loads.S = [0, -12];
  assert.equal(describeChange(a, c), "Load on member 2, case S: 0.0, -12.0 kN/m");
  const g = groupByRole(a);
  assert.deepEqual(g.groups.map((x) => x.name).sort(), ["Beams and rafters", "Columns"]);
});
