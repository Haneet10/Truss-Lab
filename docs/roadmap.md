# Roadmap

## Truss Lab — from 2026-12-14

Goal: turn the hand-calc truss sketcher into a small structural design tool a
Canadian engineering student or junior designer would actually use: real load
cases, code combinations, real steel sections and code checks, automatic
member sizing, space trusses and frames, with a drawing-office identity.

- [x] **Day 1 — Load cases and NBCC combinations.** Dead, live, snow and wind cases with loads stored per case on each joint; member self-weight; NBCC 2020 Table 4.1.3.2.-A ultimate combinations (1.25D / 0.9D variants, companion loads, wind cases as alternatives) and serviceability combinations; one LU factorisation reused for every case, combinations by superposition; envelope with governing combination per member. Share links v2 (v1 links still open). UI: load-case list and editor, result picker on the sheet (cases, combinations, envelope) with `[` `]` stepping and a calm 320 ms morph between results.
- [x] **Day 2 — Steel sections and CSA S16 checks.** Section library (square HSS, round HSS, round bar) computed from nominal geometry; CSA S16-19 gross-section tension, compression with the n = 1.34 column curve, slenderness limits and a Class 3 check on every library section; utilisation column with bars; a hand-calc sheet in the member inspector that shows λ, Cr, Tr and the governing combination. Presets redesigned as realistic problems (footbridges, a Waterloo roof with snow and wind uplift, a hoist bracket).
- [x] **Day 3 — Drawing-office identity and flow.** Give Truss Lab its own look (drafting sheet with title block and revision strip, drafting-ink palette, light vellum and dark blueprint themes); first-visit flow that opens on a solved bridge with a short guided tour; phone layout with a bottom sheet for the inspector; undo/redo; keyboard map overlay.
- [x] **Day 4a — Member sizing optimiser.** Groups of members sharing a section; lightest library section per group (same shape family, Class 3) that passes every ULS combination and slenderness, iterating for self-weight and indeterminate trusses, then an upward-only settle; deflection limit (span/360 under specified live or snow) by best stiffness per kilogram; before/after mass, a convergence chart and per-group changes, recorded as one revision; tests against hand-sized members, local minimality of every preset and a deflection-governed shallow truss.
- [x] **Day 4b — Sizing groups by role.** Auto-detect top chord, bottom chord, verticals and diagonals as groups; let the user regroup members and pick each group's shape family; lock a group; sizing summary in the JSON export.
- [x] **Day 5 — 3D space trusses.** 3-DOF-per-joint solver with the same cases, combinations and checks; zero-dependency orbit view (projected SVG) with depth cues; presets: transmission tower, space-frame roof, tripod; tests against closed-form tripod and tetrahedron results.
- [x] **Day 6 — 2D frames.** Beam-column elements with moment releases, member distributed loads, bending moment and shear diagrams, S16 combined axial and bending interaction (13.8); tests against portal-frame and propped-cantilever closed forms.
- [x] **Day 7 — Validation and polish.** docs/validation.md against textbook examples, printable calculation report per member, README screenshots and usage guide, performance budget and accessibility pass, release notes for 2.0.

### Backlog

- Second-order effects for sway frames (S16 8.4): notional loads with U2 amplification, or a P-Δ analysis per combination. Frames today are first order with K = 1, and the calc sheet says so.
- Point loads and applied moments along frame members (today: uniform member loads and joint loads).

- Drawing new joints directly in the 3D view (today a space truss grows from the inspector's "Add joint" and coordinate fields).

- Net-section fracture and connection checks (needs bolt and weld details).
- Aluminium members to CSA S157 instead of the generic column curve.
