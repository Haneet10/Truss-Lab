import { dimOf } from "./solver.js";
import { SECTIONS } from "./sections.js";

/**
 * Member roles and sizing groups.
 *
 * A fabricator wants a handful of sizes: one for the top chord, one for the
 * bottom chord, one for the web. detectRoles() reads those roles off the
 * geometry so the optimiser can size by role instead of by whatever sections
 * the drawing happened to start with.
 *
 * Plane trusses. At the midpoint of every non-vertical member, look at all the
 * non-vertical members that pass over that x. The highest one there is top
 * chord, the lowest is bottom chord, anything between is a diagonal. Sloping
 * top chords (Fink, Howe end posts) come out as top chord, which is how they
 * are detailed. A member alone over its x is a chord on whichever side of the
 * truss's mid-height it sits.
 *
 * Space trusses. Members within 15° of vertical are verticals (tapered tower
 * legs lean about 8°), members within 5° of horizontal are chords, split into top and bottom by
 * their level against the structure's mid-height, and the rest are diagonals.
 */

export const ROLES = {
  top: { name: "Top chord", short: "TC" },
  bottom: { name: "Bottom chord", short: "BC" },
  vertical: { name: "Verticals", short: "V" },
  diagonal: { name: "Diagonals", short: "D" },
};
export const ROLE_ORDER = ["top", "bottom", "vertical", "diagonal"];
/** The same roles as a frame fabricator names them. */
export const FRAME_ROLES = {
  top: { name: "Beams and rafters", short: "B" },
  bottom: { name: "Lower beams", short: "LB" },
  vertical: { name: "Columns", short: "C" },
  diagonal: { name: "Braces", short: "BR" },
};

const SIN5 = Math.sin((5 * Math.PI) / 180);
const COS15 = Math.cos((15 * Math.PI) / 180);
const TOL = 1e-6;

/** Role of every member: "top" | "bottom" | "vertical" | "diagonal". */
export function detectRoles(model) {
  const { nodes, members } = model;
  if (!members.length) return [];
  const ys = nodes.map((n) => n.y);
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  if (dimOf(model) === 3) {
    return members.map((m) => {
      const a = nodes[m.a], b = nodes[m.b];
      const d = [b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0)];
      const L = Math.hypot(...d);
      const sinUp = Math.abs(d[1]) / L;
      if (sinUp >= COS15) return "vertical";
      if (sinUp <= SIN5) return (a.y + b.y) / 2 > midY + TOL ? "top" : "bottom";
      return "diagonal";
    });
  }
  const seg = members.map((m) => {
    const a = nodes[m.a], b = nodes[m.b];
    const [p, q] = a.x <= b.x ? [a, b] : [b, a];
    return { x0: p.x, y0: p.y, x1: q.x, y1: q.y, vertical: Math.abs(q.x - p.x) <= SIN5 * Math.hypot(q.x - p.x, q.y - p.y) };
  });
  const yAt = (s, x) => s.y0 + ((s.y1 - s.y0) * (x - s.x0)) / (s.x1 - s.x0);
  return seg.map((s) => {
    if (s.vertical) return "vertical";
    const x = (s.x0 + s.x1) / 2;
    const mine = yAt(s, x);
    let above = false, below = false;
    for (const o of seg) {
      if (o === s || o.vertical || x < o.x0 - TOL || x > o.x1 + TOL) continue;
      const y = yAt(o, x);
      if (y > mine + TOL) above = true;
      else if (y < mine - TOL) below = true;
    }
    if (above && below) return "diagonal";
    if (above) return "bottom";
    if (below) return "top";
    return mine > midY + TOL ? "top" : "bottom";
  });
}

/**
 * Groups by role, ready to store on the model. Each group starts with the
 * heaviest library section any of its members uses (a safe starting point)
 * and that section's shape family. Members without a library section stay
 * out of every group.
 * @returns {{groups: object[], members: object[]}} new groups and members with `group` set
 */
export function groupByRole(model) {
  const roles = detectRoles(model);
  const groups = [];
  const members = model.members.map((m, i) => {
    const { group: _old, ...rest } = m;
    if (!m.section || !SECTIONS[m.section]) return rest;
    const role = roles[i];
    let g = groups.find((x) => x.role === role);
    if (!g) {
      const names = model.frame ? FRAME_ROLES : ROLES;
      g = { id: names[role].short, name: names[role].name, role, family: SECTIONS[m.section].shape, locked: false };
      groups.push(g);
    }
    return { ...rest, group: g.id };
  });
  // Family: the shape of the heaviest section in the group.
  for (const g of groups) {
    const secs = members.filter((m) => m.group === g.id).map((m) => SECTIONS[m.section]);
    g.family = secs.reduce((h, s) => (s.mass > h.mass ? s : h)).shape;
  }
  groups.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
  return { groups, members };
}

/** Remove role groups: members go back to being grouped by shared section. */
export function ungroup(model) {
  return { groups: [], members: model.members.map(({ group: _g, ...m }) => m) };
}
