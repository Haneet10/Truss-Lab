/**
 * Load cases and NBCC 2020 load combinations.
 *
 * A model carries named load cases, each of one kind:
 *   D  dead (permanent; all dead cases always act together)
 *   L  live (use and occupancy)
 *   S  snow and rain
 *   W  wind (several W cases are alternatives, e.g. two directions)
 *
 * Joint loads live on the joint, keyed by case id: node.loads = { D: [fx, fy], L: [fx, fy] }.
 * A dead case can also include member self-weight.
 *
 * Combinations follow NBCC 2020 Table 4.1.3.2.-A (identical in OBC 2024):
 *   1  1.4D
 *   2  (1.25D or 0.9D) + 1.5L, companion 1.0S or 0.4W
 *   3  (1.25D or 0.9D) + 1.5S, companion 1.0L or 0.4W
 *   4  (1.25D or 0.9D) + 1.4W, companion 0.5L or 0.5S
 * Earthquake (case 5) is outside the scope of a static truss tool.
 * Serviceability combinations use specified loads (factor 1.0), NBCC 4.1.3.4.
 */

export const KINDS = {
  D: { name: "Dead", color: "dead" },
  L: { name: "Live", color: "live" },
  S: { name: "Snow", color: "snow" },
  W: { name: "Wind", color: "wind" },
};

export const G = 9.80665; // m/s²

const PRINCIPAL = {
  L: { factor: 1.5, companions: [["S", 1.0], ["W", 0.4]], caseNo: 2 },
  S: { factor: 1.5, companions: [["L", 1.0], ["W", 0.4]], caseNo: 3 },
  W: { factor: 1.4, companions: [["L", 0.5], ["S", 0.5]], caseNo: 4 },
};

const fmtFactor = (f) => (Number.isInteger(f) ? f.toFixed(1) : String(f));

/** Human label for a set of factors, e.g. "1.25D + 1.5L + 0.4W1". */
export function comboLabel(factors, cases) {
  const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
  const terms = Object.entries(factors)
    .filter(([, f]) => f !== 0)
    .sort(([a], [b]) => order(byId[a]?.kind) - order(byId[b]?.kind) || a.localeCompare(b));
  // All dead cases share a factor; print them as one "D" term when they are the only dead case.
  return terms.map(([id, f]) => `${fmtFactor(f)}${id}`).join(" + ");
}
const order = (k) => "DLSW".indexOf(k);

/**
 * Generate the load combinations for a set of cases.
 * @param {{id:string, kind:string}[]} cases
 * @returns {{id:string, type:"ULS"|"SLS", label:string, factors:Record<string,number>, rule:string}[]}
 */
export function generateCombos(cases) {
  const dead = cases.filter((c) => c.kind === "D");
  const byKind = (k) => cases.filter((c) => c.kind === k);
  const out = [];
  const push = (type, factors, rule) => {
    const label = comboLabel(factors, cases);
    if (!label || out.some((o) => o.type === type && o.label === label)) return;
    out.push({ id: `${type === "ULS" ? "U" : "S"}${out.filter((o) => o.type === type).length + 1}`, type, label, factors, rule });
  };
  const withDead = (f, extra) => Object.fromEntries([...dead.map((d) => [d.id, f]), ...extra]);

  if (dead.length) push("ULS", withDead(1.4, []), "NBCC 4.1.3.2-A case 1");
  for (const [kind, p] of Object.entries(PRINCIPAL)) {
    for (const principal of byKind(kind)) {
      const companionSets = [[]];
      for (const [ck, cf] of p.companions) for (const c of byKind(ck)) companionSets.push([[c.id, cf]]);
      for (const dF of dead.length ? [1.25, 0.9] : [0]) {
        for (const comp of companionSets) {
          push("ULS", withDead(dF, [[principal.id, p.factor], ...comp]), `NBCC 4.1.3.2-A case ${p.caseNo}${dF === 0.9 ? ", 0.9D counteracting" : ""}`);
        }
      }
    }
  }
  if (dead.length) push("SLS", withDead(1, []), "Specified dead load");
  for (const c of cases.filter((c) => c.kind !== "D")) push("SLS", withDead(1, [[c.id, 1]]), "Specified loads, NBCC 4.1.3.4");
  return out;
}

