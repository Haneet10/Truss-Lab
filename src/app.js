import { analyse, MATERIALS, SUPPORT_TYPES, memberSection } from "./solver.js";
import { SECTIONS, SECTION_GROUPS, checkMember, SLENDERNESS_LIMIT, PHI } from "./sections.js";
import { KINDS, nextCaseId, caseTotal } from "./loads.js";
import { PRESETS, buildPreset } from "./presets.js";
import { decodeModel, encodeModel, isLegacyLink } from "./link.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const SNAP = 0.5; // m
const MORPH_MS = 320;
const MAX_CASES = 8;
const SUPPORT_CYCLE = SUPPORT_TYPES; // click order: free → pin → roller (vertical) → roller (horizontal)
const SUPPORT_LABEL = { none: "Free", pin: "Pin", rollerY: "Roller (vertical reaction)", rollerX: "Roller (horizontal reaction)" };
const HINTS = {
  select: "Drag joints to move · drag empty space to pan · scroll to zoom · [ ] step through results",
  node: "Click to place a joint (snaps to 0.5 m)",
  member: "Click two joints to connect them · click empty space to add and connect a joint · Esc to stop",
  support: "Click a joint to cycle: free → pin → roller (vertical) → roller (horizontal)",
  load: "Click a joint to add 10 kN downward to the active load case",
};
const COLOR_VAR = { t: "--tension", c: "--compression", z: "--zero", n: "--zero" };
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

const svg = document.getElementById("canvas");
const $ = (id) => document.getElementById(id);

const state = {
  model: null,
  analysis: null,
  view: { type: "env" }, // { type: "env" } | { type: "case", id } | { type: "combo", id }
  activeCase: "D",
  tool: "select",
  selection: null, // { type: "node" | "member", index }
  pending: null, // node index while drawing a member
  hover: null, // world point
  drag: null,
  cam: { scale: 60, ox: 0, oy: 0 },
  showDeformed: true,
  frame: null, // what the drawing shows now
  tween: null, // { from, to, start }
};

/* ---------- helpers ---------- */

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.filter((k) => k !== null && k !== undefined));
  return e;
};
const toScreen = (x, y) => [state.cam.ox + x * state.cam.scale, state.cam.oy - y * state.cam.scale];
const toWorld = (px, py) => [(px - state.cam.ox) / state.cam.scale, (state.cam.oy - py) / state.cam.scale];
const snap = (v) => Math.round(v / SNAP) * SNAP;
const fmt = (v, d = 2) => (Number.isFinite(v) ? (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d) : "∞");
const fmtUtil = (u) => (u > 9.99 ? ">9.99" : u.toFixed(2));
const easeOut = (t) => 1 - (1 - t) ** 3;
const lerp = (a, b, t) => a + (b - a) * t;

function pointerWorld(evt) {
  const r = svg.getBoundingClientRect();
  return toWorld(evt.clientX - r.left, evt.clientY - r.top);
}

function nodeAt(x, y, tolPx = 10) {
  const tol = tolPx / state.cam.scale;
  let best = -1;
  let bestD = Infinity;
  state.model.nodes.forEach((n, i) => {
    const d = Math.hypot(n.x - x, n.y - y);
    if (d < tol && d < bestD) [best, bestD] = [i, d];
  });
  return best;
}

const caseById = (id) => state.model.cases.find((c) => c.id === id);
const comboById = (id) => state.analysis?.combos?.find((c) => c.id === id);

/* ---------- model edits ---------- */

function addNode(x, y) {
  const existing = nodeAt(x, y, 4);
  if (existing >= 0) return existing;
  state.model.nodes.push({ x, y, support: "none", loads: {} });
  return state.model.nodes.length - 1;
}

function addMember(a, b) {
  if (a === b) return;
  const dup = state.model.members.some((m) => (m.a === a && m.b === b) || (m.a === b && m.b === a));
  if (dup) return;
  const last = state.model.members.at(-1);
  const { a: _a, b: _b, ...props } = last ?? { section: "SHS89x6.4" };
  state.model.members.push({ a, b, ...props });
}

function deleteSelection() {
  const sel = state.selection;
  if (!sel) return;
  const { model } = state;
  if (sel.type === "member") {
    model.members.splice(sel.index, 1);
  } else {
    model.nodes.splice(sel.index, 1);
    model.members = model.members
      .filter((m) => m.a !== sel.index && m.b !== sel.index)
      .map((m) => ({ ...m, a: m.a > sel.index ? m.a - 1 : m.a, b: m.b > sel.index ? m.b - 1 : m.b }));
  }
  state.selection = null;
  state.pending = null;
  update();
}

function addLoad(nodeIndex, fx, fy) {
  const n = state.model.nodes[nodeIndex];
  const cur = n.loads[state.activeCase] ?? [0, 0];
  n.loads[state.activeCase] = [cur[0] + fx, cur[1] + fy];
}

/* ---------- camera ---------- */

function fitView() {
  const { nodes } = state.model;
  const r = svg.getBoundingClientRect();
  if (!nodes.length) {
    state.cam = { scale: 60, ox: r.width * 0.15, oy: r.height * 0.7 };
    return;
  }
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = Math.max(maxX - minX, 2);
  const hgt = Math.max(maxY - minY, 2);
  const small = Math.min(r.width, r.height) < 500;
  const padX = small ? 26 : 110;
  const padTop = small ? 92 : 120; // clear the view bar
  const padBottom = small ? 70 : 110;
  const scale = Math.min((r.width - 2 * padX) / w, (r.height - padTop - padBottom) / hgt, 140);
  state.cam = {
    scale,
    ox: r.width / 2 - ((minX + maxX) / 2) * scale,
    oy: padTop + (r.height - padTop - padBottom) / 2 + ((minY + maxY) / 2) * scale,
  };
}

