"""Export a capped 270-degree swept round hook at four CAD tessellation densities."""
from pathlib import Path
import argparse
import numpy as np
from backend.geometry import write_binary_stl


def hook(along, around):
    bend = np.linspace(0, 1.5*np.pi, along+1)[:, None]
    section = np.arange(around) * (2*np.pi/around)
    radius = 30 + 6*np.cos(section)
    rings = np.stack(np.broadcast_arrays(np.cos(bend)*radius, np.sin(bend)*radius,
                                          6*np.sin(section)), axis=-1)
    nxt = np.roll(rings, -1, axis=1)
    sides = [np.stack(corners,axis=-2).reshape(-1,3,3) for corners in (
        (rings[:-1],rings[1:],nxt[1:]),(rings[:-1],nxt[1:],nxt[:-1]))]
    for i, reverse in [(0,False),(-1,True)]:
        center = np.broadcast_to(rings[i].mean(axis=0),rings[i].shape)
        cap = np.stack((center,rings[i],nxt[i]),axis=1)
        sides.append(cap[:,::-1] if reverse else cap)
    return np.concatenate(sides)


def bushing():
    # A 2 mm wall, 16 mm through-bore and flanged shoulders. Subdivide the
    # lathed section independently of azimuth to model a dense CAD export.
    profile = np.array([[8,0],[16,0],[16,3],[10,3],[10,17],[8,17]],dtype=float)
    edges = np.concatenate([np.linspace(p,q,n,endpoint=False) for p,q,n in
                            zip(profile,np.roll(profile,-1,axis=0),[80,35,65,140,30,150])])
    angle = np.arange(500)[:,None]*(2*np.pi/500)
    rings = np.stack(np.broadcast_arrays(edges[:,0]*np.cos(angle),edges[:,0]*np.sin(angle),edges[:,1]),axis=-1)
    next_ring = np.roll(rings,-1,axis=0)
    other = np.roll(rings,-1,axis=1)
    corner = np.roll(next_ring,-1,axis=1)
    return np.concatenate([np.stack(points,axis=-2).reshape(-1,3,3)
                           for points in ((rings,next_ring,corner),(rings,corner,other))])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory",type=Path)
    args = parser.parse_args()
    args.directory.mkdir(exist_ok=True,parents=True)
    for along,around in [(249,100),(499,100),(624,200),(999,250)]:
        triangles = hook(along,around)
        (args.directory/f"hook-{len(triangles)}.stl").write_bytes(write_binary_stl(triangles))
    (args.directory/"bushing-500000.stl").write_bytes(write_binary_stl(bushing()))
