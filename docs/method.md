# Method and references

## Analysis

Pin-jointed members, joint loads, linear-elastic, small displacements. Each
member adds `k · tᵀt` to the global stiffness matrix, where `k = EA/L` and
`t = [−c, −s, c, s]`. The free-DOF block `K_ff` is LU-factorised once with
partial pivoting; a pivot below `1e-9 · max|K|` is reported as a mechanism at
that joint. Every load case is a separate right-hand side, and because the
model is linear every combination is the factored sum of case results
(displacements, member forces and reactions).

### Space trusses

A model with `dim: 3` has joints `{x, y, z}` with **y vertical**, so gravity
and self-weight act in −y exactly as in a plane truss and the plan is the
x–z plane. Each joint has three translational freedoms and each member adds
`k · tᵀt` with `t = [−l, −m, −n, l, m, n]`, the direction cosines of the
member (Weaver and Gere, *Matrix Analysis of Framed Structures*, 3rd ed.,
§4.4; Kassimali, *Matrix Analysis of Structures*, 2nd ed., ch. 8). Maxwell's
count becomes `m + r − 3j`. Supports in 3D:

| Support | Holds | Typical use |
|---|---|---|
| pin | x, y, z | anchor bolts on a base plate |
| rollerY | y | bearing on a horizontal surface |
| guideX | y, z (slides along x) | slotted bearing for thermal movement |
| guideZ | x, y (slides along z) | slotted bearing at right angles |
| rollerX, rollerZ | x or z | bearing against a wall |

A plane truss drawn in 3D with its out-of-plane freedoms held gives the plane
answer to round-off; the tests check this. The same NBCC combinations and
CSA S16 checks apply member by member. For the span/360 deflection limit a
space truss uses its shorter plan dimension, since a two-way grid deflects
across its short span.

Closed forms used in the tests:

- **Tripod** (three equal legs from a base circle of radius `R` to an apex at
  height `H`, apex load `P`): `N = −P·L / (3H)` in each leg; each base takes
  `P/3` up and `P·R / (3H)` inward; apex settlement `Σ N n L / EA`.
- **Regular tetrahedron** on a statically determinate support set, base side
  `a`, apex load `P`: legs `N = −P·L / (3H)`; the radial thrust `P·R / (3H)`
  at each base corner is taken by two sides at 30° to the radius, so each
  side carries `T = P·a / (9H)` in tension.

Self-weight: `w = m · L · g` per member (`m` in kg/m from the section, `g =
9.80665 m/s²`), half lumped at each end joint, in any dead case with
"self-weight" ticked.

### Plane frames

A model with `frame: true` is a plane frame: members are beam-columns with
three freedoms per joint (u, v, θ), rigidly connected unless a member end is
released (`ra` / `rb`, drawn as an open circle). The element is the
Euler–Bernoulli beam-column (McGuire, Gallagher and Ziemian, *Matrix
Structural Analysis*, 2nd ed., ch. 4–5; Kassimali, *Matrix Analysis of
Structures*, 2nd ed., ch. 6):

```
        ⎡ EA/L     0        0      −EA/L     0        0     ⎤
        ⎢  0     12EI/L³   6EI/L²    0    −12EI/L³  6EI/L²  ⎥
k_e  =  ⎢  0      6EI/L²   4EI/L     0     −6EI/L²  2EI/L   ⎥
        ⎢ −EA/L    0        0       EA/L     0        0     ⎥
        ⎢  0    −12EI/L³  −6EI/L²    0     12EI/L³ −6EI/L²  ⎥
        ⎣  0      6EI/L²   2EI/L     0     −6EI/L²  4EI/L   ⎦
```

rotated into global axes with `T = diag(R, R)`, `R = [[c, s, 0], [−s, c, 0],
[0, 0, 1]]`.

- **Releases.** A released end rotation is removed by static condensation,
  `k* = k_cc − k_cr k_rr⁻¹ k_rc`, which also condenses the fixed-end forces,
  `f₀* = f₀c − k_cr k_rr⁻¹ f₀r`. After the solve the released rotation is
  recovered from `θ_r = −k_rr⁻¹ (k_rc u_c + f₀r)`, so the deflected shape at
  a hinge is exact. A joint where every member is released has no rotational
  stiffness; its rotation is dropped as a freedom instead of being reported
  as a mechanism.
- **Supports.** pin (x, y), rollers (y or x), and **fixed** (x, y, θ).
- **Member loads.** Uniform loads `wx, wy` in kN per metre of member length,
  global axes, per load case; self-weight in a dead case is a uniform load
  `m g` along each member rather than lumped at the joints. Loads become
  local `px` and `qy`, and enter as equivalent joint loads, the negatives of
  the fixed-end forces `[−pL/2, −qL/2, −qL²/12, −pL/2, −qL/2, +qL²/12]`.
  Snow on a sloped rafter is given per metre of slope, i.e. the plan load
  times cos θ (the pitched-portal preset does this).
