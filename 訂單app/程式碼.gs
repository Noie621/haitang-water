/**
 * 海棠島 訂單紀錄 App — 後端（Google Apps Script）
 *
 * 需要的指令碼屬性（專案設定 → 指令碼屬性）：
 *   APP_PASSCODE  通關密碼（必填）
 *   SHEET_ID      存訂單的試算表 ID（選填；沒填會用綁定的試算表，或自動建一個新的）
 *   REMIND_EMAILS 收提醒信的信箱，多個用逗號隔開（選填；沒填就寄給部署者自己）
 *
 * 提醒信：前一天 20:00 寄隔天訂單總表；每筆訂單開始前 1 小時再寄一封。
 * 第一次新增訂單時會自動排好每 10 分鐘檢查一次；也可以手動執行 setupReminders。
 */

const SUMMARY_HOUR = 20;      // 前一天幾點寄總表
const REMIND_BEFORE_MIN = 60; // 開始前幾分鐘提醒

// 「項目」下拉選單的選項，要增減直接改這裡
const ITEMS = ['SUP 體驗', 'SUP 夜划', '獨木舟', '包團', '其他'];

const SHEET_NAME = '訂單紀錄';
const HEADERS = ['編號', '建立時間', '活動日期', '時間', '姓名', '電話', '人數', '項目', '金額', '備註', '狀態', '完成時間'];
const COL = {}; HEADERS.forEach((h, i) => COL[h] = i + 1);
const DONE = '已完成';
const PENDING = '未完成';
const TZ = 'Asia/Taipei';

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('海棠島訂單紀錄')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/* ===== 給網頁呼叫的函式 ===== */

function login(passcode) {
  checkPasscode_(passcode);
  return { items: ITEMS, orders: readPending_() };
}

function listOrders(passcode) {
  checkPasscode_(passcode);
  return readPending_();
}

function addOrder(passcode, order) {
  checkPasscode_(passcode);
  const id = insertOrder_(cleanOrder_(order));
  return { id: id, orders: readPending_() };
}

/** 寫入一筆已檢查過的訂單，回傳編號（網頁和 LINE 機器人共用） */
function insertOrder_(o) {
  const id = Utilities.getUuid().slice(0, 8);
  withLock_(() => {
    const sh = getSheet_();
    const row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, HEADERS.length)
      .setNumberFormat('@')
      .setValues([[id, now_(), o.date, o.time, o.name, o.phone, o.people, o.item, o.amount, o.note, PENDING, '']]);
  });
  try { ensureReminderTrigger_(); } catch (e) { console.warn('無法建立提醒排程：' + e.message); }
  return id;
}

/** done = true 標記完成（從列表隱藏）；false 復原 */
function setDone(passcode, id, done) {
  checkPasscode_(passcode);
  withLock_(() => {
    const sh = getSheet_();
    const row = findRow_(sh, String(id));
    if (!row) throw new Error('找不到這筆訂單，請重新整理。');
    sh.getRange(row, COL['狀態'], 1, 2)
      .setNumberFormat('@')
      .setValues([[done ? DONE : PENDING, done ? now_() : '']]);
  });
  return readPending_();
}

/* ===== Email 提醒 ===== */

/** 手動執行一次：建立每 10 分鐘檢查的排程 */
function setupReminders() {
  ensureReminderTrigger_();
  return '提醒排程已建立，收件人：' + reminderEmails_().join(', ');
}

/** 手動執行：寄一封測試信，確認收得到 */
function sendTestReminder() {
  MailApp.sendEmail({
    to: reminderEmails_().join(','),
    subject: '【海棠島訂單】測試提醒信',
    body: '收到這封信，表示訂單提醒設定成功。\n\n訂單網頁：' + appUrl_()
  });
}

/** 排程每 10 分鐘呼叫 */
function checkReminders() {
  checkReminders_(new Date());
}

function checkReminders_(now) {
  withLock_(() => {
    const props = PropertiesService.getScriptProperties();
    const orders = readPending_();
    const to = reminderEmails_().join(',');
    const today = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
    const hour = Number(Utilities.formatDate(now, TZ, 'H'));

    // 1. 前一天晚上：隔天總表
    if (hour >= SUMMARY_HOUR && props.getProperty('SUMMARY_SENT_DATE') !== today) {
      const tomorrow = Utilities.formatDate(new Date(now.getTime() + 864e5), TZ, 'yyyy-MM-dd');
      const list = orders.filter(o => o.date === tomorrow);
      if (list.length) {
        const people = list.reduce((s, o) => s + (Number(o.people) || 0), 0);
        MailApp.sendEmail({
          to: to,
          subject: '【明天 ' + mdw_(tomorrow) + '】共 ' + list.length + ' 筆訂單' + (people ? '、' + people + ' 人' : ''),
          body: '明天的訂單：\n\n' + list.map(orderText_).join('\n\n') + '\n\n訂單網頁：' + appUrl_()
        });
      }
      props.setProperty('SUMMARY_SENT_DATE', today);
    }

    // 2. 開始前 1 小時
    let sent = {};
    try { sent = JSON.parse(props.getProperty('REMINDED_IDS') || '{}'); } catch (e) {}
    const kept = {};
    orders.forEach(o => {
      if (sent[o.id]) { kept[o.id] = 1; return; }
      if (!o.time) return;
      const mins = (new Date(o.date + 'T' + o.time + ':00+08:00') - now) / 60000;
      if (mins > 0 && mins <= REMIND_BEFORE_MIN) {
        MailApp.sendEmail({
          to: to,
          subject: '【' + Math.round(mins) + ' 分鐘後】' + o.time + ' ' + o.name + ' ' + [o.item, o.people ? o.people + ' 人' : ''].filter(String).join(' '),
          body: orderText_(o) + '\n\n訂單網頁：' + appUrl_()
        });
        kept[o.id] = 1;
      }
    });
    props.setProperty('REMINDED_IDS', JSON.stringify(kept)); // 只留還沒完成的，避免越存越多
  });
}

