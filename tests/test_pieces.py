import base64

import numpy as np
import pytest

from backend.geometry import read_stl, write_binary_stl
from backend.preview import model_summary
from backend.schemas import Patch, SimulationRequest
from backend.solver import create_volume, SimulationError
from browser.workspace import Workspace
from tests.test_solver import box_mesh


def halves(gap):
    half = box_mesh((30, 12, 12)).triangles
    offset = np.array([15 + gap/2, 0, 0])
    return write_binary_stl(np.concatenate([half-offset, half+offset]))


@pytest.mark.parametrize("gap", [0, .8])
def test_bonded_load_crosses_seam_and_cache_respects_mode(gap):
    workspace = Workspace()
    summary = workspace.open(halves(gap), 'mm', 'assembly', 500000)
    assert summary['simulation_ready']
    assert base64.b64decode(summary['face_pieces']) == bytes([0]*12 + [1]*12)
    end = 30 + gap/2
    request = SimulationRequest(model_id='assembly', bond_pieces=True,
        fixtures=[Patch(point=(-end, 0, 0), normal=(-1, 0, 0), radius=5)],
        load=Patch(point=(end, 0, 0), normal=(1, 0, 0), radius=5),
        direction=(0, 0, -1), magnitude=10)
    result = workspace.simulate(request.model_dump_json(), lambda _: None)
    assert result['checks']['relative_force_balance'] < 1e-5
    assert result['max_displacement_mm'] > 0
    assert result['bonded_cells']
    assert 'Bonded assembly' in result['notes'][0]
    request.bond_pieces = False
    with pytest.raises(SimulationError):
        workspace.simulate(request.model_dump_json(), lambda _: None)


def test_one_empty_cell_is_tied_between_distinct_pieces():
    # Odd grid count places a sample directly in the middle of the seam.
    mesh = read_stl(halves(2.5))
    volume = create_volume(mesh, resolution=25, bond_pieces=True)
    assert volume.components == 1
    assert len(volume.cells) == 25*5*5


def test_missing_fastener_cannot_span_distant_parts():
    with pytest.raises(SimulationError, match='too far apart'):
        create_volume(read_stl(halves(12)), bond_pieces=True)


def test_selection_keeps_cavity_and_original_facet_indices():
    outer = box_mesh((12, 12, 12)).triangles
    cavity = box_mesh((4, 4, 4)).triangles[:, ::-1]
    discarded = np.zeros((1, 3, 3))
    hollow = read_stl(write_binary_stl(np.concatenate([outer, cavity])))
    assert 'pieces' not in model_summary(hollow, 'hollow')
    mesh = read_stl(write_binary_stl(np.concatenate([outer, discarded, cavity, outer+[13, 0, 0]])))
    summary = model_summary(mesh, 'assembly')
    assert len(summary['pieces']) == 2
    assert base64.b64decode(summary['face_pieces']) == bytes([0]*12 + [255] + [0]*12 + [1]*12)
