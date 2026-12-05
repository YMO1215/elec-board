"""
Per-floor visually verified overrides applied by tools/reclassify_circuits.py.

Each floor entry can specify:
  "light" / "power": {
    "extra_ckt_labels": set of exact label strings (e.g. {"L15", "L16", "E1", "E2"}) to recognise as circuit labels on this floor,
    "ignore_labels":    set of label strings to ignore as circuit labels on this floor,
    "box_assign":       list of ([x0, y0, x1, y1], ckt_id, kind_filter|None) to assign fixtures in a visually verified room/row,
    "box_unlink":       list of ([x0, y0, x1, y1], ckt_id|None) to unlink visually verified mislinks,
    "drop_legend_boxes": list of [x0, y0, x1, y1] extra legend-schedule boxes whose fake symbols should be dropped,
  }
"""

FLOOR_OVERRIDES = {
    "B2": {
        "light": {
            # Visually verified B2 cold-storage & utility corridor circuit labels
            "extra_ckt_labels": {"L15", "L16", "L31", "L32", "L41", "L42", "L43", "L51", "L52", "L53", "L54", "L55"},
            "ignore_labels": set(),
            "box_assign": [
                # Visually verified B2 NE (PS13 south-mid bay: L51, LED4, LED10; east PS12 south: L52)
                ([8650, 860, 9100, 1060], "L51", "normal"),
                ([9100, 860, 9760, 1060], "L52", "normal"),
            ],
            "box_label_assign": [
                # Visually verified B2 NE Bay 1 (L-B2-4 + CONTROL NO: PS10: L41=a,b / L42=c,d / L43=e~h / LEC7=Ea,Eb)
                ([7100, 140, 8040, 1040], {
                    "Ea": "LEC7", "Eb": "LEC7",
                    "a": "L41", "b": "L41",
                    "c": "L42", "d": "L42",
                    "e": "L43", "f": "L43", "g": "L43", "h": "L43",
                }),
                # Visually verified B2 NE Bay 2 (L-B2-5 + LE-B2-D + CONTROL NO: PS11: LED6=2,3 / LED7=4,5 / L54=c~f / L53=a,b)
                ([8220, 140, 9220, 860], {
                    "2": "LED6", "3": "LED6",
                    "4": "LED7", "5": "LED7",
                    "c": "L54", "d": "L54", "e": "L54", "f": "L54",
                    "a": "L53", "b": "L53",
                }),
                # Visually verified B2 NE Bay 3 (L-B2-5 + LE-B2-D + CONTROL NO: PS12: LED8=1,2 / L55=a,b)
                ([9220, 340, 9760, 880], {
                    "1": "LED8", "2": "LED8",
                    "a": "L55", "b": "L55",
                }),
                # Visually verified B2 NE Bay 4 (CONTROL NO: PS13: E2=LED4 / E1=LED10)
                ([8180, 850, 8720, 1060], {
                    "E2": "LED4", "E1": "LED10",
                }),
            ],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
        "power": {
            "extra_ckt_labels": set(),
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
    "B1": {
        "light": {
            "extra_ckt_labels": {"L21", "L22", "L23", "L24", "L25", "L26", "L27", "L28", "CL11", "CL12", "CL21", "CL3-1", "LE11", "LE12"},
            "ignore_labels": set(),
            # Visually verified B1 SW seawater/ice machine room (LE23, LE24, LE25) & north-mid bays (LEB4, PS6:LE12)
            "box_assign": [
                ([940, 2400, 1480, 2870], "LE25", "emerg"),
                ([1480, 1850, 2170, 2890], "LE24", "emerg"),
                ([2170, 1750, 2410, 2900], "LE23", "emerg"),
                ([3940, 230, 4520, 930], "LEB4", None),
                ([4530, 230, 5070, 930], "LE12", "emerg"),
            ],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
        "power": {
            "extra_ckt_labels": {"CR31", "CR32", "CR33"},
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
    "1F": {
        "light": {
            "extra_ckt_labels": {"L51", "L81", "CH-1", "CH-2"},
            "ignore_labels": set(),
            # Visually verified 1F auction-hall rows & core restrooms (from 1F_auc_sw, 1F_auc_se, 1F_cores)
            "box_assign": [
                # Auction hall left bay (X=5720..6110)
                ([5720, 1230, 6110, 1290], "LF2", "normal"),
                ([5720, 1360, 6110, 1460], "LF3", "normal"),
                ([5720, 1530, 6110, 1580], "LF4", "normal"),
                ([5720, 1585, 6110, 1630], "LF5", "normal"),
                ([5720, 1700, 6110, 1755], "LF6", "normal"),
                ([5720, 1755, 6110, 1810], "LF7", "normal"),
                ([5720, 1880, 6110, 1930], "LF8", "normal"),
                # Auction hall center bay (X=6150..6920)
                ([6150, 1230, 6920, 1290], "LF2", "normal"),
                ([6150, 1700, 6920, 1755], "LF6", "normal"),
                ([6150, 1755, 6920, 1810], "LF7", "normal"),
                ([6150, 1880, 6920, 1930], "LF8", "normal"),
                # Auction hall mid-right bay (X=7050..7530)
                ([7050, 1360, 7530, 1415], "LE2", "normal"),
                ([7050, 1700, 7530, 1755], "LE5", "normal"),
                ([7050, 1755, 7530, 1810], "LE6", "normal"),
                # Auction hall E-core bay (X=7580..8100)
                ([7580, 1230, 8100, 1290], "LE1", "normal"),
                ([7580, 1590, 8100, 1645], "LE4", "normal"),
                ([7580, 1700, 8100, 1755], "LE5", "normal"),
                ([7580, 1755, 8100, 1810], "LE6", "normal"),
                # Auction hall east bays (X=8180..9180)
                ([8180, 325, 8600, 380], "LD7", "normal"),
                ([8180, 800, 9180, 848], "LD11", "normal"),
                ([8180, 848, 9180, 895], "LD12", "normal"),
                ([8180, 1030, 9180, 1085], "LD14", "normal"),
                ([8180, 1230, 9180, 1290], "LE9", "normal"),
                ([8180, 1360, 9180, 1415], "LE10", "normal"),
                ([8180, 1580, 9180, 1630], "LE13", "normal"),
                # Core-adjacent restrooms (visually verified circuit labels at restroom entrances)
                ([4460, 625, 4570, 860], "LB8", "normal"),
                ([6520, 630, 6775, 855], "LC6", "normal"),
                ([7870, 625, 8135, 855], "LD17", "normal"),
                ([2585, 1435, 2765, 1595], "LH6", "normal"),
                ([6510, 1430, 6755, 1600], "LF9", "normal"),
                ([7860, 1435, 8135, 1600], "LE18", "normal"),
            ],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
        "power": {
            "extra_ckt_labels": {"OL-1"},
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
    "2F": {
        "light": {
            "extra_ckt_labels": {"LE1-1", "LE1-2"},
            "ignore_labels": set(),
            # Visually verified 2F restrooms (LC6/LD2/LG2/LH4), cafeteria (L1-1/L1-2), AV/halls (LH3/L5-1/L5-2/L4-1/L7-1), & LEE2 row
            "box_assign": [
                ([5015, 200, 5195, 510], "LC6", "normal"),
                ([5195, 310, 5290, 480], "L7-1", "normal"),
                ([8330, 320, 8600, 620], "LD2", "normal"),
                ([3170, 1840, 3380, 2200], "LG2", "normal"),
                ([3410, 1840, 3655, 2180], "L4-1", "normal"),
                ([840, 1610, 1190, 1745], "LH4", "normal"),
                ([1980, 220, 2270, 565], "L1-1", "normal"),
                ([1640, 200, 1955, 565], "L1-2", "normal"),
                ([1350, 1840, 1655, 2180], "LH3", "normal"),
                ([1665, 1840, 1955, 2170], "L5-1", "normal"),
                ([1665, 1840, 1955, 2170], "L5-2", "emerg"),
                ([7420, 1760, 8400, 1960], "LEE2", "normal"),
            ],
            "box_unlink": [],
            "drop_legend_boxes": [[0, 0, 10000, 155]],
        },
        "power": {
            "extra_ckt_labels": {
                "T1-1", "T1-2", "T2-1", "T2-2", "T3-1", "T3-2", "T4-1", "T4-2",
                "T5-1", "T5-2", "T6-1", "T6-2", "T7-1", "T7-2", "T8-1", "T8-2",
                "T9-1", "T9-2", "T10-1", "T10-2", "T21-2", "T21-3", "RU-1",
                "AV", "H1", "H2", "H3",
            },
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
    "3F": {
        "light": {
            "extra_ckt_labels": set(),
            "ignore_labels": set(),
            # Visually verified 3F SW hall column labeled LEA3a (normal fl32-2 block on LEA3)
            "box_assign": [
                ([1740, 1030, 1840, 1370], "LEA3", "normal"),
            ],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
        "power": {
            "extra_ckt_labels": {"R-1", "R-2"},
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
    "4F": {
        "light": {
            "extra_ckt_labels": set(),
            "ignore_labels": set(),
            # Visually verified 4F restrooms (LA3/LH2/LG2), NW lounge (LA4), SW locker (LH3), Core-A pantry (L3-1), East pantry (L2-1/LEE3)
            "box_assign": [
                ([1930, 460, 2205, 705], "LA3", "normal"),
                ([1575, 450, 1755, 675], "L3-1", "normal"),
                ([1515, 1515, 1845, 1695], "LH2", "normal"),
                ([3625, 1460, 3885, 1655], "LG2", "normal"),
                ([535, 480, 820, 685], "LA4", "normal"),
                ([535, 1500, 765, 1700], "LH3", "normal"),
                ([9150, 1995, 9385, 2205], "L2-1", "normal"),
                ([9150, 1995, 9385, 2205], "LEE3", "emerg"),
            ],
            "box_unlink": [
                # Remove corridor doorway leaks into tenant offices
                ([1595, 1795, 1765, 1985], "LH1"),
                ([1350, 480, 1520, 660], "LA2"),
                ([530, 880, 740, 1150], "LA2"),
            ],
            "drop_legend_boxes": [],
        },
        "power": {
            "extra_ckt_labels": set(),
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
    "5F": {
        "light": {
            "extra_ckt_labels": {"L6-1"},
            "ignore_labels": set(),
            # Visually verified 5F restrooms (LA3/LH2/LD2/LE3), NW lounge (LA4), SW locker (LH3), Core-A shower (L6-1), & LE2/LEE2 room
            "box_assign": [
                ([1930, 460, 2220, 695], "LA3", "normal"),
                ([1580, 450, 1770, 680], "L6-1", "normal"),
                ([1520, 1500, 1850, 1675], "LH2", "normal"),
                ([550, 470, 820, 675], "LA4", "normal"),
                ([550, 1480, 775, 1685], "LH3", "normal"),
                ([8625, 610, 8805, 985], "LD2", "normal"),
                ([8640, 1750, 8980, 1985], "LE2", "normal"),
                ([8640, 1750, 8980, 1985], "LEE2", "emerg"),
                ([9080, 1700, 9325, 1985], "LE3", "normal"),
            ],
            "box_unlink": [
                # Remove corridor doorway leaks into tenant offices
                ([1600, 1770, 1775, 1965], "LH1"),
                ([550, 680, 775, 840], "LA2"),
                ([520, 880, 740, 1120], "LA2"),
                ([3350, 1770, 3660, 1965], "LG1"),
            ],
            "drop_legend_boxes": [],
        },
        "power": {
            "extra_ckt_labels": {"H2", "T1"},
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
    "6F": {
        "light": {
            "extra_ckt_labels": {"LE1-1", "L1-1"},
            "ignore_labels": set(),
            # Visually verified 6F restrooms (LA3/LH2/LD4/LE3), NW lounge (LA4), SW locker (LH3), Core-A office (L1-1),
            # & east office wing rooms (LE1-1, LD2/LED2, LD3/LED3, LD5/LD6, LE2, LE4~LE9, LEE2~LEE3)
            "box_assign": [
                ([2000, 460, 2275, 695], "LA3", "normal"),
                ([1645, 450, 1835, 675], "L1-1", "normal"),
                ([1580, 1500, 1915, 1670], "LH2", "normal"),
                ([610, 470, 860, 670], "LA4", "normal"),
                ([610, 1480, 840, 1675], "LH3", "normal"),
                ([8605, 610, 8760, 975], "LD4", "normal"),
                ([8960, 1680, 9260, 1985], "LE2", "normal"),
                ([9260, 1680, 9490, 1985], "LE3", "normal"),
                ([5960, 620, 6390, 1020], "LE1-1", "emerg"),
                ([8950, 620, 9170, 980], "LD2", "normal"),
                ([8950, 620, 9170, 980], "LED2", "emerg"),
                ([9170, 620, 9680, 980], "LD3", "normal"),
                ([9170, 620, 9680, 980], "LED3", "emerg"),
                ([8950, 1040, 9340, 1620], "LD5", "normal"),
                ([8950, 1040, 9340, 1620], "LED3", "emerg"),
                ([9340, 1040, 9700, 1620], "LD6", "normal"),
                ([9340, 1040, 9700, 1620], "LED5", "emerg"),
                ([7860, 2000, 8120, 2370], "LE4", "normal"),
                ([7860, 2000, 8120, 2370], "LEE2", "emerg"),
                ([8120, 2000, 8420, 2370], "LE5", "normal"),
                ([8120, 2000, 8420, 2370], "LEE2", "emerg"),
                ([8420, 2000, 8620, 2370], "LE6", "normal"),
                ([8420, 2000, 8620, 2370], "LEE2", "emerg"),
                ([8620, 2000, 8850, 2370], "LE7", "normal"),
                ([8620, 2000, 8850, 2370], "LEE3", "emerg"),
                ([8850, 2000, 9180, 2370], "LE8", "normal"),
                ([8850, 2000, 9180, 2370], "LEE3", "emerg"),
                ([9180, 2000, 9680, 2370], "LE9", "normal"),
                ([9180, 2000, 9680, 2370], "LEE3", "emerg"),
            ],
            "box_unlink": [
                # Remove corridor doorway leaks into tenant offices
                ([1670, 1770, 1845, 1955], "LH1"),
                ([610, 680, 840, 840], "LA2"),
                ([580, 880, 780, 1120], "LA2"),
            ],
            "drop_legend_boxes": [],
        },
        "power": {
            "extra_ckt_labels": {"H2", "H3", "H4", "ER-2"},
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
}
