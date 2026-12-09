// 지도 (Leaflet + OpenStreetMap 타일) — 날짜별 동선 + 실시간 내 위치
window.FT_MAP = (function () {
  const DAY_COLORS = ['#E07A5F', '#5E9A72', '#D99A2B', '#5F93B8', '#B072A0', '#9A7458', '#C8664A', '#7C9446'];
  const dayColor = (d) => (d > 0 ? DAY_COLORS[(d - 1) % DAY_COLORS.length] : '#A08672');

  let map = null;
  let markers = {};
  const gps = { watchId: null, pos: null, dot: null, ring: null, followOnce: false, btn: null };

  const hasCoord = (r) => r && r.lat !== '' && r.lng !== '' && r.lat != null && r.lng != null && !isNaN(+r.lat) && !isNaN(+r.lng);
  const coordsFromUrl = (u) => {
    let s = String(u || ''); try { s = decodeURIComponent(s); } catch (e) { /* keep */ }
    const m = s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ||
      s.match(/[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
    return m ? { lat: +m[1], lng: +m[2] } : null;
  };
  const directionsUrl = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

  function destroy() {
    if (map) { map.remove(); map = null; }
    markers = {}; gps.dot = gps.ring = gps.btn = null;
  }

  function base(el, view) {
    destroy();
    if (!window.L) { el.innerHTML = '<p class="map-fallback">지도를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.</p>'; return null; }
    map = L.map(el, { zoomControl: false, tap: true, worldCopyJump: true }).setView(view || [36, 128], view ? 12 : 5);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(map);
    addGpsControl();
    if (gps.pos) drawMe(false);
    return map;
  }

  // shift: 같은 자리에 이미 핀이 있을 때 옆으로 비키는 칸 수 (0 = 제자리)
  function pin(label, color, extra = '', shift = 0) {
    const dx = shift ? (shift % 2 ? -1 : 1) * Math.ceil(shift / 2) * 22 : 0;
    return L.divIcon({
      className: 'pin-wrap',
      html: `<div class="pin ${extra}" style="--c:${color}"><span>${label}</span></div>`,
      iconSize: [34, 42], iconAnchor: [17 - dx, 40], popupAnchor: [dx, -36],
    });
  }
  // 약 30m 이내면 같은 자리로 본다
  const near = (a, b) => Math.abs(+a.lat - +b.lat) < 0.0003 && Math.abs(+a.lng - +b.lng) < 0.0003;
  let taken = [];

  /**
   * groups: [{ day, points: [{ id, lat, lng, n, popup }] }]
   * stays:  [{ id, lat, lng, popup }]
   */
  /* ── 동선 구간 그리기 ── */
  const km = (a, b) => {
    const R = 6371, r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const FLIGHT_KM = 120; // 이보다 멀면 비행(또는 배) 구간으로 보고 길찾기를 하지 않는다

  // 경로 선의 길이 절반 지점과 그 방향 (화살표·비행기 아이콘 위치)
  function midOf(path) {
    let total = 0; const seg = [];
    for (let i = 0; i < path.length - 1; i++) { const d = km(path[i], path[i + 1]); seg.push(d); total += d; }
    let acc = 0;
    for (let i = 0; i < seg.length; i++) {
      if (acc + seg[i] >= total / 2 || i === seg.length - 1) {
        const t = seg[i] ? (total / 2 - acc) / seg[i] : 0;
        const a = path[i], b = path[i + 1];
        const p1 = map.project(a, 10), p2 = map.project(b, 10);
        return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], deg: (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI };
      }
      acc += seg[i];
    }
    return { at: path[0], deg: 0 };
  }

  // 비행 구간: 살짝 휜 곡선
  function arc(a, b) {
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const dx = b[1] - a[1], dy = b[0] - a[0];
    const ctrl = [mid[0] + dx * 0.18, mid[1] - dy * 0.18];
    const out = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, u = 1 - t;
      out.push([u * u * a[0] + 2 * u * t * ctrl[0] + t * t * b[0], u * u * a[1] + 2 * u * t * ctrl[1] + t * t * b[1]]);
    }
    return out;
  }

  const MODE_ICON = { DRIVING: '🚗', TRANSIT: '🚃', WALKING: '🚶' };
  /** seg: { a, b, color, layer } / route: 서버가 준 { path, mode, mins, km } 또는 null(직선) */
  function drawSegment(seg, route) {
    if (seg.layer) seg.layer.remove();
    const g = L.layerGroup().addTo(map);
    const c = seg.color;
    let path, tip = '';
    if (seg.flight) {
      path = arc(seg.a, seg.b);
      L.polyline(path, { color: '#fff', weight: 7, opacity: 0.85, lineCap: 'round' }).addTo(g);
      L.polyline(path, { color: c, weight: 3.5, opacity: 0.9, dashArray: '8 9', lineCap: 'round' }).addTo(g);
      const m = midOf(path);
      L.marker(m.at, { interactive: false, icon: L.divIcon({ className: 'arrow-wrap', html: `<div class="route-plane" style="transform:rotate(${m.deg + 45}deg)">✈️</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(g);
      seg.layer = g; return;
    }
    if (route && route.path && route.path.length > 1) {
      path = route.path;
      const walk = route.mode === 'WALKING';
      L.polyline(path, { color: '#fff', weight: walk ? 7 : 9, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(g);
      const line = L.polyline(path, { color: c, weight: walk ? 4 : 5.5, opacity: 0.95, dashArray: walk ? '1 8' : null, lineCap: 'round', lineJoin: 'round' }).addTo(g);
      tip = `${MODE_ICON[route.mode] || ''} ${route.mins ? `${route.mins}분` : ''}${route.km ? ` · ${route.km}km` : ''}`.trim();
      if (tip) line.bindTooltip(tip, { sticky: true, className: 'route-tip' });
    } else {
      // 길을 아직 못 받았거나 길찾기가 안 되는 구간: 점선 직선
      path = [seg.a, seg.b];
      L.polyline(path, { color: '#fff', weight: 8, opacity: 0.85, lineCap: 'round' }).addTo(g);
      L.polyline(path, { color: c, weight: 4.5, opacity: 0.85, dashArray: '2 10', lineCap: 'round' }).addTo(g);
    }
    const m = midOf(path);
    L.marker(m.at, { interactive: false, icon: L.divIcon({ className: 'arrow-wrap', html: `<div class="route-arrow" style="--c:${c};transform:rotate(${m.deg}deg)">➤</div>`, iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(g);
    seg.layer = g;
  }

  // 구글 인코딩 폴리라인 → [[lat,lng], ...]
  function decodePolyline(str) {
    const out = []; let i = 0, lat = 0, lng = 0;
    while (i < str.length) {
      for (const k of [0, 1]) {
        let b, shift = 0, res = 0;
        do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
        const d = res & 1 ? ~(res >> 1) : res >> 1;
        if (k === 0) lat += d; else lng += d;
      }
      out.push([lat / 1e5, lng / 1e5]);
    }
    return out;
  }

  function mountTrip(el, groups, stays, routeFn) {
    if (!base(el)) return;
    const bounds = [];
    const segs = [];
    taken = [];
    groups.forEach((g) => {
      const color = dayColor(g.day);
      const pts = g.points.filter(hasCoord);
      const line = pts.map((p) => [+p.lat, +p.lng]);
      // 숙소에서 출발 / 숙소로 귀가 (바로 옆이 이미 같은 자리면 생략)
      if (line.length && g.start && hasCoord(g.start) && !near(g.start, pts[0])) line.unshift([+g.start.lat, +g.start.lng]);
      if (line.length && g.end && hasCoord(g.end) && !near(g.end, pts[pts.length - 1])) line.push([+g.end.lat, +g.end.lng]);
      // 날짜 미정 일정은 순서가 없으니 선을 잇지 않는다
      if (g.day) {
        for (let i = 0; i < line.length - 1; i++) {
          const a = line[i], b = line[i + 1];
          if (near({ lat: a[0], lng: a[1] }, { lat: b[0], lng: b[1] })) continue;
          const seg = { a, b, color, flight: km(a, b) > FLIGHT_KM };
          drawSegment(seg, null);
          segs.push(seg);
        }
      }
      // 같은 날 같은 자리(약 30m 이내)의 일정은 핀 하나로 묶는다: "2·3", 연속 3개 이상은 "2~4"
      const spots = [];
      pts.forEach((p) => {
        const s = spots.find((x) => near(x, p));
        if (s) s.items.push(p); else spots.push({ lat: +p.lat, lng: +p.lng, items: [p] });
      });
      spots.forEach((s) => {
        const nums = s.items.map((p) => p.n);
        const consecutive = nums.every((n, i) => i === 0 || n === nums[i - 1] + 1);
        const label = nums.length === 1 ? nums[0] : consecutive && nums.length > 2 ? `${nums[0]}~${nums[nums.length - 1]}` : nums.join('·');
        // 다른 날 핀이 이미 그 자리에 있으면 옆으로 살짝 비켜 둘 다 보이게
        const k = taken.filter((t) => near(t, s)).length;
        taken.push(s);
        const popup = s.items.map((p) => p.popup).join('<hr class="pop-sep">');
        const m = L.marker([s.lat, s.lng], { icon: pin(label, color, nums.length > 1 ? 'multi' : '', k), riseOnHover: true }).addTo(map).bindPopup(popup, { maxWidth: 260 });
        s.items.forEach((p) => { markers[p.id] = m; });
        bounds.push([s.lat, s.lng]);
      });
    });
    stays.filter(hasCoord).forEach((s) => {
      const k = taken.filter((t) => near(t, s)).length;
      taken.push(s);
      const m = L.marker([+s.lat, +s.lng], { icon: pin('🏨', '#4A3428', 'stay', k), zIndexOffset: -100 }).addTo(map).bindPopup(s.popup, { maxWidth: 260 });
      markers[s.id] = m; bounds.push([+s.lat, +s.lng]);
    });
    if (bounds.length === 1) map.setView(bounds[0], 14);
    else if (bounds.length) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    setTimeout(() => map && map.invalidateSize(), 60);
    loadRoads(segs.filter((s) => !s.flight), routeFn);
  }

  /* 도로 경로: 이 기기에 저장된 건 바로, 나머지는 서버(구글 길찾기)에서 받아 직선을 바꿔 그린다 */
  const RT_PREFIX = 'ft_rt:';
  const rtKey = (s) => [s.a[0], s.a[1], s.b[0], s.b[1]].map((n) => (+n).toFixed(5)).join(',');
  function cachedRoute(s) {
    try { const v = JSON.parse(localStorage.getItem(RT_PREFIX + rtKey(s)) || 'null'); return v; } catch (e) { return null; }
  }
  function toRoute(r) {
    return r && r.poly ? { path: decodePolyline(r.poly), mode: r.mode, mins: r.mins, km: r.km } : null;
  }
  async function loadRoads(segs, routeFn) {
    if (!segs.length) return;
    const myMap = map;
    const need = [];
    segs.forEach((s) => {
      const c = cachedRoute(s);
      if (c && c.poly) drawSegment(s, toRoute(c));
      else need.push(s);
    });
    if (!need.length || !routeFn) return;
    for (let i = 0; i < need.length; i += 20) {
      const batch = need.slice(i, i + 20);
      let res;
      try { res = await routeFn(batch.map((s) => ({ a: { lat: s.a[0], lng: s.a[1] }, b: { lat: s.b[0], lng: s.b[1] } }))); }
      catch (e) { return; } // 길찾기 안 되면 직선 그대로
      if (map !== myMap) return; // 그새 다른 화면으로 이동
      batch.forEach((s, k) => {
        const r = res && res[k];
        if (!r || !r.poly) return; // 경로 없음은 저장하지 않음 (서버가 6시간 캐시)
        try { localStorage.setItem(RT_PREFIX + rtKey(s), JSON.stringify(r)); } catch (e) { /* 저장 공간 부족 */ }
        drawSegment(s, toRoute(r));
      });
    }
  }

  /** trips: [{ id, lat, lng, emoji, popup }] */
  function mountWorld(el, trips) {
    if (!base(el)) return;
    const bounds = [];
    trips.filter(hasCoord).forEach((t) => {
      L.marker([+t.lat, +t.lng], { icon: L.divIcon({ className: 'pin-wrap', html: `<div class="world-pin">${t.emoji}</div>`, iconSize: [44, 44], iconAnchor: [22, 22], popupAnchor: [0, -20] }) })
        .addTo(map).bindPopup(t.popup);
      bounds.push([+t.lat, +t.lng]);
    });
    if (bounds.length === 1) map.setView(bounds[0], 6);
    else if (bounds.length) map.fitBounds(bounds, { padding: [50, 50], maxZoom: 7 });
    setTimeout(() => map && map.invalidateSize(), 60);
  }

  function focus(id) {
    const m = markers[id]; if (!m || !map) return false;
    map.flyTo(m.getLatLng(), Math.max(map.getZoom(), 15), { duration: 0.8 });
    setTimeout(() => m.openPopup(), 850);
    return true;
  }

  /* ── 실시간 내 위치 ── */
  function addGpsControl() {
    const Ctl = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const btn = L.DomUtil.create('button', 'gps-btn');
        btn.type = 'button';
        L.DomEvent.disableClickPropagation(btn);
        btn.addEventListener('click', onGpsClick);
        gps.btn = btn; updateBtn();
        return btn;
      },
    });
    new Ctl().addTo(map);
  }

  function updateBtn() {
    if (!gps.btn) return;
    const on = gps.watchId !== null;
    gps.btn.classList.toggle('on', on);
    gps.btn.innerHTML = on ? '<span class="gps-live"></span>내 위치 <small>끄기</small>' : '📍 내 위치';
    gps.btn.title = on ? '탭하면 내 위치로 이동 · 길게 누르거나 "끄기"를 누르면 꺼져요' : '실시간 내 위치 보기';
  }

  function onGpsClick(e) {
    if (gps.watchId !== null) {
      if (e.target.tagName === 'SMALL') { stopGps(); return; }
      if (gps.pos && map) map.flyTo([gps.pos.lat, gps.pos.lng], Math.max(map.getZoom(), 16), { duration: 0.8 });
      return;
    }
    startGps();
  }

  function startGps() {
    if (!('geolocation' in navigator)) { notify('이 기기에서는 위치 기능을 쓸 수 없어요'); return; }
    gps.followOnce = true;
    gps.watchId = navigator.geolocation.watchPosition(
      (p) => {
        gps.pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
        drawMe(gps.followOnce); gps.followOnce = false;
      },
      (err) => {
        stopGps();
        notify(err.code === 1 ? '위치 권한이 꺼져 있어요. 브라우저 설정에서 위치를 허용해 주세요.' : '현재 위치를 찾지 못했어요');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    updateBtn();
  }

  function stopGps() {
    if (gps.watchId !== null) navigator.geolocation.clearWatch(gps.watchId);
    gps.watchId = null; gps.pos = null;
    if (map) { gps.dot && map.removeLayer(gps.dot); gps.ring && map.removeLayer(gps.ring); }
    gps.dot = gps.ring = null;
    updateBtn();
  }

  function drawMe(center) {
    if (!map || !gps.pos) return;
    const ll = [gps.pos.lat, gps.pos.lng];
    if (!gps.dot) {
      gps.ring = L.circle(ll, { radius: gps.pos.acc, color: '#5F93B8', weight: 1, fillColor: '#5F93B8', fillOpacity: 0.12, interactive: false }).addTo(map);
      gps.dot = L.marker(ll, { zIndexOffset: 1000, icon: L.divIcon({ className: 'me-wrap', html: '<div class="me-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) })
        .addTo(map).bindPopup('지금 여기 있어요 💙');
    } else {
      gps.dot.setLatLng(ll); gps.ring.setLatLng(ll).setRadius(gps.pos.acc);
    }
    if (center) map.flyTo(ll, Math.max(map.getZoom(), 15), { duration: 0.8 });
  }

  let notifyFn = (m) => alert(m);
  const notify = (m) => notifyFn(m);

  return {
    DAY_COLORS, dayColor, hasCoord, coordsFromUrl, directionsUrl,
    mountTrip, mountWorld, focus, destroy,
    onNotify(fn) { notifyFn = fn; },
    currentPosition: () => gps.pos,
    locateOnce() {
      return new Promise((resolve, reject) => {
        if (gps.pos) return resolve(gps.pos);
        if (!('geolocation' in navigator)) return reject(new Error('위치 기능을 쓸 수 없어요'));
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
          (e) => reject(new Error(e.code === 1 ? '위치 권한을 허용해 주세요' : '위치를 찾지 못했어요')),
          { enableHighAccuracy: true, timeout: 15000 },
        );
      });
    },
  };
})();
