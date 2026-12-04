// 경매장 tab: the 중도매인 잔품처리장 배치도 drawn on the 지상1층 floor plan, searchable by 중도매인 번호.
// Typing a number scrolls its stall to the middle of the map and makes it blink, and lists its 25년 breakers
// (core · 분전반 · 좌/우 번호) with those cores blinking on the map.
import { h } from "./dom.js";
import { AREAS, FLOOR, STALLS } from "./auctionmap.js";
import { BREAKERS, PANELS } from "./breakers.js";

const IDLE = /^(철거|미사용|OFF|SPARE|확인불가)$/; // breakers with nobody on them: hidden in the table unless asked for

// The four stair cores whose EPS rooms hold the 1층 분전반 (% of the floor image, measured on the drawing).
const CORES = [
  { core: 1, x: 20.23, y: 25.44, w: 14.05, h: 15.0 }, // 좌측 상단
  { core: 2, x: 60.52, y: 25.44, w: 11.62, h: 15.0 }, // 우측 상단
  { core: 5, x: 22.54, y: 77.21, w: 11.74, h: 10.58 }, // 좌측 하단
  { core: 6, x: 60.52, y: 77.21, w: 7.23, h: 11.76 }, // 우측 하단
];

/** The 25년 breakers of one 중도매인, in panel order. */
export function breakersOf(n, list = BREAKERS) {
  return list.filter((b) => b.n === n);
}

const MAP_WIDTH_PC = 1320; // PC: fixed readable width (px), pan sideways without zooming
const MAP_WIDTH_MOB = 840; // phones: shorter vertical height (~330px) so 분전반 차단기표 peeks into view for easy scrolling
const mapTargetWidth = (boxW) => Math.max(boxW || 0, matchMedia("(max-width: 680px)").matches ? MAP_WIDTH_MOB : MAP_WIDTH_PC);
const SUGGEST = 8;

