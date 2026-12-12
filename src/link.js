import { MATERIALS, SUPPORT_TYPES } from "./solver.js";

/** Cross-section area (mm^2) the editor gives a new member. */
const DEFAULT_AREA = 4000;

/* Share links: the model lives in the URL hash as compact base64url JSON. */

export function encodeModel(model) {
  const compact = {
    n: model.nodes.map((n) => [n.x, n.y, SUPPORT_TYPES.indexOf(n.support), n.fx, n.fy]),
    m: model.members.map((m) => [m.a, m.b, m.material, m.area]),
  };
  return btoa(JSON.stringify(compact)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Read a model back from a link. Members that point at a joint that is not
 * there (negative, fractional or past the end) or at both ends of the same
 * joint are dropped, because drawing them would throw before the solver
 * could report anything. Loads that are missing or not numbers read as 0 and
 * an area that is missing or not positive gets the editor's default, so a
 * trimmed or hand-edited link still opens as a solvable model. Throws on text
 * that is not a model at all.
 */
export function decodeModel(str) {
  const json = JSON.parse(atob(str.replace(/-/g, "+").replace(/_/g, "/")));
  const count = json.n.length;
  const isJoint = (i) => Number.isInteger(i) && i >= 0 && i < count;
  // Look up by own keys only: a link carrying "constructor" or "length" must
  // not pick up Object.prototype or Array.prototype members.
  const support = (s) => (Number.isInteger(s) && SUPPORT_TYPES[s]) || "none";
  const load = (f) => (Number.isFinite(f) ? f : 0);
  const areaOrDefault = (a) => (Number.isFinite(a) && a > 0 ? a : DEFAULT_AREA);
  return {
    nodes: json.n.map(([x, y, s, fx, fy]) => ({ x, y, support: support(s), fx: load(fx), fy: load(fy) })),
    members: json.m
      .filter(([a, b]) => isJoint(a) && isJoint(b) && a !== b)
      .map(([a, b, material, area]) => ({ a, b, material: Object.hasOwn(MATERIALS, material) ? material : "steel", area: areaOrDefault(area) })),
  };
}
