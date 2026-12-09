// 데이터 계층: 모든 데이터는 Google Sheets 백엔드(Apps Script 웹 앱)에서만 읽고 쓴다
window.FT_API = (function () {
  const SHEETS = ['trips', 'members', 'schedule', 'accommodations', 'budget', 'checklist', 'memories', 'photos'];
  const PREFIX = { trips: 'trip', members: 'mem', schedule: 'sch', accommodations: 'acc', budget: 'bud', checklist: 'chk', memories: 'memo', photos: 'pho' };
  const BOOL = ['is_settled', 'is_packed'];
  const NUM = ['day', 'price', 'amount', 'quantity', 'lat', 'lng', 'cost'];

  const url = () => (localStorage.getItem('ft_api_url') || window.FT_CONFIG.API_URL || '').trim();
  const token = () => localStorage.getItem('ft_token') || '';
  const isLive = () => !!url();

  function normalize(data) {
    const out = {};
    SHEETS.forEach((name) => {
      out[name] = (data[name] || []).map((r) => {
        const o = { ...r };
        BOOL.forEach((k) => { if (k in o) o[k] = o[k] === true || String(o[k]).toUpperCase() === 'TRUE'; });
        NUM.forEach((k) => { if (k in o && o[k] !== '' && o[k] !== null) o[k] = Number(o[k]); });
        return o;
      });
    });
    return out;
  }

  async function getJSON(params) {
    const q = new URLSearchParams({ ...params, token: token(), t: Date.now() });
    const res = await fetch(url() + '?' + q.toString(), { redirect: 'follow' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const body = await res.json();
    if (!body.ok) throw new Error(body.error || '알 수 없는 오류');
    return body;
  }

  async function post(payload) {
    // text/plain → CORS preflight 없이 Apps Script 로 전송
    const res = await fetch(url(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, token: token() }),
      redirect: 'follow',
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const body = await res.json();
    if (!body.ok) throw new Error(body.error || '알 수 없는 오류');
    return body;
  }

  const newId = (sheet) => PREFIX[sheet] + '-' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);

  const requireLive = () => { if (!isLive()) throw new Error('not_configured'); };

  return {
    SHEETS, isLive, url, token, newId,
    setConnection(apiUrl, tok) {
      apiUrl ? localStorage.setItem('ft_api_url', apiUrl.trim()) : localStorage.removeItem('ft_api_url');
      tok ? localStorage.setItem('ft_token', tok) : localStorage.removeItem('ft_token');
    },

    // 모든 데이터는 구글시트 백엔드에서만 온다
    async loadAll() {
      requireLive();
      const body = await getJSON({ action: 'all' });
      return normalize(body.data || {});
    },
    async create(sheet, row) { requireLive(); return (await post({ action: 'create', sheet, row })).row; },
    async update(sheet, row) { requireLive(); return (await post({ action: 'update', sheet, row })).row; },
    async remove(sheet, id) { requireLive(); await post({ action: 'delete', sheet, id }); },
    async removeTrip(id) { requireLive(); await post({ action: 'deleteTrip', id }); },
    /** 서버 정리(컬럼·연동·좌표) → { stays, budget, coords, filled, schema_version } */
    async sync() { requireLive(); return (await post({ action: 'sync' })).report || {}; },
    /** 도로 경로 (구글 길찾기): segs [{a:{lat,lng}, b:{lat,lng}}] → [{ poly, mode, mins, km } | { none: true }] */
    async routes(segs) { requireLive(); return (await post({ action: 'routes', segs })).data || []; },
    /** payload: { trip_id, day, date, filename, mime, data(base64), caption, uploaded_by } */
    async uploadPhoto(payload) { requireLive(); return (await post({ action: 'uploadPhoto', ...payload })).row; },
    async searchPlaces(q, country) { requireLive(); return (await getJSON({ action: 'geocode', q, country: country || '' })).data || []; },
    async resolveUrl(u) { requireLive(); return (await getJSON({ action: 'resolveUrl', url: u })).data; },
    async photoData(fileId) {
      const body = await getJSON({ action: 'photo', file_id: fileId });
      return `data:${body.data.mime};base64,${body.data.base64}`;
    },
  };
})();