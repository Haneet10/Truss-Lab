/**
 * Pin-jointed truss solver (plane or space) using the direct stiffness method.
 *
 * A plane truss has joints {x, y}; a space truss (model.dim === 3) has
 * joints {x, y, z} with y vertical, so gravity and self-weight act in −y in
 * both and the plan of a space truss is the x–z plane.
 *
 * Units are consistent SI-ish engineering units:
 *   coordinates  m
 *   loads        kN
 *   E            GPa
 *   A            mm^2
 * so member stiffness EA/L is in kN/m, displacements in m, forces in kN.
 *
 * Sign convention: positive axial force = tension.
 */

import { SECTIONS, genericSection, checkMember } from "./sections.js";
import { generateCombos, caseLoadVector } from "./loads.js";
import { analyseFrame, SUPPORT_TYPES_FRAME } from "./frame.js";

/** Generic materials for members without a library section. Density in kg/m³ (self-weight). */
export const MATERIALS = {
  steel: { name: "Structural steel A36", E: 200, yield: 250, density: 7850 },
  aluminium: { name: "Aluminium 6061-T6", E: 69, yield: 276, density: 2700 },
  titanium: { name: "Titanium Ti-6Al-4V", E: 114, yield: 880, density: 4430 },
  timber: { name: "Douglas fir (parallel to grain)", E: 12.4, yield: 30, density: 530 },
};

const PIVOT_TOL = 1e-9;

/** Support types the solver understands, in the editor's click order. Anything else is a typo, not "free". */
export const SUPPORT_TYPES = ["none", "pin", "rollerY", "rollerX"];
/**
 * Space-truss supports add a roller against z and two guided bearings that
 * slide along one horizontal axis and hold the other two directions.
 */
export const SUPPORT_TYPES_3D = ["none", "pin", "rollerY", "guideX", "guideZ", "rollerX", "rollerZ"];

const RESTRAINTS = {
  //          x      y      z
  none: [false, false, false],
  pin: [true, true, true],
  rollerY: [false, true, false], // bears on a horizontal surface: vertical reaction only
  rollerX: [true, false, false], // bears on a wall facing x
  rollerZ: [false, false, true], // bears on a wall facing z
  guideX: [false, true, true], // slides along x, held in y and z
  guideZ: [true, true, false], // slides along z, held in x and y
};

/** Spatial dimension of a model: 3 for a space truss, otherwise 2. */
export const dimOf = (model) => (model?.dim === 3 ? 3 : 2);

/** Support types valid for a model's dimension. */
export const supportTypes = (dim) => (dim === 3 ? SUPPORT_TYPES_3D : SUPPORT_TYPES);
/** Support types valid for a model: plane frames add a fixed support. */
export const supportTypesFor = (model) => (model?.frame ? SUPPORT_TYPES_FRAME : supportTypes(dimOf(model)));

/** Restrained degrees of freedom of a support type, one flag per axis (x, y[, z]). */
export function supportDofs(support, dim = 2) {
  return (RESTRAINTS[support] ?? RESTRAINTS.none).slice(0, dim);
}

/**
 * Classify a truss by Maxwell's counting rule m + r vs 2j (3j in space).
 * This is necessary but not sufficient for stability; the solver also
 * detects mechanisms from a singular stiffness matrix.
 */
export function determinacy(model) {
  const dim = dimOf(model);
  const j = model.nodes.length;
  const m = model.members.length;
  const r = model.nodes.reduce(
    (sum, n) => sum + supportDofs(n.support, dim).filter(Boolean).length,
    0
  );
  const degree = m + r - dim * j;
  return {
    dim,
    joints: j,
    members: m,
    reactions: r,
    degree,
    label:
      degree < 0
        ? "Unstable (too few members or supports)"
        : degree === 0
          ? "Statically determinate"
          : `Statically indeterminate (degree ${degree})`,
  };
}

