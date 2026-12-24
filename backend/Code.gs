// 海棠島打卡後端（Google Apps Script，綁在一份 Google 試算表上）
// 安裝方式見「打卡說明.md」。資料全部存在你自己的試算表，這個檔案裡沒有任何密碼。

var HEAD = {
  '員工': ['姓名', 'PIN', '計薪方式', '金額', '特休天數', '停用', 'LINE', '到職日'],
  '打卡': ['編號', '姓名', '日期', '上班', '下班', '來源', '補登原因', '狀態', '送出時間'],
  '請假': ['編號', '姓名', '日期', '假別', '天數', '原因', '狀態', '送出時間'],
  '設定': ['項目', '值', '說明'],
  '調整': ['編號', '姓名', '月份', '項目', '金額', '備註', '建立時間'],
  '修改紀錄': ['時間', '對象', '類別', '動作', '修改前', '修改後', '原因', '主管'],
  '管理員': ['姓名', 'PIN', '停用', 'LINE', '備註'],
  '調休': ['編號', '姓名', '上班日改休', '休假日改上班', '班別', '原因', '狀態', '送出時間'],
  '假別': ['假別', '給薪比例', '每年上限天數', '說明']
};
var CONF_DEFAULT = [
  ['管理員PIN', '', '總管理員備用。請用試算表選單「打卡 → 設定總管理員 PIN」設定，不要直接打在格子裡'],
  ['加班起算時間', '17:00', '這個時間以後的工時算加班（例如 17:00）。留空就改用「每日正常工時」'],
  ['每日正常工時', '8', '「加班起算時間」留空時才用：單日工時超過這個時數算加班'],
  ['休息扣除門檻小時', '6', '單日工時超過這個時數才扣休息時間'],
  ['休息扣除分鐘', '0', '午休有給薪所以填 0（不扣）。若改成不給薪，填要扣的分鐘數'],
  ['計算加班費', '是', '是：平日加班前 2 小時 ×1.34、之後 ×1.67。否：全部照原時薪'],
  ['時薪人員有薪假每天時數', '7.5', '時薪人員請有薪假（特休、婚假、喪假…）時，一天以幾小時的工資計算'],
  ['班表預設時間', '9:00-16:30', '班表格子只畫 ◎（上班）沒寫時間時，用這個時間來提醒打卡'],
  ['LINE權杖', '', '要用 LINE 打卡才填：LINE 官方帳號 Messaging API 的 Channel access token'],
  ['LINE網址密鑰', '', '自動產生，接在 Webhook 網址後面（?k=…），不要外流'],
  ['LINE下班提醒幾點', '16:35', '當天沒排班卻有打上班卡的人：到這個時間還沒打下班卡就用 LINE 提醒補打卡（可寫 16:35 或 19）。留空就不提醒'],
  ['下班後幾分鐘提醒', '5', '有排班的人：班表下班時間過幾分鐘還沒打下班卡，就用 LINE 提醒補打卡（16:30 下班、填 5 → 16:35 提醒）'],
  ['打卡頁網址', 'https://noie621.github.io/haitang-water/punch.html', 'LINE 訊息裡附的連結。請貼主管入口「複製員工打卡連結」複製到的完整網址（含 ?api=…）']
];
// 假別預設值（依勞基法、勞工請假規則、性別平等工作法）。安裝後在「假別」分頁可以改給薪比例和上限
var LEAVE_DEFAULT = [
  ['特休', '1', '', '天數依到職日自動計算（勞基法第 38 條），工資照給'],
  ['補休', '1', '', '加班換補休，工資照給'],
  ['事假', '0', '14', '一年 14 日內，不給薪'],
  ['家庭照顧假', '0', '7', '一年 7 日，併入事假計算，不給薪'],
  ['病假', '0.5', '30', '普通傷病假（未住院）一年 30 日內工資折半'],
  ['生理假', '0.5', '12', '每月 1 日，工資折半；全年 3 日內不併入病假，超過的併入病假'],
  ['婚假', '1', '', '8 日，工資照給'],
  ['喪假（父母、養父母、繼父母、配偶）', '1', '', '8 日，工資照給'],
  ['喪假（祖父母、子女、配偶的父母）', '1', '', '6 日，工資照給'],
  ['喪假（曾祖父母、兄弟姊妹、配偶的祖父母）', '1', '', '3 日，工資照給'],
  ['公假', '1', '', '依法令規定，工資照給'],
  ['公傷病假', '1', '', '職業災害醫療期間，工資照給'],
  ['產假', '1', '', '分娩前後 8 週；任職未滿 6 個月者工資減半，請在修正時改用「其他」並註明'],
  ['產檢假', '1', '7', '7 日，工資照給'],
  ['陪產檢及陪產假', '1', '7', '7 日，工資照給'],
  ['其他', '0', '', '請在原因寫清楚；需要給薪可在這張表改比例']
];
function leaveTypes_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('假別'), res = {}, list = [];
  var src = sh ? rows_('假別').map(function (r) { return [r['假別'], r['給薪比例'], r['每年上限天數']]; }) : LEAVE_DEFAULT;
  src.forEach(function (r) {
    if (!r[0] || res[r[0]]) return;
    var ratio = Number(r[1]);
    res[r[0]] = { ratio: isFinite(ratio) && r[1] !== '' ? Math.max(0, Math.min(1, ratio)) : 0, cap: Number(r[2]) || 0 };
    list.push(r[0]);
  });
  if (!res['特休']) { res['特休'] = { ratio: 1, cap: 0 }; list.unshift('特休'); }
  return { map: res, list: list };
}
var RE_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
var RE_D = /^\d{4}-\d{2}-\d{2}$/;

// ===== 第一次安裝：在 Apps Script 編輯器選 setup 按「執行」 =====
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone('Asia/Taipei');
  for (var name in HEAD) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@'); // 全部當文字，避免時間、PIN 被自動轉換
    sh.getRange(1, 1, 1, HEAD[name].length).setValues([HEAD[name]]); // 標題列（舊版升級時補上新欄位）
    sh.setFrozenRows(1);
  }
  var lt = ss.getSheetByName('假別');
  if (lt.getLastRow() <= 1) LEAVE_DEFAULT.forEach(function (r) { append_('假別', { '假別': r[0], '給薪比例': r[1], '每年上限天數': r[2], '說明': r[3] }); });
  var conf = ss.getSheetByName('設定');
  var have = {};
  rows_('設定').forEach(function (r) { have[r['項目']] = true; });
  CONF_DEFAULT.forEach(function (c) {
    if (have[c[0]]) return;
    var v = c[0] === 'LINE網址密鑰' ? Utilities.getUuid().replace(/-/g, '') : c[1];
    append_('設定', { '項目': c[0], '值': v, '說明': c[2] }); // 用 append_ 寫成純文字：appendRow 會把 17:00 轉成時間，讀不回來
  });
  // 每 5 分鐘檢查一次要不要發 LINE 打卡提醒
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'lineRemind') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('lineRemind').timeBased().everyMinutes(5).create();
  var m = now_().slice(0, 7);
  makeSched_(m); makeSched_(nextMonth_(m));
}

// 打開試算表時，選單多一個「打卡」
function onOpen() {
  SpreadsheetApp.getUi().createMenu('打卡').addItem('建立下個月班表', 'menuNextSched').addSeparator()
    .addItem('設定員工 PIN', 'menuPinEmp').addItem('設定主管 PIN', 'menuPinAdmin').addItem('設定總管理員 PIN', 'menuPinBoss').addToUi();
}
function menuNextSched() { makeSched_(nextMonth_(now_().slice(0, 7))); }

