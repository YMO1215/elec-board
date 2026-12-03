// 검침일지 자료 연동 규칙 (PC 검침일지 프로그램 → elec-board). 프레임워크 없음, 의존성 주입으로 테스트.
// 통신 규칙·자료 형식은 고정: YMO1215/sh_elec docs/ELEC_BOARD_JOURNAL_GUIDE.md (PC 쪽 app/sync.ps1 과 같아야 함).
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export const FORMAT = "kjil-journal/1";
export const KEY_CURRENT = "journal:current";
export const MAX_PART_BYTES = 3_500_000;
export const MAX_PARTS = 8;
export const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
export const MAX_ENTRIES = 600;
export const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024;
export const TIME_SKEW_SEC = 300;
export const REPLAY_TTL_SEC = 900;
const PKG_OK = /^\d{14}-[0-9a-f]{8}$/;
const DATE_OK = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_OK = /^\d{4}-\d{2}$/;

const fail = (status, error, message) => ({ status, json: message ? { error, message } : { error } });
export const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

export function canonical({ op, pkg = "", i = "", time, bodySha }) {
  return `KJIL1\n${op}\n${pkg}\n${i}\n${time}\n${bodySha}`;
}
export function sign(key, fields) {
  return createHmac("sha256", Buffer.from(key, "utf8")).update(canonical(fields), "utf8").digest("hex");
}

/** 서명 확인. 통과하면 null, 아니면 { status, json }. headers 이름은 소문자. */
export function verifyRequest({ query = {}, headers = {}, body }, { key, now = Date.now() }) {
  if (!key || key.length < 32) return fail(503, "not_configured", "JOURNAL_SYNC_KEY 가 설정되지 않았습니다.");
  const time = String(headers["x-kjil-time"] ?? "");
  if (!/^\d{9,12}$/.test(time) || Math.abs(now / 1000 - Number(time)) > TIME_SKEW_SEC) return fail(401, "stale_time", "PC 시계를 확인하세요.");
  const bodySha = sha256Hex(body ?? Buffer.alloc(0));
  if (String(headers["x-kjil-content-sha256"] ?? "").toLowerCase() !== bodySha) return fail(400, "body_hash", "본문이 손상되었습니다.");
  const sig = String(headers["x-kjil-sign"] ?? "").toLowerCase();
  const op = String(query.op ?? ""), pkg = String(query.pkg ?? ""), i = query.i === undefined ? "" : String(query.i);
  const expect = Buffer.from(sign(key, { op, pkg, i, time, bodySha }), "hex");
  const got = Buffer.from(/^[0-9a-f]{64}$/.test(sig) ? sig : "", "hex");
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) return fail(401, "bad_signature", "키가 맞지 않습니다.");
  return null;
}

/** zip 읽기 (중앙 디렉터리 기준, Stored/Deflate). { names, read(name) -> Buffer|null } */
export function readZip(buf, { maxEntries = MAX_ENTRIES, maxUnzipped = MAX_UNZIPPED_BYTES } = {}) {
  let eocd = -1;
  for (let p = buf.length - 22; p >= Math.max(0, buf.length - 65557); p -= 1) {
    if (buf.readUInt32LE(p) === 0x06054b50) { eocd = p; break; }
  }
  if (eocd < 0) throw new Error("zip: 끝 레코드 없음");
  const count = buf.readUInt16LE(eocd + 10);
  const cdOff = buf.readUInt32LE(eocd + 16);
  if (count > maxEntries) throw new Error("zip: 항목이 너무 많음");
  const entries = new Map();
  let p = cdOff, total = 0;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("zip: 중앙 헤더 오류");
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw new Error(`zip: 로컬 헤더 오류 ${name}`);
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    if (start + csize > buf.length) throw new Error(`zip: 잘린 항목 ${name}`);
    total += usize;
    if (total > maxUnzipped) throw new Error("zip: 풀린 크기가 너무 큼");
    entries.set(name, { method, csize, usize, start });
  }
  return {
    names: [...entries.keys()],
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const raw = buf.subarray(e.start, e.start + e.csize);
      let out;
      if (e.method === 0) out = Buffer.from(raw);
      else if (e.method === 8) out = inflateRawSync(raw, { maxOutputLength: Math.max(1, e.usize) });
      else throw new Error(`zip: 지원하지 않는 압축 ${e.method}`);
      if (out.length !== e.usize) throw new Error(`zip: 크기 불일치 ${name}`);
      return out;
    },
  };
}

const readJson = (zip, name) => {
  const b = zip.read(name);
  if (!b) throw new Error(`${name} 없음`);
  return JSON.parse(b.toString("utf8"));
};

