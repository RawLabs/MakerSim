"""Feature locks and independent validation of a reduced STL in source units."""
import numpy as np
from scipy.spatial import cKDTree

from backend.geometry import read_stl, write_binary_stl


def shell_topology(mesh):
    if not mesh.is_watertight or not mesh.has_consistent_winding:
        raise ValueError("Simplification requires a closed, consistently wound STL.")
    mesh.validate_single_solid()
    count, labels = mesh._component_labels()
    # On a closed triangular surface E = 3F/2. Keep each shell's Euler number.
    return sorted(len(np.unique(f)) - len(f)//2 for i in range(count)
                  if len(f := mesh.faces[labels == i]))


def feature_locks(mesh):
    vertices, faces = mesh.vertices, mesh.faces
    triangles = vertices[faces]
    normals = np.cross(triangles[:,1]-triangles[:,0], triangles[:,2]-triangles[:,0])
    normals /= np.linalg.norm(normals,axis=1)[:,None]
    edges = faces[:, [[0,1],[1,2],[2,0]]].reshape(-1,2)
    a,b = edges.min(axis=1), edges.max(axis=1)
    order = np.argsort(a.astype(np.int64)*len(vertices)+b).reshape(-1,2)
    cosine = np.einsum('ij,ij->i',normals[order[:,0]//3],normals[order[:,1]//3])
    locks = np.zeros(len(vertices), dtype=np.uint8)
    locks[np.bincount(faces.ravel(),minlength=len(vertices)) >= 32] = 1
    locks[edges[order[cosine < np.cos(np.pi/6),0]]] = 1
    locks[vertices.argmin(axis=0)] = locks[vertices.argmax(axis=0)] = 1
    return locks


def surface_error(source, target, tolerance):
    """Conservative sampled distance: minimum over nearby candidate triangles."""
    triangles = target.triangles
    centers = triangles.mean(axis=1)
    tree = cKDTree(centers)
    def sample(array):
        return array[np.linspace(0,len(array)-1,min(4096,len(array)),dtype=int)]
    points = np.concatenate((sample(source.vertices),source.vertices[sample(source.faces)].mean(axis=1)))
    points += source.source_center_mm - target.source_center_mm
    low,high = triangles.min(axis=1),triangles.max(axis=1)
    # Index long and short facets separately for the infrequent exact check.
    groups = []
    def nearby_triangles(point):
        if not groups:
            radius = np.linalg.norm(np.maximum(centers-low,high-centers),axis=1)
            bands = np.frexp(radius)[1]
            for band in np.unique(bands):
                ids = np.flatnonzero(bands == band)
                groups.append((ids,cKDTree(centers[ids]),radius[ids].max()+tolerance))
        ids = np.concatenate([ids[tree.query_ball_point(point,limit)] for ids,tree,limit in groups])
        return ids[np.all(low[ids]<=point+tolerance,axis=1)&np.all(high[ids]>=point-tolerance,axis=1)]

    def distances(group,tri):
        p = group[:,None,:]
        a,b,c = tri[:,:,0],tri[:,:,1],tri[:,:,2]
        normal = np.cross(b-a,c-a)
        normal /= np.linalg.norm(normal,axis=2)[:,:,None]
        dot = lambda x,y: np.sum(x*y,axis=-1)
        height = dot(p-a,normal)
        projection = p-height[:,:,None]*normal
        inside = np.ones_like(height,dtype=bool)
        distance = np.full_like(height,np.inf)
        for left,right in ((a,b),(b,c),(c,a)):
            edge = right-left
            inside &= dot(np.cross(edge,projection-left),normal)>=0
            t = np.clip(dot(p-left,edge)/dot(edge,edge),0,1)
            distance = np.minimum(distance,np.linalg.norm(p-left-t[:,:,None]*edge,axis=2))
        return np.where(inside,np.abs(height),distance).min(axis=1)

    maximum = 0.
    for group in np.array_split(points, 16):
        _, ids = tree.query(group,k=min(12,len(triangles)))
        nearest = distances(group,triangles[ids])
        # Long or skinny triangles can cover a sample far from their centre.
        for i in np.flatnonzero(nearest > tolerance):
            point = group[i]
            nearby = nearby_triangles(point)
            if len(nearby):
                nearest[i] = min(nearest[i], distances(group[i:i+1],triangles[nearby][None])[0])
            if nearest[i] > tolerance:
                return float(nearest[i])
        maximum = max(maximum,nearest.max())
    return float(maximum)


def check_candidate(mesh, indices, unit, tolerance, original_topology):
    faces = indices.reshape(-1,3)
    source = mesh.vertices[faces] + mesh.source_center_mm
    output = write_binary_stl(source/(25.4 if unit == "inch" else 1))
    candidate = read_stl(output,unit)
    if shell_topology(candidate) != original_topology:
        raise ValueError("Reduction changed shell or hole topology. Increase the target.")
    # File coordinates, including the centre used by viewer and solver, must agree.
    if not np.allclose(mesh.bounds+mesh.source_center_mm,candidate.bounds+candidate.source_center_mm,
                       rtol=0,atol=min(tolerance,max(1e-6,mesh.extents.max()*2e-7))):
        raise ValueError("Reduction changed the bounding box. Increase the target.")
    volume_change = abs(candidate.volume/mesh.volume-1)
    if volume_change > .01:
        raise ValueError("Volume changed by over 1%. Increase the target.")
    deviation = max(surface_error(mesh,candidate,tolerance),surface_error(candidate,mesh,tolerance))
    if deviation > tolerance:
        raise ValueError(f"Sampled surface deviation {deviation:.4g} mm exceeds the tolerance. Increase the target.")
    return output, deviation, float(volume_change)
