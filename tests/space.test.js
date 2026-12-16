import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, determinacy, solve, supportDofs, SUPPORT_TYPES_3D } from "../src/solver.js";
import { normaliseModel } from "../src/loads.js";
import { buildPreset } from "../src/presets.js";
import { sizeMembers, spanOf } from "../src/optimise.js";
import { decodeModel, encodeModel } from "../src/link.js";
import { SECTIONS } from "../src/sections.js";

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

/**
 * Tripod: three equal legs from a base circle of radius R to an apex at
 * height H, apex load P down. By symmetry each leg carries the same force;
 * vertical equilibrium at the apex gives 3 N H / L = P, so N = −P L / (3H).
 */
function tripod(P, R = 2, H = 4, section = "CHS114.3x6.4") {
  const nodes = [0, 1, 2].map((k) => {
    const t = (2 * Math.PI * k) / 3 + 0.3;
    return { x: R * Math.cos(t), y: 0, z: R * Math.sin(t), support: "pin" };
  });
  nodes.push({ x: 0, y: H, z: 0, loads: { L: [0, -P, 0] } });
  return normaliseModel({
    dim: 3,
    nodes,
    members: [0, 1, 2].map((k) => ({ a: k, b: 3, section })),
    cases: [{ id: "L", kind: "L", name: "Load" }],
  });
}

test("tripod legs carry P·L / (3H) in compression", () => {
  const P = 30, R = 2, H = 4;
  const r = analyse(tripod(P, R, H));
  assert.ok(r.ok, r.reason);
  const L = Math.hypot(R, H);
  for (const f of r.cases.L.forces) close(f, (-P * L) / (3 * H));
  // Each base pin takes P/3 up and P·R/(3H) inward.
  for (const rx of r.cases.L.reactions) {
    close(rx.ry, P / 3);
    close(Math.hypot(rx.rx, rx.rz), (P * R) / (3 * H));
  }
  assert.equal(r.determinacy.label, "Statically determinate");
});

test("tripod apex settles by the virtual-work deflection Σ N n L / EA", () => {
  const P = 30, R = 2, H = 4;
  const m = tripod(P, R, H);
  const r = analyse(m);
  const L = Math.hypot(R, H);
  const EA = 200e3 * SECTIONS["CHS114.3x6.4"].A * 1e-3; // kN
  const N = (-P * L) / (3 * H);
  const n = N / P; // unit-load force
  const dy = 3 * (N * n * L) / EA; // m, downward
  close(-r.cases.L.displacements[3].dy, dy, 1e-9);
  close(r.cases.L.displacements[3].dx, 0, 1e-9);
});

/**
 * Regular tetrahedron on a statically determinate support set (pin, a guide
 * along the first edge, a vertical roller): base side a, height H, apex load P.
 * Legs: −P·L / (3H). Base ring: the radial thrust P·R/(3H) at each corner is
 * taken by two sides at 30° to the radius, so T = P·a / (9H).
 */
test("tetrahedron: legs in compression and the base ring in tension, both closed form", () => {
  const a = 3, P = 60;
  const R = a / Math.sqrt(3);
  const H = a * Math.sqrt(2 / 3);
  const L = Math.hypot(R, H);
  const base = [[0, 0], [a, 0], [a / 2, (a * Math.sqrt(3)) / 2]];
  const c = [a / 2, (a * Math.sqrt(3)) / 6];
  const nodes = base.map(([x, z], i) => ({ x, y: 0, z, support: ["pin", "guideX", "rollerY"][i] }));
  nodes.push({ x: c[0], y: H, z: c[1], loads: { L: [0, -P, 0] } });
  const members = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]].map(([p, q]) => ({ a: p, b: q, section: "SHS102x6.4" }));
  const m = normaliseModel({ dim: 3, nodes, members, cases: [{ id: "L", kind: "L" }] });
  const r = analyse(m);
  assert.ok(r.ok, r.reason);
  assert.equal(determinacy(m).degree, 0);
  const f = r.cases.L.forces;
  for (const k of [0, 1, 2]) close(f[k], (P * a) / (9 * H));
  for (const k of [3, 4, 5]) close(f[k], (-P * L) / (3 * H));
  for (const rx of r.cases.L.reactions) {
    close(rx.ry, P / 3);
    close(rx.rx, 0, 1e-9);
    close(rx.rz, 0, 1e-9);
  }
});

