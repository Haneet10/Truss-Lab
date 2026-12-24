/**
 * Printable calculation report: the whole design on paper, one check per
 * member with the CSA S16 equations written out and the numbers substituted,
 * in the order an engineer would check it by hand.
 *
 *   1  Summary                 status, governing member, steel mass, deflection
 *   2  Basis of design         units, analysis method, codes, materials, assumptions
 *   3  Load cases              totals per case
 *   4  Load combinations       NBCC 2020 Table 4.1.3.2.-A, as generated
 *   5  Support reactions       specified (unfactored) per case, for the foundations
 *   6  Member schedule         envelope forces, utilisation, governing combination
 *   7  Member checks           one block per member
 *
 * reportHtml() is pure (model + analysis in, HTML string out) so it is tested
 * in Node; the app drops the current drawing into the figure slot.
 */

import { SECTIONS, PHI, STEEL_E, SLENDERNESS_LIMIT, GRADES, checkMember, flexure, shearResistance } from "./sections.js";
import { caseTotal, KINDS } from "./loads.js";
import { liveDeflection } from "./optimise.js";
import { dimOf } from "./solver.js";

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Escape text for HTML. */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

/** Fixed decimals with a true minus sign; tiny values print as 0. */
export function num(v, d = 1) {
  if (typeof v !== "number" || Number.isNaN(v)) return "–";
  if (!Number.isFinite(v)) return v < 0 ? "−∞" : "∞";
  const x = Math.abs(v) < 0.5 * 10 ** -d ? 0 : v;
  return x.toFixed(d).replace("-", "−");
}
const util = (u) => (u > 9.99 ? ">9.99" : u.toFixed(2));
const kg = (m) => (m >= 1000 ? `${num(m / 1000, 2)} t` : `${num(m, 0)} kg`);
const SUPPORT_TEXT = {
  pin: "pin", rollerY: "roller, vertical reaction", rollerX: "roller, horizontal reaction", rollerZ: "roller, z reaction",
  guideX: "guide sliding along x", guideZ: "guide sliding along z", fixed: "fixed",
};

