import { normaliseModel } from "./loads.js";

/**
 * Starter trusses. Coordinates in m, loads in kN, sections from src/sections.js.
 *
 * Each preset is a small but realistic design problem with its own load cases,
 * so the NBCC combinations and CSA S16 checks have something to bite on.
 * Joint loads are tributary panel-point loads; the dead case adds self-weight.
 */

function chordTruss(panels, width, depth, diagonals) {
  const nodes = [];
  const members = [];
  for (let i = 0; i <= panels; i++) nodes.push({ x: i * width, y: 0 });
  for (let i = 1; i < panels; i++) nodes.push({ x: i * width, y: depth });
  const bottom = (i) => i;
  const top = (i) => panels + i; // i in 1..panels-1
  nodes[0].support = "pin";
  nodes[panels].support = "rollerY";
  for (let i = 1; i < panels; i++) nodes[i].loads = { D: [0, -9], L: [0, -18] };
  for (let i = 0; i < panels; i++) members.push({ a: bottom(i), b: bottom(i + 1), section: "SHS89x6.4" });
  for (let i = 1; i < panels - 1; i++) members.push({ a: top(i), b: top(i + 1), section: "SHS102x6.4" });
  members.push({ a: bottom(0), b: top(1), section: "SHS102x6.4" });
  members.push({ a: top(panels - 1), b: bottom(panels), section: "SHS102x6.4" });
  for (let i = 1; i < panels; i++) members.push({ a: bottom(i), b: top(i), section: "SHS64x4.8" });
  const mid = panels / 2;
  for (let i = 1; i < panels - 1; i++) {
    const towardCentre = i < mid;
    if (diagonals === "pratt") {
      members.push(towardCentre ? { a: top(i), b: bottom(i + 1), section: "CHS60.3x3.9" } : { a: bottom(i), b: top(i + 1), section: "CHS60.3x3.9" });
    } else {
      members.push(towardCentre ? { a: bottom(i), b: top(i + 1), section: "SHS76x4.8" } : { a: top(i), b: bottom(i + 1), section: "SHS76x4.8" });
    }
  }
  return { nodes, members, cases: BRIDGE_CASES };
}

const BRIDGE_CASES = [
  { id: "D", kind: "D", name: "Deck 2.0 kPa + self-weight", selfWeight: true },
  { id: "L", kind: "L", name: "Crowd 4.0 kPa" },
];

function warren(panels, width, depth) {
  const nodes = [];
  const members = [];
  for (let i = 0; i <= panels; i++) nodes.push({ x: i * width, y: 0 });
  for (let i = 0; i < panels; i++) nodes.push({ x: (i + 0.5) * width, y: depth });
  nodes[0].support = "pin";
  nodes[panels].support = "rollerY";
  for (let i = 1; i < panels; i++) nodes[i].loads = { D: [0, -9], L: [0, -18] };
  for (let i = 0; i < panels; i++) members.push({ a: i, b: i + 1, section: "SHS89x6.4" });
  for (let i = 0; i < panels - 1; i++) members.push({ a: panels + 1 + i, b: panels + 2 + i, section: "SHS102x6.4" });
  for (let i = 0; i < panels; i++) {
    members.push({ a: i, b: panels + 1 + i, section: "SHS76x4.8" });
    members.push({ a: panels + 1 + i, b: i + 1, section: "SHS76x4.8" });
  }
  return { nodes, members, cases: BRIDGE_CASES };
}

