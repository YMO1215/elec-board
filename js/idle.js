// Sign out after some minutes without use (최고 관리자 accounts: me.idleMin, set by lib/auth.js).
// "Use" = a key, click, touch, wheel or scroll in any tab of the board on this browser (tabs share the last-use
// time through localStorage, so working in one tab keeps the others signed in). Background syncing does not count.
// While in use, the server session is renewed (action=me) at most once a minute; it expires idleMin after the last
// renewal, so a closed laptop or a frozen tab is signed out by the server too.

const KEY = "elec-board:last-use";
const EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"];
export const RENEW_MS = 60_000;

/** 10 -> "10분", 60 -> "1시간", 90 -> "90분", 120 -> "2시간", 1440 -> "1일", 43200 -> "30일" (whole hours / days get the bigger unit). */
export function minutesText(min) {
  if (min >= 1440 && min % 1440 === 0) return `${min / 1440}일`;
  if (min >= 60 && min % 60 === 0) return `${min / 60}시간`;
  return `${min}분`;
}

/** ms left before the idle sign-out (0 = now). */
export function idleLeft(lastUse, now, idleMs) {
  return Math.max(0, lastUse + idleMs - now);
}

/** Should the server session be renewed now? (used since the last renewal, and that was RENEW_MS ago) */
export function shouldRenew(lastUse, lastRenew, now, every = RENEW_MS) {
  return lastUse > lastRenew && now - lastRenew >= every;
}

/**
 * Start watching. idleMs: sign-out time; renew(): renew the server session (resolves false when it is already gone);
 * onIdle(): sign out. Returns stop().
 */
export function watchIdle({ idleMs, renew, onIdle, storage = window.localStorage, now = () => Date.now() }) {
  let lastUse = now();
  let lastRenew = now(); // the page just signed in / checked the session
  let fired = false;
  const shared = () => { try { return Number(storage.getItem(KEY)) || 0; } catch { return 0; } };
  const latest = () => Math.max(lastUse, shared());
  let lastWrite = 0;

  function used() {
    lastUse = now();
    if (lastUse - lastWrite > 5_000) { lastWrite = lastUse; try { storage.setItem(KEY, String(lastUse)); } catch { /* private mode */ } }
  }

  async function tick() {
    if (fired) return;
    const t = now();
    const last = latest();
    if (idleLeft(last, t, idleMs) === 0) { fired = true; stop(); onIdle(); return; }
    if (shouldRenew(last, lastRenew, t)) {
      lastRenew = t;
      let alive = true;
      try { alive = await renew(); } catch { /* offline: try again next tick */ }
      if (!alive && !fired) { fired = true; stop(); onIdle(); }
    }
  }

  used();
  for (const e of EVENTS) window.addEventListener(e, used, { capture: true, passive: true });
  const onVisible = () => { if (document.visibilityState === "visible") tick(); }; // back from sleep / another tab
  document.addEventListener("visibilitychange", onVisible);
  const timer = setInterval(tick, 15_000);

  function stop() {
    clearInterval(timer);
    for (const e of EVENTS) window.removeEventListener(e, used, { capture: true });
    document.removeEventListener("visibilitychange", onVisible);
  }
  return stop;
}
