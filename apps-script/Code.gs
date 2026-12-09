/**
 * 우리 가족 여행 기록 — Google Sheets 백엔드 (Apps Script Web App)
 *
 * 사용법 (README.md 참고)
 *  1. 이 파일 내용을 스프레드시트의 [확장 프로그램 > Apps Script] 에 붙여넣기
 *  2. 함수 목록에서 `setup` 실행 (탭/헤더 생성, 기존 데이터 마이그레이션, settings 탭 생성)
 *  3. settings 탭: password = 가족 비밀번호, import_from = (선택) 데이터를 가져올 시트 주소 → setup 다시 실행
 *  4. [배포 > 새 배포 > 웹 앱] : 실행 계정 = 나, 액세스 권한 = 모든 사용자
 *  5. 발급된 /exec URL 을 GitHub 저장소 변수 API_URL 에 등록
 *  ※ 여행 데이터는 코드에 두지 않는다. 모든 데이터는 이 스프레드시트에만 있다.
 */

const SHEET_ID = '1n9WLSVfhzwt358LfOpwxzAdKYgGlSGibBOPFJeuQ3XI';
const SCHEMA_VERSION = 3;

// 각 탭의 컬럼 정의 (순서 = 신규 생성 시 헤더 순서). 기존 탭은 빠진 컬럼만 추가된다.
// v3: 일정이 중심. 일정의 cost → 경비(budget), 분류 '숙박' → 숙소(accommodations) 로 자동 연동 (schedule_id 로 연결)
const SCHEMA = {
  trips:          ['id', 'title', 'destination', 'country', 'start_date', 'end_date', 'travelers', 'cover_emoji', 'cover_image_url', 'summary', 'created_at'],
  members:        ['id', 'name', 'role', 'emoji', 'color', 'birth_date', 'notes'],
  schedule:       ['id', 'trip_id', 'day', 'date', 'start_time', 'end_time', 'title', 'category', 'location_name', 'map_url', 'notes', 'status', 'lat', 'lng', 'cost', 'currency', 'check_out_date'],
  accommodations: ['id', 'trip_id', 'day', 'name', 'check_in', 'check_out', 'address', 'map_url', 'confirmation_code', 'price', 'currency', 'notes', 'lat', 'lng', 'schedule_id'],
  budget:         ['id', 'trip_id', 'date', 'category', 'item', 'amount', 'currency', 'notes', 'schedule_id'],
  checklist:      ['id', 'trip_id', 'item', 'category', 'assignee', 'quantity', 'is_packed', 'notes'],
  memories:       ['id', 'trip_id', 'date', 'title', 'content', 'photo_url', 'author', 'mood', 'created_at'],
  photos:         ['id', 'trip_id', 'day', 'date', 'file_id', 'url', 'caption', 'uploaded_by', 'created_at'],
};
const TRIP_CHILD_SHEETS = ['schedule', 'accommodations', 'budget', 'checklist', 'memories', 'photos'];
const PREFIX = { trips: 'trip', members: 'mem', schedule: 'sch', accommodations: 'acc', budget: 'bud', checklist: 'chk', memories: 'memo', photos: 'pho' };

// 사진이 저장될 구글 드라이브 폴더 ('가족여행'). 그 아래에 [여행명]/[N일차 (날짜)] 폴더가 자동 생성된다.
const PHOTO_ROOT_FOLDER_ID = '1nV5H2jF-MnVIluRl_PjvlPzjxL5w--XI';
// 가족 비밀번호는 'settings' 탭의 password 행에 적는다 (비워두면 누구나 접근). 이 탭은 웹으로 내보내지 않는다.
const SETTINGS_SHEET = 'settings';

const DATE_COLS = ['date', 'start_date', 'end_date', 'birth_date', 'check_out_date'];
const TIME_COLS = ['start_time', 'end_time'];
const DATETIME_COLS = ['check_in', 'check_out', 'created_at'];
const BOOL_COLS = ['is_settled', 'is_packed'];
const NUM_COLS = ['day', 'price', 'amount', 'quantity', 'lat', 'lng', 'cost'];
// 일정 분류 → 경비 분류
const SCHEDULE_TO_BUDGET_CAT = { '숙박': '숙박', '식사': '식비', '이동': '교통', '관광': '입장료', '쇼핑': '쇼핑' };
const GEO_SHEETS = ['schedule', 'accommodations'];
const COUNTRY_REGION = { '한국': 'kr', '대한민국': 'kr', '일본': 'jp', '미국': 'us', '중국': 'cn', '대만': 'tw', '태국': 'th', '베트남': 'vn', '필리핀': 'ph', '싱가포르': 'sg', '프랑스': 'fr', '영국': 'uk', '이탈리아': 'it', '스페인': 'es', '독일': 'de', '호주': 'au' };

const LEGACY_TRIP_ID = 'trip-legacy';

