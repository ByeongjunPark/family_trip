# 🧳 우리 가족 여행 기록

우리 가족의 모든 여행을 한 권의 앨범처럼 모아두는 웹페이지입니다.
Google Sheets를 데이터베이스로, Apps Script를 API로 사용합니다. 빌드 과정이 없는 정적 사이트(HTML/CSS/JS)입니다.

- **여행 앨범**: 연도별 폴라로이드 타임라인, 다가오는 여행 D-day, 다녀온 곳 지도
- **여행별 탭**: 일정 · 🗺️ 지도(날짜별 동선 + 실시간 내 위치 + 길찾기) · 숙소 · 경비 · 준비물 (일정이 중심: 일정의 비용 → 경비, 분류 "숙박" → 숙소 자동 연동) · 추억
- **가족**: 구성원 등록 (준비물 담당자·추억 작성자 선택에 쓰임)

---

## 1. 백엔드 설정 (최초 1회, 5분)

1. 구글시트 [가족 여행 통합 백엔드 데이터](https://docs.google.com/spreadsheets/d/1n9WLSVfhzwt358LfOpwxzAdKYgGlSGibBOPFJeuQ3XI/edit)를 엽니다.
2. **확장 프로그램 → Apps Script**를 엽니다.
3. `Code.gs` 내용을 모두 지우고 이 저장소의 [`apps-script/Code.gs`](apps-script/Code.gs)를 붙여넣은 뒤 저장합니다.
4. 상단 함수 선택에서 **`setup`** 을 고르고 **실행**합니다. 처음 실행할 때는 권한 승인 창이 뜹니다.
   - 탭(`trips`, `members`, `memories`)과 컬럼(`trip_id`, `lat`, `lng`, `currency`)을 자동으로 추가합니다.
   - `settings` 탭(password, import_from)을 만듭니다.
   - 다른 시트의 데이터를 옮기려면 `settings` 탭의 `import_from`에 그 시트 주소를 적고 `setup`을 다시 실행합니다. 탭 이름과 헤더가 같아야 하고, 같은 id는 건너뜁니다.
   - 위치가 없는 일정·숙소는 좌표를 자동으로 검색해서 채웁니다.
5. (권장) 시트에 새로 생긴 **`settings` 탭**의 `password` 행 B열에 **가족 비밀번호**를 적습니다.
   - 비밀번호를 적으면 사이트에 처음 들어올 때 로그인 화면이 뜹니다. 기기마다 한 번만 입력하면 됩니다.
   - 비워두면 누구나 접근할 수 있습니다. 바꾸면 1분 안에 반영되고, 모든 기기에서 다시 로그인해야 합니다.
   - `settings` 탭은 웹으로 내보내지 않습니다.
6. **배포 → 새 배포 → 유형: 웹 앱**을 고르고 아래처럼 설정한 뒤 배포합니다.
   - 실행 계정: **나**
   - 액세스 권한: **모든 사용자**
7. 발급된 `https://script.google.com/macros/s/…/exec` URL을 복사합니다.

> 코드를 수정한 뒤에는 **배포 → 배포 관리 → ✏️ → 버전: 새 버전**으로 다시 배포해야 반영됩니다. URL은 그대로 유지됩니다.

## 2. 웹페이지 연결 (GitHub Variable)

1. GitHub 저장소에서 **Settings → Secrets and variables → Actions → Variables 탭 → New repository variable**을 누르고 아래처럼 입력합니다.
   - Name: `API_URL`
   - Value: 웹 앱 URL (`https://script.google.com/macros/s/…/exec`)
2. **Settings → Pages → Build and deployment → Source: GitHub Actions**를 고릅니다.
3. **Actions 탭 → Deploy Pages → Run workflow**를 누릅니다. 이후에는 푸시할 때마다 자동으로 배포됩니다.

이제 모든 기기가 자동으로 시트에 연결되고, 비밀번호는 로그인 화면에서 한 번만 입력하면 됩니다.
- 초대 링크도 쓸 수 있습니다: `…/family_trip/?key=비밀번호`. 한 번 열면 그 기기에 저장되고, 주소창에서는 지워집니다.
- 참고: URL은 브라우저가 써야 하므로 배포된 `config.js`에서 보입니다. 실제 보호 수단은 가족 비밀번호입니다.

## 장소 검색 (Google Maps, 권장)

`GOOGLE_MAPS_KEY` 변수를 등록하면 구글맵과 똑같은 장소 검색을 씁니다(한국어·일본어 가게 이름 OK). 없으면 무료 대체 검색(구글 지오코더 + OpenStreetMap)을 쓰는데, 작은 식당은 잘 못 찾습니다.

1. https://console.cloud.google.com 에서 프로젝트를 만들고 **결제 계정**을 연결합니다. 가족이 쓰는 정도면 매월 무료 사용량 안에 들어갑니다.
2. **API 및 서비스 → 라이브러리**에서 **Maps JavaScript API**와 **Places API (New)**를 사용 설정합니다.
3. **사용자 인증 정보 → 사용자 인증 정보 만들기 → API 키**를 누릅니다.
4. 만든 키를 열고 아래처럼 제한을 겁니다(**필수**).
   - 애플리케이션 제한: **웹사이트** → `https://byeongjunpark.github.io/*`
   - API 제한: Maps JavaScript API, Places API (New)
5. GitHub **Settings → Secrets and variables → Actions → Variables**에서 `GOOGLE_MAPS_KEY`를 추가하고, Actions에서 Run workflow를 누릅니다.

## 사진 (구글 드라이브)
- 여행의 **📸 사진·추억** 탭에서 일차별 **📷 사진 올리기**를 누릅니다. 여러 장을 한 번에 고를 수 있습니다.
- 사진은 드라이브 [가족여행](https://drive.google.com/drive/folders/1nV5H2jF-MnVIluRl_PjvlPzjxL5w--XI) 폴더의 `YYYY-MM 여행명/N일차 (날짜)/` 폴더에 저장되고, `photos` 탭에 기록됩니다.
- 업로드할 때 긴 변 1600px JPEG로 줄여서 올립니다(빠르고 용량 절약).
- 회사 도메인 정책으로 링크 공유가 막혀 있으면 사진을 Apps Script를 통해 받아와서 보여줍니다.
- 웹에서 사진을 삭제하면 드라이브에서는 휴지통으로 이동합니다.
- 코드에는 여행 데이터가 없습니다. **모든 데이터는 구글시트 백엔드에만** 있고, URL이 없으면 연결 안내 화면이 나옵니다.

## 3. 사용 팁 (가족용)

- **위치 넣기**: 일정에 장소 이름만 적어도 위치를 자동으로 찾습니다.
  더 정확하게 하려면 구글맵 앱에서 **공유 → 링크 복사**를 한 뒤 "구글맵 링크" 칸에 붙여넣으세요. 여행지에서는 **📍 지금 있는 곳으로** 버튼을 써도 됩니다.
- **지도 탭**: 날짜 칩을 누르면 그날의 동선이 번호 순서대로 그려집니다. 장소마다 있는 **길찾기** 버튼을 누르면 구글맵 내비가 열립니다.
- **📍 내 위치**: 지도 오른쪽 위 버튼을 누르면 실시간 위치가 파란 점으로 표시됩니다. HTTPS 주소에서만 동작하고, 처음에 위치 권한을 허용해야 합니다.
- **여행 중**에 여행을 열면 오늘 날짜의 지도부터 보여줍니다.
- 휴대폰 브라우저에서 **홈 화면에 추가**를 하면 앱처럼 쓸 수 있습니다.

## 4. 데이터 구조 (schema v2)

모든 탭의 1행은 snake_case 헤더입니다. 여행에 속한 탭은 모두 `trip_id`로 `trips.id`와 연결됩니다.

| 탭 | 컬럼 |
|---|---|
| `trips` 🆕 | id, title, destination, country, start_date, end_date, travelers, cover_emoji, cover_image_url, summary, created_at |
| `members` 🆕 | id, name, role, emoji, color, birth_date, notes |
| `schedule` | id, **trip_id**, day, date, start_time, end_time, title, category, location_name, map_url, notes, status, **lat, lng**, **cost, currency, check_out_date** (v3) |
| `accommodations` | id, **trip_id**, day, name, check_in, check_out, address, map_url, confirmation_code, price, **currency**, notes, **lat, lng**, **schedule_id** (v3) |
| `budget` | id, **trip_id**, date, category, item, amount, currency, notes, **schedule_id** (v3) |
| `checklist` | id, **trip_id**, item, category, assignee, quantity, is_packed, notes |
| `memories` 🆕 | id, trip_id, date, title, content, photo_url, author, mood, created_at |
| `photos` 🆕 | id, trip_id, day, date, file_id, url, caption, uploaded_by, created_at |
| `settings` 🆕 | key, value, notes (`password` 행 = 가족 비밀번호, 웹에 노출 안 됨) |

- 날짜 `YYYY-MM-DD`, 시각 `HH:MM`, 일시 `YYYY-MM-DD HH:MM`, 불리언 `TRUE`/`FALSE`
- 일정 분류: 이동 · 식사 · 관광 · 숙박 · 휴식 · 쇼핑 · 기타 / 상태: 확정 · 예비 · 취소
- **일정 중심 연동 (v3)**: 확정 일정의 `cost` → `budget` 한 줄(분류 자동: 식사→식비, 이동→교통, 관광→입장료, 숙박→숙박, 쇼핑→쇼핑), 분류 `숙박` → `accommodations` 한 줄. 연결은 `schedule_id`. 일정을 고치거나 지우면 Apps Script가 연결된 행을 같이 고치고 지웁니다. 예비·취소 일정은 연동하지 않습니다.
- v2의 paid_by · split_with · is_settled 컬럼은 더 이상 쓰지 않습니다 (시트에 남아 있어도 무방)
- 사진(`cover_image_url`, `photo_url`)은 구글 드라이브 공유 링크도 됩니다. 단, "링크가 있는 모든 사용자"로 공유해야 보입니다.

### API (Apps Script 웹 앱)
- `GET ?action=all&token=…` → 모든 탭 데이터
- `POST` (Content-Type `text/plain`, JSON 본문)
  - `{action:'create', sheet, row, token}`
  - `{action:'update', sheet, row:{id, …바뀐 값}, token}`
  - `{action:'delete', sheet, id, token}`
  - `{action:'deleteTrip', id, token}` (여행과 그 여행의 모든 데이터 삭제)

## 5. 배포

GitHub Actions([`.github/workflows/pages.yml`](.github/workflows/pages.yml))가 `main`에 푸시될 때마다 GitHub Pages로 배포합니다.

## 파일 구성

```
index.html          화면 뼈대
css/style.css       따뜻한 저널 테마
js/config.js        API URL 등 기본 설정
js/api.js           데이터 계층 (구글시트 백엔드 전용)
js/map.js           Leaflet 지도, 동선, 실시간 위치
js/app.js           화면/라우팅/폼
apps-script/        Google Apps Script 백엔드 (Code.gs, appsscript.json)
```
