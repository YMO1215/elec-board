# elec-board 검침일지 연동 지침서 (AI 작업용)

> 이 문서는 **elec-board 저장소에서 작업하는 AI(또는 개발자)** 가 읽고 그대로 따라 하도록 쓴 구현 지침입니다.
> 이 파일은 `docs/JOURNAL_SYNC_GUIDE.md` 입니다. PC 쪽(검침일지 프로그램, 비공개 저장소 `sh_elec` 의 `docs/ELEC_BOARD_JOURNAL_GUIDE.md` 와 같은 내용)은 이미 완성되어 있고, 이 문서의 **통신 규칙과 자료 형식은 고정**입니다.
> elec-board 쪽에서 이 규칙에 맞춰 ① 받는 API ② 읽는 API ③ 「검침일지」 화면을 만들면 됩니다.

---

## 0. 한눈에 보기

```
[전기실 PC] 검침일지 프로그램 (Windows, 오프라인에서도 동작)
   │ 인터넷이 연결되면 자동: 직전 3개월 + 이번 달 일지 → zip 1개로 압축
   │ HMAC 서명(JOURNAL_SYNC_KEY) + 3MB 조각으로 나눠 POST
   ▼
[elec-board] POST /api/journal-sync   ← 로그인 없음, 서명으로만 인증 (이 문서 3장)
   │ 조각 → Vercel Blob 임시 저장 → commit 때 합치고 검증 → zip 1개로 Blob 저장
   │ Redis 키 journal:current = 현재 패키지 정보
   ▼
[elec-board] GET /api/journal          ← 로그인 필요 (기존 requireLogin)
   │ 일지 값(JSON) / 인쇄용 화면(HTML) 제공
   ▼
[elec-board 화면] 「검침일지」 탭 (#journal): 달력·일별 값·월 누계·점검결과·인쇄  ※ 읽기 전용
```

- PC가 꺼져 있어도 elec-board 에서는 **마지막으로 올라온 자료**를 볼 수 있습니다.
- 수정은 PC 프로그램에서만 합니다. 수정하면 PC가 자동으로 다시 올립니다(최대 10분 이내, 인터넷 연결 시).
- 인쇄용 HTML 은 PC가 PDF를 만들 때 쓰는 것과 **같은 HTML** 입니다. 브라우저로 인쇄하면 PC의 PDF와 같은 모양(A4 세로)이 나옵니다.

## 1. 작업 목록 (순서대로)

| # | 할 일 | 파일 | 완료 기준 |
|---|---|---|---|
| 1 | 공통 규칙 모듈 | `lib/journal-sync.js` (새 파일) | 4장 코드 + 7장 테스트 통과 |
| 2 | 받는 API | `api/journal-sync.js` (새 파일) | 3장 규칙대로 ping/part/commit 동작 |
| 3 | 읽는 API | `api/journal.js` (새 파일) | 로그인 없으면 401, 있으면 JSON/HTML |
| 4 | 화면 | `js/journalview.js` (새 파일), `js/app.js`, `index.html`, `css/board.css` | 6장 화면 요구사항 |
| 5 | 테스트 | `tests/journal-sync.test.js` (새 파일) | `npm test` 전부 통과 |
| 6 | 문서 | `README.md` 에 「검침일지」 절 추가 | 설정 방법(8장) 포함 |

지켜야 할 것:
- 기존 코드 스타일을 따릅니다: ES 모듈, 순수 규칙은 `lib/`(프레임워크 없음, 의존성 주입으로 테스트), Vercel 함수는 `api/` 에서 얇게.
- 기존 `lib/doc-upload.js`, `api/doc.js`, `lib/guard.js`, `lib/shared-board.js` 를 먼저 읽고 같은 패턴(`{ status, json }` 반환, `readBody`, `requireLogin`, `storeFromEnv`)을 씁니다.
- **이 저장소는 공개(PUBLIC)입니다.** 키·실제 일지 자료·zip 파일을 커밋하지 마세요. 테스트 자료는 테스트 안에서 만든 가짜 값만 씁니다.
- 새 npm 의존성은 추가하지 않습니다(Node 내장 `crypto`, `zlib` 만 사용). Vercel Hobby 함수 개수 한도(12개) 안에 들도록 새 함수는 2개(`api/journal-sync.js`, `api/journal.js`)만 만듭니다.

## 2. 설정 값

| 어디 | 이름 | 값 |
|---|---|---|
| Vercel 환경변수 (Production) | `JOURNAL_SYNC_KEY` | PC의 `설정\원격.json` → `sync.key` 와 **똑같은** 64자 16진수 문자열 |
| PC `설정\원격.json` | `sync.url` | `https://<elec-board 주소>/api/journal-sync` |
| PC `설정\원격.json` | `sync.key` | PC가 처음 실행될 때 자동 생성됨(위 환경변수에 복사) |
| PC `설정\원격.json` | `sync.months` | 3 (직전 3개월 + 이번 달) |

기존에 연결된 Upstash Redis(`storeFromEnv`)와 Vercel Blob(`@vercel/blob`)을 그대로 씁니다. 새 저장소는 필요 없습니다.
`JOURNAL_SYNC_KEY` 가 없으면 받는 API 는 503 을 돌려줍니다.

## 3. 통신 규칙 (PC → elec-board) — 고정

### 3.1 요청 공통

