"""
worldgen.py — turns a reference map screenshot into a playable tile world.

Pipeline
 1. trace_image   : pick explored (blue) pixels + special rooms (orange = door, magenta = rest)
 2. shape_grid    : down-sample to tiles, close thin gaps, widen corridors, join fragments
 3. build_graph   : movement graph over "standing" tiles (walk / jump / double-jump / fall)
 4. repair        : add one-way platform stairs (and tunnels) until everything is in ONE
                    strongly-connected component (can reach AND return from every place)
 5. features      : rests, doors, chests, boss arena, spikes, enemies, decor, cinematic path
Tile values: 0 air, 1 solid, 2 one-way platform
"""
import numpy as np, math, random, json
from collections import deque
from PIL import Image
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra

# ----------------------------------------------------------------------------------------------
# 1. tracing
# ----------------------------------------------------------------------------------------------
def load(p):
    return np.array(Image.open(p).convert('RGB')).astype(int)

def color_classes(im):
    R, G, B = im[..., 0], im[..., 1], im[..., 2]
    blue = (B > 110) & (R < 115) & (G < 135) & (B > R + 50)
    orange = (R > 170) & (G > 110) & (G < 190) & (B < 90)
    magenta = (R > 120) & (B > 70) & (G < 95) & (R > G + 50)
    return blue, orange, magenta

def box_down(mask, box, scale):
    x0, y0, x1, y1 = box
    sub = mask[y0:y1, x0:x1].astype(np.uint8) * 255
    W = int(round((x1 - x0) / scale)); H = int(round((y1 - y0) / scale))
    img = Image.fromarray(sub).resize((W, H), Image.BOX)
    return np.array(img)

def special_rects(mask, box, scale, grow=3, minpx=250):
    x0, y0, x1, y1 = box
    sub = mask[y0:y1, x0:x1]
    dil = ndi.binary_dilation(sub, iterations=grow)
    lab, n = ndi.label(dil)
    rects = []
    for i in range(1, n + 1):
        sel = (lab == i) & sub
        if sel.sum() < minpx: continue
        yy, xx = np.nonzero(sel)
        rects.append([int(xx.min() / scale), int(yy.min() / scale), int(xx.max() / scale), int(yy.max() / scale)])
    return rects

# ----------------------------------------------------------------------------------------------
# 2. shape
# ----------------------------------------------------------------------------------------------
CROSS = ndi.generate_binary_structure(2, 1)

def bresenham(x0, y0, x1, y1):
    pts = []
    dx, dy = abs(x1 - x0), -abs(y1 - y0)
    sx = 1 if x0 < x1 else -1; sy = 1 if y0 < y1 else -1
    err = dx + dy
    while True:
        pts.append((x0, y0))
        if x0 == x1 and y0 == y1: break
        e2 = 2 * err
        if e2 >= dy: err += dy; x0 += sx
        if e2 <= dx: err += dx; y0 += sy
    return pts

def carve_line(g, x0, y0, x1, y1, up=2, down=1, side=1):
    H, W = g.shape
    for (x, y) in bresenham(x0, y0, x1, y1):
        g[max(1, y - up):min(H - 1, y + down + 1), max(1, x - side):min(W - 1, x + side + 1)] = True

