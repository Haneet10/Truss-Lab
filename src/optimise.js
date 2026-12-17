import { analyse, dimOf, dispLength } from "./solver.js";
import { SECTIONS, SLENDERNESS_LIMIT, checkMember, checkBeamColumn, isNonSlender } from "./sections.js";

/**
 * Member sizing: pick the lightest library section for each member group that
 * passes every ultimate combination, then stiffen until the live/snow
 * deflection limit is met.
 *
 * Groups. Members in a named group (model.groups, usually top chord, bottom
 * chord, verticals and diagonals from detectRoles in roles.js) are sized
 * together and take the group's shape family; a locked group keeps its
 * sections. Any other members that share a library section form a group of
 * their own and keep their shape family, so square HSS stays square HSS.
 * Members with a generic material and area are left alone.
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

/**
 * Sizing groups: one per named group with members, then one per library
 * section among the ungrouped members. `key` is the starting section (the
 * heaviest in the group, or the lightest of the family when the family was
 * changed to one the group does not use yet).
 * @returns {{id:string, name:string, key:string, shape:string, members:number[], locked:boolean}[]}
 */
export function sizingGroups(model) {
  const out = [];
  const named = new Map((model.groups ?? []).map((g) => [g.id, g]));
  const byGroup = new Map();
  const bySection = new Map();
  model.members.forEach((m, i) => {
    if (!m.section || !SECTIONS[m.section]) return;
    if (m.group !== undefined && named.has(m.group)) {
      if (!byGroup.has(m.group)) byGroup.set(m.group, []);
      byGroup.get(m.group).push(i);
    } else {
      if (!bySection.has(m.section)) bySection.set(m.section, []);
      bySection.get(m.section).push(i);
    }
  });
  for (const g of model.groups ?? []) {
    const members = byGroup.get(g.id);
    if (!members) continue;
    const heaviest = members.map((i) => SECTIONS[model.members[i].section]).reduce((h, s) => (s.mass > h.mass ? s : h));
    const shape = g.family && candidates(g.family).length ? g.family : heaviest.shape;
    const key = heaviest.shape === shape ? heaviest.key : candidates(shape)[0].key;
    out.push({ id: g.id, name: g.name, key, shape, members, locked: !!g.locked });
  }
  for (const [key, members] of bySection) {
    out.push({ id: key, name: SECTIONS[key].short ?? key, key, shape: SECTIONS[key].shape, members, locked: false });
  }
  return out;
}

/**
 * Span for the deflection limit, m: the horizontal extent of a plane truss;
 * for a space truss the shorter plan dimension (x or z) when both are
 * non-zero, since a two-way grid deflects across its short span.
 */
export function spanOf(model) {
  if (!model.nodes.length) return 0;
  const ext = (k) => {
    const v = model.nodes.map((n) => n[k] ?? 0);
    return Math.max(...v) - Math.min(...v);
  };
  if (dimOf(model) !== 3) return ext("x");
  const [ex, ez] = [ext("x"), ext("z")];
  return ex > 1e-9 && ez > 1e-9 ? Math.min(ex, ez) : Math.max(ex, ez);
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
      const v = dispLength(u);
      if (v > worst.value) worst = { value: v, caseId: c.id, node: n };
    });
    // Frames also deflect between joints (a beam's mid-span).
    a.cases[c.id].memberDefl?.forEach((v, m) => {
      if (v > worst.value) worst = { value: v, caseId: c.id, node: null, member: m };
    });
  }
  return { ...worst, span, limit, ratio, ok: span <= 0 || worst.value <= limit + 1e-12 };
}

/** Does section s carry these envelope forces on these members? */
function groupPasses(s, members, env) {
  for (const i of members) {
    const e = env[i];
    const L = e.length;
    // Frames: every ultimate combination's N, M and V together (S16 13.8, 13.9).
    // The force split changes with the sections, which the outer iteration handles.
    if (e.demands) {
      if (e.demands.some((d) => checkBeamColumn(s, L, d).util > 1 + 1e-9)) return false;
    } else if (e.maxT > 1e-9 && checkMember(s, L, e.maxT).util > 1 + 1e-9) return false;
    else if (e.maxC < -1e-9 && checkMember(s, L, e.maxC).util > 1 + 1e-9) return false;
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
  const all = sizingGroups(model);
  const groups = all.filter((g) => !g.locked);
  const locked = all.filter((g) => g.locked);
  const a0 = analyse(model);
  if (!a0.ok) return { ok: false, reason: a0.reason, history: [], converged: false, notes: [] };
  const before = summary(model, a0, ratio);
  if (!all.length) return { ok: false, reason: "No members use library sections, so there is nothing to size.", before, history: [], converged: false, notes: [] };
  if (!groups.length) return { ok: false, reason: "Every group is locked. Unlock a group to size it.", before, history: [], converged: false, notes: [] };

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
          // A truss stiffens with area, which grows with mass; a frame bends, so
          // skip heavier sections that are not also stiffer in bending.
          const cur = SECTIONS[keys[k]];
          const up = model.frame ? lists[k].slice(i + 1).find((s) => s.I > cur.I * (1 + 1e-9)) : lists[k][i + 1];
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
    if (!after.strengthOk) {
      const lockedFail = locked.some((g) => g.members.some((i) => !a.envelope.members[i].ok));
      notes.push(lockedFail
        ? "A locked group fails its checks. Unlock it or pick a heavier section for it."
        : "Some members fail with the heaviest section in their shape family. Add depth or members, or change the section family.");
    }
    return {
      ok: true,
      model: current,
      before,
      after,
      groups: [
        ...groups.map((g, k) => ({ id: g.id, name: g.name, members: g.members, from: g.key, to: keys[k], locked: false })),
        ...locked.map((g) => ({ id: g.id, name: g.name, members: g.members, from: g.key, to: g.key, locked: true })),
      ],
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

/**
 * Per-group summary of a design for the JSON export: the section(s) each
 * group uses, its steel mass and its worst utilisation.
 */
export function groupSummary(model, a) {
  return sizingGroups(model).map((g) => {
    const secs = [...new Set(g.members.map((i) => model.members[i].section))];
    const env = a?.ok ? g.members.map((i) => a.envelope.members[i]) : [];
    return {
      group: g.id,
      name: g.name,
      family: g.shape,
      locked: g.locked,
      sections: secs.map((k) => SECTIONS[k].label),
      members: g.members.map((i) => i + 1),
      massKg: env.reduce((s, e) => s + e.section.mass * e.length, 0),
      maxUtilisation: Math.max(0, ...env.map((e) => e.util)),
      ok: env.every((e) => e.ok),
    };
  });
}
