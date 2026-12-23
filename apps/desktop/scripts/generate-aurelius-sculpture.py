"""Generate paired, landmark-aligned light and dark Aurelius constellation assets.

Both themes are anchored to the original Stitch bust outline and eye cluster via
a 16-landmark thin-plate-spline (TPS) warp against the bronze source photograph:
- Dark mode (highlight-weighted Voronoi): 8 Lloyd relaxation iterations drive
  nodes toward raised lit crests, local highlight ridges, and brightness-gated
  gradients. The unshifted Stitch eye cluster (22 parametric iris/lower-lid
  nodes plus the upper-lid arch) is pinned inside a softly tapered eye-socket
  zone with inverted focal hierarchy (bright pupil, glint, and iris ring;
  recessed upper/lower lids and tucked corner tails), while the brow follows
  the continuous lit bronze ridge with a soft-capped glabella.
- Light mode (canonical Stitch base): preserves all 1,276 original Stitch nodes
  and 3,251 edges untouched with zero eye shift. Set LIGHT_GRAFT_TARGET > 0 to
  optionally graft a subordinate midtone layer inside Stitch's empty gaps while
  keeping the eye, brow, and open cheek clear.

Omits legacy embedded shade alpha maps from the dark asset so AureliusHero.tsx
remains the sole source of truth for theme rendering constants.

Usage:
  git show HEAD:apps/desktop/src/renderer/src/vendor/aurelius-sculpture.json > /tmp/stitch-base.json
  uv run --with numpy --with pillow --with scipy python3 \\
    apps/desktop/scripts/generate-aurelius-sculpture.py \\
    "og aurelius.png" \\
    /tmp/stitch-base.json \\
    apps/desktop/src/renderer/src/vendor/aurelius-sculpture.json \\
    apps/desktop/src/renderer/src/vendor/aurelius-sculpture-dark.json
"""

import json
import math
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import (
    binary_fill_holes,
    distance_transform_edt,
    gaussian_filter,
    map_coordinates,
    sobel,
)
from scipy.spatial import Delaunay, cKDTree

TARGET_DARK_NODES = 1320
LLOYD_ITERATIONS = 8
DARK_RHO_TANH_GAIN = 1.6
STITCH_EYE_PARAM_COUNT = 22
STITCH_EYE_PUPIL_IDX = 10
STITCH_EYE_GLINT_IDX = 14
LIGHT_GRAFT_TARGET = 0
LIGHT_GRAFT_MIN_SELF = 0.019
LIGHT_GRAFT_MIN_STITCH = 0.015
LIGHT_GRAFT_STRONG_GAP = 0.036

# Shared landmarks: Stitch world (x, y) -> og aurelius.png pixel (x, y)
STITCH_LANDMARKS = np.array(
    [
        [-0.2460, 0.9902],  # crown left
        [-0.0341, 0.9873],  # crown right
        [-0.6813, 0.4800],  # nose tip
        [-0.5242, 0.3764],  # under-nose notch
        [-0.5150, 0.1149],  # lips
        [-0.4688, -0.1132],  # chin
        [-0.0491, -0.2783],  # jaw/neck notch
        [-0.0421, -0.4740],  # beard left mid
        [-0.0266, -0.7038],  # beard left lower
        [0.4348, -0.9890],  # beard bottom
        [0.6784, -0.5092],  # beard right
        [0.3574, 0.2950],  # right ear/temple top
        [-0.0092, 0.3926],  # eye pupil
        [-0.0323, 0.4180],  # upper lid peak
        [-0.0577, 0.4942],  # brow crest
        [-0.0092, 0.3522],  # lower lid mid
    ],
    dtype=float,
)

PHOTO_LANDMARKS = np.array(
    [
        [100.0, 27.0],  # crown left
        [140.0, 18.0],  # crown right
        [14.0, 150.0],  # nose tip
        [50.0, 168.0],  # under-nose notch
        [50.0, 214.0],  # lips
        [51.0, 268.0],  # chin
        [139.0, 296.0],  # jaw/neck notch
        [141.0, 340.0],  # beard left mid (refined from mask)
        [146.0, 396.0],  # beard left lower (refined from mask)
        [253.0, 482.0],  # beard bottom
        [313.0, 346.0],  # beard right
        [224.0, 160.0],  # right ear/temple top
        [151.0, 158.0],  # eye pupil
        [146.0, 151.5],  # upper lid peak
        [142.0, 133.0],  # brow crest
        [151.0, 165.5],  # lower lid mid
    ],
    dtype=float,
)


def smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(1e-6, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def norm_pct(arr: np.ndarray, mask: np.ndarray, lo: float, hi: float) -> np.ndarray:
    p_lo, p_hi = np.percentile(arr[mask], [lo, hi])
    return np.clip((arr - p_lo) / max(1e-6, p_hi - p_lo), 0.0, 1.0)


def fit_landmark_tps(outline: np.ndarray, img_mask: np.ndarray) -> tuple[RBFInterpolator, float]:
    h, w = img_mask.shape
    dst = PHOTO_LANDMARKS.copy()
    for row_idx, y_px in ((7, 340), (8, 396)):
        if 0 <= y_px < h:
            xs = np.where(img_mask[y_px])[0]
            if len(xs) > 0:
                dst[row_idx, 0] = float(xs[0])

    rbf = RBFInterpolator(
        STITCH_LANDMARKS, dst, kernel="thin_plate_spline", smoothing=0.015, degree=1
    )
    opx = rbf(outline[:, :2])
    oi = Image.new("L", (w, h), 0)
    ImageDraw.Draw(oi).polygon(list(zip(opx[:, 0], opx[:, 1], strict=True)), fill=255)
    om = np.array(oi) > 0
    iou = float(np.sum(img_mask & om) / np.sum(img_mask | om))
    return rbf, iou


def extract_dark_eye_cluster(
    ref_nodes: list[list[float]], ref_edges: list[list[float]]
) -> tuple[list[list[float]], list[list[float]]]:
    """Extract Stitch's unshifted eye (0..21 + upper-lid arch) with iris/pupil focal hierarchy."""
    selected: list[int] = list(range(min(STITCH_EYE_PARAM_COUNT, len(ref_nodes))))
    for idx in range(STITCH_EYE_PARAM_COUNT, len(ref_nodes)):
        x, y, _, wv = ref_nodes[idx]
        if -0.18 <= x <= 0.14 and 0.33 <= y <= 0.43 and wv >= 0.55:
            selected.append(idx)

    remap = {orig_i: new_i for new_i, orig_i in enumerate(selected)}
    dark_nodes: list[list[float]] = []
    upper_lid_new: set[int] = set()
    corner_new: set[int] = set()
    for orig_i in selected:
        x, y, z, orig_w = ref_nodes[orig_i]
        new_i = remap[orig_i]
        if orig_i < 10:
            # Outer iris oval: clears the 0.48 line-width cliff in AureliusHero.tsx
            w_dark = 0.60
        elif orig_i == STITCH_EYE_PUPIL_IDX:
            # Pupil center: primary focal anchor
            w_dark = 0.94
        elif orig_i < 16:
            # Inner iris ring with upper-forward specular glint
            w_dark = 0.88 if orig_i == STITCH_EYE_GLINT_IDX else 0.68
        elif orig_i < STITCH_EYE_PARAM_COUNT:
            # Lower eyelid arc: subtle rim tapering gently toward corners
            t_mid = abs((orig_i - 18.5) / 2.5)
            w_dark = round(float(np.clip(0.46 - 0.06 * t_mid, 0.40, 0.46)), 3)
        elif (x >= 0.075 and y <= 0.365) or x <= -0.140:
            # Corner tails: fade and gently tuck overhanging tips flush with socket
            t = float(np.clip((orig_w - 0.55) / 0.45, 0.0, 1.0))
            w_dark = round(0.32 + 0.08 * t, 3)
            corner_new.add(new_i)
            if x >= 0.10 and y <= 0.345:
                y = float(y) + 0.012
                x = float(x) - 0.008
            elif x >= 0.075 and y <= 0.350:
                y = float(y) + 0.008
            elif x <= -0.155:
                y = float(y) + 0.008
                x = float(x) + 0.008
        else:
            # Upper-lid arch: recessed below iris so the gaze leads
            t = float(np.clip((orig_w - 0.55) / 0.45, 0.0, 1.0))
            w_dark = round(0.44 + 0.06 * t, 3)
            upper_lid_new.add(new_i)
        dark_nodes.append([round(float(x), 4), round(float(y), 4), round(float(z), 4), w_dark])

    pupil_new = remap.get(STITCH_EYE_PUPIL_IDX, -1)
    glint_new = remap.get(STITCH_EYE_GLINT_IDX, -1)
    dark_edges: list[list[float]] = []
    seen: set[tuple[int, int]] = set()
    for edge in ref_edges:
        u_orig, v_orig = int(edge[0]), int(edge[1])
        if u_orig not in remap or v_orig not in remap:
            continue
        u, v = remap[u_orig], remap[v_orig]
        a, b = (u, v) if u < v else (v, u)
        if a == b or (a, b) in seen:
            continue
        seen.add((a, b))
        wu = dark_nodes[a][3]
        wv = dark_nodes[b][3]
        feature = 0.5 * (wu + wv)
        el = math.hypot(dark_nodes[a][0] - dark_nodes[b][0], dark_nodes[a][1] - dark_nodes[b][1])
        alpha = float(np.clip(0.52 - 9.0 * el + 0.28 * feature, 0.05, 0.68))
        if pupil_new in (a, b) or glint_new in (a, b):
            feature = max(feature, 0.72)
            alpha = max(alpha, 0.48)
        elif a < 10 and b < 10:
            feature = max(feature, 0.60)
            alpha = max(alpha, 0.38)
        elif (10 <= a < 16) or (10 <= b < 16):
            feature = max(feature, 0.64)
            alpha = max(alpha, 0.40)
        elif a in corner_new or b in corner_new:
            feature = min(feature, 0.42)
            alpha = min(alpha, 0.22 if (a in corner_new and b in corner_new) else 0.26)
        elif a in upper_lid_new and b in upper_lid_new:
            # Drop stacked chord jumps and keep upper lid uniformly below the width cliff
            if el > 0.032:
                continue
            feature = min(feature, 0.47)
            alpha = min(alpha, 0.28)
        elif 16 <= a < STITCH_EYE_PARAM_COUNT and 16 <= b < STITCH_EYE_PARAM_COUNT:
            feature = min(feature, 0.46)
            alpha = min(alpha, 0.26)
        dark_edges.append([a, b, round(alpha, 3), round(float(feature), 3)])

    return dark_nodes, dark_edges


def eye_ellipse_dist(wx: np.ndarray | float, wy: np.ndarray | float) -> np.ndarray | float:
    return np.hypot((wx - (-0.018)) / 0.145, (wy - 0.382) / 0.041)


def build_dark_voronoi_mesh(
    tone: np.ndarray,
    grid_mask: np.ndarray,
    l_rel_norm: np.ndarray,
    outline: np.ndarray,
    outline_tree: cKDTree,
    gx_min: float,
    gx_max: float,
    gy_min: float,
    gy_max: float,
    eye_nodes: list[list[float]],
    eye_edges: list[list[float]],
    seed: int = 42,
) -> tuple[list[list[float]], list[list[float]], np.ndarray, np.ndarray]:
    gh, gw = grid_mask.shape
    rng = np.random.default_rng(seed)

    gy_idx, gx_idx = np.mgrid[0:gh, 0:gw]
    wx_grid = gx_min + gx_idx / (gw - 1) * (gx_max - gx_min)
    wy_grid = gy_max - gy_idx / (gh - 1) * (gy_max - gy_min)
    dist_from_edge = distance_transform_edt(grid_mask)

    # Dampen the harsh front-lit bronze brow slug and outer cheek cliff, then sculpt a slender
    # orbital brow crest and softly feathered socket cradle so the eye anchors the face cleanly.
    tone_eff = tone.copy()
    brow_slug_d = np.hypot((wx_grid - (-0.118)) / 0.128, (wy_grid - 0.502) / 0.056)
    brow_damp = 1.0 - smoothstep(0.32, 1.20, brow_slug_d)
    tone_eff = tone_eff * (1.0 - 0.86 * brow_damp)

    cheek_cliff_d = np.hypot((wx_grid - 0.115) / 0.075, (wy_grid - 0.295) / 0.048)
    cheek_damp = 1.0 - smoothstep(0.25, 1.15, cheek_cliff_d)
    tone_eff = tone_eff * (1.0 - 0.42 * cheek_damp)

    b_curve = 0.494 - 1.55 * (wx_grid + 0.048) ** 2
    b_band = np.exp(-(((wy_grid - b_curve) / 0.011) ** 2)) * np.exp(
        -(((wx_grid + 0.038) / 0.132) ** 2)
    )
    u_curve = 0.315 + 0.65 * (wx_grid + 0.015) ** 2
    u_band = np.exp(-(((wy_grid - u_curve) / 0.022) ** 2)) * np.exp(
        -(((wx_grid + 0.012) / 0.135) ** 2)
    )
    socket_d = np.hypot((wx_grid - (-0.005)) / 0.24, (wy_grid - 0.405) / 0.155)
    orbit_fill = (
        0.105 * (1.0 - smoothstep(0.50, 1.18, socket_d)) * smoothstep(0.5, 5.0, dist_from_edge)
    )
    tone_eff = np.where(
        grid_mask,
        np.clip(np.maximum(tone_eff, orbit_fill) + 0.22 * b_band + 0.11 * u_band, 0.0, 1.0),
        0.0,
    )

    tanh_norm = math.tanh(DARK_RHO_TANH_GAIN)
    rho_raw = np.tanh((tone_eff**1.8) * DARK_RHO_TANH_GAIN) / tanh_norm
    rho = np.where(grid_mask, 0.025 + 0.975 * rho_raw, 0.0)

    mask_ys, mask_xs = np.where(grid_mask)
    pix_coords = np.column_stack([mask_xs, mask_ys]).astype(float)
    pix_wx = gx_min + mask_xs / (gw - 1) * (gx_max - gx_min)
    pix_wy = gy_max - mask_ys / (gh - 1) * (gy_max - gy_min)

    eye_arr = np.array(eye_nodes, dtype=float)
    n_eye = len(eye_arr)
    ex_px = (eye_arr[:, 0] - gx_min) / (gx_max - gx_min) * (gw - 1)
    ey_px = (gy_max - eye_arr[:, 1]) / (gy_max - gy_min) * (gh - 1)
    eye_pts = np.column_stack([ex_px, ey_px])
    eye_tree = cKDTree(eye_arr[:, :2])

    # Keep the eye opening clear while letting under-eye and temple skin cradle the socket
    edist_ell = eye_ellipse_dist(pix_wx, pix_wy)
    ell_gate = smoothstep(0.75, 1.05, edist_ell)
    edist_node, _ = eye_tree.query(np.column_stack([pix_wx, pix_wy]))
    node_gate = smoothstep(0.016, 0.026, edist_node)
    mask_rho = rho[mask_ys, mask_xs] * ell_gate * node_gate
    probs = mask_rho / mask_rho.sum()

    n_free = TARGET_DARK_NODES - n_eye
    chosen = rng.choice(len(mask_ys), size=n_free, replace=False, p=probs)
    free_pts = np.column_stack([mask_xs[chosen], mask_ys[chosen]]).astype(float)
    free_pts += rng.uniform(-0.3, 0.3, size=free_pts.shape)
    pts = np.vstack([eye_pts, free_pts])

    for _ in range(LLOYD_ITERATIONS):
        _, labels = cKDTree(pts).query(pix_coords, workers=-1)
        w_sum = np.bincount(labels, weights=mask_rho, minlength=TARGET_DARK_NODES)
        x_sum = np.bincount(
            labels, weights=mask_rho * pix_coords[:, 0], minlength=TARGET_DARK_NODES
        )
        y_sum = np.bincount(
            labels, weights=mask_rho * pix_coords[:, 1], minlength=TARGET_DARK_NODES
        )
        free_valid = w_sum[n_eye:] > 1e-12
        pts[n_eye:][free_valid, 0] = x_sum[n_eye:][free_valid] / w_sum[n_eye:][free_valid]
        pts[n_eye:][free_valid, 1] = y_sum[n_eye:][free_valid] / w_sum[n_eye:][free_valid]
        if not np.all(free_valid):
            missing = np.where(~free_valid)[0] + n_eye
            ridx = rng.choice(len(mask_ys), size=len(missing), p=probs)
            pts[missing, 0] = mask_xs[ridx]
            pts[missing, 1] = mask_ys[ridx]

    free_slice = pts[n_eye:]
    ix = np.clip(np.round(free_slice[:, 0]).astype(int), 0, gw - 1)
    iy = np.clip(np.round(free_slice[:, 1]).astype(int), 0, gh - 1)
    outside = ~grid_mask[iy, ix]
    if np.any(outside):
        _, nidx = distance_transform_edt(~grid_mask, return_indices=True)
        free_slice[outside, 0] = nidx[1, iy[outside], ix[outside]]
        free_slice[outside, 1] = nidx[0, iy[outside], ix[outside]]

    free_wx = gx_min + free_slice[:, 0] / (gw - 1) * (gx_max - gx_min)
    free_wy = gy_max - free_slice[:, 1] / (gh - 1) * (gy_max - gy_min)

    # Reject only free Voronoi points genuinely inside the eye opening
    f_ell = eye_ellipse_dist(free_wx, free_wy)
    f_node, _ = eye_tree.query(np.column_stack([free_wx, free_wy]))
    keep = (f_ell >= 0.88) & (f_node >= 0.020)
    free_slice = free_slice[keep]
    free_wx = free_wx[keep]
    free_wy = free_wy[keep]

    node_tone = map_coordinates(
        tone_eff, [free_slice[:, 1], free_slice[:, 0]], order=1, mode="nearest"
    )
    t_p2, t_p95 = np.percentile(node_tone, [2.0, 95.0])
    w_norm = np.clip((node_tone - t_p2) / max(1e-6, t_p95 - t_p2), 0.0, 1.0)
    free_w = np.round(0.06 + 0.94 * (w_norm**1.15), 3)

    # Taper max weight across the brow/glabella band so the brow stays subordinate to the eye
    brow_zone = np.hypot((free_wx - (-0.075)) / 0.165, (free_wy - 0.495) / 0.056)
    brow_blend = 1.0 - smoothstep(0.40, 1.25, brow_zone)
    brow_cap = 0.26 + 0.18 * np.exp(-(((free_wx + 0.050) / 0.105) ** 2))
    free_w = np.round(free_w * (1.0 - brow_blend) + np.minimum(free_w, brow_cap) * brow_blend, 3)

    node_z_rel = 0.065 + (0.163 - 0.065) * map_coordinates(
        l_rel_norm, [free_slice[:, 1], free_slice[:, 0]], order=1, mode="nearest"
    )
    odist, oidx = outline_tree.query(np.column_stack([free_wx, free_wy]))
    blend = np.clip(odist / 0.14, 0.0, 1.0)
    free_z = np.round(blend * node_z_rel + (1.0 - blend) * np.maximum(0.065, outline[oidx, 2]), 4)

    pts_final = np.vstack([eye_pts, free_slice])
    wx = np.concatenate([eye_arr[:, 0], free_wx])
    wy = np.concatenate([eye_arr[:, 1], free_wy])
    z_vals = np.concatenate([eye_arr[:, 2], free_z])
    w_vals = np.concatenate([eye_arr[:, 3], free_w])

    nodes_out = [
        [round(float(x), 4), round(float(y), 4), round(float(z), 4), round(float(wv), 3)]
        for x, y, z, wv in zip(wx, wy, z_vals, w_vals, strict=True)
    ]

    tri = Delaunay(np.column_stack([wx, wy]))
    edge_set = set()
    for simplex in tri.simplices:
        for a, b in ((0, 1), (1, 2), (2, 0)):
            u, v = int(simplex[a]), int(simplex[b])
            edge_set.add((min(u, v), max(u, v)))

    edges_out: list[list[float]] = [list(e) for e in eye_edges]
    for u, v in sorted(edge_set):
        if u < n_eye and v < n_eye:
            continue
        el = float(np.hypot(wx[u] - wx[v], wy[u] - wy[v]))
        if el > 0.068:
            continue
        mx_px = int(np.clip(round(0.5 * (pts_final[u, 0] + pts_final[v, 0])), 0, gw - 1))
        my_px = int(np.clip(round(0.5 * (pts_final[u, 1] + pts_final[v, 1])), 0, gh - 1))
        if not grid_mask[my_px, mx_px]:
            continue
        # Do not let bridge edges slice across the eye interior or form bright spokes
        mw_x = 0.5 * float(wx[u] + wx[v])
        mw_y = 0.5 * float(wy[u] + wy[v])
        is_bridge = (u < n_eye) != (v < n_eye)
        if is_bridge:
            if el > 0.056 or float(eye_ellipse_dist(mw_x, mw_y)) < 0.84:
                continue
            free_idx = v if u < n_eye else u
            if float(w_vals[free_idx]) < 0.12 and el > 0.044:
                continue
        is_brow_ray = (
            u >= n_eye
            and v >= n_eye
            and (
                (0.46 <= wy[u] <= 0.545 and wy[v] > 0.55 and w_vals[v] < 0.14)
                or (0.46 <= wy[v] <= 0.545 and wy[u] > 0.55 and w_vals[u] < 0.14)
            )
        )
        feature = 0.5 * float(w_vals[u] + w_vals[v])
        if el > 0.075 and feature < 0.20:
            continue
        alpha = float(np.clip(0.64 - 8.8 * el + 0.36 * feature, 0.10, 0.88))
        if is_bridge:
            feature = min(feature, 0.32)
            alpha = min(alpha, 0.12)
        elif is_brow_ray:
            feature = min(feature, 0.24)
            alpha = min(alpha, 0.11)
        elif -0.22 <= mw_x <= 0.15 and 0.435 <= mw_y <= 0.545:
            feature = min(feature, 0.44)
            alpha = min(alpha, 0.28)
        edges_out.append([u, v, round(alpha, 3), round(feature, 3)])

    # Iteratively prune isolated specks, 2-node sticks, socket floaters, and upper-right spurs
    while True:
        adj: list[list[int]] = [[] for _ in range(len(nodes_out))]
        for e in edges_out:
            eu, ev = int(e[0]), int(e[1])
            adj[eu].append(ev)
            adj[ev].append(eu)
        visited = [False] * len(nodes_out)
        drop_nodes: set[int] = set()
        for start in range(len(nodes_out)):
            if visited[start]:
                continue
            stack = [start]
            comp: list[int] = []
            visited[start] = True
            while stack:
                cur = stack.pop()
                comp.append(cur)
                for nb in adj[cur]:
                    if not visited[nb]:
                        visited[nb] = True
                        stack.append(nb)
            if len(comp) <= 2 and all(i >= n_eye for i in comp):
                drop_nodes.update(comp)
        for i in range(n_eye, len(nodes_out)):
            nx, ny = nodes_out[i][0], nodes_out[i][1]
            if (
                -0.18 <= nx <= 0.22
                and 0.51 <= ny <= 0.65
                and w_vals[i] <= 0.09
                and len(adj[i]) <= 2
            ):
                drop_nodes.add(i)
            if (
                -0.16 <= nx <= 0.08
                and 0.29 <= ny <= 0.35
                and w_vals[i] <= 0.09
                and len(adj[i]) <= 2
            ):
                drop_nodes.add(i)
            if 0.09 <= nx <= 0.24 and 0.50 <= ny <= 0.66 and len(adj[i]) <= 1:
                drop_nodes.add(i)
        if not drop_nodes:
            break
        keep_order = [i for i in range(len(nodes_out)) if i not in drop_nodes]
        remap_clean = {old: new for new, old in enumerate(keep_order)}
        nodes_out = [nodes_out[i] for i in keep_order]
        edges_out = [
            [remap_clean[int(e[0])], remap_clean[int(e[1])], e[2], e[3]]
            for e in edges_out
            if int(e[0]) not in drop_nodes and int(e[1]) not in drop_nodes
        ]
        w_vals = w_vals[keep_order]
        z_vals = z_vals[keep_order]
    return nodes_out, edges_out, w_vals, z_vals


def build_enriched_light_mesh(
    ref_nodes: list[list[float]],
    ref_edges: list[list[float]],
    l_global: np.ndarray,
    grid_mask: np.ndarray,
    dist_from_edge: np.ndarray,
    l_rel_norm: np.ndarray,
    outline: np.ndarray,
    outline_tree: cKDTree,
    gx_min: float,
    gx_max: float,
    gy_min: float,
    gy_max: float,
    seed: int = 43,
) -> tuple[list[list[float]], list[list[float]], np.ndarray, int, int]:
    """Keep all Stitch nodes/edges intact and optionally graft midtone nodes in gaps."""
    gh, gw = grid_mask.shape
    base_nodes = [[float(v) for v in n] for n in ref_nodes]
    base_edges = [[int(e[0]), int(e[1]), float(e[2]), float(e[3])] for e in ref_edges]
    base_arr = np.array(base_nodes, dtype=float)
    if LIGHT_GRAFT_TARGET <= 0:
        return base_nodes, base_edges, base_arr[:, 3], 0, 0
    rng = np.random.default_rng(seed)

    n_base = len(base_nodes)
    base_tree = cKDTree(base_arr[:, :2])
    strong_mask = base_arr[:, 3] >= 0.55
    strong_tree = cKDTree(base_arr[strong_mask, :2])

    # Extract dark-side occlusion neighbors sitting 1-3 px adjacent to clean bright ridges
    l_smooth = gaussian_filter(l_global, sigma=1.2)
    l_base = gaussian_filter(l_smooth, sigma=5.0)
    l_local = np.clip(l_smooth - l_base, 0.0, 1.0)
    l_local_n = norm_pct(l_local, grid_mask, 40.0, 98.5)
    d_local_n = norm_pct(np.clip(l_base - l_smooth, 0.0, 1.0), grid_mask, 32.0, 98.5)

    gx = sobel(l_smooth, axis=1)
    gy = sobel(l_smooth, axis=0)
    gm = np.hypot(gx, gy)
    gx_n = gx / np.maximum(gm, 1e-10)
    gy_n = gy / np.maximum(gm, 1e-10)
    gm_n = norm_pct(gm, grid_mask, 28.0, 98.5)

    yy, xx = np.mgrid[0:gh, 0:gw].astype(float)
    up_ridge = np.zeros_like(l_global)
    for step in (1.4, 2.1, 2.8):
        up_ridge += map_coordinates(
            l_local_n, [yy + step * gy_n, xx + step * gx_n], order=1, mode="nearest"
        )
    up_ridge /= 3.0

    inner_fade = smoothstep(2.6, 5.2, dist_from_edge)
    occ_map = (up_ridge**0.9) * (d_local_n**0.75) * (0.35 + 0.65 * gm_n) * inner_fade
    occ_map = np.where(grid_mask, occ_map, 0.0)
    occ_p99 = float(np.percentile(occ_map[grid_mask], 99.0))
    if occ_p99 > 1e-6:
        occ_map = np.clip(occ_map / occ_p99, 0.0, 1.0)

    # Restrict strictly to Stitch's empty gaps, keeping the eye and open cheek clear
    wx_grid = gx_min + xx / (gw - 1) * (gx_max - gx_min)
    wy_grid = gy_max - yy / (gh - 1) * (gy_max - gy_min)
    flat_xy = np.column_stack([wx_grid.ravel(), wy_grid.ravel()])
    d_strong, _ = strong_tree.query(flat_xy)
    d_strong = d_strong.reshape(gh, gw)

    eye_clear = np.hypot((wx_grid - (-0.025)) / 0.21, (wy_grid - 0.405) / 0.125) >= 1.0
    cheek_clear = np.hypot((wx_grid - (-0.19)) / 0.18, (wy_grid - 0.12) / 0.16) >= 1.0
    allowed = (
        grid_mask
        & (dist_from_edge >= 3.0)
        & (d_strong > LIGHT_GRAFT_STRONG_GAP)
        & eye_clear
        & cheek_clear
        & (occ_map > 0.08)
    )

    cand_ys, cand_xs = np.where(allowed)
    if len(cand_ys) == 0:
        return base_nodes, base_edges, base_arr[:, 3], 0, 0

    cand_scores = occ_map[cand_ys, cand_xs]
    probs = cand_scores**1.35
    probs = probs / probs.sum()
    draw_order = rng.choice(len(cand_ys), size=len(cand_ys), replace=False, p=probs)

    graft_xy: list[tuple[float, float]] = []
    graft_px: list[tuple[float, float]] = []
    graft_str: list[float] = []
    min_self2 = LIGHT_GRAFT_MIN_SELF * LIGHT_GRAFT_MIN_SELF

    for idx in draw_order:
        if len(graft_xy) >= LIGHT_GRAFT_TARGET:
            break
        py_f = float(cand_ys[idx]) + float(rng.uniform(-0.35, 0.35))
        px_f = float(cand_xs[idx]) + float(rng.uniform(-0.35, 0.35))
        wx_f = gx_min + px_f / (gw - 1) * (gx_max - gx_min)
        wy_f = gy_max - py_f / (gh - 1) * (gy_max - gy_min)
        bdist, _ = base_tree.query([wx_f, wy_f])
        if bdist < LIGHT_GRAFT_MIN_STITCH:
            continue
        ok = True
        for ox, oy in graft_xy:
            dx = wx_f - ox
            dy = wy_f - oy
            if dx * dx + dy * dy < min_self2:
                ok = False
                break
        if ok:
            graft_xy.append((wx_f, wy_f))
            graft_px.append((py_f, px_f))
            graft_str.append(
                float(map_coordinates(occ_map, [[py_f], [px_f]], order=1, mode="nearest")[0])
            )

    n_graft = len(graft_xy)
    if n_graft == 0:
        return base_nodes, base_edges, base_arr[:, 3], 0, 0

    g_arr = np.array(graft_xy, dtype=float)
    g_px = np.array(graft_px, dtype=float)
    g_s = np.array(graft_str, dtype=float)
    sp10, sp95 = np.percentile(g_s, [10.0, 95.0])
    g_wn = np.clip((g_s - sp10) / max(1e-6, sp95 - sp10), 0.0, 1.0)
    g_w = np.round(0.24 + 0.28 * (g_wn**0.95), 3)

    g_z_rel = 0.065 + (0.163 - 0.065) * map_coordinates(
        l_rel_norm, [g_px[:, 0], g_px[:, 1]], order=1, mode="nearest"
    )
    odist, oidx = outline_tree.query(g_arr)
    blend = np.clip(odist / 0.14, 0.0, 1.0)
    g_z = np.round(blend * g_z_rel + (1.0 - blend) * np.maximum(0.065, outline[oidx, 2]), 4)

    nodes_out = list(base_nodes)
    for (x, y), z, wv in zip(graft_xy, g_z, g_w, strict=True):
        nodes_out.append([round(float(x), 4), round(float(y), 4), round(float(z), 4), float(wv)])

    all_xy = np.vstack([base_arr[:, :2], g_arr])
    all_w = np.concatenate([base_arr[:, 3], g_w])
    edge_set = {(min(e[0], e[1]), max(e[0], e[1])) for e in base_edges}
    edges_out = list(base_edges)
    added_edges = 0

    def try_add(u: int, v: int, alpha: float, feature: float) -> bool:
        nonlocal added_edges
        a, b = (u, v) if u < v else (v, u)
        if a == b or (a, b) in edge_set:
            return False
        mx_w = 0.5 * float(all_xy[a, 0] + all_xy[b, 0])
        my_w = 0.5 * float(all_xy[a, 1] + all_xy[b, 1])
        mx_p = int(np.clip(round((mx_w - gx_min) / (gx_max - gx_min) * (gw - 1)), 0, gw - 1))
        my_p = int(np.clip(round((gy_max - my_w) / (gy_max - gy_min) * (gh - 1)), 0, gh - 1))
        if not grid_mask[my_p, mx_p]:
            return False
        edge_set.add((a, b))
        edges_out.append([a, b, round(alpha, 3), round(feature, 3)])
        added_edges += 1
        return True

    # Connect graft nodes to nearby graft nodes (k <= 3, el <= 0.044)
    g_tree = cKDTree(g_arr)
    g_deg = [0] * n_graft
    kq = min(8, n_graft)
    gdists, gidxs = g_tree.query(g_arr, k=kq)
    for gi in range(n_graft):
        for el_raw, gj_raw in zip(gdists[gi][1:], gidxs[gi][1:], strict=True):
            if g_deg[gi] >= 3:
                break
            gj = int(gj_raw)
            el = float(el_raw)
            if el > 0.044 or g_deg[gj] >= 4:
                continue
            feat = 0.5 * float(g_w[gi] + g_w[gj])
            alpha = float(np.clip(0.36 - 6.2 * el + 0.18 * feat, 0.05, 0.38))
            if try_add(n_base + gi, n_base + gj, alpha, feat):
                g_deg[gi] += 1
                g_deg[gj] += 1

    # Soft bridges into nearby Stitch nodes (up to 2, preferring mid/low Stitch nodes)
    bdists, bidxs = base_tree.query(g_arr, k=min(6, n_base))
    for gi in range(n_graft):
        cands: list[tuple[float, int, float]] = []
        for el_raw, bi_raw in zip(bdists[gi], bidxs[gi], strict=True):
            bi = int(bi_raw)
            el = float(el_raw)
            if el > 0.048:
                continue
            bw = float(base_arr[bi, 3])
            score = el + (0.015 if bw >= 0.7 else 0.0)
            cands.append((score, bi, el))
        cands.sort()
        bridges = 0
        for _, bi, el in cands:
            if bridges >= 2:
                break
            feat = 0.5 * float(g_w[gi] + min(0.55, base_arr[bi, 3]))
            alpha = float(np.clip(0.24 - 4.0 * el + 0.12 * feat, 0.04, 0.24))
            if try_add(n_base + gi, bi, alpha, feat):
                bridges += 1

    return nodes_out, edges_out, all_w, n_graft, added_edges


def generate(
    image_path: str, ref_json_path: str, out_light_json_path: str, out_dark_json_path: str
) -> None:
    with open(ref_json_path, encoding="utf-8") as f:
        ref = json.load(f)

    outlines_raw = ref["outlines"]
    ref_nodes = ref["nodes"]
    ref_edges = ref["edges"]
    outline = np.array(outlines_raw[0], dtype=float)
    outline_tree = cKDTree(outline[:, :2])
    ox0, ox1 = float(outline[:, 0].min()), float(outline[:, 0].max())
    oy0, oy1 = float(outline[:, 1].min()), float(outline[:, 1].max())

    img = Image.open(image_path).convert("RGB")
    rgb = np.array(img, dtype=float)
    lum_raw = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    img_mask = binary_fill_holes(lum_raw > 10)

    _, nearest_idx = distance_transform_edt(~img_mask, return_indices=True)
    lum_filled = lum_raw[nearest_idx[0], nearest_idx[1]]

    tps_warp, best_iou = fit_landmark_tps(outline, img_mask)

    def sample_lum(gw: int, gh: int, x_min: float, x_max: float, y_min: float, y_max: float):
        o_gx = (outline[:, 0] - x_min) / (x_max - x_min) * (gw - 1)
        o_gy = (y_max - outline[:, 1]) / (y_max - y_min) * (gh - 1)
        m_img = Image.new("L", (gw, gh), 0)
        ImageDraw.Draw(m_img).polygon(list(zip(o_gx, o_gy, strict=True)), fill=255)
        g_mask = np.array(m_img) > 0

        gy_idx, gx_idx = np.mgrid[0:gh, 0:gw]
        wx_g = x_min + gx_idx / (gw - 1) * (x_max - x_min)
        wy_g = y_max - gy_idx / (gh - 1) * (y_max - y_min)
        mapped = tps_warp(np.column_stack([wx_g.ravel(), wy_g.ravel()]))
        px_g = mapped[:, 0].reshape(gh, gw)
        py_g = mapped[:, 1].reshape(gh, gw)
        lum_g = map_coordinates(lum_filled, [py_g, px_g], order=1, mode="nearest")
        return lum_g, g_mask

    gw, gh = 280, 408
    pad = 0.02
    gx_min, gx_max = ox0 - pad, ox1 + pad
    gy_min, gy_max = oy0 - pad, oy1 + pad
    lum_grid, grid_mask = sample_lum(gw, gh, gx_min, gx_max, gy_min, gy_max)
    dist_from_edge = distance_transform_edt(grid_mask)
    inner_fade = smoothstep(0.5, 2.5, dist_from_edge)

    l_global = norm_pct(lum_grid, grid_mask, 14, 97.5)
    l_smooth = gaussian_filter(l_global, sigma=1.1)
    l_base = gaussian_filter(l_smooth, sigma=5.0)

    l_broad = gaussian_filter(l_global, sigma=2.8)
    grad_broad = np.hypot(sobel(l_broad, axis=1), sobel(l_broad, axis=0))
    grad_broad_norm = norm_pct(grad_broad, grid_mask, 10, 96.0)
    flat_factor = smoothstep(0.06, 0.50, grad_broad_norm)

    grad = np.hypot(sobel(l_smooth, axis=1), sobel(l_smooth, axis=0))
    rim_band = np.exp(-(((dist_from_edge - 1.0) / 2.2) ** 2))

    # Shared un-inverted z-relief field
    l_relief = gaussian_filter(l_global, sigma=14.0)
    l_rel_in = l_relief[grid_mask]
    l_rel_norm = np.clip(
        (l_relief - l_rel_in.min()) / max(1e-6, l_rel_in.max() - l_rel_in.min()), 0.0, 1.0
    )

    # 1. Dark mode (highlight-weighted Voronoi + shared inverted Stitch eye cluster)
    l_global_eff = l_global * (0.52 + 0.48 * flat_factor)
    l_local = np.clip(l_smooth - l_base, 0.0, 1.0)
    l_local = np.clip(l_local / max(1e-6, np.percentile(l_local[grid_mask], 98.5)), 0.0, 1.0)
    grad_lit = grad * (0.28 + 0.72 * l_global) * inner_fade
    grad_lit_norm = np.clip(
        grad_lit / max(1e-6, np.percentile(grad_lit[grid_mask], 98.5)), 0.0, 1.0
    )
    tone_dark = 0.38 * (l_global_eff**1.55) + 0.36 * (l_local**1.1) + 0.26 * (grad_lit_norm**1.1)
    tone_dark = np.clip(tone_dark / max(1e-6, np.percentile(tone_dark[grid_mask], 99.0)), 0.0, 1.0)
    tone_dark = np.where(
        grid_mask, np.clip(tone_dark + 0.15 * rim_band * (l_global**1.15), 0.0, 1.0), 0.0
    )

    eye_nodes, eye_edges = extract_dark_eye_cluster(ref_nodes, ref_edges)
    dark_nodes, dark_edges, dark_w, dark_z = build_dark_voronoi_mesh(
        tone_dark,
        grid_mask,
        l_rel_norm,
        outline,
        outline_tree,
        gx_min,
        gx_max,
        gy_min,
        gy_max,
        eye_nodes,
        eye_edges,
        seed=42,
    )

    # 2. Light mode (pristine Stitch base + subordinate midtone occlusion-neighbor graft)
    light_nodes, light_edges, light_w, n_graft, n_graft_edges = build_enriched_light_mesh(
        ref_nodes,
        ref_edges,
        l_global,
        grid_mask,
        dist_from_edge,
        l_rel_norm,
        outline,
        outline_tree,
        gx_min,
        gx_max,
        gy_min,
        gy_max,
        seed=43,
    )

    light_out = {
        "outlines": outlines_raw,
        "nodes": light_nodes,
        "edges": light_edges,
    }
    dark_out = {
        "outlines": outlines_raw,
        "nodes": dark_nodes,
        "edges": dark_edges,
    }

    with open(out_light_json_path, "w", encoding="utf-8") as f:
        json.dump(light_out, f, separators=(",", ":"))
    with open(out_dark_json_path, "w", encoding="utf-8") as f:
        json.dump(dark_out, f, separators=(",", ":"))

    print(f"16-landmark TPS Alignment IoU={best_iou:.4f}")
    print(f"Dark eye cluster: {len(eye_nodes)} nodes, {len(eye_edges)} preserved edges")
    print(
        f"Wrote {out_light_json_path}: nodes={len(light_nodes)} (base={len(ref_nodes)}, "
        f"graft={n_graft}), edges={len(light_edges)} (+{n_graft_edges}), "
        f"w p[5,25,50,75,95]={np.percentile(light_w, [5, 25, 50, 75, 95]).round(3).tolist()}"
    )
    print(
        f"Wrote {out_dark_json_path}: nodes={len(dark_nodes)}, edges={len(dark_edges)}, "
        f"w p[5,25,50,75,95]={np.percentile(dark_w, [5, 25, 50, 75, 95]).round(3).tolist()}"
    )


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit(
            "Usage: generate-aurelius-sculpture.py "
            "<image> <ref_stitch_json> <out_light_json> <out_dark_json>"
        )
    generate(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4])
