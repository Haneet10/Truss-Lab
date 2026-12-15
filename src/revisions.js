import { SECTIONS } from "./sections.js";

/**
 * Plain-language description of the difference between two models, used as
 * the description line of a revision ("Moved joint 4 to (6.0, 3.0) m").
 * It names the most significant change and counts the rest, the way a
 * drafter fills in a revision block: what changed, not how.
 */

const SUPPORT_WORD = { none: "free", pin: "pin", rollerY: "roller (vertical)", rollerX: "roller (horizontal)" };
const f1 = (v) => (Math.abs(v) < 0.05 ? 0 : v).toFixed(1);
const sameLoad = (p, q) => (p?.[0] ?? 0) === (q?.[0] ?? 0) && (p?.[1] ?? 0) === (q?.[1] ?? 0);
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

  const dn = next.nodes.length - prev.nodes.length;
  if (dn > 0) {
    const i = next.nodes.length;
    const n = next.nodes[i - 1];
    const extraMembers = next.members.length - prev.members.length;
    if (dn === 1 && extraMembers === 1) return `Added joint ${i} and member ${next.members.length}`;
    return dn === 1 ? `Added joint ${i} at (${f1(n.x)}, ${f1(n.y)}) m` : `Added ${plural(dn, "joint")}`;
  }
  if (dn < 0) {
    // Find the first joint that is no longer where it was.
    let gone = prev.nodes.findIndex((n, i) => !next.nodes[i] || n.x !== next.nodes[i].x || n.y !== next.nodes[i].y);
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

  const moved = [];
  const supports = [];
  const loads = [];
  next.nodes.forEach((n, i) => {
    const p = prev.nodes[i];
    if (p.x !== n.x || p.y !== n.y) moved.push(i);
    if (p.support !== n.support) supports.push(i);
    for (const c of next.cases) if (!sameLoad(p.loads?.[c.id], n.loads?.[c.id])) loads.push([i, c.id]);
  });
  if (moved.length === 1) {
    const n = next.nodes[moved[0]];
    return `Moved joint ${moved[0] + 1} to (${f1(n.x)}, ${f1(n.y)}) m`;
  }
  if (moved.length > 1) return `Moved ${plural(moved.length, "joint")}`;
  if (supports.length === 1) return `Joint ${supports[0] + 1}: ${SUPPORT_WORD[next.nodes[supports[0]].support] ?? "support"} support`;
  if (supports.length > 1) return `Changed ${plural(supports.length, "support")}`;
  if (loads.length === 1) {
    const [i, id] = loads[0];
    const l = next.nodes[i].loads?.[id] ?? [0, 0];
    return `Load at joint ${i + 1}, case ${id}: ${f1(l[0])}, ${f1(l[1])} kN`;
  }
  if (loads.length > 1) return `Changed ${plural(loads.length, "load")}`;

  const resized = [];
  next.members.forEach((m, i) => {
    if (sectionKey(m) !== sectionKey(prev.members[i])) resized.push(i);
  });
  if (resized.length === 1) return `Member ${resized[0] + 1} → ${sectionName(next.members[resized[0]])}`;
  if (resized.length > 1) {
    const names = new Set(resized.map((i) => sectionName(next.members[i])));
    return names.size === 1 ? `${plural(resized.length, "member")} → ${[...names][0]}` : `Resized ${plural(resized.length, "member")}`;
  }
  return "Edited drawing";
}
