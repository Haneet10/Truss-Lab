/**
 * A short guided tour: a spotlight that glides between parts of the page and
 * a card that explains each one. The page stays live underneath, so a
 * visitor can drag the joint the tour points at. Calm by design: no pulsing,
 * one eased move per step, instant under prefers-reduced-motion.
 *
 * steps: [{ target: () => Element | DOMRect | null, title, body, pad?, at?: (w, h) => { left, top } }]
 */

const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
};

let active = null;

export function tourActive() {
  return !!active;
}

export function startTour(steps, { onEnd } = {}) {
  if (active) active.end(false);
  const spot = h("div", { class: "tour-spot", "aria-hidden": "true" });
  const card = h("div", { class: "tour-card", role: "dialog", "aria-modal": "false", "aria-labelledby": "tourTitle", tabindex: "-1" });
  document.body.append(spot, card);
  const returnFocus = document.activeElement;
  let i = 0;

  const rectOf = (step) => {
    const t = step.target();
    if (!t) return null;
    const r = t instanceof Element ? t.getBoundingClientRect() : t;
    const pad = step.pad ?? 6;
    return { left: r.left - pad, top: r.top - pad, width: r.width + 2 * pad, height: r.height + 2 * pad };
  };

  function place() {
    const step = steps[i];
    const r = rectOf(step);
    const vw = innerWidth;
    const vh = innerHeight;
    if (r) {
      Object.assign(spot.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, display: "" });
    } else {
      Object.assign(spot.style, { left: `${vw / 2}px`, top: `${vh / 2}px`, width: "0px", height: "0px" });
    }
    if (vw <= 900) return; // phones: the card sits at the foot of the screen (CSS)
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const gap = 14;
    let left, top;
    const at = step.at?.(cw, ch);
    if (at) {
      ({ left, top } = at);
    } else if (!r) {
      left = (vw - cw) / 2;
      top = (vh - ch) / 2;
    } else if (r.top + r.height + gap + ch < vh - 8) {
      left = r.left;
      top = r.top + r.height + gap;
    } else if (r.top - gap - ch > 8) {
      left = r.left;
      top = r.top - gap - ch;
    } else if (r.left - gap - cw > 8) {
      left = r.left - gap - cw;
      top = r.top + r.height / 2 - ch / 2;
    } else {
      left = r.left + r.width / 2 - cw / 2;
      top = r.top + r.height / 2 - ch / 2;
    }
    card.style.left = `${Math.max(12, Math.min(left, vw - cw - 12))}px`;
    card.style.top = `${Math.max(12, Math.min(top, vh - ch - 12))}px`;
  }

  function show() {
    const step = steps[i];
    const t = step.target();
    if (t instanceof Element) {
      const r = t.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) t.scrollIntoView({ block: "center", behavior: "instant" });
    }
    const last = i === steps.length - 1;
    card.replaceChildren(
      h("header", { role: "none" },
        h("span", { class: "step-no", text: `Tour · ${i + 1} of ${steps.length}` }),
        h("span", { class: "ticks", "aria-hidden": "true" }, ...steps.map((_, k) => h("i", { class: k <= i ? "on" : "" })))),
      h("h3", { id: "tourTitle", text: step.title }),
      h("p", { text: step.body }),
      h("footer", {},
        h("button", { class: "bare", text: last ? "Close" : "Skip tour", onclick: () => end(true) }),
        i > 0 ? h("button", { class: "quiet", text: "Back", onclick: () => go(i - 1) }) : "",
        h("button", { class: "primary", text: last ? "Start drawing" : "Next", onclick: () => (last ? end(true) : go(i + 1)) })),
    );
    place();
    card.focus({ preventScroll: true });
  }

  function go(k) {
    i = Math.max(0, Math.min(steps.length - 1, k));
    show();
  }

  const onKey = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      end(true);
    } else if (e.key === "ArrowRight" && card.contains(document.activeElement)) go(i + 1);
    else if (e.key === "ArrowLeft" && card.contains(document.activeElement)) go(i - 1);
  };
  const onMove = () => place();

  function end(finished) {
    removeEventListener("keydown", onKey, true);
    removeEventListener("resize", onMove);
    removeEventListener("scroll", onMove, true);
    spot.remove();
    card.remove();
    active = null;
    if (returnFocus instanceof HTMLElement) returnFocus.focus({ preventScroll: true });
    onEnd?.(finished);
  }

  addEventListener("keydown", onKey, true);
  addEventListener("resize", onMove);
  addEventListener("scroll", onMove, true);
  active = { end, place };
  show();
  return active;
}

/** Re-measure the spotlight, e.g. after the drawing moved under it. */
export function refreshTour() {
  active?.place();
}
