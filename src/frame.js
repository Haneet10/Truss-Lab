/**
 * Plane frame analysis: beam-column elements with three freedoms per joint
 * (u, v, θ), moment releases (hinges) at member ends, uniformly distributed
 * member loads, and the same load cases, NBCC combinations and envelope as the
 * truss solver.
 *
 * A frame is a plane model with `frame: true`. On top of a plane truss it has
 *   node.support    may also be "fixed" (holds x, y and rotation)
 *   member.ra / rb  true for a moment release (pin) at end a / end b
 *   member.loads    { caseId: [wx, wy] } uniform load in kN per metre of
 *                   member length, global axes (wy < 0 acts downward)
 * Dead cases with self-weight load every member with its weight per metre.
 *
 * Element (local x from a to b, local y 90° anticlockwise):
 *   Euler-Bernoulli beam-column stiffness (Przemieniecki; McGuire, Gallagher
 *   & Ziemian, Matrix Structural Analysis, 2nd ed., ch. 4–5). A release is
 *   removed by static condensation of that end rotation, which also condenses
 *   the fixed-end forces, and the released rotation is recovered afterwards so
 *   the deflected shape and diagrams are exact for the element.
 *
 * Sign conventions for results:
 *   N(x) tension positive; V(x) = dM/dx; M(x) sagging positive (tension on
 *   the local −y face), so a simply supported beam under gravity has M > 0.
 *   Reactions: rx, ry in kN along +x, +y; mz in kN·m anticlockwise.
 *
 * Units as elsewhere: m, kN, kN·m, MPa (E), mm² (A), mm⁴ (I).
 */

import { luFactor, luSolve, memberSection } from "./solver.js";
import { checkBeamColumn, checkMember } from "./sections.js";
import { generateCombos, caseLoadVector, G } from "./loads.js";

export const SUPPORT_TYPES_FRAME = ["none", "pin", "rollerY", "rollerX", "fixed"];
const RESTRAINTS = {
  none: [false, false, false],
  pin: [true, true, false],
  rollerY: [false, true, false],
  rollerX: [true, false, false],
  fixed: [true, true, true],
};
/** Restrained freedoms (x, y, θ) of a frame support. */
export const frameSupportDofs = (support) => RESTRAINTS[support] ?? RESTRAINTS.none;

/** Number of sample points along a member for diagrams and deflections. */
export const SAMPLES = 24;
const ZERO_STIFF = 1e-9;

/**
 * Degree of indeterminacy of a plane frame: 3m + r − 3j − c, where c counts
 * the moment releases (each removes one internal force).
 */
export function frameDeterminacy(model) {
  const j = model.nodes.length;
  const m = model.members.length;
  const r = model.nodes.reduce((s, n) => s + frameSupportDofs(n.support).filter(Boolean).length, 0);
  const c = model.members.reduce((s, mm) => s + (mm.ra ? 1 : 0) + (mm.rb ? 1 : 0), 0);
  // A joint where every member is released carries no moment: its rotation is not a freedom.
  const pinnedJoints = model.nodes.filter((n, i) => {
    const ends = model.members.flatMap((mm) => (mm.a === i ? [mm.ra] : mm.b === i ? [mm.rb] : []));
    return ends.length && ends.every(Boolean) && n.support !== "fixed";
  }).length;
  const degree = 3 * m + r - 3 * j - c + pinnedJoints;
  return {
    dim: 2,
    frame: true,
    joints: j,
    members: m,
    reactions: r,
    releases: c,
    degree,
    label: degree < 0 ? "Unstable (too few members or supports)" : degree === 0 ? "Statically determinate" : `Statically indeterminate (degree ${degree})`,
  };
}

/* ---------- element ---------- */

