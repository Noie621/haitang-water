/* 海棠島帶團水情 — 只用官方公開資料；抓不到就顯示「資料暫時無法取得」，絕不顯示假數字 */
'use strict';

const RESERVOIR_ID = '10601'; // 明德水庫（水利署「水庫基本資料」水庫代碼）
const WRA_REALTIME = 'https://opendata.wra.gov.tw/api/v2/2be9044c-6e44-4856-aad5-dd108c2e6679?sort=_importdate%20asc&format=JSON';
const WRA_DAILY = 'https://opendata.wra.gov.tw/api/v2/51023e88-4c76-4dbc-bbb9-470da690d539?sort=_importdate%20asc&format=JSON';
const CWA = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore/';
const CWA_FILE = 'https://opendata.cwa.gov.tw/fileapi/v1/opendataapi/';
const COUNTY = '苗栗縣';
const REFRESH_MS = 5 * 60 * 1000;
const STALE_MIN = 90; // 觀測資料超過這麼久沒更新，就提醒資料過舊

const DEFAULTS = {
  cwaKey: '',
  lat: 24.587, lon: 120.885, locConfirmed: false, // 約略明德水庫位置，請在湖邊按「用目前位置」校正
  bottomElev: '', levelWarnLow: '', levelStopLow: '', warnAboveFull: true,
  windWarn: 5, windStop: 8, gustStop: 10,
  rain1hWarn: 15, rain1hStop: 40,
  lightStopKm: 10, lightWarnKm: 20,
  notify: false,
};
const THRESHOLD_KEYS = ['bottomElev','levelWarnLow','levelStopLow','warnAboveFull','windWarn','windStop','gustStop','rain1hWarn','rain1hStop','lightStopKm','lightWarnKm'];

let S = loadSettings();
let lastOverall = null;

function loadSettings() {
  try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('haitang-settings') || '{}')); }
  catch (e) { return Object.assign({}, DEFAULTS); }
}
function saveSettings() { try { localStorage.setItem('haitang-settings', JSON.stringify(S)); } catch (e) {} }

