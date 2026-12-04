// 전등·전열 도면 tab: per-floor lighting (전등) and power (전열) floor plans extracted from the
// 05. 전기 CAD drawings. Supports pointer-anchored wheel zoom, two-finger pinch zoom, 2D drag pan,
// collision-free progressive circuit labels, fixture tap lookup, and synced 좌|우 분전반 차단기표.
import { h } from "./dom.js";
import { icon } from "./icons.js";

const INDEX_URL = "assets/floors/index.json";
const FLOOR_URL = (code) => `assets/floors/${code}.json`;
const SPARE_RE = /^(SP|SPARE|예비)$/i;

const MAX_SCALE = 6;
const ZOOM_STEP = 1.4;

const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function wheelFactor(e, pageHeight = 800) {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageHeight : 1;
  const dy = Math.max(-300, Math.min(300, e.deltaY * unit));
  return Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.002));
}

const norm = (s) => String(s ?? "").trim().toUpperCase().replace(/[\s\-_]/g, "");

let built = false;
let indexData = null;
const floorCache = new Map();

/** Builds the 전등·전열 도면 tab once; later calls refresh the fitted viewport box. */
export function renderElecMap(section) {
  if (built) return;
  built = true;

  let curFloor = "1F";
  let curMode = "light"; // "light" | "power"
  let curData = null;
  let selectedCkt = null;
  let selectedPanelId = "";
  let panelHighlight = false;
  let showSpare = false;
  let showLabels = true;
  let scale = 1; // 1 = whole drawing width fits the scroller box
  let loadingSeq = 0;

  // Header controls
  const modeLightBtn = h("button", { type: "button", class: "ef-mode-btn", "aria-pressed": "true", onClick: () => switchMode("light") }, "전등");
  const modePowerBtn = h("button", { type: "button", class: "ef-mode-btn", "aria-pressed": "false", onClick: () => switchMode("power") }, "전열");
  const modeBar = h("div", { class: "ef-modes", role: "group", "aria-label": "도면 종류" }, modeLightBtn, modePowerBtn);
  const floorBar = h("div", { class: "ef-floors", role: "group", "aria-label": "층 선택" });

  // Search + feedback + connected breaker card
  const input = h("input", {
    class: "map-search", type: "search", enterkeyhint: "search", autocomplete: "off",
    placeholder: "회로번호 · 판넬명 · 부하명 검색 (예: LA1, RF-5, LN-1-A, 화장실)",
    "aria-label": "회로 또는 분전반 검색", maxlength: "30",
  });
  const result = h("p", { class: "map-result", role: "status", "aria-live": "polite" },
    "도면의 등기구·전열 회로 또는 판넬을 누르면 연결된 층·판넬·차단기를 보여줘요");
  const chips = h("div", { class: "map-chips ef-chips", hidden: true });
  const infoCard = h("div", { class: "map-breakers ef-info", hidden: true });

  // Zoom & label controls toolbar right above the map
  const zoomOutBtn = h("button", { class: "icon-btn ef-zbtn", type: "button", "aria-label": "축소", title: "축소", onClick: () => zoomAt(scale / ZOOM_STEP) }, icon("zoom-out", 16));
  const zoomPct = h("span", { class: "ef-zpct", "aria-live": "off" }, "100%");
  const zoomInBtn = h("button", { class: "icon-btn ef-zbtn", type: "button", "aria-label": "확대", title: "확대", onClick: () => zoomAt(scale * ZOOM_STEP) }, icon("zoom-in", 16));
  const zoomResetBtn = h("button", { class: "ef-pill-btn", type: "button", onClick: () => resetZoom() }, "전체맞춤");
  const labelToggleBtn = h("button", {
    class: "ef-pill-btn", type: "button", "aria-pressed": "true",
    onClick: () => {
      showLabels = !showLabels;
      labelToggleBtn.setAttribute("aria-pressed", String(showLabels));
      markersLayer.classList.toggle("is-labels-off", !showLabels);
      if (showLabels) scheduleLayout();
      paintVisHint();
    },
  }, "회로명");
  const visHint = h("span", { class: "ef-vishint" }, "");
  const controlsBar = h("div", { class: "ef-controls" },
    h("div", { class: "ef-zoom-grp" }, zoomOutBtn, zoomPct, zoomInBtn, zoomResetBtn),
    h("div", { class: "ef-ctrl-right" }, visHint, labelToggleBtn));

  // Floor plan canvas + 2D scrollable zoom viewport
  const floorImg = h("img", { class: "map-floor", alt: "층별 전기 평면도", draggable: "false", decoding: "async" });
  const overlaySvg = svgEl("svg", { class: "ef-svg", viewBox: "0 0 2800 739", "aria-hidden": "true" });
  const markersLayer = h("div", { class: "ef-markers" });
  const canvas = h("div", { class: "map-canvas ef-canvas" }, floorImg, overlaySvg, markersLayer);
  const scroller = h("div", { class: "map-scroll ef-scroll", tabindex: "-1" }, canvas);

  const legend = h("p", { class: "map-legend ef-legend" });
  const panelTable = h("section", { class: "panel-table", "aria-label": "분전반 차단기표" });

  section.replaceChildren(
    h("header", { class: "map-head ef-head" },
      h("span", { class: "avatar p2", "aria-hidden": "true" }, "전"),
      h("div", { class: "map-title head-title" },
        h("h2", { id: "elec-title" }, "전등·전열 도면"),
        h("p", {}, "층별 등기구·전열 배치 · 판넬/차단기 연동")),
      modeBar),
    floorBar,
    h("div", { class: "map-find" }, input, result, chips, infoCard),
    controlsBar,
    scroller,
    legend,
    panelTable);

  // ---- Zoom & 2D Pan Engine (mouse wheel + 2D drag + two-finger pinch + double-click)
  const baseWidth = () => Math.max(scroller.clientWidth || 360, 320);

  let layoutRaf = 0;
  function scheduleLayout() {
    if (layoutRaf) return;
    layoutRaf = requestAnimationFrame(() => {
      layoutRaf = 0;
      layoutLabels();
    });
  }

  function updateBoxHeight() {
    if (!curData) return;
    const md = curData[curMode];
    const bw = baseWidth();
    const fitH = Math.round(bw * (md.h / md.w));
    const isMob = matchMedia("(max-width: 680px)").matches;
    const minH = isMob ? 290 : 340;
    const maxH = isMob ? Math.min(430, Math.round(innerHeight * 0.5)) : Math.min(540, Math.round(innerHeight * 0.56));
    scroller.style.height = `${Math.max(minH, Math.min(maxH, Math.round(fitH * 1.25)))}px`;
  }

  function setScale(next) {
    scale = Math.max(1, Math.min(MAX_SCALE, next));
    const w = Math.round(baseWidth() * scale);
    canvas.style.width = `${w}px`;
    zoomPct.textContent = `${Math.round(scale * 100)}%`;
    zoomOutBtn.disabled = scale <= 1.001;
    zoomInBtn.disabled = scale >= MAX_SCALE - 0.001;
    zoomResetBtn.disabled = scale <= 1.001;
    scheduleLayout();
    return w;
  }

  function zoomAt(next, px = scroller.clientWidth / 2, py = scroller.clientHeight / 2) {
    const w0 = canvas.offsetWidth || baseWidth();
    const h0 = canvas.offsetHeight || 1;
    const u = (scroller.scrollLeft + px) / w0;
    const v = Math.max(0, Math.min(1, (scroller.scrollTop + py - canvas.offsetTop) / h0));
    const w1 = setScale(next);
    const md = curData?.[curMode];
    const h1 = md ? w1 * (md.h / md.w) : h0 * (w1 / w0);
    scroller.scrollLeft = Math.max(0, u * w1 - px);
    scroller.scrollTop = Math.max(0, v * h1 - py);
  }

  function resetZoom() {
    setScale(1);
    scroller.scrollTo({ left: 0, top: 0, behavior: "smooth" });
  }

  // PC: mouse wheel / trackpad pinch zooms around cursor
  scroller.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = scroller.getBoundingClientRect();
    zoomAt(scale * wheelFactor(e, innerHeight), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  // PC: 2D mouse drag-to-pan
  let drag = null;
  let draggedAt = 0;
  scroller.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    if (e.target.closest("button")) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, sl0: scroller.scrollLeft, st0: scroller.scrollTop, moved: false };
  });
  scroller.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      scroller.setPointerCapture(e.pointerId);
      scroller.classList.add("is-panning");
    }
    if (drag.moved) {
      scroller.scrollLeft = drag.sl0 - dx;
      scroller.scrollTop = drag.st0 - dy;
    }
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.moved) {
      draggedAt = Date.now();
      scroller.classList.remove("is-panning");
      try { scroller.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    }
    drag = null;
  };
  scroller.addEventListener("pointerup", endDrag);
  scroller.addEventListener("pointercancel", endDrag);

  // Double-click on empty drawing area toggles 1x <-> 2.8x zoom at pointer
  canvas.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    const r = scroller.getBoundingClientRect();
    zoomAt(scale < 1.8 ? 2.8 : 1, e.clientX - r.left, e.clientY - r.top);
  });

  // Mobile: two-finger pinch zoom anchored between the fingers (one finger pans natively)
  let pinch = null;
  let pinchEnded = 0;
  const fingerInfo = (e) => {
    const [a, b] = e.touches;
    const r = scroller.getBoundingClientRect();
    return {
      d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
      x: (a.clientX + b.clientX) / 2 - r.left,
      y: (a.clientY + b.clientY) / 2 - r.top,
    };
  };
  scroller.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 2) return;
    const f = fingerInfo(e);
    const w = canvas.offsetWidth || baseWidth();
    const h0 = canvas.offsetHeight || 1;
    pinch = {
      d0: f.d, s0: scale,
      u: (scroller.scrollLeft + f.x) / w,
      v: Math.max(0, Math.min(1, (scroller.scrollTop + f.y - canvas.offsetTop) / h0)),
    };
  }, { passive: true });
  scroller.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const f = fingerInfo(e);
    const w1 = setScale(pinch.s0 * (f.d / pinch.d0));
    const md = curData?.[curMode];
    const h1 = md ? w1 * (md.h / md.w) : canvas.offsetHeight || 1;
    scroller.scrollLeft = Math.max(0, pinch.u * w1 - f.x);
    scroller.scrollTop = Math.max(0, pinch.v * h1 - f.y);
  }, { passive: false });
  const endPinch = (e) => { if (pinch && e.touches.length < 2) { pinch = null; pinchEnded = Date.now(); } };
  scroller.addEventListener("touchend", endPinch);
  scroller.addEventListener("touchcancel", endPinch);
  scroller.addEventListener("gesturestart", (e) => e.preventDefault());
  canvas.addEventListener("click", (e) => {
    if (Date.now() - pinchEnded < 350) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  // Clicking directly on any fixture dot on the drawing selects its circuit
  canvas.addEventListener("click", (e) => {
    if (Date.now() - draggedAt < 250 || Date.now() - pinchEnded < 350) return;
    if (e.target.closest("button")) return;
    if (!curData) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = ((e.clientX - rect.left) / rect.width) * 100;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100;
    const hit = findNearestCircuit(curData[curMode]?.circuits ?? [], xPct, yPct);
    if (hit) selectCircuit(hit, { scrollMap: false, autoZoom: false });
  });

  function findNearestCircuit(circuits, xPct, yPct) {
    const md = curData?.[curMode];
    const ar = md ? md.h / md.w : 0.3;
    // Tighter hit radius when zoomed in, comfortable when zoomed out
    const maxD = (3.0 / Math.sqrt(scale)) ** 2;
    let best = null;
    let bestD = maxD;
    for (const c of circuits) {
      const dl = (c.x - xPct) ** 2 + ((c.y - yPct) * ar * 2.5) ** 2;
      if (dl < bestD) { bestD = dl; best = c; }
      for (const [fx, fy] of c.pts ?? []) {
        const df = (fx - xPct) ** 2 + ((fy - yPct) * ar * 2.5) ** 2;
        if (df < bestD) { bestD = df; best = c; }
      }
    }
    return best;
  }

  function centrePct(xPct, yPct = 50, { ensureZoom = 0, behavior = "smooth" } = {}) {
    if (ensureZoom && scale < ensureZoom) setScale(ensureZoom);
    const w = canvas.offsetWidth || Math.round(baseWidth() * scale);
    const md = curData?.[curMode];
    const h0 = md ? w * (md.h / md.w) : canvas.offsetHeight || 1;
    const left = (xPct / 100) * w - scroller.clientWidth / 2;
    const top = (yPct / 100) * h0 - scroller.clientHeight / 2;
    scroller.scrollTo({ left: Math.max(0, left), top: Math.max(0, top), behavior });
  }

  // ---- Collision-Free 2D Label Layout (zero overlap at every zoom level!)
  let shownCktCount = 0;
  let totalCktCount = 0;

  function paintVisHint() {
    if (!showLabels) {
      visHint.textContent = "회로명 숨김 (기구 클릭 가능)";
      return;
    }
    if (!totalCktCount) {
      visHint.textContent = "";
      return;
    }
    if (shownCktCount < totalCktCount) {
      visHint.textContent = `회로 ${shownCktCount}/${totalCktCount} 표시 · 확대 시 전체 표시`;
    } else {
      visHint.textContent = `회로 ${totalCktCount}개 전체 표시`;
    }
  }

  function layoutLabels() {
    if (!curData) return;
    const cw = canvas.offsetWidth;
    const ch = canvas.offsetHeight;
    if (!cw || !ch) return;

    const placed = []; // [x0, y0, x1, y1] in canvas pixels
    const padX = 5;
    const padY = 4;

    const overlaps = (x0, y0, x1, y1) => {
      for (let i = 0; i < placed.length; i += 1) {
        const b = placed[i];
        if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return true;
      }
      return false;
    };

    const panelEls = [...markersLayer.querySelectorAll(".ef-panel")];
    const cktEls = [...markersLayer.querySelectorAll(".ef-ckt")];
    totalCktCount = cktEls.length;
    shownCktCount = 0;

    // 1) Selected circuit & hit panel ALWAYS placed first
    const priorityEls = [];
    for (const el of cktEls) if (el.classList.contains("is-found")) priorityEls.push(el);
    for (const el of panelEls) if (el.classList.contains("is-hit")) priorityEls.push(el);

    for (const el of priorityEls) {
      el.classList.remove("is-crowded");
      el.style.setProperty("--nx", "0px");
      el.style.setProperty("--ny", "0px");
      const cx = (Number(el.dataset.x) / 100) * cw;
      const cy = (Number(el.dataset.y) / 100) * ch;
      const bw = Math.max(26, el.offsetWidth || el.textContent.length * 6.5 + 10);
      const bh = Math.max(15, el.offsetHeight || 16);
      placed.push([cx - bw / 2 - padX, cy - bh / 2 - padY, cx + bw / 2 + padX, cy + bh / 2 + padY]);
      if (el.classList.contains("ef-ckt")) shownCktCount += 1;
    }

    // 2) Panel badges (spread cleanly with local nudges)
    const nudges = [[0, 0], [0, -16], [0, 16], [28, 0], [-28, 0]];
    for (const el of panelEls) {
      if (el.classList.contains("is-hit")) continue;
      const cx = (Number(el.dataset.x) / 100) * cw;
      const cy = (Number(el.dataset.y) / 100) * ch;
      const bw = Math.max(34, el.textContent.length * 6.2 + 12);
      const bh = 17;
      let ok = false;
      for (const [nx, ny] of nudges) {
        const x0 = cx + nx - bw / 2 - padX;
        const y0 = cy + ny - bh / 2 - padY;
        const x1 = cx + nx + bw / 2 + padX;
        const y1 = cy + ny + bh / 2 + padY;
        if (!overlaps(x0, y0, x1, y1)) {
          placed.push([x0, y0, x1, y1]);
          el.style.setProperty("--nx", `${nx}px`);
          el.style.setProperty("--ny", `${ny}px`);
          el.classList.remove("is-crowded");
          ok = true;
          break;
        }
      }
      if (!ok) el.classList.add("is-crowded");
    }

    // 3) Circuit badges sorted by fixture count desc (major circuits first at low zoom, all appear on zoom-in)
    const restCkts = cktEls.filter((el) => !el.classList.contains("is-found"));
    restCkts.sort((a, b) => Number(b.dataset.n || 0) - Number(a.dataset.n || 0));

    for (const el of restCkts) {
      const cx = (Number(el.dataset.x) / 100) * cw;
      const cy = (Number(el.dataset.y) / 100) * ch;
      const bw = Math.max(24, el.textContent.length * 5.8 + 9);
      const bh = 15;
      let ok = false;
      for (const [nx, ny] of nudges) {
        const x0 = cx + nx - bw / 2 - padX;
        const y0 = cy + ny - bh / 2 - padY;
        const x1 = cx + nx + bw / 2 + padX;
        const y1 = cy + ny + bh / 2 + padY;
        if (!overlaps(x0, y0, x1, y1)) {
          placed.push([x0, y0, x1, y1]);
          el.style.setProperty("--nx", `${nx}px`);
          el.style.setProperty("--ny", `${ny}px`);
          el.classList.remove("is-crowded");
          shownCktCount += 1;
          ok = true;
          break;
        }
      }
      if (!ok) el.classList.add("is-crowded");
    }

    paintVisHint();
  }

  function paintFloorBar() {
    if (!indexData) return;
    floorBar.replaceChildren(...indexData.floors.map((f) => {
      const cnt = curMode === "light" ? f.lightCircuits : f.powerCircuits;
      return h("button", {
        type: "button",
        class: `ef-floor-tab${cnt === 0 ? " is-empty" : ""}`,
        "aria-pressed": String(f.code === curFloor),
        onClick: () => loadFloor(f.code, curMode),
      }, f.name);
    }));
  }

  function paintLegend() {
    const howto = matchMedia("(pointer: coarse)").matches
      ? "두 손가락 확대·축소 · 기구/회로 탭하여 차단기 확인"
      : "마우스 휠 확대·축소 · 드래그 이동 · 기구/회로 클릭";
    if (curMode === "light") {
      legend.replaceChildren(
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-normal", "aria-hidden": "true" }), "일반전등"),
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-emerg", "aria-hidden": "true" }), "비상전등"),
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-panel", "aria-hidden": "true" }), "분전반"),
        h("span", { class: "map-howto" }, howto));
    } else {
      legend.replaceChildren(
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-power", "aria-hidden": "true" }), "전열·콘센트"),
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-panel", "aria-hidden": "true" }), "분전반"),
        h("span", { class: "map-howto" }, howto));
    }
  }

  function paintCanvas() {
    if (!curData) return;
    const md = curData[curMode];
    canvas.style.aspectRatio = `${md.w} / ${md.h}`;
    overlaySvg.setAttribute("viewBox", `0 0 ${md.w} ${md.h}`);
    floorImg.src = md.src;
    floorImg.alt = `${curData.name} ${curMode === "light" ? "전등" : "전열"} 평면도`;

    const modeCls = curMode === "light" ? "is-light" : "is-power";
    const panelNodes = curData.panels
      .filter((p) => p.x != null && p.y != null && p.floorCode === curData.code)
      .slice(0, 48)
      .map((p) => h("button", {
        type: "button",
        class: `ef-panel${p.kind === "비상" ? " is-emerg" : ""}${panelHighlight && p.id === selectedPanelId ? " is-hit" : ""}`,
        style: `left:${p.x}%;top:${p.y}%`,
        dataset: { panel: p.id, x: String(p.x), y: String(p.y) },
        "aria-label": `분전반 ${p.name} (${p.loc})`,
        onClick: (e) => {
          e.stopPropagation();
          selectPanel(p.id, { scrollMap: false });
        },
      }, p.name));

    const cktNodes = md.circuits.map((c) => {
      const kCls = c.kind === "비상전등" ? "is-emerg" : (c.kind === "전열" ? "is-power" : "is-normal");
      const hit = selectedCkt && selectedCkt.id === c.id;
      return h("button", {
        type: "button",
        class: `ef-ckt ${kCls} ${modeCls}${hit ? " is-found" : ""}`,
        style: `left:${c.x}%;top:${c.y}%`,
        dataset: { ckt: c.id, panel: c.panel || "", x: String(c.x), y: String(c.y), n: String(c.n || 0) },
        title: c.pName ? `${c.id} → ${c.pFloor} ${c.pName}${c.slot ? ` ${c.side} ${c.slot}번` : ""}` : c.id,
        "aria-label": `회로 ${c.id}${c.pName ? `, ${c.pFloor} ${c.pName}` : ""}`,
        onClick: (e) => {
          e.stopPropagation();
          selectCircuit(c, { scrollMap: false, autoZoom: false });
        },
      }, c.id);
    });

    markersLayer.replaceChildren(...panelNodes, ...cktNodes);
    markersLayer.classList.toggle("is-labels-off", !showLabels);
    paintOverlay();
    scheduleLayout();
  }

  function paintOverlay() {
    overlaySvg.replaceChildren();
    const hasFocus = Boolean(selectedCkt || (panelHighlight && selectedPanelId));
    markersLayer.classList.toggle("has-focus", hasFocus);
    for (const el of markersLayer.querySelectorAll(".ef-ckt.is-panel-match")) {
      el.classList.remove("is-panel-match");
    }
    if (!curData) return;
    const md = curData[curMode];
    const sx = (p) => (p / 100) * md.w;
    const sy = (p) => (p / 100) * md.h;

    if (selectedCkt) {
      const pts = (selectedCkt.pts && selectedCkt.pts.length)
        ? selectedCkt.pts
        : [[selectedCkt.x, selectedCkt.y]];

      // Soft decoder-style dashed sky-blue bounding zone around the circuit's fixtures
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [fx, fy] of pts) {
        const x = sx(fx), y = sy(fy);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      if (Number.isFinite(minX)) {
        const pad = 20;
        overlaySvg.append(svgEl("rect", {
          x: Math.max(2, minX - pad),
          y: Math.max(2, minY - pad),
          width: Math.max(pad * 2, maxX - minX + pad * 2),
          height: Math.max(pad * 2, maxY - minY + pad * 2),
          rx: 10,
          class: "ef-zone-box",
        }));
      }

      const panelObj = curData.panels.find((p) => p.id === selectedCkt.panel);
      if (panelObj && panelObj.x != null && panelObj.y != null && panelObj.floorCode === curData.code) {
        overlaySvg.append(svgEl("line", {
          x1: sx(panelObj.x), y1: sy(panelObj.y), x2: sx(selectedCkt.x), y2: sy(selectedCkt.y),
          class: "ef-trace",
        }));
      }
      for (const [fx, fy] of pts) {
        const cx = sx(fx), cy = sy(fy);
        overlaySvg.append(svgEl("circle", { cx, cy, r: 10, class: "ef-fx-ripple" }));
        overlaySvg.append(svgEl("circle", { cx, cy, r: 7.5, class: "ef-fx-hit" }));
      }
    } else if (panelHighlight && selectedPanelId) {
      const panelObj = curData.panels.find((p) => p.id === selectedPanelId);
      for (const el of markersLayer.querySelectorAll(`.ef-ckt[data-panel="${CSS.escape(selectedPanelId)}"]`)) {
        el.classList.add("is-panel-match");
      }
      for (const c of md.circuits) {
        if (c.panel !== selectedPanelId) continue;
        if (panelObj && panelObj.x != null && panelObj.y != null && panelObj.floorCode === curData.code) {
          overlaySvg.append(svgEl("line", {
            x1: sx(panelObj.x), y1: sy(panelObj.y), x2: sx(c.x), y2: sy(c.y),
            class: "ef-trace is-soft",
          }));
        }
        for (const [fx, fy] of c.pts ?? []) {
          overlaySvg.append(svgEl("circle", { cx: sx(fx), cy: sy(fy), r: 7, class: "ef-fx-hit is-soft" }));
        }
      }
    }
  }

  function paintInfoCard() {
    if (!selectedCkt) {
      infoCard.hidden = true;
      infoCard.replaceChildren();
      return;
    }
    const c = selectedCkt;
    const panelObj = curData?.panels.find((p) => p.id === c.panel);
    const hasBreaker = Boolean(c.pName);
    const breakerPos = c.slot ? `${c.side}측 ${c.slot}번` : "분기 차단기";
    const subParts = [
      c.load ? `부하: ${c.load}` : "",
      c.spec || "",
      c.model || "",
      c.from ? `상위: ${c.from}` : "",
    ].filter(Boolean);

    infoCard.hidden = false;
    infoCard.replaceChildren(
      h("p", { class: "brk-title" },
        `회로 ${c.id} 연결 차단기`,
        h("span", {}, ` · ${c.kind}`),
        h("span", { class: "brk-year" }, c.pKind ? `${c.pKind} 분전반` : curData.name)),
      h("ul", { class: "brk-list" },
        h("li", {},
          h("button", {
            class: "brk ef-brk-card", type: "button",
            "aria-label": hasBreaker ? `${c.pFloor} ${c.pName} ${breakerPos} 위치 보기` : `회로 ${c.id} 위치 보기`,
            onClick: () => {
              if (panelObj && panelObj.x != null) centrePct(panelObj.x, panelObj.y, { ensureZoom: 2.2 });
              else centrePct(c.x, c.y, { ensureZoom: 2.2 });
            },
          },
          h("span", { class: `brk-core${c.pKind === "비상" ? " is-emerg" : ""}` }, c.pFloor || curData.name),
          h("span", { class: "brk-main" },
            hasBreaker
              ? [h("b", {}, c.pName), ` · ${breakerPos}`, c.pLoc ? ` (${c.pLoc})` : ""]
              : [h("b", {}, `${curData.name} 도면 표기 회로`), " · 분전반 결선도 미매칭"]),
          h("span", { class: "brk-sub" },
            [subParts.join(" · "), c.sum ? `연결 기구: ${c.sum}` : (c.n ? `연결 기구 ${c.n}개` : "")].filter(Boolean).join(" / "))))));
  }

  function selectCircuit(c, { scrollMap = true, autoZoom = true } = {}) {
    selectedCkt = c;
    panelHighlight = true;
    if (c.panel) selectedPanelId = c.panel;
    result.textContent = c.pName
      ? `${curData.name} ${curMode === "light" ? "전등" : "전열"} · 회로 ${c.id} → ${c.pFloor} ${c.pName}${c.slot ? ` ${c.side} ${c.slot}번` : ""}`
      : `${curData.name} ${curMode === "light" ? "전등" : "전열"} · 회로 ${c.id}`;
    paintInfoCard();
    for (const el of markersLayer.querySelectorAll(".ef-ckt.is-found")) el.classList.remove("is-found");
    const cktEl = markersLayer.querySelector(`.ef-ckt[data-ckt="${CSS.escape(c.id)}"]`);
    if (cktEl) { void cktEl.offsetWidth; cktEl.classList.add("is-found"); }
    for (const el of markersLayer.querySelectorAll(".ef-panel.is-hit")) el.classList.remove("is-hit");
    if (selectedPanelId) {
      const pEl = markersLayer.querySelector(`.ef-panel[data-panel="${CSS.escape(selectedPanelId)}"]`);
      if (pEl) { void pEl.offsetWidth; pEl.classList.add("is-hit"); }
    }
    paintOverlay();
    scheduleLayout();
    paintTable(true);
    if (scrollMap) {
      scroller.scrollIntoView({ block: "nearest", behavior: "smooth" });
      centrePct(c.x, c.y, { ensureZoom: autoZoom ? 2.4 : 0 });
    }
  }

  function selectPanel(panelId, { scrollMap = true } = {}) {
    selectedCkt = null;
    selectedPanelId = panelId;
    panelHighlight = true;
    const p = curData?.panels.find((x) => x.id === panelId);
    if (p) {
      result.textContent = `분전반 ${p.name} · ${p.loc} (${p.kind}, 상위 ${p.from || "—"}) · 차단기 ${p.rows.length}개`;
    }
    paintInfoCard();
    for (const el of markersLayer.querySelectorAll(".ef-ckt.is-found")) el.classList.remove("is-found");
    for (const el of markersLayer.querySelectorAll(".ef-panel.is-hit")) el.classList.remove("is-hit");
    const pEl = markersLayer.querySelector(`.ef-panel[data-panel="${CSS.escape(panelId)}"]`);
    if (pEl) { void pEl.offsetWidth; pEl.classList.add("is-hit"); }
    paintOverlay();
    scheduleLayout();
    paintTable(false);
    if (scrollMap && p && p.x != null) centrePct(p.x, p.y, { ensureZoom: 2.0 });
  }

  function paintTable(scrollActiveTab = false) {
    if (!curData || !curData.panels.length) {
      panelTable.replaceChildren(
        h("header", { class: "pt-head" }, h("h3", {}, "분전반 차단기표")),
        h("p", { class: "pt-sub" }, "이 층에 매칭된 분전반 결선도 항목이 없어요."));
      return;
    }
    const p = curData.panels.find((x) => x.id === selectedPanelId) ?? curData.panels[0];
    selectedPanelId = p.id;
    const spareCnt = p.rows.filter((r) => SPARE_RE.test(r.ckt) || SPARE_RE.test(r.load)).length;
    const shown = p.rows.filter((r) => showSpare || !(SPARE_RE.test(r.ckt) || SPARE_RE.test(r.load)));

    const lightByCkt = new Map(curData.light.circuits.map((c) => [norm(c.id), c]));
    const powerByCkt = new Map(curData.power.circuits.map((c) => [norm(c.id), c]));

    const bank = (side) => h("div", { class: "pt-bank" },
      h("p", { class: "pt-side" }, `${side}측`),
      h("ol", { class: "pt-rows" }, shown.filter((r) => r.side === side).map((r) => {
        const key = norm(r.ckt);
        const onCur = (curMode === "light" ? lightByCkt : powerByCkt).get(key);
        const onOther = (curMode === "light" ? powerByCkt : lightByCkt).get(key);
        const target = onCur || onOther;
        const targetMode = onCur ? curMode : (onOther ? (curMode === "light" ? "power" : "light") : null);
        const hit = selectedCkt && selectedCkt.panel === p.id && norm(selectedCkt.id) === key;
        const isSpare = SPARE_RE.test(r.ckt) || SPARE_RE.test(r.load);

        const who = target
          ? h("button", {
            class: "pt-who ef-pt-who", type: "button",
            "aria-label": `회로 ${r.ckt} 도면에서 찾기`,
            onClick: () => {
              if (targetMode !== curMode) switchMode(targetMode, target.id);
              else selectCircuit(target, { scrollMap: true, autoZoom: true });
            },
          }, r.ckt)
          : h("span", { class: `pt-note${isSpare ? " is-idle" : ""}` }, r.ckt || "—");

        const shortSpec = (r.spec || "").replace(/^(ELCB|MCCB|ELB)\s+/i, "").replace(/2P2E\s+/i, "");
        return h("li", { class: `pt-row${hit ? " is-hit" : ""}` },
          h("span", { class: "pt-no" }, String(r.slot)),
          who,
          h("span", { class: "pt-label", title: `${r.load || ""} ${r.spec || ""} ${r.model || ""}`.trim() },
            r.load || "—",
            shortSpec ? h("i", {}, shortSpec) : null));
      })));

    const tabs = h("div", { class: "pt-tabs ef-pt-tabs", role: "group", "aria-label": "분전반 선택" },
      curData.panels.map((x) => h("button", {
        type: "button",
        class: `pt-tab${x.kind === "비상" ? " is-emerg" : ""}`,
        "aria-pressed": String(x.id === p.id),
        onClick: () => selectPanel(x.id, { scrollMap: true }),
      }, x.name)));

    panelTable.replaceChildren(
      h("header", { class: "pt-head" },
        h("h3", {}, "분전반 차단기표", h("span", {}, `${curData.name} · ${curData.panels.length}개`)),
        tabs),
      h("p", { class: "pt-sub" },
        `${p.name} · ${p.loc} (${p.kind}${p.from ? ` · 상위 ${p.from}` : ""})`,
        spareCnt ? h("button", {
          class: "text-btn pt-idle", type: "button", "aria-pressed": String(showSpare),
          onClick: () => { showSpare = !showSpare; paintTable(false); },
        }, showSpare ? "예비(SP) 숨기기" : `예비(SP) ${spareCnt}개 보기`) : null),
      h("div", { class: "pt-banks" }, bank("좌"), bank("우")));

    if (scrollActiveTab) {
      tabs.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
    }
  }

  function updateModeButtons() {
    modeLightBtn.setAttribute("aria-pressed", String(curMode === "light"));
    modePowerBtn.setAttribute("aria-pressed", String(curMode === "power"));
    if (curData) {
      modeLightBtn.textContent = `전등 (${curData.light.circuits.length})`;
      modePowerBtn.textContent = `전열 (${curData.power.circuits.length})`;
    }
  }

  function switchMode(nextMode, focusCktId = null) {
    curMode = nextMode;
    selectedCkt = null;
    panelHighlight = false;
    updateModeButtons();
    paintFloorBar();
    paintLegend();
    paintCanvas();
    paintInfoCard();
    updateBoxHeight();
    setScale(focusCktId ? Math.max(scale, 2.4) : 1);
    if (focusCktId && curData) {
      const hit = curData[curMode].circuits.find((c) => norm(c.id) === norm(focusCktId));
      if (hit) { selectCircuit(hit, { scrollMap: true, autoZoom: true }); return; }
    }
    scroller.scrollTo({ left: 0, top: 0 });
    paintTable(false);
    if (curData) {
      const md = curData[curMode];
      result.textContent = `${curData.name} ${curMode === "light" ? "전등" : "전열"} 도면 · 기구 ${md.fixtures.toLocaleString("ko-KR")}개 · 회로 ${md.circuits.length}개`;
    }
  }

  async function loadFloor(code, mode = curMode, focusCktId = null) {
    const seq = ++loadingSeq;
    curFloor = code;
    curMode = mode;
    selectedCkt = null;
    panelHighlight = false;
    paintFloorBar();
    result.textContent = "도면을 불러오는 중…";
    try {
      let data = floorCache.get(code);
      if (!data) {
        const res = await fetch(FLOOR_URL(code), { cache: "force-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
        floorCache.set(code, data);
      }
      if (seq !== loadingSeq) return;
      curData = data;
      selectedPanelId = data.panels[0]?.id ?? "";
      updateModeButtons();
      paintLegend();
      paintCanvas();
      paintInfoCard();
      updateBoxHeight();
      setScale(1);
      scroller.scrollTo({ left: 0, top: 0 });
      if (focusCktId) {
        const hit = curData[curMode].circuits.find((c) => norm(c.id) === norm(focusCktId));
        if (hit) { selectCircuit(hit, { scrollMap: true, autoZoom: true }); return; }
      }
      paintTable(false);
      const md = curData[curMode];
      result.textContent = `${curData.name} ${curMode === "light" ? "전등" : "전열"} 도면 · 기구 ${md.fixtures.toLocaleString("ko-KR")}개 · 회로 ${md.circuits.length}개`;
    } catch (err) {
      if (seq !== loadingSeq) return;
      result.textContent = `도면을 불러오지 못했어요 (${err.message})`;
    }
  }

  // Cross-floor search
  function runSearch(go = false) {
    const q = input.value.trim();
    if (!q || !indexData) {
      chips.hidden = true;
      chips.replaceChildren();
      return;
    }
    const uq = norm(q);
    const lq = q.toLowerCase();
    const hits = [];
    for (const row of indexData.search) {
      const [fl, md, ckt, pname, pfloor, side, slot, load] = row;
      const cNorm = norm(ckt);
      const pNorm = norm(pname);
      const lLow = (load || "").toLowerCase();
      let score = 0;
      if (cNorm === uq) score = 100;
      else if (cNorm.startsWith(uq)) score = 70;
      else if (pNorm === uq) score = 65;
      else if (pNorm.startsWith(uq)) score = 50;
      else if (cNorm.includes(uq) || pNorm.includes(uq)) score = 35;
      else if (lLow.includes(lq)) score = 25;
      if (!score) continue;
      if (fl === curFloor) score += 15;
      if (md === curMode) score += 5;
      hits.push({ score, fl, md, ckt, pname, pfloor, side, slot, load });
    }
    hits.sort((a, b) => b.score - a.score || a.ckt.localeCompare(b.ckt));
    const top = hits.slice(0, 12);
    if (!top.length) {
      chips.hidden = true;
      chips.replaceChildren();
      result.textContent = `“${q}”와 맞는 회로·판넬이 없어요`;
      return;
    }
    result.textContent = `“${q}” 검색 결과 ${hits.length}건${hits.length > 12 ? " (상위 12건 표시)" : ""}`;
    chips.hidden = false;
    chips.replaceChildren(...top.map((t) => {
      const flName = indexData.floors.find((f) => f.code === t.fl)?.name ?? t.fl;
      const mLabel = t.md === "light" ? "전등" : "전열";
      const label = `${t.ckt}${t.pname ? ` · ${t.pname}` : ""} (${flName} ${mLabel})`;
      return h("button", { class: "chip", type: "button", onClick: () => jumpTo(t) }, label);
    }));
    if (go) jumpTo(top[0]);
  }

  function jumpTo(t) {
    if (t.fl === curFloor && t.md === curMode && curData) {
      const hit = curData[curMode].circuits.find((c) => norm(c.id) === norm(t.ckt));
      if (hit) { selectCircuit(hit, { scrollMap: true, autoZoom: true }); return; }
    }
    loadFloor(t.fl, t.md, t.ckt);
  }

  input.addEventListener("input", () => runSearch(false));
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    runSearch(true);
    input.blur();
  });

  let fittedFor = -1;
  const fit = () => {
    if (section.hidden || !curData) return;
    const bw = baseWidth();
    if (bw === fittedFor) return;
    fittedFor = bw;
    updateBoxHeight();
    setScale(scale);
  };
  section.fit = fit;
  window.addEventListener("resize", fit);

  (async () => {
    try {
      const res = await fetch(INDEX_URL, { cache: "force-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      indexData = await res.json();
      paintFloorBar();
      await loadFloor(curFloor, curMode);
    } catch (err) {
      result.textContent = `도면 목록을 불러오지 못했어요 (${err.message})`;
    }
  })();
}
