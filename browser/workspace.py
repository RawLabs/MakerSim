"""Numerical workspace owned by one dedicated browser worker."""
import json
import numpy as np

from backend.geometry import read_stl
from backend.materials import MATERIALS
from backend.preview import finish_result, model_summary
from backend.schemas import SimulationRequest
from backend.solver import create_volume, solve


class Workspace:
    def __init__(self):
        self.mesh = self.volume = self.detail = None

    def open(self, data, unit, model_id, triangle_limit):
        mesh = read_stl(data, unit, max_triangles=triangle_limit)
        summary = model_summary(mesh, model_id)
        self.mesh, self.volume, self.detail = mesh, None, None
        return summary

    def simulate(self, payload, progress):
        request = SimulationRequest.model_validate_json(payload)
        material = MATERIALS.get(request.material_id)
        if not material or not material["supported"]:
            raise ValueError("Choose a material with usable stiffness data.")
        resolution, budget = {"standard": (28, 1800), "fine": (40, 3000)}[request.mesh_detail]
        if self.volume is None or self.detail != (request.mesh_detail, request.bond_pieces):
            progress("Meshing and checking the STL…")
            self.volume = None
            self.volume = create_volume(self.mesh, resolution, max_cells=budget, bond_pieces=request.bond_pieces)
            self.detail = (request.mesh_detail, request.bond_pieces)
        progress("Assembling and solving the load…")
        try:
            result = solve(self.volume, self.mesh, material, request)
        except np.linalg.LinAlgError as error:
            raise ValueError("The quick mesh could not be solved. Try a simpler solid part.") from error
        progress("Preparing surface fields…")
        return finish_result(result, self.volume, self.mesh, request.mesh_detail, resolution, budget, material)


workspace = Workspace()


def dispatch(operation, *args):
    try:
        result = getattr(workspace, operation)(*args)
        return json.dumps({"result": result}, allow_nan=False)
    except ValueError as error:
        return json.dumps({"error": str(error)})
