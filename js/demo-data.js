// 데모 모드용 초기 데이터 (apps-script/Code.gs 의 SEED 와 같은 내용)
window.FT_DEMO = (function () {
  const T = 'trip-2027-fukuoka';
  const checklist = [];
  const add = (assignee, category, items) => items.forEach((item) => checklist.push({
    id: 'chk-' + String(checklist.length + 1).padStart(3, '0'), trip_id: T, item, category, assignee, quantity: 1, is_packed: false, notes: '',
  }));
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
  add('공용', '공통', ['상비약(두통, 열, 감기)', '핫팩', '접이식 우산']);
  add('공용', '전자기기', ['휴대폰 충전기', '110v 변환 플러그', '멀티탭']);

  const HOTEL = '3-chōme-5-2 Minoshima, Hakata Ward, Fukuoka 812-0017';
  const GEO = {
    'sch-02': [35.1795, 128.9382], 'sch-03': [35.1795, 128.9382], 'sch-04': [33.5853, 130.4508],
    'sch-05': [33.5836, 130.4136], 'sch-06': [33.5902, 130.4206], 'sch-07': [33.5855, 130.4085],
    'sch-08': [33.5897, 130.4207], 'sch-09': [33.4437, 131.4044],
  };
  const s = (id, day, date, start_time, end_time, title, category, location_name, notes, status) =>
    ({ id, trip_id: T, day, date, start_time, end_time, title, category, location_name, map_url: '', notes, status, lat: GEO[id] ? GEO[id][0] : '', lng: GEO[id] ? GEO[id][1] : '' });

  return {
    trips: [{ id: T, title: '후쿠오카 가족여행', destination: '후쿠오카', country: '일본', start_date: '2027-01-12', end_date: '2027-01-15', travelers: '은혜, 병준, 단우', cover_emoji: '🍜', cover_image_url: '', summary: '단우와 함께하는 첫 해외여행. 모츠나베, 장어덮밥, 그리고 아프리칸 사파리!', created_at: '2026-12-07 13:00' }],
    members: [
      { id: 'mem-01', name: '은혜', role: '', emoji: '🌷', color: '#E07A5F', birth_date: '', notes: '' },
      { id: 'mem-02', name: '병준', role: '', emoji: '🌿', color: '#6F9E7E', birth_date: '', notes: '' },
      { id: 'mem-03', name: '단우', role: '', emoji: '🐣', color: '#E3A73F', birth_date: '', notes: '' },
    ],
    schedule: [
      s('sch-01', 1, '2027-01-12', '07:00', '', '집에서 출발', '이동', '', '유모차 도어투도어 신청', '확정'),
      s('sch-02', 1, '2027-01-12', '08:30', '09:20', '공항 도착 후 아침', '식사', '김해국제공항', '단우 먹을 빵, 과일 챙기기', '확정'),
      s('sch-03', 1, '2027-01-12', '10:00', '10:55', '비행기 출발 (BX505)', '이동', '김해국제공항 → 후쿠오카공항', '항공편 BX505 · 예약번호 KC5C6I', '확정'),
      s('sch-04', 1, '2027-01-12', '10:55', '', '후쿠오카 도착', '이동', '후쿠오카공항', '', '확정'),
      s('sch-05', 1, '2027-01-12', '12:00', '', '[1안] 숙소 체크인 후 근처 맛집에서 점심', '식사', '숙소 근처', HOTEL, '예비'),
      s('sch-06', 1, '2027-01-12', '12:00', '', '[2안] 하카타역 장어덮밥 먹고 체크인', '식사', '규토우나기 토미치', '하카타역에서 식사 후 숙소 체크인', '예비'),
      s('sch-07', 1, '2027-01-12', '18:00', '', '저녁: 모츠나베', '식사', '오오이시 스미요시점', '', '확정'),
      s('sch-08', 3, '2027-01-14', '08:00', '', '하카타역 렌트카 픽업', '이동', '하카타역', '렌트카 업체에서 차 빌려오기', '확정'),
      s('sch-09', 3, '2027-01-14', '10:00', '', '아프리칸 사파리', '관광', '규슈 아프리칸 사파리', '입장료: 성인 2,600엔', '확정'),
      s('sch-10', '', '', '', '', '쇼핑: 단톤', '쇼핑', '단톤', '일정 미정', '예비'),
    ],
    accommodations: [
      { id: 'acc-01', trip_id: T, day: 1, name: '하카타 숙소', check_in: '2027-01-12 15:00', check_out: '2027-01-15 11:00', address: HOTEL, map_url: '', confirmation_code: '', price: '', currency: 'JPY', paid_by: '', notes: '체크인/아웃 시각과 숙소명은 예약 확인 후 수정', lat: 33.5836, lng: 130.4136 },
    ],
    budget: [
      { id: 'bud-01', trip_id: T, date: '2027-01-14', category: '입장료', item: '아프리칸 사파리 (성인 2)', amount: 5200, currency: 'JPY', paid_by: '', split_with: '전체', is_settled: false, notes: '예상 금액' },
    ],
    checklist,
    memories: [],
  };
})();