// ===== PIN：試算表只存加密後的亂碼，看不回原本的號碼 =====
// 金鑰放在指令碼屬性 pinKey，由「已部署的網頁版」第一次收到請求時產生（doPost）。
// 還沒有金鑰就不加密：onEdit 和定時觸發跑的是剛存檔的程式，若搶在部署前加密，舊的網頁版會認不得 PIN、全員登不進去
var RE_SEAL = /^已加密:([0-9a-f]{16}):[\w-]+=*$/;
var PIN_TRIES = 5, PIN_LOCK_SEC = 600;
var LOCK_MSG = 'PIN 輸錯太多次，請 10 分鐘後再試';
function pinKey_(create) {
  var props = PropertiesService.getScriptProperties(), k = props.getProperty('pinKey');
  if (!k && create) { k = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('pinKey', k); }
  return k || '';
}
function seal_(pin, key, salt) {
  salt = salt || Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  return '已加密:' + salt + ':' + Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(salt + ':' + pin, key, Utilities.Charset.UTF_8));
}
function pinOk_(stored, pin) {
  stored = String(stored || ''); pin = String(pin || '').trim();
  if (!stored || !pin) return false;
  var m = stored.match(RE_SEAL);
  if (!m) return stored === pin; // 還沒加密的舊資料
  var key = pinKey_();
  return !!key && seal_(pin, key, m[1]) === stored;
}
// 把還是明碼的 PIN 換成亂碼
function sealPins_() {
  var key = pinKey_();
  if (!key) return;
  ['員工', '管理員'].forEach(function (name) {
    rowsIf_(name).forEach(function (r) { if (r['PIN'] && !RE_SEAL.test(r['PIN'])) update_(name, r._row, { 'PIN': seal_(r['PIN'], key) }); });
  });
  rowsIf_('設定').forEach(function (r) { if (r['項目'] === '管理員PIN' && r['值'] && !RE_SEAL.test(r['值'])) update_('設定', r._row, { '值': seal_(r['值'], key) }); });
}
// 有人直接把 PIN 打進格子時，馬上換成亂碼（但試算表的編輯記錄仍會留下打進去的號碼，所以要用選單設定）
function onEdit(e) {
  if (e && e.range && /^(員工|管理員|設定)$/.test(e.range.getSheet().getName())) sealPins_();
}
// 輸錯太多次先鎖住。who：員工姓名；主管一律用 '*主管'（主管登入時只有 PIN，分不出是誰）
function pinLocked_(who) { return Number(CacheService.getScriptCache().get('pin|' + who) || 0) >= PIN_TRIES; }
function pinFail_(who) {
  var c = CacheService.getScriptCache(), n = Number(c.get('pin|' + who) || 0) + 1;
  c.put('pin|' + who, String(n), PIN_LOCK_SEC);
  return n >= PIN_TRIES;
}
function pinClear_(who) { CacheService.getScriptCache().remove('pin|' + who); }
// 主管 PIN 有變動（被改、新增主管）就用 LINE 通知。也通知「上次記錄的」主管 LINE，免得有人改 PIN 時順便把 LINE 欄換掉
function pinWatch_(conf) {
  if (!pinKey_()) return;
  var props = PropertiesService.getScriptProperties(), old = null, cur = { pin: {}, line: [] };
  try { old = JSON.parse(props.getProperty('pinWatch') || 'null'); } catch (err) {}
  activeAdmins_().forEach(function (a) { if (a['PIN']) cur.pin[a['姓名']] = a['PIN']; if (a['LINE']) cur.line.push(a['LINE']); });
  if (conf['管理員PIN']) cur.pin['總管理員'] = conf['管理員PIN'];
  if (old && JSON.stringify(old) === JSON.stringify(cur)) return;
  props.setProperty('pinWatch', JSON.stringify(cur));
  if (!old || !conf['LINE權杖']) return; // 第一次只記錄，不通知
  var names = Object.keys(cur.pin).filter(function (n) { return old.pin[n] !== cur.pin[n]; });
  if (!names.length) return;
  var to = old.line.concat(cur.line).filter(function (x, i, l) { return l.indexOf(x) === i; });
  to.forEach(function (id) {
    linePost_('push', { to: id, messages: [lineMsg_('主管 PIN 有變動：' + names.join('、') + '\n如果不是你們改的，請馬上到試算表選單「打卡」重新設定 PIN，並檢查「管理員」分頁。')] }, conf);
  });
}
function menuPinEmp() { menuPin_('員工'); }
function menuPinAdmin() { menuPin_('管理員'); }
function menuPinBoss() { menuPin_('設定'); }
function menuPin_(sheet) {
  var ui = SpreadsheetApp.getUi(), key = pinKey_(), row, who = '總管理員';
  if (!key) return ui.alert('新版還沒開始使用。請先部署新版本，再打開一次打卡頁，然後回來設定。');
  var ask = function (title, msg) { var r = ui.prompt(title, msg, ui.ButtonSet.OK_CANCEL); return r.getSelectedButton() === ui.Button.OK ? r.getResponseText().trim() : null; };
  if (sheet === '設定') row = rows_('設定').filter(function (r) { return r['項目'] === '管理員PIN'; })[0];
  else {
    var list = rows_(sheet).filter(function (r) { return r['姓名'] && !r['停用']; });
    who = ask('設定' + (sheet === '員工' ? '員工' : '主管') + ' PIN', '要設定誰的 PIN？請輸入姓名：\n' + list.map(function (r) { return r['姓名']; }).join('、'));
    if (who === null) return;
    row = list.filter(function (r) { return r['姓名'] === who; })[0];
  }
  if (!row) return ui.alert('找不到「' + who + '」，請先在「' + sheet + '」分頁新增。');
  var min = sheet === '員工' ? 4 : 6;
  var pin = ask(who + ' 的新 PIN', '請輸入 ' + min + '～12 位數字（建議 6 位以上）。存檔後就看不到了，請自己記好：');
  if (pin === null) return;
  if (!/^\d+$/.test(pin) || pin.length < min || pin.length > 12) return ui.alert('沒有存檔：PIN 要是 ' + min + '～12 位數字。');
  if (/^(\d)\1+$/.test(pin) || '01234567890123'.indexOf(pin) >= 0 || '98765432109876'.indexOf(pin) >= 0) return ui.alert('沒有存檔：不要用同一個數字或連號，太容易被猜到。');
  if (sheet !== '員工') { // 主管只靠 PIN 分辨是誰，不能重複
    var dup = activeAdmins_().some(function (a) { return !(sheet === '管理員' && a._row === row._row) && pinOk_(a['PIN'], pin); }) || (sheet !== '設定' && pinOk_(conf_()['管理員PIN'], pin));
    if (dup) return ui.alert('沒有存檔：這組號碼不能用，請換一組。');
  }
  var o = {}; o[sheet === '設定' ? '值' : 'PIN'] = seal_(pin, key);
  update_(sheet, row._row, o);
  pinClear_(sheet === '員工' ? who : '*主管');
  ui.alert(who + ' 的 PIN 已更新，馬上生效。');
}

