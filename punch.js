/* 海棠島員工打卡 — 前端。資料存在主管的 Google 試算表，這支手機只記住後端網址、姓名和 PIN */
'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const KEY = 'haitang-punch';
let P = load();
let ST = null;       // 員工狀態
let AD = null;       // 主管月結資料
let adminPin = '';   // 只放記憶體，不存手機
let busy = false;

function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) {} }

function okApi(u) { return /^https:\/\/script\.google(usercontent)?\.com\//.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(u); }

function say(text, good) {
  const m = $('msg');
  m.textContent = text || '';
  m.className = text ? (good ? 'ok' : 'bad') : '';
  if (text) { clearTimeout(say.t); say.t = setTimeout(() => { m.className = ''; }, good ? 5000 : 9000); }
}

async function api(body) {
  // 用 text/plain 送 JSON，Apps Script 才不會被瀏覽器的跨網域預檢擋下
  const r = await fetch(P.api, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' });
  if (!r.ok) throw new Error('後端回應 ' + r.status);
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { throw new Error('後端回應不是預期格式，請主管確認部署設定為「所有人」可存取'); }
}

async function call(body, btn) {
  if (busy) return null;
  busy = true;
  if (btn) btn.disabled = true;
  try {
    const r = await api(body);
    if (!r.ok) say(r.msg || '失敗', false);
    else if (r.msg) say(r.msg, true);
    else say('');
    return r;
  } catch (e) {
    say('連線失敗，這次沒有送出：' + e.message, false);
    return null;
  } finally {
    busy = false;
    if (btn) btn.disabled = false;
  }
}

function show(view) {
  for (const v of ['setup', 'login', 'me', 'admin']) $('v-' + v).hidden = v !== view;
}

const hm = (dt) => dt ? dt.slice(11, 16) : '';
const md = (d) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const wd = (d) => WD[new Date(d + 'T00:00:00Z').getUTCDay()];
function dur(min) { const h = Math.floor(min / 60), m = min % 60; return h + ' 小時' + (m ? ' ' + m + ' 分' : ''); }
const hrs = (min) => (min / 60).toFixed(2);
const money = (n) => '$' + Number(n).toLocaleString('en-US');
function minsBetween(a, b) { return Math.round((Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 60000); }
function chip(s) {
  const c = s === '正常' || s === '已核准' ? 'c-ok' : s === '待核' ? 'c-wait' : s === '已駁回' ? 'c-no' : 'c-na';
  return `<span class="chip ${c}">${esc(s)}</span>`;
}

/* ---------- 啟動 ---------- */
async function boot() {
  const q = new URLSearchParams(location.search);
  const u = q.get('api');
  if (u && okApi(u)) {
    if (P.api !== u) { P = { api: u }; }
    save();
    history.replaceState(null, '', location.pathname);
  }
  if (!P.api) { show('setup'); return; }
  if (P.name && P.pin) return refresh();
  return showLogin();
}

async function showLogin() {
  show('login');
  const r = await call({ action: 'names' });
  const sel = $('loginName');
  if (!r || !r.ok) { sel.innerHTML = ''; return; }
  if (!r.names.length) { say('試算表「員工」分頁還沒有人，請主管先新增員工', false); }
  sel.innerHTML = r.names.map(n => `<option>${esc(n)}</option>`).join('');
}

async function refresh(month) {
  const r = await call({ action: 'status', name: P.name, pin: P.pin, month: month || (ST && ST.month) });
  if (!r) { if (!ST) { show('me'); $('clockS').textContent = '無法連線，請檢查網路後重新整理'; } return; }
  if (!r.ok) { if (r.code === 'auth') { delete P.pin; save(); showLogin(); } return; }
  ST = r; renderMe();
}

/* ---------- 員工畫面 ---------- */
function renderMe() {
  show('me');
  const s = ST, c = s.current;
  $('meName').textContent = s.name + '　' + md(s.today) + '（' + wd(s.today) + '）' + (s.shift ? '　班表 ' + s.shift.in + '–' + s.shift.out : s.hasSched ? '　今天沒有排班' : '');
  const btn = $('punchBtn');
  if (c) {
    $('clockS').innerHTML = '上班中，' + hm(c['上班']) + ' 開始' + (c['狀態'] === '待核' ? '（補登待核）' : '');
    btn.textContent = '下班打卡'; btn.className = 'out';
  } else {
    const done = s.recs.filter(r => r['日期'] === s.today && r['下班']);
    $('clockS').textContent = done.length ? '今天已下班（' + done.map(r => hm(r['上班']) + '–' + hm(r['下班'])).join('、') + '）' : '今天還沒打上班卡';
    btn.textContent = '上班打卡'; btn.className = 'in';
  }

  $('missing').innerHTML = s.missing.map(r => `
    <div class="alert">
      <b>${md(r['日期'])}（${wd(r['日期'])}）忘了打下班卡</b>
      <div class="note">上班 ${hm(r['上班'])}。請補上實際下班時間：</div>
      <div class="two">
        <label>下班時間 <input type="time" data-miss-out="${esc(r['編號'])}"></label>
        <label>原因 <input data-miss-why="${esc(r['編號'])}" maxlength="200" value="忘記打下班卡"></label>
      </div>
      <button class="primary" data-miss="${esc(r['編號'])}" data-in="${esc(r['上班'])}">送出</button>
    </div>`).join('');

  const m = s.sum, lv = Object.entries(m.leave).map(([k, v]) => k + ' ' + v + ' 天').join('、') || '無';
  const isThisMonth = s.month === s.today.slice(0, 7);
  $('sumCard').innerHTML = `
    <h2>${Number(s.month.slice(5))} 月${isThisMonth ? '累計' : '結算'}（${esc(m.type)}）</h2>
    <div class="row"><span class="k">出勤</span><span class="v">${m.days} 天${m.schedDays ? '（本月排班 ' + m.schedDays + ' 天）' : ''}</span></div>
    <div class="row"><span class="k">工時</span><span class="v">${dur(m.normMin + m.ot1Min + m.ot2Min)}${m.ot1Min + m.ot2Min ? '（含加班 ' + dur(m.ot1Min + m.ot2Min) + '）' : ''}</span></div>
    ${m.pendingMin ? `<div class="row"><span class="k">待核准工時</span><span class="v c-wait">${dur(m.pendingMin)}</span></div>` : ''}
    <div class="row"><span class="k">薪資試算</span><span class="v">${money(m.pay)}</span></div>
    <div class="row"><span class="k">本月請假</span><span class="v">${esc(lv)}</span></div>
    <div class="row"><span class="k">特休</span><span class="v">已用 ${m.annualUsed} 天，剩 ${m.annualLeft} 天<span class="note">（${esc(m.annualTo.slice(0, 10))} 前）</span></span></div>
    ${m.issues.map(i => `<div class="note c-wait">⚠ ${esc(i)}</div>`).join('')}
    <div class="note">薪資為試算，未含勞健保等扣款，實際以主管結算為準。</div>`;

  $('meMonth').value = s.month;
  const recs = s.recs.slice().sort((a, b) => (b['上班'] > a['上班'] ? 1 : -1));
  $('recs').innerHTML = recs.length ? recs.map(r => `
    <div class="rec">
      <b>${md(r['日期'])}（${wd(r['日期'])}）</b> ${hm(r['上班'])} – ${r['下班'] ? hm(r['下班']) : '<span class="c-wait">未下班</span>'}
      ${r['下班'] ? '<span class="note">' + dur(minsBetween(r['上班'], r['下班'])) + '</span>' : ''} ${chip(r['狀態'])}
      ${r['來源'] !== '打卡' ? `<div class="why">${esc(r['來源'])}${r['補登原因'] ? '：' + esc(r['補登原因']) : ''}</div>` : ''}
    </div>`).join('') : '<div class="note">這個月還沒有紀錄</div>';

  $('lvCard').hidden = !s.leaves.length;
  $('lvs').innerHTML = s.leaves.slice().sort((a, b) => (b['日期'] > a['日期'] ? 1 : -1)).map(r => `
    <div class="rec"><b>${md(r['日期'])}（${wd(r['日期'])}）</b> ${esc(r['假別'])} ${esc(r['天數'])} 天 ${chip(r['狀態'])}
    ${r['原因'] ? `<div class="why">${esc(r['原因'])}</div>` : ''}</div>`).join('');

  for (const id of ['fixDate', 'lvFrom', 'lvTo']) if (!$(id).value) $(id).value = s.today;
  $('fixDate').max = s.today;
}

function tick() {
  $('clockT').textContent = new Date().toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false });
}

async function punch() {
  if (!ST) return refresh();
  const out = !!ST.current;
  if (out && !confirm('確定要打下班卡嗎？')) return;
  const r = await call({ action: out ? 'out' : 'in', name: P.name, pin: P.pin }, $('punchBtn'));
  if (r && r.ok) { ST = r; renderMe(); }
  else if (r && r.code === 'no_in') { $('fixBox').open = true; $('fixBox').scrollIntoView({ behavior: 'smooth' }); }
  else if (r) refresh();
}

async function sendFix() {
  const d = $('fixDate').value, i = $('fixIn').value, o = $('fixOut').value;
  if (!d || !i) return say('請填日期和上班時間', false);
  const r = await call({ action: 'fix', name: P.name, pin: P.pin, date: d, in: d + 'T' + i, out: o ? d + 'T' + o : '', reason: $('fixReason').value, month: d.slice(0, 7) }, $('fixSend'));
  if (r && r.ok) { ST = r; $('fixIn').value = $('fixOut').value = $('fixReason').value = ''; $('fixBox').open = false; renderMe(); }
}

async function sendMissing(btn) {
  const id = btn.dataset.miss, inAt = btn.dataset.in;
  const t = document.querySelector(`[data-miss-out="${CSS.escape(id)}"]`).value;
  const why = document.querySelector(`[data-miss-why="${CSS.escape(id)}"]`).value;
  if (!t) return say('請填下班時間', false);
  let out = inAt.slice(0, 10) + 'T' + t;
  if (out <= inAt) { // 下班時間比上班早，視為跨到隔天
    out = new Date(Date.parse(inAt.slice(0, 10) + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) + 'T' + t;
  }
  const r = await call({ action: 'fix', name: P.name, pin: P.pin, id, out, reason: why }, btn);
  if (r && r.ok) { ST = r; renderMe(); }
}

async function sendLeave() {
  const r = await call({ action: 'leave', name: P.name, pin: P.pin, date: $('lvFrom').value, dateTo: $('lvTo').value || $('lvFrom').value, type: $('lvType').value, days: Number($('lvDays').value), reason: $('lvReason').value }, $('lvSend'));
  if (r && r.ok) { ST = r; $('lvReason').value = ''; $('leaveBox').open = false; renderMe(); }
}

/* ---------- 主管畫面 ---------- */
async function adminLoad(extra, btn) {
  const r = await call(Object.assign({ action: 'admin_month', adminPin, month: AD ? AD.month : undefined }, extra || {}), btn);
  if (!r) return;
  if (!r.ok) { if (r.code === 'auth') { adminPin = ''; $('adminBody').hidden = true; $('adminLogin').hidden = false; } return; }
  AD = r; renderAdmin();
}

function renderAdmin() {
  $('adminLogin').hidden = true; $('adminBody').hidden = false;
  $('adMonth').value = AD.month;
  const pp = AD.pendingPunch.map(r => `
    <div class="rec">
      <b>${esc(r['姓名'])}</b>　${md(r['日期'])}（${wd(r['日期'])}）${chip(r['來源'])}
      <div class="why">原因：${esc(r['補登原因'])}</div>
      <div class="two">
        <label>上班 <input type="time" data-pin="${esc(r['編號'])}" value="${hm(r['上班'])}"></label>
        <label>下班 <input type="time" data-pout="${esc(r['編號'])}" value="${hm(r['下班'])}"></label>
      </div>
      <div class="btns">
        <button class="primary" data-rev="punch" data-id="${esc(r['編號'])}" data-in="${esc(r['上班'])}" data-out="${esc(r['下班'])}" data-ok="1">核准</button>
        <button class="danger" data-rev="punch" data-id="${esc(r['編號'])}">駁回</button>
      </div>
    </div>`).join('');
  const pl = AD.pendingLeave.map(r => `
    <div class="rec">
      <b>${esc(r['姓名'])}</b>　${md(r['日期'])}（${wd(r['日期'])}）請${esc(r['假別'])} ${esc(r['天數'])} 天
      ${r['原因'] ? `<div class="why">原因：${esc(r['原因'])}</div>` : ''}
      <div class="btns">
        <button class="primary" data-rev="leave" data-id="${esc(r['編號'])}" data-ok="1">核准</button>
        <button class="danger" data-rev="leave" data-id="${esc(r['編號'])}">駁回</button>
      </div>
    </div>`).join('');
  $('pending').innerHTML = (pp + pl) || '<div class="note">目前沒有待核准的補登或請假</div>';

  $('schedNote').textContent = AD.schedNote || '';
  $('sumTable').innerHTML = '<tr><th>姓名</th><th>計薪</th><th>排班天</th><th>出勤天</th><th>缺勤</th><th>正常時數</th><th>加班時數</th><th>請假</th><th>特休剩</th><th>薪資試算</th><th style="text-align:left">要注意</th></tr>' +
    AD.sum.map(m => `<tr>
      <td>${esc(m.name)}</td><td>${esc(m.type)} ${money(m.amount)}</td><td>${m.schedDays}</td><td>${m.days}</td><td>${m.absent || ''}</td>
      <td>${hrs(m.normMin)}</td><td>${hrs(m.ot1Min + m.ot2Min)}</td>
      <td>${esc(Object.entries(m.leave).map(([k, v]) => k + v).join(' ') || '–')}</td>
      <td>${m.annualLeft}</td><td><b>${money(m.pay)}</b></td>
      <td class="issue">${m.issues.map(esc).join('<br>') || ''}</td></tr>`).join('');
}

async function review(btn) {
  const ok = !!btn.dataset.ok, id = btn.dataset.id, kind = btn.dataset.rev;
  if (!ok && !confirm('確定要駁回嗎？')) return;
  const body = { action: 'admin_review', kind, id, approve: ok };
  if (ok && kind === 'punch') { // 主管若改了時間，就用改過的時間核准
    const i0 = btn.dataset.in, o0 = btn.dataset.out, d = i0.slice(0, 10);
    const i = document.querySelector(`[data-pin="${CSS.escape(id)}"]`).value;
    const o = document.querySelector(`[data-pout="${CSS.escape(id)}"]`).value;
    const ni = i ? d + 'T' + i : i0;
    let no = o ? (o0 ? o0.slice(0, 10) : d) + 'T' + o : o0;
    if (ni !== i0 || no !== o0) { body.in = ni; body.out = no; }
  }
  await adminLoad(body, btn);
}

function csv(name, rows) {
  const text = '﻿' + rows.map(r => r.map(c => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- 事件 ---------- */
$('saveApi').addEventListener('click', () => {
  const u = $('apiUrl').value.trim();
  if (!okApi(u)) return say('網址要是 https://script.google.com/macros/s/…/exec', false);
  P = { api: u }; save(); showLogin();
});
$('doLogin').addEventListener('click', async () => {
  const name = $('loginName').value, pin = $('loginPin').value.trim();
  if (!name || !pin) return say('請選姓名並輸入 PIN', false);
  const r = await call({ action: 'status', name, pin }, $('doLogin'));
  if (r && r.ok) { P.name = name; P.pin = pin; save(); $('loginPin').value = ''; ST = r; renderMe(); }
});
$('logout').addEventListener('click', () => { if (!confirm('確定要登出嗎？')) return; delete P.name; delete P.pin; save(); ST = null; showLogin(); });
$('punchBtn').addEventListener('click', punch);
$('fixSend').addEventListener('click', sendFix);
$('lvSend').addEventListener('click', sendLeave);
$('lvFrom').addEventListener('change', () => { if ($('lvTo').value < $('lvFrom').value) $('lvTo').value = $('lvFrom').value; });
$('meMonth').addEventListener('change', e => { if (e.target.value) refresh(e.target.value); });
$('missing').addEventListener('click', e => { const b = e.target.closest('[data-miss]'); if (b) sendMissing(b); });
$('toAdmin').addEventListener('click', () => { show('admin'); $('adminLogin').hidden = !!adminPin; $('adminBody').hidden = !adminPin; if (adminPin) adminLoad(); });
$('adminBack').addEventListener('click', () => (P.name && P.pin ? (ST ? renderMe() : refresh()) : showLogin()));
$('adminGo').addEventListener('click', () => { adminPin = $('adminPin').value.trim(); $('adminPin').value = ''; adminLoad(null, $('adminGo')); });
$('adminOut').addEventListener('click', () => { adminPin = ''; AD = null; $('adminBody').hidden = true; $('adminLogin').hidden = false; P.name && P.pin ? refresh() : showLogin(); });
$('adMonth').addEventListener('change', e => { if (e.target.value) adminLoad({ month: e.target.value }); });
$('pending').addEventListener('click', e => { const b = e.target.closest('[data-rev]'); if (b) review(b); });
$('csvSum').addEventListener('click', () => {
  if (!AD) return;
  csv('payroll_' + AD.month + '.csv', [['姓名', '計薪方式', '金額', '排班天數', '缺勤天數', '出勤天數', '正常時數', '加班時數(前2小時)', '加班時數(之後)', '待核時數', '本薪', '加班費', '請假扣薪', '薪資試算', '特休', '補休', '事假', '病假', '公假', '其他', '特休剩餘', '要注意']]
    .concat(AD.sum.map(m => [m.name, m.type, m.amount, m.schedDays, m.absent, m.days, hrs(m.normMin), hrs(m.ot1Min), hrs(m.ot2Min), hrs(m.pendingMin), m.base, m.otPay, m.deduct, m.pay,
      m.leave['特休'] || 0, m.leave['補休'] || 0, m.leave['事假'] || 0, m.leave['病假'] || 0, m.leave['公假'] || 0, m.leave['其他'] || 0, m.annualLeft, m.issues.join('；')])));
});
$('csvRecs').addEventListener('click', () => {
  if (!AD) return;
  csv('punches_' + AD.month + '.csv', [['姓名', '日期', '上班', '下班', '時數', '來源', '補登原因', '狀態']]
    .concat(AD.recs.slice().sort((a, b) => (a['姓名'] + a['上班'] > b['姓名'] + b['上班'] ? 1 : -1))
      .map(r => [r['姓名'], r['日期'], hm(r['上班']), hm(r['下班']), r['下班'] ? hrs(minsBetween(r['上班'], r['下班'])) : '', r['來源'], r['補登原因'], r['狀態']])));
});
$('copyLink').addEventListener('click', async () => {
  const link = location.origin + location.pathname + '?api=' + encodeURIComponent(P.api);
  try { await navigator.clipboard.writeText(link); say('已複製，貼到 LINE 群組給員工就可以', true); }
  catch (e) { prompt('複製這個連結傳給員工：', link); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && P.api && P.name && P.pin && !$('v-me').hidden) refresh(); });

tick(); setInterval(tick, 10000);
boot();
