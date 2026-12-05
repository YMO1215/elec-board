"""
Reclassify floor JSONs (assets/floors/*.json + index.json) without requiring original DWG/DXF files:

1. Vertical-riser zones (계단실, 엘리베이터, 엘리베이터홀, EPS실, PS실, EV기계실, ELEV.PIT):
   - Populates `floor["zones"]` from `tools/core_zones.py` along with nearby 입상/입하 riser notes.
   - Separates fixtures inside those zones out of floor branch circuits into `mode["zoneFx"]`.
2. Legend-box fake fixture cleanup:
   - Detects legend schedule boxes in `mode["g"]["lg"]` (호출표) and removes non-wired legend icons
     so `unlinked` only contains real physical fixtures.
3. Adjacent-label-first circuit classification + constrained row/wire recovery:
   - Priority 0: Visually verified per-floor overrides (`tools/floor_overrides.py`).
   - Priority 1: Closest kind-compatible adjacent circuit label (<= 2.3m light / 2.7m power),
     plus ultra-close (<= 1.2m) cross-kind fallback for cold-storage/tenant panels (e.g. CL103/CL113).
   - Priority 2: Unambiguous tight wire-component propagation (single circuit only, <= 45m span)
     and strict same-row interpolation between two fixtures of the same circuit & kind.
   - Priority 3: Existing wire-traced circuit fallback for unlabeled fixtures (non-outlier, kind-matched).
   - Merges switch-group suffixes (LA5a / LA5b -> LA5) into the breaker circuit.
4. Preserves all CAD wires in bgWn/bgWe/bgWp and rebuilds assets/floors/index.json.

Usage:
    python3 tools/reclassify_circuits.py                # all floors
    python3 tools/reclassify_circuits.py --floor B2     # single floor + index.json
"""

import argparse
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from core_zones import FLOOR_ZONES
from floor_overrides import FLOOR_OVERRIDES

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FLOORS_DIR = os.path.join(ROOT, "assets", "floors")
FLOORS = ["PIT", "B2", "B1", "1F", "2F", "3F", "4F", "5F", "6F", "RF"]

BLOCK_LABELS = {
    "nled40w": ("일반 LED 40W", "normal"),
    "eled40w": ("비상 LED 40W", "emerg"),
    "n-led100w": ("일반 LED 100W", "normal"),
    "e-led100w": ("비상 LED 100W", "emerg"),
    "n-led16w": ("일반 LED 16W", "normal"),
    "e-led16w": ("비상 LED 16W", "emerg"),
    "s-led10w": ("센서 LED 10W", "normal"),
    "fl32-2": ("일반 형광등 32W×2", "normal"),
    "fl32-2r": ("일반 형광등 32W×2", "normal"),
    "efl32-2": ("비상 형광등 32W×2", "emerg"),
    "efl32-2r": ("비상 형광등 32W×2", "emerg"),
    "efl32-2b": ("비상 방습등", "emerg"),
    "fl32-1": ("형광등 32W×1", "normal"),
    "fl28-1": ("형광등 28W×1", "normal"),
    "fl14-1": ("형광등 14W×1", "normal"),
    "fpl36-3": ("일반 FPL 36W×3", "normal"),
    "efpl": ("비상 FPL등", "emerg"),
    "efpl-1": ("비상 FPL등", "emerg"),
    "dnl": ("다운라이트", "normal"),
    "dl": ("다운라이트", "normal"),
    "ednl": ("비상 다운라이트", "emerg"),
    "e-dnl": ("비상 다운라이트", "emerg"),
    "cl-2": ("조경/직부등", "normal"),
    "il2-b": ("백열/직부등", "normal"),
    "il-b": ("직부등", "normal"),
    "eil-b": ("비상 직부등", "emerg"),
    "eil-1": ("비상 직부등", "emerg"),
    "exl": ("유도등", "emerg"),
    "light": ("일반 조명등", "normal"),
    "방습등(f)": ("방습등", "normal"),
    "볼라드": ("볼라드등", "normal"),
    "tfae": ("매입형 형광등", "normal"),
    "r1": ("1구 콘센트", "power"),
    "r2": ("2구 콘센트", "power"),
    "r3": ("방수 콘센트", "power"),
    "r4": ("4구 콘센트", "power"),
    "jb": ("정션박스", "power"),
    "fr2": ("바닥 콘센트", "power"),
    "wr2": ("방우 콘센트", "power"),
    "h1": ("전열기기", "power"),
}

EMERG_BLOCK_RE = re.compile(r"^(?:e-?led|efl|e-?dnl|e-?fpl|eil|exl|em)", re.I)
EMERG_CKT_RE = re.compile(r"^(?:LE[A-H]|RE[A-H]|PE[A-H]|EL[-A-Z0-9]|EM[-A-Z0-9])", re.I)
CORE_E_NORM_RE = re.compile(r"^LE[-]?\d+", re.I)
# Open floors where a same-kind label within 900mm of a fixture counts as its own tag across beam lines (see Priority 1).
OWN_TAG_FLOORS = {"B2", "B1", "1F", "3F"}
IGNORE_LABEL_RE = re.compile(
    r"^(?:PS\d+|M-\d+|W-\d+|TR\d+|C\d+|A\d+|S\d+|E\d+|F-\d+|B\d+F?|\d+F|H\d+|L\d|R\d|LCP|WP|SW|AV|TV|PDP|CCTV)$",
    re.I,
)
PROMOTE_CKT_RE = re.compile(
    r"^(?:L[A-H]|LE[A-H]|R[A-H]|RE[A-H]|P[A-H]|PE[A-H]|CL|CR|ER|PL|PR|HTP)[-]?[0-9]{1,3}(?:-\d{1,2})?[a-zA-Z]?$"
    r"|^(?:LE\d+-\d+|L\d+-\d+|R\d+-\d+)[a-zA-Z]?$"
)
SUFFIX_RE = re.compile(r"^(.+\d)([a-zA-Z])$")
FLOOR_TOKEN_RE = re.compile(r"\(\s*(PIT|RF|B\d+|\d+)\s*F?\s*\)\s*$", re.I)
PS_CORE_MAP = {"PS16": "A", "PS17": "B", "PS18": "C", "PS19": "D", "PS20": "E", "PS21": "F", "PS22": "G", "PS23": "H"}
RISER_TEXT_RE = re.compile(r"(?:PS1[6-9]|PS2[0-3]):E[a-d]|TO\s*:|입상|입하|\(\s*(?:B\d+|\d+|PIT|RF)F\s*\)", re.I)


def norm(s):
    u = re.sub(r"[\s\-_]", "", str(s or "").upper())
    u = re.sub(r"^([A-Z]+)0+(\d)", r"\1\2", u)
    return u


