import { MATERIALS, SUPPORT_TYPES } from "./solver.js";
import { SECTIONS } from "./sections.js";
import { KINDS, normaliseModel } from "./loads.js";

/*
 * Share links: the model lives in the URL hash as compact base64url JSON.
 *
 * Version 2 (load cases):
 *   { v: 2,
 *     n: [[x, y, supportIndex]],
 *     m: [[a, b, sectionKey | 0, material, area]],
 *     c: [[id, kind, name, selfWeight]],
 *     l: { caseId: [[joint, fx, fy]] },
 *     t: drawing title (optional) }
 * Version 1 (no "v"): n: [[x, y, supportIndex, fx, fy]], m: [[a, b, material, area]].
 */

const b64 = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));

export function encodeModel(model) {
  const l = {};
  for (const c of model.cases) {
    const rows = [];
    model.nodes.forEach((n, i) => {
      const v = n.loads?.[c.id];
      if (v && (v[0] || v[1])) rows.push([i, v[0], v[1]]);
    });
    if (rows.length) l[c.id] = rows;
  }
  const compact = {
    v: 2,
    n: model.nodes.map((n) => [n.x, n.y, SUPPORT_TYPES.indexOf(n.support)]),
    m: model.members.map((m) => (m.section ? [m.a, m.b, m.section] : [m.a, m.b, 0, m.material, m.area])),
    c: model.cases.map((c) => [c.id, c.kind, c.name, c.selfWeight ? 1 : 0]),
    l,
  };
  if (model.title) compact.t = model.title;
  return b64(JSON.stringify(compact));
}

/** True for a version-1 link, which had a single set of loads. */
export function isLegacyLink(str) {
  try {
    return JSON.parse(unb64(str)).v !== 2;
  } catch {
    return false;
  }
}

const finite = (v) => (Number.isFinite(v) ? v : 0);

/**
 * Read a model back from a link. Members that point at a joint that is not
 * there (negative, fractional or past the end) or at both ends of the same
 * joint are dropped, because drawing them would throw before the solver
 * could report anything. Unknown sections, materials, supports and case kinds
 * fall back to safe defaults. Throws on text that is not a model at all.
 */
export function decodeModel(str) {
  const json = JSON.parse(unb64(str));
  const count = json.n.length;
  const isJoint = (i) => Number.isInteger(i) && i >= 0 && i < count;
  // Look up by own keys only: a link carrying "constructor" or "length" must
  // not pick up Object.prototype or Array.prototype members.
  const support = (s) => (Number.isInteger(s) && SUPPORT_TYPES[s]) || "none";
  const material = (m) => (Object.hasOwn(MATERIALS, m) ? m : "steel");
  // A joint without a real position would turn every result into NaN, so a
  // link carrying one is rejected outright and the app falls back to a preset.
  const position = ([x, y], i) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Joint ${i + 1} in the link has no valid position`);
    return { x, y };
  };

  if (json.v !== 2) {
    return normaliseModel({
      nodes: json.n.map((row, i) => ({ ...position(row, i), support: support(row[2]), fx: finite(row[3]), fy: finite(row[4]) })),
      members: json.m
        .filter(([a, b]) => isJoint(a) && isJoint(b) && a !== b)
        .map(([a, b, mat, area]) => ({ a, b, material: material(mat), area })),
    });
  }

  const cases = [];
  for (const [id, kind, name, sw] of json.c ?? []) {
    if (typeof id !== "string" || !/^[A-Z][A-Z0-9]{0,3}$/.test(id) || !Object.hasOwn(KINDS, kind)) continue;
    if (cases.some((c) => c.id === id)) continue;
    const c = { id, kind, name: typeof name === "string" ? name.slice(0, 60) : KINDS[kind].name };
    if (kind === "D") c.selfWeight = sw === 1;
    cases.push(c);
  }
  const nodes = json.n.map((row, i) => ({ ...position(row, i), support: support(row[2]), loads: {} }));
  for (const c of cases) {
    const rows = json.l?.[c.id];
    if (!Array.isArray(rows)) continue;
    for (const [i, fx, fy] of rows) if (isJoint(i)) nodes[i].loads[c.id] = [finite(fx), finite(fy)];
  }
  const members = json.m
    .filter(([a, b]) => isJoint(a) && isJoint(b) && a !== b)
    .map(([a, b, section, mat, area]) =>
      typeof section === "string" && Object.hasOwn(SECTIONS, section)
        ? { a, b, section }
        : { a, b, material: material(mat), area: Number.isFinite(area) && area > 0 ? area : 4000 }
    );
  return normaliseModel({ nodes, members, cases, title: typeof json.t === "string" ? json.t : undefined });
}