// Wall bracket carrying a hoist beam at its tip and a walkway at mid-length.
function cantilever() {
  const nodes = [
    { x: 0, y: 0, support: "pin" },
    { x: 0, y: 2, support: "pin" },
    { x: 2, y: 0 },
    { x: 2, y: 2 },
    { x: 4, y: 0, loads: { D: [0, -4], L: [0, -10] } },
    { x: 4, y: 1.5 },
    { x: 6, y: 0.5, loads: { D: [0, -3], L: [0, -15] } },
  ];
  const sec = ["SHS76x6.4", "CHS60.3x3.9", "SHS64x4.8", "SHS51x4.8", "SHS76x4.8", "CHS48.3x3.7", "SHS51x4.8", "SHS51x4.8", "SHS64x4.8", "CHS48.3x3.7"];
  const members = [
    [0, 2], [1, 3], [0, 3], [2, 3], [2, 4], [3, 5], [2, 5], [4, 5], [4, 6], [5, 6],
  ].map(([a, b], i) => ({ a, b, section: sec[i] }));
  const cases = [
    { id: "D", kind: "D", name: "Hoist beam + self-weight", selfWeight: true },
    { id: "L", kind: "L", name: "Hoist and walkway" },
  ];
  return { nodes, members, cases };
}

// Fink roof truss, 12 m span at 6 m spacing in Waterloo, Ontario.
// Roof dead 0.6 kPa; snow 1.6 kPa (NBCC Ss 2.0 kPa, Sr 0.4 kPa, Cb 0.8);
// wind uplift 0.55 kPa net, which reverses the chords under 0.9D + 1.4W.
// Tributary area per top joint 3 m x 6 m = 18 m².
function roof() {
  const top = { D: [0, -10.8], S: [0, -28.8], W1: [0, 9.9] };
  const nodes = [
    { x: 0, y: 0, support: "pin" },
    { x: 3, y: 0 },
    { x: 6, y: 0 },
    { x: 9, y: 0 },
    { x: 12, y: 0, support: "rollerY" },
    { x: 3, y: 1.5, loads: top },
    { x: 6, y: 3, loads: top },
    { x: 9, y: 1.5, loads: top },
  ];
  const members = [
    [0, 1, "SHS76x4.8"], [1, 2, "SHS76x4.8"], [2, 3, "SHS76x4.8"], [3, 4, "SHS76x4.8"],
    [0, 5, "SHS89x6.4"], [5, 6, "SHS89x6.4"], [6, 7, "SHS89x6.4"], [7, 4, "SHS89x6.4"],
    [1, 5, "CHS48.3x3.7"], [2, 6, "CHS48.3x3.7"], [3, 7, "CHS48.3x3.7"], [5, 2, "SHS64x4.8"], [7, 2, "SHS64x4.8"],
  ].map(([a, b, section]) => ({ a, b, section }));
  const cases = [
    { id: "D", kind: "D", name: "Roofing 0.6 kPa + self-weight", selfWeight: true },
    { id: "S", kind: "S", name: "Snow 1.6 kPa" },
    { id: "W1", kind: "W", name: "Wind uplift 0.55 kPa" },
  ];
  return { nodes, members, cases };
}

/* ---------- space trusses (y up, plan in x–z) ---------- */

// Camera tripod-style shear legs: three CHS legs to an apex hoist point.
// Closed form: each leg carries P·L / (3H) in compression.
function tripod() {
  const R = 2, H = 4;
  const nodes = [0, 1, 2].map((k) => {
    const t = (2 * Math.PI * k) / 3 + 0.95; // legs spread evenly across the default iso view
    return { x: R * Math.cos(t), y: 0, z: R * Math.sin(t), support: "pin" };
  });
  nodes.push({ x: 0, y: H, z: 0, loads: { D: [0, -2, 0], L: [0, -20, 0] } });
  const members = [0, 1, 2].map((k) => ({ a: k, b: 3, section: "CHS73x4.8" }));
  const cases = [
    { id: "D", kind: "D", name: "Rigging + self-weight", selfWeight: true },
    { id: "L", kind: "L", name: "Hoisted load 20 kN" },
  ];
  return { dim: 3, nodes, members, cases };
}

