#!/usr/bin/env python3
"""
Generates spec-compliant Khronos glTF 2.0 binary (.glb) 3D models for:
  1. public/models/doraemon.glb     - Articulated 3D Explorer Doraemon + 4D Gadgets
  2. public/models/forest_scene.glb - Imported 3D Stylized Forest Scene + Nature Kit Prefabs
  3. public/models/enemies.glb      - Articulated 3D Forest Creatures & Rogue Bots

Compatible with Blender 3.x/4.x, Three.js GLTFLoader, Godot, and Windows 3D Viewer.
"""

import json
import math
import os
import random
import struct
from pathlib import Path


# ---------------------------------------------------------------------------
# Vector & Matrix Math Helpers
# ---------------------------------------------------------------------------

def v_sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])

def v_add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])

def v_cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )

def v_dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

def v_norm(a):
    length = math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
    if length < 1e-9:
        return (0.0, 1.0, 0.0)
    return (a[0] / length, a[1] / length, a[2] / length)

def rot_xyz(v, rx=0.0, ry=0.0, rz=0.0):
    x, y, z = v
    if rx != 0.0:
        c, s = math.cos(rx), math.sin(rx)
        y, z = y * c - z * s, y * s + z * c
    if ry != 0.0:
        c, s = math.cos(ry), math.sin(ry)
        x, z = x * c + z * s, -x * s + z * c
    if rz != 0.0:
        c, s = math.cos(rz), math.sin(rz)
        x, y = x * c - y * s, x * s + y * c
    return (x, y, z)


# ---------------------------------------------------------------------------
# Procedural 3D Primitive Mesh Builders (Guaranteed Outward CCW Winding)
# ---------------------------------------------------------------------------

class SubMeshData:
    def __init__(self, material_idx: int):
        self.material_idx = material_idx
        self.positions = []  # list of (x, y, z)
        self.normals = []    # list of (nx, ny, nz)
        self.indices = []    # flat list of int (triplets)

    def append_raw(self, positions, normals, triangles, scale=(1.0, 1.0, 1.0), rot=(0.0, 0.0, 0.0), offset=(0.0, 0.0, 0.0), flat_shade=False):
        sx, sy, sz = scale
        rx, ry, rz = rot
        ox, oy, oz = offset

        t_pos = []
        t_nrm = []
        for p, n in zip(positions, normals):
            sp = (p[0] * sx, p[1] * sy, p[2] * sz)
            rp = rot_xyz(sp, rx, ry, rz)
            fp = (rp[0] + ox, rp[1] + oy, rp[2] + oz)
            t_pos.append(fp)

            # Inverse-transpose scale for normals
            in_x = n[0] / (sx if abs(sx) > 1e-6 else 1.0)
            in_y = n[1] / (sy if abs(sy) > 1e-6 else 1.0)
            in_z = n[2] / (sz if abs(sz) > 1e-6 else 1.0)
            rn = v_norm(rot_xyz((in_x, in_y, in_z), rx, ry, rz))
            t_nrm.append(rn)

        if flat_shade:
            for i0, i1, i2 in triangles:
                p0, p1, p2 = t_pos[i0], t_pos[i1], t_pos[i2]
                avg_n = (
                    t_nrm[i0][0] + t_nrm[i1][0] + t_nrm[i2][0],
                    t_nrm[i0][1] + t_nrm[i1][1] + t_nrm[i2][1],
                    t_nrm[i0][2] + t_nrm[i1][2] + t_nrm[i2][2],
                )
                fn = v_cross(v_sub(p1, p0), v_sub(p2, p0))
                if v_dot(fn, avg_n) < 0.0:
                    p1, p2 = p2, p1
                    fn = (-fn[0], -fn[1], -fn[2])
                fn = v_norm(fn)
                base = len(self.positions)
                self.positions.extend([p0, p1, p2])
                self.normals.extend([fn, fn, fn])
                self.indices.extend([base, base + 1, base + 2])
        else:
            base = len(self.positions)
            self.positions.extend(t_pos)
            self.normals.extend(t_nrm)
            for i0, i1, i2 in triangles:
                p0, p1, p2 = t_pos[i0], t_pos[i1], t_pos[i2]
                avg_n = (
                    t_nrm[i0][0] + t_nrm[i1][0] + t_nrm[i2][0],
                    t_nrm[i0][1] + t_nrm[i1][1] + t_nrm[i2][1],
                    t_nrm[i0][2] + t_nrm[i1][2] + t_nrm[i2][2],
                )
                fn = v_cross(v_sub(p1, p0), v_sub(p2, p0))
                if v_dot(fn, avg_n) < 0.0:
                    self.indices.extend([base + i0, base + i2, base + i1])
                else:
                    self.indices.extend([base + i0, base + i1, base + i2])


def prim_uv_sphere(radius=1.0, segs=24, rings=16, phi_start=0.0, phi_end=math.pi, theta_start=0.0, theta_end=2.0 * math.pi, jitter=0.0, seed=42):
    rng = random.Random(seed)
    positions = []
    normals = []
    triangles = []

    # Perturb poles/grid deterministically if jitter > 0 (e.g., boulders / foliage puffs)
    noise_map = {}
    for r in range(rings + 1):
        phi = phi_start + (phi_end - phi_start) * (r / rings)
        sin_p = math.sin(phi)
        cos_p = math.cos(phi)
        for s in range(segs + 1):
            s_key = s % segs if abs((theta_end - theta_start) - 2.0 * math.pi) < 1e-4 else s
            if r == 0 and phi_start == 0.0:
                s_key = 0
            elif r == rings and abs(phi_end - math.pi) < 1e-4:
                s_key = 0
            key = (r, s_key)
            if key not in noise_map:
                noise_map[key] = 1.0 + (rng.uniform(-jitter, jitter) if jitter > 0.0 else 0.0)
            rad = radius * noise_map[key]

            theta = theta_start + (theta_end - theta_start) * (s / segs)
            nx = sin_p * math.sin(theta)
            ny = cos_p
            nz = sin_p * math.cos(theta)
            positions.append((nx * rad, ny * rad, nz * rad))
            normals.append(v_norm((nx, ny, nz)))

    stride = segs + 1
    for r in range(rings):
        for s in range(segs):
            v00 = r * stride + s
            v01 = v00 + 1
            v10 = (r + 1) * stride + s
            v11 = v10 + 1
            if r > 0 or phi_start > 0.0:
                triangles.append((v00, v10, v01))
            if r < rings - 1 or phi_end < math.pi:
                triangles.append((v01, v10, v11))

    return positions, normals, triangles


def prim_cylinder(r_top=0.5, r_bot=0.5, height=1.0, segs=20, cap_top=True, cap_bot=True, flute=0.0):
    positions = []
    normals = []
    triangles = []
    half_h = height * 0.5
    slope_y = (r_bot - r_top) / max(height, 1e-5)

    # Side ring vertices
    for s in range(segs + 1):
        theta = 2.0 * math.pi * (s / segs)
        wave = 1.0 + flute * math.cos(theta * 6.0) if flute > 0.0 else 1.0
        st, ct = math.sin(theta), math.cos(theta)
        n = v_norm((st, slope_y, ct))
        positions.append((st * r_top * wave, half_h, ct * r_top * wave))
        normals.append(n)
        positions.append((st * r_bot * wave, -half_h, ct * r_bot * wave))
        normals.append(n)

    for s in range(segs):
        t0 = s * 2
        b0 = t0 + 1
        t1 = t0 + 2
        b1 = t0 + 3
        if r_top > 1e-6:
            triangles.append((t0, b0, t1))
        if r_bot > 1e-6:
            triangles.append((t1, b0, b1))

    if cap_top and r_top > 1e-6:
        c_idx = len(positions)
        positions.append((0.0, half_h, 0.0))
        normals.append((0.0, 1.0, 0.0))
        ring_start = len(positions)
        for s in range(segs + 1):
            theta = 2.0 * math.pi * (s / segs)
            wave = 1.0 + flute * math.cos(theta * 6.0) if flute > 0.0 else 1.0
            positions.append((math.sin(theta) * r_top * wave, half_h, math.cos(theta) * r_top * wave))
            normals.append((0.0, 1.0, 0.0))
        for s in range(segs):
            triangles.append((c_idx, ring_start + s, ring_start + s + 1))

    if cap_bot and r_bot > 1e-6:
        c_idx = len(positions)
        positions.append((0.0, -half_h, 0.0))
        normals.append((0.0, -1.0, 0.0))
        ring_start = len(positions)
        for s in range(segs + 1):
            theta = 2.0 * math.pi * (s / segs)
            wave = 1.0 + flute * math.cos(theta * 6.0) if flute > 0.0 else 1.0
            positions.append((math.sin(theta) * r_bot * wave, -half_h, math.cos(theta) * r_bot * wave))
            normals.append((0.0, -1.0, 0.0))
        for s in range(segs):
            triangles.append((c_idx, ring_start + s + 1, ring_start + s))

    return positions, normals, triangles


