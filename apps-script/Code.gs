/**
 * 우리 가족 여행 기록 — Google Sheets 백엔드 (Apps Script Web App)
 *
 * 사용법 (README.md 참고)
 *  1. 이 파일 내용을 스프레드시트의 [확장 프로그램 > Apps Script] 에 붙여넣기
 *  2. 함수 목록에서 `setup` 실행 (시트/헤더 생성 + 기존 데이터 마이그레이션 + 비어있으면 후쿠오카 여행 시드)
 *  3. (권장) [프로젝트 설정 > 스크립트 속성] 에 ACCESS_TOKEN = 가족 암호 추가
 *  4. [배포 > 새 배포 > 웹 앱] : 실행 계정 = 나, 액세스 권한 = 모든 사용자
 *  5. 발급된 /exec URL 을 웹페이지 설정(⚙️) 또는 js/config.js 의 API_URL 에 입력
 */

const SHEET_ID = '1n9WLSVfhzwt358LfOpwxzAdKYgGlSGibBOPFJeuQ3XI';
const SCHEMA_VERSION = 2;

// 각 탭의 컬럼 정의 (순서 = 신규 생성 시 헤더 순서). 기존 탭은 빠진 컬럼만 추가된다.
const SCHEMA = {
  trips:          ['id', 'title', 'destination', 'country', 'start_date', 'end_date', 'travelers', 'cover_emoji', 'cover_image_url', 'summary', 'created_at'],
  members:        ['id', 'name', 'role', 'emoji', 'color', 'birth_date', 'notes'],
  schedule:       ['id', 'trip_id', 'day', 'date', 'start_time', 'end_time', 'title', 'category', 'location_name', 'map_url', 'notes', 'status', 'lat', 'lng'],
  accommodations: ['id', 'trip_id', 'day', 'name', 'check_in', 'check_out', 'address', 'map_url', 'confirmation_code', 'price', 'currency', 'paid_by', 'notes', 'lat', 'lng'],
  budget:         ['id', 'trip_id', 'date', 'category', 'item', 'amount', 'currency', 'paid_by', 'split_with', 'is_settled', 'notes'],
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

const DATE_COLS = ['date', 'start_date', 'end_date', 'birth_date'];
const TIME_COLS = ['start_time', 'end_time'];
const DATETIME_COLS = ['check_in', 'check_out', 'created_at'];
const BOOL_COLS = ['is_settled', 'is_packed'];
const NUM_COLS = ['day', 'price', 'amount', 'quantity', 'lat', 'lng'];
const GEO_SHEETS = ['schedule', 'accommodations'];
const COUNTRY_REGION = { '한국': 'kr', '대한민국': 'kr', '일본': 'jp', '미국': 'us', '중국': 'cn', '대만': 'tw', '태국': 'th', '베트남': 'vn', '필리핀': 'ph', '싱가포르': 'sg', '프랑스': 'fr', '영국': 'uk', '이탈리아': 'it', '스페인': 'es', '독일': 'de', '호주': 'au' };

const DEFAULT_TRIP_ID = 'trip-2027-fukuoka';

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
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sheet = body.sheet ? sheetName_(body.sheet) : null;
      switch (body.action) {
        case 'create':     return json_({ ok: true, row: createRow_(sheet, body.row || {}) });
        case 'update':     return json_({ ok: true, row: updateRow_(sheet, body.row || {}) });
        case 'delete':
          if (sheet === 'photos') trashPhotoFiles_([body.id]);
          deleteRows_(sheet, [body.id]); return json_({ ok: true });
        case 'uploadPhoto': return json_({ ok: true, row: uploadPhoto_(body) });
        case 'deleteTrip': return json_({ ok: true, removed: deleteTrip_(body.id) });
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
  let pw = '';
  const sh = ss_().getSheetByName(SETTINGS_SHEET);
  if (sh && sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
      if (String(r[0]).trim() === 'password') pw = String(r[1]).trim();
    });
  }
  if (!pw) pw = PropertiesService.getScriptProperties().getProperty('ACCESS_TOKEN') || '';
  cache.put('family_pw', pw, 60);
  return pw;
}

