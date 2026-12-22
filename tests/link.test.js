import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeModel, encodeModel } from "../src/link.js";
import { PRESETS, buildPreset } from "../src/presets.js";

const link = (compact) => btoa(JSON.stringify(compact)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

for (const key of Object.keys(PRESETS)) {
  test(`preset "${key}" survives a round trip through a share link`, () => {
    const model = buildPreset(key);
    assert.deepEqual(decodeModel(encodeModel(model)), model);
  });
}

test("members pointing at joints that are not there are dropped", () => {
  const model = decodeModel(link({
    n: [[0, 0, 1, 0, 0], [3, 0, 2, 0, -10]],
    m: [[0, 1, "steel", 4000], [-1, 1, "steel", 4000], [0, 1.5, "steel", 4000], [0, 2, "steel", 4000], [1, 1, "steel", 4000]],
  }));
  assert.deepEqual(model.members, [{ a: 0, b: 1, material: "steel", area: 4000 }]);
});

test("unknown supports and materials fall back to safe defaults", () => {
  const model = decodeModel(link({ n: [[0, 0, 9, 0, 0], [1, 0, 0, 0, 0]], m: [[0, 1, "unobtainium", 100]] }));
  assert.equal(model.nodes[0].support, "none");
  assert.equal(model.members[0].material, "steel");
});

test("bad member areas in a version-1 link fall back to the default", () => {
  const model = decodeModel(link({
    n: [[0, 0, 1, 0, 0], [3, 0, 2, 0, -10], [3, 3, 0, 0, 0]],
    m: [[0, 1, "steel", 0], [1, 2, "steel", -250], [0, 2, "steel", "big"], [2, 0, "steel"]],
  }));
  assert.deepEqual(model.members.map((m) => m.area), [4000, 4000, 4000, 4000]);
});

test("prototype names in a link do not pass for supports or materials", () => {
  const model = decodeModel(link({
    n: [[0, 0, "length", 0, 0], [1, 0, 1.5, 0, 0]],
    m: [[0, 1, "constructor", 100], [1, 0, "__proto__", 100]],
  }));
  assert.deepEqual(model.nodes.map((n) => n.support), ["none", "none"]);
  assert.deepEqual(model.members.map((m) => m.material), ["steel", "steel"]);
});

test("a joint without finite coordinates makes the link throw", () => {
  // JSON has no NaN or Infinity, so a broken coordinate arrives as null, a string or nothing.
  for (const [x, y] of [[null, 0], ["3", 0], [0, "x"], [0, undefined]]) {
    const v1 = link({ n: [[0, 0, 1, 0, 0], [x, y, 2, 0, 0]], m: [[0, 1, "steel", 4000]] });
    const v2 = link({ v: 2, n: [[0, 0, 1], [x, y, 2]], m: [[0, 1, "SHS89x6.4"]] });
    assert.throws(() => decodeModel(v1), /Joint 2/);
    assert.throws(() => decodeModel(v2), /Joint 2/);
  }
});

test("text that is not a model throws so the app can fall back to a preset", () => {
  assert.throws(() => decodeModel("not-a-model"));
  assert.throws(() => decodeModel(link({ hello: 1 })));
});

test("version-1 links still open, with their loads as a live case", () => {
  const model = decodeModel(link({ n: [[0, 0, 1, 0, 0], [3, 0, 2, 0, -10]], m: [[0, 1, "steel", 4000]] }));
  assert.deepEqual(model.cases.map((c) => c.id), ["D", "L"]);
  assert.deepEqual(model.nodes[1].loads, { L: [0, -10] });
});

test("version-2 links drop bad cases, loads and sections", () => {
  const model = decodeModel(link({
    v: 2,
    n: [[0, 0, 1], [3, 0, 2]],
    m: [[0, 1, "SHS999x1"], [1, 0, "toString"], [0, 1, "CHS48.3x3.7"]],
    c: [["D", "D", "Dead", 1], ["X", "Q", "bogus", 0], ["__proto__", "L", "x", 0], ["D", "L", "dup", 0], ["W1", "W", "Wind", 0]],
    l: { D: [[1, 0, -5], [7, 0, -1]], X: [[0, 1, 1]], W1: [[1, "a", 2]] },
  }));
  assert.deepEqual(model.cases.map((c) => c.id), ["D", "W1"]);
  assert.equal(model.cases[0].selfWeight, true);
  assert.deepEqual(model.nodes[1].loads, { D: [0, -5], W1: [0, 2] });
  assert.deepEqual(model.members.map((m) => m.section ?? m.material), ["steel", "steel", "CHS48.3x3.7"]);
});

test("case names with non-ASCII characters survive a link", () => {
  const model = buildPreset("roof");
  model.cases[1].name = "Snow 1.6 kPa · drift ½";
  assert.equal(decodeModel(encodeModel(model)).cases[1].name, "Snow 1.6 kPa · drift ½");
});