/* ───────────────────────── HTTP ───────────────────────── */

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    checkToken_(p.token);
    const action = p.action || 'all';
    if (action === 'ping') return json_({ ok: true, schema_version: SCHEMA_VERSION });
    if (action === 'all') return json_({ ok: true, schema_version: SCHEMA_VERSION, data: readAll_() });
    if (action === 'list') return json_({ ok: true, data: readSheet_(sheetName_(p.sheet)) });
    if (action === 'photo') return json_({ ok: true, data: photoData_(p.file_id) });
    if (action === 'geocode') return json_({ ok: true, data: searchPlaces_(p.q, p.country) });
    if (action === 'resolveUrl') return json_({ ok: true, data: resolveMapUrl_(p.url) });
    throw new Error('unknown action: ' + action);
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  let body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkToken_(body.token);
    // 길찾기는 시트를 고치지 않으므로 잠금 없이 처리
    if (body.action === 'routes') return json_({ ok: true, data: routes_(body.segs || []) });
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sheet = body.sheet ? sheetName_(body.sheet) : null;
      if (sheet === 'schedule') ensureLinkColumns_();
      switch (body.action) {
        case 'create': {
          const row = createRow_(sheet, body.row || {});
          if (sheet === 'schedule') syncSchedule_(row.id);
          return json_({ ok: true, row: row, linked: sheet === 'schedule' });
        }
        case 'update': {
          const row = updateRow_(sheet, body.row || {});
          if (sheet === 'schedule') syncSchedule_(row.id);
          return json_({ ok: true, row: row, linked: sheet === 'schedule' });
        }
        case 'delete':
          if (sheet === 'photos') trashPhotoFiles_([body.id]);
          if (sheet === 'schedule') { removeLinked_('budget', body.id); removeLinked_('accommodations', body.id); }
          deleteRows_(sheet, [body.id]); return json_({ ok: true });
        case 'uploadPhoto': return json_({ ok: true, row: uploadPhoto_(body) });
        case 'deleteTrip': return json_({ ok: true, removed: deleteTrip_(body.id) });
        case 'sync':       return json_({ ok: true, report: syncAll_() });
        default: throw new Error('unknown action: ' + body.action);
      }
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function checkToken_(token) {
  const expected = expectedPassword_();
  if (expected && String(token || '') !== expected) throw new Error('unauthorized');
}

/** settings 탭의 password → 없으면 스크립트 속성 ACCESS_TOKEN. 1분 캐시 (비번 변경은 최대 1분 뒤 반영) */
function expectedPassword_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('family_pw');
  if (cached !== null) return cached;
  let pw = settingValue_('password');
  if (!pw) pw = PropertiesService.getScriptProperties().getProperty('ACCESS_TOKEN') || '';
  cache.put('family_pw', pw, 60);
  return pw;
}

// 'settings' 탭 찾기 (대소문자/공백 무시)
function settingsSheet_(ss) {
  return (ss || ss_()).getSheets().filter(function (s) { return s.getName().trim().toLowerCase() === SETTINGS_SHEET; })[0] || null;
}

function ensureSettings_(ss) {
  let sh = settingsSheet_(ss);
  if (!sh) {
    sh = ss.insertSheet(SETTINGS_SHEET);
    sh.getRange(1, 1, 1, 3).setValues([['key', 'value', 'notes']]).setFontWeight('bold').setBackground('#F6E7D3');
  }
  const keys = sh.getLastRow() >= 1 ? sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(function (r) { return String(r[0]).trim(); }) : [];
  if (keys.indexOf('password') === -1) {
    sh.appendRow(['password', '', '가족 비밀번호. 비워두면 누구나 접근 가능. 바꾸면 1분 안에 반영되고 모든 기기에서 다시 로그인해야 함']);
  }
  if (keys.indexOf('import_from') === -1) {
    sh.appendRow(['import_from', '', '(선택) 데이터를 가져올 구글시트 주소. 탭/헤더가 같으면 setup 실행 시 복사됨 (같은 id 는 건너뜀)']);
  }
  sh.getRange('B:B').setNumberFormat('@');
}

function sheetName_(name) {
  if (!SCHEMA[name]) throw new Error('unknown sheet: ' + name);
  return name;
}

/* ───────────────────────── Setup / Migration ───────────────────────── */

/** 최초 1회 + 스키마가 바뀔 때마다 실행. 여러 번 실행해도 안전하다. */
function setup() {
  const ss = ss_();
  Object.keys(SCHEMA).forEach(function (name) { ensureSheet_(ss, name); });
  ensureSettings_(ss);
  DriveApp.getFolderById(PHOTO_ROOT_FOLDER_ID); // 드라이브 권한 승인 + 폴더 접근 확인

  // v1 → v2 : trip_id 가 비어있는 기존 행을 '이전 여행'으로 묶는다 (웹에서 이름/날짜를 고치면 됨)
  let orphan = 0;
  ['schedule', 'accommodations', 'budget', 'checklist'].forEach(function (name) {
    const sh = ss.getSheetByName(name);
    const headers = headers_(sh);
    const tripCol = headers.indexOf('trip_id') + 1;
    const idCol = headers.indexOf('id') + 1;
    const last = sh.getLastRow();
    if (last < 2) return;
    const ids = sh.getRange(2, idCol, last - 1, 1).getValues();
    const trips = sh.getRange(2, tripCol, last - 1, 1).getValues();
    let changed = false;
    for (let i = 0; i < ids.length; i++) {
      if (ids[i][0] !== '' && trips[i][0] === '') { trips[i][0] = LEGACY_TRIP_ID; changed = true; orphan++; }
    }
    if (changed) sh.getRange(2, tripCol, last - 1, 1).setValues(trips);
  });
  if (orphan > 0 && !findRowIndex_(ss.getSheetByName('trips'), LEGACY_TRIP_ID)) {
    createRow_('trips', { id: LEGACY_TRIP_ID, title: '이전 여행 (이름을 바꿔주세요)', cover_emoji: '✈️' });
  }

  // settings 탭의 import_from 에 시트 주소가 있으면 그 시트의 데이터를 가져온다
  const importFrom = settingValue_('import_from');
  if (importFrom) {
    importData();
    // 한 번 가져왔으면 비운다 (정리·병합한 행이 다음 setup 때 다시 들어오지 않도록)
    setSettingValue_('import_from', '');
    Logger.log('가져오기를 마쳐서 settings 의 import_from 을 비웠어요. 다시 가져오려면 주소를 다시 적으세요');
  } else Logger.log('settings 탭에 import_from 이 비어 있어 가져오기는 건너뜀');

  backfillCoords();
  linkExistingData();
  PropertiesService.getScriptProperties().setProperty('schema_version', String(SCHEMA_VERSION));
  Logger.log('setup 완료 (schema v' + SCHEMA_VERSION + ', 연결된 기존 행 ' + orphan + '개)');
}

