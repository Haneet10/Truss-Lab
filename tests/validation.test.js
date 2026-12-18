/**
 * Independent cross-check: Truss Lab against PyNite, a general-purpose 3D
 * frame finite-element program written independently of this project.
 *
 * tests/fixtures/crosscheck-models.json holds every preset and three extra
 * indeterminate structures flattened to plain data; scripts/crosscheck.py
 * solved them with PyNite into crosscheck-reference.json. Here every load
 * case is solved again by Truss Lab and compared: member axial forces, frame
 * member end forces and moments, support reactions and joint displacements.
 * See docs/validation.md.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyse } from "../src/solver.js";
import { crosscheckModels, validationModels } from "./crosscheck-models.js";

const read = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8"));
const MODELS = read("crosscheck-models.json");
const REFERENCE = read("crosscheck-reference.json");

/** Relative tolerance on forces and displacements, against the largest value of that kind in the case. */
const TOL = 1e-7;

test("cross-check fixture is current (re-run scripts/crosscheck-models.mjs and scripts/crosscheck.py if not)", () => {
  assert.deepEqual(crosscheckModels(), MODELS);
  assert.deepEqual(Object.keys(REFERENCE.models).sort(), Object.keys(MODELS).sort());
});

/** Worst absolute difference between two equal-length lists, and the scale to judge it against. */
function compare(ours, theirs) {
  let diff = 0, scale = 0;
  ours.forEach((v, i) => {
    diff = Math.max(diff, Math.abs(v - theirs[i]));
    scale = Math.max(scale, Math.abs(theirs[i]));
  });
  return { diff, scale };
}

function within(label, ours, theirs, floor) {
  const { diff, scale } = compare(ours, theirs);
  assert.ok(diff <= TOL * Math.max(scale, floor), `${label}: differs by ${diff.toExponential(2)} on a scale of ${scale.toPrecision(4)}`);
}

for (const [key, model] of Object.entries(validationModels())) {
  test(`${key}: every case matches PyNite (forces, moments, reactions, displacements)`, () => {
    const a = analyse(model);
    assert.ok(a.ok, a.reason);
    for (const c of model.cases) {
      const ref = REFERENCE.models[key][c.id];
      const ours = a.cases[c.id];
      const tag = `${key} case ${c.id}`;

      within(`${tag} axial`, ours.forces, ref.members.map((m) => m.N), 1);

      const rx = ours.reactions.flatMap((r) => [r.rx, r.ry, r.rz ?? 0]);
      within(`${tag} reactions`, rx, ref.reactions.flatMap((r) => r.r), 1);
      assert.deepEqual(ours.reactions.map((r) => r.node), ref.reactions.map((r) => r.node));

      const d = ours.displacements.flatMap((u) => [u.dx, u.dy, u.dz ?? 0]);
      within(`${tag} displacements`, d, ref.displacements.flat(), 1e-3);

      if (model.frame) {
        // End forces in global axes, so the two programs' local-axis conventions do not matter.
        const end = ours.members.flatMap((m, i) => {
          const { c, s } = a.props[i];
          const [f0, f1, f2, f3, f4, f5] = m.f;
          return [c * f0 - s * f1, s * f0 + c * f1, f2, c * f3 - s * f4, s * f3 + c * f4, f5];
        });
        within(`${tag} member end forces and moments`, end, ref.members.flatMap((m) => m.end), 1);
        within(`${tag} support moments`, ours.reactions.map((r) => r.mz), ref.reactions.map((r) => r.mz), 1);
      }
    }
  });
}
