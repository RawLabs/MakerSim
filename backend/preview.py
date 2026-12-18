"""Workspace response shapes shared by native and browser transports."""


import base64

import numpy as np


def model_summary(mesh, model_id):
    extra = {"source_center_mm": mesh.source_center_mm.tolist()}
    try:
        labels, pieces = mesh.pieces()
    except ValueError as error:
        return {**extra, "model_id": model_id, "dimensions_mm": mesh.extents.tolist(),
                "triangles": len(mesh.faces), "watertight": mesh.is_watertight,
                "simulation_ready": False, "notes": [str(error)]}
    if len(pieces) > 1:
        if mesh.source_face_mask is not None:
            original = np.full(len(mesh.source_face_mask), 255, dtype=np.uint8)
            original[mesh.source_face_mask] = labels
            labels = original
        extra["face_pieces"] = base64.b64encode(labels.astype(np.uint8)).decode("ascii")
        extra["pieces"] = [{"dimensions_mm": part.extents.tolist(), "triangles": len(part.faces),
                            "center_mm": part.bounds.mean(axis=0).tolist()} for part in pieces]
    closed = all(part.is_watertight for part in pieces)
    problem = None
    if not closed:
        problem = 'This STL has an open surface. You can view it, but repair it before simulating.'
    elif not all(part.has_consistent_winding for part in pieces):
        problem = 'This STL has inconsistent triangle directions. Repair its normals in your slicer before simulating.'
    return {**extra, "model_id": model_id, "dimensions_mm": mesh.extents.tolist(), "triangles": len(mesh.faces), "watertight": closed,
            "simulation_ready": problem is None, "notes": [problem] if problem else []}


def finish_result(result, volume, mesh, detail, resolution, max_cells, material):
    coarsened = volume.pitch > float(mesh.extents.max())/resolution * 1.001
    result['mesh'].update(detail=detail, requested_resolution=resolution,
                          max_cells=max_cells, coarsened_for_budget=coarsened)
    if coarsened:
        result['notes'].append('Mesh cells were enlarged to stay within the preview memory budget. The actual cell size is shown below.')
    result['material_provenance'] = material['provenance']
    return result