function ensureSheet_(ss, name) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  const want = SCHEMA[name];
  let have = sh.getLastColumn() > 0 ? headers_(sh) : [];
  if (have.length === 0 || have.every(function (h) { return h === ''; })) {
    sh.getRange(1, 1, 1, want.length).setValues([want]);
  } else {
    want.forEach(function (col, idx) {
      if (have.indexOf(col) !== -1) return;
      if (col === 'trip_id' && have.indexOf('id') !== -1) {
        const after = have.indexOf('id') + 1;
        sh.insertColumnAfter(after);
        sh.getRange(1, after + 1).setValue('trip_id');
      } else {
        sh.getRange(1, sh.getLastColumn() + 1).setValue(col);
      }
      have = headers_(sh);
    });
  }
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#F6E7D3');
  return sh;
}

/**
 * 다른 구글시트에서 데이터 가져오기 (범용).
 * 원본 시트의 탭 이름/헤더가 이 백엔드와 같으면 그대로 복사한다. 같은 id 가 이미 있으면 건너뛴다.
 * 사용: settings 탭 import_from 에 원본 시트 주소(또는 ID)를 적고 이 함수(또는 setup)를 실행.
 */
function importData(source) {
  source = source || settingValue_('import_from');
  if (!source) throw new Error('settings 탭의 import_from 에 가져올 시트 주소를 적어주세요');
  const m = String(source).match(/\/d\/([\w-]+)/);
  const src = SpreadsheetApp.openById(m ? m[1] : String(source).trim());
  const tz = src.getSpreadsheetTimeZone();
  const ss = ss_();
  const report = [];
  Object.keys(SCHEMA).forEach(function (name) {
    const srcSh = src.getSheetByName(name);
    if (!srcSh || srcSh.getLastRow() < 2) return;
    const values = srcSh.getDataRange().getValues();
    const srcHeaders = values.shift().map(function (h) { return String(h).trim(); });
    const idIdx = srcHeaders.indexOf('id');
    if (idIdx === -1) return;
    const sh = ss.getSheetByName(name);
    const headers = headers_(sh);
    const existing = {};
    readSheet_(name).forEach(function (r) { existing[r.id] = true; });
    const rows = values
      .filter(function (r) { return r[idIdx] !== '' && !existing[String(r[idIdx])]; })
      .map(function (r) {
        const o = {};
        srcHeaders.forEach(function (h, i) { if (h) o[h] = fromCell_(h, r[i], tz); });
        return toSheetRow_(headers, o);
      });
    if (!rows.length) return;
    const range = sh.getRange(sh.getLastRow() + 1, 1, rows.length, headers.length);
    range.setNumberFormats(rows.map(function () { return formats_(headers); }));
    range.setValues(rows);
    report.push(name + ' ' + rows.length + '행');
  });
  Logger.log('가져오기 완료: ' + (report.join(', ') || '새로 추가된 행 없음'));
  return report;
}

// settings 탭에서 A열 = key 인 행의 B열 값 (헤더 유무와 상관없이 모든 행 검색)
function settingValue_(key) {
  const sh = settingsSheet_();
  if (!sh || sh.getLastRow() < 1) return '';
  let v = '';
  sh.getRange(1, 1, sh.getLastRow(), 2).getDisplayValues().forEach(function (r) {
    if (String(r[0]).trim() === key) v = String(r[1]).trim();
  });
  return v;
}