def prim_box(sx=1.0, sy=1.0, sz=1.0):
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    faces = [
        # normal, 4 corners
        ((0, 0, 1), [(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]),
        ((0, 0, -1), [(hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz)]),
        ((0, 1, 0), [(-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz)]),
        ((0, -1, 0), [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz)]),
        ((1, 0, 0), [(hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz)]),
        ((-1, 0, 0), [(-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz)]),
    ]
    positions, normals, triangles = [], [], []
    for n, corners in faces:
        base = len(positions)
        for c in corners:
            positions.append(c)
            normals.append(n)
        triangles.append((base, base + 1, base + 2))
        triangles.append((base, base + 2, base + 3))
    return positions, normals, triangles


def prim_torus(major_r=0.4, minor_r=0.08, major_segs=28, minor_segs=14, arc=2.0 * math.pi):
    positions, normals, triangles = [], [], []
    for i in range(major_segs + 1):
        u = arc * (i / major_segs)
        cu, su = math.cos(u), math.sin(u)
        for j in range(minor_segs + 1):
            v = 2.0 * math.pi * (j / minor_segs)
            cv, sv = math.cos(v), math.sin(v)
            # Lies in XZ plane by default (ring around Y axis)
            r = major_r + minor_r * cv
            px = r * su
            py = minor_r * sv
            pz = r * cu
            nx = cv * su
            ny = sv
            nz = cv * cu
            positions.append((px, py, pz))
            normals.append(v_norm((nx, ny, nz)))

    stride = minor_segs + 1
    for i in range(major_segs):
        for j in range(minor_segs):
            v00 = i * stride + j
            v01 = v00 + 1
            v10 = (i + 1) * stride + j
            v11 = v10 + 1
            triangles.append((v00, v10, v01))
            triangles.append((v01, v10, v11))
    return positions, normals, triangles


# ---------------------------------------------------------------------------
# glTF 2.0 Binary (.glb) Builder
# ---------------------------------------------------------------------------

class GLBBuilder:
    def __init__(self):
        self.materials = []
        self.mat_lookup = {}
        self.meshes = []
        self.nodes = []
        self.root_nodes = []

    def add_material(self, name, rgba, roughness=0.55, metallic=0.05, emissive=None, double_sided=False):
        key = (name, tuple(rgba), roughness, metallic, tuple(emissive) if emissive else None, double_sided)
        if key in self.mat_lookup:
            return self.mat_lookup[key]
        mat = {
            "name": name,
            "pbrMetallicRoughness": {
                "baseColorFactor": list(rgba),
                "roughnessFactor": roughness,
                "metallicFactor": metallic,
            },
        }
        if rgba[3] < 0.999:
            mat["alphaMode"] = "BLEND"
        if emissive:
            mat["emissiveFactor"] = list(emissive)
        if double_sided:
            mat["doubleSided"] = True
        idx = len(self.materials)
        self.materials.append(mat)
        self.mat_lookup[key] = idx
        return idx

    def create_mesh(self, name, submeshes):
        """submeshes: list of SubMeshData"""
        valid = [sm for sm in submeshes if len(sm.indices) > 0]
        if not valid:
            return None
        idx = len(self.meshes)
        self.meshes.append((name, valid))
        return idx

    def add_node(self, name, mesh_idx=None, translation=None, rotation_quat=None, scale=None, children=None, is_root=False, extras=None):
        node = {"name": name}
        if mesh_idx is not None:
            node["mesh"] = mesh_idx
        if translation is not None and any(abs(v) > 1e-6 for v in translation):
            node["translation"] = [round(float(v), 5) for v in translation]
        if rotation_quat is not None:
            node["rotation"] = [round(float(v), 5) for v in rotation_quat]
        if scale is not None and any(abs(v - 1.0) > 1e-6 for v in scale):
            node["scale"] = [round(float(v), 5) for v in scale]
        if children:
            node["children"] = list(children)
        if extras:
            node["extras"] = extras
        idx = len(self.nodes)
        self.nodes.append(node)
        if is_root:
            self.root_nodes.append(idx)
        return idx

    def export_glb(self, out_path: Path):
        bin_chunks = bytearray()
        buffer_views = []
        accessors = []
        gltf_meshes = []

        def align4(buf: bytearray):
            rem = len(buf) % 4
            if rem:
                buf.extend(b"\x00" * (4 - rem))

        for mesh_name, submeshes in self.meshes:
            primitives = []
            for sm in submeshes:
                # 1. Positions
                align4(bin_chunks)
                pos_offset = len(bin_chunks)
                xs = [p[0] for p in sm.positions]
                ys = [p[1] for p in sm.positions]
                zs = [p[2] for p in sm.positions]
                p_min = [min(xs), min(ys), min(zs)]
                p_max = [max(xs), max(ys), max(zs)]
                for p in sm.positions:
                    bin_chunks.extend(struct.pack("<3f", p[0], p[1], p[2]))
                pos_len = len(bin_chunks) - pos_offset
                pos_bv = len(buffer_views)
                buffer_views.append({
                    "buffer": 0,
                    "byteOffset": pos_offset,
                    "byteLength": pos_len,
                    "target": 34962,  # ARRAY_BUFFER
                })
                pos_acc = len(accessors)
                accessors.append({
                    "bufferView": pos_bv,
                    "componentType": 5126,  # FLOAT
                    "count": len(sm.positions),
                    "type": "VEC3",
                    "min": p_min,
                    "max": p_max,
                })

                # 2. Normals
                align4(bin_chunks)
                nrm_offset = len(bin_chunks)
                for n in sm.normals:
                    bin_chunks.extend(struct.pack("<3f", n[0], n[1], n[2]))
                nrm_len = len(bin_chunks) - nrm_offset
                nrm_bv = len(buffer_views)
                buffer_views.append({
                    "buffer": 0,
                    "byteOffset": nrm_offset,
                    "byteLength": nrm_len,
                    "target": 34962,
                })
                nrm_acc = len(accessors)
                accessors.append({
                    "bufferView": nrm_bv,
                    "componentType": 5126,
                    "count": len(sm.normals),
                    "type": "VEC3",
                })

                # 3. Indices
                align4(bin_chunks)
                idx_offset = len(bin_chunks)
                for index_val in sm.indices:
                    bin_chunks.extend(struct.pack("<I", index_val))
                idx_len = len(bin_chunks) - idx_offset
                idx_bv = len(buffer_views)
                buffer_views.append({
                    "buffer": 0,
                    "byteOffset": idx_offset,
                    "byteLength": idx_len,
                    "target": 34963,  # ELEMENT_ARRAY_BUFFER
                })
                idx_acc = len(accessors)
                accessors.append({
                    "bufferView": idx_bv,
                    "componentType": 5125,  # UNSIGNED_INT
                    "count": len(sm.indices),
                    "type": "SCALAR",
                })

                primitives.append({
                    "attributes": {
                        "POSITION": pos_acc,
                        "NORMAL": nrm_acc,
                    },
                    "indices": idx_acc,
                    "material": sm.material_idx,
                })

            gltf_meshes.append({
                "name": mesh_name,
                "primitives": primitives,
            })

        align4(bin_chunks)
        gltf_dict = {
            "asset": {
                "version": "2.0",
                "generator": "DoraemonForest3D Python glTF 2.0 Pipeline",
            },
            "scene": 0,
            "scenes": [
                {
                    "name": "Scene",
                    "nodes": self.root_nodes,
                }
            ],
            "nodes": self.nodes,
            "meshes": gltf_meshes,
            "materials": self.materials,
            "accessors": accessors,
            "bufferViews": buffer_views,
            "buffers": [
                {
                    "byteLength": len(bin_chunks),
                }
            ],
        }

        json_bytes = bytearray(json.dumps(gltf_dict, separators=(",", ":")).encode("utf-8"))
        while len(json_bytes) % 4 != 0:
            json_bytes.append(0x20)  # space padding per glTF 2.0 spec

        total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_chunks)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with open(out_path, "wb") as f:
            # GLB Header: magic ('glTF'), version (2), totalLength
            f.write(struct.pack("<III", 0x46546C67, 2, total_length))
            # Chunk 0: JSON
            f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
            f.write(json_bytes)
            # Chunk 1: BIN
            f.write(struct.pack("<II", len(bin_chunks), 0x004E4942))
            f.write(bin_chunks)

        print(f"[OK] Exported {out_path.name} ({total_length / 1024:.1f} KB, {len(self.nodes)} nodes, {len(self.meshes)} meshes)")