function ensureSettings_(ss) {
  let sh = ss.getSheetByName(SETTINGS_SHEET);
  if (!sh) sh = ss.insertSheet(SETTINGS_SHEET);
  if (sh.getLastRow() < 1) sh.getRange(1, 1, 1, 3).setValues([['key', 'value', 'notes']]).setFontWeight('bold').setBackground('#F6E7D3');
  const keys = sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  if (keys.indexOf('password') === -1) {
    sh.appendRow(['password', '', '가족 비밀번호. 비워두면 누구나 접근 가능. 바꾸면 1분 안에 반영되고 모든 기기에서 다시 로그인해야 함']);
  }
  sh.getRange('B:B').setNumberFormat('@');
  sh.setFrozenRows(1);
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

  // v1 → v2 : trip_id 가 비어있는 기존 행을 기본 여행(후쿠오카)으로 연결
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
      if (ids[i][0] !== '' && trips[i][0] === '') { trips[i][0] = DEFAULT_TRIP_ID; changed = true; orphan++; }
    }
    if (changed) sh.getRange(2, tripCol, last - 1, 1).setValues(trips);
  });
  if (orphan > 0 && !findRowIndex_(ss.getSheetByName('trips'), DEFAULT_TRIP_ID)) {
    createRow_('trips', SEED.trips[0]);
  }

  // 완전히 비어있으면 후쿠오카 여행 데이터로 채움
  const isEmpty = Object.keys(SCHEMA).every(function (name) { return ss.getSheetByName(name).getLastRow() < 2; });
  if (isEmpty) seedFukuoka();

  backfillCoords();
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

