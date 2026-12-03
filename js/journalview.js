// 검침일지 tab (read only): the last package the 전기실 PC uploaded — calendar, day detail, month summary, printing.
// Data: GET api/journal (signed in · 최고 관리자 or granted · PC). Values always go in as text (never HTML).
import { h } from "./dom.js";
import { icon } from "./icons.js";

const REFRESH_MS = 10 * 60 * 1000;
const STALE_MS = 26 * 3600 * 1000;
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const SYSTEMS = ["일반", "산업", "빙축열"];
const STATUS = { edited: ["수정", "is-edited"], saved: ["저장", "is-saved"], computed: ["계산", "is-computed"] };

/** Meter reading (지침) as typed into the Excel journal: two decimals, "" for null. */
export function fmtReading(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "";
  return Number(v).toLocaleString("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "12,345" (빙축열: one decimal), "" for null. */
export function fmt(v, system = "") {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "";
  const n = Number(v);
  return system === "빙축열"
    ? n.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    : n.toLocaleString("ko-KR", { maximumFractionDigits: 1 });
}

const two = (n) => String(n).padStart(2, "0");
/** ISO time -> "2026-12-04 01:35" in this computer's time zone. */
export function localStamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Weeks (Sunday first) of a month; each cell is a YYYY-MM-DD or null. */
export function monthGrid(month) {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${two(i + 1)}`)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

let built = false;
let data = null; // { meta, journal }
let month = null;
let picked = null; // YYYY-MM-DD
let lastFetch = 0;
let timer = null;

/** Called whenever the tab is shown. Builds once, then refreshes (no redraw when the package did not change). */
export function renderJournal(section, { onLogin = () => {} } = {}) {
  if (!built) {
    built = true;
    section.replaceChildren(h("p", { class: "jn-empty" }, "검침일지를 불러오는 중…"));
    timer = setInterval(() => { if (!section.hidden) load(section, onLogin); }, REFRESH_MS);
  }
  if (Date.now() - lastFetch > 15_000) load(section, onLogin); // reopening the tab also refreshes
}

async function load(section, onLogin) {
  lastFetch = Date.now();
  let res;
  let json = {};
  try {
    res = await fetch("api/journal", { cache: "no-store", credentials: "same-origin" });
    json = await res.json().catch(() => ({}));
  } catch {
    if (!data) message(section, "서버에 연결하지 못했어요. 인터넷 연결을 확인하세요.");
    return;
  }
  if (res.status === 401) { onLogin(); return; }
  if (res.status !== 200) {
    data = null;
    message(section, json.message || `검침일지를 불러오지 못했어요 (${res.status})`, json.error);
    return;
  }
  if (data?.meta?.packageId === json.meta?.packageId) { data = json; paintHeader(section); return; } // same package: no redraw
  data = json;
  const months = data.journal.months.map((m) => m.month);
  if (!months.includes(month)) month = months[months.length - 1] ?? null;
  const daysOfMonth = data.journal.days.filter((d) => d.date.startsWith(`${month}-`));
  if (!picked || !data.journal.days.some((d) => d.date === picked)) picked = daysOfMonth[daysOfMonth.length - 1]?.date ?? null;
  paint(section);
}

function message(section, text, kind = "") {
  section.replaceChildren(h("div", { class: `jn-empty${kind === "no_data" ? "" : " is-warn"}` },
    h("h2", {}, "검침일지"), h("p", {}, text),
    kind === "no_data" ? h("p", { class: "jn-note" }, "전기실 PC의 검침일지 프로그램이 인터넷에 연결되면 자동으로 올라옵니다.") : null));
}

// ---------------------------------------------------------------- drawing

function paint(section) {
  section.replaceChildren(
    h("header", { class: "jn-head" }, h("h2", {}, "검침일지"), h("p", { class: "jn-info" }), h("p", { class: "jn-stale", hidden: true })),
    h("div", { class: "jn-body" },
      h("div", { class: "jn-side" }, monthBar(section), calendar(section), monthSummary()),
      h("div", { class: "jn-detail" }, dayDetail())));
  paintHeader(section);
}

function paintHeader(section) {
  const { meta } = data;
  const info = section.querySelector(".jn-info");
  if (!info) return;
  info.textContent = `PC 기준 마지막 업로드 ${localStamp(meta.uploadedAt)} · ${meta.range?.from ?? ""} ~ ${meta.range?.to ?? ""} (${meta.dayCount}일)`;
  const stale = section.querySelector(".jn-stale");
  stale.hidden = !(Date.now() - Date.parse(meta.uploadedAt) > STALE_MS);
  stale.textContent = "PC가 하루 넘게 자료를 올리지 않았습니다 (인터넷 연결 또는 PC 전원을 확인하세요).";
}

function monthBar(section) {
  const months = data.journal.months.map((m) => m.month);
  const at = months.indexOf(month);
  const go = (step) => {
    month = months[at + step];
    const ds = data.journal.days.filter((d) => d.date.startsWith(`${month}-`));
    picked = ds[ds.length - 1]?.date ?? null;
    paint(section);
  };
  const [y, m] = month.split("-");
  return h("div", { class: "jn-monthbar" },
    h("button", { class: "icon-btn", type: "button", "aria-label": "이전 달", disabled: at <= 0, onClick: () => go(-1) }, icon("chevron-left")),
    h("h3", {}, `${y}년 ${Number(m)}월`),
    h("button", { class: "icon-btn", type: "button", "aria-label": "다음 달", disabled: at >= months.length - 1, onClick: () => go(1) }, icon("chevron-right")));
}

function calendar(section) {
  const byDate = new Map(data.journal.days.map((d) => [d.date, d]));
  return h("table", { class: "jn-cal" },
    h("thead", {}, h("tr", {}, WEEK.map((w, i) => h("th", { class: i === 0 ? "is-sun" : i === 6 ? "is-sat" : "" }, w)))),
    h("tbody", {}, monthGrid(month).map((week) => h("tr", {}, week.map((date, i) => {
      if (!date) return h("td", { class: "is-blank" });
      const d = byDate.get(date);
      const dayNo = Number(date.slice(8));
      const red = i === 0 || d?.holiday;
      if (!d) return h("td", {}, h("div", { class: `jn-day is-out${red ? " is-red" : ""}` }, h("span", { class: "jn-dn" }, String(dayNo))));
      const [label, cls] = STATUS[d.status] ?? ["", ""];
      const warn = d.ok === false || d.estHours > 0;
      return h("td", {}, h("button", {
        class: `jn-day${red ? " is-red" : ""}${date === picked ? " is-picked" : ""}`, type: "button",
        "aria-label": `${date} 전체 ${fmt(d.dailyTotal?.전체)} kWh${label ? `, ${label}` : ""}${warn ? ", 주의" : ""}`,
        "aria-pressed": String(date === picked),
        onClick: () => { picked = date; paint(section); },
      },
      h("span", { class: "jn-dn" }, String(dayNo), warn ? h("i", { class: "jn-warn", title: d.estHours > 0 ? `기록 누락 ${d.estHours}시간 보간` : "기록이 모자라 빈칸이 있을 수 있음" }, "⚠") : null),
      h("span", { class: "jn-total" }, fmt(d.dailyTotal?.전체)),
      label ? h("span", { class: `jn-dot ${cls}`, title: label }) : null));
    })))),
    h("tfoot", {}, h("tr", {}, h("td", { colspan: "7" },
      h("span", { class: "jn-legend" },
        h("span", {}, h("span", { class: "jn-dot is-edited" }), "수정"),
        h("span", {}, h("span", { class: "jn-dot is-saved" }), "저장"),
        h("span", {}, h("span", { class: "jn-dot is-computed" }), "계산"),
        h("span", {}, h("span", { class: "jn-warn" }, "⚠"), "기록 누락/보간"))))));
}

function monthSummary() {
  const m = data.journal.months.find((x) => x.month === month);
  if (!m) return null;
  return h("section", { class: "jn-month" },
    h("h3", {}, `${Number(month.slice(5))}월 누계`, m.complete ? null : h("span", { class: "jn-badge" }, "진행 중"), h("span", { class: "jn-range" }, `${m.from} ~ ${m.to} · ${m.dayCount}/${m.daysInMonth}일`)),
    h("dl", { class: "jn-sum" }, [...SYSTEMS, "전체"].map((s) => h("div", { class: `jn-sum-item${s === "전체" ? " is-total" : ""}` },
      h("dt", {}, s), h("dd", {}, fmt(m.totalBySystem?.[s], s), h("small", {}, " kWh"))))),
    h("div", { class: "jn-actions" },
      h("button", { class: "text-btn", type: "button", onClick: (e) => printUrl(`api/journal?print=${month}`, e.currentTarget) }, "한 달 인쇄"),
      h("button", { class: "text-btn", type: "button", onClick: () => window.open(`api/journal?print=${month}`, "_blank", "noopener") }, "새 창에서 보기")));
}

function dayDetail() {
  const d = data.journal.days.find((x) => x.date === picked);
  if (!d) return h("p", { class: "jn-empty" }, "날짜를 고르세요.");
  const regs = data.journal.registers;
  const edited = (key) => d.override && Object.prototype.hasOwnProperty.call(d.override, key);
  const [label, cls] = STATUS[d.status] ?? ["", ""];
  const hasReading = d.reading && typeof d.reading === "object"; // older PC versions do not send readings
  const rows = [];
  for (const sys of SYSTEMS) {
    const rs = regs.filter((r) => r.system === sys);
    rs.forEach((r, i) => rows.push(h("tr", { class: edited(r.key) ? "is-override" : "" },
      i === 0 ? h("th", { rowspan: String(rs.length + 1), class: "jn-sys" }, sys) : null,
      h("td", {}, r.band), h("td", { class: "num" }, fmt(d.daily?.[r.key], sys)), h("td", { class: "num" }, fmt(d.monthToDate?.[r.key], sys)),
      h("td", { class: "num jn-reading", title: edited(r.key) ? "사용량을 사람이 고친 칸 — 지침은 AutoBase 자동 계산값" : null },
        hasReading ? fmtReading(d.reading[r.key]) : "—"))));
    rows.push(h("tr", { class: "jn-subtotal" }, h("td", {}, "소계"), h("td", { class: "num" }, fmt(d.dailyTotal?.[sys], sys)), h("td", { class: "num" }, fmt(d.monthToDateTotal?.[sys], sys)), h("td", { class: "jn-reading" })));
  }
  const date = new Date(`${d.date}T00:00:00`);
  return h("section", { class: "jn-day-detail" },
    h("header", { class: "jn-dhead" },
      h("h3", {}, `${date.getMonth() + 1}월 ${date.getDate()}일 (${d.weekday})`, d.holiday ? h("span", { class: "jn-badge is-red" }, "휴일") : null,
        label ? h("span", { class: `jn-badge ${cls}` }, label) : null),
      h("div", { class: "jn-actions" },
        h("button", { class: "text-btn", type: "button", onClick: (e) => printUrl(`api/journal?print=${d.date}`, e.currentTarget) }, "인쇄"),
        h("button", { class: "text-btn", type: "button", onClick: () => window.open(`api/journal?print=${d.date}`, "_blank", "noopener") }, "새 창에서 보기"))),
    d.ok === false || d.estHours > 0
      ? h("p", { class: "jn-caution" }, d.estHours > 0 ? `기록이 빠진 ${d.estHours}시간은 앞뒤 값으로 보간했습니다.` : "그날 AutoBase 기록이 모자라 일부 칸이 비었을 수 있습니다.")
      : null,
    Object.keys(d.override ?? {}).length
      ? h("p", { class: "jn-edited" }, `수정됨${d.editedBy || d.editedAt ? ` (${[d.editedBy, d.editedAt].filter(Boolean).join(", ")})` : ""} — 주황색 칸`)
      : null,
    h("div", { class: "jn-table-wrap" }, h("table", { class: "jn-table" },
      h("thead", {}, h("tr", {}, h("th", {}, "계통"), h("th", {}, "시간대"), h("th", { class: "num" }, "일일 사용량"), h("th", { class: "num" }, "월 누계"),
        h("th", { class: "num jn-reading" }, "엑셀 입력값", h("small", {}, "금일 지침")))),
      h("tbody", {}, rows),
      h("tfoot", {}, h("tr", {}, h("th", { colspan: "2" }, "전체 합계"), h("td", { class: "num" }, fmt(d.dailyTotal?.전체)), h("td", { class: "num" }, fmt(d.monthToDateTotal?.전체)), h("td", { class: "jn-reading" }))))),
    h("p", { class: "jn-unit" }, "사용량 단위 kWh · 일지날짜 값 = 다음 날 ", String(data.journal.readingHour ?? 7), "시 검침 지침 기준 · ",
      hasReading
        ? `엑셀 입력값 = ${d.readAt ?? ""} 환산지침 (일일 사용량 = (금일 지침 − 전일 지침) × 배율)`
        : "엑셀 입력값(금일 지침)은 전기실 PC의 검침일지 프로그램을 업데이트하면 표시됩니다"),
    h("h4", {}, "점검 결과"),
    h("div", { class: "jn-table-wrap" }, h("table", { class: "jn-table jn-inspect" },
      h("colgroup", {}, h("col", { class: "c-item" }), h("col", { class: "c-result" }), h("col", { class: "c-note" })),
      h("thead", {}, h("tr", {}, h("th", {}, "항목"), h("th", {}, "결과"), h("th", {}, "비고"))),
      h("tbody", {}, (d.inspect ?? []).map((x) => h("tr", { class: x.result && x.result !== "양호" ? "is-bad" : "" }, h("td", {}, x.item), h("td", {}, x.result || ""), h("td", {}, x.note || "")))))),
    h("p", { class: "jn-note" }, "수정은 전기실 PC의 검침일지 프로그램에서 합니다."));
}

/** Print the PC's own print page (same HTML as its PDF) through a hidden iframe. */
async function printUrl(url, btn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "준비 중…";
  try {
    const head = await fetch(url, { cache: "no-store", credentials: "same-origin" });
    if (!head.ok) { const j = await head.json().catch(() => ({})); window.alert(j.message || `인쇄 화면을 열지 못했어요 (${head.status})`); return; }
    document.querySelectorAll("iframe.jn-print").forEach((f) => f.remove());
    const frame = h("iframe", { class: "jn-print", title: "인쇄", "aria-hidden": "true", tabindex: "-1" });
    frame.addEventListener("load", () => { frame.contentWindow.focus(); frame.contentWindow.print(); }, { once: true });
    frame.src = url;
    document.body.append(frame);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

export function stopJournal() { clearInterval(timer); }