function setSettingValue_(key, value) {
  const sh = settingsSheet_();
  if (!sh || sh.getLastRow() < 1) return;
  const keys = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = 0; i < keys.length; i++) {
    if (String(keys[i][0]).trim() === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
}

/* ───────────────────────── Data access ───────────────────────── */

function ss_() { return SpreadsheetApp.openById(SHEET_ID); }

function headers_(sh) {
  return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(function (h) { return String(h).trim(); });
}

function readAll_() {
  const out = {};
  Object.keys(SCHEMA).forEach(function (name) { out[name] = readSheet_(name); });
  return out;
}

function readSheet_(name) {
  const ss = ss_();
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const tz = ss.getSpreadsheetTimeZone();
  const values = sh.getDataRange().getValues();
  const headers = values.shift().map(function (h) { return String(h).trim(); });
  return values
    .filter(function (r) { return r[headers.indexOf('id')] !== ''; })
    .map(function (r) {
      const o = {};
      headers.forEach(function (h, i) { if (h) o[h] = fromCell_(h, r[i], tz); });
      return o;
    });
}

function fromCell_(col, v, tz) {
  if (BOOL_COLS.indexOf(col) !== -1) return v === true || String(v).toUpperCase() === 'TRUE';
  if (v instanceof Date) {
    if (TIME_COLS.indexOf(col) !== -1) return Utilities.formatDate(v, tz, 'HH:mm');
    if (DATETIME_COLS.indexOf(col) !== -1) return Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm');
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  if (NUM_COLS.indexOf(col) !== -1) return v === '' ? '' : Number(v);
  return v === null || v === undefined ? '' : String(v);
}

function toCell_(col, v) {
  if (v === undefined || v === null) return '';
  if (BOOL_COLS.indexOf(col) !== -1) return v === true || String(v).toUpperCase() === 'TRUE';
  if (NUM_COLS.indexOf(col) !== -1) return v === '' ? '' : Number(v);
  return String(v);
}

// 날짜/시간 문자열이 시트에서 Date 로 자동 변환되지 않도록 텍스트 서식 지정
function formats_(headers) {
  return headers.map(function (h) {
    if (h === 'lat' || h === 'lng') return '0.000000';
    if (NUM_COLS.indexOf(h) !== -1) return '0.##';
    if (BOOL_COLS.indexOf(h) !== -1) return 'General';
    return '@';
  });
}

function toSheetRow_(headers, row) {
  return headers.map(function (h) { return toCell_(h, row[h]); });
}

function findRowIndex_(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const idCol = headers_(sh).indexOf('id') + 1;
  const ids = sh.getRange(2, idCol, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return 0;
}

function newId_(name) {
  return PREFIX[name] + '-' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
}

function createRow_(name, row) {
  const sh = ss_().getSheetByName(name);
  const headers = headers_(sh);
  row = Object.assign({}, row);
  if (!row.id) row.id = newId_(name);
  fillCoords_(name, row);
  if (headers.indexOf('created_at') !== -1 && !row.created_at) {
    row.created_at = Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm');
  }
  if (findRowIndex_(sh, row.id)) throw new Error('duplicate id: ' + row.id);
  const range = sh.getRange(sh.getLastRow() + 1, 1, 1, headers.length);
  range.setNumberFormats([formats_(headers)]);
  range.setValues([toSheetRow_(headers, row)]);
  return row;
}

function updateRow_(name, row) {
  const sh = ss_().getSheetByName(name);
  const idx = findRowIndex_(sh, row.id);
  if (!idx) throw new Error('not found: ' + row.id);
  const headers = headers_(sh);
  const range = sh.getRange(idx, 1, 1, headers.length);
  const current = range.getValues()[0];
  const merged = {};
  headers.forEach(function (h, i) {
    merged[h] = Object.prototype.hasOwnProperty.call(row, h) && h !== 'id' ? row[h] : current[i];
  });
  // 장소 관련 값이 바뀌었고 좌표가 비어 있으면 다시 검색
  const touchesPlace = ['location_name', 'address', 'map_url', 'name'].some(function (k) { return Object.prototype.hasOwnProperty.call(row, k); });
  if (touchesPlace) fillCoords_(name, merged);
  const next = headers.map(function (h) { return toCell_(h, merged[h]); });
  range.setNumberFormats([formats_(headers)]);
  range.setValues([next]);
  const out = Object.assign({}, row);
  if (GEO_SHEETS.indexOf(name) !== -1) { out.lat = merged.lat; out.lng = merged.lng; }
  return out;
}

/* ───────────────────────── 일정 ↔ 숙소/경비 연동 ───────────────────────── */

// 확정(또는 상태 비움) 일정만 연동한다. 예비/취소는 숙소·경비에 넣지 않는다.
function isActiveSchedule_(s) {
  const st = String(s.status || '').trim();
  return st === '' || st === '확정';
}

function joinDT_(date, time) {
  return date ? (String(date) + (time ? ' ' + time : '')) : '';
}

function addDays_(ymd, n) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n);
  return Utilities.formatDate(d, ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
}

function linkedRows_(sheet, scheduleId) {
  return readSheet_(sheet).filter(function (r) { return r.schedule_id && String(r.schedule_id) === String(scheduleId); });
}

function upsertLinked_(sheet, scheduleId, fields) {
  const cur = linkedRows_(sheet, scheduleId)[0];
  if (cur) return updateRow_(sheet, Object.assign({ id: cur.id }, fields));
  return createRow_(sheet, Object.assign({ schedule_id: scheduleId }, fields));
}

function removeLinked_(sheet, scheduleId) {
  const ids = linkedRows_(sheet, scheduleId).map(function (r) { return r.id; });
  if (ids.length) deleteRows_(sheet, ids);
}

/**
 * 일정 한 줄을 기준으로 연결된 경비/숙소 행을 맞춘다.
 *  - 비용(cost)이 있으면 → 경비에 같은 날짜·분류로 한 줄 (없애면 경비에서도 빠짐)
 *  - 분류가 '숙박'이면 → 숙소에 한 줄 (체크인 = 일정 날짜+시작 시간, 체크아웃 = check_out_date+끝 시간)
 * 숙소의 주소·예약번호·메모, 경비의 메모는 사용자가 따로 적은 값이라 덮어쓰지 않는다.
 */
// setup 을 다시 돌리지 않고 배포만 새로 해도 연동 컬럼(cost, schedule_id 등)이 생기도록 한 번 확인
function ensureLinkColumns_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('schema_version') === String(SCHEMA_VERSION)) return;
  const ss = ss_();
  ['schedule', 'accommodations', 'budget'].forEach(function (name) { ensureSheet_(ss, name); });
  props.setProperty('schema_version', String(SCHEMA_VERSION));
}

