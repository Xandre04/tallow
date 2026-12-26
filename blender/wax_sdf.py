# A small numpy sculpting kit: the figure is described as a list of primitives (tapered capsules, ellipsoids, carves)
# blended with smooth unions into one signed distance field, then meshed with marching cubes. Unlike metaballs this
# gives crisp anatomy (tendons, ribs, eyelids) and soft melted joins in the same surface, at any resolution.
# Coordinates are three.js axes: y up, +z forward, +x the figure's left.
import numpy as np
from scipy import ndimage

def V(*a): return np.array(a, dtype=np.float32)

def rot_xyz(rx, ry, rz):
    cx, sx, cy, sy, cz, sz = np.cos(rx), np.sin(rx), np.cos(ry), np.sin(ry), np.cos(rz), np.sin(rz)
    X = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]); Y = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Z = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return (Z @ Y @ X).astype(np.float32)

def seg(X, Y, Z, a, b, ra, rb):
    d = b - a; L2 = float(d @ d) + 1e-12
    px, py, pz = X - a[0], Y - a[1], Z - a[2]
    t = np.clip((px * d[0] + py * d[1] + pz * d[2]) / L2, 0, 1)
    return np.sqrt((px - t * d[0]) ** 2 + (py - t * d[1]) ** 2 + (pz - t * d[2]) ** 2) - (ra + (rb - ra) * t)

class Prim:
    """kind 'cap' (a, b, ra, rb), 'path' (points a, radii ra), 'ell' (centre, radii, rotation) or 'vol' (a scanned volume: origin,
    scale, rotation, ra = (grid, corner, cell, warp), rb = its box in its own coordinates). late: added after the rot. op 'add' | 'cut'. k = blend radius.
    bone: which bone the wax follows. mat: what it is painted as. lit: this wick burns."""
    __slots__ = ('kind', 'op', 'a', 'b', 'ra', 'rb', 'R', 'k', 'bone', 'mat', 'lit', 'late')
    def __init__(s, kind, a, b, ra, rb, R, k, op, bone, mat):
        s.kind, s.a, s.b, s.ra, s.rb, s.R, s.k, s.op, s.bone, s.mat = kind, a, b, ra, rb, R, k, op, bone, mat; s.lit = True; s.late = False

    def bounds(s, pad):
        if s.kind == 'path':
            r = float(s.ra.max()) + pad
            return s.a.min(0) - r, s.a.max(0) + r
        if s.kind == 'cap':
            r = max(s.ra, s.rb) + pad
            return np.minimum(s.a, s.b) - r, np.maximum(s.a, s.b) + r
        if s.kind == 'vol':
            c = np.array([[(s.rb[i][a] * s.b[a]) for a, i in enumerate(q)] for q in np.ndindex(2, 2, 2)], np.float32) @ s.R.T + s.a
            return c.min(0) - pad, c.max(0) + pad
        e = np.abs(s.R) @ s.b + pad
        return s.a - e, s.a + e

    def dist(s, X, Y, Z):
        if s.kind == 'cap': return seg(X, Y, Z, s.a, s.b, s.ra, s.rb)
        if s.kind == 'path':                       # one tube: its own segments join hard, so it does not bead
            out = None
            for i in range(len(s.a) - 1):
                d = seg(X, Y, Z, s.a[i], s.a[i + 1], float(s.ra[i]), float(s.ra[i + 1]))
                out = d if out is None else np.minimum(out, d, out=out)
            return out
        px, py, pz = X - s.a[0], Y - s.a[1], Z - s.a[2]; R = s.R; r = s.b
        lx = R[0, 0] * px + R[1, 0] * py + R[2, 0] * pz
        ly = R[0, 1] * px + R[1, 1] * py + R[2, 1] * pz
        lz = R[0, 2] * px + R[1, 2] * py + R[2, 2] * pz
        if s.kind == 'vol':
            G, lo, cell, warp = s.ra; q = [np.asarray(a, np.float32) for a in np.broadcast_arrays(lx / r[0], ly / r[1], lz / r[2])]
            box = np.maximum.reduce([np.maximum(s.rb[0][a] - q[a], q[a] - s.rb[1][a]) for a in range(3)])       # nothing outside its box
            if warp: q = warp(*q)
            c = [(q[a] - lo[a]) / cell for a in range(3)]; d = ndimage.map_coordinates(G, c, order=1, mode='nearest')
            return np.maximum(d, box) * float(r.mean())
        k0 = np.sqrt((lx / r[0]) ** 2 + (ly / r[1]) ** 2 + (lz / r[2]) ** 2)
        k1 = np.sqrt((lx / r[0] ** 2) ** 2 + (ly / r[1] ** 2) ** 2 + (lz / r[2] ** 2) ** 2) + 1e-6
        return k0 * (k0 - 1) / k1

