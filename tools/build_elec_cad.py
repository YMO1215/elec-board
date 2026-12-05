"""
Lossless DWG/DXF Vector Extractor & 3-Stage Precision Circuit Topology Tracer.

Completely eliminates raster WebP floorplan exports in favor of:
  - assets/floors/{FLOOR}-arch.json : pure AutoCAD architectural wall/column/stair vectors
  - assets/floors/{FLOOR}.json      : actual CAD block symbol vectors, per-circuit vector wiring,
                                      strictly separated normal/emerg/power circuits, unlinked fixtures,
                                      and synced 좌|우 panel breaker schedules
  - assets/floors/index.json        : floor summary + cross-floor circuit/panel search index
"""

import argparse
import gzip
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

import ezdxf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from elec_dxf import (  # noqa: E402
    EMERG_LAYER_RE,
    EXCLUDE_HATCH_LAYER_RE,
    LAYER0_MAX_SEG_MM,
    TICK_BLOCK_RE,
    Sink,
    dec,
    entity_polylines,
    entity_texts,
    flatten_into,
    is_pasted_block,
    is_xref_block,
    block_category,
    geometry_category,
    layer_class,
    symbol_tolerance,
)

# Source DXF location (converted from C:\Users\samsung\Desktop\05. 전기\*.dwg with LibreDWG dwg2dxf).
# Override with --dxf-dir / --panels or the ELEC_DXF_DIR / ELEC_PANELS_DXF environment variables.
SCRATCH_DIR = r"C:\Users\samsung\.gemini\antigravity-cli\brain\3101cf51-54fd-4d9c-957f-4c332613610b\scratch"
DXF_DIR = os.environ.get("ELEC_DXF_DIR") or os.path.join(SCRATCH_DIR, "dxf")
PANELS_DXF = os.environ.get("ELEC_PANELS_DXF") or os.path.join(SCRATCH_DIR, "panels.dxf")
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "floors")

# World width in canvas units. Architecture is stored as integers; electrical content keeps
# one decimal (=> ~3mm precision across the 330m building) so small symbols are not distorted.
COORD_W = 10000

FLOOR_META = [
    ("PIT", "PIT층",  "xr__XRPIT평면도.dxf",      0,       0,        None,        (0, 0),       (0, 191891.2)),
    ("B2",  "지하2층", "xr__XR지하2층평면도.dxf",  0,       0,        None,        (0, 0),       (0, 0)),
    ("B1",  "지하1층", "xr__XR지하1층평면도.dxf",  0,       0,        None,        (0, 104.8),   (0, 0)),
    ("1F",  "지상1층", "xr__XR지상1층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("2F",  "지상2층", "xr__XR지상2층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("3F",  "지상3층", "xr__XR지상3층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("4F",  "지상4층", "xr__XR지상4층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("5F",  "지상5층", "xr__XR지상5층평면도.dxf",   0,       0,        None,        (0, 0),       (0, 0)),
    ("6F",  "지상6층", "xr__XR지상6층평면도.dxf",   0,       0,        None,        (0, 0),       (50.0, 0)),
    ("RF",  "지붕층",  "xr__XR지붕평면도.dxf",      0,       0,        None,        (0, 0),       (0, 0)),
]

FLOOR_LABELS = {code: label for code, label, *_ in FLOOR_META}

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
    "fl14-1": ("형광등 14W×1", "normal"),
    "dnl": ("다운라이트", "normal"),
    "dl": ("다운라이트", "normal"),
    "cl-2": ("조경/직부등", "normal"),
    "r1": ("1구 콘센트", "power"),
    "r2": ("2구 콘센트", "power"),
    "r3": ("방수 콘센트", "power"),
    "r4": ("4구 콘센트", "power"),
    "jb": ("정션박스", "power"),
    "ac": ("냉난방 전원", "power"),
    "d": ("전열 분기", "power"),
    "ldb": ("분전반", "panel"),
    "sw1": ("스위치", "switch"),
    "sw2": ("스위치", "switch"),
    "swb": ("스위치", "switch"),
    "psw": ("프로그램 스위치", "switch"),
    # Light fixtures that the first allow-list missed (found by tools/audit_elec_dxf.py).
    "방습등(f)": ("방습등", "normal"),
    "fpl36-3": ("일반 FPL 36W×3", "normal"),
    "efpl": ("비상 FPL", "emerg"),
    "efpl-1": ("비상 FPL", "emerg"),
    "비상전등": ("비상전등", "emerg"),
    "il-b": ("백열등(벽부)", "normal"),
    "il2-b": ("백열등(벽부)", "normal"),
    "eil-1": ("비상 백열등", "emerg"),
    "eil-b": ("비상 백열등(벽부)", "emerg"),
    "볼라드": ("볼라드등", "normal"),
    "tfae": ("매입형 형광등", "normal"),
}

# Sheet frames only. (Strand-count ticks, arrows, etc. are NO LONGER skipped: they are drawn.)
SKIP_BLOCKS = {"e-sheet", "ee-sheet"}

# Known symbols on these layers are drawn, but never traced as circuit fixtures.
NO_TRACE_LAYER_RE = re.compile(r"(?:wallfan|lcp|접지반|^ps$)", re.I)

CKT_RE = re.compile(
    r"^(?:L[A-H]|LE[A-H]|R[A-H]|RE[A-H]|P[A-H]|PE[A-H]|L\d|R\d|PL|PR|HTP)[-]?[0-9]{1,3}[a-z]?$"
)
IGNORE_CKT_RE = re.compile(r"^(?:PS\d+|M-\d+|W-\d+|L\d{2,}|E\d+|C\d+|P\d+|A\d+|S\d+)$", re.I)
OTHER_FLOOR_REF_RE = re.compile(r"^[A-Z]{1,3}[A-Z0-9\-]*\d+[a-z]?\s*\(\s*(?:B?\d+|PIT|RF)F?\s*\)$", re.I)
FLOOR_TOKEN_RE = re.compile(r"\(\s*(PIT|RF|B\d+|\d+)\s*F?\s*\)\s*$", re.I)


def target_floor_code(text):
    """'PS19:Ec(B2F)' / '(PS16:Eb)(B2F)' -> 'B2'; '...(3F)' -> '3F'; PIT / RF; else None."""
    m = FLOOR_TOKEN_RE.search(text)
    if not m:
        return None
    t = m.group(1).upper()
    if t in ("PIT", "RF") or t.startswith("B"):
        return t
    return f"{int(t)}F"


def build_rise_markers(arrows, ref_items, ox, oy):
    """
    입상/입하 (conduit rising / dropping to another floor) is drawn as a diagonal shaft with an
    arrowhead at each end, usually with a note such as "PS19:Ec(B2F)" beside it.
    Arrowheads are paired into one marker per shaft; each marker keeps the notes closest to it.
    -> [(x, y, [notes], targetFloorCode|None)]  (model coordinates incl. offset)
    """
    PAIR_MM, NOTE_MM = 3500.0, 12000.0
    used = [False] * len(arrows)
    centres = []
    for i, (ax, ay) in enumerate(arrows):
        if used[i]:
            continue
        used[i] = True
        best, bd = -1, PAIR_MM
        for j in range(i + 1, len(arrows)):
            if used[j]:
                continue
            d = math.hypot(arrows[j][0] - ax, arrows[j][1] - ay)
            if d < bd:
                best, bd = j, d
        if best >= 0:
            used[best] = True
            centres.append(((ax + arrows[best][0]) / 2, (ay + arrows[best][1]) / 2))
        else:
            centres.append((ax, ay))
    # Each note goes to the ONE marker closest to it (within 12 m), so no note is orphaned and
    # no marker collects the notes of its neighbours.
    notes_of = [[] for _ in centres]
    for rx, ry, text in ref_items:
        if not centres:
            break
        d, k = min((math.hypot(rx - cx, ry - cy), k) for k, (cx, cy) in enumerate(centres))
        if d <= NOTE_MM:
            notes_of[k].append(text)
    markers = []
    for (cx, cy), notes in zip(centres, notes_of):
        notes = sorted(set(notes))
        floor = next((target_floor_code(n) for n in notes if target_floor_code(n)), None)
        markers.append((cx, cy, notes, floor))
    return markers


PANEL_TEXT_RE = re.compile(r"^(?:LN|LE|EL|L|CL|EP|LP|TP|OF)-[B0-9][A-Z0-9\-]*$", re.I)
# Emergency circuit regex: LE+CoreLetter (LEA1..LEH9, LEE1..LEE9), EL*, EM*, RE+CoreLetter, PE+CoreLetter.
# CRITICAL: LE1..LE20 = L + Core E + 1..20 (NORMAL lighting on LN-*-E, NOT emergency!)
EMERG_CKT_RE = re.compile(r"^(?:LE[A-H]|RE[A-H]|PE[A-H]|EL[-A-Z0-9]|EM[-A-Z0-9])", re.I)

# Layer classification (wire / legend / exclude / annot) and dec() live in tools/elec_dxf.py.


def norm_ckt(s):
    u = re.sub(r"[\s\-_]", "", s.upper())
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
            cand_h = [t for t in hdr if not re.search(r"결선도|명\s*칭|형\s*명|정격|NO$|3φ|3P|^(NT|ET|GT)$", t[2])]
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
    for p in panels:
        for r in p["rows"]:
            k = norm_ckt(r["ckt"])
            if k in ("SP", "SPARE", "분전반", "MAIN", ""):
                continue
            by_fl_ckt[(p["floor"], k)].append((p, r))
            by_ckt[k].append((p, r))
            base = re.sub(r"[A-Z]$", "", k) if re.search(r"\d[A-Z]$", k) else ""
            if base:
                by_fl_ckt[(p["floor"], base)].append((p, r))
                by_ckt[base].append((p, r))
    return by_fl_ckt, by_ckt


def match_circuit(floor_code, ckt_raw, mode, by_fl_ckt, by_ckt, panels):
    k = norm_ckt(ckt_raw)
    candidates = []
    if (floor_code, k) in by_fl_ckt:
        candidates = by_fl_ckt[(floor_code, k)]
    if not candidates:
        k_base = re.sub(r"[A-Z]$", "", k) if re.search(r"\d[A-Z]$", k) else ""
        if k_base and (floor_code, k_base) in by_fl_ckt:
            candidates = by_fl_ckt[(floor_code, k_base)]
    if not candidates and k in by_ckt:
        candidates = by_ckt[k]
    if not candidates:
        k_base = re.sub(r"[A-Z]$", "", k) if re.search(r"\d[A-Z]$", k) else ""
        if k_base and k_base in by_ckt:
            candidates = by_ckt[k_base]

    if candidates:
        want_emerg = bool(EMERG_CKT_RE.match(ckt_raw))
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
        p, r = sorted(candidates, key=score)[0]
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
        }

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
            }
    return None