# ---------------------------------------------------------------------------
# 1. Build Articulated Explorer Doraemon + 4D Gadgets (doraemon.glb)
# ---------------------------------------------------------------------------

def build_doraemon_glb(out_path: Path):
    b = GLBBuilder()

    m_blue = b.add_material("DoraemonBlue", (0.0, 0.59, 0.93, 1.0), roughness=0.35, metallic=0.05)
    m_white = b.add_material("PureWhite", (0.98, 0.99, 1.0, 1.0), roughness=0.40, metallic=0.02)
    m_pocket = b.add_material("PocketCream", (0.94, 0.96, 0.98, 1.0), roughness=0.48, metallic=0.02)
    m_red = b.add_material("CherryRed", (0.91, 0.12, 0.17, 1.0), roughness=0.22, metallic=0.08)
    m_cape = b.add_material("ExplorerCrimson", (0.84, 0.13, 0.22, 1.0), roughness=0.55, metallic=0.05, double_sided=True)
    m_gold = b.add_material("SuzuGold", (1.0, 0.82, 0.14, 1.0), roughness=0.22, metallic=0.78)
    m_bamboo = b.add_material("BambooGold", (0.98, 0.76, 0.18, 1.0), roughness=0.30, metallic=0.45)
    m_dark = b.add_material("InkBlack", (0.07, 0.08, 0.11, 1.0), roughness=0.25, metallic=0.10)
    m_brass = b.add_material("GoggleBrass", (0.82, 0.62, 0.22, 1.0), roughness=0.28, metallic=0.80)
    m_leather = b.add_material("StrapLeather", (0.34, 0.20, 0.11, 1.0), roughness=0.65, metallic=0.05)
    m_lens = b.add_material("AviatorCyan", (0.20, 0.90, 1.0, 0.88), roughness=0.10, metallic=0.25, emissive=(0.04, 0.22, 0.28))
    m_silver = b.add_material("GadgetSilver", (0.82, 0.87, 0.93, 1.0), roughness=0.22, metallic=0.82)
    m_glow_amber = b.add_material("SmallLightGlow", (1.0, 0.88, 0.30, 1.0), roughness=0.15, metallic=0.10, emissive=(0.95, 0.65, 0.10))

    # --- Torso Mesh (centered around HipRoot [0, 0.78, 0]) ---
    sm_t_blue = SubMeshData(m_blue)
    sm_t_white = SubMeshData(m_white)
    sm_t_pocket = SubMeshData(m_pocket)
    sm_t_red = SubMeshData(m_red)
    sm_t_gold = SubMeshData(m_gold)
    sm_t_dark = SubMeshData(m_dark)

    sph = prim_uv_sphere(1.0, 28, 20)
    # Chubby blue torso
    sm_t_blue.append_raw(*sph, scale=(0.45, 0.44, 0.41), offset=(0.0, 0.02, 0.0))
    # White belly patch protruding slightly forward (+Z)
    sm_t_white.append_raw(*sph, scale=(0.34, 0.33, 0.16), offset=(0.0, 0.0, 0.31))
    # 4D Pocket (lower half hemisphere on belly)
    pocket_half = prim_uv_sphere(1.0, 24, 12, phi_start=math.pi * 0.5, phi_end=math.pi)
    sm_t_pocket.append_raw(*pocket_half, scale=(0.24, 0.21, 0.09), offset=(0.0, 0.02, 0.42))
    # Top lip rim of 4D pocket
    cyl_lip = prim_cylinder(0.012, 0.012, 0.47, 12)
    sm_t_dark.append_raw(*cyl_lip, rot=(0.0, 0.0, math.pi * 0.5), offset=(0.0, 0.02, 0.46))

    # Iconic Red Collar
    collar = prim_torus(0.36, 0.052, 28, 12)
    sm_t_red.append_raw(*collar, scale=(1.02, 0.95, 0.96), offset=(0.0, 0.37, 0.02))

    # Golden Suzu Bell at front of collar
    sm_t_gold.append_raw(*sph, scale=(0.088, 0.088, 0.088), offset=(0.0, 0.31, 0.41))
    bell_ridge = prim_torus(0.086, 0.013, 20, 8)
    sm_t_gold.append_raw(*bell_ridge, offset=(0.0, 0.31, 0.41))
    sm_t_dark.append_raw(*sph, scale=(0.024, 0.024, 0.020), offset=(0.0, 0.285, 0.49))
    sm_t_dark.append_raw(*prim_box(0.014, 0.045, 0.02), offset=(0.0, 0.26, 0.485))

    # Cute Red Tail on short black stem at back (-Z)
    sm_t_dark.append_raw(*prim_cylinder(0.016, 0.016, 0.09, 10), rot=(math.pi * 0.42, 0.0, 0.0), offset=(0.0, -0.14, -0.42))
    sm_t_red.append_raw(*sph, scale=(0.068, 0.068, 0.068), offset=(0.0, -0.11, -0.48))

    torso_mesh = b.create_mesh("Doraemon_TorsoMesh", [sm_t_blue, sm_t_white, sm_t_pocket, sm_t_red, sm_t_gold, sm_t_dark])

    # --- Explorer Cape Mesh (separate node so it billows when running/flying!) ---
    sm_cape = SubMeshData(m_cape)
    sm_cape_gold = SubMeshData(m_gold)
    # Curved adventurer scarf/cape draped behind shoulders
    cape_shell = prim_cylinder(0.28, 0.50, 0.62, 18, cap_top=False, cap_bot=False)
    # Use back arc via scaled flattened shell + shoulder scarf ring
    cape_arc = prim_uv_sphere(1.0, 20, 12, phi_start=0.25, phi_end=1.45, theta_start=math.pi * 0.68, theta_end=math.pi * 1.32)
    sm_cape.append_raw(*cape_arc, scale=(0.54, 0.66, 0.38), offset=(0.0, -0.20, -0.12))
    # Golden explorer clasp on front-right collar
    sm_cape_gold.append_raw(*prim_cylinder(0.045, 0.045, 0.02, 14), rot=(math.pi * 0.5, 0.0, 0.0), offset=(-0.18, 0.02, 0.38))
    cape_mesh = b.create_mesh("Doraemon_CapeMesh", [sm_cape, sm_cape_gold])

    # --- Head Mesh (centered at Head node [0, 0.82, 0] relative to HipRoot) ---
    sm_h_blue = SubMeshData(m_blue)
    sm_h_white = SubMeshData(m_white)
    sm_h_red = SubMeshData(m_red)
    sm_h_dark = SubMeshData(m_dark)
    sm_h_brass = SubMeshData(m_brass)
    sm_h_leather = SubMeshData(m_leather)
    sm_h_lens = SubMeshData(m_lens)

    # Iconic oversized round blue head
    sm_h_blue.append_raw(*prim_uv_sphere(1.0, 32, 24), scale=(0.58, 0.55, 0.55))
    # White face mask oval on front (+Z)
    sm_h_white.append_raw(*sph, scale=(0.48, 0.42, 0.28), offset=(0.0, -0.06, 0.31))

    # Big expressive oval white eyes touching at the midline
    for side in (-1.0, 1.0):
        ex = side * 0.125
        sm_h_white.append_raw(*sph, scale=(0.122, 0.155, 0.075), rot=(-0.12, side * 0.12, 0.0), offset=(ex, 0.17, 0.495))
        sm_h_dark.append_raw(*prim_torus(0.125, 0.009, 22, 8), scale=(0.98, 1.24, 0.6), rot=(math.pi * 0.46, 0.0, 0.0), offset=(ex, 0.17, 0.525))
        # Glossy black pupil (slightly converged inward for cute expression)
        px = side * 0.095
        sm_h_dark.append_raw(*sph, scale=(0.042, 0.058, 0.032), offset=(px, 0.165, 0.558))
        # Specular white anime eye catchlight
        sm_h_white.append_raw(*sph, scale=(0.016, 0.020, 0.016), offset=(px + side * 0.015, 0.188, 0.582))

    # Cherry-red spherical nose + tiny white shine
    sm_h_red.append_raw(*sph, scale=(0.072, 0.072, 0.072), offset=(0.0, 0.055, 0.585))
    sm_h_white.append_raw(*sph, scale=(0.018, 0.018, 0.018), offset=(0.022, 0.078, 0.645))

    # Vertical philtrum line + happy curved smile arc
    sm_h_dark.append_raw(*prim_cylinder(0.009, 0.009, 0.21, 8), offset=(0.0, -0.065, 0.575))
    smile_arc = prim_torus(0.22, 0.013, 20, 8, arc=math.pi * 0.82)
    # Rotate torus so smile curves upward on +Z face
    sm_h_dark.append_raw(*smile_arc, rot=(math.pi * 0.5, 0.0, math.pi * 0.59), scale=(1.0, 0.55, 0.85), offset=(0.0, -0.05, 0.545))
    # Rosy red tongue peek / open cheerful grin accent
    sm_h_red.append_raw(*sph, scale=(0.13, 0.065, 0.04), offset=(0.0, -0.18, 0.545))

    # 6 Sleek Whiskers (3 per cheek)
    whisker_cyl = prim_cylinder(0.008, 0.006, 0.24, 8)
    for side in (-1.0, 1.0):
        for idx_w, pitch_w in enumerate((-0.22, 0.0, 0.22)):
            wy = -0.01 + (1 - idx_w) * 0.065
            sm_h_dark.append_raw(
                *whisker_cyl,
                rot=(0.0, -side * 0.28, math.pi * 0.5 + side * pitch_w),
                offset=(side * 0.33, wy, 0.49),
            )

    # Dashing Explorer Aviator Goggles resting on Doraemon's forehead!
    strap = prim_torus(0.535, 0.028, 32, 10)
    sm_h_leather.append_raw(*strap, rot=(-0.38, 0.0, 0.0), scale=(1.02, 1.0, 0.98), offset=(0.0, 0.22, -0.01))
    for side in (-1.0, 1.0):
        gx = side * 0.165
        sm_h_brass.append_raw(*prim_cylinder(0.105, 0.105, 0.06, 20), rot=(math.pi * 0.36, side * 0.18, 0.0), offset=(gx, 0.38, 0.39))
        sm_h_lens.append_raw(*prim_cylinder(0.086, 0.086, 0.066, 20), rot=(math.pi * 0.36, side * 0.18, 0.0), offset=(gx, 0.382, 0.395))
    # Goggle bridge
    sm_h_brass.append_raw(*prim_box(0.11, 0.028, 0.03), rot=(-0.38, 0.0, 0.0), offset=(0.0, 0.39, 0.42))

    head_mesh = b.create_mesh("Doraemon_HeadMesh", [sm_h_blue, sm_h_white, sm_h_red, sm_h_dark, sm_h_brass, sm_h_leather, sm_h_lens])

    # --- Take-Copter (Bamboo-Copter) ---
    sm_tc_stem = SubMeshData(m_bamboo)
    sm_tc_stem.append_raw(*prim_uv_sphere(0.055, 14, 10, phi_start=0.0, phi_end=math.pi * 0.55), offset=(0.0, 0.0, 0.0))
    sm_tc_stem.append_raw(*prim_cylinder(0.016, 0.020, 0.20, 12), offset=(0.0, 0.10, 0.0))
    tc_stem_mesh = b.create_mesh("TakeCopter_StemMesh", [sm_tc_stem])

    sm_tc_blade = SubMeshData(m_bamboo)
    sm_tc_blade.append_raw(*sph, scale=(0.042, 0.032, 0.042), offset=(0.0, 0.0, 0.0))
    sm_tc_blade.append_raw(*prim_box(0.68, 0.014, 0.075), rot=(0.12, 0.0, 0.0), offset=(0.0, 0.0, 0.0))
    tc_blade_mesh = b.create_mesh("TakeCopter_BladesMesh", [sm_tc_blade])

    # --- Arms (Pivot at shoulder; arm extends downward along -Y / slightly forward) ---
    def make_arm_mesh(side_sign):
        sm_a_blue = SubMeshData(m_blue)
        sm_a_white = SubMeshData(m_white)
        sm_a_blue.append_raw(*prim_cylinder(0.095, 0.085, 0.30, 16), rot=(0.0, 0.0, side_sign * 0.22), offset=(side_sign * 0.04, -0.13, 0.0))
        sm_a_white.append_raw(*sph, scale=(0.125, 0.125, 0.125), offset=(side_sign * 0.08, -0.29, 0.02))
        return b.create_mesh(f"Doraemon_ArmMesh_{'L' if side_sign > 0 else 'R'}", [sm_a_blue, sm_a_white])

    arm_l_mesh = make_arm_mesh(1.0)
    arm_r_mesh = make_arm_mesh(-1.0)

    # --- Gadget 1: Air Cannon (Kuki-ho) mounted on Right Hand (-X side) ---
    sm_ac_silver = SubMeshData(m_silver)
    sm_ac_blue = SubMeshData(m_blue)
    sm_ac_red = SubMeshData(m_red)
    sm_ac_dark = SubMeshData(m_dark)
    # Points forward (+Z) when right arm aims forward! Wait: when arm hangs down (-Y), barrel points down (-Y), so rotating Arm_R by -pi/2 around X aims barrel straight forward (+Z)!
    sm_ac_silver.append_raw(*prim_cylinder(0.155, 0.135, 0.38, 20), offset=(-0.08, -0.36, 0.02))
    sm_ac_blue.append_raw(*prim_cylinder(0.162, 0.162, 0.12, 20), offset=(-0.08, -0.32, 0.02))
    sm_ac_red.append_raw(*prim_torus(0.152, 0.022, 20, 10), offset=(-0.08, -0.54, 0.02))
    sm_ac_dark.append_raw(*prim_cylinder(0.115, 0.115, 0.04, 18), offset=(-0.08, -0.545, 0.02))
    air_cannon_mesh = b.create_mesh("Gadget_AirCannonMesh", [sm_ac_silver, sm_ac_blue, sm_ac_red, sm_ac_dark])

    # --- Gadget 2: Small Light (Shrink Ray) held in Left Hand (+X side) ---
    sm_sl_red = SubMeshData(m_red)
    sm_sl_gold = SubMeshData(m_gold)
    sm_sl_glow = SubMeshData(m_glow_amber)
    sm_sl_red.append_raw(*prim_cylinder(0.065, 0.055, 0.22, 16), offset=(0.08, -0.34, 0.05))
    sm_sl_gold.append_raw(*prim_cylinder(0.115, 0.068, 0.11, 18), offset=(0.08, -0.49, 0.05))
    sm_sl_glow.append_raw(*sph, scale=(0.095, 0.035, 0.095), offset=(0.08, -0.545, 0.05))
    small_light_mesh = b.create_mesh("Gadget_SmallLightMesh", [sm_sl_red, sm_sl_gold, sm_sl_glow])

    # --- Legs (Pivot at hip [+-0.20, 0.38, 0], touching ground y=0 at foot bottom -0.38) ---
    def make_leg_mesh():
        sm_l_blue = SubMeshData(m_blue)
        sm_l_white = SubMeshData(m_white)
        sm_l_blue.append_raw(*prim_cylinder(0.135, 0.120, 0.24, 16), offset=(0.0, -0.12, 0.0))
        # Puffy oval Doraemon foot flat near bottom (-0.38)
        sm_l_white.append_raw(*sph, scale=(0.155, 0.095, 0.215), offset=(0.0, -0.295, 0.045))
        return b.create_mesh("Doraemon_LegMesh", [sm_l_blue, sm_l_white])

    leg_mesh = make_leg_mesh()

    # Assemble Node Hierarchy
    n_tc_blades = b.add_node("TakeCopter_Blades", mesh_idx=tc_blade_mesh, translation=(0.0, 0.20, 0.0))
    n_tc_root = b.add_node("TakeCopter_Root", mesh_idx=tc_stem_mesh, translation=(0.0, 0.54, 0.0), children=[n_tc_blades])
    n_head = b.add_node("Doraemon_Head", mesh_idx=head_mesh, translation=(0.0, 0.80, 0.0), children=[n_tc_root])

    n_cape = b.add_node("Explorer_Cape", mesh_idx=cape_mesh, translation=(0.0, 0.34, -0.04))

    n_gadget_sl = b.add_node("Gadget_SmallLight", mesh_idx=small_light_mesh)
    n_arm_l = b.add_node("Doraemon_Arm_L", mesh_idx=arm_l_mesh, translation=(0.43, 0.26, 0.0), children=[n_gadget_sl])

    n_gadget_ac = b.add_node("Gadget_AirCannon", mesh_idx=air_cannon_mesh)
    n_arm_r = b.add_node("Doraemon_Arm_R", mesh_idx=arm_r_mesh, translation=(-0.43, 0.26, 0.0), children=[n_gadget_ac])

    n_leg_l = b.add_node("Doraemon_Leg_L", mesh_idx=leg_mesh, translation=(0.20, -0.39, 0.0))
    n_leg_r = b.add_node("Doraemon_Leg_R", mesh_idx=leg_mesh, translation=(-0.20, -0.39, 0.0))

    n_hips = b.add_node(
        "Doraemon_Hips",
        mesh_idx=torso_mesh,
        translation=(0.0, 0.77, 0.0),
        children=[n_head, n_cape, n_arm_l, n_arm_r, n_leg_l, n_leg_r],
    )
    b.add_node("Doraemon_Root", children=[n_hips], is_root=True)
    b.export_glb(out_path)


