// Shared board storage: one JSON document + a version number.
// Writes are compare-and-set on the version, so two people saving at the
// same moment cannot silently overwrite each other (the loser gets 409 and
// re-applies their change on top of the latest board).
import { parse } from "../js/store.js";

export const KEY_VERSION = "board:version";
export const KEY_STATE = "board:state";
export const MAX_TASKS = 1000;
export const MAX_BODY_BYTES = 256 * 1024;

// KEYS[1]=version KEYS[2]=state ARGV[1]=expected version ARGV[2]=new state JSON
const CAS_SCRIPT = `
local v = tonumber(redis.call('GET', KEYS[1]) or '0')
if v ~= tonumber(ARGV[1]) then
  return {0, v, redis.call('GET', KEYS[2]) or ''}
end
redis.call('SET', KEYS[2], ARGV[2])
v = redis.call('INCR', KEYS[1])
return {1, v, ''}
`;

export function memoryStore() {
  let version = 0;
  let state = null;
  const kv = new Map(); // key -> { value, until }
  const live = (k) => { const e = kv.get(k); if (e && e.until && e.until < Date.now()) { kv.delete(k); return null; } return e ?? null; };
  return {
    async version() { return version; },
    async read() { return { version, state }; },
    async cas(expected, next) {
      if (expected !== version) return { ok: false, version, state };
      version += 1;
      state = next;
      return { ok: true, version, state };
    },
    // small key/value helpers (accounts, login lockouts)
    async get(k) { return live(k)?.value ?? null; },
    async set(k, value, ttlSec = 0) { kv.set(k, { value: String(value), until: ttlSec ? Date.now() + ttlSec * 1000 : 0 }); },
    async incr(k, ttlSec = 0) {
      const e = live(k);
      const n = Number(e?.value ?? 0) + 1;
      kv.set(k, { value: String(n), until: e?.until || (ttlSec ? Date.now() + ttlSec * 1000 : 0) });
      return n;
    },
    async del(k) { kv.delete(k); },
  };
}

/** Upstash Redis over its REST API (what Vercel's Redis integration provides). */
export function redisStore(url, token, fetchImpl = fetch) {
  const cmd = async (args) => {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(`redis: ${data.error || res.status}`);
    return data.result;
  };
  return {
    async version() { return Number((await cmd(["GET", KEY_VERSION])) ?? 0); },
    async read() {
      const [v, s] = await cmd(["MGET", KEY_VERSION, KEY_STATE]);
      return { version: Number(v ?? 0), state: s ? JSON.parse(s) : null };
    },
    async cas(expected, next) {
      const [ok, v, current] = await cmd(["EVAL", CAS_SCRIPT, "2", KEY_VERSION, KEY_STATE, String(expected), JSON.stringify(next)]);
      return ok === 1
        ? { ok: true, version: Number(v), state: next }
        : { ok: false, version: Number(v), state: current ? JSON.parse(current) : null };
    },
    async get(k) { return (await cmd(["GET", k])) ?? null; },
    async set(k, value, ttlSec = 0) { await cmd(ttlSec ? ["SET", k, String(value), "EX", String(ttlSec)] : ["SET", k, String(value)]); },
    async incr(k, ttlSec = 0) {
      const n = Number(await cmd(["INCR", k]));
      if (ttlSec && n === 1) await cmd(["EXPIRE", k, String(ttlSec)]); // the window starts at the first failure
      return n;
    },
    async del(k) { await cmd(["DEL", k]); },
  };
}