// ===== 班表：每月一個分頁「班表 2026-12」，第一欄姓名、第一列是 1～31 日，格子填 9-18 或 09:00-17:30，空白或「休」是沒班 =====
function nextMonth_(m) { var y = Number(m.slice(0, 4)), n = Number(m.slice(5)) + 1; if (n > 12) { n = 1; y++; } return y + '-' + ('0' + n).slice(-2); }
function schedSheet_(month) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName('班表 ' + month) || ss.getSheetByName('班表' + month);
}
function makeSched_(month) {
  if (schedSheet_(month)) return;
  var sh = SpreadsheetApp.getActiveSpreadsheet().insertSheet('班表 ' + month);
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@'); // 當文字，不然 9-18 會被變成 9 月 18 日
  var days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate(), head = ['姓名'];
  for (var d = 1; d <= days; d++) head.push(String(d));
  sh.appendRow(head);
  activeEmps_().forEach(function (e) { sh.appendRow([e['姓名']]); });
  sh.setFrozenRows(1);
}
function parseShift_(c) {
  var m = c.replace(/\s/g, '').match(/^(\d{1,2})[:：]?(\d{2})?[-~～–—至到](\d{1,2})[:：]?(\d{2})?$/);
  if (!m) return null;
  var a = Number(m[1]) * 60 + Number(m[2] || 0), b = Number(m[3]) * 60 + Number(m[4] || 0);
  if (a >= b || b > 24 * 60 || Number(m[2] || 0) > 59 || Number(m[4] || 0) > 59) return null;
  var f = function (x) { return ('0' + Math.floor(x / 60)).slice(-2) + ':' + ('0' + (x % 60)).slice(-2); };
  return { 'in': f(a), 'out': f(b), a: a, b: b };
}
// 看得懂三種排法：
// 1. 系統建的簡單表：第一欄姓名、第一列 1～31，格子填 9-18，空白是沒班
// 2. 公司 Excel「員工出勤記錄表」：格子畫 ◎ 是上班，○△◇╳ 是沒班
// 3. 排休表（公司每月實際用的）：空白是上班，○主管排休 V自己排休 △補休 ▲特休 ★其他 是休假
//    有「排休」「上班人數」字樣，或整張只有休假符號時，就當作這一種
// vals：直接給二維陣列（上傳班表預覽用），不給就讀「班表 YYYY-MM」分頁
function sched_(month, vals) {
  var sh = vals ? null : schedSheet_(month), res = { found: !!(vals || sh), map: {}, pos: {}, bad: [], restMode: false };
  if (!res.found) return res;
  var v = vals || sh.getDataRange().getValues(), i, j;
  var isDate = function (x) { return Object.prototype.toString.call(x) === '[object Date]'; };
  var dayOf = function (x) { var n = isDate(x) ? Number(tp_(x).slice(8, 10)) : Number(txt_(x)); return txt_(x) !== '' && n >= 1 && n <= 31 && n === Math.floor(n) ? n : 0; };
  var last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  // 找日期列（1～31 最多的那一列）
  var dr = 0, best = 0;
  for (i = 0; i < Math.min(v.length, 10); i++) { var cnt = 0; for (j = 0; j < v[i].length; j++) if (dayOf(v[i][j])) cnt++; if (cnt > best) { best = cnt; dr = i; } }
  var cols = [];
  for (j = 0; j < v[dr].length; j++) { var dd = dayOf(v[dr][j]); if (dd && dd <= last && (!cols.length || dd > cols[cols.length - 1].d)) cols.push({ c: j, d: dd }); }
  if (!cols.length) { res.bad.push('找不到 1～31 日的日期列'); return res; }
  // 找姓名欄：有「姓名」字樣就用那一欄，否則用日期左邊那一欄
  var hr = dr, nc = cols[0].c - 1;
  find: for (i = 0; i < Math.min(v.length, 10); i++) for (j = 0; j < cols[0].c; j++) if (txt_(v[i][j]) === '姓名') { hr = i; nc = j; break find; }
  if (nc < 0) { res.bad.push('日期左邊沒有姓名欄'); return res; }
  var emps = {};
  rows_('員工').forEach(function (e) { if (e['姓名']) emps[e['姓名']] = true; });
  var rows = [], all = '', hasWork = false, hasRest = false;
  for (i = 0; i < v.length; i++) all += v[i].map(txt_).join(' ') + '\n';
  for (i = Math.max(hr, dr) + 1; i < v.length; i++) {
    var name = txt_(v[i][nc]).replace(/\s/g, '');
    if (!name) continue;
    if (!emps[name]) {
      if (name.length <= 6 && !/^(星期|上班人數|人數|合計|日期|備註|曠職|休假|病假|事假)$/.test(name)) res.bad.push(name + '（不在「員工」分頁，請確認名字一致）');
      continue;
    }
    rows.push({ name: name, cells: cols.map(function (k) { return { d: k.d, raw: v[i][k.c], c: txt_(v[i][k.c]), r: i + 1, col: k.c + 1 }; }) });
  }
  rows.forEach(function (r) { r.cells.forEach(function (x) {
    if (/^(◎|上班|班)$/.test(x.c) || (!isDate(x.raw) && parseShift_(x.c))) hasWork = true;
    else if (x.c !== '') hasRest = true;
  }); });
  res.restMode = /排休|上班人數/.test(all) || (!hasWork && hasRest);
  var def = parseShift_(String(conf_()['班表預設時間'] || '')) || parseShift_('9:00-16:30');
  rows.forEach(function (r) { r.cells.forEach(function (x) {
    var c = x.c, s = null;
    (res.pos[r.name] = res.pos[r.name] || {})[month + '-' + ('0' + x.d).slice(-2)] = { r: x.r, c: x.col }; // 調休核准時改這一格
    if (/^(◎|上班|班)$/.test(c)) s = def;
    else if (c !== '' && !isDate(x.raw) && parseShift_(c)) s = parseShift_(c);
    else if (c === '') s = res.restMode ? def : null;
    else if (!res.restMode && !/^(休|休假|例|例假|病假|事假|補休|調休|特休|曠職|x|X|-|／|\/|○|△|◇|╳|▲|★|V|v)$/.test(c)) { res.bad.push(r.name + ' ' + x.d + ' 日'); return; }
    if (s) (res.map[r.name] = res.map[r.name] || {})[month + '-' + ('0' + x.d).slice(-2)] = s;
  }); });
  return res;
}

// 特休：依到職日週年制（勞基法第 38 條，與公司工作規則第 27 條相同）
function annual_(hire, today) {
  var m = String(hire || '').match(/(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  if (!m) return null;
  var add = function (n) { return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + n, Number(m[3]))).toISOString().slice(0, 10); };
  if (today < add(6)) return { quota: 0, from: add(0), to: add(6) };
  if (today < add(12)) return { quota: 3, from: add(6), to: add(12) };
  var n = 1;
  while (add(12 * (n + 1)) <= today) n++;
  return { quota: n < 2 ? 7 : n < 3 ? 10 : n < 5 ? 14 : n < 10 ? 15 : Math.min(30, n + 6), from: add(12 * n), to: add(12 * (n + 1)) };
}

// ===== 進入點 =====
function doGet() { return out_({ ok: true, msg: '海棠島打卡後端運作中' }); }

function doPost(e) {
  var res;
  try {
    var q = JSON.parse(e.postData.contents);
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      pinKey_(true); // 新版網頁真的上線了，才開始加密
      if (q.events) { lineHook_(e, q); res = { ok: true }; }
      else res = handle_(q);
    } finally { lock.releaseLock(); }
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
    if (pinLocked_('*主管')) return { ok: false, code: 'auth', msg: LOCK_MSG };
    var adm = adminAuth_(q.adminPin);
    if (!adm) return { ok: false, code: 'auth', msg: String(q.adminPin || '').trim() && pinFail_('*主管') ? LOCK_MSG : '管理員 PIN 不正確' };
    pinClear_('*主管');
    q._admin = adm['姓名'];
    if (a === 'admin_month') return adminMonth_(q);
    if (a === 'admin_review') return adminReview_(q);
    if (a === 'admin_sched') return adminSched_(q);
    if (a === 'admin_punch') return adminFix_(q, adminPunch_);
    if (a === 'admin_leave') return adminFix_(q, adminLeave_);
    if (a === 'admin_adjust') return adminFix_(q, adminAdjust_);
    return { ok: false, msg: '不認得的動作' };
  }
  var au = empAuth_(q.name, q.pin), emp = au.emp;
  if (au.locked) return { ok: false, code: 'locked', msg: LOCK_MSG }; // 不回 auth：手機收到 auth 會把記住的 PIN 刪掉
  if (!emp) return { ok: false, code: 'auth', msg: '姓名或 PIN 不正確' };
  var r;
  if (a === 'status') r = { ok: true };
  else if (a === 'in') r = punchIn_(emp);
  else if (a === 'out') r = punchOut_(emp);
  else if (a === 'fix') r = fix_(emp, q);
  else if (a === 'leave') r = leave_(emp, q);
  else if (a === 'swap') r = swap_(emp, q);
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
    if (o['日期'] !== undefined) o['日期'] = o['日期'].slice(0, 10);
    if (o['月份'] !== undefined) o['月份'] = o['月份'].slice(0, 7);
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
function live_(r) { return r['狀態'] !== '已駁回' && r['狀態'] !== '已刪除'; } // 駁回、刪除的紀錄不計
function pub_(r) { var o = {}; for (var k in r) if (k !== '_row') o[k] = r[k]; return o; }

// ===== 員工動作 =====
function myOpen_(emp, date) {
  return rows_('打卡').filter(function (r) { return r['姓名'] === emp['姓名'] && r['日期'] === date && r['上班'] && !r['下班'] && live_(r); })[0];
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
    if (!rec || rec['下班'] || !live_(rec)) return { ok: false, msg: '找不到這筆未下班的紀錄' };
    if (!RE_DT.test(q.out) || q.out > now) return { ok: false, msg: '下班時間格式不對，或晚於現在' };
    var m = mins_(rec['上班'], q.out);
    if (m <= 0 || m > 24 * 60) return { ok: false, msg: '下班時間要晚於上班時間，且不超過 24 小時' };
    update_('打卡', rec._row, { '下班': q.out, '來源': '補登下班', '補登原因': reason, '狀態': '待核', '送出時間': now });
    notifyAdmins_(emp['姓名'] + ' 送出補登下班：' + rec['日期'] + ' ' + rec['上班'].slice(11) + ' – ' + q.out.slice(11) + '（' + reason + '）');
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
  notifyAdmins_(emp['姓名'] + ' 送出補登：' + pShow_(o).replace('（待核）', '') + '（' + reason + '）');
  return { ok: true, msg: '已送出補登，等主管核准' };
}

