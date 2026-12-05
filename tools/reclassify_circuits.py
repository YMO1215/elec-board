"""
Reclassify all floor JSONs (assets/floors/*.json + index.json) without requiring original DWG/DXF files:

1. Vertical-riser zones (계단실, 엘리베이터, 엘리베이터홀, EPS실, PS실, EV기계실, ELEV.PIT):
   - Populates `floor["zones"]` from `tools/core_zones.py` along with nearby 입상/입하 riser notes.
   - Separates fixtures inside those zones out of floor branch circuits into `mode["zoneFx"]`.
2. Adjacent-label-first circuit classification:
   - Recognises all circuit texts in `tx` (including panel-matched labels previously left as cls=0).
   - Filters out CONTROL NO / PSxx callout-stack headers so they don't steal fixture labels.
   - Assigns every non-zone fixture to its closest kind-compatible adjacent circuit label first;
     unlabeled fixtures (restrooms with a/b/c, mid-row fixtures, outlets with D/E only) fall back
     to their existing wire-traced circuit if kind-compatible and non-outlier.
   - Merges switch-group suffixes (LA5a / LA5b -> LA5) into the breaker circuit while keeping
     aliases & sub counts.
3. Preserves every CAD wire segment by moving wires of removed/empty circuits into bgWn/bgWe/bgWp.
4. Rebuilds assets/floors/index.json cleanly.
"""

import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from core_zones import FLOOR_ZONES

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FLOORS_DIR = os.path.join(ROOT, "assets", "floors")
FLOORS = ["PIT", "B2", "B1", "1F", "2F", "3F", "4F", "5F", "6F", "RF"]

# Block metadata (matches build_elec_cad.py)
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
    "ednl": ("비상 다운라이트", "emerg"),
    "cl-2": ("조경/직부등", "normal"),
    "il2-b": ("백열/직부등", "normal"),
    "eil-b": ("비상 직부등", "emerg"),
    "exl": ("유도등", "emerg"),
    "r1": ("1구 콘센트", "power"),
    "r2": ("2구 콘센트", "power"),
    "r3": ("방수 콘센트", "power"),
    "r4": ("4구 콘센트", "power"),
    "jb": ("정션박스", "power"),
    "fr2": ("바닥 콘센트", "power"),
    "wr2": ("방우 콘센트", "power"),
    "h1": ("전열기기", "power"),
}

EMERG_BLOCK_RE = re.compile(r"^(?:e-?led|efl|ednl|eil|exl|em)", re.I)
EMERG_CKT_RE = re.compile(r"^(?:LE[A-H]|RE[A-H]|PE[A-H]|EL[-A-Z0-9]|EM[-A-Z0-9])", re.I)
CORE_E_NORM_RE = re.compile(r"^LE[-]?\d+", re.I)
IGNORE_LABEL_RE = re.compile(
    r"^(?:PS\d+|M-\d+|W-\d+|TR\d+|C\d+|A\d+|S\d+|E\d+|F-\d+|B\d+F?|\d+F|H\d+|L\d|R\d|LCP|WP|SW|AV|TV|PDP|CCTV)$",
    re.I,
)
# Only promote cls==0 texts that clearly look like core/panel-specific circuit names
# (never generic 2-char symbol/tenant tags like H1, L1, R1, R2).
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


def build_panel_lookup(panels, floor_code):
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

    cands_sorted = sorted(cands, key=score, reverse=True)
    return cands_sorted[0]


def base_circuit_id(raw_label, exact_panel_ckts):
    s = raw_label.strip()
    su = s.upper()
    # Keep exact panel breaker ID if the panel itself lists a suffixed breaker
    if su in exact_panel_ckts:
        return s
    m = SUFFIX_RE.match(s)
    if m:
        return m.group(1)
    return s


def ckt_text_kind(label, mode, floor_code, by_norm):
    if mode == "power":
        return "power"
    if EMERG_CKT_RE.match(label) and not CORE_E_NORM_RE.match(label):
        return "emerg"
    # Check panel schedule (e.g. LE1-1 on LE-2-1 is emergency)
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
        # Collect riser texts inside or close to this zone (filtered by core when applicable)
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
        # Center of largest rect for label placement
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