- 메서드: 항상 `POST`
- 주소: `sync.url` 에 쿼리를 붙임 → `/api/journal-sync?op=<op>[&pkg=<패키지ID>][&i=<조각번호>&n=<조각수>]`
- `Content-Type: application/octet-stream` (commit 의 JSON 도 바이트로 보냄 → 서명 검증에 원본 바이트를 그대로 씀)
- 헤더 (Vercel 에서는 소문자로 들어옴):

| 헤더 | 값 |
|---|---|
| `X-Kjil-Time` | 유닉스 시각(초), 예 `1796600000` |
| `X-Kjil-Content-Sha256` | 본문 바이트의 SHA-256 (소문자 16진수 64자). 본문이 비었으면 빈 바이트의 해시 `e3b0c442...b855` |
| `X-Kjil-Sign` | HMAC-SHA256(키 = `JOURNAL_SYNC_KEY` 문자열의 UTF-8 바이트, 메시지 = 아래 정규 문자열) 의 소문자 16진수 |

정규 문자열 (줄바꿈은 `\n` 하나, 끝에 줄바꿈 없음):

```
KJIL1
<op>
<pkg>      ← 없으면 빈 줄
<i>        ← op=part 일 때만 조각번호, 그 외에는 빈 줄
<X-Kjil-Time 값>
<본문 SHA-256>
```

검증 순서 (실패 시 응답):
1. 메서드가 POST 가 아님 → `405 {error:"method_not_allowed"}`
2. 키 미설정 → `503 {error:"not_configured", message:"JOURNAL_SYNC_KEY 가 설정되지 않았습니다."}`
3. 시각 형식 오류 또는 서버 시각과 300초 넘게 차이 → `401 {error:"stale_time", message:"PC 시계를 확인하세요."}`
4. 본문 해시가 헤더와 다름 → `400 {error:"body_hash"}`
5. 서명 불일치(시간 일정 비교 `timingSafeEqual`) → `401 {error:"bad_signature", message:"키가 맞지 않습니다."}`
6. 같은 서명이 15분 안에 다시 옴(재전송) → `409 {error:"replay"}`

모든 응답은 JSON 이고, 오류에는 사람이 읽을 `message` 를 넣습니다(PC가 화면과 로그에 그대로 보여 줌). `Cache-Control: no-store`.

### 3.2 op=ping (연결·키 확인)

- 본문 없음. 응답 `200 {ok:true, current:{packageId, uploadedAt, range, dayCount} | null}`

### 3.3 op=part (조각 올리기)

- 쿼리: `pkg` = 패키지ID(정규식 `^\d{14}-[0-9a-f]{8}$`, 예 `20261204013516-2d728c10`), `i` = 0부터, `n` = 조각 수(1~8)
- 본문: zip 파일의 i번째 조각(최대 3,000,000 바이트, 서버는 3,500,000 바이트 초과 거부 → 413)
- PC는 조각을 **0, 1, …, n-1 순서로 하나씩** 보냅니다(동시에 보내지 않음).
- 서버: Blob `journal/parts/<pkg>/<i>.bin` 에 저장(`addRandomSuffix: true`), Redis `journal:parts:<pkg>` 에 `{ n, "0": url, "1": url, ... }` 를 JSON 으로 저장(TTL 3600초)
- 응답 `200 {ok:true, received:i}`

### 3.4 op=commit (합치고 확정)

- 쿼리: `pkg`
- 본문(UTF-8 JSON 바이트):

```json
{ "format": "kjil-journal/1", "packageId": "20261204013516-2d728c10", "size": 927345,
  "sha256": "<zip 전체 SHA-256>", "parts": 1, "createdAt": "2026-12-04T01:35:16+09:00",
  "range": { "from": "2026-09-01", "to": "2026-12-02", "months": 3 }, "dayCount": 93 }
```

- 서버 처리:
  1. `journal:parts:<pkg>` 를 읽어 0..parts-1 조각 URL 이 모두 있는지 확인(없으면 `400 missing_part`)
  2. 조각을 순서대로 받아 이어 붙이고, 길이 = `size`, SHA-256 = `sha256` 확인(`400 package_hash`)
  3. zip 을 열어 검증(4장 `openPackage`): `manifest.json` 의 `format`·`packageId`, 각 파일의 SHA-256, `journal.json` 형식
  4. zip 전체를 Blob `journal/pkg/<pkg>.zip` 으로 저장(`addRandomSuffix: true`, `contentType: "application/zip"`)
  5. Redis `journal:current` 에 현재 패키지 정보 저장(아래), 이전 패키지 zip 과 조각 파일은 Blob 에서 삭제, `journal:parts:<pkg>` 삭제
- 응답 `200 {ok:true, packageId, dayCount}`

`journal:current` 값(JSON 문자열):

```json
{ "packageId": "...", "url": "<Blob URL>", "size": 927345, "sha256": "...",
  "createdAt": "2026-12-04T01:35:16+09:00", "uploadedAt": "2026-12-03T16:35:20.000Z",
  "range": { "from": "2026-09-01", "to": "2026-12-02", "months": 3 }, "dayCount": 93, "months": ["2026-09", "2026-10", "2026-11", "2026-12"] }
```

### 3.5 PC의 업로드 시점 (참고)

