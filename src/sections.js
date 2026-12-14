/**
 * Steel section library and CSA S16-19 axial member checks.
 *
 * Section properties are computed from nominal geometry rather than copied
 * from a handbook table, so every number can be traced to a formula:
 *
 *   Square HSS   CSA G40.20 Class C, outside corner radius 2t, inside radius t
 *   Round HSS    exact annulus
 *   Solid bar    exact circle
 *
 * Round sections match the CISC Handbook to rounding. Square HSS areas land
 * within about 3 % of handbook values, which also use these corner radii.
 *
 * Units: mm, mm², mm⁴, MPa, kN, kg/m.
 */

export const STEEL_E = 200_000; // MPa, CSA S16-19 clause 2.2 (E = 200 000 MPa)
export const STEEL_DENSITY = 7850; // kg/m³
export const PHI = 0.9; // resistance factor for structural steel, S16 clause 13.1

/** Steel grades the library uses (CSA G40.21). */
export const GRADES = {
  "350W": { Fy: 350, Fu: 450, note: "CSA G40.21 350W (HSS Class C)" },
  "300W": { Fy: 300, Fu: 450, note: "CSA G40.21 300W (round bar)" },
};

/* ---------- geometry ---------- */

/** Area and second moment of area of a square with side B and corner radius r, about its centroid. */
export function roundedSquare(B, r) {
  const core = B - 2 * r;
  const A = B * core + 2 * r * core + Math.PI * r * r;
  // Central B x core rectangle, two core x r strips top and bottom,
  // four quarter circles whose centres sit at core/2 from the axis.
  const Iq = (Math.PI / 16 - 4 / (9 * Math.PI)) * r ** 4; // quarter circle about its own centroid
  const yq = core / 2 + (4 * r) / (3 * Math.PI);
  const I =
    (B * core ** 3) / 12 +
    2 * ((core * r ** 3) / 12 + core * r * (core / 2 + r / 2) ** 2) +
    4 * (Iq + ((Math.PI * r * r) / 4) * yq * yq);
  return { A, I };
}

function squareHss(B, t) {
  const outer = roundedSquare(B, 2 * t);
  const inner = roundedSquare(B - 2 * t, t);
  const A = outer.A - inner.A;
  const I = outer.I - inner.I;
  return {
    shape: "square",
    label: `HSS ${B}×${B}×${t}`,
    short: `□${B}×${t}`,
    B,
    t,
    grade: "350W",
    n: 1.34, // HSS Class C, S16-19 clause 13.3.1
    A,
    I,
    r: Math.sqrt(I / A),
    // S16-19 Table 1: walls of rectangular HSS in axial compression use the flat width b - 4t.
    slenderness: { ratio: (B - 4 * t) / t, limit: 670 / Math.sqrt(350), name: "(b − 4t)/t" },
  };
}

function roundHss(D, t) {
  const d = D - 2 * t;
  const A = (Math.PI / 4) * (D * D - d * d);
  const I = (Math.PI / 64) * (D ** 4 - d ** 4);
  return {
    shape: "round",
    label: `HSS ${D}×${t}`,
    short: `○${Math.round(D)}×${t}`,
    D,
    t,
    grade: "350W",
    n: 1.34,
    A,
    I,
    r: Math.sqrt(I / A),
    slenderness: { ratio: D / t, limit: 23_000 / 350, name: "D/t" }, // S16-19 Table 1, round HSS
  };
}

function bar(D) {
  const A = (Math.PI / 4) * D * D;
  const I = (Math.PI / 64) * D ** 4;
  return {
    shape: "bar",
    label: `Round bar Ø${D}`,
    short: `Ø${D}`,
    D,
    grade: "300W",
    n: 1.34,
    A,
    I,
    r: D / 4,
    slenderness: null, // solid sections do not buckle locally
  };
}

const SQUARE = [
  [51, 4.8], [51, 6.4], [64, 4.8], [64, 6.4], [76, 4.8], [76, 6.4], [89, 6.4], [89, 8],
  [102, 6.4], [102, 8], [127, 6.4], [127, 8], [127, 9.5], [152, 6.4], [152, 8], [152, 9.5],
  [152, 12.7], [178, 8], [178, 9.5], [178, 12.7], [203, 8], [203, 9.5], [203, 12.7],
  [254, 9.5], [254, 12.7], [305, 9.5], [305, 12.7],
];
const ROUND = [
  [48.3, 3.7], [60.3, 3.9], [73, 4.8], [88.9, 4.8], [114.3, 4.8], [114.3, 6.4], [141.3, 6.4],
  [168.3, 6.4], [168.3, 8], [219.1, 6.4], [219.1, 8], [273.1, 8], [323.9, 9.5],
];
const BARS = [12, 16, 20, 25, 30, 36, 42];

