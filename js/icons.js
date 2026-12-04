// One rounded SVG icon set (stroke 2, round caps/joins) so every glyph has the same weight.
const NS = "http://www.w3.org/2000/svg";

const PATHS = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  x: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  plus: "M12 5v14M5 12h14",
  "chevron-down": "M6.5 9.5L12 15l5.5-5.5",
  "chevron-left": "M14.5 6.5L9 12l5.5 5.5",
  "chevron-right": "M9.5 6.5L15 12l-5.5 5.5",
  // two opposing arrows: "move to another lane"
  move: "M4 8.5h13M13.5 5l3.5 3.5-3.5 3.5M20 15.5H7M10.5 12l-3.5 3.5 3.5 3.5",
  trash: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10.2 11v5M13.8 11v5",
  comment: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v8a1.5 1.5 0 0 1-1.5 1.5H11l-4.5 3.5V16h-1A1.5 1.5 0 0 1 4 14.5v-8A1.5 1.5 0 0 1 5.5 5z",
  "arrow-up": "M12 18.5V6M6.5 11.5L12 6l5.5 5.5",
  camera: "M4.5 8h2.5l1.5-2.5h7L17 8h2.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-8A1.5 1.5 0 0 1 4.5 8zM15.2 13.2a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 0 1 6.4 0z",
  album: "M5 4.5h14A1.5 1.5 0 0 1 20.5 6v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V6A1.5 1.5 0 0 1 5 4.5zM3.5 16l4.5-4.5 3.2 3.2 3.3-3.7 6 5.5M9.6 9.2a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 0 1 2.6 0z",
  folder: "M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9.5V17A1.5 1.5 0 0 1 19 18.5H5A1.5 1.5 0 0 1 3.5 17V7z",
  download: "M12 4.5v10M7.5 10.5L12 15l4.5-4.5M5 19.5h14",
  // a page with a folded corner: the PDF 문서함
  doc: "M7 3.5h7l4.5 4.5v11a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5zM14 3.5V8h4.5M8.5 13h7M8.5 16.5h5",
  edit: "M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3zM14.5 7.5l3 3",
  restore: "M5 12a7 7 0 1 0 2.1-5M5 4.5V9h4.5",
  // highlighter pen over a line: 구매자 이름 + 형광 표시본
  marker: "M8.5 14.5l7.6-7.6a2.1 2.1 0 0 1 3 3L11.5 17.5M8.5 14.5l3 3M8.5 14.5L6 17v2h3.5l2-1.5M14 20.5h6",
  // a small grid: 영수증 정리 CSV
  table: "M5 4.5h14A1.5 1.5 0 0 1 20.5 6v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V6A1.5 1.5 0 0 1 5 4.5zM3.5 9.5h17M3.5 14.5h17M9.5 9.5v10",
  // magnifier with − / +: PDF viewer zoom
  "zoom-out": "M10.5 4.5a6 6 0 1 1 0 12 6 6 0 0 1 0-12zM15 15l4.5 4.5M8 10.5h5",
  "zoom-in": "M10.5 4.5a6 6 0 1 1 0 12 6 6 0 0 1 0-12zM15 15l4.5 4.5M8 10.5h5M10.5 8v5",
  // clockwise arrow: rotate a PDF page 90°
  rotate: "M19 12a7 7 0 1 1-2.1-5M19 4.5V9h-4.5",
  // sun / crescent: light-dark theme toggle
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  // three dots: more actions of a row
  more: "M6 12h.01M12 12h.01M18 12h.01",
  // two lines joining into one: merge PDFs
  merge: "M6 4.5v3a4.5 4.5 0 0 0 4.5 4.5h3A4.5 4.5 0 0 1 18 16.5v3M18 4.5v3a4.5 4.5 0 0 1-4.5 4.5M9 17l-3 3-3-3",
  // eye / eye-off: password visibility toggle
  eye: "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5-9.5-6.5-9.5-6.5zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "eye-off": "M3 3l18 18M10.6 10.6a2.8 2.8 0 0 0 3.8 3.8M9.9 5.7A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.8 16.8 0 0 1-3.3 4.2M6.4 6.4A16.7 16.7 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.4 0 2.7-.3 3.9-.8",
};

/** Returns a new decorative <svg>. Give the button that holds it an aria-label. */
export function icon(name, size = 18) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("icon", `icon-${name}`);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}

export const ICON_NAMES = Object.keys(PATHS);