/** Solve A x = b in place with Gaussian elimination and partial pivoting. */
export function gaussSolve(A, b) {
  const n = b.length;
  const scale = Math.max(1, ...A.map((row) => Math.max(...row.map(Math.abs))));
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    }
    if (Math.abs(A[pivot][col]) < PIVOT_TOL * scale) {
      return { ok: false, dof: col };
    }
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    for (let r = col + 1; r < n; r++) {
      const f = A[r][col] / A[col][col];
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= A[r][c] * x[c];
    x[r] = s / A[r][r];
  }
  return { ok: true, x };
}

/**
 * LU factorisation with partial pivoting, kept so one stiffness matrix can be
 * solved for many load vectors (one per load case).
 * @returns {{ok:true, LU:number[][], perm:number[]} | {ok:false, dof:number}}
 */
export function luFactor(A) {
  const n = A.length;
  const LU = A.map((row) => row.slice());
  const perm = [...Array(n).keys()];
  const scale = Math.max(1, ...LU.map((row) => Math.max(0, ...row.map(Math.abs))));
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(LU[r][col]) > Math.abs(LU[pivot][col])) pivot = r;
    if (Math.abs(LU[pivot][col]) < PIVOT_TOL * scale) return { ok: false, dof: col };
    if (pivot !== col) {
      [LU[col], LU[pivot]] = [LU[pivot], LU[col]];
      [perm[col], perm[pivot]] = [perm[pivot], perm[col]];
    }
    const prow = LU[col];
    for (let r = col + 1; r < n; r++) {
      const row = LU[r];
      const f = row[col] / prow[col];
      row[col] = f;
      if (f === 0) continue;
      for (let c = col + 1; c < n; c++) row[c] -= f * prow[c];
    }
  }
  return { ok: true, LU, perm };
}

/** Solve with a factorisation from luFactor. */
export function luSolve({ LU, perm }, b) {
  const n = LU.length;
  const y = perm.map((p) => b[p]);
  for (let r = 0; r < n; r++) for (let c = 0; c < r; c++) y[r] -= LU[r][c] * y[c];
  for (let r = n - 1; r >= 0; r--) {
    for (let c = r + 1; c < n; c++) y[r] -= LU[r][c] * y[c];
    y[r] /= LU[r][r];
  }
  return y;
}

const AXES = ["x", "y", "z"];

/** Length and direction cosines of a member; z is ignored in a plane truss. */
export function memberGeometry(nodes, m, dim = 2) {
  const a = nodes[m.a];
  const b = nodes[m.b];
  const d = AXES.slice(0, dim).map((k) => (b[k] ?? 0) - (a[k] ?? 0));
  const L = Math.hypot(...d);
  const cos = d.map((v) => v / L);
  return { L, cos, c: cos[0], s: cos[1] };
}

/** The section a member uses: a library section if it names one, otherwise material + area. */
export function memberSection(m) {
  if (m.section && Object.hasOwn(SECTIONS, m.section)) return SECTIONS[m.section];
  return genericSection(MATERIALS[m.material] ?? MATERIALS.steel, m.area ?? 1000);
}

