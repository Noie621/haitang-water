/**
 * 海棠島 訂單紀錄 — LINE 機器人（和 程式碼.gs 放在同一個 Apps Script 專案）
 *
 * 在 LINE 群組裡：
 *   #訂單 <客人的訊息>   → Claude 整理成訂單，寫進試算表
 *   @機器人 <客人的訊息> → 同上
 *   #今天 / #明天        → 列出當天待完成訂單
 *   #說明                → 使用說明
 *   #ID                  → 顯示這個群組的 ID（設定 LINE_ALLOWED_IDS 用）
 *
 * 需要的指令碼屬性：
 *   LINE_CHANNEL_TOKEN  LINE Messaging API 的 Channel access token
 *   LINE_WEBHOOK_KEY    自己取的一串亂碼，放在 Webhook 網址的 ?key= 後面
 *   LINE_ALLOWED_IDS    允許使用的群組 ID（或個人 ID），多個用逗號隔開
 *   ANTHROPIC_API_KEY   Claude API 金鑰
 */

const CLAUDE_MODEL = 'claude-opus-5-5';
const CLAUDE_EFFORT = 'low'; // 整理訂單是單純的工作，low 比較快，也比較省

function doPost(e) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('LINE_WEBHOOK_KEY');
  // 網址沒帶正確的 key 就不處理（網頁網址是公開的，靠這個擋掉假冒的請求）
  if (!key || !e || !e.parameter || e.parameter.key !== key) return text_('forbidden');

  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return text_('bad request'); }

  (body.events || []).forEach(ev => {
    try { handleLineEvent_(ev); } catch (err) { console.error(err && err.stack || err); }
  });
  return text_('OK');
}

