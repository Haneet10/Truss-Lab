import { SECTIONS } from "./sections.js";

/**
 * Plain-language description of the difference between two models, used as
 * the description line of a revision ("Moved joint 4 to (6.0, 3.0) m").
 * It names the most significant change and counts the rest, the way a
 * drafter fills in a revision block: what changed, not how.
 */

const SUPPORT_WORD = {
  none: "free", pin: "pin", rollerY: "roller (vertical)", rollerX: "roller (horizontal)",
  rollerZ: "roller (z)", guideX: "guide along x", guideZ: "guide along z", fixed: "fixed",
};
const FAMILY_WORD = { square: "square HSS", round: "round HSS", bar: "round bar" };
const f1 = (v) => (Math.abs(v) < 0.05 ? 0 : v).toFixed(1);
const sameLoad = (p, q) => [0, 1, 2].every((k) => (p?.[k] ?? 0) === (q?.[k] ?? 0));
const at = (n) => `(${f1(n.x)}, ${f1(n.y)}${n.z !== undefined ? `, ${f1(n.z)}` : ""})`;
const moved = (p, n) => p.x !== n.x || p.y !== n.y || (p.z ?? 0) !== (n.z ?? 0);
const memberKey = (m) => (m.a < m.b ? `${m.a}-${m.b}` : `${m.b}-${m.a}`);
const sectionName = (m) => (m.section ? SECTIONS[m.section]?.label ?? m.section : `${m.material ?? "steel"} ${Math.round(m.area ?? 0)} mm²`);
const sectionKey = (m) => (m.section ? m.section : `${m.material}:${m.area}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * @param {object} prev  model before the edit
 * @param {object} next  model after the edit
 * @returns {string}
 */
export function describeChange(prev, next) {
  if (!prev) return "Opened drawing";
  if ((prev.title ?? "") !== (next.title ?? "")) return `Retitled drawing “${next.title || "Untitled"}”`;

  // Cases first: adding or deleting one changes loads everywhere.
  const prevCases = new Map(prev.cases.map((c) => [c.id, c]));
  const nextCases = new Map(next.cases.map((c) => [c.id, c]));
  for (const c of next.cases) if (!prevCases.has(c.id)) return `Added load case ${c.id} (${c.name})`;
  for (const c of prev.cases) if (!nextCases.has(c.id)) return `Deleted load case ${c.id}`;
  for (const c of next.cases) {
    const p = prevCases.get(c.id);
    if (p.name !== c.name) return `Renamed case ${c.id} “${c.name}”`;
    if (!!p.selfWeight !== !!c.selfWeight) return `Self-weight ${c.selfWeight ? "on" : "off"} in case ${c.id}`;
  }

  const pg = prev.groups ?? [], ng = next.groups ?? [];
  if (!pg.length && ng.length) return `Grouped members by role (${ng.map((g) => g.id).join(", ")})`;
  if (pg.length && !ng.length) return "Grouped members by shared section";
  for (const g of ng) {
    const p = pg.find((x) => x.id === g.id);
    if (!p) continue;
    if (!!p.locked !== !!g.locked) return `${g.locked ? "Locked" : "Unlocked"} ${g.name.toLowerCase()}`;
    if (p.family !== g.family) return `${g.name} → ${FAMILY_WORD[g.family] ?? g.family}`;
  }

  const dn = next.nodes.length - prev.nodes.length;
  if (dn > 0) {
    const i = next.nodes.length;
    const n = next.nodes[i - 1];
    const extraMembers = next.members.length - prev.members.length;
    if (dn === 1 && extraMembers === 1) return `Added joint ${i} and member ${next.members.length}`;
    return dn === 1 ? `Added joint ${i} at ${at(n)} m` : `Added ${plural(dn, "joint")}`;
  }
  if (dn < 0) {
    // Find the first joint that is no longer where it was.
    let gone = prev.nodes.findIndex((n, i) => !next.nodes[i] || moved(n, next.nodes[i]));
    if (gone < 0) gone = prev.nodes.length - 1;
    const lostMembers = prev.members.length - next.members.length;
    return dn === -1
      ? `Deleted joint ${gone + 1}${lostMembers > 0 ? ` and ${plural(lostMembers, "member")}` : ""}`
      : `Deleted ${plural(-dn, "joint")}`;
  }

  const dm = next.members.length - prev.members.length;
  if (dm !== 0) {
    if (dm === 1) {
      const m = next.members.at(-1);
      return `Added member ${next.members.length} (joints ${m.a + 1}–${m.b + 1})`;
    }
    if (dm === -1) {
      const keys = new Set(next.members.map(memberKey));
      const i = prev.members.findIndex((m) => !keys.has(memberKey(m)));
      return `Deleted member ${i + 1}`;
    }
    return dm > 0 ? `Added ${plural(dm, "member")}` : `Deleted ${plural(-dm, "member")}`;
  }

  const shifted = [];
  const supports = [];
  const loads = [];
  next.nodes.forEach((n, i) => {
    const p = prev.nodes[i];
    if (moved(p, n)) shifted.push(i);
    if (p.support !== n.support) supports.push(i);
    for (const c of next.cases) if (!sameLoad(p.loads?.[c.id], n.loads?.[c.id])) loads.push([i, c.id]);
  });
  if (shifted.length === 1) return `Moved joint ${shifted[0] + 1} to ${at(next.nodes[shifted[0]])} m`;
  if (shifted.length > 1) return `Moved ${plural(shifted.length, "joint")}`;
  if (supports.length === 1) return `Joint ${supports[0] + 1}: ${SUPPORT_WORD[next.nodes[supports[0]].support] ?? "support"} support`;
  if (supports.length > 1) return `Changed ${plural(supports.length, "support")}`;
  if (loads.length === 1) {
    const [i, id] = loads[0];
    const l = next.nodes[i].loads?.[id] ?? [0, 0];
    return `Load at joint ${i + 1}, case ${id}: ${l.map(f1).join(", ")} kN`;
  }
  if (loads.length > 1) return `Changed ${plural(loads.length, "load")}`;

  // Frames: hinges and member loads.
  const hinges = [];
  const udl = [];
  next.members.forEach((m, i) => {
    const p = prev.members[i];
    if (!!p.ra !== !!m.ra || !!p.rb !== !!m.rb) hinges.push(i);
    for (const c of next.cases) if (!sameLoad(p.loads?.[c.id], m.loads?.[c.id])) udl.push([i, c.id]);
  });
  if (hinges.length === 1) {
    const i = hinges[0], m = next.members[i];
    const ends = [m.ra && m.a + 1, m.rb && m.b + 1].filter(Boolean);
    return ends.length ? `Member ${i + 1}: hinge at joint${ends.length > 1 ? "s" : ""} ${ends.join(" and ")}` : `Member ${i + 1}: rigid ends`;
  }
  if (hinges.length > 1) return `Changed ${plural(hinges.length, "hinge")}`;
  if (udl.length === 1) {
    const [i, id] = udl[0];
    const w = next.members[i].loads?.[id] ?? [0, 0];
    return `Load on member ${i + 1}, case ${id}: ${w.map(f1).join(", ")} kN/m`;
  }
  if (udl.length > 1) return `Changed ${plural(udl.length, "member load")}`;

  const resized = [];
  next.members.forEach((m, i) => {
    if (sectionKey(m) !== sectionKey(prev.members[i])) resized.push(i);
  });
  const regrouped = next.members.findIndex((m, i) => (m.group ?? "") !== (prev.members[i].group ?? ""));
  if (!resized.length && regrouped >= 0) {
    const g = ng.find((x) => x.id === next.members[regrouped].group);
    return `Member ${regrouped + 1} → ${g ? g.name.toLowerCase() : "its section group"}`;
  }
  if (resized.length === 1) return `Member ${resized[0] + 1} → ${sectionName(next.members[resized[0]])}`;
  if (resized.length > 1) {
    const names = new Set(resized.map((i) => sectionName(next.members[i])));
    return names.size === 1 ? `${plural(resized.length, "member")} → ${[...names][0]}` : `Resized ${plural(resized.length, "member")}`;
  }
  return "Edited drawing";
}
