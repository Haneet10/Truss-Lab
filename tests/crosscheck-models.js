/**
 * The structures the independent finite-element cross-check solves, and how
 * to flatten a Truss Lab model into plain data for another program.
 * Shared by scripts/crosscheck-models.mjs and tests/validation.test.js.
 */
import { PRESETS, buildPreset } from "../src/presets.js";
import { normaliseModel, G } from "../src/loads.js";
import { memberSection, supportDofs, dimOf } from "../src/solver.js";
import { frameSupportDofs } from "../src/frame.js";

/** Extra statically indeterminate structures that no preset covers. */
export const EXTRA = {
  // Three-span continuous beam on four supports, unequal spans, UDL + point load.
  continuous: () => ({
    frame: true,
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 6, y: 0, support: "rollerY" },
      { x: 9, y: 0, loads: { L: [0, -40] } },
      { x: 14, y: 0, support: "rollerY" },
      { x: 20, y: 0, support: "rollerY" },
    ],
    members: [
      { a: 0, b: 1, section: "SHS254x9.5", loads: { D: [0, -6], L: [0, -9] } },
      { a: 1, b: 2, section: "SHS254x9.5", loads: { D: [0, -6] } },
      { a: 2, b: 3, section: "SHS254x9.5", loads: { D: [0, -6] } },
      { a: 3, b: 4, section: "SHS254x9.5", loads: { D: [0, -6], L: [0, -9] } },
    ],
    cases: [{ id: "D", kind: "D", name: "Dead", selfWeight: true }, { id: "L", kind: "L", name: "Live" }],
  }),
  // Two-bay frame, fixed and pinned bases, a pinned (released) beam end and a sloped leg.
  twoBay: () => ({
    frame: true,
    nodes: [
      { x: 0, y: 0, support: "fixed" },
      { x: 0, y: 4.5, loads: { W1: [12, 0] } },
      { x: 7, y: 5 },
      { x: 7, y: 0, support: "pin" },
      { x: 13, y: 4.5 },
      { x: 13.8, y: 0, support: "fixed" },
    ],
    members: [
      { a: 0, b: 1, section: "SHS203x9.5" },
      { a: 1, b: 2, section: "SHS254x9.5", loads: { D: [0, -5], S: [0, -11] } },
      { a: 3, b: 2, section: "SHS203x9.5" },
      { a: 2, b: 4, section: "SHS254x9.5", rb: true, loads: { D: [0, -5], S: [0, -11], W1: [0, 3] } },
      { a: 5, b: 4, section: "SHS203x9.5", loads: { W1: [-2.5, 0] } },
    ],
    cases: [
      { id: "D", kind: "D", name: "Dead", selfWeight: true },
      { id: "S", kind: "S", name: "Snow" },
      { id: "W1", kind: "W", name: "Wind" },
    ],
  }),
  // Plane truss with a redundant cross-braced panel: internally indeterminate.
  crossBraced: () => ({
    nodes: [
      { x: 0, y: 0, support: "pin" },
      { x: 4, y: 0, loads: { L: [0, -30] } },
      { x: 8, y: 0, support: "pin" },
      { x: 0, y: 3, loads: { W1: [15, 0] } },
      { x: 4, y: 3, loads: { D: [0, -10] } },
      { x: 8, y: 3 },
    ],
    members: [
      { a: 0, b: 1, section: "SHS89x6.4" }, { a: 1, b: 2, section: "SHS89x6.4" },
      { a: 3, b: 4, section: "SHS102x6.4" }, { a: 4, b: 5, section: "SHS102x6.4" },
      { a: 0, b: 3, section: "SHS76x4.8" }, { a: 1, b: 4, section: "SHS76x4.8" }, { a: 2, b: 5, section: "SHS76x4.8" },
      { a: 0, b: 4, section: "CHS60.3x3.9" }, { a: 3, b: 1, section: "CHS60.3x3.9" },
      { a: 1, b: 5, section: "CHS60.3x3.9" }, { a: 4, b: 2, section: "CHS60.3x3.9" },
    ],
    cases: [
      { id: "D", kind: "D", name: "Dead", selfWeight: true },
      { id: "L", kind: "L", name: "Live" },
      { id: "W1", kind: "W", name: "Wind" },
    ],
  }),
};

/** Every model the cross-check covers, keyed by name, in the app's normalised shape. */
export function validationModels() {
  const out = {};
  for (const key of Object.keys(PRESETS)) {
    const m = buildPreset(key);
    if (m.members.length) out[key] = m;
  }
  for (const [key, build] of Object.entries(EXTRA)) out[key] = normaliseModel(build());
  return out;
}

/** Flatten one normalised model for a general FE program (units: m, kN, kN/m², m², m⁴). */
export function flatten(model) {
  const dim = dimOf(model);
  const frame = !!model.frame;
  const nodes = model.nodes.map((n) => ({
    xyz: [n.x, n.y, dim === 3 ? n.z : 0],
    fixed: frame ? frameSupportDofs(n.support) : supportDofs(n.support, dim),
  }));
  const members = model.members.map((m) => {
    const s = memberSection(m);
    const E = (s.E ?? 200_000) * 1e3; // kN/m²
    return {
      a: m.a, b: m.b, E, A: s.A * 1e-6, I: s.I * 1e-12,
      truss: !frame, ra: !!m.ra, rb: !!m.rb,
      selfWeight: (s.mass * G) / 1000, // kN/m
    };
  });
  const cases = model.cases.map((c) => ({
    id: c.id,
    joint: model.nodes.flatMap((n, i) => (n.loads[c.id] ? [{ node: i, f: [...n.loads[c.id], 0, 0].slice(0, 3) }] : [])),
    // Uniform member loads in global x and y, kN per metre of member length.
    member: model.members.flatMap((m, i) => {
      const w = [...(m.loads?.[c.id] ?? [0, 0])];
      if (c.selfWeight) w[1] -= members[i].selfWeight;
      return w[0] || w[1] ? [{ member: i, w }] : [];
    }),
  }));
  return { dim, frame, nodes, members, cases };
}

export function crosscheckModels() {
  return Object.fromEntries(Object.entries(validationModels()).map(([k, m]) => [k, flatten(m)]));
}
