import { analyse } from "./solver.js";
import { SECTIONS, SLENDERNESS_LIMIT, checkMember, isNonSlender } from "./sections.js";

/**
 * Member sizing: pick the lightest library section for each member group that
 * passes every ultimate combination, then stiffen until the live/snow
 * deflection limit is met.
 *
 * Groups. Members that share a library section are sized together, the way a
 * fabricator would want (one top-chord size, one web size). A group keeps its
 * shape family, so square HSS chords stay square HSS. Members with a generic
 * material and area are left alone.
 *
 * Method.
 *  1. Strength, free. Analyse, then give each group the lightest section whose
 *     tension, compression (S16 13.2, 13.3.1) and slenderness (10.4.2) checks
 *     pass for every member's envelope forces. Repeat, because self-weight and,
 *     in an indeterminate truss, the force split change with the sections.
 *     Stops at a fixed point; a repeated state means the sizes are cycling.
 *  2. Strength, upward only. Groups that still fail move to the lightest
 *     heavier section that passes. Sizes only grow, so this always ends.
 *  3. Deflection. While the largest joint deflection under any specified live
 *     or snow case exceeds span / 360, step up the group that buys the most
 *     stiffness per added kilogram, then re-check strength.
 */

export const DEFLECTION_RATIO = 360;
const VARIABLE_KINDS = new Set(["L", "S"]);
const MAX_FREE = 10;
const MAX_UP = 40;
const MAX_STIFFEN = 80;

/** Library sections of one shape, lightest first, that pass the Class 3 width-thickness check. */
export function candidates(shape) {
  return Object.values(SECTIONS)
    .filter((s) => s.shape === shape && isNonSlender(s))
    .sort((a, b) => a.mass - b.mass || a.A - b.A);
}

/** Members that share a library section form a group. */
export function sizingGroups(model) {
  const map = new Map();
  model.members.forEach((m, i) => {
    if (!m.section || !SECTIONS[m.section]) return;
    if (!map.has(m.section)) map.set(m.section, { key: m.section, shape: SECTIONS[m.section].shape, members: [] });
    map.get(m.section).members.push(i);
  });
  return [...map.values()];
}

/** Horizontal extent of the joints, m. */
export function spanOf(model) {
  const xs = model.nodes.map((n) => n.x);
  return xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
}

/**
 * Largest joint deflection under any specified live or snow case on its own
 * (the variable load, not dead + variable), against span / 360.
 */
export function liveDeflection(model, a, ratio = DEFLECTION_RATIO) {
  const span = spanOf(model);
  const limit = span / ratio;
  let worst = { value: 0, caseId: null, node: null };
  for (const c of model.cases) {
    if (!VARIABLE_KINDS.has(c.kind) || !a.cases[c.id]) continue;
    a.cases[c.id].displacements.forEach((u, n) => {
      const v = Math.hypot(u.dx, u.dy);
      if (v > worst.value) worst = { value: v, caseId: c.id, node: n };
    });
  }
  return { ...worst, span, limit, ratio, ok: span <= 0 || worst.value <= limit + 1e-12 };
}

/** Does section s carry these envelope forces on these members? */
function groupPasses(s, members, env) {
  for (const i of members) {
    const e = env[i];
    const L = e.length;
    if (e.maxT > 1e-9 && checkMember(s, L, e.maxT).util > 1 + 1e-9) return false;
    if (e.maxC < -1e-9 && checkMember(s, L, e.maxC).util > 1 + 1e-9) return false;
    const slender = (L * 1000) / s.r;
    if (slender > (e.maxC < -1e-9 ? SLENDERNESS_LIMIT.compression : SLENDERNESS_LIMIT.tension)) return false;
  }
  return true;
}

const withSections = (model, keys, groups) => {
  const members = model.members.map((m) => ({ ...m }));
  groups.forEach((g, k) => g.members.forEach((i) => (members[i].section = keys[k])));
  return { ...model, members };
};

/**
 * Size the members of a model.
 * @param {object} model normalised model
 * @param {{deflection?: boolean, ratio?: number}} [opts]
 * @returns {{ok:boolean, model?:object, reason?:string, before:object, after?:object, groups?:object[], history:object[], converged:boolean, notes:string[]}}
 */
