# -*- coding: utf-8 -*-
"""True 3D CAD mesh core: OBJ/STL/JSON import, dihedral crease-angle feature edge
extraction, dynamic silhouette edges, arbitrary plane cross-section slicing, and
rich multi-part parametric 3D generators.

Coordinate convention: right-handed Z-up (X right/front, Y back/depth, Z up).
"""
from dataclasses import dataclass, field
import math
import os
import struct
from typing import Dict, List, Optional, Tuple
import numpy as np


@dataclass
class PartMesh:
    name: str
    verts: np.ndarray  # (N, 3) float32
    faces: np.ndarray  # (M, 3) int32
    edges: np.ndarray = field(default_factory=lambda: np.zeros((0, 2), dtype=np.int32))
    # Interior smooth edges with paired face indices for dynamic silhouette detection
    sil_edges: np.ndarray = field(default_factory=lambda: np.zeros((0, 2), dtype=np.int32))
    sil_faces: np.ndarray = field(default_factory=lambda: np.zeros((0, 2), dtype=np.int32))
    face_normals: np.ndarray = field(default_factory=lambda: np.zeros((0, 3), dtype=np.float32))
    extra_lines: np.ndarray = field(default_factory=lambda: np.zeros((0, 2, 3), dtype=np.float32))
    accent_lines: np.ndarray = field(default_factory=lambda: np.zeros((0, 2, 3), dtype=np.float32))
    accent_quads: List[np.ndarray] = field(default_factory=list)
    mat: str = "wire_bright"
    role: str = "core"  # shell | core | inner | env
    explode_vec: Tuple[float, float, float] = (0.0, 0.0, 0.0)
    label: str = ""
    line_w: float = 1.25
    fill_alpha: float = 0.0
    edge_alpha: float = 1.0
    glow: float = 0.0
    dashed: bool = False
    center_anchor: Optional[Tuple[float, float, float]] = None


def compute_topology(part: PartMesh, crease_angle_deg: float = 24.0) -> PartMesh:
    """Compute unit face normals, dihedral crease/boundary edges, and silhouette candidates."""
    v = part.verts
    f = part.faces
    if len(f) == 0:
        part.face_normals = np.zeros((0, 3), dtype=np.float32)
        return part
    e1 = v[f[:, 1]] - v[f[:, 0]]
    e2 = v[f[:, 2]] - v[f[:, 0]]
    fn = np.cross(e1, e2)
    lens = np.linalg.norm(fn, axis=1, keepdims=True)
    fn = fn / np.maximum(lens, 1e-8)
    part.face_normals = fn.astype(np.float32)

    edge_map: Dict[Tuple[int, int], List[int]] = {}
    for fi in range(len(f)):
        a, b, c = int(f[fi, 0]), int(f[fi, 1]), int(f[fi, 2])
        for p, q in ((a, b), (b, c), (c, a)):
            if p == q:
                continue
            key = (p, q) if p < q else (q, p)
            lst = edge_map.get(key)
            if lst is None:
                edge_map[key] = [fi]
            else:
                lst.append(fi)

    cos_thr = math.cos(math.radians(crease_angle_deg))
    hard_edges = []
    sil_e = []
    sil_f = []
    for (p, q), flist in edge_map.items():
        if len(flist) == 1 or len(flist) > 2:
            hard_edges.append((p, q))
        else:
            f0, f1 = flist[0], flist[1]
            d = float(np.dot(fn[f0], fn[f1]))
            if d <= cos_thr:
                hard_edges.append((p, q))
            else:
                sil_e.append((p, q))
                sil_f.append((f0, f1))

    part.edges = np.array(hard_edges, dtype=np.int32) if hard_edges else np.zeros((0, 2), dtype=np.int32)
    part.sil_edges = np.array(sil_e, dtype=np.int32) if sil_e else np.zeros((0, 2), dtype=np.int32)
    part.sil_faces = np.array(sil_f, dtype=np.int32) if sil_f else np.zeros((0, 2), dtype=np.int32)
    if part.center_anchor is None and len(v) > 0:
        c = v.mean(axis=0)
        part.center_anchor = (float(c[0]), float(c[1]), float(c[2]))
    return part


def extract_silhouette_segments(part: PartMesh, view_dir: np.ndarray, offset: np.ndarray) -> np.ndarray:
    """Return (K, 2, 3) world-space silhouette edge segments for current view vector."""
    if len(part.sil_edges) == 0 or len(part.face_normals) == 0:
        return np.zeros((0, 2, 3), dtype=np.float32)
    dots = part.face_normals @ view_dir
    d0 = dots[part.sil_faces[:, 0]]
    d1 = dots[part.sil_faces[:, 1]]
    mask = (d0 * d1) <= 0.0
    if not np.any(mask):
        return np.zeros((0, 2, 3), dtype=np.float32)
    se = part.sil_edges[mask]
    v = part.verts + offset
    return np.stack([v[se[:, 0]], v[se[:, 1]]], axis=1)


def slice_segments_by_plane(part: PartMesh, normal: np.ndarray, d: float, offset: np.ndarray) -> np.ndarray:
    """Compute exact (K, 2, 3) intersection segments of `part` triangles with plane dot(p, n) = d."""
    if len(part.faces) == 0:
        return np.zeros((0, 2, 3), dtype=np.float32)
    v = part.verts + offset
    s = v @ normal - d
    f = part.faces
    s0, s1, s2 = s[f[:, 0]], s[f[:, 1]], s[f[:, 2]]
    cross = ~(((s0 > 0) & (s1 > 0) & (s2 > 0)) | ((s0 < 0) & (s1 < 0) & (s2 < 0)))
    idx = np.nonzero(cross)[0]
    if len(idx) == 0:
        return np.zeros((0, 2, 3), dtype=np.float32)
    segs = []
    for fi in idx:
        a, b, c = int(f[fi, 0]), int(f[fi, 1]), int(f[fi, 2])
        sa, sb, sc = float(s[a]), float(s[b]), float(s[c])
        pts = []
        for p, q, sp, sq in ((a, b, sa, sb), (b, c, sb, sc), (c, a, sc, sa)):
            if (sp <= 0.0 < sq) or (sq <= 0.0 < sp):
                u = sp / (sp - sq)
                pts.append(v[p] + u * (v[q] - v[p]))
            elif sp == 0.0 and sq != 0.0:
                pts.append(v[p])
        if len(pts) >= 2:
            if np.linalg.norm(pts[0] - pts[1]) > 1e-5:
                segs.append((pts[0], pts[1]))
    return np.array(segs, dtype=np.float32) if segs else np.zeros((0, 2, 3), dtype=np.float32)


