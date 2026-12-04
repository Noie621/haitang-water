// 海棠島打卡後端（Google Apps Script，綁在一份 Google 試算表上）
// 安裝方式見「打卡說明.md」。資料全部存在你自己的試算表，這個檔案裡沒有任何密碼。

var HEAD = {
  '員工': ['姓名', 'PIN', '計薪方式', '金額', '特休天數', '停用'],
  '打卡': ['編號', '姓名', '日期', '上班', '下班', '來源', '補登原因', '狀態', '送出時間'],
  '請假': ['編號', '姓名', '日期', '假別', '天數', '原因', '狀態', '送出時間'],
  '設定': ['項目', '值', '說明']
};
var CONF_DEFAULT = [
  ['管理員PIN', '', '主管查看月結、核准補登用。請改成自己的號碼'],
  ['每日正常工時', '8', '超過這個時數算加班'],
  ['休息扣除門檻小時', '6', '單日工時超過這個時數才扣休息時間'],
  ['休息扣除分鐘', '60', '填 0 就是不扣休息'],
  ['計算加班費', '是', '是：平日加班前 2 小時 ×1.34、之後 ×1.67。否：全部照原時薪'],
  ['事假扣薪比例', '1', '月薪人員：每天扣 月薪÷30 × 這個比例'],
  ['病假扣薪比例', '0.5', '月薪人員：每天扣 月薪÷30 × 這個比例']
];
var LEAVE_TYPES = ['特休', '事假', '病假', '公假', '其他'];
var RE_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
var RE_D = /^\d{4}-\d{2}-\d{2}$/;

// ===== 第一次安裝：在 Apps Script 編輯器選 setup 按「執行」 =====
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone('Asia/Taipei');
  for (var name in HEAD) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@'); // 全部當文字，避免時間、PIN 被自動轉換
    if (sh.getLastRow() === 0) sh.appendRow(HEAD[name]);
    sh.setFrozenRows(1);
  }
  var conf = ss.getSheetByName('設定');
  var have = {};
  rows_('設定').forEach(function (r) { have[r['項目']] = true; });
  CONF_DEFAULT.forEach(function (c) {
    if (have[c[0]]) return;
    var v = c[0] === '管理員PIN' ? String(Math.floor(100000 + Math.random() * 900000)) : c[1];
    conf.appendRow([c[0], v, c[2]]);
  });
}

// ===== 進入點 =====
function doGet() { return out_({ ok: true, msg: '海棠島打卡後端運作中' }); }

function doPost(e) {
  var res;
  try {
    var q = JSON.parse(e.postData.contents);
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { res = handle_(q); } finally { lock.releaseLock(); }
  } catch (err) {
    res = { ok: false, msg: '系統錯誤：' + (err && err.message ? err.message : err) };
  }
  return out_(res);
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function handle_(q) {
  var a = q.action;
  if (a === 'names') return { ok: true, names: activeEmps_().map(function (e) { return e['姓名']; }) };
  if (a.indexOf('admin_') === 0) {
    var pin = String(conf_()['管理員PIN'] || '');
    if (!pin || String(q.adminPin || '') !== pin) return { ok: false, code: 'auth', msg: '管理員 PIN 不正確' };
    if (a === 'admin_month') return adminMonth_(q);
    if (a === 'admin_review') return adminReview_(q);
    return { ok: false, msg: '不認得的動作' };
  }
  var emp = activeEmps_().filter(function (e) { return e['姓名'] === String(q.name || '') && e['PIN'] !== '' && e['PIN'] === String(q.pin || ''); })[0];
  if (!emp) return { ok: false, code: 'auth', msg: '姓名或 PIN 不正確' };
  var r;
  if (a === 'status') r = { ok: true };
  else if (a === 'in') r = punchIn_(emp);
  else if (a === 'out') r = punchOut_(emp);
  else if (a === 'fix') r = fix_(emp, q);
  else if (a === 'leave') r = leave_(emp, q);
  else return { ok: false, msg: '不認得的動作' };
  if (!r.ok) return r;
  var st = status_(emp, q.month);
  st.msg = r.msg || '';
  return st;
}

// ===== 時間與試算表小工具 =====
function tp_(d) { return new Date(d.getTime() + 8 * 3600000).toISOString(); } // 臺灣時間（無日光節約）
function now_() { return tp_(new Date()).slice(0, 16); }
function txt_(v) { return Object.prototype.toString.call(v) === '[object Date]' ? tp_(v).slice(0, 16) : String(v === null || v === undefined ? '' : v).trim(); }
function ms_(dt) { return Date.parse(dt + ':00Z'); }
function mins_(a, b) { return Math.round((ms_(b) - ms_(a)) / 60000); }
function id_() { return now_().replace(/\D/g, '') + '-' + Math.floor(Math.random() * 1e6); }

function rows_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw new Error('找不到「' + name + '」分頁，請先執行 setup');
  var v = sh.getDataRange().getValues(), h = HEAD[name], res = [];
  for (var i = 1; i < v.length; i++) {
    var o = { _row: i + 1 }, empty = true;
    for (var j = 0; j < h.length; j++) { o[h[j]] = txt_(v[i][j]); if (o[h[j]] !== '') empty = false; }
    if (name !== '員工' && name !== '設定') o['日期'] = o['日期'].slice(0, 10);
    if (!empty) res.push(o);
  }
  return res;
}
function append_(name, o) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  var row = HEAD[name].map(function (k) { return o[k] === undefined ? '' : String(o[k]); });
  var n = sh.getLastRow() + 1;
  sh.getRange(n, 1, 1, row.length).setNumberFormat('@').setValues([row]);
}
function update_(name, rowNo, o) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  HEAD[name].forEach(function (k, j) { if (o[k] !== undefined) sh.getRange(rowNo, j + 1).setNumberFormat('@').setValue(String(o[k])); });
}
function conf_() { var c = {}; rows_('設定').forEach(function (r) { c[r['項目']] = r['值']; }); return c; }
function activeEmps_() { return rows_('員工').filter(function (e) { return e['姓名'] && !e['停用']; }); }
function pub_(r) { var o = {}; for (var k in r) if (k !== '_row') o[k] = r[k]; return o; }

