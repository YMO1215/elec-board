// 경매장 tab: the 중도매인 잔품처리장 배치도 drawn on the 지상1층 floor plan, searchable by 중도매인 번호.
// Typing a number scrolls its stall to the middle of the map and makes it blink.
import { h } from "./dom.js";
import { icon } from "./icons.js";
import { AREAS, FLOOR, STALLS } from "./auctionmap.js";

const ZOOMS = [1, 1.35, 1.8, 2.4]; // × the base width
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
let zoom = 0;
let found = null; // the stall element blinking / ringed now

/** Builds the tab once (it is static); later calls only keep the zoom fitted. */
export function renderAuctionMap(section) {
  if (built) return;
  built = true;

  const result = h("p", { class: "map-result", role: "status", "aria-live": "polite" }, "번호를 입력하면 그 자리로 이동해 깜빡여요");
  const chips = h("div", { class: "map-chips", hidden: true });
  const input = h("input", {
    class: "map-search", type: "search", inputmode: "numeric", enterkeyhint: "search", autocomplete: "off",
    placeholder: "중도매인 번호 (예: 127)", "aria-label": "중도매인 번호 검색", maxlength: "6",
  });

  const canvas = h("div", { class: "map-canvas", style: `aspect-ratio: ${FLOOR.width} / ${FLOOR.height}` },
    h("img", { class: "map-floor", src: FLOOR.src, alt: "지상 1층 평면도", draggable: "false", decoding: "async" }),
    AREAS.map((a) => h("div", { class: `map-area is-${a.kind}`, style: pos(a), "aria-hidden": "true" }, h("span", {}, a.name))),
    STALLS.map((s) => h("button", {
      class: `stall${s.red ? " is-red" : ""}${narrow(s) && s.n.length > 1 ? " is-tall" : ""}`, type: "button", // tall = numbers run top to bottom
      style: pos(s), dataset: { n: s.n }, "aria-label": `중도매인 ${s.n}번`,
      onClick: () => { input.value = s.n; paint(false); show(canvas.querySelector(`.stall[data-n="${s.n}"]`), false); },
    }, s.n)));
  const scroller = h("div", { class: "map-scroll", tabindex: "-1" }, canvas);

  const zoomOut = h("button", { class: "icon-btn", type: "button", "aria-label": "축소", onClick: () => setZoom(zoom - 1) }, icon("zoom-out"));
  const zoomIn = h("button", { class: "icon-btn", type: "button", "aria-label": "확대", onClick: () => setZoom(zoom + 1) }, icon("zoom-in"));

  section.replaceChildren(
    h("header", { class: "map-head" },
      h("div", { class: "map-title" }, h("h2", { id: "map-title" }, "경매장 배치도"), h("p", {}, "중도매인 잔품처리장 · 2025")),
      h("div", { class: "map-zoom" }, zoomOut, zoomIn)),
    h("div", { class: "map-find" }, input, result, chips),
    scroller,
    h("p", { class: "map-legend" }, h("i", { class: "swatch is-red", "aria-hidden": "true" }), "빨간 테두리 = 원본 배치도에 빨간색으로 표시된 칸"));

  function setZoom(i) {
    zoom = Math.max(0, Math.min(ZOOMS.length - 1, i));
    // phones start wider than the screen (numbers stay readable, scroll sideways); PC fits the column
    const base = Math.max(scroller.clientWidth || 0, 1100);
    const keep = found; // keep the same spot in view while zooming
    canvas.style.width = `${Math.round(base * ZOOMS[zoom])}px`;
    zoomOut.disabled = zoom === 0;
    zoomIn.disabled = zoom === ZOOMS.length - 1;
    if (keep) centre(keep, "instant");
  }

  function centre(el, behavior = "smooth") {
    const left = el.offsetLeft + el.offsetWidth / 2 - scroller.clientWidth / 2;
    const top = el.offsetTop + el.offsetHeight / 2 - scroller.clientHeight / 2;
    scroller.scrollTo({ left, top, behavior });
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

  function paint(go = true) {
    const { n, exact, more } = matchStalls(STALLS, input.value);
    chips.replaceChildren(...more.map((s) => h("button", { class: "chip", type: "button", onClick: () => { input.value = s.n; paint(); } }, s.n)));
    chips.hidden = !more.length;
    if (!n) { result.textContent = "번호를 입력하면 그 자리로 이동해 깜빡여요"; found?.classList.remove("is-found"); found = null; return; }
    if (exact) {
      result.textContent = `중도매인 ${n}번 위치`;
      if (go) show(canvas.querySelector(`.stall[data-n="${n}"]`));
    } else {
      result.textContent = more.length ? `${n}(으)로 시작하는 번호 ${more.length}개` : `${n}번은 배치도에 없어요`;
    }
  }

  input.addEventListener("input", () => paint());
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    const { exact, more } = matchStalls(STALLS, input.value);
    if (!exact && more.length) input.value = more[0].n; // Enter takes the first suggestion
    paint();
    input.blur(); // phones: drop the keyboard so the map is visible
  });

  // Re-fit only when the available width really changed: the board re-renders on every sync poll, and
  // re-centring each time would yank the map back while someone is panning it.
  let fittedFor = -1;
  const fit = () => {
    if (section.hidden || scroller.clientWidth === fittedFor) return;
    fittedFor = scroller.clientWidth;
    setZoom(zoom);
  };
  requestAnimationFrame(fit); // after layout exists
  window.addEventListener("resize", fit);
  section.fit = fit; // called when the tab is shown (it was 0 px wide while hidden)
}

function pos(r) {
  return `left:${r.x}%;top:${r.y}%;width:${r.w}%;height:${r.h}%`;
}

/** Narrow on screen: the box is less than half as wide as it is tall (image aspect included) — a 3-digit number
 *  only fits read top to bottom. Wider boxes keep normal horizontal numbers. */
function narrow(s) {
  return s.w * FLOOR.width < s.h * FLOOR.height * 0.5;
}
