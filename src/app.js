import { analyse, MATERIALS, memberSection, supportTypesFor, dimOf, dispLength } from "./solver.js";
import { SECTIONS, SECTION_GROUPS, checkMember, SLENDERNESS_LIMIT, PHI, flexure } from "./sections.js";
import { momentAt, shearAt, axialAt, peakMoment, deflectedPoints } from "./frame.js";
import { KINDS, nextCaseId, caseTotal } from "./loads.js";
import { PRESETS, buildPreset } from "./presets.js";
import { decodeModel, encodeModel, isLegacyLink } from "./link.js";
import { History, revisionLetter } from "./history.js";
import { describeChange } from "./revisions.js";
import { sizeMembers, liveDeflection, sizingGroups, groupSummary, spanOf as designSpan } from "./optimise.js";
import { groupByRole, ungroup } from "./roles.js";
import { startTour, refreshTour, tourActive } from "./tour.js";
import { reportHtml } from "./report.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const SNAP = 0.5; // m
const MORPH_MS = 320;
const MAX_CASES = 8;
const SUPPORT_LABEL = {
  none: "Free", pin: "Pin", rollerY: "Roller (vertical reaction)", rollerX: "Roller (x reaction)",
  rollerZ: "Roller (z reaction)", guideX: "Guide sliding along x", guideZ: "Guide sliding along z",
  fixed: "Fixed (holds rotation)",
};
const SUPPORT_LABEL_2D = { ...SUPPORT_LABEL, rollerX: "Roller (horizontal reaction)" };
const supportCycle = () => supportTypesFor(state.model); // click order: free → pin → rollers (guides in 3D, fixed in a frame)
const FAMILY_LABEL = { square: "Square HSS", round: "Round HSS", bar: "Round bar" };
const HINTS_3D = {
  select: "Drag to orbit · Shift-drag to pan · scroll to zoom · 1–4 views · [ ] step through results",
  node: "In a space truss, add joints from the inspector: select a joint, then Add joint",
  member: "Click two joints to connect them · Esc to stop",
  support: "Click a joint to cycle: free → pin → roller → guides along x and z",
  load: "Click a joint to add 10 kN downward to the active load case",
};
const HINTS = {
  select: "Drag joints to move · drag empty space to pan · scroll to zoom · [ ] step through results",
  node: "Click to place a joint (snaps to 0.5 m)",
  member: "Click two joints to connect them · click empty space to add and connect a joint · Esc to stop",
  support: "Click a joint to cycle: free → pin → roller (vertical) → roller (horizontal)",
  load: "Click a joint to add 10 kN downward to the active load case",
};
const HINTS_FRAME = {
  ...HINTS,
  support: "Click a joint to cycle: free → pin → roller (vertical) → roller (horizontal) → fixed",
  load: "Click a joint for 10 kN, or a member for 5 kN/m downward, in the active load case",
};
const DIAGRAMS = { M: "Moment", V: "Shear", N: "Axial", off: "Off" };
const DIAGRAM_UNIT = { M: "kN·m", V: "kN", N: "kN" };
const DIAGRAM_PX = 54; // the largest ordinate on the sheet, px
const DIAGRAM_SAMPLES = 32;
const COMMIT_IDLE_MS = 500; // typing and stepping inputs settle into one revision
const TOUR_KEY = "truss-tour-v1";
const COLOR_VAR = { t: "--tension", c: "--compression", z: "--zero", n: "--zero", f: "--ink" };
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
  orbit: { yaw: -0.62, pitch: 0.5, cx: 0, cy: 0, cz: 0 }, // space trusses: orientation about the model centre
  orbitTween: null,
  highlight: null, // Set of member indices to underline (sizing group hover)
  showDeformed: true,
  diagram: "M", // frames: which internal force to draw along the members
  frame: null, // what the drawing shows now
  tween: null, // { from, to, start }
};
const revs = new History(120);
const isPhone = () => matchMedia("(max-width: 900px)").matches;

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
const is3D = () => state.model?.dim === 3;
const isFrame = () => !!state.model?.frame;

/*
 * Space trusses are drawn as an orthographic projection: yaw about the
 * vertical y axis, then pitch (elevation) about the screen's horizontal axis.
 * rotate() returns [right, up, toward the viewer] in metres about the model
 * centre; project() turns that into sheet pixels plus a depth for sorting.
 */
const ORIENTS = {
  iso: { yaw: -0.62, pitch: 0.5, label: "Iso", key: "1" },
  front: { yaw: 0, pitch: 0, label: "Front", key: "2" },
  side: { yaw: -Math.PI / 2, pitch: 0, label: "Side", key: "3" },
  plan: { yaw: 0, pitch: Math.PI / 2, label: "Plan", key: "4" },
};
function rotate(x, y, z, o = state.orbit) {
  const dx = x - o.cx, dy = y - o.cy, dz = z - o.cz;
  const cy = Math.cos(o.yaw), sy = Math.sin(o.yaw);
  const cp = Math.cos(o.pitch), sp = Math.sin(o.pitch);
  const x1 = dx * cy + dz * sy;
  const z1 = -dx * sy + dz * cy;
  return [x1, dy * cp - z1 * sp, z1 * cp + dy * sp];
}
/** Sheet position [px, py, depth] of a model point, plane or space. */
function project(x, y, z = 0) {
  if (!is3D()) return [...toScreen(x, y), 0];
  const [r, u, d] = rotate(x, y, z);
  return [state.cam.ox + r * state.cam.scale, state.cam.oy - u * state.cam.scale, d];
}
const projectNode = (n) => project(n.x, n.y, n.z ?? 0);
const projectArr = (p) => project(p[0], p[1], p[2] ?? 0);
/** Screen direction (unit, y down) of a model-space vector at a point. */
function screenDir(n, v) {
  const [x0, y0] = projectNode(n);
  const [x1, y1] = project(n.x + v[0], n.y + v[1], (n.z ?? 0) + (v[2] ?? 0));
  const L = Math.hypot(x1 - x0, y1 - y0);
  return L < 1e-9 ? [0, 0] : [(x1 - x0) / L, (y1 - y0) / L];
}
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