/** commit 검증: zip 전체 해시, manifest, 각 파일 해시, journal.json 형식. 실패하면 throw. */
export function openPackage(zipBuf, commit) {
  if (zipBuf.length !== commit.size || sha256Hex(zipBuf) !== commit.sha256) throw new Error("패키지 해시 불일치");
  const zip = readZip(zipBuf);
  const manifest = readJson(zip, "manifest.json");
  if (manifest.format !== FORMAT || manifest.packageId !== commit.packageId) throw new Error("manifest 형식 오류");
  for (const f of manifest.files ?? []) {
    const b = zip.read(f.name);
    if (!b || sha256Hex(b) !== f.sha256) throw new Error(`파일 해시 불일치 ${f.name}`);
  }
  const journal = readJson(zip, "journal.json");
  if (journal.format !== FORMAT || !Array.isArray(journal.days) || !Array.isArray(journal.registers)) throw new Error("journal.json 형식 오류");
  return { zip, manifest, journal };
}

const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

/** POST /api/journal-sync. store: storeFromEnv, put/del: @vercel/blob (테스트에서는 가짜). */
export async function handleSync({ method, query = {}, headers = {}, body = Buffer.alloc(0) },
  { store, put, del, key, fetchImpl = fetch, now = Date.now() }) {
  if (method !== "POST") return fail(405, "method_not_allowed");
  const refused = verifyRequest({ query, headers, body }, { key, now });
  if (refused) return refused;
  if (!store || !put) return fail(503, "not_configured", "저장소(Redis/Blob)가 연결되지 않았습니다.");
  const sigKey = `journal:sig:${String(headers["x-kjil-sign"]).toLowerCase()}`;
  if (await store.get(sigKey)) return fail(409, "replay", "이미 처리한 요청입니다.");
  await store.set(sigKey, "1", REPLAY_TTL_SEC);

  const op = String(query.op ?? "");
  if (op === "ping") {
    const cur = parseJson(await store.get(KEY_CURRENT), null);
    return { status: 200, json: { ok: true, current: cur && { packageId: cur.packageId, uploadedAt: cur.uploadedAt, range: cur.range, dayCount: cur.dayCount } } };
  }
  const pkg = String(query.pkg ?? "");
  if (!PKG_OK.test(pkg)) return fail(400, "bad_pkg", "패키지 ID 형식 오류");
  const partsKey = `journal:parts:${pkg}`;

  if (op === "part") {
    const i = Number(query.i), n = Number(query.n);
    if (!Number.isInteger(i) || !Number.isInteger(n) || n < 1 || n > MAX_PARTS || i < 0 || i >= n) return fail(400, "bad_part", "조각 번호 오류");
    if (!body.length) return fail(400, "empty", "조각이 비어 있습니다.");
    if (body.length > MAX_PART_BYTES) return fail(413, "too_large", "조각이 너무 큽니다.");
    const blob = await put(`journal/parts/${pkg}/${i}.bin`, body, { access: "public", addRandomSuffix: true, contentType: "application/octet-stream" });
    const map = parseJson(await store.get(partsKey), {});
    map.n = n; map[String(i)] = blob.url;
    await store.set(partsKey, JSON.stringify(map), 3600);
    return { status: 200, json: { ok: true, received: i } };
  }

  if (op === "commit") {
    const commit = parseJson(body.toString("utf8"), null);
    if (!commit || commit.format !== FORMAT || commit.packageId !== pkg || !Number.isInteger(commit.parts)
      || commit.parts < 1 || commit.parts > MAX_PARTS || !Number.isInteger(commit.size) || !/^[0-9a-f]{64}$/.test(String(commit.sha256))) {
      return fail(400, "bad_commit", "commit 형식 오류");
    }
    if (commit.size > MAX_PACKAGE_BYTES) return fail(413, "too_large", "패키지가 너무 큽니다.");
    const map = parseJson(await store.get(partsKey), null);
    if (!map || map.n !== commit.parts) return fail(400, "missing_part", "조각이 모두 도착하지 않았습니다.");
    const bufs = [];
    for (let i = 0; i < commit.parts; i += 1) {
      const url = map[String(i)];
      if (!url) return fail(400, "missing_part", `조각 ${i} 없음`);
      const r = await fetchImpl(url);
      if (!r.ok) return fail(502, "upstream", `조각 ${i} 를 읽지 못했습니다 (${r.status})`);
      bufs.push(Buffer.from(await r.arrayBuffer()));
    }
    const zipBuf = Buffer.concat(bufs);
    let pack;
    try { pack = openPackage(zipBuf, commit); } catch (e) { return fail(400, "bad_package", String(e.message || e)); }
    const final = await put(`journal/pkg/${pkg}.zip`, zipBuf, { access: "public", addRandomSuffix: true, contentType: "application/zip" });
    const prev = parseJson(await store.get(KEY_CURRENT), null);
    const meta = {
      packageId: pkg, url: final.url, size: commit.size, sha256: commit.sha256, createdAt: commit.createdAt,
      uploadedAt: new Date(now).toISOString(), range: pack.journal.range, dayCount: pack.journal.days.length, months: pack.manifest.months ?? [],
    };
    await store.set(KEY_CURRENT, JSON.stringify(meta));
    const old = Object.keys(map).filter((k) => /^\d+$/.test(k)).map((k) => map[k]);
    if (prev?.url && prev.url !== final.url) old.push(prev.url);
    if (del && old.length) { try { await del(old); } catch { /* 지우기 실패는 무시 (다음에 다시) */ } }
    await store.del(partsKey);
    return { status: 200, json: { ok: true, packageId: pkg, dayCount: meta.dayCount } };
  }
  return fail(400, "bad_op", "op 는 ping/part/commit 중 하나");
}