/* ---------- 小工具 ---------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const valid = (v) => { const n = num(v); return n !== null && n > -90 ? n : null; }; // 氣象署以 -99、-998、-999 代表缺測
const LEVEL_TEXT = ['可下水', '注意', '暫停'];
const LEVEL_CLASS = ['lv0', 'lv1', 'lv2'];

function parseTime(s) {
  if (!s) return null;
  // 水利署時間沒有時區，為臺灣時間
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + '+08:00');
  return isNaN(d) ? null : d;
}
function fmtTime(d) {
  if (!d) return '時間不明';
  return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}
function ago(d) {
  if (!d) return '';
  const m = Math.round((Date.now() - d) / 60000);
  if (m < -1) { const f = -m; return f < 60 ? f + ' 分鐘後' : Math.floor(f / 60) + ' 小時 ' + (f % 60) + ' 分後'; }
  if (m < 1) return '剛剛';
  if (m < 60) return m + ' 分鐘前';
  return Math.floor(m / 60) + ' 小時 ' + (m % 60) + ' 分前';
}
function timeLine(label, d, staleMin = STALE_MIN) {
  if (!d) return `<div class="time">${label}：時間不明</div>`;
  const stale = (Date.now() - d) / 60000 > staleMin;
  return `<div class="time">${label}：${fmtTime(d)}（${ago(d)}）${stale ? ' <b style="color:var(--warn)">資料偏舊</b>' : ''}</div>`;
}
function haversineKm(a, b, c, d) {
  const R = 6371, r = Math.PI / 180;
  const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const NET_ERR = (url) => url.includes('cwa.gov.tw') ? '連不上氣象署（授權碼錯誤時也會這樣顯示，請先檢查授權碼；或是網路不通）' : '連不上伺服器（網路不通或對方暫停服務）';
async function getJSON(url, ms = 20000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (r.status === 401) throw new Error('授權碼錯誤或未填');
    if (!r.ok) throw new Error('伺服器回應 ' + r.status);
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('連線逾時');
    if (e instanceof TypeError) throw new Error(NET_ERR(url));
    throw e;
  } finally { clearTimeout(t); }
}
function needKey() { if (!S.cwaKey) throw new Error('尚未填入中央氣象署授權碼（在下方設定）'); }

function chip(level) {
  if (level === null || level === undefined) return '<span class="chip lvna">無資料</span>';
  return `<span class="chip ${LEVEL_CLASS[level]}">${LEVEL_TEXT[level]}</span>`;
}
function rows(list) {
  return '<div class="rows">' + list.map(([k, v]) => `<div class="row"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`).join('') + '</div>';
}
function renderCard(id, title, res) {
  const el = $(id);
  if (res.error) {
    el.className = 'card cna';
    el.innerHTML = `<h2>${title}${chip(null)}</h2><div class="viz nodata"><span class="nd-icon">⁇</span><b>資料暫時無法取得</b></div><div class="note">${esc(res.error)}</div>`;
    return;
  }
  el.className = 'card c' + res.level;
  el.innerHTML = `<h2>${title}${chip(res.level)}</h2>${res.viz || ''}<details class="more"><summary>詳細數據與資料時間</summary>${res.html}</details>` +
    (res.reasons.length ? `<div class="reason">${res.reasons.map(esc).join('<br>')}</div>` : '');
}
const WAVE_SVG = '<svg class="wave" viewBox="0 0 400 20" preserveAspectRatio="none" aria-hidden="true"><path d="M0 10 Q25 0 50 10 T100 10 T150 10 T200 10 T250 10 T300 10 T350 10 T400 10 V20 H0Z"/></svg>';
function trendText(diff) {
  if (Math.abs(diff) < 0.05) return '<span class="tr flat">➡︎ 持平</span>';
  return diff > 0 ? `<span class="tr up">⬆︎ 上升 ${diff.toFixed(2)} m</span>` : `<span class="tr down">⬇︎ 下降 ${(-diff).toFixed(2)} m</span>`;
}
function nearest(stations) {
  let best = null;
  for (const st of stations) {
    const w = (st.GeoInfo?.Coordinates || []).find(c => c.CoordinateName === 'WGS84') || (st.GeoInfo?.Coordinates || [])[0];
    if (!w) continue;
    const km = haversineKm(S.lat, S.lon, Number(w.StationLatitude), Number(w.StationLongitude));
    if (!best || km < best.km) best = { st, km };
  }
  return best;
}

/* ---------- 1. 水庫水位（水利署） ---------- */
async function loadWater() {
  const [rt, daily] = await Promise.all([getJSON(WRA_REALTIME), getJSON(WRA_DAILY).catch(() => null)]);
  const recs = (Array.isArray(rt) ? rt : []).filter(r => String(r.reservoiridentifier) === RESERVOIR_ID && num(r.waterlevel) !== null)
    .sort((a, b) => parseTime(a.observationtime) - parseTime(b.observationtime));
  if (!recs.length) throw new Error('水利署資料裡找不到明德水庫的水位');
  const cur = recs[recs.length - 1];
  const prev = recs.length > 3 ? recs[recs.length - 4] : null;
  const lvl = num(cur.waterlevel);
  const d = (Array.isArray(daily) ? daily : []).filter(r => String(r.reservoiridentifier) === RESERVOIR_ID)
    .sort((a, b) => parseTime(a.datetime) - parseTime(b.datetime)).pop();
  const full = d ? num(d.nwlmax) : null, dead = d ? num(d.dwl) : null;

  const list = [['水位', lvl.toFixed(2) + ' 公尺']];
  if (prev) {
    const diff = lvl - num(prev.waterlevel);
    const hrs = Math.round((parseTime(cur.observationtime) - parseTime(prev.observationtime)) / 3600000);
    list.push([`近 ${hrs} 小時變化`, (diff >= 0 ? '+' : '') + diff.toFixed(2) + ' 公尺']);
  }
  if (full !== null) list.push(['滿水位（水利署）', full.toFixed(2) + ' 公尺；差 ' + (lvl - full).toFixed(2)]);
  if (dead !== null) list.push(['呆水位（水利署）', dead.toFixed(2) + ' 公尺']);
  const be = num(S.bottomElev);
  list.push(['活動區水深推估', be !== null ? (lvl - be).toFixed(2) + ' 公尺' : '<span class="note">待確認（設定湖底高程）</span>']);
  if (num(cur.effectivewaterstoragecapacity) !== null) list.push(['有效蓄水量', num(cur.effectivewaterstoragecapacity).toFixed(0) + ' 萬立方公尺']);
  if (num(cur.totaloutflow) !== null) list.push(['總放流量', num(cur.totaloutflow) + ' 秒立方公尺']);

  let level = 0; const reasons = [];
  const stopLow = num(S.levelStopLow), warnLow = num(S.levelWarnLow);
  if (stopLow !== null && lvl < stopLow) { level = 2; reasons.push(`水位低於暫停門檻 ${stopLow} 公尺`); }
  else if (warnLow !== null && lvl < warnLow) { level = 1; reasons.push(`水位低於注意門檻 ${warnLow} 公尺`); }
  if (S.warnAboveFull && full !== null && lvl >= full) { level = Math.max(level, 1); reasons.push('水位已達滿水位，留意溢洪放水'); }
  if (stopLow === null && warnLow === null) reasons.push('（水位門檻待你設定，目前只看滿水位）');

  let viz = `<div class="viz big-num"><b>${lvl.toFixed(2)}</b><span>公尺</span></div>`;
  if (full !== null && dead !== null && full > dead) {
    const pct = Math.max(0, Math.min(100, (lvl - dead) / (full - dead) * 100));
    viz = `<div class="viz gauge">
      <div class="tank"><div class="fill" style="height:${pct.toFixed(1)}%">${WAVE_SVG}</div>
        <span class="mark full">滿水位 ${full.toFixed(1)}</span><span class="mark dead">呆水位 ${dead.toFixed(1)}</span></div>
      <div class="gnum"><b>${lvl.toFixed(2)}</b> 公尺
        <div class="note">在呆水位與滿水位之間的 ${pct.toFixed(0)}% 高度</div>
        ${prev ? `<div class="trend">${trendText(lvl - num(prev.waterlevel))}</div>` : ''}
        <div class="note">水深推估：${be !== null ? (lvl - be).toFixed(2) + ' 公尺' : '待確認'}</div></div></div>`;
  }
  const short = lvl.toFixed(1) + ' m';
  return { level, reasons, viz, short, time: parseTime(cur.observationtime), html: rows(list) + timeLine('水位資料時間', parseTime(cur.observationtime)) + (d ? timeLine('滿水位／呆水位資料日期', parseTime(d.datetime), 4 * 24 * 60) : '<div class="note">每日營運資料暫時無法取得，未顯示滿水位</div>') };
}