function leave_(emp, q) {
  var now = now_();
  var reason = String(q.reason || '').trim().slice(0, 200);
  var days = Number(q.days);
  var to = q.dateTo || q.date;
  if (!RE_D.test(q.date) || !RE_D.test(to) || to < q.date) return { ok: false, msg: '請假日期不對' };
  if (!leaveTypes_().map[q.type]) return { ok: false, msg: '請選擇假別' };
  if (days !== 0.5 && days !== 1) return { ok: false, msg: '每天只能請半天或一天' };
  var n = Math.round((Date.parse(to) - Date.parse(q.date)) / 86400000) + 1;
  if (n > 31) return { ok: false, msg: '一次最多請 31 天' };
  if (n > 1 && days !== 1) return { ok: false, msg: '連續多天請假只能每天請一天' };
  var mine = rows_('請假').filter(function (r) { return r['姓名'] === emp['姓名'] && live_(r); });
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
  notifyAdmins_(emp['姓名'] + ' 送出請假：' + q.date + (n > 1 ? ' ~ ' + to : '') + ' ' + q.type + ' ' + (n > 1 ? n + ' 天' : days + ' 天') + (reason ? '（' + reason + '）' : ''));
  return { ok: true, msg: '已送出請假申請，等主管核准' };
}

function status_(emp, month) {
  var now = now_(), today = now.slice(0, 10);
  if (!/^\d{4}-\d{2}$/.test(month || '')) month = today.slice(0, 7);
  var name = emp['姓名'];
  var punches = rows_('打卡').filter(function (r) { return r['姓名'] === name; });
  var leaves = rows_('請假').filter(function (r) { return r['姓名'] === name; });
  var scToday = sched_(today.slice(0, 7));
  return {
    ok: true, name: name, now: now, today: today, month: month,
    current: punches.filter(function (r) { return r['日期'] === today && r['上班'] && !r['下班'] && live_(r); }).map(pub_)[0] || null,
    missing: punches.filter(function (r) { return r['上班'] && !r['下班'] && r['日期'] < today && live_(r); }).map(pub_),
    recs: punches.filter(function (r) { return r['日期'].slice(0, 7) === month; }).map(pub_),
    leaves: leaves.filter(function (r) { return r['日期'].slice(0, 7) === month || r['日期'] >= today; }).map(pub_),
    leaveTypes: leaveTypes_().list, hasSched: scToday.found, shift: (scToday.map[name] || {})[today] || null,
    adjs: rows_('調整').filter(function (r) { return r['姓名'] === name && r['月份'] === month; }).map(pub_),
    swaps: rowsIf_('調休').filter(function (r) { return r['姓名'] === name && (r['上班日改休'] >= today || r['休假日改上班'] >= today || r['狀態'] === '待核'); }).map(pub_),
    sum: summarize_(month, [emp], punches, leaves, conf_(), today, month === today.slice(0, 7) ? scToday : sched_(month), rows_('調整'))[0]
  };
}

// ===== 主管動作 =====
function adminMonth_(q) {
  var today = now_().slice(0, 10);
  var month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : today.slice(0, 7);
  var punches = rows_('打卡'), leaves = rows_('請假'), emps = rows_('員工').filter(function (e) { return e['姓名']; });
  var sc = sched_(month), adjs = rows_('調整');
  return {
    ok: true, month: month, today: today, adminName: q._admin || '',
    schedNote: !sc.found ? '找不到「班表 ' + month + '」分頁，這個月不會檢查缺勤，也不會照班表提醒'
      : (sc.restMode ? '班表讀成排休表（空白＝上班，○V△▲★＝休）。' : '班表讀成上班表（有填時間或 ◎＝上班）。') + (sc.bad.length ? '要確認：' + sc.bad.join('、') : ''),
    sum: summarize_(month, emps, punches, leaves, conf_(), today, sc, adjs),
    leaveTypes: leaveTypes_().list, sched: sc.map, emps: emps.map(function (e) { return e['姓名']; }),
    adjs: adjs.filter(function (r) { return r['月份'] === month; }).map(pub_),
    log: rows_('修改紀錄').slice(-60).reverse().map(pub_),
    pendingPunch: punches.filter(function (r) { return r['狀態'] === '待核'; }).map(pub_),
    pendingLeave: leaves.filter(function (r) { return r['狀態'] === '待核'; }).map(pub_),
    pendingSwap: rowsIf_('調休').filter(function (r) { return r['狀態'] === '待核'; }).map(pub_),
    recs: punches.filter(function (r) { return r['日期'].slice(0, 7) === month; }).map(pub_),
    leaves: leaves.filter(function (r) { return r['日期'].slice(0, 7) === month; }).map(pub_)
  };
}

function adminReview_(q) {
  if (q.kind === 'swap') return adminSwap_(q);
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
  var before = sheet === '打卡' ? pShow_(rec) : rec['日期'] + ' ' + rec['假別'] + ' ' + rec['天數'] + ' 天';
  var after = ch['上班'] ? pShow_({ '上班': ch['上班'], '下班': ch['下班'], '狀態': ch['狀態'] }) : '';
  append_('修改紀錄', { '時間': now_(), '對象': rec['姓名'], '類別': sheet === '打卡' ? '補登' : '請假', '動作': q.approve ? '核准' : '駁回', '修改前': before, '修改後': after, '原因': '審核', '主管': q._admin || '' });
  var r = adminMonth_(q);
  r.msg = q.approve ? '已核准' : '已駁回';
  return r;
}

// ===== 主管上傳班表：前端把 Excel 讀成二維陣列送來，先預覽（dry），確認後整張寫進「班表 YYYY-MM」 =====
function adminSched_(q) {
  var month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : '';
  if (!month) return { ok: false, msg: '請選擇班表的月份' };
  var rows = q.rows;
  if (!Array.isArray(rows) || !rows.length) return { ok: false, msg: '檔案裡沒有資料' };
  if (rows.length > 300) return { ok: false, msg: '列數太多（最多 300 列），請只選班表那一張工作表' };
  // 日期儲存格前端送成 @D:YYYY-MM-DD：日期最多的那一列是日期列（換成幾號）；其他列的日期多半是 Excel 把 9-18 變成 9 月 18 日，換回 9-18
  var isD = function (x) { return /^@D:\d{4}-\d{2}-\d{2}$/.test(x); };
  var w = 1, dr = -1, best = 2;
  rows = rows.map(function (r) { r = Array.isArray(r) ? r.slice(0, 80) : []; w = Math.max(w, r.length); return r; });
  rows.forEach(function (r, i) { var n = r.filter(function (x) { return isD(String(x)); }).length; if (n > best) { best = n; dr = i; } });
  var vals = rows.map(function (r, i) {
    var o = [];
    for (var j = 0; j < w; j++) {
      var x = String(r[j] === undefined || r[j] === null ? '' : r[j]).trim().slice(0, 60);
      if (isD(x)) x = i === dr ? String(Number(x.slice(11, 13))) : Number(x.slice(8, 10)) + '-' + Number(x.slice(11, 13));
      o.push(x);
    }
    return o;
  });
  var res = sched_(month, vals), exists = !!schedSheet_(month);
  var out = { ok: true, month: month, exists: exists, restMode: res.restMode, bad: res.bad.slice(0, 30),
    people: Object.keys(res.map).map(function (n) { return { name: n, days: Object.keys(res.map[n]).length }; }) };
  if (q.dry) return out;
  if (!out.people.length) return { ok: false, msg: '沒有讀到任何員工的班，請確認姓名和「員工」分頁一致、有 1～31 日的日期列' };
  var sh = schedSheet_(month) || SpreadsheetApp.getActiveSpreadsheet().insertSheet('班表 ' + month);
  sh.clearContents();
  if (sh.getMaxRows() < vals.length) sh.insertRowsAfter(sh.getMaxRows(), vals.length - sh.getMaxRows());
  if (sh.getMaxColumns() < w) sh.insertColumnsAfter(sh.getMaxColumns(), w - sh.getMaxColumns());
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@'); // 當文字，9-18 才不會變日期
  sh.getRange(1, 1, vals.length, w).setValues(vals);
  var file = String(q.file || '').slice(0, 80);
  append_('修改紀錄', { '時間': now_(), '對象': '班表 ' + month, '類別': '班表', '動作': exists ? '上傳覆蓋' : '上傳', '修改前': '', '修改後': out.people.length + ' 人' + (file ? '（' + file + '）' : ''), '原因': '上傳班表', '主管': q._admin || '' });
  var r = adminMonth_(q);
  r.msg = '已寫入「班表 ' + month + '」：' + out.people.length + ' 人';
  r.upload = out;
  return r;
}

