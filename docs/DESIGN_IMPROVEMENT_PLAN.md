# `elec-board` 전 페이지·버튼·배치 디자인 전수 검사 및 개선 마스터 계획서

> 대상 페이지: https://elec-board.vercel.app/
> 저장소: [YMO1215/elec-board](https://github.com/YMO1215/elec-board)
> 작성일: 2026-12-04
> 상태: **전수 검사 및 5회 재귀 브레인스토밍 완료 (코드 수정 전 검토용)**

---

## 1. 목적 및 전수 검사 범위 (10개 영역)

`elec-board`의 **모든 페이지·탭·팝업·버튼·입력창·배치**를 빠짐없이 전수 검사하고 **5회 재귀 브레인스토밍**으로 통합 디자인 시스템과 반응형 레이아웃 개선안을 수립했습니다.

기존 iOS 기반 라이트/다크 토큰 철학과 모든 기능(드래그 앤 드롭, 인라인 편집, 코멘트, 사진 스와이프/다운로드, PDF 편집·검산·맞춤병합, 경매장 배치도·차단기 검색, 검침일지 열람·인쇄, 계정/권한 관리)을 100% 유지하면서 다음 4대 목표를 달성합니다.

1. **보드 내 의도치 않은 빈공간 0**: 글자 길이 편차에 따른 다열 구멍, 과도한 최소 높이, 유령 그리드 행, 반쪽 배너 공백 제거
2. **좌우 행·열 배치 일치 & 정돈감**: 전 페이지·전 모달의 패딩, 헤더 높이, 구분선, 카드 표면 대비, 버튼 규격을 단일 디자인 시스템으로 통일
3. **한글 타이포그래피 & 자연스러운 줄바꿈**: 5단계 폰트 위계(`26 / 18 / 15 / 14 / 12px`), 편안한 한글 행간(`15px/22px`), `overflow-wrap: break-word` 전면 적용
4. **모바일(360~430px) 의도치 않은 줄바뀜·짤림·붕괴 0**: 상단바 2단 전환, 카드 메타 분리, 완료/휴지통 2단 행, 경매장 차단기표 1열 전환, 달력/PDF/사진첩/내 계정 모달 모바일 최적화

```mermaid
flowchart TD
  App["elec-board 전수 검사 범위 (10개 영역)"]
  App --> S1["1. 전역 UI 원형<br/>버튼·입력·칩·모달 셸·타이포"]
  App --> S2["2. 전역 셸 & 로그인<br/>Topbar·Hero·Usage·Toast·Login"]
  App --> S3["3. 진행 중 탭<br/>개인 레인·시민박명·카드·공유 3칸·연락처·옮기기"]
  App --> S4["4. 완료 & 휴지통 탭<br/>완료 그리드·행·휴지통·2단계 삭제"]
  App --> S5["5. 경매장 탭<br/>검색·차단기 카드·배치도·분전반 차단기표"]
  App --> S6["6. 검침일지 탭<br/>헤더·월간 달력·월 누계·일별/점검 표"]
  App --> S7["7. PDF 문서함 (6화면)<br/>목록·폴더관리·더보기·표시본·검산/병합·편집기"]
  App --> S8["8. 사진첩 (2화면)<br/>담당자별 폴더·스와이프·사진 그리드·뷰어"]
  App --> S9["9. 근무 달력 팝업<br/>헤더·월 그리드·3조2교대 칩·상세 카드"]
  App --> S10["10. 내 계정 설정 팝업<br/>프로필·비밀번호·계정 관리·칸 관리"]
```

---

## 2. 전 페이지 통합 5회 재귀 브레인스토밍

```mermaid
flowchart LR
  R1["1차: 10개 영역 전수 감사<br/>모든 페이지·버튼·배치 결함 채굴"] --> R2["2차 비판 & 원형 통일<br/>버튼·입력·표면·모달 셸 단일 규격화"]
  R2 --> R3["3차 비판 & 4대 탭 해법<br/>진행 중·완료·경매장·검침일지 정밀 설계"]
  R3 --> R4["4차 비판 & 4대 팝업 해법<br/>PDF·사진첩·달력·내 계정 구조 개편"]
  R4 --> R5["5차 종합 검증<br/>JS 호환성·다크모드·전 뷰포트 회귀 차단"]
```

### Round 1 — 10개 영역 전수 감사 (숨은 결함까지 전량 채굴)

전 프론트엔드 소스([`index.html`](../index.html), [`css/board.css`](../css/board.css), [`js/app.js`](../js/app.js), [`js/account.js`](../js/account.js), [`js/auctionview.js`](../js/auctionview.js), [`js/journalview.js`](../js/journalview.js), [`js/calendar.js`](../js/calendar.js), [`js/usage.js`](../js/usage.js))를 줄 단위로 점검해 다음 결함을 발굴했습니다.

1. **전역 버튼·표면·모달 규격 파편화**
   - 닫기(`✕`) 버튼 크기가 `44px`(달력·사진첩·PDF·시트) vs `32px`(내 계정·사진 뷰어)로 제각각.
   - `.text-btn`이 `vertical-align: -3px` 핵과 개별 `inline-flex` 중복 선언이 섞여 있고, `padding: 0 10px` 탓에 좌측 정렬 리스트에서 매번 10px 들떠 보임.
   - `.doc-row`(PDF 목록)와 `.buyer-preview`(구매자 표시본)가 **라이트 모드에서 흰 배경(`#fff`) 위에 흰 배경(`#fff`) + 테두리 없음**이라 카드 경계가 소멸됨.
   - `PDF 문서함/편집기`만 고정 헤더이고, `사진첩·내 계정·영수증 검산·기안문 맞춤 병합·근무 달력`은 스크롤 시 닫기 버튼과 제목이 화면 위로 사라짐.
2. **전역 셸 & 로그인**
   - `<= 430px` 상단바 1행 과밀로 동기화 문구 잘림, `<= 350px`에서는 `업무 보드`(내 계정 버튼) 자체가 `display: none`으로 소실.
   - 하단 저장공간 미터(`.usage-text`)가 360px 모바일에서 어색하게 끊김.
   - 로그인 화면 `.login-error`가 비어 있을 때도 `18px` 공백 고정 점유.
3. **진행 중 탭**
   - 2칸 보드에서 `@container (min-width: 540px)` 2열 그리드 + `align-items: start`가 글자 길이 차이에 따른 사각형 빈공간을 대량 유발.
   - `.lane` `min-height: 340px`, `.twilight` `justify-self: start` 반쪽 배치, `.note`의 `.magnet { grid-row: 1 / span 2 }` 유령 2행, PC hover 툴바가 `.disclose-wrap`을 덮는 겹침, 모바일에서 담당자 아바타 2~4개가 제목 폭을 갉아먹어 좁은 줄바꿈 유발.
   - `.lane-head`/`.common-head`와 `.drop`의 4px 좌우 레일 어긋남, `.shared` `align-items: start` 하단 불일치, `.common-head` 부제목 2줄 꺾임으로 3개 칼럼 구분선 높이 불일치, `.contacts` 헤더 아바타 부재 및 긴 안내문 3~4줄 꺾임.
4. **완료 & 휴지통 탭**
   - `.done-view` 홀수 마지막 카드 우측 50% 빈 구멍, `.done-card` 하단 패딩(8px) 불일치.
   - 모바일 `.done-row`가 본문 옆에 `되돌리기/복구 + 영구 삭제(armed)` 버튼을 나란히 두어 본문이 2~3단어마다 꺾이고 armed 시 레이아웃 점프 발생.
   - `.done-head`에 `flex-wrap`이 없어 모바일 휴지통에서 오버플로.
5. **경매장 탭**
   - **`.pt-banks`가 360px 모바일에서도 2열(145px씩) 고정**되어 차단기 이름표·기둥 문구가 극심하게 잘림.
   - `.pt-sub` `flex-wrap` 부재로 2줄 충돌, `.map-legend .map-howto` 줄바꿈 시 우측 붕뜸, `.map-head` 하단 구분선 부재, `.map-search` 테두리 불일치.
6. **검침일지 탭**
   - **다크 모드에서 `.jn-stale` 경고 배너 글자색(`color-mix(warning 80%, #000)`) 대비 붕괴.**
   - `.jn-head` 하단 구분선 부재, `.jn-sum` 4열 지표 구분 약함, `.jn-table` 외곽 카드 테두리 및 `계통` 병합 셀 우측 구분선 부재, `.jn-legend` 항목 간격 불균일.
7. **PDF 문서함 (6개 화면)**
   - `.doc-row` 흰-위-흰 경계 실종, PC `.doc-folders` 사이드바 우측 구분선 부재, `.doc-tools` 좌우 들뜸.
   - `.doc-selfoot` 6개 버튼(`병합·맞춤병합·검산·CSV·이동·삭제`) 360px 모바일 1행 과밀 + armed 시 깨짐.
   - `.buyer-preview` 라이트 모드 흰-위-흰 경계 실종.
   - `.audit-sheet`(검산·맞춤병합) 스크롤 시 헤더/하단 액션 이탈, 360px 4열 표에서 품목명 84px로 찌그러짐.
   - `.doc-editor`(PDF 페이지 편집기) 저장 버튼 시각 위계 약함, 모바일 `.pe-tools` `.spacer`로 인한 난줄바꿈.
8. **사진첩 (2개 화면)**
   - 스크롤 시 헤더 이탈, `.album-card` 14% 틴트 과다, `.photo-grid` 360px에서 `96px` 최소폭 애매(2열+큰 여백), `.folder-actions` 클릭감 약함.
   - 전체화면 사진 뷰어(`.photo-bar`) 버튼 크기 32px 불일치 및 armed 시 파일명 압축.
9. **근무 달력**
   - **`.cal-head`가 360px 모바일에서 324px로 계산되어 312px 박스를 가로 오버플로.**
   - 주(row)별 셀 높이 미세 불균형, `.cal-what` 정렬 약함.
10. **내 계정 설정 팝업**
    - 스크롤 시 헤더 이탈, `비밀번호 변경` 상시 240px 점유, `로그아웃` 맨 하단 매몰, `보이는 칸`/`검침일지` 라벨 열 불일치, 하단 5개 버튼 좌측 10px 들뜸 및 모바일 난줄바꿈, `칸 관리` 인라인 설명문 깨짐 및 2줄 낭비, 빈 `.acct-msg` 16px 공백.

---

### Round 2 — 1차 비판: 개별 화면 땜질 금지 → 전역 디자인 원형(Primitives) 선통일

- **비판**: *"10개 화면을 제각각 고치면 또 다른 불일치가 생긴다. 먼저 앱 전체가 공유하는 버튼·입력·칩·표면·타이포·모달 셸의 단일 규격부터 세워야 모든 화면이 한 앱처럼 정돈된다."*
- **전역 원형 규격 확정**
  1. **토큰 체계 (라이트/다크 3곳 동일 선언)**
     - `--card-surface`: 라이트 `#f6f6f8` / 다크 `#242426` (모든 흰 패널·모달 위의 카드·행·표 헤더에 공통 적용 → **흰-위-흰 경계 소멸 문제 일괄 해결**)
     - `--pad-panel: 16px` (모바일 `<= 620px`: `14px`), `--r-lane: 16px`, `--r-card: 12px` (동심원 곡률 일치)
  2. **5단계 한글 타이포그래피 & 줄바꿈**
     - 페이지 타이틀 `26px/32px`(모바일 `21px/28px`) · 섹션/모달 타이틀 `18px/24px Bold` · 본문/카드 `15px/22px SemiBold` · 보조 `14px/20px` · 메타/캡션 `12px/16px tabular-nums`
     - 전역 `word-break: keep-all; overflow-wrap: break-word;` (기존 `anywhere` 제거)
  3. **버튼 4종 표준 규격**
     - **인라인 `.icon-btn`**: `34×34px` (`::after`로 44px 터치 타깃 유지)
     - **모달 헤더 `.icon-btn.is-lg` / 닫기 버튼**: `38×38px` (모바일 `<= 420px`: `34×34px`) — 전 모달 통일
     - **텍스트 버튼 `.text-btn`**: 기본 `display: inline-flex; align-items: center; justify-content: center; gap: 5px; white-space: nowrap;` (`vertical-align: -3px` 전면 폐기) + 칩형 보조 버튼 `.btn-chip` + 주 액션 `.btn-primary`
     - **2단계 위험 버튼(`.is-armed`)**: 항상 `white-space: nowrap; flex-shrink: 0;` 보장
  4. **입력창 & 칩 표준 규격**
     - 검색창(`.map-search`, `.doc-search`) & 폼 입력(`.contact-input`, `.note-line-input`): 높이 `42px`+, 폰트 `16px`(iOS 자동 줌 방지), `0.5px solid var(--separator)` 통일.
     - 필터 칩(`.chip`): 높이 `32px`, `13.5px`, `white-space: nowrap`, 활성 `--tint`.
  5. **표준 모달 셸(`.modal-shell`)**
     - 스크롤이 발생하는 모든 모달(`PDF 문서함`, `사진첩`, `내 계정`, `영수증 검산`, `기안문 맞춤 병합`, `구매자 표시본`, `근무 달력`)에 **고정 헤더(제목 + 닫기, 하단 헤어라인) + 내부 스크롤 본문(`overscroll-behavior: contain`) + 선택적 고정 푸터** 패턴 통일.

---

### Round 3 — 2차 비판: 4대 메인 탭(`진행 중 · 완료/휴지통 · 경매장 · 검침일지`)의 빈공간·행열·모바일 정밀 해법

- **비판**: *"공통 원형을 세웠더라도 각 메인 탭 고유 레이아웃(보드 다열, 완료 홀수 카드, 경매장 2열 차단기표, 검침일지 다단 표)의 구조적 병목을 풀지 않으면 빈공간과 모바일 줄바뀜이 남는다."*
- **4대 탭 확정 해법**
  1. **전역 셸**: 모바일 `<= 560px` Topbar를 CSS Grid 2단(1행: `업무 보드` 계정 버튼 ↔ `동기화 상태` / 2행: 전폭 `진행 중·완료·경매장` 탭)으로 전환해 계정 버튼 소실·동기화 잘림 0. `.usage-meter` 헤더+바+수치 2단 정돈.
  2. **진행 중 탭**:
     - `.lane .drop` 다열 전환 임계값 `540px` → `720px` (2칸 보드 = 쾌적한 1열 스택 → 글자 길이별 빈공간 0; 1칸 단독 뷰 = `minmax(320px, 1fr)` + `stretch`).
     - `.lane` `min-height: 180px`, `.drop` `min-height: 76px`, 헤더·본문 좌우 0px 레일 일치.
     - `.twilight`: 풀폭 2분할 균등 스트립(`width: 100%; justify-self: stretch;`).
     - `.note`: `.magnet` `grid-row: 1` 고정, `discloseButton()`에서 `.disclose`(1행 우측 30×30)와 `.mini-dots`(하단 `.note-foot > .note-meta`에 `.photo-mark`와 나란히 배치) 분리, PC hover 툴바 `.note:has(.disclose)` 시 `right: 42px` 오프셋.
     - `.shared` `align-items: stretch` + `.head-title` 2줄 스택(`nowrap`+`ellipsis`)으로 3열 헤더 높이·구분선·하단선 완벽 일치. `.contacts`도 동일 `.head-title` + 아바타(`연`) 통일.
  3. **완료 & 휴지통 탭**:
     - `.done-view` `align-items: stretch` + 홀수 마지막 카드(`.done-card:last-child:nth-child(even)`) 전폭 확장으로 우측 50% 공백 제거.
     - `<= 560px` `.done-row` 2단 Grid(1행 체크/아바타+본문 전폭 / 2행 날짜+액션), `.done-head` `flex-wrap: wrap` + 모바일 `20px` 타이틀.
  4. **경매장 탭**:
     - `.map-head` 하단 구분선 + `.head-title` 통일, `.map-legend` 모바일 좌측 정렬, `.pt-sub` `flex-wrap: wrap`.
     - **`<= 680px` `.pt-banks` 1열 스택 전환** + 3열 행 복원(`번호 | 중도매인 | 이름표·기둥`), PC 2열은 `.pt-bank` 서브 카드 테두리 정돈.
  5. **검침일지 탭**:
     - `.jn-head` 하단 구분선, `.jn-stale` 다크모드 대비 수정(`color-mix(in srgb, var(--warning) 85%, var(--label))`).
     - `.jn-day` 셀 `--card-surface` + 우측 하단 숫자 정렬, `.jn-sum` 4열 미니 카드화, `.jn-table` 외곽 라운드 테두리 + 헤더 배경 + `계통` 세로 구분선 + 점검표 열비율 고정.

---

### Round 4 — 3차 비판: 4대 팝업/모달(`PDF · 사진첩 · 근무 달력 · 내 계정`) 전수 개편

- **비판**: *"사용자가 매일 열어 쓰는 PDF 문서함(6화면), 사진첩(2화면), 근무 달력, 내 계정 팝업이 메인 화면만큼 정돈되지 않으면 전체 완성도가 반감된다."*
- **4대 팝업 확정 해법**
  1. **PDF 문서함 (6화면)**
     - 메인 문서함: `.doc-row`에 `--card-surface` + `0.5px` 테두리 부여(경계 복원), PC 사이드바 우측 구분선, `.doc-tools` 좌우 끝 0px 정렬, `.doc-row.is-child` 모바일 인덴트 `20px` 최적화.
     - 선택 모드 `.doc-selfoot`: 모바일(`<= 520px`) **3×2 그리드** 전환으로 6버튼 과밀·armed 깨짐 해소.
     - 구매자 표시본(`.buyer-sheet`): `.buyer-preview` 테두리 복원 + 고정 헤더 + 주 액션 `만들기` 버튼 강조.
     - 영수증 검산 & 기안문 맞춤 병합(`.audit-sheet`): 고정 헤더 + 내부 스크롤 + 하단 액션바 고정, `.audit-verdict` 상태 틴트 배너, 모바일 4열 폭 최적화(`minmax(0, 1.3fr) 64px 48px 68px`).
     - PDF 페이지 편집기(`.doc-editor`): 헤더 구분선, `저장` 버튼 `.btn-primary` 강조, 모바일 `.pe-tools` 2그룹 정돈(`spacer` 숨김).
  2. **사진첩 (2화면)**
     - 고정 헤더 + 내부 스크롤 전환, `.album-card` 8% 차분한 틴트, `.folder` 테두리 추가, `.folder-actions` 칩형 버튼화, `.photo-grid` `minmax(88px, 1fr)`(360px 깔끔한 3열).
     - 전체화면 사진 뷰어(`.photo-bar`): 모든 버튼 `36px` 통일 + `.photo-name` 말줄임 보호.
  3. **근무 달력**
     - `.cal-head` 하단 구분선 + 모바일(`<= 420px`) `34×34px` 버튼·`4px` 간격·`18px` 타이틀로 **360px 가로 오버플로 완전 제거**.
     - `.cal-grid` `grid-auto-rows: 1fr` 균등 행 높이, `.cal-detail` 카드 테두리 + `.cal-what` 우측 정렬.
  4. **내 계정 설정 팝업**
     - 고정 헤더 + 내부 스크롤 셸, 프로필 카드(`.acct-me`) 우측 `로그아웃` 통합, `비밀번호 변경` 접힘 아코디언(`pwOpen` 상태 보존, `defaultPw` 시 자동 펼침).
     - `계정 관리` 3단 카드(`.acct-who` / `.acct-grid` 58px 고정 라벨 열 / `.acct-actions` 구분선 아래 칩형 관리 버튼), `칸 관리` 1행 iOS 그룹 리스트(`.acct-lane-list`) + 별도 줄 보조 설명(`.acct-desc`), 빈 `.acct-msg` 공백 0px.

---

### Round 5 — 최종 종합 검증 & 회귀/호환성 차단

- **JS 인터랙션 무결성 체크**
  - `zoneIndex()` ([`js/app.js`](../js/app.js) L2509): `getComputedStyle(zone).gridTemplateColumns` 동적 판독 → `720px` 전환과 100% 호환.
  - `complete()` 접힘 애니메이션 ([`js/app.js`](../js/app.js) L1795): `.drop` `gap: 8px` 유지로 100% 호환.
  - `fitContactsFold()` & `fitDoneLists()`: 균일 카드 높이로 절단 경계 정확도 향상.
  - `swipeToDelete()` ([`js/app.js`](../js/app.js) L492): `.folder-row` / `.folder` 구조 유지로 스와이프 삭제 100% 호환.
  - `wireDialog()` & `animateClose()` ([`js/motion.js`](../js/motion.js)): `<dialog>` 자체 애니메이션 유지(내부 셸만 flex column 분할).
  - `armed()` ([`js/app.js`](../js/app.js) L2022) & [`js/account.js`](../js/account.js) 2탭 삭제: 버튼 폭 확장 시 줄바꿈·오버플로 방지.
  - 기존 단위 테스트(`tests/*.test.js`) 전부 무영향.
- **라이트/다크 모드 토큰 동기화 체크**
  - `:root`, `:root[data-theme="dark"]`, `@media (prefers-color-scheme: dark)` 3곳에 새 토큰(`--card-surface` 등) 100% 동일 선언, 컴포넌트 하드코딩 hex 0건.

---

## 3. 10개 영역 전수 검사 상세 매트릭스

| # | 영역 / 화면 | 현재 발견된 핵심 디자인·배치 문제 | 개선안 | 대상 파일 |
|---|---|---|---|---|
| 1 | **전역 UI 원형** (버튼·입력·칩·모달·타이포) | 닫기 버튼 44px/32px 혼재, `.text-btn` 매직넘버 정렬 & 좌측 10px 들뜸, 흰-위-흰 카드 경계 실종, 모달 헤더 스크롤 이탈, `17px/22px`+`anywhere` 끊김 | `.icon-btn`(34px)/`.is-lg`(38px) 2규격, `.text-btn` flex 통일 + `.btn-chip`/`.btn-primary`, `--card-surface` 도입, `.modal-shell` 고정헤더, `15px/22px`+`break-word` | `css/board.css` |
| 2 | **전역 셸 & 로그인** (Topbar·Hero·Usage·Login) | 모바일 Topbar 1행 잘림 & `<=350px` 계정 버튼 소실, `.usage-text` 360px 꺾임, `.login-error` 빈 18px 점유 | `<=560px` Topbar 2단 Grid, 계정 버튼 상시 유지, `.usage-head` 2단 정돈, `.login-error:empty` 숨김 | `css/board.css`, `js/usage.js` |
| 3 | **진행 중 탭** (개인 레인·시민박명·카드·공유·연락처) | 2칸 보드 내 2열 구멍, `min-height: 340px`, `.twilight` 우측 반쪽 공백, `.note` 유령 2행 & hover 겹침 & 모바일 아바타 폭 침식, 공유 3열 높이·구분선 불일치, 연락처 헤더 깨짐 | `@container 720px` 상향, `min-height: 180px`, `.twilight` 풀폭 2분할, `.magnet` 1행 고정 + `.note-foot`/`.note-meta` + PC hover `right: 42px`, `.shared` `stretch` + `.head-title`, 연락처 아바타 통일 | `css/board.css`, `js/app.js` |
| 4 | **완료 & 휴지통 탭** | 홀수 마지막 카드 우측 50% 빈 구멍, 모바일 `.done-row` 본문 찌그러짐 & armed 점프, `.done-head` 오버플로 | `.done-view` `stretch` + `:last-child:nth-child(even)` 전폭, `<=560px` `.done-row` 2단 Grid, `.done-head` `flex-wrap` | `css/board.css` |
| 5 | **경매장 탭** (검색·차단기·배치도·차단기표) | 360px 모바일 `.pt-banks` 2열(145px) 붕괴, `.pt-sub` 2줄 충돌, `.map-legend` 우측 붕뜸, `.map-head` 구분선 부재 | `<=680px` `.pt-banks` 1열 스택 전환, `.pt-sub` `flex-wrap`, `.map-legend` 모바일 좌측 정렬, `.map-head` 구분선 + PC `.pt-bank` 서브 카드화 | `css/board.css`, `js/auctionview.js` |
| 6 | **검침일지 탭** (달력·월 누계·일별/점검 표) | 다크모드 `.jn-stale` 경고 대비 붕괴, 헤더 구분선 부재, `.jn-sum` 구분 약함, 표 외곽/병합열 구분 약함 | `.jn-stale` 라이트/다크 고대비 토큰, `.jn-head` 구분선, `.jn-sum` 4열 미니 카드, `.jn-table-wrap` 라운드 테두리 + 세로 구분선 | `css/board.css`, `js/journalview.js` |
| 7 | **PDF 문서함** (목록·폴더·더보기·표시본·검산/병합·편집기) | `.doc-row`/`.buyer-preview` 흰-위-흰 경계 실종, PC 사이드바 구분선 부재, 모바일 `.doc-selfoot` 6버튼 과밀, `.audit-sheet` 스크롤 시 헤더 이탈·360px 표 찌그러짐, 편집기 저장 버튼 약함·모바일 툴바 난줄바꿈 | `--card-surface`+테두리 경계 복원, 사이드바 구분선, `<=520px` `.doc-selfoot` 3×2 그리드, `.audit-sheet` 고정헤더+verdict 배너+열폭 최적화, 편집기 `.btn-primary`+툴바 2그룹화 | `css/board.css`, `js/app.js` |
| 8 | **사진첩** (목록·폴더·그리드·사진 뷰어) | 스크롤 시 헤더 이탈, 14% 틴트 과다, 360px 사진 그리드 2열 애매, 폴더 액션 클릭감 약함, 뷰어 버튼 32px 불일치 | 고정헤더+내부 스크롤, 8% 차분한 틴트, `.folder` 테두리+`.btn-chip`, `minmax(88px, 1fr)` 3열 정사각 그리드, `.photo-bar` 36px 통일 | `css/board.css`, `js/app.js` |
| 9 | **근무 달력 팝업** | 360px 모바일 `.cal-head` 가로 오버플로(324px > 312px), 주별 셀 높이 미세 불균형, `.cal-what` 정렬 약함 | `.cal-head` 구분선 + `<=420px` `34px` 버튼·`18px` 타이틀, `grid-auto-rows: 1fr`, `.cal-detail` 테두리 + `.cal-what` 우측 정렬 | `css/board.css`, `js/calendar.js` |
| 10 | **내 계정 설정 팝업** (`업무 보드` 클릭) | 스크롤 시 헤더 이탈, 비밀번호 폼 상시 240px 점유, 로그아웃 최하단 매몰, 권한 라벨 열 불일치, 5버튼 들뜸/난줄바꿈, `칸 관리` 2줄 낭비 & 설명문 깨짐 | 고정헤더+내부 스크롤, 프로필+로그아웃 통합 카드, 비밀번호 접힘 아코디언(`pwOpen`), `계정 관리` 3단 카드(`58px` `.acct-grid`+칩 버튼), `칸 관리` 1행 그룹 리스트+`.acct-desc` | `css/board.css`, `js/account.js` |

---

## 4. 검토가 필요한 주요 결정 사항

> [!IMPORTANT]
> 실제 코드 수정 전 아래 6가지 핵심 설계 방향을 최종 확인합니다.

1. **모바일 상단바(≤ 560px) 2단 전환**: 1행(`업무 보드` 계정 버튼 ↔ 동기화 상태) / 2행(전폭 `진행 중·완료·경매장` 탭) 구조 적용 여부
2. **PC 2칸 보드 카드 1열 스택 유지 (`@container` 540px → 720px)**: 2칸 뷰는 1열 스택으로 빈공간 제거, 1칸 단독 넓은 뷰(720px+)만 다열 그리드 적용 여부
3. **한글 타이포그래피 & 줄바꿈 교정**: 카드 본문 `17px/22px` → `15px/22px`(헤더 `18px Bold`와 위계 분리) + `overflow-wrap: break-word` 적용 여부
4. **경매장 분전반 차단기표 모바일 1열 전환 (≤ 680px)**: 360px 모바일 2열 붕괴를 없애기 위해 좌측 뱅크 → 우측 뱅크 1열 스택으로 전환할지 여부
5. **모달 공통 UX 업그레이드**: `PDF·사진첩·검산/병합·내 계정·달력` 모두 **고정 헤더 + 내부 스크롤** 통일, PDF 선택바 모바일 3×2 그리드, `내 계정` 프로필 상단 `로그아웃` 배치 및 `비밀번호 변경` 접힘 아코디언(`defaultPw` 시 자동 펼침) 적용 여부
6. **배포 방식**: 검증 완료 후 `main` 브랜치 커밋·푸시(Vercel 자동 배포) 여부

---

## 5. 파일별 수정 대상 요약

- [`css/board.css`](../css/board.css): 전역 토큰·버튼·입력·칩·모달 셸 통일 + 10개 영역 전체 레이아웃·반응형·다크모드 교정
- [`js/app.js`](../js/app.js): 공유/연락처 `.head-title` 및 연락처 아바타, 카드 `.note-foot`/`.note-meta` 분리, 사진첩/PDF 모달 고정헤더·주버튼 클래스 적용
- [`js/account.js`](../js/account.js): 고정헤더+내부 스크롤 셸, 프로필+로그아웃 통합, 비밀번호 아코디언(`pwOpen`), 3단 계정 카드(`.acct-grid`), 1행 칸 그룹 리스트(`.acct-lane-list`)
- [`js/auctionview.js`](../js/auctionview.js): `.map-title` 헤더 정합 및 줌 버튼 규격 통일
- [`js/journalview.js`](../js/journalview.js): `.jn-sum` 미니 카드, `.jn-table-wrap`, `.jn-legend` 항목 그룹화
- [`js/calendar.js`](../js/calendar.js): `.cal-head` 버튼 규격 통일
- [`js/usage.js`](../js/usage.js): `.usage-head` 2단 헤더 구조화

---

## 6. 검증 계획

1. **정적 · 토큰 · 콘솔 무결성 검증**
   - `css/board.css` 라이트/다크 3개 블록 토큰 1:1 일치 및 하드코딩 hex 0건 확인.
   - 전 JS 모듈 로드 시 브라우저 콘솔 에러 0건 및 드래그·편집·스와이프·모달 열기/닫기 정상 작동 확인.
2. **전 화면 반응형 시각 검증 (Headless Edge 스크린샷 매트릭스)**
   - **뷰포트**: 데스크톱(`1440×900`, `1280×800`, `960×800`) + 모바일(`430×932`, `390×844`, `360×780`)
   - **테마**: 라이트 모드 + 다크 모드
   - **검수 대상**: `진행 중`(2칸/1칸) · `완료`/`휴지통` · `경매장`(배치도/차단기표) · `검침일지` · `PDF 문서함`(목록/선택모드/표시본/검산/편집기) · `사진첩`(목록/뷰어) · `근무 달력` · `내 계정`
3. **GitHub 반영 & 실배포 확인**
   - `git diff` 최종 검수 → 커밋·푸시(`origin/main`) → `https://elec-board.vercel.app/` 실배포 확인.