/* ---------- what to draw for a view ---------- */

/** Applied joint loads (no self-weight) for a set of case factors. */
function appliedLoads(factors) {
  return state.model.nodes.map((n) => {
    let fx = 0, fy = 0;
    for (const [id, f] of Object.entries(factors)) {
      const l = n.loads[id];
      if (l) {
        fx += f * l[0];
        fy += f * l[1];
      }
    }
    return [fx, fy];
  });
}

function viewResult() {
  const a = state.analysis;
  if (!a?.ok) return null;
  const v = state.view;
  if (v.type === "case") return a.cases[v.id] ?? null;
  if (v.type === "combo") return comboById(v.id) ?? null;
  return null;
}

/** The frame for the current view: per-member width/colour/label, deformed joints, loads, reactions. */
function computeFrame() {
  const { model, analysis: a, view } = state;
  const members = model.members.map(() => ({ w: 2, cls: "n", label: null, over: false }));
  const frame = { members, deformed: null, deformScale: 1, loads: null, reactions: [], widthNote: "|N|" };
  if (!a?.ok) {
    frame.loads = appliedLoads({ [state.activeCase]: 1 });
    return frame;
  }
  let res;
  if (view.type === "env") {
    frame.widthNote = "utilisation";
    frame.loads = appliedLoads({ [state.activeCase]: 1 });
    a.envelope.members.forEach((m, i) => {
      const N = m.check.mode === "compression" ? m.maxC : m.maxT;
      members[i] = {
        w: 1.5 + 5.5 * Math.min(m.util, 1.2) / 1.2,
        cls: Math.abs(N) < 1e-9 ? "z" : N > 0 ? "t" : "c",
        label: fmtUtil(m.util),
        over: !m.ok,
      };
    });
    // Deformed shape: the serviceability combination with the largest deflection.
    res = comboById(a.envelope.deflection.combo);
  } else {
    res = viewResult();
    if (!res) return frame;
    const factors = view.type === "case" ? { [view.id]: 1 } : res.factors;
    frame.loads = appliedLoads(factors);
    const maxF = Math.max(1e-9, ...res.forces.map(Math.abs));
    res.forces.forEach((f, i) => {
      members[i] = {
        w: 1.5 + 5 * (Math.abs(f) / maxF),
        cls: Math.abs(f) < 1e-9 ? "z" : f > 0 ? "t" : "c",
        label: fmt(f, 1),
        over: false,
      };
    });
    frame.reactions = res.reactions;
  }
  if (res && res.maxDisplacement > 1e-12) {
    const xs = model.nodes.map((n) => n.x);
    const ys = model.nodes.map((n) => n.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
    frame.deformScale = (0.06 * span) / res.maxDisplacement;
    frame.deformed = model.nodes.map((n, i) => [
      n.x + res.displacements[i].dx * frame.deformScale,
      n.y + res.displacements[i].dy * frame.deformScale,
    ]);
  }
  return frame;
}

/** Blend two frames; colours mix in CSS so tension → compression fades instead of snapping. */
function blendFrames(from, to, t) {
  if (!from || from.members.length !== to.members.length) return to;
  const members = to.members.map((m, i) => {
    const f = from.members[i];
    return { ...m, w: lerp(f.w, m.w, t), mix: f.cls !== m.cls ? { from: f.cls, t } : null };
  });
  let deformed = to.deformed;
  if (to.deformed) {
    const base = from.deformed ?? state.model.nodes.map((n) => [n.x, n.y]);
    if (base.length === to.deformed.length) deformed = to.deformed.map((p, i) => [lerp(base[i][0], p[0], t), lerp(base[i][1], p[1], t)]);
  }
  return { ...to, members, deformed };
}

function morphTo(next) {
  const from = state.frame;
  state.frame = next;
  if (reducedMotion.matches || !from) {
    state.tween = null;
    render();
    return;
  }
  state.tween = { from, to: next, start: performance.now() };
  requestAnimationFrame(stepTween);
}
function stepTween(now) {
  const tw = state.tween;
  if (!tw) return;
  const t = Math.min(1, (now - tw.start) / MORPH_MS);
  render(blendFrames(tw.from, tw.to, easeOut(t)));
  if (t < 1) requestAnimationFrame(stepTween);
  else {
    state.tween = null;
    render();
  }
}

/* ---------- drawing ---------- */

function drawGrid(g, w, hgt) {
  const { scale } = state.cam;
  const step = scale >= 30 ? SNAP : 1;
  const [x0, y1] = toWorld(0, 0);
  const [x1, y0] = toWorld(w, hgt);
  for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) {
    const [px] = toScreen(x, 0);
    const major = Math.abs(x - Math.round(x)) < 1e-9;
    el("line", { x1: px, y1: 0, x2: px, y2: hgt, class: major ? "grid-major" : "grid-minor" }, g);
  }
  for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) {
    const [, py] = toScreen(0, y);
    const major = Math.abs(y - Math.round(y)) < 1e-9;
    el("line", { x1: 0, y1: py, x2: w, y2: py, class: major ? "grid-major" : "grid-minor" }, g);
  }
  const [ax, ay] = toScreen(0, 0);
  el("line", { x1: ax, y1: 0, x2: ax, y2: hgt, class: "axis" }, g);
  el("line", { x1: 0, y1: ay, x2: w, y2: ay, class: "axis" }, g);
  const every = scale > 45 ? 1 : scale > 20 ? 2 : 5;
  for (let x = Math.ceil(x0 / every) * every; x <= x1; x += every) {
    const [px] = toScreen(x, 0);
    el("text", { x: px + 3, y: Math.min(Math.max(ay + 12, 12), hgt - 4), class: "axis-label" }, g).textContent = `${x} m`;
  }
}

