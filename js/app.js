(function () {
  'use strict';
  const API = window.FT_API;
  const CFG = window.FT_CONFIG;

  /* ───────── utils ───────── */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');
  const imgUrl = (u) => {
    const s = safeUrl(u); if (!s) return '';
    const m = s.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]+)/);
    return m ? `https://lh3.googleusercontent.com/d/${m[1]}` : s;
  };
  const mapLink = (url, query) => safeUrl(url) || (query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : '');

  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const parseD = (s) => { const m = String(s || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fmtMD = (s) => { const d = parseD(s); return d ? `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})` : ''; };
  const fmtDot = (s) => { const d = parseD(s); return d ? `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}` : ''; };
  const fmtDT = (s) => { if (!s) return ''; const t = String(s).split(/[ T]/)[1] || ''; return `${fmtMD(s)} ${t}`.trim(); };
  const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const diffDays = (a, b) => Math.round((b - a) / 86400000);
  const addDays = (s, n) => { const d = parseD(s); if (!d) return ''; d.setDate(d.getDate() + n); return ymd(d); };

  const CUR = { KRW: '원', JPY: '엔', USD: '$', EUR: '€', CNY: '위안', TWD: 'NT$', THB: '바트', VND: '동' };
  const fmtMoney = (n, cur = 'KRW') => {
    if (n === '' || n === null || n === undefined || isNaN(n)) return '-';
    const num = Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
    return ['USD', 'EUR', 'TWD'].includes(cur) ? `${CUR[cur]}${num}` : `${num}${CUR[cur] || ' ' + cur}`;
  };
  const COUNTRY_CUR = { '한국': 'KRW', '대한민국': 'KRW', '일본': 'JPY', '미국': 'USD', '중국': 'CNY', '대만': 'TWD', '태국': 'THB', '베트남': 'VND', '프랑스': 'EUR', '이탈리아': 'EUR', '스페인': 'EUR', '독일': 'EUR' };
  const tripCurrency = (t) => (t && COUNTRY_CUR[String(t.country || '').trim()]) || 'KRW';
  const splitNames = (s) => String(s || '').split(/[,·/]/).map((x) => x.trim()).filter(Boolean);

  function tripPhase(t) {
    const s = parseD(t.start_date); const e = parseD(t.end_date) || s; const now = today0();
    if (!s) return 'idea';
    if (now < s) return 'upcoming';
    if (now > e) return 'past';
    return 'ongoing';
  }
  const tripNights = (t) => { const s = parseD(t.start_date), e = parseD(t.end_date); return s && e ? diffDays(s, e) : null; };
  const tripRange = (t) => {
    if (!t.start_date) return '날짜 미정';
    const n = tripNights(t);
    return `${fmtDot(t.start_date)} – ${t.end_date ? fmtDot(t.end_date).slice(5) : ''}${n !== null ? ` · ${n}박 ${n + 1}일` : ''}`;
  };
  const dday = (t) => {
    const ph = tripPhase(t);
    if (ph === 'upcoming') { const d = diffDays(today0(), parseD(t.start_date)); return d === 0 ? 'D-DAY' : `D-${d}`; }
    if (ph === 'ongoing') return `여행 ${diffDays(parseD(t.start_date), today0()) + 1}일차`;
    if (ph === 'past') return '다녀옴';
    return '꿈꾸는 중';
  };

  /* ───────── state ───────── */
  let DB = Object.fromEntries(API.SHEETS.map((s) => [s, []]));
  const ui = { assignee: '전체', loading: true, error: '' };

  const byId = (sheet, id) => DB[sheet].find((r) => r.id === id);
  const ofTrip = (sheet, tripId) => DB[sheet].filter((r) => r.trip_id === tripId);
  const member = (name) => DB.members.find((m) => m.name === name);
  const memberNames = () => DB.members.map((m) => m.name);

  function chip(name) {
    const m = member(name);
    const color = (m && m.color) || '#C9A98C';
    return `<span class="person" style="--c:${esc(color)}"><span class="person-emoji">${esc((m && m.emoji) || '🙂')}</span>${esc(name)}</span>`;
  }

  /* ───────── toast ───────── */
  let toastTimer;
  function toast(msg, kind = '') {
    const el = $('#toast');
    el.textContent = msg; el.className = `toast show ${kind}`;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.className = 'toast'), 2600);
  }

  /* ───────── data ops (optimistic) ───────── */
  async function reload() {
    ui.loading = true; ui.error = ''; render();
    try { DB = await API.loadAll(); } catch (e) { ui.error = e.message; }
    ui.loading = false; render();
  }

  async function saveRow(sheet, row, isNew) {
    const prev = JSON.parse(JSON.stringify(DB[sheet]));
    if (isNew) DB[sheet].push(row);
    else { const i = DB[sheet].findIndex((r) => r.id === row.id); DB[sheet][i] = { ...DB[sheet][i], ...row }; }
    render();
    try {
      const saved = isNew ? await API.create(sheet, row) : await API.update(sheet, row);
      // 서버가 채운 좌표 등을 반영
      if (saved && API.isLive() && ('lat' in saved)) {
        const i = DB[sheet].findIndex((r) => r.id === row.id);
        if (i >= 0 && (saved.lat !== DB[sheet][i].lat || saved.lng !== DB[sheet][i].lng)) {
          DB[sheet][i] = { ...DB[sheet][i], lat: saved.lat === '' ? '' : Number(saved.lat), lng: saved.lng === '' ? '' : Number(saved.lng) };
          render();
        }
      }
      toast(isNew ? '추가했어요 ✨' : '저장했어요');
      // 일정은 숙소·경비와 연동되므로 서버가 맞춘 결과를 조용히 다시 불러온다
      if (sheet === 'schedule') {
        await refreshQuiet();
        const s = byId('schedule', row.id);
        if (s && ((s.cost !== '' && s.cost !== undefined) || s.category === '숙박')) toast('저장했어요 · 숙소/경비에도 반영됐어요 🔗');
      }
    } catch (e) { DB[sheet] = prev; render(); toast('저장 실패: ' + e.message, 'error'); }
  }

  /* ───────── '최신으로' 버튼: 서버 정리 → 최신 데이터 → (새 버전이면) 화면 새로고침 ───────── */
  let syncing = false;
  async function syncNow() {
    if (syncing) return;
    syncing = true;
    const btn = $('.sync-btn');
    if (btn) { btn.classList.add('spinning'); btn.disabled = true; }
    toast('구글시트와 맞추는 중…');
    let report = null, note = '';
    try { report = await API.sync(); } catch (e) {
      if (/unknown action/.test(e.message)) note = ' (정리 기능은 Apps Script를 새 버전으로 배포하면 켜져요)';
      else if (e.message !== 'unauthorized') note = ` (정리는 건너뜀: ${e.message})`;
    }
    try {
      DB = await API.loadAll(); ui.error = '';
    } catch (e) { ui.error = e.message; }
    render();
    if (btn) { btn.classList.remove('spinning'); btn.disabled = false; }
    syncing = false;
    if (ui.error) return;
    const r = report || {};
    const bits = [
      r.budget ? `경비 ${r.budget}건을 일정에 연결` : '',
      r.stays ? `숙소 ${r.stays}곳을 일정에 연결` : '',
      r.coords ? `엉뚱한 위치 ${r.coords}곳 정리` : '',
      r.filled ? `위치 ${r.filled}곳 찾음` : '',
    ].filter(Boolean);
    const msg = `최신으로 맞췄어요 ✨${bits.length ? ' · ' + bits.join(', ') : ''}${note}`;
    if (await siteUpdated()) {
      sessionStorage.setItem('ft_after_reload', msg + ' · 화면도 새 버전으로 바꿨어요');
      location.reload();
      return;
    }
    toast(msg);
  }

  // 배포된 사이트가 바뀌었는지: index.html 의 app.js?v=버전 을 지금 것과 비교
  async function siteUpdated() {
    const s = $('script[src*="js/app.js"]');
    const cur = s && (s.getAttribute('src').match(/[?&]v=(\w+)/) || [])[1];
    if (!cur) return false; // 로컬 테스트 등 버전 표시가 없으면 건너뜀
    try {
      // cache:'reload' → 네트워크에서 받아 브라우저 캐시도 갱신 (이어지는 location.reload 가 새 페이지를 받음)
      const html = await (await fetch(location.pathname, { cache: 'reload' })).text();
      const next = (html.match(/js\/app\.js\?v=(\w+)/) || [])[1];
      return !!next && next !== cur;
    } catch (e) { return false; }
  }

  async function refreshQuiet() {
    try { DB = await API.loadAll(); render(); } catch (e) { /* 다음 새로고침 때 반영 */ }
  }

  async function deleteRow(sheet, id) {
    const snapshot = JSON.parse(JSON.stringify(DB));
    DB[sheet] = DB[sheet].filter((r) => r.id !== id);
    if (sheet === 'schedule') ['budget', 'accommodations'].forEach((k) => { DB[k] = DB[k].filter((r) => r.schedule_id !== id); });
    render();
    try { await API.remove(sheet, id); toast('삭제했어요'); } catch (e) { DB = snapshot; render(); toast('삭제 실패: ' + e.message, 'error'); }
  }

  async function deleteTrip(id) {
    const snapshot = JSON.parse(JSON.stringify(DB));
    API.SHEETS.forEach((s) => { DB[s] = DB[s].filter((r) => (s === 'trips' ? r.id !== id : r.trip_id !== id)); });
    location.hash = '#/';
    try { await API.removeTrip(id); toast('여행 기록을 삭제했어요'); } catch (e) { DB = snapshot; render(); toast('삭제 실패: ' + e.message, 'error'); }
  }

  /* ───────── form definitions ───────── */
  const CAT = {
    schedule: ['이동', '식사', '관광', '숙박', '휴식', '쇼핑', '기타'],
    budget: ['숙박', '식비', '교통', '입장료', '쇼핑', '기타'],
    checklist: ['공통', '의류', '전자기기', '서류/현금', '개인'],
  };
  const CURRENCIES = ['KRW', 'JPY', 'USD', 'EUR', 'CNY', 'TWD', 'THB', 'VND'];
  const MOODS = ['😊', '🥰', '😆', '😋', '😴', '🥹', '🤩', '😅'];
  const EMOJIS = ['✈️', '🍜', '🏖️', '🏔️', '🗼', '🏯', '🌸', '🍁', '❄️', '🚗', '🚂', '⛺', '🎡', '🦁', '🐳', '🍊'];
  const COLORS = ['#E07A5F', '#6F9E7E', '#E3A73F', '#7FA7C4', '#C98BB0', '#A0826D', '#D4876A', '#8C9F5A'];

  const people = () => [...new Set([...memberNames(), '공용'])];
  const GEO_FIELDS = [
    { k: '_geo', type: 'geobtn' },
    { k: 'lat', type: 'hidden' },
    { k: 'lng', type: 'hidden' },
  ];
  const FIELDS = {
    trips: () => [
      { k: 'title', label: '여행 이름', req: true, ph: '예: 후쿠오카 가족여행, 제주도 봄나들이' },
      { k: 'destination', label: '여행지', ph: '예: 후쿠오카', half: true },
      { k: 'country', label: '나라', ph: '예: 일본', half: true, list: ['한국', '일본', '대만', '태국', '베트남', '미국'], hint: '나라를 적으면 장소 검색이 그 나라 위주로 돼요' },
      { k: 'start_date', label: '출발일', type: 'date', half: true },
      { k: 'end_date', label: '돌아오는 날', type: 'date', half: true },
      { k: 'travelers', label: '함께 가는 사람', ph: '예: 은혜, 병준, 단우 (쉼표로 구분)', list: memberNames() },
      { k: 'cover_emoji', label: '대표 이모지', type: 'emoji', options: EMOJIS, hint: '앨범에 보일 아이콘이에요. 원하는 이모지는 "직접" 칸에 입력' },
      { k: 'cover_image_url', label: '커버 사진 (선택)', type: 'url', ph: '구글 드라이브 사진 공유 링크', hint: '사진을 넣으면 이모지 대신 사진이 보여요' },
      { k: 'summary', label: '한 줄 소개', type: 'textarea', rows: 2, ph: '예: 단우와 함께하는 첫 해외여행! 모츠나베랑 사파리 꼭 가기' },
    ],
    members: () => [
      { k: 'name', label: '이름', req: true, half: true, ph: '예: 단우' },
      { k: 'role', label: '호칭', ph: '예: 엄마, 아빠, 할머니', half: true },
      { k: 'emoji', label: '이모지', type: 'emoji', options: ['🌷', '🌿', '🐣', '🌻', '🍀', '🐻', '🐰', '🦊', '🐼', '🌙', '⭐', '🍓'] },
      { k: 'color', label: '색상', type: 'color', options: COLORS },
      { k: 'birth_date', label: '생일', type: 'date' },
      { k: 'notes', label: '메모', type: 'textarea', rows: 2, ph: '예: 갑각류 알레르기, 멀미 잘함' },
    ],
    // stay: 분류가 '숙박'일 때만 보임 / stayLabel·stayPh: 숙박일 때 바뀌는 이름·예시
    schedule: () => [
      { k: 'title', label: '무엇을 하나요?', req: true, ph: '예: 저녁 모츠나베, 아프리칸 사파리, 공항으로 출발', stayPh: '예: 호텔 닛코 체크인 (비워도 돼요)' },
      { k: 'category', label: '분류', type: 'select', options: CAT.schedule, half: true, hint: '"숙박"을 고르면 숙소 탭에 자동으로 들어가요' },
      { k: 'status', label: '상태', type: 'select', options: ['확정', '예비', '취소'], half: true, hint: '플랜B는 "예비" (숙소·경비엔 안 들어가요)' },
      { k: 'day', label: '며칠째', type: 'number', half: true, ph: '예: 1', hint: '1일차면 1. 날짜는 자동으로 채워져요' },
      { k: 'date', label: '날짜 (선택)', stayLabel: '체크인 날짜', type: 'date', half: true },
      { k: 'check_out_date', label: '체크아웃 날짜', type: 'date', stay: true, hint: '몇 박인지 일정표·숙소 탭에 표시돼요' },
      { k: 'start_time', label: '시작 시간', stayLabel: '체크인 시간', type: 'time', half: true },
      { k: 'end_time', label: '끝나는 시간 (선택)', stayLabel: '체크아웃 시간', type: 'time', half: true },
      { k: 'location_name', label: '어디서?', stayLabel: '숙소 이름', ph: '예: 하카타역, 모츠나베 오오이시', stayPh: '예: 호텔 닛코 후쿠오카' },
      ...GEO_FIELDS,
      { k: 'map_url', label: '구글맵 링크 (선택)', type: 'url', ph: '구글맵 앱 → 공유 → 링크 복사 → 붙여넣기', hint: '검색이 잘 안 될 땐 이게 제일 정확해요' },
      { k: 'cost', label: '비용 (선택)', stayLabel: '숙박비 (선택)', type: 'number', half: true, ph: '예: 3200', stayPh: '예: 45000', hint: '적으면 경비 탭에 자동으로 들어가요' },
      { k: 'currency', label: '통화', type: 'select', options: CURRENCIES, half: true, hint: '일본이면 JPY' },
      { k: 'notes', label: '메모', type: 'textarea', rows: 3, ph: '예: 예약번호 KC5C6I / 입장료 성인 2,600엔 / 유모차 맡기기' },
    ],
    // 일정과 연결된 숙소는 일정에 없는 정보(예약번호·주소·메모)만 여기서 적는다
    accommodations: (row = {}) => (row.schedule_id ? [
      { k: 'confirmation_code', label: '예약 번호', ph: '예: 1234567890', hint: '숙소 카드에서 누르면 바로 복사돼요' },
      { k: 'address', label: '주소 (선택)', ph: '예: 2-18-25 Hakata Ekimae, Fukuoka' },
      { k: 'notes', label: '메모', type: 'textarea', rows: 3, ph: '예: 아기 침대 요청함 / 조식 포함 / 주차 1박 1,500엔' },
    ] : [
      { k: 'name', label: '숙소 이름', req: true, ph: '예: 호텔 닛코 후쿠오카' },
      { k: 'day', label: '며칠째부터', type: 'number', half: true, ph: '예: 1' },
      { k: 'confirmation_code', label: '예약 번호', half: true, ph: '예: 1234567890' },
      { k: 'check_in', label: '체크인', type: 'datetime', half: true },
      { k: 'check_out', label: '체크아웃', type: 'datetime', half: true },
      { k: 'address', label: '주소', ph: '예: 2-18-25 Hakata Ekimae, Fukuoka' },
      ...GEO_FIELDS,
      { k: 'map_url', label: '구글맵 링크 (선택)', type: 'url', ph: '구글맵 앱 → 공유 → 링크 복사 → 붙여넣기' },
      { k: 'price', label: '금액', type: 'number', half: true, ph: '예: 45000' },
      { k: 'currency', label: '통화', type: 'select', options: CURRENCIES, half: true },
      { k: 'notes', label: '메모', type: 'textarea', rows: 2, ph: '예: 아기 침대 요청함 / 조식 포함 / 주차 1박 1,500엔' },
    ]),
    budget: (row = {}, isNew = true) => [
      { k: 'item', label: '무엇에 썼나요?', req: true, ph: '예: 유심, 환전 수수료, 편의점 간식' },
      { k: 'amount', label: '금액', type: 'number', req: true, half: true, ph: '예: 3200' },
      { k: 'currency', label: '통화', type: 'select', options: CURRENCIES, half: true, hint: '일본이면 JPY' },
      { k: 'date', label: '날짜', type: 'date', half: true, hint: '날짜를 넣으면 그날 경비로 묶여요' },
      { k: 'category', label: '분류', type: 'select', options: CAT.budget, half: true },
      { k: 'notes', label: '메모', type: 'textarea', rows: 2, ph: '예: 카드 결제 / 현금 / 예상 금액' },
      // 이미 있는 (일정과 따로 적은) 경비는 일정에 합칠 수 있다
      ...(!isNew && row.trip_id && !row.schedule_id ? [{
        k: '_link', label: '🔗 일정에 합치기 (선택)', type: 'pick', options: schedulePicks(row),
        hint: '고르면 이 금액이 그 일정의 비용에 더해지고, 경비에는 그 일정 이름으로 보여요',
      }] : []),
    ],
    checklist: () => [
      { k: 'item', label: '챙길 것', req: true, ph: '예: 여권, 기저귀, 110v 변환 플러그' },
      { k: 'category', label: '분류', type: 'select', options: CAT.checklist, half: true },
      { k: 'assignee', label: '누구 거?', list: people(), half: true, ph: '예: 단우 / 공용' },
      { k: 'quantity', label: '몇 개', type: 'number', half: true, ph: '예: 10' },
      { k: 'is_packed', label: '가방에 넣었어요', type: 'checkbox', half: true },
      { k: 'notes', label: '메모', ph: '예: 기내용 가방에 넣기' },
    ],
    memories: () => [
      { k: 'title', label: '제목', req: true, ph: '예: 단우가 처음 기린을 본 날' },
      { k: 'date', label: '날짜', type: 'date', half: true },
      { k: 'author', label: '쓴 사람', list: memberNames(), half: true, ph: '예: 은혜' },
      { k: 'mood', label: '오늘 기분', type: 'emoji', options: MOODS },
      { k: 'content', label: '이야기', type: 'textarea', rows: 5, ph: '예: 사파리 버스 창문으로 기린이 얼굴을 쑥 내밀었는데 단우가 깔깔 웃었다. 다음엔 정글버스 꼭 다시 타기!' },
      { k: 'photo_url', label: '사진 링크 (선택)', type: 'url', hint: '사진은 위 "사진첩"에서 바로 올리는 게 더 편해요' },
    ],
  };
  // 입력 화면 맨 위에 보이는 안내 (아내분/가족용)
  const FORM_TIPS = {
    trips: '여행 이름과 날짜만 넣어도 충분해요. 나머지는 나중에 채워도 돼요.',
    members: '가족을 등록해 두면 준비물 담당자·추억 작성자를 고를 때 이름이 바로 떠요.',
    schedule: '"무엇을"과 "어디서"만 적으면 돼요. 비용을 적으면 경비 탭에, 분류를 "숙박"으로 고르면 숙소 탭에 자동으로 들어가요.',
    accommodations: '숙소 이름과 예약 번호, 체크인/아웃만 넣어도 돼요. 예약 번호는 숙소 카드에서 눌러서 복사할 수 있어요.',
    budget: '일정에 비용을 적은 건 이미 자동으로 들어와 있어요. 여기선 일정에 없는 지출(유심, 환전 수수료, 간식 등)만 적으면 돼요.',
    checklist: '챙길 것 하나당 한 줄씩. 가방에 넣으면 목록에서 동그라미를 톡 눌러 체크하면 돼요.',
    memories: '그날 있었던 일을 짧게 남겨요. 사진은 위의 "사진첩"에서 일차별로 올릴 수 있어요.',
  };
  const STAY_TIP = '숙소 이름과 체크인·체크아웃 날짜만 넣으면 돼요. 숙소 탭과 일정표 "오늘 밤 숙소"에 자동으로 보이고, 숙박비를 적으면 경비에도 들어가요.';
  const SHEET_LABEL = { trips: '여행', members: '가족', schedule: '일정', accommodations: '숙소', budget: '지출', checklist: '준비물', memories: '추억' };

  /* ───────── modal & form ───────── */
  function openModal(html, onMount) {
    if (modalCleanup) { try { modalCleanup(); } catch (e) { /* ignore */ } modalCleanup = null; }
    const root = $('#modal-root');
    root.innerHTML = `<div class="modal-backdrop" data-close><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
    root.classList.add('open');
    document.body.style.overflow = 'hidden';
    const first = $('input:not([type=hidden]),textarea,select', root); if (first) setTimeout(() => first.focus(), 50);
    onMount && onMount(root);
  }
  let modalCleanup = null;
  function closeModal() {
    if (modalCleanup) { try { modalCleanup(); } catch (e) { /* ignore */ } modalCleanup = null; }
    const root = $('#modal-root'); root.classList.remove('open'); root.innerHTML = ''; document.body.style.overflow = '';
  }

  function fieldHtml(f, v) {
    const id = `f-${f.k}`;
    const val = v ?? '';
    let input;
    switch (f.type) {
      case 'hidden': return `<input type="hidden" name="${f.k}" value="${esc(val)}">`;
      case 'geobtn':
        return `<div class="field place-box">
          <label>📍 지도 위치</label>
          <div class="place-search">
            <input type="search" data-place-q placeholder="장소 이름이나 주소로 검색" enterkeyhint="search" autocomplete="off">
            <button type="button" class="btn primary small" data-place-go>검색</button>
          </div>
          <ul class="place-results" data-place-results hidden></ul>
          <div class="place-map" data-place-map></div>
          <div class="place-foot"><span class="geo-status" data-geo-status></span><button type="button" class="btn ghost small" data-geo-here>📍 지금 있는 곳</button></div>
        </div>`;
      case 'pick': // options: [{ v, t }]
        input = `<select id="${id}" name="${f.k}"><option value="">연결 안 함</option>${f.options.map((o) => `<option value="${esc(o.v)}" ${o.v === val ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`; break;
      case 'textarea': input = `<textarea id="${id}" name="${f.k}" rows="${f.rows || 3}" placeholder="${esc(f.ph || '')}">${esc(val)}</textarea>`; break;
      case 'select': {
        const opts = [...f.options]; if (val && !opts.includes(val)) opts.push(val);
        input = `<select id="${id}" name="${f.k}"><option value="">선택</option>${opts.map((o) => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`; break;
      }
      case 'checkbox': return `<label class="field check ${f.half ? 'half' : ''}"><input type="checkbox" name="${f.k}" ${val === true ? 'checked' : ''}><span class="fake-check"></span>${esc(f.label)}</label>`;
      case 'emoji':
      case 'color': {
        const isColor = f.type === 'color';
        const opts = [...f.options]; if (val && !opts.includes(val)) opts.unshift(val);
        input = `<div class="swatches" data-swatch="${f.k}"><input type="hidden" name="${f.k}" value="${esc(val)}">${opts.map((o) =>
          `<button type="button" class="swatch ${o === val ? 'on' : ''}" data-val="${esc(o)}" ${isColor ? `style="background:${esc(o)}"` : ''}>${isColor ? '' : esc(o)}</button>`).join('')}
          ${isColor ? '' : `<input class="swatch-custom" type="text" maxlength="4" placeholder="직접" aria-label="이모지 직접 입력">`}</div>`; break;
      }
      case 'datetime': input = `<input id="${id}" name="${f.k}" type="datetime-local" value="${esc(String(val).replace(' ', 'T'))}">`; break;
      default: {
        const type = { number: 'number', date: 'date', time: 'time', url: 'url' }[f.type] || 'text';
        const listId = f.list ? `dl-${f.k}` : '';
        input = `<input id="${id}" name="${f.k}" type="${type}" ${type === 'number' ? 'step="any" inputmode="decimal"' : ''} value="${esc(val)}" placeholder="${esc(f.ph || '')}" ${f.req ? 'required' : ''} ${listId ? `list="${listId}" autocomplete="off"` : ''}>
          ${listId ? `<datalist id="${listId}">${f.list.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}`;
      }
    }
    return `<div class="field ${f.half ? 'half' : ''} ${f.adv ? 'adv' : ''}" ${f.stay ? 'data-stay-only' : ''}><label for="${id}"><span class="lbl">${esc(f.label)}</span>${f.req ? ' <b>*</b>' : ''}</label>${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</div>`;
  }

  /* ── 위치 찾기: 검색 → 후보 선택 → 미니 지도에서 핀 조정 / 구글맵 링크 / 현재 위치 ── */
  function mountPlacePicker(form, sheet, row) {
    const latEl = form.elements.lat, lngEl = form.elements.lng;
    const nameEl = form.elements.location_name || form.elements.address;
    const urlEl = form.elements.map_url;
    const qEl = $('[data-place-q]', form);
    const goBtn = $('[data-place-go]', form);
    const list = $('[data-place-results]', form);
    const status = $('[data-geo-status]', form);
    const trip = byId('trips', row.trip_id) || {};
    const has = () => latEl.value !== '' && lngEl.value !== '';
    let map = null, marker = null, results = [];

    const paint = (msg) => {
      status.className = `geo-status ${has() ? 'ok' : ''}`;
      status.textContent = msg || (has() ? '✅ 지도에 표시돼요 · 핀을 끌거나 지도를 눌러 옮길 수 있어요' : '위치를 검색해서 골라주세요');
    };
    const setPoint = (lat, lng, msg, zoom) => {
      latEl.value = (+lat).toFixed(6); lngEl.value = (+lng).toFixed(6);
      if (map) {
        const ll = [+lat, +lng];
        if (!marker) {
          marker = L.marker(ll, { draggable: true }).addTo(map);
          marker.on('dragend', () => { const p = marker.getLatLng(); setPoint(p.lat, p.lng, '✅ 핀 위치로 정했어요', null); });
        } else marker.setLatLng(ll);
        if (zoom !== null) map.setView(ll, zoom || Math.max(map.getZoom(), 16));
      }
      paint(msg);
    };

    // 미니 지도
    if (window.L) {
      const el = $('[data-place-map]', form);
      map = L.map(el, { zoomControl: true, attributionControl: false }).setView(has() ? [+latEl.value, +lngEl.value] : [36, 128], has() ? 16 : 4);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
      map.on('click', (e) => setPoint(e.latlng.lat, e.latlng.lng, '✅ 누른 곳으로 정했어요', null));
      if (has()) setPoint(latEl.value, lngEl.value, null, 16);
      setTimeout(() => map && map.invalidateSize(), 150);
      modalCleanup = () => { map.remove(); map = null; };
    }

    const pick = (r) => {
      setPoint(r.lat, r.lng, `✅ ${r.name || r.address} (으)로 정했어요`);
      if (nameEl && !nameEl.value.trim()) nameEl.value = sheet === 'accommodations' ? (r.address || r.name) : r.name;
      if (sheet === 'accommodations' && form.elements.address && !form.elements.address.value.trim()) form.elements.address.value = r.address;
      list.hidden = true;
    };
    const renderList = () => {
      list.innerHTML = results.map((r, i) => `<li><button type="button" data-i="${i}"><strong>${esc(r.name)}</strong><small>${esc(r.address)}${r.src ? ` · ${esc(r.src)}` : ''}</small></button></li>`).join('')
        || '<li class="empty-li">검색 결과가 없어요. 다른 이름이나 주소로 찾아보거나, 지도를 직접 눌러주세요.</li>';
      list.hidden = false;
    };
    const search = async (auto) => {
      const q = qEl.value.trim();
      if (!q) { qEl.focus(); return; }
      goBtn.disabled = true; goBtn.textContent = '찾는 중…';
      try {
        results = await window.FT_PLACES.search(q, { country: trip.country, bias: trip.id ? tripCoord(trip) : null });
        renderList();
        if (auto && results.length) pick(results[0]);
      } catch (e) { paint('검색하지 못했어요: ' + e.message); }
      goBtn.disabled = false; goBtn.textContent = '검색';
    };
    list.addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) pick(results[+b.dataset.i]); });
    goBtn.addEventListener('click', () => search(false));
    qEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(false); } });

    // 장소 이름을 쓰면 검색창에도 반영, 위치가 없으면 자동으로 첫 결과 지정
    qEl.value = (nameEl && nameEl.value) || '';
    if (nameEl) nameEl.addEventListener('change', () => {
      qEl.value = nameEl.value;
      if (nameEl.value.trim()) search(!has()); // 위치가 이미 있으면 목록만 보여주고 고르게 함
    });

    // 구글맵 링크 붙여넣기
    if (urlEl) urlEl.addEventListener('change', async () => {
      const u = urlEl.value.trim(); if (!u) return;
      const c = window.FT_MAP.coordsFromUrl(u);
      if (c) { setPoint(c.lat, c.lng, '✅ 구글맵 링크 위치로 정했어요'); return; }
      if (!API.isLive()) return;
      paint('구글맵 링크에서 위치를 찾는 중…');
      try {
        const r = await API.resolveUrl(u);
        if (r && r.lat !== undefined) {
          setPoint(r.lat, r.lng, `✅ ${r.name || '구글맵 링크'} 위치로 정했어요`);
          if (nameEl && !nameEl.value.trim() && r.name) { nameEl.value = r.name; qEl.value = r.name; }
        } else paint('링크에서 위치를 찾지 못했어요. 검색으로 골라주세요');
      } catch (e) { paint('링크를 확인하지 못했어요: ' + e.message); }
    });

    $('[data-geo-here]', form).addEventListener('click', async (ev) => {
      const b = ev.currentTarget; b.disabled = true; b.textContent = '찾는 중…';
      try { const p = await window.FT_MAP.locateOnce(); setPoint(p.lat, p.lng, '✅ 지금 있는 곳으로 정했어요', 17); }
      catch (err) { toast(err.message, 'error'); }
      b.disabled = false; b.textContent = '📍 지금 있는 곳';
    });
    paint();
  }

  // 따로 적은 경비를 일정에 합치기: 일정 비용에 더하고, 이 경비 줄은 지운다 (연결된 경비는 서버가 새로 만든다)
  async function linkBudgetToSchedule(b, s) {
    if (!s) return;
    const base = s.cost !== '' && s.cost !== undefined && !isNaN(Number(s.cost)) ? Number(s.cost) : 0;
    try {
      await API.remove('budget', b.id);
      await API.update('schedule', { id: s.id, cost: base + (Number(b.amount) || 0), currency: b.currency || tripCurrency(byId('trips', s.trip_id)) });
      await refreshQuiet();
      toast(`"${s.title}" 일정에 연결했어요 🔗`);
    } catch (e) { toast('연결 실패: ' + e.message, 'error'); refreshQuiet(); }
  }

  function openForm(sheet, row, isNew) {
    // 예전 일정은 통화가 비어 있을 수 있어 여행 나라 통화로 채워 보여준다
    if (sheet === 'schedule' && !row.currency) row = { ...row, currency: tripCurrency(byId('trips', row.trip_id)) };
    const fields = FIELDS[sheet](row, isNew);
    const linkedSched = sheet === 'accommodations' && row.schedule_id ? byId('schedule', row.schedule_id) : null;
    const tip = linkedSched
      ? `<div class="form-tip link-tip"><span>🔗 일정 <b>"${esc(linkedSched.title)}"</b>과 연결된 숙소예요. 이름·날짜·위치·숙박비는 일정에서 바꾸면 여기도 같이 바뀌어요.</span>
          <button type="button" class="btn ghost small" data-action="edit" data-sheet="schedule" data-id="${esc(linkedSched.id)}">🗓️ 일정에서 수정</button></div>`
      : sheet === 'schedule' && row.category === '숙박' ? `<p class="form-tip">💡 ${esc(STAY_TIP)}</p>`
      : FORM_TIPS[sheet] ? `<p class="form-tip">💡 ${esc(FORM_TIPS[sheet])}</p>` : '';
    const label = sheet === 'schedule' && isNew && row.category === '숙박' ? '숙소' : SHEET_LABEL[sheet];
    const title = linkedSched ? `${esc(row.name || '숙소')} 정보` : `${esc(label)} ${isNew ? '추가하기' : '수정하기'}`;
    const html = `
      <form class="form" novalidate>
        <header class="modal-head"><h3>${title}</h3><button type="button" class="icon-btn" data-close aria-label="닫기">✕</button></header>
        ${tip}
        <div class="form-grid">${fields.map((f) => fieldHtml(f, row[f.k])).join('')}</div>
        <footer class="modal-foot">
          ${isNew || linkedSched ? '<span></span>' : `<button type="button" class="btn ghost danger" data-del>삭제</button>`}
          <div><button type="button" class="btn ghost" data-close>취소</button> <button type="submit" class="btn primary">${isNew ? '추가' : '저장'}</button></div>
        </footer>
      </form>`;
    openModal(html, (root) => {
      const form = $('form', root);
      $$('[data-swatch]', form).forEach((box) => {
        const hidden = $('input[type=hidden]', box);
        box.addEventListener('click', (e) => {
          const b = e.target.closest('.swatch'); if (!b) return;
          const on = b.classList.contains('on');
          $$('.swatch', box).forEach((x) => x.classList.remove('on'));
          if (!on) { b.classList.add('on'); hidden.value = b.dataset.val; } else hidden.value = '';
        });
        const custom = $('.swatch-custom', box);
        custom && custom.addEventListener('input', () => { $$('.swatch', box).forEach((x) => x.classList.remove('on')); hidden.value = custom.value.trim(); });
      });
      if ($('[data-place-map]', form)) mountPlacePicker(form, sheet, row);

      // 외화 금액을 적으면 원화 환산을 바로 보여준다
      const amtEl = form.elements.namedItem('amount') || form.elements.namedItem('cost') || form.elements.namedItem('price');
      const curEl = form.elements.namedItem('currency');
      if (amtEl && curEl && amtEl.closest) {
        const hint = document.createElement('small');
        hint.className = 'fx-hint';
        amtEl.closest('.field').appendChild(hint);
        const upd = () => {
          const v = parseFloat(amtEl.value), c = curEl.value;
          const w = !v || !c || c === 'KRW' ? null : FX.toKRW(v, c);
          hint.textContent = w === null ? '' : `💱 ${wonText(w)}`;
        };
        amtEl.addEventListener('input', upd);
        curEl.addEventListener('change', upd);
        if (FX.shouldLoad()) FX.load().then(upd).catch(() => {});
        upd();
      }

      // 일정: 분류가 '숙박'이면 체크아웃 칸을 보이고, 이름·예시를 숙소용으로 바꾼다
      const isStay = () => sheet === 'schedule' && form.elements.category && form.elements.category.value === '숙박';
      const applyMode = () => {
        if (sheet !== 'schedule') return;
        const stay = isStay();
        $$('[data-stay-only]', form).forEach((el) => { el.hidden = !stay; });
        fields.forEach((f) => {
          const el = form.elements.namedItem(f.k); if (!el || !el.closest) return;
          const lbl = $('.lbl', el.closest('.field') || form);
          if (f.stayLabel && lbl) lbl.textContent = stay ? f.stayLabel : f.label;
          if (f.stayPh) el.placeholder = stay ? f.stayPh : (f.ph || '');
        });
        const co = form.elements.check_out_date, d = form.elements.date;
        if (stay && co && !co.value && d.value) co.value = addDays(d.value, 1);
      };
      if (sheet === 'schedule') {
        form.elements.category.addEventListener('change', applyMode);
        form.elements.date.addEventListener('change', () => {
          const co = form.elements.check_out_date;
          if (isStay() && form.elements.date.value && (!co.value || co.value <= form.elements.date.value)) co.value = addDays(form.elements.date.value, 1);
        });
        applyMode();
      }

      const del = $('[data-del]', form);
      del && del.addEventListener('click', () => {
        const linkedNote = sheet === 'schedule' && (row.cost || row.category === '숙박') ? '\n연결된 숙소·경비 항목도 같이 지워져요.' : '';
        if (!confirm(`이 ${SHEET_LABEL[sheet]} 항목을 삭제할까요?${linkedNote}`)) return;
        closeModal(); deleteRow(sheet, row.id);
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (isStay() && !form.elements.title.value.trim() && form.elements.location_name.value.trim()) {
          form.elements.title.value = `${form.elements.location_name.value.trim()} 체크인`;
        }
        const out = { ...row };
        for (const f of fields) {
          if (f.type === 'geobtn') continue;
          // form.elements[f.k] 는 'item' 같은 이름에서 컬렉션 메서드(item())를 돌려주므로 namedItem 사용
          const el = form.elements.namedItem(f.k);
          if (!el) continue;
          let v;
          if (f.type === 'checkbox') v = el.checked;
          else if (f.type === 'number' || (f.type === 'hidden' && (f.k === 'lat' || f.k === 'lng'))) v = el.value === '' ? '' : Number(el.value);
          else if (f.type === 'datetime') v = el.value.replace('T', ' ');
          else v = el.value.trim();
          if (f.req && (v === '' || v === null)) { el.focus(); el.classList.add('invalid'); toast(`${f.label}을(를) 입력해 주세요`, 'error'); return; }
          if (f.type === 'url' && v && !safeUrl(v)) { el.focus(); toast('URL은 http(s):// 로 시작해야 해요', 'error'); return; }
          out[f.k] = v;
        }
        if (sheet === 'schedule' && !out.date && out.day) {
          const t = byId('trips', out.trip_id); if (t && t.start_date) out.date = addDays(t.start_date, Number(out.day) - 1);
        }
        if (sheet === 'schedule') {
          if (out.category !== '숙박') out.check_out_date = '';
          else if (out.check_out_date && out.date && out.check_out_date <= out.date) { toast('체크아웃 날짜가 체크인 날짜보다 뒤여야 해요', 'error'); return; }
          if (out.cost !== '' && !out.currency) out.currency = tripCurrency(byId('trips', out.trip_id));
        }
        if (sheet === 'trips' && out.start_date && out.end_date && out.end_date < out.start_date) { toast('도착일이 출발일보다 빨라요', 'error'); return; }
        const linkTo = out._link; delete out._link;
        if (sheet === 'budget' && linkTo) {
          const s = byId('schedule', linkTo);
          if (s && s.cost !== '' && s.cost !== undefined && s.currency && s.currency !== out.currency) { toast(`이 일정은 ${s.currency}로 적혀 있어요. 통화를 맞춰주세요`, 'error'); return; }
          closeModal();
          linkBudgetToSchedule(out, s);
          return;
        }
        closeModal();
        saveRow(sheet, out, isNew);
        if (isNew && sheet === 'trips') location.hash = `#/trip/${out.id}`;
      });
    });
  }

  function newRow(sheet, preset = {}) {
    const base = { id: API.newId(sheet) };
    FIELDS[sheet]().forEach((f) => { base[f.k] = f.type === 'checkbox' ? false : ''; });
    const cur = tripCurrency(byId('trips', preset.trip_id));
    const defaults = {
      schedule: { status: '확정', category: '관광', currency: cur },
      budget: { currency: cur, date: ymd(new Date()) },
      checklist: { quantity: 1, category: '공통' },
      memories: { date: ymd(new Date()), created_at: '' },
      trips: { cover_emoji: '✈️', created_at: '' },
      accommodations: { currency: cur },
    }[sheet] || {};
    return { ...base, ...defaults, ...preset };
  }

  function openSettings() {
    const live = API.isLive();
    openModal(`
      <form class="form">
        <header class="modal-head"><h3>연결 설정</h3><button type="button" class="icon-btn" data-close aria-label="닫기">✕</button></header>
        <div class="settings-status ${live ? 'live' : ''}">${live ? '🟢 구글시트와 연결되어 있어요' : '🟡 아직 구글시트와 연결되지 않았어요'}</div>
        <div class="form-grid">
          <div class="field"><label for="s-url">Apps Script 웹 앱 URL</label><input id="s-url" name="url" type="url" value="${esc(localStorage.getItem('ft_api_url') || CFG.API_URL || '')}" placeholder="https://script.google.com/macros/s/.../exec"><small>보통은 GitHub 저장소 변수 API_URL 로 자동 설정돼요.</small></div>
          <div class="field"><label for="s-token">가족 암호</label><input id="s-token" name="token" type="password" value="${esc(API.token())}" autocomplete="off"><small>구글시트 settings 탭의 password 값. 이 기기에만 저장돼요.</small></div>
        </div>
        <p class="settings-links"><a href="${esc(CFG.SHEET_URL)}" target="_blank" rel="noopener">📄 구글시트 열기</a></p>
        <footer class="modal-foot"><span></span><div><button type="button" class="btn ghost" data-close>취소</button> <button type="submit" class="btn primary">저장하고 불러오기</button></div></footer>
      </form>`, (root) => {
      const form = $('form', root);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const u = form.elements.url.value.trim();
        if (u && !/^https:\/\/script\.google(usercontent)?\.com\//.test(u)) { toast('Apps Script 웹 앱 URL을 확인해 주세요', 'error'); return; }
        API.setConnection(u, form.elements.token.value);
        closeModal(); reload();
      });
    });
  }

  /* ───────── views ───────── */
  function render() {
    const app = $('#app');
    $('#mode-pill').innerHTML = API.isLive() ? '<span class="dot live"></span>구글시트 연결됨' : '<span class="dot"></span>연결 안 됨';
    if (ui.loading) { app.innerHTML = `<div class="loading"><div class="loading-suitcase">🧳</div><p>여행 가방을 여는 중…</p></div>`; return; }
    if (ui.error === 'not_configured') {
      app.innerHTML = `<section class="login"><div class="login-card">
        <div class="login-emoji">🧳</div>
        <h1>구글시트와 아직 연결되지 않았어요</h1>
        <p class="muted">모든 여행 기록은 구글시트 백엔드에 저장돼요.<br>Apps Script 웹 앱 URL을 GitHub 저장소 변수 <b>API_URL</b>에 등록하면 자동으로 연결돼요.</p>
        <button class="btn primary" data-action="settings">이 기기에서 직접 연결하기</button>
        <a class="linklike small" href="${esc(CFG.SHEET_URL)}" target="_blank" rel="noopener">📄 구글시트 열기</a>
      </div></section>`;
      return;
    }
    if (ui.error === 'unauthorized') { app.innerHTML = viewLogin(); setTimeout(() => { const i = $('#login-pw'); i && i.focus(); }, 50); return; }
    if (ui.error) {
      app.innerHTML = `<div class="empty big"><div class="empty-emoji">🥲</div><h2>데이터를 불러오지 못했어요</h2><p>${esc(ui.error === 'unauthorized' ? '가족 암호가 맞지 않아요.' : ui.error)}</p>
        <div class="row-gap"><button class="btn primary" data-action="settings">연결 설정</button><button class="btn ghost" data-action="reload">다시 시도</button></div></div>`;
      return;
    }
    const [route, id, tab] = location.hash.replace(/^#\/?/, '').split('/');
    $$('.nav a').forEach((a) => a.classList.toggle('on', a.dataset.route === (route || 'home')));
    window.FT_MAP.destroy();
    const routeKey = location.hash;
    const sameRoute = ui.lastRoute === routeKey;
    ui.lastRoute = routeKey;
    if (route === 'trip') {
      const t = byId('trips', decodeURIComponent(id || ''));
      // 여행 중이면 지도(오늘 동선)부터 보여준다
      const defTab = t && tripPhase(t) === 'ongoing' ? 'map' : 'schedule';
      app.innerHTML = t ? viewTrip(t, tab || defTab) : `<div class="empty big"><div class="empty-emoji">🗺️</div><h2>여행을 찾을 수 없어요</h2><a class="btn primary" href="#/">처음으로</a></div>`;
      if (t && (tab || defTab) === 'map') mountTripMap();
    } else if (route === 'family') app.innerHTML = viewFamily();
    else if (route === 'help') app.innerHTML = viewHelp();
    else { app.innerHTML = viewHome(); mountWorldMap(); }
    if (!sameRoute && !(route === 'trip' && tab)) window.scrollTo({ top: 0 });
  }

  function viewHome() {
    const trips = [...DB.trips].sort((a, b) => String(b.start_date || '9999').localeCompare(String(a.start_date || '9999')));
    const past = trips.filter((t) => tripPhase(t) === 'past');
    const countries = new Set(trips.filter((t) => tripPhase(t) !== 'idea').map((t) => t.country).filter(Boolean));
    const days = past.reduce((s, t) => s + ((tripNights(t) ?? -1) + 1), 0);
    const next = trips.filter((t) => ['ongoing', 'upcoming'].includes(tripPhase(t))).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];

    const byYear = {};
    trips.forEach((t) => { const y = t.start_date ? t.start_date.slice(0, 4) : '언젠가'; (byYear[y] = byYear[y] || []).push(t); });
    const years = Object.keys(byYear).sort((a, b) => (a === '언젠가' ? -1 : b === '언젠가' ? 1 : b.localeCompare(a)));

    return `
      <section class="hero">
        <div class="hero-text">
          <p class="eyebrow">Our Family Travel Journal</p>
          <h1>함께 걸어온 길,<br><em>함께 걸어갈 길</em></h1>
          <p class="hero-sub">우리 가족의 모든 여행을 한 권의 앨범처럼 차곡차곡 모아둡니다.</p>
          <div class="stats">
            <div class="stat"><b>${trips.length}</b><span>번의 여행</span></div>
            <div class="stat"><b>${countries.size}</b><span>곳의 나라</span></div>
            <div class="stat"><b>${days}</b><span>일을 함께</span></div>
            <div class="stat"><b>${DB.memories.length}</b><span>개의 추억</span></div>
          </div>
        </div>
        ${next ? nextTripCard(next) : `<div class="next-card empty-next"><div class="big-emoji">🧭</div><p>다음 여행은 어디로 갈까요?</p><button class="btn primary" data-action="add" data-sheet="trips">새 여행 계획하기</button></div>`}
      </section>

      ${DB.trips.some((t) => tripCoord(t)) ? `
      <section class="world">
        <div class="section-head"><h2>우리가 발자국 남긴 곳</h2></div>
        <div id="world-map" class="map world-map"></div>
      </section>` : ''}

      <section class="timeline">
        <div class="section-head"><h2>여행 앨범</h2><button class="btn primary" data-action="add" data-sheet="trips">＋ 새 여행</button></div>
        ${years.length ? years.map((y) => `
          <div class="year-block">
            <div class="year-label"><span>${esc(y)}</span></div>
            <div class="polaroids">${byYear[y].map(polaroid).join('')}</div>
          </div>`).join('') : `<div class="empty"><div class="empty-emoji">📔</div><p>아직 기록된 여행이 없어요. 첫 페이지를 채워볼까요?</p></div>`}
      </section>`;
  }

  function nextTripCard(t) {
    const items = ofTrip('checklist', t.id);
    const packed = items.filter((i) => i.is_packed).length;
    const pct = items.length ? Math.round((packed / items.length) * 100) : 0;
    const sched = ofTrip('schedule', t.id).filter((s) => s.status !== '취소').length;
    return `
      <a class="next-card" href="#/trip/${encodeURIComponent(t.id)}">
        <div class="next-top"><span class="stamp">${esc(dday(t))}</span><span class="next-label">${tripPhase(t) === 'ongoing' ? '지금 여행 중' : '다가오는 여행'}</span></div>
        <div class="next-emoji">${esc(t.cover_emoji || '✈️')}</div>
        <h3>${esc(t.title)}</h3>
        <p class="next-meta">${esc([t.destination, t.country].filter(Boolean).join(', '))} · ${esc(tripRange(t))}</p>
        <div class="next-people">${splitNames(t.travelers).map(chip).join('')}</div>
        <div class="next-progress">
          <div class="np-row"><span>짐 싸기</span><b>${packed}/${items.length}</b></div>
          <div class="bar"><i style="width:${pct}%"></i></div>
          <div class="np-row muted"><span>계획된 일정 ${sched}개</span><span>자세히 보기 →</span></div>
        </div>
      </a>`;
  }

  function polaroid(t, i) {
    const img = imgUrl(t.cover_image_url);
    const ph = tripPhase(t);
    return `
      <a class="polaroid tilt-${i % 4}" href="#/trip/${encodeURIComponent(t.id)}">
        <div class="photo ${img ? 'has-img' : ''}" ${img ? `style="background-image:url('${esc(img)}')"` : ''}>
          ${img ? '' : `<span>${esc(t.cover_emoji || '✈️')}</span>`}
          <em class="badge ${ph}">${esc(dday(t))}</em>
        </div>
        <div class="caption">
          <strong>${esc(t.title)}</strong>
          <small>${esc(tripRange(t))}</small>
          ${t.destination ? `<span class="place">📍 ${esc([t.destination, t.country].filter(Boolean).join(', '))}</span>` : ''}
        </div>
      </a>`;
  }

  function viewTrip(t, tab) {
    const img = imgUrl(t.cover_image_url);
    const tabs = [
      ['schedule', '일정', '🗓️'], ['map', '지도', '🗺️'], ['accommodations', '숙소', '🏨'], ['budget', '경비', '💰'], ['checklist', '준비물', '🎒'], ['memories', '사진·추억', '📸'],
    ];
    const body = { schedule: tabSchedule, map: tabMap, accommodations: tabStay, budget: tabBudget, checklist: tabChecklist, memories: tabMemories }[tab] || tabSchedule;
    const count = (k) => (k === 'map' ? tripStops(t).filter((s) => window.FT_MAP.hasCoord(s)).length
      : k === 'memories' ? ofTrip('memories', t.id).length + ofTrip('photos', t.id).length : ofTrip(k, t.id).length);
    return `
      <a class="back" href="#/">← 여행 앨범</a>
      <section class="trip-hero ${img ? 'has-img' : ''}" ${img ? `style="--cover:url('${esc(img)}')"` : ''}>
        <div class="trip-hero-inner">
          <div class="trip-emoji">${esc(t.cover_emoji || '✈️')}</div>
          <div class="trip-head">
            <span class="stamp">${esc(dday(t))}</span>
            <h1>${esc(t.title)}</h1>
            <p class="trip-meta">${t.destination ? `📍 ${esc([t.destination, t.country].filter(Boolean).join(', '))} · ` : ''}${esc(tripRange(t))}</p>
            ${t.summary ? `<p class="trip-summary">${esc(t.summary)}</p>` : ''}
            <div class="next-people">${splitNames(t.travelers).map(chip).join('')}</div>
          </div>
          <div class="trip-actions">
            ${tripCurrency(t) !== 'KRW' ? `<button class="btn ghost small" data-action="fx" data-cur="${esc(tripCurrency(t))}">💱 환율</button>` : ''}
            <button class="btn ghost small" data-action="edit" data-sheet="trips" data-id="${esc(t.id)}">✏️ 수정</button>
            <button class="btn ghost small danger" data-action="delete-trip" data-id="${esc(t.id)}">삭제</button>
          </div>
        </div>
      </section>
      <nav class="tabs" role="tablist">
        ${tabs.map(([k, label, icon]) => `<a role="tab" class="tab ${k === tab ? 'on' : ''}" href="#/trip/${encodeURIComponent(t.id)}/${k}"><span>${icon}</span>${label}<em>${count(k)}</em></a>`).join('')}
      </nav>
      <section class="tab-body">${body(t)}</section>`;
  }

  const addBtn = (sheet, t, label, preset = {}) =>
    `<button class="btn primary" data-action="add" data-sheet="${sheet}" data-preset='${esc(JSON.stringify({ trip_id: t.id, ...preset }))}'>＋ ${esc(label)}</button>`;
  const emptyBox = (emoji, text) => `<div class="empty"><div class="empty-emoji">${emoji}</div><p>${esc(text)}</p></div>`;

  function tabSchedule(t) {
    const items = ofTrip('schedule', t.id);
    const nights = tripNights(t);
    const groups = new Map();
    if (nights !== null) for (let d = 1; d <= nights + 1; d++) groups.set(d, []);
    items.forEach((s) => {
      let d = Number(s.day) || (s.date && t.start_date ? diffDays(parseD(t.start_date), parseD(s.date)) + 1 : 0);
      if (!(d > 0)) d = 0;
      if (!groups.has(d)) groups.set(d, []);
      groups.get(d).push(s);
    });
    const keys = [...groups.keys()].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b));
    return `
      <div class="section-head"><h2>일정표</h2>${addBtn('schedule', t, '일정 추가')}</div>
      <div class="legend">${CAT.schedule.slice(0, 5).map((c) => `<span class="cat cat-${esc(c)}">${esc(c)}</span>`).join('')}<span class="st st-예비">예비</span><span class="st st-취소">취소</span></div>
      ${keys.length ? keys.map((d) => {
        const list = groups.get(d).sort((a, b) => String(a.start_time || '99').localeCompare(String(b.start_time || '99')));
        const date = d && t.start_date ? addDays(t.start_date, d - 1) : '';
        return `
          <div class="day">
            <div class="day-head">
              <h3>${d ? `<span class="day-no" style="color:${window.FT_MAP.dayColor(d)}">Day ${d}</span> ${esc(fmtMD(date))}` : '<span class="day-no">언젠가</span> 날짜 미정'}</h3>
              <span class="grow"></span>
              ${list.some((s) => window.FT_MAP.hasCoord(s)) ? `<button class="btn ghost small" data-action="map-day" data-day="${d}" data-trip="${esc(t.id)}">🗺️ 동선 보기</button>` : ''}
              <button class="icon-btn add-mini" title="이 날에 일정 추가" data-action="add" data-sheet="schedule" data-preset='${esc(JSON.stringify({ trip_id: t.id, day: d || '', date }))}'>＋</button>
            </div>
            ${list.length ? `<ol class="tl">${list.map((s) => `
              <li class="tl-item st-${esc(s.status || '확정')}" data-action="edit" data-sheet="schedule" data-id="${esc(s.id)}" tabindex="0">
                <div class="tl-time">${esc(s.start_time || '—')}${s.category === '숙박' ? '<small>체크인</small>' : s.end_time ? `<small>~${esc(s.end_time)}</small>` : ''}</div>
                <div class="tl-dot cat-dot-${esc(s.category)}"></div>
                <div class="tl-card">
                  <div class="tl-title"><span class="cat cat-${esc(s.category)}">${esc(s.category || '기타')}</span>${s.status && s.status !== '확정' ? `<span class="st st-${esc(s.status)}">${esc(s.status)}</span>` : ''}<strong>${esc(s.title)}</strong></div>
                  ${s.location_name ? `<a class="loc" href="${esc(mapLink(s.map_url, s.location_name))}" target="_blank" rel="noopener" data-stop>📍 ${esc(s.location_name)}</a>` : ''}
                  ${schedMeta(s)}
                  ${s.notes ? `<p class="note">${esc(s.notes)}</p>` : ''}
                </div>
              </li>`).join('')}</ol>` : '<p class="day-empty">아직 비어있는 하루예요. 여유롭게 쉬어가도 좋아요 ☕</p>'}
            ${nightStay(t, date)}
          </div>`;
      }).join('') : emptyBox('🗓️', '여행 날짜를 정하고 일정을 추가해 보세요.')}`;
  }

  const nightsBetween = (a, b) => { const x = parseD(a), y = parseD(b); return x && y ? diffDays(x, y) : 0; };
  const linkedOk = (s) => !s.status || s.status === '확정';

  // 일정 카드 아래: 비용 · 숙박 기간 (숙소/경비 연동 표시)
  function schedMeta(s) {
    const bits = [];
    if (s.category === '숙박' && s.check_out_date) {
      const n = nightsBetween(s.date, s.check_out_date);
      bits.push(`<span class="tl-tag stay">🌙 ${n > 0 ? `${n}박 · ` : ''}${esc(fmtMD(s.check_out_date))} 체크아웃</span>`);
    }
    const hasCost = s.cost !== '' && s.cost !== undefined && s.cost !== null;
    if (hasCost) bits.push(`<span class="tl-tag cost">💰 ${esc(fmtMoney(s.cost, s.currency))}</span>`);
    if (linkedOk(s) && (hasCost || s.category === '숙박')) {
      const where = s.category === '숙박' ? (hasCost ? '숙소·경비' : '숙소') : '경비';
      bits.push(`<span class="tl-tag link">🔗 ${where}에 반영</span>`);
    }
    return bits.length ? `<div class="tl-meta">${bits.join('')}</div>` : '';
  }

  // 하루 끝: 그날 밤 묵는 숙소 (체크인 날짜 ≤ 이날 < 체크아웃 날짜)
  // 그날 밤 묵는 숙소들 (체크인 날짜 ≤ date < 체크아웃 날짜)
  function staysOn(t, date) {
    if (!date) return [];
    return ofTrip('accommodations', t.id).filter((a) => {
      const ci = String(a.check_in || '').slice(0, 10), co = String(a.check_out || '').slice(0, 10);
      return ci && ci <= date && (co ? date < co : date === ci);
    });
  }
  // 하루 동선의 시작(전날 밤 숙소)과 끝(그날 밤 숙소)
  const dayStart = (t, date) => (date ? staysOn(t, addDays(date, -1)).find((a) => window.FT_MAP.hasCoord(a)) : null) || null;
  const dayEnd = (t, date) => staysOn(t, date).find((a) => window.FT_MAP.hasCoord(a)) || null;

  function nightStay(t, date) {
    const stays = staysOn(t, date);
    return stays.map((a) => `<a class="night-stay" href="#/trip/${encodeURIComponent(t.id)}/accommodations">🌙 오늘 밤 숙소 <b>${esc(a.name)}</b><span>→</span></a>`).join('');
  }

  // 경비를 합칠 수 있는 일정 목록 (같은 날 일정이 맨 위)
  function schedulePicks(b) {
    const t = byId('trips', b.trip_id) || {};
    return ofTrip('schedule', b.trip_id)
      .filter(linkedOk)
      .map((s) => {
        const d = Number(s.day) || (s.date && t.start_date ? nightsBetween(t.start_date, s.date) + 1 : 0);
        return { s, d, same: !!b.date && s.date === b.date };
      })
      .sort((x, y) => (y.same - x.same) || ((x.d || 999) - (y.d || 999)) || String(x.s.start_time || '99').localeCompare(String(y.s.start_time || '99')))
      .map(({ s, d, same }) => ({ v: s.id, t: `${same ? '⭐ ' : ''}${d ? `${d}일차 ` : ''}${s.start_time ? `${s.start_time} ` : ''}${s.title}${s.cost !== '' && s.cost !== undefined ? ` (지금 ${fmtMoney(s.cost, s.currency)})` : ''}` }));
  }

  /* 일정 → 일차 계산 + 정렬 (취소 제외) */
  function tripStops(t) {
    return ofTrip('schedule', t.id)
      .filter((s) => s.status !== '취소')
      .map((s) => {
        let d = Number(s.day) || (s.date && t.start_date ? diffDays(parseD(t.start_date), parseD(s.date)) + 1 : 0);
        if (!(d > 0)) d = 0;
        return { ...s, d };
      })
      .sort((a, b) => (a.d || 999) - (b.d || 999) || String(a.start_time || '99').localeCompare(String(b.start_time || '99')));
  }
  const todayDay = (t) => (tripPhase(t) === 'ongoing' ? diffDays(parseD(t.start_date), today0()) + 1 : null);

  function tabMap(t) {
    const stops = tripStops(t);
    const days = [...new Set(stops.map((s) => s.d))].sort((a, b) => (a || 999) - (b || 999));
    if (ui.mapTrip !== t.id) { ui.mapTrip = t.id; ui.mapDay = days.includes(todayDay(t)) ? todayDay(t) : 'all'; }
    if (ui.mapDay !== 'all' && !days.includes(ui.mapDay)) ui.mapDay = 'all';
    const shown = ui.mapDay === 'all' ? stops : stops.filter((s) => s.d === ui.mapDay);
    // 일차별 번호
    const counter = {};
    shown.forEach((s) => { counter[s.d] = (counter[s.d] || 0) + 1; s.n = counter[s.d]; });
    const dateOf = (d) => (d && t.start_date ? addDays(t.start_date, d - 1) : '');
    const located = shown.filter((s) => window.FT_MAP.hasCoord(s)).length;
    ui.mapData = { t, shown };

    const byDay = {};
    shown.forEach((s) => { (byDay[s.d] = byDay[s.d] || []).push(s); });

    return `
      <div class="map-days">
        <button class="day-chip ${ui.mapDay === 'all' ? 'on' : ''}" data-action="map-day" data-day="all">전체 동선</button>
        ${days.map((d) => `<button class="day-chip ${ui.mapDay === d ? 'on' : ''}" style="--c:${window.FT_MAP.dayColor(d)}" data-action="map-day" data-day="${d}">
          <i></i>${d ? `${d}일차 <small>${esc(fmtMD(dateOf(d)).replace(/ \(.\)/, ''))}</small>` : '날짜 미정'}${todayDay(t) === d ? ' <b>오늘</b>' : ''}</button>`).join('')}
      </div>
      <div class="map-shell">
        <div id="trip-map" class="map"></div>
        ${located ? '' : '<div class="map-hint">아직 지도에 표시할 장소가 없어요.<br>일정에 장소를 적거나 구글맵 링크를 붙여주세요.</div>'}
      </div>
      <div class="stop-days">
        ${Object.keys(byDay).sort((a, b) => (+a || 999) - (+b || 999)).map((dk) => {
          const d = +dk;
          return `
          <div class="stop-day">
            <h3 style="--c:${window.FT_MAP.dayColor(d)}"><i></i>${d ? `${d}일차 · ${esc(fmtMD(dateOf(d)))}` : '날짜 미정'}</h3>
            <ol class="stops">${stayRow(d ? dayStart(t, dateOf(d)) : null, '숙소에서 출발', d)}${byDay[dk].map((s) => {
              const ok = window.FT_MAP.hasCoord(s);
              return `
              <li class="stop ${ok ? '' : 'nogeo'}" style="--c:${window.FT_MAP.dayColor(d)}">
                <span class="stop-n">${s.n}</span>
                <div class="stop-main" ${ok ? `data-action="focus" data-id="${esc(s.id)}"` : `data-action="edit" data-sheet="schedule" data-id="${esc(s.id)}"`} tabindex="0">
                  <div class="stop-time">${esc(s.start_time || '시간 미정')}${s.status === '예비' ? ' <span class="st st-예비">예비</span>' : ''}</div>
                  <strong>${esc(s.title)}</strong>
                  <small>${ok ? `📍 ${esc(s.location_name || '위치 지정됨')}` : '위치가 없어요 · 눌러서 장소 입력'}</small>
                </div>
                ${ok ? `<a class="go-btn" href="${esc(window.FT_MAP.directionsUrl(s.lat, s.lng))}" target="_blank" rel="noopener" data-stop>길찾기</a>` : ''}
              </li>`;
            }).join('')}${stayRow(d ? dayEnd(t, dateOf(d)) : null, '숙소로 돌아오기', d)}</ol>
          </div>`;
        }).join('') || emptyBox('🗺️', '일정을 추가하면 이동 동선이 지도에 그려져요.')}
      </div>`;
  }

  // 지도 아래 목록: 하루의 시작/끝 숙소 줄
  function stayRow(a, label, d) {
    if (!a) return '';
    return `
      <li class="stop stay-row" style="--c:${window.FT_MAP.dayColor(d)}">
        <span class="stop-n">🏨</span>
        <div class="stop-main" data-action="focus" data-id="${esc(a.id)}" tabindex="0">
          <div class="stop-time">${esc(label)}</div>
          <strong>${esc(a.name)}</strong>
        </div>
        <a class="go-btn" href="${esc(window.FT_MAP.directionsUrl(a.lat, a.lng))}" target="_blank" rel="noopener" data-stop>길찾기</a>
      </li>`;
  }

  function mountTripMap() {
    const el = $('#trip-map'); if (!el || !ui.mapData) return;
    const { t, shown } = ui.mapData;
    const dateOf = (d) => (d && t.start_date ? addDays(t.start_date, d - 1) : '');
    const groups = {};
    shown.forEach((s) => {
      (groups[s.d] = groups[s.d] || { day: s.d, points: [] }).points.push({
        id: s.id, lat: s.lat, lng: s.lng, n: s.n,
        popup: `<div class="pop"><div class="pop-day" style="color:${window.FT_MAP.dayColor(s.d)}">${s.d ? `${s.d}일차 · ${esc(fmtMD(dateOf(s.d)))}` : '날짜 미정'} ${esc(s.start_time || '')}</div>
          <strong>${esc(s.title)}</strong>${s.location_name ? `<div class="pop-loc">${esc(s.location_name)}</div>` : ''}
          <a class="pop-go" href="${esc(window.FT_MAP.directionsUrl(s.lat, s.lng))}" target="_blank" rel="noopener">🧭 길찾기</a></div>`,
      });
    });
    const stays = ofTrip('accommodations', t.id).map((a) => ({
      id: a.id, lat: a.lat, lng: a.lng,
      popup: `<div class="pop"><div class="pop-day">🏨 숙소</div><strong>${esc(a.name)}</strong>${a.check_in ? `<div class="pop-loc">${esc(fmtDT(a.check_in))} 체크인</div>` : ''}
        ${window.FT_MAP.hasCoord(a) ? `<a class="pop-go" href="${esc(window.FT_MAP.directionsUrl(a.lat, a.lng))}" target="_blank" rel="noopener">🧭 길찾기</a>` : ''}</div>`,
    }));
    // 하루는 전날 밤 숙소에서 시작해 그날 밤 숙소에서 끝난다 → 동선 앞뒤에 숙소를 잇는다
    Object.values(groups).forEach((g) => {
      if (!g.day) return;
      const date = dateOf(g.day);
      const s = dayStart(t, date), e = dayEnd(t, date);
      if (s) g.start = { lat: s.lat, lng: s.lng };
      if (e) g.end = { lat: e.lat, lng: e.lng };
    });
    window.FT_MAP.mountTrip(el, Object.values(groups).sort((a, b) => (a.day || 999) - (b.day || 999)), stays, API.isLive() ? API.routes : null);
  }

  function tripCoord(t) {
    const pts = [...ofTrip('schedule', t.id), ...ofTrip('accommodations', t.id)].filter((r) => window.FT_MAP.hasCoord(r));
    const stay = ofTrip('accommodations', t.id).find((r) => window.FT_MAP.hasCoord(r));
    if (stay) return { lat: stay.lat, lng: stay.lng };
    if (!pts.length) return null;
    return { lat: pts.reduce((s, p) => s + +p.lat, 0) / pts.length, lng: pts.reduce((s, p) => s + +p.lng, 0) / pts.length };
  }

  function mountWorldMap() {
    const el = $('#world-map'); if (!el) return;
    const items = DB.trips.map((t) => { const c = tripCoord(t); return c && {
      ...c, emoji: esc(t.cover_emoji || '✈️'),
      popup: `<div class="pop"><div class="pop-day">${esc(tripRange(t))}</div><strong>${esc(t.title)}</strong><a class="pop-go" href="#/trip/${encodeURIComponent(t.id)}">앨범 열기 →</a></div>`,
    }; }).filter(Boolean);
    window.FT_MAP.mountWorld(el, items);
  }

  function tabStay(t) {
    const items = ofTrip('accommodations', t.id).sort((a, b) => String(a.check_in).localeCompare(String(b.check_in)));
    const preset = { category: '숙박', day: 1, date: t.start_date || '', check_out_date: t.end_date || '', start_time: '15:00', end_time: '11:00' };
    return `
      <div class="section-head"><h2>숙소</h2>${addBtn('schedule', t, '숙소 추가', preset)}</div>
      <p class="link-note">🔗 일정에서 분류를 <b>숙박</b>으로 고르면 여기에 자동으로 들어와요. 예약번호·주소는 숙소 카드를 눌러 적어주세요.</p>
      ${items.length ? `<div class="cards">${items.map((a) => {
        const linked = a.schedule_id && byId('schedule', a.schedule_id);
        const n = nightsBetween(a.check_in, a.check_out);
        const d = a.check_in && t.start_date ? nightsBetween(t.start_date, a.check_in) + 1 : Number(a.day) || 0;
        const where = a.address || a.name;
        return `
        <article class="card stay" data-action="edit" data-sheet="accommodations" data-id="${esc(a.id)}" tabindex="0">
          <div class="stay-top"><span class="stay-icon">🏨</span><div><h3>${esc(a.name)}</h3>
            <small>${d > 0 ? `${d}일차부터` : ''}${n > 0 ? ` · ${n}박` : ''}${linked ? ' · <span class="linked">🔗 일정 연동</span>' : ''}</small></div></div>
          <div class="stay-times">
            <div><span>체크인</span><b>${esc(fmtDT(a.check_in) || '-')}</b></div>
            <div class="arrow">→</div>
            <div><span>체크아웃</span><b>${esc(fmtDT(a.check_out) || '-')}</b></div>
          </div>
          ${where ? `<a class="loc" href="${esc(mapLink(a.map_url, where))}" target="_blank" rel="noopener" data-stop>📍 ${esc(where)}</a>` : ''}
          <dl class="kv">
            <div><dt>예약번호</dt><dd>${a.confirmation_code ? `<button class="code" data-action="copy" data-text="${esc(a.confirmation_code)}" data-stop>${esc(a.confirmation_code)} 📋</button>` : '<span class="muted">눌러서 입력</span>'}</dd></div>
            <div><dt>숙박비</dt><dd>${a.price !== '' && a.price !== undefined ? esc(fmtMoney(a.price, a.currency))
              : linked ? `<button class="need-btn" data-action="edit" data-sheet="schedule" data-id="${esc(linked.id)}">아직 없어요 · 입력하기</button>` : '<span class="muted">눌러서 입력</span>'}</dd></div>
          </dl>
          ${a.notes ? `<p class="note">${esc(a.notes)}</p>` : ''}
        </article>`;
      }).join('')}</div>` : emptyBox('🛏️', '머물 곳을 추가해 보세요. 일정에서 "숙박"으로 적어도 여기 나타나요.')}`;
  }

  // 통화별 합계 → "8,200엔 · 45,000원"
  const sumByCur = (rows) => {
    const o = {}; rows.forEach((b) => { const c = b.currency || 'KRW'; o[c] = (o[c] || 0) + (Number(b.amount) || 0); });
    return o;
  };
  const moneyList = (o) => Object.entries(o).map(([c, n]) => esc(fmtMoney(n, c))).join(' · ');

  /* ───────── 환율 (원화 환산) ───────── */
  const FX = window.FT_FX;
  const CUR_NAME = { KRW: '원화', JPY: '엔화', USD: '달러', EUR: '유로', CNY: '위안화', TWD: '대만달러', THB: '바트', VND: '동' };
  const curName = (c) => CUR_NAME[c] || c;
  const onlyKRW = (o) => Object.keys(o).every((c) => c === 'KRW');
  // 통화별 합계 → 원화 합계 (시세가 없는 통화가 있으면 null)
  const krwOf = (o) => {
    let s = 0;
    for (const [c, n] of Object.entries(o)) { const v = FX.toKRW(n, c); if (v === null) return null; s += v; }
    return s;
  };
  const wonText = (n) => `≈ ${Math.round(n).toLocaleString('ko-KR')}원`;
  const RATE_UNIT = { JPY: 100, VND: 1000 };
  function rateLabel(cur) {
    const per = RATE_UNIT[cur] || 1;
    const v = FX.toKRW(per, cur);
    if (v === null) return '';
    const won = v >= 100 ? Math.round(v).toLocaleString('ko-KR') : v.toFixed(v >= 10 ? 1 : 2);
    return `${esc(fmtMoney(per, cur))} = ${won}원`;
  }
  const fxWhen = () => {
    const i = FX.info(); if (!i || !i.updated) return '';
    const d = new Date(i.updated);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 기준`;
  };
  // 시세가 없거나 오래됐으면 받아와서 다시 그린다
  function ensureFx() { if (FX.shouldLoad()) FX.load().then(() => render()).catch(() => {}); }

  function tabBudget(t) {
    const items = ofTrip('budget', t.id);
    const totals = sumByCur(items); const byCat = {};
    items.forEach((b) => {
      const c = b.currency || 'KRW';
      (byCat[c] = byCat[c] || {})[b.category || '기타'] = (byCat[c][b.category || '기타'] || 0) + (Number(b.amount) || 0);
    });
    const curs = Object.keys(totals);
    const linkedCount = items.filter((b) => b.schedule_id && byId('schedule', b.schedule_id)).length;
    // 날짜별로 묶기 (날짜 없는 건 맨 뒤)
    const groups = {};
    items.forEach((b) => { (groups[b.date || ''] = groups[b.date || ''] || []).push(b); });
    const dates = Object.keys(groups).sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
    const timeOf = (b) => { const s = b.schedule_id && byId('schedule', b.schedule_id); return (s && s.start_time) || '99'; };
    const foreign = curs.filter((c) => c !== 'KRW');
    if (foreign.length) ensureFx();
    const totalKRW = foreign.length ? krwOf(totals) : null;
    const fxCur = foreign[0] || tripCurrency(t);
    return `
      <div class="section-head"><h2>경비</h2><div class="head-btns"><button class="btn ghost" data-action="fx" data-cur="${esc(fxCur)}">💱 환율 계산기</button>${addBtn('budget', t, '지출 추가', { date: tripPhase(t) === 'ongoing' ? ymd(new Date()) : (t.start_date || ymd(new Date())) })}</div></div>
      <p class="link-note">🔗 일정에 <b>비용</b>을 적으면 날짜·분류별로 여기에 자동으로 쌓여요. 일정에 없는 지출(유심, 환전 수수료, 간식 등)만 <b>＋ 지출 추가</b>로 적으면 돼요.</p>
      ${ofTrip('accommodations', t.id).filter((a) => (a.price === '' || a.price === undefined) && a.schedule_id && byId('schedule', a.schedule_id)).map((a) => `
        <button class="need-note" data-action="edit" data-sheet="schedule" data-id="${esc(a.schedule_id)}">🏨 <b>${esc(a.name)}</b> 숙박비가 아직 없어요 <span>입력하기 →</span></button>`).join('')}
      ${items.some((b) => !b.schedule_id) ? '<p class="muted small unlinked-hint">💡 🔗 표시가 없는 경비는 일정과 따로 적은 거예요. 눌러서 "일정에 합치기"로 연결할 수 있어요.</p>' : ''}
      ${items.length ? `
      <div class="budget-summary">
        <div class="card total-card">
          ${foreign.length && totalKRW !== null ? `
            <span class="label">총 경비 <small>(원화로 환산)</small></span>
            <div class="total">${wonText(totalKRW).replace('≈ ', '')}</div>` : !foreign.length ? `
            <span class="label">총 경비</span>
            <div class="total">${esc(fmtMoney(totals.KRW, 'KRW'))}</div>` : `
            <span class="label">총 경비</span>
            <small class="fx-rate">💱 환율 불러오는 중…</small>`}
          ${curs.length > 1 || foreign.length ? `
          <ul class="cur-split">${curs.sort((a, b) => (a === 'KRW' ? 1 : b === 'KRW' ? -1 : 0)).map((c) => `
            <li><span class="cur-chip cur-${esc(c)}">${esc(curName(c))}</span>
              <b>${esc(fmtMoney(totals[c], c))}${c !== 'KRW' && FX.toKRW(totals[c], c) !== null ? `<small>${wonText(FX.toKRW(totals[c], c))}</small>` : ''}</b></li>`).join('')}</ul>` : ''}
          ${foreign.length && totalKRW !== null ? `<small class="fx-rate">💱 ${foreign.map(rateLabel).filter(Boolean).join(' · ')} · ${esc(fxWhen())}</small>` : ''}
          <span class="pill ok">${items.length}건${linkedCount ? ` · 일정에서 ${linkedCount}건` : ''}</span>
        </div>
        <div class="card">
          ${(() => {
            // 분류별: 원화로 환산해서 통화 상관없이 한 줄로 합친다 (환율이 아직 없으면 통화별로)
            const catKRW = {}; let ok = true;
            items.forEach((b) => {
              const w = FX.toKRW(Number(b.amount) || 0, b.currency || 'KRW');
              if (w === null) ok = false; else catKRW[b.category || '기타'] = (catKRW[b.category || '기타'] || 0) + w;
            });
            if (ok) {
              const sum = Object.values(catKRW).reduce((s, v) => s + v, 0) || 1;
              return `<span class="label">분류별${foreign.length ? ' <small>(원화로 환산)</small>' : ''}</span>
                ${Object.entries(catKRW).sort((a, b) => b[1] - a[1]).map(([k, v]) => `
                <div class="cat-bar"><span class="cb-name">${esc(k)}</span><div class="bar"><i class="bcat-${esc(k)}" style="width:${Math.max(4, (v / sum) * 100)}%"></i></div><b>${Math.round(v).toLocaleString('ko-KR')}원 <small>${Math.round((v / sum) * 100)}%</small></b></div>`).join('')}`;
            }
            return `<span class="label">분류별</span>${curs.map((c) => Object.entries(byCat[c]).sort((a, b) => b[1] - a[1]).map(([k, v]) => `
              <div class="cat-bar"><span class="cb-name">${esc(k)}</span><div class="bar"><i class="bcat-${esc(k)}" style="width:${Math.max(4, (v / totals[c]) * 100)}%"></i></div><b>${esc(fmtMoney(v, c))}</b></div>`).join('')).join('')}`;
          })()}
        </div>
      </div>
      ${dates.map((date) => {
        const d = date && t.start_date ? nightsBetween(t.start_date, date) + 1 : 0;
        const inTrip = d > 0 && (tripNights(t) === null || d <= tripNights(t) + 1);
        const list = groups[date].sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
        return `
        <div class="bud-day">
          <div class="bud-day-head">
            <h3>${inTrip ? `<span class="day-no" style="color:${window.FT_MAP.dayColor(d)}">Day ${d}</span> ` : ''}${date ? esc(fmtMD(date)) : '날짜 미정'}${date && !inTrip ? ' <small class="muted">(여행 전·후)</small>' : ''}</h3>
            <b>${moneyList(sumByCur(list))}${(() => { const o = sumByCur(list); const k = onlyKRW(o) ? null : krwOf(o); return k !== null ? `<small>${wonText(k)}</small>` : ''; })()}</b>
          </div>
          <ul class="bud-list">${list.map((b) => {
            const s = b.schedule_id && byId('schedule', b.schedule_id);
            return `
            <li ${s ? `data-action="edit" data-sheet="schedule" data-id="${esc(s.id)}"` : `data-action="edit" data-sheet="budget" data-id="${esc(b.id)}"`} tabindex="0">
              <span class="tag bcat-${esc(b.category || '기타')}">${esc(b.category || '기타')}</span>
              <div class="bud-main">
                <strong>${esc(b.item)}</strong>
                <small>${s ? `<span class="linked">🔗 일정${s.start_time ? ` ${esc(s.start_time)}` : ''}</span>` : ''}${b.notes ? `${s ? ' · ' : ''}${esc(b.notes)}` : ''}</small>
              </div>
              <b class="bud-amt"><span class="cur-chip cur-${esc(b.currency || 'KRW')}">${esc(curName(b.currency || 'KRW'))}</span>${esc(fmtMoney(b.amount, b.currency))}${(b.currency || 'KRW') !== 'KRW' && FX.toKRW(b.amount, b.currency) !== null ? `<small>${wonText(FX.toKRW(b.amount, b.currency))}</small>` : ''}</b>
            </li>`;
          }).join('')}</ul>
        </div>`;
      }).join('')}` : emptyBox('🪙', '일정에 비용을 적거나, 여기서 지출을 직접 추가해 보세요.')}`;
  }

  /* 💱 환율 계산기: 외화 ↔ 원화 양방향 */
  const FX_QUICK = { JPY: [500, 1000, 3000, 5000, 10000], USD: [1, 10, 50, 100], EUR: [1, 10, 50, 100], VND: [10000, 50000, 100000, 500000], TWD: [100, 500, 1000], THB: [100, 500, 1000], CNY: [10, 50, 100, 500] };
  function openFx(cur) {
    const curs = CURRENCIES.filter((c) => c !== 'KRW');
    if (!curs.includes(cur)) cur = 'JPY';
    openModal(`
      <div class="form fx">
        <header class="modal-head"><h3>💱 환율 계산기</h3><button type="button" class="icon-btn" data-close aria-label="닫기">✕</button></header>
        <div class="fx-box">
          <label class="fx-row">
            <select data-fx-cur aria-label="통화">${curs.map((c) => `<option value="${c}" ${c === cur ? 'selected' : ''}>${c} · ${esc(CUR[c] || c)}</option>`).join('')}</select>
            <input data-fx-a type="text" size="4" inputmode="decimal" placeholder="0" autocomplete="off" aria-label="외화 금액">
          </label>
          <div class="fx-swap" aria-hidden="true">⇅</div>
          <label class="fx-row">
            <span class="fx-krw">KRW · 원</span>
            <input data-fx-k type="text" size="4" inputmode="decimal" placeholder="0" autocomplete="off" aria-label="원화 금액">
          </label>
        </div>
        <div class="fx-quick" data-fx-quick></div>
        <p class="fx-meta" data-fx-meta>환율 불러오는 중…</p>
        <footer class="modal-foot"><button type="button" class="btn ghost small" data-fx-refresh>🔄 시세 새로 받기</button><button type="button" class="btn primary" data-close>닫기</button></footer>
      </div>`, (root) => {
      const sel = $('[data-fx-cur]', root), a = $('[data-fx-a]', root), k = $('[data-fx-k]', root);
      const quick = $('[data-fx-quick]', root), meta = $('[data-fx-meta]', root);
      const num = (s) => { const v = parseFloat(String(s).replace(/[^\d.]/g, '')); return isNaN(v) ? null : v; };
      const fmtF = (v) => Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
      let last = 'a';
      const calc = () => {
        const c = sel.value;
        if (last === 'a') { const v = num(a.value); const w = v === null ? null : FX.toKRW(v, c); k.value = w === null ? '' : Math.round(w).toLocaleString('ko-KR'); }
        else { const v = num(k.value); const f = v === null ? null : FX.fromKRW(v, c); a.value = f === null ? '' : fmtF(f); }
      };
      const paintMeta = () => {
        const i = FX.info();
        if (!i || !FX.has(sel.value)) { meta.textContent = i ? '이 통화의 시세가 없어요' : '환율 불러오는 중…'; return; }
        meta.innerHTML = `${rateLabel(sel.value)} · ${esc(fxWhen())}<br><span>하루 한 번 갱신되는 시세라 은행·카드 환율과 조금 다를 수 있어요 · ${i.source === 'er'
          ? '<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a>' : '유럽중앙은행 기준 (Frankfurter)'}</span>`;
      };
      const paintQuick = () => {
        const c = sel.value;
        quick.innerHTML = (FX_QUICK[c] || [1, 10, 100, 1000]).map((v) => `<button type="button" class="filter" data-v="${v}">${esc(fmtMoney(v, c))}</button>`).join('');
      };
      a.addEventListener('input', () => { last = 'a'; calc(); });
      k.addEventListener('input', () => { last = 'k'; calc(); });
      sel.addEventListener('change', () => { paintQuick(); paintMeta(); calc(); });
      quick.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; a.value = fmtF(b.dataset.v); last = 'a'; calc(); });
      $('[data-fx-refresh]', root).addEventListener('click', async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = '받는 중…';
        try { await FX.load(true); toast('최신 시세를 받았어요 💱'); } catch (err) { toast('시세를 받지 못했어요: ' + err.message, 'error'); }
        b.disabled = false; b.textContent = '🔄 시세 새로 받기'; paintMeta(); calc();
      });
      paintQuick(); paintMeta();
      FX.load().then(() => { paintMeta(); calc(); }).catch(() => { meta.textContent = '환율을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'; });
      setTimeout(() => a.focus(), 60);
    });
  }

  function tabChecklist(t) {
    const all = ofTrip('checklist', t.id);
    const assignees = ['전체', ...new Set(all.map((c) => c.assignee || '공용'))];
    if (!assignees.includes(ui.assignee)) ui.assignee = '전체';
    const items = ui.assignee === '전체' ? all : all.filter((c) => (c.assignee || '공용') === ui.assignee);
    const packed = items.filter((c) => c.is_packed).length;
    const pct = items.length ? Math.round((packed / items.length) * 100) : 0;
    const groups = {};
    items.forEach((c) => { (groups[c.category || '공통'] = groups[c.category || '공통'] || []).push(c); });
    const order = [...CAT.checklist, ...Object.keys(groups).filter((k) => !CAT.checklist.includes(k))].filter((k) => groups[k]);
    const R = 34, C = 2 * Math.PI * R;
    return `
      <div class="section-head"><h2>준비물</h2>${addBtn('checklist', t, '준비물 추가', { assignee: ui.assignee === '전체' ? '' : ui.assignee })}</div>
      <div class="pack-top">
        <div class="ring"><svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="${R}" class="ring-bg"/><circle cx="40" cy="40" r="${R}" class="ring-fg" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct / 100)}"/></svg><b>${pct}%</b></div>
        <div><h3>${pct === 100 && items.length ? '짐 싸기 끝! 🧳' : '하나씩 챙겨볼까요?'}</h3><p class="muted">${packed} / ${items.length}개 챙김</p></div>
        <div class="filters">${assignees.map((a) => `<button class="filter ${a === ui.assignee ? 'on' : ''}" data-action="filter" data-val="${esc(a)}">${a === '전체' ? '👨‍👩‍👦 전체' : esc((member(a) || {}).emoji || (a === '공용' ? '🧺' : '🙂')) + ' ' + esc(a)}</button>`).join('')}</div>
      </div>
      ${order.length ? `<div class="check-groups">${order.map((g) => `
        <div class="card check-group">
          <h4>${esc(g)} <small>${groups[g].filter((c) => c.is_packed).length}/${groups[g].length}</small></h4>
          <ul>${groups[g].map((c) => `
            <li class="${c.is_packed ? 'done' : ''}">
              <button class="checkbox ${c.is_packed ? 'on' : ''}" data-action="toggle" data-sheet="checklist" data-id="${esc(c.id)}" data-field="is_packed" aria-label="${esc(c.item)} 챙김 전환"></button>
              <span class="ci-name" data-action="edit" data-sheet="checklist" data-id="${esc(c.id)}">${esc(c.item)}${Number(c.quantity) > 1 ? ` <em>×${esc(c.quantity)}</em>` : ''}${c.notes ? `<small>${esc(c.notes)}</small>` : ''}</span>
              ${ui.assignee === '전체' && c.assignee ? `<span class="ci-who">${esc((member(c.assignee) || {}).emoji || '')} ${esc(c.assignee)}</span>` : ''}
            </li>`).join('')}</ul>
        </div>`).join('')}</div>` : emptyBox('🎒', '챙길 것들을 적어보세요.')}`;
  }

  const photoSrc = (fid, w = 800) => `https://lh3.googleusercontent.com/d/${encodeURIComponent(fid)}=w${w}`;

  function photoSection(t) {
    const photos = ofTrip('photos', t.id);
    const nights = tripNights(t);
    const days = new Set(photos.map((p) => Number(p.day) || 0));
    if (nights !== null) for (let d = 1; d <= nights + 1; d++) days.add(d);
    const keys = [...days].sort((a, b) => (a || 999) - (b || 999));
    if (!keys.length) keys.push(0);
    const dateOf = (d) => (d && t.start_date ? addDays(t.start_date, d - 1) : '');
    return `
      <div class="section-head"><h2>사진첩</h2><span class="muted small">구글 드라이브 '가족여행' 폴더에 일차별로 저장돼요</span></div>
      <div class="photo-days">${keys.map((d) => {
        const list = photos.filter((p) => (Number(p.day) || 0) === d).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
        return `
        <div class="photo-day">
          <div class="photo-day-head">
            <h3>${d ? `<span class="day-no" style="color:${window.FT_MAP.dayColor(d)}">Day ${d}</span> ${esc(fmtMD(dateOf(d)))}` : '<span class="day-no">언젠가</span> 날짜 미정'}</h3>
            <span class="muted small">${list.length ? `${list.length}장` : ''}</span>
            <label class="btn primary small upload-btn">📷 사진 올리기
              <input type="file" accept="image/*" multiple hidden data-upload data-trip="${esc(t.id)}" data-day="${d || ''}" data-date="${esc(dateOf(d))}">
            </label>
          </div>
          ${list.length ? `<div class="photo-grid">${list.map((p) => `
            <button class="photo-thumb" data-action="photo" data-id="${esc(p.id)}" aria-label="${esc(p.caption || '사진 크게 보기')}">
              <img src="${esc(photoSrc(p.file_id, 600))}" data-fid="${esc(p.file_id)}" alt="${esc(p.caption || '')}" loading="lazy" referrerpolicy="no-referrer">
            </button>`).join('')}</div>` : '<p class="day-empty">아직 사진이 없어요.</p>'}
        </div>`;
      }).join('')}</div>`;
  }

  function openPhoto(p) {
    const t = byId('trips', p.trip_id);
    openModal(`
      <div class="lightbox">
        <header class="modal-head"><h3>${p.day ? `${esc(p.day)}일차` : '사진'} ${esc(fmtMD(p.date))}</h3><button type="button" class="icon-btn" data-close aria-label="닫기">✕</button></header>
        <img src="${esc(photoSrc(p.file_id, 1600))}" data-fid="${esc(p.file_id)}" alt="${esc(p.caption || '')}" referrerpolicy="no-referrer">
        <div class="lightbox-meta">
          ${p.caption ? `<p>${esc(p.caption)}</p>` : ''}
          <small class="muted">${p.uploaded_by ? `${esc(p.uploaded_by)} · ` : ''}${esc(t ? t.title : '')}</small>
        </div>
        <footer class="modal-foot">
          <button type="button" class="btn ghost danger" data-del-photo>삭제</button>
          <div>${safeUrl(p.url) ? `<a class="btn ghost" href="${esc(p.url)}" target="_blank" rel="noopener">드라이브에서 열기</a>` : ''} <button type="button" class="btn primary" data-close>닫기</button></div>
        </footer>
      </div>`, (root) => {
      $('[data-del-photo]', root).addEventListener('click', () => {
        if (!confirm('이 사진을 삭제할까요? 드라이브에서도 휴지통으로 이동해요.')) return;
        closeModal(); deleteRow('photos', p.id);
      });
    });
  }

  // 업로드 전 사진 줄이기 (긴 변 1600px, JPEG) → 빠르고 드라이브 용량도 절약
  function shrinkImage(file, max = 1600, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', quality).split(',')[1]);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`${file.name}: 이 형식은 열 수 없어요 (JPG/PNG로 올려주세요)`)); };
      img.src = url;
    });
  }

  async function uploadFiles(input) {
    const files = Array.from(input.files || []);
    const { trip, day, date } = input.dataset;
    input.value = '';
    if (!files.length) return;
    if (!API.isLive()) { toast('사진 올리기는 구글시트에 연결된 뒤에 쓸 수 있어요', 'error'); return; }
    const who = localStorage.getItem('ft_me') || '';
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      toast(`사진 올리는 중… ${i + 1} / ${files.length}`);
      try {
        const data = await shrinkImage(files[i]);
        const row = await API.uploadPhoto({ trip_id: trip, day: day ? Number(day) : '', date, filename: files[i].name.replace(/\.\w+$/, '') + '.jpg', mime: 'image/jpeg', data, caption: '', uploaded_by: who });
        DB.photos.push({ ...row, day: row.day === '' ? '' : Number(row.day) });
        ok++; render();
      } catch (e) { toast(e.message, 'error'); await new Promise((r) => setTimeout(r, 1500)); }
    }
    if (ok) toast(`사진 ${ok}장을 올렸어요 📸`);
  }

  // 드라이브 링크 공유가 막힌 사진은 Apps Script 를 거쳐 가져온다
  const photoCache = {};
  document.addEventListener('error', async (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.fid || img.dataset.fallback) return;
    img.dataset.fallback = '1';
    const fid = img.dataset.fid;
    try {
      photoCache[fid] = photoCache[fid] || API.photoData(fid);
      img.src = await photoCache[fid];
    } catch (err) { img.alt = '사진을 불러오지 못했어요'; }
  }, true);

  function tabMemories(t) {
    const items = ofTrip('memories', t.id).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return `
      ${photoSection(t)}
      <div class="section-head memo-head"><h2>추억 노트</h2>${addBtn('memories', t, '추억 남기기', { date: tripPhase(t) === 'upcoming' ? t.start_date : ymd(new Date()) })}</div>
      ${items.length ? `<div class="memories">${items.map((m, i) => {
        const img = imgUrl(m.photo_url);
        return `
        <article class="memory tilt-${i % 4}" data-action="edit" data-sheet="memories" data-id="${esc(m.id)}" tabindex="0">
          ${img ? `<img src="${esc(img)}" alt="${esc(m.title)}" loading="lazy" referrerpolicy="no-referrer">` : ''}
          <div class="memory-body">
            <div class="memory-meta"><span>${esc(fmtMD(m.date))}</span><span class="mood">${esc(m.mood || '')}</span></div>
            <h3>${esc(m.title)}</h3>
            ${m.content ? `<p>${esc(m.content).replace(/\n/g, '<br>')}</p>` : ''}
            ${m.author ? `<div class="memory-author">— ${esc(m.author)}</div>` : ''}
          </div>
        </article>`;
      }).join('')}</div>` : emptyBox('📸', tripPhase(t) === 'upcoming' ? '여행이 시작되면 오늘의 이야기를 남겨주세요.' : '그날의 사진과 이야기를 남겨보세요.')}`;
  }

  function viewHelp() {
    const card = (icon, title, body, ex) => `
      <article class="help-card">
        <h3><span>${icon}</span>${title}</h3>
        <p>${body}</p>
        ${ex ? `<div class="help-ex"><b>예시</b>${ex}</div>` : ''}
      </article>`;
    return `
      <section class="help">
        <p class="eyebrow">How to use</p>
        <h1>이렇게 쓰면 돼요</h1>
        <p class="muted help-lead">어렵지 않아요! 버튼을 누르면 칸마다 회색 예시가 적혀 있으니 그대로 따라 쓰면 됩니다.<br>입력한 내용은 바로 구글시트에 저장되고, 가족 모두에게 똑같이 보여요.</p>
        <div class="help-grid">
          ${card('✈️', '새 여행 만들기', '첫 화면의 <b>＋ 새 여행</b>을 누르고 여행 이름과 날짜만 넣으세요. 나머지는 천천히 채워도 돼요.',
            '여행 이름: <i>후쿠오카 가족여행</i><br>나라: <i>일본</i> · 날짜: <i>1월 12일 ~ 1월 15일</i><br>함께 가는 사람: <i>은혜, 병준, 단우</i>')}
          ${card('🗓️', '일정 넣기 (모든 것의 시작)', '여행을 열고 <b>일정</b> 탭 → <b>＋ 일정 추가</b> (또는 날짜 옆 ＋). "무엇을"과 "어디서"만 써도 돼요. <b>비용</b>을 적으면 경비에, 분류를 <b>숙박</b>으로 고르면 숙소에 자동으로 들어가요. 고민 중인 플랜B는 상태를 <b>예비</b>로 (예비는 숙소·경비엔 안 들어가요).',
            '무엇을: <i>저녁 모츠나베</i> · 며칠째: <i>1</i> · 시간: <i>18:00</i><br>어디서: <i>모츠나베 오오이시</i> → 검색 결과에서 골라주기<br>비용: <i>6000</i> · 통화: <i>JPY</i> → 경비 1일차에 "식비"로 쏙')}
          ${card('🗺️', '지도로 동선 보기', '<b>지도</b> 탭에서 날짜를 누르면 그날 갈 곳이 번호 순서대로 이어져 보여요. 장소 옆 <b>길찾기</b>를 누르면 구글맵 내비가 열려요. <b>📍 내 위치</b>로 지금 어디 있는지도 볼 수 있어요.',
            '위치가 안 잡힐 땐 구글맵 앱에서 장소를 찾아 <b>공유 → 링크 복사</b> 후 "구글맵 링크" 칸에 붙여넣기')}
          ${card('🏨', '숙소', '일정에서 분류를 <b>숙박</b>으로 고르면 체크인·체크아웃 칸이 나와요. 저장하면 숙소 탭에 자동으로 생기고, 일정표 하루 끝에 "오늘 밤 숙소"가 보여요. 예약 번호·주소는 숙소 탭에서 카드를 눌러 적어주세요 (누르면 바로 복사돼요).',
            '분류: <i>숙박</i> · 숙소 이름: <i>호텔 닛코 후쿠오카</i><br>체크인: <i>1월 12일 15:00</i> → 체크아웃: <i>1월 15일 11:00</i><br>숙박비: <i>45000</i> → 경비에도 "숙박"으로 들어가요')}
          ${card('💰', '경비', '일정에 적은 비용이 날짜별·분류별로 자동으로 모여요. 일정에 없는 지출(유심, 환전 수수료, 간식 등)만 <b>＋ 지출 추가</b>로 적으면 돼요. 🔗 표시된 건 누르면 원래 일정이 열려요.',
            '무엇에: <i>유심 2개</i> · 금액: <i>1200</i> · 통화: <i>JPY</i> · 날짜: <i>1월 12일</i>')}
          ${card('💱', '환율 계산기', '여행 상단의 <b>💱 환율</b> 또는 경비 탭의 <b>💱 환율 계산기</b>를 누르세요. 엔화를 적으면 원화가, 원화를 적으면 엔화가 바로 계산돼요. 경비 탭은 총액·분류별·항목마다 원화로 환산해서 보여줘요.',
            '쇼핑하다가: <i>3,980엔</i> 입력 → <i>≈ 36,000원</i><br>시세는 하루 한 번 갱신돼요 (은행·카드 환율과 조금 다를 수 있어요)')}
          ${card('🎒', '준비물', '챙길 것을 한 줄씩 적고, 가방에 넣으면 동그라미를 톡 눌러 체크! 위의 이름 버튼으로 사람별로 볼 수 있어요.',
            '챙길 것: <i>기저귀</i> · 누구 거: <i>단우</i> · 몇 개: <i>10</i>')}
          ${card('📸', '사진 · 추억', '<b>사진·추억</b> 탭에서 일차별 <b>📷 사진 올리기</b>를 누르면 여러 장을 한 번에 올릴 수 있어요. 구글 드라이브 "가족여행" 폴더에 날짜별로 정리돼요.',
            '추억 노트 제목: <i>단우가 처음 기린을 본 날</i><br>이야기: <i>사파리 버스 창문으로 기린이…</i>')}
          ${card('👨‍👩‍👦', '가족', '<b>가족</b> 메뉴에서 이름과 이모지를 등록해 두면, 준비물 담당자·추억 작성자를 고를 때 이름이 바로 떠요.', '')}
        </div>
        <div class="help-faq card">
          <h3>자주 묻는 것</h3>
          <p><b>Q. 잘못 넣었어요!</b> → 그 항목을 누르면 수정 화면이 열려요. 아래 <b>삭제</b> 버튼으로 지울 수도 있어요.</p>
          <p><b>Q. 휴대폰에서 앱처럼 쓰고 싶어요.</b> → 브라우저 메뉴에서 <b>홈 화면에 추가</b>를 누르세요.</p>
          <p><b>Q. 내용이 안 바뀌어 보여요.</b> → 오른쪽 위 <b>🔄 최신으로</b> 버튼을 누르세요. 구글시트의 최신 내용을 불러오고, 숙소·경비 연결도 다시 맞추고, 사이트가 새 버전이면 화면도 바꿔줘요.</p>
        </div>
      </section>`;
  }

  function viewLogin() {
    const retry = !!API.token();
    return `
      <section class="login">
        <form class="login-card" data-login>
          <div class="login-emoji">🧳</div>
          <p class="eyebrow">Welcome home</p>
          <h1>우리 가족 여행 기록</h1>
          <p class="muted">가족 비밀번호를 입력해 주세요.<br>한 번 입력하면 이 기기에서는 다시 묻지 않아요.</p>
          <input id="login-pw" name="pw" type="password" placeholder="가족 비밀번호" autocomplete="current-password" required>
          <input name="me" type="text" placeholder="이름 (선택 · 사진 올린 사람 표시)" value="${esc(localStorage.getItem('ft_me') || '')}" autocomplete="nickname">
          ${retry ? '<p class="login-err">비밀번호가 맞지 않아요. 다시 입력해 주세요.</p>' : ''}
          <button class="btn primary" type="submit">들어가기</button>
        </form>
      </section>`;
  }

  function viewFamily() {
    return `
      <section class="family">
        <div class="section-head"><div><p class="eyebrow">Our Family</p><h2>우리 가족</h2></div><button class="btn primary" data-action="add" data-sheet="members">＋ 가족 추가</button></div>
        ${DB.members.length ? `<div class="members">${DB.members.map((m) => {
          const trips = DB.trips.filter((t) => splitNames(t.travelers).includes(m.name));
          return `
          <article class="member" style="--c:${esc(m.color || '#C9A98C')}" data-action="edit" data-sheet="members" data-id="${esc(m.id)}" tabindex="0">
            <div class="member-avatar">${esc(m.emoji || '🙂')}</div>
            <h3>${esc(m.name)}</h3>
            ${m.role ? `<p class="muted">${esc(m.role)}</p>` : ''}
            <p class="member-count">함께한 여행 <b>${trips.length}</b>번</p>
            ${m.birth_date ? `<small class="muted">🎂 ${esc(fmtDot(m.birth_date))}</small>` : ''}
          </article>`;
        }).join('')}</div>` : emptyBox('👨‍👩‍👧', '가족을 등록하면 준비물 담당자 선택이 편해져요.')}
      </section>`;
  }

  /* ───────── events ───────── */
  document.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-backdrop') || e.target.closest('button[data-close]')) { closeModal(); return; }
    if (e.target.closest('a[data-stop]')) return; // 카드 안의 지도 링크는 그대로 열기
    const el = e.target.closest('[data-action]'); // 가장 안쪽 액션이 우선
    if (!el) return;
    const { action, sheet, id } = el.dataset;
    switch (action) {
      case 'add': openForm(sheet, newRow(sheet, el.dataset.preset ? JSON.parse(el.dataset.preset) : {}), true); break;
      case 'edit': { const r = byId(sheet, id); if (r) openForm(sheet, { ...r }, false); break; }
      case 'toggle': { e.stopPropagation(); const r = byId(sheet, id); if (r) saveRow(sheet, { id, [el.dataset.field]: !r[el.dataset.field] }, false); break; }
      case 'filter': ui.assignee = el.dataset.val; render(); break;
      case 'map-day': {
        const d = el.dataset.day === 'all' ? 'all' : Number(el.dataset.day);
        ui.mapDay = d;
        if (el.dataset.trip) { ui.mapTrip = el.dataset.trip; location.hash = `#/trip/${encodeURIComponent(el.dataset.trip)}/map`; }
        else render();
        break;
      }
      case 'photo': { const p = byId('photos', id); if (p) openPhoto(p); break; }
      case 'focus':
        if (window.FT_MAP.focus(id)) { const m = $('#trip-map'); m && m.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        break;
      case 'copy': e.stopPropagation(); navigator.clipboard && navigator.clipboard.writeText(el.dataset.text).then(() => toast('복사했어요 📋')); break;
      case 'delete-trip': {
        const t = byId('trips', id);
        if (t && confirm(`'${t.title}' 여행과 관련된 일정·숙소·경비·준비물·추억이 모두 삭제돼요. 계속할까요?`)) deleteTrip(id);
        break;
      }
      case 'settings': openSettings(); break;
      case 'sync': syncNow(); break;
      case 'fx': openFx(el.dataset.cur); break;
      case 'reload': reload(); break;
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('#modal-root').classList.contains('open')) closeModal();
    if (e.key === 'Enter' && e.target.matches('[tabindex="0"][data-action]')) e.target.click();
  });
  window.addEventListener('hashchange', render);
  document.addEventListener('change', (e) => { if (e.target.matches('input[data-upload]')) uploadFiles(e.target); });
  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-login]'); if (!form) return;
    e.preventDefault();
    localStorage.setItem('ft_token', form.elements.pw.value.trim());
    const me = form.elements.me.value.trim();
    me ? localStorage.setItem('ft_me', me) : localStorage.removeItem('ft_me');
    reload();
  });

  // 가족 초대 링크(?key=가족암호)로 한 번 열면 이 기기에 암호를 저장하고 주소창에서 지운다
  (function acceptInviteKey() {
    const params = new URLSearchParams(location.search);
    const key = params.get('key');
    if (!key) return;
    localStorage.setItem('ft_token', key);
    params.delete('key');
    const qs = params.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    setTimeout(() => toast('가족 암호를 저장했어요. 이제 바로 쓰시면 돼요 🧡'), 300);
  })();

  document.title = CFG.SITE_TITLE;
  window.FT_MAP.onNotify((m) => toast(m, 'error'));
  reload().then(() => {
    const after = sessionStorage.getItem('ft_after_reload');
    if (after) { sessionStorage.removeItem('ft_after_reload'); toast(after); }
  });
})();
