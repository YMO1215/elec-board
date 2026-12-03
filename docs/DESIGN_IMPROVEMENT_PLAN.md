# `elec-board` 전반 디자인 개선 계획서

> 대상 페이지: https://elec-board.vercel.app/
> 저장소: [YMO1215/elec-board](https://github.com/YMO1215/elec-board)
> 작성일: 2026-12-04
> 상태: **계획서 선반영 (코드 수정 전 검토용)**

---

## 1. 목적 및 배경

`elec-board` 전체 화면(상단바·히어로·업무 보드·공유 스트립·연락처·완료/휴지통·경매장 배치도·검침일지·각종 다이얼로그)에 걸쳐 나타나는 시각적 불균형과 반응형 레이아웃 문제를 근본적으로 해결하기 위해 **5회 재귀 브레인스토밍**을 거쳐 개선 방향과 구체적 수정안을 정리한 문서입니다.

기존 iOS 스타일 디자인 토큰(라이트/다크 모드)과 모든 기능(드래그 앤 드롭, 인라인 편집, 코멘트, 사진첩, PDF, 경매장 배치도, 검침일지, 계정 관리)을 100% 유지하면서 다음 4대 과제를 해결합니다.

1. **보드 내 의도치 않은 빈공간 제거**: 글자 길이 차이에 따른 다열 그리드 구멍, 과도한 `min-height`, `.twilight` 반쪽 배치로 인한 우측 공백, `.note` 내부의 유령 그리드 행(row 2/3) 제거
2. **좌우 행·열 배치 일치 & 정돈감 확립**: 상단 레인·공유 스트립(공통/정기/경매장)·연락처·완료·경매장·검침일지 전 섹션의 패딩·헤더 높이·구분선·하단선 수직/수평 레일 통일
3. **글자 배치 & 한글 타이포그래피 위계 정돈**: 빡빡한 `17px/22px` 본문을 읽기 편한 `15px/22px`(행간 1.47) 5단계 스케일로 재편하고, `overflow-wrap: anywhere`를 `break-word`로 교정하여 자연스러운 한글 줄바꿈 구현
4. **모바일 의도치 않은 줄바뀜 및 짤림 전면 해결**: 상단바(Topbar)·히어로 날짜·공유 헤더·카드 담당자 배지·완료/휴지통 행·경매장 차단기표(2열 붕괴)·달력/PDF 다이얼로그의 모바일 레이아웃 전면 보강

---

## 2. 5회 재귀 브레인스토밍 (Recursive Brainstorming)

```mermaid
flowchart LR
  R1["1차: 전수 감사<br/>증상 → 구조적 원인 해부"] --> R2["2차 비판 & 전환<br/>빈공간 제로 vs 행열 일치"]
  R2 --> R3["3차 비판 & 재설계<br/>카드 내부 그리드 & 도구바"]
  R3 --> R4["4차 비판 & 확장<br/>전 페이지 통일 & 모바일 전수 교정"]
  R4 --> R5["5차 종합 검증<br/>인터랙션·토큰·회귀 리스크 차단"]
```

### Round 1 — 표면 증상 너머의 구조적 원인 해부 (Root-Cause Audit)

- **보드 내 의도치 않은 빈공간 원인**
  - [`css/board.css`](../css/board.css) L349–353: `@container (min-width: 540px)`에서 `.lane .drop`이 `repeat(auto-fill, minmax(250px, 1fr))` + `align-items: start`로 전환됨. 2칸(이강현·박영모) 구성에서 각 칸 폭이 약 `590px`이 되어 내부가 2열로 쪼개지고, 옆 카드가 길어지면 짧은 카드 아래에 커다란 사각형 빈공간이 발생.
  - `.lane`의 고정 `min-height: 340px` 때문에 카드가 1~2개뿐일 때 하단이 텅 비어 보임.
  - `.twilight`(시민박명)가 `grid-column: 1 / -1; justify-self: start; min-width: min(100%, 360px)`로 설정되어 우측 절반이 빈 데드 스페이스가 됨.
  - `.note` 내부 그리드에서 `.magnet`이 항상 `grid-row: 1 / span 2`를 점유하고 `.note-tools`가 `grid-row: 3`에 고정되어, 코멘트가 없어도 빈 2행과 `row-gap`이 생김.
- **좌우 행·열 불일치 원인**
  - `.lane-head` / `.common-head`는 `padding: 0 4px 12px`인데 `.drop`은 `padding: 4px; margin: 0 -4px`라 헤더 좌우 끝과 카드 좌우 끝이 4px 어긋남.
  - `.lanes`는 `align-items: stretch`인 반면 `.shared`와 `.done-view`는 `align-items: start`라 형제 칼럼의 하단 라인이 들쭉날쭉함.
  - `.common-head`에 `h2`와 `p`(부제목)가 한 줄에 나란히 있어 좁은 폭에서 `p`가 2줄로 꺾이며 3개 칼럼의 구분선(`border-bottom`) 높이가 서로 어긋남.
- **모바일 의도치 않은 줄바뀜·짤림 원인**
  - 360~430px 모바일에서 상단바 1행에 로고 + 동기화 + 3등분 세그먼트가 몰려 동기화 문구가 잘리고 `<= 350px`에서는 `내 계정` 버튼 자체가 `display: none`으로 사라짐.
  - `.done-row`가 좁은 모바일에서 본문과 `되돌리기 / 삭제` 버튼을 한 줄에 배치해 본문이 2~3단어마다 꺾임.
  - 경매장 분전반 차단기표(`.pt-banks`)가 360px 모바일에서도 2열(`145px`씩)을 강제해 이름표·기둥 문구가 심하게 잘리고 줄바뀜됨.
  - `.note`의 `정기 업무`/`경매장` 카드에서 `.disclose-wrap`(담당자 아바타 2~4개 + 화살표)이 1행 우측 폭을 최대 114px 차지해 제목 글자가 좁게 줄바뀜됨.

---

### Round 2 — 1차 진단 비판: "빈공간 제로"와 "다열 활용"의 딜레마 해결

- **1차에 대한 비판**
  > *"무조건 1열 스택만 쓰면 1인 계정(1칸 단독, 폭 1200px)일 때 1줄짜리 카드 오른쪽 85%가 텅 비지 않는가? 반대로 2열 그리드에서 `stretch`를 쓰면 짧은 카드 내부 하단이 텅 비지 않는가?"*
- **재귀 도출안**
  1. **컨테이너 임계값 상향 (`540px` → `720px`)**: 2칸 보드(각 칸 ~590px)는 한글 카드를 1열로 읽기에 가장 쾌적한 폭(`550~600px`)임. 2칸 이상일 때는 각 레인 내부를 깔끔한 **1열 스택**으로 유지해 행 간 빈공간과 좁은 줄바꿈을 **원천 제거**함.
  2. **1칸 단독 뷰(`>= 720px`) 최적화**: 넓은 1칸에서만 `grid-template-columns: repeat(auto-fill, minmax(320px, 1fr))` + `align-items: stretch` 적용. 카드당 최소 폭을 `250px` → `320px`으로 넓혀 한글 1~2줄 내 수렴률을 높이고, 카드 하단 메타/푸터를 `margin-top: auto`로 자연스럽게 바닥 정렬해 행의 상·하단선이 칼같이 맞도록 함.
  3. **`.lane` 최소 높이 현실화**: PC `min-height: 180px`(기존 `340px`), `.drop` `min-height: 76px`(기존 `120px`)로 축소해 불필요한 흰 공백 박스 제거.
  4. **`.twilight` 풀폭 대칭화**: `justify-self: stretch; width: 100%;` 2분할 균등 인포 스트립(`시민박명` | `일출·일몰`)으로 변경해 우측 공백을 0으로 만들고 시각적 안정감 확보.

---

### Round 3 — 2차 설계 비판: 카드(`.note`) 내부 유령 행·툴바 겹침·여백 비대칭 해체

- **2차에 대한 비판**
  > *"외부 그리드만 정돈해도 카드 하나하나의 내부가 비대칭이고, PC hover 시 도구바가 공통/정기/경매장의 화살표 버튼을 가리며, 모바일에서 담당자 아바타가 제목 폭을 갉아먹으면 여전히 어수선하다."*
- **재귀 도출안**
  1. **`.note` 내부 그리드 정규화**:
     - `.magnet`을 `grid-row: 1`에만 정확히 배치(유령 `row 2` 소멸).
     - 좌측 상태바(`::before`)와 패딩을 좌우 대칭 감각으로 재조정(`padding: 10px 12px 10px 8px`, `.magnet` 22px, `column-gap: 6px`).
  2. **담당자 배지(`.mini-dots`)와 사진 칩(`.photo-mark`) 통합 메타 슬롯(`.note-meta`)**:
     - 1행 우측에는 컴팩트한 `.disclose` 화살표 버튼(30×30)만 두어 **제목 텍스트 가로폭을 최대로 보호**.
     - 담당자 아바타/점(`.mini-dots`)과 사진 칩(`.photo-mark`)은 하단 메타/푸터 행(`.note-foot`) 좌측에 나란히 배치. 비어 있을 때는 `display: none`으로 **0px 공간만 차지**.
  3. **PC Hover 툴바 겹침 완전 해결**:
     - 데스크톱(`hover: hover`)에서 `.note:has(.disclose) .note-tools`의 `right`를 `42px`로 오프셋하여 화살표 버튼과 **단 1px도 겹치지 않게** 분리.
     - 터치 기기에서는 `.note-foot` 좌측에 `.note-meta`, 우측에 `.note-tools`가 한 줄에 정돈되어 불필요한 세로 부풀림 제거.

---

### Round 4 — 3차 설계 비판: 페이지 전체 4대 뷰 + 모바일 줄바뀜 전수 통일

- **3차에 대한 비판**
  > *"메인 보드만 깔끔하고 상단바·공유 헤더·연락처·완료/휴지통·경매장·검침일지·다이얼로그가 제각각이면 '페이지 전체의 정돈된 느낌'이 깨진다."*
- **재귀 도출안**
  1. **전 섹션 통일 패널 규격**: `.lane`, `.common`, `.contacts`, `.done-card`, `.map-view`, `.journal-view` 모두 동일한 패딩 토큰(`--pad-panel: 16px`, 모바일 `14px`), 동심원 곡률(`--r-lane: 16px` / `--r-card: 12px`), 헤더-본문 좌우 0px 수직 레일 정렬 적용.
  2. **공유 스트립(`.shared`) & 연락처(`.contacts`) 헤더 2줄 규격화 + 하단선 일치**:
     - `.common-head`의 제목(`h2`) + 부제목(`p`)을 `.head-title` 세로 2줄 스택(`white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`)으로 통일 → PC 3열 및 모바일 어디서도 헤더 높이와 구분선(`border-bottom`)이 픽셀 단위로 완벽 일치.
     - `.contacts` 헤더에도 동일한 아바타 배지(`연`)와 `.head-title`을 적용해 보드 전체 카드 시각 리듬 일체화.
     - `.shared`와 `.done-view`에 `align-items: stretch` 적용, `.done-view`에서 홀수 마지막 카드(`.done-card:last-child:nth-child(even)`)는 전폭(`grid-column: 1 / -1`)으로 확장해 우측 50% 빈 구멍 제거.
  3. **모바일 상단바(`<= 560px`) 2단 iOS 네비게이션 패턴 전환**:
     - HTML 변경 없이 CSS Grid + `.head-tools { display: contents; }`로 **1행: 로고+업무 보드(내 계정) ↔ 동기화 상태**, **2행: 전폭 100% 세그먼트 탭** 구성. `<= 350px`에서 계정 버튼이 사라지던 버그도 완전 해결.
  4. **모바일 전용 줄바뀜 전수 교정**:
     - `.done-row` (`<= 560px`): 상단 `체크+본문(전폭)` / 하단 `날짜(좌) + 버튼(우)` 2단 그리드로 전환(본문 찌그러짐 & armed 버튼 점프 차단).
     - `.pt-banks` (`<= 680px`): 2열 → 1열 스택 전환(좌측 뱅크 → 우측 뱅크) + `.pt-sub` `flex-wrap: wrap`.
     - `.cal-head` (`<= 420px`): 버튼 `36px` + 간격 `4px` + 제목 `18px`로 360px 오버플로 제거.
     - `.doc-selfoot` (`<= 480px`): 6개 액션 버튼 3×2 컴팩트 그리드 전환으로 armed/라벨 깨짐 방지.
     - `.hero` (`<= 430px`): 날짜 크기 및 요일 축약 타이밍 보정.

---

### Round 5 — 최종 종합 검증 & 회귀 리스크 차단 (Final Synthesis)

- **타이포그래피 & 한글 줄바꿈 전역 원칙**
  - `body` 기본값: `15px / 22px` (`letter-spacing: -0.018em`, `word-break: keep-all`).
  - 5단계 위계:
    - 페이지 타이틀(`.date-btn`, `.done-head h2`, `.login-title`): `26px / 32px` (모바일 `21px / 28px`), `700`
    - 섹션 타이틀(`.name`, `.common-head h2`, `.done-card-head h3`, `.map-title h2`, `.jn-head h2`, `.cal-title`): `18px / 24px`, `700`
    - 카드 본문(`.note-text`, `.done-text`, `.contact-company`): `15px / 22px`, `600`
    - 보조 본문(`.comment-text`, `.contact-name`, `.contact-phone`): `14px / 20px`, `400~500`
    - 캡션·메타(`.count`, `.common-head p`, `.done-date`, `.comment-time`, `.usage-text`): `12px / 16px`, `500`, `tabular-nums`
  - 전역 `overflow-wrap: anywhere` → `overflow-wrap: break-word` 교정으로 무작위 1글자 끊김 해소.
  - 카드 표면 토큰 `--card-surface`(라이트 `#f6f6f8` / 다크 `#242426`) 추가 (라이트/다크 3곳 동일 선언 규칙 준수).
  - `.text-btn` 아이콘 정렬을 `vertical-align: -3px` 대신 `inline-flex; align-items: center; gap: 4px;`로 표준화.
- **기존 JS 인터랙션 호환성 검증**
  - `zoneIndex()` ([`js/app.js`](../js/app.js) L2509): `getComputedStyle(zone).gridTemplateColumns`를 동적으로 읽으므로 `@container` 임계값 변경과 100% 호환.
  - `complete()` 접힘 애니메이션 ([`js/app.js`](../js/app.js) L1795): `.drop`의 `gap: 8px` 유지로 완벽 호환.
  - `fitContactsFold()` & `fitDoneLists()`: 카드 높이가 균일하게 정돈되면서 접힘 경계 절단 정확도 향상.
  - 기존 단위 테스트(`tests/*.test.js`) 전부 무영향 유지.

---

## 2-1. 「내 계정」 설정 팝업 (`업무 보드` 클릭 팝업) 5회 재귀 브레인스토밍

상단 `업무 보드` 버튼을 눌렀을 때 열리는 설정 팝업(`dialog.cal.account`, [`js/account.js`](../js/account.js), [`css/board.css`](../css/board.css) L1494–1526)을 별도로 5회 재귀 브레인스토밍한 결과입니다.

### Round 1 — 설정 팝업 현황 감사 (7대 구조적 문제)

1. **스크롤 시 헤더 이탈**: `dialog.cal.account` 전체가 통째로 스크롤되어 아래쪽 `계정 관리`·`칸 관리`를 볼 때 `내 계정` 타이틀과 `✕` 닫기 버튼이 화면 위로 사라짐.
2. **상단 공간 과점유**: `비밀번호 변경` 입력칸 3개 + 버튼이 **항상 펼쳐져 있어** 약 240px의 상단 영역을 매번 차지(관리자 기능을 쓰려면 매번 스크롤 강제).
3. **`로그아웃` 접근성 저하**: `로그아웃` 버튼이 긴 관리자 목록 맨 아래에 파묻혀 있음.
4. **권한 토글 좌우 열 불일치**: 각 계정 카드(`.acct-row`) 안의 `보이는 칸`과 `검침일지` 라벨 폭이 고정되지 않아 두 행의 토글 버튼 세로 시작선이 어긋남.
5. **하단 5개 관리 버튼 좌측 들뜸 & 모바일 난줄바꿈**: `.acct-actions`에 `아이디 바꾸기 · 이름 바꾸기 · 비밀번호 초기화 · 관리자 지정 · 삭제` 5개 버튼이 `.text-btn` 기본 `padding: 0 10px` 탓에 좌측 10px 들떠 있고, 모바일에서 2~3줄로 들쭉날쭉하게 꺾임.
6. **`칸 관리`의 공간 낭비 & 제목 설명문 깨짐**: `h3` 안에 인라인 `span`으로 긴 설명(`삭제하면 그 칸의 업무는 휴지통으로(30일 안에 복구)`)이 붙어 모바일에서 지저분하게 줄바뀜되고, 각 칸 행(`.acct-lane-row`)이 이름 1줄 + 삭제 버튼 1줄로 불필요하게 2줄을 차지.
7. **불필요한 빈공간 & 구분 약화**: `.acct-msg { min-height: 16px; }` 때문에 오류 없을 때도 매번 16px 공백이 발생하고, 섹션 간 시각적 구획이 얇은 가로선뿐이라 한 덩어리처럼 복잡해 보임.

### Round 2 — 1차 비판: 정보 위계 & 접힘/펼침 동선 최적화

- **비판**: *"자주 쓰지 않는 비밀번호 변경 폼과 자주 쓰는 로그아웃·계정/칸 관리를 같은 무게로 세로 나열하면 팝업이 길고 산만해진다."*
- **개선 방향**
  - **고정 헤더 + 내부 스크롤 셸**: `dialog.cal.account`를 `dialog.cal.docs`와 동일한 고정 헤더(`내 계정` + `✕` 상단 고정, 하단 헤어라인) + 내부 스크롤 영역(`.acct-scroll`)으로 분리.
  - **프로필 요약 카드(`.acct-me`)에 `로그아웃` 통합**: 좌측 `아바타 + 이름 / 아이디·역할 배지`, 우측 `로그아웃` 버튼 배치 → 팝업을 열자마자 즉시 본인 상태 확인 및 로그아웃 가능.
  - **`비밀번호 변경` 접힘 아코디언(`.acct-fold`)**: 기본 비밀번호(`defaultPw === true`)일 때만 경고 배너와 함께 자동 펼침, 이미 변경한 평소에는 깔끔한 1줄 행(`비밀번호 변경 ⌄`)으로 접어두어 상단 시야 확보.

### Round 3 — 2차 비판: `계정 관리` 카드 내부 3단 행·열 정렬

- **비판**: *"계정 카드 하나에 이름·권한·칸 토글·검침일지·5개 관리 버튼이 다 들어있는데, 내부 격자를 맞추지 않으면 여전히 복잡하다."*
- **개선 방향**
  - 각 계정 카드(`.acct-row`)를 `--card-surface` + `0.5px` 헤어라인 테두리의 독립 카드로 정돈하고 내부를 명확한 **3단 구조**로 구획:
    1. **상단 신원 행(`.acct-who`)**: `이름` + `아이디`(보조색) + `최고 관리자` 배지(1행 깔끔 유지).
    2. **중단 권한 격자(`.acct-grid`)**: `grid-template-columns: 58px minmax(0, 1fr)` 고정 라벨 열 적용 → `보이는 칸` 행과 `검침일지` 행의 **라벨·토글 버튼 시작선이 1px 오차 없이 수직 정렬**.
    3. **하단 관리 액션 바(`.acct-actions`)**: 얇은 상단 구분선(`border-top`) 아래, 좌측 끝이 딱 맞는 컴팩트 보조 버튼(`padding: 0 8px`, `border-radius: 8px`, `background: var(--secondary-background)`, `border: 0.5px solid var(--separator)`, `white-space: nowrap`)으로 그룹화하고 위험 액션(`삭제`)은 색상으로 명확히 구분.

### Round 4 — 3차 비판: `칸 관리` iOS 그룹 리스트화 & 섹션 헤더 정돈

- **비판**: *"`칸 관리`는 항목당 버튼이 1개뿐인데 계정 카드와 같은 2줄 카드로 놓으면 세로 공간이 2배로 낭비되고, 제목 옆 긴 안내문이 꺾인다."*
- **개선 방향**
  - 모든 `.acct-block` 헤더를 **제목(`h3`, 15px Bold) + 별도 줄 보조 설명(`<p class="acct-desc">`, 12px secondary)**으로 분리 → 모바일/PC 어디서도 어색한 인라인 줄바꿈 0.
  - `칸 관리`를 **iOS 설정 그룹 리스트(`.acct-lane-list`)**로 정돈: 둥근 카드 하나 안에 헤어라인으로 구분된 **1행 리스트**(`[아바타 + 칸 이름 + 삭제됨 배지]` ↔ `[칸 삭제 / 복구]`), 좌우 끝 칼정렬 및 세로 높이 약 50% 절감.
  - `계정 추가` 폼(`.acct-add-form`)에도 명확한 카드 테두리와 정돈된 입력 간격, 우측 정렬 액션 바 적용.

### Round 5 — 최종 검증: 상태 보존·접근성·모바일 대응

- `openAccount()` 내부 `paint()` 재호출 시 `<details>` 열림 상태(`pwOpen`)를 클로저 상태로 유지해 입력 오류나 계정 수정 후 폼이 갑자기 닫히지 않도록 보장.
- `.acct-msg:empty { display: none; }`으로 평소 유령 공백 제거.
- 모바일(`<= 480px`)에서 `.acct-grid` 라벨 폭(`54px`), 프로필 카드 `로그아웃` 버튼 `white-space: nowrap`, `.acct-actions` 균일 간격(`gap: 6px`) 보장.
- 기존 서버 API(`api/auth?action=...`), 2탭 삭제 확인, 라이트/다크 토큰 시스템 100% 호환.

---

## 3. 검토가 필요한 주요 결정 사항

> [!IMPORTANT]
> 실제 코드 반영 전 아래 5가지 디자인 방향을 확정합니다.

1. **모바일 상단바(≤ 560px) 2단 레이아웃 전환**: 1행(`업무 보드` 계정 버튼 ↔ 동기화 상태) / 2행(전폭 `진행 중 · 완료 · 경매장` 탭) 구조 채택 여부 (PC/태블릿은 기존 1행 유지)
2. **PC 2칸 보드 카드 1열 스택 유지 (`@container` 540px → 720px)**: 2칸 뷰에서 각 칸을 1열로 정돈해 글자 길이별 빈공간을 제거하고, 1칸 단독 넓은 뷰(720px+)에서만 다열 그리드 적용 여부
3. **한글 타이포그래피 스케일 정돈**: 카드 본문 `17px/22px` → `15px/22px` (헤더 `18px Bold`와 위계 분리) 및 `overflow-wrap: break-word` 적용 여부
4. **「내 계정」 설정 팝업 정리**: 고정 헤더 + 내부 스크롤, 프로필 카드 우측 `로그아웃` 배치, `비밀번호 변경` 접힘 아코디언(`defaultPw` 시 자동 펼침), `계정 관리` 3단 정렬 카드(58px 고정 라벨 열), `칸 관리` 1행 그룹 리스트 적용 여부
5. **배포 방식**: `main` 브랜치 직접 커밋·푸시(Vercel 자동 배포) vs 별도 브랜치/PR 진행 여부

---

## 4. 파일별 수정 계획

### A. [`css/board.css`](../css/board.css)

| 영역 | 현재 문제 | 수정안 |
|---|---|---|
| 토큰 (`:root` / 다크) | 패널·카드 패딩 혼재, 카드 표면 대비 약함 | `--card-surface`, `--pad-panel: 16px` (모바일 `14px`), `--r-card: 12px` 추가 |
| `body` 타이포 | `17px/22px` 빡빡한 행간, `anywhere` 끊김 | `15px/22px`, `-0.018em`, `overflow-wrap: break-word` |
| `.topbar` / `.segmented` | 360~430px 잘림, `<=350px` 계정 버튼 소실 | `<=560px` CSS Grid 2단 전환 (`.head-tools { display: contents }`), 계정 버튼 상시 표시 |
| `.hero` / `.date-btn` | 380~410px 충돌 여지, 높이 미세 어긋남 | `26px/32px` (모바일 `22px` → `20px`), `hero-tools` 수직 중앙 정렬 |
| `.lanes` / `.lane` / `.drop` | 2칸에서 2열 쪼개짐 → 빈공간, `min-height: 340px`, 헤더·본문 4px 어긋남 | `@container (min-width: 720px)` 상향, `min-height: 180px`, `.drop` `min-height: 76px`, 헤더·본문 좌우 0px 수직 정렬 |
| `.twilight` | `justify-self: start`로 우측 절반 공백 | `justify-self: stretch; width: 100%;` 2분할 균등 인포 스트립 |
| `.note` / `.magnet` / `.note-tools` | 유령 row 2 생성, PC hover 시 `.disclose` 덮음, 모바일 아바타가 제목 폭 축소 | `.magnet` `grid-row: 1` 고정, `.note-foot` 도입, PC `.note:has(.disclose) .note-tools { right: 42px; }` |
| `.shared` / `.common-head` | `align-items: start` 들쭉날쭉, 부제목 2줄 꺾임으로 구분선 높이 불일치 | `align-items: stretch`, `.head-title` 2줄 스택(`nowrap`+`ellipsis`) |
| `.contacts` / `.contact` | 헤더 아바타 부재, 안내문 모바일 3~4줄 꺾임, 카드 테두리 부재 | `.head-title` + 아바타 통일, `.contact` 헤어라인 테두리 + `--card-surface` |
| `.done-view` / `.done-row` | 홀수 마지막 카드 우측 50% 공백, 모바일 본문 찌그러짐 | `align-items: stretch`, `:last-child:nth-child(even)` 전폭 확장, `<=560px` `.done-row` 2단 Grid |
| `.map-view` / `.pt-banks` | 360px 모바일 2열 붕괴, `.pt-sub` 꺾임 | `<=680px` `.pt-banks` 1열 스택 전환, `.pt-sub` `flex-wrap: wrap` |
| `.journal-view` / 다이얼로그 | `.cal-head` 360px 오버플로, `.doc-selfoot` 6버튼 과밀 | `.cal-head` 모바일 `36px` 버튼, `.doc-selfoot` 모바일 3×2 그리드, `.text-btn` `inline-flex` 통일 |
| `dialog.cal.account` (`.acct-*`) | 스크롤 시 헤더 이탈, 비밀번호 폼 상시 과점유, 라벨 열 불일치, 5버튼 들뜸/난줄바꿈, `칸 관리` 2줄 낭비 | 고정 헤더+내부 스크롤, 프로필+로그아웃 통합 카드, `.acct-fold` 아코디언, `.acct-grid` 58px 고정 라벨 열, 칩형 액션 바, `.acct-lane-list` 1행 그룹 리스트 |

### B. [`js/app.js`](../js/app.js)

기존 기능·상태·접근성 속성은 유지하면서 정렬에 필요한 DOM 구조 2곳만 최소 수정합니다.

1. **`.common-head` & `.contacts` 헤더 구조 통일 (`render()`, `renderContacts()`)**
   - `h2`와 `p`를 `<div class="head-title">`로 감싸 3열 공유 스트립과 연락처 카드 헤더 높이를 픽셀 단위로 동일하게 고정.
   - `.contacts` 헤더에 동일한 아바타 배지(`avatar("contact-av", "연")`) 추가.
2. **`.note` 카드의 메타/도구 푸터 분리 (`noteEl()`, `discloseButton()`)**
   - `discloseButton()`이 `{ button, dots }`를 분리 반환하도록 정리하여 1행 우측 끝에는 `.disclose` 버튼만 배치하고, `.mini-dots`(담당자 아바타/점)와 `photoMark(task)`는 하단 `.note-foot > .note-meta`에 배치.

### C. [`js/account.js`](../js/account.js)

기존 인증 API·권한 로직·2탭 삭제 확인을 100% 유지하면서 설정 팝업(`openAccount()`)의 정보 구조와 정렬을 개선합니다.

1. **고정 헤더 + 스크롤 본문 셸**: `.acct-head`(제목 + 닫기)와 `.acct-scroll`(내용) 분리.
2. **프로필 카드 + `로그아웃` 상단 통합**: `.acct-me` 우측에 `로그아웃` 버튼 배치.
3. **`비밀번호 변경` 접힘 아코디언(`pwOpen` 상태 보존)**: `me.defaultPw`일 때만 기본 펼침, 평소에는 1줄 요약으로 접어 상단 시야 확보.
4. **`계정 관리` 3단 카드 & `.acct-grid` 정렬**: `보이는 칸`과 `검침일지` 행을 고정 라벨 열 그리드로 수직 정렬, 하단 관리 버튼 칩 그룹화.
5. **`칸 관리` 1행 그룹 리스트 & `.acct-desc` 분리**: 제목 인라인 `span`을 별도 `<p class="acct-desc">`로 분리하고 각 칸을 1행 좌우 배치로 정돈.

---

## 5. 검증 계획

1. **정적·토큰 무결성 점검**
   - `css/board.css` 라이트/다크 토큰 쌍(`:root`, `[data-theme="dark"]`, `prefers-color-scheme: dark`) 일치 확인.
   - 브라우저 콘솔 에러 0건 및 드래그·편집·접기·완료·모달 인터랙션 동작 확인.
2. **반응형 시각 검증 (Headless Edge 스크린샷 육안 검수)**
   - 로컬 정적 서버 + 현실적인 한글 테스트 데이터(짧은 1줄 카드, 3~4줄 긴 카드, 코멘트 다수, 사진 칩, 담당자 배지, 시민박명, 연락처, 완료/휴지통)로 아래 뷰포트 라이트·다크 모드 캡처 검증:
     - **데스크톱**: `1440×900`, `1280×800`, `960×800` (2칸 관리자 뷰 & 1칸 개인 뷰)
     - **모바일**: `430×932`, `390×844`, `360×780`
3. **배포 검증**
   - `git diff` 최종 검수 → 커밋 및 푸시 → `https://elec-board.vercel.app/` 실배포 반영 확인.