# ---------------------------------------------------------------------------
# 2. Build Stylized Forest Scene & Nature Kit (forest_scene.glb)
# ---------------------------------------------------------------------------

def build_forest_scene_glb(out_path: Path):
    b = GLBBuilder()

    m_bark = b.add_material("TreeBark", (0.36, 0.22, 0.13, 1.0), roughness=0.88, metallic=0.02)
    m_birch = b.add_material("WarmBark", (0.46, 0.30, 0.18, 1.0), roughness=0.85, metallic=0.02)
    m_pine_dark = b.add_material("PineDeep", (0.11, 0.40, 0.22, 1.0), roughness=0.78, metallic=0.02)
    m_pine_mid = b.add_material("PineFresh", (0.16, 0.54, 0.27, 1.0), roughness=0.74, metallic=0.02)
    m_oak_green = b.add_material("CanopyLush", (0.24, 0.64, 0.24, 1.0), roughness=0.72, metallic=0.02)
    m_oak_sun = b.add_material("CanopySunlit", (0.42, 0.76, 0.25, 1.0), roughness=0.70, metallic=0.02)
    m_sakura = b.add_material("SakuraPink", (0.98, 0.62, 0.76, 1.0), roughness=0.68, metallic=0.02)
    m_sakura_light = b.add_material("SakuraBlossom", (1.0, 0.78, 0.87, 1.0), roughness=0.65, metallic=0.02)
    m_rock = b.add_material("GraniteGrey", (0.46, 0.49, 0.53, 1.0), roughness=0.88, metallic=0.05)
    m_moss = b.add_material("ForestMoss", (0.28, 0.58, 0.22, 1.0), roughness=0.85, metallic=0.02)
    m_stone_ruin = b.add_material("AncientStone", (0.66, 0.65, 0.61, 1.0), roughness=0.82, metallic=0.05)
    m_torii_red = b.add_material("ToriiVermilion", (0.85, 0.18, 0.14, 1.0), roughness=0.45, metallic=0.08)
    m_torii_black = b.add_material("ToriiCharcoal", (0.14, 0.14, 0.16, 1.0), roughness=0.55, metallic=0.10)
    m_shroom_stem = b.add_material("ShroomCream", (0.95, 0.91, 0.82, 1.0), roughness=0.70, metallic=0.02)
    m_shroom_cap = b.add_material("ShroomGlowCyan", (0.16, 0.85, 0.92, 1.0), roughness=0.35, metallic=0.05, emissive=(0.06, 0.42, 0.50))
    m_shroom_red = b.add_material("ToadstoolRed", (0.90, 0.20, 0.18, 1.0), roughness=0.45, metallic=0.04)
    m_door_pink = b.add_material("AnywhereDoorPink", (0.98, 0.34, 0.62, 1.0), roughness=0.32, metallic=0.08, emissive=(0.18, 0.03, 0.09))
    m_portal_glow = b.add_material("PortalShimmer", (0.55, 0.92, 1.0, 0.85), roughness=0.10, metallic=0.20, emissive=(0.30, 0.72, 0.95))
    m_gold = b.add_material("GoldAccent", (1.0, 0.82, 0.20, 1.0), roughness=0.25, metallic=0.80)
    m_bun = b.add_material("DorayakiBun", (0.78, 0.44, 0.14, 1.0), roughness=0.52, metallic=0.02)
    m_anko = b.add_material("SweetBeanPaste", (0.34, 0.11, 0.14, 1.0), roughness=0.65, metallic=0.02)
    m_crystal = b.add_material("TimeCrystalCyan", (0.20, 0.94, 1.0, 0.92), roughness=0.12, metallic=0.35, emissive=(0.15, 0.78, 0.95))
    m_fire = b.add_material("CampfireEmber", (1.0, 0.52, 0.10, 1.0), roughness=0.25, metallic=0.05, emissive=(1.0, 0.42, 0.05))

    # 1. Prefab_PineTree (Stylized 4-tier Evergreen Pine, ~9.5m tall)
    sm_p_bark = SubMeshData(m_bark)
    sm_p_dark = SubMeshData(m_pine_dark)
    sm_p_mid = SubMeshData(m_pine_mid)
    sm_p_bark.append_raw(*prim_cylinder(0.28, 0.52, 2.8, 10, flute=0.08), offset=(0.0, 1.4, 0.0), flat_shade=True)
    tiers = [
        (2.4, 3.0, 3.3, sm_p_dark),
        (1.95, 2.7, 5.0, sm_p_mid),
        (1.45, 2.3, 6.5, sm_p_dark),
        (0.95, 1.9, 7.9, sm_p_mid),
    ]
    for rad, h, y_pos, target_sm in tiers:
        target_sm.append_raw(*prim_cylinder(0.03, rad, h, 9, flute=0.10), offset=(0.0, y_pos, 0.0), flat_shade=True)
    mesh_pine = b.create_mesh("Mesh_PineTree", [sm_p_bark, sm_p_dark, sm_p_mid])

    # 2. Prefab_OakTree (Broadleaf Woodland Tree, ~8.2m tall)
    sm_o_bark = SubMeshData(m_birch)
    sm_o_lush = SubMeshData(m_oak_green)
    sm_o_sun = SubMeshData(m_oak_sun)
    sm_o_bark.append_raw(*prim_cylinder(0.36, 0.62, 3.4, 10, flute=0.10), offset=(0.0, 1.7, 0.0), flat_shade=True)
    sm_o_bark.append_raw(*prim_cylinder(0.14, 0.26, 2.0, 8), rot=(0.45, 0.4, -0.5), offset=(0.55, 3.4, 0.25), flat_shade=True)
    sm_o_bark.append_raw(*prim_cylinder(0.14, 0.24, 1.9, 8), rot=(-0.35, -0.3, 0.55), offset=(-0.55, 3.3, -0.25), flat_shade=True)
    puffs = [
        ((0.0, 5.4, 0.0), (2.2, 1.85, 2.1), sm_o_lush, 11),
        ((1.25, 4.6, 0.6), (1.55, 1.35, 1.5), sm_o_sun, 12),
        ((-1.2, 4.5, -0.5), (1.6, 1.4, 1.55), sm_o_lush, 13),
        ((0.4, 6.4, -0.4), (1.45, 1.3, 1.45), sm_o_sun, 14),
        ((-0.5, 4.8, 1.1), (1.4, 1.25, 1.4), sm_o_sun, 15),
    ]
    for off, sc, t_sm, sd in puffs:
        t_sm.append_raw(*prim_uv_sphere(1.0, 12, 9, jitter=0.10, seed=sd), scale=sc, offset=off, flat_shade=True)
    mesh_oak = b.create_mesh("Mesh_OakTree", [sm_o_bark, sm_o_lush, sm_o_sun])

    # 3. Prefab_SakuraTree (Cherry Blossom Spirit Tree)
    sm_s_bark = SubMeshData(m_bark)
    sm_s_pink = SubMeshData(m_sakura)
    sm_s_light = SubMeshData(m_sakura_light)
    sm_s_bark.append_raw(*prim_cylinder(0.30, 0.54, 3.2, 10, flute=0.08), offset=(0.0, 1.6, 0.0), flat_shade=True)
    sakura_puffs = [
        ((0.0, 5.0, 0.0), (2.3, 1.6, 2.2), sm_s_pink, 21),
        ((1.3, 4.4, 0.5), (1.5, 1.2, 1.5), sm_s_light, 22),
        ((-1.25, 4.3, -0.4), (1.55, 1.25, 1.5), sm_s_pink, 23),
        ((0.2, 6.0, 0.2), (1.4, 1.1, 1.4), sm_s_light, 24),
    ]
    for off, sc, t_sm, sd in sakura_puffs:
        t_sm.append_raw(*prim_uv_sphere(1.0, 12, 9, jitter=0.10, seed=sd), scale=sc, offset=off, flat_shade=True)
    mesh_sakura = b.create_mesh("Mesh_SakuraTree", [sm_s_bark, sm_s_pink, sm_s_light])

    # 4. Prefab_Boulder (Mossy Forest Rock)
    sm_r_grey = SubMeshData(m_rock)
    sm_r_moss = SubMeshData(m_moss)
    sm_r_grey.append_raw(*prim_uv_sphere(1.0, 11, 8, jitter=0.18, seed=77), scale=(1.5, 1.05, 1.3), offset=(0.0, 0.65, 0.0), flat_shade=True)
    sm_r_grey.append_raw(*prim_uv_sphere(1.0, 10, 7, jitter=0.16, seed=78), scale=(0.9, 0.65, 0.85), offset=(1.05, 0.40, 0.45), flat_shade=True)
    sm_r_moss.append_raw(*prim_uv_sphere(1.0, 10, 6, phi_start=0.0, phi_end=1.25, jitter=0.10, seed=79), scale=(1.35, 0.85, 1.15), offset=(0.0, 0.88, 0.0), flat_shade=True)
    mesh_boulder = b.create_mesh("Mesh_Boulder", [sm_r_grey, sm_r_moss])

    # 5. Prefab_MushroomCluster (Bioluminescent + Red Spotted Mushrooms)
    sm_m_stem = SubMeshData(m_shroom_stem)
    sm_m_cyan = SubMeshData(m_shroom_cap)
    sm_m_red = SubMeshData(m_shroom_red)
    for mx, mz, mh, mr, is_cyan in [
        (0.0, 0.0, 0.75, 0.45, True),
        (0.45, 0.25, 0.50, 0.30, False),
        (-0.38, 0.20, 0.42, 0.26, True),
    ]:
        sm_m_stem.append_raw(*prim_cylinder(mr * 0.24, mr * 0.32, mh, 12), offset=(mx, mh * 0.5, mz))
        cap_sm = sm_m_cyan if is_cyan else sm_m_red
        cap_sm.append_raw(*prim_uv_sphere(1.0, 16, 10, phi_start=0.0, phi_end=math.pi * 0.55), scale=(mr, mr * 0.65, mr), offset=(mx, mh * 0.92, mz))
    mesh_mushroom = b.create_mesh("Mesh_MushroomCluster", [sm_m_stem, sm_m_cyan, sm_m_red])

    # 6. Prefab_BerryBush
    sm_bb_leaf = SubMeshData(m_oak_green)
    sm_bb_berry = SubMeshData(m_shroom_red)
    sm_bb_leaf.append_raw(*prim_uv_sphere(1.0, 11, 8, jitter=0.14, seed=91), scale=(0.95, 0.72, 0.90), offset=(0.0, 0.52, 0.0), flat_shade=True)
    sm_bb_leaf.append_raw(*prim_uv_sphere(1.0, 10, 7, jitter=0.14, seed=92), scale=(0.68, 0.55, 0.68), offset=(0.55, 0.40, 0.25), flat_shade=True)
    for bx, by, bz in [(0.35, 0.75, 0.55), (-0.30, 0.68, 0.58), (0.05, 0.92, 0.42), (0.65, 0.60, 0.52)]:
        sm_bb_berry.append_raw(*prim_uv_sphere(0.08, 10, 8), offset=(bx, by, bz))
    mesh_bush = b.create_mesh("Mesh_BerryBush", [sm_bb_leaf, sm_bb_berry])

    # 7. Prefab_ToriiGate (Iconic Japanese Forest Shrine Gate)
    sm_tg_red = SubMeshData(m_torii_red)
    sm_tg_blk = SubMeshData(m_torii_black)
    sm_tg_stone = SubMeshData(m_stone_ruin)
    for sx in (-2.2, 2.2):
        sm_tg_blk.append_raw(*prim_cylinder(0.36, 0.42, 0.7, 14), offset=(sx, 0.35, 0.0))
        sm_tg_red.append_raw(*prim_cylinder(0.26, 0.30, 5.2, 16), offset=(sx, 2.9, 0.0))
    # Upper Kasagi beam + upturned ends + lower Nuki tie-beam
    sm_tg_red.append_raw(*prim_box(6.4, 0.34, 0.46), offset=(0.0, 5.55, 0.0))
    sm_tg_blk.append_raw(*prim_box(6.7, 0.18, 0.54), offset=(0.0, 5.78, 0.0))
    sm_tg_red.append_raw(*prim_box(5.4, 0.26, 0.30), offset=(0.0, 4.45, 0.0))
    sm_tg_red.append_raw(*prim_box(0.32, 0.95, 0.28), offset=(0.0, 5.0, 0.0))
    # Stone lantern steps at base
    sm_tg_stone.append_raw(*prim_box(3.4, 0.16, 2.2), offset=(0.0, 0.08, 0.0))
    mesh_torii = b.create_mesh("Mesh_ToriiGate", [sm_tg_red, sm_tg_blk, sm_tg_stone])

    # 8. Prefab_RuinsPillar (Ancient Mossy Woodland Pillar)
    sm_rp_stone = SubMeshData(m_stone_ruin)
    sm_rp_moss = SubMeshData(m_moss)
    sm_rp_stone.append_raw(*prim_box(1.2, 0.35, 1.2), offset=(0.0, 0.175, 0.0))
    sm_rp_stone.append_raw(*prim_cylinder(0.38, 0.42, 3.2, 12, flute=0.06), offset=(0.0, 1.95, 0.0), flat_shade=True)
    sm_rp_stone.append_raw(*prim_box(1.1, 0.32, 1.1), offset=(0.0, 3.65, 0.0))
    sm_rp_moss.append_raw(*prim_uv_sphere(1.0, 10, 7, jitter=0.12, seed=55), scale=(0.62, 0.25, 0.62), offset=(0.1, 3.82, 0.05), flat_shade=True)
    mesh_pillar = b.create_mesh("Mesh_RuinsPillar", [sm_rp_stone, sm_rp_moss])

    # 9. Prefab_AnywhereDoor (Legendary Pink Dokodemo Door Warp Gate!)
    sm_ad_pink = SubMeshData(m_door_pink)
    sm_ad_portal = SubMeshData(m_portal_glow)
    sm_ad_gold = SubMeshData(m_gold)
    # Outer door frame
    sm_ad_pink.append_raw(*prim_box(1.95, 0.18, 0.24), offset=(0.0, 0.09, 0.0))
    sm_ad_pink.append_raw(*prim_box(0.18, 3.1, 0.22), offset=(-0.86, 1.64, 0.0))
    sm_ad_pink.append_raw(*prim_box(0.18, 3.1, 0.22), offset=(0.86, 1.64, 0.0))
    sm_ad_pink.append_raw(*prim_box(2.05, 0.22, 0.26), offset=(0.0, 3.25, 0.0))
    # Slightly ajar pink door leaf + shimmering warp portal inside!
    sm_ad_portal.append_raw(*prim_box(1.52, 2.95, 0.06), offset=(0.0, 1.64, 0.0))
    sm_ad_pink.append_raw(*prim_box(1.50, 2.92, 0.10), rot=(0.0, -0.55, 0.0), offset=(-0.56, 1.64, 0.38))
    sm_ad_gold.append_raw(*prim_uv_sphere(0.085, 14, 10), offset=(0.02, 1.55, 0.80))
    mesh_anywhere_door = b.create_mesh("Mesh_AnywhereDoor", [sm_ad_pink, sm_ad_portal, sm_ad_gold])

    # 10. Prefab_Dorayaki (Doraemon's Favorite Healing Snack!)
    sm_dy_bun = SubMeshData(m_bun)
    sm_dy_anko = SubMeshData(m_anko)
    sm_dy_bun.append_raw(*prim_uv_sphere(1.0, 20, 12), scale=(0.48, 0.14, 0.48), offset=(0.0, 0.34, 0.0))
    sm_dy_anko.append_raw(*prim_cylinder(0.44, 0.44, 0.10, 20), offset=(0.0, 0.25, 0.0))
    sm_dy_bun.append_raw(*prim_uv_sphere(1.0, 20, 12), scale=(0.48, 0.14, 0.48), offset=(0.0, 0.16, 0.0))
    mesh_dorayaki = b.create_mesh("Mesh_Dorayaki", [sm_dy_bun, sm_dy_anko])

    # 11. Prefab_TimeCrystal (Collectible 22nd-Century Energy Crystal)
    sm_tc = SubMeshData(m_crystal)
    sm_tc_gold = SubMeshData(m_gold)
    sm_tc.append_raw(*prim_cylinder(0.0, 0.45, 0.95, 6, cap_bot=False), offset=(0.0, 1.325, 0.0), flat_shade=True)
    sm_tc.append_raw(*prim_cylinder(0.45, 0.0, 0.75, 6, cap_top=False), offset=(0.0, 0.475, 0.0), flat_shade=True)
    sm_tc_gold.append_raw(*prim_torus(0.58, 0.035, 24, 10), rot=(0.35, 0.0, 0.25), offset=(0.0, 0.90, 0.0))
    mesh_crystal = b.create_mesh("Mesh_TimeCrystal", [sm_tc, sm_tc_gold])

    # 12. Prefab_Campfire (Cozy Basecamp Fire Ring)
    sm_cf_wood = SubMeshData(m_bark)
    sm_cf_rock = SubMeshData(m_rock)
    sm_cf_fire = SubMeshData(m_fire)
    for i in range(8):
        ang = (2.0 * math.pi * i) / 8.0
        sm_cf_rock.append_raw(*prim_uv_sphere(0.24, 8, 6, jitter=0.15, seed=100 + i), scale=(1.1, 0.75, 1.0), offset=(math.cos(ang) * 0.95, 0.16, math.sin(ang) * 0.95), flat_shade=True)
    for i in range(4):
        ang = (math.pi * i) / 4.0
        sm_cf_wood.append_raw(*prim_cylinder(0.10, 0.11, 1.45, 8), rot=(math.pi * 0.44, ang, 0.0), offset=(0.0, 0.22, 0.0), flat_shade=True)
    sm_cf_fire.append_raw(*prim_cylinder(0.02, 0.42, 0.95, 7), offset=(0.0, 0.58, 0.0), flat_shade=True)
    mesh_campfire = b.create_mesh("Mesh_Campfire", [sm_cf_wood, sm_cf_rock, sm_cf_fire])

    # Register Named Prefabs under a clean "Prefabs" group node AND also export a Hero Central Glade!
    prefab_children = [
        b.add_node("Prefab_PineTree", mesh_idx=mesh_pine),
        b.add_node("Prefab_OakTree", mesh_idx=mesh_oak),
        b.add_node("Prefab_SakuraTree", mesh_idx=mesh_sakura),
        b.add_node("Prefab_Boulder", mesh_idx=mesh_boulder),
        b.add_node("Prefab_MushroomCluster", mesh_idx=mesh_mushroom),
        b.add_node("Prefab_BerryBush", mesh_idx=mesh_bush),
        b.add_node("Prefab_ToriiGate", mesh_idx=mesh_torii),
        b.add_node("Prefab_RuinsPillar", mesh_idx=mesh_pillar),
        b.add_node("Prefab_AnywhereDoor", mesh_idx=mesh_anywhere_door),
        b.add_node("Prefab_Dorayaki", mesh_idx=mesh_dorayaki),
        b.add_node("Prefab_TimeCrystal", mesh_idx=mesh_crystal),
        b.add_node("Prefab_Campfire", mesh_idx=mesh_campfire),
    ]
    b.add_node("ForestKit_Prefabs", children=prefab_children, is_root=True)

    # Pre-authored Sanctuary Glade Landmark Group (imported directly into the heart of the forest!)
    glade_children = [
        b.add_node("Glade_Torii", mesh_idx=mesh_torii, translation=(0.0, 0.0, -14.0)),
        b.add_node("Glade_Campfire", mesh_idx=mesh_campfire, translation=(4.5, 0.0, -5.5)),
        b.add_node("Glade_Pillar_L", mesh_idx=mesh_pillar, translation=(-7.5, 0.0, -11.0)),
        b.add_node("Glade_Pillar_R", mesh_idx=mesh_pillar, translation=(7.5, 0.0, -11.0)),
        b.add_node("Glade_Sakura_Hero", mesh_idx=mesh_sakura, translation=(-9.5, 0.0, -4.0), scale=(1.25, 1.25, 1.25)),
        b.add_node("Glade_Oak_Hero", mesh_idx=mesh_oak, translation=(10.5, 0.0, -3.0), scale=(1.2, 1.2, 1.2)),
    ]
    b.add_node("Forest_SanctuaryGlade", children=glade_children, is_root=True)
    b.export_glb(out_path)


