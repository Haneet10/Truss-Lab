# Validation

How Truss Lab's numbers are checked, and how far they can be trusted. Every
check below runs in CI on each push (`npm test`, plus a job that re-solves
the cross-check with an independent program from scratch).

| Layer | Checked against | Where | Agreement |
|---|---|---|---|
| Stiffness analysis: plane and space trusses, plane frames | PyNite, an independent 3D finite-element program, on every preset and three extra indeterminate structures | [`tests/validation.test.js`](../tests/validation.test.js) | 10⁻¹⁴ relative (round-off) |
| Stiffness analysis | Closed-form and textbook hand solutions | `tests/solver`, `space`, `frame` | exact to 10⁻⁶ or better |
| Load combinations | NBCC 2020 Table 4.1.3.2.-A, case by case | `tests/loads.test.js` | exact |
| Section properties | Closed forms (circle, annulus, sharp square) | `tests/sections.test.js` | exact |
| CSA S16-19 resistances | Hand calculation (below) and the column curve's limits | `tests/sections.test.js`, `frame.test.js` | exact |
| Calculation report | The same S16 functions the app uses | `tests/report.test.js` | identical numbers |
| Speed | 8 ms budget per full solve (half a 60 fps frame) | `tests/perf.test.js` | ≤ 1.1 ms on every preset |

## 1. Independent finite-element cross-check