- 인터넷 연결 직후 1회, 이후 10분마다 확인. **바뀐 것이 있을 때만** 올림(일지 기록·설정·양식 수정, 또는 새 날짜가 생김 = 매일 오전 검침시각 이후). 바뀐 것이 없어도 24시간에 한 번은 다시 올림.
- 실패하면 5·10·20·40·60분 간격으로 다시 시도.
- 같은 자료를 여러 번 받아도 문제없어야 합니다(마지막 commit 이 현재 자료).

## 4. 자료 형식 (zip 패키지 `kjil-journal/1`) — 고정

zip(Deflate 압축, 항목 이름 ASCII, zip64 없음)에 들어 있는 파일:

| 항목 | 내용 |
|---|---|
| `manifest.json` | 패키지 정보와 다른 모든 항목의 크기·SHA-256 |
| `journal.json` | 모든 일지 값(아래 스키마) |
| `print/YYYY-MM-DD.html` | 그날 일지의 인쇄용 화면(완전한 HTML 문서, A4 세로, 약 47KB) — 날짜 수만큼 |

### 4.1 manifest.json

```json
{
  "format": "kjil-journal/1",
  "packageId": "20261204013516-2d728c10",
  "createdAt": "2026-12-04T01:35:16+09:00",
  "generator": "sh_elec app/sync.ps1",
  "range": { "from": "2026-09-01", "to": "2026-12-02", "months": 3 },
  "dayCount": 93,
  "months": ["2026-09", "2026-10", "2026-11", "2026-12"],
  "files": [ { "name": "print/2026-09-01.html", "size": 47222, "sha256": "..." }, { "name": "journal.json", "size": 86442, "sha256": "..." } ]
}
```

### 4.2 journal.json (아래 숫자는 설명용 예시이며 실제 값이 아님)

```json
{
  "format": "kjil-journal/1",
  "packageId": "20261204013516-2d728c10",
  "createdAt": "2026-12-04T01:35:16+09:00",
  "range": { "from": "2026-09-01", "to": "2026-12-02", "months": 3 },
  "readingHour": 7,
  "iceStorageIdleKw": 3.1,
  "iceStorageIdleInfo": "자동보정 3.1 kW (…)",
  "registers": [
    { "key": "GM", "system": "일반", "band": "중부하", "label": "일반 중부하", "unit": "kWh" },
    { "key": "GP", "system": "일반", "band": "최대부하", "label": "일반 최대부하", "unit": "kWh" },
    { "key": "GL", "system": "일반", "band": "경부하", "label": "일반 경부하", "unit": "kWh" },
    { "key": "IM", "system": "산업", "band": "중부하", "label": "산업 중부하", "unit": "kWh" },
    { "key": "IP", "system": "산업", "band": "최대부하", "label": "산업 최대부하", "unit": "kWh" },
    { "key": "IL", "system": "산업", "band": "경부하", "label": "산업 경부하", "unit": "kWh" },
    { "key": "SD", "system": "빙축열", "band": "주간", "label": "빙축열 주간", "unit": "kWh" },
    { "key": "SN", "system": "빙축열", "band": "심야", "label": "빙축열 심야", "unit": "kWh" }
  ],
  "checks": ["비상발전기 및 비상시 예비전원 확보여부", "… 6개"],
  "months": [
    { "month": "2026-11", "from": "2026-11-01", "to": "2026-11-30", "dayCount": 30, "daysInMonth": 30, "complete": true,
      "total": { "GM": 100000, "GP": 80000, "GL": 120000, "IM": 30000, "IP": 20000, "IL": 50000, "SD": 1000, "SN": 900 },
      "totalBySystem": { "일반": 300000, "산업": 100000, "빙축열": 1900, "전체": 401900 } }
  ],
  "days": [
    {
      "date": "2026-12-02", "weekday": "수", "holiday": false,
      "status": "saved", "ok": true, "estHours": 0,
      "daily": { "GM": 20000, "GP": 15000, "GL": 24000, "IM": 5000, "IP": 3800, "IL": 9000, "SD": 43.2, "SN": 28.8 },
      "dailyTotal": { "일반": 59000, "산업": 17800, "빙축열": 72, "전체": 76872 },
      "monthToDate": { "GM": 40000, "GP": 30000, "GL": 48000, "IM": 9800, "IP": 7700, "IL": 17400, "SD": 86.4, "SN": 57.6 },
      "monthToDateTotal": { "일반": 118000, "산업": 34900, "빙축열": 144, "전체": 153044 },
      "reading": { "GM": 12345.67, "GP": 8901.23, "GL": 15678.9, "IM": 2345.6, "IP": 1234.5, "IL": 3456.78, "SD": 456.7, "SN": 789.01 },
      "readAt": "2026-12-03 07:00",
      "override": {},
      "inspect": [ { "item": "비상발전기 및 비상시 예비전원 확보여부", "result": "양호", "note": "" } ],
      "generatedAt": "2026-12-04 01:20:01", "editedAt": null, "editedBy": null,
      "print": "print/2026-12-02.html"
    }
  ]
}
```