def reclassify_mode(floor_data, floor_code, mode, zones, by_norm, exact_panel_ckts):
    md = floor_data[mode]
    mm = floor_data.get("mm") or 33.0

    # 1. Gather ALL existing fixtures with their previous circuit ID & metadata
    old_ckt_meta = {}
    all_fixtures = []  # (x, y, bl, rot, sx, sy, old_ckt_id, old_kind)
    # Preserve all wires from old circuits so we never lose CAD wiring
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
    # Idempotency: also include any previously separated zoneFx when re-running
    for zf in md.get("zoneFx", []):
        rot = zf[3] if len(zf) > 3 else 0
        sx = zf[7] if len(zf) > 7 else 1
        sy = zf[8] if len(zf) > 8 else 1
        ok = "비상전등" if (len(zf) > 5 and zf[5] == 1) else ("전열" if mode == "power" else "일반전등")
        all_fixtures.append((zf[0], zf[1], zf[2], rot, sx, sy, None, ok))

    # Merge all old circuit wires into bgWn/bgWe/bgWp so CAD wire drawing stays 100% lossless
    if old_wires_by_kind["normal"]:
        md["bgWn"] = (md.get("bgWn") or []) + old_wires_by_kind["normal"]
    if old_wires_by_kind["emerg"]:
        md["bgWe"] = (md.get("bgWe") or []) + old_wires_by_kind["emerg"]
    if old_wires_by_kind["power"]:
        md["bgWp"] = (md.get("bgWp") or []) + old_wires_by_kind["power"]

    # 2. Identify all circuit texts in md["tx"] + detect CONTROL NO / PSxx callout headers
    tx_list = md.get("tx", [])
    callout_anchors = []
    for t in tx_list:
        s = t[3].strip()
        if re.search(r"CONTROL\s*NO|^PS\d{1,2}$|^\(PS\d+", s, re.I):
            callout_anchors.append((t[0], t[1]))

    ckt_texts = []  # (idx, x, y, raw_str, base_id, kind)
    for idx, t in enumerate(tx_list):
        s = t[3].strip()
        cls = t[4] if len(t) > 4 else 0
        if cls == 2:
            continue
        is_ckt = False
        if cls == 1:
            is_ckt = True
        elif len(s) >= 3 and not IGNORE_LABEL_RE.match(s) and PROMOTE_CKT_RE.match(s):
            is_ckt = True
        if is_ckt:
            # Ensure cls=1 in tx so the CAD canvas makes it clickable & colored
            if len(t) < 5:
                while len(t) < 4:
                    t.append(0)
                t.append(1)
            else:
                t[4] = 1
            bid = base_circuit_id(s, exact_panel_ckts)
            tkind = ckt_text_kind(bid, mode, floor_code, by_norm)
            ckt_texts.append([idx, t[0], t[1], s, bid, tkind, False])

    # Mark stacked callout circuit lists (e.g., LA1 / LA2 directly under CONTROL NO: PS01 or beside PS15)
    r_anchor = 2200.0 / mm
    r_stack_x = 550.0 / mm
    r_stack_y = 950.0 / mm
    for i, ct in enumerate(ckt_texts):
        _, x, y, _, _, _, _ = ct
        near_anchor = any(abs(x - ax) <= r_anchor and abs(y - ay) <= r_anchor for ax, ay in callout_anchors)
        if not near_anchor:
            continue
        # Check if stacked vertically with another circuit text
        has_stack = False
        for j, ot in enumerate(ckt_texts):
            if i == j:
                continue
            dx = abs(x - ot[1])
            dy = abs(y - ot[2])
            if dx <= r_stack_x and 4.0 <= dy <= r_stack_y:
                has_stack = True
                break
        if has_stack:
            ct[6] = True  # is_callout

    direct_cands = [ct for ct in ckt_texts if not ct[6]]

    # 3. Separate vertical-riser zone fixtures first!
    zone_fx = []
    floor_fixtures = []
    for item in all_fixtures:
        x, y, bl, rot, sx, sy, old_ckt, old_kind = item
        hit_zone = None
        for z in zones:
            if pt_in_rects(x, y, z["rects"], pad=4.0):
                hit_zone = z
                break
        if hit_zone is not None:
            fk = fixture_kind(bl, mode, old_kind)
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

    # 4. Classify non-zone fixtures:
    #    Priority 1: Direct adjacent circuit label (kind-compatible, within R_DIRECT)
    #    Priority 2: Existing wire-traced circuit (if kind-compatible & non-outlier)
    r_direct_mm = 2300.0 if mode == "light" else 2700.0
    r_direct = r_direct_mm / mm

    # Spatial index on direct_cands
    CELL = 250.0
    cand_grid = defaultdict(list)
    for ct in direct_cands:
        cand_grid[(int(ct[1] // CELL), int(ct[2] // CELL))].append(ct)
    rad_cells = int(math.ceil(r_direct / CELL)) + 1

    assigned_direct = {}  # fixture index -> (base_id, raw_label, kind)
    fallback_cands = []   # (fixture index, old_ckt_id, kind)

    for fi, item in enumerate(floor_fixtures):
        x, y, bl, rot, sx, sy, old_ckt, old_kind = item
        fk = fixture_kind(bl, mode, old_kind)
        gx, gy = int(x // CELL), int(y // CELL)
        best = None
        best_score = r_direct
        for dx_c in range(-rad_cells, rad_cells + 1):
            for dy_c in range(-rad_cells, rad_cells + 1):
                for ct in cand_grid.get((gx + dx_c, gy + dy_c), ()):
                    if ct[5] != fk:
                        continue
                    dx = ct[1] - x
                    dy = ct[2] - y
                    d = math.hypot(dx, dy)
                    if d > r_direct:
                        continue
                    # Slight preference for labels placed right/below-right of the symbol (standard CAD convention)
                    bias = 0.92 if (dx >= -15 and dy >= -20) else 1.0
                    sc = d * bias
                    if sc < best_score:
                        best_score = sc
                        best = ct
        if best is not None:
            assigned_direct[fi] = (best[4], best[3], fk)
        elif old_ckt:
            old_base = base_circuit_id(old_ckt, exact_panel_ckts)
            old_k = ckt_text_kind(old_base, mode, floor_code, by_norm)
            if old_k == fk:
                fallback_cands.append((fi, old_base, old_ckt, fk))

    # Build provisional groups to filter out extreme outliers from fallback assignments
    groups = defaultdict(list)  # base_id -> list of (fi, raw_label, is_direct)
    for fi, (bid, raw_lbl, fk) in assigned_direct.items():
        groups[bid].append((fi, raw_lbl, True))

    # Add fallback fixtures only if they are reasonably close to their circuit's cluster (<= 9.5m)
    # or if the circuit has no direct fixtures yet (e.g. restrooms/offices with a/b/c only).
    max_fallback_mm = 9500.0
    max_fallback_w = max_fallback_mm / mm
    fb_by_ckt = defaultdict(list)
    for fi, bid, raw_lbl, fk in fallback_cands:
        fb_by_ckt[bid].append((fi, raw_lbl, fk))

    for bid, items in fb_by_ckt.items():
        direct_pts = [(floor_fixtures[fi][0], floor_fixtures[fi][1]) for fi, _, _ in groups.get(bid, ())]
        if direct_pts:
            # Keep fallback fixtures connected within max_fallback_w of direct cluster (iterative growth up to 2 hops for long rows!)
            cluster = list(direct_pts)
            remaining = list(items)
            for _ in range(3):
                added = []
                next_rem = []
                for entry in remaining:
                    fi = entry[0]
                    fx, fy = floor_fixtures[fi][0], floor_fixtures[fi][1]
                    if any(math.hypot(fx - cx, fy - cy) <= max_fallback_w for cx, cy in cluster):
                        groups[bid].append((fi, entry[1], False))
                        added.append((fx, fy))
                    else:
                        next_rem.append(entry)
                if not added:
                    break
                cluster.extend(added)
                remaining = next_rem
        else:
            # Pure fallback circuit (e.g., restroom L1-1 or outlet circuit RA-1): keep compact cluster
            pts = [(floor_fixtures[fi][0], floor_fixtures[fi][1]) for fi, _, _ in items]
            if len(pts) <= 2:
                for fi, raw_lbl, _ in items:
                    groups[bid].append((fi, raw_lbl, False))
            else:
                mx = sorted(p[0] for p in pts)[len(pts) // 2]
                my = sorted(p[1] for p in pts)[len(pts) // 2]
                for fi, raw_lbl, _ in items:
                    fx, fy = floor_fixtures[fi][0], floor_fixtures[fi][1]
                    if math.hypot(fx - mx, fy - my) <= 18000.0 / mm or any(
                        math.hypot(fx - ox, fy - oy) <= max_fallback_w
                        for ofi, _, _ in items if ofi != fi
                        for ox, oy in [(floor_fixtures[ofi][0], floor_fixtures[ofi][1])]
                    ):
                        groups[bid].append((fi, raw_lbl, False))

    # Track which floor_fixtures were assigned
    assigned_fis = set()
    for bid, entries in groups.items():
        for fi, _, _ in entries:
            assigned_fis.add(fi)

    # 5. Build final circuits & unlinked arrays
    new_circuits = []
    for bid in sorted(groups.keys()):
        entries = groups[bid]
        if not entries:
            continue
        fxs = []
        sub_counts = Counter()
        aliases = set()
        type_counts = Counter()
        for fi, raw_lbl, _ in entries:
            x, y, bl, rot, sx, sy, _, _ = floor_fixtures[fi]
            rec = [x, y, bl]
            if rot or sx != 1 or sy != 1:
                rec.append(rot)
            if sx != 1 or sy != 1:
                rec.extend([sx, sy])
            fxs.append(rec)
            type_counts[fixture_label(bl)] += 1
            if raw_lbl and norm(raw_lbl) != norm(bid):
                aliases.add(raw_lbl)
                sub_counts[raw_lbl] += 1
            elif raw_lbl:
                sub_counts[raw_lbl] += 1

        ckind_code = ckt_text_kind(bid, mode, floor_code, by_norm)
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
            "w": [],  # Circuit wires are rendered as neutral CAD background; no per-circuit wire highlight
        }
        if aliases:
            cobj["alias"] = sorted(aliases)
        if len(sub_counts) > 1:
            cobj["sub"] = dict(sorted(sub_counts.items()))

        # Attach panel / breaker info (prefer existing metadata if same panel, else match fresh)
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
            if r.get("load"):
                cobj["load"] = r["load"]
            if r.get("spec"):
                cobj["spec"] = r["spec"]
            if r.get("model"):
                cobj["model"] = r["model"]
            if p.get("from"):
                cobj["from"] = p["from"]
        elif bid in old_ckt_meta:
            om = old_ckt_meta[bid]
            for k in ("panel", "pName", "pFloor", "pLoc", "pKind", "side", "slot", "load", "spec", "model", "from"):
                if k in om:
                    cobj[k] = om[k]

        new_circuits.append(cobj)

    new_unlinked = []
    for fi, item in enumerate(floor_fixtures):
        if fi in assigned_fis:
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

    direct_n = len(assigned_direct)
    fallback_n = md["linkedFixtures"] - direct_n
    return direct_n, fallback_n, md["unlinkedFixtures"], len(zone_fx), len(new_circuits)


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


def main():
    print(f"{'Floor':4s} {'Mode':5s} | {'Ckts':4s} | {'Direct':6s} {'Fallbk':6s} {'Zone':5s} {'Unlnk':5s}")
    print("-" * 55)
    for code in FLOORS:
        path = os.path.join(FLOORS_DIR, f"{code}.json")
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as f:
            data = json.load(f)

        by_norm, exact_panel_ckts = build_panel_lookup(data.get("panels", []), code)
        zones = build_zones(data, code)
        for mode in ("light", "power"):
            dn, fn, un, zn, cn = reclassify_mode(data, code, mode, zones, by_norm, exact_panel_ckts)
            print(f"{code:4s} {mode:5s} | {cn:4d} | {dn:6d} {fn:6d} {zn:5d} {un:5d}")

        data["zones"] = zones
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))

    rebuild_index()
    print("Rebuilt assets/floors/*.json and assets/floors/index.json successfully.")


if __name__ == "__main__":
    main()