/** Local 6×6 stiffness of a prismatic beam-column (kN, m, rad). */
function localStiffness(EA, EI, L) {
  const a = EA / L;
  const b = (12 * EI) / L ** 3;
  const c = (6 * EI) / L ** 2;
  const d = (4 * EI) / L;
  const e = (2 * EI) / L;
  return [
    [a, 0, 0, -a, 0, 0],
    [0, b, c, 0, -b, c],
    [0, c, d, 0, -c, e],
    [-a, 0, 0, a, 0, 0],
    [0, -b, -c, 0, b, -c],
    [0, c, e, 0, -c, d],
  ];
}

/**
 * Fixed-end forces (forces the supports exert on a fully fixed element) for a
 * uniform local load px (along the member) and qy (across it), kN/m.
 */
function fixedEnd(px, qy, L) {
  return [-(px * L) / 2, -(qy * L) / 2, -(qy * L * L) / 12, -(px * L) / 2, -(qy * L) / 2, (qy * L * L) / 12];
}

/**
 * Condense released end rotations (local freedoms 2 and/or 5) out of an
 * element. Returns the condensed stiffness and fixed-end forces over all six
 * freedoms (released rows and columns zero) and what is needed to recover the
 * released rotations: u_r = −k_rr⁻¹ (k_rc u_c + f0_r).
 */
function condense(k, f0, released) {
  if (!released.length) return { k, f0, recover: null };
  const keep = [0, 1, 2, 3, 4, 5].filter((i) => !released.includes(i));
  const r = released;
  // k_rr is 1×1 or 2×2.
  const krr = r.map((i) => r.map((j) => k[i][j]));
  const inv = krr.length === 1
    ? [[1 / krr[0][0]]]
    : (() => {
        const det = krr[0][0] * krr[1][1] - krr[0][1] * krr[1][0];
        return [[krr[1][1] / det, -krr[0][1] / det], [-krr[1][0] / det, krr[0][0] / det]];
      })();
  // X = k_rr⁻¹ k_r· (rows r, all columns), y = k_rr⁻¹ f0_r
  const X = inv.map((row) => [0, 1, 2, 3, 4, 5].map((c) => row.reduce((s, v, q) => s + v * k[r[q]][c], 0)));
  const y = inv.map((row) => row.reduce((s, v, q) => s + v * f0[r[q]], 0));
  const kc = k.map((row) => row.slice());
  const fc = f0.slice();
  for (const i of keep) {
    for (const j of keep) kc[i][j] = k[i][j] - r.reduce((s, ri, q) => s + k[i][ri] * X[q][j], 0);
    fc[i] = f0[i] - r.reduce((s, ri, q) => s + k[i][ri] * y[q], 0);
  }
  for (const i of r) {
    fc[i] = 0;
    for (let j = 0; j < 6; j++) kc[i][j] = kc[j][i] = 0;
  }
  return { k: kc, f0: fc, recover: { r, X, y } };
}

/** Local end displacements → global: T is block-diagonal [[c, s, 0], [−s, c, 0], [0, 0, 1]]. */
const toLocal = (c, s, u) => [c * u[0] + s * u[1], -s * u[0] + c * u[1], u[2], c * u[3] + s * u[4], -s * u[3] + c * u[4], u[5]];
const toGlobal = (c, s, f) => [c * f[0] - s * f[1], s * f[0] + c * f[1], f[2], c * f[3] - s * f[4], s * f[3] + c * f[4], f[5]];

/* ---------- assembly ---------- */

function memberProps(model) {
  return model.members.map((m) => {
    const sec = memberSection(m);
    const E = sec.E ?? 200_000; // MPa
    const a = model.nodes[m.a];
    const b = model.nodes[m.b];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = Math.hypot(dx, dy);
    const c = dx / L;
    const s = dy / L;
    const EA = E * 1e3 * sec.A * 1e-6; // kN
    const EI = E * 1e3 * sec.I * 1e-12; // kN·m²
    const k = localStiffness(EA, EI, L);
    const released = [...(m.ra ? [2] : []), ...(m.rb ? [5] : [])];
    const dofs = [3 * m.a, 3 * m.a + 1, 3 * m.a + 2, 3 * m.b, 3 * m.b + 1, 3 * m.b + 2];
    return { sec, E, L, c, s, cos: [c, s], EA, EI, k, released, dofs, mass: sec.mass };
  });
}

