"""
Architectural vertical-riser (입상·입하) core & stair/EV/EPS/TPS/PS zone definitions
for all 10 floors (PIT, B2, B1, 1F, 2F, 3F, 4F, 5F, 6F, RF).

Core shaft layouts (A~H) are measured directly from the original AutoCAD architectural
floorplans (XR지하2층평면도 ~ XR지상6층평면도) and room labels (ELEV., ELEV.홀, 계단실1~9,
EPS, TPS, PS, PS-1, ELEV.PIT1~9, ELEV.기계실), then projected into each floor's exact
0..10000 canvas coordinate frame.

Each zone entry:
    (id, core, kind, name, rects)
where:
    kind  in {"계단실", "엘리베이터", "엘리베이터홀", "EPS실", "TPS실", "PS실", "전실", "EV기계실", "ELEV.PIT"}
    rects is a list of [x0, y0, x1, y1] axis-aligned boxes in world coordinates.
"""

# Canonical B2-space architectural room rectangles for all 8 vertical core shafts (A~H).
# Verified directly against B2-arch.json walls and XR architectural room labels:
#   North row (west -> east): A (NW), B (N-mid-left), C (N-mid-right), D (NE)
#   South row (west -> east): H (SW), G (S-mid-left), F (S-mid-right), E (SE)
_CANONICAL_CORES = {
    "A": [
        ("A-ev",     "A", "엘리베이터",   "A코어 엘리베이터",   [[2045, 1118, 2371, 1226], [2150, 1248, 2244, 1372]]),
        ("A-evhall", "A", "엘리베이터홀", "A코어 엘리베이터홀", [[2045, 1226, 2150, 1372], [2150, 1226, 2371, 1248], [2244, 1248, 2371, 1372]]),
        ("A-tps",    "A", "TPS실",        "A코어 TPS실",        [[2371, 1072, 2486, 1162]]),
        ("A-eps",    "A", "EPS실",        "A코어 EPS실",        [[2486, 1072, 2628, 1228]]),
        ("A-stair",  "A", "계단실",       "A코어 계단실1",      [[2371, 1162, 2486, 1372]]),
        ("A-ps",     "A", "PS실",         "A코어 PS실",         [[2486, 1228, 2628, 1372]]),
    ],
    "B": [
        ("B-ev",     "B", "엘리베이터",   "B코어 엘리베이터",   [[3952, 1162, 4110, 1300], [4110, 1162, 4223, 1236]]),
        ("B-evhall", "B", "엘리베이터홀", "B코어 엘리베이터홀", [[4110, 1236, 4223, 1372], [3952, 1300, 4110, 1372]]),
        ("B-tps",    "B", "TPS실",        "B코어 TPS실",        [[4223, 1072, 4331, 1162]]),
        ("B-stair",  "B", "계단실",       "B코어 계단실2",      [[4223, 1162, 4331, 1372]]),
        ("B-eps",    "B", "EPS실",        "B코어 EPS실",        [[4331, 1072, 4412, 1230]]),
        ("B-ps",     "B", "PS실",         "B코어 PS실",         [[4331, 1230, 4412, 1372]]),
    ],
    "C": [
        ("C-ps",     "C", "PS실",         "C코어 PS실",         [[6588, 1072, 6782, 1162]]),
        ("C-eps",    "C", "EPS실",        "C코어 EPS실",        [[6588, 1162, 6678, 1265]]),
        ("C-tps",    "C", "TPS실",        "C코어 TPS실",        [[6588, 1265, 6678, 1372]]),
        ("C-stair",  "C", "계단실",       "C코어 계단실3",      [[6678, 1162, 6782, 1372]]),
        ("C-ev",     "C", "엘리베이터",   "C코어 엘리베이터",   [[6782, 1162, 6892, 1236], [6892, 1162, 7042, 1300]]),
        ("C-evhall", "C", "엘리베이터홀", "C코어 엘리베이터홀", [[6782, 1236, 6892, 1372], [6892, 1300, 7042, 1372]]),
    ],
    "D": [
        ("D-tps",    "D", "TPS실",        "D코어 TPS실",        [[8370, 1072, 8508, 1162]]),
        ("D-eps",    "D", "EPS실",        "D코어 EPS실",        [[8508, 1072, 8616, 1162]]),
        ("D-ps",     "D", "PS실",         "D코어 PS실",         [[8370, 1162, 8508, 1372]]),
        ("D-stair",  "D", "계단실",       "D코어 계단실4",      [[8508, 1162, 8616, 1372]]),
        ("D-ev",     "D", "엘리베이터",   "D코어 엘리베이터",   [[8616, 1162, 8742, 1236]]),
        ("D-evhall", "D", "엘리베이터홀", "D코어 엘리베이터홀", [[8616, 1236, 8742, 1372]]),
    ],
    "H": [
        ("H-stair",  "H", "계단실",       "H코어 계단실5",      [[2260, 2102, 2376, 2320]]),
        ("H-ev",     "H", "엘리베이터",   "H코어 엘리베이터",   [[2376, 2102, 2486, 2220]]),
        ("H-tps",    "H", "TPS실",        "H코어 TPS실",        [[2486, 2102, 2555, 2220]]),
        ("H-eps",    "H", "EPS실",        "H코어 EPS실",        [[2555, 2102, 2632, 2220]]),
        ("H-ps",     "H", "PS실",         "H코어 PS실",         [[2376, 2220, 2632, 2320]]),
    ],
    "G": [
        ("G-eps",    "G", "EPS실",        "G코어 EPS실",        [[3956, 2102, 4032, 2220]]),
        ("G-tps",    "G", "TPS실",        "G코어 TPS실",        [[4032, 2102, 4099, 2220]]),
        ("G-ps",     "G", "PS실",         "G코어 PS실",         [[3956, 2220, 4212, 2320]]),
        ("G-ev",     "G", "엘리베이터",   "G코어 엘리베이터",   [[4099, 2102, 4212, 2220]]),
        ("G-stair",  "G", "계단실",       "G코어 계단실6",      [[4212, 2102, 4336, 2320]]),
    ],
    "F": [
        ("F-eps",    "F", "EPS실",        "F코어 EPS실",        [[6598, 2102, 6676, 2220]]),
        ("F-tps",    "F", "TPS실",        "F코어 TPS실",        [[6598, 2220, 6676, 2320]]),
        ("F-stair",  "F", "계단실",       "F코어 계단실7",      [[6676, 2102, 6778, 2320]]),
        ("F-ev",     "F", "엘리베이터",   "F코어 엘리베이터",   [[6778, 2170, 6892, 2248], [6892, 2102, 7042, 2248]]),
        ("F-evhall", "F", "엘리베이터홀", "F코어 엘리베이터홀", [[6778, 2102, 6892, 2170], [6778, 2248, 6892, 2320]]),
        ("F-ps",     "F", "PS실",         "F코어 PS실",         [[6892, 2248, 7042, 2320]]),
    ],
    "E": [
        ("E-stair",  "E", "계단실",       "E코어 계단실8",      [[8368, 2102, 8484, 2320]]),
        ("E-ev",     "E", "엘리베이터",   "E코어 엘리베이터",   [[8484, 2102, 8595, 2220]]),
        ("E-ps",     "E", "PS실",         "E코어 PS실",         [[8484, 2220, 8742, 2320]]),
        ("E-tps",    "E", "TPS실",        "E코어 TPS실",        [[8595, 2102, 8666, 2220]]),
        ("E-eps",    "E", "EPS실",        "E코어 EPS실",        [[8666, 2102, 8742, 2220]]),
    ],
}