필드 설명:
- `days` 는 날짜 오름차순, 범위 안의 **모든 날**이 들어 있습니다. 값을 계산할 수 없는 칸은 `null`(화면에는 빈칸).
- 「일지날짜 D」의 값 = (D+1)일 검침시각(`readingHour`, 보통 7시) 지침 기준. 그래서 오늘·어제 날짜는 아직 없을 수 있습니다(`range.to` 가 마지막 날).
- `status`: `edited` = PC에서 사람이 수정함 / `saved` = PC에서 생성해 저장함 / `computed` = 저장 기록 없이 AutoBase 값으로 계산(값은 같은 방식) → 화면에 작은 배지로 구분.
- `ok=false` = 그날 AutoBase 기록이 모자라 일부 칸이 비었을 수 있음. `estHours>0` = 기록 누락 구간을 보간한 시간 수 → 화면에 주의 표시.
- `override` = 사람이 고친 칸만(`{ "GM": 12345 }`). `daily` 에는 이미 반영되어 있음.
- `reading` = **금일 환산지침**(엑셀 일지에 「금일」로 적는 값, 소수 둘째 자리), `readAt` = 그 지침의 시각(일지날짜 다음 날 검침시각). (금일 지침 − 전일 지침) × 배율 = 일일 사용량(같은 기준지침 구간 안에서). 사람이 사용량을 고친 칸(`override`)도 지침은 자동 계산값. 2026-12-04 PC 프로그램부터 들어감 — 없는 패키지(옛 버전)도 받아야 하며 화면에는 「—」.
- `monthToDate` = 그 달 1일부터 그날까지 누계(엑셀 일지의 「월 누계」 칸과 같음). `months[].total` = 그 달 마지막으로 들어 있는 날의 누계, `complete=false` 면 진행 중인 달.
- `inspect` = 점검 6항목(`checks` 와 같은 순서) 결과·비고. 비어 있으면 빈 문자열.
- 숫자는 소수 첫째 자리까지. 단위 kWh. 화면 표시는 천 단위 쉼표(`toLocaleString("ko-KR")`), 빙축열은 소수 1자리.

## 5. 서버 구현 (elec-board)

### 5.1 `lib/journal-sync.js` (기준 구현 — 그대로 써도 됨)