function handleLineEvent_(ev) {
  if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text') return;
  if (ev.deliveryContext && ev.deliveryContext.isRedelivery && seen_(ev.webhookEventId)) return;
  seen_(ev.webhookEventId);

  const msg = String(ev.message.text || '').trim();
  const src = ev.source || {};
  const sourceId = src.groupId || src.roomId || src.userId || '';
  const mentioned = ((ev.message.mention || {}).mentionees || []).some(m => m.isSelf);
  const cmd = msg.replace(/^＃/, '#');

  if (/^#ID\b/i.test(cmd)) return reply_(ev.replyToken, '這裡的 ID：\n' + sourceId);
  const isOrder = /^#訂單/.test(cmd) || mentioned;
  const isQuery = /^#(今天|明天|說明)/.test(cmd);
  if (!isOrder && !isQuery) return; // 一般聊天不理

  if (!allowed_(sourceId)) {
    return reply_(ev.replyToken, '這個聊天室還沒開放使用訂單小幫手。\n請管理者把下面的 ID 加到 LINE_ALLOWED_IDS：\n' + sourceId);
  }

  if (/^#說明/.test(cmd)) return reply_(ev.replyToken, helpText_());
  if (/^#今天/.test(cmd)) return reply_(ev.replyToken, dayList_(0));
  if (/^#明天/.test(cmd)) return reply_(ev.replyToken, dayList_(1));

  // 建立訂單：拿掉開頭的 #訂單 和 @提及
  let content = cmd.replace(/^#訂單[\s:：]*/, '');
  if (mentioned) content = stripMentions_(content, ev.message.mention.mentionees);
  if (!content.trim()) return reply_(ev.replyToken, '請在「#訂單」後面貼上客人的訊息。');

  reply_(ev.replyToken, createOrdersFromText_(content));
}

/** 用 Claude 把訊息整理成訂單，寫入試算表，回傳要回覆的文字 */
function createOrdersFromText_(content) {
  let result;
  try {
    result = extractOrders_(content);
  } catch (err) {
    console.error(err);
    return '抱歉，AI 整理失敗：' + err.message + '\n請稍後再試，或到網頁手動新增。\n' + appUrl_();
  }

  if (!result.orders.length) {
    return '看不出這段訊息裡的訂單。\n' + (result.question || '請補上活動日期和客人姓名再傳一次。');
  }

  const lines = [];
  const problems = [];
  result.orders.forEach(o => {
    try {
      const clean = cleanOrder_(o);
      insertOrder_(clean);
      lines.push('✅ ' + orderText_(clean));
    } catch (err) {
      problems.push('⚠️ ' + (o.name || '（沒有姓名）') + '：' + err.message);
    }
  });

  const out = [];
  if (lines.length) out.push('已建立 ' + lines.length + ' 筆訂單：\n\n' + lines.join('\n\n'));
  if (problems.length) out.push('沒有建立：\n' + problems.join('\n') + '\n請補上資料後再傳一次。');
  if (result.question && lines.length) out.push('📝 ' + result.question);
  out.push('有錯請到網頁勾掉重建：' + appUrl_());
  return out.join('\n\n');
}

/** 呼叫 Claude API，回傳 {orders:[...], question:''} */
function extractOrders_(content) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!apiKey) throw new Error('尚未設定 ANTHROPIC_API_KEY');

  const now = new Date();
  const today = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  const weekday = '日一二三四五六'[Number(Utilities.formatDate(now, TZ, 'u')) % 7];

  const system = [
    '你是海棠島水域遊憩中心（SUP、獨木舟等水上活動）的訂單整理助手。',
    '同事會貼上客人傳來的訂位訊息（可能是聊天紀錄、口語、錯字），請整理成訂單。',
    '規則：',
    '- date 用 YYYY-MM-DD。「明天」「下週六」「12/6」這類說法，依照使用者提供的今天日期換算；沒寫年份時取今天之後最近的那一天。',
    '- time 用 24 小時制 HH:mm。「早上 9 點」→ 09:00，「下午兩點半」→ 14:30。沒提到時間就留空字串。',
    '- people 是總人數的阿拉伯數字字串（「大人 3 小孩 2」→ "5"，並把大人小孩的分配寫進 note）。',
    '- amount 只填數字字串，沒提到就留空字串。不要自己計算價格。',
    '- item 從選項中選最接近的；看不出來就選「其他」，並把原本的說法寫進 note。',
    '- note 放其他有用的資訊：大人小孩人數、接送、身高體重、裝備尺寸、特殊需求。不要重複其他欄位已有的內容。',
    '- 不確定的資訊不要編造，留空字串。',
    '- 一段訊息可能有多筆訂單（不同日期或不同客人），分開列出。完全不是訂單時 orders 給空陣列。',
    '- 缺活動日期或客人姓名時，仍然列出該筆（缺的欄位留空），並在 question 用一句話請同事補上。沒有要問的就給空字串。'
  ].join('\n');

  const orderSchema = {
    type: 'object',
    properties: {
      date: { type: 'string' }, time: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' },
      people: { type: 'string' }, item: { type: 'string', enum: ITEMS }, amount: { type: 'string' }, note: { type: 'string' }
    },
    required: ['date', 'time', 'name', 'phone', 'people', 'item', 'amount', 'note'],
    additionalProperties: false
  };

  const payload = {
    model: CLAUDE_MODEL,
    max_tokens: 8000,
    fallbacks: 'default',
    system: system,
    output_config: {
      effort: CLAUDE_EFFORT,
      format: {
        type: 'json_schema',
        schema: {
          type: 'object',
          properties: { orders: { type: 'array', items: orderSchema }, question: { type: 'string' } },
          required: ['orders', 'question'],
          additionalProperties: false
        }
      }
    },
    messages: [{
      role: 'user',
      content: '今天是 ' + today + '（星期' + weekday + '）。\n項目選項：' + ITEMS.join('、') +
        '\n\n<客人訊息>\n' + content.slice(0, 4000) + '\n</客人訊息>'
    }]
  };

  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01'
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const code = res.getResponseCode();
  let data = {};
  try { data = JSON.parse(res.getContentText()); } catch (err) {}
  if (code !== 200) {
    const msg = (data.error && data.error.message) || ('HTTP ' + code);
    if (code === 401) throw new Error('Claude API 金鑰錯誤');
    if (code === 429 || code === 529) throw new Error('Claude 目前太忙');
    throw new Error(msg);
  }
  if (data.stop_reason === 'refusal') throw new Error('這段訊息無法處理');
  if (data.stop_reason === 'max_tokens') throw new Error('訊息太長');

  const textBlock = (data.content || []).filter(b => b.type === 'text').pop();
  if (!textBlock) throw new Error('沒有收到整理結果');
  const parsed = JSON.parse(textBlock.text);
  return { orders: parsed.orders || [], question: parsed.question || '' };
}

/* ===== LINE 工具 ===== */

function reply_(replyToken, message) {
  const token = PropertiesService.getScriptProperties().getProperty('LINE_CHANNEL_TOKEN');
  if (!token || !replyToken) return;
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ replyToken: replyToken, messages: [{ type: 'text', text: String(message).slice(0, 4900) }] }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) console.error('LINE 回覆失敗：' + res.getContentText());
}

function allowed_(id) {
  const raw = PropertiesService.getScriptProperties().getProperty('LINE_ALLOWED_IDS') || '';
  return !!id && raw.split(/[,，\s]+/).indexOf(id) !== -1;
}

/** 記住處理過的事件，避免 LINE 重送時建立重複訂單 */
function seen_(eventId) {
  if (!eventId) return false;
  const cache = CacheService.getScriptCache();
  if (cache.get('ev_' + eventId)) return true;
  cache.put('ev_' + eventId, '1', 21600);
  return false;
}

function stripMentions_(text, mentionees) {
  // 從後面往前刪，位置才不會跑掉
  (mentionees || []).filter(m => m.isSelf).sort((a, b) => b.index - a.index)
    .forEach(m => { text = text.slice(0, m.index) + text.slice(m.index + m.length); });
  return text.replace(/^#訂單[\s:：]*/, '').trim();
}

function dayList_(offset) {
  const day = Utilities.formatDate(new Date(Date.now() + offset * 864e5), TZ, 'yyyy-MM-dd');
  const list = readPending_().filter(o => o.date === day);
  const label = (offset ? '明天 ' : '今天 ') + mdw_(day);
  if (!list.length) return label + ' 沒有待完成的訂單。';
  const people = list.reduce((s, o) => s + (Number(o.people) || 0), 0);
  return label + ' 共 ' + list.length + ' 筆' + (people ? '、' + people + ' 人' : '') + '：\n\n' +
    list.map(orderText_).join('\n\n');
}

function helpText_() {
  return [
    '📋 訂單小幫手用法',
    '',
    '#訂單 + 客人的訊息 → 自動整理成訂單',
    '例：#訂單 王小明 12/6 早上9點 SUP 大人2小孩1 0912345678',
    '（也可以 @我 再貼訊息）',
    '',
    '#今天、#明天 → 列出當天訂單',
    '',
    '修改或刪除請到網頁：',
    appUrl_()
  ].join('\n');
}

function text_(s) {
  return ContentService.createTextOutput(s);
}
