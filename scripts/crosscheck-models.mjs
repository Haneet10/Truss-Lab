/**
 * Write the models the independent cross-check solves (tests/fixtures/crosscheck-models.json).
 *
 * Every preset plus a few extra indeterminate structures, flattened to what a
 * general-purpose finite-element program needs: coordinates, restrained
 * freedoms, E, A, I, end releases and loads per case, with self-weight given
 * as a uniform load along each member (kN/m) rather than lumped, so the
 * reference program distributes it itself.
 *
 *   node scripts/crosscheck-models.mjs            write the file
 *   python scripts/crosscheck.py                  solve it with PyNite → crosscheck-reference.json
 *
 * tests/validation.test.js fails if this file is stale.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { crosscheckModels } from "../tests/crosscheck-models.js";

const out = fileURLToPath(new URL("../tests/fixtures/crosscheck-models.json", import.meta.url));
writeFileSync(out, JSON.stringify(crosscheckModels(), null, 1) + "\n");
console.log(`wrote ${out}`);