[PyNite](https://github.com/JWock82/Pynite) (PyNiteFEA 3.3.0) is a
general-purpose 3D frame program written independently of this project.
[`scripts/crosscheck-models.mjs`](../scripts/crosscheck-models.mjs) flattens
every model to plain data (coordinates, restrained freedoms, E, A, I, end
releases, loads per case); [`scripts/crosscheck.py`](../scripts/crosscheck.py)
builds each one in PyNite and solves every load case; the test then solves
the same cases with Truss Lab and compares:

- member axial force at mid-length (tension positive),
- frame member end forces and end moments, in **global** axes so the two
  programs' local-axis conventions cannot hide or create a difference,
- every support reaction, including fixed-base moments,
- every joint displacement.

The modelling is deliberately different where it can be, so the check is not
the same arithmetic twice:

| | Truss Lab | PyNite model |
|---|---|---|
| Plane structures | 2 or 3 freedoms per joint | full 3D, out-of-plane freedoms held |
| Truss members | axial bar element `EA/L` | 3D frame element with both bending rotations released at each end |
| Frame hinges | static condensation of the end rotation | PyNite's own member-end release |
| Self-weight on trusses | half lumped at each end joint | uniform load along the member |
| Member loads | exact fixed-end forces | PyNite's distributed-load routine |

Largest difference over every load case, relative to the largest value of
that quantity in the case:

| Model | Type | Joints / members | Cases | Axial force | End moments | Reactions | Displacements |
|---|---|---|---|---|---|---|---|
| 18 m Pratt footbridge | plane truss | 12 / 21 | D, L | 5 × 10⁻¹⁵ | – | 5 × 10⁻¹⁵ | 5 × 10⁻¹⁵ |
| 18 m Howe footbridge | plane truss | 12 / 21 | D, L | 5 × 10⁻¹⁵ | – | 7 × 10⁻¹⁵ | 2 × 10⁻¹⁵ |
| 15 m Warren footbridge | plane truss | 11 / 19 | D, L | 8 × 10⁻¹⁵ | – | 8 × 10⁻¹⁵ | 6 × 10⁻¹⁵ |
| 12 m Fink roof truss, Waterloo | plane truss | 8 / 13 | D, S, W1 | 3 × 10⁻¹⁵ | – | 3 × 10⁻¹⁵ | 1 × 10⁻¹⁵ |
| Wall-mounted hoist bracket | plane truss | 7 / 10 | D, L | 2 × 10⁻¹⁵ | – | 2 × 10⁻¹⁵ | 2 × 10⁻¹⁵ |
| Cross-braced panel (internally indeterminate) | plane truss | 6 / 11 | D, L, W1 | 8 × 10⁻¹⁶ | – | 9 × 10⁻¹⁶ | 9 × 10⁻¹⁶ |
| 12 m lattice transmission tower | space truss | 22 / 58 | D, S, W1 | 2 × 10⁻¹⁴ | – | 2 × 10⁻¹⁴ | 2 × 10⁻¹⁴ |
| 8 m × 8 m space-frame roof | space truss | 41 / 128 | D, S | 1 × 10⁻¹⁴ | – | 1 × 10⁻¹⁴ | 1 × 10⁻¹⁴ |
| Shear-leg tripod | space truss | 4 / 3 | D, L | 5 × 10⁻¹⁶ | – | 4 × 10⁻¹⁶ | 4 × 10⁻¹⁶ |
| 9 m portal frame, fixed bases | frame | 4 / 3 | D, S, W1 | 1 × 10⁻¹⁴ | 8 × 10⁻¹⁵ | 3 × 10⁻¹⁵ | 1 × 10⁻¹⁴ |
| 14 m pitched portal, pinned bases | frame | 5 / 4 | D, S, W1 | 2 × 10⁻¹⁴ | 3 × 10⁻¹⁴ | 2 × 10⁻¹⁴ | 5 × 10⁻¹⁴ |
| 7 m propped cantilever | frame | 2 / 1 | D, L | 0 | 5 × 10⁻¹⁶ | 2 × 10⁻¹⁶ | 0 |
| Three-span continuous beam, point load | frame | 5 / 4 | D, L | 0 | 1 × 10⁻¹⁵ | 4 × 10⁻¹⁶ | 1 × 10⁻¹⁵ |
| Two-bay frame, hinge, sloped leg, mixed bases | frame | 6 / 5 | D, S, W1 | 4 × 10⁻¹⁴ | 5 × 10⁻¹⁴ | 2 × 10⁻¹⁴ | 5 × 10⁻¹⁴ |

Both programs solve the same linear-elastic small-displacement problem
exactly, so agreement should be at round-off, and it is: the worst
difference is about 5 × 10⁻¹⁴ of the largest value. The test fails at
10⁻⁷. Combinations are linear sums of these case results (checked
separately in `tests/loads.test.js`), so they inherit the agreement.

To reproduce:

```bash
node scripts/crosscheck-models.mjs        # tests/fixtures/crosscheck-models.json
python -m pip install PyNiteFEA==3.3.0
python scripts/crosscheck.py              # tests/fixtures/crosscheck-reference.json
node --test tests/validation.test.js
```

The test also fails if the committed models file no longer matches the
presets, so a changed preset cannot silently skip the cross-check.

## 2. Closed-form and textbook solutions

Each is a test with the formula written in it. Sources: Hibbeler,
*Structural Analysis*, 10th ed. (method of joints and sections, virtual
work); Kassimali, *Matrix Analysis of Structures*, 2nd ed.; McGuire,
Gallagher and Ziemian, *Matrix Structural Analysis*, 2nd ed.; Roark's
*Formulas for Stress and Strain*, 8th ed., Table 8.1 (beams).

| Structure | Quantity | Closed form | Test |
|---|---|---|---|
| Symmetric triangle, apex load | member forces | method of joints | `solver.test.js` |
| Pratt bridge | chord and diagonal forces | method of sections | `solver.test.js` |
| Single bar | elongation | `δ = PL/EA` | `solver.test.js` |
| Pinned strut | buckling load | `Pcr = π²EI/L²` | `solver.test.js` |
| Tripod, apex load | leg force, base thrust | `N = −PL/3H`, `H = PR/3H` | `space.test.js` |
| Tripod | apex settlement | virtual work `Σ N n L/EA` | `space.test.js` |
| Regular tetrahedron | legs, base ring | `−PL/3H`, `Pa/9H` | `space.test.js` |
| Plane truss solved in 3D | every force | equals the plane answer | `space.test.js` |
| Propped cantilever, UDL | reactions, moments, deflection | `3wL/8`, `wL²/8`, `9wL²/128`, `wL⁴/184.6EI` | `frame.test.js` |
| Fixed–fixed beam, UDL | end, mid moments, deflection | `wL²/12`, `wL²/24`, `wL⁴/384EI` | `frame.test.js` |
| Simply supported beam, UDL | moment, deflection | `wL²/8`, `5wL⁴/384EI` | `frame.test.js` |
| Hinge on a fixed end | becomes a prop | propped-cantilever values | `frame.test.js` |
| Fixed-base portal | eaves and beam loads | slope-deflection solution | `frame.test.js` |

## 3. CSA S16-19 hand calculation

Top chord of the Pratt footbridge, member 9 (joints 10–11), HSS
102×102×6.4, 350W, L = 3.000 m, K = 1, under U2 = 1.25D + 1.5L.

Section (nominal geometry, outside corner radius 2t): A = 2 342 mm²,
r = 38.57 mm.

```
KL/r = 1.0 × 3000 / 38.57                           = 77.8      ≤ 200 ✓   (10.4.2)
λ    = (KL/r) √(Fy / π²E) = 77.8 × √(350 / (π² × 200 000))
     = 77.8 × 0.013 316                             = 1.036              (13.3.1)
λ²ⁿ  = 1.036^2.68 = e^(2.68 × 0.035 08)             = 1.099
Cr   = φ A Fy (1 + λ²ⁿ)^(−1/n)
     = 0.9 × 2 342 × 350 × 2.099^(−0.746) / 10³
     = 737.7 × 0.575                                = 424.2 kN
Cf   = 180.4 kN (from analysis, U2)
Cf / Cr = 180.4 / 424.2                             = 0.43   ✓
```

The app's hand-calc panel and the calculation report print the same 77.8,
1.036, 424.2 kN and 0.43; `tests/report.test.js` asserts that the report's
numbers are the ones the S16 functions return. The column curve itself is
tested at both ends: it gives the squash load φAFy as λ → 0 and approaches
the Euler load as λ grows.

## 4. Performance

`tests/perf.test.js` holds the budget. The app re-solves everything (each
case, each combination, each member check) on every pointer move, so a solve
must fit in half a 60 fps frame. Medians in Node 22 on a cloud build container:

| Model | Full solve | Report | Sizing |
|---|---|---|---|
| 8 m × 8 m space-frame roof (128 members) | 1.1 ms | 1.9 ms | 2 ms |
| 12 m tower (58 members) | 0.6 ms | 1.0 ms | 2 ms |
| 40-panel truss (161 members, 82 joints) | under 8 ms (budget) | | |
| Every other preset | ≤ 0.5 ms | ≤ 0.6 ms | ≤ 5 ms |

In the browser, dragging a joint on the Pratt bridge holds 60 fps
(Playwright, headless Chromium: median and 95th-percentile frame 16.7 ms).

## 5. Accessibility

axe-core 4 (WCAG 2.1 A/AA and best-practice rules) reports no violations on
the app or the open calculation report, in both themes, at 375 px and
1440 px. Every control is reachable by keyboard; dialogs trap focus and
return it to the button that opened them; motion honours
`prefers-reduced-motion`.

## 6. What this does not validate

- **Second-order effects.** Frames are first-order with K = 1 (braced).
  A sway frame needs notional loads and U2 amplification (S16 8.4) added by
  hand. The report says so on every frame member.
- **Connections and net section.** Bolts, welds, net-section fracture and
  joint eccentricity are outside the model.
- **Square HSS properties** come from nominal geometry with corner radii,
  which lands within about 3 % of handbook areas; round sections match to
  rounding. For final design, use the manufacturer's or CISC handbook values.
- **Generic materials** use the S16 steel column curve, which is only
  indicative for other metals (aluminium belongs to CSA S157).