/** Uniform member loads of one case in local axes (kN/m), self-weight included. */
function caseMemberLoads(model, props, c) {
  return model.members.map((m, i) => {
    const p = props[i];
    const w = m.loads?.[c.id] ?? [0, 0];
    let wx = w[0] || 0;
    let wy = w[1] || 0;
    if (c.selfWeight) wy -= (p.mass * G) / 1000;
    return { px: p.c * wx + p.s * wy, qy: -p.s * wx + p.c * wy, wx, wy };
  });
}

function assembleFrame(model) {
  const props = memberProps(model);
  const n = model.nodes.length;
  const nDof = 3 * n;
  const K = Array.from({ length: nDof }, () => new Array(nDof).fill(0));
  for (const p of props) {
    const { k } = condense(p.k, new Array(6).fill(0), p.released);
    p.kc = k;
    // K_e = Tᵀ k T, done column by column.
    const Ke = Array.from({ length: 6 }, () => new Array(6));
    for (let j = 0; j < 6; j++) {
      const e = new Array(6).fill(0);
      e[j] = 1;
      const col = toGlobal(p.c, p.s, matVec(k, toLocal(p.c, p.s, e)));
      for (let i = 0; i < 6; i++) Ke[i][j] = col[i];
    }
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) K[p.dofs[i]][p.dofs[j]] += Ke[i][j];
  }
  const restrained = model.nodes.flatMap((nd) => frameSupportDofs(nd.support));
  // Rotations with no stiffness (every member released there, or no members) are not freedoms.
  const scale = Math.max(1, ...K.map((row, i) => Math.abs(row[i])));
  const idle = new Array(nDof).fill(false);
  for (let i = 0; i < n; i++) {
    const q = 3 * i + 2;
    if (!restrained[q] && Math.abs(K[q][q]) <= ZERO_STIFF * scale) idle[q] = true;
  }
  const free = [];
  for (let i = 0; i < nDof; i++) if (!restrained[i] && !idle[i]) free.push(i);
  let factor = null;
  if (free.length) {
    factor = luFactor(free.map((i) => free.map((j) => K[i][j])));
    if (!factor.ok) {
      const dof = free[factor.dof];
      const node = Math.floor(dof / 3);
      const what = ["sideways in x", "in y", "by rotating"][dof % 3];
      return { ok: false, reason: `Mechanism: joint ${node + 1} can move freely ${what}. Add a member, a support or remove a hinge.`, unstableNode: node };
    }
  }
  return { ok: true, props, K, free, factor, nDof, restrained };
}

const matVec = (A, x) => A.map((row) => row.reduce((s, v, j) => s + v * x[j], 0));

/* ---------- one load vector ---------- */

/**
 * Solve one load case. Returns joint displacements, member end forces and
 * local loads (enough to draw diagrams), axial forces and reactions.
 */
