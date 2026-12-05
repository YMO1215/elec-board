"""
Shared DXF helpers for the 전등·전열 floor-plan pipeline.

Design rule (2026-12 rewrite): the electrical drawing is extracted *faithfully by default*.
Nothing is dropped because it is missing from an allow-list; only layers/blocks that are
explicitly listed in EXCLUDE_LAYER_RE are removed, and anything unclassified is still drawn
(as annotation) and reported by the build log / tools/audit_elec_dxf.py.
"""

import math
import re

from ezdxf import path as ezpath

# ---------------------------------------------------------------------------
# Text decoding
# ---------------------------------------------------------------------------

def _fix_mojibake(s):
    """Repair UTF-8 bytes that were decoded as CP949 (seen in RF_power layer/block names)."""
    if not s or s.isascii():
        return s
    try:
        fixed = s.encode("cp949", "surrogateescape").decode("utf-8")
    except (UnicodeError, ValueError):
        return s
    return fixed if fixed and fixed != s else s


def dec(s):
    if not s:
        return ""
    s = re.sub(r"\\M\+5([0-9A-Fa-f]{4})", lambda m: bytes.fromhex(m.group(1)).decode("cp949", "replace"), s)
    s = re.sub(r"\\U\+([0-9A-Fa-f]{4})", lambda m: chr(int(m.group(1), 16)), s)
    s = _fix_mojibake(s)
    return s.replace("%%c", "φ").replace("%%C", "φ").replace("%%d", "°").replace("%%D", "°").strip()


# ---------------------------------------------------------------------------
# Layer / block classification
# ---------------------------------------------------------------------------

# Actual conduit / wire layers (traced by the circuit tracer).
WIRE_LAYER_LIGHT_RE = re.compile(
    r"^(?:wire|e-wire|t-wire|line-n|line-e|elec|lig|led\(변경\)|-\s*rw|-r-way|전등|-\s*전등|-\s*조경등|rc-light|esym|eesym"
    r"|-?\s*레이스웨이|라이트웨이|-?\s*설계변경\s*rway)$",
    re.I,
)
WIRE_LAYER_POWER_RE = re.compile(
    r"^(?:wire|e-wire|t-wire|line-n|line-e|elec|-\s*rw|-r-way|전열|-\s*전열|esym|eesym"
    r"|-?\s*레이스웨이|-?\s*설계변경\s*rway)$",
    re.I,
)
EMERG_LAYER_RE = re.compile(r"(?:line-e|e-wire|pnl-e|eesym|비상)", re.I)

# Layers that are NOT part of the electrical drawing (architecture / interior / mechanical
# references that sit inside the electrical DWG, dimensions, callout boxes, plot helpers).
# This is the ONLY place where geometry is intentionally removed.
EXCLUDE_LAYER_RE = re.compile(
    r"^(?:"
    r"defpoints|room-box|면적|zone|back|mv"                           # plot helpers
    r"|a-.*|e-dim|.*시공치수|.*-dim"                                   # architecture + dimensions
    r"|fitting|spider|spg-structure|hyun|aj|etc|glass|강화유리|.*커튼박스|sta\d*"
    r"|int-(?!light).*|0\.base|-\s*plan|dh-c-line.*|00\.경량철골|123_a-type.*|b2f-a-tile\d*"
    r"|pipe|eq|duct.*|기계|냉동.*|-?설비.*|sst-.*|e-pad"
    r"|[1-9]\d?|rev-.*"
    r")$",
    re.I,
)

# Solid HATCH fills that only act as a background wash: B2's "- LED 등기구 구획" fills the whole
# floor with an opaque cover (its outline lines are kept, only the fill is dropped).
EXCLUDE_HATCH_LAYER_RE = re.compile(r"구획", re.I)

# Fixture-schedule callout boxes around the plan ("Type" layer). Kept as their own toggleable
# group because they were once reported as clutter, but they carry the fixture type tables.
LEGEND_LAYER_RE = re.compile(r"^type$", re.I)

# Layer "0" mixes real symbols with building grid lines that the architectural XREF already
# provides; straight segments longer than this on layer 0 are treated as grid lines.
LAYER0_MAX_SEG_MM = 15000.0