def load_arch_segments(xr_file, dx, dy, y_band):
    doc = ezdxf.readfile(os.path.join(DXF_DIR, xr_file), encoding="cp949")
    segs = []
    for e in doc.modelspace():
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
            steps = max(4, min(14, int((a2 - a1) * 5)))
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
    x0, x1 = xs[int(n * 0.002)], xs[int(n * 0.998)]
    y0, y1 = ys[int(n * 0.002)], ys[int(n * 0.998)]
    pad_x = (x1 - x0) * 0.025
    pad_y = (y1 - y0) * 0.04
    return (x0 - pad_x, x1 + pad_x, y0 - pad_y, y1 + pad_y)


def _num(v, nd=1):
    """Compact JSON number: rounded, and an int when it has no fractional part."""
    r = round(v, nd)
    i = int(r)
    return i if r == i else r


def extract_block_geom(doc, blk_name, mm_per_unit):
    """
    Extract the REAL AutoCAD block geometry in canvas units, relative to the block base point
    (so the INSERT transform - position, rotation, scale, mirror - reproduces it exactly).
    Y is flipped for the canvas. Includes arcs/bulges/ellipses (flattened), solid hatches,
    nested blocks and the letters drawn inside the symbol ("L", "S", "J" ...).
    """
    if blk_name not in doc.blocks:
        return None
    blk = doc.blocks[blk_name]
    try:
        base = blk.block.dxf.base_point
        bx, by = base.x, base.y
    except Exception:
        bx = by = 0.0
    sink = Sink()
    circles = []
    with symbol_tolerance():
        for ent in blk:
            et = ent.dxftype()
            if et == "CIRCLE":
                circles.append((ent.dxf.center.x, ent.dxf.center.y, ent.dxf.radius))
            elif et != "ATTDEF":
                flatten_into(ent, sink)
    if not sink.segs and not circles and not sink.fills and not sink.texts:
        return None

    k = 1.0 / mm_per_unit
    xs, ys = [], []

    def tx(x, y):
        px, py = (x - bx) * k, -(y - by) * k
        xs.append(px); ys.append(py)
        return _num(px, 2), _num(py, 2)

    res = {}
    if sink.segs:
        out_l = []
        for x1, y1, x2, y2 in sink.segs:
            out_l.extend(tx(x1, y1)); out_l.extend(tx(x2, y2))
        res["l"] = out_l
    if circles:
        out_c = []
        for cx, cy, r in circles:
            px, py = tx(cx, cy)
            xs.extend((px - r * k, px + r * k)); ys.extend((py - r * k, py + r * k))
            out_c.extend((px, py, _num(r * k, 2)))
        res["c"] = out_c
    if sink.fills:
        res["f"] = [[v for x, y in poly for v in tx(x, y)] for poly in sink.fills]
    if sink.texts:
        out_t = []
        for x, y, h, rot, s, al in sink.texts:
            px, py = tx(x, y)
            item = [px, py, _num((h or 250.0) * k, 2), s, al, int(round(-rot)) % 360]
            while len(item) > 4 and not item[-1]:
                item.pop()
            out_t.append(item)
        res["t"] = out_t
    if not xs:
        return None
    # r = reach from the insertion point (used for level-of-detail and hit testing)
    res["r"] = _num(max(max(abs(v) for v in xs), max(abs(v) for v in ys)), 1)
    res["bb"] = [_num(min(xs)), _num(min(ys)), _num(max(xs)), _num(max(ys))]
    return res


def classify_block(bl, bn, mode, is_em_layer):
    """-> (label, kind) for a known symbol, else (None, None). kind: normal|emerg|power|switch|panel"""
    if bl in BLOCK_LABELS:
        return BLOCK_LABELS[bl]
    if mode == "light" and any(k in bl for k in ("led", "fl", "lamp", "light", "dnl", "dl", "ex", "hl", "sl")):
        em = bl.startswith("e") or is_em_layer
        return (f"{'비상' if em else '일반'} 등기구({bn})", "emerg" if em else "normal")
    if mode == "power" and any(k in bl for k in ("r1", "r2", "r3", "r4", "rec", "out", "jb", "ac", "wp", "fp")):
        return (f"전열 기구({bn})", "power")
    return (None, None)