// ===== 主管修正：改、補、刪打卡與請假，加扣款。每一筆都寫進「修改紀錄」 =====
function adminFix_(q, fn) {
  var reason = String(q.reason || '').trim().slice(0, 200);
  if (!reason) return { ok: false, msg: '請填修改原因（會留在修改紀錄）' };
  var r = fn(q, reason, now_());
  if (!r.ok) return r;
  append_('修改紀錄', { '時間': now_(), '對象': r.who, '類別': r.kind, '動作': r.act, '修改前': r.before || '', '修改後': r.after || '', '原因': reason, '主管': q._admin || '' });
  var res = adminMonth_(q);
  res.msg = r.kind + '已' + r.act;
  return res;
}
// 管理員：「管理員」分頁一人一列（姓名、PIN、停用、LINE）。「設定」的管理員PIN 仍可登入，記為「總管理員」
function adminRows_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('管理員');
  return sh ? rows_('管理員') : [];
}
function activeAdmins_() { return adminRows_().filter(function (a) { return a['姓名'] && !a['停用']; }); }
function empAuth_(name, pin) {
  var e = activeEmps_().filter(function (x) { return x['姓名'] === String(name || ''); })[0];
  if (!e) return {};
  if (pinLocked_(e['姓名'])) return { locked: true };
  if (pinOk_(e['PIN'], pin)) { pinClear_(e['姓名']); return { emp: e }; }
  return String(pin || '').trim() && pinFail_(e['姓名']) ? { locked: true } : {};
}
function adminAuth_(pin) {
  pin = String(pin || '').trim();
  if (!pin) return null;
  var a = activeAdmins_().filter(function (x) { return pinOk_(x['PIN'], pin); })[0];
  if (a) return a;
  return pinOk_(conf_()['管理員PIN'], pin) ? { '姓名': '總管理員' } : null;
}
// 有人送出補登或請假時，通知已綁定 LINE 的主管。發不出去不影響員工送出
function notifyAdmins_(text) {
  try {
    var conf = conf_();
    if (!conf['LINE權杖']) return;
    activeAdmins_().forEach(function (a) {
      if (a['LINE']) linePost_('push', { to: a['LINE'], messages: [lineMsg_(text + '\n傳「待核」看全部，或到主管入口核准：\n' + lineLink_(conf))] }, conf);
    });
  } catch (err) {}
}
function pendingText_() {
  var pp = rows_('打卡').filter(function (r) { return r['狀態'] === '待核'; });
  var pl = rows_('請假').filter(function (r) { return r['狀態'] === '待核'; });
  var ps = rowsIf_('調休').filter(function (r) { return r['狀態'] === '待核'; });
  if (!pp.length && !pl.length && !ps.length) return '目前沒有待核准的補登、請假或調休';
  var out = ['待核准：補登 ' + pp.length + ' 筆、請假 ' + pl.length + ' 筆、調休 ' + ps.length + ' 筆'];
  ps.slice(0, 10).forEach(function (r) { out.push('・' + r['姓名'] + ' 調休 ' + swapShow_(r) + (r['原因'] ? '（' + r['原因'] + '）' : '')); });
  pp.slice(0, 10).forEach(function (r) { out.push('・' + r['姓名'] + ' 補登 ' + pShow_(r).replace('（待核）', '') + (r['補登原因'] ? '（' + r['補登原因'] + '）' : '')); });
  pl.slice(0, 10).forEach(function (r) { out.push('・' + r['姓名'] + ' 請假 ' + r['日期'] + ' ' + r['假別'] + ' ' + r['天數'] + ' 天' + (r['原因'] ? '（' + r['原因'] + '）' : '')); });
  if (pp.length > 10 || pl.length > 10) out.push('…其餘請到主管入口查看');
  return out.join('\n');
}

function rowsIf_(name) { return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name) ? rows_(name) : []; }
function wdOf_(d) { return '日一二三四五六'.charAt(new Date(d + 'T00:00:00Z').getUTCDay()); }
function swapShow_(r) { return r['上班日改休'].slice(5) + '（' + wdOf_(r['上班日改休']) + '）改休，' + r['休假日改上班'].slice(5) + '（' + wdOf_(r['休假日改上班']) + '）改上班 ' + r['班別']; }

// ===== 調休：員工把一天班和一天休假對調，主管核准後自動改「班表 YYYY-MM」 =====
function swap_(emp, q) {
  var today = now_().slice(0, 10), name = emp['姓名'];
  var off = String(q.off || ''), on = String(q.on || ''), reason = String(q.reason || '').trim().slice(0, 200);
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('調休')) return { ok: false, msg: '系統還沒開通調休，請主管執行一次 setup' };
  if (!RE_D.test(off) || !RE_D.test(on)) return { ok: false, msg: '請選「改休的上班日」和「改上班的休假日」' };
  if (off === on) return { ok: false, msg: '兩個日期不能一樣' };
  if (off < today || on < today) return { ok: false, msg: '只能調今天以後的班' };
  var a = sched_(off.slice(0, 7)), b = on.slice(0, 7) === off.slice(0, 7) ? a : sched_(on.slice(0, 7));
  if (!a.found || !b.found) return { ok: false, msg: '那個月還沒有班表，請主管先排班' };
  var sh = (a.map[name] || {})[off];
  if (!sh) return { ok: false, msg: off.slice(5) + ' 你沒有排班，不用調休' };
  if ((b.map[name] || {})[on]) return { ok: false, msg: on.slice(5) + ' 你本來就有班' };
  if (!(b.pos[name] || {})[on]) return { ok: false, msg: '班表上找不到你 ' + on.slice(5) + ' 這一天' };
  var busy = rows_('調休').some(function (r) { return r['姓名'] === name && r['狀態'] === '待核' && [r['上班日改休'], r['休假日改上班']].some(function (d) { return d === off || d === on; }); });
  if (busy) return { ok: false, msg: '這兩天已經有待核的調休了' };
  var rec = { '編號': id_(), '姓名': name, '上班日改休': off, '休假日改上班': on, '班別': sh['in'] + '-' + sh['out'], '原因': reason, '狀態': '待核', '送出時間': now_() };
  append_('調休', rec);
  notifyAdmins_(name + ' 申請調休：' + swapShow_(rec) + (reason ? '（' + reason + '）' : ''));
  return { ok: true, msg: '已送出調休申請，等主管核准' };
}

