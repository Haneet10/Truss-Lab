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

/* ---------- bending and shear (frames) ---------- */

/** First moment of the half of a rounded square above its centroidal axis (mm³). */
function roundedSquareHalfQ(B, r) {
  const core = B - 2 * r;
  const yq = core / 2 + (4 * r) / (3 * Math.PI);
  return B * (core / 2) * (core / 4) + core * r * (core / 2 + r / 2) + 2 * ((Math.PI * r * r) / 4) * yq;
}

/**
 * Flexural properties of a section: elastic modulus S = I/c, plastic modulus
 * Z (twice the first moment of half the section) and the width-thickness
 * class in flexure from S16-19 Table 2:
 *   square HSS flange (b − 4t)/t   ≤ 420/√Fy class 1, 525/√Fy class 2, 840/√Fy class 3
 *   round HSS D/t                  ≤ 13 000/Fy class 1, 18 000/Fy class 2, 66 000/Fy class 3
 * Solid bars and generic members are class 1.
 * @returns {{S:number, Z:number, cls:1|2|3|4, ratio:number|null, name:string|null}}
 */
export function flexure(s) {
  if (s.shape === "square") {
    const { B, t } = s;
    const Z = 2 * (roundedSquareHalfQ(B, 2 * t) - roundedSquareHalfQ(B - 2 * t, t));
    const ratio = (B - 4 * t) / t;
    const rt = Math.sqrt(s.Fy);
    const cls = ratio <= 420 / rt ? 1 : ratio <= 525 / rt ? 2 : ratio <= 840 / rt ? 3 : 4;
    return { S: s.I / (B / 2), Z, cls, ratio, name: "(b − 4t)/t" };
  }
  if (s.shape === "round") {
    const { D, t } = s;
    const d = D - 2 * t;
    const ratio = D / t;
    const cls = ratio <= 13_000 / s.Fy ? 1 : ratio <= 18_000 / s.Fy ? 2 : ratio <= 66_000 / s.Fy ? 3 : 4;
    return { S: s.I / (D / 2), Z: (D ** 3 - d ** 3) / 6, cls, ratio, name: "D/t" };
  }
  // Solid round bar (library bar, or the bar a generic member is modelled as).
  const D = s.D ?? 4 * s.r;
  return { S: (Math.PI * D ** 3) / 32, Z: D ** 3 / 6, cls: 1, ratio: null, name: null };
}

/**
 * Factored moment resistance Mr (kN·m), S16-19 clause 13.5: φZFy for class 1
 * and 2, φSFy for class 3. Closed square and round sections do not buckle
 * laterally-torsionally (13.6 does not govern), so there is no unbraced-length
 * reduction. Class 4 sections get Mr = 0 and fail the check outright.
 */
export function momentResistance(s) {
  const f = flexure(s);
  if (f.cls === 4) return { Mr: 0, ...f };
  const mod = f.cls <= 2 ? f.Z : f.S;
  return { Mr: (PHI * mod * s.Fy) / 1e6, ...f };
}

/**
 * Factored shear resistance Vr = φ·Aw·0.66Fy (kN), S16-19 clause 13.4.1.1 for
 * stocky webs. Square HSS: two webs of clear depth b − 4t. Round sections use
 * half the area, as for round HSS in the steel handbooks (conservative for
 * solid bars).
 */
export function shearResistance(s) {
  const Aw = s.shape === "square" ? 2 * (s.B - 4 * s.t) * s.t : s.A / 2;
  return { Vr: (PHI * Aw * 0.66 * s.Fy) / 1000, Aw };
}

/**
 * Beam-column check of one member under one factored load combination,
 * CSA S16-19 clause 13.8 (axial compression + bending) and 13.9 (tension +
 * bending), for closed sections bending about one axis.
 *
 * Compression, Cf > 0:
 *   (a) cross-sectional strength   Cf/Cr(λ=0) + U1·Mf/Mr ≤ 1, U1 not less than 1.0
 *   (b) overall member strength    Cf/Cr(KL)  + U1·Mf/Mr ≤ 1
 *   with the moment coefficient 1.0 that applies to members other than
 *   class 1 and 2 I-shapes (the 0.85 reduction is for I-shapes only),
 *   U1 = ω1 / (1 − Cf/Ce), Ce = π²EI/(KL)², K = 1 (braced, first-order analysis),
 *   ω1 = 1.0 with transverse load on the span, else 0.6 − 0.4κ ≥ 0.4.
 * Tension, Tf > 0:  Tf/Tr + Mf/Mr ≤ 1 (13.9(a)).
 * Shear: Vf/Vr ≤ 1 (13.4).
 *
 * @param {object} s section
 * @param {number} L member length, m
 * @param {{N:number, M:number, V:number, kappa?:number, transverse?:boolean}} d
 *   factored axial force (kN, + tension), largest |moment| (kN·m), largest
 *   |shear| (kN), end-moment ratio κ (+ double curvature), whether the span carries load
 */
export function checkBeamColumn(s, L, d) {
  const E = s.E ?? STEEL_E;
  const base = checkMember(s, L, d.N);
  const { Mr, cls } = momentResistance(s);
  const { Vr } = shearResistance(s);
  const Mf = Math.abs(d.M);
  const Vf = Math.abs(d.V);
  const shear = Vf / Vr;
  const bend = Mr > 0 ? Mf / Mr : Mf > 1e-9 ? Infinity : 0;
  const out = { ...base, Mr, Vr, Mf, Vf, cls, shear, U1: 1, omega1: 1, Ce: Infinity, Cr0: (PHI * s.A * s.Fy) / 1000, parts: {} };
  if (d.N < 0) {
    const Cf = -d.N;
    const Ce = (Math.PI ** 2 * E * s.I) / (L * 1000) ** 2 / 1000; // kN
    const omega1 = d.transverse ? 1 : Math.max(0.4, 0.6 - 0.4 * (d.kappa ?? -1));
    const U1 = Cf >= Ce ? Infinity : omega1 / (1 - Cf / Ce);
    const a = Cf / out.Cr0 + Math.max(U1, 1) * bend;
    const b = Cf / base.Cr + (Mf > 1e-12 ? U1 * bend : 0);
    Object.assign(out, { U1, omega1, Ce, parts: { section: a, member: b, shear } });
    const [mode, util] = [["cross-section", a], ["member stability", b], ["shear", shear]].reduce((w, x) => (x[1] > w[1] ? x : w));
    out.util = util;
    out.governs = mode;
    out.mode = mode === "shear" ? "shear" : bend > 1e-9 ? "compression + bending" : "compression";
  } else {
    const t = d.N / base.Tr + bend;
    out.parts = { section: t, shear };
    out.util = Math.max(t, shear);
    out.mode = out.util === shear && shear > t ? "shear" : bend > 1e-9 ? (d.N > 1e-9 ? "tension + bending" : "bending") : "tension";
  }
  return out;
}
