// Fake 검침일지 packages for tests (never real data — the repository is public).
import { crc32, deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";

const sha = (b) => createHash("sha256").update(b).digest("hex");

/** Minimal zip (Deflate). files: { name: Buffer|string } — from the guide, section 7. */
export function makeZip(files) {
  const locals = [], centrals = []; let off = 0;
  for (const [name, v] of Object.entries(files)) {
    const data = Buffer.isBuffer(v) ? v : Buffer.from(v, "utf8"); const comp = deflateRawSync(data); const nb = Buffer.from(name, "utf8");
    const crc = crc32(data) >>> 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nb, comp); centrals.push(ch, nb); off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(centrals); const end = Buffer.alloc(22); const n = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

export const REGISTERS = [
  ["GM", "일반", "중부하"], ["GP", "일반", "최대부하"], ["GL", "일반", "경부하"],
  ["IM", "산업", "중부하"], ["IP", "산업", "최대부하"], ["IL", "산업", "경부하"],
  ["SD", "빙축열", "주간"], ["SN", "빙축열", "심야"],
].map(([key, system, band]) => ({ key, system, band, label: `${system} ${band}`, unit: "kWh" }));
export const CHECKS = ["비상발전기 점검", "변압기 온도", "차단기 상태", "축전지 전압", "조명 상태", "누전 점검"];
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const r1 = (x) => Math.round(x * 10) / 10;

function dates(from, to) {
  const out = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) out.push(d.toISOString().slice(0, 10));
  return out;
}
const sumBy = (vals) => {
  const t = { 일반: 0, 산업: 0, 빙축열: 0 };
  for (const r of REGISTERS) t[r.system] = r1(t[r.system] + (vals[r.key] ?? 0));
  return { ...t, 전체: r1(t.일반 + t.산업 + t.빙축열) };
};

/** A whole fake package: { zip, commit, journal }. Values are made up from the day number. */
export function fakePackage({ packageId = "20261204013516-2d728c10", from = "2026-11-01", to = "2026-12-02", edited = ["2026-12-01"], gaps = ["2026-11-15"] } = {}) {
  const ds = dates(from, to);
  const mtd = {};
  const MULT = { 일반: 7200, 산업: 1800, 빙축열: 720 }; // like 설정.예시.json
  const meter = Object.fromEntries(REGISTERS.map((r, k) => [r.key, 1000 + k * 111.11])); // 금일 지침 carried day by day
  const days = ds.map((date, idx) => {
    const month = date.slice(0, 7);
    if (!mtd[month]) mtd[month] = Object.fromEntries(REGISTERS.map((r) => [r.key, 0]));
    const wd = WEEK[new Date(`${date}T00:00:00Z`).getUTCDay()];
    const daily = Object.fromEntries(REGISTERS.map((r, k) => [r.key, r1((r.system === "빙축열" ? 30 : 9000) + ((idx * 37 + k * 101) % 500) * (r.system === "빙축열" ? 0.1 : 10))]));
    const isEdited = edited.includes(date);
    const override = isEdited ? { GM: daily.GM } : {};
    for (const r of REGISTERS) mtd[month][r.key] = r1(mtd[month][r.key] + daily[r.key]);
    for (const r of REGISTERS) meter[r.key] += daily[r.key] / MULT[r.system]; // (금일 − 전일) × 배율 = 일일 사용량
    const next = new Date(`${date}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    return {
      reading: Object.fromEntries(REGISTERS.map((r) => [r.key, Math.round(meter[r.key] * 100) / 100])),
      readAt: `${next.toISOString().slice(0, 10)} 07:00`,
      date, weekday: wd, holiday: wd === "일", status: isEdited ? "edited" : idx % 9 === 0 ? "computed" : "saved",
      ok: !gaps.includes(date), estHours: gaps.includes(date) ? 3 : 0,
      daily, dailyTotal: sumBy(daily), monthToDate: { ...mtd[month] }, monthToDateTotal: sumBy(mtd[month]), override,
      inspect: CHECKS.map((item, k) => ({ item, result: k === 2 && isEdited ? "불량" : "양호", note: k === 2 && isEdited ? "교체 요청" : "" })),
      generatedAt: `${date} 07:20:01`, editedAt: isEdited ? `${date} 09:12:00` : null, editedBy: isEdited ? "전기실" : null,
      print: `print/${date}.html`,
    };
  });
  const months = [...new Set(ds.map((d) => d.slice(0, 7)))];
  const journal = {
    format: "kjil-journal/1", packageId, createdAt: "2026-12-04T01:35:16+09:00", range: { from, to, months: months.length - 1 },
    readingHour: 7, iceStorageIdleKw: 3.1, iceStorageIdleInfo: "테스트", registers: REGISTERS, checks: CHECKS,
    months: months.map((m) => {
      const md = days.filter((d) => d.date.startsWith(m));
      const last = md[md.length - 1];
      const dim = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).getUTCDate();
      return { month: m, from: md[0].date, to: last.date, dayCount: md.length, daysInMonth: dim, complete: md.length === dim, total: last.monthToDate, totalBySystem: last.monthToDateTotal };
    }),
    days,
  };
  const files = {};
  for (const d of days) {
    files[d.print] = `<!DOCTYPE html><html lang='ko'><head><meta charset='utf-8'><title>검침일지_${d.date}</title><style>.page{page-break-after:always}</style></head>`
      + `<body><div class='page'><h1>검침일지 ${d.date}</h1><p>전체 ${d.dailyTotal.전체}</p></div></body></html>`;
  }
  files["journal.json"] = JSON.stringify(journal);
  const manifest = {
    format: "kjil-journal/1", packageId, createdAt: journal.createdAt, generator: "test", range: journal.range, dayCount: days.length, months,
    files: Object.entries(files).map(([name, v]) => ({ name, size: Buffer.byteLength(v), sha256: sha(Buffer.from(v)) })),
  };
  const zip = makeZip({ "manifest.json": JSON.stringify(manifest), ...files });
  const commit = { format: "kjil-journal/1", packageId, size: zip.length, sha256: sha(zip), parts: 1, createdAt: journal.createdAt, range: journal.range, dayCount: days.length };
  return { zip, commit, journal, manifest };
}
