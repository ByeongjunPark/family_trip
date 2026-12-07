// 데이터 계층: Apps Script 웹 앱(라이브) 또는 localStorage(데모)
window.FT_API = (function () {
  const SHEETS = ['trips', 'members', 'schedule', 'accommodations', 'budget', 'checklist', 'memories', 'photos'];
  const PREFIX = { trips: 'trip', members: 'mem', schedule: 'sch', accommodations: 'acc', budget: 'bud', checklist: 'chk', memories: 'memo', photos: 'pho' };
  const BOOL = ['is_settled', 'is_packed'];
  const NUM = ['day', 'price', 'amount', 'quantity', 'lat', 'lng'];
  const DEMO_KEY = 'ft_demo_data_v3';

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

  // ── demo store ──
  const demoLoad = () => {
    try { const raw = localStorage.getItem(DEMO_KEY); if (raw) return JSON.parse(raw); } catch (e) { /* ignore */ }
    return JSON.parse(JSON.stringify(window.FT_DEMO));
  };
  const demoSave = (db) => localStorage.setItem(DEMO_KEY, JSON.stringify(db));

  const newId = (sheet) => PREFIX[sheet] + '-' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);

  return {
    SHEETS, isLive, url, token, newId,
    setConnection(apiUrl, tok) {
      apiUrl ? localStorage.setItem('ft_api_url', apiUrl.trim()) : localStorage.removeItem('ft_api_url');
      tok ? localStorage.setItem('ft_token', tok) : localStorage.removeItem('ft_token');
    },
    resetDemo() { localStorage.removeItem(DEMO_KEY); },

    async loadAll() {
      if (!isLive()) return normalize(demoLoad());
      const body = await getJSON({ action: 'all' });
      return normalize(body.data || {});
    },
    async create(sheet, row) {
      if (!isLive()) { const db = demoLoad(); (db[sheet] = db[sheet] || []).push(row); demoSave(db); return row; }
      return (await post({ action: 'create', sheet, row })).row;
    },
    async update(sheet, row) {
      if (!isLive()) {
        const db = demoLoad(); const list = db[sheet] || [];
        const i = list.findIndex((r) => r.id === row.id); if (i >= 0) list[i] = { ...list[i], ...row };
        demoSave(db); return row;
      }
      return (await post({ action: 'update', sheet, row })).row;
    },
    async remove(sheet, id) {
      if (!isLive()) { const db = demoLoad(); db[sheet] = (db[sheet] || []).filter((r) => r.id !== id); demoSave(db); return; }
      await post({ action: 'delete', sheet, id });
    },
    async ping() {
      if (!isLive()) return true;
      await getJSON({ action: 'ping' });
      return true;
    },
    /** payload: { trip_id, day, date, filename, mime, data(base64), caption, uploaded_by } */
    async uploadPhoto(payload) {
      if (!isLive()) throw new Error('사진 올리기는 구글시트에 연결된 뒤에 쓸 수 있어요');
      return (await post({ action: 'uploadPhoto', ...payload })).row;
    },
    async photoData(fileId) {
      const body = await getJSON({ action: 'photo', file_id: fileId });
      return `data:${body.data.mime};base64,${body.data.base64}`;
    },
    async removeTrip(id) {
      if (!isLive()) {
        const db = demoLoad();
        SHEETS.forEach((s) => { db[s] = (db[s] || []).filter((r) => (s === 'trips' ? r.id !== id : r.trip_id !== id)); });
        demoSave(db); return;
      }
      await post({ action: 'deleteTrip', id });
    },
  };
})();