def clip_edge_array_by_plane(segs: np.ndarray, normal: np.ndarray, d: float, keep_negative: bool = True) -> np.ndarray:
    """Clip (K, 2, 3) 3D line segments to half-space dot(p, n) <= d (or >= d)."""
    if len(segs) == 0:
        return segs
    p0 = segs[:, 0, :]
    p1 = segs[:, 1, :]
    s0 = p0 @ normal - d
    s1 = p1 @ normal - d
    if not keep_negative:
        s0 = -s0
        s1 = -s1
    keep_both = (s0 <= 0.0) & (s1 <= 0.0)
    cross01 = (s0 <= 0.0) & (s1 > 0.0)
    cross10 = (s0 > 0.0) & (s1 <= 0.0)
    out = []
    if np.any(keep_both):
        out.append(segs[keep_both])
    if np.any(cross01):
        u = (s0[cross01] / (s0[cross01] - s1[cross01]))[:, None]
        q = p0[cross01] + u * (p1[cross01] - p0[cross01])
        out.append(np.stack([p0[cross01], q], axis=1))
    if np.any(cross10):
        u = (s0[cross10] / (s0[cross10] - s1[cross10]))[:, None]
        q = p0[cross10] + u * (p1[cross10] - p0[cross10])
        out.append(np.stack([q, p1[cross10]], axis=1))
    if not out:
        return np.zeros((0, 2, 3), dtype=np.float32)
    return np.concatenate(out, axis=0)


def normalize_parts(parts: List[PartMesh], target_extent: float = 4.0, ground_z: bool = True) -> List[PartMesh]:
    """Center X/Y (and set min Z = 0 if ground_z) and scale max bbox extent to target_extent."""
    all_v = [p.verts for p in parts if len(p.verts) > 0]
    if not all_v:
        return parts
    cat = np.concatenate(all_v, axis=0)
    bmin = cat.min(axis=0)
    bmax = cat.max(axis=0)
    span = float(np.max(bmax - bmin))
    scale = target_extent / max(span, 1e-6)
    cx = 0.5 * (bmin[0] + bmax[0])
    cy = 0.5 * (bmin[1] + bmax[1])
    cz = bmin[2] if ground_z else 0.5 * (bmin[2] + bmax[2])
    shift = np.array([cx, cy, cz], dtype=np.float32)
    for p in parts:
        p.verts = (p.verts - shift) * scale
        if len(p.extra_lines) > 0:
            p.extra_lines = (p.extra_lines - shift) * scale
        if len(p.accent_lines) > 0:
            p.accent_lines = (p.accent_lines - shift) * scale
        if p.center_anchor is not None:
            ca = (np.array(p.center_anchor, dtype=np.float32) - shift) * scale
            p.center_anchor = (float(ca[0]), float(ca[1]), float(ca[2]))
        elif len(p.verts) > 0:
            ca = p.verts.mean(axis=0)
            p.center_anchor = (float(ca[0]), float(ca[1]), float(ca[2]))
    return parts


def assign_auto_explode(parts: List[PartMesh], radius: float = 1.15):
    """Assign radial/axial default explode vectors to parts with zero explode_vec."""
    if len(parts) <= 1:
        return
    centers = np.array([p.verts.mean(axis=0) for p in parts if len(p.verts) > 0])
    gcenter = centers.mean(axis=0)
    n = len(parts)
    for i, p in enumerate(parts):
        if sum(abs(x) for x in p.explode_vec) > 1e-4 or len(p.verts) == 0:
            continue
        diff = p.verts.mean(axis=0) - gcenter
        norm = float(np.linalg.norm(diff))
        if norm > 0.08:
            d = diff / norm * radius
            p.explode_vec = (float(d[0]), float(d[1]), float(d[2]))
        else:
            z_off = (i - (n - 1) * 0.5) * (radius * 0.85)
            p.explode_vec = (0.0, 0.0, float(z_off))


# ==============================================================================
# External 3D Importers: Wavefront .OBJ, ASCII/Binary .STL, Inline JSON
# ==============================================================================
def load_obj(path: str, target_extent: float = 4.0, crease_angle_deg: float = 24.0,
             part_styles: Optional[dict] = None, y_up_to_z_up: bool = False) -> List[PartMesh]:
    """Load Wavefront .obj split by `o` / `g` object groups with auto feature edges."""
    global_verts: List[Tuple[float, float, float]] = []
    groups: Dict[str, List[Tuple[int, int, int]]] = {}
    cur_name = "mesh_body"
    groups[cur_name] = []

    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        for raw in f:
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("v "):
                parts = line.split()
                if len(parts) >= 4:
                    x, y, z = float(parts[1]), float(parts[2]), float(parts[3])
                    if y_up_to_z_up:
                        global_verts.append((x, -z, y))
                    else:
                        global_verts.append((x, y, z))
            elif line.startswith("o ") or line.startswith("g "):
                nm = line[2:].strip() or "part"
                cur_name = nm
                if cur_name not in groups:
                    groups[cur_name] = []
            elif line.startswith("f "):
                toks = line.split()[1:]
                idxs = []
                nv = len(global_verts)
                for tok in toks:
                    vi = int(tok.split("/")[0])
                    idxs.append(vi - 1 if vi > 0 else nv + vi)
                for k in range(1, len(idxs) - 1):
                    groups[cur_name].append((idxs[0], idxs[k], idxs[k + 1]))

    gv = np.array(global_verts, dtype=np.float32)
    styles = part_styles or {}
    default_mats = ["wire_mid", "glow_primary", "glow_secondary", "wire_bright", "glass_primary"]
    out: List[PartMesh] = []
    for gi, (gname, flist) in enumerate(groups.items()):
        if not flist:
            continue
        f_arr = np.array(flist, dtype=np.int32)
        used, inv = np.unique(f_arr.ravel(), return_inverse=True)
        local_v = gv[used]
        local_f = inv.reshape(-1, 3).astype(np.int32)
        st = styles.get(gname, {})
        mat = st.get("mat", default_mats[gi % len(default_mats)])
        pm = PartMesh(
            name=gname,
            verts=local_v,
            faces=local_f,
            mat=mat,
            role=st.get("role", "shell" if gi == 0 and "cas" in gname.lower() else "core"),
            explode_vec=tuple(st.get("explode", (0.0, 0.0, 0.0))),
            label=st.get("label", gname),
            line_w=float(st.get("line_w", 1.35 if "glow" in mat else 1.05)),
            fill_alpha=float(st.get("fill_alpha", 0.24 if "glow" in mat or "glass" in mat else 0.16)),
            edge_alpha=float(st.get("edge_alpha", 0.95 if "glow" in mat else 0.72)),
            glow=float(st.get("glow", 0.72 if "glow" in mat else 0.0)),
        )
        out.append(compute_topology(pm, crease_angle_deg=float(st.get("crease_angle_deg", crease_angle_deg))))

    normalize_parts(out, target_extent=target_extent, ground_z=False)
    assign_auto_explode(out, radius=1.1)
    return out