function adminSwap_(q) {
  var rec = rowsIf_('調休').filter(function (r) { return r['編號'] === String(q.id); })[0];
  if (!rec || rec['狀態'] !== '待核') return { ok: false, msg: '找不到這筆待核的調休' };
  var name = rec['姓名'], off = rec['上班日改休'], on = rec['休假日改上班'], sh;
  if (q.approve) {
    var a = sched_(off.slice(0, 7)), b = on.slice(0, 7) === off.slice(0, 7) ? a : sched_(on.slice(0, 7));
    sh = (a.map[name] || {})[off];
    var pa = (a.pos[name] || {})[off], pb = (b.pos[name] || {})[on];
    if (!sh || !pa) return { ok: false, msg: '班表已經改過：' + off.slice(5) + ' 已經不是上班日。請駁回，讓員工重新申請' };
    if ((b.map[name] || {})[on] || !pb) return { ok: false, msg: '班表已經改過：' + on.slice(5) + ' 已經有班或找不到。請駁回，讓員工重新申請' };
    schedSheet_(off.slice(0, 7)).getRange(pa.r, pa.c).setNumberFormat('@').setValue('調休');
    schedSheet_(on.slice(0, 7)).getRange(pb.r, pb.c).setNumberFormat('@').setValue(sh['in'] + '-' + sh['out']);
  }
  update_('調休', rec._row, { '狀態': q.approve ? '已核准' : '已駁回' });
  append_('修改紀錄', { '時間': now_(), '對象': name, '類別': '調休', '動作': q.approve ? '核准' : '駁回', '修改前': off + ' 上班、' + on + ' 休',
    '修改後': q.approve ? off + ' 休、' + on + ' 上班 ' + sh['in'] + '–' + sh['out'] : '', '原因': '審核', '主管': q._admin || '' });
  try { // 用 LINE 告訴員工結果
    var conf = conf_(), emp = rows_('員工').filter(function (e) { return e['姓名'] === name; })[0];
    if (conf['LINE權杖'] && emp && emp['LINE']) linePost_('push', { to: emp['LINE'], messages: [lineMsg_(name + '，你的調休（' + swapShow_(rec) + '）' + (q.approve ? '已核准，班表已更新。' : '被駁回了，班表不變。'))] }, conf);
  } catch (err) {}
  var r = adminMonth_(q);
  r.msg = q.approve ? '已核准調休，班表已更新' : '已駁回調休';
  return r;
}
// LINE 的日期：12/10、12-10 或 2026-12-10；沒寫年份時取今天以後最近的那一天
function lineDate_(s) {
  var m = String(s).match(/^(?:(\d{4})[\/\-.])?(\d{1,2})[\/\-.](\d{1,2})$/);
  if (!m) return '';
  var today = now_().slice(0, 10), y = m[1] ? Number(m[1]) : Number(today.slice(0, 4));
  var d = y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  if (!m[1] && d < today) d = (y + 1) + d.slice(4);
  return RE_D.test(d) ? d : '';
}

function empOk_(n) { return rows_('員工').some(function (e) { return e['姓名'] === n; }); }
function pShow_(r) { return r['上班'].replace('T', ' ') + ' – ' + (r['下班'] ? r['下班'].slice(11) : '未下班') + '（' + r['狀態'] + '）'; }

function adminPunch_(q, reason, now) {
  var rec = q.id ? rows_('打卡').filter(function (r) { return r['編號'] === String(q.id); })[0] : null;
  if (q.id && !rec) return { ok: false, msg: '找不到這筆打卡紀錄' };
  if (q.del) {
    update_('打卡', rec._row, { '狀態': '已刪除', '補登原因': '主管刪除：' + reason });
    return { ok: true, who: rec['姓名'], kind: '打卡', act: '刪除', before: pShow_(rec) };
  }
  var name = rec ? rec['姓名'] : String(q.name || '');
  if (!empOk_(name)) return { ok: false, msg: '找不到這位員工' };
  if (!RE_DT.test(q.in || '') || (q.out && !RE_DT.test(q.out))) return { ok: false, msg: '時間格式不對' };
  if (q.in > now || (q.out && q.out > now)) return { ok: false, msg: '不能填未來的時間' };
  if (q.out) { var m = mins_(q.in, q.out); if (m <= 0 || m > 24 * 60) return { ok: false, msg: '下班要晚於上班，且不超過 24 小時' }; }
  var o = { '日期': q.in.slice(0, 10), '上班': q.in, '下班': q.out || '', '狀態': '已核准', '補登原因': '主管：' + reason };
  if (rec) {
    o['來源'] = '主管修改';
    update_('打卡', rec._row, o);
    return { ok: true, who: name, kind: '打卡', act: '修改', before: pShow_(rec), after: pShow_(o) };
  }
  o['編號'] = id_(); o['姓名'] = name; o['來源'] = '主管新增'; o['送出時間'] = now;
  append_('打卡', o);
  return { ok: true, who: name, kind: '打卡', act: '新增', after: pShow_(o) };
}

function adminLeave_(q, reason, now) {
  var all = rows_('請假'), rec = q.id ? all.filter(function (r) { return r['編號'] === String(q.id); })[0] : null;
  if (q.id && !rec) return { ok: false, msg: '找不到這筆請假紀錄' };
  var show = function (r) { return r['日期'] + ' ' + r['假別'] + ' ' + r['天數'] + ' 天（' + r['狀態'] + '）'; };
  if (q.del) {
    update_('請假', rec._row, { '狀態': '已刪除', '原因': '主管刪除：' + reason });
    return { ok: true, who: rec['姓名'], kind: '請假', act: '刪除', before: show(rec) };
  }
  var name = rec ? rec['姓名'] : String(q.name || ''), days = Number(q.days);
  if (!empOk_(name)) return { ok: false, msg: '找不到這位員工' };
  if (!RE_D.test(q.date || '')) return { ok: false, msg: '日期不對' };
  if (!leaveTypes_().map[q.type]) return { ok: false, msg: '請選擇假別' };
  if (days !== 0.5 && days !== 1) return { ok: false, msg: '只能請半天或一天' };
  var used = 0;
  all.forEach(function (r) { if (r['姓名'] === name && r['日期'] === q.date && live_(r) && (!rec || r._row !== rec._row)) used += Number(r['天數']) || 0; });
  if (used + days > 1) return { ok: false, msg: q.date + ' 已經有請假紀錄了，請改那一筆' };
  var o = { '日期': q.date, '假別': q.type, '天數': days, '狀態': '已核准', '原因': '主管：' + reason };
  if (rec) { update_('請假', rec._row, o); return { ok: true, who: name, kind: '請假', act: '修改', before: show(rec), after: show(o) }; }
  o['編號'] = id_(); o['姓名'] = name; o['送出時間'] = now;
  append_('請假', o);
  return { ok: true, who: name, kind: '請假', act: '新增', after: show(o) };
}

function adminAdjust_(q, reason, now) {
  var rec = q.id ? rows_('調整').filter(function (r) { return r['編號'] === String(q.id); })[0] : null;
  if (q.id && !rec) return { ok: false, msg: '找不到這筆加扣款' };
  var show = function (r) { return r['月份'] + ' ' + r['項目'] + ' ' + r['金額'] + (r['備註'] ? '（' + r['備註'] + '）' : ''); };
  if (q.del) {
    var blank = {}; HEAD['調整'].forEach(function (k) { blank[k] = ''; });
    update_('調整', rec._row, blank);
    return { ok: true, who: rec['姓名'], kind: '加扣款', act: '刪除', before: show(rec) };
  }
  var name = rec ? rec['姓名'] : String(q.name || ''), amt = Number(q.amount), item = String(q.item || '').trim().slice(0, 40);
  if (!empOk_(name)) return { ok: false, msg: '找不到這位員工' };
  if (!/^\d{4}-\d{2}$/.test(q.month || '')) return { ok: false, msg: '月份不對' };
  if (!item) return { ok: false, msg: '請填項目，例如：全勤獎金' };
  if (!isFinite(amt) || amt === 0 || Math.round(amt) !== amt) return { ok: false, msg: '金額要是整數，扣款請填負數' };
  var o = { '姓名': name, '月份': q.month, '項目': item, '金額': amt, '備註': String(q.note || '').trim().slice(0, 100) };
  if (rec) { update_('調整', rec._row, o); return { ok: true, who: name, kind: '加扣款', act: '修改', before: show(rec), after: show(o) }; }
  o['編號'] = id_(); o['建立時間'] = now;
  append_('調整', o);
  return { ok: true, who: name, kind: '加扣款', act: '新增', after: show(o) };
}