class Sculpt:
    """Collects primitives. `at` offsets everything that follows (so parts can be written in bone-local coordinates)."""
    def __init__(s, seed=1931):
        s.prims = []; s.o = V(0, 0, 0); s.bone = 'hips'; s.late = False; s.rng = np.random.default_rng(seed)

    def at(s, origin, bone): s.o = V(*origin); s.bone = bone; return s

    def _add(s, kind, a, b, ra, rb, R, k, op, bone, mat):
        s.prims.append(Prim(kind, a, b, ra, rb, R, k, op, bone or s.bone, mat)); s.prims[-1].late = s.late

    def vol(s, G, lo, cell, c, scale, box, R=None, warp=None, k=0.006, bone=None, mat='bone'):
        """A scanned shape (a grid of distances) placed at c, optionally bent by `warp` (own coordinates -> scan coordinates)."""
        s._add('vol', V(*c) + s.o, V(scale, scale, scale), (G, lo, cell, warp), (V(*box[0]), V(*box[1])), np.eye(3, dtype=np.float32) if R is None else R, k, 'add', bone, mat)

    def cap(s, a, b, ra, rb=None, k=0.02, op='add', bone=None, mat='wax'):
        s._add('cap', V(*a) + s.o, V(*b) + s.o, ra, ra if rb is None else rb, None, k, op, bone, mat)

    def ball(s, c, r, k=0.02, op='add', bone=None, mat='wax'): s.cap(c, c, r, r, k, op, bone, mat)

    def ell(s, c, r, rot=(0, 0, 0), k=0.02, op='add', bone=None, mat='wax'):
        s._add('ell', V(*c) + s.o, V(*r), 0, 0, rot if isinstance(rot, np.ndarray) else rot_xyz(*rot), k, op, bone, mat)

    def path(s, pts, radii, k=0.02, op='add', bone=None, mat='wax', smooth=4):
        """Tapered tube through points (Catmull-Rom), radii per point."""
        P = np.array(pts, dtype=np.float32); r = np.broadcast_to(np.array(radii, dtype=np.float32), (len(P),))
        if smooth > 1 and len(P) > 2:
            Q = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]]); out = []; rr = []
            for i in range(1, len(Q) - 2):
                for j in range(smooth):
                    t = j / smooth; p0, p1, p2, p3 = Q[i - 1:i + 3]
                    out.append(0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3))
                    rr.append(r[i - 1] + (r[i] - r[i - 1]) * t)
            out.append(P[-1]); rr.append(r[-1]); P, r = np.array(out), np.array(rr)
        s._add('path', P.astype(np.float32) + s.o, None, r.astype(np.float32), None, None, k, op, bone, mat)

def noise(ax, cell, seed, stretch=1.0):
    """Smooth value noise in -1..1 at the grid lines `ax` (3 arrays). World-anchored, so separate grids agree."""
    g = np.random.default_rng(seed).uniform(-1, 1, (64, 64, 64)).astype(np.float32); out = g
    for i in range(3):
        c = np.asarray(ax[i], dtype=np.float32) / (cell * (stretch if i == 1 else 1)); i0 = np.floor(c).astype(int); f = c - i0; f = f * f * (3 - 2 * f)
        sh = [1, 1, 1]; sh[i] = -1; f = f.reshape(sh)
        lo = np.take(out, i0 % 64, axis=i); hi = np.take(out, (i0 + 1) % 64, axis=i); out = lo + (hi - lo) * f
    return out