/** Nearest joint to a sheet point, in pixels; used for space trusses where world picking is ambiguous. */
function nodeAtScreen(px, py, tolPx = 12) {
  let best = -1;
  let bestD = tolPx;
  state.model.nodes.forEach((n, i) => {
    const [x, y] = projectNode(n);
    const d = Math.hypot(x - px, y - py);
    if (d < bestD) [best, bestD] = [i, d];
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
  state.model.members.push({ a, b, ...sectionProps(state.model.members.at(-1) ?? { section: isFrame() ? "SHS152x8" : "SHS89x6.4" }) });
}

/** The section of a member without its ends, loads or hinges (what "same section as" means). */
function sectionProps(m) {
  if (m.section) return { section: m.section, ...(m.group !== undefined ? { group: m.group } : {}) };
  return { material: m.material, area: m.area };
}

/** Frames: add a uniform load (kN/m, global) to a member in the active case. */
function addMemberLoad(i, wx, wy) {
  const m = state.model.members[i];
  const cur = m.loads?.[state.activeCase] ?? [0, 0];
  (m.loads ??= {})[state.activeCase] = [cur[0] + wx, cur[1] + wy];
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
  const cur = n.loads[state.activeCase] ?? (is3D() ? [0, 0, 0] : [0, 0]);
  const next = cur.slice();
  next[0] += fx;
  next[1] += fy;
  n.loads[state.activeCase] = next;
}

/** Space trusses: a new joint 1 m along x from the selected one, ready to type coordinates into. */
function addJointNear(i) {
  const n = state.model.nodes[i];
  state.model.nodes.push({ x: n.x + 1, y: n.y, z: n.z ?? 0, support: "none", loads: {} });
  state.selection = { type: "node", index: state.model.nodes.length - 1 };
  inspectorKey = "";
  update();
}

/* ---------- camera ---------- */

/** Sheet margins that keep the drawing clear of the view bar, revision block, legend and title block. */
function sheetPads(r) {
  const small = Math.min(r.width, r.height) < 500;
  // Frames need room beside the members for diagrams and distributed-load arrows.
  const extra = isFrame() ? (small ? 26 : 50) : 0;
  return {
    padX: (small ? 34 : 120) + extra,
    padTop: (small ? 104 : 150) + extra / 2,
    padBottom: (small ? 84 : r.width > 760 ? 160 : 190) + extra / 2,
  };
}

/** Camera that fits a space truss for an orientation, without applying it. */
function fitCam3(orbit) {
  const { nodes } = state.model;
  const r = svg.getBoundingClientRect();
  const pts = nodes.map((n) => rotate(n.x, n.y, n.z ?? 0, orbit));
  const xs = pts.map((p) => p[0]), us = pts.map((p) => p[1]);
  const [minX, maxX, minU, maxU] = [Math.min(...xs), Math.max(...xs), Math.min(...us), Math.max(...us)];
  const pads = sheetPads(r);
  const { padX, padBottom } = pads;
  const padTop = pads.padTop + 40; // the view-direction strip sits under the result picker
  const scale = Math.min((r.width - 2 * padX) / Math.max(maxX - minX, 2), (r.height - padTop - padBottom) / Math.max(maxU - minU, 2), 140);
  return {
    scale,
    ox: r.width / 2 - ((minX + maxX) / 2) * scale,
    oy: padTop + (r.height - padTop - padBottom) / 2 + ((minU + maxU) / 2) * scale,
  };
}

function fitView() {
  const { nodes } = state.model;
  const r = svg.getBoundingClientRect();
  if (is3D() && nodes.length) {
    const ax = (k) => nodes.map((n) => n[k] ?? 0);
    const mid = (v) => (Math.min(...v) + Math.max(...v)) / 2;
    Object.assign(state.orbit, { cx: mid(ax("x")), cy: mid(ax("y")), cz: mid(ax("z")) });
    state.cam = fitCam3(state.orbit);
    return;
  }
  if (!nodes.length) {
    state.cam = { scale: 60, ox: r.width * 0.15, oy: r.height * 0.7 };
    return;
  }
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = Math.max(maxX - minX, 2);
  const hgt = Math.max(maxY - minY, 2);
  const { padX, padTop, padBottom } = sheetPads(r);
  const scale = Math.min((r.width - 2 * padX) / w, (r.height - padTop - padBottom) / hgt, 140);
  state.cam = {
    scale,
    ox: r.width / 2 - ((minX + maxX) / 2) * scale,
    oy: padTop + (r.height - padTop - padBottom) / 2 + ((minY + maxY) / 2) * scale,
  };
}

/** Turn a space truss to a named orientation, easing yaw, pitch and the fit together. */
function setOrient(key, { animate = true } = {}) {
  if (!is3D()) return;
  const o = ORIENTS[key];
  const target = { ...state.orbit, yaw: o.yaw, pitch: o.pitch };
  const cam = fitCam3(target);
  // Take the short way round.
  let yaw0 = state.orbit.yaw;
  while (yaw0 - target.yaw > Math.PI) yaw0 -= 2 * Math.PI;
  while (target.yaw - yaw0 > Math.PI) yaw0 += 2 * Math.PI;
  const from = { yaw: yaw0, pitch: state.orbit.pitch, ...state.cam };
  const to = { yaw: target.yaw, pitch: target.pitch, ...cam };
  renderOrientPicker(key);
  if (!animate || reducedMotion.matches) {
    Object.assign(state.orbit, { yaw: to.yaw, pitch: to.pitch });
    state.cam = cam;
    render();
    return;
  }
  const start = performance.now();
  state.orbitTween = start;
  const step = (now) => {
    if (state.orbitTween !== start) return;
    const t = easeOut(Math.min(1, (now - start) / 420));
    state.orbit.yaw = lerp(from.yaw, to.yaw, t);
    state.orbit.pitch = lerp(from.pitch, to.pitch, t);
    state.cam = { scale: lerp(from.scale, to.scale, t), ox: lerp(from.ox, to.ox, t), oy: lerp(from.oy, to.oy, t) };
    render();
    if (t < 1) requestAnimationFrame(step);
    else state.orbitTween = null;
  };
  requestAnimationFrame(step);
}

function renderOrientPicker(active = null) {
  const box = $("orient");
  box.hidden = !is3D();
  for (const b of box.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.orient === active));
}

/* ---------- what to draw for a view ---------- */

/** Applied joint loads (no self-weight) for a set of case factors. */
function appliedLoads(factors) {
  const dim = dimOf(state.model);
  return state.model.nodes.map((n) => {
    const out = new Array(dim).fill(0);
    for (const [id, f] of Object.entries(factors)) {
      const l = n.loads[id];
      if (l) for (let k = 0; k < dim; k++) out[k] += f * (l[k] ?? 0);
    }
    return out;
  });
}

/** Applied member loads (kN/m, global, no self-weight) for a set of case factors: frames only. */
function appliedMemberLoads(factors) {
  return state.model.members.map((m) => {
    const out = [0, 0];
    for (const [id, f] of Object.entries(factors)) {
      const w = m.loads?.[id];
      if (w) for (let k = 0; k < 2; k++) out[k] += f * (w[k] ?? 0);
    }
    return out;
  });
}

const DIAGRAM_FN = { M: momentAt, V: shearAt, N: axialAt };

/**
 * Frames: the internal-force diagram, distributed loads and curved deflected
 * shape for a frame (the drawing state). In the envelope the diagram is the
 * max and min over every ultimate combination at each point.
 */
function frameExtras(frame, viewRes, deformRes) {
  const { model, analysis: a, view } = state;
  const props = a.props;
  const factors = view.type === "combo" ? viewRes?.factors ?? {} : { [view.type === "case" ? view.id : state.activeCase]: 1 };
  frame.memberLoads = appliedMemberLoads(factors);
  const q = state.diagram;
  frame.diagramKind = q;
  if (q !== "off") {
    const fn = DIAGRAM_FN[q];
    const S = DIAGRAM_SAMPLES;
    const sample = (m, L) => Array.from({ length: S + 1 }, (_, k) => fn(m, (L * k) / S));
    if (view.type === "env") {
      const uls = a.combos.filter((c) => c.type === "ULS");
      if (uls.length) {
        frame.diagram = props.map((p, i) => {
          const hi = new Array(S + 1).fill(-Infinity);
          const lo = new Array(S + 1).fill(Infinity);
          for (const cb of uls) sample(cb.members[i], p.L).forEach((v, k) => {
            hi[k] = Math.max(hi[k], v);
            lo[k] = Math.min(lo[k], v);
          });
          // An envelope that never changes sign is one curve; otherwise both.
          return lo.every((v, k) => Math.abs(v - hi[k]) < 1e-9) ? [hi] : [hi.map((v) => Math.max(v, 0)), lo.map((v) => Math.min(v, 0))];
        });
      }
    } else if (viewRes) {
      frame.diagram = props.map((p, i) => [sample(viewRes.members[i], p.L)]);
    }
    if (frame.diagram) frame.diagramMax = Math.max(1e-9, ...frame.diagram.flat(2).map(Math.abs));
  }
  if (deformRes && frame.deformed) {
    const k = frame.deformScale;
    frame.curves = props.map((p, i) => {
      const A = model.nodes[model.members[i].a];
      return deflectedPoints(deformRes.members[i], p, 16).map((pt) => [A.x + p.c * pt.x + pt.dx * k, A.y + p.s * pt.x + pt.dy * k]);
    });
  }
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
  if (isFrame()) {
    // Diagrams carry the forces in a frame: members are drawn in ink, a touch
    // heavier where the utilisation is high in the envelope.
    members.forEach((m, i) => {
      m.cls = "f";
      if (view.type === "env") m.w = 2.2 + 2.6 * Math.min(a.envelope.members[i].util, 1.2) / 1.2;
      else {
        m.w = 2.6;
        m.label = null;
      }
    });
    frame.widthNote = view.type === "env" ? "utilisation" : null;
  }
  if (res && res.maxDisplacement > 1e-12) {
    const ext = (k) => {
      const v = model.nodes.map((n) => n[k] ?? 0);
      return Math.max(...v) - Math.min(...v);
    };
    const span = Math.max(ext("x"), ext("y"), ext("z"), 1);
    frame.deformScale = (0.06 * span) / res.maxDisplacement;
    const s = frame.deformScale;
    frame.deformed = model.nodes.map((n, i) => {
      const u = res.displacements[i];
      return is3D() ? [n.x + u.dx * s, n.y + u.dy * s, n.z + u.dz * s] : [n.x + u.dx * s, n.y + u.dy * s];
    });
  }
  if (isFrame()) frameExtras(frame, view.type === "env" ? null : res, res);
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
    const base = from.deformed ?? state.model.nodes.map((n) => (is3D() ? [n.x, n.y, n.z] : [n.x, n.y]));
    if (base.length === to.deformed.length) deformed = to.deformed.map((p, i) => p.map((v, k) => lerp(base[i][k], v, t)));
  }
  let { diagram, diagramMax, curves } = to;
  if (to.diagram && from.diagram && from.diagramKind === to.diagramKind && from.diagram.length === to.diagram.length) {
    diagram = to.diagram.map((series, i) => series.map((vals, k) => {
      const f = from.diagram[i][k] ?? from.diagram[i][0];
      return vals.map((v, j) => lerp(f[j], v, t));
    }));
    diagramMax = lerp(from.diagramMax, to.diagramMax, t);
  } else if (to.diagram && !from.diagram) {
    diagram = to.diagram.map((series) => series.map((vals) => vals.map((v) => v * t)));
  }
  if (to.curves) {
    const base = from.curves?.length === to.curves.length ? from.curves : null;
    curves = to.curves.map((pts, i) => {
      const b = base?.[i];
      if (b) return pts.map((p, j) => [lerp(b[j][0], p[0], t), lerp(b[j][1], p[1], t)]);
      // From the straight member.
      const n = pts.length - 1;
      const A = state.model.nodes[state.model.members[i].a], B = state.model.nodes[state.model.members[i].b];
      return pts.map((p, j) => [lerp(A.x + ((B.x - A.x) * j) / n, p[0], t), lerp(A.y + ((B.y - A.y) * j) / n, p[1], t)]);
    });
  }
  return { ...to, members, deformed, diagram, diagramMax, curves };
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
}

/**
 * Drafting dimensions: a chain along the foot of the truss between distinct
 * joint positions, an overall span, and the overall height on the left.
 * Values in millimetres, as on a steel drawing.
 */
function drawDimensions(g) {
  const { nodes } = state.model;
  if (nodes.length < 2) return;
  const xs = [...new Set(nodes.map((n) => Math.round(n.x * 1000) / 1000))].sort((a, b) => a - b);
  const ys = nodes.map((n) => n.y);
  const [x0, x1, y0, y1] = [xs[0], xs.at(-1), Math.min(...ys), Math.max(...ys)];
  const [, base] = toScreen(0, y0);
  const hasLoadBelow = state.frame?.loads?.some(([fx, fy]) => fy < -1e-9 || Math.abs(fx) > 1e-9);
  const yChain = base + (hasLoadBelow ? 92 : 64);
  const yTotal = yChain + 26;
  const mm = (v) => Math.round(v * 1000).toLocaleString("en-CA").replace(/,/g, " ");
  const dim = (ax, bx, y, text, ext) => {
    if (bx - ax < 1) return;
    el("line", { x1: ax, y1: y, x2: bx, y2: y, class: "dim" }, g);
    for (const x of [ax, bx]) {
      el("line", { x1: x - 4, y1: y + 4, x2: x + 4, y2: y - 4, class: "dim-tick" }, g);
      if (ext) el("line", { x1: x, y1: ext, x2: x, y2: y + 5, class: "dim-ext" }, g);
    }
    if (bx - ax > text.length * 6.2 + 8) el("text", { x: (ax + bx) / 2, y: y - 4, "text-anchor": "middle", class: "dim-text" }, g).textContent = text;
  };
  if (x1 - x0 > 1e-6) {
    const chain = xs.length <= 16 && xs.every((x, i) => i === 0 || (x - xs[i - 1]) * state.cam.scale > 34);
    if (chain && xs.length > 2) {
      for (let i = 1; i < xs.length; i++) dim(toScreen(xs[i - 1], 0)[0], toScreen(xs[i], 0)[0], yChain, mm(xs[i] - xs[i - 1]), base + 10);
      dim(toScreen(x0, 0)[0], toScreen(x1, 0)[0], yTotal, mm(x1 - x0), null);
    } else {
      dim(toScreen(x0, 0)[0], toScreen(x1, 0)[0], yChain, mm(x1 - x0), base + 10);
    }
  }
  if (y1 - y0 > 1e-6) {
    const left = nodes.filter((n) => n.x <= x0 + 1e-6);
    const [lx] = toScreen(x0, 0);
    // Frames leave room for wind arrows and diagrams on the left column.
    const x = lx - (left.some((n) => n.support !== "none") ? 58 : 40) - (isFrame() ? 54 : 0);
    const [, top] = toScreen(0, y1);
    el("line", { x1: x, y1: top, x2: x, y2: base, class: "dim" }, g);
    for (const y of [top, base]) {
      el("line", { x1: x - 4, y1: y + 4, x2: x + 4, y2: y - 4, class: "dim-tick" }, g);
      el("line", { x1: x - 5, y1: y, x2: x + 12, y2: y, class: "dim-ext" }, g);
    }
    if (base - top > 50) {
      const cy = (top + base) / 2;
      el("text", { x: x - 5, y: cy, "text-anchor": "middle", transform: `rotate(-90 ${x - 5} ${cy})`, class: "dim-text" }, g).textContent = mm(y1 - y0);
    }
  }
}