- **Diagrams.** From the end forces `f = k u + f₀` on the element:
  `N(x) = −F₁ − p x` (tension +), `V(x) = F₂ + q x`, and
  `M(x) = −M₁ + F₂ x + q x²/2`, sagging positive, which the sheet draws on
  the tension face. The span maximum of `M` is at `x = −F₂/q` when that lies
  on the member.
- **Deflection.** Along a member the transverse displacement is the cubic
  Hermite interpolation of the end displacements and rotations plus the
  particular solution for a uniform load, `q x²(L − x)² / 24EI`; this is
  exact for the element, so the span/360 check sees a beam's mid-span
  deflection, not just its joints.
- **Determinacy.** `3m + r − 3j − c`, with `c` the number of releases (plus
  one for each joint where every member is released).

Closed forms used in the tests (EI constant, uniform load `w`):

| Case | Result |
|---|---|
| Propped cantilever | `R = 3wL/8`, `M_A = −wL²/8`, `M(5L/8) = 9wL²/128`, `δmax = wL⁴/184.6EI` |
| Fixed–fixed beam | `M_end = −wL²/12`, `M_mid = wL²/24`, `δ = wL⁴/384EI` |
| Simply supported | `M = wL²/8`, `δ = 5wL⁴/384EI` |
| Fixed beam with a hinge at one end | the propped cantilever |
| Fixed-base portal, eaves load `H`, `k = I_b h / (I_c L)` | `M_base = Hh(3k+1)/(2(6k+1))`, `M_knee = 3kHh/(2(6k+1))` |
| Fixed-base portal, beam UDL | `M_knee = wL²/(6(k+2))`, `M_base = wL²/(12(k+2))` |

The portal formulas neglect axial shortening, so those tests use stocky
members and a 0.5 % tolerance; the others agree to 1e-6.

## Load combinations

NBCC 2020, Table 4.1.3.2.-A (the same table is in the Ontario Building Code
2024, Part 4):

| Case | Principal | Companion |
|---|---|---|
| 1 | 1.4D | — |
| 2 | (1.25D or 0.9D) + 1.5L | 1.0S or 0.4W |
| 3 | (1.25D or 0.9D) + 1.5S | 1.0L or 0.4W |
| 4 | (1.25D or 0.9D) + 1.4W | 0.5L or 0.5S |

All dead cases act together. Several cases of the same kind (for example
two wind directions) are alternatives and are never added. Each principal
case is combined with no companion and with each companion case in turn,
with both dead-load factors, so the 0.9D uplift checks are always present.
Case 5 (earthquake) is out of scope. The 1.0L companion in case 3 assumes
ordinary occupancies (the code raises it for storage and equipment areas).

Serviceability combinations use specified loads, `1.0D + 1.0X`, for every
non-dead case; the summary reports the largest joint deflection as
`span / Δ` against the usual span/360.

## Member checks (CSA S16-19)

- Tension, gross-section yield (13.2 a i): `Tr = φ A Fy`, `φ = 0.9`.
- Compression (13.3.1): `Cr = φ A Fy (1 + λ²ⁿ)^(−1/n)`,
  `λ = (KL/r)√(Fy / π²E)`, `K = 1` for pinned truss members, `n = 1.34`
  for HSS Class C and hot-rolled bar, `E = 200 000 MPa`.
- Slenderness (10.4.2): `KL/r ≤ 200` in compression, `L/r ≤ 300` in tension.
- Local buckling (Table 1): every library section is at most Class 3 in
  axial compression: `(b − 4t)/t ≤ 670/√Fy` for square HSS walls and
  `D/t ≤ 23 000/Fy` for round HSS. A test enforces this.

### Frames: bending, shear and combined forces

- Flexure (13.5): `Mr = φ Z Fy` for Class 1 and 2, `φ S Fy` for Class 3,
  with the class from S16-19 Table 2 in flexure: square HSS flanges
  `(b − 4t)/t ≤ 420, 525, 840 /√Fy`; round HSS `D/t ≤ 13 000, 18 000,
  66 000 /Fy`. Square and round tubes are closed, so lateral-torsional
  buckling (13.6) does not reduce `Mr`. `Z` is twice the first moment of
  half the section, computed from the same rounded-corner geometry as `A`
  and `I`; round sections use `Z = (D³ − d³)/6`.
- Shear (13.4.1.1): `Vr = φ Aw 0.66 Fy`, `Aw = 2 (b − 4t) t` for square HSS,
  `A/2` for round sections.