/** Check a model's geometry and properties. Returns a reason string, or null when it is usable. */
function validate(model, { legacyLoads }) {
  const { nodes, members } = model;
  const dim = dimOf(model);
  const types = supportTypesFor(model);
  if (nodes.length < 2 || members.length < 1) return "Add at least two joints and one member.";
  for (const [i, n] of nodes.entries()) {
    const field = AXES.slice(0, dim).find((k) => !Number.isFinite(n[k]));
    if (field) return `Joint ${i + 1} needs a finite ${field} coordinate (got ${n[field]}).`;
    if (n.support !== undefined && !types.includes(n.support)) {
      return `Joint ${i + 1} has unknown support "${n.support}" (use ${types.join(", ")}).`;
    }
    if (legacyLoads) {
      const load = ["fx", "fy"].find((k) => n[k] !== undefined && !Number.isFinite(n[k]));
      if (load) return `Joint ${i + 1} has a non-numeric ${load} load (got ${n[load]}).`;
    }
    for (const [id, l] of Object.entries(n.loads ?? {})) {
      if (!l.every(Number.isFinite)) return `Joint ${i + 1} has a non-numeric load in case ${id}.`;
    }
  }
  for (const [i, m] of members.entries()) {
    const bad = [m.a, m.b].find((n) => !Number.isInteger(n) || n < 0 || n >= nodes.length);
    if (bad !== undefined) return `Member ${i + 1} connects to joint ${bad + 1}, which does not exist.`;
    if (memberGeometry(nodes, m, dim).L === 0) return `Member ${i + 1} has zero length.`;
    if (m.section !== undefined && m.section !== null && !Object.hasOwn(SECTIONS, m.section)) {
      return `Member ${i + 1} uses unknown section "${m.section}".`;
    }
    if (m.area !== undefined && !(Number.isFinite(m.area) && m.area > 0)) {
      return `Member ${i + 1} needs a positive cross-section area (got ${m.area}).`;
    }
    if (m.material !== undefined && !Object.hasOwn(MATERIALS, m.material)) {
      return `Member ${i + 1} uses unknown material "${m.material}".`;
    }
  }
  return null;
}

/**
 * Assemble and factor the stiffness matrix once.
 * @returns {object} { ok, props, K, free, factor } or { ok:false, reason, unstableNode }
 */
function assemble(model) {
  const { nodes, members } = model;
  const dim = dimOf(model);
  const nDof = nodes.length * dim;
  const K = Array.from({ length: nDof }, () => new Array(nDof).fill(0));
  const props = members.map((m) => {
    const sec = memberSection(m);
    const E = sec.E ?? 200_000; // MPa
    const { L, cos, c, s } = memberGeometry(nodes, m, dim);
    const k = (E * 1e3 * sec.A * 1e-6) / L; // kN/m   (MPa = 1e3 kN/m²; mm² = 1e-6 m²)
    // Element stiffness k t tᵀ with t = [−cos, +cos] over the 2·dim end freedoms.
    const dofs = [...cos.map((_, d) => dim * m.a + d), ...cos.map((_, d) => dim * m.b + d)];
    const t = [...cos.map((v) => -v), ...cos];
    const n2 = 2 * dim;
    for (let i = 0; i < n2; i++) for (let j = 0; j < n2; j++) K[dofs[i]][dofs[j]] += k * t[i] * t[j];
    return { sec, E, L, c, s, cos, k, dofs, t, mass: sec.mass };
  });
  const restrained = nodes.flatMap((n) => supportDofs(n.support, dim));
  const free = [];
  for (let i = 0; i < nDof; i++) if (!restrained[i]) free.push(i);
  let factor = null;
  if (free.length) {
    factor = luFactor(free.map((i) => free.map((j) => K[i][j])));
    if (!factor.ok) {
      const dof = free[factor.dof];
      return {
        ok: false,
        reason: `Mechanism: joint ${Math.floor(dof / dim) + 1} can move freely in ${AXES[dof % dim]}. Add a member or support.`,
        unstableNode: Math.floor(dof / dim),
      };
    }
  }
  return { ok: true, K, props, free, factor, nDof, dim };
}

/** Displacements, member forces and reactions for one load vector. */
function solveVector(model, asm, F) {
  const { K, props, free, factor, nDof, dim } = asm;
  const d = new Array(nDof).fill(0);
  if (free.length) luSolve(factor, free.map((i) => F[i])).forEach((v, i) => (d[free[i]] = v));
  const forces = props.map((p) => p.k * p.t.reduce((sum, ti, j) => sum + ti * d[p.dofs[j]], 0));
  const reactions = [];
  model.nodes.forEach((n, i) => {
    const held = supportDofs(n.support, dim);
    if (!held.some(Boolean)) return;
    const r = held.map((on, k) => {
      if (!on) return 0;
      const dof = dim * i + k;
      let s = -F[dof];
      for (let j = 0; j < nDof; j++) s += K[dof][j] * d[j];
      return s;
    });
    reactions.push(reactionOf(i, r, dim));
  });
  const displacements = toDisplacements(d, model.nodes.length, dim);
  return { d, forces, reactions, displacements, maxDisplacement: maxDisp(displacements) };
}