# ---------------------------------------------------------------------------
# Object-type categories (what the viewer's layer toggles control).
#
# The DWG's own layers are NOT reliable: ESYM / EESYM / WIRE carry wires, luminaires, switches,
# strand ticks and text all at once. So every object is categorised by WHAT IT IS (entity type,
# block name, shape), and the source layer is only a hint for loose geometry.
#
#   wire  배선        open conduit/wire lines (traced into circuits)
#   tk    가닥수      strand-count tick blocks
#   fx    기구        luminaires / outlets (traced ones live in circuits; the rest are drawn here)
#   sw    스위치·박스  switches and junction / switch boxes
#   pn    분전반      panel cabinets and their outlines
#   tr    트레이      cable trays / raceways
#   mk    기타기호    arrows, shapes, equipment and anything not covered above
#   cb    회로명박스   rounded frames drawn around circuit names   (toggle: 회로명)
#   tb    문자박스    frames/leaders around other text           (toggle: 문자)
#   bg    건축보조    architecture-like content inside the electrical DWG (toggle: 건축)
#   lg    호출표      fixture-schedule callout boxes
# ---------------------------------------------------------------------------

# Strand-count tick blocks (wh3, wv4, 8가닥, 2.2, 비상2라인 ...) and conductor marks (N6, n1 ...).
TICK_BLOCK_RE = re.compile(r"^(?:w[hv]\d+|\d+가닥|\d+(?:\.\d+)?|비상\d*라인|n\d*)$", re.I)
# Home-run arrows and short pointer marks.
MARK_BLOCK_RE = re.compile(r"^(?:arrow|ar|u|uuu|c\d*|l\d+|w)$", re.I)
# Switch boxes / junction boxes / switches that are not registered symbols.
SWITCH_BLOCK_RE = re.compile(r"(?:스위치박스|^sb$|^swb?\d*$|^psw$|^jb$|박스)", re.I)
# Luminaire symbols that are drawn but not (yet) part of the circuit tracer's registry.
LUMINAIRE_BLOCK_RE = re.compile(
    r"^(?:yl\d*(?:-e)?|e-19|el|tfae|hb\d+|hyl\w*|업라이트|4w60|eco\w+|raceway c|볼라드|il\w*|e?fpl[\w-]*|444)$",
    re.I,
)

TRAY_LAYER_RE = re.compile(r"(?:^tray$|레이스웨이|라이트웨이|raceway|^-?\s*설계변경\s*rway$|^-\s*rw$|^-r-way$)", re.I)
PANEL_LAYER_RE = re.compile(r"(?:^pnl(?:-[en])?$|^lcp$|접지반|^ldb$)", re.I)
CKTBOX_LAYER_RE = re.compile(r"(?:^etext$|회로명)", re.I)
TEXTBOX_LAYER_RE = re.compile(r"(?:^e-text$|^e-txt$|^text\d*$|전력-text|duct-text)", re.I)
BG_LAYER_RE = re.compile(r"(?:^0$|^int-light|plan2d|00-i-(?:wal|fin))", re.I)


def block_category(bl, layer):
    """Category for an UNREGISTERED block (registered fixtures/switches are handled by the caller)."""
    if TICK_BLOCK_RE.match(bl):
        return "tk"
    if MARK_BLOCK_RE.match(bl):
        return "mk"
    if SWITCH_BLOCK_RE.search(bl):
        return "sw"
    if LUMINAIRE_BLOCK_RE.match(bl):
        return "fx"
    if PANEL_LAYER_RE.match(layer):
        return "pn"
    return "mk"


def geometry_category(layer):
    """Category for loose (non-block, non-wire) geometry, from its layer name."""
    if TRAY_LAYER_RE.search(layer):
        return "tr"
    if PANEL_LAYER_RE.match(layer):
        return "pn"
    if CKTBOX_LAYER_RE.search(layer):
        return "cb"
    if TEXTBOX_LAYER_RE.search(layer):
        return "tb"
    if BG_LAYER_RE.search(layer):
        return "bg"
    return "mk"


def is_xref_block(bl):
    return bl.startswith("xr")