```js
// 검침일지 자료 연동 규칙 (PC 검침일지 프로그램 → elec-board). docs/JOURNAL_SYNC_GUIDE.md 참고. 프레임워크 없음.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export const FORMAT = "kjil-journal/1";
export const KEY_CURRENT = "journal:current";
export const MAX_PART_BYTES = 3_500_000;
export const MAX_PARTS = 8;
export const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
export const MAX_ENTRIES = 600;
export const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024;
export const TIME_SKEW_SEC = 300;
export const REPLAY_TTL_SEC = 900;
const PKG_OK = /^\d{14}-[0-9a-f]{8}$/;
const DATE_OK = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_OK = /^\d{4}-\d{2}$/;

const fail = (status, error, message) => ({ status, json: message ? { error, message } : { error } });
export const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

export function canonical({ op, pkg = "", i = "", time, bodySha }) {
  return `KJIL1\n${op}\n${pkg}\n${i}\n${time}\n${bodySha}`;
}
export function sign(key, fields) {
  return createHmac("sha256", Buffer.from(key, "utf8")).update(canonical(fields), "utf8").digest("hex");
}

/** 서명 확인. 통과하면 null, 아니면 { status, json }. headers 이름은 소문자. */
export function verifyRequest({ query = {}, headers = {}, body }, { key, now = Date.now() }) {
  if (!key || key.length < 32) return fail(503, "not_configured", "JOURNAL_SYNC_KEY 가 설정되지 않았습니다.");
  const time = String(headers["x-kjil-time"] ?? "");
  if (!/^\d{9,12}$/.test(time) || Math.abs(now / 1000 - Number(time)) > TIME_SKEW_SEC) return fail(401, "stale_time", "PC 시계를 확인하세요.");
  const bodySha = sha256Hex(body ?? Buffer.alloc(0));
  if (String(headers["x-kjil-content-sha256"] ?? "").toLowerCase() !== bodySha) return fail(400, "body_hash", "본문이 손상되었습니다.");
  const sig = String(headers["x-kjil-sign"] ?? "").toLowerCase();
  const op = String(query.op ?? ""), pkg = String(query.pkg ?? ""), i = query.i === undefined ? "" : String(query.i);
  const expect = Buffer.from(sign(key, { op, pkg, i, time, bodySha }), "hex");
  const got = Buffer.from(/^[0-9a-f]{64}$/.test(sig) ? sig : "", "hex");
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) return fail(401, "bad_signature", "키가 맞지 않습니다.");
  return null;
}

/** zip 읽기 (중앙 디렉터리 기준, Stored/Deflate). { names, read(name) -> Buffer|null } */
export function readZip(buf) {
  let eocd = -1;
  for (let p = buf.length - 22; p >= Math.max(0, buf.length - 65557); p -= 1) {
    if (buf.readUInt32LE(p) === 0x06054b50) { eocd = p; break; }
  }
  if (eocd < 0) throw new Error("zip: 끝 레코드 없음");
  const count = buf.readUInt16LE(eocd + 10);
  const cdOff = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES) throw new Error("zip: 항목이 너무 많음");
  const entries = new Map();
  let p = cdOff, total = 0;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("zip: 중앙 헤더 오류");
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw new Error(`zip: 로컬 헤더 오류 ${name}`);
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    if (start + csize > buf.length) throw new Error(`zip: 잘린 항목 ${name}`);
    total += usize;
    if (total > MAX_UNZIPPED_BYTES) throw new Error("zip: 풀린 크기가 너무 큼");
    entries.set(name, { method, csize, usize, start });
  }
  return {
    names: [...entries.keys()],
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const raw = buf.subarray(e.start, e.start + e.csize);
      let out;
      if (e.method === 0) out = Buffer.from(raw);
      else if (e.method === 8) out = inflateRawSync(raw, { maxOutputLength: Math.max(1, e.usize) });
      else throw new Error(`zip: 지원하지 않는 압축 ${e.method}`);
      if (out.length !== e.usize) throw new Error(`zip: 크기 불일치 ${name}`);
      return out;
    },
  };
}

const readJson = (zip, name) => {
  const b = zip.read(name);
  if (!b) throw new Error(`${name} 없음`);
  return JSON.parse(b.toString("utf8"));
};

/** commit 검증: zip 전체 해시, manifest, 각 파일 해시, journal.json 형식. 실패하면 throw. */
export function openPackage(zipBuf, commit) {
  if (zipBuf.length !== commit.size || sha256Hex(zipBuf) !== commit.sha256) throw new Error("패키지 해시 불일치");
  const zip = readZip(zipBuf);
  const manifest = readJson(zip, "manifest.json");
  if (manifest.format !== FORMAT || manifest.packageId !== commit.packageId) throw new Error("manifest 형식 오류");
  for (const f of manifest.files ?? []) {
    const b = zip.read(f.name);
    if (!b || sha256Hex(b) !== f.sha256) throw new Error(`파일 해시 불일치 ${f.name}`);
  }
  const journal = readJson(zip, "journal.json");
  if (journal.format !== FORMAT || !Array.isArray(journal.days) || !Array.isArray(journal.registers)) throw new Error("journal.json 형식 오류");
  return { zip, manifest, journal };
}

const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

/** POST /api/journal-sync. store: storeFromEnv, put/del: @vercel/blob (테스트에서는 가짜). */
export async function handleSync({ method, query = {}, headers = {}, body = Buffer.alloc(0) },
  { store, put, del, key, fetchImpl = fetch, now = Date.now() }) {
  if (method !== "POST") return fail(405, "method_not_allowed");
  const refused = verifyRequest({ query, headers, body }, { key, now });
  if (refused) return refused;
  if (!store || !put) return fail(503, "not_configured", "저장소(Redis/Blob)가 연결되지 않았습니다.");
  const sigKey = `journal:sig:${String(headers["x-kjil-sign"]).toLowerCase()}`;
  if (await store.get(sigKey)) return fail(409, "replay", "이미 처리한 요청입니다.");
  await store.set(sigKey, "1", REPLAY_TTL_SEC);

  const op = String(query.op ?? "");
  if (op === "ping") {
    const cur = parseJson(await store.get(KEY_CURRENT), null);
    return { status: 200, json: { ok: true, current: cur && { packageId: cur.packageId, uploadedAt: cur.uploadedAt, range: cur.range, dayCount: cur.dayCount } } };
  }
  const pkg = String(query.pkg ?? "");
  if (!PKG_OK.test(pkg)) return fail(400, "bad_pkg", "패키지 ID 형식 오류");
  const partsKey = `journal:parts:${pkg}`;

  if (op === "part") {
    const i = Number(query.i), n = Number(query.n);
    if (!Number.isInteger(i) || !Number.isInteger(n) || n < 1 || n > MAX_PARTS || i < 0 || i >= n) return fail(400, "bad_part", "조각 번호 오류");
    if (!body.length) return fail(400, "empty", "조각이 비어 있습니다.");
    if (body.length > MAX_PART_BYTES) return fail(413, "too_large", "조각이 너무 큽니다.");
    const blob = await put(`journal/parts/${pkg}/${i}.bin`, body, { access: "public", addRandomSuffix: true, contentType: "application/octet-stream" });
    const map = parseJson(await store.get(partsKey), {});
    map.n = n; map[String(i)] = blob.url;
    await store.set(partsKey, JSON.stringify(map), 3600);
    return { status: 200, json: { ok: true, received: i } };
  }

  if (op === "commit") {
    const commit = parseJson(body.toString("utf8"), null);
    if (!commit || commit.format !== FORMAT || commit.packageId !== pkg || !Number.isInteger(commit.parts)
      || commit.parts < 1 || commit.parts > MAX_PARTS || !Number.isInteger(commit.size) || !/^[0-9a-f]{64}$/.test(String(commit.sha256))) {
      return fail(400, "bad_commit", "commit 형식 오류");
    }
    if (commit.size > MAX_PACKAGE_BYTES) return fail(413, "too_large", "패키지가 너무 큽니다.");
    const map = parseJson(await store.get(partsKey), null);
    if (!map || map.n !== commit.parts) return fail(400, "missing_part", "조각이 모두 도착하지 않았습니다.");
    const bufs = [];
    for (let i = 0; i < commit.parts; i += 1) {
      const url = map[String(i)];
      if (!url) return fail(400, "missing_part", `조각 ${i} 없음`);
      const r = await fetchImpl(url);
      if (!r.ok) return fail(502, "upstream", `조각 ${i} 를 읽지 못했습니다 (${r.status})`);
      bufs.push(Buffer.from(await r.arrayBuffer()));
    }
    const zipBuf = Buffer.concat(bufs);
    let pack;
    try { pack = openPackage(zipBuf, commit); } catch (e) { return fail(400, "bad_package", String(e.message || e)); }
    const final = await put(`journal/pkg/${pkg}.zip`, zipBuf, { access: "public", addRandomSuffix: true, contentType: "application/zip" });
    const prev = parseJson(await store.get(KEY_CURRENT), null);
    const meta = {
      packageId: pkg, url: final.url, size: commit.size, sha256: commit.sha256, createdAt: commit.createdAt,
      uploadedAt: new Date(now).toISOString(), range: pack.journal.range, dayCount: pack.journal.days.length, months: pack.manifest.months ?? [],
    };
    await store.set(KEY_CURRENT, JSON.stringify(meta));
    const old = Object.keys(map).filter((k) => /^\d+$/.test(k)).map((k) => map[k]);
    if (prev?.url && prev.url !== final.url) old.push(prev.url);
    if (del && old.length) { try { await del(old); } catch { /* 지우기 실패는 무시 (다음에 다시) */ } }
    await store.del(partsKey);
    return { status: 200, json: { ok: true, packageId: pkg, dayCount: meta.dayCount } };
  }
  return fail(400, "bad_op", "op 는 ping/part/commit 중 하나");
}

// ---------------- 읽기 (GET /api/journal) — 따뜻한 함수 인스턴스에서는 zip 을 메모리에 보관
let cache = null; // { packageId, zip, journal }
export function resetJournalCache() { cache = null; }

export async function loadCurrent({ store, fetchImpl = fetch }) {
  const meta = parseJson(await store.get(KEY_CURRENT), null);
  if (!meta) return null;
  if (cache?.packageId !== meta.packageId) {
    const r = await fetchImpl(meta.url);
    if (!r.ok) throw new Error(`자료 파일을 읽지 못했습니다 (${r.status})`);
    const zip = readZip(Buffer.from(await r.arrayBuffer()));
    cache = { packageId: meta.packageId, zip, journal: readJson(zip, "journal.json") };
  }
  return { meta, zip: cache.zip, journal: cache.journal };
}

const bodyOf = (html) => {
  const a = html.indexOf("<body>"), b = html.lastIndexOf("</body>");
  return a >= 0 && b > a ? html.slice(a + 6, b) : html;
};
const headOf = (html) => {
  const a = html.indexOf("<head>"), b = html.indexOf("</head>");
  return a >= 0 && b > a ? html.slice(a + 6, b) : "<meta charset='utf-8'>";
};

/** 그 달의 모든 날을 한 문서로(쪽마다 page-break). 일별 HTML 의 <style> 은 모두 같음. */
export function monthPrintHtml(zip, journal, month) {
  const days = journal.days.filter((d) => d.date.startsWith(`${month}-`));
  if (!days.length) return null;
  const pages = days.map((d) => zip.read(d.print)).filter(Boolean).map((b) => b.toString("utf8"));
  const head = headOf(pages[0]).replace(/<title>[^<]*<\/title>/, `<title>검침일지_${month}</title>`);
  return `<!DOCTYPE html><html lang='ko'><head>${head}</head><body>${pages.map(bodyOf).join("\n")}</body></html>`;
}

/** GET ?            → { meta, journal }
 *  GET ?print=YYYY-MM-DD → 그날 인쇄용 HTML
 *  GET ?print=YYYY-MM    → 그 달 전체 인쇄용 HTML */
export async function handleJournalGet({ method, query = {} }, { store, fetchImpl = fetch }) {
  if (method !== "GET") return fail(405, "method_not_allowed");
  if (!store) return fail(503, "not_configured", "저장소가 연결되지 않았습니다.");
  const cur = await loadCurrent({ store, fetchImpl });
  if (!cur) return fail(404, "no_data", "아직 PC에서 올라온 검침일지 자료가 없습니다.");
  const p = query.print === undefined ? null : String(query.print);
  if (p !== null) {
    let html = null;
    if (DATE_OK.test(p)) { const d = cur.journal.days.find((x) => x.date === p); const b = d && cur.zip.read(d.print); html = b ? b.toString("utf8") : null; }
    else if (MONTH_OK.test(p)) html = monthPrintHtml(cur.zip, cur.journal, p);
    else return fail(400, "bad_print", "print 는 YYYY-MM-DD 또는 YYYY-MM");
    if (!html) return fail(404, "no_day", "그 날짜의 자료가 없습니다.");
    return { status: 200, html };
  }
  const { packageId, createdAt, uploadedAt, range, dayCount } = cur.meta;
  return { status: 200, json: { meta: { packageId, createdAt, uploadedAt, range, dayCount }, journal: cur.journal } };
}
```