function arrow(g, x1, y1, x2, y2, cls) {
  el("line", { x1, y1, x2, y2, class: cls }, g);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const s = 7;
  const p = [
    [x2, y2],
    [x2 - s * Math.cos(ang - 0.4), y2 - s * Math.sin(ang - 0.4)],
    [x2 - s * Math.cos(ang + 0.4), y2 - s * Math.sin(ang + 0.4)],
  ];
  el("polygon", { points: p.map((q) => q.join(",")).join(" "), class: `${cls}-head` }, g);
}

function drawSupport(g, px, py, type) {
  if (type === "none") return;
  const s = 11;
  const grp = el("g", type === "rollerX" ? { transform: `rotate(90 ${px} ${py})` } : {}, g);
  el("polygon", { points: `${px},${py} ${px - s},${py + s * 1.5} ${px + s},${py + s * 1.5}`, class: "support" }, grp);
  let base = py + s * 1.5;
  if (type !== "pin") {
    el("circle", { cx: px - s / 2, cy: base + 3.5, r: 3, class: "support" }, grp);
    el("circle", { cx: px + s / 2, cy: base + 3.5, r: 3, class: "support" }, grp);
    base += 7;
  }
  el("line", { x1: px - s - 5, y1: base, x2: px + s + 5, y2: base, class: "support" }, grp);
  for (let i = -s - 3; i <= s + 3; i += 5) {
    el("line", { x1: px + i, y1: base, x2: px + i - 4, y2: base + 5, class: "support-hatch" }, grp);
  }
}

function memberStroke(m) {
  const to = `var(${COLOR_VAR[m.cls]})`;
  if (!m.mix) return to;
  const p = Math.round(m.mix.t * 100);
  return `color-mix(in oklab, ${to} ${p}%, var(${COLOR_VAR[m.mix.from]}))`;
}

function render(frame = state.frame) {
  if (!state.model || !frame) return;
  const r = svg.getBoundingClientRect();
  svg.setAttribute("viewBox", `0 0 ${r.width} ${r.height}`);
  svg.replaceChildren();
  const { model } = state;
  drawGrid(el("g", {}, svg), r.width, r.height);

  // deformed shape
  if (state.showDeformed && frame.deformed) {
    const g = el("g", { class: "deformed-layer" }, svg);
    model.members.forEach((m) => {
      const [x1, y1] = toScreen(...frame.deformed[m.a]);
      const [x2, y2] = toScreen(...frame.deformed[m.b]);
      el("line", { x1, y1, x2, y2, class: "deformed" }, g);
    });
  }
  const ds = frame.deformScale;
  $("deformScale").textContent = ds >= 10 ? Math.round(ds).toLocaleString() : ds.toFixed(1);
  $("widthNote").textContent = frame.widthNote;

  // members
  const gm = el("g", {}, svg);
  const labels = el("g", {}, svg);
  const showLabels = state.cam.scale >= 40 && model.members.length <= 60;
  model.members.forEach((m, i) => {
    const a = model.nodes[m.a], b = model.nodes[m.b];
    const [x1, y1] = toScreen(a.x, a.y);
    const [x2, y2] = toScreen(b.x, b.y);
    const fm = frame.members[i] ?? { w: 2, cls: "n" };
    const sel = state.selection?.type === "member" && state.selection.index === i;
    if (fm.over) el("line", { x1, y1, x2, y2, class: "member-over", "stroke-width": fm.w + 7 }, gm);
    el("line", { x1, y1, x2, y2, class: `member${sel ? " sel" : ""}`, style: `stroke:${memberStroke(fm)}`, "stroke-width": fm.w }, gm);
    el("line", { x1, y1, x2, y2, class: "member-hit", "data-member": i }, gm);
    if (fm.label && showLabels && Math.hypot(x2 - x1, y2 - y1) > 46) {
      el("text", { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 5, "text-anchor": "middle", class: `force-label${fm.over ? " over" : ""}` }, labels).textContent = fm.label;
    }
  });

  // ghost member while drawing
  if (state.tool === "member" && state.pending !== null && state.hover) {
    const a = model.nodes[state.pending];
    const [x1, y1] = toScreen(a.x, a.y);
    const [x2, y2] = toScreen(snap(state.hover[0]), snap(state.hover[1]));
    el("line", { x1, y1, x2, y2, class: "ghost" }, svg);
  }

  // supports, loads, joints
  const gs = el("g", {}, svg);
  const gl = el("g", { class: state.view.type === "env" ? "loads-faint" : "" }, svg);
  const gn = el("g", {}, svg);
  const unstable = state.analysis && !state.analysis.ok ? state.analysis.unstableNode : -1;
  model.nodes.forEach((n, i) => {
    const [px, py] = toScreen(n.x, n.y);
    drawSupport(gs, px, py, n.support);
    const [fx, fy] = frame.loads?.[i] ?? [0, 0];
    const mag = Math.hypot(fx, fy);
    if (mag > 1e-9) {
      const L = 46;
      const ux = fx / mag, uy = -fy / mag; // screen direction
      // Tail at the joint, pointing along the load, so arrows hang clear of the truss.
      arrow(gl, px + ux * 8, py + uy * 8, px + ux * (L + 8), py + uy * (L + 8), "load");
      const t = el("text", { x: px + ux * (L + 14), y: py + uy * (L + 14) + (uy > 0.3 ? 8 : 4), "text-anchor": ux > 0.3 ? "start" : ux < -0.3 ? "end" : "middle", class: "load-label" }, gl);
      t.textContent = state.cam.scale < 30 ? fmt(mag, 1) : `${fmt(mag, 1)} kN`;
    }
    const sel = (state.selection?.type === "node" && state.selection.index === i) || state.pending === i;
    el("circle", { cx: px, cy: py, r: sel ? 6 : 5, class: `node${sel ? " sel" : ""}${unstable === i ? " unstable" : ""}`, "data-node": i }, gn);
    el("text", { x: px + 8, y: py - 7, class: "node-label" }, gn).textContent = i + 1;
  });

  frame.reactions.forEach((rx) => {
    const n = model.nodes[rx.node];
    const [px, py] = toScreen(n.x, n.y);
    const offset = n.support === "rollerX" ? 0 : 30;
    if (Math.abs(rx.ry) > 1e-6) {
      const dir = Math.sign(rx.ry);
      const y0 = py + offset + 30 * dir;
      const side = px + 80 > r.width ? -1 : 1; // keep the label on screen near the right edge
      arrow(gl, px + 22 * side, y0 + 6, px + 22 * side, y0 - 24 * dir + 6, "reaction");
      el("text", { x: px + 28 * side, y: y0 + 4 - 12 * dir, "text-anchor": side < 0 ? "end" : "start", class: "reaction-label" }, gl).textContent = fmt(Math.abs(rx.ry), 1);
    }
    if (Math.abs(rx.rx) > 1e-6) {
      const dir = Math.sign(rx.rx);
      arrow(gl, px - 30 * dir - 18 * dir, py + 22, px - 18 * dir, py + 22, "reaction");
      el("text", { x: px - 30 * dir - 18 * dir, y: py + 36, "text-anchor": "middle", class: "reaction-label" }, gl).textContent = fmt(Math.abs(rx.rx), 1);
    }
  });

  if (state.hover && (state.tool === "node" || state.tool === "member")) {
    const [hx, hy] = toScreen(snap(state.hover[0]), snap(state.hover[1]));
    el("circle", { cx: hx, cy: hy, r: 3, class: "cursor-dot" }, svg);
  }
}