function solveCase(model, asm, jointF, mloads) {
  const { props, K, free, factor, nDof } = asm;
  // Equivalent joint loads: minus the (condensed) fixed-end forces, in global axes.
  const F = jointF.slice();
  const cond = props.map((p, i) => {
    const f0 = fixedEnd(mloads[i].px, mloads[i].qy, p.L);
    const c = condense(p.k, f0, p.released);
    const g = toGlobal(p.c, p.s, c.f0);
    for (let j = 0; j < 6; j++) F[p.dofs[j]] -= g[j];
    return { f0, recover: c.recover, f0c: c.f0 };
  });
  const d = new Array(nDof).fill(0);
  if (free.length) luSolve(factor, free.map((i) => F[i])).forEach((v, i) => (d[free[i]] = v));

  const members = props.map((p, i) => {
    const u = toLocal(p.c, p.s, p.dofs.map((q) => d[q]));
    const { recover, f0 } = cond[i];
    if (recover) {
      // Released end rotations follow from zero end moment.
      recover.r.forEach((ri, q) => {
        let v = -recover.y[q];
        for (let j = 0; j < 6; j++) if (!recover.r.includes(j)) v -= recover.X[q][j] * u[j];
        u[ri] = v;
      });
    }
    const f = matVec(p.k, u).map((v, j) => v + f0[j]);
    for (const ri of p.released) f[ri] = 0; // exactly zero, not round-off
    return { u, f, px: mloads[i].px, qy: mloads[i].qy };
  });
  // Reactions = K d − F_joint + fixed-end forces at restrained freedoms.
  const R = new Array(nDof).fill(0);
  props.forEach((p, i) => {
    const g = toGlobal(p.c, p.s, members[i].f);
    for (let j = 0; j < 6; j++) R[p.dofs[j]] += g[j];
  });
  const reactions = [];
  model.nodes.forEach((nd, i) => {
    const held = frameSupportDofs(nd.support);
    if (!held.some(Boolean)) return;
    const r = held.map((on, k) => (on ? R[3 * i + k] - jointF[3 * i + k] : 0));
    reactions.push({ node: i, rx: r[0], ry: r[1], mz: r[2] });
  });
  return finish(model, props, d, members, reactions);
}

/** Derived quantities shared by cases and combinations. */
function finish(model, props, d, members, reactions) {
  const displacements = model.nodes.map((_, i) => ({ dx: d[3 * i], dy: d[3 * i + 1], rz: d[3 * i + 2] }));
  const forces = members.map((m, i) => axialAt(m, props[i].L / 2));
  const memberDefl = members.map((m, i) => {
    let worst = 0;
    for (const p of deflectedPoints(m, props[i])) worst = Math.max(worst, Math.hypot(p.dx, p.dy));
    return worst;
  });
  const maxJoint = displacements.reduce((s, u) => Math.max(s, Math.hypot(u.dx, u.dy)), 0);
  return { d, forces, reactions, displacements, members, memberDefl, maxDisplacement: Math.max(maxJoint, ...memberDefl) };
}

/* ---------- along a member ---------- */

/** Axial force at distance x from end a (tension +), kN. */
export const axialAt = (m, x) => -m.f[0] - m.px * x;
/** Shear V(x) = dM/dx, kN. */
export const shearAt = (m, x) => m.f[1] + m.qy * x;
/** Bending moment, sagging positive, kN·m. */
export const momentAt = (m, x) => -m.f[2] + m.f[1] * x + (m.qy * x * x) / 2;

/**
 * Global displacement (m) of sample points along a member: Hermite cubic from
 * the end translations and rotations plus the exact particular solution for a
 * uniform transverse load, q x²(L − x)² / (24 EI). Axial displacement is
 * linear between the ends (the axial load term is negligible for drawing).
 */
export function deflectedPoints(m, p, n = SAMPLES) {
  const [u1, v1, t1, u2, v2, t2] = m.u;
  const { L, EI, c, s } = p;
  const out = [];
  for (let k = 0; k <= n; k++) {
    const x = (L * k) / n;
    const xi = x / L;
    const h1 = 1 - 3 * xi ** 2 + 2 * xi ** 3;
    const h2 = x * (1 - xi) ** 2;
    const h3 = 3 * xi ** 2 - 2 * xi ** 3;
    const h4 = x * (xi ** 2 - xi);
    const v = h1 * v1 + h2 * t1 + h3 * v2 + h4 * t2 + (m.qy * x * x * (L - x) ** 2) / (24 * EI);
    const u = u1 + (u2 - u1) * xi;
    out.push({ x, dx: c * u - s * v, dy: s * u + c * v });
  }
  return out;
}