# ---------------------------------------------------------------------------
# 3. Build Articulated Forest Creatures & Rogue Bots (enemies.glb)
# ---------------------------------------------------------------------------

def build_enemies_glb(out_path: Path):
    b = GLBBuilder()

    m_boar_fur = b.add_material("ShadowBoarFur", (0.22, 0.16, 0.28, 1.0), roughness=0.78, metallic=0.05)
    m_boar_mane = b.add_material("BoarDarkMane", (0.10, 0.07, 0.14, 1.0), roughness=0.85, metallic=0.05)
    m_ivory = b.add_material("TuskIvory", (0.96, 0.93, 0.84, 1.0), roughness=0.35, metallic=0.05)
    m_eye_red = b.add_material("EvilCrimsonEye", (1.0, 0.18, 0.22, 1.0), roughness=0.15, metallic=0.10, emissive=(0.95, 0.10, 0.12))

    m_golem_rock = b.add_material("GolemBasalt", (0.34, 0.37, 0.40, 1.0), roughness=0.88, metallic=0.08)
    m_golem_moss = b.add_material("GolemMoss", (0.22, 0.54, 0.24, 1.0), roughness=0.82, metallic=0.02)
    m_golem_core = b.add_material("GolemAmberCore", (1.0, 0.65, 0.12, 1.0), roughness=0.18, metallic=0.20, emissive=(0.95, 0.50, 0.05))

    m_wasp_metal = b.add_material("MechaChassis", (0.18, 0.20, 0.26, 1.0), roughness=0.28, metallic=0.82)
    m_wasp_yellow = b.add_material("HazardStripe", (0.98, 0.76, 0.10, 1.0), roughness=0.32, metallic=0.55)
    m_wasp_wing = b.add_material("HoloWing", (0.45, 0.90, 1.0, 0.62), roughness=0.12, metallic=0.30, emissive=(0.15, 0.55, 0.75), double_sided=True)

    sph = prim_uv_sphere(1.0, 18, 14)

    # --- Enemy 1: ShadowBoar ---
    sm_bb_fur = SubMeshData(m_boar_fur)
    sm_bb_mane = SubMeshData(m_boar_mane)
    sm_bb_ivory = SubMeshData(m_ivory)
    sm_bb_eye = SubMeshData(m_eye_red)

    sm_bb_fur.append_raw(*sph, scale=(0.56, 0.50, 0.78), offset=(0.0, 0.68, 0.0))
    # Snout (+Z)
    sm_bb_mane.append_raw(*prim_cylinder(0.22, 0.30, 0.36, 12), rot=(math.pi * 0.5, 0.0, 0.0), offset=(0.0, 0.58, 0.76))
    # Spiky dorsal mane
    for mz in (-0.35, -0.05, 0.25):
        sm_bb_mane.append_raw(*prim_cylinder(0.02, 0.16, 0.34, 6), rot=(-0.25, 0.0, 0.0), offset=(0.0, 1.18, mz), flat_shade=True)
    # Curved tusks & glowing eyes
    for side in (-1.0, 1.0):
        sm_bb_ivory.append_raw(*prim_cylinder(0.015, 0.065, 0.34, 10), rot=(-0.45, 0.0, -side * 0.38), offset=(side * 0.26, 0.58, 0.82))
        sm_bb_eye.append_raw(*sph, scale=(0.065, 0.050, 0.055), offset=(side * 0.28, 0.80, 0.62))
    boar_body_mesh = b.create_mesh("ShadowBoar_BodyMesh", [sm_bb_fur, sm_bb_mane, sm_bb_ivory, sm_bb_eye])

    sm_bleg = SubMeshData(m_boar_mane)
    sm_bleg.append_raw(*prim_cylinder(0.10, 0.075, 0.42, 10), offset=(0.0, -0.20, 0.0))
    boar_leg_mesh = b.create_mesh("ShadowBoar_LegMesh", [sm_bleg])

    boar_children = [
        b.add_node("Boar_Leg_FL", mesh_idx=boar_leg_mesh, translation=(0.30, 0.40, 0.42)),
        b.add_node("Boar_Leg_FR", mesh_idx=boar_leg_mesh, translation=(-0.30, 0.40, 0.42)),
        b.add_node("Boar_Leg_BL", mesh_idx=boar_leg_mesh, translation=(0.30, 0.40, -0.42)),
        b.add_node("Boar_Leg_BR", mesh_idx=boar_leg_mesh, translation=(-0.30, 0.40, -0.42)),
    ]
    b.add_node("Enemy_ShadowBoar", mesh_idx=boar_body_mesh, children=boar_children, is_root=True)

    # --- Enemy 2: ForestGolem ---
    sm_gb_rock = SubMeshData(m_golem_rock)
    sm_gb_moss = SubMeshData(m_golem_moss)
    sm_gb_core = SubMeshData(m_golem_core)
    sm_gb_eye = SubMeshData(m_eye_red)

    sm_gb_rock.append_raw(*prim_uv_sphere(1.0, 10, 8, jitter=0.14, seed=301), scale=(0.95, 0.90, 0.72), offset=(0.0, 1.75, 0.0), flat_shade=True)
    sm_gb_moss.append_raw(*prim_uv_sphere(1.0, 10, 6, phi_start=0.0, phi_end=1.3, jitter=0.10, seed=302), scale=(0.98, 0.65, 0.74), offset=(0.0, 2.15, 0.0), flat_shade=True)
    # Head boulder + glowing eyes + chest amber crystal core
    sm_gb_rock.append_raw(*prim_uv_sphere(1.0, 9, 7, jitter=0.12, seed=303), scale=(0.48, 0.44, 0.46), offset=(0.0, 2.75, 0.12), flat_shade=True)
    sm_gb_core.append_raw(*prim_uv_sphere(1.0, 8, 6), scale=(0.28, 0.34, 0.20), offset=(0.0, 1.78, 0.62), flat_shade=True)
    for side in (-1.0, 1.0):
        sm_gb_eye.append_raw(*sph, scale=(0.08, 0.05, 0.06), offset=(side * 0.18, 2.78, 0.52))
    golem_body_mesh = b.create_mesh("ForestGolem_BodyMesh", [sm_gb_rock, sm_gb_moss, sm_gb_core, sm_gb_eye])

    sm_garm_r = SubMeshData(m_golem_rock)
    sm_garm_m = SubMeshData(m_golem_moss)
    sm_garm_r.append_raw(*prim_uv_sphere(1.0, 8, 7, jitter=0.14, seed=304), scale=(0.36, 0.62, 0.36), offset=(0.0, -0.50, 0.0), flat_shade=True)
    sm_garm_r.append_raw(*prim_uv_sphere(1.0, 8, 7, jitter=0.15, seed=305), scale=(0.44, 0.48, 0.44), offset=(0.0, -1.25, 0.08), flat_shade=True)
    sm_garm_m.append_raw(*prim_uv_sphere(1.0, 8, 5, phi_start=0.0, phi_end=1.2), scale=(0.38, 0.30, 0.38), offset=(0.0, -0.10, 0.0), flat_shade=True)
    golem_arm_mesh = b.create_mesh("ForestGolem_ArmMesh", [sm_garm_r, sm_garm_m])

    sm_gleg = SubMeshData(m_golem_rock)
    sm_gleg.append_raw(*prim_cylinder(0.28, 0.34, 0.95, 8), offset=(0.0, -0.45, 0.0), flat_shade=True)
    golem_leg_mesh = b.create_mesh("ForestGolem_LegMesh", [sm_gleg])

    golem_children = [
        b.add_node("Golem_Arm_L", mesh_idx=golem_arm_mesh, translation=(1.12, 2.25, 0.0)),
        b.add_node("Golem_Arm_R", mesh_idx=golem_arm_mesh, translation=(-1.12, 2.25, 0.0)),
        b.add_node("Golem_Leg_L", mesh_idx=golem_leg_mesh, translation=(0.42, 0.92, 0.0)),
        b.add_node("Golem_Leg_R", mesh_idx=golem_leg_mesh, translation=(-0.42, 0.92, 0.0)),
    ]
    b.add_node("Enemy_ForestGolem", mesh_idx=golem_body_mesh, children=golem_children, is_root=True)

    # --- Enemy 3: MechaWasp (Hovering Rogue Time-Drone) ---
    sm_wm = SubMeshData(m_wasp_metal)
    sm_wy = SubMeshData(m_wasp_yellow)
    sm_we = SubMeshData(m_eye_red)
    sm_wm.append_raw(*sph, scale=(0.34, 0.30, 0.42), offset=(0.0, 1.55, 0.18))
    sm_wy.append_raw(*sph, scale=(0.38, 0.32, 0.52), rot=(-0.38, 0.0, 0.0), offset=(0.0, 1.35, -0.45))
    sm_wm.append_raw(*prim_cylinder(0.01, 0.12, 0.42, 10), rot=(-math.pi * 0.65, 0.0, 0.0), offset=(0.0, 1.15, -0.92))
    sm_we.append_raw(*sph, scale=(0.24, 0.12, 0.14), offset=(0.0, 1.58, 0.54))
    wasp_body_mesh = b.create_mesh("MechaWasp_BodyMesh", [sm_wm, sm_wy, sm_we])

    sm_ww = SubMeshData(m_wasp_wing)
    sm_ww.append_raw(*prim_box(0.85, 0.02, 0.32), offset=(0.42, 0.0, 0.0))
    wasp_wing_l = b.create_mesh("MechaWasp_WingLMesh", [sm_ww])

    sm_ww_r = SubMeshData(m_wasp_wing)
    sm_ww_r.append_raw(*prim_box(0.85, 0.02, 0.32), offset=(-0.42, 0.0, 0.0))
    wasp_wing_r = b.create_mesh("MechaWasp_WingRMesh", [sm_ww_r])

    wasp_children = [
        b.add_node("Wasp_Wing_L", mesh_idx=wasp_wing_l, translation=(0.22, 1.78, 0.05)),
        b.add_node("Wasp_Wing_R", mesh_idx=wasp_wing_r, translation=(-0.22, 1.78, 0.05)),
    ]
    b.add_node("Enemy_MechaWasp", mesh_idx=wasp_body_mesh, children=wasp_children, is_root=True)
    b.export_glb(out_path)


def main():
    project_root = Path(__file__).resolve().parent.parent
    models_dir = project_root / "public" / "models"
    build_doraemon_glb(models_dir / "doraemon.glb")
    build_forest_scene_glb(models_dir / "forest_scene.glb")
    build_enemies_glb(models_dir / "enemies.glb")
    print("[DONE] All 3D .glb assets generated successfully in:", models_dir)


if __name__ == "__main__":
    main()
