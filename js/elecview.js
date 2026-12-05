// 전등·전열 도면 tab: lossless AutoCAD vector floorplan viewer (Canvas2D Retina CAD engine)
// with per-floor architectural structure vectors, real CAD block symbols, 3-stage traced
// per-circuit wiring, separate unlinked fixture display, CAD layer toggles, and synced 좌|우 차단기표.
import { h } from "./dom.js";
import { icon } from "./icons.js";
import { CadFloorCanvas } from "./cadcanvas.js";
import { applyAllEdits, applyEdit, findCircuit, posKey, scopeKey } from "./circuitedits.js";

// Bump whenever assets/floors/*.json is regenerated (cad2 = faithful extraction; cad3 = every object
// categorised by type so each layer toggle is independent; cad7 = adjacent-label circuits + core riser zones).
const DATA_VER = "cad13";
const DATA_SCHEMA = 3;
const INDEX_URL = `assets/floors/index.json?v=${DATA_VER}`;
const FLOOR_URL = (code) => `assets/floors/${code}.json?v=${DATA_VER}`;
const SPARE_RE = /^(SP|SPARE|예비)$/i;
const ZOOM_STEP = 1.45;

const norm = (s) => String(s ?? "").trim().toUpperCase().replace(/[\s\-_]/g, "");
// A circuit is found by its breaker id (LD3) or by any switch-group alias (LD3a, LD3b).
const matchesCkt = (c, id) => norm(c.id) === norm(id) || (c.alias || []).some((a) => norm(a) === norm(id));

const VIEW_KEY = "elecview.last";

function loadView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) || "{}");
    return {
      floor: typeof v.floor === "string" ? v.floor : "",
      mode: v.mode === "power" ? "power" : v.mode === "light" ? "light" : "",
    };
  } catch {
    return { floor: "", mode: "" };
  }
}

function saveView(floor, mode) {
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ floor, mode })); } catch { /* private mode / quota */ }
}

// 수동 회로 지정: { "2F|light": { "x,y": "LD3" | "" } }. Server first (shared by everyone who signs in),
// this browser's copy as the fallback (private mode, offline, not signed in).
const EDITS_KEY = "elecview.edits";
let editsDoc = {};

function readLocalEdits() {
  try { return JSON.parse(localStorage.getItem(EDITS_KEY) || "{}") || {}; } catch { return {}; }
}

async function loadEdits() {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch("api/circuit-edits", { cache: "no-store", credentials: "same-origin", signal: ctl.signal });
    clearTimeout(timer);
    if (res.ok) {
      editsDoc = (await res.json()).edits || {};
      try { localStorage.setItem(EDITS_KEY, JSON.stringify(editsDoc)); } catch { /* ignore */ }
      return;
    }
  } catch { /* fall through to the local copy */ }
  editsDoc = readLocalEdits();
}

/** Stores one edit (ckt: id | "" = unlinked | null = remove). -> "server" | "local" */
async function saveEdit(scope, pos, ckt) {
  const bucket = { ...(editsDoc[scope] || {}) };
  if (ckt === null) delete bucket[pos]; else bucket[pos] = ckt;
  editsDoc = { ...editsDoc, [scope]: bucket };
  if (!Object.keys(bucket).length) delete editsDoc[scope];
  try { localStorage.setItem(EDITS_KEY, JSON.stringify(editsDoc)); } catch { /* ignore */ }
  try {
    const res = await fetch("api/circuit-edits", {
      method: "PUT", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, pos, ckt }),
    });
    return res.ok ? "server" : "local";
  } catch {
    return "local";
  }
}

let built = false;
let indexData = null;
const floorCache = new Map();
const archCache = new Map();

