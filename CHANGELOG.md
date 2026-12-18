# Changelog

## 2.0.0 — 2026-12-18

Truss Lab grew from a 2D truss sketcher into a small steel design tool. This
release closes the seven-day roadmap in [docs/roadmap.md](docs/roadmap.md).

### Added

- **Calculation report.** `Report` (or `R`) opens a printable report: summary,
  basis of design, load cases, NBCC combinations, unfactored support reactions,
  member schedule and one CSA S16 check per member with the equations written
  out. Prints to letter paper or PDF; `Ctrl P` prints the report, not the app.
- **Independent validation.** Every preset and three extra indeterminate
  structures are solved again by PyNite, an independent finite-element program,
  and compared case by case (forces, end moments, reactions, displacements):
  agreement to about 10⁻¹⁴. A CI job re-runs PyNite from scratch on each push.
  Write-up in [docs/validation.md](docs/validation.md).
- **Performance budget** tests: a full solve of every preset in under 8 ms
  (today ≤ 1.1 ms), a 161-member truss in under 8 ms, report and sizing budgets.
- [docs/usage.md](docs/usage.md), a step-by-step guide.

### Changed

- Accessibility pass with axe-core: the page has a real heading, the members
  table and report scroll areas are keyboard-focusable regions, the editing
  toolbar is no longer a `nav`, and the active load case total has enough
  contrast. No violations in either theme at 375 px or 1440 px.

### Since 1.0 (Days 1–6)

- 1.1 Load cases (dead, live, snow, wind), self-weight, NBCC 2020 combinations,
  envelope; HSS and bar library with CSA S16-19 tension, compression and
  slenderness checks; share links v2.
- 1.2 Drafting-sheet identity (vellum and blueprint), title and revision
  blocks, undo/redo, guided tour, phone bottom sheet; member sizing optimiser.
- 1.3 Sizing groups by role; 3D space trusses with an orbit view.
- 1.4 Plane frames: beam-columns, hinges, member loads, moment, shear and
  axial diagrams, S16 13.8 beam-column checks.

## 1.0.0 — 2026-11-04

Interactive 2D truss solver: draw, load, solve with the direct stiffness
method, factor-of-safety colouring.
