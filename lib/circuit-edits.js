// 수동 회로 지정 (전등·전열 도면): "이 기구는 이 회로" 목록의 저장소 로직.
// The drawing has no real connectivity, so automatic fixture->circuit links are inferences. People
// correct the leftovers in the viewer; those corrections live here (one JSON document in the same
// Redis the board uses) and are laid over the generated floor JSON in the browser, so they survive
// every regeneration of assets/floors/*.json. Framework-free so it can be unit tested.
export const KEY_EDITS = "elec:edits";
export const MAX_EDITS_BYTES = 200 * 1024;

const SCOPE_RE = /^(PIT|B2|B1|[1-6]F|RF)\|(light|power)$/; // "<floor>|<mode>"
const POS_RE = /^\d{1,5}(\.\d)?,\d{1,5}(\.\d)?$/;          // "<x>,<y>" canvas units of the fixture
const CKT_RE = /^[A-Za-z0-9][A-Za-z0-9\-_]{0,19}$/;         // circuit id; "" = force "unlinked"; null = remove the edit

function parseDoc(raw) {
  try {
    const d = JSON.parse(raw || "{}");
    return d && typeof d === "object" && d.edits && typeof d.edits === "object" ? d : { edits: {} };
  } catch {
    return { edits: {} };
  }
}

/** GET -> { edits: { "2F|light": { "1234.5,987.6": "LD3" | "" } }, updatedAt }
 *  PUT { scope, pos, ckt } -> sets (ckt string, "" = unlinked) or removes (ckt null) one fixture edit. */
export async function handleCircuitEdits({ method, body }, { store, user = null, now = () => Date.now() }) {
  if (!store) return { status: 503, json: { error: "not_configured", message: "저장소가 연결되지 않았습니다." } };
  const doc = parseDoc(await store.get(KEY_EDITS));
  if (method === "GET") return { status: 200, json: { edits: doc.edits, updatedAt: doc.updatedAt || 0 } };
  if (method !== "PUT") return { status: 405, json: { error: "method_not_allowed" } };

  const { scope, pos, ckt } = body && typeof body === "object" ? body : {};
  if (typeof scope !== "string" || !SCOPE_RE.test(scope)) return { status: 400, json: { error: "bad_scope" } };
  if (typeof pos !== "string" || !POS_RE.test(pos)) return { status: 400, json: { error: "bad_pos" } };
  if (!(ckt === null || ckt === "" || (typeof ckt === "string" && CKT_RE.test(ckt)))) {
    return { status: 400, json: { error: "bad_circuit" } };
  }

  const bucket = { ...(doc.edits[scope] || {}) };
  if (ckt === null) delete bucket[pos];
  else bucket[pos] = ckt;
  const edits = { ...doc.edits, [scope]: bucket };
  if (!Object.keys(bucket).length) delete edits[scope];

  const next = { edits, updatedAt: now(), by: user?.name ?? null };
  const text = JSON.stringify(next);
  if (text.length > MAX_EDITS_BYTES) return { status: 413, json: { error: "too_large" } };
  await store.set(KEY_EDITS, text);
  return { status: 200, json: { edits, updatedAt: next.updatedAt } };
}
