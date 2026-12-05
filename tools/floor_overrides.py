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
            "box_assign": [],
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
            "extra_ckt_labels": {"L21", "L22", "L23", "L24", "L25", "L26", "L27", "L28", "CL11", "CL12", "CL21", "CL3-1"},
            "ignore_labels": set(),
            "box_assign": [],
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
            # Visually verified 2F LEE2 (PS13: LEE2a, LEE2b) row + top-margin legend dots
            "box_assign": [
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
            "extra_ckt_labels": set(),
            "ignore_labels": set(),
            "box_assign": [],
            "box_unlink": [],
            "drop_legend_boxes": [],
        },
    },
}