function build() {
  const out = {};
  for (const [B, t] of SQUARE) out[`SHS${B}x${t}`] = squareHss(B, t);
  for (const [D, t] of ROUND) out[`CHS${D}x${t}`] = roundHss(D, t);
  for (const D of BARS) out[`RB${D}`] = bar(D);
  for (const [key, s] of Object.entries(out)) {
    s.key = key;
    s.Fy = GRADES[s.grade].Fy;
    s.mass = (s.A * 1e-6) * STEEL_DENSITY; // kg/m
  }
  return Object.freeze(out);
}

/** All library sections keyed by id, e.g. "SHS127x8" or "CHS114.3x6.4". */
export const SECTIONS = build();

export const SECTION_GROUPS = [
  ["square", "Square HSS · 350W Class C"],
  ["round", "Round HSS · 350W Class C"],
  ["bar", "Solid round bar · 300W"],
];

/* ---------- CSA S16-19 member resistances ---------- */

/**
 * Non-dimensional slenderness λ = (KL/r)·√(Fy / π²E), S16-19 clause 13.3.1.
 * @param {number} KL effective length, mm
 */
export function lambda(KL, r, Fy, E = STEEL_E) {
  return (KL / r) * Math.sqrt(Fy / (Math.PI ** 2 * E));
}

/**
 * Factored compressive resistance Cr = φ·A·Fy·(1 + λ^2n)^(−1/n), S16-19 clause 13.3.1 (kN).
 * @param {{A:number,r:number,Fy:number,n:number}} s section (mm², mm, MPa)
 * @param {number} KL effective length, mm
 */
export function compressionResistance(s, KL, E = STEEL_E) {
  const lam = lambda(KL, s.r, s.Fy, E);
  const reduction = (1 + lam ** (2 * s.n)) ** (-1 / s.n);
  return { Cr: (PHI * s.A * s.Fy * reduction) / 1000, lambda: lam, reduction };
}

/** Factored tensile resistance on the gross section Tr = φ·Ag·Fy, S16-19 clause 13.2(a)(i) (kN). */
export function tensionResistance(s) {
  return (PHI * s.A * s.Fy) / 1000;
}

/** Slenderness limits, S16-19 clause 10.4.2: KL/r ≤ 200 in compression, L/r ≤ 300 in tension. */
export const SLENDERNESS_LIMIT = { compression: 200, tension: 300 };

/**
 * Generic (non-library) member: material E, Fy and an area, treated as a solid
 * round bar for radius of gyration (r = d/4 = √(A/π)/2). Uses the same φ and
 * the S16 column curve with n = 1.34, which is only strictly valid for steel;
 * the UI labels these members "generic".
 */
export function genericSection(material, areaMm2) {
  const r = Math.sqrt(areaMm2 / Math.PI) / 2;
  return {
    key: null,
    shape: "generic",
    label: `${Math.round(areaMm2)} mm² ${material.name}`,
    short: `${Math.round(areaMm2)} mm²`,
    A: areaMm2,
    I: areaMm2 * r * r,
    r,
    Fy: material.yield,
    E: material.E * 1000,
    n: 1.34,
    mass: areaMm2 * 1e-6 * material.density,
    slenderness: null,
  };
}

/**
 * Axial check of one member under a factored force.
 * @param {object} s section from SECTIONS or genericSection()
 * @param {number} L member length, m (K = 1: pinned truss members)
 * @param {number} N factored axial force, kN, + tension
 * @returns {{util:number, mode:string, Tr:number, Cr:number, lambda:number, slender:number, slenderOk:boolean}}
 */
export function checkMember(s, L, N) {
  const E = s.E ?? STEEL_E;
  const KL = L * 1000;
  const Tr = tensionResistance(s);
  const { Cr, lambda: lam } = compressionResistance(s, KL, E);
  const slender = KL / s.r;
  if (N >= 0) {
    return { util: N / Tr, mode: "tension", Tr, Cr, lambda: lam, slender, slenderOk: slender <= SLENDERNESS_LIMIT.tension };
  }
  return { util: -N / Cr, mode: "compression", Tr, Cr, lambda: lam, slender, slenderOk: slender <= SLENDERNESS_LIMIT.compression };
}

/** True when every wall is Class 3 or better in axial compression (S16-19 Table 1). */
export function isNonSlender(s) {
  return !s.slenderness || s.slenderness.ratio <= s.slenderness.limit;
}
