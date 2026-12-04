"""
Build floor lighting/power WebP drawings and interactive circuit/panel JSON data
from the AutoCAD DWG/DXF drawings in C:\\Users\\samsung\\Desktop\\05. 전기.

Outputs into assets/floors/:
  - index.json            : floor metadata + cross-floor circuit/panel search index
  - {FLOOR}.json          : per-floor panels, breaker schedules, circuits, fixture clusters
  - {FLOOR}-light.webp    : crisp floor plan + lighting fixtures/wiring image
  - {FLOOR}-power.webp    : crisp floor plan + power receptacles/wiring image
"""

import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

import ezdxf
from PIL import Image, ImageDraw

SCRATCH_DIR = r"C:\Users\samsung\.gemini\antigravity-cli\brain\3101cf51-54fd-4d9c-957f-4c332613610b\scratch"
DXF_DIR = os.path.join(SCRATCH_DIR, "dxf")
PANELS_DXF = os.path.join(SCRATCH_DIR, "panels.dxf")
OUT_DIR = r"C:\Users\samsung\GitHub\elec-board\assets\floors"

FLOOR_META = [
    ("PIT", "PIT층",  "xr__XRPIT평면도.dxf",      0,       0,        None,        (0, 0),       (0, 191891.2)),
    ("B2",  "지하2층", "xr__xr_지하층평면.dxf",     0, -356400, (460000, 640000),   (0, 0),       (0, 0)),
    ("B1",  "지하1층", "xr__xr_지하층평면.dxf",     0, -712800, (820000, 990000),   (0, 104.8),   (0, 0)),
    ("1F",  "지상1층", "xr__XR지상1층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("2F",  "지상2층", "xr__XR지상2층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("3F",  "지상3층", "xr__XR지상3층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("4F",  "지상4층", "xr__XR지상4층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("5F",  "지상5층", "xr__xr_지상4층_6층.dxf", -507, -2502837, (2600000, 2770000), (0, 0),       (0, 0)),
    ("6F",  "지상6층", "xr__xr_지상4층_6층.dxf", -507, -2859237, (2950000, 3130000), (0, 0),       (50.0, 0)),
    ("RF",  "지붕층",  "xr__XR지붕평면도.dxf",      0,       0,        None,        (0, 0),       (0, 0)),
]

FLOOR_LABELS = {code: label for code, label, *_ in FLOOR_META}

# Friendly Korean names for CAD fixture blocks
BLOCK_LABELS = {
    "nled40w": ("일반 LED 40W", "normal"),
    "eled40w": ("비상 LED 40W", "emerg"),
    "n-led100w": ("일반 LED 100W", "normal"),
    "e-led100w": ("비상 LED 100W", "emerg"),
    "n-led16w": ("일반 LED 16W", "normal"),
    "e-led16w": ("비상 LED 16W", "emerg"),
    "s-led10w": ("센서 LED 10W", "normal"),
    "fl32-2": ("일반 형광등 32W×2", "normal"),
    "efl32-2": ("비상 형광등 32W×2", "emerg"),
    "efl32-2b": ("비상 방습등", "emerg"),
    "fl32-1": ("형광등 32W×1", "normal"),
    "dnl": ("다운라이트", "normal"),
    "dl": ("다운라이트", "normal"),
    "r1": ("1구 콘센트", "power"),
    "r2": ("2구 콘센트", "power"),
    "r3": ("방수 콘센트", "power"),
    "r4": ("4구 콘센트", "power"),
    "jb": ("정션박스", "power"),
    "ac": ("냉난방 전원", "power"),
    "d": ("전열 분기", "power"),
    "ldb": ("분전반", "panel"),
    "sw1": ("스위치", "switch"),
    "psw": ("프로그램 스위치", "switch"),
}

SKIP_BLOCKS = {
    "arrow", "ar", "wh3", "wh4", "wv3", "wv4", "2.2", "4.2", "uuu", "8가닥",
    "e-sheet", "ee-sheet", "block", "n6",
}


def dec(s):
    if not s:
        return ""
    s = re.sub(r"\\M\+5([0-9A-Fa-f]{4})", lambda m: bytes.fromhex(m.group(1)).decode("cp949", "replace"), s)
    s = re.sub(r"\\U\+([0-9A-Fa-f]{4})", lambda m: chr(int(m.group(1), 16)), s)
    return s.replace("%%c", "φ").replace("%%C", "φ").replace("%%d", "°").replace("%%D", "°").strip()


def norm_ckt(s):
    u = re.sub(r"[\s\-_]", "", s.upper())
    # Strip leading zeros after letters: LE08 -> LE8, LA01 -> LA1
    u = re.sub(r"^([A-Z]+)0+(\d)", r"\1\2", u)
    return u


def norm_floor(loc, pname):
    s = ((loc or "") + " " + (pname or "")).replace("`", "")
    if re.search(r"PIT|피트", s, re.I):
        return "PIT"
    if re.search(r"지하\s*2|B2", s, re.I):
        return "B2"
    if re.search(r"지하\s*1|B1", s, re.I):
        return "B1"
    if re.search(r"지붕|옥상|옥탑|RF|PH", s, re.I):
        return "RF"
    for n in ["1", "2", "3", "4", "5", "6"]:
        if re.search(rf"지상\s*{n}층|[-_]{n}[-_]|[-_]{n}F", s, re.I):
            return f"{n}F"
    m = re.search(r"[-]([B]?[1-6])[-]", pname or "")
    if m:
        v = m.group(1)
        return v if v.startswith("B") else f"{v}F"
    return "ETC"


def parse_panels():
    doc = ezdxf.readfile(PANELS_DXF, encoding="cp949")
    texts = []
    for e in doc.modelspace():
        t = e.dxftype()
        if t == "TEXT":
            p = e.dxf.insert
            s = dec(e.dxf.text)
            if s:
                texts.append((p.x, p.y, s, e.dxf.height))
        elif t == "MTEXT":
            p = e.dxf.insert
            s = dec(e.plain_text())
            if s:
                texts.append((p.x, p.y, s, getattr(e.dxf, "char_height", 0)))

    grid = defaultdict(list)
    for it in texts:
        grid[(int(it[0] // 200), int(it[1] // 200))].append(it)

    def qbox(x0, x1, y0, y1):
        out = []
        for cx in range(int(x0 // 200), int(x1 // 200) + 1):
            for cy in range(int(y0 // 200), int(y1 // 200) + 1):
                for it in grid.get((cx, cy), ()):
                    if x0 <= it[0] <= x1 and y0 <= it[1] <= y1:
                        out.append(it)
        return out

    raw_froms = sorted(
        [(x, y, s) for x, y, s, h in texts if re.match(r"^FROM\s*:", s, re.I)],
        key=lambda t: (-t[1], t[0]),
    )
    froms = []
    for fx, fy, fs in raw_froms:
        if any(abs(fx - ax) < 85 and abs(fy - ay) < 40 for ax, ay, _ in froms):
            continue
        froms.append((fx, fy, fs))

    bad_ckt = re.compile(
        r"^(NO|A|B|C|N|\[.*|MCCB.*|ELCB.*|영상고조파.*|유지보수용|DPZ|W/DISPLAY|\(5A\))$",
        re.I,
    )

    panels = []
    seen_names = Counter()
    for fx, fy, fsrc in froms:
        below_ys = [by for bx, by, _ in froms if abs(bx - fx) < 110 and by < fy - 60]
        y_min = max(below_ys) + 38 if below_ys else fy - 620
        y_min = max(y_min, fy - 650)

        hdr = qbox(fx - 55, fx + 55, fy + 1, fy + 62)
        hdr.sort(key=lambda t: (-t[3], -t[1]))
        pname = ""
        loc_parts = []
        for hx, hy, hs, hh in hdr:
            if re.search(r"결선도|명\s*칭|형\s*명|정격|NO$|3φ|3P|^(NT|ET|GT)$", hs):
                continue
            if not pname and hh >= 4.0 and not re.search(r"^(지상|지하|옥상|옥탑|PIT)", hs):
                pname = hs
            elif hs != pname:
                loc_parts.append((hy, hs))
        if not pname:
            cand_h = [t for t in hdr if not re.search(r"결선도|명\s*칭|형\s*명|정격|NO$|3φ|^(NT|ET|GT)$", t[2])]
            if cand_h:
                pname = cand_h[0][2]
        loc_parts.sort(key=lambda t: -t[0])
        loc = " ".join(s for _, s in loc_parts).replace("`", "").strip()
        if not pname or re.search(r"^(ELEV|식자재)", pname):
            continue

        nos = [t for t in qbox(fx - 90, fx + 110, fy - 20, fy + 15) if t[2].upper() == "NO"]
        nos.sort(key=lambda t: t[0])
        if len(nos) >= 2:
            left_no_x, right_no_x = nos[0][0], nos[-1][0]
        else:
            left_no_x, right_no_x = fx - 39.0, fx + 50.0
        x_min, x_max = left_no_x - 85, right_no_x + 85
        body = qbox(x_min, x_max, y_min, fy - 12)

        rows = []
        for side, no_x in [("좌", left_no_x), ("우", right_no_x)]:
            cand = [t for t in body if abs(t[0] - no_x) <= 9.5 and t[1] < fy - 55 and not bad_ckt.match(t[2])]
            cand.sort(key=lambda t: -t[1])
            dedup = []
            for c in cand:
                if dedup and abs(dedup[-1][1] - c[1]) < 5.5:
                    continue
                dedup.append(c)
            slot = 0
            for nx, ny, ckt, _ in dedup:
                if side == "좌":
                    band = [t for t in body if x_min <= t[0] < no_x - 6 and abs(t[1] - ny) <= 5.5]
                else:
                    band = [t for t in body if no_x + 6 < t[0] <= x_max and abs(t[1] - ny) <= 5.5]
                spec, load, model = "", "", ""
                for bx, by, bs, bh in band:
                    if re.search(r"(ELCB|MCCB|ELB|NFB|\d+AF/\d+AT|\d+P)", bs):
                        spec = (spec + " " + bs).strip() if spec else bs
                    elif re.search(r"(감도전류|kA\s*at)", bs, re.I):
                        pass
                    elif re.fullmatch(r"[A-Za-z0-9\-]{4,12}", bs) and re.search(r"\d", bs) and abs(bx - no_x) > 35:
                        model = bs
                    else:
                        if by >= ny - 1.5 and not re.search(r"영상고조파|DPZH|유지보수", bs):
                            load = (load + " " + bs).strip() if load else bs
                if not spec and not load:
                    continue
                slot += 1
                rows.append({"side": side, "slot": slot, "ckt": ckt, "load": load, "spec": spec, "model": model})

        fl = norm_floor(loc, pname)
        kind = "비상" if re.match(r"^(LE|EL|EP|EM)", pname, re.I) else "일반"
        seen_names[pname] += 1
        pid = pname if seen_names[pname] == 1 else f"{pname}({seen_names[pname]})"
        panels.append({
            "id": pid,
            "name": pname,
            "floor": fl,
            "floorName": FLOOR_LABELS.get(fl, fl),
            "loc": loc or f"{FLOOR_LABELS.get(fl, fl)} 분전반",
            "from": re.sub(r"^FROM\s*:\s*", "", fsrc, flags=re.I).strip(),
            "kind": kind,
            "rows": rows,
        })
    return panels


def build_panel_index(panels):
    by_fl_ckt = defaultdict(list)
    by_ckt = defaultdict(list)
    by_name = {}
    for p in panels:
        by_name[p["name"].upper()] = p
        for r in p["rows"]:
            k = norm_ckt(r["ckt"])
            if k in ("SP", "SPARE", "분전반", "MAIN", ""):
                continue
            by_fl_ckt[(p["floor"], k)].append((p, r))
            by_ckt[k].append((p, r))
            # Also index base without trailing lowercase switch letter (LA6a -> LA6)
            base = re.sub(r"[A-Z]$", "", k) if re.search(r"\d[A-Z]$", k) else ""
            if base:
                by_fl_ckt[(p["floor"], base)].append((p, r))
                by_ckt[base].append((p, r))
    return by_fl_ckt, by_ckt, by_name


def match_circuit(floor_code, ckt_raw, mode, by_fl_ckt, by_ckt, panels):
    k = norm_ckt(ckt_raw)
    candidates = []
    # 1. Exact on same floor
    if (floor_code, k) in by_fl_ckt:
        candidates = by_fl_ckt[(floor_code, k)]
    # 2. Strip trailing switch letter (LA5a -> LA5) on same floor
    if not candidates:
        k_base = re.sub(r"[A-Z]$", "", k) if re.search(r"\d[A-Z]$", k) else ""
        if k_base and (floor_code, k_base) in by_fl_ckt:
            candidates = by_fl_ckt[(floor_code, k_base)]
    # 3. Any floor exact (e.g., PIT circuits fed from B2, RF fed from 6F, 2F fed from 1F)
    if not candidates and k in by_ckt:
        candidates = by_ckt[k]
    if not candidates:
        k_base = re.sub(r"[A-Z]$", "", k) if re.search(r"\d[A-Z]$", k) else ""
        if k_base and k_base in by_ckt:
            candidates = by_ckt[k_base]

    if candidates:
        # Prefer emergency panel for LE/EL/RE circuits, normal panel for L/R circuits
        want_emerg = bool(re.match(r"^(LE|EL|RE|PE|EM)", ckt_raw, re.I))
        want_word = "전등" if mode == "light" else "전열"
        def score(pr):
            p, r = pr
            sc = 0
            if p["floor"] == floor_code:
                sc += 10
            if (p["kind"] == "비상") == want_emerg:
                sc += 6
            if want_word in (r["load"] or ""):
                sc += 4
            if norm_ckt(r["ckt"]) == k:
                sc += 3
            return -sc
        candidates = sorted(candidates, key=score)
        p, r = candidates[0]
        return {
            "panel": p["id"],
            "panelName": p["name"],
            "panelFloor": p["floorName"],
            "panelFloorCode": p["floor"],
            "panelLoc": p["loc"],
            "panelKind": p["kind"],
            "from": p["from"],
            "side": r["side"],
            "slot": r["slot"],
            "load": r["load"] or ("전등" if mode == "light" else "전열"),
            "spec": r["spec"],
            "model": r["model"],
            "matched": True,
        }

    # Fallback inference from standard naming convention: LA1 -> LN-{fl}-A, LEA1 -> LE-{fl}-A, RA-2 -> LN-{fl}-A
    m = re.match(r"^(L|LE|R|RE|P|PE)([A-H])[-]?\d+", ckt_raw, re.I)
    if m:
        pref, core = m.group(1).upper(), m.group(2).upper()
        fl_tok = floor_code.replace("F", "")
        is_em = pref in ("LE", "RE", "PE")
        guess_name = f"{'LE' if is_em else 'LN'}-{fl_tok}-{core}"
        p = next((x for x in panels if x["name"].upper() == guess_name), None)
        if p:
            return {
                "panel": p["id"],
                "panelName": p["name"],
                "panelFloor": p["floorName"],
                "panelFloorCode": p["floor"],
                "panelLoc": p["loc"],
                "panelKind": p["kind"],
                "from": p["from"],
                "side": "",
                "slot": 0,
                "load": "비상전등" if (is_em and mode == "light") else ("일반전등" if mode == "light" else "전열"),
                "spec": "ELCB 2P2E 30AF/20AT",
                "model": "",
                "matched": False,
            }
    return None


def load_arch_segments(xr_file, dx, dy, y_band):
    doc = ezdxf.readfile(os.path.join(DXF_DIR, xr_file), encoding="cp949")
    segs = []
    # Also resolve top-level INSERTs of small architectural blocks cleanly if needed,
    # primarily LINE, LWPOLYLINE, ARC, CIRCLE in modelspace
    msp = doc.modelspace()
    for e in msp:
        t = e.dxftype()
        if t == "LINE":
            x1, y1 = e.dxf.start.x, e.dxf.start.y
            x2, y2 = e.dxf.end.x, e.dxf.end.y
            if y_band and not (y_band[0] <= y1 <= y_band[1] and y_band[0] <= y2 <= y_band[1]):
                continue
            segs.append((x1 + dx, y1 + dy, x2 + dx, y2 + dy))
        elif t == "LWPOLYLINE":
            pts = list(e.get_points())
            if len(pts) < 2:
                continue
            if y_band and not (y_band[0] <= pts[0][1] <= y_band[1]):
                continue
            for i in range(len(pts) - 1):
                segs.append((pts[i][0] + dx, pts[i][1] + dy, pts[i + 1][0] + dx, pts[i + 1][1] + dy))
            if e.closed and len(pts) > 2:
                segs.append((pts[-1][0] + dx, pts[-1][1] + dy, pts[0][0] + dx, pts[0][1] + dy))
        elif t == "ARC":
            cx, cy = e.dxf.center.x, e.dxf.center.y
            if y_band and not (y_band[0] <= cy <= y_band[1]):
                continue
            r = e.dxf.radius
            if r > 50000:
                continue
            a1 = math.radians(e.dxf.start_angle)
            a2 = math.radians(e.dxf.end_angle)
            if a2 <= a1:
                a2 += 2 * math.pi
            steps = max(4, min(16, int((a2 - a1) * 6)))
            px0, py0 = cx + r * math.cos(a1), cy + r * math.sin(a1)
            for s in range(1, steps + 1):
                ang = a1 + (a2 - a1) * s / steps
                px1, py1 = cx + r * math.cos(ang), cy + r * math.sin(ang)
                segs.append((px0 + dx, py0 + dy, px1 + dx, py1 + dy))
                px0, py0 = px1, py1
        elif t == "CIRCLE":
            cx, cy = e.dxf.center.x, e.dxf.center.y
            if y_band and not (y_band[0] <= cy <= y_band[1]):
                continue
            r = e.dxf.radius
            if r > 15000:
                continue
            steps = 12
            px0, py0 = cx + r, cy
            for s in range(1, steps + 1):
                ang = 2 * math.pi * s / steps
                px1, py1 = cx + r * math.cos(ang), cy + r * math.sin(ang)
                segs.append((px0 + dx, py0 + dy, px1 + dx, py1 + dy))
                px0, py0 = px1, py1
    return segs


def compute_bounds(arch_segs, elec_pts):
    # Filter to main building region (exclude CAD title sheets / legends far outside)
    xs, ys = [], []
    for x1, y1, x2, y2 in arch_segs:
        if 30000 <= x1 <= 430000 and 100000 <= y1 <= 265000:
            xs.append(x1); ys.append(y1)
        if 30000 <= x2 <= 430000 and 100000 <= y2 <= 265000:
            xs.append(x2); ys.append(y2)
    for x, y in elec_pts:
        if 30000 <= x <= 430000 and 100000 <= y <= 265000:
            xs.append(x); ys.append(y)
    if not xs:
        return (80000, 415000, 118000, 212000)
    xs.sort(); ys.sort()
    n = len(xs)
    x0 = xs[int(n * 0.002)]
    x1 = xs[int(n * 0.998)]
    y0 = ys[int(n * 0.002)]
    y1 = ys[int(n * 0.998)]
    pad_x = (x1 - x0) * 0.025
    pad_y = (y1 - y0) * 0.04
    return (x0 - pad_x, x1 + pad_x, y0 - pad_y, y1 + pad_y)


CKT_RE = re.compile(
    r"^(?:L[A-H]|LE[A-H]|R[A-H]|RE[A-H]|P[A-H]|PE[A-H]|L\d|R\d|PL|PR|HTP)[-]?[0-9]{1,3}[a-z]?$"
)
IGNORE_CKT_RE = re.compile(r"^(?:PS\d+|M-\d+|W-\d+|L\d{2,}|E\d+|C\d+|P\d+|A\d+|S\d+)$", re.I)
PANEL_TEXT_RE = re.compile(r"^(?:LN|LE|EL|L|CL|EP|LP|TP|OF)-[B0-9][A-Z0-9\-]*$", re.I)

# Strict whitelist of genuine electrical conduit/wire layers (excludes Type callout boxes,
# E-TEXT/TEXT leader boxes, ETC/FITTING/SPIDER/HYUN/0/0.BASE/DH-C-LINE-2/INT-DP/TRAY junk!)
WIRE_LAYER_LIGHT_RE = re.compile(
    r"^(?:wire|e-wire|t-wire|line-n|line-e|전등|-\s*전등|-\s*조경등|rc-light)$",
    re.I,
)
WIRE_LAYER_POWER_RE = re.compile(
    r"^(?:wire|e-wire|t-wire|line-n|line-e|전열|-\s*전열|elec)$",
    re.I,
)
EMERG_LAYER_RE = re.compile(r"(?:line-e|e-wire|pnl-e|eesym|비상)", re.I)
SKIP_INS_LAYER_RE = re.compile(r"(?:^type$|wallfan|a-dim|시공치수|ps$|lcp|냉동|접지반|defpoints|room-box|면적|^0$)", re.I)


def extract_elec(dxf_path, ox, oy, mode, bounds):
    doc = ezdxf.readfile(dxf_path, encoding="cp949")
    msp = doc.modelspace()
    bx0, bx1, by0, by1 = bounds
    wire_re = WIRE_LAYER_LIGHT_RE if mode == "light" else WIRE_LAYER_POWER_RE

    def in_b(x, y):
        return bx0 <= x <= bx1 and by0 <= y <= by1

    wires = []      # (x1, y1, x2, y2, is_emerg)
    fixtures = []   # (x, y, blk_lower, label, kind)
    ckt_texts = []  # (x, y, text)
    panel_pts = []  # (x, y, name)
    ldb_pts = []    # (x, y)

    for e in msp:
        t = e.dxftype()
        layer = dec(e.dxf.layer).strip()
        is_emerg = bool(EMERG_LAYER_RE.search(layer))

        if t in ("LINE", "LWPOLYLINE", "SPLINE", "ARC"):
            if not wire_re.match(layer):
                continue
            if t == "LINE":
                x1, y1 = e.dxf.start.x + ox, e.dxf.start.y + oy
                x2, y2 = e.dxf.end.x + ox, e.dxf.end.y + oy
                if in_b(x1, y1) and in_b(x2, y2) and math.hypot(x2 - x1, y2 - y1) < 45000:
                    wires.append((x1, y1, x2, y2, is_emerg))
            elif t == "LWPOLYLINE":
                pts = list(e.get_points())
                if len(pts) < 2:
                    continue
                for i in range(len(pts) - 1):
                    x1, y1 = pts[i][0] + ox, pts[i][1] + oy
                    x2, y2 = pts[i + 1][0] + ox, pts[i + 1][1] + oy
                    if in_b(x1, y1) and in_b(x2, y2) and math.hypot(x2 - x1, y2 - y1) < 45000:
                        wires.append((x1, y1, x2, y2, is_emerg))
            elif t == "SPLINE":
                try:
                    pts = list(e.flattening(400))
                    for i in range(len(pts) - 1):
                        x1, y1 = pts[i].x + ox, pts[i].y + oy
                        x2, y2 = pts[i + 1].x + ox, pts[i + 1].y + oy
                        if in_b(x1, y1) and in_b(x2, y2) and math.hypot(x2 - x1, y2 - y1) < 45000:
                            wires.append((x1, y1, x2, y2, is_emerg))
                except Exception:
                    pass
            elif t == "ARC":
                cx, cy = e.dxf.center.x + ox, e.dxf.center.y + oy
                r = e.dxf.radius
                if in_b(cx, cy) and r < 18000:
                    a1 = math.radians(e.dxf.start_angle)
                    a2 = math.radians(e.dxf.end_angle)
                    if a2 <= a1:
                        a2 += 2 * math.pi
                    steps = max(4, min(14, int((a2 - a1) * 5)))
                    px0, py0 = cx + r * math.cos(a1), cy + r * math.sin(a1)
                    for s in range(1, steps + 1):
                        ang = a1 + (a2 - a1) * s / steps
                        px1, py1 = cx + r * math.cos(ang), cy + r * math.sin(ang)
                        wires.append((px0, py0, px1, py1, is_emerg))
                        px0, py0 = px1, py1
        elif t == "INSERT":
            if SKIP_INS_LAYER_RE.search(layer):
                continue
            bn = dec(e.dxf.name)
            bl = bn.lower()
            if bl.startswith("xr") or bl in SKIP_BLOCKS or bl.startswith("a$c"):
                continue
            px, py = e.dxf.insert.x + ox, e.dxf.insert.y + oy
            if not in_b(px, py):
                continue
            if bl == "ldb":
                ldb_pts.append((px, py))
                continue
            if bl in BLOCK_LABELS:
                lbl, fk = BLOCK_LABELS[bl]
                if fk != "switch":
                    fixtures.append((px, py, bl, lbl, fk))
            elif mode == "light" and any(k in bl for k in ("led", "fl", "lamp", "light", "dnl", "dl", "ex", "hl", "sl")):
                em = bl.startswith("e") or is_emerg
                fixtures.append((px, py, bl, f"{'비상' if em else '일반'} 등기구({bn})", "emerg" if em else "normal"))
            elif mode == "power" and any(k in bl for k in ("r1", "r2", "r3", "r4", "rec", "out", "jb", "ac", "wp", "fp")):
                fixtures.append((px, py, bl, f"전열 기구({bn})", "power"))
        elif t in ("TEXT", "MTEXT"):
            pt = e.dxf.insert
            px, py = pt.x + ox, pt.y + oy
            if not in_b(px, py):
                continue
            raw = e.dxf.text if t == "TEXT" else e.plain_text()
            s = dec(raw)
            if not s or len(s) > 35:
                continue
            if PANEL_TEXT_RE.match(s):
                panel_pts.append((px, py, s.upper()))
                continue
            if IGNORE_CKT_RE.match(s):
                continue
            if CKT_RE.match(s) or re.match(r"^(?:L|R)\d{1,2}-\d{1,2}$", s):
                ckt_texts.append((px, py, s))

    return wires, fixtures, ckt_texts, panel_pts, ldb_pts


def cluster_fixtures_to_circuits(wires, fixtures, ckt_texts):
    """
    Build wire connectivity graph (Union-Find over quantized wire endpoints)
    and attach fixtures & circuit labels to connected wire components so clicking
    a circuit highlights ALL its connected fixtures!
    """
    CELL = 900.0  # 0.9m snap tolerance for CAD wire connections
    parent = {}

    def find(a):
        while parent.get(a, a) != a:
            parent[a] = parent.get(parent[a], parent[a])
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    def key(x, y):
        return (int(round(x / CELL)), int(round(y / CELL)))

    node_pts = {}
    for x1, y1, x2, y2, _ in wires:
        k1, k2 = key(x1, y1), key(x2, y2)
        parent.setdefault(k1, k1)
        parent.setdefault(k2, k2)
        union(k1, k2)
        node_pts.setdefault(k1, (x1, y1))
        node_pts.setdefault(k2, (x2, y2))

    # Build spatial lookup of wire cells
    wire_cells = set(parent.keys())

    def nearest_comp(x, y, max_ring=3):
        kx, ky = key(x, y)
        best = None
        best_d = 1e18
        for ring in range(max_ring + 1):
            for dx in range(-ring, ring + 1):
                for dy in range(-ring, ring + 1):
                    if ring > 0 and abs(dx) < ring and abs(dy) < ring:
                        continue
                    c = (kx + dx, ky + dy)
                    if c in wire_cells:
                        nx, ny = node_pts[c]
                        d = (nx - x) ** 2 + (ny - y) ** 2
                        if d < best_d:
                            best_d = d
                            best = find(c)
            if best is not None:
                return best
        return None

    # Map wire components -> circuit labels
    comp_ckts = defaultdict(list)
    for cx, cy, label in ckt_texts:
        comp = nearest_comp(cx, cy, max_ring=4)
        if comp is not None:
            comp_ckts[comp].append((cx, cy, label))

    # Assign each fixture to a circuit:
    # 1) via its wire component (if that component has <= 4 circuit labels, pick nearest label in that component)
    # 2) fallback to nearest circuit label within 8m (8000mm)
    ckt_groups = defaultdict(lambda: {"labels": [], "fixtures": []})
    for cx, cy, label in ckt_texts:
        ckt_groups[label]["labels"].append((cx, cy))

    for fx, fy, bl, lbl, fk in fixtures:
        comp = nearest_comp(fx, fy, max_ring=3)
        chosen = None
        if comp is not None and comp in comp_ckts:
            cands = comp_ckts[comp]
            chosen = min(cands, key=lambda c: (c[0] - fx) ** 2 + (c[1] - fy) ** 2)[2]
        if chosen is None and ckt_texts:
            best = min(ckt_texts, key=lambda c: (c[0] - fx) ** 2 + (c[1] - fy) ** 2)
            if (best[0] - fx) ** 2 + (best[1] - fy) ** 2 <= 9000 ** 2:
                chosen = best[2]
        if chosen is not None:
            ckt_groups[chosen]["fixtures"].append((fx, fy, lbl, fk))

    return ckt_groups


def render_floor_webp(out_path, arch_segs, wires, fixtures, ldb_pts, bounds, mode, target_w=2800):
    bx0, bx1, by0, by1 = bounds
    span_x = max(1.0, bx1 - bx0)
    span_y = max(1.0, by1 - by0)
    w = target_w
    h = max(560, int(round(w * span_y / span_x)))

    # Supersample 2x for crisp anti-aliased CAD lines when zoomed 4x-6x
    ss = 2
    W, H = w * ss, h * ss
    img = Image.new("RGB", (W, H), (248, 250, 252))
    draw = ImageDraw.Draw(img)

    def to_px(x, y):
        px = (x - bx0) / span_x * W
        py = (1.0 - (y - by0) / span_y) * H
        return (px, py)

    # 1. Architectural lines (quiet slate)
    arch_col = (200, 211, 224)
    for x1, y1, x2, y2 in arch_segs:
        if (bx0 <= x1 <= bx1 and by0 <= y1 <= by1) or (bx0 <= x2 <= bx1 and by0 <= y2 <= by1):
            draw.line([to_px(x1, y1), to_px(x2, y2)], fill=arch_col, width=1)

    # 2. Pure electrical wiring (clean, no callout boxes or landscape lines)
    for x1, y1, x2, y2, is_em in wires:
        if mode == "light":
            col = (232, 85, 108) if is_em else (82, 138, 240)
        else:
            col = (234, 118, 42) if is_em else (20, 162, 146)
        draw.line([to_px(x1, y1), to_px(x2, y2)], fill=col, width=2)

    # 3. Fixture symbols
    for fx, fy, bl, lbl, fk in fixtures:
        px, py = to_px(fx, fy)
        if mode == "light":
            if fk == "emerg":
                r = 6
                draw.rectangle([px - r, py - r, px + r, py + r], fill=(225, 29, 72), outline=(255, 255, 255), width=1)
            elif "100w" in bl:
                r = 7
                draw.ellipse([px - r, py - r, px + r, py + r], fill=(29, 78, 216), outline=(255, 255, 255), width=1)
            else:
                r = 5
                draw.ellipse([px - r, py - r, px + r, py + r], fill=(37, 99, 235), outline=(255, 255, 255), width=1)
        else:
            r = 6
            if bl == "jb":
                draw.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(15, 118, 110))
            else:
                draw.rectangle([px - r, py - r, px + r, py + r], fill=(13, 148, 136), outline=(255, 255, 255), width=1)

    # 4. Panel symbols (ldb)
    for lx, ly in ldb_pts:
        px, py = to_px(lx, ly)
        draw.rectangle([px - 9, py - 6, px + 9, py + 6], fill=(94, 106, 210), outline=(255, 255, 255), width=2)

    img = img.resize((w, h), Image.Resampling.LANCZOS)
    img.save(out_path, "WEBP", quality=84, method=4)
    return w, h


def pct(x, y, bounds):
    bx0, bx1, by0, by1 = bounds
    px = round((x - bx0) / max(1.0, bx1 - bx0) * 100.0, 2)
    py = round((1.0 - (y - by0) / max(1.0, by1 - by0)) * 100.0, 2)
    return max(0.2, min(99.8, px)), max(0.2, min(99.8, py))


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    print("Parsing panels from", PANELS_DXF)
    panels = parse_panels()
    by_fl_ckt, by_ckt, by_name = build_panel_index(panels)
    print(f"Loaded {len(panels)} panels, {sum(len(p['rows']) for p in panels)} breaker rows.")

    arch_cache = {}
    global_floors = []
    global_search = []

    for code, label, xr_file, dx, dy, y_band, l_off, p_off in FLOOR_META:
        print(f"\n=== Processing {code} ({label}) ===")
        cache_key = (xr_file, dx, dy, y_band)
        if cache_key not in arch_cache:
            arch_cache[cache_key] = load_arch_segments(xr_file, dx, dy, y_band)
        arch_segs = arch_cache[cache_key]

        # Quick pre-scan of electrical points to compute unified bounds for both light & power of this floor
        elec_pts = []
        for mode, off in [("light", l_off), ("power", p_off)]:
            d = ezdxf.readfile(os.path.join(DXF_DIR, f"{code}_{mode}.dxf"), encoding="cp949")
            for e in d.modelspace():
                if e.dxftype() == "INSERT":
                    elec_pts.append((e.dxf.insert.x + off[0], e.dxf.insert.y + off[1]))
        bounds = compute_bounds(arch_segs, elec_pts)

        floor_panel_coords = {}  # PANEL_NAME -> (x%, y%)
        mode_data = {}
        used_panel_ids = set()

        for mode, off in [("light", l_off), ("power", p_off)]:
            dxf_path = os.path.join(DXF_DIR, f"{code}_{mode}.dxf")
            wires, fixtures, ckt_texts, panel_pts, ldb_pts = extract_elec(dxf_path, off[0], off[1], mode, bounds)

            # Record panel text positions on the floor plan
            for px, py, pname in panel_pts:
                if pname not in floor_panel_coords:
                    # Snap to nearest ldb block if within 6m
                    sx, sy = px, py
                    if ldb_pts:
                        nl = min(ldb_pts, key=lambda l: (l[0] - px) ** 2 + (l[1] - py) ** 2)
                        if (nl[0] - px) ** 2 + (nl[1] - py) ** 2 < 6000 ** 2:
                            sx, sy = nl
                    floor_panel_coords[pname] = pct(sx, sy, bounds)

            out_webp = os.path.join(OUT_DIR, f"{code}-{mode}.webp")
            w, h = render_floor_webp(out_webp, arch_segs, wires, fixtures, ldb_pts, bounds, mode)

            ckt_groups = cluster_fixtures_to_circuits(wires, fixtures, ckt_texts)
            circuits_out = []
            for ckt_id, grp in sorted(ckt_groups.items()):
                info = match_circuit(code, ckt_id, mode, by_fl_ckt, by_ckt, panels)
                # Drop stray unmatched CAD text that has neither a panel breaker nor any nearby fixtures
                if not info and not grp["fixtures"]:
                    continue
                # Anchor circuit badge at the actual fixture closest to the fixture centroid
                # (prevents 10 homerun labels from piling up on top of each other next to the panel!)
                if grp["fixtures"]:
                    mx = sum(f[0] for f in grp["fixtures"]) / len(grp["fixtures"])
                    my = sum(f[1] for f in grp["fixtures"]) / len(grp["fixtures"])
                    anchor = min(grp["fixtures"], key=lambda f: (f[0] - mx) ** 2 + (f[1] - my) ** 2)
                    lx, ly = anchor[0], anchor[1]
                else:
                    lx = sum(p[0] for p in grp["labels"]) / len(grp["labels"])
                    ly = sum(p[1] for p in grp["labels"]) / len(grp["labels"])
                cx, cy = pct(lx, ly, bounds)

                # Fixture points & summary
                f_pts = []
                f_counts = Counter()
                for fx, fy, flbl, fk in grp["fixtures"]:
                    f_pts.append(list(pct(fx, fy, bounds)))
                    f_counts[flbl] += 1
                # Deduplicate close points to keep JSON compact (max ~40 points per circuit)
                if len(f_pts) > 45:
                    step = max(1, len(f_pts) // 45)
                    f_pts = f_pts[::step]

                summary = ", ".join(f"{k} ×{v}" for k, v in f_counts.most_common(3)) if f_counts else ""
                is_emerg = bool(re.match(r"^(LE|EL|RE|PE|EM)", ckt_id, re.I)) or (info and info["panelKind"] == "비상")
                ck_kind = "비상전등" if (mode == "light" and is_emerg) else ("일반전등" if mode == "light" else "전열")

                entry = {
                    "id": ckt_id,
                    "x": cx,
                    "y": cy,
                    "kind": ck_kind,
                    "n": len(grp["fixtures"]),
                    "sum": summary,
                    "pts": f_pts,
                }
                if info:
                    entry.update({
                        "panel": info["panel"],
                        "pName": info["panelName"],
                        "pFloor": info["panelFloor"],
                        "pLoc": info["panelLoc"],
                        "pKind": info["panelKind"],
                        "from": info["from"],
                        "side": info["side"],
                        "slot": info["slot"],
                        "load": info["load"],
                        "spec": info["spec"],
                        "model": info["model"],
                    })
                    used_panel_ids.add(info["panel"])
                    global_search.append([
                        code, mode, ckt_id, info["panelName"], info["panelFloor"],
                        info["side"], info["slot"], info["load"]
                    ])
                else:
                    entry.update({
                        "panel": "",
                        "pName": "",
                        "pFloor": label,
                        "pLoc": f"{label} 도면 표기",
                        "pKind": "비상" if is_emerg else "일반",
                        "from": "",
                        "side": "",
                        "slot": 0,
                        "load": ck_kind,
                        "spec": "",
                        "model": "",
                    })
                    global_search.append([code, mode, ckt_id, "", label, "", 0, ck_kind])

                circuits_out.append(entry)

            mode_data[mode] = {
                "src": f"assets/floors/{code}-{mode}.webp",
                "w": w,
                "h": h,
                "fixtures": len(fixtures),
                "circuits": circuits_out,
            }
            matched_n = sum(1 for c in circuits_out if c["panel"])
            print(f"  {mode:5s}: {w}x{h} webp ({os.path.getsize(out_webp)//1024}KB) | fixtures={len(fixtures):4d} | circuits={len(circuits_out):3d} (linked={matched_n})")

        # Collect panels belonging to this floor OR referenced by this floor's circuits
        floor_panels = []
        for p in panels:
            if p["floor"] == code or p["id"] in used_panel_ids:
                xy = floor_panel_coords.get(p["name"].upper())
                # If no exact panel text coordinate, average coordinates of its circuits on this floor!
                if not xy:
                    c_pts = []
                    for m in ("light", "power"):
                        for c in mode_data[m]["circuits"]:
                            if c["panel"] == p["id"]:
                                c_pts.append((c["x"], c["y"]))
                    if c_pts:
                        xy = (
                            round(sum(a for a, _ in c_pts) / len(c_pts), 2),
                            round(sum(b for _, b in c_pts) / len(c_pts), 2),
                        )
                floor_panels.append({
                    "id": p["id"],
                    "name": p["name"],
                    "floor": p["floorName"],
                    "floorCode": p["floor"],
                    "loc": p["loc"],
                    "from": p["from"],
                    "kind": p["kind"],
                    "x": xy[0] if xy else None,
                    "y": xy[1] if xy else None,
                    "rows": p["rows"],
                })
        # Sort panels: same floor first, then LN -> LE -> L -> others
        def p_sort(p):
            same = 0 if p["floorCode"] == code else 1
            grp = 0 if p["name"].startswith("LN-") else (1 if p["name"].startswith("LE-") else 2)
            return (same, grp, p["name"])
        floor_panels.sort(key=p_sort)

        floor_obj = {
            "code": code,
            "name": label,
            "light": mode_data["light"],
            "power": mode_data["power"],
            "panels": floor_panels,
        }
        out_json = os.path.join(OUT_DIR, f"{code}.json")
        with open(out_json, "w", encoding="utf-8") as f:
            json.dump(floor_obj, f, ensure_ascii=False, separators=(",", ":"))
        print(f"  JSON: {os.path.getsize(out_json)//1024}KB | panels={len(floor_panels)}")

        global_floors.append({
            "code": code,
            "name": label,
            "lightCircuits": len(mode_data["light"]["circuits"]),
            "powerCircuits": len(mode_data["power"]["circuits"]),
            "lightFixtures": mode_data["light"]["fixtures"],
            "powerFixtures": mode_data["power"]["fixtures"],
            "panels": len(floor_panels),
        })

    idx_path = os.path.join(OUT_DIR, "index.json")
    with open(idx_path, "w", encoding="utf-8") as f:
        json.dump({"floors": global_floors, "search": global_search}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"\nDONE! index.json: {os.path.getsize(idx_path)//1024}KB | total search entries: {len(global_search)}")


if __name__ == "__main__":
    main()
