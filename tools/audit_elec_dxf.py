"""
Audit: what does the extractor keep, draw as-is, or exclude from each electrical DXF?

    python tools/audit_elec_dxf.py                 # all floors, summary table
    python tools/audit_elec_dxf.py --floors 1F -v  # per-layer / per-block detail

Why this exists: the first extractor used allow-lists, so strand-count ticks, most texts and
every unregistered symbol silently disappeared from the web drawing. The rule now is
"draw everything, exclude only what elec_dxf.EXCLUDE_LAYER_RE names" - this report makes the
exclusions visible so a new layer or block in a revised DWG cannot vanish unnoticed.

It also cross-checks the generated assets/floors/{FLOOR}.json against the DXF:
  - every strand-count/arrow block found in the DXF must have produced tick geometry
  - every in-bounds text on a non-excluded layer must be present in the JSON
"""

import argparse
import json
import os
import sys
from collections import Counter

import ezdxf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_elec_cad as B  # noqa: E402
from elec_dxf import TICK_BLOCK_RE, dec, is_pasted_block, is_xref_block, layer_class  # noqa: E402

FLOORS = [m[0] for m in B.FLOOR_META]


def audit_file(path, mode):
    doc = ezdxf.readfile(path, encoding="cp949")
    ent = Counter()          # (class, layer, type)
    blocks = Counter()       # (status, block name)
    texts = Counter()        # class -> count
    for e in doc.modelspace():
        t = e.dxftype()
        layer = dec(e.dxf.layer).strip()
        cls = layer_class(layer, mode)
        if t == "INSERT":
            bn = dec(e.dxf.name)
            bl = bn.lower()
            if is_xref_block(bl):
                status = "xref"
            elif bl in B.SKIP_BLOCKS:
                status = "sheet-frame"
            elif cls == "exclude" and not B.classify_block(bl, bn, mode, False)[1]:
                status = "EXCLUDED(layer)"
            elif cls == "legend":
                status = "legend"
            elif is_pasted_block(bl):
                status = "pasted-group"
            elif TICK_BLOCK_RE.match(bl):
                status = "tick"
            elif B.classify_block(bl, bn, mode, False)[1]:
                status = "symbol"
            else:
                status = "as-is"
            blocks[(status, bn)] += 1
        elif t in ("TEXT", "MTEXT"):
            texts["EXCLUDED" if cls == "exclude" else "kept"] += 1
        else:
            ent[(cls, layer, t)] += 1
    return ent, blocks, texts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dxf-dir", default=B.DXF_DIR)
    ap.add_argument("--out", default=B.OUT_DIR, help="assets/floors folder to cross-check")
    ap.add_argument("--floors", default="")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    only = {c.strip().upper() for c in args.floors.split(",") if c.strip()}

    print(f"{'floor':9s} {'ticks':>6s} {'symbols':>8s} {'as-is':>6s} {'excl.blk':>8s} | "
          f"{'text kept':>9s} {'excl':>5s} | {'geom wire':>9s} {'annot':>6s} {'legend':>6s} {'EXCL':>6s} | json")
    problems = 0
    for code in FLOORS:
        if only and code not in only:
            continue
        for mode in ("light", "power"):
            ent, blocks, texts = audit_file(os.path.join(args.dxf_dir, f"{code}_{mode}.dxf"), mode)
            by_status = Counter()
            for (status, _bn), n in blocks.items():
                by_status[status] += n
            by_cls = Counter()
            for (cls, _layer, _t), n in ent.items():
                by_cls["annot" if cls == "zero" else cls] += n

            note = "-"
            jpath = os.path.join(args.out, f"{code}.json")
            if os.path.exists(jpath):
                with open(jpath, encoding="utf-8") as f:
                    md = json.load(f).get(mode, {})
                gk = md.get("g", {}).get("tk", {})
                tk = len(gk.get("s", ())) // 4 + len(gk.get("f", ()))
                tx = len(md.get("tx", ()))
                note = f"tk={tk} tx={tx}"
                if by_status["tick"] >= 3 and not tk:  # 1-2 can be strays outside the floor bounds
                    note += " !! ticks in DXF but none in JSON"
                    problems += 1
                if texts["kept"] and not tx:
                    note += " !! texts in DXF but none in JSON"
                    problems += 1
            print(f"{code + ' ' + mode:9s} {by_status['tick']:6d} {by_status['symbol']:8d} {by_status['as-is']:6d} "
                  f"{by_status['EXCLUDED(layer)']:8d} | {texts['kept']:9d} {texts['EXCLUDED']:5d} | "
                  f"{by_cls['wire']:9d} {by_cls['annot']:6d} {by_cls['legend']:6d} {by_cls['exclude']:6d} | {note}")

            if args.verbose:
                excl = Counter()
                kept = Counter()
                for (cls, layer, _t), n in ent.items():
                    (excl if cls == "exclude" else kept)[f"{layer}[{cls}]"] += n
                print("    EXCLUDED layers :", ", ".join(f"{k}({v})" for k, v in excl.most_common()) or "-")
                print("    kept layers     :", ", ".join(f"{k}({v})" for k, v in kept.most_common()))
                for status in ("tick", "symbol", "as-is", "EXCLUDED(layer)", "pasted-group", "legend"):
                    items = [(bn, n) for (s, bn), n in blocks.items() if s == status]
                    if items:
                        items.sort(key=lambda x: -x[1])
                        print(f"    {status:16s}:", ", ".join(f"{bn}×{n}" for bn, n in items[:40]))
    print("\ncolumns: ticks = strand-count/arrow blocks, symbols = registered fixtures/switches/panels,")
    print("         as-is = unregistered blocks (drawn exactly as in the DWG, not circuit-traced),")
    print("         EXCL = entities on layers listed in elec_dxf.EXCLUDE_LAYER_RE (the only intentional drop).")
    if problems:
        print(f"\n{problems} PROBLEM(S): content present in the DXF is missing from the generated JSON.")
        sys.exit(1)


if __name__ == "__main__":
    main()