function syncSchedule_(id) {
  const s = readSheet_('schedule').filter(function (r) { return r.id === id; })[0];
  if (!s) return;
  const active = isActiveSchedule_(s);
  const hasCost = s.cost !== '' && !isNaN(Number(s.cost)) && Number(s.cost) !== 0;
  const currency = s.currency || 'KRW';

  if (active && hasCost) {
    upsertLinked_('budget', s.id, {
      trip_id: s.trip_id, date: s.date, category: SCHEDULE_TO_BUDGET_CAT[s.category] || '기타',
      item: s.title, amount: Number(s.cost), currency: currency,
    });
  } else removeLinked_('budget', s.id);

  if (active && s.category === '숙박') {
    const f = {
      trip_id: s.trip_id, day: s.day, name: s.location_name || s.title,
      check_in: joinDT_(s.date, s.start_time), check_out: joinDT_(s.check_out_date, s.end_time),
      map_url: s.map_url, lat: s.lat, lng: s.lng,
    };
    if (hasCost) { f.price = Number(s.cost); f.currency = currency; }
    upsertLinked_('accommodations', s.id, f);
  } else removeLinked_('accommodations', s.id);
}

/** v2 → v3 : 일정과 연결되지 않은 기존 숙소를 '숙박' 일정으로 만들어 연결한다 (여러 번 실행해도 안전) */
function linkLegacyStays_() {
  const trips = {};
  readSheet_('trips').forEach(function (t) { trips[t.id] = t; });
  const budgets = readSheet_('budget');
  let n = 0;
  readSheet_('accommodations').forEach(function (a) {
    if (a.schedule_id || !a.trip_id || !a.name) return;
    const t = trips[a.trip_id] || {};
    const ci = String(a.check_in || '').split(' ');
    const co = String(a.check_out || '').split(' ');
    let date = ci[0] || '';
    if (!date && a.day && t.start_date) date = addDays_(t.start_date, Number(a.day) - 1);
    // 이미 경비에 숙박비를 따로 적어둔 여행이면 금액은 옮기지 않는다 (중복 방지)
    const hasStayBudget = budgets.some(function (b) { return b.trip_id === a.trip_id && b.category === '숙박'; });
    const s = createRow_('schedule', {
      trip_id: a.trip_id, day: a.day, date: date, start_time: ci[1] || '', end_time: co[1] || '',
      check_out_date: co[0] || '', title: a.name + ' 체크인', category: '숙박', status: '확정',
      location_name: a.name, map_url: a.map_url, lat: a.lat, lng: a.lng,
      cost: hasStayBudget ? '' : a.price, currency: a.currency || '',
    });
    updateRow_('accommodations', { id: a.id, schedule_id: s.id });
    syncSchedule_(s.id);
    n++;
  });
  Logger.log('일정으로 연결한 기존 숙소: ' + n + '개');
  return n;
}

/**
 * 기존 데이터 정리 (setup 에서 자동 실행, 단독 실행도 가능 · 여러 번 실행해도 안전)
 *  1. 일정과 연결 안 된 숙소 → '숙박' 일정으로 만들어 연결
 *  2. 일정과 연결 안 된 경비 → 같은 날 같은 이름의 일정을 찾아 그 일정의 비용으로 합치고 연결
 *  3. 여행지에서 터무니없이 먼 지도 위치(검색 오류) → 여행 나라로 다시 검색
 */
function linkExistingData() {
  const ss = ss_();
  ['schedule', 'accommodations', 'budget'].forEach(function (name) { ensureSheet_(ss, name); });
  return {
    stays: linkLegacyStays_(),
    budget: linkLegacyBudget_(),
    coords: fixFarCoords_(),
  };
}

/** 웹의 '최신으로' 버튼: 탭/컬럼 맞추기 + 좌표 채우기 + 기존 데이터 연동 정리. 여러 번 눌러도 안전 */
function syncAll_() {
  const ss = ss_();
  Object.keys(SCHEMA).forEach(function (name) { ensureSheet_(ss, name); });
  PropertiesService.getScriptProperties().setProperty('schema_version', String(SCHEMA_VERSION));
  const report = linkExistingData();
  report.filled = backfillCoords();
  report.schema_version = SCHEMA_VERSION;
  return report;
}

const MATCH_STOPWORDS =['아침', '점심', '저녁', '야식', '쇼핑', '출발', '도착', '근처', '관광', '이동', '식사', '예약', '입장', '입장료', '성인', '아이'];

function matchTokens_(s) {
  return String(s || '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')            // 괄호 안 설명 제거: (성인 2), [1안]
    .replace(/[^0-9A-Za-z぀-ヿ㐀-鿿가-힣]+/g, ' ')
    .trim().split(/\s+/)
    .filter(function (t) { return t.length >= 2 && MATCH_STOPWORDS.indexOf(t) === -1; });
}