/* ---------- 2. 即時天氣（氣象署自動氣象站＋雨量站） ---------- */
async function loadWeather() {
  needKey();
  const k = encodeURIComponent(S.cwaKey);
  const [obs, rain] = await Promise.all([
    getJSON(`${CWA}O-A0001-001?Authorization=${k}&format=JSON`),
    getJSON(`${CWA}O-A0002-001?Authorization=${k}&format=JSON`).catch(e => ({ _err: e.message })),
  ]);
  const stObs = (obs.records?.Station || []).filter(s => s.GeoInfo?.CountyName === COUNTY);
  const n1 = nearest(stObs);
  if (!n1) throw new Error('找不到苗栗縣的自動氣象站資料');
  const w = n1.st.WeatherElement || {};
  const wind = valid(w.WindSpeed), gust = valid(w.GustInfo?.PeakGustSpeed), temp = valid(w.AirTemperature);
  const list = [
    ['測站', `${esc(n1.st.StationName)}（距 ${n1.km.toFixed(1)} 公里）`],
    ['天氣', w.Weather && w.Weather !== '-99' ? esc(w.Weather) : '—'],
    ['氣溫', temp !== null ? temp + ' °C' : '缺測'],
    ['平均風速', wind !== null ? wind + ' m/s' : '缺測'],
    ['最大陣風', gust !== null ? gust + ' m/s' : '缺測'],
    ['相對濕度', valid(w.RelativeHumidity) !== null ? valid(w.RelativeHumidity) + ' %' : '缺測'],
  ];
  let level = 0; const reasons = [];
  if (wind !== null && wind >= num(S.windStop)) { level = 2; reasons.push(`平均風速 ${wind} m/s ≥ 暫停門檻 ${S.windStop}`); }
  else if (wind !== null && wind >= num(S.windWarn)) { level = 1; reasons.push(`平均風速 ${wind} m/s ≥ 注意門檻 ${S.windWarn}`); }
  if (gust !== null && gust >= num(S.gustStop)) { level = 2; reasons.push(`陣風 ${gust} m/s ≥ 暫停門檻 ${S.gustStop}`); }
  if (wind === null) { level = Math.max(level, 1); reasons.push('風速缺測，請現場目視判斷'); }
  let html = rows(list) + timeLine('天氣觀測時間', parseTime(n1.st.ObsTime?.DateTime));
  let r1v = null;

  if (rain._err) {
    html += `<div class="err">雨量資料暫時無法取得</div><div class="note">${esc(rain._err)}</div>`;
    level = Math.max(level, 1); reasons.push('雨量資料無法取得');
  } else {
    const n2 = nearest((rain.records?.Station || []).filter(s => s.GeoInfo?.CountyName === COUNTY));
    if (!n2) { html += '<div class="err">雨量資料暫時無法取得</div>'; level = Math.max(level, 1); }
    else {
      const r = n2.st.RainfallElement || {};
      const r1 = valid(r.Past1hr?.Precipitation), r3 = valid(r.Past3hr?.Precipitation), r24 = valid(r.Past24hr?.Precipitation), r10 = valid(r.Past10Min?.Precipitation);
      html += rows([
        ['雨量站', `${esc(n2.st.StationName)}（距 ${n2.km.toFixed(1)} 公里）`],
        ['10 分鐘雨量', r10 !== null ? r10 + ' 毫米' : '缺測'],
        ['1 小時雨量', r1 !== null ? r1 + ' 毫米' : '缺測'],
        ['3 小時雨量', r3 !== null ? r3 + ' 毫米' : '缺測'],
        ['24 小時雨量', r24 !== null ? r24 + ' 毫米' : '缺測'],
      ]) + timeLine('雨量觀測時間', parseTime(n2.st.ObsTime?.DateTime));
      r1v = r1;
      if (r1 !== null && r1 >= num(S.rain1hStop)) { level = 2; reasons.push(`1 小時雨量 ${r1} 毫米 ≥ 暫停門檻 ${S.rain1hStop}`); }
      else if (r1 !== null && r1 >= num(S.rain1hWarn)) { level = Math.max(level, 1); reasons.push(`1 小時雨量 ${r1} 毫米 ≥ 注意門檻 ${S.rain1hWarn}`); }
    }
  }
  const windLv = wind === null ? 'na' : wind >= num(S.windStop) || (gust !== null && gust >= num(S.gustStop)) ? 2 : wind >= num(S.windWarn) ? 1 : 0;
  const rainLv = r1v === null ? 'na' : r1v >= num(S.rain1hStop) ? 2 : r1v >= num(S.rain1hWarn) ? 1 : 0;
  // 風線速度跟著風速變快；雨滴數量跟著 1 小時雨量變多
  const windDur = wind === null || wind < 0.5 ? 0 : Math.max(0.35, 2.6 - wind * 0.25);
  const streaks = windDur ? [0, 1, 2, 3].map(i => `<i style="top:${18 + i * 18}%;animation-duration:${windDur.toFixed(2)}s;animation-delay:-${(i * windDur / 4).toFixed(2)}s"></i>`).join('') : '<em>無風</em>';
  const nDrops = r1v === null || r1v <= 0 ? 0 : Math.min(14, 3 + Math.ceil(r1v / 3));
  const drops = nDrops ? Array.from({ length: nDrops }, (_, i) => `<i style="left:${(i * 73) % 92 + 4}%;animation-delay:-${((i * 0.37) % 1).toFixed(2)}s;animation-duration:${(0.9 - Math.min(r1v, 40) / 80).toFixed(2)}s"></i>`).join('') : '<em>無雨</em>';
  const viz = `<div class="viz duo">
    <div class="pane wind l${windLv}"><div class="anim">${streaks}</div><div class="pv"><b>${wind ?? '—'}</b> m/s</div><div class="pl">風速${gust !== null ? `・陣風 ${gust}` : ''}</div></div>
    <div class="pane rain l${rainLv}"><div class="anim">${drops}</div><div class="pv"><b>${r1v ?? '—'}</b> 毫米</div><div class="pl">近 1 小時雨量</div></div></div>
    <div class="note center">${w.Weather && w.Weather !== '-99' ? esc(w.Weather) + '・' : ''}${temp !== null ? temp + '°C・' : ''}${esc(n1.st.StationName)}站</div>`;
  const short = `風${wind ?? '—'}・雨${r1v ?? '—'}`;
  return { level, reasons, html, viz, short, time: parseTime(n1.st.ObsTime?.DateTime) };
}