// Lattice transmission tower: 3.6 m square base tapering to 1.2 m at 12 m,
// four 3 m panels with single face diagonals, a plan-braced top, and a
// cross-arm each side carrying a conductor. Wind on the tower faces and the
// conductors acts in +x.
function tower() {
  const levels = 5, H = 12, b0 = 1.8, b1 = 0.6;
  const nodes = [];
  const members = [];
  const id = (lv, c) => lv * 4 + c;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let lv = 0; lv < levels; lv++) {
    const y = (H * lv) / (levels - 1);
    const b = b0 + ((b1 - b0) * lv) / (levels - 1);
    for (const [cx, cz] of corners) {
      const n = { x: cx * b, y, z: cz * b, loads: {} };
      if (lv === 0) n.support = "pin";
      else n.loads = { W1: [0.9 * (levels - lv) / (levels - 1) + 0.4, 0, 0] };
      nodes.push(n);
    }
  }
  for (let lv = 0; lv < levels - 1; lv++) {
    for (let c = 0; c < 4; c++) members.push({ a: id(lv, c), b: id(lv + 1, c), section: "SHS102x6.4" });
    for (let c = 0; c < 4; c++) {
      const c2 = (c + 1) % 4;
      // Face diagonals alternate direction panel to panel (a K-free single-lattice face).
      members.push(lv % 2 ? { a: id(lv, c), b: id(lv + 1, c2), section: "CHS73x4.8" } : { a: id(lv, c2), b: id(lv + 1, c), section: "CHS73x4.8" });
    }
  }
  for (let lv = 1; lv < levels; lv++) for (let c = 0; c < 4; c++) members.push({ a: id(lv, c), b: id(lv, (c + 1) % 4), section: "SHS64x4.8" });
  // Plan bracing at the top and the cross-arm level so the head does not rack.
  const top = levels - 1;
  members.push({ a: id(top, 0), b: id(top, 2), section: "SHS64x4.8" });
  members.push({ a: id(top - 1, 1), b: id(top - 1, 3), section: "SHS64x4.8" });
  // Cross-arms: a tip on each side, tied to the two nearest top corners and braced down to the level below.
  const conductor = (sx) => ({ D: [0, -6, 0], S: [0, -4, 0], W1: [2.5, 0, 0] });
  for (const sx of [-1, 1]) {
    const tip = nodes.length;
    nodes.push({ x: sx * 3.6, y: H, z: 0, loads: conductor(sx) });
    const near = sx < 0 ? [0, 3] : [1, 2];
    for (const c of near) members.push({ a: id(top, c), b: tip, section: "SHS76x4.8" });
    for (const c of near) members.push({ a: id(top - 1, c), b: tip, section: "CHS73x4.8" });
  }
  const cases = [
    { id: "D", kind: "D", name: "Conductors, insulators + self-weight", selfWeight: true },
    { id: "S", kind: "S", name: "Ice on conductors" },
    { id: "W1", kind: "W", name: "Wind +x on tower and conductors" },
  ];
  return { dim: 3, nodes, members, cases };
}