### 5.2 `api/journal-sync.js`

```js
// Vercel function: 검침일지 PC 프로그램이 자료를 올리는 곳 (로그인 없음, HMAC 서명으로만 인증 — lib/journal-sync.js)
import { handleSync } from "../lib/journal-sync.js";
import { storeFromEnv } from "../lib/shared-board.js";

async function readBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const { put, del } = await import("@vercel/blob");
    const body = req.method === "POST" ? await readBody(req) : Buffer.alloc(0);
    const out = await handleSync({ method: req.method, query: req.query || {}, headers: req.headers || {}, body },
      { store: storeFromEnv(process.env), put, del, key: process.env.JOURNAL_SYNC_KEY || null });
    return res.status(out.status).json(out.json);
  } catch (err) {
    return res.status(502).json({ error: "storage_error", message: String(err?.message || err) });
  }
}
```

주의: 서명은 **받은 원본 바이트**로 검증해야 합니다. PC는 항상 `application/octet-stream` 으로 보내므로 Vercel 은 `req.body` 를 Buffer 로 줍니다. 본문을 JSON 으로 파싱한 뒤 다시 직렬화해서 해시를 내면 안 됩니다.

### 5.3 `api/journal.js`

```js
// Vercel function: 검침일지 자료 읽기 (로그인 필요). GET ? → JSON, GET ?print=YYYY-MM-DD|YYYY-MM → 인쇄용 HTML
import { handleJournalGet } from "../lib/journal-sync.js";
import { requireLogin } from "../lib/guard.js";
import { storeFromEnv } from "../lib/shared-board.js";

export default async function handler(req, res) {
  try {
    const store = storeFromEnv(process.env);
    const printing = (req.query || {}).print !== undefined;
    if (!(await requireLogin(req, res, { store, deep: !printing }))) return; // 자료 전체: 계정 확인, 인쇄 화면: 서명만
    const out = await handleJournalGet({ method: req.method, query: req.query || {} }, { store });
    if (out.html) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "private, no-cache");
      res.setHeader("X-Content-Type-Options", "nosniff");
      // 인쇄 화면에는 스크립트가 없음: 스크립트·외부 자원 전부 차단, 인라인 스타일만 허용
      res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'");
      return res.status(200).send(out.html);
    }
    res.setHeader("Cache-Control", "no-store");
    return res.status(out.status).json(out.json);
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({ error: "storage_error", message: String(err?.message || err) });
  }
}
```