/* ---------- 3. 附近雷擊（氣象署閃電資料 O-A0039-001，KMZ） ---------- */
async function loadLightning() {
  needKey();
  if (!window.JSZip) throw new Error('解壓縮元件載入失敗（需要網路）');
  const url = `${CWA_FILE}O-A0039-001?Authorization=${encodeURIComponent(S.cwaKey)}&downloadType=WEB&format=KMZ`;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 25000);
  let buf;
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (r.status === 401) throw new Error('授權碼錯誤或未填');
    if (!r.ok) throw new Error('伺服器回應 ' + r.status);
    buf = await r.arrayBuffer();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('連線逾時');
    if (e instanceof TypeError) throw new Error(NET_ERR(url));
    throw e;
  } finally { clearTimeout(t); }

  const zip = await JSZip.loadAsync(buf);
  const kmlFile = Object.values(zip.files).find(f => /\.kml$/i.test(f.name));
  if (!kmlFile) throw new Error('閃電檔案格式不符（找不到 KML）');
  const doc = new DOMParser().parseFromString(await kmlFile.async('text'), 'application/xml');
  const strikes = [];
  let latestStrike = null;
  for (const pm of doc.getElementsByTagName('Placemark')) {
    const c = pm.getElementsByTagName('coordinates')[0];
    if (!c) continue;
    const [lon, lat] = c.textContent.trim().split(/[\s,]+/).map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const whenEl = pm.getElementsByTagName('when')[0];
    let when = whenEl ? parseTime(whenEl.textContent.trim()) : null;
    if (!when) {
      const txt = (pm.textContent || '').match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
      if (txt) when = parseTime(`${txt[1]}-${txt[2].padStart(2,'0')}-${txt[3].padStart(2,'0')}T${txt[4].padStart(2,'0')}:${txt[5]}:${txt[6] || '00'}`);
    }
    if (when && (!latestStrike || when > latestStrike)) latestStrike = when;
    strikes.push({ km: haversineKm(S.lat, S.lon, lat, lon), when, dx: (lon - S.lon) * 101.8, dy: (lat - S.lat) * 111.2 });
  }
  // 檔案標題寫著資料涵蓋時段，例如「中央氣象署閃電資料: 2026-11-27 20:00 ~ 2026-11-27 21:00」（臺灣時間）
  const docName = doc.querySelector('Document > name')?.textContent || '';
  const range = docName.match(/(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\s*~\s*(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/);
  const rangeStart = range ? parseTime(`${range[1]}T${range[2]}:00`) : null;
  const rangeEnd = range ? parseTime(`${range[3]}T${range[4]}:00`) : null;
  const cutoff = Date.now() - 30 * 60000;
  const recent = strikes.filter(s => !s.when || s.when.getTime() >= cutoff); // 沒有時間的閃電一律當作最近，寧可保守
  const near = recent.reduce((m, s) => (m === null || s.km < m.km ? s : m), null);
  const inStop = recent.filter(s => s.km <= num(S.lightStopKm)).length;
  const inWarn = recent.filter(s => s.km <= num(S.lightWarnKm)).length;

  let level = 0; const reasons = [];
  if (inStop) { level = 2; reasons.push(`30 分鐘內 ${S.lightStopKm} 公里內有 ${inStop} 次閃電，立即上岸`); }
  else if (inWarn) { level = 1; reasons.push(`30 分鐘內 ${S.lightWarnKm} 公里內有 ${inWarn} 次閃電`); }
  const list = [
    ['30 分鐘內全臺閃電', recent.length + ' 次'],
    [`${S.lightStopKm} 公里內`, inStop + ' 次'],
    [`${S.lightWarnKm} 公里內`, inWarn + ' 次'],
    ['最近一次距離', near ? near.km.toFixed(1) + ' 公里' + (near.when ? '（' + fmtTime(near.when) + '）' : '') : '無'],
  ];
  if (!S.locConfirmed) reasons.push('（園區位置尚未校正，目前用約略的明德水庫位置）');
  // 雷達圖：中心是園區，內圈＝暫停距離，外圈＝注意距離，畫出 30 分鐘內外圈 1.5 倍範圍內的閃電
  const R = num(S.lightWarnKm) * 1.5, sc = 46 / R;
  const dots = recent.filter(s => s.km <= R).slice(0, 200).map((s, i) =>
    `<circle class="strike" cx="${(50 + s.dx * sc).toFixed(1)}" cy="${(50 - s.dy * sc).toFixed(1)}" r="2.4" style="animation-delay:-${(i * 0.23 % 1.2).toFixed(2)}s"/>`).join('');
  const viz = `<div class="viz radar-wrap">
    <svg class="radar" viewBox="0 0 100 100" aria-hidden="true">
      <circle class="rg" cx="50" cy="50" r="46"/>
      <circle class="rw" cx="50" cy="50" r="${(num(S.lightWarnKm) * sc).toFixed(1)}"/>
      <circle class="rs" cx="50" cy="50" r="${(num(S.lightStopKm) * sc).toFixed(1)}"/>
      <g class="sweep"><path d="M50 50 L50 4 A46 46 0 0 1 82.5 17.5 Z"/></g>
      ${dots}<circle class="home" cx="50" cy="50" r="2.6"/>
    </svg>
    <div class="rtext">${inStop ? `<b class="t2">⚡ ${S.lightStopKm} 公里內有閃電</b><div>立即上岸！</div>` : inWarn ? `<b class="t1">⚡ ${S.lightWarnKm} 公里內有閃電</b><div>最近 ${near.km.toFixed(1)} 公里</div>` : `<b class="t0">附近沒有閃電</b><div>${near ? '最近一次 ' + near.km.toFixed(0) + ' 公里外' : '全臺 30 分鐘內 0 次'}</div>`}
      <div class="note">紅圈 ${S.lightStopKm} 公里・黃圈 ${S.lightWarnKm} 公里</div></div></div>`;
  const short = inWarn ? `${near.km.toFixed(0)} km 有雷` : '無閃電';
  return { level, reasons, viz, short, time: rangeEnd, html: rows(list) + (rangeEnd ? timeLine('閃電資料涵蓋到', rangeEnd) + `<div class="time">檔案時段：${fmtTime(rangeStart)} ～ ${fmtTime(rangeEnd)}</div>` : '<div class="time">閃電資料時段：時間不明</div>') + (latestStrike ? timeLine('最新一筆閃電', latestStrike) : '') + (strikes.length === 0 ? '<div class="note">檔案中沒有閃電紀錄＝目前全臺未偵測到閃電</div>' : '') };
}

/* ---------- 4. 豪大雨等天氣特報（氣象署 W-C0033-001） ---------- */
async function loadWarnings() {
  needKey();
  const j = await getJSON(`${CWA}W-C0033-001?Authorization=${encodeURIComponent(S.cwaKey)}&format=JSON&locationName=${encodeURIComponent(COUNTY)}`);
  const locs = j.records?.location;
  if (!Array.isArray(locs)) throw new Error('特報資料格式不符');
  const loc = locs.find(l => l.locationName === COUNTY);
  if (!loc) throw new Error('特報資料裡找不到苗栗縣');
  const hz = loc.hazardConditions?.hazards || [];
  let level = 0; const reasons = []; let html = '';
  if (!hz.length) html = '<div class="rows"><div class="row"><span class="k">苗栗縣</span><span class="v">目前沒有天氣特報</span></div></div>';
  let latest = null; const items = [];
  for (const h of hz) {
    const ph = h.info?.phenomena || '', sig = h.info?.significance || '';
    const st = parseTime(h.validTime?.startTime), et = parseTime(h.validTime?.endTime);
    if (st && (!latest || st > latest)) latest = st;
    // 豪雨（含大豪雨、超大豪雨）、颱風、雷雨 → 暫停；大雨、強風、濃霧、低溫等其他特報 → 注意
    const lv = /豪雨|颱風|雷/.test(ph) ? 2 : 1;
    level = Math.max(level, lv);
    reasons.push(`${ph}${sig}：${lv === 2 ? '建議暫停' : '注意'}`);
    const future = st && st > Date.now();
    items.push({ ph: ph + sig, lv, future, st });
    html += `<div class="hazard ${lv === 2 ? '' : 'minor'}"><b>${esc(ph + sig)}${future ? '（尚未生效）' : ''}</b><div class="note">有效時間 ${fmtTime(st)} ～ ${fmtTime(et)}${future ? '，' + ago(st) + '開始' : ''}</div></div>`;
  }
  const viz = !items.length
    ? `<div class="viz siren-wrap s0"><span class="shield">✓</span><div><b>苗栗縣目前沒有天氣特報</b></div></div>`
    : `<div class="viz siren-wrap s${Math.max(...items.map(x => x.future ? 1 : x.lv))}"><span class="siren">!</span><div>${items.map(x =>
        `<div class="hz-line"><b>${esc(x.ph)}</b>${x.future ? `<span class="soon">${ago(x.st)}生效</span>` : '<span class="now">生效中</span>'}</div>`).join('')}</div></div>`;
  const short = items.length ? items.map(x => x.ph.replace('特報', '')).join('、') : '無特報';
  return { level, reasons, viz, short, html: html + (latest ? timeLine('特報生效時間', latest, Infinity) + `<div class="time">查詢時間：${fmtTime(new Date())}</div>` : `<div class="time">查詢時間：${fmtTime(new Date())}（氣象署此資料無獨立發布時間時，以查詢時間為準）</div>`) };
}

/* ---------- 綜合燈號＋通知 ---------- */
async function refresh() {
  $('refresh').disabled = true; $('refresh').textContent = '更新中…';
  const jobs = [
    ['card-water', '💧 明德水庫水位', loadWater],
    ['card-weather', '🌤️ 即時天氣', loadWeather],
    ['card-lightning', '⚡ 附近雷擊', loadLightning],
    ['card-warning', '🌧️ 豪大雨／天氣特報', loadWarnings],
  ];
  const results = await Promise.all(jobs.map(async ([id, title, fn]) => {
    let res;
    try { res = await fn(); } catch (e) { res = { error: e.message || String(e) }; }
    renderCard(id, title, res);
    return { id, title, ...res };
  }));
  $('tiles').innerHTML = results.map(r => `<a class="tile ${r.error ? 'lvna' : LEVEL_CLASS[r.level]}" href="#${r.id}">
    <span class="ti">${r.title.split(' ')[0]}</span><span class="tn">${esc(r.title.replace(/^\S+\s/, '').replace('明德水庫', '').replace('／天氣特報', ''))}</span>
    <span class="tv">${r.error ? '無資料' : esc(r.short || LEVEL_TEXT[r.level])}</span><span class="dot"></span></a>`).join('');

  const ok = results.filter(r => !r.error);
  const missing = results.filter(r => r.error).map(r => r.title.replace(/^\S+\s/, ''));
  const el = $('overall');
  if (!ok.length) {
    el.className = 'overall lvna'; $('overallText').textContent = '資料暫時無法取得'; $('beaconIcon').textContent = '?'; $('overallSub').textContent = '請以現場判斷為準';
    $('overallWhy').textContent = '所有資料都抓不到，請以現場判斷為準';
  } else {
    const worst = Math.max(...ok.map(r => r.level));
    // 有資料抓不到時，不亮綠燈：只有已取得的資料已經顯示注意／暫停才亮色
    const unsure = missing.length && worst === 0;
    el.className = 'overall ' + (unsure ? 'lvna' : LEVEL_CLASS[worst]);
    $('overallText').textContent = unsure ? '資料不完整' : LEVEL_TEXT[worst];
    $('beaconIcon').textContent = unsure ? '?' : ['✓', '!', '✕'][worst];
    $('overallSub').textContent = unsure ? '請自行確認缺少的項目' : ['狀況良好，可以下水', '留意狀況，隨時準備收團', '立即上岸，暫停水上活動'][worst];
    const why = ok.filter(r => r.level === worst && worst > 0).flatMap(r => r.reasons.filter(x => !x.startsWith('（')));
    $('overallWhy').innerHTML = (why.length ? esc(why.join('；')) : worst === 0 ? '已取得的資料都在門檻內' : '') +
      (missing.length ? `<br>無法取得：${esc(missing.join('、'))}，請自行確認` : '');
    maybeNotify(worst, why);
    lastOverall = worst;
  }
  $('lastUpdate').textContent = '最後更新：' + fmtTime(new Date());
  $('refresh').disabled = false; $('refresh').textContent = '重新整理';
}

async function maybeNotify(level, why) {
  if (lastOverall === null || level <= lastOverall) return;
  if (navigator.vibrate) navigator.vibrate(level === 2 ? [400, 150, 400, 150, 400] : [300]);
  if (!S.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
  const title = `海棠島水情：${LEVEL_TEXT[level]}`;
  const body = why.join('；') || '燈號變差，請查看';
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification(title, { body, icon: 'icons/icon-192.png', tag: 'haitang-status', renotify: true });
    else new Notification(title, { body });
  } catch (e) {}
}

/* ---------- 設定表單 ---------- */
function fillForm() {
  const f = $('settingsForm');
  for (const el of f.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') el.checked = !!S[el.name]; else el.value = S[el.name] ?? '';
  }
  $('locNote').textContent = S.locConfirmed ? '已校正為你設定的位置' : '目前是約略的明德水庫位置，尚未校正。請到湖邊按下方按鈕。';
}
$('settingsForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target; const old = { lat: S.lat, lon: S.lon };
  for (const el of f.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') S[el.name] = el.checked;
    else if (el.name === 'cwaKey') S.cwaKey = el.value.trim();
    else S[el.name] = el.value.trim() === '' ? '' : (num(el.value) ?? S[el.name]);
  }
  if (num(S.lat) === null || num(S.lon) === null) { S.lat = DEFAULTS.lat; S.lon = DEFAULTS.lon; }
  if (S.lat !== old.lat || S.lon !== old.lon) S.locConfirmed = true;
  if (S.notify && 'Notification' in window && Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch (e) {}
  }
  saveSettings(); fillForm(); refresh();
});
$('resetDefaults').addEventListener('click', () => {
  for (const k of THRESHOLD_KEYS) S[k] = DEFAULTS[k];
  saveSettings(); fillForm(); refresh();
});
$('useGeo').addEventListener('click', () => {
  if (!navigator.geolocation) { alert('這支手機不支援定位'); return; }
  navigator.geolocation.getCurrentPosition(p => {
    S.lat = Number(p.coords.latitude.toFixed(5)); S.lon = Number(p.coords.longitude.toFixed(5)); S.locConfirmed = true;
    saveSettings(); fillForm(); refresh();
  }, e => alert('無法取得位置：' + e.message), { enableHighAccuracy: true, timeout: 15000 });
});
$('refresh').addEventListener('click', refresh);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); punchReminder(); } });

