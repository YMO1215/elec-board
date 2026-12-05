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
}