/** Sheet border with zone references, as on a drafting sheet. Drawn in screen space. */
function drawFrame(g, w, hgt) {
  const small = w < 600;
  const o = small ? 4 : 6;
  const i = small ? 12 : 18;
  // Mask the grid outside the inner border with paper.
  el("path", { d: `M0 0H${w}V${hgt}H0Z M${i} ${i}V${hgt - i}H${w - i}V${i}Z`, "fill-rule": "evenodd", style: "fill:var(--paper)" }, g);
  el("rect", { x: o + 0.5, y: o + 0.5, width: w - 2 * o - 1, height: hgt - 2 * o - 1, class: "frame-outer" }, g);
  el("rect", { x: i, y: i, width: w - 2 * i, height: hgt - 2 * i, class: "frame-inner" }, g);
  const cols = Math.max(2, Math.round((w - 2 * i) / 190));
  const rows = Math.max(2, Math.round((hgt - 2 * i) / 190));
  const cw = (w - 2 * i) / cols;
  const rh = (hgt - 2 * i) / rows;
  for (let k = 0; k <= cols; k++) {
    const x = i + k * cw;
    if (k > 0 && k < cols) {
      el("line", { x1: x, y1: o, x2: x, y2: i, class: "zone-tick" }, g);
      el("line", { x1: x, y1: hgt - i, x2: x, y2: hgt - o, class: "zone-tick" }, g);
    }
    if (k < cols && !small) {
      for (const y of [o + (i - o) / 2 + 3, hgt - i + (i - o) / 2 + 3]) {
        el("text", { x: x + cw / 2, y, "text-anchor": "middle", class: "zone-label" }, g).textContent = String(k + 1);
      }
    }
  }
  for (let k = 0; k <= rows; k++) {
    const y = i + k * rh;
    if (k > 0 && k < rows) {
      el("line", { x1: o, y1: y, x2: i, y2: y, class: "zone-tick" }, g);
      el("line", { x1: w - i, y1: y, x2: w - o, y2: y, class: "zone-tick" }, g);
    }
    if (k < rows && !small) {
      for (const x of [o + (i - o) / 2, w - i + (i - o) / 2]) {
        el("text", { x, y: y + rh / 2 + 3, "text-anchor": "middle", class: "zone-label" }, g).textContent = String.fromCharCode(65 + k);
      }
    }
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

function drawSupport(g, px, py, type, angle = 0) {
  if (type === "none") return;
  const s = 11;
  if (type === "fixed") {
    // Built-in end: a heavy line right at the joint, hatched on the far side
    // from the member (a base under a column, a wall behind a beam).
    const w = el("g", angle ? { transform: `rotate(${angle.toFixed(1)} ${px} ${py})` } : {}, g);
    el("line", { x1: px - s - 7, y1: py, x2: px + s + 7, y2: py, class: "support fixed" }, w);
    for (let i = -s - 5; i <= s + 7; i += 5) el("line", { x1: px + i, y1: py + 1, x2: px + i - 5, y2: py + 7, class: "support-hatch" }, w);
    return;
  }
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

/** Ground grid of a space truss: 1 m squares (2 m on big models) under the lowest joint, fading with depth. */
function drawGround(g) {
  const { nodes } = state.model;
  const v = (k) => nodes.map((n) => n[k] ?? 0);
  const [x0, x1, z0, z1] = [Math.min(...v("x")), Math.max(...v("x")), Math.min(...v("z")), Math.max(...v("z"))];
  const y = Math.min(...v("y"));
  const step = Math.max(x1 - x0, z1 - z0) > 12 ? 2 : 1;
  const ax = Math.floor(x0 / step - 1) * step, bx = Math.ceil(x1 / step + 1) * step;
  const az = Math.floor(z0 / step - 1) * step, bz = Math.ceil(z1 / step + 1) * step;
  const line = (p, q, cls) => {
    const [x1s, y1s] = project(...p);
    const [x2s, y2s] = project(...q);
    el("line", { x1: x1s, y1: y1s, x2: x2s, y2: y2s, class: cls }, g);
  };
  for (let x = ax; x <= bx + 1e-9; x += step) line([x, y, az], [x, y, bz], Math.abs(x) < 1e-9 ? "axis" : "grid-major");
  for (let z = az; z <= bz + 1e-9; z += step) line([ax, y, z], [bx, y, z], Math.abs(z) < 1e-9 ? "axis" : "grid-major");
}

/** Axis triad in the lower left of the sheet, so a rotated view keeps its bearings. */
function drawTriad(g, hgt) {
  const small = hgt < 640;
  const ox = small ? 40 : 74, oy = hgt - (small ? 96 : 200);
  const len = small ? 18 : 26;
  const axes = [["x", [1, 0, 0]], ["y", [0, 1, 0]], ["z", [0, 0, 1]]].map(([k, v]) => {
    const [r, u, d] = rotate(state.orbit.cx + v[0], state.orbit.cy + v[1], state.orbit.cz + v[2]);
    return { k, r, u, d };
  });
  axes.sort((a, b) => a.d - b.d);
  for (const a of axes) {
    const ex = ox + a.r * len, ey = oy - a.u * len;
    el("line", { x1: ox, y1: oy, x2: ex, y2: ey, class: "triad" }, g);
    if (Math.hypot(a.r, a.u) > 0.25) {
      const L = Math.hypot(a.r, a.u);
      el("text", { x: ox + (a.r / L) * (len + 9), y: oy - (a.u / L) * (len + 9) + 3.5, "text-anchor": "middle", class: "triad-label" }, g).textContent = a.k;
    }
  }
  el("circle", { cx: ox, cy: oy, r: 2, class: "triad-dot" }, g);
}

/**
 * Frames: the internal-force diagram along each member, drawn the way a
 * structural drawing does: moment on the tension face, shear and axial force
 * with positive values on the member's local +y side, ordinates hatched.
 */
function drawDiagrams(g, frame, P, width) {
  const { model } = state;
  const kind = frame.diagramKind;
  const k = Math.min(DIAGRAM_PX, 0.09 * width) / frame.diagramMax;
  const S = DIAGRAM_SAMPLES;
  const showLabels = model.members.length <= 30;
  const labels = [];
  model.members.forEach((m, i) => {
    const [ax, ay] = P[m.a];
    const [bx, by] = P[m.b];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 4) return;
    const [tx, ty] = [(bx - ax) / len, (by - ay) / len];
    // Screen normal of local +y (anticlockwise from the member in model space) is (ty, −tx).
    const sign = kind === "M" ? -1 : 1;
    const [nx, ny] = [ty * sign, -tx * sign];
    for (const vals of frame.diagram[i]) {
      if (vals.every((v) => Math.abs(v) < frame.diagramMax * 1e-4)) continue;
      const pts = vals.map((v, j) => {
        const f = j / S;
        return [ax + tx * len * f + nx * v * k, ay + ty * len * f + ny * v * k];
      });
      const d = `M${ax.toFixed(1)} ${ay.toFixed(1)}L${pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("L")}L${bx.toFixed(1)} ${by.toFixed(1)}Z`;
      const cls = kind === "N" ? (vals.reduce((s, v) => s + v, 0) >= 0 ? " t" : " c") : "";
      el("path", { d, class: `dia-fill${cls}` }, g);
      for (let j = 2; j < S; j += 2) {
        if (Math.abs(vals[j]) * k < 3) continue;
        el("line", { x1: ax + tx * len * (j / S), y1: ay + ty * len * (j / S), x2: pts[j][0], y2: pts[j][1], class: `dia-ord${cls}` }, g);
      }
      el("polyline", { points: pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "), class: `dia-line${cls}` }, g);
      if (!showLabels || len < 60) continue;
      // Label the ends and an interior extreme that stands clear of both.
      const absMax = Math.max(...vals.map(Math.abs));
      const picks = new Set();
      let jm = 0;
      vals.forEach((v, j) => { if (Math.abs(v) > Math.abs(vals[jm])) jm = j; });
      if (jm > 0 && jm < S && Math.abs(vals[jm]) > 1.03 * Math.max(Math.abs(vals[0]), Math.abs(vals[S]))) picks.add(jm);
      // End values at a support that shows its moment reaction are already labelled there.
      const reacted = (node) => frame.reactions.some((r) => r.node === node && Math.abs(r.mz ?? 0) > 1e-6);
      for (const j of [0, S]) {
        if (reacted(j === 0 ? m.a : m.b)) continue;
        if (Math.abs(vals[j]) > (width < 600 ? 0.5 : 0.08) * frame.diagramMax && Math.abs(vals[j]) > 0.2 * absMax) picks.add(j);
      }
      for (const j of picks) {
        const v = vals[j];
        const side = Math.sign(v) || 1;
        const off = Math.abs(v) * k + 11;
        const [lx, ly] = [ax + tx * len * (j / S) + nx * side * off, ay + ty * len * (j / S) + ny * side * off];
        // Keep labels inside the sheet border.
        labels.push({ x: Math.min(Math.max(lx, 44), width - 44), y: ly + 3.5, text: fmt(v, 1) });
      }
    }
  });
  // Drop labels that would sit on top of one already placed.
  const placed = [];
  for (const l of labels) {
    if (placed.some((p) => Math.abs(p.x - l.x) < 34 && Math.abs(p.y - l.y) < 12)) continue;
    placed.push(l);
    el("text", { x: l.x, y: l.y, "text-anchor": "middle", class: "dia-label" }, g).textContent = l.text;
  }
}

/** Frames: open circles just inside member ends that are released (pinned). */
function drawHinges(g, P) {
  state.model.members.forEach((m) => {
    if (!m.ra && !m.rb) return;
    const [ax, ay] = P[m.a];
    const [bx, by] = P[m.b];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 24) return;
    const [tx, ty] = [(bx - ax) / len, (by - ay) / len];
    if (m.ra) el("circle", { cx: ax + tx * 10, cy: ay + ty * 10, r: 4, class: "hinge" }, g);
    if (m.rb) el("circle", { cx: bx - tx * 10, cy: by - ty * 10, r: 4, class: "hinge" }, g);
  });
}

/** Frames: uniform member loads as a row of arrows bearing on the member, tails joined. */
function drawMemberLoads(g, loads, P) {
  state.model.members.forEach((m, i) => {
    const [wx, wy] = loads[i];
    const w = Math.hypot(wx, wy);
    if (w < 1e-9) return;
    const [ax, ay] = P[m.a];
    const [bx, by] = P[m.b];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 20) return;
    const [ux, uy] = [wx / w, -wy / w]; // screen direction of the load
    const L = 24, gap = 5;
    const n = Math.max(2, Math.min(14, Math.round(len / 26)));
    const tails = [];
    for (let j = 0; j <= n; j++) {
      const f = 0.04 + (0.92 * j) / n;
      const [hx, hy] = [ax + (bx - ax) * f - ux * gap, ay + (by - ay) * f - uy * gap];
      const [sx, sy] = [hx - ux * L, hy - uy * L];
      tails.push([sx, sy]);
      arrow(g, sx, sy, hx, hy, "load udl");
    }
    el("line", { x1: tails[0][0], y1: tails[0][1], x2: tails.at(-1)[0], y2: tails.at(-1)[1], class: "load udl" }, g);
    const mid = tails[Math.floor(tails.length / 2)];
    el("text", { x: mid[0] - ux * 9, y: mid[1] - uy * 9 + 3.5, "text-anchor": Math.abs(ux) > 0.7 ? (ux > 0 ? "end" : "start") : "middle", class: "load-label" }, g).textContent = `${fmt(w, 1)} kN/m`;
  });
}

/** Small letters beside a space-truss support saying which axes it holds. */
const SUPPORT_TAG = { rollerX: "x", rollerZ: "z", guideX: "↔x", guideZ: "↔z" };

function render(frame = state.frame) {
  if (!state.model || !frame) return;
  // A frame computed for another model (mid-undo across presets) is not drawable.
  if (frame.members.length !== state.model.members.length || (frame.deformed && frame.deformed.length !== state.model.nodes.length)) return;
  const r = svg.getBoundingClientRect();
  svg.setAttribute("viewBox", `0 0 ${r.width} ${r.height}`);
  svg.replaceChildren();
  const { model } = state;
  const space = is3D();
  svg.classList.toggle("space", space);
  if (space && model.nodes.length) drawGround(el("g", { class: "ground", "aria-hidden": "true" }, svg));
  else if (!space) drawGrid(el("g", {}, svg), r.width, r.height);

  if (!space && state.cam.scale >= 14) drawDimensions(el("g", { class: "dims", "aria-hidden": "true" }, svg));

  const P = model.nodes.map(projectNode);
  const depths = P.map((p) => p[2]);
  const dMin = Math.min(...depths, 0), dMax = Math.max(...depths, 0);
  // Depth cue: nearer members are darker and a touch heavier.
  const near = (d) => (space && dMax - dMin > 1e-9 ? (d - dMin) / (dMax - dMin) : 1);

  // deformed shape (curved members in a frame)
  if (state.showDeformed && frame.deformed) {
    const g = el("g", { class: "deformed-layer" }, svg);
    const D = frame.deformed.map(projectArr);
    model.members.forEach((m, i) => {
      const c = frame.curves?.[i];
      if (c) el("polyline", { points: c.map((p) => toScreen(p[0], p[1]).map((v) => v.toFixed(1)).join(",")).join(" "), class: "deformed" }, g);
      else el("line", { x1: D[m.a][0], y1: D[m.a][1], x2: D[m.b][0], y2: D[m.b][1], class: "deformed" }, g);
    });
  }
  if (frame.diagram) drawDiagrams(el("g", { class: `dia dia-${frame.diagramKind}` }, svg), frame, P, r.width);
  const ds = frame.deformScale;
  $("deformScale").textContent = ds >= 10 ? Math.round(ds).toLocaleString() : ds.toFixed(1);
  $("widthNote").textContent = frame.widthNote ?? "";
  $("widthNote").closest(".wnote").style.display = frame.widthNote ? "" : "none";

  // members, far to near
  const gm = el("g", {}, svg);
  const labels = el("g", {}, svg);
  const showLabels = state.cam.scale >= 40 && model.members.length <= (space ? 30 : 60);
  const order = model.members.map((_, i) => i);
  if (space) order.sort((i, j) => P[model.members[i].a][2] + P[model.members[i].b][2] - P[model.members[j].a][2] - P[model.members[j].b][2]);
  const hl = state.highlight;
  for (const i of order) {
    const m = model.members[i];
    const [x1, y1] = P[m.a];
    const [x2, y2] = P[m.b];
    const fm = frame.members[i] ?? { w: 2, cls: "n" };
    const sel = state.selection?.type === "member" && state.selection.index === i;
    const k = near((P[m.a][2] + P[m.b][2]) / 2);
    const w = space ? fm.w * (0.7 + 0.3 * k) : fm.w;
    const style = `stroke:${memberStroke(fm)}${space ? `;opacity:${(0.38 + 0.62 * k).toFixed(3)}` : ""}`;
    if (hl?.has(i)) el("line", { x1, y1, x2, y2, class: "member-hl", "stroke-width": w + 9 }, gm);
    if (fm.over) el("line", { x1, y1, x2, y2, class: "member-over", "stroke-width": w + 7 }, gm);
    el("line", { x1, y1, x2, y2, class: `member${sel ? " sel" : ""}`, style, "stroke-width": w }, gm);
    el("line", { x1, y1, x2, y2, class: "member-hit", "data-member": i }, gm);
    if (fm.label && showLabels && Math.hypot(x2 - x1, y2 - y1) > 46) {
      el("text", { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 5, "text-anchor": "middle", class: `force-label${fm.over ? " over" : ""}` }, labels).textContent = fm.label;
    }
  }

  if (isFrame()) drawHinges(el("g", { class: "hinges" }, svg), P);

  // ghost member while drawing
  if (state.tool === "member" && state.pending !== null && state.hover) {
    const [x1, y1] = P[state.pending];
    const [x2, y2] = space ? state.hoverPx ?? [x1, y1] : toScreen(snap(state.hover[0]), snap(state.hover[1]));
    el("line", { x1, y1, x2, y2, class: "ghost" }, svg);
  }

  // supports, loads, joints
  const gs = el("g", {}, svg);
  const gl = el("g", { class: state.view.type === "env" ? "loads-faint" : "" }, svg);
  const gn = el("g", {}, svg);
  const unstable = state.analysis && !state.analysis.ok ? state.analysis.unstableNode : -1;
  const nodeLabels = !space || model.nodes.length <= 12;
  model.nodes.forEach((n, i) => {
    const [px, py, d] = P[i];
    if (space) {
      if (n.support !== "none") {
        drawSupport(gs, px, py, n.support === "pin" ? "pin" : n.support === "rollerX" || n.support === "rollerZ" ? "rollerX" : "rollerY");
        const tag = SUPPORT_TAG[n.support];
        if (tag) el("text", { x: px + 16, y: py + 22, class: "support-tag" }, gs).textContent = tag;
      }
    } else if (n.support === "fixed") {
      // Turn the symbol so the member leaves it square: "up" in the symbol points along the member.
      const m = model.members.find((mm) => mm.a === i || mm.b === i);
      let angle = 0;
      if (m) {
        const [ox, oy] = P[m.a === i ? m.b : m.a];
        angle = (Math.atan2(oy - py, ox - px) * 180) / Math.PI + 90;
      }
      drawSupport(gs, px, py, "fixed", angle);
    } else drawSupport(gs, px, py, n.support);
    const f = frame.loads?.[i] ?? [0, 0, 0];
    const mag = Math.hypot(...f);
    if (mag > 1e-9) {
      const L = space ? 38 : 46;
      const [ux, uy] = space ? screenDir(n, f) : [f[0] / mag, -f[1] / mag]; // screen direction
      // Tail at the joint, pointing along the load, so arrows hang clear of the truss.
      arrow(gl, px + ux * 8, py + uy * 8, px + ux * (L + 8), py + uy * (L + 8), "load");
      if (!space || model.nodes.length <= 24 || state.view.type !== "env") {
        const t = el("text", { x: px + ux * (L + 14), y: py + uy * (L + 14) + (uy > 0.3 ? 8 : 4), "text-anchor": ux > 0.3 ? "start" : ux < -0.3 ? "end" : "middle", class: "load-label" }, gl);
        t.textContent = state.cam.scale < 30 ? fmt(mag, 1) : `${fmt(mag, 1)} kN`;
      }
    }
    const sel = (state.selection?.type === "node" && state.selection.index === i) || state.pending === i;
    const k = near(d);
    el("circle", { cx: px, cy: py, r: sel ? 6 : space ? 3.5 + 1.5 * k : 5, class: `node${sel ? " sel" : ""}${unstable === i ? " unstable" : ""}`, "data-node": i }, gn);
    if (nodeLabels || sel) el("text", { x: px + 8, y: py - 7, class: "node-label" }, gn).textContent = i + 1;
  });

  if (frame.memberLoads) drawMemberLoads(gl, frame.memberLoads, P);

  frame.reactions.forEach((rx) => {
    const n = model.nodes[rx.node];
    const [px, py] = P[rx.node];
    if (Math.abs(rx.mz ?? 0) > 1e-6) {
      // Moment reaction: an arc round the base, anticlockwise when positive.
      const ccw = rx.mz > 0;
      const R = 19, a0 = ccw ? -20 : 200, a1 = ccw ? 200 : -20;
      const pt = (deg) => [px + R * Math.cos((deg * Math.PI) / 180), py + 4 - R * Math.sin((deg * Math.PI) / 180)];
      const [sx, sy] = pt(a0), [ex, ey] = pt(a1);
      el("path", { d: `M${sx.toFixed(1)} ${sy.toFixed(1)} A${R} ${R} 0 1 ${ccw ? 0 : 1} ${ex.toFixed(1)} ${ey.toFixed(1)}`, class: "reaction" }, gl);
      // Head tangent to the arc at its end, pointing the way it turns.
      const tang = ((a1 + (ccw ? 90 : -90)) * Math.PI) / 180;
      const [tx, ty] = [Math.cos(tang), -Math.sin(tang)];
      const hs = 6;
      el("polygon", { points: [[ex + tx * 1, ey + ty * 1], [ex - tx * hs - ty * hs * 0.45, ey - ty * hs + tx * hs * 0.45], [ex - tx * hs + ty * hs * 0.45, ey - ty * hs - tx * hs * 0.45]].map((q) => q.join(",")).join(" "), class: "reaction-head" }, gl);
      const right = px + 120 < svg.getBoundingClientRect().width;
      el("text", { x: px + (right ? R + 8 : -R - 8), y: py - R + 2, "text-anchor": right ? "start" : "end", class: "reaction-label" }, gl).textContent = `${fmt(Math.abs(rx.mz), 1)} kN·m`;
    }
    if (space) {
      const v = [rx.rx, rx.ry, rx.rz ?? 0];
      const mag = Math.hypot(...v);
      if (mag < 1e-6) return;
      const [ux, uy] = screenDir(n, v);
      // Reactions push into the support from below: head at the joint's foot.
      const hx = px - ux * 22, hy = py - uy * 22 + 26;
      arrow(gl, hx - ux * 28, hy - uy * 28, hx, hy, "reaction");
      el("text", { x: hx - ux * 34, y: hy - uy * 34 + 4, "text-anchor": ux > 0.3 ? "end" : ux < -0.3 ? "start" : "middle", class: "reaction-label" }, gl).textContent = fmt(mag, 1);
      return;
    }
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

  if (!space && state.hover && (state.tool === "node" || state.tool === "member")) {
    const [hx, hy] = toScreen(snap(state.hover[0]), snap(state.hover[1]));
    el("circle", { cx: hx, cy: hy, r: 3, class: "cursor-dot" }, svg);
  }
  if (!model.nodes.length) {
    el("text", { x: r.width / 2, y: r.height / 2, "text-anchor": "middle", class: "empty-note" }, svg).textContent =
      "Blank sheet · press J and click to place joints, or open a design problem above";
  }
  drawFrame(el("g", { "aria-hidden": "true" }, svg), r.width, r.height);
  if (space) drawTriad(el("g", { "aria-hidden": "true" }, svg), r.height);
  renderScale();
  refreshTour();
}

/* ---------- view picker ---------- */

function viewOptions() {
  const a = state.analysis;
  const opts = [{ key: "env", label: "Design envelope (ULS)", group: "Design" }];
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

const spanOf = () => designSpan(state.model);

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

  const rows = [["Joints / members", `${det.joints} / ${det.members}`], [det.frame ? "3m + r − 3j − c" : `m + r − ${det.dim}j`, det.degree]];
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
      if (res && a.frame) {
        const peaks = res.members.map((m, i) => peakMoment(m, a.props[i].L).M);
        const shears = res.members.map((m, i) => Math.max(Math.abs(shearAt(m, 0)), Math.abs(shearAt(m, a.props[i].L))));
        const iM = peaks.reduce((b, v, i) => (Math.abs(v) > Math.abs(peaks[b]) ? i : b), 0);
        rows.unshift(
          ["Max moment", `${fmt(peaks[iM], 1)} kN·m · #${iM + 1}`],
          ["Max shear", `${fmt(Math.max(...shears), 1)} kN`],
          ["Axial range", `${fmt(Math.min(0, ...res.forces), 1)} to ${fmt(Math.max(0, ...res.forces), 1)} kN`],
          ["Max deflection", `${fmt(res.maxDisplacement * 1000, 2)} mm`],
        );
      } else if (res) {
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

  renderSizing();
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
      const tot = caseTotal(model, c.id);
      const active = c.id === activeCase;
      const total = tot.some((v, k) => k !== 1 && Math.abs(v) > 1e-9) ? tot.map((v) => fmt(v, 1)).join(", ") : fmt(tot[1], 1);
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
  for (const m of state.model.members) if (m.loads) delete m.loads[id];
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
  const frame = a.ok && a.frame;
  $("mCol").hidden = !frame;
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
        frame ? h("td", { text: fmt(res ? peakMoment(res.members[i], env.length).M : env.maxM, 1) }) : null,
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
    if (res) rows = res.reactions.map((r) => [r.node, r.rx, r.ry, r.rz ?? r.mz, ""]);
    else {
      // Envelope: for each support, the ULS combination with the largest resultant.
      const uls = a.combos.filter((c) => c.type === "ULS");
      rows = (uls[0]?.reactions ?? []).map((_, k) => {
        let best = null;
        for (const c of uls) {
          const r = c.reactions[k];
          if (!best || Math.hypot(r.rx, r.ry, r.rz ?? 0) > Math.hypot(best[1], best[2], best[3] ?? 0)) best = [r.node, r.rx, r.ry, r.rz ?? r.mz, c.id];
        }
        return best;
      });
    }
  }
  $("rHead").textContent = state.view.type === "env" ? "Combo" : "";
  const space = is3D();
  const third = space || isFrame();
  $("rzHead").hidden = !third;
  $("rzHead").innerHTML = space ? '<abbr title="Reaction along z">Rz</abbr> (kN)' : '<abbr title="Moment reaction, anticlockwise positive">Mz</abbr> (kN·m)';
  $("rxAbbr").title = space ? "Reaction along x" : "Horizontal reaction";
  rbody.replaceChildren(
    ...rows.map(([node, rx, ry, rz, combo]) =>
      h("tr", { onclick: () => select({ type: "node", index: node }) },
        h("td", { text: `${node + 1}` }), h("td", { text: fmt(rx, 2) }), h("td", { text: fmt(ry, 2) }),
        third ? h("td", { text: fmt(rz ?? 0, 2) }) : null,
        h("td", { class: "mute", text: combo }))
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

/** Frames: the S16 beam-column check for the governing combination, numbers substituted. */
function frameCalcSheet(i) {
  const a = state.analysis;
  const env = a.envelope.members[i];
  const s = env.section;
  const L = env.length;
  const k = env.check;
  const d = env.demand;
  const f = flexure(s);
  const cb = env.utilCombo ? comboById(env.utilCombo) : null;
  const rows = [["Combo", cb ? cb.label : "no ULS combination", cb ? cb.id : "–"]];
  const comp = d.N < -1e-9;
  if (comp) rows.push(["Cf", "largest compression on the member", `${fmt(-d.N, 1)} kN`]);
  else if (d.N > 1e-9) rows.push(["Tf", "largest tension on the member", `${fmt(d.N, 1)} kN`]);
  rows.push(
    ["Mf", "largest |M| along the span", `${fmt(Math.abs(d.M), 1)} kN·m`],
    ["Mr", `φ${f.cls <= 2 ? "Z" : "S"}Fy, class ${f.cls}, no LTB (closed)`, `${fmt(k.Mr, 1)} kN·m`],
  );
  if (comp) {
    rows.push(
      ["Cr", `λ = ${fmt(k.lambda, 3)}, K = 1 · at λ = 0`, `${fmt(k.Cr, 0)} · ${fmt(k.Cr0, 0)} kN`],
      ["U1", `ω1 ${fmt(k.omega1, 2)} / (1 − Cf/Ce), Ce ${fmt(k.Ce, 0)} kN`, Number.isFinite(k.U1) ? fmt(k.U1, 3) : "∞", !Number.isFinite(k.U1)],
      ["(a)", "Cf/Cr₀ + U1·Mf/Mr, U1 ≥ 1", fmtUtil(k.parts.section), k.parts.section > 1],
      ["(b)", "Cf/Cr + U1·Mf/Mr, S16 13.8", fmtUtil(k.parts.member), k.parts.member > 1],
    );
  } else {
    rows.push(["Tr", "φAFy", `${fmt(k.Tr, 0)} kN`], ["", "Tf/Tr + Mf/Mr, S16 13.9", fmtUtil(k.parts.section), k.parts.section > 1]);
  }
  rows.push(["Vf/Vr", `${fmt(d.V, 1)} / ${fmt(k.Vr, 0)} kN, S16 13.4`, fmtUtil(k.shear), k.shear > 1]);
  const slender = (L * 1000) / s.r;
  const lim = comp ? SLENDERNESS_LIMIT.compression : SLENDERNESS_LIMIT.tension;
  rows.push([comp ? "KL/r" : "L/r", `≤ ${lim}, S16 10.4.2`, `${fmt(slender, 0)} ${slender <= lim ? "✓" : "✗"}`, slender > lim]);
  const box = h("div", { class: "calc", role: "group", "aria-label": `Beam-column check for member ${i + 1}` },
    h("div", { class: "calc-head" },
      h("strong", { text: `${s.label}${s.grade ? ` · ${s.grade}` : ""}` }),
      h("span", { text: `${fmt(s.mass, 1)} kg/m` }),
      h("span", { class: "props", text: `A ${fmt(s.A, 0)} mm² · I ${fmt(s.I / 1e6, 1)}×10⁶ mm⁴ · Z ${fmt(f.Z / 1e3, 0)}×10³ mm³ · L ${fmt(L, 2)} m` })));
  for (const [key, v, r, bad] of rows) {
    box.append(h("span", { class: "ck", text: key }), h("span", { class: "cv", text: v }), h("span", { class: `cr${bad ? " bad" : ""}`, text: r }));
  }
  box.append(h("p", { class: "calc-note", text: "First-order analysis, braced frame (K = 1). Sway frames also need second-order effects (S16 8.4), which this check does not add." }));
  return box;
}

/** A short hand-calc sheet for one member: the S16 equations with numbers substituted. */
function calcSheet(i) {
  const a = state.analysis;
  if (a.frame) return frameCalcSheet(i);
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
    document.body.classList.remove("sheet-open");
    return;
  }
  document.body.classList.add("sheet-open");
  // Rebuild only when the selected item changes so typing keeps focus.
  const key = `${sel.type}:${sel.index}:${state.model.nodes.length}:${state.model.members.length}:${state.activeCase}`;
  const typing = box.contains(document.activeElement) && document.activeElement.matches("input");
  if (key === inspectorKey && typing) {
    const calc = box.querySelector(".calc");
    if (calc && state.analysis.ok && sel.type === "member") calc.replaceWith(calcSheet(sel.index));
    return;
  }
  if (inspectorKey.split(":").slice(0, 2).join(":") !== key.split(":").slice(0, 2).join(":")) setCollapsed(false);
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
    const space = is3D();
    const axes = space ? ["x", "y", "z"] : ["x", "y"];
    $("inspectorTitle").textContent = `Joint ${sel.index + 1}`;
    for (const k of axes) field(body, `${k} (m)`, numberInput(n[k] ?? 0, 0.5, live((v) => (n[k] = v))));
    const labels = space ? SUPPORT_LABEL : SUPPORT_LABEL_2D;
    field(body, "Support", selectInput(supportCycle().map((s) => [s, labels[s]]), n.support, live((v) => (n.support = v))));
    const id = state.activeCase;
    const cur = () => n.loads[id] ?? new Array(axes.length).fill(0);
    body.append(h("p", { class: "sub", text: `Load in case ${id} · ${caseById(id)?.name ?? ""}` }));
    axes.forEach((k, j) => {
      field(body, `F${k} ${id} (kN)`, numberInput(cur()[j] ?? 0, 1, live((v) => {
        const next = cur().slice();
        next[j] = v;
        n.loads[id] = next;
      })));
    });
    const others = Object.entries(n.loads).filter(([k, l]) => k !== id && l.some(Boolean));
    if (others.length) {
      body.append(h("p", { class: "sub other", text: others.map(([k, l]) => `${k} ${l.map((v) => fmt(v, 1)).join(", ")}`).join(" · ") }));
    }
    if (space) body.append(h("div", { class: "row-actions" }, h("button", { text: "Add joint 1 m along x", onclick: () => addJointNear(sel.index) })));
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
    const groups = state.model.groups ?? [];
    if (m.section && groups.length) {
      field(body, "Sizing group", selectInput([...groups.map((g) => [g.id, `${g.name} (${g.id})`]), ["", "Own section group"]], m.group ?? "", (v) => {
        if (v) m.group = v;
        else delete m.group;
        update();
      }));
    }
    if (isFrame()) {
      const hinge = (end, label) => {
        const id = `hinge-${end}`;
        const box = h("input", { type: "checkbox", id, checked: !!m[end] });
        box.addEventListener("change", () => {
          if (box.checked) m[end] = true;
          else delete m[end];
          update();
        });
        return h("label", { class: "check", for: id }, box, label);
      };
      body.append(h("div", { class: "hinges-row", role: "group", "aria-label": "Moment releases" },
        hinge("ra", ` Hinge at joint ${m.a + 1}`), hinge("rb", ` Hinge at joint ${m.b + 1}`)));
      const id = state.activeCase;
      const cur = () => m.loads?.[id] ?? [0, 0];
      body.append(h("p", { class: "sub", text: `Uniform load in case ${id} · kN per metre of member` }));
      ["x", "y"].forEach((ax, j) => {
        field(body, `w${ax} ${id} (kN/m)`, numberInput(cur()[j], 0.5, live((v) => {
          const next = cur().slice();
          next[j] = v;
          (m.loads ??= {})[id] = next;
        })));
      });
      const others = Object.entries(m.loads ?? {}).filter(([k, w]) => k !== id && w.some(Boolean));
      if (others.length) body.append(h("p", { class: "sub other", text: others.map(([k, w]) => `${k} ${w.map((v) => fmt(v, 1)).join(", ")}`).join(" · ") }));
    }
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
            // Only the section: each member keeps its own ends, hinges and loads.
            const props = sectionProps(m);
            state.model.members = state.model.members.map(({ section: _s, material: _m, area: _a, group: _g, ...o }) => ({ ...o, ...props }));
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
  renderTitleBlock();
  saveToHash();
  scheduleCommit();
}

function select(sel) {
  state.selection = sel;
  update();
}

function setTool(tool) {
  if (tool === "node" && is3D()) {
    $("hint").textContent = HINTS_3D.node;
    return;
  }
  state.tool = tool;
  state.pending = null;
  document.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === tool)));
  $("hint").textContent = (is3D() ? HINTS_3D : isFrame() ? HINTS_FRAME : HINTS)[tool];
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
  const space = is3D();
  const rect = svg.getBoundingClientRect();
  const hitNode = t.dataset?.node !== undefined ? +t.dataset.node : space ? nodeAtScreen(evt.clientX - rect.left, evt.clientY - rect.top) : nodeAt(wx, wy);
  const hitMember = t.dataset?.member !== undefined ? +t.dataset.member : -1;
  svg.setPointerCapture(evt.pointerId);
  svg.focus({ preventScroll: true });
  if (space) {
    pointerDown3(evt, hitNode, hitMember);
    return;
  }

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
        const cyc = supportCycle();
        n.support = cyc[(cyc.indexOf(n.support) + 1) % cyc.length];
        state.selection = { type: "node", index: hitNode };
      }
      break;
    case "load":
      if (hitNode >= 0) {
        addLoad(hitNode, 0, -10);
        state.selection = { type: "node", index: hitNode };
        inspectorKey = "";
      } else if (hitMember >= 0 && isFrame()) {
        addMemberLoad(hitMember, 0, -5);
        state.selection = { type: "member", index: hitMember };
        inspectorKey = "";
      }
      break;
  }
  update();
});