## 6. 화면 (「검침일지」 탭, 읽기 전용)

기존 탭 구조를 따릅니다: `js/app.js` 의 `viewFromHash` 에 `"#journal": "journal"` 추가, 상단 탭(경매장 탭 옆)에 「검침일지」, 화면 코드는 `js/journalview.js` 로 분리(`js/auctionview.js` 가 좋은 예). 디자인은 기존 iOS 규칙(시스템 서체, 라이트·다크 자동, 유리 재질은 상단바만)을 따릅니다.

필수 기능:
1. **처음 열 때** `GET /api/journal` 한 번(자료 약 90KB). 401 이면 기존 로그인 흐름, 404(no_data) 면 「아직 PC에서 올라온 자료가 없습니다」 안내.
2. **상단 정보 줄**: 「PC 기준 마지막 업로드 2026-12-04 01:35 · 2026-09-01 ~ 2026-12-02 (93일)」. `uploadedAt` 이 26시간보다 오래되었으면 주황 경고 「PC가 하루 넘게 자료를 올리지 않았습니다(인터넷 또는 PC 꺼짐)」.
3. **월 선택**: `journal.months` 의 달만 이동 가능(◀ 2026-11 ▶). 기본 = 가장 최근 달.
4. **달력(또는 목록)**: 그 달의 날마다 일 합계 `dailyTotal.전체`, 상태 점(edited=주황, saved=초록, computed=회색), `ok=false` 또는 `estHours>0` 이면 ⚠. 일요일·공휴일(`holiday`) 은 빨간 글씨. 범위 밖 날짜는 흐리게.
5. **날짜를 누르면 상세**:
   - 표: 행 = 일반/산업/빙축열 × 시간대(`registers` 순서), 열 = 일일 사용량(`daily`) · 월 누계(`monthToDate`), 계통별 소계(`dailyTotal`, `monthToDateTotal`), 맨 아래 전체 합계.
   - 수정된 칸(`override` 에 있는 키)은 주황 표시 + 「수정됨 (editedBy, editedAt)」.
   - 점검 6항목(`inspect`): 항목 · 결과 · 비고.
   - 버튼 **「인쇄」**: 숨긴 `<iframe src="/api/journal?print=YYYY-MM-DD">` 를 만들고 `onload` 에서 `iframe.contentWindow.focus(); iframe.contentWindow.print()`. **「새 창에서 보기」**: `window.open("/api/journal?print=YYYY-MM-DD")`.
6. **월 요약**: 그 달 `months[].totalBySystem`(일반·산업·빙축열·전체)과 `complete=false` 면 「진행 중」. 버튼 **「한 달 인쇄」** = `print=YYYY-MM` 같은 방식.
7. **폰**: 달력 대신 날짜 목록(최근 날짜가 위), 상세 표는 가로 스크롤 없이 2열(일일/월누계).
8. 읽기 전용: 값을 고치는 UI 를 만들지 않습니다. 상세 아래에 「수정은 전기실 PC의 검침일지 프로그램에서 합니다」 한 줄.
9. 탭을 다시 열 때·10분마다 `GET /api/journal` 을 다시 부르되, `meta.packageId` 가 같으면 화면을 다시 그리지 않음.

## 7. 테스트 (`tests/journal-sync.test.js`, `node --test`)

가짜 저장소는 `lib/shared-board.js` 의 `memoryStore()`, Blob 은 가짜 `put/del` + `fetchImpl` 로 주입합니다. zip 은 테스트 안에서 만듭니다(아래 도우미). **실제 일지 자료나 PC에서 만든 zip 을 저장소에 넣지 마세요.**