// ---------------- 읽기 (GET /api/journal) — 따뜻한 함수 인스턴스에서는 zip 을 메모리에 보관
let cache = null; // { packageId, zip, journal }
export function resetJournalCache() { cache = null; }

export async function loadCurrent({ store, fetchImpl = fetch }) {
  const meta = parseJson(await store.get(KEY_CURRENT), null);
  if (!meta) return null;
  if (cache?.packageId !== meta.packageId) {
    const r = await fetchImpl(meta.url);
    if (!r.ok) throw new Error(`자료 파일을 읽지 못했습니다 (${r.status})`);
    const zip = readZip(Buffer.from(await r.arrayBuffer()));
    cache = { packageId: meta.packageId, zip, journal: readJson(zip, "journal.json") };
  }
  return { meta, zip: cache.zip, journal: cache.journal };
}

const bodyOf = (html) => {
  const a = html.indexOf("<body>"), b = html.lastIndexOf("</body>");
  return a >= 0 && b > a ? html.slice(a + 6, b) : html;
};
const headOf = (html) => {
  const a = html.indexOf("<head>"), b = html.indexOf("</head>");
  return a >= 0 && b > a ? html.slice(a + 6, b) : "<meta charset='utf-8'>";
};

/** 그 달의 모든 날을 한 문서로(쪽마다 page-break). 일별 HTML 의 <style> 은 모두 같음. */
export function monthPrintHtml(zip, journal, month) {
  const days = journal.days.filter((d) => d.date.startsWith(`${month}-`));
  if (!days.length) return null;
  const pages = days.map((d) => zip.read(d.print)).filter(Boolean).map((b) => b.toString("utf8"));
  if (!pages.length) return null;
  const head = headOf(pages[0]).replace(/<title>[^<]*<\/title>/, `<title>검침일지_${month}</title>`);
  return `<!DOCTYPE html><html lang='ko'><head>${head}</head><body>${pages.map(bodyOf).join("\n")}</body></html>`;
}

/** GET ?            → { meta, journal }
 *  GET ?print=YYYY-MM-DD → 그날 인쇄용 HTML
 *  GET ?print=YYYY-MM    → 그 달 전체 인쇄용 HTML */
export async function handleJournalGet({ method, query = {} }, { store, fetchImpl = fetch }) {
  if (method !== "GET") return fail(405, "method_not_allowed");
  if (!store) return fail(503, "not_configured", "저장소가 연결되지 않았습니다.");
  const cur = await loadCurrent({ store, fetchImpl });
  if (!cur) return fail(404, "no_data", "아직 PC에서 올라온 검침일지 자료가 없습니다.");
  const p = query.print === undefined ? null : String(query.print);
  if (p !== null) {
    let html = null;
    if (DATE_OK.test(p)) { const d = cur.journal.days.find((x) => x.date === p); const b = d && cur.zip.read(d.print); html = b ? b.toString("utf8") : null; }
    else if (MONTH_OK.test(p)) html = monthPrintHtml(cur.zip, cur.journal, p);
    else return fail(400, "bad_print", "print 는 YYYY-MM-DD 또는 YYYY-MM");
    if (!html) return fail(404, "no_day", "그 날짜의 자료가 없습니다.");
    return { status: 200, html };
  }
  const { packageId, createdAt, uploadedAt, range, dayCount } = cur.meta;
  return { status: 200, json: { meta: { packageId, createdAt, uploadedAt, range, dayCount }, journal: cur.journal } };
}