/** N, V and M sampled along a member. */
export function diagram(m, L, n = SAMPLES) {
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const x = (L * k) / n;
    pts.push({ x, N: axialAt(m, x), V: shearAt(m, x), M: momentAt(m, x) });
  }
  // The parabola's peak falls between samples in general; add it.
  if (Math.abs(m.qy) > 1e-12) {
    const x = -m.f[1] / m.qy;
    if (x > 1e-9 && x < L - 1e-9) {
      pts.push({ x, N: axialAt(m, x), V: 0, M: momentAt(m, x) });
      pts.sort((a, b) => a.x - b.x);
    }
  }
  return pts;
}

/** Largest |M| along a member and where it is. */
export function peakMoment(m, L) {
  const cands = [0, L];
  if (Math.abs(m.qy) > 1e-12) {
    const x = -m.f[1] / m.qy;
    if (x > 0 && x < L) cands.push(x);
  }
  return cands.reduce((best, x) => {
    const M = momentAt(m, x);
    return Math.abs(M) > Math.abs(best.M) ? { x, M } : best;
  }, { x: 0, M: 0 });
}

/** Demand on a member for the S16 checks under one result. */
export function memberDemand(m, L) {
  const Na = axialAt(m, 0);
  const Nb = axialAt(m, L);
  const N = Math.min(Na, Nb) < -1e-9 ? Math.min(Na, Nb) : Math.max(Na, Nb);
  const M = peakMoment(m, L).M;
  const V = Math.max(Math.abs(shearAt(m, 0)), Math.abs(shearAt(m, L)));
  const Ma = momentAt(m, 0);
  const Mb = momentAt(m, L);
  const big = Math.max(Math.abs(Ma), Math.abs(Mb));
  // κ: ratio of the smaller to the larger end moment, positive in double curvature.
  const kappa = big < 1e-9 ? 0 : (Math.min(Math.abs(Ma), Math.abs(Mb)) / big) * (Ma * Mb < 0 ? 1 : -1);
  return { N, M, V, kappa, transverse: Math.abs(m.qy) > 1e-9 };
}

/* ---------- full analysis ---------- */

function combineFrame(model, props, caseResults, factors) {
  const nDof = 3 * model.nodes.length;
  const d = new Array(nDof).fill(0);
  const first = caseResults[Object.keys(caseResults)[0]];
  const members = props.map(() => ({ u: new Array(6).fill(0), f: new Array(6).fill(0), px: 0, qy: 0 }));
  const reactions = first.reactions.map((r) => ({ node: r.node, rx: 0, ry: 0, mz: 0 }));
  for (const [id, fac] of Object.entries(factors)) {
    const cr = caseResults[id];
    if (!cr || !fac) continue;
    cr.d.forEach((v, i) => (d[i] += fac * v));
    cr.members.forEach((m, i) => {
      const t = members[i];
      for (let j = 0; j < 6; j++) {
        t.u[j] += fac * m.u[j];
        t.f[j] += fac * m.f[j];
      }
      t.px += fac * m.px;
      t.qy += fac * m.qy;
    });
    cr.reactions.forEach((r, i) => {
      reactions[i].rx += fac * r.rx;
      reactions[i].ry += fac * r.ry;
      reactions[i].mz += fac * r.mz;
    });
  }
  return finish(model, props, d, members, reactions);
}

/**
 * Validate a frame model. Returns a reason string or null.
 * Geometry and sections are checked by the truss validator first (see solver.js).
 */
function validateFrame(model) {
  for (const [i, n] of model.nodes.entries()) {
    if (n.support !== undefined && !SUPPORT_TYPES_FRAME.includes(n.support)) {
      return `Joint ${i + 1} has unknown support "${n.support}" (use ${SUPPORT_TYPES_FRAME.join(", ")}).`;
    }
  }
  for (const [i, m] of model.members.entries()) {
    for (const [id, w] of Object.entries(m.loads ?? {})) {
      if (!Array.isArray(w) || !w.every(Number.isFinite)) return `Member ${i + 1} has a non-numeric distributed load in case ${id}.`;
    }
  }
  return null;
}