def is_pasted_block(bl):
    """Anonymous clipboard blocks (A$C...) are just grouped drawing content."""
    return bl.startswith("a$c")


def layer_class(layer, mode):
    """-> 'wire' | 'legend' | 'exclude' | 'zero' | 'annot' (annot = default: drawn as-is)."""
    wire_re = WIRE_LAYER_LIGHT_RE if mode == "light" else WIRE_LAYER_POWER_RE
    if wire_re.match(layer):
        return "wire"
    if LEGEND_LAYER_RE.match(layer):
        return "legend"
    if layer == "0":
        return "zero"
    if EXCLUDE_LAYER_RE.match(layer):
        return "exclude"
    return "annot"


# ---------------------------------------------------------------------------
# Geometry flattening
# ---------------------------------------------------------------------------

# Model-space tolerances: 1 canvas unit is ~33mm, so 30mm is below one screen pixel even at
# the maximum 1200% zoom. Block definitions use the tighter symbol tolerances.
TOL = {"sag": 15.0, "simp": 30.0}      # max chord sagitta / Douglas-Peucker tolerance (mm)
SYMBOL_TOL = {"sag": 4.0, "simp": 3.0}


class symbol_tolerance:
    """Context manager: flatten with the fine tolerances used for block (symbol) definitions."""

    def __enter__(self):
        self._saved = dict(TOL)
        TOL.update(SYMBOL_TOL)

    def __exit__(self, *exc):
        TOL.update(self._saved)


def simplify(pts, tol):
    """Iterative Douglas-Peucker on [(x, y), ...]."""
    n = len(pts)
    if n < 3:
        return pts
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tol * tol
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        l2 = dx * dx + dy * dy
        best, best_d2 = -1, tol2
        for i in range(a + 1, b):
            px, py = pts[i]
            if l2 < 1e-9:
                d2 = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
                d2 = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d2 > best_d2:
                best, best_d2 = i, d2
        if best >= 0:
            keep[best] = True
            stack.append((a, best))
            stack.append((best, b))
    return [p for p, k in zip(pts, keep) if k]


def entity_polylines(e):
    """Flatten any curve-like entity into a list of polylines [[(x, y), ...], ...].

    Handles LINE, LWPOLYLINE (bulges + closed), POLYLINE, ARC, CIRCLE, ELLIPSE, SPLINE.
    """
    t = e.dxftype()
    if t == "LINE":
        return [[(e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y)]]
    if t == "LWPOLYLINE" and not e.has_arc:
        # vertices_in_wcs(): a block inserted with a negative scale stores its mirror as a flipped
        # extrusion (0,0,-1), so raw get_points() are OCS coordinates with x negated.
        pts = [(v.x, v.y) for v in e.vertices_in_wcs()]
        if e.closed and len(pts) > 2:
            pts.append(pts[0])
        return [pts] if len(pts) >= 2 else []
    if t == "LEADER":
        pts = [(v[0], v[1]) for v in e.vertices]
        return [pts] if len(pts) >= 2 else []
    out = []
    try:
        p = ezpath.make_path(e)
    except Exception:
        return out
    for sub in p.sub_paths():
        try:
            pts = [(v.x, v.y) for v in sub.flattening(TOL["sag"], segments=4)]
        except Exception:
            continue
        if len(pts) >= 2:
            out.append(simplify(pts, TOL["simp"]) if len(pts) > 2 else pts)
    return out


def hatch_polygons(e):
    """Solid HATCH -> list of polygons. Pattern hatches are ignored (boundary lines exist anyway)."""
    if not e.dxf.get("solid_fill", 1):
        return []
    out = []
    try:
        for p in ezpath.from_hatch(e):
            pts = [(v.x, v.y) for v in p.flattening(TOL["sag"], segments=4)]
            pts = simplify(pts, TOL["simp"])
            if len(pts) >= 3:
                out.append(pts)
    except Exception:
        pass
    return out


def solid_polygon(e):
    try:
        pts = [(v.x, v.y) for v in e.wcs_vertices()]
    except Exception:
        return None
    return pts if len(pts) >= 3 else None


_H = {"LEFT": 0, "CENTER": 1, "RIGHT": 2}
_V = {"MIDDLE": 1, "TOP": 2, "BOTTOM": 3}