def noise_at(P, cell, seed, stretch=1.0):
    """Smooth noise at scattered points, turned to a different angle per seed so the lattice never shows."""
    P = np.asarray(P)
    if stretch == 1.0: P = P @ rot_xyz(seed * 1.7, seed * 2.3, seed * 0.9)
    else: P = P @ rot_xyz(0, seed * 2.3, 0)
    g = np.random.default_rng(seed).uniform(-1, 1, (64, 64, 64)).astype(np.float32)
    c = np.asarray(P) / np.array([cell, cell * stretch, cell]); i0 = np.floor(c).astype(int); f = c - i0; f = f * f * (3 - 2 * f); out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = np.abs(1 - dx - f[:, 0]) * np.abs(1 - dy - f[:, 1]) * np.abs(1 - dz - f[:, 2])
                out = out + w * g[(i0[:, 0] + dx) % 64, (i0[:, 1] + dy) % 64, (i0[:, 2] + dz) % 64]
    return out

def outward(v, f):
    """Wind the triangles so they face out (positive volume)."""
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]; vol = float(np.einsum('ij,ij->i', a - v.mean(0), np.cross(b - a, c - a)).sum())
    return (f if vol > 0 else f[:, ::-1]).astype(np.int32)

class Grid:
    def __init__(g, lo, hi, res):
        g.lo = V(*lo); g.res = res; g.n = np.ceil((V(*hi) - g.lo) / res).astype(int) + 1
        g.ax = [g.lo[i] + np.arange(g.n[i], dtype=np.float32) * res for i in range(3)]
        g.D = np.full(g.n, 0.08, dtype=np.float32)

    def run(g, prims):
        for p in prims:
            pad = p.k + 0.012
            lo, hi = p.bounds(pad)
            i0 = np.maximum(np.floor((lo - g.lo) / g.res).astype(int), 0); i1 = np.minimum(np.ceil((hi - g.lo) / g.res).astype(int) + 1, g.n)
            if (i1 <= i0).any(): continue
            sl = tuple(slice(i0[i], i1[i]) for i in range(3))
            X = g.ax[0][sl[0]][:, None, None]; Y = g.ax[1][sl[1]][None, :, None]; Z = g.ax[2][sl[2]][None, None, :]
            d = p.dist(X, Y, Z); D = g.D[sl]; k = max(p.k, 1e-5)
            if p.op == 'add':
                h = np.maximum(k - np.abs(D - d), 0) / k; g.D[sl] = np.minimum(D, d) - h * h * k * 0.25
            else:
                h = np.maximum(k - np.abs(D + d), 0) / k; g.D[sl] = np.maximum(D, -d) + h * h * k * 0.25
        return g

    def sample(g, P, order=1):
        c = ((np.asarray(P, dtype=np.float32) - g.lo) / g.res).T
        return ndimage.map_coordinates(g.D, c, order=order, mode='nearest')

    def normal(g, P, e=None):
        e = e or g.res * 1.5; P = np.asarray(P, dtype=np.float32); n = np.zeros_like(P)
        for i in range(3):
            d = np.zeros(3, dtype=np.float32); d[i] = e
            n[:, i] = g.sample(P + d) - g.sample(P - d)
        return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-9)

    def mesh(g):
        from skimage.measure import marching_cubes
        v, f, _, _ = marching_cubes(g.D, 0.0)
        # drop loose crumbs (bits cut off by a carve)
        from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
        e = np.vstack([f[:, :2], f[:, 1:]]); n = len(v)
        _, lab = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)), directed=False)
        cnt = np.bincount(lab); keep = cnt[lab] > 60
        idx = np.cumsum(keep) - 1; f = idx[f[keep[f].all(1)]]
        v = (v[keep] * g.res + g.lo).astype(np.float32); return v, outward(v, f)