// ===== 工時、薪資、休假試算 =====
function summarize_(month, emps, punches, leaves, conf, today, sc, adjs) {
  var LT = leaveTypes_().map, lvHours = Number(conf['時薪人員有薪假每天時數']) || 7.5;
  var std = (Number(conf['每日正常工時']) || 8) * 60;
  var brkOver = (Number(conf['休息扣除門檻小時']) || 0) * 60;
  var brk = Number(conf['休息扣除分鐘']) || 0;
  var ot = conf['計算加班費'] !== '否';
  var cut = String(conf['加班起算時間'] || '').trim().match(/^(\d{1,2})[:：](\d{2})$/);
  var year = month.slice(0, 4);
  return emps.map(function (e) {
    var name = e['姓名'], monthly = e['計薪方式'] === '月薪', amount = Number(e['金額']) || 0;
    var byDay = {}, pendingMin = 0, issues = [], pendingCnt = 0, seen = {}, absent = 0;
    punches.forEach(function (r) {
      if (r['姓名'] !== name || !live_(r)) return;
      seen[r['日期']] = true;
      if (r['上班'] && !r['下班'] && r['日期'] < today) issues.push(r['日期'] + ' 沒有下班紀錄');
      if (r['日期'].slice(0, 7) !== month || !r['下班']) { if (r['狀態'] === '待核' && r['日期'].slice(0, 7) === month) pendingCnt++; return; }
      var m = mins_(r['上班'], r['下班']);
      if (r['狀態'] === '待核') { pendingMin += m; pendingCnt++; return; }
      var day = byDay[r['日期']] = byDay[r['日期']] || { m: 0, late: 0 };
      day.m += m;
      if (cut) { // 加班起算時間以後的分鐘數
        var c = r['日期'] + 'T' + ('0' + cut[1]).slice(-2) + ':' + cut[2];
        if (r['下班'] > c) day.late += mins_(r['上班'] > c ? r['上班'] : c, r['下班']);
      }
    });
    var norm = 0, ot1 = 0, ot2 = 0, days = 0;
    for (var d in byDay) {
      var m = byDay[d].m;
      if (brk > 0 && m > brkOver) m = Math.max(0, m - brk);
      days++;
      var o = cut ? Math.min(byDay[d].late, m) : Math.max(0, m - std), n = m - o;
      norm += n; ot1 += Math.min(o, 120); ot2 += Math.max(0, o - 120);
    }
    var lv = {}, yu = {}, annualUsed = 0, lvPending = 0, an = annual_(e['到職日'], today);
    leaves.forEach(function (r) {
      if (r['姓名'] !== name || !live_(r)) return;
      seen[r['日期']] = true;
      var n = Number(r['天數']) || 0;
      if (r['狀態'] === '待核') { if (r['日期'].slice(0, 7) === month) lvPending += n; return; }
      if (r['假別'] === '特休' && (an ? r['日期'] >= an.from && r['日期'] < an.to : r['日期'].slice(0, 4) === year)) annualUsed += n;
      if (r['日期'].slice(0, 7) === month) lv[r['假別']] = (lv[r['假別']] || 0) + n;
      if (r['日期'].slice(0, 4) === year && r['日期'] <= month + '-31') yu[r['假別']] = (yu[r['假別']] || 0) + n; // 今年到這個月底為止
    });
    var yearUse = [];
    Object.keys(yu).forEach(function (t) {
      var cap = LT[t] ? LT[t].cap : 0;
      if (t === '特休') return;
      yearUse.push({ type: t, used: yu[t], cap: cap });
      if (cap && yu[t] > cap) issues.push(t + ' 今年已請 ' + yu[t] + ' 天，超過上限 ' + cap + ' 天');
    });
    var paidDays = 0, unpaidDays = 0;
    Object.keys(lv).forEach(function (t) { var ra = LT[t] ? LT[t].ratio : 0; paidDays += lv[t] * ra; unpaidDays += lv[t] * (1 - ra); });
    var mine = (sc && sc.map[name]) || {}, schedDays = 0;
    Object.keys(mine).sort().forEach(function (d) {
      schedDays++;
      if (d < today && !seen[d]) { absent++; issues.push(d.slice(5) + ' 有排班（' + mine[d]['in'] + '–' + mine[d]['out'] + '）但沒有打卡或請假紀錄'); }
    });
    if (pendingCnt) issues.push(pendingCnt + ' 筆補登待核准（未計入薪資）');
    if (lvPending) issues.push(lvPending + ' 天請假待核准');
    var hr = monthly ? amount / 240 : amount;
    var otPay = ot ? (ot1 / 60) * hr * 1.34 + (ot2 / 60) * hr * 1.67 : (monthly ? 0 : ((ot1 + ot2) / 60) * hr);
    var deduct = 0, base, leavePay = 0;
    if (monthly) {
      base = amount;
      deduct = (amount / 30) * unpaidDays; // 月薪：沒給薪的部分按日扣
    } else {
      base = (norm / 60) * hr;
      leavePay = paidDays * lvHours * hr; // 時薪：有給薪的假按每天時數補發
    }
    var adj = 0, adjItems = [];
    (adjs || []).forEach(function (r) { if (r['姓名'] === name && r['月份'] === month) { adj += Number(r['金額']) || 0; adjItems.push(r['項目'] + ' ' + r['金額']); } });
    var quota = e['特休天數'] !== '' || !an ? Number(e['特休天數']) || 0 : an.quota; // 有填特休天數就以填的為準
    return {
      name: name, type: monthly ? '月薪' : '時薪', amount: amount, days: days, schedDays: schedDays, absent: absent,
      normMin: norm, ot1Min: ot1, ot2Min: ot2, pendingMin: pendingMin,
      base: Math.round(base), otPay: Math.round(otPay), deduct: Math.round(deduct), leavePay: Math.round(leavePay), adj: adj, adjItems: adjItems, pay: Math.round(base + otPay + leavePay - deduct) + adj, yearUse: yearUse,
      leave: lv, annualQuota: quota, annualUsed: annualUsed, annualLeft: quota - annualUsed, annualTo: an ? an.to : year + '-12-31', issues: issues
    };
  });
}

// ===== LINE 打卡（官方帳號 Messaging API）=====
// Apps Script 讀不到 LINE 的簽章標頭，所以改用 Webhook 網址上的密鑰（?k=…）確認來源
function lineHook_(e, body) {
  var conf = conf_();
  var key = String(conf['LINE網址密鑰'] || '');
  if (!key || !conf['LINE權杖'] || !e.parameter || e.parameter.k !== key) return;
  body.events.forEach(function (ev) {
    if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text' || !ev.source || !ev.source.userId) return;
    var text;
    try { text = lineText_(ev.source.userId, String(ev.message.text).trim(), ev.source.type === 'user', conf); }
    catch (err) { text = '系統錯誤，這次沒有記錄：' + err.message; }
    if (text) linePost_('reply', { replyToken: ev.replyToken, messages: [lineMsg_(text)] }, conf);
  });
}