/* ---------- view picker ---------- */

function viewOptions() {
  const a = state.analysis;
  const opts = [{ key: "env", label: "Envelope · all ULS combinations", group: "Design" }];
  for (const c of state.model.cases) opts.push({ key: `case:${c.id}`, label: `${c.id} · ${c.name}`, group: "Load cases (specified)" });
  if (a?.ok) {
    for (const c of a.combos) opts.push({ key: `combo:${c.id}`, label: `${c.id} · ${c.label}`, group: c.type === "ULS" ? "Ultimate (factored)" : "Serviceability" });
  }
  return opts;
}
const viewKey = (v) => (v.type === "env" ? "env" : `${v.type}:${v.id}`);
function parseViewKey(k) {
  if (k === "env") return { type: "env" };
  const [type, id] = k.split(":");
  return { type, id };
}

function renderViewPicker() {
  const sel = $("viewSelect");
  const opts = viewOptions();
  const key = viewKey(state.view);
  const groups = new Map();
  for (const o of opts) {
    if (!groups.has(o.group)) groups.set(o.group, h("optgroup", { label: o.group }));
    groups.get(o.group).append(new Option(o.label, o.key, false, o.key === key));
  }
  sel.replaceChildren(...groups.values());
  sel.value = key;
  const cur = opts.find((o) => o.key === key);
  $("viewKind").textContent = cur?.group ?? "";
}

function setView(v, { animate = true } = {}) {
  state.view = v;
  if (v.type === "case") state.activeCase = v.id;
  renderViewPicker();
  renderPanel();
  if (animate) morphTo(computeFrame());
  else {
    state.frame = computeFrame();
    render();
  }
}

function stepView(dir) {
  const opts = viewOptions().map((o) => o.key);
  const i = opts.indexOf(viewKey(state.view));
  setView(parseViewKey(opts[(i + dir + opts.length) % opts.length]));
}

/* ---------- panel ---------- */

function dl(rows) {
  return rows.flatMap(([k, v, cls]) => [h("dt", { text: k }), h("dd", { text: v, class: cls || undefined })]);
}

function spanOf() {
  const xs = state.model.nodes.map((n) => n.x);
  return xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
}

function renderPanel() {
  const { analysis: a, model, view } = state;
  const status = $("status");
  const det = a.determinacy;
  if (!a.ok) {
    status.className = "status bad";
    status.textContent = a.reason;
  } else {
    const over = a.envelope.members.filter((m) => !m.ok).length;
    const uls = a.combos.filter((c) => c.type === "ULS").length;
    status.className = `status${over ? " warn" : ""}`;
    status.textContent = over
      ? `${over} member${over > 1 ? "s" : ""} fail CSA S16 · ${det.label.toLowerCase()}`
      : `All members pass ${uls} ULS combination${uls === 1 ? "" : "s"} · ${det.label.toLowerCase()}`;
  }

  const rows = [["Joints / members", `${det.joints} / ${det.members}`], ["m + r − 2j", det.degree]];
  if (a.ok) {
    const env = a.envelope;
    const g = env.governing;
    if (view.type === "env" && g) {
      rows.unshift(
        ["Governing member", `#${g.index + 1} ${g.section.short} · ${fmtUtil(g.util)}`, g.ok ? "" : "bad"],
        ["Mode · combination", `${g.check.mode} · ${g.utilCombo ?? "–"}`],
      );
    } else {
      const res = viewResult();
      if (res) {
        const maxT = Math.max(0, ...res.forces);
        const maxC = Math.min(0, ...res.forces);
        rows.unshift(
          ["Max tension", `${fmt(maxT, 2)} kN`],
          ["Max compression", `${fmt(-maxC, 2)} kN`],
          ["Max deflection", `${fmt(res.maxDisplacement * 1000, 2)} mm`],
        );
      }
    }
    const d = env.deflection;
    const span = spanOf();
    rows.push(
      ["Max deflection (SLS)", d.combo ? `${fmt(d.value * 1000, 1)} mm · span/${d.value > 0 ? Math.round(span / d.value).toLocaleString() : "∞"}` : "–", d.value > 0 && span / d.value < 360 ? "bad" : ""],
      ["Steel mass", a.mass >= 1000 ? `${fmt(a.mass / 1000, 2)} t` : `${fmt(a.mass, 0)} kg`],
    );
  }
  $("summary").replaceChildren(...dl(rows));

  renderCases();
  renderCombos();
  renderMemberTable();
  renderReactions();
  renderInspector();
}

