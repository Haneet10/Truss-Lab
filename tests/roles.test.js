import { test } from "node:test";
import assert from "node:assert/strict";
import { detectRoles, groupByRole, ungroup } from "../src/roles.js";
import { sizeMembers, sizingGroups, groupSummary, candidates } from "../src/optimise.js";
import { analyse } from "../src/solver.js";
import { buildPreset } from "../src/presets.js";
import { decodeModel, encodeModel } from "../src/link.js";
import { SECTIONS } from "../src/sections.js";

const rolesOf = (m) => {
  const roles = detectRoles(m);
  return (role) => roles.flatMap((r, i) => (r === role ? [i] : []));
};

test("Pratt bridge: chords, verticals and diagonals are found from geometry", () => {
  const m = buildPreset("pratt"); // 6 panels: 6 bottom, 4 top, 2 end posts, 5 verticals, 4 diagonals
  const of = rolesOf(m);
  assert.deepEqual(of("bottom"), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(of("top"), [6, 7, 8, 9, 10, 11]); // end posts detail as top chord
  assert.deepEqual(of("vertical"), [12, 13, 14, 15, 16]);
  assert.deepEqual(of("diagonal"), [17, 18, 19, 20]);
});

test("Fink roof: the sloping rafters are top chord, the web is diagonal and vertical", () => {
  const m = buildPreset("roof");
  const of = rolesOf(m);
  assert.deepEqual(of("bottom"), [0, 1, 2, 3]);
  assert.deepEqual(of("top"), [4, 5, 6, 7]);
  assert.deepEqual(of("vertical"), [8, 9, 10]);
  assert.deepEqual(of("diagonal"), [11, 12]);
});

test("space roof: top and bottom grids by level, web members are diagonals", () => {
  const m = buildPreset("spaceRoof");
  const roles = detectRoles(m);
  m.members.forEach((mem, i) => {
    const [a, b] = [m.nodes[mem.a], m.nodes[mem.b]];
    const expect = a.y === b.y ? (a.y > 0 ? "top" : "bottom") : "diagonal";
    assert.equal(roles[i], expect, `member ${i + 1}`);
  });
});

test("tower legs lean about 8°, inside the 15° space-truss tolerance, so they group as verticals", () => {
  const m = buildPreset("tower");
  const roles = detectRoles(m);
  assert.deepEqual(roles.slice(0, 4), ["vertical", "vertical", "vertical", "vertical"]);
});

test("grouping by role gives one size per role after sizing", () => {
  const m = buildPreset("pratt");
  Object.assign(m, groupByRole(m));
  assert.deepEqual(m.groups.map((g) => g.id), ["TC", "BC", "V", "D"]);
  const r = sizeMembers(m);
  assert.ok(r.ok && r.after.strengthOk && r.after.deflectionOk);
  for (const g of m.groups) {
    const secs = new Set(r.model.members.filter((x) => x.group === g.id).map((x) => x.section));
    assert.equal(secs.size, 1, `${g.name} should end with one section`);
  }
  // Four groups, not one per starting section.
  assert.equal(r.groups.length, 4);
});

test("a group's shape family is honoured: diagonals switched to round HSS stay round", () => {
  const m = buildPreset("howe");
  Object.assign(m, groupByRole(m));
  const d = m.groups.find((g) => g.role === "diagonal");
  assert.equal(d.family, "square");
  d.family = "round";
  const [sg] = sizingGroups(m).filter((g) => g.id === d.id);
  assert.equal(sg.shape, "round");
  assert.equal(sg.key, candidates("round")[0].key, "a new family starts from its lightest section");
  const r = sizeMembers(m);
  for (const x of r.model.members.filter((x) => x.group === d.id)) assert.equal(SECTIONS[x.section].shape, "round");
  assert.ok(r.after.strengthOk);
});

test("a locked group keeps its sections and the others are still sized", () => {
  const m = buildPreset("warren");
  Object.assign(m, groupByRole(m));
  const tc = m.groups.find((g) => g.role === "top");
  tc.locked = true;
  const before = m.members.filter((x) => x.group === tc.id).map((x) => x.section);
  const r = sizeMembers(m);
  assert.ok(r.ok);
  assert.deepEqual(r.model.members.filter((x) => x.group === tc.id).map((x) => x.section), before);
  assert.ok(r.groups.find((g) => g.id === tc.id).locked);
  assert.ok(r.after.mass < r.before.mass);
});

test("every group locked is reported, not sized", () => {
  const m = buildPreset("roof");
  Object.assign(m, groupByRole(m));
  for (const g of m.groups) g.locked = true;
  const r = sizeMembers(m);
  assert.equal(r.ok, false);
  assert.match(r.reason, /locked/);
});

test("ungrouping falls back to one group per shared section", () => {
  const m = buildPreset("pratt");
  Object.assign(m, groupByRole(m));
  Object.assign(m, ungroup(m));
  assert.ok(m.members.every((x) => x.group === undefined));
  assert.deepEqual(sizingGroups(m).map((g) => g.id).sort(), [...new Set(m.members.map((x) => x.section))].sort());
});

test("group summary lists sections, mass and the worst utilisation per group", () => {
  const m = buildPreset("pratt");
  Object.assign(m, groupByRole(m));
  const a = analyse(m);
  const s = groupSummary(m, a);
  assert.equal(s.length, 4);
  const total = s.reduce((x, g) => x + g.massKg, 0);
  assert.ok(Math.abs(total - a.mass) < 1e-9);
  const tc = s.find((g) => g.group === "TC");
  assert.deepEqual(tc.sections.sort(), ["HSS 102×102×6.4"]);
  assert.ok(tc.maxUtilisation > 0 && tc.ok);
});

test("groups survive a share link and bad group data is ignored", () => {
  const m = buildPreset("roof");
  Object.assign(m, groupByRole(m));
  m.groups[1].locked = true;
  m.groups[2].family = "round";
  assert.deepEqual(decodeModel(encodeModel(m)), m);
  const raw = JSON.parse(atob(encodeModel(m).replace(/-/g, "+").replace(/_/g, "/")));
  raw.g.push(["constructor", "x", "nope", "plastic", 1], [7]);
  raw.m[0][5] = 99;
  const back = decodeModel(btoa(JSON.stringify(raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
  assert.equal(back.groups.length, m.groups.length);
  assert.equal(back.members[0].group, undefined);
});