def is_rise_shaft(pts, arrows, ox, oy):
    """A long diagonal 2-point line with an arrowhead at one of its ends is the shaft of a 입상/입하 symbol."""
    (x1, y1), (x2, y2) = pts
    ln = math.hypot(x2 - x1, y2 - y1)
    ang = abs(math.degrees(math.atan2(y2 - y1, x2 - x1))) % 90
    if ln < 1200 or not 8 < ang < 82:
        return False
    for ax, ay in arrows:
        for ex, ey in ((x1 + ox, y1 + oy), (x2 + ox, y2 + oy)):
            if math.hypot(ax - ex, ay - ey) < 700:
                return True
    return False


def extract_elec(dxf_path, ox, oy, mode, bounds, mm_per_unit, block_dict):
    """
    Faithful extraction of one electrical DXF. Returns a dict:
      wires     [(x1, y1, x2, y2, kind)]              traced conduit/wire segments
      fixtures  [(x, y, blk, label, kind, rot, sx, sy)] symbols that take part in circuit tracing
      syms      [(x, y, blk, rot, sx, sy)]            known symbols drawn but not traced (switches...)
      ldbs      [(x, y, rot, sx, sy)]                 panel cabinets
      cats      {category: Sink}                      loose geometry by OBJECT TYPE, not source layer:
                                                      tk 가닥수 | fx 기구 | pn 분전반 | tr 트레이 | mk 기타기호 |
                                                      cb 회로명박스 | tb 문자박스 | bg 건축보조 | lg 호출표
      texts     [(x, y, h, rot, str, align, cls)]     cls 1 = circuit name, 2 = panel name, 0 = other
      ckt_texts, panel_pts                            tracer inputs (unchanged semantics)
      stats                                           what was excluded / unknown, for the build log
    """
    doc = ezdxf.readfile(dxf_path, encoding="cp949")
    msp = doc.modelspace()
    bx0, bx1, by0, by1 = bounds

    def in_b(x, y):
        return bx0 <= x <= bx1 and by0 <= y <= by1

    wires, fixtures, syms, ldb_pts = [], [], [], []
    ckt_texts, panel_pts, texts = [], [], []
    ref_texts = []             # "LG7a(3F)"-style notes: the symbol next to it belongs to ANOTHER floor
    ref_items = []             # every "...(B2F)" note with its text, for the rise/drop markers
    arrows = []                # arrowheads of 입상/입하 symbols (block "arrow")
    for e0 in msp:
        if e0.dxftype() == "INSERT" and dec(e0.dxf.name).lower() == "arrow":
            # The block's geometry sits far from its base point, so the real position of the
            # arrowhead is the centre of the transformed geometry, not the insertion point.
            tmp = Sink()
            flatten_into(e0, tmp)
            pts = [(sg[0], sg[1]) for sg in tmp.segs] + [(sg[2], sg[3]) for sg in tmp.segs]
            pts += [v for poly in tmp.fills for v in poly]
            if pts:
                ax = sum(v[0] for v in pts) / len(pts) + ox
                ay = sum(v[1] for v in pts) / len(pts) + oy
                if in_b(ax, ay):                                     # not the legend / sheet frame
                    arrows.append((ax, ay))
    shapes = []                # closed shapes on wire layers, categorised after all texts are known
    cats = defaultdict(Sink)   # object-type category -> loose geometry (see elec_dxf categories)
    stats = {
        "excluded_layers": Counter(), "annot_layers": Counter(), "unknown_blocks": Counter(),
        "ignored_types": Counter(), "ticks": 0, "text_total": 0,
    }
    seen_blks = set()

    def ensure_block(bl, bn_raw):
        if bl not in block_dict and bl not in seen_blks:
            seen_blks.add(bl)
            g = extract_block_geom(doc, bn_raw, mm_per_unit)
            if g:
                block_dict[bl] = g

    def add_text(e, layer, is_em_layer, parse_ckt):
        for x, y, h, rot, s, al in entity_texts(e):
            px, py = x + ox, y + oy
            if not in_b(px, py) or len(s) > 80:
                continue
            stats["text_total"] += 1
            cls = 0
            if len(s) <= 40 and FLOOR_TOKEN_RE.search(s):
                ref_items.append((px, py, s))
            if parse_ckt and len(s) <= 35 and OTHER_FLOOR_REF_RE.match(s):
                ref_texts.append((px, py))
            elif parse_ckt and len(s) <= 35:
                if PANEL_TEXT_RE.match(s):
                    panel_pts.append((px, py, s.upper()))
                    cls = 2
                elif not IGNORE_CKT_RE.match(s) and (CKT_RE.match(s) or re.match(r"^(?:L|R)\d{1,2}-\d{1,2}$", s)):
                    if mode == "power":
                        tkind = "power"
                    else:
                        # LE1..LE20 is Core E normal; only LE[A-H]* (LEA1, LEE1) or EL*/EM* is emergency.
                        # A name that follows the normal convention (L/R/P + core letter + number, e.g. LD3)
                        # stays normal even when the text itself was drawn on an emergency layer.
                        is_core_e_norm = bool(re.match(r"^LE[-]?\d+", s, re.I))
                        is_named_norm = bool(re.match(r"^[LRP][A-H][-]?\d", s, re.I))
                        tkind = "emerg" if (
                            EMERG_CKT_RE.match(s) or (is_em_layer and not is_core_e_norm and not is_named_norm)
                        ) else "normal"
                    prio = 1 if layer.lower() in ("etext", "e-wire", "wire", "line-n", "line-e") else 0
                    ckt_texts.append((px, py, s, tkind, prio))
                    cls = 1
            texts.append((px, py, h, rot, s, al, cls))

    def process(e, depth, inh_layer):
        t = e.dxftype()
        raw_layer = dec(e.dxf.layer).strip()
        layer = inh_layer if (raw_layer == "0" and inh_layer is not None) else raw_layer
        cls = layer_class(layer, mode)
        is_em_layer = bool(EMERG_LAYER_RE.search(layer))
        if cls == "exclude":
            # A registered fixture/switch symbol is electrical content wherever it was drawn
            # (e.g. 비상전등 blocks placed on A-DIM): layer exclusion never removes those.
            if t == "INSERT" and classify_block(dec(e.dxf.name).lower(), dec(e.dxf.name), mode, is_em_layer)[1]:
                cls = "annot"
            else:
                stats["excluded_layers"][layer] += 1
                return

        if t == "INSERT":
            bn_raw = e.dxf.name
            bn = dec(bn_raw)
            bl = bn.lower()
            if is_xref_block(bl) or bl in SKIP_BLOCKS:
                return
            if cls == "legend":
                flatten_into(e, cats["lg"])
                return
            if is_pasted_block(bl):
                # Clipboard group: its content is ordinary drawing content.
                if depth < 6:
                    try:
                        for ve in e.virtual_entities():
                            process(ve, depth + 1, layer)
                    except Exception:
                        pass
                return
            lbl, fk = classify_block(bl, bn, mode, is_em_layer)
            if fk is None or TICK_BLOCK_RE.match(bl):
                # Not a registered circuit fixture: classified by what the block IS (name/shape),
                # never by the layer it happens to sit on. Always drawn, never dropped.
                cat = block_category(bl, layer)
                if cat == "tk":
                    stats["ticks"] += 1
                else:
                    stats["unknown_blocks"][f"{bn}→{cat}"] += 1
                flatten_into(e, cats[cat])
                return
            px, py = e.dxf.insert.x + ox, e.dxf.insert.y + oy
            if not in_b(px, py):
                return
            rot_cad = float(e.dxf.get("rotation", 0.0) or 0.0)
            rot_svg = int(round((-rot_cad) % 360.0)) % 360
            if rot_svg > 356 or rot_svg < 4:
                rot_svg = 0
            elif 86 <= rot_svg <= 94:
                rot_svg = 90
            elif 176 <= rot_svg <= 184:
                rot_svg = 180
            elif 266 <= rot_svg <= 274:
                rot_svg = 270
            sx = round(float(e.dxf.get("xscale", 1.0) or 1.0), 3)
            sy = round(float(e.dxf.get("yscale", 1.0) or 1.0), 3)
            ensure_block(bl, bn_raw)
            if bl == "ldb":
                ldb_pts.append((px, py, rot_svg, sx, sy))
            elif fk in ("switch", "panel") or (mode == "light" and bl == "jb"):
                syms.append((px, py, bl, rot_svg, sx, sy))          # 스위치·박스
            elif NO_TRACE_LAYER_RE.search(layer) or (mode == "light" and fk == "power"):
                flatten_into(e, cats["mk"] if NO_TRACE_LAYER_RE.search(layer) else cats["fx"])
            else:
                if mode == "power":
                    fk = "power"
                fixtures.append((px, py, bl, lbl, fk, rot_svg, sx, sy))
            return

        if t in ("TEXT", "MTEXT", "ATTRIB"):
            add_text(e, layer, is_em_layer, parse_ckt=(cls != "legend"))
            return
        if t == "HATCH" and EXCLUDE_HATCH_LAYER_RE.search(layer):
            stats["excluded_layers"][f"{layer}(HATCH fill)"] += 1
            return
        if t in ("DIMENSION", "POINT", "ATTDEF", "VIEWPORT", "IMAGE", "WIPEOUT", "OLE2FRAME"):
            stats["ignored_types"][t] += 1
            return

        is_shape = False
        if t in ("LWPOLYLINE", "POLYLINE"):
            is_shape = bool(getattr(e, "is_closed", False) or getattr(e, "closed", False))
            if not is_shape and t == "LWPOLYLINE" and len(e) >= 3:
                # Drawn "open" but ends where it starts (capsule frames around circuit names,
                # symbol outlines): a shape, not a conduit run.
                pts = e.get_points("xy")
                is_shape = math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 15.0
        if cls == "legend":
            flatten_into(e, cats["lg"])
        elif cls == "wire" and is_shape:
            shapes.append((e, layer))
        elif cls == "wire" and t in ("LINE", "LWPOLYLINE", "POLYLINE", "SPLINE", "ARC") and not is_shape:
            # Only OPEN conduit lines are wiring. Closed polylines on wire layers are arrowheads,
            # boxes or symbol bodies and belong to 기타기호.
            wkind = "power" if mode == "power" else ("emerg" if is_em_layer else "normal")
            for pts in entity_polylines(e):
                if len(pts) == 2 and is_rise_shaft(pts, arrows, ox, oy):
                    cats["mk"].add_polyline(pts)      # 입상/입하 shaft: a symbol, never conduit
                    continue
                for i in range(len(pts) - 1):
                    x1, y1 = pts[i][0] + ox, pts[i][1] + oy
                    x2, y2 = pts[i + 1][0] + ox, pts[i + 1][1] + oy
                    if in_b(x1, y1) and in_b(x2, y2) and math.hypot(x2 - x1, y2 - y1) < 45000:
                        wires.append((x1, y1, x2, y2, wkind))
        elif cls == "zero":
            tmp = Sink()
            flatten_into(e, tmp)
            cats["bg"].segs.extend(s for s in tmp.segs if math.hypot(s[2] - s[0], s[3] - s[1]) <= LAYER0_MAX_SEG_MM)
            cats["bg"].fills.extend(tmp.fills)
        else:
            cat = geometry_category(layer)
            stats["annot_layers"][f"{layer}→{cat}"] += 1
            flatten_into(e, cats[cat])

    for e in msp:
        process(e, 0, None)

    # A closed shape on a wire layer that encloses a circuit-name text is that name's frame (회로명);
    # any other one is an arrowhead / box / symbol body (기타기호, or 트레이 for raceway layers).
    if shapes:
        tgrid = defaultdict(list)
        for tx_, ty_, *_ in ckt_texts:
            tgrid[(int((tx_ - ox) // 2000), int((ty_ - oy) // 2000))].append((tx_ - ox, ty_ - oy))
        for e, layer in shapes:
            tmp = Sink()
            flatten_into(e, tmp)
            if not tmp.segs:
                continue
            xs = [v for sg in tmp.segs for v in (sg[0], sg[2])]
            ys = [v for sg in tmp.segs for v in (sg[1], sg[3])]
            x0, x1, y0, y1 = min(xs) - 250, max(xs) + 250, min(ys) - 250, max(ys) + 250
            framed = False
            if x1 - x0 < 9000 and y1 - y0 < 3000:
                for gx in range(int(x0 // 2000), int(x1 // 2000) + 1):
                    for gy in range(int(y0 // 2000), int(y1 // 2000) + 1):
                        if any(x0 <= tx_ <= x1 and y0 <= ty_ <= y1 for tx_, ty_ in tgrid.get((gx, gy), ())):
                            framed = True
            cat = "cb" if framed else geometry_category(layer)
            stats["annot_layers"][f"{layer}(shape)→{cat}"] += 1
            cats[cat].segs.extend(tmp.segs)
            cats[cat].fills.extend(tmp.fills)

    # Texts that live inside exploded blocks (unknown symbols, callout boxes) are plain texts.
    for sink in cats.values():
        for x, y, h, rot, s, al in sink.texts:
            px, py = x + ox, y + oy
            if in_b(px, py) and len(s) <= 80:
                stats["text_total"] += 1
                texts.append((px, py, h, rot, s, al, 0))
        sink.texts = []
        sink.segs = [(a + ox, b + oy, c + ox, d + oy) for a, b, c, d in sink.segs
                     if in_b(a + ox, b + oy) and in_b(c + ox, d + oy)]
        sink.fills = [[(x + ox, y + oy) for x, y in poly] for poly in sink.fills
                      if all(in_b(x + ox, y + oy) for x, y in poly)]

    return {
        "wires": wires, "fixtures": fixtures, "syms": syms, "ldbs": ldb_pts,
        "ckt_texts": ckt_texts, "panel_pts": panel_pts, "texts": texts, "ref_texts": ref_texts,
        "rise": build_rise_markers(arrows, ref_items, ox, oy),
        "cats": cats, "stats": stats,
    }


def pt_seg_dist2(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    if l2 < 1e-6:
        return (px - x1) ** 2 + (py - y1) ** 2
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    qx, qy = x1 + t * dx, y1 + t * dy
    return (px - qx) ** 2 + (py - qy) ** 2


def trace_circuits_3stage(wires, fixtures, ckt_texts, mode, ref_texts=()):
    """
    3-Stage Precision CAD Circuit Topology Tracer:
      Stage 1: Strict normal/emerg/power kind separation + direct per-fixture ETEXT binding (<= 2.8m)
      Stage 2: Precision same-kind wire graph (350mm snap + 220mm T-junction union + 650mm fixture touch)
      Stage 3: Honest unlinked separation (unassigned fixtures kept distinct, NEVER cross-contaminated!)
    """
    kinds = ("normal", "emerg") if mode == "light" else ("power",)

    ckt_groups = defaultdict(lambda: {"labels": [], "fixtures": [], "wires": [], "kind": "normal", "direct": set()})
    kind_votes = defaultdict(Counter)
    for cx, cy, label, tkind, _ in ckt_texts:
        ckt_groups[label]["labels"].append((cx, cy))
        kind_votes[label][tkind] += 1
    for label, votes in kind_votes.items():
        ckt_groups[label]["kind"] = votes.most_common(1)[0][0]   # majority, not last-text-wins

    unlinked_fixtures = []
    bg_wires = []

    for kind in kinds:
        k_fx = [f for f in fixtures if f[4] == kind]
        k_tx = [t for t in ckt_texts if t[3] == kind]
        k_wires = [w for w in wires if w[4] == kind]

        # Spatial hash for same-kind circuit texts (cell = 3000mm)
        tx_grid = defaultdict(list)
        for tx in k_tx:
            tx_grid[(int(tx[0] // 3000), int(tx[1] // 3000))].append(tx)

        def nearest_tx(x, y, max_r):
            cx, cy = int(x // 3000), int(y // 3000)
            rad = int(max_r // 3000) + 1
            best = None
            best_d2 = max_r * max_r
            for gx in range(cx - rad, cx + rad + 1):
                for gy in range(cy - rad, cy + rad + 1):
                    for tx in tx_grid.get((gx, gy), ()):
                        d2 = (tx[0] - x) ** 2 + (tx[1] - y) ** 2
                        if d2 < best_d2:
                            best_d2 = d2
                            best = tx
            return best

        # --- STAGE 1: Direct per-fixture same-kind label binding (<= 2,800mm) ---
        fx_assigned = [None] * len(k_fx)
        fx_direct = set()
        fx_foreign = set()   # fixtures whose nearest note says "(3F)": never linked to a circuit here
        for i, f in enumerate(k_fx):
            hit = nearest_tx(f[0], f[1], 2800.0)
            if hit is not None:
                d_hit = ((hit[0] - f[0]) ** 2 + (hit[1] - f[1]) ** 2) ** 0.5
                d_ref = min((((rx - f[0]) ** 2 + (ry - f[1]) ** 2) ** 0.5 for rx, ry in ref_texts), default=1e9)
                if d_ref < d_hit and d_ref < 2800.0:
                    fx_foreign.add(i)
                    continue
                fx_assigned[i] = hit[2]
                fx_direct.add(i)     # its own circuit name stands next to it: trustworthy
            elif ref_texts and any(((rx - f[0]) ** 2 + (ry - f[1]) ** 2) ** 0.5 < 2800.0 for rx, ry in ref_texts):
                fx_foreign.add(i)

        # --- STAGE 2: Precision same-kind wire graph (350mm endpoint snap + 220mm T-junction) ---
        n_w = len(k_wires)
        parent = list(range(n_w))

        def find(a):
            while parent[a] != a:
                parent[a] = parent[parent[a]]
                a = parent[a]
            return a

        def union(a, b):
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[rb] = ra

        # Endpoint spatial hash (350mm tolerance) + track vertex degree to only T-check true open ends
        SNAP = 350.0
        ep_grid = defaultdict(list)
        ep_deg = Counter()
        for wi, (x1, y1, x2, y2, _) in enumerate(k_wires):
            ep_deg[(int(round(x1 / 50)), int(round(y1 / 50)))] += 1
            ep_deg[(int(round(x2 / 50)), int(round(y2 / 50)))] += 1
            for ex, ey in ((x1, y1), (x2, y2)):
                gx, gy = int(ex // SNAP), int(ey // SNAP)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        for owi, ox, oy in ep_grid.get((gx + dx, gy + dy), ()):
                            if find(wi) != find(owi) and (ox - ex) ** 2 + (oy - ey) ** 2 <= SNAP * SNAP:
                                union(wi, owi)
                ep_grid[(gx, gy)].append((wi, ex, ey))

        # Segment spatial hash (cell = 1000mm) for T-junctions & fixture-wire touch
        SEG_CELL = 1000.0
        seg_grid = defaultdict(list)
        for wi, (x1, y1, x2, y2, _) in enumerate(k_wires):
            gx0, gx1 = int(min(x1, x2) // SEG_CELL), int(max(x1, x2) // SEG_CELL)
            gy0, gy1 = int(min(y1, y2) // SEG_CELL), int(max(y1, y2) // SEG_CELL)
            if (gx1 - gx0) * (gy1 - gy0) > 400:
                continue
            for gx in range(gx0, gx1 + 1):
                for gy in range(gy0, gy1 + 1):
                    seg_grid[(gx, gy)].append(wi)

        # T-junction check: only for true open wire endpoints (degree == 1) landing on another segment (<= 220mm)
        TJ_D2 = 220.0 * 220.0
        for wi, (x1, y1, x2, y2, _) in enumerate(k_wires):
            for ex, ey in ((x1, y1), (x2, y2)):
                if ep_deg[(int(round(ex / 50)), int(round(ey / 50)))] > 1:
                    continue
                gx, gy = int(ex // SEG_CELL), int(ey // SEG_CELL)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        for owi in seg_grid.get((gx + dx, gy + dy), ()):
                            if find(wi) == find(owi):
                                continue
                            s = k_wires[owi]
                            if pt_seg_dist2(ex, ey, s[0], s[1], s[2], s[3]) <= TJ_D2:
                                union(wi, owi)

        # --- FIXTURE-BRIDGING: in CAD, wires terminate on opposite edges of a fixture (~1m wide),
        # so union all same-kind wires that touch the SAME physical fixture (<= 800mm)! ---
        def wires_touching(x, y, max_r):
            gx, gy = int(x // SEG_CELL), int(y // SEG_CELL)
            rad = int(max_r // SEG_CELL) + 1
            hits = []
            checked = set()
            r2 = max_r * max_r
            for dx in range(-rad, rad + 1):
                for dy in range(-rad, rad + 1):
                    for wi in seg_grid.get((gx + dx, gy + dy), ()):
                        if wi in checked:
                            continue
                        checked.add(wi)
                        s = k_wires[wi]
                        if pt_seg_dist2(x, y, s[0], s[1], s[2], s[3]) <= r2:
                            hits.append(wi)
            return hits

        fx_wires = []
        for f in k_fx:
            tw = wires_touching(f[0], f[1], 800.0)
            fx_wires.append(tw)
            if len(tw) >= 2:
                w0 = tw[0]
                for wj in tw[1:]:
                    union(w0, wj)

        def nearest_wire_comp(x, y, max_r):
            gx, gy = int(x // SEG_CELL), int(y // SEG_CELL)
            rad = int(max_r // SEG_CELL) + 1
            best_wi = -1
            best_d2 = max_r * max_r
            checked = set()
            for dx in range(-rad, rad + 1):
                for dy in range(-rad, rad + 1):
                    for wi in seg_grid.get((gx + dx, gy + dy), ()):
                        if wi in checked:
                            continue
                        checked.add(wi)
                        s = k_wires[wi]
                        d2 = pt_seg_dist2(x, y, s[0], s[1], s[2], s[3])
                        if d2 < best_d2:
                            best_d2 = d2
                            best_wi = wi
            return find(best_wi) if best_wi >= 0 else -1

        # Seed component -> circuit labels from Stage 1 fixtures + same-kind texts touching wire (<= 2,200mm)
        comp_seeds = defaultdict(list)  # comp -> [(x, y, ckt_id)]
        fx_comp = [-1] * len(k_fx)
        for i, f in enumerate(k_fx):
            comp = find(fx_wires[i][0]) if fx_wires[i] else nearest_wire_comp(f[0], f[1], 1100.0)
            fx_comp[i] = comp
            if comp >= 0 and fx_assigned[i] is not None:
                comp_seeds[comp].append((f[0], f[1], fx_assigned[i]))
        for tx in k_tx:
            comp = nearest_wire_comp(tx[0], tx[1], 2200.0)
            if comp >= 0:
                comp_seeds[comp].append((tx[0], tx[1], tx[2]))

        # Propagate along same-kind wire components for Stage 2 unlabeled fixtures
        for i, f in enumerate(k_fx):
            if fx_assigned[i] is not None or i in fx_foreign:
                continue
            comp = fx_comp[i]
            if comp >= 0 and comp in comp_seeds:
                seeds = comp_seeds[comp]
                uniq = {s[2] for s in seeds}
                if len(uniq) == 1:
                    fx_assigned[i] = next(iter(uniq))
                else:
                    best = min(seeds, key=lambda s: (s[0] - f[0]) ** 2 + (s[1] - f[1]) ** 2)
                    if (best[0] - f[0]) ** 2 + (best[1] - f[1]) ** 2 <= 6000.0 ** 2:
                        fx_assigned[i] = best[2]

        # Record assigned vs honestly unlinked fixtures
        for i, f in enumerate(k_fx):
            cid = fx_assigned[i]
            if cid is not None:
                ckt_groups[cid]["fixtures"].append(f)
                if i in fx_direct:
                    ckt_groups[cid]["direct"].add(id(f))
            else:
                unlinked_fixtures.append(f)

        # Assign each wire segment to its circuit (or bg_wires)
        for wi, seg in enumerate(k_wires):
            comp = find(wi)
            if comp in comp_seeds:
                seeds = comp_seeds[comp]
                uniq = {s[2] for s in seeds}
                if len(uniq) == 1:
                    ckt_groups[next(iter(uniq))]["wires"].append(seg)
                else:
                    mx, my = (seg[0] + seg[2]) * 0.5, (seg[1] + seg[3]) * 0.5
                    best = min(seeds, key=lambda s: (s[0] - mx) ** 2 + (s[1] - my) ** 2)
                    if (best[0] - mx) ** 2 + (best[1] - my) ** 2 <= 6500.0 ** 2:
                        ckt_groups[best[2]]["wires"].append(seg)
                    else:
                        bg_wires.append(seg)
            else:
                bg_wires.append(seg)

    return ckt_groups, unlinked_fixtures, bg_wires


SWITCH_SUFFIX_RE = re.compile(r"^(.*\d)([a-z])$")
OUTLIER_MM = 9000.0   # a fixture this far from every sibling of its circuit is a mis-link


def merge_switch_groups(ckt_groups):
    """LD3a / LD3b are two SWITCH groups on ONE breaker (LD3). The breaker schedule only knows
    LD3, so a/b groups are merged into the base circuit; the original names stay as aliases and
    the per-switch fixture counts are kept in `sub`."""
    merged = {}
    for cid, grp in ckt_groups.items():
        m = SWITCH_SUFFIX_RE.match(cid)
        base = m.group(1) if m else cid
        g = merged.setdefault(base, {"labels": [], "fixtures": [], "wires": [], "kind": grp["kind"],
                                     "alias": [], "sub": {}, "direct": set()})
        g["direct"] |= grp["direct"]
        g["labels"].extend(grp["labels"])
        g["fixtures"].extend(grp["fixtures"])
        g["wires"].extend(grp["wires"])
        g["alias"].append(cid)
        if grp["fixtures"]:
            g["sub"][cid] = len(grp["fixtures"])
    return merged


def drop_outliers(groups, unlinked):
    """Fixtures isolated from the rest of their circuit are almost certainly wrong links
    (a label of a neighbouring zone, a note for another floor ...). An honest `unlinked` beats a wrong link."""
    moved = []
    for cid, g in groups.items():
        fxs = g["fixtures"]
        if len(fxs) < 3:
            continue
        keep = []
        for i, f in enumerate(fxs):
            nn = min((((f[0] - o[0]) ** 2 + (f[1] - o[1]) ** 2) ** 0.5 for j, o in enumerate(fxs) if j != i), default=0)
            # Only links inherited through a wire network are doubted; a fixture with its own
            # circuit name beside it is kept even when it stands alone in its room.
            if nn > OUTLIER_MM and id(f) not in g["direct"]:
                moved.append((cid, f))
                unlinked.append(f)
            else:
                keep.append(f)
        g["fixtures"] = keep
    return moved


def to_int_xy(x, y, bounds, w, h):
    bx0, bx1, by0, by1 = bounds
    ix = int(round((x - bx0) / max(1.0, bx1 - bx0) * w))
    iy = int(round((1.0 - (y - by0) / max(1.0, by1 - by0)) * h))
    return max(0, min(w, ix)), max(0, min(h, iy))


def pack_segments_flat(segs, bounds, w, h, min_len=2):
    """Pack ARCHITECTURE segments into a compact flat integer array [x1,y1,x2,y2,...]."""
    out = []
    seen = set()
    bx0, bx1, by0, by1 = bounds
    span_x = max(1.0, bx1 - bx0)
    span_y = max(1.0, by1 - by0)
    for x1, y1, x2, y2, *_ in segs:
        if not ((bx0 <= x1 <= bx1 and by0 <= y1 <= by1) or (bx0 <= x2 <= bx1 and by0 <= y2 <= by1)):
            continue
        ix1 = int(round((x1 - bx0) / span_x * w))
        iy1 = int(round((1.0 - (y1 - by0) / span_y) * h))
        ix2 = int(round((x2 - bx0) / span_x * w))
        iy2 = int(round((1.0 - (y2 - by0) / span_y) * h))
        if abs(ix2 - ix1) + abs(iy2 - iy1) < min_len:
            continue
        k = (ix1, iy1, ix2, iy2) if (ix1, iy1) <= (ix2, iy2) else (ix2, iy2, ix1, iy1)
        if k in seen:
            continue
        seen.add(k)
        out.extend((ix1, iy1, ix2, iy2))
    return out


def make_proj(bounds, w, h):
    """Model-space mm -> canvas units (Y down), kept at 0.1 unit (~3mm) precision."""
    bx0, bx1, by0, by1 = bounds
    kx = w / max(1.0, bx1 - bx0)
    ky = h / max(1.0, by1 - by0)

    def proj(x, y):
        return _num((x - bx0) * kx), _num((by1 - y) * ky)
    return proj


def pack_flat(segs, proj):
    """Electrical segments -> flat [x1,y1,x2,y2,...]. Nothing is dropped except exact duplicates
    and zero-length segments (no minimum-length filter: strand ticks are only ~200mm long)."""
    out = []
    seen = set()
    for x1, y1, x2, y2, *_ in segs:
        a = proj(x1, y1)
        b = proj(x2, y2)
        if a == b:
            continue
        k = (a, b) if a <= b else (b, a)
        if k in seen:
            continue
        seen.add(k)
        out.extend((a[0], a[1], b[0], b[1]))
    return out


def pack_fills(fills, proj):
    out = []
    for poly in fills:
        flat = []
        for x, y in poly:
            flat.extend(proj(x, y))
        if len(flat) >= 6:
            out.append(flat)
    return out


def pack_texts(texts, proj, mm_per_unit):
    """-> [[x, y, h, str, cls, rot, align], ...] (trailing zero fields trimmed)."""
    out = []
    seen = set()
    for x, y, h, rot, s, al, cls in texts:
        px, py = proj(x, y)
        hh = _num((h if h and h > 0 else 250.0) / mm_per_unit, 2)
        key = (px, py, s)
        if key in seen:
            continue
        seen.add(key)
        item = [px, py, hh, s, cls, int(round(-rot)) % 360, al]
        while len(item) > 4 and not item[-1]:
            item.pop()
        out.append(item)
    return out


def pack_instance(x, y, bl, rot, sx, sy, proj):
    px, py = proj(x, y)
    item = [px, py, bl, rot, sx, sy]
    if sx == 1 and sy == 1:
        item = item[:4]
        if not rot:
            item.pop()
    else:
        item[4], item[5] = _num(sx, 3), _num(sy, 3)
    return item


def parse_args():
    ap = argparse.ArgumentParser(description="Build assets/floors/*.json from the electrical DXFs.")
    ap.add_argument("--dxf-dir", default=DXF_DIR, help="folder with {FLOOR}_light.dxf / {FLOOR}_power.dxf / xr__*.dxf")
    ap.add_argument("--panels", default=PANELS_DXF, help="panel schedule DXF (EE-235~282)")
    ap.add_argument("--out", default=OUT_DIR, help="output folder (assets/floors)")
    ap.add_argument("--floors", default="", help="comma separated floor codes to rebuild (default: all)")
    return ap.parse_args()


def main():
    global DXF_DIR, PANELS_DXF, OUT_DIR
    args = parse_args()
    DXF_DIR, PANELS_DXF, OUT_DIR = args.dxf_dir, args.panels, args.out
    only_floors = {c.strip().upper() for c in args.floors.split(",") if c.strip()}
    os.makedirs(OUT_DIR, exist_ok=True)

    print("Parsing panels from", PANELS_DXF)
    panels = parse_panels()
    by_fl_ckt, by_ckt = build_panel_index(panels)
    print(f"Loaded {len(panels)} panels, {sum(len(p['rows']) for p in panels)} breaker rows.")

    arch_cache = {}
    global_floors = []
    global_search = []
    cross_errors = 0

    for code, label, xr_file, dx, dy, y_band, l_off, p_off in FLOOR_META:
        if only_floors and code not in only_floors:
            continue
        print(f"\n=== Processing {code} ({label}) ===")
        cache_key = (xr_file, dx, dy, y_band)
        if cache_key not in arch_cache:
            arch_cache[cache_key] = load_arch_segments(xr_file, dx, dy, y_band)
        arch_segs = arch_cache[cache_key]

        elec_pts = []
        for mode, off in [("light", l_off), ("power", p_off)]:
            d = ezdxf.readfile(os.path.join(DXF_DIR, f"{code}_{mode}.dxf"), encoding="cp949")
            for e in d.modelspace():
                if e.dxftype() == "INSERT":
                    elec_pts.append((e.dxf.insert.x + off[0], e.dxf.insert.y + off[1]))
        bounds = compute_bounds(arch_segs, elec_pts)
        span_x = max(1.0, bounds[1] - bounds[0])
        span_y = max(1.0, bounds[3] - bounds[2])
        w = COORD_W
        h = max(2000, int(round(w * span_y / span_x)))
        mm_per_unit = span_x / w
        proj = make_proj(bounds, w, h)

        # 1. Architectural vector JSON
        arch_flat = pack_segments_flat(arch_segs, bounds, w, h, min_len=3)
        arch_path = os.path.join(OUT_DIR, f"{code}-arch.json")
        arch_bytes = json.dumps({"w": w, "h": h, "s": arch_flat}, separators=(",", ":")).encode("utf-8")
        with open(arch_path, "wb") as f:
            f.write(arch_bytes)
        arch_gz = len(gzip.compress(arch_bytes, compresslevel=9))
        print(f"  arch : {len(arch_flat)//4:5d} segs | raw={len(arch_bytes)//1024:3d}KB | gzip={arch_gz//1024:3d}KB")

        floor_blocks = {}
        floor_panel_coords = {}
        mode_data = {}
        used_panel_ids = set()

        for mode, off in [("light", l_off), ("power", p_off)]:
            dxf_path = os.path.join(DXF_DIR, f"{code}_{mode}.dxf")
            ex = extract_elec(dxf_path, off[0], off[1], mode, bounds, mm_per_unit, floor_blocks)
            wires, fixtures, ckt_texts = ex["wires"], ex["fixtures"], ex["ckt_texts"]
            panel_pts, ldb_pts, stats = ex["panel_pts"], ex["ldbs"], ex["stats"]

            for px, py, pname in panel_pts:
                if pname not in floor_panel_coords:
                    sx, sy = px, py
                    if ldb_pts:
                        nl = min(ldb_pts, key=lambda l: (l[0] - px) ** 2 + (l[1] - py) ** 2)
                        if (nl[0] - px) ** 2 + (nl[1] - py) ** 2 < 6000 ** 2:
                            sx, sy = nl[0], nl[1]
                    floor_panel_coords[pname] = to_int_xy(sx, sy, bounds, w, h)

            ckt_groups, unlinked_fx, bg_wires = trace_circuits_3stage(
                wires, fixtures, ckt_texts, mode, ex["ref_texts"])
            n_raw_groups = len(ckt_groups)
            ckt_groups = merge_switch_groups(ckt_groups)
            outliers = drop_outliers(ckt_groups, unlinked_fx)
            if outliers:
                print(f"         dropped {len(outliers)} outlier link(s) (>{OUTLIER_MM/1000:.0f}m from siblings) -> unlinked: "
                      + ", ".join(sorted({c for c, _ in outliers})[:12]))
            print(f"         circuits: {n_raw_groups} labels -> {len(ckt_groups)} breaker circuits (a/b switch groups merged)")

            circuits_out = []
            linked_fx_total = 0
            for ckt_id, grp in sorted(ckt_groups.items()):
                info = match_circuit(code, ckt_id, mode, by_fl_ckt, by_ckt, panels)
                if not info and not grp["fixtures"]:
                    continue

                # Audit zero normal/emerg cross-contamination!
                if mode == "light":
                    is_em_ckt = grp["kind"] == "emerg"
                    for f in grp["fixtures"]:
                        if (f[4] == "emerg") != is_em_ckt:
                            cross_errors += 1

                if grp["fixtures"]:
                    mx = sum(f[0] for f in grp["fixtures"]) / len(grp["fixtures"])
                    my = sum(f[1] for f in grp["fixtures"]) / len(grp["fixtures"])
                    anchor = min(grp["fixtures"], key=lambda f: (f[0] - mx) ** 2 + (f[1] - my) ** 2)
                    lx, ly = anchor[0], anchor[1]
                else:
                    lx = sum(p[0] for p in grp["labels"]) / len(grp["labels"])
                    ly = sum(p[1] for p in grp["labels"]) / len(grp["labels"])
                cx, cy = to_int_xy(lx, ly, bounds, w, h)

                fx_objs = []
                f_counts = Counter()
                for fx, fy, bl, flbl, fk, rot_svg, fsx, fsy in grp["fixtures"]:
                    fx_objs.append(pack_instance(fx, fy, bl, rot_svg, fsx, fsy, proj))
                    f_counts[flbl] += 1
                linked_fx_total += len(fx_objs)

                w_flat = pack_flat(grp["wires"], proj)
                summary = ", ".join(f"{k} ×{v}" for k, v in f_counts.most_common(3)) if f_counts else ""
                is_emerg = (grp["kind"] == "emerg") or bool(EMERG_CKT_RE.match(ckt_id))
                ck_kind = "비상전등" if (mode == "light" and is_emerg) else ("일반전등" if mode == "light" else "전열")

                entry = {
                    "id": ckt_id,
                    "x": cx,
                    "y": cy,
                    "kind": ck_kind,
                    "n": len(fx_objs),
                    "sum": summary,
                    "fx": fx_objs,
                }
                aliases = sorted(a for a in grp["alias"] if a != ckt_id)
                if aliases:
                    entry["alias"] = aliases                    # e.g. LD3a, LD3b (switch groups)
                if len(grp["sub"]) > 1:
                    entry["sub"] = dict(sorted(grp["sub"].items()))   # fixtures per switch group
                if w_flat:
                    entry["w"] = w_flat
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

                for al in aliases:   # searching "LD3a" must find the merged LD3 circuit as well
                    global_search.append(global_search[-1][:2] + [al] + global_search[-1][3:])
                circuits_out.append(entry)

            # Separate unlinked fixtures cleanly (never forced into wrong circuits!)
            # [x, y, blk, rot, label, kindCode, sx, sy]
            unlinked_out = []
            for fx, fy, bl, flbl, fk, rot_svg, fsx, fsy in unlinked_fx:
                px, py = proj(fx, fy)
                item = [px, py, bl, rot_svg, flbl, 1 if fk == "emerg" else (2 if fk == "power" else 0)]
                if fsx != 1 or fsy != 1:
                    item.extend((_num(fsx, 3), _num(fsy, 3)))
                unlinked_out.append(item)

            bg_n = pack_flat([s for s in bg_wires if s[4] == "normal"], proj)
            bg_e = pack_flat([s for s in bg_wires if s[4] == "emerg"], proj)
            bg_p = pack_flat([s for s in bg_wires if s[4] == "power"], proj)
            ldb_out = []  # [x, y, rot, sx, sy] (trailing defaults trimmed)
            for lx, ly, r, lsx, lsy in ldb_pts:
                it = list(proj(lx, ly))
                scaled = lsx != 1 or lsy != 1
                if r or scaled:
                    it.append(r)
                if scaled:
                    it.extend((_num(lsx, 3), _num(lsy, 3)))
                ldb_out.append(it)
            sym_out = [pack_instance(sx_, sy_, bl, r, ssx, ssy, proj) for sx_, sy_, bl, r, ssx, ssy in ex["syms"]]

            md = {
                "fixtures": len(fixtures),
                "linkedFixtures": linked_fx_total,
                "unlinkedFixtures": len(unlinked_out),
                "bgWn": bg_n,
                "bgWe": bg_e,
                "bgWp": bg_p,
                "ldbs": ldb_out,
                "unlinked": unlinked_out,
                "circuits": circuits_out,
                # --- faithful drawing content (v2) ---
                "syms": sym_out,                              # 스위치·박스 instances: [x, y, blk, rot, sx, sy]
                # Loose geometry by OBJECT TYPE (v3): {cat: {"s": flat segments, "f": fill polygons}}
                "g": {
                    cat: {k: v for k, v in (("s", pack_flat(sk.segs, proj)), ("f", pack_fills(sk.fills, proj))) if v}
                    for cat, sk in sorted(ex["cats"].items())
                    if sk.segs or sk.fills
                },
                "tx": pack_texts(ex["texts"], proj, mm_per_unit),
                # 입상/입하 markers: [x, y, [notes...], targetFloorCode|null]
                "rise": [[*proj(rx, ry), notes, fl] for rx, ry, notes, fl in ex["rise"]],
            }
            mode_data[mode] = md
            matched_n = sum(1 for c in circuits_out if c["panel"])
            ckt_w = sum(len(c.get("w", ())) for c in circuits_out) // 4
            print(
                f"  {mode:5s}: fx={len(fixtures):4d} (linked={linked_fx_total:4d}, unlinked={len(unlinked_out):3d}) "
                f"| syms={len(sym_out):4d} | wires={len(wires):5d} (ckt={ckt_w}, bg={(len(bg_n)+len(bg_e)+len(bg_p))//4}) "
                f"| ckts={len(circuits_out):3d} (panel={matched_n})"
            )
            print(
                "         by type (segs): "
                + ", ".join(f"{c}={len(v.get('s', ())) // 4}" for c, v in md["g"].items())
                + f" | switch/box inst={len(sym_out)} | texts={len(md['tx'])}"
            )
            if stats["unknown_blocks"]:
                print("         drawn-as-is (unregistered) blocks:",
                      ", ".join(f"{k}×{v}" for k, v in stats["unknown_blocks"].most_common(12)))
            if stats["annot_layers"]:
                print("         unclassified layers kept as annotation:",
                      ", ".join(f"{k}({v})" for k, v in stats["annot_layers"].most_common(12)))
            if stats["excluded_layers"]:
                print("         EXCLUDED layers:",
                      ", ".join(f"{k}({v})" for k, v in stats["excluded_layers"].most_common(12)))

        floor_panels = []
        for p in panels:
            if p["floor"] == code or p["id"] in used_panel_ids:
                xy = floor_panel_coords.get(p["name"].upper())
                if not xy:
                    c_pts = []
                    for m in ("light", "power"):
                        for c in mode_data[m]["circuits"]:
                            if c["panel"] == p["id"]:
                                c_pts.append((c["x"], c["y"]))
                    if c_pts:
                        xy = (
                            int(round(sum(a for a, _ in c_pts) / len(c_pts))),
                            int(round(sum(b for _, b in c_pts) / len(c_pts))),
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

        def p_sort(p):
            same = 0 if p["floorCode"] == code else 1
            grp = 0 if p["name"].startswith("LN-") else (1 if p["name"].startswith("LE-") else 2)
            return (same, grp, p["name"])
        floor_panels.sort(key=p_sort)

        floor_obj = {
            "v": 3,
            "mm": round(mm_per_unit, 2),   # millimetres per canvas unit
            "code": code,
            "name": label,
            "w": w,
            "h": h,
            "arch": f"assets/floors/{code}-arch.json",
            "blocks": floor_blocks,
            "light": mode_data["light"],
            "power": mode_data["power"],
            "panels": floor_panels,
        }
        out_json = os.path.join(OUT_DIR, f"{code}.json")
        raw_bytes = json.dumps(floor_obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        with open(out_json, "wb") as f:
            f.write(raw_bytes)
        gz_sz = len(gzip.compress(raw_bytes, compresslevel=9))
        print(f"  JSON : blocks={len(floor_blocks):2d} | raw={len(raw_bytes)//1024:3d}KB | gzip={gz_sz//1024:3d}KB | panels={len(floor_panels)}")

        global_floors.append({
            "code": code,
            "name": label,
            "lightCircuits": len(mode_data["light"]["circuits"]),
            "powerCircuits": len(mode_data["power"]["circuits"]),
            "lightFixtures": mode_data["light"]["fixtures"],
            "powerFixtures": mode_data["power"]["fixtures"],
            "panels": len(floor_panels),
        })

    if only_floors:
        print(f"\nPartial build ({', '.join(sorted(only_floors))}): index.json left untouched. cross_errors={cross_errors}")
        return
    idx_path = os.path.join(OUT_DIR, "index.json")
    with open(idx_path, "w", encoding="utf-8") as f:
        json.dump({"floors": global_floors, "search": global_search}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"\nDONE! index.json: {os.path.getsize(idx_path)//1024}KB | search={len(global_search)} | cross_errors={cross_errors}")


if __name__ == "__main__":
    main()