// Square-on-square offset space-frame roof, 8 m × 8 m on four corner columns.
// Top grid 2 m, bottom grid offset half a module and 1.4 m down.
// Roof dead 0.8 kPa, snow 1.6 kPa (Waterloo), 4 m² tributary per top joint.
function spaceRoof() {
  const N = 4, a = 2, d = 1.4;
  const nodes = [];
  const members = [];
  const top = (i, k) => i * (N + 1) + k;
  for (let i = 0; i <= N; i++) {
    for (let k = 0; k <= N; k++) {
      const edge = (i === 0 || i === N ? 0.5 : 1) * (k === 0 || k === N ? 0.5 : 1);
      nodes.push({ x: i * a, y: d, z: k * a, loads: { D: [0, -3.2 * edge, 0], S: [0, -6.4 * edge, 0] } });
    }
  }
  const base = nodes.length;
  const bot = (i, k) => base + i * N + k;
  for (let i = 0; i < N; i++) for (let k = 0; k < N; k++) nodes.push({ x: (i + 0.5) * a, y: 0, z: (k + 0.5) * a });
  for (const [i, k, s] of [[0, 0, "pin"], [N, 0, "guideX"], [N, N, "pin"], [0, N, "guideZ"]]) nodes[top(i, k)].support = s;
  for (let i = 0; i <= N; i++) for (let k = 0; k < N; k++) {
    members.push({ a: top(i, k), b: top(i, k + 1), section: "CHS73x4.8" });
    members.push({ a: top(k, i), b: top(k + 1, i), section: "CHS73x4.8" });
  }
  for (let i = 0; i < N; i++) for (let k = 0; k < N - 1; k++) {
    members.push({ a: bot(i, k), b: bot(i, k + 1), section: "CHS60.3x3.9" });
    members.push({ a: bot(k, i), b: bot(k + 1, i), section: "CHS60.3x3.9" });
  }
  for (let i = 0; i < N; i++) for (let k = 0; k < N; k++) {
    for (const [di, dk] of [[0, 0], [1, 0], [0, 1], [1, 1]]) members.push({ a: bot(i, k), b: top(i + di, k + dk), section: "CHS48.3x3.7" });
  }
  const cases = [
    { id: "D", kind: "D", name: "Roofing 0.8 kPa + self-weight", selfWeight: true },
    { id: "S", kind: "S", name: "Snow 1.6 kPa" },
  ];
  return { dim: 3, nodes, members, cases };
}

/* ---------- plane frames (beam-columns, moments) ---------- */

// Single-bay steel portal on fixed bases, 9 m span × 4.5 m to the eaves at
// 6 m spacing, Waterloo. Roof dead 0.8 kPa and snow 1.6 kPa on 6 m give
// 4.8 and 9.6 kN/m on the beam. Wind (NBCC 4.1.7, net pressures): 0.6 kPa
// on the windward wall, 0.3 kPa suction on the leeward wall and 0.5 kPa
// uplift on the roof, so 3.6, 1.8 and 3.0 kN/m.
function portal() {
  const nodes = [
    { x: 0, y: 0, support: "fixed" },
    { x: 0, y: 4.5 },
    { x: 9, y: 4.5 },
    { x: 9, y: 0, support: "fixed" },
  ];
  const members = [
    { a: 0, b: 1, section: "SHS203x9.5", loads: { W1: [3.6, 0] } },
    { a: 1, b: 2, section: "SHS254x9.5", loads: { D: [0, -4.8], S: [0, -9.6], W1: [0, 3.0] } },
    { a: 3, b: 2, section: "SHS203x9.5", loads: { W1: [1.8, 0] } },
  ];
  const cases = [
    { id: "D", kind: "D", name: "Roofing 0.8 kPa + self-weight", selfWeight: true },
    { id: "S", kind: "S", name: "Snow 1.6 kPa" },
    { id: "W1", kind: "W", name: "Wind from the left" },
  ];
  return { frame: true, nodes, members, cases };
}

// Pitched portal, 14 m span, 4 m eaves, 1:4 roof (apex 5.75 m), pinned
// bases and rigid knees and apex. Loads per metre of rafter: dead 0.6 kPa
// on 6 m; snow 1.6 kPa on plan, so 9.6 × cos θ per metre of slope.
function pitchedPortal() {
  const span = 14, eave = 4, apex = 5.75;
  const cos = (span / 2) / Math.hypot(span / 2, apex - eave);
  const nodes = [
    { x: 0, y: 0, support: "pin" },
    { x: 0, y: eave },
    { x: span / 2, y: apex },
    { x: span, y: eave },
    { x: span, y: 0, support: "pin" },
  ];
  const rafter = { D: [0, -3.6], S: [0, -9.6 * cos], W1: [0, 2.4] };
  const members = [
    { a: 0, b: 1, section: "SHS305x9.5", loads: { W1: [3.6, 0] } },
    { a: 1, b: 2, section: "SHS305x9.5", loads: rafter },
    { a: 2, b: 3, section: "SHS305x9.5", loads: rafter },
    { a: 4, b: 3, section: "SHS305x9.5", loads: { W1: [1.8, 0] } },
  ];
  const cases = [
    { id: "D", kind: "D", name: "Roofing 0.6 kPa + self-weight", selfWeight: true },
    { id: "S", kind: "S", name: "Snow 1.6 kPa on plan" },
    { id: "W1", kind: "W", name: "Wind from the left" },
  ];
  return { frame: true, nodes, members, cases };
}

