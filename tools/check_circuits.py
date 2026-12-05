"""
Automatic plausibility report for the traced circuits in assets/floors/*.json.

    python tools/build_elec_cad.py        # regenerate the floors
    python tools/check_circuits.py        # prints a summary, writes docs/CIRCUIT_CHECK.md

The DWG has no real connectivity (only lines, symbols and loose circuit-name texts), so every
fixture->circuit link is an inference. This report ranks the links most likely to be wrong so
nobody has to inspect 10 floors by eye:

  1. isolated fixtures      a linked fixture far from every sibling of its circuit
  2. wires without fixtures a circuit with traced wiring but no fixture at all
  3. no breaker             a circuit that matches no row of the panel schedule
  4. breaker without drawing a non-spare breaker of this floor's panels that no drawn circuit uses
  5. oversized circuits     far more fixtures than is plausible for one breaker
  6. unlinked ratio         per floor, how many fixtures stayed unlinked
"""

import argparse
import json
import os
import re
import sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FLOORS = ["PIT", "B2", "B1", "1F", "2F", "3F", "4F", "5F", "6F", "RF"]
SPARE_RE = re.compile(r"^(SP|SPARE|예비|-)?$", re.I)
SUFFIX_RE = re.compile(r"^(.*\d)([a-z])$")

ISOLATED_MM = 6000.0     # report fixtures this far from every sibling (the build drops > 9 m)
BIG_CIRCUIT = 45


def norm(s):
    return re.sub(r"[\s\-_]", "", str(s or "").upper())


def base_id(s):
    m = SUFFIX_RE.match(str(s or ""))
    return norm(m.group(1) if m else s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--floors-dir", default=os.path.join(ROOT, "assets", "floors"))
    ap.add_argument("--out", default=os.path.join(ROOT, "docs", "CIRCUIT_CHECK.md"))
    ap.add_argument("--no-file", action="store_true")
    args = ap.parse_args()

    lines = ["# 회로 연결 자동 점검 리포트", "",
             "`python tools/check_circuits.py`로 생성. 도면에 실제 연결 정보가 없어 모든 연결은 추정이므로,",
             "틀렸을 가능성이 큰 항목을 순위대로 모았습니다.", ""]
    totals = defaultdict(int)
    summary_rows = []
    sections = defaultdict(list)

    for code in FLOORS:
        path = os.path.join(args.floors_dir, f"{code}.json")
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as f:
            J = json.load(f)
        mm = J.get("mm") or 33.0
        used_bases = set()
        for mode in ("light", "power"):
            md = J[mode]
            label = f"{J['name']} {'전등' if mode == 'light' else '전열'}"
            linked = sum(len(c["fx"]) for c in md["circuits"])
            unl = len(md["unlinked"])
            tot = linked + unl
            summary_rows.append((label, len(md["circuits"]), linked, unl, (unl / tot * 100) if tot else 0))
            totals["linked"] += linked
            totals["unlinked"] += unl

            for c in md["circuits"]:
                used_bases.add(base_id(c["id"]))
                for a in c.get("alias", []):
                    used_bases.add(base_id(a))
                fx = c["fx"]
                # 1. isolated fixtures
                if len(fx) >= 3:
                    for i, f in enumerate(fx):
                        nn = min(((f[0] - o[0]) ** 2 + (f[1] - o[1]) ** 2) ** 0.5 for j, o in enumerate(fx) if j != i) * mm
                        if nn > ISOLATED_MM:
                            sections["1. 외톨이 기구 (같은 회로 기구와 멀리 떨어짐)"].append(
                                (nn, f"{label} · 회로 {c['id']} · `{f[2]}` ({nn / 1000:.1f}m 떨어짐)"))
                # 2. wires without fixtures
                if not fx and c.get("w"):
                    sections["2. 배선만 있고 기구가 없는 회로"].append(
                        (len(c["w"]) // 4, f"{label} · 회로 {c['id']} · 배선 {len(c['w']) // 4}개"))
                # 3. no breaker
                if not c.get("pName"):
                    sections["3. 차단기표에 없는 회로"].append((len(fx), f"{label} · 회로 {c['id']} · 기구 {len(fx)}개"))
                # 5. oversized
                if len(fx) >= BIG_CIRCUIT:
                    sections["5. 기구가 너무 많은 회로"].append((len(fx), f"{label} · 회로 {c['id']} · 기구 {len(fx)}개"))

        # 4. breakers of this floor's panels that no drawn circuit uses
        for p in J["panels"]:
            if p["floorCode"] != code:
                continue
            miss = [r["ckt"] for r in p["rows"]
                    if not SPARE_RE.match((r["ckt"] or "").strip()) and base_id(r["ckt"]) not in used_bases
                    and not re.search(r"예비|SPARE", r.get("load") or "", re.I)]
            if miss:
                sections["4. 도면에 대응 회로가 없는 차단기"].append(
                    (len(miss), f"{J['name']} · 분전반 {p['name']} · {', '.join(miss[:10])}{' …' if len(miss) > 10 else ''}"))

    lines += ["## 층별 연결 현황", "", "| 구분 | 회로 | 연결 기구 | 미연결 | 미연결 비율 |", "|---|---:|---:|---:|---:|"]
    for label, n, linked, unl, pct in summary_rows:
        lines.append(f"| {label} | {n} | {linked} | {unl} | {pct:.0f}% |")
    lines.append("")
    for title in sorted(sections):
        items = sorted(sections[title], key=lambda t: -t[0])
        lines += [f"## {title} — {len(items)}건", ""]
        lines += [f"- {text}" for _, text in items[:40]]
        if len(items) > 40:
            lines.append(f"- … 외 {len(items) - 40}건")
        lines.append("")

    text = "\n".join(lines)
    if not args.no_file:
        with open(args.out, "w", encoding="utf-8", newline="\n") as f:
            f.write(text + "\n")
    print(text)
    n_issue = sum(len(v) for v in sections.values())
    print(f"\nTOTAL suspects: {n_issue} | linked={totals['linked']} unlinked={totals['unlinked']}", file=sys.stderr)


if __name__ == "__main__":
    main()