export function sizeMembers(model, { deflection = true, ratio = DEFLECTION_RATIO } = {}) {
  const groups = sizingGroups(model);
  const a0 = analyse(model);
  if (!a0.ok) return { ok: false, reason: a0.reason, history: [], converged: false, notes: [] };
  const before = summary(model, a0, ratio);
  if (!groups.length) return { ok: false, reason: "No members use library sections, so there is nothing to size.", before, history: [], converged: false, notes: [] };

  const lists = groups.map((g) => candidates(g.shape));
  let keys = groups.map((g) => g.key);
  const history = [{ phase: "start", ...before }];
  const notes = [];
  let current = model;
  let a = a0;
  const step = (phase) => {
    current = withSections(model, keys, groups);
    a = analyse(current);
    if (!a.ok) throw new Error(a.reason);
    history.push({ phase, ...summary(current, a, ratio) });
  };

  try {
    // 1. Strength, free to move both ways.
    const seen = new Set([keys.join("|")]);
    let converged = false;
    for (let it = 0; it < MAX_FREE; it++) {
      const env = a.envelope.members;
      const next = groups.map((g, k) => lists[k].find((s) => groupPasses(s, g.members, env))?.key ?? lists[k].at(-1).key);
      if (next.every((key, k) => key === keys[k])) {
        converged = true;
        break;
      }
      keys = next;
      const sig = keys.join("|");
      step("strength");
      if (seen.has(sig)) break; // cycling: phase 2 settles it upward
      seen.add(sig);
    }

    // 2. Strength, upward only.
    const upward = () => {
      for (let it = 0; it < MAX_UP; it++) {
        const env = a.envelope.members;
        let changed = false;
        keys = groups.map((g, k) => {
          if (groupPasses(SECTIONS[keys[k]], g.members, env)) return keys[k];
          const from = lists[k].findIndex((s) => s.key === keys[k]);
          const pick = lists[k].slice(from + 1).find((s) => groupPasses(s, g.members, env)) ?? lists[k].at(-1);
          if (pick.key !== keys[k]) changed = true;
          return pick.key;
        });
        if (!changed) return;
        step("strength");
      }
    };
    upward();

    // 3. Deflection under specified live or snow.
    if (deflection) {
      let d = liveDeflection(current, a, ratio);
      for (let it = 0; it < MAX_STIFFEN && !d.ok; it++) {
        let best = null;
        groups.forEach((g, k) => {
          const i = lists[k].findIndex((s) => s.key === keys[k]);
          const up = lists[k][i + 1];
          if (!up) return;
          const trial = keys.slice();
          trial[k] = up.key;
          const ta = analyse(withSections(model, trial, groups));
          if (!ta.ok) return;
          const td = liveDeflection(current, ta, ratio);
          const dm = (up.mass - SECTIONS[keys[k]].mass) * g.members.reduce((sum, m) => sum + a.envelope.members[m].length, 0);
          const gain = (d.value - td.value) / Math.max(dm, 1e-6);
          if (gain > 0 && (!best || gain > best.gain)) best = { k, key: up.key, gain };
        });
        if (!best) {
          notes.push("Deflection limit not met: no heavier section in the groups' shape families reduces it further.");
          break;
        }
        keys[best.k] = best.key;
        step("deflection");
        upward();
        d = liveDeflection(current, a, ratio);
      }
    }

    const after = summary(current, a, ratio);
    if (!after.strengthOk) notes.push("Some members fail with the heaviest section in their shape family. Add depth or members, or change the section family.");
    return {
      ok: true,
      model: current,
      before,
      after,
      groups: groups.map((g, k) => ({ members: g.members, from: g.key, to: keys[k] })),
      history,
      converged,
      notes,
    };
  } catch (err) {
    return { ok: false, reason: err.message, before, history, converged: false, notes };
  }
}

function summary(model, a, ratio) {
  const d = liveDeflection(model, a, ratio);
  return {
    mass: a.mass,
    maxUtil: Math.max(0, ...a.envelope.members.map((m) => m.util)),
    strengthOk: a.envelope.members.every((m) => m.ok),
    deflection: d.value,
    deflectionLimit: d.limit,
    deflectionOk: d.ok,
  };
}
