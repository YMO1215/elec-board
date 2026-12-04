// 전등·전열 도면 tab: per-floor lighting (전등) and power (전열) floor plans extracted from the
// 05. 전기 CAD drawings. Tapping any fixture, circuit tag, or panel highlights the connected
// fixtures and feeding panel on the drawing, shows the exact floor/panel/breaker card, and
// syncs with the 좌|우 분전반 차단기표 underneath (mirroring the 경매장 tab UX).
import { h } from "./dom.js";

const INDEX_URL = "assets/floors/index.json";
const FLOOR_URL = (code) => `assets/floors/${code}.json`;
const SPARE_RE = /^(SP|SPARE|예비)$/i;
const MAP_WIDTH_PC = 1560;
const MAP_WIDTH_MOB = 980;
const mapTargetWidth = (boxW) => Math.max(boxW || 0, matchMedia("(max-width: 680px)").matches ? MAP_WIDTH_MOB : MAP_WIDTH_PC);

const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

const norm = (s) => String(s ?? "").trim().toUpperCase().replace(/[\s\-_]/g, "");

let built = false;
let indexData = null;
const floorCache = new Map();

/** Builds the 전등·전열 도면 tab once; later calls only refresh canvas width. */
export function renderElecMap(section) {
  if (built) return;
  built = true;

  let curFloor = "1F";
  let curMode = "light"; // "light" | "power"
  let curData = null;
  let selectedCkt = null; // circuit object from curData[curMode].circuits
  let selectedPanelId = "";
  let panelHighlight = false; // highlight panel's circuits on map only after user clicks a panel/circuit
  let showSpare = false;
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

  // Floor plan canvas + horizontal pan scroller
  const floorImg = h("img", { class: "map-floor", alt: "층별 전기 평면도", draggable: "false", decoding: "async" });
  const overlaySvg = svgEl("svg", { class: "ef-svg", viewBox: "0 0 2048 541", "aria-hidden": "true" });
  const markersLayer = h("div", { class: "ef-markers" });
  const canvas = h("div", { class: "map-canvas ef-canvas", style: `width: ${mapTargetWidth(0)}px` },
    floorImg, overlaySvg, markersLayer);
  const scroller = h("div", { class: "map-scroll", tabindex: "-1" }, canvas);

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
    scroller,
    legend,
    panelTable);

  // Mouse click-and-drag horizontal panning (identical to 경매장)
  let drag = null;
  let draggedAt = 0;
  scroller.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    if (e.target.closest("button")) return;
    drag = { id: e.pointerId, x0: e.clientX, sl0: scroller.scrollLeft, moved: false };
  });
  scroller.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) > 4) {
      drag.moved = true;
      scroller.setPointerCapture(e.pointerId);
      scroller.classList.add("is-panning");
    }
    if (drag.moved) scroller.scrollLeft = drag.sl0 - dx;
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

  // Clicking directly on a fixture dot on the floor plan finds the nearest circuit!
  canvas.addEventListener("click", (e) => {
    if (Date.now() - draggedAt < 250) return;
    if (e.target.closest("button")) return;
    if (!curData) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = ((e.clientX - rect.left) / rect.width) * 100;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100;
    const hit = findNearestCircuit(curData[curMode]?.circuits ?? [], xPct, yPct);
    if (hit) selectCircuit(hit, { scrollMap: false, scrollCard: false });
  });

  function findNearestCircuit(circuits, xPct, yPct) {
    // Aspect-corrected search radius (~3.2% X or ~5% Y)
    let best = null;
    let bestD = 12; // squared % distance threshold
    for (const c of circuits) {
      const dl = (c.x - xPct) ** 2 + ((c.y - yPct) * 0.65) ** 2;
      if (dl < bestD) { bestD = dl; best = c; }
      for (const [fx, fy] of c.pts ?? []) {
        const df = (fx - xPct) ** 2 + ((fy - yPct) * 0.65) ** 2;
        if (df < bestD) { bestD = df; best = c; }
      }
    }
    return best;
  }

  function centrePct(xPct, behavior = "smooth") {
    const w = canvas.offsetWidth || mapTargetWidth(scroller.clientWidth);
    const left = (xPct / 100) * w - scroller.clientWidth / 2;
    scroller.scrollTo({ left: Math.max(0, left), behavior });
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
    if (curMode === "light") {
      legend.replaceChildren(
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-normal", "aria-hidden": "true" }), "일반전등"),
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-emerg", "aria-hidden": "true" }), "비상전등"),
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-panel", "aria-hidden": "true" }), "분전반"),
        h("span", { class: "map-howto" }, "기구·회로 클릭 → 판넬·차단기 확인 · 좌우로 밀기"));
    } else {
      legend.replaceChildren(
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-power", "aria-hidden": "true" }), "전열·콘센트"),
        h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-panel", "aria-hidden": "true" }), "분전반"),
        h("span", { class: "map-howto" }, "기구·회로 클릭 → 판넬·차단기 확인 · 좌우로 밀기"));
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
        dataset: { panel: p.id },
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
        dataset: { ckt: c.id },
        title: c.pName ? `${c.id} → ${c.pFloor} ${c.pName}${c.slot ? ` ${c.side} ${c.slot}번` : ""}` : c.id,
        "aria-label": `회로 ${c.id}${c.pName ? `, ${c.pFloor} ${c.pName}` : ""}`,
        onClick: (e) => {
          e.stopPropagation();
          selectCircuit(c, { scrollMap: false, scrollCard: false });
        },
      }, c.id);
    });

    markersLayer.replaceChildren(...panelNodes, ...cktNodes);
    paintOverlay();
  }

  function paintOverlay() {
    overlaySvg.replaceChildren();
    if (!curData) return;
    const md = curData[curMode];
    const sx = (p) => (p / 100) * md.w;
    const sy = (p) => (p / 100) * md.h;

    if (selectedCkt) {
      const panelObj = curData.panels.find((p) => p.id === selectedCkt.panel);
      if (panelObj && panelObj.x != null && panelObj.y != null && panelObj.floorCode === curData.code) {
        overlaySvg.append(svgEl("line", {
          x1: sx(panelObj.x), y1: sy(panelObj.y), x2: sx(selectedCkt.x), y2: sy(selectedCkt.y),
          class: "ef-trace",
        }));
      }
      for (const [fx, fy] of selectedCkt.pts ?? []) {
        overlaySvg.append(svgEl("circle", { cx: sx(fx), cy: sy(fy), r: 8, class: "ef-fx-hit" }));
      }
      overlaySvg.append(svgEl("circle", { cx: sx(selectedCkt.x), cy: sy(selectedCkt.y), r: 12, class: "ef-ckt-ring" }));
    } else if (panelHighlight && selectedPanelId) {
      const panelObj = curData.panels.find((p) => p.id === selectedPanelId);
      for (const c of md.circuits) {
        if (c.panel !== selectedPanelId) continue;
        if (panelObj && panelObj.x != null && panelObj.y != null && panelObj.floorCode === curData.code) {
          overlaySvg.append(svgEl("line", {
            x1: sx(panelObj.x), y1: sy(panelObj.y), x2: sx(c.x), y2: sy(c.y),
            class: "ef-trace is-soft",
          }));
        }
        for (const [fx, fy] of c.pts ?? []) {
          overlaySvg.append(svgEl("circle", { cx: sx(fx), cy: sy(fy), r: 6.5, class: "ef-fx-hit is-soft" }));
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
              if (panelObj && panelObj.x != null) centrePct(panelObj.x);
              else centrePct(c.x);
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

  function selectCircuit(c, { scrollMap = true, scrollCard = false } = {}) {
    selectedCkt = c;
    panelHighlight = true;
    if (c.panel) selectedPanelId = c.panel;
    result.textContent = c.pName
      ? `${curData.name} ${curMode === "light" ? "전등" : "전열"} · 회로 ${c.id} → ${c.pFloor} ${c.pName}${c.slot ? ` ${c.side} ${c.slot}번` : ""}`
      : `${curData.name} ${curMode === "light" ? "전등" : "전열"} · 회로 ${c.id}`;
    paintInfoCard();
    // Update marker highlight classes without rebuilding the entire layer
    for (const el of markersLayer.querySelectorAll(".ef-ckt.is-found")) el.classList.remove("is-found");
    const cktEl = markersLayer.querySelector(`.ef-ckt[data-ckt="${CSS.escape(c.id)}"]`);
    if (cktEl) { void cktEl.offsetWidth; cktEl.classList.add("is-found"); }
    for (const el of markersLayer.querySelectorAll(".ef-panel.is-hit")) el.classList.remove("is-hit");
    if (selectedPanelId) {
      const pEl = markersLayer.querySelector(`.ef-panel[data-panel="${CSS.escape(selectedPanelId)}"]`);
      if (pEl) { void pEl.offsetWidth; pEl.classList.add("is-hit"); }
    }
    paintOverlay();
    paintTable(true);
    if (scrollMap) {
      scroller.scrollIntoView({ block: "nearest", behavior: "smooth" });
      centrePct(c.x);
    }
    if (scrollCard) {
      infoCard.scrollIntoView({ block: "nearest", behavior: "smooth" });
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
    paintTable(false);
    if (scrollMap && p && p.x != null) centrePct(p.x);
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

    // Quick lookup of circuits on this floor (both light and power) so tapping a row jumps right to the drawing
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
              if (targetMode !== curMode) {
                switchMode(targetMode, target.id);
              } else {
                selectCircuit(target, { scrollMap: true });
              }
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
    if (focusCktId && curData) {
      const hit = curData[curMode].circuits.find((c) => norm(c.id) === norm(focusCktId));
      if (hit) { selectCircuit(hit, { scrollMap: true }); return; }
    }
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
      fit();
      if (focusCktId) {
        const hit = curData[curMode].circuits.find((c) => norm(c.id) === norm(focusCktId));
        if (hit) { selectCircuit(hit, { scrollMap: true }); return; }
      }
      // Start scrolled cleanly onto the main building area (skip empty left margin on phones)
      const firstCkt = curData[curMode].circuits[0];
      if (firstCkt && scroller.clientWidth < canvas.offsetWidth) {
        scroller.scrollLeft = Math.max(0, Math.round(canvas.offsetWidth * 0.14));
      }
      paintTable(false);
      const md = curData[curMode];
      result.textContent = `${curData.name} ${curMode === "light" ? "전등" : "전열"} 도면 · 기구 ${md.fixtures.toLocaleString("ko-KR")}개 · 회로 ${md.circuits.length}개`;
    } catch (err) {
      if (seq !== loadingSeq) return;
      result.textContent = `도면을 불러오지 못했어요 (${err.message})`;
    }
  }

  // Global cross-floor search (circuit ID, panel name, load description)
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
      // [floorCode, mode, cktId, panelName, panelFloor, side, slot, load]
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
      return h("button", {
        class: "chip", type: "button",
        onClick: () => jumpTo(t),
      }, label);
    }));
    if (go) jumpTo(top[0]);
  }

  function jumpTo(t) {
    if (t.fl === curFloor && t.md === curMode && curData) {
      const hit = curData[curMode].circuits.find((c) => norm(c.id) === norm(t.ckt));
      if (hit) { selectCircuit(hit, { scrollMap: true }); return; }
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
    if (section.hidden) return;
    const w = mapTargetWidth(scroller.clientWidth);
    if (w === fittedFor) return;
    fittedFor = w;
    canvas.style.width = `${w}px`;
  };
  section.fit = fit;
  window.addEventListener("resize", fit);

  // Boot: load global index then default 1F lighting floor plan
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