/** Plain Redis over TCP (REDIS_URL / KV_URL style). The client is reused across warm invocations. */
export function tcpRedisStore(redisUrl) {
  let clientPromise = null;
  const client = () => {
    if (!clientPromise) {
      clientPromise = import("redis").then(async ({ createClient }) => {
        const c = createClient({ url: redisUrl });
        c.on("error", () => {}); // surfaced per command instead of crashing the function
        await c.connect();
        return c;
      }).catch((err) => { clientPromise = null; throw err; });
    }
    return clientPromise;
  };
  return {
    async version() { return Number((await (await client()).get(KEY_VERSION)) ?? 0); },
    async read() {
      const [v, s] = await (await client()).mGet([KEY_VERSION, KEY_STATE]);
      return { version: Number(v ?? 0), state: s ? JSON.parse(s) : null };
    },
    async cas(expected, next) {
      const [ok, v, current] = await (await client()).eval(CAS_SCRIPT, {
        keys: [KEY_VERSION, KEY_STATE], arguments: [String(expected), JSON.stringify(next)],
      });
      return Number(ok) === 1
        ? { ok: true, version: Number(v), state: next }
        : { ok: false, version: Number(v), state: current ? JSON.parse(current) : null };
    },
    async get(k) { return (await (await client()).get(k)) ?? null; },
    async set(k, value, ttlSec = 0) { await (await client()).set(k, String(value), ttlSec ? { EX: ttlSec } : undefined); },
    async incr(k, ttlSec = 0) {
      const c = await client();
      const n = Number(await c.incr(k));
      if (ttlSec && n === 1) await c.expire(k, ttlSec);
      return n;
    },
    async del(k) { await (await client()).del(k); },
  };
}

/** Pick up whatever the Vercel storage integration injected (any prefix). */
export function redisConfig(env) {
  const names = Object.keys(env);
  for (const [urlSuffix, tokenSuffix] of [["_REST_API_URL", "_REST_API_TOKEN"], ["_REDIS_REST_URL", "_REDIS_REST_TOKEN"]]) {
    for (const name of names.filter((n) => n.endsWith(urlSuffix)).sort((a, b) => a.length - b.length)) {
      const token = env[name.slice(0, -urlSuffix.length) + tokenSuffix];
      if (env[name] && token) return { kind: "rest", url: env[name], token };
    }
  }
  const tcpName = ["REDIS_URL", "KV_URL"].find((n) => env[n])
    || names.find((n) => /(^|_)(REDIS|KV)_URL$/.test(n) && /^rediss?:\/\//.test(env[n] || ""));
  if (tcpName) return { kind: "tcp", url: env[tcpName] };
  return null;
}

export function storeFromEnv(env) {
  const cfg = redisConfig(env);
  if (!cfg) return null;
  return cfg.kind === "rest" ? redisStore(cfg.url, cfg.token) : tcpRedisStore(cfg.url);
}

/** Names (never values) of storage-looking env vars, for diagnosing a missing connection. */
export function storageEnvNames(env) {
  return Object.keys(env).filter((n) => /REDIS|UPSTASH|^KV_|_KV_/.test(n)).sort();
}

/** Framework-free request handling (unit tested). Returns { status, json }. */
export async function handle({ method, query = {}, body }, { store, key = null }) {
  if (!store) return { status: 503, json: { error: "not_configured", message: "공유 저장소가 연결되지 않았습니다." } };
  if (key && query.key !== key) return { status: 401, json: { error: "key_required", message: "보드 링크의 키가 맞지 않습니다." } };
  if (method === "GET") {
    const known = query.v === undefined ? null : Number(query.v);
    if (known !== null && Number.isFinite(known) && known === (await store.version())) {
      return { status: 200, json: { unchanged: true, version: known } };
    }
    const { version, state } = await store.read();
    return { status: 200, json: { version, state: state ? parse(JSON.stringify(state)) : null } };
  }
  if (method === "PUT") {
    if (!body || !Number.isInteger(body.baseVersion) || typeof body.state !== "object" || body.state === null) {
      return { status: 400, json: { error: "bad_request", message: "baseVersion 과 state 가 필요합니다." } };
    }
    if (!Array.isArray(body.state.tasks) || body.state.tasks.length > MAX_TASKS) {
      return { status: 413, json: { error: "too_many_tasks", message: `업무는 ${MAX_TASKS}개까지입니다.` } };
    }
    const clean = parse(JSON.stringify(body.state));
    const result = await store.cas(body.baseVersion, clean);
    return result.ok
      ? { status: 200, json: { version: result.version, state: clean } }
      : { status: 409, json: { error: "version_conflict", version: result.version, state: result.state } };
  }
  return { status: 405, json: { error: "method_not_allowed" } };
}