/* ---------- 打卡提醒：這支手機登入過打卡頁，就在首頁提醒還沒打卡 ---------- */
async function punchReminder() {
  const bar = $('punchBar');
  let p = {};
  try { p = JSON.parse(localStorage.getItem('haitang-punch') || '{}'); } catch (e) {}
  if (!p.api || !p.name || !p.pin) return;
  try {
    const r = await (await fetch(p.api, { method: 'POST', body: JSON.stringify({ action: 'status', name: p.name, pin: p.pin }) })).json();
    if (!r.ok) return;
    const done = r.recs.some(x => x['日期'] === r.today && x['下班']);
    const miss = r.missing.length ? '有 ' + r.missing.length + ' 天忘了打下班卡' : '';
    if (miss && (r.current || done)) { bar.className = 'punchbar todo'; bar.textContent = '⚠ ' + miss + '，點這裡補登 ›'; }
    else if (miss) { bar.className = 'punchbar todo'; bar.textContent = '⚠ ' + (r.hasSched && !r.shift ? '' : '今天還沒打上班卡，另') + miss + ' ›'; }
    else if (r.current) { bar.className = 'punchbar on'; bar.textContent = '上班中（' + r.current['上班'].slice(11, 16) + ' 打卡），下班記得打卡 ›'; }
    else if (done) { bar.className = 'punchbar'; bar.textContent = '今天已下班打卡 ›'; }
    else if (r.hasSched && !r.shift) { bar.className = 'punchbar'; bar.textContent = '今天沒有排班｜員工打卡 ›'; }
    else { bar.className = 'punchbar todo'; bar.textContent = '⚠ ' + r.name + '，今天' + (r.shift ? '排 ' + r.shift.in + ' 上班，' : '') + '還沒打上班卡，點這裡打卡 ›'; }
  } catch (e) { /* 連不上就維持一般連結，不顯示猜測的狀態 */ }
}
punchReminder();

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
fillForm();
if (!S.cwaKey) $('settings').open = true;
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