function reactionOf(node, r, dim) {
  const out = { node, rx: r[0], ry: r[1] };
  if (dim === 3) out.rz = r[2];
  return out;
}

function toDisplacements(d, n, dim) {
  return Array.from({ length: n }, (_, i) => {
    const u = { dx: d[dim * i], dy: d[dim * i + 1] };
    if (dim === 3) u.dz = d[dim * i + 2];
    return u;
  });
}

/** Length of a joint displacement, plane or space. */
export const dispLength = (u) => Math.hypot(u.dx, u.dy, u.dz ?? 0);
const maxDisp = (ds) => ds.reduce((m, u) => Math.max(m, dispLength(u)), 0);
const stateOf = (f) => (Math.abs(f) < 1e-9 ? "zero" : f > 0 ? "tension" : "compression");

/**
 * Solve a truss for the loads written directly on its joints (fx, fy).
 * This is the single-load-case API; see analyse() for load cases and combinations.
 *
 * @param {object} model
 * @param {{x:number,y:number,support?:string,fx?:number,fy?:number}[]} model.nodes
 * @param {{a:number,b:number,material?:string,area?:number,section?:string}[]} model.members
 * @returns {object} result with ok flag; on success displacements, member
 *   forces/stresses/factors of safety and support reactions.
 */
export function solve(model) {
  const det = determinacy(model);
  const reason = validate(model, { legacyLoads: true });
  if (reason) return { ok: false, reason, determinacy: det };
  const asm = assemble(model);
  if (!asm.ok) return { ...asm, determinacy: det };
  const F = model.nodes.flatMap((n) => [n.fx ?? 0, n.fy ?? 0, n.fz ?? 0].slice(0, asm.dim));
  const res = solveVector(model, asm, F);

  const memberResults = asm.props.map((p, i) => {
    const force = res.forces[i];
    const stress = (force * 1e3) / p.sec.A; // MPa
    const fosYield = Math.abs(stress) > 1e-12 ? p.sec.Fy / Math.abs(stress) : Infinity;
    let fosBuckling = Infinity;
    if (force < -1e-12) {
      // Euler, pinned-pinned: Pcr = pi^2 E I / L^2   (MPa * mm^4 / mm^2 = N)
      const Pcr = (Math.PI ** 2 * p.E * p.sec.I) / (p.L * 1000) ** 2 / 1000; // kN
      fosBuckling = Pcr / Math.abs(force);
    }
    return {
      index: i,
      length: p.L,
      force,
      stress,
      state: stateOf(force),
      fosYield,
      fosBuckling,
      fos: Math.min(fosYield, fosBuckling),
    };
  });
  return {
    ok: true,
    determinacy: det,
    displacements: res.displacements,
    maxDisplacement: res.maxDisplacement,
    members: memberResults,
    reactions: res.reactions,
    minFos: memberResults.reduce((m, r) => Math.min(m, r.fos), Infinity),
  };
}