/** Builds the 전등·전열 도면 tab once; later calls refresh the viewport size. */
export function renderElecMap(section) {
  if (built) return;
  built = true;

  // Remember the last viewed floor / mode so a refresh returns to it.
  const saved = loadView();
  let curFloor = saved.floor || "1F";
  let curMode = saved.mode || "light"; // "light" | "power"
  let curData = null;
  let selectedCkt = null;
  let selectedPanelId = "";
  let panelFocus = false;
  let selectedUnlinked = null;
  let selectedFx = null;     // the linked fixture that was clicked (for 수동 지정)
  let selectedRise = null;   // a 입상/입하 marker
  let selectedZone = null;   // a 코어·계단실·EV·EPS·PS 입상/입하 zone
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
    placeholder: "회로번호 · 판넬명 · 코어/계단실/EPS/TPS 검색 (예: LA1, LEA1, LN-1-A, 계단실, EPS, TPS)",
    "aria-label": "회로, 분전반 또는 코어 구역 검색", maxlength: "30",
  });
  const result = h("p", { class: "map-result", role: "status", "aria-live": "polite" },
    "도면의 등기구·전열 기구, 코어·입상 구역 또는 분전반을 누르면 연결된 회로·차단기를 보여줘요");
  const chips = h("div", { class: "map-chips ef-chips", hidden: true });
  const infoCard = h("div", { class: "map-breakers ef-info", hidden: true });

  // CAD Zoom & Layer Controls Toolbar
  const zoomOutBtn = h("button", { class: "icon-btn ef-zbtn", type: "button", "aria-label": "축소", title: "축소", onClick: () => cad.setZoomFactor(cad.getZoomFactor() / ZOOM_STEP) }, icon("zoom-out", 16));
  const zoomPct = h("span", { class: "ef-zpct", "aria-live": "off" }, "100%");
  const zoomInBtn = h("button", { class: "icon-btn ef-zbtn", type: "button", "aria-label": "확대", title: "확대", onClick: () => cad.setZoomFactor(cad.getZoomFactor() * ZOOM_STEP) }, icon("zoom-in", 16));
  const zoomResetBtn = h("button", { class: "ef-pill-btn", type: "button", onClick: () => cad.fitToScreen(true) }, "전체맞춤");

  const makeLayerBtn = (key, label) => {
    const btn = h("button", {
      class: "ef-pill-btn ef-layer-btn",
      type: "button",
      "aria-pressed": "true",
      onClick: () => {
        const next = btn.getAttribute("aria-pressed") !== "true";
        btn.setAttribute("aria-pressed", String(next));
        cad.setLayer(key, next);
      },
    }, label);
    return btn;
  };
  // One toggle per OBJECT TYPE (not per DWG layer): switching one off never hides another.
  const LAYER_BTNS = [
    ["arch", "건축"], ["zones", "코어·입상"], ["wires", "배선"], ["tk", "가닥수"], ["fixtures", "기구"], ["sw", "스위치·박스"],
    ["pn", "분전반"], ["tr", "트레이"], ["mk", "기타기호"], ["labels", "회로명"], ["text", "문자"],
    ["legend", "호출표"],
  ];
  const layerBtns = LAYER_BTNS.map(([key, label]) => makeLayerBtn(key, label));
  const layerUnlinkedBtn = makeLayerBtn("unlinked", "미연결");

  const visHint = h("span", { class: "ef-vishint" }, "");
  const controlsBar = h("div", { class: "ef-controls" },
    h("div", { class: "ef-zoom-grp" }, zoomOutBtn, zoomPct, zoomInBtn, zoomResetBtn),
    h("div", { class: "ef-ctrl-right" },
      visHint,
      h("div", { class: "ef-layer-grp", role: "group", "aria-label": "도면 레이어" },
        ...layerBtns, layerUnlinkedBtn)));

  // Retina Canvas2D CAD Stage + floating hover tooltip
  const tooltip = h("div", { class: "ef-tooltip", hidden: true });
  const stage = h("div", { class: "ef-stage", tabindex: "-1" }, tooltip);

  const legend = h("p", { class: "map-legend ef-legend" });
  const panelTable = h("section", { class: "panel-table", "aria-label": "분전반 차단기표" });

  section.replaceChildren(
    h("header", { class: "map-head ef-head" },
      h("span", { class: "avatar p2", "aria-hidden": "true" }, "전"),
      h("div", { class: "map-title head-title" },
        h("h2", { id: "elec-title" }, "전등·전열 도면"),
        h("p", {}, "DWG 원본 벡터 · 등기구·전열·배선 · 분전반 연동")),
      modeBar),
    floorBar,
    h("div", { class: "map-find" }, input, result, chips, infoCard),
    controlsBar,
    stage,
    legend,
    panelTable);

  const cad = new CadFloorCanvas(stage, tooltip, {
    onSelectCircuit: (c, fx) => selectCircuit(c, { scrollMap: false, autoZoom: false, fx }),
    onSelectZone: (z) => selectZone(z, { scrollMap: false, autoZoom: false }),
    onSelectRise: (m) => selectRise(m),
    onSelectPanel: (pid) => selectPanel(pid, { scrollMap: false }),
    onSelectUnlinked: (u) => selectUnlinked(u),
    onClearSelection: () => clearSelection(),
    onViewChange: ({ zoomPct: pctVal, zoomFactor, atMaxZoom, shownLabels, totalLabels, cadNames }) => {
      zoomPct.textContent = `${pctVal}%`;
      zoomOutBtn.disabled = zoomFactor <= 1.01;
      zoomInBtn.disabled = Boolean(atMaxZoom);
      zoomResetBtn.disabled = zoomFactor <= 1.01;
      if (!cad.layers.labels) {
        visHint.textContent = "회로명 숨김";
      } else if (cadNames) {
        visHint.textContent = "원본 회로명 표시 중";
      } else if (!totalLabels) {
        visHint.textContent = "";
      } else if (shownLabels < totalLabels) {
        visHint.textContent = `회로 ${shownLabels}/${totalLabels}`;
      } else {
        visHint.textContent = `전체 ${totalLabels}회로`;
      }
    },
  });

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
      ? "두 손가락 확대·축소 · 기구·회로명·코어 구역 탭 (같은 회로 기구만 반짝임)"
      : "휠 확대 · 드래그 이동 · 기구·회로명·코어 구역 클릭 (같은 회로 기구만 반짝임)";
    const items = curMode === "light"
      ? [
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-normal", "aria-hidden": "true" }), "일반전등"),
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-emerg", "aria-hidden": "true" }), "비상전등"),
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-zone", "aria-hidden": "true" }), "코어·입상"),
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-panel", "aria-hidden": "true" }), "분전반"),
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-unlinked", "aria-hidden": "true" }), "미연결"),
        ]
      : [
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-power", "aria-hidden": "true" }), "전열·콘센트"),
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-zone", "aria-hidden": "true" }), "코어·입상"),
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-panel", "aria-hidden": "true" }), "분전반"),
          h("span", { class: "map-legend-item" }, h("i", { class: "ef-dot is-unlinked", "aria-hidden": "true" }), "미연결"),
        ];
    legend.replaceChildren(...items, h("span", { class: "map-howto" }, howto));
  }

  const hasEdit = (item) => editsDoc[scopeKey(curData.code, curMode)]?.[posKey(item[0], item[1])] !== undefined;

  /** "이 기구는 이 회로" editor shown under a selected fixture. */
  function assignEditor(item, { canUnlink }) {
    const listId = "ef-ckt-list";
    const datalist = h("datalist", { id: listId },
      curData[curMode].circuits.map((c) => h("option", { value: c.id })));
    const input = h("input", {
      class: "ef-assign-input", type: "text", list: listId, maxlength: "20", autocomplete: "off",
      placeholder: "회로번호 (예: LD3)", "aria-label": "연결할 회로번호",
    });
    const submit = () => { const v = input.value.trim(); if (v) assignFixture(item, v); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); submit(); } });
    return h("div", { class: "ef-assign" },
      h("span", { class: "ef-assign-label" }, "이 기구를"),
      datalist, input,
      h("button", { class: "ef-pill-btn", type: "button", onClick: submit }, "이 회로로 연결"),
      canUnlink ? h("button", { class: "ef-pill-btn", type: "button", onClick: () => assignFixture(item, "") }, "미연결로") : null,
      hasEdit(item) ? h("button", { class: "ef-pill-btn", type: "button", onClick: () => revertFixture(item) }, "수동 지정 해제") : null);
  }

  async function assignFixture(item, ckt) {
    const pos = posKey(item[0], item[1]);
    const md = curData[curMode];
    if (!applyEdit(md, pos, ckt)) {
      result.textContent = ckt ? `회로 “${ckt}”를 이 층에서 찾지 못했어요` : "이 기구를 옮기지 못했어요";
      return;
    }
    const where = await saveEdit(scopeKey(curData.code, curMode), pos, ckt);
    cad.setFloorMode(curData, curMode, { refit: false });
    updateModeButtons();
    const target = ckt ? findCircuit(md, ckt) : null;
    if (target) selectCircuit(target, { scrollMap: false, autoZoom: false });
    else clearSelection();
    result.textContent = `${ckt ? `회로 ${target.id}로 연결` : "미연결로 변경"}했어요 · ${where === "server" ? "저장됨 (모두에게 적용)" : "이 브라우저에만 저장됨 (서버 저장 실패)"}`;
  }

  async function revertFixture(item) {
    await saveEdit(scopeKey(curData.code, curMode), posKey(item[0], item[1]), null);
    floorCache.delete(curFloor);     // reload the generated data, then re-apply the remaining edits
    await loadFloor(curFloor, curMode);
  }

  function paintInfoCard() {
    if (selectedZone) {
      const z = selectedZone;
      const fl = z.targetFloor && z.targetFloor !== curFloor ? indexData?.floors.find((f) => f.code === z.targetFloor) : null;
      const coreLabel = z.core && z.core !== "외곽" ? `${z.core} 코어` : z.kind;
      infoCard.hidden = false;
      infoCard.replaceChildren(
        h("p", { class: "brk-title" },
          z.name,
          h("span", {}, ` · 입상·입하 전용 구역 (${z.kind})`),
          h("span", { class: "brk-year" }, curData?.name || "")),
        h("ul", { class: "brk-list" },
          h("li", {},
            h("div", { class: "brk ef-brk-card is-unlinked" },
              h("span", { class: "brk-core is-zone" }, coreLabel),
              h("span", { class: "brk-main" },
                z.risers?.length
                  ? z.risers.map((n) => h("b", {}, `${n} `))
                  : h("b", {}, "코어 입상·입하 별도 배선 구역")),
              h("span", { class: "brk-sub" },
                `계단실·엘리베이터·EV홀·EPS·TPS·PS는 일반 층 분기회로와 분리된 입상·입하 구역입니다 · 전등 ${z.lightN || 0}개 / 전열 ${z.powerN || 0}개`)))),
        fl ? h("div", { class: "ef-assign" },
          h("button", { class: "ef-pill-btn", type: "button", onClick: () => loadFloor(fl.code, curMode) }, `${fl.name} (공급층) 도면 열기`)) : null);
      return;
    }

    if (selectedRise) {
      const m = selectedRise;
      const fl = m[3] ? indexData?.floors.find((f) => f.code === m[3]) : null;
      infoCard.hidden = false;
      infoCard.replaceChildren(
        h("p", { class: "brk-title" }, "입상·입하 기호", h("span", {}, " · 위/아래 층으로 올라가거나 내려가는 배관"), h("span", { class: "brk-year" }, curData?.name || "")),
        h("ul", { class: "brk-list" },
          h("li", {},
            h("div", { class: "brk ef-brk-card is-unlinked" },
              h("span", { class: "brk-core is-unlinked" }, fl ? fl.name : "입상·입하"),
              h("span", { class: "brk-main" }, m[2].length ? m[2].map((n) => h("b", {}, `${n} `)) : h("b", {}, "연결 표기 없음")),
              h("span", { class: "brk-sub" }, m[2].length
                ? "도면에 적힌 연결 대상입니다. 위·아래 층의 같은 기호와 자동으로 짝지을 수는 없어요."
                : "이 기호 근처에 연결 대상 표기가 없습니다.")))),
        fl ? h("div", { class: "ef-assign" },
          h("button", { class: "ef-pill-btn", type: "button", onClick: () => loadFloor(fl.code, curMode) }, `${fl.name} 도면 열기`)) : null);
      return;
    }

    if (selectedUnlinked) {
      const u = selectedUnlinked;
      const kindTxt = u[5] === 1 ? "비상전등" : u[5] === 2 ? "전열" : "일반전등";
      infoCard.hidden = false;
      infoCard.replaceChildren(
        h("p", { class: "brk-title" },
          `${u[4]}`,
          h("span", {}, ` · ${kindTxt} (미연결 기구)`),
          h("span", { class: "brk-year" }, curData?.name || "")),
        h("ul", { class: "brk-list" },
          h("li", {},
            h("div", { class: "brk ef-brk-card is-unlinked" },
              h("span", { class: "brk-core is-unlinked" }, "미연결"),
              h("span", { class: "brk-main" }, h("b", {}, "원본 DWG 회로 표기 없음")),
              h("span", { class: "brk-sub" }, "원본 도면에서 이 기구에 연결된 배선이나 회로번호 텍스트가 없어 오연결 방지를 위해 별도 구분 표시합니다.")))),
        assignEditor(u, { canUnlink: false }));
      return;
    }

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
      c.sub ? `스위치 구분: ${Object.entries(c.sub).map(([k, v]) => `${k} ${v}개`).join(" · ")}` : "",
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
              if (panelObj && panelObj.x != null) cad.focusPoint(panelObj.x, panelObj.y, { minZoom: 3.0 });
              else cad.focusCircuit(c, { autoZoom: true });
            },
          },
          h("span", { class: `brk-core${c.pKind === "비상" ? " is-emerg" : ""}` }, c.pFloor || curData.name),
          h("span", { class: "brk-main" },
            hasBreaker
              ? [h("b", {}, c.pName), ` · ${breakerPos}`, c.pLoc ? ` (${c.pLoc})` : ""]
              : [h("b", {}, `${curData.name} 도면 표기 회로`), " · 분전반 결선도 미매칭"]),
          h("span", { class: "brk-sub" },
            [subParts.join(" · "), c.sum ? `연결 기구: ${c.sum}` : (c.n ? `연결 기구 ${c.n}개` : "")].filter(Boolean).join(" / "))))),
      selectedFx ? assignEditor(selectedFx, { canUnlink: true }) : null);
  }

  function statusSummary() {
    if (!curData) return;
    const md = curData[curMode];
    const modeTxt = curMode === "light" ? "전등" : "전열";
    const linked = Number(md.linkedFixtures ?? md.fixtures ?? 0);
    const total = Number(md.fixtures ?? 0);
    const zn = Number(md.zoneFixtures ?? 0);
    const unl = Number(md.unlinkedFixtures ?? 0);
    const parts = [
      `${curData.name} ${modeTxt}`,
      `회로 ${md.circuits.length}개`,
      `연결 ${linked.toLocaleString("ko-KR")}/${total.toLocaleString("ko-KR")}개`,
    ];
    if (zn) parts.push(`코어·입상 ${zn.toLocaleString("ko-KR")}개`);
    if (unl) parts.push(`미연결 ${unl.toLocaleString("ko-KR")}개`);
    result.textContent = parts.join(" · ");
  }

  function clearSelection() {
    selectedZone = null;
    selectedRise = null;
    selectedFx = null;
    selectedCkt = null;
    panelFocus = false;
    selectedUnlinked = null;
    cad.setSelection({});
    paintInfoCard();
    paintTable(false);
    statusSummary();
  }

  function selectZone(z, { scrollMap = false, autoZoom = false } = {}) {
    selectedZone = z;
    selectedRise = null;
    selectedFx = null;
    selectedCkt = null;
    panelFocus = false;
    selectedUnlinked = null;
    const risers = z.risers?.length ? ` · ${z.risers.join(", ")}` : "";
    result.textContent = `${curData.name} · ${z.name} (입상·입하 전용 구역)${risers}`;
    cad.setSelection({ zoneId: z.id });
    paintInfoCard();
    if (scrollMap) {
      stage.scrollIntoView({ block: "nearest", behavior: "smooth" });
      cad.focusZone(z, { autoZoom });
    }
  }

  function selectUnlinked(u) {
    selectedZone = null;
    selectedRise = null;
    selectedFx = null;
    selectedCkt = null;
    panelFocus = false;
    selectedUnlinked = u;
    result.textContent = `${curData.name} ${curMode === "light" ? "전등" : "전열"} · ${u[4]} (원본 DWG 미연결 기구)`;
    cad.setSelection({ unlinked: u });
    paintInfoCard();
  }

  function selectRise(m) {
    selectedZone = null;
    selectedCkt = null;
    selectedUnlinked = null;
    selectedFx = null;
    panelFocus = false;
    selectedRise = m;
    result.textContent = `${curData.name} · 입상·입하 기호${m[2].length ? ` · ${m[2].join(", ")}` : ""}`;
    cad.setSelection({ rise: m });
    paintInfoCard();
  }

  function selectCircuit(c, { scrollMap = true, autoZoom = true, fx = null } = {}) {
    selectedZone = null;
    selectedRise = null;
    selectedFx = fx;
    selectedCkt = c;
    selectedUnlinked = null;
    panelFocus = true;
    if (c.panel) selectedPanelId = c.panel;
    result.textContent = c.pName
      ? `${curData.name} ${curMode === "light" ? "전등" : "전열"} · 회로 ${c.id} → ${c.pFloor} ${c.pName}${c.slot ? ` ${c.side} ${c.slot}번` : ""}`
      : `${curData.name} ${curMode === "light" ? "전등" : "전열"} · 회로 ${c.id}`;
    cad.setSelection({ cktId: c.id, panelId: selectedPanelId, panelFocus: true });
    paintInfoCard();
    paintTable(true);
    if (scrollMap) {
      stage.scrollIntoView({ block: "nearest", behavior: "smooth" });
      cad.focusCircuit(c, { autoZoom });
    }
  }

  function selectPanel(panelId, { scrollMap = true } = {}) {
    selectedZone = null;
    selectedRise = null;
    selectedFx = null;
    selectedCkt = null;
    selectedUnlinked = null;
    selectedPanelId = panelId;
    panelFocus = true;
    const p = curData?.panels.find((x) => x.id === panelId);
    if (p) {
      result.textContent = `분전반 ${p.name} · ${p.loc} (${p.kind}, 상위 ${p.from || "—"}) · 차단기 ${p.rows.length}개`;
    }
    cad.setSelection({ panelId, panelFocus: true });
    paintInfoCard();
    paintTable(false);
    if (scrollMap && p && p.x != null) cad.focusPoint(p.x, p.y, { minZoom: 2.6 });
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

    const byCkt = (list) => new Map(list.flatMap((c) => [c.id, ...(c.alias || [])].map((k) => [norm(k), c])));
    const lightByCkt = byCkt(curData.light.circuits);
    const powerByCkt = byCkt(curData.power.circuits);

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
      const unl = curData[curMode].unlinkedFixtures || 0;
      layerUnlinkedBtn.textContent = unl ? `미연결 (${unl})` : "미연결";
    }
  }

  function switchMode(nextMode, focusCktId = null) {
    if (curMode === nextMode && !focusCktId) return;
    curMode = nextMode;
    saveView(curFloor, curMode);
    selectedZone = null;
    selectedCkt = null;
    selectedUnlinked = null;
    selectedFx = null;
    selectedRise = null;
    panelFocus = false;
    updateModeButtons();
    paintFloorBar();
    paintLegend();
    paintInfoCard();
    if (curData) {
      cad.setFloorMode(curData, curMode, { refit: !focusCktId });
      if (focusCktId) {
        const hit = curData[curMode].circuits.find((c) => matchesCkt(c, focusCktId));
        if (hit) { selectCircuit(hit, { scrollMap: true, autoZoom: true }); return; }
      }
      paintTable(false);
      statusSummary();
    }
  }

  async function loadFloor(code, mode = curMode, focusCktId = null) {
    const seq = ++loadingSeq;
    curFloor = code;
    curMode = mode;
    saveView(curFloor, curMode);
    selectedZone = null;
    selectedCkt = null;
    selectedUnlinked = null;
    selectedFx = null;
    selectedRise = null;
    panelFocus = false;
    paintFloorBar();
    result.textContent = "DWG 벡터 도면을 불러오는 중…";
    try {
      let data = floorCache.get(code);
      if (!data) {
        let res = await fetch(FLOOR_URL(code));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
        if (!data.blocks || data.v !== DATA_SCHEMA) {
          // A stale cached copy from an older extractor: bypass the HTTP cache once.
          res = await fetch(FLOOR_URL(code), { cache: "reload" });
          if (res.ok) data = await res.json();
        }
        floorCache.set(code, data);
      }
      if (!data.__edited) {
        applyAllEdits(data, editsDoc);
        data.__edited = true;
      }
      let archData = archCache.get(code);
      if (!archData && data.arch) {
        const aRes = await fetch(`${data.arch}?v=${DATA_VER}`);
        if (aRes.ok) {
          archData = await aRes.json();
          archCache.set(code, archData);
        }
      }
      if (seq !== loadingSeq) return;
      curData = data;
      selectedPanelId = data.panels[0]?.id ?? "";
      updateModeButtons();
      paintLegend();
      paintInfoCard();
      cad.setArchData(archData);
      cad.setFloorMode(data, curMode, { refit: true });
      if (focusCktId) {
        const hit = curData[curMode].circuits.find((c) => matchesCkt(c, focusCktId));
        if (hit) { selectCircuit(hit, { scrollMap: true, autoZoom: true }); return; }
      }
      paintTable(false);
      statusSummary();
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
    // Include current floor's core/stair/EV/EPS/PS zones in search
    for (const z of curData?.zones || []) {
      const hay = `${z.name} ${z.kind} ${z.core}코어 ${(z.risers || []).join(" ")}`.toLowerCase();
      if (hay.includes(lq) || norm(z.name).includes(uq)) {
        hits.push({ score: 85, isZone: true, zone: z, fl: curFloor, md: curMode, ckt: z.name, pname: z.kind });
      }
    }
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
      result.textContent = `“${q}”와 맞는 회로·판넬·구역이 없어요`;
      return;
    }
    result.textContent = `“${q}” 검색 결과 ${hits.length}건${hits.length > 12 ? " (상위 12건 표시)" : ""}`;
    chips.hidden = false;
    chips.replaceChildren(...top.map((t) => {
      if (t.isZone) {
        return h("button", { class: "chip", type: "button", onClick: () => selectZone(t.zone, { scrollMap: true, autoZoom: true }) },
          `${t.zone.name} (코어·입상)`);
      }
      const flName = indexData.floors.find((f) => f.code === t.fl)?.name ?? t.fl;
      const mLabel = t.md === "light" ? "전등" : "전열";
      const label = `${t.ckt}${t.pname ? ` · ${t.pname}` : ""} (${flName} ${mLabel})`;
      return h("button", { class: "chip", type: "button", onClick: () => jumpTo(t) }, label);
    }));
    if (go) {
      if (top[0].isZone) selectZone(top[0].zone, { scrollMap: true, autoZoom: true });
      else jumpTo(top[0]);
    }
  }

  function jumpTo(t) {
    if (t.fl === curFloor && t.md === curMode && curData) {
      const hit = curData[curMode].circuits.find((c) => matchesCkt(c, t.ckt));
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

  // Refresh CAD canvas sizing when switching back into the 전등·전열 tab
  section.fit = () => {
    if (section.hidden) return;
    cad._resize(false);
    if (cad.getZoomFactor() <= 1.02) cad.fitToScreen(true);
  };

  (async () => {
    try {
      const res = await fetch(INDEX_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      indexData = await res.json();
      await loadEdits();
      // A saved floor that no longer exists (data changed) falls back to 1F.
      if (!indexData.floors.some((f) => f.code === curFloor)) curFloor = "1F";
      paintFloorBar();
      await loadFloor(curFloor, curMode);
    } catch (err) {
      result.textContent = `도면 목록을 불러오지 못했어요 (${err.message})`;
    }
  })();
}
