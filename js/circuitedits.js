// 수동 회로 지정: lays people's corrections over a generated floor JSON (pure functions, no DOM).
// An edit is keyed by the fixture's canvas position, so it keeps working after the floors are rebuilt
// from the same drawing:  edits["2F|light"]["1234.5,987.6"] = "LD3" (circuit) | "" (force unlinked).

export const posKey = (x, y) => `${x},${y}`;
export const scopeKey = (floorCode, mode) => `${floorCode}|${mode}`;

const norm = (s) => String(s ?? "").trim().toUpperCase().replace(/[\s\-_]/g, "");
const kindCode = (kind) => (kind === "비상전등" ? 1 : kind === "전열" ? 2 : 0);

/** circuit by its breaker id or any switch-group alias (LD3 / LD3a / LD3b) */
export function findCircuit(md, id) {
  const k = norm(id);
  return md.circuits.find((c) => norm(c.id) === k || (c.alias || []).some((a) => norm(a) === k)) || null;
}

function summarize(c) {
  const n = new Map();
  for (const f of c.fx) n.set(f[2], (n.get(f[2]) || 0) + 1);
  c.n = c.fx.length;
  c.sum = [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ×${v}`).join(", ");
}

function removeFixture(md, pos) {
  for (const c of md.circuits) {
    const i = c.fx.findIndex((f) => posKey(f[0], f[1]) === pos);
    if (i >= 0) {
      const [fx] = c.fx.splice(i, 1);
      summarize(c);
      return { fx, from: c };
    }
  }
  const j = md.unlinked.findIndex((u) => posKey(u[0], u[1]) === pos);
  if (j >= 0) {
    const [u] = md.unlinked.splice(j, 1);
    const sx = u[6] ?? 1;
    const sy = u[7] ?? 1;
    const fx = [u[0], u[1], u[2]];
    if (u[3] || sx !== 1 || sy !== 1) fx.push(u[3] || 0);
    if (sx !== 1 || sy !== 1) fx.push(sx, sy);
    return { fx, from: null };
  }
  return null;
}

/** Moves one fixture (by position) to circuit `ckt`, or to "unlinked" when ckt is "". Returns true if applied. */
export function applyEdit(md, pos, ckt) {
  const target = ckt ? findCircuit(md, ckt) : null;
  if (ckt && !target) return false; // circuit does not exist on this floor any more
  const hit = removeFixture(md, pos);
  if (!hit) return false;
  const { fx, from } = hit;
  if (target) {
    target.fx.push(fx);
    summarize(target);
  } else {
    const kind = from ? from.kind : "";
    md.unlinked.push([fx[0], fx[1], fx[2], fx[3] || 0, fx[2], kindCode(kind), ...(fx.length > 4 ? [fx[4], fx[5]] : [])]);
  }
  md.linkedFixtures = md.circuits.reduce((s, c) => s + c.fx.length, 0);
  md.unlinkedFixtures = md.unlinked.length;
  return true;
}

/** Applies every stored edit of this floor (both modes). Edits that no longer fit are skipped. */
export function applyAllEdits(floor, edits) {
  let applied = 0;
  for (const mode of ["light", "power"]) {
    const bucket = edits?.[scopeKey(floor.code, mode)];
    if (!bucket || !floor[mode]) continue;
    for (const [pos, ckt] of Object.entries(bucket)) {
      if (applyEdit(floor[mode], pos, ckt)) applied += 1;
    }
  }
  return applied;
}