# Exact B2 -> floor coordinate transform (sx, sy, tx, ty) fitted to architectural core walls & room labels.
_FLOOR_XFORM = {
    "B2": (1.000000, 1.000000,    0.00,    0.00),
    "B1": (0.980144, 0.980144, -478.88,   74.17),
    "1F": (0.784492, 0.784492, 1008.25, -221.79),
    "2F": (0.879142, 0.874769,  296.32, -284.75),
    "3F": (0.889630, 0.890892,  936.58, -319.04),
    "4F": (1.055838, 1.061278, -558.20, -449.19),
    "5F": (1.047811, 1.048747, -525.99, -443.96),
    "6F": (1.032326, 1.033530, -427.55, -433.80),
}


def _project_cores(floor_code, cores="ABCDEFGH"):
    sx, sy, tx, ty = _FLOOR_XFORM[floor_code]
    out = []
    for c in cores:
        for zid, zc, zkind, zname, rects in _CANONICAL_CORES[c]:
            prects = [
                [int(round(sx * x0 + tx)), int(round(sy * y0 + ty)),
                 int(round(sx * x1 + tx)), int(round(sy * y1 + ty))]
                for x0, y0, x1, y1 in rects
            ]
            out.append((zid, zc, zkind, zname, prects))
    return out


FLOOR_ZONES = {
    "PIT": [
        ("PIT-A-ev1",  "A", "ELEV.PIT", "A코어 ELEV.PIT1·화장실PIT1", [[2540, 1140, 3050, 1560], [2780, 1560, 3440, 2080]]),
        ("PIT-B-ev2",  "B", "ELEV.PIT", "B코어 ELEV.PIT2",            [[4220, 1640, 4500, 2060]]),
        ("PIT-MID-ev", "외곽", "ELEV.PIT", "중앙 ELEV.PIT",           [[5445, 1440, 5575, 1580]]),
        ("PIT-C-ev3",  "C", "ELEV.PIT", "C코어 ELEV.PIT3·화장실PIT2", [[6250, 1730, 6680, 2080]]),
        ("PIT-D-ev4",  "D", "ELEV.PIT", "D코어 ELEV.PIT4·샤워실PIT",  [[7200, 1580, 7840, 2080]]),
        ("PIT-NE-ev9", "외곽", "ELEV.PIT", "북동측 ELEV.PIT9",        [[8080, 1380, 8360, 1660]]),
        ("PIT-H-ev5",  "H", "ELEV.PIT", "H코어 ELEV.PIT5",            [[3040, 2450, 3280, 2720]]),
        ("PIT-G-ev6",  "G", "ELEV.PIT", "G코어 ELEV.PIT6",            [[4300, 2550, 4540, 2760]]),
        ("PIT-F-ev7",  "F", "ELEV.PIT", "F코어 ELEV.PIT7",            [[6260, 2510, 6660, 2760]]),
        ("PIT-E-ev8",  "E", "ELEV.PIT", "E코어 ELEV.PIT8",            [[7500, 2540, 7880, 2760]]),
    ],

    "B2": _project_cores("B2", "ABCDEFGH") + [
        ("EXT-stair-mid", "외곽", "계단실", "중앙 계단실",   [[5320, 1065, 5480, 1385]]),
        ("EXT-stair-ne",  "외곽", "계단실", "북동측 계단실", [[8220, 610, 8365, 800]]),
        ("EXT-stair-e",   "외곽", "계단실", "동측 계단실",   [[9160, 1005, 9345, 1215]]),
    ],

    "B1": _project_cores("B1", "ABCDEFGH") + [
        ("EXT-stair-ab",  "외곽", "계단실", "A·B코어 사이 계단실",    [[3050, 1110, 3160, 1400]]),
        ("EXT-stair-d",   "외곽", "계단실", "D코어 좌측 계단실",      [[7495, 1110, 7610, 1350]]),
        ("EXT-eps-d",     "D",    "EPS실",  "D코어 서측 EPS실",       [[7610, 1110, 7705, 1350]]),
        ("EXT-stair-ne1", "외곽", "계단실", "가공처리장 북측 계단1",  [[8445, 725, 8695, 845]]),
        ("EXT-stair-ne2", "외곽", "계단실", "가공처리장 북측 계단2",  [[8845, 725, 9025, 845]]),
        ("EXT-stair-se",  "외곽", "계단실", "가공처리장 동측 계단",   [[9440, 1810, 9615, 1955]]),
    ],

    "1F": _project_cores("1F", "ABCDEFGH") + [
        ("H-ps1",         "H",    "PS실",       "H코어 PS-1",        [[2745, 1435, 2785, 1598]]),
        ("D-eps-e",       "D",    "EPS실",      "D코어 동측 EPS실",  [[8010, 675, 8065, 760]]),  # 2026-12-06: west 7995 -> 8010 (two 화장실 entrance lights at x=7991 were inside)
        ("EXT-ev-north",  "외곽", "엘리베이터", "북측 엘리베이터",   [[6230, 240, 6335, 340]]),
        # 2026-12-05 visual check: the old boxes sat over the auction hall, not the stairwells — 25 hall fixtures
        # (eled40w/nled40w rows tagged LED3/LED4/LEE3/LEE4) were filed as stair zones. Boxes now follow the stair walls.
        ("EXT-stair-10",  "외곽", "계단실",     "계단실 10",         [[8506, 233, 8672, 326]]),
        ("EXT-stair-east","외곽", "계단실",     "동측 계단실",       [[9014, 1205, 9200, 1297]]),
        # EXT-stair-sw (was [[1900, 1850, 2080, 2060]]) is switched off: that spot is the open SW exterior steps lit by four
        # n-led100w tagged LH4a/LH4b/LH5a/LH5b (ordinary branch circuits), and the box also swallowed a room light.
        # ("EXT-stair-sw",  "외곽", "계단실",     "남서측 계단실",     [[1900, 1850, 2080, 2060]]),
    ],

    "2F": _project_cores("2F", "ABCDEFGH") + [
        ("EXT-stair-west","외곽", "계단실", "서측 계단실",       [[860, 620, 1150, 820]]),
        ("EXT-stair-b",   "외곽", "계단실", "B코어 우측 계단실", [[4100, 815, 4390, 965]]),
    ],

    "3F": _project_cores("3F", "ABCDEFGH") + [
        ("H-ps1",         "H",    "PS실",     "H코어 PS-1",        [[2910, 1560, 2955, 1745]]),
        # 2026-12-05: the PS is only the narrow pipe shaft between the toilet stalls of 화장실-2; the old box
        # [[4530, 1320, 4610, 1425]] covered the stalls and filed their 6 lights as a PS zone.
        ("G-ps-north",    "G",    "PS실",     "G코어 북측 PS실",   [[4562, 1328, 4577, 1413]]),
        # 2026-12-05: was [[1560, 720, 1940, 1040]] — that reached down over 화장실-1 (13 stall/entry lights filed as
        # stair zone) and right over the LA1a/LA1b hall grid. Now the stair + elevator + their vestibule only.
        ("EXT-stair-west","외곽", "계단실",   "서측 계단실·전실",  [[1560, 720, 1765, 905]]),
        ("EXT-stair-btop","외곽", "계단실",   "B코어 계단 상부",   [[4855, 570, 5090, 915]]),
        ("EXT-ev-mid",    "외곽", "EV기계실", "중앙 ELEV 기계실",  [[5680, 160, 6020, 420]]),
        ("EXT-ev-ne",     "외곽", "EV기계실", "북동 ELEV 기계실",  [[9060, 170, 9320, 410]]),
    ],

    "4F": _project_cores("4F", "ABCDEFGH") + [
        ("H-ps1",          "H",    "PS실",   "H코어 PS-1",       [[1780, 1790, 1830, 2015]]),
        # 2026-12-05: pipe shaft only (was [[3710, 1520, 3810, 1625]], which swallowed all 12 stall lights of 화장실-2).
        ("G-ps-north",     "G",    "PS실",   "G코어 북측 PS실",  [[3744, 1514, 3761, 1616]]),
        ("EXT-stair-9",    "외곽", "계단실", "계단실9·전실",     [[240, 700, 450, 1120]]),
        ("EXT-stair-b",    "외곽", "계단실", "B코어 좌측 계단실",[[3420, 760, 3595, 935]]),
        ("EXT-stair-south","외곽", "계단실", "남측 계단실",      [[4660, 1680, 4860, 2040]]),
    ],

    "5F": _project_cores("5F", "ACDEGH") + [
        ("H-ps1",          "H",    "PS실",     "H코어 PS-1",        [[1790, 1765, 1845, 1995]]),
        ("EXT-stair-west", "외곽", "계단실",   "계단실9 (서측)",    [[100, 700, 390, 1080]]),
        ("EXT-ev-b",       "외곽", "EV기계실", "B코어 ELEV 기계실", [[3480, 750, 4020, 1120]]),
        ("EXT-ev-f",       "외곽", "EV기계실", "F코어 ELEV 기계실", [[6680, 1640, 7060, 1960]]),
        # 2026-12-05: was [[4660, 1480, 5020, 2190]] (210 m2) — it covered the TFAE hall and 화장실-5 above the stair.
        # Now the elevator + elevator hall + stair strip below the restroom wall.
        ("EXT-stair-south","외곽", "계단실",   "남측 계단실",       [[4712, 2016, 5065, 2118]]),
    ],

    "6F": _project_cores("6F", "ACDEGH") + [
        ("H-ps1",          "H",    "PS실",   "H코어 PS-1",     [[1850, 1740, 1908, 1965]]),
        ("EXT-stair-9",    "외곽", "계단실", "계단실9 (서측)", [[120, 700, 400, 1080]]),
    ],

    "RF": [
        ("RF-stair-1", "외곽", "계단실",   "계단실-1 (서측)",   [[220, 760, 480, 1040]]),
        ("RF-stair-2", "A",    "계단실",   "계단실-2 (A코어)",  [[1980, 740, 2140, 1030]]),
        ("RF-ev-a",    "A",    "EV기계실", "A코어 ELEV 기계실", [[1800, 580, 2380, 740], [1800, 740, 1980, 1030], [2140, 740, 2380, 1030]]),
        ("RF-stair-6", "H",    "계단실",   "계단실-6 (H코어)",  [[1840, 1750, 2120, 2030]]),
        ("RF-ev-4",    "H",    "EV기계실", "ELEV 기계실-4",     [[2120, 1540, 2940, 2030]]),
        ("RF-stair-5", "G",    "계단실",   "계단실-5 (G코어)",  [[3820, 1740, 4040, 2030]]),
        ("RF-ev-3",    "G",    "EV기계실", "ELEV 기계실-3",     [[3680, 1740, 3820, 2030]]),
        ("RF-stair-3", "C",    "계단실",   "계단실-3 (C코어)",  [[6380, 740, 6540, 1040]]),
        ("RF-ev-1",    "C",    "EV기계실", "ELEV 기계실-1",     [[6540, 660, 8220, 1040]]),
        ("RF-stair-4", "D",    "계단실",   "계단실-4 (D코어)",  [[8220, 660, 8520, 1040]]),
        ("RF-ev-2",    "E",    "EV기계실", "ELEV 기계실-2 (E)", [[8040, 1680, 8540, 2040]]),
    ],
}
