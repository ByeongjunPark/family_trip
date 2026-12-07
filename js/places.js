// 장소 검색: Google Maps 장소 검색(키가 있을 때) → 없거나 실패하면 구글 지오코더(Apps Script) + OpenStreetMap(Photon)
window.FT_PLACES = (function () {
  const KEY = String((window.FT_CONFIG && window.FT_CONFIG.GOOGLE_MAPS_KEY) || '').trim();
  let loading = null;

  function loadGoogle() {
    if (!KEY) return Promise.reject(new Error('no key'));
    if (window.google && window.google.maps && window.google.maps.importLibrary) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      window.__ftGmapsReady = () => resolve();
      const s = document.createElement('script');
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&loading=async&language=ko&v=weekly&callback=__ftGmapsReady`;
      s.async = true;
      s.onerror = () => { loading = null; reject(new Error('구글맵을 불러오지 못했어요')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  async function googleSearch(q, bias) {
    await loadGoogle();
    const { Place } = await window.google.maps.importLibrary('places');
    const req = { textQuery: q, fields: ['displayName', 'formattedAddress', 'location'], language: 'ko', maxResultCount: 6 };
    if (bias) req.locationBias = { lat: +bias.lat, lng: +bias.lng };
    const { places } = await Place.searchByText(req);
    return (places || []).map((p) => ({
      name: p.displayName || '', address: p.formattedAddress || '', lat: p.location.lat(), lng: p.location.lng(), src: 'Google',
    }));
  }

  async function photonSearch(q, bias) {
    const u = new URL('https://photon.komoot.io/api/');
    u.searchParams.set('q', q);
    u.searchParams.set('limit', '6');
    if (bias) { u.searchParams.set('lat', bias.lat); u.searchParams.set('lon', bias.lng); }
    const res = await fetch(u.toString());
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    return (j.features || []).map((f) => {
      const p = f.properties || {};
      const addr = [p.street && (p.street + (p.housenumber ? ' ' + p.housenumber : '')), p.district, p.city, p.state, p.country].filter(Boolean).join(', ');
      return { name: p.name || addr, address: addr, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], src: 'OpenStreetMap' };
    });
  }

  async function fallbackSearch(q, country, bias) {
    const tasks = [photonSearch(q, bias)];
    if (window.FT_API.isLive()) tasks.unshift(window.FT_API.searchPlaces(q, country).then((rs) => rs.map((r) => ({ ...r, src: 'Google 지오코더' }))));
    const settled = await Promise.allSettled(tasks);
    const out = [];
    settled.forEach((s) => { if (s.status === 'fulfilled') out.push(...s.value); });
    // 거의 같은 위치 중복 제거
    return out.filter((r, i) => out.findIndex((o) => Math.abs(o.lat - r.lat) < 0.0005 && Math.abs(o.lng - r.lng) < 0.0005) === i).slice(0, 8);
  }

  return {
    hasGoogle: !!KEY,
    /** opts: { country, bias: {lat,lng} } → [{ name, address, lat, lng, src }] */
    async search(q, opts = {}) {
      q = String(q || '').trim();
      if (!q) return [];
      if (KEY) {
        try { const r = await googleSearch(q, opts.bias); if (r.length) return r; } catch (e) { console.warn('Google 장소 검색 실패, 대체 검색 사용:', e); }
      }
      return fallbackSearch(q, opts.country, opts.bias);
    },
  };
})();