function renderCases() {
  const { model, activeCase } = state;
  const list = $("caseList");
  list.replaceChildren(
    ...model.cases.map((c) => {
      const [fx, fy] = caseTotal(model, c.id);
      const active = c.id === activeCase;
      const total = Math.abs(fx) > 1e-9 ? `${fmt(fx, 1)}, ${fmt(fy, 1)}` : fmt(fy, 1);
      return h(
        "li",
        { class: active ? "active" : "" },
        h(
          "button",
          {
            class: "case-row",
            "aria-pressed": String(active),
            title: `Edit loads in case ${c.id} and show its results`,
            onclick: () => setView({ type: "case", id: c.id }),
          },
          h("span", { class: `case-id k-${c.kind}`, text: c.id }),
          h("span", { class: "case-name", text: c.name }),
          h("span", { class: "case-total", text: `${total} kN${c.selfWeight ? " + SW" : ""}` }),
        ),
      );
    })
  );

  // Editor for the active case.
  const c = caseById(activeCase);
  const ed = $("caseEditor");
  ed.replaceChildren();
  if (c) {
    const name = h("input", { type: "text", value: c.name, maxlength: 60, "aria-label": `Name of case ${c.id}` });
    name.addEventListener("input", () => {
      c.name = name.value;
      renderViewPicker();
      saveToHash();
      for (const s of list.querySelectorAll(".active .case-name")) s.textContent = c.name;
    });
    ed.append(name);
    if (c.kind === "D") {
      const box = h("input", { type: "checkbox", id: "selfWeight", checked: c.selfWeight });
      box.addEventListener("change", () => {
        c.selfWeight = box.checked;
        update();
      });
      ed.append(h("label", { class: "check", for: "selfWeight" }, box, " Include self-weight"));
    }
    if (model.cases.length > 1) {
      ed.append(h("button", { class: "link danger", text: `Delete ${c.id}`, onclick: () => deleteCase(c.id) }));
    }
  }
  const add = $("caseAdd");
  add.replaceChildren(
    ...["D", "L", "S", "W"].map((k) =>
      h("button", { text: `+ ${KINDS[k].name}`, disabled: model.cases.length >= MAX_CASES, onclick: () => addCase(k) })
    )
  );
}

function addCase(kind) {
  const id = nextCaseId(state.model.cases, kind);
  state.model.cases.push({ id, kind, name: KINDS[kind].name, ...(kind === "D" ? { selfWeight: false } : {}) });
  const order = "DLSW";
  state.model.cases.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || x.id.localeCompare(y.id, "en", { numeric: true }));
  state.view = { type: "case", id };
  state.activeCase = id;
  update();
}

function deleteCase(id) {
  state.model.cases = state.model.cases.filter((c) => c.id !== id);
  for (const n of state.model.nodes) delete n.loads[id];
  state.activeCase = state.model.cases[0].id;
  state.view = { type: "env" };
  update();
}

function renderCombos() {
  const a = state.analysis;
  const box = $("comboList");
  if (!a.ok) {
    box.replaceChildren();
    $("comboCount").textContent = "";
    return;
  }
  const uls = a.combos.filter((c) => c.type === "ULS").length;
  $("comboCount").textContent = `${uls} ULS · ${a.combos.length - uls} SLS`;
  const governing = new Set(a.envelope.members.map((m) => m.utilCombo));
  box.replaceChildren(
    ...a.combos.map((c) =>
      h(
        "li",
        {},
        h(
          "button",
          {
            class: "combo-row",
            "aria-pressed": String(state.view.type === "combo" && state.view.id === c.id),
            onclick: () => setView({ type: "combo", id: c.id }),
            title: c.rule,
          },
          h("span", { class: "combo-id", text: c.id }),
          h("span", { text: c.label }),
          governing.has(c.id) ? h("span", { class: "combo-gov", text: "governs" }) : null,
        )
      )
    )
  );
}

function utilBar(u, ok) {
  const bar = h("span", { class: `ubar${ok ? "" : " bad"}`, "aria-hidden": "true" }, h("i"));
  bar.firstChild.style.width = `${Math.min(u, 1) * 100}%`;
  return bar;
}

function renderMemberTable() {
  const { analysis: a, model } = state;
  const res = viewResult();
  $("nHead").textContent = state.view.type === "env" ? "N gov" : "N";
  const tbody = $("members").querySelector("tbody");
  tbody.replaceChildren(
    ...model.members.map((m, i) => {
      const env = a.ok ? a.envelope.members[i] : null;
      let N = null;
      if (res) N = res.forces[i];
      else if (env) N = env.check.mode === "compression" ? env.maxC : env.maxT;
      const sec = memberSection(m);
      const cls = N === null || Math.abs(N) < 1e-9 ? "" : N > 0 ? "t" : "c";
      const tr = h(
        "tr",
        { class: state.selection?.type === "member" && state.selection.index === i ? "sel" : "", onclick: () => select({ type: "member", index: i }) },
        h("td", { text: `${i + 1}` }),
        h("td", { class: "sec", text: sec.short }),
        h("td", { class: cls, text: N === null ? "–" : fmt(N, 1) }),
        h("td", { class: env && !env.ok ? "bad" : "" }, env ? h("span", { class: "ucell" }, utilBar(env.util, env.ok), fmtUtil(env.util)) : "–"),
      );
      return tr;
    })
  );
}