def target_floor_code(text):
    m = FLOOR_TOKEN_RE.search(text or "")
    if not m:
        return None
    t = m.group(1).upper()
    if t in ("PIT", "RF") or t.startswith("B"):
        return t
    return f"{int(t)}F"


def fixture_kind(bl, mode, old_kind=None):
    if mode == "power":
        return "power"
    info = BLOCK_LABELS.get((bl or "").lower())
    if info:
        return info[1]
    if EMERG_BLOCK_RE.match(bl or ""):
        return "emerg"
    if old_kind == "비상전등":
        return "emerg"
    return "normal"


def fixture_label(bl):
    info = BLOCK_LABELS.get((bl or "").lower())
    return info[0] if info else bl


def pt_in_rects(x, y, rects, pad=0.0):
    for r in rects:
        if r[0] - pad <= x <= r[2] + pad and r[1] - pad <= y <= r[3] + pad:
            return True
    return False


def dist_to_rects(x, y, rects):
    best = 1e18
    for x0, y0, x1, y1 in rects:
        dx = max(x0 - x, 0.0, x - x1)
        dy = max(y0 - y, 0.0, y - y1)
        d = math.hypot(dx, dy)
        if d < best:
            best = d
    return best


def pt_seg_dist2(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    if l2 < 1e-6:
        return (px - x1) ** 2 + (py - y1) ** 2
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    qx, qy = x1 + t * dx, y1 + t * dy
    return (px - qx) ** 2 + (py - qy) ** 2


def detect_legend_boxes(md):
    """Connected components of g.lg.s (호출표 frames) -> list of [x0, y0, x1, y1]."""
    lg = md.get("g", {}).get("lg", {}).get("s", [])
    if not lg:
        return []
    n = len(lg) // 4
    segs = [(lg[i], lg[i + 1], lg[i + 2], lg[i + 3]) for i in range(0, len(lg), 4)]
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    grid = defaultdict(list)
    C = 25.0
    for i, (x1, y1, x2, y2) in enumerate(segs):
        for x, y in ((x1, y1), (x2, y2)):
            gx, gy = int(x // C), int(y // C)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for j in grid.get((gx + dx, gy + dy), ()):
                        if find(i) != find(j):
                            ox1, oy1, ox2, oy2 = segs[j]
                            if min(math.hypot(x - ox1, y - oy1), math.hypot(x - ox2, y - oy2)) <= 15.0:
                                parent[find(i)] = find(j)
            grid[(gx, gy)].append(i)

    comps = defaultdict(list)
    for i in range(n):
        comps[find(i)].append(segs[i])
    boxes = []
    for cs in comps.values():
        if len(cs) < 4:
            continue
        xs = [v for s in cs for v in (s[0], s[2])]
        ys = [v for s in cs for v in (s[1], s[3])]
        w, h = max(xs) - min(xs), max(ys) - min(ys)
        if 30 <= w <= 950 and 20 <= h <= 650:
            boxes.append([min(xs) - 8, min(ys) - 8, max(xs) + 8, max(ys) + 8])
    return boxes


def build_wire_index(flat_wires, touch_w):
    """Build tight connected components of wire segments + spatial grid for point->comp lookup."""
    if not flat_wires:
        return [], {}, {}
    n = len(flat_wires) // 4
    segs = [(flat_wires[i], flat_wires[i + 1], flat_wires[i + 2], flat_wires[i + 3]) for i in range(0, len(flat_wires), 4)]
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    C = max(20.0, touch_w * 2.5)
    ep_grid = defaultdict(list)
    t2 = touch_w * touch_w
    for i, (x1, y1, x2, y2) in enumerate(segs):
        for x, y in ((x1, y1), (x2, y2)):
            gx, gy = int(x // C), int(y // C)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for j in ep_grid.get((gx + dx, gy + dy), ()):
                        if find(i) != find(j):
                            ox1, oy1, ox2, oy2 = segs[j]
                            if min((x - ox1) ** 2 + (y - oy1) ** 2, (x - ox2) ** 2 + (y - oy2) ** 2) <= t2:
                                parent[find(i)] = find(j)
            ep_grid[(gx, gy)].append(i)

    # Spatial grid of segments for fast fixture-to-wire lookup
    SC = 80.0
    seg_grid = defaultdict(list)
    comp_bounds = {}  # root -> [minx, miny, maxx, maxy]
    for i, (x1, y1, x2, y2) in enumerate(segs):
        r = find(i)
        if r not in comp_bounds:
            comp_bounds[r] = [min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)]
        else:
            b = comp_bounds[r]
            if x1 < b[0]: b[0] = x1
            if x2 < b[0]: b[0] = x2
            if y1 < b[1]: b[1] = y1
            if y2 < b[1]: b[1] = y2
            if x1 > b[2]: b[2] = x1
            if x2 > b[2]: b[2] = x2
            if y1 > b[3]: b[3] = y1
            if y2 > b[3]: b[3] = y2
        gx0, gx1 = int(min(x1, x2) // SC), int(max(x1, x2) // SC)
        gy0, gy1 = int(min(y1, y2) // SC), int(max(y1, y2) // SC)
        if (gx1 - gx0) * (gy1 - gy0) <= 64:
            for gx in range(gx0, gx1 + 1):
                for gy in range(gy0, gy1 + 1):
                    seg_grid[(gx, gy)].append((i, r))
    return segs, seg_grid, comp_bounds


def wire_comps_touching(x, y, segs, seg_grid, max_w, wall_grid=None):
    if not segs:
        return set()
    SC = 80.0
    gx, gy = int(x // SC), int(y // SC)
    rad = int(math.ceil(max_w / SC))
    m2 = max_w * max_w
    hits = set()
    for dx in range(-rad, rad + 1):
        for dy in range(-rad, rad + 1):
            for i, r in seg_grid.get((gx + dx, gy + dy), ()):
                if r in hits:
                    continue
                x1, y1, x2, y2 = segs[i]
                if pt_seg_dist2(x, y, x1, y1, x2, y2) <= m2:
                    if wall_grid:
                        # Closest point on segment
                        vx, vy = x2 - x1, y2 - y1
                        l2 = vx * vx + vy * vy
                        t = max(0.0, min(1.0, ((x - x1) * vx + (y - y1) * vy) / l2)) if l2 > 1e-6 else 0.0
                        qx, qy = x1 + t * vx, y1 + t * vy
                        if wall_crossings(x, y, qx, qy, wall_grid, stop_at=2) >= 2:
                            continue
                    hits.add(r)
    return hits


def build_panel_lookup(panels):
    by_norm = defaultdict(list)
    exact_panel_ckts = set()
    for p in panels:
        for r in p.get("rows", []):
            ckt = (r.get("ckt") or "").strip()
            if not ckt or ckt in ("분전반", "SP", "SPARE", "예비", "—"):
                continue
            exact_panel_ckts.add(ckt.upper())
            by_norm[norm(ckt)].append((p, r))
    return by_norm, exact_panel_ckts


def match_panel_row(ckt_id, mode, floor_code, by_norm):
    cands = by_norm.get(norm(ckt_id), [])
    if not cands:
        return None
    is_em = bool(EMERG_CKT_RE.match(ckt_id)) and not CORE_E_NORM_RE.match(ckt_id)
    want_pkind = "비상" if (mode == "light" and is_em) else "일반"

    def score(pr):
        p, r = pr
        sc = 0
        if p.get("floorCode") == floor_code:
            sc += 40
        if p.get("kind") == want_pkind:
            sc += 20
        ld = (r.get("load") or "").lower()
        if mode == "light" and any(k in ld for k in ("전등", "조명", "비상등", "유도등", "led")):
            sc += 10
        if mode == "power" and any(k in ld for k in ("전열", "콘센트", "히터", "동력", "방열")):
            sc += 10
        return sc

    return sorted(cands, key=score, reverse=True)[0]


def base_circuit_id(raw_label, exact_panel_ckts):
    s = raw_label.strip()
    su = s.upper()
    if su in exact_panel_ckts:
        return re.sub(r"^([A-Z]+)0+(\d)", r"\1\2", s)
    m = SUFFIX_RE.match(s)
    res = m.group(1) if m else s
    return re.sub(r"^([A-Z]+)0+(\d)", r"\1\2", res)


def ckt_text_kind(label, mode, floor_code, by_norm):
    if mode == "power":
        return "power"
    if EMERG_CKT_RE.match(label) and not CORE_E_NORM_RE.match(label):
        return "emerg"
    if re.match(r"^E\d+$", label, re.I):
        return "emerg"
    hit = match_panel_row(label, mode, floor_code, by_norm)
    if hit and hit[0].get("kind") == "비상" and not re.match(r"^L[A-H]\d", label, re.I):
        return "emerg"
    return "normal"


def build_zones(floor_data, floor_code):
    raw_zones = FLOOR_ZONES.get(floor_code, [])
    all_tx = floor_data["light"].get("tx", []) + floor_data["power"].get("tx", [])
    all_rise = floor_data["light"].get("rise", []) + floor_data["power"].get("rise", [])

    zones = []
    for zid, core, kind, name, rects in raw_zones:
        risers = set()
        for t in all_tx:
            txt = t[3].strip()
            if not RISER_TEXT_RE.search(txt):
                continue
            m_ps = re.search(r"(PS1[6-9]|PS2[0-3]):E[a-d]", txt)
            if m_ps and core != "외곽" and PS_CORE_MAP.get(m_ps.group(1)) != core:
                continue
            if dist_to_rects(t[0], t[1], rects) <= 75:
                risers.add(txt)
        for rm in all_rise:
            if dist_to_rects(rm[0], rm[1], rects) <= 85:
                for n in rm[2] or []:
                    m_ps = re.search(r"(PS1[6-9]|PS2[0-3]):E[a-d]", n)
                    if m_ps and core != "외곽" and PS_CORE_MAP.get(m_ps.group(1)) != core:
                        continue
                    risers.add(n)
        riser_list = sorted(risers)
        tfloor = next((target_floor_code(n) for n in riser_list if target_floor_code(n)), None)
        if not tfloor and any("B2" in n for n in riser_list):
            tfloor = "B2"
        best_r = max(rects, key=lambda r: (r[2] - r[0]) * (r[3] - r[1]))
        cx = round((best_r[0] + best_r[2]) / 2, 1)
        cy = round((best_r[1] + best_r[3]) / 2, 1)
        zones.append({
            "id": zid,
            "core": core,
            "kind": kind,
            "name": name,
            "rects": rects,
            "x": cx,
            "y": cy,
            "risers": riser_list,
            "targetFloor": tfloor,
            "lightN": 0,
            "powerN": 0,
        })
    return zones


def build_wall_grid(arch_segs, min_len_w, cell=200.0):
    grid = defaultdict(list)
    if not arch_segs:
        return grid
    for i in range(0, len(arch_segs), 4):
        x1, y1, x2, y2 = arch_segs[i], arch_segs[i + 1], arch_segs[i + 2], arch_segs[i + 3]
        if math.hypot(x2 - x1, y2 - y1) < min_len_w:
            continue
        seg = (x1, y1, x2, y2)
        gx0, gx1 = int(min(x1, x2) // cell), int(max(x1, x2) // cell)
        gy0, gy1 = int(min(y1, y2) // cell), int(max(y1, y2) // cell)
        for gx in range(gx0, gx1 + 1):
            for gy in range(gy0, gy1 + 1):
                grid[(gx, gy)].append(seg)
    return grid


def _segs_intersect(ax, ay, bx, by, cx, cy, dx, dy):
    def ccw(p1x, p1y, p2x, p2y, p3x, p3y):
        return (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x)
    return (
        ccw(ax, ay, cx, cy, dx, dy) != ccw(bx, by, cx, cy, dx, dy)
        and ccw(ax, ay, bx, by, cx, cy) != ccw(ax, ay, bx, by, dx, dy)
    )


def wall_crossings(ax, ay, bx, by, wall_grid, cell=200.0, stop_at=2):
    if not wall_grid:
        return 0
    gx0, gx1 = int(min(ax, bx) // cell), int(max(ax, bx) // cell)
    gy0, gy1 = int(min(ay, by) // cell), int(max(ay, by) // cell)
    seen = set()
    cnt = 0
    for gx in range(gx0, gx1 + 1):
        for gy in range(gy0, gy1 + 1):
            for seg in wall_grid.get((gx, gy), ()):
                if seg in seen:
                    continue
                seen.add(seg)
                if _segs_intersect(ax, ay, bx, by, seg[0], seg[1], seg[2], seg[3]):
                    cnt += 1
                    if cnt >= stop_at:
                        return cnt
    return cnt


def find_octagon_lights(md, mm, fixtures):
    """
    Downlights that exist in the drawing only as loose linework: a double octagon with an "L" tag at its upper right
    (restrooms and tenant rooms on 2F/4F/5F/6F — 262 of them at cad13). Where the same symbol carries a block it is a
    `dnl`, so the bare ones are recovered as `dnl` too. Without this they are background lines: not clickable, never
    part of a circuit. Returns the centres [(x, y)] of octagons that have no fixture yet (so a second run adds nothing).

    The "L" text alone is NOT enough — on B2/B1 the same letter tags raceway runs — so the 16 short segments of the
    two octagons (object type `mk`/`fx`) must be there, all within 330mm of where the symbol centre should be
    (text insertion point - 250mm in x, + 205mm in y).
    """
    cell = 20.0
    grid = defaultdict(list)
    for cat in ("mk", "fx"):
        s = (md.get("g") or {}).get(cat, {}).get("s", [])
        for i in range(0, len(s) - 3, 4):
            grid[(int((s[i] + s[i + 2]) / 2 // cell), int((s[i + 1] + s[i + 3]) / 2 // cell))].append((s[i], s[i + 1], s[i + 2], s[i + 3]))
    if not grid:
        return []
    fgrid = defaultdict(list)
    for f in fixtures:
        fgrid[(int(f[0] // cell), int(f[1] // cell))].append((f[0], f[1]))
    r = 330.0 / mm
    near_fx = 200.0 / mm
    out = []
    for t in md.get("tx", []):
        if str(t[3]).strip() != "L":
            continue
        cx, cy = t[0] - 250.0 / mm, t[1] + 205.0 / mm
        segs = []
        for gx in range(int((cx - r) // cell), int((cx + r) // cell) + 1):
            for gy in range(int((cy - r) // cell), int((cy + r) // cell) + 1):
                for sg in grid.get((gx, gy), ()):
                    if math.hypot(sg[0] - cx, sg[1] - cy) <= r and math.hypot(sg[2] - cx, sg[3] - cy) <= r:
                        segs.append(sg)
        if len(segs) < 14:
            continue
        px = sum(sg[0] + sg[2] for sg in segs) / (2 * len(segs))
        py = sum(sg[1] + sg[3] for sg in segs) / (2 * len(segs))
        taken = False
        for gx in range(int((px - near_fx) // cell), int((px + near_fx) // cell) + 1):
            for gy in range(int((py - near_fx) // cell), int((py + near_fx) // cell) + 1):
                if any(math.hypot(fx - px, fy - py) <= near_fx for fx, fy in fgrid.get((gx, gy), ())):
                    taken = True
        if taken or any(math.hypot(ox - px, oy - py) <= near_fx for ox, oy in out):
            continue
        out.append((round(px, 1), round(py, 1)))
    return out


def reclassify_mode(floor_data, floor_code, mode, zones, by_norm, exact_panel_ckts, wall_grid=None):
    md = floor_data[mode]
    mm = floor_data.get("mm") or 33.0
    ov = FLOOR_OVERRIDES.get(floor_code, {}).get(mode, {})
    extra_labels = {s.upper() for s in ov.get("extra_ckt_labels", set())}
    ignore_labels = {s.upper() for s in ov.get("ignore_labels", set())}
    box_assigns = ov.get("box_assign", [])
    box_label_assigns = ov.get("box_label_assign", [])
    box_unlinks = ov.get("box_unlink", [])
    extra_lg_boxes = ov.get("drop_legend_boxes", [])

    # 1. Gather ALL existing fixtures + merge any circuit wires into bgW*
    old_ckt_meta = {}
    all_fixtures = []  # (x, y, bl, rot, sx, sy, old_ckt_id, old_kind)
    old_wires_by_kind = {"normal": [], "emerg": [], "power": []}
    for c in md.get("circuits", []):
        old_ckt_meta[c["id"]] = c
        k = "power" if mode == "power" else ("emerg" if c.get("kind") == "비상전등" else "normal")
        if c.get("w"):
            old_wires_by_kind[k].extend(c["w"])
        for fx in c.get("fx", []):
            rot = fx[3] if len(fx) > 3 else 0
            sx = fx[4] if len(fx) > 4 else 1
            sy = fx[5] if len(fx) > 5 else 1
            all_fixtures.append((fx[0], fx[1], fx[2], rot, sx, sy, c["id"], c.get("kind")))
    for u in md.get("unlinked", []):
        rot = u[3] if len(u) > 3 else 0
        sx = u[6] if len(u) > 6 else 1
        sy = u[7] if len(u) > 7 else 1
        ok = "비상전등" if (len(u) > 5 and u[5] == 1) else ("전열" if mode == "power" else "일반전등")
        all_fixtures.append((u[0], u[1], u[2], rot, sx, sy, None, ok))
    for zf in md.get("zoneFx", []):
        rot = zf[3] if len(zf) > 3 else 0
        sx = zf[7] if len(zf) > 7 else 1
        sy = zf[8] if len(zf) > 8 else 1
        ok = "비상전등" if (len(zf) > 5 and zf[5] == 1) else ("전열" if mode == "power" else "일반전등")
        all_fixtures.append((zf[0], zf[1], zf[2], rot, sx, sy, None, ok))

    # 1b. Recover downlights drawn as loose linework (double octagon + "L" tag) that carry no block (see the function)
    recovered_oct = 0
    if mode == "light" and "dnl" in (floor_data.get("blocks") or {}):
        for ox, oy in find_octagon_lights(md, mm, all_fixtures):
            all_fixtures.append((ox, oy, "dnl", 0, 1, 1, None, "일반전등"))
            recovered_oct += 1
        if recovered_oct:
            print(f"{floor_code:4s} light | recovered {recovered_oct} bare octagon downlights (L tag) as dnl")

    if old_wires_by_kind["normal"]:
        md["bgWn"] = (md.get("bgWn") or []) + old_wires_by_kind["normal"]
    if old_wires_by_kind["emerg"]:
        md["bgWe"] = (md.get("bgWe") or []) + old_wires_by_kind["emerg"]
    if old_wires_by_kind["power"]:
        md["bgWp"] = (md.get("bgWp") or []) + old_wires_by_kind["power"]

    # Build tight wire indices per kind
    # A 1200mm fluorescent bar (fl32-2/efl32-2/nled40w) attaches wires at its ends (~600mm from center),
    # so 700mm catches end-wired fixtures cleanly without jumping across adjacent rows (>=1800mm apart).
    wire_touch_w = 320.0 / mm
    fx_wire_w = 700.0 / mm
    wire_idx = {
        "normal": build_wire_index(md.get("bgWn", []), wire_touch_w),
        "emerg": build_wire_index(md.get("bgWe", []), wire_touch_w),
        "power": build_wire_index(md.get("bgWp", []), wire_touch_w),
    }

    # 2. Detect legend boxes (g.lg) to drop fake non-wired legend symbols
    lg_boxes = detect_legend_boxes(md) + list(extra_lg_boxes)

    # 3. Identify circuit texts in md["tx"]
    tx_list = md.get("tx", [])
    callout_anchors = []
    for t in tx_list:
        s = t[3].strip()
        if re.search(r"CONTROL\s*NO|^PS\d{1,2}$|^\(PS\d+", s, re.I):
            callout_anchors.append((t[0], t[1]))

    ckt_texts = []  # [idx, x, y, raw_str, base_id, kind, is_callout]
    for idx, t in enumerate(tx_list):
        s = t[3].strip()
        su = s.upper()
        cls = t[4] if len(t) > 4 else 0
        if cls == 2 or su in ignore_labels:
            continue
        is_ckt = False
        if su in extra_labels:
            is_ckt = True
        elif cls == 1:
            is_ckt = True
        elif len(s) >= 3 and not IGNORE_LABEL_RE.match(s) and PROMOTE_CKT_RE.match(s):
            is_ckt = True
        if is_ckt:
            if len(t) < 5:
                while len(t) < 4:
                    t.append(0)
                t.append(1)
            else:
                t[4] = 1
            bid = base_circuit_id(s, exact_panel_ckts)
            tkind = ckt_text_kind(bid, mode, floor_code, by_norm)
            ckt_texts.append([idx, t[0], t[1], s, bid, tkind, False])

    # Mark stacked callout lists under CONTROL NO / PSxx
    r_anchor = 2200.0 / mm
    r_stack_x = 550.0 / mm
    r_stack_y = 950.0 / mm
    for i, ct in enumerate(ckt_texts):
        _, x, y, _, _, _, _ = ct
        if not any(abs(x - ax) <= r_anchor and abs(y - ay) <= r_anchor for ax, ay in callout_anchors):
            continue
        if any(
            i != j and abs(x - ot[1]) <= r_stack_x and 4.0 <= abs(y - ot[2]) <= r_stack_y
            for j, ot in enumerate(ckt_texts)
        ):
            ct[6] = True

    direct_cands = [ct for ct in ckt_texts if not ct[6]]

    # 4. Separate vertical-riser zone fixtures & drop fake legend-box symbols
    zone_fx = []
    floor_fixtures = []
    dropped_legend = 0
    for item in all_fixtures:
        x, y, bl, rot, sx, sy, old_ckt, old_kind = item
        fk = fixture_kind(bl, mode, old_kind)
        # Drop fake legend icons inside g.lg boxes (only when NOT touching any electrical wire!)
        if lg_boxes and pt_in_rects(x, y, lg_boxes, pad=4.0):
            segs, sgrid, _ = wire_idx[fk]
            if not wire_comps_touching(x, y, segs, sgrid, fx_wire_w):
                dropped_legend += 1
                continue
        # Separate vertical-riser zone fixtures
        hit_zone = None
        for z in zones:
            if pt_in_rects(x, y, z["rects"], pad=4.0):
                hit_zone = z
                break
        if hit_zone is not None:
            kcode = 1 if fk == "emerg" else (2 if fk == "power" else 0)
            rec = [x, y, bl, rot, fixture_label(bl), kcode, hit_zone["id"]]
            if sx != 1 or sy != 1:
                rec.extend([sx, sy])
            zone_fx.append(rec)
            if mode == "light":
                hit_zone["lightN"] += 1
            else:
                hit_zone["powerN"] += 1
        else:
            floor_fixtures.append(item)

    # 5. Classify non-zone fixtures
    r_direct_mm = 2350.0 if mode == "light" else 3400.0
    r_direct = r_direct_mm / mm
    r_ultraclose = 1250.0 / mm

    CELL = 250.0
    cand_grid = defaultdict(list)
    for ct in direct_cands:
        cand_grid[(int(ct[1] // CELL), int(ct[2] // CELL))].append(ct)
    rad_cells = int(math.ceil(r_direct / CELL)) + 1

    assigned = {}  # fi -> (base_id, raw_label, source)

    # Priority 0: Visually verified box_assign & box_label_assign overrides
    # A box is a rectangle around a room, and corridor rows run right along room walls: a corridor light inside the
    # rectangle used to be forced onto the room's circuit (5F: the LD1a/LD1b corridor column beside 화장실 LD2 blinked
    # with the restroom). So a fixture whose OWN tag — nearest same-kind circuit label within 1150mm, no wall between —
    # names another circuit is left to the label rules below instead ("기호 옆 명칭 최우선").
    r_own_tag = 1150.0 / mm
    own_cells = int(math.ceil(r_own_tag / CELL)) + 1

    def own_tag_of(x, y, fk):
        best_d, best_ct = r_own_tag, None
        gx, gy = int(x // CELL), int(y // CELL)
        for dx_c in range(-own_cells, own_cells + 1):
            for dy_c in range(-own_cells, own_cells + 1):
                for ct in cand_grid.get((gx + dx_c, gy + dy_c), ()):
                    if ct[5] != fk:
                        continue
                    d = math.hypot(ct[1] - x, ct[2] - y)
                    if d <= best_d:
                        best_d, best_ct = d, ct
        return best_ct

    box_yield = 0
    for fi, item in enumerate(floor_fixtures):
        x, y, bl, _, _, _, _, old_kind = item
        fk = fixture_kind(bl, mode, old_kind)
        for rect, ckt_id, kf in box_assigns:
            if kf and kf != fk:
                continue
            if rect[0] <= x <= rect[2] and rect[1] <= y <= rect[3]:
                tag = own_tag_of(x, y, fk)
                # ... and only when no wall line lies between the fixture and that tag: a corridor tag sitting just outside a
                # room wall is often the nearest label of a light INSIDE the room (6F 화장실 LD4: its first downlight is
                # 1.06m from the corridor's LD1a). Corridor strips behind a wall line are pinned with their own box instead.
                if (tag is not None and norm(tag[4]) != norm(base_circuit_id(ckt_id, exact_panel_ckts))
                        and (not wall_grid or wall_crossings(x, y, tag[1], tag[2], wall_grid, stop_at=1) == 0)):
                    box_yield += 1
                    break  # its own tag says otherwise: no override, the label rules decide
                assigned[fi] = (ckt_id, ckt_id, "override")
                break
        if fi not in assigned and box_label_assigns:
            for rect, label_map in box_label_assigns:
                if rect[0] <= x <= rect[2] and rect[1] <= y <= rect[3]:
                    # Find closest short switch label inside this room (<= 2.6m)
                    best_lbl = None
                    best_d = 2600.0 / mm
                    for t in tx_list:
                        s = t[3].strip()
                        if s in label_map:
                            d = math.hypot(t[0] - x, t[1] - y)
                            if d < best_d:
                                best_d = d
                                best_lbl = s
                    if best_lbl is not None:
                        cid = label_map[best_lbl]
                        assigned[fi] = (cid, cid, "override")
                    break

    # Priority 1: Direct adjacent circuit label (strictly wall-aware for lighting!)
    # Precompute wire components touching each candidate label to prevent doorway/wall leaks
    ct_comps = {}
    if mode == "light":
        lbl_wire_w = 900.0 / mm
        for ct in direct_cands:
            segs_k, sgrid_k, _ = wire_idx[ct[5]]
            ct_comps[ct[0]] = wire_comps_touching(ct[1], ct[2], segs_k, sgrid_k, lbl_wire_w)

    for fi, item in enumerate(floor_fixtures):
        if fi in assigned:
            continue
        x, y, bl, _, _, _, _, old_kind = item
        fk = fixture_kind(bl, mode, old_kind)
        fx_comps = None
        if mode == "light":
            segs_k, sgrid_k, _ = wire_idx[fk]
            fx_comps = wire_comps_touching(x, y, segs_k, sgrid_k, fx_wire_w)
        gx, gy = int(x // CELL), int(y // CELL)
        best = None
        best_score = r_direct
        best_any = None
        best_any_d = r_ultraclose
        for dx_c in range(-rad_cells, rad_cells + 1):
            for dy_c in range(-rad_cells, rad_cells + 1):
                for ct in cand_grid.get((gx + dx_c, gy + dy_c), ()):
                    dx = ct[1] - x
                    dy = ct[2] - y
                    d = math.hypot(dx, dy)
                    if d > r_direct:
                        continue
                    if mode == "light" and wall_grid:
                        lc = ct_comps.get(ct[0], ())
                        same_wire = bool(lc and fx_comps and not set(lc).isdisjoint(fx_comps))
                        wc = wall_crossings(x, y, ct[1], ct[2], wall_grid, stop_at=2)
                        # On compartmentalized multi-room floors (2F/4F/5F/6F), enforce strict wall + doorway guards.
                        # On open parking/auction floors (B2/B1/1F/3F), allow same-wire matches across ceiling beams
                        # while still blocking non-wired cross-wall leaks (corridor <-> restroom/warehouse/shop).
                        if floor_code in ("2F", "4F", "5F", "6F"):
                            if wc >= 2:
                                continue
                            if wc >= 1 and d * mm > 1350.0:
                                continue
                            if lc and not fx_comps and (d * mm > 1250.0 or wc >= 1):
                                continue
                            if lc and fx_comps and not same_wire and wc >= 1:
                                continue
                        else:
                            # A same-kind label practically on the fixture (<= 900mm) is that fixture's own tag, even
                            # when a ceiling-beam double line runs between them: the 1F auction-hall emergency rows
                            # carry LED1/LED2… ~630mm beside each eled40w, right across the beam line.
                            own_tag = floor_code in OWN_TAG_FLOORS and ct[5] == fk and d * mm <= 1250.0
                            if not same_wire and wc >= 2 and not own_tag:
                                continue
                            if lc and not fx_comps and d * mm > 1500.0 and wc >= 1:
                                continue
                            if lc and fx_comps and not same_wire and wc >= 1:
                                continue
                    if ct[5] == fk:
                        bias = 0.92 if (dx >= -15 and dy >= -20) else 1.0
                        if d * bias < best_score:
                            best_score = d * bias
                            best = ct
                    elif d <= best_any_d and re.match(r"^(?:CL|CR|L\d)", ct[4], re.I):
                        # Ultra-close cross-kind fallback for tenant/cold-storage emergency lights (e.g. CL103/CL113)
                        best_any_d = d
                        best_any = ct
        if best is not None:
            assigned[fi] = (best[4], best[3], "direct")
        elif best_any is not None:
            assigned[fi] = (best_any[4], best_any[3], "direct")

    # Priority 2a: Unambiguous tight wire-component propagation
    # Map each wire component (per kind) to the set of circuit IDs touching it via directly-assigned fixtures or ckt_texts
    for fk_key in (("power",) if mode == "power" else ("normal", "emerg")):
        segs, sgrid, cbounds = wire_idx[fk_key]
        if not segs:
            continue
        comp_ckts = defaultdict(set)
        wg_l = wall_grid if mode == "light" else None
        for fi, (bid, _, src) in assigned.items():
            item = floor_fixtures[fi]
            if fixture_kind(item[2], mode, item[7]) != fk_key:
                continue
            for r in wire_comps_touching(item[0], item[1], segs, sgrid, fx_wire_w, wg_l):
                comp_ckts[r].add(bid)
        # Also allow a direct non-callout circuit text touching a wire component (tight 800mm)
        tx_wire_w = 800.0 / mm
        for ct in direct_cands:
            if ct[5] != fk_key:
                continue
            for r in wire_comps_touching(ct[1], ct[2], segs, sgrid, tx_wire_w, wg_l):
                comp_ckts[r].add(ct[4])
        # For wire components with NO circuit yet, check homerun labels within 1.8m (e.g. doorway LE4..LE9/LD2..LD6)
        homerun_w = 1800.0 / mm
        homerun_ckts = defaultdict(set)
        for ct in direct_cands:
            if ct[5] != fk_key:
                continue
            for r in wire_comps_touching(ct[1], ct[2], segs, sgrid, homerun_w, wg_l):
                if r not in comp_ckts:
                    homerun_ckts[r].add(ct[4])
        for r, cset in homerun_ckts.items():
            if len(cset) == 1:
                comp_ckts[r].update(cset)
        # Propagate ONLY on single-circuit wire components with span <= 65m
        max_span_w = 65000.0 / mm
        for fi, item in enumerate(floor_fixtures):
            if fi in assigned:
                continue
            if fixture_kind(item[2], mode, item[7]) != fk_key:
                continue
            hits = wire_comps_touching(item[0], item[1], segs, sgrid, fx_wire_w, wg_l)
            cand_bids = set()
            for r in hits:
                b = cbounds.get(r)
                if b and math.hypot(b[2] - b[0], b[3] - b[1]) <= max_span_w:
                    cset = comp_ckts.get(r, set())
                    if len(cset) == 1:
                        cand_bids.update(cset)
            if len(cand_bids) == 1:
                bid = next(iter(cand_bids))
                assigned[fi] = (bid, bid, "wire")

    # Priority 2b: Strict same-row interpolation (straight auction-hall / parking rows)
    # Strictly wall-aware: never interpolate across architectural walls!
    row_tol = 420.0 / mm
    max_gap_w = 48000.0 / mm
    max_row_wc = 0 if (mode == "light" and floor_code in ("2F", "4F", "5F", "6F")) else (None if floor_code == "1F" else 1)
    by_kind_assigned = defaultdict(list)
    for fi, (bid, _, _) in assigned.items():
        it = floor_fixtures[fi]
        by_kind_assigned[fixture_kind(it[2], mode, it[7])].append((it[0], it[1], bid))

    for fi, item in enumerate(floor_fixtures):
        if fi in assigned:
            continue
        x, y, bl, _, _, _, _, old_kind = item
        fk = fixture_kind(bl, mode, old_kind)
        pts = by_kind_assigned.get(fk, ())
        if not pts:
            continue
        # Horizontal row check
        left = [p for p in pts if abs(p[1] - y) <= row_tol and 0 < x - p[0] <= max_gap_w]
        right = [p for p in pts if abs(p[1] - y) <= row_tol and 0 < p[0] - x <= max_gap_w]
        if left and right:
            nl = min(left, key=lambda p: x - p[0])
            nr = min(right, key=lambda p: p[0] - x)
            if nl[2] == nr[2] and (nr[0] - nl[0]) <= max_gap_w:
                if not wall_grid or max_row_wc is None or (
                    wall_crossings(nl[0], nl[1], x, y, wall_grid, stop_at=max_row_wc + 1) <= max_row_wc
                    and wall_crossings(x, y, nr[0], nr[1], wall_grid, stop_at=max_row_wc + 1) <= max_row_wc
                ):
                    assigned[fi] = (nl[2], nl[2], "row")
                    continue
        # Vertical column check
        up = [p for p in pts if abs(p[0] - x) <= row_tol and 0 < y - p[1] <= max_gap_w]
        dn = [p for p in pts if abs(p[0] - x) <= row_tol and 0 < p[1] - y <= max_gap_w]
        if up and dn:
            nu = min(up, key=lambda p: y - p[1])
            nd = min(dn, key=lambda p: p[1] - y)
            if nu[2] == nd[2] and (nd[1] - nu[1]) <= max_gap_w:
                if not wall_grid or max_row_wc is None or (
                    wall_crossings(nu[0], nu[1], x, y, wall_grid, stop_at=max_row_wc + 1) <= max_row_wc
                    and wall_crossings(x, y, nd[0], nd[1], wall_grid, stop_at=max_row_wc + 1) <= max_row_wc
                ):
                    assigned[fi] = (nu[2], nu[2], "row")
                    continue

    # Priority 3: Fallback to existing wire-traced circuit (kind-compatible & non-outlier)
    # Disabled on compartmentalized multi-room floors (2F/4F/5F/6F light) so stale fallback never leaks across rooms!
    use_fallback = not (mode == "light" and floor_code in ("2F", "4F", "5F", "6F"))
    max_fb_w = 9500.0 / mm
    fb_by_ckt = defaultdict(list)
    if use_fallback:
        for fi, item in enumerate(floor_fixtures):
            if fi in assigned:
                continue
            old_ckt = item[6]
            if not old_ckt:
                continue
            fk = fixture_kind(item[2], mode, item[7])
            old_base = base_circuit_id(old_ckt, exact_panel_ckts)
            if old_base.upper() in ignore_labels:
                continue
            if ckt_text_kind(old_base, mode, floor_code, by_norm) == fk:
                fb_by_ckt[old_base].append((fi, old_ckt))

    assigned_pts_by_ckt = defaultdict(list)
    for fi, (bid, _, _) in assigned.items():
        assigned_pts_by_ckt[bid].append((floor_fixtures[fi][0], floor_fixtures[fi][1]))

    for bid, items in fb_by_ckt.items():
        cluster = list(assigned_pts_by_ckt.get(bid, ()))
        if cluster:
            rem = list(items)
            for _ in range(3):
                added, next_rem = [], []
                for fi, raw_lbl in rem:
                    fx, fy = floor_fixtures[fi][0], floor_fixtures[fi][1]
                    ok_nb = False
                    for cx, cy in cluster:
                        if math.hypot(fx - cx, fy - cy) <= max_fb_w:
                            if mode != "light" or not wall_grid or wall_crossings(fx, fy, cx, cy, wall_grid, stop_at=2) < 2:
                                ok_nb = True
                                break
                    if ok_nb:
                        assigned[fi] = (bid, raw_lbl, "fallback")
                        added.append((fx, fy))
                    else:
                        next_rem.append((fi, raw_lbl))
                if not added:
                    break
                cluster.extend(added)
                rem = next_rem
        else:
            # Never keep wall-spanning unanchored fallback blobs on multi-room floors without a nearby circuit label
            if mode == "light" and floor_code in ("2F", "4F", "5F", "6F"):
                continue
            pts = [(floor_fixtures[fi][0], floor_fixtures[fi][1]) for fi, _ in items]
            if len(pts) <= 2:
                for fi, raw_lbl in items:
                    assigned[fi] = (bid, raw_lbl, "fallback")
            else:
                mx = sorted(p[0] for p in pts)[len(pts) // 2]
                my = sorted(p[1] for p in pts)[len(pts) // 2]
                for fi, raw_lbl in items:
                    fx, fy = floor_fixtures[fi][0], floor_fixtures[fi][1]
                    if math.hypot(fx - mx, fy - my) <= 18000.0 / mm:
                        assigned[fi] = (bid, raw_lbl, "fallback")

    # Apply visually verified box_unlink overrides (if any)
    if box_unlinks:
        for fi in list(assigned.keys()):
            x, y = floor_fixtures[fi][0], floor_fixtures[fi][1]
            bid = assigned[fi][0]
            for rect, target_ckt in box_unlinks:
                if target_ckt and norm(target_ckt) != norm(bid):
                    continue
                if rect[0] <= x <= rect[2] and rect[1] <= y <= rect[3]:
                    del assigned[fi]
                    break

    # Deduplicate AutoCAD exact-same-spot stacked blocks (<= 3.0 world units ≈ 10cm).
    # Keeps dual-circuit fixtures when both have DIFFERENT assigned circuits (e.g. fpl36-3 on LA1 + efpl on LEA1),
    # drops same-circuit duplicate copies, drops unlinked ghosts pasted under a linked fixture,
    # and collapses repeated unlinked copies stacked on the exact same coordinate.
    dedup_drop = set()
    kept_linked_pts = []  # (x, y, bid)
    for fi in sorted(assigned.keys()):
        x, y = floor_fixtures[fi][0], floor_fixtures[fi][1]
        bid = assigned[fi][0]
        if any(abs(x - kx) <= 3.0 and abs(y - ky) <= 3.0 and kb == bid for kx, ky, kb in kept_linked_pts):
            dedup_drop.add(fi)
        else:
            kept_linked_pts.append((x, y, bid))
    for fi in dedup_drop:
        del assigned[fi]
    kept_unlnk_pts = []
    for fi, item in enumerate(floor_fixtures):
        if fi in assigned or fi in dedup_drop:
            continue
        x, y = item[0], item[1]
        if any(abs(x - kx) <= 3.0 and abs(y - ky) <= 3.0 for kx, ky, _ in kept_linked_pts):
            dedup_drop.add(fi)
        elif any(abs(x - kx) <= 3.0 and abs(y - ky) <= 3.0 for kx, ky in kept_unlnk_pts):
            dedup_drop.add(fi)
        else:
            kept_unlnk_pts.append((x, y))

    # 6. Build final circuits & unlinked lists
    groups = defaultdict(list)
    src_counts = Counter()
    for fi, (bid, raw_lbl, src) in assigned.items():
        groups[bid].append((fi, raw_lbl))
        src_counts[src] += 1

    new_circuits = []
    for bid in sorted(groups.keys()):
        entries = groups[bid]
        if not entries:
            continue
        fxs = []
        sub_counts = Counter()
        aliases = set()
        type_counts = Counter()
        kind_votes = Counter()
        for fi, raw_lbl in entries:
            x, y, bl, rot, sx, sy, _, old_kind = floor_fixtures[fi]
            rec = [x, y, bl]
            if rot or sx != 1 or sy != 1:
                rec.append(rot)
            if sx != 1 or sy != 1:
                rec.extend([sx, sy])
            fxs.append(rec)
            type_counts[fixture_label(bl)] += 1
            kind_votes[fixture_kind(bl, mode, old_kind)] += 1
            if raw_lbl and norm(raw_lbl) != norm(bid):
                aliases.add(raw_lbl)
                sub_counts[raw_lbl] += 1
            elif raw_lbl:
                sub_counts[raw_lbl] += 1

        ckind_code = "power" if mode == "power" else (
            "emerg" if (ckt_text_kind(bid, mode, floor_code, by_norm) == "emerg" or kind_votes["emerg"] > kind_votes["normal"]) else "normal"
        )
        ckind = "전열" if mode == "power" else ("비상전등" if ckind_code == "emerg" else "일반전등")
        xs = sorted(f[0] for f in fxs)
        ys = sorted(f[1] for f in fxs)
        cx = round(xs[len(xs) // 2])
        cy = round(ys[len(ys) // 2])
        summary = ", ".join(f"{k} ×{v}" for k, v in type_counts.most_common(3))

        cobj = {
            "id": bid,
            "x": cx,
            "y": cy,
            "kind": ckind,
            "n": len(fxs),
            "sum": summary,
            "fx": fxs,
            "w": [],
        }
        if aliases:
            cobj["alias"] = sorted(aliases)
        if len(sub_counts) > 1:
            cobj["sub"] = dict(sorted(sub_counts.items()))

        hit = match_panel_row(bid, mode, floor_code, by_norm)
        if hit:
            p, r = hit
            cobj["panel"] = p["id"]
            cobj["pName"] = p["name"]
            cobj["pFloor"] = p.get("floor", "")
            cobj["pLoc"] = p.get("loc", "")
            cobj["pKind"] = p.get("kind", "")
            cobj["side"] = r.get("side", "")
            cobj["slot"] = r.get("slot", 0)
            if r.get("load"): cobj["load"] = r["load"]
            if r.get("spec"): cobj["spec"] = r["spec"]
            if r.get("model"): cobj["model"] = r["model"]
            if p.get("from"): cobj["from"] = p["from"]
        elif bid in old_ckt_meta:
            om = old_ckt_meta[bid]
            for k in ("panel", "pName", "pFloor", "pLoc", "pKind", "side", "slot", "load", "spec", "model", "from"):
                if k in om:
                    cobj[k] = om[k]

        new_circuits.append(cobj)

    new_unlinked = []
    for fi, item in enumerate(floor_fixtures):
        if fi in assigned or fi in dedup_drop:
            continue
        x, y, bl, rot, sx, sy, _, old_kind = item
        fk = fixture_kind(bl, mode, old_kind)
        kcode = 1 if fk == "emerg" else (2 if fk == "power" else 0)
        rec = [x, y, bl, rot, fixture_label(bl), kcode]
        if sx != 1 or sy != 1:
            rec.extend([sx, sy])
        new_unlinked.append(rec)

    md["circuits"] = new_circuits
    md["unlinked"] = new_unlinked
    md["zoneFx"] = zone_fx
    md["linkedFixtures"] = sum(c["n"] for c in new_circuits)
    md["unlinkedFixtures"] = len(new_unlinked)
    md["zoneFixtures"] = len(zone_fx)
    md["fixtures"] = md["linkedFixtures"] + md["unlinkedFixtures"] + md["zoneFixtures"]

    return {
        "ckts": len(new_circuits),
        "linked": md["linkedFixtures"],
        "direct": src_counts["direct"],
        "wire": src_counts["wire"],
        "row": src_counts["row"],
        "fallback": src_counts["fallback"],
        "override": src_counts["override"],
        "zone": len(zone_fx),
        "unlinked": len(new_unlinked),
        "legend_dropped": dropped_legend,
    }


def rebuild_index():
    floors_summary = []
    search_rows = []
    for code in FLOORS:
        p = os.path.join(FLOORS_DIR, f"{code}.json")
        if not os.path.exists(p):
            continue
        d = json.load(open(p, encoding="utf-8"))
        floors_summary.append({
            "code": d["code"],
            "name": d["name"],
            "lightCircuits": len(d["light"]["circuits"]),
            "powerCircuits": len(d["power"]["circuits"]),
            "panels": len(d.get("panels", [])),
            "zones": len(d.get("zones", [])),
        })
        for mode in ("light", "power"):
            for c in d[mode]["circuits"]:
                search_rows.append([
                    code,
                    mode,
                    c["id"],
                    c.get("pName", ""),
                    c.get("pFloor", ""),
                    c.get("side", ""),
                    c.get("slot", 0),
                    c.get("load", ""),
                ])
    idx_path = os.path.join(FLOORS_DIR, "index.json")
    with open(idx_path, "w", encoding="utf-8") as f:
        json.dump({"floors": floors_summary, "search": search_rows}, f, ensure_ascii=False, separators=(",", ":"))


def process_floor(code):
    path = os.path.join(FLOORS_DIR, f"{code}.json")
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    # Load architectural wall segments for ALL floors so corridor <-> restroom/room/shop leaks are blocked everywhere.
    wall_grid = None
    arch_path = os.path.join(FLOORS_DIR, f"{code}-arch.json")
    if os.path.exists(arch_path):
        with open(arch_path, encoding="utf-8") as af:
            arch_segs = json.load(af).get("s", [])
        mm = data.get("mm") or 33.0
        wall_grid = build_wall_grid(arch_segs, 350.0 / mm)
    by_norm, exact_panel_ckts = build_panel_lookup(data.get("panels", []))
    zones = build_zones(data, code)
    stats = {}
    for mode in ("light", "power"):
        st = reclassify_mode(data, code, mode, zones, by_norm, exact_panel_ckts, wall_grid=wall_grid)
        stats[mode] = st
        print(
            f"{code:4s} {mode:5s} | ckts={st['ckts']:3d} | linked={st['linked']:4d} "
            f"(dir={st['direct']:4d} wire={st['wire']:3d} row={st['row']:3d} fb={st['fallback']:3d} ov={st['override']:3d}) "
            f"| zone={st['zone']:3d} unlnk={st['unlinked']:4d} lg_drop={st['legend_dropped']:3d}"
        )
    data["zones"] = zones
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--floor", action="append", help="Specific floor code(s) to reclassify")
    args = ap.parse_args()
    targets = args.floor if args.floor else FLOORS
    for code in targets:
        process_floor(code)
    rebuild_index()
    print("Done.")


if __name__ == "__main__":
    main()