/** Linear combination of case results with the given factors. */
function combine(caseResults, factors, model) {
  const dim = dimOf(model);
  const nDof = model.nodes.length * dim;
  const d = new Array(nDof).fill(0);
  const forces = new Array(model.members.length).fill(0);
  const reactions = caseResults[Object.keys(caseResults)[0]].reactions.map((r) => reactionOf(r.node, [0, 0, 0], dim));
  for (const [id, f] of Object.entries(factors)) {
    const cr = caseResults[id];
    if (!cr || !f) continue;
    cr.d.forEach((v, i) => (d[i] += f * v));
    cr.forces.forEach((v, i) => (forces[i] += f * v));
    cr.reactions.forEach((r, i) => {
      reactions[i].rx += f * r.rx;
      reactions[i].ry += f * r.ry;
      if (dim === 3) reactions[i].rz += f * r.rz;
    });
  }
  const displacements = toDisplacements(d, model.nodes.length, dim);
  return { d, forces, reactions, displacements, maxDisplacement: maxDisp(displacements) };
}

/**
 * Full analysis: every load case, every NBCC combination, CSA S16 member
 * checks on the ultimate combinations and an envelope across them.
 *
 * Because the structure is linear, each case is solved once against a single
 * factorised stiffness matrix and combinations are superposed.
 *
 * @param {object} model normalised model (see normaliseModel in loads.js)
 * @returns {object} { ok, determinacy, cases, combos, views, envelope, weight } or { ok:false, reason }
 */
export function analyse(model) {
  if (model.frame) return analyseFrame(model, (m) => validate(m, { legacyLoads: false }));
  const det = determinacy(model);
  const reason = validate(model, { legacyLoads: false });
  if (reason) return { ok: false, reason, determinacy: det };
  const asm = assemble(model);
  if (!asm.ok) return { ...asm, determinacy: det };

  const info = asm.props.map((p) => ({ mass: p.mass, L: p.L }));
  const cases = {};
  for (const c of model.cases) {
    const F = caseLoadVector(model, c, info);
    cases[c.id] = { ...solveVector(model, asm, F), F, id: c.id, label: c.name };
  }
  const combos = generateCombos(model.cases).map((cb) => {
    const r = combine(cases, cb.factors, model);
    const F = new Array(asm.nDof).fill(0);
    for (const [id, f] of Object.entries(cb.factors)) cases[id]?.F.forEach((v, i) => (F[i] += f * v));
    return { ...cb, ...r, F };
  });

  // CSA S16 checks on every ultimate combination; envelope keeps the worst.
  const uls = combos.filter((c) => c.type === "ULS");
  const sls = combos.filter((c) => c.type === "SLS");
  const members = asm.props.map((p, i) => {
    const env = { index: i, length: p.L, section: p.sec, maxT: 0, maxTCombo: null, maxC: 0, maxCCombo: null, util: 0, utilCombo: null, check: null };
    for (const cb of uls) {
      const N = cb.forces[i];
      if (N > env.maxT) [env.maxT, env.maxTCombo] = [N, cb.id];
      if (N < env.maxC) [env.maxC, env.maxCCombo] = [N, cb.id];
      const chk = checkMember(p.sec, p.L, N);
      if (!env.check || chk.util > env.util) [env.util, env.utilCombo, env.check] = [chk.util, cb.id, chk];
    }
    if (!uls.length) env.check = checkMember(p.sec, p.L, 0);
    // Slenderness applies to the sign the member actually sees.
    const sl = env.check;
    env.slenderOk = env.maxC < -1e-9 ? sl.slender <= 200 : sl.slender <= 300;
    env.ok = env.util <= 1 + 1e-9 && env.slenderOk;
    return env;
  });

  let defl = { value: 0, combo: null, node: null };
  for (const cb of sls) {
    cb.displacements.forEach((u, n) => {
      const v = dispLength(u);
      if (v > defl.value) defl = { value: v, combo: cb.id, node: n };
    });
  }
  const governing = members.reduce((g, m) => (!g || m.util > g.util ? m : g), null);
  const mass = asm.props.reduce((s, p) => s + p.mass * p.L, 0); // kg

  return {
    ok: true,
    determinacy: det,
    cases,
    combos,
    envelope: { members, governing, deflection: defl, allOk: members.every((m) => m.ok) },
    mass,
  };
}
