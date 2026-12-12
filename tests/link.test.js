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

test("prototype names in a link do not pass for supports or materials", () => {
  const model = decodeModel(link({
    n: [[0, 0, "length", 0, 0], [1, 0, 1.5, 0, 0]],
    m: [[0, 1, "constructor", 100], [1, 0, "__proto__", 100]],
  }));
  assert.deepEqual(model.nodes.map((n) => n.support), ["none", "none"]);
  assert.deepEqual(model.members.map((m) => m.material), ["steel", "steel"]);
});

test("text that is not a model throws so the app can fall back to a preset", () => {
  assert.throws(() => decodeModel("not-a-model"));
  assert.throws(() => decodeModel(link({ hello: 1 })));
});

test("missing or bad loads and areas in a link get safe defaults", () => {
  const model = decodeModel(link({
    n: [[0, 0, 1], [3, 0, 2, "ten", null], [1.5, 2, 0, 5, -10]],
    m: [[0, 1, "steel"], [1, 2, "steel", -50], [0, 2, "steel", null], [0, 2, "steel", 900]],
  }));
  assert.deepEqual(model.nodes.map((n) => [n.fx, n.fy]), [[0, 0], [0, 0], [5, -10]]);
  assert.deepEqual(model.members.map((m) => m.area), [4000, 4000, 4000, 900]);
});
