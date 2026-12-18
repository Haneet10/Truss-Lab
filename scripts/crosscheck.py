"""Independent cross-check of Truss Lab's solver with PyNite.

Reads tests/fixtures/crosscheck-models.json (written by
scripts/crosscheck-models.mjs), solves every model and load case with
PyNite (https://github.com/JWock82/Pynite), a general 3D frame finite-element
program written independently of Truss Lab, and writes the reference results
to tests/fixtures/crosscheck-reference.json. tests/validation.test.js then
checks Truss Lab against them on every CI run, without needing Python.

Modelling in PyNite:
  * every model is a 3D frame; plane models have out-of-plane translation
    and both out-of-plane rotations held at every joint
  * truss members carry no moment: both end rotations about the two bending
    axes are released, and joint rotations are held so the model is stable
  * frame hinges release the in-plane end rotation; a joint where every member
    is released has its rotation held (it carries no moment)
  * self-weight is a uniform load along the member (not lumped at joints)

Usage:
    python -m pip install PyNiteFEA==3.3.0
    python scripts/crosscheck.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from Pynite import FEModel3D

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "tests" / "fixtures" / "crosscheck-models.json"
REFERENCE = ROOT / "tests" / "fixtures" / "crosscheck-reference.json"


def build(model: dict) -> FEModel3D:
    """Translate one flattened Truss Lab model into a PyNite model."""
    fe = FEModel3D()
    dim, frame = model["dim"], model["frame"]
    plane = dim == 2
    for i, n in enumerate(model["nodes"]):
        fe.add_node(f"N{i}", *n["xyz"])
    for i, m in enumerate(model["members"]):
        fe.add_material(f"E{i}", m["E"], m["E"] / 2.6, 0.3, 0.0)
        fe.add_section(f"S{i}", m["A"], m["I"], m["I"], 2 * m["I"])
        fe.add_member(f"M{i}", f"N{m['a']}", f"N{m['b']}", f"E{i}", f"S{i}")
        if m["truss"]:
            fe.def_releases(f"M{i}", Ryi=True, Rzi=True, Ryj=True, Rzj=True)
        elif m["ra"] or m["rb"]:
            fe.def_releases(f"M{i}", Rzi=m["ra"], Rzj=m["rb"])

    for i, n in enumerate(model["nodes"]):
        fixed = n["fixed"]
        if frame:
            ends = [m["ra"] if m["a"] == i else m["rb"] for m in model["members"] if i in (m["a"], m["b"])]
            idle = (not ends or all(ends)) and not fixed[2]
            fe.def_support(f"N{i}", fixed[0], fixed[1], True, True, True, fixed[2] or idle)
        else:
            # Truss joints: translations as supported, rotations always held (no rotational stiffness).
            dz = True if plane else fixed[2]
            fe.def_support(f"N{i}", fixed[0], fixed[1], dz, True, True, True)

    for c in model["cases"]:
        fe.add_load_combo(c["id"], {c["id"]: 1.0})
        for jl in c["joint"]:
            for d, v in zip(("FX", "FY", "FZ"), jl["f"]):
                if v:
                    fe.add_node_load(f"N{jl['node']}", d, v, case=c["id"])
        for ml in c["member"]:
            for d, v in zip(("FX", "FY"), ml["w"]):
                if v:
                    fe.add_member_dist_load(f"M{ml['member']}", d, v, v, case=c["id"])
    # A combination with no loads would still need a case; add a zero load so every case exists.
    for c in model["cases"]:
        if not c["joint"] and not c["member"]:
            fe.add_node_load("N0", "FX", 0.0, case=c["id"])
    return fe


def results(model: dict, fe: FEModel3D) -> dict:
    """Per case: member axial force at mid-length (tension +), frame member
    end forces in global axes, support reactions and joint displacements."""
    out = {}
    for c in model["cases"]:
        cid = c["id"]
        members = []
        for i, m in enumerate(model["members"]):
            mem = fe.members[f"M{i}"]
            L = mem.L()
            row = {"N": -mem.axial(L / 2, cid)}  # PyNite reports axial compression positive
            if not m["truss"]:
                # End forces on the member in global axes (sign-convention free):
                # [FX, FY, MZ] at end a, then at end b.
                g = (mem.T().T @ mem.f(cid)).flatten()
                row["end"] = [float(g[k]) for k in (0, 1, 5, 6, 7, 11)]
            members.append(row)
        reactions = []
        for i, n in enumerate(model["nodes"]):
            if not any(n["fixed"]):
                continue
            node = fe.nodes[f"N{i}"]
            reactions.append({
                "node": i,
                "r": [node.RxnFX[cid], node.RxnFY[cid], node.RxnFZ[cid]],
                "mz": node.RxnMZ[cid],
            })
        disp = [[fe.nodes[f"N{i}"].DX[cid], fe.nodes[f"N{i}"].DY[cid], fe.nodes[f"N{i}"].DZ[cid]] for i in range(len(model["nodes"]))]
        out[cid] = {"members": members, "reactions": reactions, "displacements": disp}
    return out


def main() -> int:
    models = json.loads(MODELS.read_text())
    reference = {"program": "PyNite (PyNiteFEA 3.3.0)", "models": {}}
    for key, model in models.items():
        fe = build(model)
        fe.analyze_linear()
        reference["models"][key] = results(model, fe)
        print(f"{key:14s} {len(model['nodes']):3d} joints {len(model['members']):4d} members {len(model['cases'])} cases")
    REFERENCE.write_text(json.dumps(reference, indent=1, allow_nan=False) + "\n")
    print(f"wrote {REFERENCE.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
