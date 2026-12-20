import { test } from "node:test";
import assert from "node:assert/strict";
import { History, revisionLetter } from "../src/history.js";
import { describeChange } from "../src/revisions.js";
import { buildPreset } from "../src/presets.js";
import { decodeModel, encodeModel } from "../src/link.js";
import { groupByRole, ungroup } from "../src/roles.js";

const clone = (m) => structuredClone(m);

test("revision letters follow drawing-office order", () => {
  assert.deepEqual([0, 1, 2, 26, 27, 52, 53, 702, 703].map(revisionLetter), ["0", "A", "B", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
});

test("undo and redo walk the log, and a new edit drops the redo tail", () => {
  const h = new History();
  h.reset("s0", "Opened");
  h.record("s1", "one");
  h.record("s2", "two");
  assert.equal(h.current.n, 2);
  assert.equal(h.undo().snapshot, "s1");
  assert.equal(h.undo().snapshot, "s0");
  assert.equal(h.undo(), null, "cannot undo past the opening revision");
  assert.equal(h.redo().snapshot, "s1");
  assert.ok(h.canRedo);
  h.record("s3", "three");
  assert.ok(!h.canRedo);
  assert.deepEqual(h.entries.map((e) => e.snapshot), ["s0", "s1", "s3"]);
  assert.equal(h.current.n, 2, "the new edit takes the next letter after the current one");
});

test("recording an unchanged state is a no-op", () => {
  const h = new History();
  h.reset("s0", "Opened");
  assert.equal(h.record("s0", "same"), null);
  assert.equal(h.entries.length, 1);
});

test("the log is bounded but letters keep counting", () => {
  const h = new History(5);
  h.reset("s0", "Opened");
  for (let i = 1; i <= 9; i++) h.record(`s${i}`, `edit ${i}`);
  assert.equal(h.entries.length, 5);
  assert.equal(h.current.n, 9);
  assert.equal(h.entries[0].n, 5);
  assert.equal(revisionLetter(h.current.n), "I");
});

test("recent() lists newest first and marks the undone revision", () => {
  const h = new History();
  h.reset("s0", "Opened");
  h.record("s1", "one");
  h.record("s2", "two");
  h.undo();
  const r = h.recent(3);
  assert.deepEqual(r.map((e) => [e.letter, e.undone]), [["B", true], ["A", false], ["0", false]]);
  assert.equal(h.goTo(0).snapshot, "s0");
});

test("describeChange names a moved joint with its new position", () => {
  const a = buildPreset("pratt");
  const b = clone(a);
  b.nodes[3].y = -0.5;
  assert.equal(describeChange(a, b), "Moved joint 4 to (9.0, -0.5) m");
});

test("describeChange names added and deleted joints and members", () => {
  const a = buildPreset("pratt");
  const b = clone(a);
  b.nodes.push({ x: 20, y: 0, support: "none", loads: {} });
  assert.equal(describeChange(a, b), "Added joint 13 at (20.0, 0.0) m");
  const c = clone(b);
  c.members.push({ a: 6, b: 12, section: "SHS89x6.4" });
  assert.equal(describeChange(b, c), "Added member 22 (joints 7–13)");
  const d = clone(a);
  d.members.splice(4, 1);
  assert.equal(describeChange(a, d), "Deleted member 5");
  const e = clone(a);
  e.nodes.splice(2, 1);
  e.members = e.members.filter((m) => m.a !== 2 && m.b !== 2).map((m) => ({ ...m, a: m.a > 2 ? m.a - 1 : m.a, b: m.b > 2 ? m.b - 1 : m.b }));
  assert.match(describeChange(a, e), /^Deleted joint 3 and \d+ members$/);
});

test("describeChange names supports, loads, sections and cases", () => {
  const a = buildPreset("pratt");
  let b = clone(a);
  b.nodes[6].support = "pin";
  assert.equal(describeChange(a, b), "Joint 7: pin support");
  b = clone(a);
  b.nodes[2].loads.L = [0, -28];
  assert.equal(describeChange(a, b), "Load at joint 3, case L: 0.0, -28.0 kN");
  b = clone(a);
  b.members[0].section = "SHS102x6.4";
  assert.match(describeChange(a, b), /^Member 1 → HSS 102×102×6\.4$/);
  b = clone(a);
  b.members = b.members.map((m) => ({ ...m, section: "SHS102x6.4" }));
  assert.match(describeChange(a, b), /^\d+ members → HSS 102×102×6\.4$/);
  b = clone(a);
  b.cases.push({ id: "S", kind: "S", name: "Snow" });
  assert.equal(describeChange(a, b), "Added load case S (Snow)");
  b = clone(a);
  b.cases[0].selfWeight = false;
  assert.equal(describeChange(a, b), "Self-weight off in case D");
  b = clone(a);
  b.title = "Footbridge over Laurel Creek";
  assert.equal(describeChange(a, b), "Retitled drawing “Footbridge over Laurel Creek”");
});

test("describeChange names deleted and renamed load cases", () => {
  const a = buildPreset("pratt");
  let b = clone(a);
  b.cases = b.cases.filter((c) => c.id !== "L");
  assert.equal(describeChange(a, b), "Deleted load case L");
  b = clone(a);
  b.cases[1].name = "Crowd 5.0 kPa";
  assert.equal(describeChange(a, b), "Renamed case L “Crowd 5.0 kPa”");
});

test("describeChange names role grouping, locks, families and regrouped members", () => {
  const a = buildPreset("pratt");
  const g = clone(a);
  Object.assign(g, groupByRole(g));
  assert.equal(describeChange(a, g), "Grouped members by role (TC, BC, V, D)");
  const u = clone(g);
  Object.assign(u, ungroup(u));
  assert.equal(describeChange(g, u), "Grouped members by shared section");

  const locked = clone(g);
  locked.groups.find((x) => x.id === "TC").locked = true;
  assert.equal(describeChange(g, locked), "Locked top chord");
  assert.equal(describeChange(locked, g), "Unlocked top chord");

  const round = clone(g);
  round.groups.find((x) => x.id === "V").family = "round";
  assert.equal(describeChange(g, round), "Verticals → round HSS");

  const moved = clone(g);
  const i = moved.members.findIndex((m) => m.group === "BC");
  moved.members[i].group = "V";
  assert.equal(describeChange(g, moved), `Member ${i + 1} → verticals`);
});

test("describeChange falls back to a generic line when nothing named changed", () => {
  const a = buildPreset("pratt");
  assert.equal(describeChange(null, a), "Opened drawing");
  assert.equal(describeChange(a, clone(a)), "Edited drawing");
});

test("the drawing title travels in share links and is optional", () => {
  const a = buildPreset("roof");
  assert.equal(a.title, "12 m Fink roof truss, Waterloo");
  assert.equal(decodeModel(encodeModel(a)).title, a.title);
  const { title, ...untitled } = a;
  assert.equal(decodeModel(encodeModel(untitled)).title, undefined);
});