/** Space trusses: pick, orbit (drag), pan (Shift-drag); joints are not dragged in 3D. */
function pointerDown3(evt, hitNode, hitMember) {
  const orbitDrag = () => ({ type: evt.shiftKey ? "pan" : "orbit", sx: evt.clientX, sy: evt.clientY, ox: state.cam.ox, oy: state.cam.oy, yaw: state.orbit.yaw, pitch: state.orbit.pitch });
  switch (state.tool) {
    case "member":
      if (hitNode < 0) {
        state.drag = orbitDrag();
        return;
      }
      if (state.pending === null) state.pending = hitNode;
      else {
        addMember(state.pending, hitNode);
        state.pending = hitNode;
      }
      break;
    case "support":
    case "load":
      if (hitNode < 0) {
        state.drag = orbitDrag();
        return;
      }
      if (state.tool === "support") {
        const n = state.model.nodes[hitNode];
        const cyc = supportCycle();
        n.support = cyc[(cyc.indexOf(n.support) + 1) % cyc.length];
      } else addLoad(hitNode, 0, -10);
      state.selection = { type: "node", index: hitNode };
      inspectorKey = "";
      break;
    default:
      if (hitNode >= 0) state.selection = { type: "node", index: hitNode };
      else if (hitMember >= 0) state.selection = { type: "member", index: hitMember };
      else {
        state.drag = { ...orbitDrag(), clear: true, moved: false };
        return;
      }
  }
  update();
}