- Axial compression and bending (13.8), per ultimate combination with the
  largest `|M|` on the member, the largest compression and the end-moment
  ratio `κ` (positive in double curvature):
  - (a) cross-sectional strength: `Cf/Cr₀ + U1 Mf/Mr ≤ 1`, `Cr₀` at `λ = 0`,
    `U1 ≥ 1.0`;
  - (b) overall member strength: `Cf/Cr + U1 Mf/Mr ≤ 1`, `K = 1`;
  - `U1 = ω1 / (1 − Cf/Ce)`, `Ce = π²EI/L²`, `ω1 = 1.0` with load on the
    span, otherwise `0.6 − 0.4κ ≥ 0.4`;
  - the moment term has coefficient 1.0: the 0.85 reduction in 13.8.2 is for
    Class 1 and 2 I-shapes only.
- Axial tension and bending (13.9 a): `Tf/Tr + Mf/Mr ≤ 1`.

The analysis is first order with `K = 1`, which is right for a braced frame.
A frame that relies on its own bending for sway stability (the portal
presets) also needs second-order effects (S16 8.4: notional loads with
`U2` amplification or a P-Δ analysis). Truss Lab does not add these yet and
says so in the calculation sheet; it is on the roadmap backlog.

Not checked: net-section fracture and block shear (they depend on the
connection), connection design, and eccentricity at the joints.

## Sections

Properties are computed from nominal dimensions so each one is traceable:

- Round HSS: exact annulus. Matches CISC Handbook values to rounding
  (HSS 114 × 4.8: A = 1651 mm²).
- Square HSS (CSA G40.20 Class C, 350W): outside corner radius `2t`,
  inside radius `t`. Area and `I` come from the exact rounded-square
  formulas (quarter-circle corners about their own centroids). Expect
  values within a few per cent of handbook tables.
- Round bar (300W): solid circle, `r = D/4`.

Members without a library section ("generic") keep the original material +
area model: a solid round bar for `r`, the material's `E` and `Fy`, and the
same column curve. They are labelled indicative in the app.

## Member sizing

[`src/optimise.js`](../src/optimise.js). Members are sized in groups, the
way a fabricator wants them: one size per group.

- **By role** ([`src/roles.js`](../src/roles.js)). In a plane truss, at the
  midpoint of each non-vertical member the app looks at every non-vertical
  member passing over that x: the highest is top chord, the lowest bottom
  chord, anything between a diagonal; members within 5° of vertical are
  verticals. Sloping rafters and Pratt end posts come out as top chord, which
  is how they are detailed. In a space truss, members within 15° of vertical
  are verticals (tower legs lean about 8°), members within 5° of horizontal
  are top or bottom chords by level, and the rest are diagonals. Each group
  has a shape family the user can change and can be locked, which keeps its
  sections while the others are sized. Any member can be moved to another
  group in its inspector.
- **By section.** Without role groups, members that share a library section
  form a group and keep their shape family.

Candidates are the family's sections that are Class 3 or better in axial
compression, lightest first. A group whose family was changed starts from
that family's lightest section.

1. **Strength.** Analyse, then give each group the lightest candidate for
   which every member passes `Tf ≤ Tr`, `Cf ≤ Cr` and the slenderness limit
   under its envelope forces. Repeat until the sizes stop changing: member
   self-weight changes the dead load, and in an indeterminate truss the force
   split follows the stiffness. A repeated set of sizes is treated as a cycle.
2. **Settle upward.** Any group that still fails moves to the lightest
   heavier candidate that passes. Sizes only grow in this phase, so it
   terminates.
3. **Deflection.** The largest joint deflection under any specified live or
   snow case on its own (not dead + live) is held to span/360, the usual
   NBCC Commentary D limit for members supporting non-brittle finishes. While
   it is exceeded, every group is tried one size up and the one with the
   largest deflection drop per added kilogram is kept; strength is then
   re-settled.

The result is locally minimal: the tests step every group of every preset
down one size and confirm that strength or deflection then fails. It is
not a global optimum over all section combinations (that is a discrete
problem the greedy search does not claim to solve).

## Tests

`npm test` covers hand calculations (method of joints and sections, `PL/EA`,
Euler), closed-form section properties, the S16 column curve at both limits
(squash load and Euler), the combination generator against the NBCC table,
superposition, self-weight equilibrium, envelopes, share-link round trips
and hostile links, that every preset passes every combination in
equilibrium, member sizing against hand-sized tension and compression
members, local minimality of every sized preset, a shallow truss sized by
deflection, role detection on the Pratt, Fink, space roof and tower, group
families and locks, the tripod and tetrahedron closed forms, a plane truss
re-solved in 3D, tower overturning equilibrium, the frame closed forms
above, frame equilibrium with sloped members, member loads and
self-weight, hinged joints and mechanisms, a hand-calculated S16
beam-column check, plastic moduli, sizing a frame, and the revision log (undo, redo and its plain-language edit
descriptions).
