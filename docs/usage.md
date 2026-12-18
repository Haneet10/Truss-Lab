# Using Truss Lab

A ten-minute walk through a design, from a blank sheet to a printed
calculation report. The live app is at
<https://haneet10.github.io/Truss-Lab/>; everything runs in the browser and
nothing is uploaded.

## 1. Start from a problem or a blank sheet

The first visit opens on a solved 18 m footbridge and offers a five-step
tour (`?` replays it). The **Open a design problem** menu has footbridges,
a roof truss, a wall bracket, three space trusses and three frames, each with
realistic load cases. **Blank sheet** and **Blank frame sheet** start empty.

## 2. Draw

| Do this | How |
|---|---|
| Place a joint | `J`, then click (snaps to 0.5 m) |
| Connect joints | `M`, click joint to joint; clicking empty paper adds and connects a joint |
| Add a support | `S`, click a joint to cycle pin → roller → roller → (fixed in a frame) |
| Move a joint | `V`, drag it; or type x and y in the inspector |
| Delete | select, then `Del` |
| Undo, redo | `Ctrl Z`, `Ctrl Shift Z`; or click a line in the revision block |

The summary counts `m + r − 2j` (or the 3D and frame equivalents) as you
draw, and if the structure is a mechanism the status line names the joint
that can move and how.

## 3. Load it

Pick a load case in the **Load cases** panel to make it active: dead, live,
snow or wind (add more with the buttons under the list). With `L`, clicking
a joint adds 10 kN down to the active case; in a frame, clicking a member
adds 5 kN/m along it. Edit the numbers in the inspector. Tick
**self-weight** on a dead case to include the members' own weight.

The combinations are generated for you from NBCC 2020 Table 4.1.3.2.-A and
listed under **Combinations**.

## 4. Read the results

- The drawing shows the **design envelope** by default: members coloured by
  tension and compression, labelled with their CSA S16 utilisation. `[` and
  `]` step through each load case and combination; `E` comes back to the
  envelope.
- In a frame, `B` cycles the moment, shear and axial diagrams.
- Click a member (on the drawing or in the **Members** table) for its hand
  calc: λ, Cr, Tr, the factored force and the combination it came from, or
  the beam-column interaction for a frame member.
- The summary gives the governing member, the live or snow deflection
  against span/360, and the steel mass.

## 5. Size the members

**Size members** picks the lightest section in each group that passes every
ultimate combination, then stiffens until deflection is within span/360.
Group **by role** (chords, verticals, diagonals) or **by section**, choose a
shape family per group, or lock a group to keep its size. The result shows
the mass saved and what changed, as one revision you can undo.

## 6. Print the calculation report

**Report** (or `R`) opens the calculation report: summary, basis of design,
load cases, combinations, unfactored support reactions for the foundation
designer, the member schedule, and one check per member with every CSA S16
equation written out with its numbers. **Print or save as PDF** prints it on
letter paper; `Ctrl P` from the sheet does the same.

## 7. Share and keep

- **Share** copies a link that holds the whole model, cases and title.
- **Export** downloads JSON with the model, every combination's forces,
  the envelope and the sizing summary.
- The title block's title field names the drawing; it travels in links and
  heads the report.

## Keyboard

`V J M S L` tools · `[ ]` step results · `E` envelope · `B` diagram · `R`
report · `F` fit · `D` deformed shape · `T` theme · `1`–`4` 3D views ·
arrows orbit in 3D · `?` every shortcut.