/** 후쿠오카 여행 기본 데이터 입력 (trips 탭에 같은 id 가 없을 때만) */
function seedFukuoka() {
  const ss = ss_();
  if (findRowIndex_(ss.getSheetByName('trips'), DEFAULT_TRIP_ID)) { Logger.log('이미 시드됨'); return; }
  Object.keys(SEED).forEach(function (name) {
    const sh = ss.getSheetByName(name);
    const headers = headers_(sh);
    const rows = SEED[name].map(function (r) { return toSheetRow_(headers, r); });
    if (!rows.length) return;
    const range = sh.getRange(sh.getLastRow() + 1, 1, rows.length, headers.length);
    range.setNumberFormats(rows.map(function () { return formats_(headers); }));
    range.setValues(rows);
  });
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

/* ───────────────────────── Seed: 후쿠오카 (기존 '후쿠오카 여행' 시트에서 옮김) ───────────────────────── */

const SEED = (function () {
  const T = DEFAULT_TRIP_ID;
  const checklist = [];
  const add = function (assignee, category, items) {
    items.forEach(function (item) {
      checklist.push({ id: 'chk-' + ('00' + (checklist.length + 1)).slice(-3), trip_id: T, item: item, category: category, assignee: assignee, quantity: 1, is_packed: false, notes: '' });
    });
  };
  add('은혜', '개인', ['화장품', '세정제', '고데기', '머리 고무줄', '화장솜', '세면도구']);
  add('은혜', '의류', ['여벌 옷', '여벌 양말, 타이즈']);
  add('은혜', '전자기기', ['보조 배터리']);
  add('병준', '개인', ['화장품', '세면도구']);
  add('병준', '의류', ['여벌 옷', '여벌 양말']);
  add('병준', '전자기기', ['보조 배터리', '노트북']);
  add('단우', '의류', ['여벌 옷', '여벌 양말', '담요', '손수건']);
  add('단우', '개인', ['기저귀', '천기저귀', '기저귀 매트', '엉덩이 클랜저', '물티슈', '티슈', '로션', '바디워시', '칫솔치약', '손 소독제', '체온계', '젖병세제', '물병', '물', '배스킨 숟가락', '일회용 포크', '과자', '요거트', '배도라지즙', '소습', '책', '장난감', '비닐봉투']);
  add('단우', '공통', ['유모차', '유모차 휠 커버', '힙시트']);
  add('공용', '서류/현금', ['여권']);
  add('공용', '공통', ['상비약(두통, 열, 감기)', '멀미약', '핫팩', '접이식 우산']);
  add('공용', '전자기기', ['휴대폰 충전기', '110v 변환 플러그', '멀티탭']);

  const HOTEL = '3-chōme-5-2 Minoshima, Hakata Ward, Fukuoka 812-0017';
  return {
    trips: [{ id: T, title: '후쿠오카 가족여행', destination: '후쿠오카', country: '일본', start_date: '2027-01-12', end_date: '2027-01-15', travelers: '은혜, 병준, 단우', cover_emoji: '🍜', cover_image_url: '', summary: '단우와 함께하는 첫 해외여행. 모츠나베, 장어덮밥, 그리고 아프리칸 사파리!', created_at: '2026-12-07 13:00' }],
    members: [
      { id: 'mem-01', name: '은혜', role: '', emoji: '🌷', color: '#E07A5F', birth_date: '', notes: '' },
      { id: 'mem-02', name: '병준', role: '', emoji: '🌿', color: '#6F9E7E', birth_date: '', notes: '' },
      { id: 'mem-03', name: '단우', role: '', emoji: '🐣', color: '#E3A73F', birth_date: '', notes: '' },
    ],
    schedule: [
      { id: 'sch-01', trip_id: T, day: 1, date: '2027-01-12', start_time: '07:00', end_time: '', title: '집에서 출발', category: '이동', location_name: '', map_url: '', notes: '유모차 도어투도어 신청', status: '확정' },
      { id: 'sch-02', trip_id: T, day: 1, date: '2027-01-12', start_time: '08:30', end_time: '09:20', title: '공항 도착 후 아침', category: '식사', location_name: '김해국제공항', map_url: '', notes: '단우 먹을 빵, 과일 챙기기', status: '확정' },
      { id: 'sch-03', trip_id: T, day: 1, date: '2027-01-12', start_time: '10:00', end_time: '10:55', title: '비행기 출발 (BX505)', category: '이동', location_name: '김해국제공항 → 후쿠오카공항', map_url: '', notes: '항공편 BX505 · 예약번호 KC5C6I', status: '확정' },
      { id: 'sch-04', trip_id: T, day: 1, date: '2027-01-12', start_time: '10:55', end_time: '', title: '후쿠오카 도착', category: '이동', location_name: '후쿠오카공항', map_url: '', notes: '', status: '확정' },
      { id: 'sch-05', trip_id: T, day: 1, date: '2027-01-12', start_time: '12:00', end_time: '', title: '[1안] 숙소 체크인 후 근처 맛집에서 점심', category: '식사', location_name: '숙소 근처', map_url: '', notes: HOTEL, status: '예비' },
      { id: 'sch-06', trip_id: T, day: 1, date: '2027-01-12', start_time: '12:00', end_time: '', title: '[2안] 하카타역에서 점심 먹고 체크인', category: '식사', location_name: '규토우나기 토미치', map_url: '', notes: '1. 장어덮밥집 규토우나기 토미치\n2. 한국관 (와규)\n하카타역에서 식사 후 숙소 체크인', status: '예비' },
      { id: 'sch-11', trip_id: T, day: 1, date: '2027-01-12', start_time: '16:00', end_time: '', title: '근처 마트에서 간식 사두기', category: '쇼핑', location_name: 'MrMax 미노시마점', map_url: '', notes: '미스터맥스 미노시마점', status: '확정' },
      { id: 'sch-07', trip_id: T, day: 1, date: '2027-01-12', start_time: '18:00', end_time: '', title: '저녁: 모츠나베', category: '식사', location_name: '오오이시 스미요시점', map_url: '', notes: '', status: '확정' },
      { id: 'sch-12', trip_id: T, day: 1, date: '2027-01-12', start_time: '21:00', end_time: '', title: '야식: 몬자야끼', category: '식사', location_name: 'Shitamachiya', map_url: 'https://maps.app.goo.gl/hy1CkTt8VXgnF9ms6', notes: '', status: '예비' },
      { id: 'sch-13', trip_id: T, day: 2, date: '2027-01-13', start_time: '', end_time: '', title: '사파리 당일 먹을거 미리 사두기', category: '쇼핑', location_name: '', map_url: '', notes: '내일 사파리 가는 차 안에서 먹을 아침/간식', status: '확정' },
      { id: 'sch-08', trip_id: T, day: 3, date: '2027-01-14', start_time: '08:00', end_time: '', title: '하카타역 렌트카 픽업', category: '이동', location_name: '하카타역', map_url: '', notes: '렌트카 업체에서 차 빌려오기\n가는 동안 차 안에서 아침 먹기', status: '확정' },
      { id: 'sch-09', trip_id: T, day: 3, date: '2027-01-14', start_time: '10:00', end_time: '', title: '아프리칸 사파리', category: '관광', location_name: '규슈 아프리칸 사파리', map_url: '', notes: '입장료: 성인 2,600엔\n차량 입장하며 동시에 티켓팅\n정글버스도 이때 예약 (1인 1,500엔)', status: '확정' },
      { id: 'sch-14', trip_id: T, day: 4, date: '2027-01-15', start_time: '09:00', end_time: '', title: '후쿠오카 공항으로 출발', category: '이동', location_name: '후쿠오카공항', map_url: '', notes: '', status: '확정' },
      { id: 'sch-15', trip_id: T, day: 4, date: '2027-01-15', start_time: '11:55', end_time: '13:00', title: '귀국 비행', category: '이동', location_name: '후쿠오카공항 → 김해국제공항', map_url: '', notes: '', status: '확정' },
      { id: 'sch-10', trip_id: T, day: '', date: '', start_time: '', end_time: '', title: '쇼핑: 단톤', category: '쇼핑', location_name: '단톤', map_url: '', notes: '일정 미정', status: '예비' },
      { id: 'sch-16', trip_id: T, day: '', date: '', start_time: '', end_time: '', title: '쇼핑: 칼디', category: '쇼핑', location_name: '칼디', map_url: '', notes: '포션 커피', status: '예비' },
      { id: 'sch-17', trip_id: T, day: '', date: '', start_time: '', end_time: '', title: '쇼핑: 단우 옷', category: '쇼핑', location_name: '', map_url: '', notes: '', status: '예비' },
      { id: 'sch-18', trip_id: T, day: '', date: '', start_time: '', end_time: '', title: '쇼핑: 아가짱 혼포', category: '쇼핑', location_name: '아가짱 혼포', map_url: '', notes: '빨대 세정제', status: '예비' },
    ],
    accommodations: [
      { id: 'acc-01', trip_id: T, day: 1, name: '하카타 숙소', check_in: '2027-01-12 15:00', check_out: '2027-01-15 11:00', address: HOTEL, map_url: '', confirmation_code: '', price: '', currency: 'JPY', paid_by: '', notes: '체크인/아웃 시각과 숙소명은 예약 확인 후 수정' },
    ],
    budget: [
      { id: 'bud-01', trip_id: T, date: '2027-01-14', category: '입장료', item: '아프리칸 사파리 (성인 2)', amount: 5200, currency: 'JPY', paid_by: '', split_with: '전체', is_settled: false, notes: '예상 금액' },
      { id: 'bud-02', trip_id: T, date: '2027-01-14', category: '입장료', item: '사파리 정글버스 (1인 1,500엔 × 2)', amount: 3000, currency: 'JPY', paid_by: '', split_with: '전체', is_settled: false, notes: '예상 금액 · 인원 확인' },
    ],
    checklist: checklist,
    memories: [],
  };
})();

// 시드 장소의 대략적 좌표 (정확한 위치는 웹에서 구글맵 링크를 붙여넣어 수정)
(function () {
  const GEO = {
    'sch-02': [35.1795, 128.9382], 'sch-03': [35.1795, 128.9382], 'sch-04': [33.5853, 130.4508],
    'sch-05': [33.5836, 130.4136], 'sch-06': [33.5902, 130.4206], 'sch-07': [33.5855, 130.4085],
    'sch-08': [33.5897, 130.4207], 'sch-09': [33.4437, 131.4044], 'acc-01': [33.5836, 130.4136],
    'sch-14': [33.5853, 130.4508], 'sch-15': [33.5853, 130.4508],
  };
  SEED.schedule.concat(SEED.accommodations).forEach(function (r) {
    const g = GEO[r.id];
    r.lat = g ? g[0] : ''; r.lng = g ? g[1] : '';
  });
})();
