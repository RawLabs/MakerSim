from pathlib import Path

import numpy as np
import pytest

from backend.geometry import TriangleMesh, read_stl
from browser.reduction import check_candidate, feature_locks, shell_topology, surface_error


def test_dense_32_bit_face_indices_keep_distinct_edges():
    # These two valid edges have key values exactly 2**32 apart on wasm32.
    corners = np.array([[0,1,2],[0,3,1],[0,2,3],[1,3,2]], dtype=np.int32)
    far = np.array([42949,67297,67298,67299],dtype=np.int32)
    mesh = TriangleMesh(np.zeros((100000,3)),np.vstack([corners,far[corners]]))
    assert mesh.is_watertight and mesh.has_consistent_winding
    assert mesh.components == 2


def test_candidate_export_preserves_source_units_and_protected_corners():
    data = (Path(__file__).resolve().parents[1]/'backend/data/calibration/beam-span-60.stl').read_bytes()
    mesh = read_stl(data,'inch')
    topology = shell_topology(mesh)
    assert topology == [2]
    assert feature_locks(mesh).all()
    exported, distance, change = check_candidate(mesh,mesh.faces,'inch',.01,topology)
    np.testing.assert_allclose(read_stl(exported,'inch').source_center_mm,mesh.source_center_mm)
    assert distance < 1e-7 and change < 1e-7
    with pytest.raises(ValueError, match='closed'):
        check_candidate(mesh,mesh.faces[1:],'inch',.01,topology)
    moved = TriangleMesh(mesh.vertices+[0,0,10],mesh.faces)
    assert surface_error(mesh,moved,.1) > .1