// ===== 員工動作 =====
function myOpen_(emp, date) {
  return rows_('打卡').filter(function (r) { return r['姓名'] === emp['姓名'] && r['日期'] === date && r['上班'] && !r['下班'] && r['狀態'] !== '已駁回'; })[0];
}

function punchIn_(emp) {
  var now = now_(), today = now.slice(0, 10);
  if (myOpen_(emp, today)) return { ok: false, msg: '今天已經打過上班卡了' };
  append_('打卡', { '編號': id_(), '姓名': emp['姓名'], '日期': today, '上班': now, '來源': '打卡', '狀態': '正常', '送出時間': now });
  return { ok: true, msg: '上班打卡成功 ' + now.slice(11) };
}

function punchOut_(emp) {
  var now = now_(), open = myOpen_(emp, now.slice(0, 10));
  if (!open) return { ok: false, code: 'no_in', msg: '今天沒有上班打卡紀錄，請用「補登」填上班時間' };
  update_('打卡', open._row, { '下班': now });
  return { ok: true, msg: '下班打卡成功 ' + now.slice(11) };
}

// 補登：忘記打下班（帶編號）、忘記打上班（今天、不填下班）、整天忘記（上下班都填）
function fix_(emp, q) {
  var now = now_(), today = now.slice(0, 10);
  var reason = String(q.reason || '').trim().slice(0, 200);
  if (!reason) return { ok: false, msg: '請填寫補登原因' };
  if (q.id) {
    var rec = rows_('打卡').filter(function (r) { return r['編號'] === String(q.id) && r['姓名'] === emp['姓名']; })[0];
    if (!rec || rec['下班'] || rec['狀態'] === '已駁回') return { ok: false, msg: '找不到這筆未下班的紀錄' };
    if (!RE_DT.test(q.out) || q.out > now) return { ok: false, msg: '下班時間格式不對，或晚於現在' };
    var m = mins_(rec['上班'], q.out);
    if (m <= 0 || m > 24 * 60) return { ok: false, msg: '下班時間要晚於上班時間，且不超過 24 小時' };
    update_('打卡', rec._row, { '下班': q.out, '來源': '補登下班', '補登原因': reason, '狀態': '待核', '送出時間': now });
    return { ok: true, msg: '已送出補登，等主管核准' };
  }
  if (!RE_D.test(q.date) || q.date > today) return { ok: false, msg: '日期不對，不能補登未來的日期' };
  if (!RE_DT.test(q.in) || q.in.slice(0, 10) !== q.date || q.in > now) return { ok: false, msg: '上班時間不對，或晚於現在' };
  var o = { '編號': id_(), '姓名': emp['姓名'], '日期': q.date, '上班': q.in, '來源': '補登', '補登原因': reason, '狀態': '待核', '送出時間': now };
  if (q.out) {
    if (!RE_DT.test(q.out) || q.out > now) return { ok: false, msg: '下班時間不對，或晚於現在' };
    var m2 = mins_(q.in, q.out);
    if (m2 <= 0 || m2 > 24 * 60) return { ok: false, msg: '下班時間要晚於上班時間，且不超過 24 小時' };
    o['下班'] = q.out;
  } else {
    if (q.date !== today) return { ok: false, msg: '補登過去的日期，上班和下班時間都要填' };
    if (myOpen_(emp, today)) return { ok: false, msg: '今天已經有上班紀錄了' };
    o['來源'] = '補登上班';
  }
  append_('打卡', o);
  return { ok: true, msg: '已送出補登，等主管核准' };
}