/**
 * Full frame analysis with the same result shape as analyse() in solver.js,
 * plus per-member end forces (members[i].f, local) for diagrams and beam-column
 * checks (CSA S16-19 13.8, 13.9, 13.4) in the envelope.
 * @param {object} model normalised frame model
 * @param {(model:object) => string|null} baseValidate truss-level validator
 */
export function analyseFrame(model, baseValidate) {
  const det = frameDeterminacy(model);
  const reason = baseValidate(model) ?? validateFrame(model);
  if (reason) return { ok: false, reason, determinacy: det };
  const asm = assembleFrame(model);
  if (!asm.ok) return { ...asm, determinacy: det };
  const { props } = asm;

  const cases = {};
  const twoD = { ...model, dim: 2 };
  for (const c of model.cases) {
    // Joint loads only; self-weight is applied along the members instead of lumped.
    const jf = caseLoadVector(twoD, { ...c, selfWeight: false }, []);
    const jointF = [];
    for (let i = 0; i < model.nodes.length; i++) jointF.push(jf[2 * i], jf[2 * i + 1], 0);
    const mloads = caseMemberLoads(model, props, c);
    cases[c.id] = { ...solveCase(model, asm, jointF, mloads), id: c.id, label: c.name, memberLoads: mloads };
  }
  const combos = generateCombos(model.cases).map((cb) => ({ ...cb, ...combineFrame(model, props, cases, cb.factors) }));

  const uls = combos.filter((c) => c.type === "ULS");
  const sls = combos.filter((c) => c.type === "SLS");
  const members = props.map((p, i) => {
    const env = {
      index: i, length: p.L, section: p.sec, frame: true,
      maxT: 0, maxTCombo: null, maxC: 0, maxCCombo: null, maxM: 0, maxMCombo: null, maxV: 0,
      util: 0, utilCombo: null, check: null, demands: [],
    };
    for (const cb of uls) {
      const dmd = memberDemand(cb.members[i], p.L);
      env.demands.push(dmd);
      const Na = axialAt(cb.members[i], 0);
      const Nb = axialAt(cb.members[i], p.L);
      const hi = Math.max(Na, Nb), lo = Math.min(Na, Nb);
      if (hi > env.maxT) [env.maxT, env.maxTCombo] = [hi, cb.id];
      if (lo < env.maxC) [env.maxC, env.maxCCombo] = [lo, cb.id];
      if (Math.abs(dmd.M) > Math.abs(env.maxM)) [env.maxM, env.maxMCombo] = [dmd.M, cb.id];
      env.maxV = Math.max(env.maxV, dmd.V);
      const chk = checkBeamColumn(p.sec, p.L, dmd);
      if (!env.check || chk.util > env.util) [env.util, env.utilCombo, env.check, env.demand] = [chk.util, cb.id, chk, dmd];
    }
    if (!uls.length) {
      env.check = checkMember(p.sec, p.L, 0);
      env.demand = { N: 0, M: 0, V: 0, kappa: 0, transverse: false };
    }
    const sl = env.check;
    env.slenderOk = env.maxC < -1e-9 ? sl.slender <= 200 : sl.slender <= 300;
    env.ok = env.util <= 1 + 1e-9 && env.slenderOk;
    return env;
  });

  let defl = { value: 0, combo: null, node: null };
  for (const cb of sls) {
    cb.displacements.forEach((u, n) => {
      const v = Math.hypot(u.dx, u.dy);
      if (v > defl.value) defl = { value: v, combo: cb.id, node: n };
    });
    cb.memberDefl.forEach((v, m) => {
      if (v > defl.value) defl = { value: v, combo: cb.id, node: null, member: m };
    });
  }
  const governing = members.reduce((g, m) => (!g || m.util > g.util ? m : g), null);
  const mass = props.reduce((s, p) => s + p.mass * p.L, 0);
  return {
    ok: true,
    frame: true,
    determinacy: det,
    cases,
    combos,
    props,
    envelope: { members, governing, deflection: defl, allOk: members.every((m) => m.ok) },
    mass,
  };
}