/** "  127번 " -> "127" (digits only, no leading zeros), "" when there is no number. */
export function normNo(q) {
  const d = String(q ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return d;
}

/** Exact stall for the query (or null) + up to `limit` other numbers that start with it, in numeric order. */
export function matchStalls(stalls, q, limit = SUGGEST) {
  const n = normNo(q);
  if (!n) return { n, exact: null, more: [] };
  const exact = stalls.find((s) => s.n === n) ?? null;
  const more = stalls.filter((s) => s.n !== n && s.n.startsWith(n)).sort((a, b) => Number(a.n) - Number(b.n)).slice(0, limit);
  return { n, exact, more };
}

let built = false;
let found = null; // the stall element blinking / ringed now

/** Builds the tab once (it is static); later calls only keep the fixed canvas width in sync. */
export function renderAuctionMap(section) {
  if (built) return;
  built = true;

  const result = h("p", { class: "map-result", role: "status", "aria-live": "polite" }, "번호를 입력하면 그 자리와 차단기 위치를 보여줘요");
  const chips = h("div", { class: "map-chips", hidden: true });
  const breakers = h("div", { class: "map-breakers", hidden: true });
  const panelTable = h("section", { class: "panel-table", "aria-label": "분전반 차단기표" });
  let tableCore = PANELS[0]?.core ?? 1;
  let showIdle = false;
  let hitNo = ""; // the searched 중도매인: its rows are highlighted in the table
  const input = h("input", {
    class: "map-search", type: "search", inputmode: "numeric", enterkeyhint: "search", autocomplete: "off",
    placeholder: "중도매인 번호 (예: 127)", "aria-label": "중도매인 번호 검색", maxlength: "6",
  });

  const canvas = h("div", { class: "map-canvas", style: `width: ${mapTargetWidth(0)}px; aspect-ratio: ${FLOOR.width} / ${FLOOR.height}` },
    h("img", { class: "map-floor", src: FLOOR.src, alt: "지상 1층 평면도", draggable: "false", decoding: "async" }),
    AREAS.map((a) => h("div", { class: `map-area is-${a.kind}`, style: pos(a), "aria-hidden": "true" }, h("span", {}, a.name))),
    CORES.map((c) => h("div", { class: "core-mark", style: pos(c), dataset: { core: c.core }, "aria-hidden": "true" },
      h("span", {}, `${c.core}번 코어`))),
    STALLS.map((s) => h("button", {
      class: `stall${s.red ? " is-red" : ""}${narrow(s) && s.n.length > 1 ? " is-tall" : ""}`, type: "button", // tall = numbers run top to bottom
      style: pos(s), dataset: { n: s.n }, "aria-label": `중도매인 ${s.n}번`,
      onClick: () => { input.value = s.n; paint(false); show(canvas.querySelector(`.stall[data-n="${s.n}"]`), false); },
    }, s.n)));
  const scroller = h("div", { class: "map-scroll", tabindex: "-1" }, canvas);

  section.replaceChildren(
    h("header", { class: "map-head" },
      h("span", { class: "avatar pa", "aria-hidden": "true" }, "경"),
      h("div", { class: "map-title head-title" }, h("h2", { id: "map-title" }, "경매장 배치도"), h("p", {}, "중도매인 잔품처리장 · 2025"))),
    h("div", { class: "map-find" }, input, result, chips, breakers),
    scroller,
    h("p", { class: "map-legend" }, h("span", { class: "map-legend-item" }, h("i", { class: "swatch is-red", "aria-hidden": "true" }), "빨간 테두리 = 차단기가 2개인 자리(신설 회로)"),
      h("span", { class: "map-howto" }, "좌우로 밀어서 보기")),
    panelTable);

  // ---- 분전반 차단기표 (2025): one core at a time, 좌 | 우 banks side by side
  function paintTable() {
    const p = PANELS.find((x) => x.core === tableCore) ?? PANELS[0];
    const idle = p.rows.filter((r) => IDLE.test(r.note)).length;
    const shown = p.rows.filter((r) => showIdle || !IDLE.test(r.note));
    const bank = (side) => h("div", { class: "pt-bank" },
      h("p", { class: "pt-side" }, `${side}측`),
      h("ol", { class: "pt-rows" }, shown.filter((r) => r.side === side).map((r) => {
        const hit = r.n && r.n === hitNo;
        const who = r.n
          ? h("button", { class: "pt-who", type: "button", "aria-label": `중도매인 ${r.n}번 찾기`, onClick: () => { input.value = r.n; paint(); } }, `중${r.n}`)
          : h("span", { class: `pt-note${IDLE.test(r.note) ? " is-idle" : ""}` }, r.note);
        return h("li", { class: `pt-row${hit ? " is-hit" : ""}` },
          h("span", { class: "pt-no" }, String(r.no)), who,
          h("span", { class: "pt-label" }, r.label, r.pillar ? h("i", {}, r.pillar) : null));
      })));
    panelTable.replaceChildren(
      h("header", { class: "pt-head" },
        h("h3", {}, "분전반 차단기표", h("span", {}, "2025년")),
        h("div", { class: "pt-tabs", role: "group", "aria-label": "코어 선택" }, PANELS.map((x) => h("button", {
          type: "button", class: "pt-tab", "aria-pressed": String(x.core === p.core),
          onClick: () => { tableCore = x.core; paintTable(); },
        }, `${x.core}번 코어`)))),
      h("p", { class: "pt-sub" }, `분전반 ${p.panel} · ${["", "좌측 상단", "우측 상단", "", "", "좌측 하단", "우측 하단"][p.core]}`,
        idle ? h("button", { class: "text-btn pt-idle", type: "button", "aria-pressed": String(showIdle),
          onClick: () => { showIdle = !showIdle; paintTable(); } }, showIdle ? `철거·미사용 숨기기` : `철거·미사용 ${idle}개 보기`) : null),
      h("div", { class: "pt-banks" }, bank("좌"), bank("우")));
  }

  // Fixed size pan-only map: native horizontal swipe on touch, click-and-drag horizontal pan with a mouse.
  let drag = null;
  let draggedAt = 0;
  scroller.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    drag = { id: e.pointerId, x0: e.clientX, sl0: scroller.scrollLeft, moved: false };
  });
  scroller.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) > 5) {
      drag.moved = true;
      scroller.classList.add("is-panning");
      scroller.setPointerCapture?.(drag.id);
    }
    if (drag.moved) scroller.scrollLeft = drag.sl0 - dx;
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.moved) draggedAt = Date.now();
    scroller.classList.remove("is-panning");
    drag = null;
  };
  scroller.addEventListener("pointerup", endDrag);
  scroller.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("click", (e) => { if (Date.now() - draggedAt < 250) { e.stopPropagation(); e.preventDefault(); } }, true);

  function centre(el, behavior = "smooth") {
    const left = el.offsetLeft + el.offsetWidth / 2 - scroller.clientWidth / 2;
    scroller.scrollTo({ left, behavior });
  }

  function show(el, scroll = true) {
    found?.classList.remove("is-found");
    void el.offsetWidth; // restart the blink when the same stall is found again
    el.classList.add("is-found");
    found = el;
    if (scroll) {
      section.querySelector(".map-scroll").scrollIntoView({ block: "nearest", behavior: "smooth" });
      centre(el);
    }
  }

  /** Light up the cores whose panels feed this 중도매인 (blink, then stay marked). */
  function markCores(cores) {
    for (const el of canvas.querySelectorAll(".core-mark")) {
      el.classList.remove("is-hit");
      if (cores.includes(Number(el.dataset.core))) { void el.offsetWidth; el.classList.add("is-hit"); }
    }
  }

  /** "차단기 위치 (25년)" card: one row per breaker; a row tap brings its core into view. */
  function paintBreakers(n) {
    const list = n ? breakersOf(n) : [];
    breakers.hidden = !list.length;
    markCores([...new Set(list.map((b) => b.core))]);
    hitNo = list.length ? n : "";
    if (list.length) tableCore = list[0].core; // the table follows the search
    paintTable();
    if (!list.length) { breakers.replaceChildren(); return; }
    breakers.replaceChildren(
      h("p", { class: "brk-title" }, `${n}번 차단기 위치`, h("span", {}, list.length > 1 ? ` · ${list.length}개` : ""), h("span", { class: "brk-year" }, "2025년 배치")),
      h("ul", { class: "brk-list" }, list.map((b) => h("li", {},
        h("button", { class: "brk", type: "button", "aria-label": `${b.core}번 코어 분전반 ${b.panel} ${b.side} ${b.no}번, 지도에서 보기`,
          onClick: () => centre(canvas.querySelector(`.core-mark[data-core="${b.core}"]`)) },
        h("span", { class: "brk-core" }, `${b.core}번 코어`),
        h("span", { class: "brk-main" }, h("b", {}, `${b.side} ${b.no}번`), ` · 분전반 ${b.panel}`),
        h("span", { class: "brk-sub" }, [`이름표 ${b.label}`, b.pillar, b.old && b.old !== b.label ? `예전 ${b.old}` : ""].filter(Boolean).join(" · ")))))));
  }

  function paint(go = true) {
    const { n, exact, more } = matchStalls(STALLS, input.value);
    chips.replaceChildren(...more.map((s) => h("button", { class: "chip", type: "button", onClick: () => { input.value = s.n; paint(); } }, s.n)));
    chips.hidden = !more.length;
    paintBreakers(exact || breakersOf(n).length ? n : "");
    if (!n) { result.textContent = "번호를 입력하면 그 자리와 차단기 위치를 보여줘요"; found?.classList.remove("is-found"); found = null; return; }
    if (exact) {
      result.textContent = `중도매인 ${n}번 위치`;
      if (go) show(canvas.querySelector(`.stall[data-n="${n}"]`));
    } else {
      result.textContent = more.length ? `${n}(으)로 시작하는 번호 ${more.length}개` : `${n}번은 배치도에 없어요`;
    }
  }

  paintTable(); // first core until a search picks one
  input.addEventListener("input", () => paint());
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    const { exact, more } = matchStalls(STALLS, input.value);
    if (!exact && more.length) input.value = more[0].n; // Enter takes the first suggestion
    paint();
    input.blur(); // phones: drop the keyboard so the map is visible
  });

  // Fixed readable size: compact height on phones so the breaker table stays visible below; wider on PC.
  const fit = () => {
    if (section.hidden) return;
    canvas.style.width = `${mapTargetWidth(scroller.clientWidth)}px`;
  };
  requestAnimationFrame(fit);
  window.addEventListener("resize", fit);
  section.fit = fit;
}

function pos(r) {
  return `left:${r.x}%;top:${r.y}%;width:${r.w}%;height:${r.h}%`;
}

/** Narrow on screen: the box is less than half as wide as it is tall (image aspect included) — a 3-digit number
 *  only fits read top to bottom. Wider boxes keep normal horizontal numbers. */
function narrow(s) {
  return s.w * FLOOR.width < s.h * FLOOR.height * 0.5;
}