function comma_(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

/** 연결 안 된 경비를 같은 날짜 · 이름이 겹치는 확정 일정에 합친다. 애매하면(후보 2개 이상 동점) 건드리지 않는다. */
function linkLegacyBudget_() {
  const schedules = readSheet_('schedule').filter(isActiveSchedule_);
  const groups = {}; // schedule id → [budget rows]
  readSheet_('budget').forEach(function (b) {
    if (b.schedule_id || !b.trip_id || !b.date || b.amount === '' || isNaN(Number(b.amount))) return;
    const bt = matchTokens_(b.item);
    let best = null, bestScore = 0, tie = false;
    schedules.forEach(function (s) {
      if (s.trip_id !== b.trip_id || s.date !== b.date) return;
      const st = matchTokens_(s.title + ' ' + s.location_name);
      const score = bt.filter(function (t) { return st.some(function (x) { return x === t || x.indexOf(t) !== -1 || t.indexOf(x) !== -1; }); }).length;
      if (score > bestScore) { best = s; bestScore = score; tie = false; } else if (score && score === bestScore) tie = true;
    });
    if (best && !tie) (groups[best.id] = groups[best.id] || []).push(b);
  });

  let merged = 0;
  Object.keys(groups).forEach(function (sid) {
    const s = schedules.filter(function (x) { return x.id === sid; })[0];
    const list = groups[sid];
    const cur = list[0].currency || 'KRW';
    if (list.some(function (b) { return (b.currency || 'KRW') !== cur; })) return;          // 통화가 섞이면 건너뜀
    if (s.cost !== '' && s.currency && s.currency !== cur) return;
    const base = s.cost !== '' && !isNaN(Number(s.cost)) ? Number(s.cost) : 0;
    const total = base + list.reduce(function (sum, b) { return sum + Number(b.amount); }, 0);
    // 원래 경비 이름·금액·메모는 연결된 경비의 메모로 남긴다
    const breakdown = list.map(function (b) { return list.length > 1 ? b.item + ' ' + comma_(b.amount) : b.item; }).join(' + ');
    const memo = [];
    list.forEach(function (b) { String(b.notes || '').split(' · ').forEach(function (p) { p = p.trim(); if (p && memo.indexOf(p) === -1) memo.push(p); }); });
    deleteRows_('budget', list.map(function (b) { return b.id; }));
    updateRow_('schedule', { id: sid, cost: total, currency: cur });
    syncSchedule_(sid);
    const linked = linkedRows_('budget', sid)[0];
    if (linked) updateRow_('budget', { id: linked.id, notes: [breakdown].concat(memo).join(' · ') });
    merged += list.length;
    Logger.log('경비 ' + list.length + '건 → 일정 "' + s.title + '" 비용 ' + comma_(total) + ' ' + cur + ' 로 연결');
  });
  Logger.log('일정에 연결한 기존 경비: ' + merged + '건');
  return merged;
}

function distanceKm_(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

function median_(arr) {
  const s = arr.slice().sort(function (x, y) { return x - y; });
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** 여행의 다른 장소들과 3,000km 넘게 떨어진 일정 위치는 검색 오류로 보고, 여행 나라 기준으로 다시 검색한다 */
function fixFarCoords_() {
  const trips = readSheet_('trips');
  const rows = readSheet_('schedule').filter(hasCoord_);
  let fixed = 0;
  trips.forEach(function (t) {
    const pts = rows.filter(function (r) { return r.trip_id === t.id; });
    if (pts.length < 3) return;
    const center = { lat: median_(pts.map(function (p) { return Number(p.lat); })), lng: median_(pts.map(function (p) { return Number(p.lng); })) };
    const region = COUNTRY_REGION[String(t.country || '').trim()] || '';
    pts.forEach(function (r) {
      if (r.category === '이동') return; // 출발 공항 등은 원래 멀 수 있다
      if (distanceKm_(center, { lat: Number(r.lat), lng: Number(r.lng) }) < 3000) return;
      const q = String(r.location_name || '').trim();
      const c = q && region ? geocode_(q + (t.destination ? ' ' + t.destination : ''), region) || geocode_(q, region) : null;
      if (c && distanceKm_(center, c) < 3000) {
        updateRow_('schedule', { id: r.id, lat: c.lat, lng: c.lng });
        fixed++;
        Logger.log('위치 다시 찾음: "' + r.title + '"');
      } else {
        // 다시 찾지 못하면 잘못된 위치를 지운다 (웹에서 "위치가 없어요 · 눌러서 장소 입력"으로 보임)
        updateRow_('schedule', { id: r.id, lat: '', lng: '' });
        fixed++;
        Logger.log('엉뚱한 위치를 지움 (웹에서 다시 골라주세요): "' + r.title + '"');
      }
    });
  });
  Logger.log('엉뚱한 지도 위치 정리: ' + fixed + '개');
  return fixed;
}

/* ───────────────────────── 길찾기 (지도 동선을 실제 길로) ───────────────────────── */

/**
 * segs: [{ a:{lat,lng}, b:{lat,lng} }] (최대 25개) → [{ poly, mode, mins, km } | { none: true }]
 * 1.5km 이하는 걷기 먼저, 그 밖엔 자동차 → 대중교통 → 걷기 순으로 시도한다.
 * (한국은 구글 자동차 길찾기가 막혀 있어 대중교통/걷기로 나오거나, 안 나오면 웹에서 직선으로 그린다)
 * 결과는 6시간 캐시. 웹은 받은 결과를 기기에 저장해 다시 묻지 않는다.
 */
function routes_(segs) {
  const cache = CacheService.getScriptCache();
  const M = Maps.DirectionFinder.Mode;
  return segs.slice(0, 25).map(function (s) {
    if (!s || !hasCoord_(s.a || {}) || !hasCoord_(s.b || {})) return { none: true };
    const a = { lat: Number(s.a.lat), lng: Number(s.a.lng) }, b = { lat: Number(s.b.lat), lng: Number(s.b.lng) };
    const key = 'rt:' + [a.lat, a.lng, b.lat, b.lng].map(function (n) { return n.toFixed(5); }).join(',');
    const hit = cache.get(key);
    if (hit) return JSON.parse(hit);
    const dist = distanceKm_(a, b);
    const modes = dist <= 1.5 ? ['WALKING', 'DRIVING'] : ['DRIVING', 'TRANSIT', 'WALKING'];
    let out = { none: true };
    for (let i = 0; i < modes.length; i++) {
      if (modes[i] === 'WALKING' && dist > 8) continue; // 너무 먼 걷기 경로는 의미 없음
      try {
        const r = Maps.newDirectionFinder().setOrigin(a.lat, a.lng).setDestination(b.lat, b.lng)
          .setMode(M[modes[i]]).setLanguage('ko').getDirections();
        if (r && r.status === 'OK' && r.routes && r.routes.length) {
          const rt = r.routes[0];
          let sec = 0, m = 0;
          (rt.legs || []).forEach(function (l) { sec += (l.duration && l.duration.value) || 0; m += (l.distance && l.distance.value) || 0; });
          out = { poly: rt.overview_polyline.points, mode: modes[i], mins: Math.max(1, Math.round(sec / 60)), km: Math.round(m / 100) / 10 };
          break;
        }
      } catch (e) { /* 할당량 초과 등 → 다음 방법 */ }
    }
    try { cache.put(key, JSON.stringify(out), 21600); } catch (e) { /* 너무 긴 경로 */ }
    return out;
  });
}

/* ───────────────────────── Geocoding ───────────────────────── */

function hasCoord_(r) {
  return r.lat !== '' && r.lat !== null && r.lat !== undefined && r.lng !== '' && r.lng !== null && r.lng !== undefined && !isNaN(Number(r.lat)) && !isNaN(Number(r.lng));
}

function coordsFromUrl_(url) {
  let s = String(url || '').trim();
  if (!s) return null;
  // 짧은 공유 링크(maps.app.goo.gl, goo.gl/maps)는 리다이렉트 주소를 따라가서 좌표를 찾는다
  if (/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//.test(s)) {
    try {
      for (let i = 0; i < 4; i++) {
        const res = UrlFetchApp.fetch(s, { followRedirects: false, muteHttpExceptions: true });
        const loc = res.getHeaders()['Location'] || res.getHeaders()['location'];
        if (!loc) break;
        s = loc;
        if (parseCoords_(s)) break;
      }
    } catch (e) { /* ignore */ }
  }
  return parseCoords_(s);
}

function parseCoords_(s) {
  s = decodeURIComponent(String(s));
  const m = s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ||
            s.match(/[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
}

function geocode_(query, region) {
  try {
    const g = Maps.newGeocoder().setLanguage('ko');
    if (region) g.setRegion(region);
    const r = g.geocode(query);
    if (r.status === 'OK' && r.results.length) {
      const l = r.results[0].geometry.location;
      return { lat: Math.round(l.lat * 1e6) / 1e6, lng: Math.round(l.lng * 1e6) / 1e6 };
    }
  } catch (e) { /* quota 등 */ }
  return null;
}

/** 웹의 '위치 찾기' 검색: 장소명/주소 → 후보 목록 (최대 6개) */
function searchPlaces_(q, country) {
  q = String(q || '').trim();
  if (!q) return [];
  const g = Maps.newGeocoder().setLanguage('ko');
  const region = COUNTRY_REGION[String(country || '').trim()];
  if (region) g.setRegion(region);
  const r = g.geocode(q);
  if (r.status !== 'OK') return [];
  return r.results.slice(0, 6).map(function (x) {
    const l = x.geometry.location;
    const first = (x.address_components && x.address_components[0]) ? x.address_components[0].long_name : '';
    return { name: first || q, address: x.formatted_address, lat: Math.round(l.lat * 1e6) / 1e6, lng: Math.round(l.lng * 1e6) / 1e6 };
  });
}

/** 구글맵 공유 링크(짧은 링크 포함) → 좌표 + 장소명 */
function resolveMapUrl_(url) {
  url = String(url || '').trim();
  if (!/^https?:\/\//.test(url)) return null;
  let s = url;
  try {
    for (let i = 0; i < 5; i++) {
      const res = UrlFetchApp.fetch(s, { followRedirects: false, muteHttpExceptions: true });
      const loc = res.getHeaders()['Location'] || res.getHeaders()['location'];
      if (!loc) break;
      s = loc;
    }
  } catch (e) { /* ignore */ }
  const c = parseCoords_(s);
  let name = '';
  const m = decodeURIComponent(s).match(/\/place\/([^/@?]+)/);
  if (m) name = m[1].replace(/\+/g, ' ');
  return c ? { lat: c.lat, lng: c.lng, name: name } : (name ? Object.assign({ name: name }, (searchPlaces_(name)[0] || {})) : null);
}

/** 일정/숙소 행에 좌표가 없으면 지도 링크 → 장소명/주소 순으로 찾아서 채운다 */
function fillCoords_(name, row) {
  if (GEO_SHEETS.indexOf(name) === -1 || hasCoord_(row)) return row;
  let c = coordsFromUrl_(row.map_url);
  if (!c) {
    const q = name === 'schedule' ? row.location_name : (row.address || row.name);
    if (q && String(q).trim()) {
      let region = '';
      if (row.trip_id) {
        const trip = readSheet_('trips').filter(function (t) { return t.id === row.trip_id; })[0];
        if (trip) region = COUNTRY_REGION[String(trip.country).trim()] || '';
      }
      c = geocode_(String(q).trim(), region);
    }
  }
  if (c) { row.lat = c.lat; row.lng = c.lng; }
  return row;
}

/** 좌표가 비어있는 기존 일정/숙소를 한꺼번에 채운다 (setup 에서 자동 호출, 수동 실행도 가능) */
function backfillCoords() {
  const ss = ss_();
  let filled = 0;
  GEO_SHEETS.forEach(function (name) {
    const sh = ss.getSheetByName(name);
    const headers = headers_(sh);
    readSheet_(name).forEach(function (r) {
      if (hasCoord_(r)) return;
      fillCoords_(name, r);
      if (!hasCoord_(r)) return;
      const idx = findRowIndex_(sh, r.id);
      sh.getRange(idx, headers.indexOf('lat') + 1).setValue(r.lat);
      sh.getRange(idx, headers.indexOf('lng') + 1).setValue(r.lng);
      filled++;
    });
  });
  Logger.log('좌표 채움: ' + filled + '개');
  return filled;
}

function deleteRows_(name, ids) {
  const sh = ss_().getSheetByName(name);
  const want = ids.map(String);
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const idCol = headers_(sh).indexOf('id') + 1;
  const vals = sh.getRange(2, idCol, last - 1, 1).getValues();
  let n = 0;
  for (let i = vals.length - 1; i >= 0; i--) {
    if (want.indexOf(String(vals[i][0])) !== -1) { sh.deleteRow(i + 2); n++; }
  }
  return n;
}

/* ───────────────────────── Photos (Google Drive) ───────────────────────── */

function childFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/** body: { trip_id, day, date, filename, mime, data(base64), caption, uploaded_by } */
function uploadPhoto_(body) {
  if (!body.trip_id || !body.data) throw new Error('trip_id 와 data 가 필요해요');
  const trip = readSheet_('trips').filter(function (t) { return t.id === body.trip_id; })[0];
  if (!trip) throw new Error('여행을 찾을 수 없어요');
  const root = DriveApp.getFolderById(PHOTO_ROOT_FOLDER_ID);
  const tripFolder = childFolder_(root, ((trip.start_date || '').slice(0, 7) + ' ' + trip.title).trim());
  const day = Number(body.day) || '';
  const dayFolder = childFolder_(tripFolder, day ? (day + '일차' + (body.date ? ' (' + body.date + ')' : '')) : '날짜 미정');
  const mime = /^image\//.test(body.mime || '') ? body.mime : 'image/jpeg';
  const blob = Utilities.newBlob(Utilities.base64Decode(body.data), mime, body.filename || ('photo-' + Date.now() + '.jpg'));
  const file = dayFolder.createFile(blob);
  if (body.caption) file.setDescription(String(body.caption));
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { /* 조직 정책상 불가 → 웹은 action=photo 로 표시 */ }
  return createRow_('photos', {
    trip_id: body.trip_id, day: day, date: body.date || '', file_id: file.getId(), url: file.getUrl(),
    caption: body.caption || '', uploaded_by: body.uploaded_by || '',
  });
}

/** 링크 공유가 막힌 경우를 위한 사진 전달 (base64) */
function photoData_(fileId) {
  const ok = readSheet_('photos').some(function (p) { return p.file_id === fileId; });
  if (!ok) throw new Error('not found');
  const blob = DriveApp.getFileById(fileId).getBlob();
  return { mime: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
}

function trashPhotoFiles_(rowIds) {
  readSheet_('photos').forEach(function (p) {
    if (rowIds.indexOf(p.id) === -1 || !p.file_id) return;
    try { DriveApp.getFileById(p.file_id).setTrashed(true); } catch (e) { /* 이미 없음 */ }
  });
}

function deleteTrip_(tripId) {
  const ss = ss_();
  let removed = 0;
  trashPhotoFiles_(readSheet_('photos').filter(function (p) { return p.trip_id === tripId; }).map(function (p) { return p.id; }));
  TRIP_CHILD_SHEETS.forEach(function (name) {
    const sh = ss.getSheetByName(name);
    const last = sh.getLastRow();
    if (last < 2) return;
    const tripCol = headers_(sh).indexOf('trip_id') + 1;
    const vals = sh.getRange(2, tripCol, last - 1, 1).getValues();
    for (let i = vals.length - 1; i >= 0; i--) {
      if (String(vals[i][0]) === String(tripId)) { sh.deleteRow(i + 2); removed++; }
    }
  });
  removed += deleteRows_('trips', [tripId]);
  return removed;
}
