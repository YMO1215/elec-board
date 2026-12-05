// High-performance 60fps Retina Canvas2D CAD Floorplan Renderer for 전등·전열 도면.
// Renders lossless AutoCAD architectural vectors, real CAD block geometries, per-circuit
// vector wiring, unlinked fixture separation, CAD layer toggles, decoder-style soft highlights,
// spatial-hash object picking, collision-free progressive labels, and smooth 100%~1200% zoom/pan.

const MIN_ZOOM = 1;
const MAX_ZOOM = 12;
// Small screens start from a much smaller fit scale, so 1200% alone would leave the CAD texts
// and strand-count ticks unreadable there: always allow zooming in to this many px per world unit.
const MAX_SCALE_PX = 1.5;

function isDarkTheme() {
  const dt = document.documentElement.getAttribute("data-theme");
  if (dt === "dark") return true;
  if (dt === "light") return false;
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

function getPalette(dark) {
  if (dark) {
    return {
      bg: "#081326",
      arch: "rgba(148, 197, 255, 0.24)",
      wireN: "rgba(96, 165, 250, 0.74)",
      wireE: "rgba(251, 113, 133, 0.76)",
      wireP: "rgba(45, 212, 191, 0.74)",
      tick: "rgba(226, 232, 240, 0.82)",
      tray: "rgba(250, 204, 21, 0.55)",
      ann: "rgba(148, 163, 184, 0.66)",
      annFill: "rgba(148, 163, 184, 0.55)",
      legend: "rgba(148, 163, 184, 0.45)",
      sym: "#a5b4c8",
      text: "rgba(203, 213, 225, 0.88)",
      fxN: "#60a5fa",
      fxNFill: "rgba(59, 130, 246, 0.28)",
      fxE: "#fb7185",
      fxEFill: "rgba(244, 63, 94, 0.3)",
      fxP: "#2dd4bf",
      fxPFill: "rgba(20, 184, 166, 0.28)",
      unlinked: "rgba(148, 163, 184, 0.65)",
      unlinkedFill: "rgba(148, 163, 184, 0.14)",
      ldb: "#818cf8",
      ldbFill: "rgba(99, 102, 241, 0.35)",
      hiSky: "#38bdf8",
      hiSkyFill: "rgba(56, 189, 248, 0.12)",
      hiSkyZone: "rgba(56, 189, 248, 0.08)",
      hiGreen: "#34d399",
      hiGreenFill: "rgba(16, 185, 129, 0.92)",
      badgeBgN: "rgba(15, 28, 52, 0.88)",
      badgeBdN: "rgba(96, 165, 250, 0.65)",
      badgeTxN: "#bfdbfe",
      badgeBgE: "rgba(45, 15, 28, 0.88)",
      badgeBdE: "rgba(251, 113, 133, 0.7)",
      badgeTxE: "#fecdd3",
      badgeBgP: "rgba(10, 36, 38, 0.88)",
      badgeBdP: "rgba(45, 212, 191, 0.68)",
      badgeTxP: "#99f6e4",
      panelBg: "rgba(20, 26, 54, 0.94)",
      panelBd: "rgba(129, 140, 248, 0.82)",
      panelTx: "#e0e7ff",
      panelBdE: "rgba(251, 113, 133, 0.85)",
      panelTxE: "#fecdd3",
      selBg: "rgba(7, 19, 38, 0.96)",
      selTx: "#f0f9ff",
    };
  }
  return {
    bg: "#f8fafc",
    arch: "#bccad9",
    wireN: "rgba(37, 99, 235, 0.68)",
    wireE: "rgba(225, 29, 72, 0.7)",
    wireP: "rgba(13, 148, 136, 0.72)",
    tick: "rgba(30, 41, 59, 0.8)",
    tray: "rgba(161, 98, 7, 0.6)",
    ann: "rgba(71, 85, 105, 0.66)",
    annFill: "rgba(71, 85, 105, 0.55)",
    legend: "rgba(100, 116, 139, 0.5)",
    sym: "#475569",
    text: "rgba(30, 41, 59, 0.88)",
    fxN: "#2563eb",
    fxNFill: "rgba(59, 130, 246, 0.22)",
    fxE: "#e11d48",
    fxEFill: "rgba(244, 63, 94, 0.22)",
    fxP: "#0d9488",
    fxPFill: "rgba(20, 184, 166, 0.22)",
    unlinked: "#64748b",
    unlinkedFill: "rgba(148, 163, 184, 0.16)",
    ldb: "#4f5bd5",
    ldbFill: "rgba(94, 106, 210, 0.28)",
    hiSky: "#0284c7",
    hiSkyFill: "rgba(56, 189, 248, 0.22)",
    hiSkyZone: "rgba(56, 189, 248, 0.065)",
    hiGreen: "#10b981",
    hiGreenFill: "rgba(16, 185, 129, 0.92)",
    badgeBgN: "rgba(239, 246, 255, 0.92)",
    badgeBdN: "rgba(37, 99, 235, 0.55)",
    badgeTxN: "#1d4ed8",
    badgeBgE: "rgba(255, 241, 242, 0.92)",
    badgeBdE: "rgba(225, 29, 72, 0.58)",
    badgeTxE: "#be123c",
    badgeBgP: "rgba(240, 253, 250, 0.92)",
    badgeBdP: "rgba(13, 148, 136, 0.58)",
    badgeTxP: "#0f766e",
    panelBg: "rgba(255, 255, 255, 0.95)",
    panelBd: "rgba(79, 91, 213, 0.8)",
    panelTx: "#3730a3",
    panelBdE: "rgba(225, 29, 72, 0.82)",
    panelTxE: "#be123c",
    selBg: "rgba(15, 23, 42, 0.92)",
    selTx: "#f8fafc",
  };
}

function buildSegPath(flat) {
  if (!flat || !flat.length) return null;
  const p = new Path2D();
  for (let i = 0; i < flat.length; i += 4) {
    p.moveTo(flat[i], flat[i + 1]);
    p.lineTo(flat[i + 2], flat[i + 3]);
  }
  return p;
}

/** Solid hatch / SOLID polygons: [[x,y,x,y,...], ...] -> one Path2D (even-odd fill). */
function buildFillPath(polys) {
  if (!polys || !polys.length) return null;
  const p = new Path2D();
  for (const poly of polys) {
    if (!poly || poly.length < 6) continue;
    p.moveTo(poly[0], poly[1]);
    for (let i = 2; i < poly.length; i += 2) p.lineTo(poly[i], poly[i + 1]);
    p.closePath();
  }
  return p;
}

/**
 * Real AutoCAD block definition -> { stroke, fill, texts, r }.
 * Geometry is in world units relative to the block insertion point, so the INSERT transform
 * (translate / rotate / scale incl. mirror) reproduces the symbol exactly as drawn in the DWG.
 */
function buildBlock(b) {
  if (!b) return null;
  const stroke = new Path2D();
  const lines = b.l;
  if (lines) {
    for (let i = 0; i < lines.length; i += 4) {
      stroke.moveTo(lines[i], lines[i + 1]);
      stroke.lineTo(lines[i + 2], lines[i + 3]);
    }
  }
  const circs = b.c;
  if (circs) {
    for (let i = 0; i < circs.length; i += 3) {
      stroke.moveTo(circs[i] + circs[i + 2], circs[i + 1]);
      stroke.arc(circs[i], circs[i + 1], circs[i + 2], 0, Math.PI * 2);
    }
  }
  // Legacy (v1) data carried hw/hh instead of the reach radius r.
  const r = b.r || Math.max(b.hw || 0, b.hh || 0) || 12;
  return { stroke, fill: buildFillPath(b.f), texts: b.t || null, r };
}

const CAD_FONT = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const FONT_K = 1.2;        // CAD text height (cap height) -> CSS font-size
const MIN_TEXT_PX = 4.2;   // CAD texts appear once they are at least this tall on screen
const LOD_PX = 2.4;        // symbols whose reach is smaller than this on screen are drawn as dots
const H_ALIGN = ["left", "center", "right"];
const V_ALIGN = ["alphabetic", "middle", "top", "bottom"];

const ZONE_PALETTE = {
  "계단실":       { stroke: "#f59e0b", fillDark: "rgba(245, 158, 11, 0.16)", fillLight: "rgba(245, 158, 11, 0.15)", txDark: "#fde68a", txLight: "#92400e" },
  "엘리베이터":   { stroke: "#ec4899", fillDark: "rgba(236, 72, 153, 0.16)", fillLight: "rgba(236, 72, 153, 0.14)", txDark: "#fbcfe8", txLight: "#9d174d" },
  "엘리베이터홀": { stroke: "#a855f7", fillDark: "rgba(168, 85, 247, 0.16)", fillLight: "rgba(168, 85, 247, 0.14)", txDark: "#e9d5ff", txLight: "#6b21a8" },
  "EPS실":        { stroke: "#06b6d4", fillDark: "rgba(6, 182, 212, 0.16)",  fillLight: "rgba(6, 182, 212, 0.14)",  txDark: "#a5f3fc", txLight: "#155e75" },
  "TPS실":        { stroke: "#0ea5e9", fillDark: "rgba(14, 165, 233, 0.16)", fillLight: "rgba(14, 165, 233, 0.14)", txDark: "#bae6fd", txLight: "#0369a1" },
  "PS실":         { stroke: "#10b981", fillDark: "rgba(16, 185, 129, 0.16)", fillLight: "rgba(16, 185, 129, 0.14)", txDark: "#a7f3d0", txLight: "#065f46" },
  "전실":         { stroke: "#eab308", fillDark: "rgba(234, 179, 8, 0.14)",  fillLight: "rgba(234, 179, 8, 0.13)",  txDark: "#fef08a", txLight: "#854d0e" },
  "EV기계실":     { stroke: "#f43f5e", fillDark: "rgba(244, 63, 94, 0.16)",  fillLight: "rgba(244, 63, 94, 0.14)",  txDark: "#fecdd3", txLight: "#9f1239" },
  "ELEV.PIT":     { stroke: "#6366f1", fillDark: "rgba(99, 102, 241, 0.18)", fillLight: "rgba(99, 102, 241, 0.15)", txDark: "#c7d2fe", txLight: "#3730a3" },
};
const DEFAULT_ZONE_STYLE = ZONE_PALETTE["계단실"];

function ptSegDist2(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-4) return (px - x1) ** 2 + (py - y1) ** 2;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  const qx = x1 + t * dx;
  const qy = y1 + t * dy;
  return (px - qx) ** 2 + (py - qy) ** 2;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export class CadFloorCanvas {
  constructor(stageEl, tooltipEl, callbacks = {}) {
    this.stage = stageEl;
    this.tooltip = tooltipEl;
    this.cb = callbacks;

    this.canvas = document.createElement("canvas");
    this.canvas.className = "ef-cad-canvas";
    this.stage.prepend(this.canvas);
    this.ctx = this.canvas.getContext("2d");

    this.viewW = 0;
    this.viewH = 0;
    this.dpr = 1;

    this.worldW = 10000;
    this.worldH = 2640;
    this.fitScale = 0.1;
    this.scale = 0.1;
    this.offsetX = 0;
    this.offsetY = 0;

    // Loaded floor + mode state
    this.floor = null;
    this.mode = "light";
    this.archPath = null;
    this.blocks = new Map(); // blkKey -> { stroke, fill, texts, r }
    this.bgWires = { n: null, e: null, p: null };
    // Faithful drawing content: strand-count ticks, other annotations, callout boxes, CAD texts
    this.rise = [];            // 입상/입하 markers: [x, y, [notes], targetFloorCode|null]
    this.selectedRise = null;
    this.zones = [];           // 코어·계단실·EV·EPS·PS 입상/입하 구역
    this.zoneById = new Map();
    this.zoneFxGrid = new Map();
    this.selectedZoneId = null;
    this.cats = {}; // object-type category -> { s: Path2D, f: Path2D }  (see tools/elec_dxf.py)
    this.texts = [];      // [x, y, h, str, cls, rot, align] sorted by height
    this.cktTextH = 0;    // typical circuit-name text height (world units)
    this.cktTextGrid = new Map();
    this.cktWirePaths = new Map();
    this.cktById = new Map();
    this.panelById = new Map();
    this.fxGrid = new Map();
    this.unlinkedGrid = new Map();
    this.visibleLabels = []; // [{type, id, ckt|panel, x, y, w, h}]

    // CAD Layer visibility toggles
    this.layers = {
      arch: true, zones: true, wires: true, fixtures: true, labels: true, unlinked: true,
      tk: true, sw: true, pn: true, tr: true, mk: true, text: true, legend: true,
    };

    // Selection & hover
    this.selectedCktId = null;
    this.selectedPanelId = null;
    this.panelFocus = false;
    this.selectedUnlinked = null; // [x, y, bl, rot, lbl, kcode]
    this.hovered = null; // { type: 'ckt'|'panel'|'unlinked', id, obj, fx? }

    // Animation (only runs when a circuit or panel is actively selected!)
    this._pulsePhase = 0;
    this._animRaf = 0;
    this._renderRaf = 0;
    this._lastViewKey = "";
    this._reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Input state
    this._drag = null;
    this._draggedAt = 0;
    this._pinch = null;
    this._pinchEnded = 0;
    this._touchPan = null;

    this._bindEvents();
    this._resize(true);
  }

  _bindEvents() {
    this._ro = new ResizeObserver(() => this._resize(false));
    this._ro.observe(this.stage);

    this._mo = new MutationObserver(() => this.requestRender());
    this._mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    // PC: Mouse wheel / trackpad zoom anchored at cursor
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = this.canvas.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1;
      const dy = Math.max(-300, Math.min(300, e.deltaY * unit));
      const factor = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0022));
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, factor);
    }, { passive: false });

    // PC: 2D mouse drag-to-pan + hover hit-testing
    this.canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      this._drag = {
        id: e.pointerId,
        x0: e.clientX, y0: e.clientY,
        ox0: this.offsetX, oy0: this.offsetY,
        moved: false,
      };
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = this.canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;

      if (this._drag && e.pointerId === this._drag.id) {
        const dx = e.clientX - this._drag.x0;
        const dy = e.clientY - this._drag.y0;
        if (!this._drag.moved && Math.hypot(dx, dy) > 4) {
          this._drag.moved = true;
          this.canvas.setPointerCapture(e.pointerId);
          this.stage.classList.add("is-panning");
          this._hideTooltip();
        }
        if (this._drag.moved) {
          this.offsetX = this._drag.ox0 + dx;
          this.offsetY = this._drag.oy0 + dy;
          this._clampOffset();
          this.requestRender();
        }
        return;
      }

      this._updateHover(sx, sy);
    });

    const endMouseDrag = (e) => {
      if (!this._drag || e.pointerId !== this._drag.id) return;
      if (this._drag.moved) {
        this._draggedAt = Date.now();
        this.stage.classList.remove("is-panning");
        try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* ok */ }
      }
      this._drag = null;
    };
    this.canvas.addEventListener("pointerup", endMouseDrag);
    this.canvas.addEventListener("pointercancel", endMouseDrag);
    this.canvas.addEventListener("pointerleave", () => {
      if (this.hovered) {
        this.hovered = null;
        this.requestRender();
      }
      this._hideTooltip();
    });

    // Click: object picking
    this.canvas.addEventListener("click", (e) => {
      if (Date.now() - this._draggedAt < 250 || Date.now() - this._pinchEnded < 320) return;
      const r = this.canvas.getBoundingClientRect();
      this._handleTap(e.clientX - r.left, e.clientY - r.top);
    });

    // Double-click: toggle 100% <-> 320% zoom anchored at pointer
    this.canvas.addEventListener("dblclick", (e) => {
      const r = this.canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const targetZoom = this.getZoomFactor() < 2.2 ? 3.2 : 1;
      this.setZoomFactor(targetZoom, sx, sy);
    });

    // Mobile: 1-finger 2D pan + 2-finger pinch zoom anchored between fingers
    const touchMid = (e) => {
      const [a, b] = e.touches;
      const r = this.canvas.getBoundingClientRect();
      return {
        d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
        x: (a.clientX + b.clientX) / 2 - r.left,
        y: (a.clientY + b.clientY) / 2 - r.top,
      };
    };

    this.canvas.addEventListener("touchstart", (e) => {
      if (e.touches.length === 2) {
        this._touchPan = null;
        const m = touchMid(e);
        this._pinch = {
          d0: m.d,
          s0: this.scale,
          wx: (m.x - this.offsetX) / this.scale,
          wy: (m.y - this.offsetY) / this.scale,
        };
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        this._touchPan = {
          x0: t.clientX, y0: t.clientY,
          ox0: this.offsetX, oy0: this.offsetY,
          moved: false,
        };
      }
    }, { passive: true });

    this.canvas.addEventListener("touchmove", (e) => {
      if (this._pinch && e.touches.length === 2) {
        e.preventDefault();
        const m = touchMid(e);
        const minS = this.fitScale * MIN_ZOOM;
        const maxS = this._maxScale();
        const nextS = Math.max(minS, Math.min(maxS, this._pinch.s0 * (m.d / this._pinch.d0)));
        this.scale = nextS;
        this.offsetX = m.x - this._pinch.wx * nextS;
        this.offsetY = m.y - this._pinch.wy * nextS;
        this._clampOffset();
        this.requestRender();
        this._notifyView();
      } else if (this._touchPan && e.touches.length === 1 && this.getZoomFactor() > 1.02) {
        const t = e.touches[0];
        const dx = t.clientX - this._touchPan.x0;
        const dy = t.clientY - this._touchPan.y0;
        if (!this._touchPan.moved && Math.hypot(dx, dy) > 6) this._touchPan.moved = true;
        if (this._touchPan.moved) {
          e.preventDefault();
          this.offsetX = this._touchPan.ox0 + dx;
          this.offsetY = this._touchPan.oy0 + dy;
          this._clampOffset();
          this.requestRender();
        }
      }
    }, { passive: false });

    const endTouch = (e) => {
      if (this._pinch && e.touches.length < 2) {
        this._pinch = null;
        this._pinchEnded = Date.now();
      }
      if (this._touchPan && e.touches.length === 0) {
        if (this._touchPan.moved) this._draggedAt = Date.now();
        this._touchPan = null;
      }
    };
    this.canvas.addEventListener("touchend", endTouch);
    this.canvas.addEventListener("touchcancel", endTouch);
    this.canvas.addEventListener("gesturestart", (e) => e.preventDefault());
  }

  _resize(refit) {
    const pw = this.stage.clientWidth;
    const ph = this.stage.clientHeight;
    if (pw <= 0 || ph <= 0) return;
    const prevFit = this.fitScale;
    const prevZoom = prevFit > 0 ? this.scale / prevFit : 1;
    const cx = this.viewW > 0 ? (this.viewW / 2 - this.offsetX) / this.scale : this.worldW / 2;
    const cy = this.viewH > 0 ? (this.viewH / 2 - this.offsetY) / this.scale : this.worldH / 2;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const nextW = Math.round(pw * this.dpr);
    const nextH = Math.round(ph * this.dpr);
    const sizeChanged = nextW !== this.canvas.width || nextH !== this.canvas.height;
    this.viewW = pw;
    this.viewH = ph;
    if (sizeChanged) {
      this.canvas.width = nextW;
      this.canvas.height = nextH;
    }
    this._computeFitScale();

    if (refit || prevFit <= 0) {
      this.fitToScreen(false);
    } else {
      this.scale = Math.max(this.fitScale * MIN_ZOOM, Math.min(this._maxScale(), this.fitScale * prevZoom));
      this.offsetX = pw / 2 - cx * this.scale;
      this.offsetY = ph / 2 - cy * this.scale;
      this._clampOffset();
      this.render();
    }
  }

  _computeFitScale() {
    const pad = 14;
    const w = Math.max(100, this.viewW - pad * 2);
    const h = Math.max(100, this.viewH - pad * 2);
    this.fitScale = Math.min(w / this.worldW, h / this.worldH);
  }

  _clampOffset() {
    const dw = this.worldW * this.scale;
    const dh = this.worldH * this.scale;
    const pad = 28;
    if (dw <= this.viewW) {
      this.offsetX = (this.viewW - dw) / 2;
    } else {
      this.offsetX = Math.min(pad, Math.max(this.viewW - dw - pad, this.offsetX));
    }
    if (dh <= this.viewH) {
      this.offsetY = (this.viewH - dh) / 2;
    } else {
      this.offsetY = Math.min(pad, Math.max(this.viewH - dh - pad, this.offsetY));
    }
  }

  setArchData(archData) {
    if (!archData) {
      this.archPath = null;
      return;
    }
    this.worldW = archData.w || 10000;
    this.worldH = archData.h || 2640;
    this.archPath = buildSegPath(archData.s);
    this._computeFitScale();
    this.requestRender();
  }

  setFloorMode(floorData, mode, { refit = true } = {}) {
    this.floor = floorData;
    this.mode = mode;
    this.worldW = floorData.w || 10000;
    this.worldH = floorData.h || 2640;
    this._computeFitScale();

    // Compile real AutoCAD block paths once per floor
    this.blocks.clear();
    for (const [k, b] of Object.entries(floorData.blocks || {})) {
      const blk = buildBlock(b);
      if (blk) this.blocks.set(k, blk);
    }

    const md = floorData[mode];
    this.bgWires = {
      n: buildSegPath(md.bgWn),
      e: buildSegPath(md.bgWe),
      p: buildSegPath(md.bgWp),
    };
    this.rise = md.rise || [];
    this.zones = floorData.zones || [];
    this.zoneById.clear();
    for (const z of this.zones) this.zoneById.set(z.id, z);
    this.cats = {};
    for (const [cat, g] of Object.entries(md.g || {})) {
      this.cats[cat] = { s: buildSegPath(g.s), f: buildFillPath(g.f) };
    }
    // Sorted by height so the text pass changes ctx.font as rarely as possible.
    this.texts = (md.tx || []).slice().sort((a, b) => a[2] - b[2]);
    const cktH = this.texts.filter((t) => t[4] === 1).map((t) => t[2]);
    this.cktTextH = cktH.length ? cktH[cktH.length >> 1] : 0;
    this.cktTextGrid.clear();

    this.cktWirePaths.clear();
    this.cktById.clear();
    this.fxGrid.clear();
    this.unlinkedGrid.clear();
    this.zoneFxGrid.clear();

    const CELL = 250; // Spatial hash cell in 0..10000 world units
    const addToGrid = (grid, x, y, item) => {
      const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
      let arr = grid.get(k);
      if (!arr) { arr = []; grid.set(k, arr); }
      arr.push(item);
    };

    for (const c of md.circuits) {
      this.cktById.set(c.id, c);
      for (const al of c.alias || []) this.cktById.set(al, c); // switch groups (LD3a, LD3b) -> LD3
      if (c.w && c.w.length) {
        const p = buildSegPath(c.w);
        if (p) this.cktWirePaths.set(c.id, p);
      }
      for (const fx of c.fx || []) {
        addToGrid(this.fxGrid, fx[0], fx[1], { ckt: c, fx });
      }
    }

    for (const u of md.unlinked || []) {
      addToGrid(this.unlinkedGrid, u[0], u[1], u);
    }

    for (const zf of md.zoneFx || []) {
      const z = this.zoneById.get(zf[6]);
      if (z) addToGrid(this.zoneFxGrid, zf[0], zf[1], { zone: z, fx: zf });
    }

    // Original CAD circuit-name texts are clickable (they select their circuit).
    for (const t of this.texts) {
      if (t[4] !== 1) continue;
      const ckt = this.cktById.get(t[3]);
      if (ckt) addToGrid(this.cktTextGrid, t[0], t[1], { ckt, t });
    }

    this.panelById.clear();
    for (const p of floorData.panels || []) {
      this.panelById.set(p.id, p);
    }

    this.selectedCktId = null;
    this.selectedPanelId = null;
    this.panelFocus = false;
    this.selectedUnlinked = null;
    this.selectedRise = null;
    this.selectedZoneId = null;
    this.hovered = null;
    this._stopPulse();

    if (refit) this.fitToScreen(false);
    else this.requestRender();
    this._notifyView();
  }

  setLayer(name, visible) {
    this.layers[name] = Boolean(visible);
    this.requestRender();
    this._notifyView();
  }

  setSelection({ cktId = null, panelId = null, panelFocus = false, unlinked = null, rise = null, zoneId = null } = {}) {
    this.selectedRise = rise;
    this.selectedZoneId = zoneId;
    this.selectedCktId = cktId;
    this.selectedPanelId = panelId;
    this.panelFocus = panelFocus;
    this.selectedUnlinked = unlinked;
    if ((cktId || zoneId || (panelFocus && panelId) || unlinked) && !this._reducedMotion) {
      this._startPulse();
    } else {
      this._stopPulse();
    }
    this.requestRender();
  }

  getZoomFactor() {
    return this.fitScale > 0 ? this.scale / this.fitScale : 1;
  }

  fitToScreen(notify = true) {
    this._computeFitScale();
    this.scale = this.fitScale;
    this.offsetX = (this.viewW - this.worldW * this.scale) / 2;
    this.offsetY = (this.viewH - this.worldH * this.scale) / 2;
    this.render();
    if (notify) this._notifyView();
  }

  zoomAt(sx, sy, factor) {
    const minS = this.fitScale * MIN_ZOOM;
    const maxS = this._maxScale();
    const nextS = Math.max(minS, Math.min(maxS, this.scale * factor));
    const wx = (sx - this.offsetX) / this.scale;
    const wy = (sy - this.offsetY) / this.scale;
    this.scale = nextS;
    this.offsetX = sx - wx * nextS;
    this.offsetY = sy - wy * nextS;
    this._clampOffset();
    this.requestRender();
    this._notifyView();
  }

  _maxScale() {
    return Math.max(this.fitScale * MAX_ZOOM, MAX_SCALE_PX);
  }

  setZoomFactor(z, sx = this.viewW / 2, sy = this.viewH / 2) {
    const target = Math.max(this.fitScale * MIN_ZOOM, Math.min(this._maxScale(), this.fitScale * z));
    this.zoomAt(sx, sy, target / this.scale);
  }

  focusPoint(wx, wy, { minZoom = 3.0 } = {}) {
    if (this.viewW <= 0 || this.viewH <= 0) return;
    if (minZoom && this.getZoomFactor() < minZoom) {
      this.scale = Math.min(this._maxScale(), this.fitScale * minZoom);
    }
    this.offsetX = this.viewW / 2 - wx * this.scale;
    this.offsetY = this.viewH / 2 - wy * this.scale;
    this._clampOffset();
    this.requestRender();
    this._notifyView();
  }

  focusCircuit(ckt, { autoZoom = true } = {}) {
    if (!ckt) return;
    const fxs = ckt.fx || [];
    if (fxs.length > 0 && autoZoom) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const f of fxs) {
        if (f[0] < minX) minX = f[0];
        if (f[1] < minY) minY = f[1];
        if (f[0] > maxX) maxX = f[0];
        if (f[1] > maxY) maxY = f[1];
      }
      const spanW = Math.max(600, (maxX - minX) * 2.2);
      const spanH = Math.max(400, (maxY - minY) * 2.4);
      const idealS = Math.min(this.viewW / spanW, this.viewH / spanH);
      const targetZ = Math.max(2.6, Math.min(6.0, idealS / this.fitScale));
      this.scale = this.fitScale * targetZ;
      this.offsetX = this.viewW / 2 - ((minX + maxX) / 2) * this.scale;
      this.offsetY = this.viewH / 2 - ((minY + maxY) / 2) * this.scale;
      this._clampOffset();
      this.render();
      this._notifyView();
      return;
    }
    this.focusPoint(ckt.x, ckt.y, { minZoom: autoZoom ? 3.0 : 0 });
  }

  focusZone(z, { autoZoom = true } = {}) {
    if (!z) return;
    const rects = z.rects || [];
    if (rects.length && autoZoom) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const r of rects) {
        if (r[0] < minX) minX = r[0];
        if (r[1] < minY) minY = r[1];
        if (r[2] > maxX) maxX = r[2];
        if (r[3] > maxY) maxY = r[3];
      }
      const spanW = Math.max(550, (maxX - minX) * 3.0);
      const spanH = Math.max(380, (maxY - minY) * 3.0);
      const idealS = Math.min(this.viewW / spanW, this.viewH / spanH);
      const targetZ = Math.max(3.2, Math.min(6.5, idealS / this.fitScale));
      this.scale = Math.min(this._maxScale(), this.fitScale * targetZ);
      this.offsetX = this.viewW / 2 - ((minX + maxX) / 2) * this.scale;
      this.offsetY = this.viewH / 2 - ((minY + maxY) / 2) * this.scale;
      this._clampOffset();
      this.render();
      this._notifyView();
      return;
    }
    this.focusPoint(z.x, z.y, { minZoom: autoZoom ? 3.5 : 0 });
  }

  _startPulse() {
    if (this._animRaf) return;
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(50, now - last);
      last = now;
      this._pulsePhase = (this._pulsePhase + dt * 0.0042) % (Math.PI * 2);
      this.render();
      if (this.selectedCktId || this.selectedZoneId || (this.panelFocus && this.selectedPanelId) || this.selectedUnlinked) {
        this._animRaf = requestAnimationFrame(tick);
      } else {
        this._animRaf = 0;
      }
    };
    this._animRaf = requestAnimationFrame(tick);
  }

  _stopPulse() {
    if (this._animRaf) {
      cancelAnimationFrame(this._animRaf);
      this._animRaf = 0;
    }
  }

  requestRender() {
    if (this._renderRaf) return;
    this._renderRaf = requestAnimationFrame(() => {
      this._renderRaf = 0;
      this.render();
    });
  }

  _notifyView() {
    if (!this.cb.onViewChange) return;
    const total = this.floor?.[this.mode]?.circuits?.length ?? 0;
    const shown = this.visibleLabels.filter((l) => l.type === "ckt").length;
    this.cb.onViewChange({
      zoomPct: Math.round(this.getZoomFactor() * 100),
      zoomFactor: this.getZoomFactor(),
      atMaxZoom: this.scale >= this._maxScale() * 0.999,
      shownLabels: shown,
      totalLabels: total,
      cadNames: this._cktTextsReadable(),
    });
  }

  _hitTest(sx, sy) {
    // 1. Check visible labels first (top-most layer, reverse order = highest priority)
    if (this.layers.labels) {
      for (let i = this.visibleLabels.length - 1; i >= 0; i--) {
        const lb = this.visibleLabels[i];
        if (sx >= lb.x - 2 && sx <= lb.x + lb.w + 2 && sy >= lb.y - 2 && sy <= lb.y + lb.h + 2) {
          return lb.type === "panel"
            ? { type: "panel", id: lb.id, obj: lb.obj }
            : { type: "ckt", id: lb.id, obj: lb.obj };
        }
      }
    }

    if (!this.floor) return null;
    const wx = (sx - this.offsetX) / this.scale;
    const wy = (sy - this.offsetY) / this.scale;
    const hitR = Math.max(26, 15 / this.scale);
    const hitR2 = hitR * hitR;
    const CELL = 250;
    const gx = Math.floor(wx / CELL);
    const gy = Math.floor(wy / CELL);
    const rad = Math.ceil(hitR / CELL);

    // 2. Check individual linked fixtures (O(1) spatial hash!)
    if (this.layers.fixtures) {
      let best = null;
      let bestD2 = hitR2;
      for (let dx = -rad; dx <= rad; dx++) {
        for (let dy = -rad; dy <= rad; dy++) {
          const arr = this.fxGrid.get(`${gx + dx},${gy + dy}`);
          if (!arr) continue;
          for (const item of arr) {
            const d2 = (item.fx[0] - wx) ** 2 + (item.fx[1] - wy) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = { type: "ckt", id: item.ckt.id, obj: item.ckt, fx: item.fx };
            }
          }
        }
      }
      if (best) return best;
    }

    // 3. Check zone fixtures (inside 코어·계단실·EV·EPS·PS 입상/입하 zones)
    if (this.layers.zones || this.layers.fixtures) {
      let bestZ = null;
      let bestZD2 = hitR2;
      for (let dx = -rad; dx <= rad; dx++) {
        for (let dy = -rad; dy <= rad; dy++) {
          const arr = this.zoneFxGrid.get(`${gx + dx},${gy + dy}`);
          if (!arr) continue;
          for (const item of arr) {
            const d2 = (item.fx[0] - wx) ** 2 + (item.fx[1] - wy) ** 2;
            if (d2 < bestZD2) {
              bestZD2 = d2;
              bestZ = { type: "zone", id: item.zone.id, obj: item.zone, fx: item.fx };
            }
          }
        }
      }
      if (bestZ) return bestZ;
    }

    // 3a. Check unlinked fixtures (own toggle, independent of the 기구 layer)
    if (this.layers.unlinked) {
      let bestU = null;
      let bestUD2 = hitR2;
      for (let dx = -rad; dx <= rad; dx++) {
        for (let dy = -rad; dy <= rad; dy++) {
          const arr = this.unlinkedGrid.get(`${gx + dx},${gy + dy}`);
          if (!arr) continue;
          for (const u of arr) {
            const d2 = (u[0] - wx) ** 2 + (u[1] - wy) ** 2;
            if (d2 < bestUD2) {
              bestUD2 = d2;
              bestU = { type: "unlinked", id: "", obj: u };
            }
          }
        }
      }
      if (bestU) return bestU;
    }

    // 3b. 입상/입하 markers
    if (this.layers.mk && this.rise.length) {
      const rr = Math.max(60, 14 / this.scale);
      let bestR = null;
      let bestRD2 = rr * rr;
      for (const m of this.rise) {
        const d2 = (m[0] - wx) ** 2 + (m[1] - wy) ** 2;
        if (d2 < bestRD2) { bestRD2 = d2; bestR = m; }
      }
      if (bestR) return { type: "rise", id: "", obj: bestR };
    }

    // 3c. Original CAD circuit-name texts (once they are legible)
    if (this.layers.labels && this.cktTextH * this.scale * FONT_K >= MIN_TEXT_PX) {
      const padW = 4 / this.scale;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const arr = this.cktTextGrid.get(`${gx + dx},${gy + dy}`);
          if (!arr) continue;
          for (const { ckt, t } of arr) {
            // Approximate unrotated box around the text anchor (good enough for picking).
            const tw = t[3].length * t[2] * 0.75;
            const ha = (t[6] || 0) % 3;
            const x0 = ha === 1 ? t[0] - tw / 2 : ha === 2 ? t[0] - tw : t[0];
            if (wx >= x0 - padW && wx <= x0 + tw + padW && wy >= t[1] - t[2] * 1.3 - padW && wy <= t[1] + t[2] * 0.5 + padW) {
              return { type: "ckt", id: ckt.id, obj: ckt };
            }
          }
        }
      }
    }

    // 4. Core / vertical-riser zone rectangles (계단실·엘리베이터·EV홀·EPS·PS)
    if (this.layers.zones && this.zones.length) {
      for (const z of this.zones) {
        for (const r of z.rects || []) {
          if (wx >= r[0] && wx <= r[2] && wy >= r[1] && wy <= r[3]) {
            return { type: "zone", id: z.id, obj: z };
          }
        }
      }
    }

    return null;
  }

  _updateHover(sx, sy) {
    const hit = this._hitTest(sx, sy);
    const prevKey = this.hovered ? `${this.hovered.type}:${this.hovered.id}` : "";
    const nextKey = hit ? `${hit.type}:${hit.id}` : "";
    this.canvas.style.cursor = hit ? "pointer" : "grab";
    if (prevKey !== nextKey) {
      this.hovered = hit;
      this.requestRender();
    }
    if (hit) {
      this._showTooltip(sx, sy, hit);
    } else {
      this._hideTooltip();
    }
  }

  _showTooltip(sx, sy, hit) {
    if (!this.tooltip) return;
    if (hit.type === "ckt") {
      const c = hit.obj;
      const brk = c.pName ? `${c.pFloor} ${c.pName}${c.slot ? ` ${c.side} ${c.slot}번` : ""}` : "분전반 미매칭";
      this.tooltip.replaceChildren(
        Object.assign(document.createElement("strong"), { textContent: `${c.id} · ${c.kind}` }),
        Object.assign(document.createElement("span"), { textContent: `${brk}${c.sum ? ` · ${c.sum}` : ""}` }),
      );
    } else if (hit.type === "zone") {
      const z = hit.obj;
      const risers = z.risers?.length ? z.risers.join(", ") : "코어 입상·입하 별도 배선";
      this.tooltip.replaceChildren(
        Object.assign(document.createElement("strong"), { textContent: `${z.name} · 입상·입하 구역` }),
        Object.assign(document.createElement("span"), { textContent: `${risers} · 전등 ${z.lightN || 0} / 전열 ${z.powerN || 0}` }),
      );
    } else if (hit.type === "rise") {
      const m = hit.obj;
      this.tooltip.replaceChildren(
        Object.assign(document.createElement("strong"), { textContent: "입상·입하 (다른 층으로 연결)" }),
        Object.assign(document.createElement("span"), { textContent: m[2].length ? m[2].join(", ") : "연결 표기 없음" }),
      );
    } else if (hit.type === "panel") {
      const p = hit.obj;
      this.tooltip.replaceChildren(
        Object.assign(document.createElement("strong"), { textContent: `분전반 ${p.name}` }),
        Object.assign(document.createElement("span"), { textContent: `${p.loc} (${p.kind}, 차단기 ${p.rows.length}개)` }),
      );
    } else {
      const u = hit.obj;
      this.tooltip.replaceChildren(
        Object.assign(document.createElement("strong"), { textContent: `${u[4]} (미연결 기구)` }),
        Object.assign(document.createElement("span"), { textContent: "원본 DWG에 회로 표기/배선 연결이 없는 기구입니다" }),
      );
    }
    this.tooltip.hidden = false;
    const tx = Math.min(Math.max(8, sx + 14), Math.max(8, this.viewW - 260));
    const ty = Math.min(Math.max(8, sy - 44), Math.max(8, this.viewH - 54));
    this.tooltip.style.transform = `translate(${Math.round(tx)}px, ${Math.round(ty)}px)`;
  }

  _hideTooltip() {
    if (this.tooltip) this.tooltip.hidden = true;
  }

  _handleTap(sx, sy) {
    const hit = this._hitTest(sx, sy);
    if (!hit) {
      if (this.selectedCktId || this.selectedZoneId || this.panelFocus || this.selectedUnlinked || this.selectedRise) {
        this.cb.onClearSelection?.();
      }
      return;
    }
    if (hit.type === "ckt") {
      this.cb.onSelectCircuit?.(hit.obj, hit.fx || null);
    } else if (hit.type === "zone") {
      this.cb.onSelectZone?.(hit.obj);
    } else if (hit.type === "rise") {
      this.cb.onSelectRise?.(hit.obj);
    } else if (hit.type === "panel") {
      this.cb.onSelectPanel?.(hit.id);
    } else if (hit.type === "unlinked") {
      this.cb.onSelectUnlinked?.(hit.obj);
    }
  }

  /**
   * Draws one block instance with its full INSERT transform (rotation, scale, mirror).
   * `force` draws the real symbol regardless of zoom; otherwise symbols that would be smaller
   * than LOD_PX on screen fall back to a dot. Off-screen instances are skipped.
   */
  _drawFixture(ctx, x, y, blkKey, rot, sx, sy, strokeCol, lineW, force = false, dashed = false) {
    sx = sx || 1;
    sy = sy || 1;
    const blk = this.blocks.get(blkKey);
    const sc = Math.max(Math.abs(sx), Math.abs(sy));
    const reach = (blk ? blk.r * sc : 12) + 40;
    const px = x * this.scale + this.offsetX;
    const py = y * this.scale + this.offsetY;
    const m = reach * this.scale;
    if (px < -m || px > this.viewW + m || py < -m || py > this.viewH + m) return;

    const useBlock = blk && (force || blk.r * sc * this.scale >= LOD_PX);
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate((rot * Math.PI) / 180);

    if (useBlock) {
      // Actual AutoCAD block geometry, exactly as inserted in the DWG.
      if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      if (dashed) ctx.setLineDash([4 / this.scale / sc, 3 / this.scale / sc]);
      if (blk.fill) {
        ctx.fillStyle = strokeCol;
        ctx.fill(blk.fill, "evenodd"); // solid hatch (e.g. emergency fixture half-fill)
      }
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = lineW / sc;
      ctx.stroke(blk.stroke);
      if (blk.texts && this.layers.text) {
        ctx.setLineDash([]);
        ctx.fillStyle = strokeCol;
        for (const t of blk.texts) {
          if (t[2] * sc * this.scale * FONT_K < MIN_TEXT_PX) continue;
          const al = t[4] || 0;
          ctx.save();
          ctx.translate(t[0], t[1]);
          if (t[5]) ctx.rotate((t[5] * Math.PI) / 180);
          if (sx < 0 || sy < 0) ctx.scale(sx < 0 ? -1 : 1, sy < 0 ? -1 : 1); // keep letters readable when mirrored
          ctx.font = `${t[2] * FONT_K}px ${CAD_FONT}`;
          ctx.textAlign = H_ALIGN[al % 3];
          ctx.textBaseline = V_ALIGN[Math.floor(al / 3)] || "alphabetic";
          ctx.fillText(t[3], 0, 0);
          ctx.restore();
        }
      }
    } else {
      // Overview dot while the real symbol would be too small to read
      if (dashed) ctx.setLineDash([4 / this.scale, 3 / this.scale]);
      const r = Math.max(6, 1.8 / this.scale);
      ctx.fillStyle = strokeCol;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      if (dashed) {
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = lineW;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  render() {
    const ctx = this.ctx;
    if (!ctx || this.viewW <= 0 || this.viewH <= 0) return;
    const dark = isDarkTheme();
    const pal = getPalette(dark);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    if (!this.floor) return;

    const md = this.floor[this.mode];
    const hasFocus = Boolean(this.selectedCktId || this.selectedZoneId || (this.panelFocus && this.selectedPanelId) || this.selectedUnlinked);
    const hovCktId = this.hovered?.type === "ckt" ? this.hovered.id : null;
    const hovZoneId = this.hovered?.type === "zone" ? this.hovered.id : null;
    const pulse = (Math.sin(this._pulsePhase) + 1) / 2; // smooth 0..1
    // Non-selected content is only softened (not hidden) while something is selected.
    const DIM = 0.4;

    ctx.save();
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);

    // 1. Pure AutoCAD Architectural Structure Vectors (100% crisp at any zoom!)
    if (this.layers.arch && this.archPath) {
      ctx.strokeStyle = pal.arch;
      ctx.lineWidth = Math.max(0.8, 1.05 / this.scale);
      ctx.lineCap = "round";
      ctx.stroke(this.archPath);
    }

    // 1a. Core / Vertical-Riser Zones (계단실·엘리베이터·EV홀·EPS·PS 입상/입하 별도 구역)
    if (this.layers.zones && this.zones.length) {
      ctx.save();
      const zLW = Math.max(1.0, 1.35 / this.scale);
      for (const z of this.zones) {
        const st = ZONE_PALETTE[z.kind] || DEFAULT_ZONE_STYLE;
        const isSelZ = z.id === this.selectedZoneId;
        const isHovZ = z.id === hovZoneId;
        ctx.globalAlpha = isSelZ ? (0.72 + pulse * 0.28) : (isHovZ ? 0.95 : (hasFocus ? 0.35 : 0.82));
        ctx.fillStyle = dark ? st.fillDark : st.fillLight;
        ctx.strokeStyle = st.stroke;
        ctx.lineWidth = isSelZ ? Math.max(2.2, 2.8 / this.scale) : (isHovZ ? Math.max(1.8, 2.2 / this.scale) : zLW);
        ctx.setLineDash(isSelZ || isHovZ ? [] : [5 / this.scale, 3 / this.scale]);
        for (const r of z.rects || []) {
          ctx.fillRect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
          ctx.strokeRect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
        }
        // Subtle zone label once zoomed in enough (or selected/hovered)
        const r0 = z.rects?.[0];
        if (r0) {
          const rwPx = (r0[2] - r0[0]) * this.scale;
          const rhPx = (r0[3] - r0[1]) * this.scale;
          if (isSelZ || isHovZ || (rwPx >= 32 && rhPx >= 16)) {
            const label = rwPx >= 76 ? z.name : z.kind;
            const fs = Math.max(9 / this.scale, Math.min(13 / this.scale, (r0[2] - r0[0]) / Math.max(4, label.length * 1.15)));
            ctx.setLineDash([]);
            ctx.font = `700 ${fs}px ${CAD_FONT}`;
            ctx.fillStyle = dark ? st.txDark : st.txLight;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(label, (r0[0] + r0[2]) / 2, (r0[1] + r0[3]) / 2);
          }
        }
      }
      ctx.restore();
    }

    // 1b. Loose drawing content, one pass per OBJECT TYPE. Each type has its own layer toggle,
    // so switching one off never takes anything else with it (the DWG's own layers are mixed).
    const thinLW = Math.max(0.5, 0.9 / this.scale);
    const drawCat = (cat, layer, stroke, fill, lw = thinLW) => {
      const g = this.cats[cat];
      if (!g || !this.layers[layer]) return;
      ctx.save();
      ctx.globalAlpha = hasFocus ? DIM : 1;
      ctx.lineWidth = lw;
      ctx.strokeStyle = stroke;
      ctx.fillStyle = fill;
      if (g.f) ctx.fill(g.f, "evenodd");
      if (g.s) ctx.stroke(g.s);
      ctx.restore();
    };
    drawCat("bg", "arch", pal.arch, pal.arch);            // architecture-like content in the electrical DWG
    drawCat("lg", "legend", pal.legend, pal.legend);      // fixture-schedule callout boxes
    drawCat("tr", "tr", pal.tray, pal.tray);              // cable trays / raceways
    drawCat("pn", "pn", pal.ldb, pal.ldbFill);            // panel outlines
    drawCat("mk", "mk", pal.ann, pal.annFill);            // arrows, equipment, other symbols
    if (this.layers.mk && this.rise.length) {              // 입상/입하 markers: clickable rings
      ctx.save();
      ctx.lineWidth = Math.max(1.2, 1.5 / this.scale);
      for (const m of this.rise) {
        const sel = this.selectedRise === m;
        ctx.globalAlpha = sel ? 1 : (m[2].length ? 0.75 : 0.35);
        ctx.strokeStyle = pal.hiSky;
        ctx.setLineDash(m[2].length || sel ? [] : [10 / this.scale, 8 / this.scale]);
        ctx.beginPath();
        ctx.arc(m[0], m[1], sel ? 62 : 52, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    drawCat("tb", "text", pal.ann, pal.annFill);          // frames/leaders around other text
    drawCat("cb", "labels", pal.ann, pal.annFill);        // frames around circuit names

    // 2. Electrical Wiring Vectors (neutral CAD background — no per-circuit wire highlight)
    if (this.layers.wires) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const baseLW = Math.max(1.05, 1.25 / this.scale);

      ctx.save();
      ctx.globalAlpha = hasFocus ? DIM : 0.85;
      ctx.lineWidth = baseLW;
      if (this.bgWires.n) { ctx.strokeStyle = pal.wireN; ctx.stroke(this.bgWires.n); }
      if (this.bgWires.e) { ctx.strokeStyle = pal.wireE; ctx.stroke(this.bgWires.e); }
      if (this.bgWires.p) { ctx.strokeStyle = pal.wireP; ctx.stroke(this.bgWires.p); }
      for (const c of md.circuits) {
        const wp = this.cktWirePaths.get(c.id);
        if (!wp) continue;
        ctx.strokeStyle = c.kind === "비상전등" ? pal.wireE : (c.kind === "전열" ? pal.wireP : pal.wireN);
        ctx.stroke(wp);
      }
      ctx.restore();
    }

    // 2b. Strand-count ticks (가닥수), drawn on top of the wiring
    if (this.layers.tk && this.cats.tk) {
      ctx.save();
      ctx.globalAlpha = hasFocus ? 0.6 : 1;
      ctx.lineCap = "butt";
      ctx.lineWidth = Math.max(0.55, 1.0 / this.scale);
      ctx.strokeStyle = pal.tick;
      ctx.fillStyle = pal.tick;
      if (this.cats.tk.f) ctx.fill(this.cats.tk.f, "evenodd");
      if (this.cats.tk.s) ctx.stroke(this.cats.tk.s);
      ctx.restore();
    }

    const fxLW = Math.max(1.0, 1.3 / this.scale);

    // 3a. Unlinked fixtures (own toggle; distinct muted dashed style)
    if (this.layers.unlinked) {
      for (const u of md.unlinked || []) {
        const isSelU = this.selectedUnlinked && this.selectedUnlinked[0] === u[0] && this.selectedUnlinked[1] === u[1];
        ctx.save();
        ctx.globalAlpha = hasFocus && !isSelU ? 0.4 : 0.8;
        this._drawFixture(ctx, u[0], u[1], u[2], u[3] || 0, u[6], u[7], isSelU ? pal.hiSky : pal.unlinked, fxLW, false, true);
        ctx.restore();
      }
    }

    // 3. Individual Fixture Objects (real AutoCAD block vector geometries!)
    // 3-pn. Panel cabinets (own layer)
    if (this.layers.pn) {
      for (const ldb of md.ldbs || []) {
        ctx.save();
        ctx.globalAlpha = hasFocus ? 0.6 : 0.95;
        this._drawFixture(ctx, ldb[0], ldb[1], "ldb", ldb[2] || 0, ldb[3], ldb[4], pal.ldb, fxLW * 1.15, true, false);
        ctx.restore();
      }
    }

    // 3-sw. Switches and junction / switch boxes (own layer)
    if (this.layers.sw) {
      drawCat("sw", "sw", pal.sym, pal.annFill);
      if (md.syms && md.syms.length) {
        ctx.save();
        ctx.globalAlpha = hasFocus ? DIM : 1;
        for (const s of md.syms) {
          this._drawFixture(ctx, s[0], s[1], s[2], s[3] || 0, s[4], s[5], pal.sym, fxLW, false, false);
        }
        ctx.restore();
      }
    }

    if (this.layers.fixtures) {
      // Luminaires / outlets that are drawn but not circuit-traced
      drawCat("fx", "fixtures", pal.fxN, pal.fxNFill);

      // Linked Circuit Fixtures
      for (const c of md.circuits) {
        const isSel = c.id === this.selectedCktId;
        const isPanelMatch = !this.selectedCktId && !this.selectedZoneId && this.panelFocus && c.panel === this.selectedPanelId;
        const isHov = c.id === hovCktId;
        if (isSel) continue; // Drawn vivid & blinking on top below

        const strokeCol = isHov
          ? pal.hiSky
          : (c.kind === "비상전등" ? pal.fxE : (c.kind === "전열" ? pal.fxP : pal.fxN));
        ctx.save();
        ctx.globalAlpha = hasFocus && !isPanelMatch && !isHov ? DIM : 1;
        for (const fx of c.fx || []) {
          this._drawFixture(ctx, fx[0], fx[1], fx[2], fx[3] || 0, fx[4], fx[5], strokeCol, isHov ? fxLW * 1.35 : fxLW, false, false);
        }
        ctx.restore();
      }
    }

    // 3b. Vertical-riser zone fixtures (separated from floor branch circuits)
    if ((this.layers.zones || this.layers.fixtures) && md.zoneFx?.length) {
      for (const zf of md.zoneFx) {
        const zid = zf[6];
        if (zid === this.selectedZoneId) continue; // Drawn vivid & blinking below
        const z = this.zoneById.get(zid);
        const st = ZONE_PALETTE[z?.kind] || DEFAULT_ZONE_STYLE;
        const isHovZ = zid === hovZoneId;
        ctx.save();
        ctx.globalAlpha = hasFocus && !isHovZ ? 0.35 : 0.92;
        this._drawFixture(ctx, zf[0], zf[1], zf[2], zf[3] || 0, zf[7], zf[8], st.stroke, isHovZ ? fxLW * 1.35 : fxLW, false, false);
        ctx.restore();
      }
    }

    // 4. Fixture-Only Blink/Pulse Highlight Layer (no circuit wire or trace-line highlight!)
    const blink = 0.28 + 0.72 * pulse; // smooth blinking intensity
    const selCkt = this.selectedCktId ? this.cktById.get(this.selectedCktId) : null;
    const selZone = this.selectedZoneId ? this.zoneById.get(this.selectedZoneId) : null;
    if (selCkt) {
      const fxs = selCkt.fx && selCkt.fx.length ? selCkt.fx : [[selCkt.x, selCkt.y, "", 0]];
      const hiCol = selCkt.kind === "비상전등"
        ? (dark ? "#fb7185" : "#e11d48")
        : (selCkt.kind === "전열" ? (dark ? "#2dd4bf" : "#0d9488") : (dark ? "#38bdf8" : "#0284c7"));
      const hiRgb = selCkt.kind === "비상전등"
        ? "244, 63, 94"
        : (selCkt.kind === "전열" ? "20, 184, 166" : "56, 189, 248");
      const selLW = Math.max(1.6, 2.2 / this.scale);

      for (const fx of fxs) {
        // Expanding crisp ripple ring
        const rBase = Math.max(22, 8.5 / this.scale);
        const rRip = rBase + pulse * Math.max(38, 16 / this.scale);
        ctx.save();
        ctx.beginPath();
        ctx.arc(fx[0], fx[1], rRip, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${hiRgb}, ${(0.88 - pulse * 0.72).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.6, 2.2 / this.scale);
        ctx.stroke();

        // Blinking core glow halo
        ctx.beginPath();
        ctx.arc(fx[0], fx[1], Math.max(20, (7 + pulse * 3.5) / this.scale), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${hiRgb}, ${(0.18 + pulse * 0.42).toFixed(3)})`;
        ctx.fill();
        ctx.restore();

        // Vivid blinking fixture symbol
        if (fx[2]) {
          ctx.save();
          ctx.globalAlpha = blink;
          this._drawFixture(ctx, fx[0], fx[1], fx[2], fx[3] || 0, fx[4], fx[5], hiCol, selLW, true, false);
          ctx.restore();
        }
      }
    } else if (selZone) {
      const st = ZONE_PALETTE[selZone.kind] || DEFAULT_ZONE_STYLE;
      const selLW = Math.max(1.5, 2.0 / this.scale);
      for (const zf of md.zoneFx || []) {
        if (zf[6] !== selZone.id) continue;
        const rRip = Math.max(20, 8 / this.scale) + pulse * Math.max(32, 13 / this.scale);
        ctx.save();
        ctx.beginPath();
        ctx.arc(zf[0], zf[1], rRip, 0, Math.PI * 2);
        ctx.strokeStyle = st.stroke;
        ctx.globalAlpha = Math.max(0.15, 0.85 - pulse * 0.65);
        ctx.lineWidth = Math.max(1.4, 1.8 / this.scale);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.globalAlpha = blink;
        this._drawFixture(ctx, zf[0], zf[1], zf[2], zf[3] || 0, zf[7], zf[8], st.stroke, selLW, true, false);
        ctx.restore();
      }
    } else if (this.panelFocus && this.selectedPanelId) {
      const selLW = Math.max(1.4, 1.8 / this.scale);
      for (const c of md.circuits) {
        if (c.panel !== this.selectedPanelId) continue;
        const col = c.kind === "비상전등" ? pal.fxE : (c.kind === "전열" ? pal.fxP : pal.fxN);
        for (const fx of c.fx || []) {
          ctx.save();
          ctx.globalAlpha = blink;
          this._drawFixture(ctx, fx[0], fx[1], fx[2], fx[3] || 0, fx[4], fx[5], col, selLW, true, false);
          ctx.restore();
        }
      }
    } else if (this.selectedUnlinked) {
      const u = this.selectedUnlinked;
      const rRip = Math.max(26, 10 / this.scale) + pulse * Math.max(32, 14 / this.scale);
      ctx.save();
      ctx.beginPath();
      ctx.arc(u[0], u[1], rRip, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(148, 163, 184, ${(0.75 - pulse * 0.6).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.4, 1.8 / this.scale);
      ctx.setLineDash([5 / this.scale, 4 / this.scale]);
      ctx.stroke();
      ctx.restore();
    }

    // 4e. Original CAD texts at their drawn position, size and rotation: circuit names beside
    // each fixture, switch letters, control numbers, room / panel names ...
    this._drawCadTexts(ctx, pal, hasFocus);

    ctx.restore(); // Back to crisp screen-pixel coordinates for labels!

    // 5. Collision-Free Screen-Space Circuit & Panel Labels (0 overlaps at every zoom!)
    this.visibleLabels = [];
    this._drawLabels(ctx, pal, dark, hasFocus, pulse);

    const shownCkts = this.visibleLabels.filter((l) => l.type === "ckt").length;
    const zPct = Math.round(this.getZoomFactor() * 100);
    const vKey = `${zPct}:${shownCkts}:${this.layers.labels}:${this._cktTextsReadable()}`;
    if (vKey !== this._lastViewKey) {
      this._lastViewKey = vKey;
      this._notifyView();
    }
  }

  /** True once the original per-fixture circuit-name texts are comfortably readable. */
  _cktTextsReadable() {
    return this.layers.labels && this.cktTextH * this.scale * FONT_K >= 6.5;
  }

  /** World-space pass (ctx already carries the pan/zoom transform). */
  _drawCadTexts(ctx, pal, hasFocus) {
    const showCkt = this.layers.labels;
    const showOther = this.layers.text;
    const showPanel = this.layers.pn;
    if ((!showCkt && !showOther && !showPanel) || !this.texts.length) return;
    const minH = MIN_TEXT_PX / (this.scale * FONT_K);
    const texts = this.texts;
    // Binary search the first text tall enough to be legible (texts are sorted by height).
    let lo = 0;
    let hi = texts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (texts[mid][2] < minH) lo = mid + 1; else hi = mid;
    }
    if (lo >= texts.length) return;

    const wx0 = -this.offsetX / this.scale;
    const wy0 = -this.offsetY / this.scale;
    const wx1 = wx0 + this.viewW / this.scale;
    const wy1 = wy0 + this.viewH / this.scale;
    let fontH = -1;
    ctx.save();
    for (let i = lo; i < texts.length; i++) {
      const t = texts[i];
      const h = t[2];
      const cls = t[4] || 0;
      if (cls === 1 ? !showCkt : cls === 2 ? !showPanel : !showOther) continue;
      const m = h * (t[3].length + 2);
      if (t[0] < wx0 - m || t[0] > wx1 + m || t[1] < wy0 - m || t[1] > wy1 + m) continue;
      if (h !== fontH) {
        ctx.font = `${h * FONT_K}px ${CAD_FONT}`;
        fontH = h;
      }
      let color = pal.text;
      let alpha = hasFocus ? 0.5 : 1;
      if (cls === 1) {
        const c = this.cktById.get(t[3]);
        if (c) {
          const isSel = c.id === this.selectedCktId;
          const isHov = this.hovered?.type === "ckt" && this.hovered.id === c.id;
          color = isSel || isHov ? pal.hiSky : (c.kind === "비상전등" ? pal.fxE : (c.kind === "전열" ? pal.fxP : pal.fxN));
          if (isSel || isHov) alpha = 1;
        }
      }
      const al = t[6] || 0;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.textAlign = H_ALIGN[al % 3];
      ctx.textBaseline = V_ALIGN[Math.floor(al / 3)] || "alphabetic";
      if (t[5]) {
        ctx.save();
        ctx.translate(t[0], t[1]);
        ctx.rotate((t[5] * Math.PI) / 180);
        ctx.fillText(t[3], 0, 0);
        ctx.restore();
      } else {
        ctx.fillText(t[3], t[0], t[1]);
      }
    }
    ctx.restore();
  }

  _drawLabels(ctx, pal, dark, hasFocus, pulse) {
    const md = this.floor[this.mode];
    const items = [];

    // Always include active selected circuit & hit panel even if labels toggle is off
    const showAll = this.layers.labels;
    const showPanels = this.layers.pn;
    // Zoomed in far enough to read the original CAD circuit names: the summary badges would
    // only cover the drawing, so keep just the selected circuit's badge.
    const cadNames = this._cktTextsReadable();

    for (const p of this.floor.panels || []) {
      if (p.x == null || p.y == null || p.floorCode !== this.floor.code) continue;
      const isHit = this.panelFocus && p.id === this.selectedPanelId;
      if ((!showPanels || !showAll) && !isHit) continue;
      const sx = p.x * this.scale + this.offsetX;
      const sy = p.y * this.scale + this.offsetY;
      if (sx < -60 || sx > this.viewW + 60 || sy < -30 || sy > this.viewH + 30) continue;
      items.push({
        type: "panel", id: p.id, obj: p, text: p.name, sx, sy,
        prio: isHit ? 4 : 2, isHit, isEmerg: p.kind === "비상",
      });
    }

    for (const c of md.circuits) {
      const isSel = c.id === this.selectedCktId;
      const isPanelMatch = !this.selectedCktId && this.panelFocus && c.panel === this.selectedPanelId;
      const isHov = this.hovered?.type === "ckt" && this.hovered.id === c.id;
      if ((!showAll || cadNames) && !isSel) continue;
      const sx = c.x * this.scale + this.offsetX;
      const sy = c.y * this.scale + this.offsetY;
      if (sx < -60 || sx > this.viewW + 60 || sy < -30 || sy > this.viewH + 30) continue;
      items.push({
        type: "ckt", id: c.id, obj: c, text: c.id, sx, sy,
        prio: isSel ? 5 : isHov ? 3 : isPanelMatch ? 2.5 : 1,
        weight: c.n || 0,
        isSel, isPanelMatch, isHov,
        kind: c.kind,
      });
    }

    items.sort((a, b) => (b.prio - a.prio) || ((b.weight || 0) - (a.weight || 0)));

    const placed = [];
    const pad = 3;
    const nudges = [[0, 0], [0, -16], [0, 16], [26, 0], [-26, 0]];
    const fits = (x, y, w, h) => {
      for (const b of placed) {
        if (!(x + w + pad <= b.x || b.x + b.w + pad <= x || y + h + pad <= b.y || b.y + b.h + pad <= y)) return false;
      }
      return true;
    };

    const isMob = this.viewW < 600;
    const cktFont = `700 ${isMob ? 9 : 10}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
    const pnlFont = `700 ${isMob ? 9.5 : 10.5}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;

    for (const it of items) {
      ctx.font = it.type === "panel" ? pnlFont : cktFont;
      const tw = ctx.measureText(it.text).width;
      const bw = Math.ceil(tw + (it.type === "panel" ? 10 : 8));
      const bh = it.type === "panel" ? 17 : 15;
      const mustShow = it.isSel || it.isHit;

      let chosen = null;
      for (const [nx, ny] of nudges) {
        const bx = Math.round(it.sx - bw / 2 + nx);
        const by = Math.round(it.sy - bh / 2 + ny);
        if (mustShow || fits(bx, by, bw, bh)) {
          chosen = { x: bx, y: by, w: bw, h: bh };
          break;
        }
      }
      if (!chosen) continue;
      placed.push(chosen);
      this.visibleLabels.push({ type: it.type, id: it.id, obj: it.obj, ...chosen });

      // Paint badge
      ctx.save();
      const dimmed = hasFocus && !it.isSel && !it.isHit && !it.isPanelMatch && !it.isHov;
      if (dimmed) ctx.globalAlpha = 0.34;

      drawRoundedRect(ctx, chosen.x, chosen.y, chosen.w, chosen.h, it.type === "panel" ? 4 : 3.5);
      if (it.isSel) {
        ctx.shadowColor = "rgba(56, 189, 248, 0.45)";
        ctx.shadowBlur = 6 + pulse * 6;
        ctx.fillStyle = pal.selBg;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = pal.selTx;
      } else if (it.isHit) {
        ctx.shadowColor = "rgba(16, 185, 129, 0.4)";
        ctx.shadowBlur = 6 + pulse * 5;
        ctx.fillStyle = pal.hiGreenFill;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = "#34d399";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
      } else if (it.type === "panel") {
        ctx.fillStyle = pal.panelBg;
        ctx.fill();
        ctx.strokeStyle = it.isEmerg ? pal.panelBdE : pal.panelBd;
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.fillStyle = it.isEmerg ? pal.panelTxE : pal.panelTx;
      } else {
        const isEm = it.kind === "비상전등";
        const isPw = it.kind === "전열";
        ctx.fillStyle = it.isHov
          ? pal.selBg
          : (isEm ? pal.badgeBgE : (isPw ? pal.badgeBgP : pal.badgeBgN));
        ctx.fill();
        ctx.strokeStyle = it.isHov
          ? "#38bdf8"
          : (isEm ? pal.badgeBdE : (isPw ? pal.badgeBdP : pal.badgeBdN));
        ctx.lineWidth = it.isHov ? 1.4 : 1;
        ctx.stroke();
        ctx.fillStyle = it.isHov
          ? pal.selTx
          : (isEm ? pal.badgeTxE : (isPw ? pal.badgeTxP : pal.badgeTxN));
      }

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(it.text, chosen.x + chosen.w / 2, chosen.y + chosen.h / 2 + 0.5);
      ctx.restore();
    }
  }

  destroy() {
    this._stopPulse();
    if (this._renderRaf) cancelAnimationFrame(this._renderRaf);
    this._ro?.disconnect();
    this._mo?.disconnect();
  }
}