function renderReactions() {
  const a = state.analysis;
  const rbody = $("reactions").querySelector("tbody");
  let rows = [];
  if (a.ok) {
    const res = viewResult();
    if (res) rows = res.reactions.map((r) => [r.node, r.rx, r.ry, ""]);
    else {
      // Envelope: for each support, the ULS combination with the largest resultant.
      const uls = a.combos.filter((c) => c.type === "ULS");
      rows = (uls[0]?.reactions ?? []).map((_, k) => {
        let best = null;
        for (const c of uls) {
          const r = c.reactions[k];
          if (!best || Math.hypot(r.rx, r.ry) > Math.hypot(best[1], best[2])) best = [r.node, r.rx, r.ry, c.id];
        }
        return best;
      });
    }
  }
  $("rHead").textContent = state.view.type === "env" ? "Combo" : "";
  rbody.replaceChildren(
    ...rows.map(([node, rx, ry, combo]) =>
      h("tr", { onclick: () => select({ type: "node", index: node }) }, h("td", { text: `${node + 1}` }), h("td", { text: fmt(rx, 2) }), h("td", { text: fmt(ry, 2) }), h("td", { class: "mute", text: combo }))
    )
  );
}

/* ---------- inspector ---------- */

function field(parent, label, input) {
  const id = `f-${label.replace(/\W+/g, "")}`;
  input.id = id;
  parent.append(h("label", { for: id, text: label }), input);
  return input;
}
function numberInput(value, step, onChange) {
  const i = h("input", { type: "number", step, inputmode: "decimal" });
  i.value = Number(value.toFixed(4));
  i.addEventListener("input", () => {
    const v = parseFloat(i.value);
    if (Number.isFinite(v)) onChange(v);
  });
  return i;
}
function selectInput(options, value, onChange) {
  const s = h("select");
  for (const [v, label] of options) s.add(new Option(label, v, false, v === value));
  s.addEventListener("change", () => onChange(s.value));
  return s;
}
function sectionSelect(m, onChange) {
  const s = h("select");
  for (const [shape, label] of SECTION_GROUPS) {
    const g = h("optgroup", { label });
    for (const sec of Object.values(SECTIONS).filter((x) => x.shape === shape)) {
      g.append(new Option(`${sec.label} · ${fmt(sec.mass, 1)} kg/m`, sec.key, false, sec.key === m.section));
    }
    s.append(g);
  }
  s.append(h("optgroup", { label: "Other materials" }, new Option("Generic: material + area", "", false, !m.section)));
  s.addEventListener("change", () => onChange(s.value));
  return s;
}

/** A short hand-calc sheet for one member: the S16 equations with numbers substituted. */
function calcSheet(i) {
  const a = state.analysis;
  const env = a.envelope.members[i];
  const s = env.section;
  const L = env.length;
  const c = checkMember(s, L, env.maxC < 0 ? env.maxC : -1);
  const t = checkMember(s, L, Math.max(env.maxT, 1));
  const comboLabel = (id) => (id ? `${id} ${comboById(id).label}` : "");
  const generic = s.shape === "generic";
  const slender = (L * 1000) / s.r;
  const rows = [
    ["λ", `KL/r ${fmt(slender, 1)}, Fy ${s.Fy}`, fmt(c.lambda, 3)],
    ["Cr", `φAFy(1+λ²ⁿ)^−1/n`, `${fmt(c.Cr, 1)} kN`],
    ["Tr", `φAFy`, `${fmt(t.Tr, 1)} kN`],
  ];
  if (env.maxC < -1e-9) rows.push(["Cf", comboLabel(env.maxCCombo), `${fmt(-env.maxC, 1)} kN`], ["Cf/Cr", "", fmtUtil(-env.maxC / c.Cr), -env.maxC / c.Cr > 1]);
  if (env.maxT > 1e-9) rows.push(["Tf", comboLabel(env.maxTCombo), `${fmt(env.maxT, 1)} kN`], ["Tf/Tr", "", fmtUtil(env.maxT / t.Tr), env.maxT / t.Tr > 1]);
  const compression = env.maxC < -1e-9;
  const lim = compression ? SLENDERNESS_LIMIT.compression : SLENDERNESS_LIMIT.tension;
  rows.push([compression ? "KL/r" : "L/r", `≤ ${lim}, S16 10.4.2`, `${fmt(slender, 0)} ${slender <= lim ? "✓" : "✗"}`, slender > lim]);
  const box = h("div", { class: "calc", role: "group", "aria-label": `Design check for member ${i + 1}` },
    h("div", { class: "calc-head" },
      h("strong", { text: `${s.label}${generic ? "" : ` · ${s.grade}`}` }),
      h("span", { text: `${fmt(s.mass, 1)} kg/m` }),
      h("span", { class: "props", text: `A ${fmt(s.A, 0)} mm² · r ${fmt(s.r, 1)} mm · L ${fmt(L, 2)} m · φ ${PHI}` })));
  for (const [k, v, r, bad] of rows) {
    box.append(h("span", { class: "ck", text: k }), h("span", { class: "cv", text: v }), h("span", { class: `cr${bad ? " bad" : ""}`, text: r }));
  }
  if (generic) box.append(h("p", { class: "calc-note", text: "Generic material: S16 column curve with the material's Fy and E, solid round bar for r. Indicative only." }));
  return box;
}

