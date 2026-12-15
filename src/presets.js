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

export const PRESETS = {
  pratt: { label: "Pratt bridge", title: "18 m Pratt footbridge", build: () => chordTruss(6, 3, 3, "pratt") },
  howe: { label: "Howe bridge", title: "18 m Howe footbridge", build: () => chordTruss(6, 3, 3, "howe") },
  warren: { label: "Warren bridge", title: "15 m Warren footbridge", build: () => warren(5, 3, 2.6) },
  roof: { label: "Fink roof", title: "12 m Fink roof truss, Waterloo", build: roof },
  cantilever: { label: "Cantilever bracket", title: "Wall-mounted hoist bracket", build: cantilever },
  blank: { label: "Blank sheet", title: "Untitled truss", build: () => ({ nodes: [], members: [] }) },
};

/** A fresh copy of a preset in the current model shape. */
export function buildPreset(key) {
  const m = PRESETS[key].build();
  return normaliseModel({
    nodes: m.nodes.map((n) => ({ ...n, loads: { ...n.loads } })),
    members: m.members.map((mem) => (mem.section ? { a: mem.a, b: mem.b, section: mem.section } : { a: mem.a, b: mem.b, material: "steel", area: 4000 })),
    title: PRESETS[key].title,
    cases: m.cases ?? [{ id: "D", kind: "D", name: "Dead", selfWeight: true }, { id: "L", kind: "L", name: "Live" }],
  });
}