/** Self-weight of a member in kN: mass per metre × length × g. */
export function memberWeight(massPerMetre, L) {
  return (massPerMetre * L * G) / 1000;
}

/**
 * Global load vector for one case (kN), length 2 × joints.
 * Self-weight lumps half of each member's weight onto each end joint.
 * @param {object} model
 * @param {{id:string, selfWeight?:boolean}} c
 * @param {{mass:number, L:number}[]} memberInfo per-member mass (kg/m) and length (m)
 */
export function caseLoadVector(model, c, memberInfo) {
  const F = new Array(model.nodes.length * 2).fill(0);
  model.nodes.forEach((n, i) => {
    const l = n.loads?.[c.id];
    if (l) {
      F[2 * i] += l[0] || 0;
      F[2 * i + 1] += l[1] || 0;
    }
  });
  if (c.selfWeight) {
    model.members.forEach((m, i) => {
      const w = memberWeight(memberInfo[i].mass, memberInfo[i].L) / 2;
      F[2 * m.a + 1] -= w;
      F[2 * m.b + 1] -= w;
    });
  }
  return F;
}

/** Sum of the applied joint loads of a case (kN), without self-weight. */
export function caseTotal(model, id) {
  return model.nodes.reduce(
    (s, n) => {
      const l = n.loads?.[id];
      return l ? [s[0] + (l[0] || 0), s[1] + (l[1] || 0)] : s;
    },
    [0, 0]
  );
}

/** Next free id for a new case of a kind: "L", then "L2", "L3"… (wind starts at W1). */
export function nextCaseId(cases, kind) {
  const ids = new Set(cases.map((c) => c.id));
  if (kind !== "W" && !ids.has(kind)) return kind;
  for (let i = kind === "W" ? 1 : 2; ; i++) if (!ids.has(`${kind}${i}`)) return `${kind}${i}`;
}

/**
 * Bring any model to the current shape: joints carry `loads` per case and the
 * model has a `cases` list. A model from a version-1 link or an older test,
 * with bare fx/fy on its joints, gets those loads as a single live case and an
 * empty dead case without self-weight, so its numbers do not change.
 */
export function normaliseModel(model) {
  const nodes = model.nodes.map((n) => {
    const out = { x: n.x, y: n.y, support: n.support ?? "none", loads: {} };
    if (n.loads) for (const [k, v] of Object.entries(n.loads)) out.loads[k] = [v[0] || 0, v[1] || 0];
    return out;
  });
  let cases = model.cases?.map((c) => ({ id: c.id, kind: c.kind, name: c.name ?? KINDS[c.kind].name, ...(c.kind === "D" ? { selfWeight: !!c.selfWeight } : {}) }));
  if (!cases) {
    cases = [
      { id: "D", kind: "D", name: "Dead", selfWeight: false },
      { id: "L", kind: "L", name: "Live" },
    ];
    model.nodes.forEach((n, i) => {
      if (n.fx || n.fy) nodes[i].loads.L = [n.fx || 0, n.fy || 0];
    });
  }
  // Drop loads that point at cases that no longer exist.
  const ids = new Set(cases.map((c) => c.id));
  for (const n of nodes) for (const k of Object.keys(n.loads)) if (!ids.has(k) || (!n.loads[k][0] && !n.loads[k][1])) delete n.loads[k];
  const out = { nodes, members: model.members.map((m) => ({ ...m })), cases };
  if (typeof model.title === "string" && model.title.trim()) out.title = model.title.slice(0, 60);
  return out;
}