let inspectorKey = "";
function renderInspector() {
  const sel = state.selection;
  const box = $("inspector");
  if (!sel) {
    box.hidden = true;
    inspectorKey = "";
    return;
  }
  // Rebuild only when the selected item changes so typing keeps focus.
  const key = `${sel.type}:${sel.index}:${state.model.nodes.length}:${state.model.members.length}:${state.activeCase}`;
  const typing = box.contains(document.activeElement) && document.activeElement.matches("input");
  if (key === inspectorKey && typing) {
    const calc = box.querySelector(".calc");
    if (calc && state.analysis.ok && sel.type === "member") calc.replaceWith(calcSheet(sel.index));
    return;
  }
  inspectorKey = key;
  box.hidden = false;
  const body = $("inspectorBody");
  body.replaceChildren();
  const live = (fn) => (v) => {
    fn(v);
    update();
  };

  if (sel.type === "node") {
    const n = state.model.nodes[sel.index];
    $("inspectorTitle").textContent = `Joint ${sel.index + 1}`;
    field(body, "x (m)", numberInput(n.x, 0.5, live((v) => (n.x = v))));
    field(body, "y (m)", numberInput(n.y, 0.5, live((v) => (n.y = v))));
    field(body, "Support", selectInput(SUPPORT_CYCLE.map((s) => [s, SUPPORT_LABEL[s]]), n.support, live((v) => (n.support = v))));
    const id = state.activeCase;
    const cur = () => n.loads[id] ?? [0, 0];
    body.append(h("p", { class: "sub", text: `Load in case ${id} · ${caseById(id)?.name ?? ""}` }));
    field(body, `Fx ${id} (kN)`, numberInput(cur()[0], 1, live((v) => (n.loads[id] = [v, cur()[1]]))));
    field(body, `Fy ${id} (kN)`, numberInput(cur()[1], 1, live((v) => (n.loads[id] = [cur()[0], v]))));
    const others = Object.entries(n.loads).filter(([k, l]) => k !== id && (l[0] || l[1]));
    if (others.length) {
      body.append(h("p", { class: "sub other", text: others.map(([k, l]) => `${k} ${fmt(l[0], 1)}, ${fmt(l[1], 1)}`).join(" · ") }));
    }
  } else {
    const m = state.model.members[sel.index];
    $("inspectorTitle").textContent = `Member ${sel.index + 1} · joints ${m.a + 1}–${m.b + 1}`;
    field(body, "Section", sectionSelect(m, (v) => {
      if (v) {
        m.section = v;
        delete m.material;
        delete m.area;
      } else {
        delete m.section;
        m.material = "steel";
        m.area = Math.round(memberSection({ section: undefined, material: "steel", area: 4000 }).A);
      }
      inspectorKey = "";
      update();
    }));
    if (!m.section) {
      field(body, "Material", selectInput(Object.entries(MATERIALS).map(([k, v]) => [k, `${v.name} (E ${v.E} GPa)`]), m.material, live((v) => (m.material = v))));
      field(body, "Area (mm²)", numberInput(m.area, 50, live((v) => (m.area = Math.max(v, 1)))));
    }
    if (state.analysis.ok) body.append(calcSheet(sel.index));
    body.append(
      h("div", { class: "row-actions" },
        h("button", {
          text: "Apply section to all members",
          onclick: () => {
            const { a: _a, b: _b, ...props } = m;
            state.model.members = state.model.members.map((o) => ({ a: o.a, b: o.b, ...props }));
            update();
          },
        }))
    );
  }
  body.append(h("div", { class: "row-actions" }, h("button", { class: "danger", text: "Delete", onclick: deleteSelection })));
}

/* ---------- update loop ---------- */

function update() {
  state.analysis = analyse(state.model);
  if (state.view.type === "case" && !caseById(state.view.id)) state.view = { type: "env" };
  if (state.view.type === "combo" && !comboById(state.view.id)) state.view = { type: "env" };
  if (!caseById(state.activeCase)) state.activeCase = state.model.cases[0]?.id;
  state.tween = null;
  state.frame = computeFrame();
  render();
  renderViewPicker();
  renderPanel();
  saveToHash();
}

function select(sel) {
  state.selection = sel;
  update();
}

function setTool(tool) {
  state.tool = tool;
  state.pending = null;
  document.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === tool)));
  $("hint").textContent = HINTS[tool];
  render();
}

/* ---------- persistence ---------- */

let hashTimer;
function saveToHash() {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => history.replaceState(null, "", `#t=${encodeModel(state.model)}`), 250);
}

/* ---------- input ---------- */

svg.addEventListener("pointerdown", (evt) => {
  if (evt.button === 1) {
    state.drag = { type: "pan", sx: evt.clientX, sy: evt.clientY, ox: state.cam.ox, oy: state.cam.oy };
    svg.setPointerCapture(evt.pointerId);
    return;
  }
  if (evt.button !== 0) return;
  const [wx, wy] = pointerWorld(evt);
  const t = evt.target;
  const hitNode = t.dataset?.node !== undefined ? +t.dataset.node : nodeAt(wx, wy);
  const hitMember = t.dataset?.member !== undefined ? +t.dataset.member : -1;
  svg.setPointerCapture(evt.pointerId);
  svg.focus({ preventScroll: true });

  switch (state.tool) {
    case "select":
      if (hitNode >= 0) {
        state.selection = { type: "node", index: hitNode };
        state.drag = { type: "node", index: hitNode };
      } else if (hitMember >= 0) {
        state.selection = { type: "member", index: hitMember };
      } else {
        state.selection = null;
        state.drag = { type: "pan", sx: evt.clientX, sy: evt.clientY, ox: state.cam.ox, oy: state.cam.oy };
      }
      break;
    case "node":
      state.selection = { type: "node", index: hitNode >= 0 ? hitNode : addNode(snap(wx), snap(wy)) };
      break;
    case "member": {
      const idx = hitNode >= 0 ? hitNode : addNode(snap(wx), snap(wy));
      if (state.pending === null) state.pending = idx;
      else {
        addMember(state.pending, idx);
        state.pending = idx;
      }
      break;
    }
    case "support":
      if (hitNode >= 0) {
        const n = state.model.nodes[hitNode];
        n.support = SUPPORT_CYCLE[(SUPPORT_CYCLE.indexOf(n.support) + 1) % SUPPORT_CYCLE.length];
        state.selection = { type: "node", index: hitNode };
      }
      break;
    case "load":
      if (hitNode >= 0) {
        addLoad(hitNode, 0, -10);
        state.selection = { type: "node", index: hitNode };
        inspectorKey = "";
      }
      break;
  }
  update();
});