```js
import { deflateRawSync, crc32 } from "node:zlib"; // crc32: Node 22+. 없으면 js/zip.js 의 crc32 를 import
// 최소 zip 만들기 (Deflate). files: { name: Buffer|string }
export function makeZip(files) {
  const locals = [], centrals = []; let off = 0;
  for (const [name, v] of Object.entries(files)) {
    const data = Buffer.isBuffer(v) ? v : Buffer.from(v, "utf8"); const comp = deflateRawSync(data); const nb = Buffer.from(name, "utf8");
    const crc = crc32(data) >>> 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nb, comp); centrals.push(ch, nb); off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(centrals); const end = Buffer.alloc(22); const n = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
```

꼭 넣을 테스트:
1. `sign` / `verifyRequest`: 올바른 서명 통과, 키 다름 → 401 bad_signature, 시각 301초 차이 → 401 stale_time, 본문 해시 다름 → 400, 키 미설정 → 503, part 의 `i` 가 정규 문자열에 들어가는지(같은 서명으로 `i` 를 바꾸면 실패).
2. **고정 테스트 벡터**(PC 구현과 같은지 확인):
   - 키 `"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"`, op `ping`, pkg `""`, i `""`, time `"1796600000"`, 본문 빈 바이트
   - 본문 해시 = `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`
   - 정규 문자열 = `"KJIL1\nping\n\n\n1796600000\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"`
   - 서명 = `f177cc0cd31d66ab0214c2f38a8437079fbf116f1c453836abf6e592ee6ede39` (이 값이 다르면 정규 문자열 조합을 다시 확인)
   - 같은 키·시각·빈 본문으로 op `part`, pkg `20261204013516-2d728c10`, i `"0"` → 서명 `544092cbd977cbef681de00c5c3114cbed25ce5cec5e92a3e0372bccf07594b4` (`sign()` 만 확인하는 값)
   - 두 값은 PC 프로그램(`app/sync.ps1`, .NET HMACSHA256)으로 계산한 것입니다.
3. part → commit 전체 흐름: `makeZip` 으로 manifest/journal/print 를 만들고 2조각으로 나눠 보냄 → `journal:current` 생성, 조각과 이전 패키지 Blob 삭제(`del` 호출 인자 확인), `journal:parts:*` 삭제.
4. commit 실패: 조각 빠짐 → 400 missing_part, 크기/해시 다름 → 400 bad_package, manifest 파일 해시 다름 → 400 bad_package.
5. 재전송: 같은 헤더·본문으로 두 번 → 두 번째 409 replay.
6. `handleJournalGet`: 자료 없음 404, JSON 응답의 meta, `print=YYYY-MM-DD` HTML, `print=YYYY-MM` 이 그 달 날짜 수만큼 쪽을 합치는지, 잘못된 print 400.
7. `readZip`: 항목 과다/풀린 크기 과다 거부(작은 한도로 바꿔 확인하거나 큰 가짜 usize 로 확인).

## 8. 연결 순서 (사람이 할 일 — README 에도 적기)

1. elec-board 에 위 코드를 넣고 `npm test` 통과 → 배포.
2. PC의 `C:\검침일지_자동생성\설정\원격.json` 을 열어 `sync.key` 값을 복사 → Vercel 프로젝트 → Settings → Environment Variables → `JOURNAL_SYNC_KEY` 로 저장 → **Redeploy**.
3. 같은 파일의 `sync.url` 에 `https://<elec-board 주소>/api/journal-sync` 입력 후 저장(PC 프로그램이 자동으로 다시 읽음).
4. PC에서 `도구\elec-board_연결확인.bat` → 「연결 확인 성공」. 이어서 `도구\elec-board_지금올리기.bat`(또는 프로그램 [설정] → 「지금 올리기」).
5. elec-board 「검침일지」 탭에서 자료 확인.

## 9. 문제 해결 (PC에 보이는 메시지 → 원인)

| PC 메시지 | 원인 / 조치 |
|---|---|
| `elec-board 응답 401 (…): 키가 맞지 않습니다.` | `JOURNAL_SYNC_KEY` 와 `sync.key` 가 다름 → 다시 복사, Redeploy |
| `elec-board 응답 401 (…): PC 시계를 확인하세요.` | PC 시계가 5분 넘게 틀림 → Windows 시간 동기화 |
| `elec-board 응답 503 (…): JOURNAL_SYNC_KEY 가 설정되지 않았습니다.` | 환경변수 미설정 또는 Redeploy 안 함 |
| `elec-board 응답 404 (…)` | `sync.url` 경로 오타 또는 배포 전 |
| `elec-board 응답 400 (commit): …` | 조각 누락·손상. PC가 자동 재시도. 계속되면 Blob/Redis 연결 확인 |
| `elec-board 연결 실패 (…)` | 인터넷·방화벽 문제(PC가 자동 재시도) |

## 10. 보안 요약

- 받는 API 는 로그인 대신 HMAC 서명 + 5분 시각 창 + 재전송 차단으로 보호합니다. 키는 Vercel 환경변수와 PC 설정 파일에만 있습니다.
- Blob 파일 주소는 공개 형식이지만 무작위 접미사가 붙어 추측할 수 없고, 화면은 항상 로그인이 필요한 `/api/journal` 을 거쳐서만 읽습니다(Blob 주소를 브라우저에 내보내지 않음).
- 인쇄 HTML 은 PC가 만든 정적 문서이며, 응답에 스크립트 차단 CSP 를 붙입니다. 화면에 일지 값을 넣을 때는 항상 `textContent`(또는 기존 escape 함수)를 씁니다.
