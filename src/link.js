import { MATERIALS, supportTypes } from "./solver.js";
import { SUPPORT_TYPES_FRAME } from "./frame.js";
import { SECTIONS } from "./sections.js";
import { KINDS, normaliseModel } from "./loads.js";
import { ROLES } from "./roles.js";

const SHAPES = new Set(["square", "round", "bar"]);
const ROLE_KEYS = new Set(Object.keys(ROLES));

/*
 * Share links: the model lives in the URL hash as compact base64url JSON.
 *
 * Version 2 (load cases):
 *   { v: 2,
 *     n: [[x, y, supportIndex]],
 *     m: [[a, b, sectionKey | 0, material, area]],
 *     c: [[id, kind, name, selfWeight]],
 *     l: { caseId: [[joint, fx, fy]] },
 *     t: drawing title (optional),
 *     d: 3 for a space truss (optional; joints then [x, y, supportIndex, z]
 *        with the index into SUPPORT_TYPES_3D, load rows [joint, fx, fy, fz]),
 *     g: sizing groups [[id, name, role, family, locked]] (optional; member
 *        rows then carry the group index as a sixth entry),
 *     f: 1 for a plane frame (optional; support indices then point into
 *        SUPPORT_TYPES_FRAME, which only adds "fixed" at the end),
 *     r: frame end releases [[member, ra, rb]] (optional),
 *     w: frame member loads { caseId: [[member, wx, wy]] } in kN/m (optional) }
 * Older readers ignore d and g, so a plane truss link without groups is
 * byte-for-byte what it was.
 * Version 1 (no "v"): n: [[x, y, supportIndex, fx, fy]], m: [[a, b, material, area]].
 */

const b64 = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));

export function encodeModel(model) {
  const space = model.dim === 3;
  const frame = !space && !!model.frame;
  const types = frame ? SUPPORT_TYPES_FRAME : supportTypes(space ? 3 : 2);
  const l = {};
  for (const c of model.cases) {
    const rows = [];
    model.nodes.forEach((n, i) => {
      const v = n.loads?.[c.id];
      if (v && v.some(Boolean)) rows.push(space ? [i, v[0], v[1], v[2] ?? 0] : [i, v[0], v[1]]);
    });
    if (rows.length) l[c.id] = rows;
  }
  const groups = model.groups ?? [];
  const gIndex = (m) => groups.findIndex((g) => g.id === m.group);
  const compact = {
    v: 2,
    n: model.nodes.map((n) => (space ? [n.x, n.y, types.indexOf(n.support), n.z ?? 0] : [n.x, n.y, types.indexOf(n.support)])),
    m: model.members.map((m) => {
      const row = m.section ? [m.a, m.b, m.section] : [m.a, m.b, 0, m.material, m.area];
      if (groups.length && gIndex(m) >= 0) {
        while (row.length < 5) row.push(0);
        row.push(gIndex(m));
      }
      return row;
    }),
    c: model.cases.map((c) => [c.id, c.kind, c.name, c.selfWeight ? 1 : 0]),
    l,
  };
  if (model.title) compact.t = model.title;
  if (space) compact.d = 3;
  if (groups.length) compact.g = groups.map((g) => [g.id, g.name, g.role ?? "", g.family, g.locked ? 1 : 0]);
  if (frame) {
    compact.f = 1;
    const r = [];
    const w = {};
    model.members.forEach((m, i) => {
      if (m.ra || m.rb) r.push([i, m.ra ? 1 : 0, m.rb ? 1 : 0]);
      for (const [id, v] of Object.entries(m.loads ?? {})) (w[id] ??= []).push([i, v[0], v[1]]);
    });
    if (r.length) compact.r = r;
    if (Object.keys(w).length) compact.w = w;
  }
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
  const space = json.v === 2 && json.d === 3;
  const frame = json.v === 2 && !space && json.f === 1;
  const types = frame ? SUPPORT_TYPES_FRAME : supportTypes(space ? 3 : 2);
  const support = (s) => (Number.isInteger(s) && types[s]) || "none";
  const material = (m) => (Object.hasOwn(MATERIALS, m) ? m : "steel");
  // A zero, missing or negative area would leave the stiffness matrix singular
  // or flip a member's stiffness, so it falls back to the default.
  const area = (a) => (Number.isFinite(a) && a > 0 ? a : 4000);
  // A joint without a real position would turn every result into NaN, so a
  // link carrying one is rejected outright and the app falls back to a preset.
  const position = ([x, y, , z], i) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || (space && !Number.isFinite(z))) throw new Error(`Joint ${i + 1} in the link has no valid position`);
    return space ? { x, y, z } : { x, y };
  };

  if (json.v !== 2) {
    return normaliseModel({
      nodes: json.n.map((row, i) => ({ ...position(row, i), support: support(row[2]), fx: finite(row[3]), fy: finite(row[4]) })),
      members: json.m
        .filter(([a, b]) => isJoint(a) && isJoint(b) && a !== b)
        .map(([a, b, mat, ar]) => ({ a, b, material: material(mat), area: area(ar) })),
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
    for (const [i, fx, fy, fz] of rows) if (isJoint(i)) nodes[i].loads[c.id] = space ? [finite(fx), finite(fy), finite(fz)] : [finite(fx), finite(fy)];
  }
  const groups = [];
  for (const row of Array.isArray(json.g) ? json.g : []) {
    const [id, name, role, family, locked] = Array.isArray(row) ? row : [];
    if (typeof id !== "string" || !/^[A-Za-z0-9]{1,4}$/.test(id) || groups.some((g) => g.id === id)) continue;
    const g = { id, name: typeof name === "string" ? name.slice(0, 40) : id, family: SHAPES.has(family) ? family : "square", locked: locked === 1 };
    if (ROLE_KEYS.has(role)) g.role = role;
    groups.push(g);
  }
  const members = json.m
    .filter(([a, b]) => isJoint(a) && isJoint(b) && a !== b)
    .map(([a, b, section, mat, ar, gi]) => {
      const m = typeof section === "string" && Object.hasOwn(SECTIONS, section)
        ? { a, b, section }
        : { a, b, material: material(mat), area: area(ar) };
      if (m.section && Number.isInteger(gi) && groups[gi]) m.group = groups[gi].id;
      return m;
    });
  if (frame) {
    const isMember = (i) => Number.isInteger(i) && i >= 0 && i < members.length;
    for (const row of Array.isArray(json.r) ? json.r : []) {
      if (!Array.isArray(row) || !isMember(row[0])) continue;
      if (row[1] === 1) members[row[0]].ra = true;
      if (row[2] === 1) members[row[0]].rb = true;
    }
    for (const c of cases) {
      const rows = json.w?.[c.id];
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (!Array.isArray(row) || !isMember(row[0])) continue;
        (members[row[0]].loads ??= {})[c.id] = [finite(row[1]), finite(row[2])];
      }
    }
  }
  return normaliseModel({ dim: space ? 3 : undefined, frame: frame || undefined, nodes, members, cases, groups, title: typeof json.t === "string" ? json.t : undefined });
}