svg.addEventListener("pointermove", (evt) => {
  const [wx, wy] = pointerWorld(evt);
  state.hover = [wx, wy];
  const d = state.drag;
  if (d?.type === "node") {
    const n = state.model.nodes[d.index];
    const [nx, ny] = [snap(wx), snap(wy)];
    if (nx !== n.x || ny !== n.y) {
      n.x = nx;
      n.y = ny;
      inspectorKey = "";
      update();
    }
    return;
  }
  if (d?.type === "pan") {
    state.cam.ox = d.ox + evt.clientX - d.sx;
    state.cam.oy = d.oy + evt.clientY - d.sy;
  }
  if (d?.type === "pan" || state.tool === "member" || state.tool === "node") render();
});

svg.addEventListener("pointerup", () => (state.drag = null));
svg.addEventListener("pointerleave", () => {
  state.hover = null;
  if (!state.drag) render();
});

svg.addEventListener(
  "wheel",
  (evt) => {
    evt.preventDefault();
    const r = svg.getBoundingClientRect();
    const px = evt.clientX - r.left;
    const py = evt.clientY - r.top;
    const [wx, wy] = toWorld(px, py);
    const factor = Math.exp(-evt.deltaY * 0.0015);
    state.cam.scale = Math.min(Math.max(state.cam.scale * factor, 8), 400);
    state.cam.ox = px - wx * state.cam.scale;
    state.cam.oy = py + wy * state.cam.scale;
    render();
  },
  { passive: false }
);

const KEY_TOOLS = { v: "select", j: "node", m: "member", s: "support", l: "load" };
document.addEventListener("keydown", (evt) => {
  if (evt.target.matches?.("input, select, textarea") || evt.metaKey || evt.ctrlKey || evt.altKey) return;
  const k = evt.key.toLowerCase();
  if (KEY_TOOLS[k]) setTool(KEY_TOOLS[k]);
  else if (k === "[" || k === "]") stepView(k === "]" ? 1 : -1);
  else if (k === "e") setView({ type: "env" });
  else if (k === "escape") {
    state.pending = null;
    state.selection = null;
    update();
  } else if (k === "delete" || k === "backspace") {
    evt.preventDefault();
    deleteSelection();
  } else if (k === "f") {
    fitView();
    render();
  }
});

document.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
$("viewSelect").addEventListener("change", (e) => setView(parseViewKey(e.target.value)));
$("viewPrev").addEventListener("click", () => stepView(-1));
$("viewNext").addEventListener("click", () => stepView(1));

const presetSel = $("preset");
presetSel.add(new Option("Load preset…", "", true, true));
for (const [k, p] of Object.entries(PRESETS)) presetSel.add(new Option(p.label, k));
presetSel.addEventListener("change", () => {
  if (!presetSel.value) return;
  loadModel(buildPreset(presetSel.value));
  presetSel.value = "";
});

$("showDeformed").addEventListener("change", (e) => {
  state.showDeformed = e.target.checked;
  render();
});

$("share").addEventListener("click", async () => {
  history.replaceState(null, "", `#t=${encodeModel(state.model)}`);
  const btn = $("share");
  try {
    await navigator.clipboard.writeText(location.href);
    btn.textContent = "Link copied";
  } catch {
    btn.textContent = "Copy URL from address bar";
  }
  setTimeout(() => (btn.textContent = "Share"), 1600);
});

$("export").addEventListener("click", () => {
  const a = state.analysis;
  const data = {
    model: state.model,
    analysis: a.ok
      ? {
          combinations: a.combos.map(({ id, type, label, rule, forces, reactions, maxDisplacement }) => ({ id, type, label, rule, memberForces: forces, reactions, maxDisplacement })),
          envelope: a.envelope.members.map((m) => ({ member: m.index + 1, section: m.section.label, maxTension: m.maxT, maxTensionCombo: m.maxTCombo, maxCompression: m.maxC, maxCompressionCombo: m.maxCCombo, utilisation: m.util, governingCombo: m.utilCombo, mode: m.check.mode, ok: m.ok })),
          steelMassKg: a.mass,
        }
      : { error: a.reason },
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "truss.json";
  link.click();
  URL.revokeObjectURL(link.href);
});

const root = document.documentElement;
try {
  const saved = localStorage.getItem("truss-theme");
  if (saved) root.dataset.theme = saved;
} catch {}
$("theme").addEventListener("click", () => {
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("truss-theme", root.dataset.theme); } catch {}
  render();
});

new ResizeObserver(() => render()).observe(svg);

function loadModel(model) {
  state.model = model;
  state.selection = null;
  state.pending = null;
  state.activeCase = model.cases[0]?.id;
  state.view = { type: "env" };
  state.frame = null;
  fitView();
  update();
}

/* ---------- boot ---------- */

let initial = null;
const hashMatch = location.hash.match(/^#t=(.+)$/);
if (hashMatch) {
  try { initial = decodeModel(hashMatch[1]); } catch { initial = null; }
}
setTool("select");
loadModel(initial ?? buildPreset("pratt"));
// A version-1 link had one set of loads: open it on that case so its numbers read as before.
if (initial && isLegacyLink(hashMatch[1])) setView({ type: "case", id: "L" }, { animate: false });
