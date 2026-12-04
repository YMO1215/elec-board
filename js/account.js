// Login screen, "내 계정" sheet (password, logout) and account management for the 최고 관리자.
// The server (api/auth, lib/auth.js) decides everything; this file only asks and shows.
import { h } from "./dom.js";
import { icon } from "./icons.js";
import { animateClose, wireDialog } from "./motion.js";
import { minutesText } from "./idle.js";

const MIN_PASSWORD = 4; // = lib/auth.js
const MAX_SESSION_MIN = 365 * 24 * 60; // = lib/auth.js
const SESSION_CHOICES = [10, 30, 60, 480, 1440, 10080, 43200]; // 10분 30분 1시간 8시간 1일 7일 30일

async function api(action, { method = "POST", body } = {}) {
  const res = await fetch(`api/auth?action=${action}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    credentials: "same-origin",
  });
  let json = {};
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
}

/**
 * Before the board shows anything: the signed-in account, or the login screen until someone signs in.
 * Resolves null when the server has no shared storage / cannot be reached (the app then runs on this device only,
 * exactly as before logins existed).
 */
export async function ensureLogin() {
  const unlock = () => document.body.classList.remove("is-locked");
  let r;
  try { r = await api("me", { method: "GET" }); } catch { unlock(); return null; } // offline
  if (r.status === 200) { unlock(); return r.json.user; }
  if (r.status !== 401) { unlock(); return null; } // 503 not configured / 404 old deploy / storage error
  return showLogin();
}

function brandMark() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", "M9.5 2L4 9h4.2L6.5 14 12 7H7.8L9.5 2z");
  svg.append(path);
  return h("span", { class: "app-mark", "aria-hidden": "true" }, svg);
}

/** Full-screen login card. Resolves with the account once the server accepts. */
export function showLogin({ message = "" } = {}) {
  document.body.classList.add("is-locked");
  return new Promise((resolve) => {
    const err = h("p", { class: "login-error", role: "alert" }, message);
    const user = h("input", { class: "contact-input login-input", name: "username", autocomplete: "username", autocapitalize: "off", spellcheck: "false", placeholder: "아이디", "aria-label": "아이디", required: true });
    const pass = h("input", { class: "contact-input login-input", name: "password", type: "password", autocomplete: "current-password", placeholder: "비밀번호", "aria-label": "비밀번호", required: true });
    const eyeBtn = h("button", {
      class: "pw-toggle", type: "button", "aria-label": "비밀번호 보기", "aria-pressed": "false",
      onClick: () => {
        const show = pass.type === "password";
        pass.type = show ? "text" : "password";
        eyeBtn.setAttribute("aria-pressed", String(show));
        eyeBtn.setAttribute("aria-label", show ? "비밀번호 숨기기" : "비밀번호 보기");
        eyeBtn.replaceChildren(icon(show ? "eye-off" : "eye", 18));
        pass.focus({ preventScroll: true });
      },
    }, icon("eye", 18));
    const passWrap = h("div", { class: "pw-field" }, pass, eyeBtn);
    const submit = h("button", { class: "login-submit", type: "submit" }, "로그인");
    const form = h("form", { class: "login-card", novalidate: true },
      h("p", { class: "login-brand" }, brandMark(), "업무 보드"),
      h("h1", { class: "login-title" }, "로그인"),
      user, passWrap, err, submit);
    const screen = h("div", { class: "login-screen" }, form);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!user.value.trim() || !pass.value) { err.textContent = "아이디와 비밀번호를 입력하세요."; return; }
      submit.disabled = true;
      submit.textContent = "확인 중…";
      let r;
      try { r = await api("login", { body: { username: user.value, password: pass.value } }); } catch { r = { status: 0, json: { message: "서버에 연결하지 못했어요. 인터넷 연결을 확인하세요." } }; }
      submit.disabled = false;
      submit.textContent = "로그인";
      if (r.status === 200) {
        screen.remove();
        document.body.classList.remove("is-locked");
        resolve(r.json.user);
        return;
      }
      err.textContent = r.json.message || "로그인하지 못했어요.";
      pass.select();
    });
    document.body.append(screen);
    (user.value ? pass : user).focus();
  });
}

/** Renew the session cookie while the board is in use. Resolves false when the session has already ended. */
export async function renewSession() {
  const r = await api("me", { method: "GET" }); // throws offline: the caller tries again later
  return r.status !== 401;
}

export async function logout() {
  try { await api("logout"); } catch { /* the cookie goes anyway on the next 401 */ }
}

// ---------------------------------------------------------------- 내 계정 sheet

/**
 * me: the signed-in account. onChange(me) after the password / name changed; onLogout() after logging out.
 */
export function openAccount(me, {
  onChange = () => {}, onLogout = () => {}, toast = () => {},
  people = () => [], removePerson = () => {}, restorePerson = () => {},
} = {}) {
  const dialog = h("dialog", { class: "cal account", "aria-label": "내 계정" });
  wireDialog(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  const inner = h("div", { class: "cal-inner" });
  dialog.append(inner);

  let users = null; // 최고 관리자: the account list once loaded
  let adding = false;
  let customSessionFor = null; // user id currently editing custom 로그인 유지 duration inline
  let pwOpen = Boolean(me.defaultPw); // 비밀번호 변경: folded unless the default password is still in use

  function paint() {
    // replaceChildren() (unlike h()) turns null into the text "null": leave the missing parts out instead
    inner.replaceChildren(...[
      h("header", { class: "cal-head modal-head" },
        h("h2", { class: "cal-title" }, "내 계정"),
        h("button", { class: "icon-btn is-lg", type: "button", "aria-label": "닫기", onClick: () => animateClose(dialog) }, icon("x"))),
      h("div", { class: "acct-me" },
        h("span", { class: "acct-avatar", "aria-hidden": "true" }, (me.name || me.username).slice(0, 1)),
        h("div", { class: "acct-me-text" }, h("p", { class: "acct-name" }, me.name), h("p", { class: "acct-id" }, `${me.username}${me.admin ? " · 최고 관리자" : ""}`)),
        h("button", { class: "text-btn btn-chip is-danger acct-logout", type: "button", onClick: async () => { await logout(); animateClose(dialog); onLogout(); } }, "로그아웃")),
      me.defaultPw ? h("p", { class: "acct-warn", role: "note" }, "기본 비밀번호(1234)를 쓰고 있어요. 아래에서 바꿔 주세요 — 주소만 알면 누구나 들어올 수 있습니다.") : null,
      passwordForm(),
      ...(me.admin ? [adminSection()].flat() : []), // 계정 관리 (+ 칸 관리 once loaded)
    ].filter(Boolean));
  }

  function passwordForm() {
    const cur = h("input", { class: "contact-input", type: "password", autocomplete: "current-password", placeholder: "현재 비밀번호", "aria-label": "현재 비밀번호" });
    const next = h("input", { class: "contact-input", type: "password", autocomplete: "new-password", placeholder: `새 비밀번호 (${MIN_PASSWORD}자 이상)`, "aria-label": "새 비밀번호" });
    const again = h("input", { class: "contact-input", type: "password", autocomplete: "new-password", placeholder: "새 비밀번호 다시", "aria-label": "새 비밀번호 확인" });
    const msg = h("p", { class: "acct-msg", role: "status" });
    const fields = h("div", { class: "acct-pw-fields", id: "acct-pw-fields", hidden: !pwOpen }, cur, next, again, msg,
      h("button", { class: "login-submit is-small", type: "submit" }, "변경"));
    const toggle = h("button", {
      class: "acct-fold", type: "button", "aria-expanded": String(pwOpen), "aria-controls": "acct-pw-fields",
      onClick: () => { pwOpen = !pwOpen; toggle.setAttribute("aria-expanded", String(pwOpen)); fields.hidden = !pwOpen; if (pwOpen) cur.focus({ preventScroll: true }); },
    }, h("span", {}, "비밀번호 변경"), icon("chevron-down", 18));
    const form = h("form", { class: "acct-block acct-pw" }, h("h3", {}, toggle), fields);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (next.value !== again.value) { msg.textContent = "새 비밀번호 두 칸이 달라요."; return; }
      if (next.value.length < MIN_PASSWORD) { msg.textContent = `새 비밀번호는 ${MIN_PASSWORD}자 이상이어야 해요.`; return; }
      const r = await api("password", { body: { current: cur.value, next: next.value } });
      if (r.status !== 200) { msg.textContent = r.json.message || "바꾸지 못했어요."; return; }
      me = r.json.user;
      onChange(me);
      toast("비밀번호를 바꿨어요. 다른 기기에서는 다시 로그인해야 해요.");
      paint();
    });
    return form;
  }

  function adminSection() {
    const head = h("div", { class: "acct-sec-head" },
      h("h3", {}, "계정 관리", users ? h("span", { class: "count" }, String(users.length)) : null),
      users && !adding
        ? h("button", { class: "acct-add-btn", type: "button", onClick: () => { adding = true; paint(); } }, icon("plus", 14), "계정 추가")
        : null);
    const box = h("section", { class: "acct-block" }, head);
    if (!users) {
      box.append(h("p", { class: "acct-msg" }, "불러오는 중…"));
      api("users", { method: "GET" }).then((r) => { users = r.status === 200 ? r.json.users : []; paint(); });
      return box;
    }
    if (adding) box.append(addForm());
    box.append(h("ul", { class: "acct-list" }, users.map((u) => h("li", { class: "acct-row" },
      h("div", { class: "acct-who" },
        h("b", {}, u.name),
        h("span", { class: "acct-uname mono" }, u.username),
        u.admin ? h("i", { class: "acct-badge" }, "관리자") : null),
      h("div", { class: "acct-grid" }, ...lanePicker(u), ...journalSwitch(u), ...sessionPicker(u)),
      h("div", { class: "acct-actions" },
        h("button", { class: "acct-act", type: "button", onClick: () => changeId(u) }, "아이디"),
        h("button", { class: "acct-act", type: "button", onClick: () => rename(u) }, "이름"),
        h("button", { class: "acct-act", type: "button", onClick: () => resetPassword(u) }, "비번 초기화"),
        u.id !== me.id ? h("button", { class: "acct-act", type: "button", onClick: () => update(u, { admin: !u.admin }, u.admin ? "일반 계정으로 바꿨어요" : "최고 관리자로 지정했어요") }, u.admin ? "관리자 해제" : "관리자 지정") : null,
        u.id !== me.id ? h("button", { class: "acct-act is-danger", type: "button", onClick: (e) => remove(u, e.currentTarget) }, "삭제") : null)))));
    return [box, laneSection()];
  }

  /** Which person lanes this account sees. Unset = default: 최고 관리자 all, others the lane with their name. */
  function lanePicker(u) {
    const active = people().filter((p) => !p.removed);
    const byName = active.filter((p) => p.name === u.name).map((p) => p.id);
    const effective = Array.isArray(u.lanes) ? u.lanes : u.admin ? active.map((p) => p.id) : byName.length ? byName : active.map((p) => p.id);
    const set = (lanes) => update(u, { lanes }, "보이는 칸을 바꿨어요" + (u.id === me.id ? "" : " — 그 사람이 앱을 다시 열면 적용돼요"));
    return [h("span", { class: "acct-lanes-label" }, "보이는 칸"), h("div", { class: "acct-lanes", role: "group", "aria-label": `${u.name}에게 보이는 칸` },
      active.map((p) => {
        const on = effective.includes(p.id);
        return h("button", {
          class: `acct-lane ${p.id}`, type: "button", "aria-pressed": String(on),
          onClick: () => set(on ? effective.filter((x) => x !== p.id) : active.map((x) => x.id).filter((x) => x === p.id || effective.includes(x))),
        }, p.name);
      }),
      Array.isArray(u.lanes)
        ? h("button", { class: "acct-link", type: "button", onClick: () => set(null) }, "기본")
        : h("span", { class: "acct-lanes-default" }, u.admin ? "기본: 전체" : byName.length ? "기본: 본인" : "기본: 전체"))];
  }

  /**
   * 로그인 유지 시간: custom V2 hairline dropdown (avoids ugly OS-native <select> popups).
   */
  let openMenu = null;
  const closeMenu = () => { openMenu?.remove(); openMenu = null; };
  dialog.addEventListener("close", closeMenu);
  dialog.addEventListener("scroll", closeMenu, { passive: true });
  inner.addEventListener("scroll", closeMenu, { passive: true });

  function sessionPicker(u) {
    const cur = Number.isInteger(u.sessionMin) ? u.sessionMin : null;
    const set = (sessionMin, label) => {
      customSessionFor = null;
      return update(u, { sessionMin }, `${u.name}의 로그인 유지 시간을 ${label}${label.endsWith("일") ? "로" : "으로"} 바꿨어요` + (u.id === me.id ? "" : " — 그 사람은 다시 로그인하면 적용돼요"));
    };
    const choices = SESSION_CHOICES.includes(cur) || cur === null ? SESSION_CHOICES : [...SESSION_CHOICES, cur].sort((a, b) => a - b);

    if (customSessionFor === u.id) {
      const inp = h("input", {
        class: "acct-custom-input mono", type: "text", inputmode: "numeric", autocomplete: "off",
        placeholder: "예: 90", value: cur ? String(cur) : "", "aria-label": `${u.name} 로그인 유지 시간 (분)`,
      });
      const hint = h("p", { class: "acct-custom-hint" });
      const syncHint = () => {
        const raw = inp.value.trim();
        hint.classList.remove("is-err");
        if (!raw) { hint.textContent = "분 단위 입력 (1 ~ 525,600분 · 최대 1년)"; return; }
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 1 || n > MAX_SESSION_MIN) {
          hint.classList.add("is-err");
          hint.textContent = `1 ~ ${MAX_SESSION_MIN.toLocaleString("ko-KR")} 사이의 정수(분)를 입력하세요.`;
          return;
        }
        hint.textContent = `적용 시: ${minutesText(n)}`;
      };
      syncHint();
      inp.addEventListener("input", () => { inp.value = inp.value.replace(/\D/g, ""); syncHint(); });
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") { ev.stopPropagation(); customSessionFor = null; paint(); }
      });
      const form = h("form", { class: "acct-custom-form" },
        h("div", { class: "acct-custom-row" },
          h("span", { class: "acct-custom-box" }, inp, h("span", { class: "acct-custom-unit" }, "분")),
          h("button", { class: "acct-custom-save", type: "submit" }, "적용"),
          h("button", { class: "acct-act", type: "button", onClick: () => { customSessionFor = null; paint(); } }, "취소")),
        hint);
      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const n = Number(inp.value.trim());
        if (!Number.isInteger(n) || n < 1 || n > MAX_SESSION_MIN) { syncHint(); inp.focus(); return; }
        set(n, minutesText(n));
      });
      queueMicrotask(() => { inp.focus(); inp.select(); });
      return [h("span", { class: "acct-lanes-label" }, "로그인 유지"), form];
    }

    const custom = () => { customSessionFor = u.id; paint(); };
    const defLabel = u.admin ? "기본 (10분)" : "기본 (30일)";
    const currentText = cur === null ? defLabel : minutesText(cur);

    const trigger = h("button", {
      class: "acct-dd-btn", type: "button", "aria-haspopup": "listbox", "aria-expanded": "false",
      "aria-label": `${u.name}의 로그인 유지 시간: ${currentText}`,
      onClick: (e) => {
        e.stopPropagation();
        if (openMenu && openMenu._for === trigger) { closeMenu(); trigger.setAttribute("aria-expanded", "false"); return; }
        closeMenu();
        const item = (label, active, onPick, sub = "") => h("button", {
          class: `acct-dd-item${active ? " is-active" : ""}`, type: "button", role: "option", "aria-selected": String(active),
          onClick: () => { closeMenu(); onPick(); },
        }, h("span", { class: "acct-dd-lbl" }, label, sub ? h("small", {}, sub) : null),
        active ? icon("check", 14) : null);

        const menu = h("div", { class: "acct-dd-menu", role: "listbox", "aria-label": "로그인 유지 시간 선택" },
          item(u.admin ? "기본" : "기본", cur === null, () => (cur === null ? null : set(null, "기본")), u.admin ? "10분 미사용" : "30일"),
          h("div", { class: "acct-dd-sep", role: "separator" }),
          ...choices.map((m) => item(minutesText(m), cur === m, () => (cur === m ? null : set(m, minutesText(m))))),
          h("div", { class: "acct-dd-sep", role: "separator" }),
          item("직접 입력…", false, custom));

        menu._for = trigger;
        openMenu = menu;
        trigger.setAttribute("aria-expanded", "true");
        dialog.append(menu);

        // Position cleanly right below (or above if near viewport bottom)
        const r = trigger.getBoundingClientRect();
        const mh = menu.offsetHeight || 240;
        const mw = Math.max(menu.offsetWidth || 168, r.width);
        const top = r.bottom + 4 + mh <= window.innerHeight - 12 ? r.bottom + 4 : Math.max(12, r.top - mh - 4);
        const left = Math.min(r.left, window.innerWidth - mw - 12);
        menu.style.top = `${Math.round(top)}px`;
        menu.style.left = `${Math.round(Math.max(12, left))}px`;
        menu.style.minWidth = `${Math.round(mw)}px`;

        const dismiss = (ev) => {
          if (menu.contains(ev.target) || trigger.contains(ev.target)) return;
          closeMenu();
          trigger.setAttribute("aria-expanded", "false");
          document.removeEventListener("pointerdown", dismiss, true);
          document.removeEventListener("keydown", onKey, true);
        };
        const onKey = (ev) => {
          if (ev.key !== "Escape") return;
          ev.stopPropagation();
          closeMenu();
          trigger.setAttribute("aria-expanded", "false");
          trigger.focus();
          document.removeEventListener("pointerdown", dismiss, true);
          document.removeEventListener("keydown", onKey, true);
        };
        document.addEventListener("pointerdown", dismiss, true);
        document.addEventListener("keydown", onKey, true);
      },
    }, h("span", {}, currentText), icon("chevron-down", 13));

    return [h("span", { class: "acct-lanes-label" }, "로그인 유지"), h("div", { class: "acct-lanes" }, trigger)];
  }

  /** 검침일지 tab (PC only): always for a 최고 관리자, otherwise only when granted here. */
  function journalSwitch(u) {
    const label = h("span", { class: "acct-lanes-label" }, "검침일지");
    if (u.admin) return [label, h("div", { class: "acct-lanes" }, h("span", { class: "acct-lanes-default" }, "항상 허용 · PC"))];
    const on = Boolean(u.journalGranted);
    return [label, h("div", { class: "acct-lanes" },
      h("button", {
        class: "acct-lane acct-journal", type: "button", role: "switch", "aria-checked": String(on), "aria-pressed": String(on),
        onClick: () => update(u, { journal: !on }, on ? `${u.name}의 검침일지 권한을 거뒀어요` : `${u.name}에게 검침일지를 열었어요 — PC에서 앱을 다시 열면 탭이 보여요`),
      }, on ? "허용" : "차단"),
      h("span", { class: "acct-lanes-default" }, "PC 전용"))];
  }

  function changeId(u) {
    const id = window.prompt(`${u.name}의 로그인 아이디 (한글·영문·숫자, 예: ${u.name})`, u.username);
    if (id === null || !id.trim() || id.trim() === u.username) return;
    update(u, { username: id.trim() }, `아이디를 ${id.trim()}(으)로 바꿨어요 — 다음 로그인부터 새 아이디로`);
  }

  function rename(u) {
    const name = window.prompt(`${u.username}의 이름`, u.name);
    if (name === null || !name.trim() || name.trim() === u.name) return;
    update(u, { name: name.trim() }, "이름을 바꿨어요");
  }

  /** 칸 관리: remove a lane (its cards go to the trash) or bring a removed one back. */
  function laneSection() {
    const all = people();
    const activeCount = all.filter((p) => !p.removed).length;
    return h("section", { class: "acct-block" },
      h("div", { class: "acct-sec-head" }, h("h3", {}, "칸 관리"), h("span", { class: "acct-desc" }, "삭제 시 업무는 30일간 휴지통 보관")),
      h("ul", { class: "acct-lane-list" }, all.map((p) => h("li", { class: `acct-lane-row${p.removed ? " is-removed" : ""}` },
        h("div", { class: "acct-who" }, h("span", { class: `avatar ${p.id} sm`, "aria-hidden": "true" }, p.name.slice(0, 1)), h("b", {}, p.name), p.removed ? h("span", { class: "acct-lanes-default" }, "삭제됨") : null),
        h("div", { class: "acct-lane-act" }, p.removed
          ? h("button", { class: "acct-act", type: "button", onClick: () => { restorePerson(p.id); toast(`${p.name} 칸을 되살렸어요 (업무는 휴지통에서 복구)`); paint(); } }, "복구")
          : activeCount > 1
            ? h("button", { class: "acct-act is-danger", type: "button", onClick: (e) => {
              const btn = e.currentTarget;
              if (btn.dataset.confirm !== "1") { btn.dataset.confirm = "1"; btn.classList.add("is-armed"); btn.textContent = "삭제 확인"; setTimeout(() => { if (btn.isConnected) { btn.dataset.confirm = ""; btn.classList.remove("is-armed"); btn.textContent = "삭제"; } }, 3000); return; }
              removePerson(p.id); toast(`${p.name} 칸을 지웠어요 — 업무는 휴지통에 있어요`); paint();
            } }, "삭제")
            : null)))));
  }

  function addForm() {
    const id = h("input", { class: "contact-input", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "아이디 (한글·영문·숫자, 예: 이강현)", "aria-label": "아이디" });
    const name = h("input", { class: "contact-input", autocomplete: "off", placeholder: "이름", "aria-label": "이름" });
    const pw = h("input", { class: "contact-input", type: "password", autocomplete: "new-password", placeholder: `비밀번호 (${MIN_PASSWORD}자 이상)`, "aria-label": "비밀번호" });
    const admin = h("input", { type: "checkbox" });
    const msg = h("p", { class: "acct-msg", role: "status" });
    const form = h("form", { class: "acct-add-form" }, id, name, pw,
      h("label", { class: "acct-check" }, admin, "최고 관리자로 만들기"), msg,
      h("div", { class: "acct-form-actions" },
        h("button", { class: "text-btn", type: "button", onClick: () => { adding = false; paint(); } }, "취소"),
        h("button", { class: "login-submit is-small", type: "submit" }, "추가")));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const r = await api("add", { body: { username: id.value, name: name.value, password: pw.value, admin: admin.checked } });
      if (r.status !== 200) { msg.textContent = r.json.message || "추가하지 못했어요."; return; }
      users = r.json.users;
      adding = false;
      toast(`${r.json.user.name}(${r.json.user.username}) 계정을 만들었어요`);
      paint();
    });
    queueMicrotask(() => id.focus());
    return form;
  }

  async function update(u, change, done) {
    const r = await api("update", { body: { id: u.id, ...change } });
    if (r.status !== 200) { toast(r.json.message || "바꾸지 못했어요."); return; }
    users = r.json.users;
    if (r.json.user?.id === me.id) { me = r.json.user; onChange(me); } // own lanes / name: the board follows at once
    toast(done);
    paint();
  }

  function resetPassword(u) {
    const pw = window.prompt(`${u.name}(${u.username})의 새 비밀번호 (${MIN_PASSWORD}자 이상)`);
    if (pw === null) return;
    if (pw.length < MIN_PASSWORD) { toast(`비밀번호는 ${MIN_PASSWORD}자 이상이어야 해요.`); return; }
    update(u, { password: pw }, `${u.name}의 비밀번호를 바꿨어요`);
  }

  async function remove(u, btn) {
    if (btn.dataset.confirm !== "1") { // two taps, like the trash
      btn.dataset.confirm = "1";
      btn.classList.add("is-armed");
      btn.textContent = "삭제 확인";
      setTimeout(() => { if (btn.isConnected) { btn.dataset.confirm = ""; btn.classList.remove("is-armed"); btn.textContent = "삭제"; } }, 3000);
      return;
    }
    const r = await api("delete", { body: { id: u.id } });
    if (r.status !== 200) { toast(r.json.message || "지우지 못했어요."); return; }
    users = r.json.users;
    toast(`${u.name}(${u.username}) 계정을 지웠어요`);
    paint();
  }

  paint();
  document.body.append(dialog);
  dialog.showModal();
}