function lineText_(uid, t, direct, conf) {
  var emps = activeEmps_();
  var emp = emps.filter(function (x) { return x['LINE'] === uid; })[0];
  var page = lineLink_(conf);
  var adms = activeAdmins_(), adm = adms.filter(function (x) { return x['LINE'] === uid; })[0];
  if (/^(取消綁定|解除綁定)$/.test(t)) {
    var gone = [];
    rows_('員工').forEach(function (x) { if (x['LINE'] === uid) { update_('員工', x._row, { 'LINE': '' }); gone.push(x['姓名']); } });
    adminRows_().forEach(function (x) { if (x['LINE'] === uid) { update_('管理員', x._row, { 'LINE': '' }); gone.push(x['姓名'] + '（主管）'); } });
    return gone.length ? '已取消綁定：' + gone.join('、') + '。這個 LINE 之後不能打卡，也不會再收到提醒或通知。' : '這個 LINE 沒有綁定任何人';
  }
  var ma = t.match(/^綁定主管\s+(\S+)\s+(\S+)$/);
  if (ma) {
    if (!direct) return '請在和官方帳號的一對一聊天裡綁定，不要在群組輸入 PIN';
    if (pinLocked_('*主管')) return LOCK_MSG;
    var ta = adms.filter(function (x) { return x['姓名'] === ma[1] && pinOk_(x['PIN'], ma[2]); })[0];
    if (ta) pinClear_('*主管');
    else if (pinFail_('*主管')) return LOCK_MSG;
    if (!ta) return '主管姓名或 PIN 不正確（請先在試算表「管理員」分頁新增）';
    adminRows_().forEach(function (x) { if (x['LINE'] === uid && x._row !== ta._row) update_('管理員', x._row, { 'LINE': '' }); });
    update_('管理員', ta._row, { 'LINE': uid });
    return ta['姓名'] + ' 主管綁定完成。有人送出補登或請假時會用 LINE 通知你；傳「待核」可以看還沒核准的項目。';
  }
  if (/^(待核|待核准)$/.test(t)) {
    if (!adm) return direct ? '只有綁定的主管可以查看。請傳：綁定主管 姓名 PIN' : '';
    return pendingText_() + '\n\n核准請到主管入口：\n' + page;
  }
  var m = t.match(/^綁定\s+(\S+)\s+(\S+)$/);
  if (m) {
    if (!direct) return '請在和官方帳號的一對一聊天裡綁定，不要在群組輸入 PIN';
    var au = empAuth_(m[1], m[2]), target = au.emp;
    if (au.locked) return LOCK_MSG;
    if (!target) return '姓名或 PIN 不正確';
    emps.forEach(function (x) { if (x['LINE'] === uid && x._row !== target._row) update_('員工', x._row, { 'LINE': '' }); });
    update_('員工', target._row, { 'LINE': uid });
    return target['姓名'] + ' 綁定完成。之後傳「上班」「下班」就能打卡，傳「本月」看工時與薪資試算。';
  }
  if (!emp && adm) return direct ? adm['姓名'] + ' 主管可以傳：待核、取消綁定\n核准、月結請到主管入口：\n' + page : '';
  if (!emp) return direct ? '還沒綁定。請傳：綁定 姓名 PIN\n例如：綁定 小明 1234\n主管請傳：綁定主管 姓名 PIN' : '';
  var r;
  if (/^(上班|上班打卡)$/.test(t)) r = punchIn_(emp);
  else if (/^(下班|下班打卡)$/.test(t)) r = punchOut_(emp);
  else if ((m = t.match(/^補下班\s*(\d{1,2})[:：](\d{2})$/))) {
    var st0 = status_(emp), miss = st0.missing.concat(st0.current ? [st0.current] : []).sort(function (a, b) { return a['上班'] > b['上班'] ? 1 : -1; })[0];
    if (!miss) return '沒有缺下班紀錄的日子';
    var hhmm = ('0' + m[1]).slice(-2) + ':' + m[2];
    r = fix_(emp, { id: miss['編號'], out: miss['日期'] + 'T' + hhmm, reason: 'LINE 補登下班' });
    if (r.ok) r.msg = miss['日期'].slice(5) + ' 下班 ' + hhmm + ' 已送出補登，等主管核准';
  }
  else if (/^(班表|我的班表)$/.test(t)) {
    var d0 = now_().slice(0, 10), out = [emp['姓名'] + ' 未來 7 天班表'], cache = {};
    for (var i = 0; i < 7; i++) {
      var d = new Date(Date.parse(d0) + i * 86400000).toISOString().slice(0, 10), mo = d.slice(0, 7);
      var sc = cache[mo] || (cache[mo] = sched_(mo)), sh = (sc.map[emp['姓名']] || {})[d];
      out.push(d.slice(5) + '（' + '日一二三四五六'.charAt(new Date(d).getUTCDay()) + '）' + (!sc.found ? '尚未排班' : sh ? sh['in'] + '–' + sh['out'] : '休'));
    }
    return out.join('\n');
  }
  else if ((m = t.match(/^調休\s+(\S+?)\s*(?:換|→|->|\s)\s*(\S+?)(?:\s+(.+))?$/))) {
    var so = lineDate_(m[1]), sn = lineDate_(m[2]);
    if (!so || !sn) return '調休格式：調休 改休的上班日 改上班的休假日\n例如：調休 12/10 12/12';
    r = swap_(emp, { off: so, on: sn, reason: m[3] || 'LINE 申請' });
    if (r.ok) return emp['姓名'] + '：已送出調休申請（' + so.slice(5) + ' 改休、' + sn.slice(5) + ' 改上班），等主管核准';
  }
  else if (/^調休/.test(t)) return '調休格式：調休 改休的上班日 改上班的休假日\n例如：調休 12/10 12/12';
  else if (/^(本月|查詢|狀態)$/.test(t)) r = { ok: true, msg: '' };
  else if (!direct) return ''; // 群組裡的一般聊天不回應
  else return '可以傳：上班、下班、本月、班表、補下班 16:30、調休 12/10 12/12、取消綁定' + (adm ? '、待核' : '') + '\n請假或其他補登請到打卡頁：\n' + page;
  if (!r.ok) return emp['姓名'] + '：' + r.msg + (r.code === 'no_in' ? '\n' + page : '');
  var st = status_(emp), s = st.sum, lines = [emp['姓名'] + (r.msg ? '：' + r.msg : ' ' + Number(st.month.slice(5)) + ' 月')];
  if (!r.msg) {
    lines.push('出勤 ' + s.days + ' 天，工時 ' + ((s.normMin + s.ot1Min + s.ot2Min) / 60).toFixed(1) + ' 小時');
    lines.push('薪資試算 $' + s.pay + '（未含勞健保等）');
    lines.push('特休剩 ' + s.annualLeft + ' 天');
    lines.push(st.current ? '目前上班中（' + st.current['上班'].slice(11) + ' 起）' : '目前未上班');
  }
  st.missing.forEach(function (x) { lines.push('⚠ ' + x['日期'].slice(5) + ' 忘了打下班卡（上班 ' + x['上班'].slice(11) + '），請回覆「補下班 16:30」這樣的格式'); });
  return lines.join('\n');
}

// 只用「設定」填的完整連結。不要用 ScriptApp.getService().getUrl()：在定時觸發裡會回傳錯的網址，員工點了手機就會存到錯的後端
function lineLink_(conf) {
  return String(conf['打卡頁網址'] || '').trim().replace(/#$/, '');
}
function lineMsg_(text) {
  var q = ['上班', '下班', '本月', '班表'].map(function (x) { return { type: 'action', action: { type: 'message', label: x, text: x } }; });
  return { type: 'text', text: text.slice(0, 4900), quickReply: { items: q } };
}
function linePost_(kind, payload, conf) {
  UrlFetchApp.fetch('https://api.line.me/v2/bot/message/' + kind, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + conf['LINE權杖'] }, payload: JSON.stringify(payload)
  });
}

// 由每 5 分鐘的觸發條件執行。有排班：上班時間過 10 分鐘還沒打卡、下班時間過「下班後幾分鐘提醒」還沒打下班卡，各提醒一次
function lineRemind() {
  try { sealPins_(); pinWatch_(conf_()); } catch (err) { console.error(err); } // 出錯也不影響打卡提醒
  var conf = conf_();
  if (!conf['LINE權杖']) return;
  var now = now_(), today = now.slice(0, 10), nowMin = Number(now.slice(11, 13)) * 60 + Number(now.slice(14, 16));
  var hm = String(conf['LINE下班提醒幾點'] || '').trim().match(/^(\d{1,2})(?:[:：](\d{2}))?$/);
  var outAt = hm ? Number(hm[1]) * 60 + Number(hm[2] || 0) : -1; // 沒排班的人幾點提醒（分鐘），-1 表示不提醒
  var grace = String(conf['下班後幾分鐘提醒'] || '').trim();
  grace = /^\d+$/.test(grace) ? Number(grace) : 5;
  var props = PropertiesService.getScriptProperties(), log;
  try { log = JSON.parse(props.getProperty('remind') || '{}'); } catch (err) { log = {}; }
  if (log.date !== today) log = { date: today, sent: {} };
  var sc = sched_(today.slice(0, 7)).map, open = {}, any = {}, off = {};
  rows_('打卡').forEach(function (r) {
    if (r['日期'] !== today || !live_(r)) return;
    any[r['姓名']] = true;
    if (r['上班'] && !r['下班']) open[r['姓名']] = r['上班'].slice(11);
  });
  rows_('請假').forEach(function (r) { if (r['日期'] === today && live_(r) && Number(r['天數']) >= 1) off[r['姓名']] = true; });
  activeEmps_().forEach(function (emp) {
    var n = emp['姓名'], sh = (sc[n] || {})[today], text = '', key = '';
    if (!emp['LINE']) return;
    if (sh && !any[n] && !off[n] && nowMin >= sh.a + 10 && nowMin < sh.b) {
      key = n + '|in'; text = n + '，你今天排 ' + sh['in'] + ' 上班，還沒打上班卡。已經到了請按「上班」；如果早就開始工作了，請到打卡頁補登上班時間：\n' + lineLink_(conf);
    } else if (open[n] && (sh ? nowMin >= sh.b + grace : (outAt >= 0 && nowMin >= outAt))) {
      key = n + '|out'; text = n + '，你今天 ' + open[n] + ' 上班，還沒打下班卡，請補打卡：\n・已經下班了：回覆「補下班 ' + (sh ? sh.out : '16:30') + '」（填實際下班時間），主管核准後算數\n・現在才要下班：直接按「下班」\n還在加班就先不用理會，下班時記得按「下班」。';
    }
    if (!key || log.sent[key]) return;
    linePost_('push', { to: emp['LINE'], messages: [lineMsg_(text)] }, conf);
    log.sent[key] = 1;
  });
  props.setProperty('remind', JSON.stringify(log));
}
