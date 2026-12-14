# Roadmap

## Truss Lab — from 2026-12-14

Goal: turn the hand-calc truss sketcher into a small structural design tool a
Canadian engineering student or junior designer would actually use: real load
cases, code combinations, real steel sections and code checks, automatic
member sizing, space trusses and frames, with a drawing-office identity.

- [x] **Day 1 — Load cases and NBCC combinations.** Dead, live, snow and wind cases with loads stored per case on each joint; member self-weight; NBCC 2020 Table 4.1.3.2.-A ultimate combinations (1.25D / 0.9D variants, companion loads, wind cases as alternatives) and serviceability combinations; one LU factorisation reused for every case, combinations by superposition; envelope with governing combination per member. Share links v2 (v1 links still open). UI: load-case list and editor, result picker on the sheet (cases, combinations, envelope) with `[` `]` stepping and a calm 320 ms morph between results.
- [x] **Day 2 — Steel sections and CSA S16 checks.** Section library (square HSS, round HSS, round bar) computed from nominal geometry; CSA S16-19 gross-section tension, compression with the n = 1.34 column curve, slenderness limits and a Class 3 check on every library section; utilisation column with bars; a hand-calc sheet in the member inspector that shows λ, Cr, Tr and the governing combination. Presets redesigned as realistic problems (footbridges, a Waterloo roof with snow and wind uplift, a hoist bracket).
- [ ] **Day 3 — Drawing-office identity and flow.** Give Truss Lab its own look (drafting sheet with title block and revision strip, drafting-ink palette, light vellum and dark blueprint themes); first-visit flow that opens on a solved bridge with a short guided tour; phone layout with a bottom sheet for the inspector; undo/redo; keyboard map overlay.
- [ ] **Day 4 — Member sizing optimiser.** Member groups (top chord, bottom chord, webs); pick the lightest library section per group that passes every ULS combination and slenderness, iterating for indeterminate trusses; deflection limit (span/360 under specified live or snow); before/after mass and a calm convergence view; tests against hand-sized members.
- [ ] **Day 5 — 3D space trusses.** 3-DOF-per-joint solver with the same cases, combinations and checks; zero-dependency orbit view (projected SVG) with depth cues; presets: transmission tower, space-frame roof, tripod; tests against closed-form tripod and tetrahedron results.
- [ ] **Day 6 — 2D frames.** Beam-column elements with moment releases, member distributed loads, bending moment and shear diagrams, S16 combined axial and bending interaction (13.8); tests against portal-frame and propped-cantilever closed forms.
- [ ] **Day 7 — Validation and polish.** docs/validation.md against textbook examples, printable calculation report per member, README screenshots and usage guide, performance budget and accessibility pass, release notes for 2.0.

### Backlog

- Net-section fracture and connection checks (needs bolt and weld details).
- Aluminium members to CSA S157 instead of the generic column curve.