function ensureReminderTrigger_() {
  const exists = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'checkReminders');
  if (!exists) ScriptApp.newTrigger('checkReminders').timeBased().everyMinutes(10).create();
}

function reminderEmails_() {
  const raw = PropertiesService.getScriptProperties().getProperty('REMIND_EMAILS') || '';
  const list = raw.split(/[,，;\s]+/).filter(s => /@/.test(s));
  if (!list.length) list.push(Session.getEffectiveUser().getEmail());
  return list;
}

function orderText_(o) {
  return [
    '■ ' + mdw_(o.date) + ' ' + (o.time || '（未填時間）') + '　' + o.name,
    [o.item, o.people ? o.people + ' 人' : '', o.amount ? '$' + o.amount : ''].filter(String).join('・'),
    o.phone ? '電話：' + o.phone : '',
    o.note ? '備註：' + o.note : ''
  ].filter(String).join('\n');
}

function mdw_(ymd) {
  const p = ymd.split('-');
  const d = new Date(Date.UTC(+p[0], p[1] - 1, +p[2]));
  return (+p[1]) + '/' + (+p[2]) + '（' + '日一二三四五六'[d.getUTCDay()] + '）';
}

function appUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

/* ===== 內部 ===== */

function checkPasscode_(passcode) {
  const real = PropertiesService.getScriptProperties().getProperty('APP_PASSCODE');
  if (!real) throw new Error('尚未設定通關密碼：請在專案設定的指令碼屬性加上 APP_PASSCODE。');
  if (String(passcode || '') !== String(real)) throw new Error('通關密碼錯誤');
}

function getSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  const ss = SpreadsheetApp.create('海棠島訂單紀錄');
  props.setProperty('SHEET_ID', ss.getId());
  return ss;
}

/** 取得訂單工作表；已有同名但欄位不同的工作表時，不動它，改用「訂單紀錄_新版」 */
function getSheet_() {
  const ss = getSpreadsheet_();
  for (const name of [SHEET_NAME, SHEET_NAME + '_新版']) {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
      sh.setFrozenRows(1);
      sh.getRange(2, 1, sh.getMaxRows() - 1, HEADERS.length).setNumberFormat('@');
      return sh;
    }
    const head = sh.getRange(1, 1, 1, HEADERS.length).getDisplayValues()[0];
    if (head.join('|') === HEADERS.join('|')) return sh;
  }
  throw new Error('試算表裡的「訂單紀錄」工作表欄位不符，請聯絡管理者。');
}

function readPending_() {
  const sh = getSheet_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, HEADERS.length).getDisplayValues()
    .filter(r => r[0] && r[COL['狀態'] - 1] !== DONE)
    .map(r => ({
      id: r[0], created: r[1], date: r[2], time: r[3], name: r[4], phone: r[5],
      people: r[6], item: r[7], amount: r[8], note: r[9]
    }))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

function findRow_(sh, id) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  const ids = sh.getRange(2, 1, n, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === id) return i + 2;
  return 0;
}

function cleanOrder_(o) {
  o = o || {};
  const s = (v, max) => {
    let t = String(v == null ? '' : v).trim().slice(0, max);
    if (/^[=+\-@]/.test(t) && !/^\+?\d[\d\s-]*$/.test(t)) t = "'" + t; // 避免被當成公式
    return t;
  };
  const out = {
    date: s(o.date, 10), time: s(o.time, 5), name: s(o.name, 40), phone: s(o.phone, 30),
    people: s(o.people, 4), item: s(o.item, 30), amount: s(o.amount, 10).replace(/[,\s$元]/g, ''), note: s(o.note, 500)
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(out.date)) throw new Error('請填活動日期');
  if (out.time && !/^\d{2}:\d{2}$/.test(out.time)) throw new Error('時間格式不對');
  if (!out.name) throw new Error('請填姓名');
  if (out.people && !/^\d{1,4}$/.test(out.people)) throw new Error('人數請填數字');
  if (out.amount && !/^\d{1,9}$/.test(out.amount)) throw new Error('金額請填數字');
  return out;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function now_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
}
