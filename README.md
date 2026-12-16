# Truss Lab

[![ci](https://github.com/Haneet10/Truss-Lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Haneet10/Truss-Lab/actions/workflows/ci.yml)
![No dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![License](https://img.shields.io/badge/license-MIT-green)

**Draw a steel truss in the browser, flat or in 3D, give it dead, live, snow and wind loads, and watch every building-code load combination get checked against the steel design standard as you drag.**

**[Open the live app →](https://haneet10.github.io/Truss-Lab/)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img alt="Truss Lab on its vellum drafting sheet: an 18 m Pratt footbridge after member sizing cut its steel from 879 to 607 kg, members coloured by tension and compression with utilisation labels, millimetre dimension strings, a revision block and title block on the sheet, and the CSA S16 hand calc for the governing end post in the panel" src="docs/screenshot-light.png">
</picture>

## What it does

- **Live solve.** Every edit re-solves the structure with the direct stiffness method, fast enough to run on each mouse move.
- **Load cases.** Dead, live, snow and wind cases, each with its own joint loads. Dead cases can include member self-weight.
- **Code combinations.** The ultimate and serviceability combinations of NBCC 2020 Table 4.1.3.2.-A are generated from your cases, including the 0.9D uplift checks and companion loads. Wind cases are treated as alternatives.
- **Real steel sections.** Square and round HSS (350W Class C) and round bar (300W), with properties computed from their geometry.
- **CSA S16 checks.** Tension and compression resistance, the column curve, and slenderness limits on every member under every ultimate combination. The worst result is kept as an envelope with its governing combination.
- **Space trusses.** Transmission towers, space-frame roofs and tripods solve in 3D with the same cases, combinations and checks. Drag to orbit, Shift-drag to pan, and snap to iso, front, side or plan with `1`–`4`; nearer members draw darker and heavier so depth reads without shading.
- **Sizes members for you.** One click picks the lightest section for each group that passes every ultimate combination, then stiffens until live or snow deflection is within span/360. It shows the mass saved, how it converged, and what changed.
- **Groups by role.** Top chord, bottom chord, verticals and diagonals are read off the geometry so each gets one size. Pick each group's shape family, lock a group to keep its sections, or move a member to another group. Hover a group to see its members on the sheet.
- **A drafting sheet, not a dashboard.** Vellum and blueprint themes, a sheet border with zone references, dimension strings in millimetres, and a title block that carries the drawing title, scale, date, revision and code-check status.
- **Every edit is a revision.** Undo and redo move through a revision block (0, A, B, C…) that describes each edit in plain words, such as "Moved joint 4 to (9.0, 3.5) m". Click a revision to go back to it.
- **Shows its working.** Select a member to see a short hand calc with λ, Cr, Tr, the factored force and the combination it came from.
- **Step through results.** A picker on the drawing shows any case, combination or the design envelope. `[` and `]` step through them, and the drawing eases between results instead of jumping.
- **Stability diagnostics.** The app shows Maxwell's count `m + r − 2j` (`3j` in space). If the stiffness matrix is singular, it names the joint and the axis it can move along.
- **Presets as design problems.** Pratt, Howe and Warren footbridges, a 12 m roof truss in Waterloo under snow and wind uplift, a wall-mounted hoist bracket, and in 3D a 12 m lattice transmission tower under wind and ice, an 8 m × 8 m space-frame roof under snow and a shear-leg tripod.
- **Shareable.** The model, including its load cases, is encoded in the URL. Export writes the model, every combination, the envelope and a per-group sizing summary to JSON.
- **Zero dependencies.** Plain ES modules with no build step and no framework.

## Using it

| Tool | Key | Action |
|---|---|---|
| Select | `V` | Drag joints, drag empty space to pan, scroll to zoom, `Del` deletes |
| Joint | `J` | Click to place a joint (snaps to a 0.5 m grid) |
| Member | `M` | Click joint → joint to connect; click empty space to add and connect in one go; `Esc` stops |
| Support | `S` | Click a joint to cycle free → pin → roller (vertical) → roller (horizontal) |
| Load | `L` | Click a joint to add 10 kN down to the active load case, then edit Fx / Fy in the panel |
| Results | `[` `]` `E` | Step through cases and combinations; `E` returns to the design envelope |
| Fit | `F` | Fit the drawing to the screen |
| Undo / redo | `Ctrl` `Z` / `Ctrl` `Shift` `Z` | Step through revisions |
| Shortcuts | `?` | Show every shortcut and replay the tour |
| Theme | `T` | Switch between vellum and blueprint |

In a 3D model, drag empty paper to orbit, Shift-drag to pan, use `1`–`4` (or the Iso / Front / Side / Plan strip) for set views and the arrow keys to turn the view from the keyboard. Joints are edited in the inspector, which gains a z coordinate, an Fz load and the 3D supports (pin, roller, and guides that slide along x or z).

<img alt="The 12 m lattice transmission tower in Truss Lab's 3D view on the blueprint theme: an isometric projection over a ground grid, legs, face diagonals and cross-arms coloured by tension and compression, nearer members drawn darker, with Iso, Front, Side and Plan view tabs and an axis triad" src="docs/screenshot-3d.png">

First visit opens on a solved footbridge with a five-step tour. On a phone, the member check opens as a bottom sheet you can swipe down.

Pick a load case in the panel to make it active: the Load tool and the joint inspector edit that case. Click any member, or its row in the table, to change its section and see its design check.

## For engineers

[`src/solver.js`](src/solver.js) assembles the stiffness matrix once, LU-factorises the free block and solves each load case as a separate right-hand side. Combinations are superposed from the case results, which is exact for a linear model. [`src/loads.js`](src/loads.js) generates the NBCC combinations and [`src/sections.js`](src/sections.js) holds the section library and the CSA S16-19 resistances:

- Tension: `Tr = φ A Fy` (13.2)
- Compression: `Cr = φ A Fy (1 + λ²ⁿ)^(−1/n)`, `λ = (KL/r)√(Fy/π²E)`, `K = 1`, `n = 1.34` (13.3.1)
- Slenderness: `KL/r ≤ 200` in compression and `L/r ≤ 300` in tension (10.4.2)

Units are m, kN, MPa and mm². **Assumptions:** pin-jointed members carrying axial force only, loads applied at the joints, linear-elastic material and small displacements. Connections, net-section fracture and joint eccentricity are not checked. Treat the result as a design aid, not a substitute for an engineer's review.

The full method, the combination table and the section-property derivation are in [docs/method.md](docs/method.md). Member sizing ([`src/optimise.js`](src/optimise.js)) is described there too. Space trusses use the same assembly with three freedoms per joint; the method, supports and closed-form checks are in the same document. The plan for the next stages (2D frames, validation report) is in [docs/roadmap.md](docs/roadmap.md).

## Tests

```bash
npm test
```

The suite uses Node's built-in test runner, so there is nothing to install. Results are checked against independent calculations:

- Method of joints on a symmetric triangle, method of sections on a Pratt bridge, `δ = PL/EA`, Euler buckling
- Section properties against closed forms (sharp square, circle, annulus) and every library section Class 3 or better
- The S16 column curve at both limits: squash load when stocky, Euler when slender, plus a full hand calc
- The combination generator against the NBCC table, superposition of factored cases and self-weight equilibrium
- Every preset passes every combination and is in equilibrium; wind uplift reverses the roof's bottom chord
- Share links round-trip, version-1 links still open, and hostile links fall back to safe defaults
- Sizing picks the hand-sized chord (A ≥ Tf/φFy) and diagonal, every sized preset is locally minimal, and a shallow truss is stiffened to span/360
- Space trusses against closed forms: tripod legs `PL/3H`, apex settlement by virtual work, tetrahedron legs and base ring `Pa/9H`, a plane truss re-solved in 3D, tower overturning equilibrium
- Role detection on the Pratt, Fink, space roof and tower; group families, locks and share links with groups
- The revision log undoes, redoes and describes each kind of edit

## Running locally

Browsers don't load ES modules from `file://`, so serve the folder with any static server:

```bash
npm start            # or: python -m http.server
```

## Project layout

```
index.html            app shell: sheet, title block, revision block, panel, shortcuts
styles.css            vellum and blueprint themes, layout, phone bottom sheet
fonts/                IBM Plex Mono and Plex Sans Condensed (SIL OFL 1.1)
src/solver.js         direct stiffness solver, cases, combinations, envelope (pure, tested)
src/loads.js          load cases, NBCC combinations, self-weight
src/sections.js       HSS and bar library, CSA S16 resistances
src/link.js           share-link encoding
src/presets.js        starter design problems
src/optimise.js       member sizing: strength, then span/360 deflection
src/roles.js          member roles (chords, verticals, diagonals) and sizing groups
src/history.js        revision log behind undo and redo
src/revisions.js      plain-language description of an edit
src/tour.js           first-visit guided tour
src/app.js            SVG editor and 3D orbit view, drafting sheet, result picker, panel and hand-calc sheet
tests/                hand-checked test cases
docs/                 method, roadmap, screenshots
.github/workflows/    CI: tests on every push and PR, then deploy to GitHub Pages
```

## License

MIT. The bundled IBM Plex fonts are under the SIL Open Font License 1.1 ([fonts/OFL.txt](fonts/OFL.txt)).
