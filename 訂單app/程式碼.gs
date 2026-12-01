/**
 * 海棠島 訂單紀錄 App — 後端（Google Apps Script）
 *
 * 需要的指令碼屬性（專案設定 → 指令碼屬性）：
 *   APP_PASSCODE  通關密碼（必填）
 *   SHEET_ID      存訂單的試算表 ID（選填；沒填會用綁定的試算表，或自動建一個新的）
 */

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
  const o = cleanOrder_(order);
  const id = Utilities.getUuid().slice(0, 8);
  withLock_(() => {
    const sh = getSheet_();
    const row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, HEADERS.length)
      .setNumberFormat('@')
      .setValues([[id, now_(), o.date, o.time, o.name, o.phone, o.people, o.item, o.amount, o.note, PENDING, '']]);
  });
  return { id: id, orders: readPending_() };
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