def load_stl(path: str, target_extent: float = 4.0, crease_angle_deg: float = 24.0,
             mat: str = "glow_primary", name: str = "stl_part") -> List[PartMesh]:
    """Load ASCII or Binary STL with spatial vertex welding for crisp dihedral crease detection."""
    with open(path, "rb") as f:
        data = f.read()

    tris = []
    is_ascii = False
    if data[:5].lower() == b"solid" and len(data) >= 84:
        expected = 84 + struct.unpack("<I", data[80:84])[0] * 50
        if expected != len(data):
            is_ascii = True
    if is_ascii:
        cur = []
        for line in data.decode("utf-8", errors="ignore").splitlines():
            s = line.strip()
            if s.startswith("vertex "):
                p = s.split()
                cur.append((float(p[1]), float(p[2]), float(p[3])))
                if len(cur) == 3:
                    tris.append(tuple(cur))
                    cur = []
    else:
        count = struct.unpack("<I", data[80:84])[0]
        off = 84
        for _ in range(count):
            vals = struct.unpack_from("<12fH", data, off)
            tris.append(((vals[3], vals[4], vals[5]), (vals[6], vals[7], vals[8]), (vals[9], vals[10], vals[11])))
            off += 50

    vmap: Dict[Tuple[int, int, int], int] = {}
    verts = []
    faces = []
    q = 10000.0
    for t in tris:
        fi = []
        for x, y, z in t:
            key = (int(round(x * q)), int(round(y * q)), int(round(z * q)))
            idx = vmap.get(key)
            if idx is None:
                idx = len(verts)
                vmap[key] = idx
                verts.append((x, y, z))
            fi.append(idx)
        if fi[0] != fi[1] and fi[1] != fi[2] and fi[2] != fi[0]:
            faces.append(tuple(fi))

    pm = PartMesh(
        name=name,
        verts=np.array(verts, dtype=np.float32),
        faces=np.array(faces, dtype=np.int32),
        mat=mat,
        fill_alpha=0.20,
        glow=0.65 if "glow" in mat else 0.0,
    )
    compute_topology(pm, crease_angle_deg=crease_angle_deg)
    return normalize_parts([pm], target_extent=target_extent, ground_z=False)


def load_inline_parts(parts_cfg: list, target_extent: float = 4.0, crease_angle_deg: float = 24.0) -> List[PartMesh]:
    out = []
    for i, pc in enumerate(parts_cfg):
        mat = pc.get("mat", "glow_primary")
        pm = PartMesh(
            name=pc.get("name", f"part_{i}"),
            verts=np.array(pc["vertices"], dtype=np.float32),
            faces=np.array(pc["faces"], dtype=np.int32),
            mat=mat,
            role=pc.get("role", "core"),
            explode_vec=tuple(pc.get("explode", (0.0, 0.0, 0.0))),
            label=pc.get("label", ""),
            line_w=float(pc.get("line_w", 1.25)),
            fill_alpha=float(pc.get("fill_alpha", 0.22)),
            glow=float(pc.get("glow", 0.65 if "glow" in mat else 0.0)),
        )
        out.append(compute_topology(pm, crease_angle_deg=crease_angle_deg))
    if out:
        normalize_parts(out, target_extent=target_extent, ground_z=False)
        assign_auto_explode(out)
    return out


# ==============================================================================
# Parametric 3D CAD Primitives
# ==============================================================================
def merge_raw_meshes(items: List[Tuple[np.ndarray, np.ndarray]]) -> Tuple[np.ndarray, np.ndarray]:
    vs, fs = [], []
    off = 0
    for v, f in items:
        vs.append(v.astype(np.float32))
        fs.append(f.astype(np.int32) + off)
        off += len(v)
    return np.concatenate(vs, axis=0), np.concatenate(fs, axis=0)


