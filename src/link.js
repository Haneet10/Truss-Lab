import { MATERIALS, SUPPORT_TYPES } from "./solver.js";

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
 * could report anything. Throws on text that is not a model at all.
 */
export function decodeModel(str) {
  const json = JSON.parse(atob(str.replace(/-/g, "+").replace(/_/g, "/")));
  const count = json.n.length;
  const isJoint = (i) => Number.isInteger(i) && i >= 0 && i < count;
  return {
    nodes: json.n.map(([x, y, s, fx, fy]) => ({ x, y, support: SUPPORT_TYPES[s] ?? "none", fx, fy })),
    members: json.m
      .filter(([a, b]) => isJoint(a) && isJoint(b) && a !== b)
      .map(([a, b, material, area]) => ({ a, b, material: MATERIALS[material] ? material : "steel", area })),
  };
}
