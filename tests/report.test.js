import { test } from "node:test";
import assert from "node:assert/strict";
import { reportHtml, num, esc } from "../src/report.js";
import { analyse } from "../src/solver.js";
import { buildPreset, PRESETS } from "../src/presets.js";
import { checkMember } from "../src/sections.js";

const solved = (key) => {
  const m = buildPreset(key);
  return [m, analyse(m)];
};

test("every preset produces a report with one check per member and no missing values", () => {
  for (const key of Object.keys(PRESETS)) {
    const [m, a] = solved(key);
    if (!m.members.length) continue;
    const html = reportHtml(m, a, { date: "2026-12-18", rev: "B" });
    assert.equal(html.match(/<article class="rp-check">/g).length, m.members.length, key);
    assert.doesNotMatch(html, /undefined|NaN|\[object/, key);
    for (const c of a.combos) assert.ok(html.includes(`<b>${c.id}</b>`), `${key}: combination ${c.id} listed`);
    for (const c of m.cases) assert.ok(html.includes(`<b>${esc(c.id)}</b>`), `${key}: case ${c.id} listed`);
    assert.match(html, /rev B/);
  }
});

test("truss checks print the same Cr, Tr and utilisation as the S16 check", () => {
  const [m, a] = solved("pratt");
  const html = reportHtml(m, a);
  const g = a.envelope.governing;
  const c = checkMember(g.section, g.length, g.maxC);
  assert.ok(html.includes(`${num(c.Cr, 1)} kN`), "governing Cr printed");
  assert.ok(html.includes(`${num(-g.maxC, 1)} / ${num(c.Cr, 1)}`), "Cf / Cr written out");
  assert.ok(html.includes((-g.maxC / c.Cr).toFixed(2)));
  assert.match(html, /All 21 members pass/);
});

test("frame checks carry the beam-column interaction and the braced-frame caveat", () => {
  const [m, a] = solved("portal");
  const html = reportHtml(m, a);
  assert.match(html, /13\.8\.2\(b\)/);
  assert.match(html, /second-order \(sway\) effects/);
  const k = a.envelope.members[1].check;
  assert.ok(html.includes(`${num(k.Mr, 1)} kN·m`));
  assert.ok(html.includes(k.parts.member.toFixed(2)));
});

test("an overstressed member is flagged in the summary, schedule and its check", () => {
  const m = buildPreset("pratt");
  for (const mem of m.members) mem.section = "SHS51x4.8";
  const a = analyse(m);
  const html = reportHtml(m, a);
  const fails = a.envelope.members.filter((x) => !x.ok).length;
  assert.ok(fails > 0);
  assert.ok(html.includes(`${fails} of ${m.members.length} members fail`));
  assert.equal(html.match(/class="rp-fail"/g).length, fails);
  assert.ok(html.match(/rp-tag bad/g).length >= fails * 2);
});

test("the title is escaped, and an unsolved model is refused", () => {
  const [m, a] = solved("tripod");
  const html = reportHtml(m, a, { title: `<img src=x onerror="alert(1)">` });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.throws(() => reportHtml(m, { ok: false, reason: "Mechanism" }), /solved/);
});

test("number formatting uses a true minus sign and hides round-off", () => {
  assert.equal(num(-12.345, 1), "−12.3");
  assert.equal(num(-0.00001, 2), "0.00");
  assert.equal(num(Infinity), "∞");
});

test("number formatting keeps the sign of infinity and never prints NaN as ∞", () => {
  assert.equal(num(-Infinity), "−∞");
  assert.equal(num(NaN), "–");
  assert.equal(num(undefined), "–");
});