test("a plane truss built in 3D with out-of-plane restraint gives the plane answer", () => {
  const plane = normaliseModel({
    nodes: [{ x: 0, y: 0, support: "pin" }, { x: 4, y: 0, support: "rollerY" }, { x: 2, y: 2, loads: { L: [5, -40] } }],
    members: [{ a: 0, b: 1, section: "SHS89x6.4" }, { a: 0, b: 2, section: "SHS89x6.4" }, { a: 1, b: 2, section: "SHS89x6.4" }],
    cases: [{ id: "L", kind: "L" }],
  });
  const space = normaliseModel({
    dim: 3,
    nodes: [{ x: 0, y: 0, z: 0, support: "pin" }, { x: 4, y: 0, z: 0, support: "guideX" }, { x: 2, y: 2, z: 0, support: "rollerZ", loads: { L: [5, -40, 0] } }],
    members: plane.members,
    cases: plane.cases,
  });
  const p = analyse(plane), s = analyse(space);
  assert.ok(s.ok, s.reason);
  p.cases.L.forces.forEach((f, i) => close(s.cases.L.forces[i], f));
  p.cases.L.displacements.forEach((u, i) => {
    close(s.cases.L.displacements[i].dx, u.dx, 1e-9);
    close(s.cases.L.displacements[i].dy, u.dy, 1e-9);
  });
});

test("a space mechanism names the joint and the axis", () => {
  const m = tripod(10);
  m.nodes[1].support = "rollerY";
  m.nodes[2].support = "rollerY";
  m.nodes[0].support = "rollerY";
  const r = analyse(m);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Mechanism: joint \d can move freely in [xz]/);
  assert.equal(determinacy(m).degree, 3 + 3 - 12);
});

test("space supports restrain the right axes and plane supports reject 3D types", () => {
  assert.deepEqual(supportDofs("guideX", 3), [false, true, true]);
  assert.deepEqual(supportDofs("guideZ", 3), [true, true, false]);
  assert.deepEqual(supportDofs("rollerZ", 3), [false, false, true]);
  assert.deepEqual(supportDofs("pin", 2), [true, true]);
  assert.equal(SUPPORT_TYPES_3D.length, 7);
  const r = solve({ nodes: [{ x: 0, y: 0, support: "guideX" }, { x: 1, y: 0 }], members: [{ a: 0, b: 1 }] });
  assert.match(r.reason, /unknown support "guideX"/);
  const bad = tripod(10);
  bad.nodes[3].z = NaN;
  assert.match(analyse(bad).reason, /finite z coordinate/);
});

test("self-weight acts in −y in a space truss: reactions carry the whole steel mass", () => {
  const m = buildPreset("spaceRoof");
  const r = analyse(m);
  const dead = r.cases.D;
  const applied = m.nodes.reduce((s, n) => s + (n.loads.D?.[1] ?? 0), 0);
  const sw = (r.mass * 9.80665) / 1000;
  close(dead.reactions.reduce((s, x) => s + x.ry, 0), -applied + sw, 1e-9);
  close(dead.reactions.reduce((s, x) => s + x.rx, 0), 0, 1e-9);
  close(dead.reactions.reduce((s, x) => s + x.rz, 0), 0, 1e-9);
});

test("the space-frame roof mirrors about its x = z diagonal under snow", () => {
  // Supports: pins at two opposite corners, a guide along x and one along z
  // at the others, so the plan is symmetric about the x = z diagonal.
  const m = buildPreset("spaceRoof");
  const r = analyse(m);
  const u = r.cases.S.displacements;
  const top = (i, k) => i * 5 + k;
  const centre = -u[top(2, 2)].dy;
  assert.ok(u.every((d) => -d.dy <= centre + 1e-12), "the centre deflects most");
  for (const [i, k] of [[1, 2], [1, 0], [3, 1], [4, 2]]) {
    close(u[top(i, k)].dy, u[top(k, i)].dy, 1e-9);
    close(u[top(i, k)].dx, u[top(k, i)].dz, 1e-9);
  }
  assert.equal(spanOf(m), 8);
});

test("the tower carries wind to its base: overturning moment matches the reactions", () => {
  const m = buildPreset("tower");
  const r = analyse(m);
  const w = r.cases.W1;
  // Moment about the base centre line (z axis) of the applied loads equals that of the reactions.
  const Mz = m.nodes.reduce((s, n) => {
    const f = n.loads.W1 ?? [0, 0, 0];
    return s + n.x * f[1] - n.y * f[0];
  }, 0);
  const Mr = w.reactions.reduce((s, rx) => {
    const n = m.nodes[rx.node];
    return s + n.x * rx.ry - n.y * rx.rx;
  }, 0);
  close(Mz + Mr, 0, 1e-9);
  // Windward legs lift, leeward legs bear down.
  const base = w.reactions.map((rx) => [m.nodes[rx.node].x, rx.ry]);
  assert.ok(base.filter(([x]) => x < 0).every(([, ry]) => ry < 0));
  assert.ok(base.filter(([x]) => x > 0).every(([, ry]) => ry > 0));
});

test("space presets size to passing designs and survive a share link with groups", () => {
  for (const key of ["tower", "spaceRoof", "tripod"]) {
    const m = buildPreset(key);
    const r = sizeMembers(m);
    assert.ok(r.ok && r.after.strengthOk && r.after.deflectionOk, key);
    const back = decodeModel(encodeModel(r.model));
    assert.deepEqual(back, r.model);
    assert.equal(back.dim, 3);
  }
});