def raw_box(cx, cy, cz, sx, sy, sz) -> Tuple[np.ndarray, np.ndarray]:
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    v = np.array([
        [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
        [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
        [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz],
        [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
    ], dtype=np.float32)
    f = np.array([
        [0, 2, 1], [0, 3, 2],  # bottom
        [4, 5, 6], [4, 6, 7],  # top
        [0, 1, 5], [0, 5, 4],  # front (-Y)
        [2, 3, 7], [2, 7, 6],  # back (+Y)
        [1, 2, 6], [1, 6, 5],  # right (+X)
        [3, 0, 4], [3, 4, 7],  # left (-X)
    ], dtype=np.int32)
    return v, f


def raw_frustum(cx, cy, z0, z1, r0, r1, segs=28, cap_bottom=True, cap_top=True, axis="z") -> Tuple[np.ndarray, np.ndarray]:
    ang = np.linspace(0, math.tau, segs, endpoint=False)
    ca, sa = np.cos(ang), np.sin(ang)
    verts = []
    for i in range(segs):
        verts.append([r0 * ca[i], r0 * sa[i], z0])
    for i in range(segs):
        verts.append([r1 * ca[i], r1 * sa[i], z1])
    faces = []
    for i in range(segs):
        ni = (i + 1) % segs
        faces.append([i, ni, segs + ni])
        faces.append([i, segs + ni, segs + i])
    if cap_bottom and r0 > 1e-5:
        bi = len(verts)
        verts.append([0.0, 0.0, z0])
        for i in range(segs):
            faces.append([bi, (i + 1) % segs, i])
    if cap_top and r1 > 1e-5:
        ti = len(verts)
        verts.append([0.0, 0.0, z1])
        for i in range(segs):
            faces.append([ti, segs + i, segs + (i + 1) % segs])
    va = np.array(verts, dtype=np.float32)
    if axis == "x":
        va = np.stack([va[:, 2], va[:, 1], va[:, 0]], axis=1)
        va += np.array([0.0, cy, cx], dtype=np.float32)
    elif axis == "y":
        va = np.stack([va[:, 0], va[:, 2], va[:, 1]], axis=1)
        va += np.array([cx, 0.0, cy], dtype=np.float32)
    else:
        va += np.array([cx, cy, 0.0], dtype=np.float32)
    return va, np.array(faces, dtype=np.int32)


def raw_tube(z0, z1, r_out0, r_in0, r_out1=None, r_in1=None, segs=32, axis="z") -> Tuple[np.ndarray, np.ndarray]:
    if r_out1 is None:
        r_out1 = r_out0
    if r_in1 is None:
        r_in1 = r_in0
    ang = np.linspace(0, math.tau, segs, endpoint=False)
    ca, sa = np.cos(ang), np.sin(ang)
    verts = []
    for r, z in ((r_out0, z0), (r_out1, z1), (r_in0, z0), (r_in1, z1)):
        for i in range(segs):
            verts.append([r * ca[i], r * sa[i], z])
    faces = []
    for i in range(segs):
        ni = (i + 1) % segs
        # outer wall
        faces += [[i, ni, segs + ni], [i, segs + ni, segs + i]]
        # inner wall
        b = 2 * segs
        faces += [[b + i, b + segs + ni, b + ni], [b + i, b + segs + i, b + segs + ni]]
        # bottom annulus
        faces += [[i, b + i, b + ni], [i, b + ni, ni]]
        # top annulus
        faces += [[segs + i, segs + ni, b + segs + ni], [segs + i, b + segs + ni, b + segs + i]]
    va = np.array(verts, dtype=np.float32)
    if axis == "x":
        va = np.stack([va[:, 2], va[:, 1], -va[:, 0]], axis=1)
    elif axis == "y":
        va = np.stack([va[:, 0], va[:, 2], -va[:, 1]], axis=1)
    return va, np.array(faces, dtype=np.int32)


def raw_lathe(profile_rz: List[Tuple[float, float]], segs=28, cx=0.0, cy=0.0, cap_top=True, cap_bottom=True):
    ang = np.linspace(0, math.tau, segs, endpoint=False)
    ca, sa = np.cos(ang), np.sin(ang)
    verts = []
    rings = len(profile_rz)
    for r, z in profile_rz:
        for i in range(segs):
            verts.append([cx + r * ca[i], cy + r * sa[i], z])
    faces = []
    for ri in range(rings - 1):
        b0 = ri * segs
        b1 = (ri + 1) * segs
        for i in range(segs):
            ni = (i + 1) % segs
            faces.append([b0 + i, b0 + ni, b1 + ni])
            faces.append([b0 + i, b1 + ni, b1 + i])
    if cap_bottom and profile_rz[0][0] > 1e-4:
        bi = len(verts)
        verts.append([cx, cy, profile_rz[0][1]])
        for i in range(segs):
            faces.append([bi, (i + 1) % segs, i])
    if cap_top and profile_rz[-1][0] > 1e-4:
        ti = len(verts)
        verts.append([cx, cy, profile_rz[-1][1]])
        b = (rings - 1) * segs
        for i in range(segs):
            faces.append([ti, b + i, b + (i + 1) % segs])
    return np.array(verts, dtype=np.float32), np.array(faces, dtype=np.int32)


def raw_sphere(cx, cy, cz, r, u_segs=12, v_segs=8) -> Tuple[np.ndarray, np.ndarray]:
    prof = []
    for j in range(1, v_segs):
        phi = -math.pi * 0.5 + math.pi * (j / v_segs)
        prof.append((r * math.cos(phi), cz + r * math.sin(phi)))
    v, f = raw_lathe(prof, segs=u_segs, cx=cx, cy=cy, cap_top=False, cap_bottom=False)
    v_list = v.tolist()
    f_list = f.tolist()
    bi = len(v_list)
    v_list.append([cx, cy, cz - r])
    ti = len(v_list)
    v_list.append([cx, cy, cz + r])
    for i in range(u_segs):
        ni = (i + 1) % u_segs
        f_list.append([bi, ni, i])
        top0 = (len(prof) - 1) * u_segs
        f_list.append([ti, top0 + i, top0 + ni])
    return np.array(v_list, dtype=np.float32), np.array(f_list, dtype=np.int32)


def rounded_rect_2d(w: float, h: float, r: float, arc_segs: int = 6) -> np.ndarray:
    r = min(r, w * 0.45, h * 0.45)
    hw, hh = w * 0.5, h * 0.5
    corners = [
        (hw - r, -hh + r, -math.pi * 0.5, 0.0),
        (hw - r, hh - r, 0.0, math.pi * 0.5),
        (-hw + r, hh - r, math.pi * 0.5, math.pi),
        (-hw + r, -hh + r, math.pi, math.pi * 1.5),
    ]
    pts = []
    for cx, cy, a0, a1 in corners:
        for k in range(arc_segs):
            a = a0 + (a1 - a0) * (k / max(1, arc_segs - 1))
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return np.array(pts, dtype=np.float32)


def make_extruded_poly_part(name: str, poly_xy: np.ndarray, z0: float, z1: float, **kwargs) -> PartMesh:
    n = len(poly_xy)
    verts = np.zeros((2 * n, 3), dtype=np.float32)
    verts[:n, :2] = poly_xy
    verts[:n, 2] = z0
    verts[n:, :2] = poly_xy
    verts[n:, 2] = z1
    edges = []
    for i in range(n):
        ni = (i + 1) % n
        edges.append((i, ni))
        edges.append((n + i, n + ni))
    # Only vertical edges where corner turn angle is sharp
    for i in range(n):
        p_prev = poly_xy[(i - 1) % n]
        p_cur = poly_xy[i]
        p_next = poly_xy[(i + 1) % n]
        d0 = p_cur - p_prev
        d1 = p_next - p_cur
        n0, n1 = np.linalg.norm(d0), np.linalg.norm(d1)
        if n0 > 1e-5 and n1 > 1e-5:
            cos_a = float(np.dot(d0, d1) / (n0 * n1))
            if cos_a < 0.88:
                edges.append((i, n + i))
    pm = PartMesh(name=name, verts=verts, faces=np.zeros((0, 3), dtype=np.int32),
                  edges=np.array(edges, dtype=np.int32), **kwargs)
    return pm


# ==============================================================================
# Sample Multi-Part External Wavefront .OBJ Generator (Proof of Real 3D Import!)
# ==============================================================================
def write_sample_turbine_rotor_obj(out_path: str) -> str:
    """Write a rich 4-object CAD Wavefront .obj file (casing, 16 twisted blades, shaft, bearing)."""
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    groups: List[Tuple[str, np.ndarray, np.ndarray]] = []

    # 1. Outer titanium flanged casing (axis=Z, cutaway-ready)
    c_main = raw_tube(-0.72, 0.72, 1.88, 1.66, 1.84, 1.64, segs=36)
    c_fl_top = raw_tube(0.60, 0.78, 2.08, 1.64, 2.08, 1.64, segs=36)
    c_fl_bot = raw_tube(-0.78, -0.60, 2.08, 1.66, 2.08, 1.66, segs=36)
    c_rib = raw_tube(-0.08, 0.08, 1.98, 1.82, 1.98, 1.82, segs=36)
    groups.append(("casing_outer", *merge_raw_meshes([c_main, c_fl_top, c_fl_bot, c_rib])))

    # 2. 16 twisted single-crystal rotor blades + center rotor disk hub
    blade_items = [
        raw_tube(-0.34, 0.34, 0.76, 0.44, 0.72, 0.44, segs=32),
        raw_tube(-0.18, 0.18, 1.56, 1.49, 1.56, 1.49, segs=32),  # outer shroud ring
    ]
    n_blades = 16
    for bi in range(n_blades):
        theta = bi * math.tau / n_blades
        # Build twisted 3-station blade loft from r=0.72 to r=1.52
        radii = [0.70, 1.12, 1.52]
        twists = [0.42, 0.68, 0.92]
        chords = [0.34, 0.30, 0.24]
        thicks = [0.055, 0.042, 0.028]
        bv = []
        for r, tw, ch, th in zip(radii, twists, chords, thicks):
            local_pts = [
                (-ch * 0.5, 0.0),
                (-ch * 0.12, th * 0.65),
                (ch * 0.5, 0.0),
                (-ch * 0.12, -th * 0.45),
            ]
            ctw, stw = math.cos(tw), math.sin(tw)
            cth, sth = math.cos(theta), math.sin(theta)
            for lx, lz in local_pts:
                # twist in tangent-Z plane
                tang = lx * ctw - lz * stw
                zz = lx * stw + lz * ctw
                wx = r * cth - tang * sth
                wy = r * sth + tang * cth
                bv.append([wx, wy, zz])
        bf = []
        for st in range(2):
            b0, b1 = st * 4, (st + 1) * 4
            for k in range(4):
                nk = (k + 1) % 4
                bf.append([b0 + k, b0 + nk, b1 + nk])
                bf.append([b0 + k, b1 + nk, b1 + k])
        # cap tip
        bf += [[8, 9, 10], [8, 10, 11]]
        blade_items.append((np.array(bv, dtype=np.float32), np.array(bf, dtype=np.int32)))
    groups.append(("rotor_blades", *merge_raw_meshes(blade_items)))

    # 3. Stepped hollow drive shaft + spinner nose cone
    shaft_items = [
        raw_tube(-1.18, 1.05, 0.40, 0.22, 0.40, 0.22, segs=24),
        raw_tube(-0.55, 0.55, 0.47, 0.38, 0.47, 0.38, segs=24),
        raw_lathe([(0.42, 0.85), (0.36, 1.12), (0.22, 1.38), (0.04, 1.56)], segs=24, cap_bottom=True, cap_top=True),
    ]
    groups.append(("center_shaft", *merge_raw_meshes(shaft_items)))

    # 4. Ceramic roller bearing assembly (inner + outer raceway + 12 rollers)
    br_items = [
        raw_tube(-1.02, -0.72, 0.96, 0.80, 0.96, 0.80, segs=28),
        raw_tube(-1.02, -0.72, 0.56, 0.42, 0.56, 0.42, segs=28),
    ]
    for ri in range(12):
        a = ri * math.tau / 12
        br_items.append(raw_sphere(0.68 * math.cos(a), 0.68 * math.sin(a), -0.87, 0.115, u_segs=10, v_segs=6))
    groups.append(("bearing_ring", *merge_raw_meshes(br_items)))

    lines = ["# Sample 4-part Turbofan Rotor CAD Mesh (Original Procedural Export)", "# Skill: 线框画细节拆解"]
    v_offset = 1
    for gname, v, f in groups:
        lines.append(f"o {gname}")
        for x, y, z in v:
            lines.append(f"v {x:.5f} {y:.5f} {z:.5f}")
        for a, b, c in f:
            lines.append(f"f {a+v_offset} {b+v_offset} {c+v_offset}")
        v_offset += len(v)
    with open(out_path, "w", encoding="utf-8") as fp:
        fp.write("\n".join(lines) + "\n")
    return out_path


# ==============================================================================
# Rich Multi-Building Macro CAD Facility Generator (M1)
# ==============================================================================
def make_cad_building(name: str, cx: float, cy: float, sx: float, sy: float, sz: float,
                      win_rows: int = 2, win_cols_x: int = 5, win_cols_y: int = 4,
                      vents: int = 3, door: bool = True, eave_z_ratio: float = 0.86,
                      role: str = "env") -> PartMesh:
    v, f = raw_box(cx, cy, sz * 0.5, sx, sy, sz)
    extra = []
    hx, hy = sx * 0.5, sy * 0.5
    # Window rectangles on front (-Y) and right (+X) and left (-X) faces
    for wr in range(win_rows):
        wz0 = sz * (0.18 + wr * 0.28)
        wz1 = wz0 + sz * 0.17
        for wc in range(win_cols_x):
            u0 = -hx + sx * (0.08 + wc * (0.84 / win_cols_x))
            u1 = u0 + sx * (0.56 / win_cols_x)
            for yface in (cy - hy - 0.005, cy + hy + 0.005):
                p0, p1, p2, p3 = [cx + u0, yface, wz0], [cx + u1, yface, wz0], [cx + u1, yface, wz1], [cx + u0, yface, wz1]
                extra += [[p0, p1], [p1, p2], [p2, p3], [p3, p0]]
        for wc in range(win_cols_y):
            v0 = -hy + sy * (0.08 + wc * (0.84 / win_cols_y))
            v1 = v0 + sy * (0.56 / win_cols_y)
            for xface in (cx + hx + 0.005, cx - hx - 0.005):
                p0, p1, p2, p3 = [xface, cy + v0, wz0], [xface, cy + v1, wz0], [xface, cy + v1, wz1], [xface, cy + v0, wz1]
                extra += [[p0, p1], [p1, p2], [p2, p3], [p3, p0]]
    # Rooftop HVAC boxes
    raw_items = [(v, f)]
    for vi in range(vents):
        vx = cx - hx * 0.58 + (sx * 0.58 * (vi / max(1, vents - 1))) if vents > 1 else cx
        raw_items.append(raw_box(vx, cy, sz + 0.08, sx * 0.12, sy * 0.16, 0.14))
    mv, mf = merge_raw_meshes(raw_items)

    # Crisp horizontal accent eave band around all 4 upper walls
    ez0 = sz * eave_z_ratio
    ez1 = sz * min(0.95, eave_z_ratio + 0.065)
    o = 0.012
    accent_quads = [
        np.array([[cx - hx - o, cy - hy - o, ez0], [cx + hx + o, cy - hy - o, ez0], [cx + hx + o, cy - hy - o, ez1], [cx - hx - o, cy - hy - o, ez1]], dtype=np.float32),
        np.array([[cx + hx + o, cy - hy - o, ez0], [cx + hx + o, cy + hy + o, ez0], [cx + hx + o, cy + hy + o, ez1], [cx + hx + o, cy - hy - o, ez1]], dtype=np.float32),
        np.array([[cx + hx + o, cy + hy + o, ez0], [cx - hx - o, cy + hy + o, ez0], [cx - hx - o, cy + hy + o, ez1], [cx + hx + o, cy + hy + o, ez1]], dtype=np.float32),
        np.array([[cx - hx - o, cy + hy + o, ez0], [cx - hx - o, cy - hy - o, ez0], [cx - hx - o, cy - hy - o, ez1], [cx - hx - o, cy + hy + o, ez1]], dtype=np.float32),
    ]
    if door:
        dw = min(0.28, sx * 0.12)
        dh = min(0.42, sz * 0.34)
        accent_quads.append(np.array([
            [cx - dw * 0.5, cy - hy - o, 0.02], [cx + dw * 0.5, cy - hy - o, 0.02],
            [cx + dw * 0.5, cy - hy - o, dh], [cx - dw * 0.5, cy - hy - o, dh],
        ], dtype=np.float32))

    pm = PartMesh(
        name=name, verts=mv, faces=mf,
        extra_lines=np.array(extra, dtype=np.float32) if extra else np.zeros((0, 2, 3), dtype=np.float32),
        accent_quads=accent_quads,
        mat="matte_solid", role=role, line_w=0.9, fill_alpha=1.0, edge_alpha=0.82,
    )
    return compute_topology(pm, crease_angle_deg=25.0)


def make_acoustic_tower(name: str, cx: float, cy: float, r_base: float, r_mid: float, r_top: float, h: float,
                        ring_z: float = 0.0) -> PartMesh:
    prof = []
    for k in range(11):
        u = k / 10.0
        # smooth hyperboloid curve
        r = (1 - u) ** 2 * r_base + 2 * (1 - u) * u * r_mid + u ** 2 * r_top
        prof.append((r, u * h))
    v, f = raw_lathe(prof, segs=30, cx=cx, cy=cy, cap_top=False, cap_bottom=True)
    # base support ribs
    extra = []
    for k in range(16):
        a = k * math.tau / 16
        extra.append([[cx + r_base * math.cos(a), cy + r_base * math.sin(a), 0.0],
                      [cx + r_base * 0.96 * math.cos(a), cy + r_base * 0.96 * math.sin(a), h * 0.14]])
    # top lip ring + optional accent waist ring
    accent = []
    for k in range(30):
        a0 = k * math.tau / 30
        a1 = (k + 1) * math.tau / 30
        accent.append([[cx + r_top * math.cos(a0), cy + r_top * math.sin(a0), h],
                       [cx + r_top * math.cos(a1), cy + r_top * math.sin(a1), h]])
        if ring_z > 0:
            u = ring_z / h
            rr = (1 - u) ** 2 * r_base + 2 * (1 - u) * u * r_mid + u ** 2 * r_top + 0.02
            accent.append([[cx + rr * math.cos(a0), cy + rr * math.sin(a0), ring_z],
                           [cx + rr * math.cos(a1), cy + rr * math.sin(a1), ring_z]])
    pm = PartMesh(
        name=name, verts=v, faces=f,
        extra_lines=np.array(extra, dtype=np.float32),
        accent_lines=np.array(accent, dtype=np.float32),
        mat="matte_solid", role="env", line_w=0.95, fill_alpha=1.0, edge_alpha=0.72, glow=0.35,
    )
    return compute_topology(pm, crease_angle_deg=26.0)


def make_dome_chamber(name: str, cx: float, cy: float, r: float, h_cyl: float, waist_z: float) -> PartMesh:
    prof = [(r, 0.0), (r, h_cyl)]
    for k in range(1, 7):
        phi = math.pi * 0.5 * (k / 6.0)
        prof.append((max(0.03, r * math.cos(phi)), h_cyl + r * 0.72 * math.sin(phi)))
    v, f = raw_lathe(prof, segs=28, cx=cx, cy=cy, cap_top=True, cap_bottom=True)
    accent = []
    for k in range(28):
        a0, a1 = k * math.tau / 28, (k + 1) * math.tau / 28
        rr = r + 0.02
        accent.append([[cx + rr * math.cos(a0), cy + rr * math.sin(a0), waist_z],
                       [cx + rr * math.cos(a1), cy + rr * math.sin(a1), waist_z]])
    pm = PartMesh(
        name=name, verts=v, faces=f,
        accent_lines=np.array(accent, dtype=np.float32),
        mat="matte_solid", role="env", line_w=1.0, fill_alpha=1.0, edge_alpha=0.72, glow=0.45,
    )
    return compute_topology(pm, crease_angle_deg=28.0)


def make_transformer_unit(name: str, cx: float, cy: float) -> PartMesh:
    items = [raw_box(cx, cy, 0.28, 0.85, 0.56, 0.52)]
    for fi in range(7):
        fx = cx - 0.34 + fi * (0.68 / 6.0)
        items.append(raw_box(fx, cy - 0.30, 0.27, 0.04, 0.06, 0.42))
    for bi in range(3):
        bx = cx - 0.24 + bi * 0.24
        items.append(raw_frustum(bx, cy, 0.54, 0.86, 0.055, 0.035, segs=8))
    v, f = merge_raw_meshes(items)
    return compute_topology(PartMesh(name=name, verts=v, faces=f, mat="matte_solid", role="env",
                                     line_w=0.8, fill_alpha=1.0, edge_alpha=0.75), 25.0)


def make_gantry_and_fence(base_w: float, base_d: float) -> PartMesh:
    lines = []
    # Base plinth perimeter double edge
    hx, hy = base_w * 0.5, base_d * 0.5
    for z in (0.0, 0.14):
        c = [[-hx, -hy, z], [hx, -hy, z], [hx, hy, z], [-hx, hy, z]]
        for i in range(4):
            lines.append([c[i], c[(i + 1) % 4]])
    # Perimeter fence posts
    for k in range(13):
        u = -hx + 0.25 + (base_w - 0.5) * (k / 12.0)
        lines.append([[u, -hy + 0.12, 0.14], [u, -hy + 0.12, 0.48]])
        lines.append([[u, hy - 0.12, 0.14], [u, hy - 0.12, 0.48]])
    lines.append([[-hx + 0.25, -hy + 0.12, 0.44], [hx - 0.25, -hy + 0.12, 0.44]])
    for k in range(11):
        vv = -hy + 0.25 + (base_d - 0.5) * (k / 10.0)
        lines.append([[hx - 0.12, vv, 0.14], [hx - 0.12, vv, 0.48]])
        lines.append([[-hx + 0.12, vv, 0.14], [-hx + 0.12, vv, 0.48]])
    lines.append([[hx - 0.12, -hy + 0.25, 0.44], [hx - 0.12, hy - 0.25, 0.44]])
    # Overhead steel power gantry frame near front-left of hero building
    gx_list = [-1.85, -0.55, 0.75]
    gy0, gy1 = -2.10, -1.15
    for gx in gx_list:
        for gy in (gy0, gy1):
            lines.append([[gx, gy, 0.14], [gx, gy, 1.38]])
        lines.append([[gx, gy0, 1.32], [gx, gy1, 1.32]])
        lines.append([[gx, gy0, 1.05], [gx, gy1, 1.32]])
    lines.append([[gx_list[0], gy0, 1.36], [gx_list[-1], gy0, 1.36]])
    lines.append([[gx_list[0], gy1, 1.36], [gx_list[-1], gy1, 1.36]])
    # 4 overhead horizontal conduit pipes feeding into hero building
    for pi in range(4):
        py = -0.55 + pi * 0.16
        lines.append([[-2.05, py, 0.92], [-0.25, py, 0.92]])
        lines.append([[-2.05, py, 0.85], [-0.25, py, 0.85]])
    v, f = raw_box(0.0, 0.0, 0.07, base_w, base_d, 0.14)
    pm = PartMesh(
        name="site_plinth_and_gantry", verts=v, faces=f,
        extra_lines=np.array(lines, dtype=np.float32),
        mat="matte_solid", role="env", line_w=0.85, fill_alpha=1.0, edge_alpha=0.72,
    )
    return compute_topology(pm, 25.0)


def build_facility_scene(theme: str = "hangar") -> dict:
    """Return environment PartMeshes + hero cutaway building bbox for M1 macro_cutaway."""
    env_parts: List[PartMesh] = [make_gantry_and_fence(10.6, 8.6)]
    hero_center = (1.35, -0.45)
    hero_size = (3.45, 2.75, 1.72)

    if theme == "hangar":
        # Aviation turbofan test bench campus: 2 acoustic exhaust towers + spherical pressure chamber + aux buildings
        env_parts.append(make_acoustic_tower("exhaust_tower_r", 1.85, 2.35, 1.18, 0.72, 0.82, 3.65, ring_z=0.55))
        env_parts.append(make_acoustic_tower("exhaust_tower_l", -1.45, 2.55, 1.05, 0.64, 0.74, 3.30, ring_z=0.48))
        env_parts.append(make_dome_chamber("pressure_sphere", -0.65, 1.35, 1.08, 0.95, 0.42))
        env_parts.append(make_cad_building("control_bldg", -2.95, 1.15, 1.85, 1.35, 1.12, 2, 4, 3, 2))
        env_parts.append(make_cad_building("fuel_bldg", -3.35, -0.55, 1.55, 1.25, 0.98, 1, 3, 3, 2))
        env_parts.append(make_cad_building("daq_bldg", -1.55, -0.35, 1.48, 1.18, 1.05, 2, 3, 3, 2))
        env_parts.append(make_cad_building("telemetry_hall", -2.65, -2.05, 2.45, 1.15, 0.92, 1, 6, 3, 3))
        env_parts.append(make_transformer_unit("power_xfmr_1", -1.25, -2.65))
        env_parts.append(make_transformer_unit("power_xfmr_2", 0.25, -2.65))
        dome_ring_center = (-0.65, 1.35, 0.36, 1.16)
    elif theme == "datacenter":
        # Cloud hyperscale data center campus
        env_parts.append(make_acoustic_tower("chiller_r", 1.95, 2.35, 1.05, 0.92, 0.96, 2.65, ring_z=0.65))
        env_parts.append(make_acoustic_tower("chiller_l", -1.55, 2.45, 0.98, 0.86, 0.90, 2.45, ring_z=0.60))
        env_parts.append(make_dome_chamber("core_router_hub", -0.65, 1.35, 1.02, 1.10, 0.44))
        env_parts.append(make_cad_building("pod_a", -2.95, 1.15, 2.05, 1.40, 1.25, 2, 5, 3, 3))
        env_parts.append(make_cad_building("pod_b", -3.35, -0.60, 1.65, 1.30, 1.10, 2, 4, 3, 2))
        env_parts.append(make_cad_building("ups_room", -1.55, -0.35, 1.50, 1.20, 1.08, 2, 4, 3, 2))
        env_parts.append(make_cad_building("noc_hall", -2.65, -2.05, 2.50, 1.15, 0.96, 2, 6, 3, 3))
        env_parts.append(make_transformer_unit("sub_xfmr_1", -1.25, -2.65))
        env_parts.append(make_transformer_unit("sub_xfmr_2", 0.25, -2.65))
        dome_ring_center = (-0.65, 1.35, 0.38, 1.10)
    else:
        # Generic clean engineering campus / bio_lab / power_campus
        env_parts.append(make_acoustic_tower("tower_r", 1.85, 2.35, 1.15, 0.78, 0.86, 3.25, ring_z=0.52))
        env_parts.append(make_dome_chamber("reactor_hub", -0.65, 1.35, 1.08, 0.96, 0.42))
        env_parts.append(make_cad_building("aux_1", -2.95, 1.15, 1.85, 1.35, 1.12, 2, 4, 3, 2))
        env_parts.append(make_cad_building("aux_2", -3.35, -0.55, 1.55, 1.25, 0.98, 1, 3, 3, 2))
        env_parts.append(make_cad_building("aux_3", -1.55, -0.35, 1.48, 1.18, 1.05, 2, 3, 3, 2))
        env_parts.append(make_cad_building("aux_4", -2.65, -2.05, 2.45, 1.15, 0.92, 1, 6, 3, 3))
        env_parts.append(make_transformer_unit("xfmr_1", -1.25, -2.65))
        env_parts.append(make_transformer_unit("xfmr_2", 0.25, -2.65))
        dome_ring_center = (-0.65, 1.35, 0.36, 1.16)

    hero_shell = make_cad_building(
        "hero_shell", hero_center[0], hero_center[1],
        hero_size[0], hero_size[1], hero_size[2],
        win_rows=3, win_cols_x=8, win_cols_y=6, vents=4, door=True, role="shell",
    )
    return {
        "env_parts": env_parts,
        "hero_shell": hero_shell,
        "hero_center": hero_center,
        "hero_size": hero_size,
        "dome_ring": dome_ring_center,
    }


def build_coronary_vessel_parts() -> Dict[str, PartMesh]:
    """Multi-layer 3D coronary artery + diamond-lattice metallic stent + eccentric plaque (bio-medical M3)."""
    # Outer adventitia, middle media, inner intima along X axis (-2.4 to +2.4)
    outer_v, outer_f = raw_tube(-2.45, 2.45, 1.18, 1.09, 1.14, 1.05, segs=32, axis="x")
    outer = compute_topology(PartMesh("vessel_adventitia", outer_v, outer_f, mat="wire_mid", role="shell", line_w=1.0, fill_alpha=0.14), 24.0)

    mid_v, mid_f = raw_tube(-2.35, 2.35, 0.98, 0.90, 0.95, 0.87, segs=28, axis="x")
    mid = compute_topology(PartMesh("vessel_media", mid_v, mid_f, mat="wire_dim", role="shell", line_w=0.85, fill_alpha=0.10), 24.0)

    # Diamond-lattice coronary stent (center -1.45 to +1.45)
    stent_lines = []
    n_rings = 9
    n_circ = 12
    r_stent = 0.72
    xs = np.linspace(-1.42, 1.42, n_rings)
    for ri in range(n_rings - 1):
        phase0 = 0.0 if ri % 2 == 0 else (math.pi / n_circ)
        phase1 = math.pi / n_circ if ri % 2 == 0 else 0.0
        for ci in range(n_circ):
            a0 = ci * math.tau / n_circ + phase0
            a1 = ci * math.tau / n_circ + phase1
            a2 = ((ci - 1) % n_circ) * math.tau / n_circ + phase1
            p0 = [xs[ri], r_stent * math.cos(a0), r_stent * math.sin(a0)]
            p1 = [xs[ri + 1], r_stent * math.cos(a1), r_stent * math.sin(a1)]
            p2 = [xs[ri + 1], r_stent * math.cos(a2), r_stent * math.sin(a2)]
            stent_lines.append([p0, p1])
            stent_lines.append([p0, p2])
        # occasional axial connector bridges
        if ri % 2 == 0:
            for ci in range(0, n_circ, 3):
                a0 = ci * math.tau / n_circ + phase0
                stent_lines.append([[xs[ri], r_stent * math.cos(a0), r_stent * math.sin(a0)],
                                    [xs[ri + 1], r_stent * math.cos(a0), r_stent * math.sin(a0)]])
    stent = PartMesh(
        "coronary_stent",
        verts=np.zeros((0, 3), dtype=np.float32),
        faces=np.zeros((0, 3), dtype=np.int32),
        extra_lines=np.array(stent_lines, dtype=np.float32),
        mat="glow_primary", role="core", line_w=1.45, glow=0.78,
    )

    # Eccentric lipid plaque cushion sitting on lower-back wall
    plaque_v, plaque_f = raw_sphere(0.15, 0.42, -0.45, 0.56, u_segs=16, v_segs=10)
    plaque_v[:, 0] *= 1.85
    plaque_v[:, 1] *= 0.65
    plaque_v[:, 2] *= 0.62
    plaque = compute_topology(PartMesh("lipid_plaque", plaque_v, plaque_f, mat="glow_stress", role="inner",
                                       line_w=0.95, fill_alpha=0.30, edge_alpha=0.72, glow=0.38), 42.0)
    return {"outer": outer, "mid": mid, "stent": stent, "plaque": plaque}