function leave_(emp, q) {
  var now = now_();
  var reason = String(q.reason || '').trim().slice(0, 200);
  var days = Number(q.days);
  var to = q.dateTo || q.date;
  if (!RE_D.test(q.date) || !RE_D.test(to) || to < q.date) return { ok: false, msg: '請假日期不對' };
  if (LEAVE_TYPES.indexOf(q.type) < 0) return { ok: false, msg: '請選擇假別' };
  if (days !== 0.5 && days !== 1) return { ok: false, msg: '每天只能請半天或一天' };
  var n = Math.round((Date.parse(to) - Date.parse(q.date)) / 86400000) + 1;
  if (n > 31) return { ok: false, msg: '一次最多請 31 天' };
  if (n > 1 && days !== 1) return { ok: false, msg: '連續多天請假只能每天請一天' };
  var mine = rows_('請假').filter(function (r) { return r['姓名'] === emp['姓名'] && r['狀態'] !== '已駁回'; });
  for (var i = 0; i < n; i++) {
    var d = new Date(Date.parse(q.date) + i * 86400000).toISOString().slice(0, 10);
    var used = 0;
    mine.forEach(function (r) { if (r['日期'] === d) used += Number(r['天數']) || 0; });
    if (used + days > 1) return { ok: false, msg: d + ' 已經有請假紀錄了' };
  }
  for (var k = 0; k < n; k++) {
    var d2 = new Date(Date.parse(q.date) + k * 86400000).toISOString().slice(0, 10);
    append_('請假', { '編號': id_(), '姓名': emp['姓名'], '日期': d2, '假別': q.type, '天數': days, '原因': reason, '狀態': '待核', '送出時間': now });
  }
  return { ok: true, msg: '已送出請假申請，等主管核准' };
}

function status_(emp, month) {
  var now = now_(), today = now.slice(0, 10);
  if (!/^\d{4}-\d{2}$/.test(month || '')) month = today.slice(0, 7);
  var name = emp['姓名'];
  var punches = rows_('打卡').filter(function (r) { return r['姓名'] === name; });
  var leaves = rows_('請假').filter(function (r) { return r['姓名'] === name; });
  return {
    ok: true, name: name, now: now, today: today, month: month,
    current: punches.filter(function (r) { return r['日期'] === today && r['上班'] && !r['下班'] && r['狀態'] !== '已駁回'; }).map(pub_)[0] || null,
    missing: punches.filter(function (r) { return r['上班'] && !r['下班'] && r['日期'] < today && r['狀態'] !== '已駁回'; }).map(pub_),
    recs: punches.filter(function (r) { return r['日期'].slice(0, 7) === month; }).map(pub_),
    leaves: leaves.filter(function (r) { return r['日期'].slice(0, 7) === month || r['日期'] >= today; }).map(pub_),
    sum: summarize_(month, [emp], punches, leaves, conf_(), today)[0]
  };
}

// ===== 主管動作 =====
function adminMonth_(q) {
  var today = now_().slice(0, 10);
  var month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : today.slice(0, 7);
  var punches = rows_('打卡'), leaves = rows_('請假'), emps = rows_('員工').filter(function (e) { return e['姓名']; });
  return {
    ok: true, month: month, today: today,
    sum: summarize_(month, emps, punches, leaves, conf_(), today),
    pendingPunch: punches.filter(function (r) { return r['狀態'] === '待核'; }).map(pub_),
    pendingLeave: leaves.filter(function (r) { return r['狀態'] === '待核'; }).map(pub_),
    recs: punches.filter(function (r) { return r['日期'].slice(0, 7) === month; }).map(pub_),
    leaves: leaves.filter(function (r) { return r['日期'].slice(0, 7) === month; }).map(pub_)
  };
}