svg.addEventListener("pointermove", (evt) => {
  const [wx, wy] = pointerWorld(evt);
  state.hover = [wx, wy];
  const rect = svg.getBoundingClientRect();
  state.hoverPx = [evt.clientX - rect.left, evt.clientY - rect.top];
  const d = state.drag;
  if (d?.type === "orbit") {
    const dx = evt.clientX - d.sx, dy = evt.clientY - d.sy;
    if (Math.hypot(dx, dy) > 3) d.moved = true;
    state.orbitTween = null;
    state.orbit.yaw = d.yaw + dx * 0.008;
    state.orbit.pitch = Math.min(Math.PI / 2, Math.max(-0.15, d.pitch + dy * 0.008));
    renderOrientPicker();
    render();
    return;
  }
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
    if (Math.hypot(evt.clientX - d.sx, evt.clientY - d.sy) > 3) d.moved = true;
  }
  if (d?.type === "pan" || state.tool === "member" || state.tool === "node") render();
});

svg.addEventListener("pointerup", () => {
  const d = state.drag;
  state.drag = null;
  if (d?.type === "node") commit();
  // A click on empty paper in 3D clears the selection; a drag only turns the view.
  else if (d?.clear && !d.moved && state.selection) select(null);
});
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
    const factor = Math.exp(-evt.deltaY * 0.0015);
    const next = Math.min(Math.max(state.cam.scale * factor, 8), 400);
    // Keep the point under the cursor fixed (the projection is linear in scale and offset).
    const k = next / state.cam.scale;
    state.cam.scale = next;
    state.cam.ox = px - (px - state.cam.ox) * k;
    state.cam.oy = py - (py - state.cam.oy) * k;
    render();
  },
  { passive: false }
);

