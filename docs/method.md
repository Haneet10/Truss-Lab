# Method and references

## Analysis

Pin-jointed members, joint loads, linear-elastic, small displacements. Each
member adds `k · tᵀt` to the global stiffness matrix, where `k = EA/L` and
`t = [−c, −s, c, s]`. The free-DOF block `K_ff` is LU-factorised once with
partial pivoting; a pivot below `1e-9 · max|K|` is reported as a mechanism at
that joint. Every load case is a separate right-hand side, and because the
model is linear every combination is the factored sum of case results
(displacements, member forces and reactions).

Self-weight: `w = m · L · g` per member (`m` in kg/m from the section, `g =
9.80665 m/s²`), half lumped at each end joint, in any dead case with
"self-weight" ticked.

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

## Tests

`npm test` covers hand calculations (method of joints and sections, `PL/EA`,
Euler), closed-form section properties, the S16 column curve at both limits
(squash load and Euler), the combination generator against the NBCC table,
superposition, self-weight equilibrium, envelopes, share-link round trips
and hostile links, and that every preset passes every combination in
equilibrium.