// Mezzanine beam: built into a wall at one end, on a post at the other
// (a propped cantilever), 7 m span at 2.5 m spacing. Floor dead 2.4 kPa and
// storage live 4.8 kPa give 6 and 12 kN/m. Closed form: R = 3wL/8 at the
// post, wL²/8 hogging at the wall, 9wL²/128 sagging at 5L/8.
function propped() {
  const nodes = [{ x: 0, y: 0, support: "fixed" }, { x: 7, y: 0, support: "rollerY" }];
  const members = [{ a: 0, b: 1, section: "SHS254x9.5", loads: { D: [0, -6], L: [0, -12] } }];
  const cases = [
    { id: "D", kind: "D", name: "Floor 2.4 kPa + self-weight", selfWeight: true },
    { id: "L", kind: "L", name: "Storage 4.8 kPa" },
  ];
  return { frame: true, nodes, members, cases };
}

export const PRESETS = {
  pratt: { label: "Pratt bridge", title: "18 m Pratt footbridge", build: () => chordTruss(6, 3, 3, "pratt") },
  howe: { label: "Howe bridge", title: "18 m Howe footbridge", build: () => chordTruss(6, 3, 3, "howe") },
  warren: { label: "Warren bridge", title: "15 m Warren footbridge", build: () => warren(5, 3, 2.6) },
  roof: { label: "Fink roof", title: "12 m Fink roof truss, Waterloo", build: roof },
  cantilever: { label: "Cantilever bracket", title: "Wall-mounted hoist bracket", build: cantilever },
  tower: { label: "Transmission tower (3D)", title: "12 m lattice transmission tower", build: tower, space: true },
  spaceRoof: { label: "Space-frame roof (3D)", title: "8 m × 8 m space-frame roof", build: spaceRoof, space: true },
  tripod: { label: "Shear-leg tripod (3D)", title: "Shear-leg tripod, 20 kN hoist", build: tripod, space: true },
  portal: { label: "Portal frame (fixed bases)", title: "9 m steel portal frame, Waterloo", build: portal, frame: true },
  pitchedPortal: { label: "Pitched portal frame", title: "14 m pitched portal, pinned bases", build: pitchedPortal, frame: true },
  propped: { label: "Mezzanine beam", title: "7 m mezzanine beam, propped cantilever", build: propped, frame: true },
  blank: { label: "Blank sheet", title: "Untitled truss", build: () => ({ nodes: [], members: [] }) },
  blankFrame: { label: "Blank frame sheet", title: "Untitled frame", build: () => ({ frame: true, nodes: [], members: [] }), frame: true },
};

/** A fresh copy of a preset in the current model shape. */
export function buildPreset(key) {
  const m = PRESETS[key].build();
  return normaliseModel({
    dim: m.dim,
    frame: m.frame,
    nodes: m.nodes.map((n) => ({ ...n, loads: { ...n.loads } })),
    members: m.members.map((mem) => ({
      ...(mem.section ? { a: mem.a, b: mem.b, section: mem.section } : { a: mem.a, b: mem.b, material: "steel", area: 4000 }),
      ...(mem.loads ? { loads: structuredClone(mem.loads) } : {}),
      ...(mem.ra ? { ra: true } : {}),
      ...(mem.rb ? { rb: true } : {}),
    })),
    title: PRESETS[key].title,
    cases: m.cases ?? [{ id: "D", kind: "D", name: "Dead", selfWeight: true }, { id: "L", kind: "L", name: "Live" }],
  });
}
