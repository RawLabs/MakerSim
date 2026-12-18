"""Use the same specimen, request, and numerical code in both runtimes."""
import json
from pathlib import Path
from time import perf_counter

from backend import materials
from backend.geometry import read_stl
from backend.schemas import SimulationRequest
from backend.solver import create_volume, solve


def run(resolution, budget):
    data = Path(materials.__file__).parent / "data"
    spec = json.loads((data / "bracket-test.json").read_text())
    case = spec["load_cases"][0]
    start = perf_counter()
    mesh = read_stl((data / "backpack-bracket.stl").read_bytes())
    parsed = perf_counter()
    for patch in [*spec["fixtures"], case["load"]]:
        patch["point"] = (patch["point"] - mesh.source_center_mm).tolist()
    request = SimulationRequest(model_id="probe", fixtures=spec["fixtures"],
                                material_id=spec["material_id"], print_settings=spec["print_settings"],
                                **{key: case[key] for key in ("load", "unit", "magnitude", "direction")})
    volume = create_volume(mesh, resolution, max_cells=budget)
    meshed = perf_counter()
    result = solve(volume, mesh, materials.MATERIALS[request.material_id], request)
    return {"result": result, "seconds": [parsed-start, meshed-parsed, perf_counter()-meshed]}