function adminReview_(q) {
  var sheet = q.kind === 'leave' ? '請假' : '打卡';
  var rec = rows_(sheet).filter(function (r) { return r['編號'] === String(q.id); })[0];
  if (!rec) return { ok: false, msg: '找不到這筆紀錄' };
  var ch = { '狀態': q.approve ? '已核准' : '已駁回' };
  if (sheet === '打卡' && q.approve && (q.in || q.out)) { // 主管改時間後核准
    var i = q.in || rec['上班'], o = q.out || rec['下班'];
    if (!RE_DT.test(i) || (o && !RE_DT.test(o)) || (o && mins_(i, o) <= 0)) return { ok: false, msg: '時間不對' };
    ch['上班'] = i; ch['下班'] = o; ch['日期'] = i.slice(0, 10); ch['來源'] = '主管修改';
  }
  update_(sheet, rec._row, ch);
  var r = adminMonth_(q);
  r.msg = q.approve ? '已核准' : '已駁回';
  return r;
}

// ===== 工時、薪資、休假試算 =====
function summarize_(month, emps, punches, leaves, conf, today) {
  var std = (Number(conf['每日正常工時']) || 8) * 60;
  var brkOver = (Number(conf['休息扣除門檻小時']) || 0) * 60;
  var brk = Number(conf['休息扣除分鐘']) || 0;
  var ot = conf['計算加班費'] !== '否';
  var year = month.slice(0, 4);
  return emps.map(function (e) {
    var name = e['姓名'], monthly = e['計薪方式'] === '月薪', amount = Number(e['金額']) || 0;
    var byDay = {}, pendingMin = 0, issues = [], pendingCnt = 0;
    punches.forEach(function (r) {
      if (r['姓名'] !== name || r['狀態'] === '已駁回') return;
      if (r['上班'] && !r['下班'] && r['日期'] < today) issues.push(r['日期'] + ' 沒有下班紀錄');
      if (r['日期'].slice(0, 7) !== month || !r['下班']) { if (r['狀態'] === '待核' && r['日期'].slice(0, 7) === month) pendingCnt++; return; }
      var m = mins_(r['上班'], r['下班']);
      if (r['狀態'] === '待核') { pendingMin += m; pendingCnt++; return; }
      byDay[r['日期']] = (byDay[r['日期']] || 0) + m;
    });
    var norm = 0, ot1 = 0, ot2 = 0, days = 0;
    for (var d in byDay) {
      var m = byDay[d];
      if (brk > 0 && m > brkOver) m = Math.max(0, m - brk);
      days++;
      var n = Math.min(m, std), o = m - n;
      norm += n; ot1 += Math.min(o, 120); ot2 += Math.max(0, o - 120);
    }
    var lv = {}, annualUsed = 0, lvPending = 0;
    leaves.forEach(function (r) {
      if (r['姓名'] !== name || r['狀態'] === '已駁回') return;
      var n = Number(r['天數']) || 0;
      if (r['狀態'] === '待核') { if (r['日期'].slice(0, 7) === month) lvPending += n; return; }
      if (r['假別'] === '特休' && r['日期'].slice(0, 4) === year) annualUsed += n;
      if (r['日期'].slice(0, 7) === month) lv[r['假別']] = (lv[r['假別']] || 0) + n;
    });
    if (pendingCnt) issues.push(pendingCnt + ' 筆補登待核准（未計入薪資）');
    if (lvPending) issues.push(lvPending + ' 天請假待核准');
    var hr = monthly ? amount / 240 : amount;
    var otPay = ot ? (ot1 / 60) * hr * 1.34 + (ot2 / 60) * hr * 1.67 : (monthly ? 0 : ((ot1 + ot2) / 60) * hr);
    var deduct = 0, base;
    if (monthly) {
      base = amount;
      deduct = (amount / 30) * ((lv['事假'] || 0) * (Number(conf['事假扣薪比例']) || 0) + (lv['病假'] || 0) * (Number(conf['病假扣薪比例']) || 0));
    } else {
      base = (norm / 60) * hr;
    }
    var quota = Number(e['特休天數']) || 0;
    return {
      name: name, type: monthly ? '月薪' : '時薪', amount: amount, days: days,
      normMin: norm, ot1Min: ot1, ot2Min: ot2, pendingMin: pendingMin,
      base: Math.round(base), otPay: Math.round(otPay), deduct: Math.round(deduct), pay: Math.round(base + otPay - deduct),
      leave: lv, annualQuota: quota, annualUsed: annualUsed, annualLeft: quota - annualUsed, issues: issues
    };
  });
}
