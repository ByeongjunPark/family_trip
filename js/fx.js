// 환율: 원화(KRW) 기준 시세. 키 없는 무료 API (하루 한 번 갱신되는 시세)
//  1) ExchangeRate-API open access (160여 개 통화) — 표시 의무: "Rates By Exchange Rate API"
//  2) 실패하면 Frankfurter (유럽중앙은행 기준, 주요 통화)
window.FT_FX = (function () {
  const KEY = 'ft_fx';
  const TTL = 3 * 3600 * 1000; // 3시간마다 다시 확인
  let data = null; // { rates: { JPY: 0.108, ... } (1원당), updated: ms, source, fetchedAt }
  let pending = null;
  let failedAt = 0;
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { data = null; }

  const fresh = () => !!data && Date.now() - data.fetchedAt < TTL;

  async function fetchRates() {
    try {
      const r = await fetch('https://open.er-api.com/v6/latest/KRW', { cache: 'no-store' });
      const j = await r.json();
      if (j && j.result === 'success' && j.rates) {
        return { rates: j.rates, updated: (j.time_last_update_unix || 0) * 1000, source: 'er' };
      }
    } catch (e) { /* 다음 소스 */ }
    const r = await fetch('https://api.frankfurter.app/latest?from=KRW', { cache: 'no-store' });
    const j = await r.json();
    if (!j || !j.rates) throw new Error('환율을 불러오지 못했어요');
    return { rates: Object.assign({ KRW: 1 }, j.rates), updated: Date.parse(j.date) || Date.now(), source: 'ecb' };
  }

  function load(force) {
    if (!force && fresh()) return Promise.resolve(data);
    if (pending) return pending;
    pending = fetchRates()
      .then((d) => {
        data = Object.assign(d, { fetchedAt: Date.now() });
        try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* 저장 공간 */ }
        return data;
      })
      .catch((e) => { failedAt = Date.now(); if (data) return data; throw e; })
      .finally(() => { pending = null; });
    return pending;
  }

  const perKRW = (cur) => (cur === 'KRW' ? 1 : data && data.rates ? data.rates[cur] : null);
  /** 외화 → 원화 (시세가 없으면 null) */
  const toKRW = (amt, cur) => { const r = perKRW(cur || 'KRW'); return r ? Number(amt) / r : null; };
  /** 원화 → 외화 */
  const fromKRW = (krw, cur) => { const r = perKRW(cur || 'KRW'); return r ? Number(krw) * r : null; };
  const has = (cur) => !!perKRW(cur);
  /** 화면을 그릴 때 시세가 없거나 오래됐으면 한 번 받아오도록 (실패 후 1분은 쉼) */
  const shouldLoad = () => !fresh() && !pending && Date.now() - failedAt > 60000;
  const info = () => data;

  return { load, toKRW, fromKRW, has, shouldLoad, info };
})();