def join_components(g, min_size=60, keep_points=()):
    lab, n = ndi.label(g)
    sizes = ndi.sum(g, lab, range(1, n + 1))
    keep = set(i + 1 for i, s in enumerate(sizes) if s >= min_size)
    for (x, y) in keep_points:
        if 0 <= y < g.shape[0] and 0 <= x < g.shape[1] and lab[y, x] > 0: keep.add(int(lab[y, x]))
    g2 = np.isin(lab, list(keep))
    lab, n = ndi.label(g2)
    pts = []; trees = []
    for i in range(1, n + 1):
        yy, xx = np.nonzero(lab == i)
        idx = np.arange(0, len(yy), max(1, len(yy) // 2500))
        p = np.stack([xx[idx], yy[idx]], 1)
        pts.append(p); trees.append(cKDTree(p))
    edges = []
    for i in range(n):
        for j in range(i + 1, n):
            d, k = trees[j].query(pts[i])
            a = int(np.argmin(d))
            edges.append((float(d[a]), i, j, tuple(pts[i][a]), tuple(pts[j][int(k[a])])))
    edges.sort(key=lambda e: e[0])
    parent = list(range(n))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    carved = 0
    for d, i, j, p, q in edges:
        ri, rj = find(i), find(j)
        if ri == rj: continue
        parent[ri] = rj
        carve_line(g2, p[0], p[1], q[0], q[1], up=2, down=1, side=1)
        carved += 1
    return g2, n, carved

def widen_runs(g, min_w=3):
    """horizontal runs shorter than min_w get widened (so shafts are at least min_w wide)"""
    H, W = g.shape
    out = g.copy()
    for y in range(H):
        row = g[y]
        x = 0
        while x < W:
            if row[x]:
                x2 = x
                while x2 < W and row[x2]: x2 += 1
                ln = x2 - x
                if ln < min_w:
                    lo = x - (min_w - ln + 1) // 2; hi = x2 + (min_w - ln) // 2
                    out[y, max(0, lo):min(W, hi)] = True
                x = x2
            else: x += 1
    return out

def heighten_runs(g, min_h=3):
    return widen_runs(g.T, min_h).T

def shape_grid(open_grid, min_size=60, keep_points=()):
    g = open_grid.copy()
    g = ndi.binary_closing(g, structure=np.ones((2, 2), bool))
    g = np.pad(g, 4, constant_values=False)
    g, n, carved = join_components(g, min_size, keep_points)
    for _ in range(2):
        g = heighten_runs(g, 3)
        g = widen_runs(g, 3)
    g[:3, :] = False; g[-3:, :] = False; g[:, :3] = False; g[:, -3:] = False
    return g, n, carved

def furnish(t, rng, density=0.75):
    """scatter one-way platforms (relative to the local floor, every 4 tiles upward) inside tall spaces"""
    H, W = t.shape
    solid = (t == 1)
    cand = np.zeros((H, W), bool)
    for x in range(W):
        col = solid[:, x]
        y = 0
        while y < H:
            if not col[y]:
                y2 = y
                while y2 < H and not col[y2]: y2 += 1
                y0, y1 = y, y2 - 1            # air run rows y0..y1 ; floor feet row = y1
                p = y1 - 3
                while p - 3 >= y0:
                    cand[p, x] = True
                    p -= 4
                y = y2
            else: y += 1
    placed = 0
    for y in range(H):
        x = 0
        row = cand[y]
        while x < W:
            if row[x]:
                x2 = x
                while x2 < W and row[x2]: x2 += 1
                ln = x2 - x
                xx = x
                while xx < x2:
                    L = rng.randint(4, 7)
                    if xx + L > x2: L = x2 - xx
                    if L >= 3 and rng.random() < density:
                        seg = t[y, xx:xx + L]
                        if (seg == 0).all():
                            t[y, xx:xx + L] = 2; placed += 1
                    xx += L + rng.randint(3, 6)
                x = x2
            else: x += 1
    return placed

# ----------------------------------------------------------------------------------------------
# 3. movement graph
# ----------------------------------------------------------------------------------------------
def reach_dx(r):
    # horizontal reach for a vertical delta r (r>0 = rise). conservative vs. real physics.
    if r <= 0: return 6
    return {1: 6, 2: 5, 3: 4, 4: 3}.get(r, 0)

class Graph: pass

def build_graph(t):
    H, W = t.shape
    solid = (t == 1); air = ~solid; plat = (t == 2)
    stand = np.zeros_like(solid)
    stand[1:-1, :] = air[1:-1, :] & air[:-2, :] & (solid[2:, :] | plat[2:, :])
    ys, xs = np.nonzero(stand)
    n = len(ys)
    ids = -np.ones((H, W), np.int64); ids[ys, xs] = np.arange(n)
    I = np.zeros((H + 1, W + 1), np.int32); I[1:, 1:] = solid.cumsum(0).cumsum(1)

    def rect(y0, y1, x0, x1):
        y0 = np.clip(y0, 0, H - 1); y1 = np.clip(y1, 0, H - 1)
        x0 = np.clip(x0, 0, W - 1); x1 = np.clip(x1, 0, W - 1)
        return I[y1 + 1, x1 + 1] - I[y0, x1 + 1] - I[y1 + 1, x0] + I[y0, x0]

    src = []; dst = []
    psup = np.zeros(n, bool)
    psup[:] = (t[np.minimum(ys + 1, H - 1), xs] == 2)
    for dx in range(-7, 8):
        for r in range(-16, 5):
            if dx == 0 and r == 0: continue
            if dx == 0 and r < 0:
                # drop straight down through a one-way platform (S key)
                ty = ys - r
                okk = psup & (ty < H)
                tid = np.full(n, -1, np.int64)
                tid[okk] = ids[ty[okk], xs[okk]]
                okk &= tid >= 0
                okk &= (rect(ys, np.minimum(ys - r, H - 1), xs, xs) == 0)
                src.append(np.nonzero(okk)[0]); dst.append(tid[okk])
                continue
            if abs(dx) > reach_dx(r): continue
            ty = ys - r; tx = xs + dx
            ok = (ty >= 0) & (ty < H) & (tx >= 0) & (tx < W)
            tid = np.full(n, -1, np.int64)
            tid[ok] = ids[ty[ok], tx[ok]]
            ok &= tid >= 0
            if not ok.any(): continue
            xa = np.minimum(xs, tx); xb = np.maximum(xs, tx)
            if r >= 0:
                if abs(dx) == 1 and r == 0:
                    c = rect(ys - 1, ys, xa, xb) == 0
                else:
                    c = (rect(ys - r - 1, ys, xs, xs) == 0) & (rect(ys - r - 1, ys - r, xa, xb) == 0)
            else:
                c = (rect(ys - 2, ys, xa, xb) == 0) & (rect(ys, ys - r, tx, tx) == 0)
            ok &= c
            src.append(np.nonzero(ok)[0]); dst.append(tid[ok])
    if src:
        src = np.concatenate(src); dst = np.concatenate(dst)
    else:
        src = np.zeros(0, np.int64); dst = np.zeros(0, np.int64)
    # "step off and drop" edges: leave the ledge, fall straight down at x+-1
    for d in (-1, 1):
        tx = xs + d
        okx = (tx >= 0) & (tx < W)
        txc = np.clip(tx, 0, W - 1)
        step_clear = okx & air[ys, txc] & air[np.maximum(ys - 1, 0), txc] & ~stand[ys, txc]
        # first standing row below in column txc
        nxt = np.full((H + 1, W), -1, np.int64)
        for y in range(H - 1, -1, -1):
            nxt[y] = np.where(stand[y], y, nxt[y + 1])
        land = nxt[ys + 1, txc]
        good = step_clear & (land >= 0)
        # column between must be clear (it is, as 'land' is the first standing tile and standing needs air)
        good &= (rect(ys, np.maximum(land, 0), txc, txc) == 0)
        tid = np.full(n, -1, np.int64)
        tid[good] = ids[land[good], txc[good]]
        good &= tid >= 0
        src = np.concatenate([src, np.nonzero(good)[0]]); dst = np.concatenate([dst, tid[good]])
    G = Graph()
    G.t = t; G.stand = stand; G.ys = ys; G.xs = xs; G.ids = ids; G.n = n
    G.csr = csr_matrix((np.ones(len(src), np.int8), (src, dst)), shape=(n, n))
    G.ncomp, G.labels = connected_components(G.csr, directed=True, connection='strong')
    return G

# ----------------------------------------------------------------------------------------------
# 4. repair
# ----------------------------------------------------------------------------------------------
def bfs_path(open_mask, a, b, limit=400000):
    H, W = open_mask.shape
    prev = {a: None}
    dq = deque([a])
    while dq:
        c = dq.popleft()
        if c == b: break
        cx, cy = c
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if 0 <= nx < W and 0 <= ny < H and open_mask[ny, nx] and (nx, ny) not in prev:
                prev[(nx, ny)] = c; dq.append((nx, ny))
        if len(prev) > limit: break
    if b not in prev: return None
    path = []; c = b
    while c is not None:
        path.append(c); c = prev[c]
    return path[::-1]

def erode_air(air):
    """tiles where a 2-tall body fits (tile and the tile above are air)"""
    up = np.zeros_like(air); up[1:] = air[:-1]
    return air & up

def bfs_to_set(open_mask, a, target_mask, limit=600000):
    H, W = open_mask.shape
    prev = {a: None}
    dq = deque([a])
    hit = None
    while dq:
        c = dq.popleft()
        if c != a and target_mask[c[1], c[0]]:
            hit = c; break
        cx, cy = c
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if 0 <= nx < W and 0 <= ny < H and open_mask[ny, nx] and (nx, ny) not in prev:
                prev[(nx, ny)] = c; dq.append((nx, ny))
        if len(prev) > limit: break
    if hit is None: return None
    path = []; c = hit
    while c is not None:
        path.append(c); c = prev[c]
    return path[::-1]

class EdgeCheck:
    """scalar version of the edge rules used in build_graph (so hand-placed footholds are validated the same way)"""
    def __init__(self, t):
        self.t = t
        H, W = t.shape; self.H, self.W = H, W
        solid = (t == 1)
        I = np.zeros((H + 1, W + 1), np.int32); I[1:, 1:] = solid.cumsum(0).cumsum(1)
        self.I = I
    def rect(self, y0, y1, x0, x1):
        H, W, I = self.H, self.W, self.I
        y0 = max(0, y0); y1 = min(H - 1, y1); x0 = max(0, x0); x1 = min(W - 1, x1)
        if y0 > y1 or x0 > x1: return 0
        return int(I[y1 + 1, x1 + 1] - I[y0, x1 + 1] - I[y1 + 1, x0] + I[y0, x0])
    def standing(self, x, y):
        t = self.t
        return t[y, x] != 1 and t[y - 1, x] != 1 and t[y + 1, x] in (1, 2)
    def edge(self, s, d):
        (x, y), (tx, ty) = s, d
        dx = tx - x; r = y - ty
        if dx == 0 and r == 0: return False
        if dx == 0 and r < 0:
            return r >= -16 and self.t[y + 1, x] == 2 and self.rect(y, y - r, x, x) == 0
        if abs(dx) > reach_dx(r) or r < -16 or r > 4: return False
        xa, xb = min(x, tx), max(x, tx)
        R = self.rect
        if r >= 0:
            if abs(dx) == 1 and r == 0: return R(y - 1, y, xa, xb) == 0
            return R(y - r - 1, y, x, x) == 0 and R(y - r - 1, y - r, xa, xb) == 0
        return R(y - 2, y, xa, xb) == 0 and R(y, y - r, tx, tx) == 0

def place_footholds(t, path, _unused=None):
    """walk along `path`; greedily put one-way platforms so that consecutive footholds are connected in BOTH
    directions according to the graph edge rules"""
    H, W = t.shape
    ec = EdgeCheck(t)
    def try_support(p):
        """make p standing, return list of changed tiles (or None if impossible)"""
        x, y = p
        if not (1 <= x < W - 1 and 2 <= y < H - 2): return None
        if t[y, x] == 1 or t[y - 1, x] == 1: return None
        if t[y + 1, x] in (1, 2): return []
        if t[y + 2, x] in (1, 2): return None
        ch = []
        for xx in range(x - 2, x + 3):
            if 0 < xx < W - 1 and t[y + 1, xx] == 0:
                t[y + 1, xx] = 2; ch.append((xx, y + 1))
        if t[y + 1, x] != 2:
            for c in ch: t[c[1], c[0]] = 0
            return None
        return ch
    placed = 0
    last = path[0]; i = 0
    n = len(path)
    while i < n - 1:
        best = None; best_ch = None
        j = i + 1
        miss = 0
        while j < n and miss < 7:
            p = path[j]
            ch = try_support(p)
            if ch is not None:
                ok = ec.edge(last, p) and ec.edge(p, last)
                if ok:
                    if best is not None:
                        for c in best_ch: t[c[1], c[0]] = 0 if c not in ch else 2
                        # keep new tentative placement, drop old one only where it is not shared
                    best, best_ch = j, ch
                    miss = 0
                else:
                    for c in ch: t[c[1], c[0]] = 0
                    miss += 1
            else:
                miss += 1
            j += 1
        if best is None:
            # force progress: place a foothold at the next tile whatever the validation says
            ch = try_support(path[i + 1])
            best, best_ch = i + 1, (ch or [])
        placed += len(best_ch) > 0
        last = path[best]; i = best
        if last == path[-1]: break
    return placed

def repair(t, spawn, must=(), max_iter=600, per_iter=10, log=print):
    H, W = t.shape
    stats = {'platforms': 0, 'tunnels': 0, 'iters': 0}
    last_key = None; stuck = 0
    for it in range(max_iter):
        G = build_graph(t)
        sid = G.ids[spawn[1], spawn[0]]
        assert sid >= 0, 'spawn not standing'
        main = G.labels[sid]
        sizes = np.bincount(G.labels, minlength=G.ncomp)
        bad = sorted([c for c in range(G.ncomp) if c != main and sizes[c] >= 3], key=lambda k: -sizes[k])
        must_bad = [m for m in must if G.ids[m[1], m[0]] < 0 or G.labels[G.ids[m[1], m[0]]] != main]
        stats['iters'] = it
        key = (len(bad), len(must_bad), int(sum(sizes[c] for c in bad)))
        if key == last_key: stuck += 1
        else: stuck = 0
        last_key = key
        if stuck >= 6:
            log('repair: no progress, leaving', len(bad), 'small pockets'); return G, stats
        if not bad and not must_bad:
            return G, stats
        m_idx = np.nonzero(G.labels == main)[0]
        step = max(1, len(m_idx) // 30000)
        mp = np.stack([G.xs[m_idx[::step]], G.ys[m_idx[::step]]], 1)
        tree = cKDTree(mp)
        touched = []
        todo = bad[:per_iter] if bad else []
        for c in todo:
            a_idx = np.nonzero(G.labels == c)[0]
            sub = a_idx[:: max(1, len(a_idx) // 200)]
            ap = np.stack([G.xs[sub], G.ys[sub]], 1)
            # skip if an earlier repair in this iteration is close by (placements may interact)
            if any(math.hypot(ap[0][0] - q[0], ap[0][1] - q[1]) < 12 for q in touched): continue
            # start from the stranded node closest (in space) to the main region, then follow real air paths
            d, k = tree.query(ap)
            j = int(np.argmin(d))
            a = (int(ap[j][0]), int(ap[j][1])); b = (int(mp[k[j]][0]), int(mp[k[j]][1]))
            air = (t != 1)
            tgt = np.zeros((H, W), bool); tgt[G.ys[m_idx], G.xs[m_idx]] = True
            roomy = erode_air(air)
            path = bfs_to_set(roomy | tgt, a, tgt) or bfs_to_set(air, a, tgt)
            if path is None:
                tmp = np.zeros((H, W), bool)
                carve_line(tmp, a[0], a[1], b[0], b[1], up=2, down=0, side=1)
                t[tmp & (t == 1)] = 0
                stats['tunnels'] += 1
                path = bfs_to_set(t != 1, a, tgt) or bresenham(a[0], a[1], b[0], b[1])
            stats['platforms'] += place_footholds(t, path, None)
            touched.append(a)
        if not bad and must_bad:
            m = must_bad[0]
            pts = np.stack([G.xs, G.ys], 1)
            dd = np.hypot(pts[:, 0] - m[0], pts[:, 1] - m[1])
            a = (int(G.xs[int(np.argmin(dd))]), int(G.ys[int(np.argmin(dd))]))
            d, k = tree.query([a]); b = (int(mp[k[0]][0]), int(mp[k[0]][1]))
            path = bfs_path(erode_air(t != 1), a, b) or bfs_path(t != 1, a, b)
            if path is None:
                tmp = np.zeros((H, W), bool); carve_line(tmp, a[0], a[1], b[0], b[1], up=2, down=0, side=1)
                t[tmp & (t == 1)] = 0; path = bresenham(a[0], a[1], b[0], b[1])
            stats['platforms'] += place_footholds(t, path, None)
    log('repair: max_iter reached', stats)
    return build_graph(t), stats

def platform_segments(t):
    """horizontal runs of one-way platform tiles -> list of (y, x0, x1)"""
    segs = []
    H, W = t.shape
    for y in range(H):
        x = 0
        while x < W:
            if t[y, x] == 2:
                x2 = x
                while x2 < W and t[y, x2] == 2: x2 += 1
                segs.append((y, x, x2 - 1)); x = x2
            else: x += 1
    return segs

def air_height(t, y, x0, x1):
    """height (tiles) of the free vertical span containing the platform, measured at its centre column"""
    xc = (x0 + x1) // 2
    H = t.shape[0]
    a = y
    while a > 0 and t[a - 1, xc] != 1: a -= 1
    b = y
    while b < H - 1 and t[b + 1, xc] != 1: b += 1
    return b - a + 1

def prune_platforms(t, spawn, must=(), log=print):
    """remove platforms that are not needed: a platform stays only if deleting it would strand some area.
    Narrow corridors / stacked platforms are tried first."""
    segs = platform_segments(t)
    def badness(s):
        y, x0, x1 = s
        h = air_height(t, y, x0, x1)
        # platforms stacked right above/below another one (<=3 rows) in the same columns
        stacked = sum(1 for (y2, a, b) in segs if (y2, a, b) != s and abs(y2 - y) <= 3 and not (b < x0 - 1 or a > x1 + 1))
        return (0 if (h <= 8 or stacked) else 1, h)
    order = sorted(segs, key=badness)
    # only try removing platforms in tight spots or stacked; open caverns keep their ledges for gameplay variety
    cand = [s for s in order if badness(s)[0] == 0]
    G = build_graph(t)
    def nonmain(G):
        main = G.labels[G.ids[spawn[1], spawn[0]]]
        return int((G.labels != main).sum())
    base = nonmain(G)          # tiny leftover pockets that repair could not fix are tolerated, but must not grow
    def healthy(G):
        main = G.labels[G.ids[spawn[1], spawn[0]]]
        if nonmain(G) > base: return False
        for m in must:
            i = G.ids[m[1], m[0]]
            if i < 0 or G.labels[i] != main: return False
        return True
    removed = 0
    for (y, x0, x1) in cand:
        if not (t[y, x0:x1 + 1] == 2).all(): continue
        t[y, x0:x1 + 1] = 0
        G2 = build_graph(t)
        if G2.ids[spawn[1], spawn[0]] >= 0 and healthy(G2):
            removed += 1
        else:
            t[y, x0:x1 + 1] = 2
    log('prune: removed', removed, 'of', len(cand), 'candidate platform segments (total', len(segs), ')')
    return removed

# ----------------------------------------------------------------------------------------------
# 5. features
# ----------------------------------------------------------------------------------------------
def dist_from(G, src_id):
    d, pred = dijkstra(G.csr, directed=True, indices=src_id, unweighted=True, return_predecessors=True)
    return d, pred

def nodes_in_rect(G, rect, main_label, pad=1):
    x0, y0, x1, y1 = rect
    m = (G.xs >= x0 - pad) & (G.xs <= x1 + pad) & (G.ys >= y0 - pad) & (G.ys <= y1 + pad) & (G.labels == main_label)
    return np.nonzero(m)[0]

def nearest_node(G, main_label, x, y):
    idx = np.nonzero(G.labels == main_label)[0]
    d = np.hypot(G.xs[idx] - x, G.ys[idx] - y)
    return int(idx[int(np.argmin(d))])

def features(t, G, spawn, rest_rects, door_rects, seed, difficulty, log=print):
    rng = random.Random(seed)
    H, W = t.shape
    main = G.labels[G.ids[spawn[1], spawn[0]]]
    sid = int(G.ids[spawn[1], spawn[0]])
    dist, pred = dist_from(G, sid)
    mainmask = (G.labels == main) & np.isfinite(dist)
    far = float(dist[mainmask].max())

    def xy(i): return (int(G.xs[i]), int(G.ys[i]))
    out = {}
    # rests ---------------------------------------------------------------------------------
    rests = [xy(sid)]
    for r in rest_rects:
        cx, cy = (r[0] + r[2]) // 2, (r[1] + r[3]) // 2
        cand = nodes_in_rect(G, r, main, pad=2)
        i = int(cand[int(np.argmin(np.hypot(G.xs[cand] - cx, G.ys[cand] - cy)))]) if len(cand) else nearest_node(G, main, cx, cy)
        p = xy(i)
        if all(math.hypot(p[0] - q[0], p[1] - q[1]) > 10 for q in rests): rests.append(p)
    out['rests'] = rests
    # doors ---------------------------------------------------------------------------------
    doors = []
    for r in door_rects:
        cand = nodes_in_rect(G, r, main, pad=2)
        if len(cand) == 0:
            cand = np.array([nearest_node(G, main, (r[0] + r[2]) // 2, (r[1] + r[3]) // 2)])
        cand = cand[np.isfinite(dist[cand])]
        i = int(cand[int(np.argmax(dist[cand]))])
        doors.append(xy(i))
    out['doors'] = doors
    keep_out = rests + doors

    def far_from_keep(p, r):
        return all(math.hypot(p[0] - q[0], p[1] - q[1]) > r for q in keep_out)

    # boss arena: long flat floor with headroom -------------------------------------------------
    solid = (t == 1)
    head = np.zeros_like(solid)
    # headroom >=7 free rows above standing tile
    free = ~solid
    cnt = np.zeros(t.shape, np.int32)
    for k in range(1, 8):
        sh = np.zeros_like(free); sh[k:] = free[:-k]
        cnt += sh
    ss = np.zeros_like(solid); ss[:-1] = solid[1:]
    ok_head = G.stand & (cnt >= 7) & ss
    best = None
    for min_run, keep_r in ((12, 22), (10, 16), (8, 10), (6, 6)):
        for y in range(H):
            row = ok_head[y]
            x = 0
            while x < W:
                if row[x]:
                    x2 = x
                    while x2 < W and row[x2]: x2 += 1
                    if x2 - x >= min_run:
                        mid = ((x + x2) // 2, y)
                        i = G.ids[y, mid[0]]
                        if i >= 0 and G.labels[i] == main and np.isfinite(dist[i]) and far_from_keep(mid, keep_r):
                            score = dist[i] / (far + 1) + min(x2 - x, 30) / 60.0
                            if best is None or score > best[0]: best = (score, x, x2 - 1, y)
                    x = x2
                else: x += 1
        if best is not None: break
    if best is None:
        raise RuntimeError('no arena')
    _, bx0, bx1, by = best
    out['boss'] = {'x0': bx0, 'x1': bx1, 'y': by}
    keep_out.append(((bx0 + bx1) // 2, by))

    # chests ----------------------------------------------------------------------------------
    order = np.argsort(-np.where(mainmask, dist, -1))
    chests = []
    for i in order[:60000:7]:
        if not mainmask[i]: continue
        p = xy(i)
        if not far_from_keep(p, 14): continue
        if all(math.hypot(p[0] - q[0], p[1] - q[1]) > 48 for q in chests):
            chests.append(p)
        if len(chests) >= 7: break
    # a couple of mid-distance chests for variety
    mids = [i for i in np.nonzero(mainmask)[0] if 0.3 * far < dist[i] < 0.6 * far]
    rng.shuffle(mids)
    for i in mids:
        p = xy(i)
        if far_from_keep(p, 14) and all(math.hypot(p[0] - q[0], p[1] - q[1]) > 48 for q in chests):
            chests.append(p)
        if len(chests) >= 9: break
    out['chests'] = chests
    keep_out += chests

    # spikes ----------------------------------------------------------------------------------
    hazards = []
    solid_support = np.zeros_like(solid); solid_support[:-1] = solid[1:]
    good = G.stand & solid_support & (cnt >= 5)
    cand = []
    for y in range(H):
        x = 0
        while x < W:
            if good[y, x]:
                x2 = x
                while x2 < W and good[y, x2]: x2 += 1
                if x2 - x >= 14: cand.append((x, x2 - 1, y))
                x = x2
            else: x += 1
    rng.shuffle(cand)
    for (x0, x1, y) in cand:
        w = rng.choice((2, 3, 3))
        x = rng.randint(x0 + 5, x1 - 5 - w)
        i = G.ids[y, x]
        if i < 0 or G.labels[i] != main: continue
        if not far_from_keep((x, y), 18): continue
        if any(math.hypot(x - h[0], y - h[1]) < 26 for h in hazards): continue
        hazards.append((x, y, w))
        if len(hazards) >= 26: break
    out['hazards'] = hazards

    # enemies ---------------------------------------------------------------------------------
    nodes = [i for i in np.nonzero(mainmask)[0]]
    rng.shuffle(nodes)
    radius = 13.0 if W > 300 else 8.0
    target = 85 if W > 300 else 62
    enemies = []
    while True:
        enemies = []
        for i in nodes:
            p = xy(i)
            if not far_from_keep(p, 24): continue
            if any(abs(p[0] - e[1]) < radius and abs(p[1] - e[2]) < radius * 0.8 for e in enemies): continue
            dn = dist[i] / (far + 1)
            room_free = cnt[p[1], p[0]]
            if dn < 0.22: pool = ['melee', 'melee', 'archer', 'flying']
            elif dn < 0.5: pool = ['melee', 'archer', 'flying', 'tank', 'assassin']
            else: pool = ['melee', 'archer', 'flying', 'tank', 'assassin', 'mage', 'elite']
            typ = rng.choice(pool)
            if typ == 'flying' and room_free < 7:
                typ = 'melee'
            enemies.append([typ, p[0], p[1]])
        if len(enemies) <= target * 1.15 or radius > 40: break
        radius += 1.5
    out['enemies'] = enemies

    # decor -----------------------------------------------------------------------------------
    decor = []
    spots = [i for i in nodes if solid_support[G.ys[i], G.xs[i]]]
    rng.shuffle(spots)
    for i in spots:
        p = xy(i)
        if any(math.hypot(p[0] - d[1], p[1] - d[2]) < 14 for d in decor): continue
        decor.append([rng.choice(('candle', 'candle', 'torch')), p[0], p[1]])
        if len(decor) >= 220: break
    out['decor'] = decor

    # cinematic path --------------------------------------------------------------------------
    tgt = int(np.argmax(np.where(mainmask, dist, -1)))
    path = []; c = tgt
    while c >= 0 and c != sid:
        path.append(c); c = int(pred[c])
        if c < 0: break
    path.append(sid); path = path[::-1]
    cine = [xy(path[k]) for k in range(0, len(path), 14)]
    if cine[-1] != xy(path[-1]): cine.append(xy(path[-1]))
    out['cine'] = cine
    out['far'] = far
    out['dist_boss'] = float(dist[G.ids[by, (bx0 + bx1) // 2]])
    return out

# ----------------------------------------------------------------------------------------------
# packing
# ----------------------------------------------------------------------------------------------
def rle(arr):
    flat = arr.reshape(-1)
    out = []
    v = int(flat[0]); c = 1
    for x in flat[1:]:
        x = int(x)
        if x == v: c += 1
        else: out += [v, c]; v = x; c = 1
    out += [v, c]
    return out

def debug_png(t, info, path, G=None, scale=3):
    H, W = t.shape
    img = np.zeros((H, W, 3), np.uint8)
    img[t == 0] = (38, 60, 150); img[t == 1] = (8, 11, 24); img[t == 2] = (240, 215, 120)
    big = np.kron(img, np.ones((scale, scale, 1), np.uint8))
    def mark(p, col, r=3):
        x, y = p[0] * scale, p[1] * scale
        big[max(0, y - r * 2):y + r * 2, max(0, x - r * 2):x + r * 2] = col
    for h in info['hazards']: mark((h[0], h[1]), (255, 40, 40), 1)
    for e in info['enemies']:
        col = {'melee': (220, 60, 60), 'archer': (160, 230, 60), 'flying': (190, 120, 250), 'tank': (160, 170, 190), 'assassin': (60, 190, 250), 'mage': (240, 110, 190), 'elite': (255, 200, 40)}[e[0]]
        mark((e[1], e[2]), col, 1)
    for c in info['chests']: mark(c, (60, 255, 255), 3)
    for r in info['rests']: mark(r, (255, 60, 200), 4)
    for d in info['doors']: mark(d, (255, 150, 0), 4)
    b = info['boss']; mark(((b['x0'] + b['x1']) // 2, b['y']), (255, 255, 255), 5)
    Image.fromarray(big).save(path)
