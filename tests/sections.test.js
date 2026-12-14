import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SECTIONS, roundedSquare, compressionResistance, tensionResistance, checkMember, isNonSlender,
  genericSection, lambda, PHI, STEEL_E,
} from "../src/sections.js";

const close = (a, b, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test("rounded square reduces to a sharp square and to a circle", () => {
  const sq = roundedSquare(100, 0);
  close(sq.A, 100 * 100);
  close(sq.I, 100 ** 4 / 12);
  const circle = roundedSquare(100, 50);
  close(circle.A, Math.PI * 50 ** 2);
  close(circle.I, (Math.PI * 50 ** 4) / 4);
});

test("round HSS properties are the exact annulus (CISC: HSS 114x4.8 ≈ 1650 mm²)", () => {
  const s = SECTIONS["CHS114.3x4.8"];
  close(s.A, (Math.PI / 4) * (114.3 ** 2 - 104.7 ** 2));
  close(s.I, (Math.PI / 64) * (114.3 ** 4 - 104.7 ** 4));
  close(s.r, Math.hypot(114.3, 104.7) / 4);
  close(s.mass, s.A * 1e-6 * 7850);
});

test("square HSS sits between the sharp-cornered tube and the hollow circle", () => {
  const s = SECTIONS["SHS127x8"];
  const sharp = 127 ** 2 - 111 ** 2;
  assert.ok(s.A < sharp && s.A > 0.95 * sharp, `A = ${s.A}`);
  const sharpI = (127 ** 4 - 111 ** 4) / 12;
  assert.ok(s.I < sharpI && s.I > 0.9 * sharpI, `I = ${s.I}`);
});

test("every library section is Class 3 or better in axial compression", () => {
  for (const s of Object.values(SECTIONS)) assert.ok(isNonSlender(s), s.label);
});

test("tension resistance is φ·A·Fy on the gross section", () => {
  const s = SECTIONS["SHS102x6.4"];
  close(tensionResistance(s), (0.9 * s.A * 350) / 1000);
});

test("compression resistance: hand calc for HSS 102x102x6.4 over 3 m", () => {
  // λ = (KL/r)·√(Fy/π²E);  Cr = φ A Fy (1 + λ^2.68)^(−1/1.34)   (S16-19 13.3.1)
  const s = SECTIONS["SHS102x6.4"];
  const lam = (3000 / s.r) * Math.sqrt(350 / (Math.PI ** 2 * 200_000));
  const expected = (0.9 * s.A * 350 * (1 + lam ** 2.68) ** (-1 / 1.34)) / 1000;
  const { Cr, lambda: got } = compressionResistance(s, 3000);
  close(got, lam);
  close(Cr, expected);
  // KL/r = 3000 / 38.6 = 77.7, λ = 1.034, (1 + 1.034^2.68)^(−1/1.34) = 0.576
  close(Cr / ((0.9 * s.A * 350) / 1000), 0.576, 0.005);
});

test("the column curve tends to squash load when stocky and to Euler when slender", () => {
  const s = { A: 1000, r: 20, Fy: 350, n: 1.34 };
  close(compressionResistance(s, 1).Cr, (PHI * 1000 * 350) / 1000, 1e-4);
  const KL = 20 * 400; // KL/r = 400
  const euler = (PHI * Math.PI ** 2 * STEEL_E * s.A) / (KL / s.r) ** 2 / 1000;
  close(compressionResistance(s, KL).Cr, euler, 0.01);
  assert.ok(lambda(KL, 20, 350) > 4);
});

test("checkMember picks the right resistance and flags slenderness", () => {
  const s = SECTIONS["CHS48.3x3.7"]; // r ≈ 15.8 mm
  const t = checkMember(s, 4, 50);
  assert.equal(t.mode, "tension");
  close(t.util, 50 / tensionResistance(s));
  assert.equal(t.slenderOk, true); // L/r ≈ 253 ≤ 300
  const c = checkMember(s, 4, -10);
  assert.equal(c.mode, "compression");
  assert.equal(c.slenderOk, false); // KL/r ≈ 253 > 200
  close(c.util, 10 / c.Cr);
});

test("generic members use a solid round bar for r", () => {
  const g = genericSection({ name: "x", E: 200, yield: 250, density: 7850 }, 500);
  close(g.I, (500 * 500) / (4 * Math.PI)); // A²/4π, as the single-case solver uses
  close(g.mass, 500e-6 * 7850);
});