const tag = (ok) => `<span class="rp-tag ${ok ? "ok" : "bad"}">${ok ? "OK" : "FAILS"}</span>`;
/** Columns whose heading carries a unit, such as "Rx (kN)", hold numbers and align right. */
const isNum = (heading) => /\(|^Util|^L /.test(heading);
let numCols = [];
const row = (cells, cls = "") =>
  `<tr${cls ? ` class="${cls}"` : ""}>${cells.map((c, i) => `<td${numCols[i] ? ' class="n"' : ""}>${c}</td>`).join("")}</tr>`;
const head = (cells) => `<thead><tr>${cells.map((c) => `<th scope="col"${isNum(c) ? ' class="n"' : ""}>${c}</th>`).join("")}</tr></thead>`;
/** A table; rows are built by the callback so they know which columns are numeric. */
function table(cls, caption, cols, rows) {
  numCols = cols.map(isNum);
  const body = rows().join("");
  numCols = [];
  // The caption sits outside the scroller so it wraps on a phone while the table scrolls.
  const id = `rp-${cls}`;
  return `<p class="rp-cap" id="${id}">${caption}</p><div class="rp-tw" tabindex="0" role="region" aria-labelledby="${id}"><table class="rp-table ${cls}" aria-labelledby="${id}">${head(cols)}<tbody>${body}</tbody></table></div>`;
}

/** One line of a hand calc: symbol, equation with numbers, result. */
const line = (sym, eq, res, bad = false) =>
  `<div class="rp-l"><span class="rp-sym">${sym}</span><span class="rp-eq">${eq}</span><span class="rp-res${bad ? " bad" : ""}">${res}</span></div>`;

/**
 * Build the report.
 * @param {object} model normalised model
 * @param {object} a result of analyse(model); must be ok
 * @param {{title?:string, date?:string, rev?:string, drawing?:boolean}} meta
 * @returns {string} HTML for the <article class="report"> contents
 */
export function reportHtml(model, a, meta = {}) {
  if (!a?.ok) throw new Error("reportHtml needs a solved model");
  const dim = dimOf(model);
  const frame = !!a.frame;
  const title = esc(meta.title || model.title || "Untitled truss");
  const env = a.envelope;
  const fails = env.members.filter((m) => !m.ok);
  const uls = a.combos.filter((c) => c.type === "ULS");
  const sls = a.combos.filter((c) => c.type === "SLS");
  const comboOf = (id) => a.combos.find((c) => c.id === id);
  const comboText = (id) => (id ? `${id} · ${esc(comboOf(id).label)}` : "–");
  const g = env.governing;
  const defl = liveDeflection(model, a);
  const kindWord = frame ? "plane frame" : dim === 3 ? "space truss" : "plane truss";

  const out = [];

  /* ---------- header ---------- */
  out.push(`<header class="rp-head">
  <div class="rp-mark" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M4 24h24M4 24l6-11 6 11 6-11 6 11M10 13h12"/></svg></div>
  <div class="rp-titles"><p class="rp-kicker">Calculation report · CSA S16-19 · NBCC 2020</p><h1>${title}</h1></div>
  <dl class="rp-meta">
    <div><dt>Dwg no.</dt><dd>TL-01</dd></div>
    <div><dt>Rev</dt><dd>${esc(meta.rev ?? "0")}</dd></div>
    <div><dt>Date</dt><dd>${esc(meta.date ?? "")}</dd></div>
    <div><dt>Check</dt><dd class="${fails.length ? "bad" : "ok"}">${fails.length ? `${fails.length} fail` : "Pass"}</dd></div>
  </dl>
</header>`);

  /* ---------- 1 summary ---------- */
  const summary = [
    ["Structure", `${kindWord}, ${model.nodes.length} joints, ${model.members.length} members, ${esc(a.determinacy.label.toLowerCase())}`],
    ["Result", fails.length
      ? `<b class="bad">${fails.length} of ${model.members.length} members fail</b> under ${uls.length} ultimate combinations`
      : `All ${model.members.length} members pass ${uls.length} ultimate combination${uls.length === 1 ? "" : "s"}`],
    ["Governing member", g ? `#${g.index + 1} ${esc(g.section.label)}, utilisation <b>${util(g.util)}</b> (${esc(g.check.mode)}) under ${comboText(g.utilCombo)}` : "–"],
    ["Live / snow deflection", defl.caseId
      ? `${num(defl.value * 1000, 1)} mm under ${esc(defl.caseId)} (${defl.member !== undefined ? `member ${defl.member + 1}` : `joint ${defl.node + 1}`}); limit span/${defl.ratio} = ${num(defl.limit * 1000, 1)} mm on a ${num(defl.span, 2)} m span ${tag(defl.ok)}`
      : "no live or snow case"],
    ["Steel mass", `${kg(a.mass)} (${model.members.length} members, nominal section mass × length)`],
  ];
  out.push(`<section class="rp-sec"><h2><span>1</span>Summary</h2>
<dl class="rp-kv">${summary.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
${meta.drawing ? `<figure class="rp-fig"><div class="rp-drawing" data-slot="drawing"></div><figcaption>Drawing as shown on the sheet: ${esc(meta.view ?? "design envelope")}.</figcaption></figure>` : ""}
</section>`);

  /* ---------- 2 basis ---------- */
  const grades = [...new Set(model.members.map((m) => SECTIONS[m.section]?.grade).filter(Boolean))];
  out.push(`<section class="rp-sec"><h2><span>2</span>Basis of design</h2>
<ul class="rp-list">
<li><b>Units.</b> m, kN, kN·m, MPa, mm. Tension positive.</li>
<li><b>Analysis.</b> Linear-elastic direct stiffness method, small displacements${frame
    ? ", Euler–Bernoulli beam-column members with moment releases where shown and exact fixed-end forces for uniform member loads"
    : `, pin-jointed members carrying axial force only, loads at joints${dim === 3 ? ", three translations per joint" : ""}`}. Every load case is one right-hand side of a single factorised stiffness matrix; combinations are superposed. Results cross-checked against an independent finite-element program (docs/validation.md).</li>
<li><b>Loads.</b> NBCC 2020 Table 4.1.3.2.-A ultimate combinations (cases 1–4, 0.9D where dead load counteracts, wind cases as alternatives) and specified loads for serviceability (4.1.3.4). Self-weight ${model.cases.some((c) => c.selfWeight) ? `from nominal section mass, g = 9.80665 m/s², ${frame ? "uniform along each member" : "half lumped at each end joint"}` : "not included"}.</li>
<li><b>Resistance.</b> CSA S16-19, φ = ${PHI}, E = ${num(STEEL_E, 0)} MPa${grades.length ? `, ${grades.map((k) => `${k}: Fy = ${GRADES[k].Fy} MPa`).join(", ")}` : ""}. Tension 13.2(a)(i), compression 13.3.1 with n = 1.34 for HSS Class C, slenderness 10.4.2${frame ? ", bending 13.5 (closed sections, no lateral-torsional buckling), shear 13.4.1.1, axial + bending 13.8 and 13.9" : ""}. K = 1.</li>
<li><b>Not checked.</b> Connections, net-section fracture, joint eccentricity${frame ? ", second-order (sway) effects, S16 8.4: the frame is treated as braced" : ""}. A design aid; an engineer reviews the result.</li>
</ul></section>`);

  /* ---------- 3 cases ---------- */
  const axes = dim === 3 ? ["Fx", "Fy", "Fz"] : ["Fx", "Fy"];
  out.push(`<section class="rp-sec"><h2><span>3</span>Load cases</h2>
${table("rp-cases", "Specified loads per case: totals of joint loads and member loads, before self-weight", ["Case", "Kind", "Description", ...axes.map((x) => `Σ${x} (kN)`), "Self-weight"],
    () => model.cases.map((c) => {
      const t = caseTotal(model, c.id);
      return row([`<b>${esc(c.id)}</b>`, KINDS[c.kind].name, esc(c.name), ...t.map((v) => num(v, 1)), c.kind === "D" ? (c.selfWeight ? "included" : "–") : ""]);
    }))}
</section>`);

  /* ---------- 4 combinations ---------- */
  out.push(`<section class="rp-sec"><h2><span>4</span>Load combinations</h2>
${table("rp-combos", `${uls.length} ultimate and ${sls.length} serviceability combinations`, ["Id", "Type", "Combination", "Basis"],
    () => a.combos.map((c) => row([`<b>${c.id}</b>`, c.type, esc(c.label), esc(c.rule)])))}
</section>`);

  /* ---------- 5 reactions ---------- */
  const rxCols = ["Joint", "Support", "Case", "Rx (kN)", "Ry (kN)", ...(dim === 3 ? ["Rz (kN)"] : []), ...(frame ? ["Mz (kN·m)"] : [])];
  const first = a.cases[model.cases[0].id];
  const rxRows = () => first.reactions.flatMap((r0, j) => model.cases.map((c, k) => {
    const r = a.cases[c.id].reactions[j];
    return row([
      k === 0 ? `<b>${r0.node + 1}</b>` : "",
      k === 0 ? SUPPORT_TEXT[model.nodes[r0.node].support] ?? "" : "",
      esc(c.id), num(r.rx, 1), num(r.ry, 1), ...(dim === 3 ? [num(r.rz, 1)] : []), ...(frame ? [num(r.mz, 1)] : []),
    ], k === 0 ? "rp-group" : "");
  }));
  out.push(`<section class="rp-sec"><h2><span>5</span>Support reactions</h2>
${table("rp-reactions", "Specified (unfactored) reactions per case on the structure, +x right, +y up; factor them with section 4 for foundation design", rxCols, rxRows)}
</section>`);

  /* ---------- 6 schedule ---------- */
  const schedCols = ["#", "Joints", "Section", "L (m)", "Tf (kN)", "Cf (kN)", ...(frame ? ["Mf (kN·m)"] : []), "Util.", "Governs", '<span class="sr-only">Status</span>'];
  out.push(`<section class="rp-sec"><h2><span>6</span>Member schedule</h2>
${table("rp-sched", "Envelope over every ultimate combination", schedCols,
    () => env.members.map((m, i) => {
      const mem = model.members[i];
      return row([
        `<b>${i + 1}</b>`, `${mem.a + 1}–${mem.b + 1}`, esc(m.section.short ?? m.section.label), num(m.length, 2),
        m.maxT > 1e-9 ? num(m.maxT, 1) : "–", m.maxC < -1e-9 ? num(-m.maxC, 1) : "–",
        ...(frame ? [num(Math.abs(m.maxM), 1)] : []),
        `<span class="rp-u${m.ok ? "" : " bad"}"><i style="width:${Math.min(100, m.util * 100).toFixed(0)}%"></i></span>${util(m.util)}`,
        m.utilCombo ?? "–", tag(m.ok),
      ], m.ok ? "" : "rp-fail");
    }))}
</section>`);

  /* ---------- 7 checks ---------- */
  const blocks = env.members.map((m, i) => (frame ? frameBlock(model, m, i, comboText) : trussBlock(model, m, i, comboText)));
  out.push(`<section class="rp-sec rp-checks"><h2><span>7</span>Member checks</h2>
<p class="rp-note">Each member under its governing ultimate combination, CSA S16-19 equations with the numbers substituted. Section properties are computed from nominal geometry (docs/method.md).</p>
${blocks.join("\n")}
<p class="rp-note">Prepared with Truss Lab, an educational tool. Not a sealed engineering design: have a licensed engineer check anything that will be built.</p>
</section>`);

  out.push(`<footer class="rp-foot">Truss Lab · ${title} · ${esc(meta.date ?? "")} · rev ${esc(meta.rev ?? "0")}</footer>`);
  return out.join("\n");
}

/** Keep each "A = 7121 mm²" together: only the " · " separators may break. */
const nb = (text) => text.split(" · ").map((t) => t.replace(/ /g, "\u00a0")).join(" · ");

function blockHead(model, m, i, extra) {
  const s = m.section;
  const mem = model.members[i];
  return `<header><h3>Member ${i + 1} <small>joints ${mem.a + 1}–${mem.b + 1}</small></h3>
<p>${nb(`${esc(s.label)}${s.grade ? ` · ${s.grade}` : ""} · A = ${num(s.A, 0)} mm² · r = ${num(s.r, 1)} mm${extra} · ${num(s.mass, 1)} kg/m · L = ${num(m.length, 3)} m`)}</p>
${tag(m.ok)}</header>`;
}

/** λ and Cr written out for one section and length. */
function columnLines(s, L, c) {
  const E = s.E ?? STEEL_E;
  const KL = L * 1000;
  return [
    line("KL/r", `1.0 × ${num(KL, 0)} / ${num(s.r, 2)}`, num(KL / s.r, 1)),
    line("λ", `(KL/r)·√(Fy / π²E) = ${num(KL / s.r, 1)} × √(${s.Fy} / (π² × ${num(E, 0)}))`, num(c.lambda, 3)),
    line("Cr", `φAFy(1 + λ^2n)^(−1/n) = ${PHI} × ${num(s.A, 0)} × ${s.Fy} × (1 + ${num(c.lambda, 3)}^${num(2 * s.n, 2)})^(−1/${s.n}) / 10³`, `${num(c.Cr, 1)} kN`),
  ];
}

function trussBlock(model, m, i, comboText) {
  const s = m.section;
  const L = m.length;
  const comp = m.maxC < -1e-9;
  const tens = m.maxT > 1e-9;
  const c = checkMember(s, L, comp ? m.maxC : -1);
  const t = checkMember(s, L, Math.max(m.maxT, 1));
  const lines = [];
  if (comp) {
    lines.push(...columnLines(s, L, c));
    const u = -m.maxC / c.Cr;
    lines.push(line("Cf", comboText(m.maxCCombo), `${num(-m.maxC, 1)} kN`), line("Cf/Cr", `${num(-m.maxC, 1)} / ${num(c.Cr, 1)}`, util(u), u > 1 + 1e-9));
  }
  if (tens || !comp) {
    lines.push(line("Tr", `φAFy = ${PHI} × ${num(s.A, 0)} × ${s.Fy} / 10³`, `${num(t.Tr, 1)} kN`));
    if (tens) {
      const u = m.maxT / t.Tr;
      lines.push(line("Tf", comboText(m.maxTCombo), `${num(m.maxT, 1)} kN`), line("Tf/Tr", `${num(m.maxT, 1)} / ${num(t.Tr, 1)}`, util(u), u > 1 + 1e-9));
    }
  }
  const slender = (L * 1000) / s.r;
  const lim = comp ? SLENDERNESS_LIMIT.compression : SLENDERNESS_LIMIT.tension;
  lines.push(line(comp ? "KL/r" : "L/r", `≤ ${lim}, S16 10.4.2`, `${num(slender, 0)} ${slender <= lim ? "✓" : "✗"}`, slender > lim));
  if (!comp && !tens) lines.push(line("", "No force under any ultimate combination", "–"));
  return `<article class="rp-check">${blockHead(model, m, i, "")}<div class="rp-calc">${lines.join("")}</div></article>`;
}

function frameBlock(model, m, i, comboText) {
  const s = m.section;
  const L = m.length;
  const k = m.check;
  const d = m.demand;
  const f = flexure(s);
  const { Aw } = shearResistance(s);
  const mem = model.members[i];
  const comp = d.N < -1e-9;
  const lines = [line("Combo", comboText(m.utilCombo), "")];
  if (comp) lines.push(line("Cf", "largest compression along the member", `${num(-d.N, 1)} kN`));
  else if (d.N > 1e-9) lines.push(line("Tf", "largest tension along the member", `${num(d.N, 1)} kN`));
  lines.push(
    line("Mf", "largest |M| along the span", `${num(Math.abs(d.M), 1)} kN·m`),
    line("Mr", `φ${f.cls <= 2 ? "Z" : "S"}Fy = ${PHI} × ${num((f.cls <= 2 ? f.Z : f.S) / 1e3, 1)}×10³ × ${s.Fy} / 10⁶ (class ${f.cls}, closed section: no LTB)`, `${num(k.Mr, 1)} kN·m`),
  );
  if (comp) {
    lines.push(...columnLines(s, L, k));
    lines.push(
      line("Cr₀", `φAFy at λ = 0`, `${num(k.Cr0, 1)} kN`),
      line("Ce", `π²EI/(KL)² = π² × ${num(s.E ?? STEEL_E, 0)} × ${num(s.I / 1e6, 2)}×10⁶ / ${num(L * 1000, 0)}² / 10³`, `${num(k.Ce, 0)} kN`),
      line("ω1", d.transverse ? "1.0, transverse load on the span" : `0.6 − 0.4κ ≥ 0.4, κ = ${num(d.kappa, 2)}`, num(k.omega1, 2)),
      line("U1", `ω1 / (1 − Cf/Ce)`, Number.isFinite(k.U1) ? num(k.U1, 3) : "∞", !Number.isFinite(k.U1)),
      line("(a)", `Cf/Cr₀ + max(U1, 1)·Mf/Mr, cross-section, 13.8.2(a)`, util(k.parts.section), k.parts.section > 1 + 1e-9),
      line("(b)", `Cf/Cr + U1·Mf/Mr, member stability, 13.8.2(b)`, util(k.parts.member), k.parts.member > 1 + 1e-9),
    );
  } else {
    lines.push(
      line("Tr", `φAFy = ${PHI} × ${num(s.A, 0)} × ${s.Fy} / 10³`, `${num(k.Tr, 1)} kN`),
      line("", `Tf/Tr + Mf/Mr, 13.9(a)`, util(k.parts.section), k.parts.section > 1 + 1e-9),
    );
  }
  lines.push(
    line("Vr", `φAw·0.66Fy = ${PHI} × ${num(Aw, 0)} × 0.66 × ${s.Fy} / 10³, 13.4.1.1`, `${num(k.Vr, 1)} kN`),
    line("Vf/Vr", `${num(d.V, 1)} / ${num(k.Vr, 1)}`, util(k.shear), k.shear > 1 + 1e-9),
  );
  const slender = (L * 1000) / s.r;
  const lim = comp ? SLENDERNESS_LIMIT.compression : SLENDERNESS_LIMIT.tension;
  lines.push(line(comp ? "KL/r" : "L/r", `≤ ${lim}, S16 10.4.2`, `${num(slender, 0)} ${slender <= lim ? "✓" : "✗"}`, slender > lim));
  const hinges = [mem.ra && `end ${mem.a + 1}`, mem.rb && `end ${mem.b + 1}`].filter(Boolean);
  const extra = ` · I = ${num(s.I / 1e6, 2)}×10⁶ mm⁴${hinges.length ? ` · hinged at ${hinges.join(" and ")}` : ""}`;
  return `<article class="rp-check">${blockHead(model, m, i, extra)}<div class="rp-calc">${lines.join("")}</div></article>`;
}