const KEY_TOOLS = { v: "select", j: "node", m: "member", s: "support", l: "load" };
document.addEventListener("keydown", (evt) => {
  const inField = evt.target.matches?.("input, select, textarea");
  const mod = evt.metaKey || evt.ctrlKey;
  if (mod && !evt.altKey && !inField) {
    const k = evt.key.toLowerCase();
    if (k === "z") {
      evt.preventDefault();
      if (evt.shiftKey) redo();
      else undo();
    } else if (k === "y") {
      evt.preventDefault();
      redo();
    }
    return;
  }
  if (inField || mod || evt.altKey || $("keys").open || $("report").open || tourActive()) return;
  const k = evt.key.toLowerCase();
  const orient = Object.entries(ORIENTS).find(([, o]) => o.key === evt.key);
  if (evt.key === "?") openKeys();
  else if (orient && is3D()) setOrient(orient[0]);
  else if (is3D() && evt.target === svg && evt.key.startsWith("Arrow")) {
    evt.preventDefault();
    state.orbitTween = null;
    const step = Math.PI / 18;
    if (evt.key === "ArrowLeft") state.orbit.yaw -= step;
    else if (evt.key === "ArrowRight") state.orbit.yaw += step;
    else state.orbit.pitch = Math.min(Math.PI / 2, Math.max(-0.15, state.orbit.pitch + (evt.key === "ArrowUp" ? step : -step)));
    renderOrientPicker();
    render();
  }
  else if (KEY_TOOLS[k]) setTool(KEY_TOOLS[k]);
  else if (k === "t") toggleTheme();
  else if (k === "d") {
    state.showDeformed = !state.showDeformed;
    $("showDeformed").checked = state.showDeformed;
    render();
  }
  else if (k === "[" || k === "]") stepView(k === "]" ? 1 : -1);
  else if (k === "b" && isFrame()) {
    const order = Object.keys(DIAGRAMS);
    setDiagram(order[(order.indexOf(state.diagram) + 1) % order.length]);
  }
  else if (k === "e") setView({ type: "env" });
  else if (k === "r") openReport();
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
for (const b of document.querySelectorAll("[data-orient]")) b.addEventListener("click", () => setOrient(b.dataset.orient));

const presetSel = $("preset");
presetSel.add(new Option("Open a design problem…", "", true, true));
for (const [k, p] of Object.entries(PRESETS)) presetSel.add(new Option(p.label, k));
presetSel.addEventListener("change", () => {
  if (!presetSel.value) return;
  flushCommit();
  const key = presetSel.value;
  loadModel(buildPreset(key));
  commit(`Opened “${PRESETS[key].title}”`, { fit: true });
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
          envelope: a.envelope.members.map((m) => ({ member: m.index + 1, section: m.section.label, maxTension: m.maxT, maxTensionCombo: m.maxTCombo, maxCompression: m.maxC, maxCompressionCombo: m.maxCCombo, ...(a.frame ? { maxMoment: m.maxM, maxMomentCombo: m.maxMCombo, maxShear: m.maxV } : {}), utilisation: m.util, governingCombo: m.utilCombo, mode: m.check.mode, ok: m.ok })),
          ...(a.frame ? { memberEndForces: { note: "local axes, forces on the member at ends a then b: N, V (kN), M (kN·m, anticlockwise)", combinations: Object.fromEntries(a.combos.map((c) => [c.id, c.members.map((m) => m.f)])) } } : {}),
          steelMassKg: a.mass,
          sizing: {
            groupedBy: state.model.groups?.length ? "role" : "section",
            groups: groupSummary(state.model, a),
            lastRun: lastSizing && lastSizing.snapshot === JSON.stringify(state.model)
              ? { before: lastSizing.result.before, after: lastSizing.result.after, changes: lastSizing.result.groups.map(({ id, name, from, to, locked, members }) => ({ group: id, name, from: SECTIONS[from].label, to: SECTIONS[to].label, locked, members: members.map((i) => i + 1) })) }
              : null,
          },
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

/* ---------- calculation report ---------- */

const reportDlg = $("report");
const DRAWING_DROP = ".grid-minor, .grid-major, .axis, path[style*=\"--paper\"], .frame-outer, .frame-inner, .zone-tick, .zone-label, .member-hit, .triad, .triad-label, .triad-dot";

/** The drawing as it is on the sheet, without the sheet furniture, cropped to the structure. */
function drawingClone(slot) {
  const c = svg.cloneNode(true);
  c.removeAttribute("id");
  c.removeAttribute("tabindex");
  c.setAttribute("class", `rp-svg${is3D() ? " space" : ""}`);
  c.setAttribute("role", "img");
  c.setAttribute("aria-label", `Drawing of ${state.model.title || "the structure"}`);
  c.querySelectorAll(DRAWING_DROP).forEach((e) => e.remove());
  c.querySelectorAll(".sel").forEach((e) => e.classList.remove("sel"));
  slot.replaceChildren(c);
  const b = c.getBBox();
  const pad = 14;
  c.setAttribute("viewBox", `${b.x - pad} ${b.y - pad} ${b.width + 2 * pad} ${b.height + 2 * pad}`);
  c.setAttribute("preserveAspectRatio", "xMidYMid meet");
}

function openReport() {
  const a = state.analysis;
  if (!a?.ok) {
    $("status").animate?.([{ opacity: 0.4 }, { opacity: 1 }], { duration: 300 });
    return;
  }
  const opt = viewOptions().find((o) => o.key === viewKey(state.view));
  const meta = { title: state.model.title, date: $("tbDate").textContent, rev: $("tbRev").textContent, drawing: true, view: opt?.label ?? "design envelope" };
  const body = $("reportBody");
  body.innerHTML = reportHtml(state.model, a, meta);
  $("reportSub").textContent = `${state.model.members.length} member checks · rev ${meta.rev}`;
  if (!reportDlg.open) reportDlg.showModal();
  drawingClone(body.querySelector('[data-slot="drawing"]'));
  reportDlg.querySelector(".report-scroll").scrollTop = 0;
}

$("reportBtn").addEventListener("click", openReport);
$("reportClose").addEventListener("click", () => reportDlg.close());
$("reportPrint").addEventListener("click", () => window.print());
reportDlg.addEventListener("click", (e) => {
  if (e.target === reportDlg) reportDlg.close();
});
// Printing from the sheet itself still gives the report, not a screenshot of the app.
addEventListener("beforeprint", () => {
  if (!reportDlg.open && state.analysis?.ok) openReport();
});

const root = document.documentElement;
const darkNow = () => (root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
function syncThemeColor() {
  document.querySelector('meta[name="theme-color"]').content = darkNow() ? "#0a1d33" : "#ebe6d8";
  $("theme").title = darkNow() ? "Switch to vellum (T)" : "Switch to blueprint (T)";
}
function toggleTheme() {
  root.dataset.theme = darkNow() ? "light" : "dark";
  try { localStorage.setItem("truss-theme", root.dataset.theme); } catch {}
  syncThemeColor();
  render();
}
$("theme").addEventListener("click", toggleTheme);
syncThemeColor();

new ResizeObserver(() => render()).observe(svg);

function loadModel(model) {
  state.model = model;
  state.selection = null;
  state.pending = null;
  state.activeCase = model.cases[0]?.id;
  state.view = { type: "env" };
  state.frame = null;
  state.highlight = null;
  inspectorKey = "";
  if (model.dim === 3) Object.assign(state.orbit, { yaw: ORIENTS.iso.yaw, pitch: ORIENTS.iso.pitch });
  fitView();
  renderOrientPicker(model.dim === 3 ? "iso" : null);
  syncDimUi();
  update();
}

/** Tools, labels and hints that differ between a plane and a space truss. */
function syncDimUi() {
  const space = is3D();
  const frame = isFrame();
  document.body.classList.toggle("is-frame", frame);
  $("diaPick").hidden = !frame;
  renderDiaPick();
  $("orient").hidden = !space;
  document.querySelector('[data-tool="node"]').disabled = space;
  $("canvas").setAttribute("aria-label", space
    ? "Space truss drawing. Drag to orbit, Shift-drag to pan, keys 1 to 4 for iso, front, side and plan views."
    : frame ? "Frame drawing with internal-force diagrams. Use the tools above to add joints and members; B cycles the diagram."
    : "Truss drawing. Use the tools above to add joints and members.");
  if (state.tool === "node" && space) setTool("select");
  else setTool(state.tool);
}

/* ---------- frame diagram picker ---------- */

function renderDiaPick() {
  for (const b of $("diaPick").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.dia === state.diagram));
  $("diaUnit").textContent = DIAGRAM_UNIT[state.diagram] ?? "";
}
function setDiagram(kind) {
  state.diagram = kind;
  renderDiaPick();
  morphTo(computeFrame());
}
for (const b of $("diaPick").querySelectorAll("button")) b.addEventListener("click", () => setDiagram(b.dataset.dia));

/* ---------- member sizing ---------- */

let lastSizing = null; // { snapshot, result } while the drawing still matches the sized model

function renderSizing() {
  const a = state.analysis;
  const rows = [];
  if (a.ok) {
    const d = liveDeflection(state.model, a);
    rows.push([
      "Live / snow deflection",
      d.caseId ? `${fmt(d.value * 1000, 1)} mm · ${d.caseId}` : "no L or S case",
      d.caseId ? (d.ok ? "ok" : "bad") : "",
    ]);
    rows.push(["Limit span/360", `${fmt(d.limit * 1000, 1)} mm`]);
  }
  $("sizeState").replaceChildren(...dl(rows));
  $("sizeBtn").disabled = !a.ok || !state.model.members.length;
  renderGroups();
  const box = $("sizeResult");
  if (!lastSizing || lastSizing.snapshot !== JSON.stringify(state.model)) {
    if (lastSizing) {
      lastSizing = null;
      $("sizeMsg").textContent = "";
    }
    box.replaceChildren();
    return;
  }
  box.replaceChildren(sizingReport(lastSizing.result));
}

const short = (key) => SECTIONS[key]?.short ?? key;

const LOCK_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
const OPEN_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.6"/></svg>';

function setHighlight(members) {
  state.highlight = members ? new Set(members) : null;
  render();
}

/** Group table: one row per sizing group with its family, lock, sections and worst utilisation. */
function renderGroups() {
  const { model, analysis: a } = state;
  const byRole = !!model.groups?.length;
  $("grpRole").setAttribute("aria-pressed", String(byRole));
  $("grpSection").setAttribute("aria-pressed", String(!byRole));
  const groups = sizingGroups(model);
  const named = new Map((model.groups ?? []).map((g) => [g.id, g]));
  const body = $("groupTable").querySelector("tbody");
  const focusKey = body.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  body.replaceChildren(
    ...groups.map((g) => {
      const secs = [...new Set(g.members.map((i) => model.members[i].section))];
      const util = a.ok ? Math.max(0, ...g.members.map((i) => a.envelope.members[i].util)) : null;
      const ok = a.ok ? g.members.every((i) => a.envelope.members[i].ok) : true;
      const ng = named.get(g.id);
      const label = ng ? g.name : "Shared section";
      const family = ng
        ? (() => {
            const sel = selectInput(Object.entries(FAMILY_LABEL), g.shape, (v) => {
              ng.family = v;
              update();
            });
            sel.className = "fam";
            sel.dataset.key = `fam:${g.id}`;
            sel.setAttribute("aria-label", `Shape family for ${g.name}`);
            return sel;
          })()
        : h("span", { class: "mute", text: FAMILY_LABEL[g.shape] });
      const lock = ng
        ? (() => {
            const b = h("button", {
              class: `lock${g.locked ? " on" : ""}`,
              "aria-pressed": String(g.locked),
              "aria-label": `${g.locked ? "Unlock" : "Lock"} ${g.name}`,
              title: g.locked ? "Locked: sizing keeps these sections" : "Lock to keep these sections when sizing",
              "data-key": `lock:${g.id}`,
              onclick: () => {
                ng.locked = !ng.locked;
                update();
              },
            });
            b.innerHTML = g.locked ? LOCK_ICON : OPEN_ICON;
            return b;
          })()
        : null;
      return h("tr", {
          class: g.locked ? "locked" : "",
          onpointerenter: () => setHighlight(g.members),
          onpointerleave: () => setHighlight(null),
          onfocusin: () => setHighlight(g.members),
          onfocusout: () => setHighlight(null),
        },
        h("th", { scope: "row" }, h("b", { text: ng ? g.id : "" }), h("span", { text: label }), h("small", { text: `${g.members.length} × ${secs.length === 1 ? short(secs[0]) : `${secs.length} sizes`}` })),
        h("td", {}, family),
        h("td", { class: `gu${ok ? "" : " bad"}` }, util === null ? "–" : h("span", { class: "ucell" }, utilBar(util, ok), fmtUtil(util))),
        h("td", { class: "gl" }, lock),
      );
    })
  );
  if (focusKey) body.querySelector(`[data-key="${focusKey}"]`)?.focus();
  $("groupNote").textContent = byRole
    ? "Each group gets one size from its family. Lock a group to keep its sections."
    : "Members sharing a section are sized together. Group by role to size chords and web separately.";
}

function setGrouping(byRole) {
  if (byRole === !!state.model.groups?.length) return;
  const next = byRole ? groupByRole(state.model) : ungroup(state.model);
  state.model.members = next.members;
  if (next.groups.length) state.model.groups = next.groups;
  else delete state.model.groups;
  inspectorKey = "";
  update();
}
$("grpRole").addEventListener("click", () => setGrouping(true));
$("grpSection").addEventListener("click", () => setGrouping(false));

function sizingReport(r) {
  const { before, after, history: steps } = r;
  const change = (after.mass - before.mass) / before.mass;
  const out = h("div", { class: "size-out", role: "group", "aria-label": "Sizing result" });
  out.append(
    h("div", { class: "size-head" },
      h("b", { text: `${fmt(before.mass, 0)} → ${fmt(after.mass, 0)} kg` }),
      h("span", { class: change > 0 ? "up" : "", text: `${change > 0 ? "+" : "−"}${fmt(Math.abs(change) * 100, 0)} %` }),
      h("small", { text: `${steps.length - 1} re-analys${steps.length - 1 === 1 ? "is" : "es"} · max util. ${fmtUtil(after.maxUtil)} · live ${fmt(after.deflection * 1000, 1)}\u202f/\u202f${fmt(after.deflectionLimit * 1000, 1)}\u00a0mm` })),
  );
  // Convergence: steel mass after each re-analysis, the original as a dashed line.
  const W = 340, H = 64, P = 10;
  const masses = steps.map((s) => s.mass);
  const lo = Math.min(...masses) * 0.96, hi = Math.max(...masses) * 1.02;
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(1, steps.length - 1);
  const y = (m) => H - 14 - ((m - lo) / (hi - lo || 1)) * (H - 24);
  const chart = document.createElementNS(SVG_NS, "svg");
  chart.setAttribute("viewBox", `0 0 ${W} ${H}`);
  chart.setAttribute("class", "size-chart");
  chart.setAttribute("aria-hidden", "true");
  const pts = steps.map((s, i) => [x(i), y(s.mass)]);
  el("path", { d: `M${pts.map((p) => p.join(",")).join("L")}L${x(steps.length - 1)},${H - 14}L${x(0)},${H - 14}Z`, class: "area" }, chart);
  el("line", { x1: P, x2: W - P, y1: y(before.mass), y2: y(before.mass), class: "base" }, chart);
  el("path", { d: `M${pts.map((p) => p.join(",")).join("L")}`, class: "ln" }, chart);
  steps.forEach((s, i) => el("circle", { cx: pts[i][0], cy: pts[i][1], r: 2.6, class: `pt ${s.phase}` }, chart));
  el("text", { x: P, y: H - 3 }, chart).textContent = "start";
  el("text", { x: W - P, y: H - 3, "text-anchor": "end" }, chart).textContent = `step ${steps.length - 1}`;
  out.append(chart);
  out.append(
    h("ul", { class: "size-groups" },
      ...r.groups.map((g) =>
        h("li", {},
          h("span", { class: g.from === g.to ? "same" : "", text: `${g.name && g.name !== short(g.from) ? `${g.name}: ` : ""}${g.locked ? `${short(g.to)} locked` : g.from === g.to ? `${short(g.to)} kept` : `${short(g.from)} → ${short(g.to)}`}` }),
          h("span", { class: "n", text: `${g.members.length} member${g.members.length === 1 ? "" : "s"}` })))),
  );
  return out;
}

$("sizeBtn").addEventListener("click", () => {
  const msg = $("sizeMsg");
  const t0 = performance.now();
  const r = sizeMembers(state.model);
  if (!r.ok) {
    msg.className = "size-msg bad";
    msg.textContent = r.reason;
    return;
  }
  const ms = performance.now() - t0;
  flushCommit();
  const from = state.frame;
  state.model = r.model;
  inspectorKey = "";
  lastSizing = { snapshot: JSON.stringify(r.model), result: r };
  msg.className = r.notes.length ? "size-msg bad" : "size-msg";
  msg.textContent = r.notes.length ? r.notes.join(" ") : `Done in ${ms < 10 ? fmt(ms, 1) : fmt(ms, 0)} ms`;
  update();
  commit(`Sized members: ${fmt(r.before.mass, 0)} → ${fmt(r.after.mass, 0)} kg`);
  // Ease line weights from the old sizes to the new ones.
  state.frame = from;
  morphTo(computeFrame());
});

/* ---------- revisions (undo / redo) ---------- */

let commitTimer;
let applying = false;

function scheduleCommit() {
  if (applying) return;
  clearTimeout(commitTimer);
  commitTimer = setTimeout(() => commit(), COMMIT_IDLE_MS);
}

/** Record the model as a new revision if it changed since the current one. */
function commit(label, extra) {
  clearTimeout(commitTimer);
  commitTimer = null;
  if (state.drag?.type === "node") return; // the drag commits once, on release
  const cur = revs.current;
  const snap = JSON.stringify(state.model);
  if (!cur || cur.snapshot === snap) return;
  revs.record(snap, label ?? describeChange(JSON.parse(cur.snapshot), state.model), extra);
  renderRevisions();
}

function flushCommit() {
  if (commitTimer) commit();
}

/** True if moving between two revisions crosses one that opened a new drawing. */
function crossesOpen(fromN, toN) {
  const [lo, hi] = fromN < toN ? [fromN, toN] : [toN, fromN];
  return revs.entries.some((e) => e.fit && e.n > lo && e.n <= hi);
}

function applyEntry(entry, fromN) {
  if (!entry) return;
  state.model = JSON.parse(entry.snapshot);
  const sel = state.selection;
  if (sel && sel.index >= (sel.type === "node" ? state.model.nodes : state.model.members).length) state.selection = null;
  state.pending = null;
  inspectorKey = "";
  if (crossesOpen(fromN, entry.n)) {
    if (is3D()) Object.assign(state.orbit, { yaw: ORIENTS.iso.yaw, pitch: ORIENTS.iso.pitch });
    fitView();
  }
  applying = true;
  update();
  syncDimUi();
  applying = false;
  renderRevisions();
}

function undo() {
  flushCommit();
  const from = revs.current.n;
  applyEntry(revs.undo(), from);
}
function redo() {
  flushCommit();
  const from = revs.current.n;
  applyEntry(revs.redo(), from);
}
function goToRevision(n) {
  flushCommit();
  const from = revs.current.n;
  if (n !== from) applyEntry(revs.goTo(n), from);
}

function renderRevisions() {
  const cur = revs.current;
  if (!cur) return;
  $("revList").replaceChildren(
    ...revs.recent(4).map((e) =>
      h(
        "tr",
        { class: e.n === cur.n ? "cur" : e.undone ? "undone" : "past" },
        h("td", { class: "rl", text: e.letter }),
        h("td", {}, h("button", {
          text: e.label,
          title: e.n === cur.n ? `Revision ${e.letter} (current): ${e.label}` : `Go to revision ${e.letter}: ${e.label}`,
          "aria-current": e.n === cur.n ? "true" : undefined,
          onclick: () => goToRevision(e.n),
        })),
      )
    )
  );
  $("undo").disabled = !revs.canUndo;
  $("redo").disabled = !revs.canRedo;
  const letter = revisionLetter(cur.n);
  $("tbRev").textContent = letter;
  $("undo").title = revs.canUndo ? `Undo “${cur.label}” (Ctrl+Z)` : "Nothing to undo";
  const next = revs.entries[revs.cursor + 1];
  $("redo").title = next ? `Redo “${next.label}” (Ctrl+Shift+Z)` : "Nothing to redo";
}

$("undo").addEventListener("click", undo);
$("redo").addEventListener("click", redo);

/* ---------- title block ---------- */

const titleInput = $("title");
titleInput.placeholder = "Untitled truss";
titleInput.addEventListener("input", () => {
  const v = titleInput.value.replace(/\s+/g, " ").trimStart();
  if (v) state.model.title = v;
  else delete state.model.title;
  saveToHash();
  scheduleCommit();
});
titleInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === "Escape") titleInput.blur();
});
titleInput.addEventListener("blur", () => flushCommit());

function renderTitleBlock() {
  const a = state.analysis;
  if (document.activeElement !== titleInput) titleInput.value = state.model.title ?? "";
  const chk = $("tbCheck");
  if (!state.model.members.length) {
    chk.textContent = "–";
    chk.className = "";
  } else if (!a.ok) {
    chk.textContent = "Unstable";
    chk.className = "bad";
  } else {
    const over = a.envelope.members.filter((m) => !m.ok).length;
    chk.textContent = over ? `${over} fail` : "Pass";
    chk.className = over ? "bad" : "ok";
  }
  $("tbMass").textContent = a.ok ? (a.mass >= 1000 ? `${fmt(a.mass / 1000, 2)} t` : `${fmt(a.mass, 0)} kg`) : "–";
}

/** Drawing scale at 96 CSS px per inch, rounded to two significant figures. */
function renderScale() {
  if (is3D()) {
    $("tbScale").textContent = "NTS";
    return;
  }
  const mmPerPx = 25.4 / 96;
  const n = 1000 / (state.cam.scale * mmPerPx);
  const p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  $("tbScale").textContent = `1:${Math.round(n / p) * p}`;
}

/* ---------- keyboard sheet and tour ---------- */

const keys = $("keys");
function openKeys() {
  if (!keys.open) keys.showModal();
}
$("keysBtn").addEventListener("click", openKeys);
$("keysClose").addEventListener("click", () => keys.close());
keys.addEventListener("click", (e) => {
  if (e.target === keys) keys.close(); // click on the backdrop
});
$("footTour").addEventListener("click", () => {
  scrollTo({ top: 0, behavior: "instant" });
  runTour();
});
$("tourBtn").addEventListener("click", () => {
  keys.close();
  runTour();
});

/** Screen rectangle around the middle joint of the top chord, for the tour. */
function heroJointRect() {
  const { nodes } = state.model;
  if (!nodes.length) return null;
  const xs = nodes.map((n) => n.x);
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  const top = Math.max(...nodes.map((n) => n.y));
  let best = 0;
  nodes.forEach((n, i) => {
    const b = nodes[best];
    const score = Math.abs(n.y - top) * 10 + Math.abs(n.x - mid);
    if (score < Math.abs(b.y - top) * 10 + Math.abs(b.x - mid)) best = i;
  });
  const r = svg.getBoundingClientRect();
  const [px, py] = projectNode(nodes[best]);
  return new DOMRect(r.left + px - 16, r.top + py - 16, 32, 32);
}

function runTour() {
  if (state.selection && isPhone()) {
    state.selection = null;
    update();
  }
  const phone = isPhone();
  startTour(
    [
      {
        target: () => $("sheet"),
        pad: -2,
        // Sit in the open paper above the truss rather than on top of it.
        at: (w) => {
          const r = $("sheet").getBoundingClientRect();
          const [, topY] = toScreen(0, Math.max(...state.model.nodes.map((n) => n.y), 0));
          return { left: r.left + r.width / 2 - w / 2, top: Math.max(r.top + 150, r.top + topY - 230) };
        },
        title: "A footbridge, already designed",
        body: "Every member is checked against CSA S16 for every NBCC load combination. Blue is tension, red is compression, and line weight is how hard the member is working.",
      },
      {
        target: heroJointRect,
        pad: 4,
        title: phone ? "Drag a joint" : "Drag any joint",
        body: "The truss re-solves while you drag, in well under a millisecond. Try lifting the top chord and watch the utilisations change.",
      },
      {
        target: () => document.querySelector(".viewpick"),
        title: "Step through the results",
        body: "Show one load case, one factored combination, or the design envelope. The [ and ] keys step through them, and the drawing eases from one to the next.",
      },
      {
        target: () => $("membersSection"),
        pad: 0,
        title: "Every member, every combination",
        body: "Utilisation is the worst factored force over the factored resistance. Select a member to see its hand calc with λ, Cr, Tr and the governing combination.",
      },
      {
        target: () => document.querySelector(".titleblock"),
        pad: 2,
        title: "Every edit is a revision",
        body: phone
          ? "The title strip keeps the revision letter and the code check. Undo and redo sit at the top of the screen."
          : "The revision block lists your last edits. Ctrl+Z and Ctrl+Shift+Z step through them, and ? opens every shortcut.",
      },
    ],
    {
      onEnd: () => {
        try { localStorage.setItem(TOUR_KEY, "1"); } catch {}
      },
    }
  );
}

/* ---------- phone bottom sheet ---------- */

const inspector = $("inspector");
const grip = $("bsGrip");
function setCollapsed(c) {
  inspector.classList.toggle("collapsed", c);
  grip.setAttribute("aria-expanded", String(!c));
}
$("bsClose").addEventListener("click", () => {
  state.selection = null;
  update();
});
let gripStart = null;
grip.addEventListener("pointerdown", (e) => {
  gripStart = e.clientY;
  grip.setPointerCapture(e.pointerId);
});
grip.addEventListener("pointerup", (e) => {
  if (gripStart === null) return;
  const dy = e.clientY - gripStart;
  gripStart = null;
  if (dy > 40) setCollapsed(true);
  else if (dy < -30) setCollapsed(false);
  else setCollapsed(!inspector.classList.contains("collapsed"));
});
grip.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    setCollapsed(!inspector.classList.contains("collapsed"));
  }
});
grip.addEventListener("click", (e) => e.preventDefault());

/* ---------- boot ---------- */

let initial = null;
const hashMatch = location.hash.match(/^#t=(.+)$/);
if (hashMatch) {
  try { initial = decodeModel(hashMatch[1]); } catch { initial = null; }
}
setTool("select");
$("tbDate").textContent = new Date().toISOString().slice(0, 10);
loadModel(initial ?? buildPreset("pratt"));
revs.reset(JSON.stringify(state.model), initial ? "Opened from a shared link" : "Issued for review");
clearTimeout(commitTimer);
renderRevisions();
// A version-1 link had one set of loads: open it on that case so its numbers read as before.
if (initial && isLegacyLink(hashMatch[1])) setView({ type: "case", id: "L" }, { animate: false });

// First visit: open on the solved bridge with its governing member's hand calc, then offer the tour.
let seenTour = true;
try { seenTour = !!localStorage.getItem(TOUR_KEY); } catch {}
if (!initial) {
  const g = state.analysis.ok ? state.analysis.envelope.governing : null;
  if (g && !isPhone()) select({ type: "member", index: g.index });
  if (!seenTour) setTimeout(() => runTour(), 700);
}