def _align_code(name):
    """TextEntityAlignment name -> halign + 3 * valign (0 = left/baseline)."""
    if name in ("LEFT", "FIT", "ALIGNED"):
        return 0
    if name == "MIDDLE":
        return 1 + 3 * 1
    if name in _H:
        return _H[name]
    parts = name.split("_")
    v = _V.get(parts[0], 0)
    h = _H.get(parts[-1], 0)
    return h + 3 * v


_MTEXT_ATTACH = {1: (0, 2), 2: (1, 2), 3: (2, 2), 4: (0, 1), 5: (1, 1), 6: (2, 1), 7: (0, 3), 8: (1, 3), 9: (2, 3)}


def entity_texts(e):
    """TEXT / ATTRIB / MTEXT -> [(x, y, height, rot_deg, string, align_code), ...]"""
    t = e.dxftype()
    out = []
    if t in ("TEXT", "ATTRIB"):
        s = dec(e.dxf.text)
        if not s:
            return out
        try:
            align, p1, _p2 = e.get_placement()
            code = _align_code(align.name)
        except Exception:
            p1, code = e.dxf.insert, 0
        try:
            ocs = e.ocs()
            if ocs.transform:                       # flipped extrusion: OCS -> WCS
                p1 = ocs.to_wcs(p1)
        except Exception:
            pass
        h = float(e.dxf.get("height", 0) or 0)
        rot = float(e.dxf.get("rotation", 0) or 0)
        out.append((p1.x, p1.y, h, rot, s, code))
    elif t == "MTEXT":
        try:
            raw = e.plain_text()
        except Exception:
            return out
        h = float(e.dxf.get("char_height", 0) or 0)
        rot = float(e.dxf.get("rotation", 0) or 0)
        if e.dxf.hasattr("text_direction"):
            d = e.dxf.text_direction
            rot = math.degrees(math.atan2(d.y, d.x))
        ha, va = _MTEXT_ATTACH.get(int(e.dxf.get("attachment_point", 1) or 1), (0, 2))
        code = ha + 3 * va
        ins = e.dxf.insert
        lines = [dec(x) for x in raw.split("\n")]
        lines = [x for x in lines if x]
        rr = math.radians(rot)
        # Stack lines downwards (perpendicular to the text direction).
        ddx, ddy = math.sin(rr) * h * 1.5, -math.cos(rr) * h * 1.5
        for i, s in enumerate(lines):
            out.append((ins.x + ddx * i, ins.y + ddy * i, h, rot, s, code))
    return out


class Sink:
    """Collects flattened drawing content (model-space mm coordinates)."""

    __slots__ = ("segs", "fills", "texts")

    def __init__(self):
        self.segs = []    # (x1, y1, x2, y2)
        self.fills = []   # [(x, y), ...]
        self.texts = []   # (x, y, h, rot, str, align)

    def add_polyline(self, pts):
        for i in range(len(pts) - 1):
            self.segs.append((pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]))


def flatten_into(e, sink, depth=0):
    """Flatten ANY entity (recursing through INSERTs with full scale/mirror/rotation) into a Sink."""
    t = e.dxftype()
    if t == "INSERT":
        if depth > 6:
            return
        try:
            for ve in e.virtual_entities():
                flatten_into(ve, sink, depth + 1)
        except Exception:
            pass
        for a in getattr(e, "attribs", ()) or ():
            sink.texts.extend(entity_texts(a))
    elif t in ("TEXT", "MTEXT", "ATTRIB"):
        sink.texts.extend(entity_texts(e))
    elif t == "HATCH":
        sink.fills.extend(hatch_polygons(e))
    elif t in ("SOLID", "TRACE"):
        poly = solid_polygon(e)
        if poly:
            sink.fills.append(poly)
    elif t in ("LINE", "LWPOLYLINE", "POLYLINE", "ARC", "CIRCLE", "ELLIPSE", "SPLINE", "LEADER"):
        for pts in entity_polylines(e):
            sink.add_polyline(pts)
    # DIMENSION / POINT / ATTDEF / VIEWPORT etc. are intentionally not drawn.
