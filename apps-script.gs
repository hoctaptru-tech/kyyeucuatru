/**
 * Nhận xác nhận tham dự từ thiệp kỷ yếu:
 *  1) Ghi vào Google Sheet (tab "XacNhan")
 *  2) Báo về cho bạn qua Telegram
 *
 * Cách dùng: mở Google Sheet > Tiện ích mở rộng > Apps Script > dán toàn bộ file này.
 * Token và chat id của bot Telegram KHÔNG viết vào file này, mà lưu trong
 * Cài đặt dự án > Thuộc tính tập lệnh (xem hướng dẫn ở cuối file).
 */

const SHEET_NAME = 'XacNhan';

// ---- Nhận dữ liệu từ thiệp ----
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const d = JSON.parse(e.postData.contents);
    if (!secretOk_(d.secret)) return json_({ status: 'error', message: 'forbidden' });   // chỉ nhận qua Cloudflare Worker
    delete d.secret;
    if (d.update_id !== undefined) return botCommand_(d);   // tin nhắn từ Telegram gửi tới
    const row = {
      code: clean_(d.code, 40),
      from: clean_(d.from, 40),
      name: clean_(d.name, 60),
      status: d.status === 'Tham gia' ? 'Tham gia' : 'Vắng mặt',
      message: clean_(d.message, 500)
    };
    if (!row.name) return json_({ status: 'error', message: 'Thiếu tên' });
    if (spam_(row)) return json_({ status: 'success' });   // chống spam: im lặng bỏ qua

    const sh = sheet_();
    sh.appendRow([new Date(), row.code, row.name, row.status, row.message, row.from]);

    const t = totals_(sh);
    notify_(row, t);
    return json_({ status: 'success' });
  } catch (err) {
    return json_({ status: 'error', message: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Mã bí mật dùng chung với Cloudflare Worker (Thuộc tính tập lệnh: WORKER_SECRET).
// Chưa đặt thuộc tính này thì chưa bắt buộc (để chuyển đổi an toàn); đặt rồi thì link /exec trực tiếp không còn dùng được.
function secretOk_(s) {
  const w = PropertiesService.getScriptProperties().getProperty('WORKER_SECRET');
  return !w || s === w;
}

// Chống spam: cùng một tên + lựa chọn chỉ nhận 1 lần/phút, tối đa 20 xác nhận/phút
function spam_(row) {
  const c = CacheService.getScriptCache();
  const k = 'r:' + row.name.toLowerCase() + ':' + row.status;
  if (c.get(k)) return true;
  const n = Number(c.get('cnt') || 0);
  if (n >= 20) return true;
  c.put(k, '1', 60);
  c.put('cnt', String(n + 1), 60);
  return false;
}

// ---- Tra tên khách theo mã (tab "KhachMoi": cột A mã, B tên, C chức danh) ----
function doGet(e) {
  const code = e && e.parameter && e.parameter.code;
  if (!code) return json_({ status: 'ok' });
  if (!secretOk_(e.parameter.secret)) return json_({ status: 'notfound' });
  const sh = SpreadsheetApp.getActive().getSheetByName('KhachMoi');
  if (sh) {
    const rows = sh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]).trim() === String(code).trim()) {
        return json_({ status: 'success', name: rows[i][1], title: rows[i][2] || '' });
      }
    }
  }
  return json_({ status: 'notfound' });
}

// ---- Báo về cho chủ thiệp ----
function notify_(row, t) {
  const NL = String.fromCharCode(10);
  const icon = row.status === 'Tham gia' ? '🎓' : '😢';
  const lines = [icon + ' ' + row.name + ' – ' + row.status];
  if (row.message) lines.push('Lời nhắn: ' + row.message);
  if (row.from) lines.push('(Khách của: ' + row.from + ')');
  lines.push('');
  lines.push('Tổng cộng: ' + t.yes + ' người đi, ' + t.no + ' người vắng');
  const text = lines.join(NL);

  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('TELEGRAM_TOKEN');
  const chat = props.getProperty('TELEGRAM_CHAT_ID');
  if (token && chat) {
    try {
      UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'post',
        payload: { chat_id: chat, text: text },
        muteHttpExceptions: true
      });
    } catch (e) {}
  }
}

// ---- Lệnh cho bot Telegram ----
// /start /tonghop /dithamgia /vang /thongke /moinhat /help  (menu lệnh: chạy hàm datLenhBot một lần)
function botCommand_(u) {
  const m = u.message || u.edited_message;
  if (!m || !m.text) return json_({ ok: true });
  const props = PropertiesService.getScriptProperties();
  // Chỉ trả lời đúng chủ thiệp (chat id đã lưu), người lạ nhắn bot sẽ bị bỏ qua
  if (String(m.chat.id) !== String(props.getProperty('TELEGRAM_CHAT_ID'))) return json_({ ok: true });
  const cmd = m.text.trim().split(/[\s@]/)[0].toLowerCase();
  const NL = String.fromCharCode(10);
  const g = list_();
  const fmt = (title, arr) => title + ' (' + arr.length + ')' + NL + (arr.length ? arr.map((x, i) => (i + 1) + '. ' + x).join(NL) : '— chưa có —');
  const menu = '/tonghop – ai đi, ai không đi' + NL + '/dithamgia – chỉ người đi' + NL + '/vang – chỉ người không đi' + NL +
               '/thongke – số liệu và khách theo người mời' + NL + '/moinhat – 5 phản hồi mới nhất';
  let text;
  if (cmd === '/start') {
    text = '🎓 Chào Trụ! Mình là trợ lý thiệp kỷ yếu 12A3.' + NL + 'Mỗi khi có người xác nhận, mình sẽ báo ngay ở đây.' + NL + NL +
           '📊 Hiện tại: ' + g.yes.length + ' người đi · ' + g.no.length + ' người không đi · ' + g.items.length + ' phản hồi.' + NL + NL +
           '📅 Chụp ảnh ngày 24/01/2027 – còn ' + daysLeft_() + ' ngày nữa.' + NL + NL + 'Bạn có thể bấm:' + NL + menu;
  } else if (cmd === '/tonghop' || cmd === '/danhsach') text = fmt('🎓 ĐI', g.yes) + NL + NL + fmt('😢 KHÔNG ĐI', g.no);
  else if (cmd === '/dithamgia' || cmd === '/di') text = fmt('🎓 ĐI', g.yes);
  else if (cmd === '/vang' || cmd === '/khongdi') text = fmt('😢 KHÔNG ĐI', g.no);
  else if (cmd === '/thongke') {
    const by = {};
    g.items.forEach(x => { const k = x.from || '(không rõ người mời)'; by[k] = by[k] || { y: 0, n: 0 }; if (x.status === 'Tham gia') by[k].y++; else by[k].n++; });
    const rows = Object.keys(by).sort((a, b) => by[b].y - by[a].y).map(k => '• ' + k + ': ' + by[k].y + ' đi, ' + by[k].n + ' vắng');
    text = '📊 THỐNG KÊ' + NL + 'Đi: ' + g.yes.length + ' · Không đi: ' + g.no.length + ' · Tổng: ' + g.items.length + NL +
           '📅 Còn ' + daysLeft_() + ' ngày đến buổi chụp.' + NL + NL + 'Theo người mời:' + NL + (rows.length ? rows.join(NL) : '— chưa có —');
  } else if (cmd === '/moinhat') {
    const rows = g.items.slice().sort((a, b) => b.time - a.time).slice(0, 5).map(x =>
      (x.status === 'Tham gia' ? '🎓 ' : '😢 ') + x.name + ' – ' + Utilities.formatDate(new Date(x.time), 'Asia/Ho_Chi_Minh', 'dd/MM HH:mm') + (x.message ? NL + '   “' + x.message + '”' : ''));
    text = '🕒 5 PHẢN HỒI MỚI NHẤT' + NL + NL + (rows.length ? rows.join(NL + NL) : '— chưa có —');
  } else text = 'Lệnh có thể dùng:' + NL + menu;
  tg_(props.getProperty('TELEGRAM_CHAT_ID'), text);
  return json_({ ok: true });
}

// Lấy danh sách theo tên; ai gửi nhiều lần thì tính lần gửi sau cùng
function list_() {
  const sh = sheet_(), last = sh.getLastRow();
  const latest = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, 6).getValues().forEach(r => {
    const name = String(r[2]).trim();
    if (name) latest[name.toLowerCase()] = { name: name, status: r[3], message: String(r[4] || ''), from: String(r[5] || ''), time: r[0] };
  });
  const items = Object.keys(latest).map(k => latest[k]);
  const yes = [], no = [];
  items.forEach(x => {
    const label = x.name + (x.from ? ' (khách của ' + x.from + ')' : '');
    (x.status === 'Tham gia' ? yes : no).push(label);
  });
  return { yes: yes, no: no, items: items };
}

function daysLeft_() {
  return Math.max(0, Math.ceil((new Date('2027-01-24T00:00:00+07:00') - new Date()) / 86400000));
}

// Chạy 1 lần: hiện danh sách lệnh khi bấm nút "/" hoặc "Menu" trong khung chat bot
function datLenhBot() {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  const commands = [
    { command: 'tonghop', description: 'Ai đi, ai không đi' },
    { command: 'dithamgia', description: 'Chỉ danh sách người đi' },
    { command: 'vang', description: 'Chỉ danh sách người không đi' },
    { command: 'thongke', description: 'Số liệu & khách theo người mời' },
    { command: 'moinhat', description: '5 phản hồi mới nhất' }
  ];
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/setMyCommands', {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ commands: commands }), muteHttpExceptions: true });
  Logger.log(res.getContentText());
}

// Gửi tin Telegram (tự cắt nếu dài quá 4000 ký tự)
function tg_(chat, text) {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  if (!token) return;
  for (let i = 0; i < text.length; i += 4000) {
    UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ chat_id: String(chat).trim(), text: text.slice(i, i + 4000) }), muteHttpExceptions: true
    });
  }
}

// ---- Tiện ích ----
function sheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(['Thời gian', 'Mã', 'Tên', 'Tham dự', 'Lời nhắn', 'Người mời']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function totals_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return { yes: 0, no: 0 };
  const vals = sh.getRange(2, 4, last - 1, 1).getValues();
  let yes = 0, no = 0;
  vals.forEach(v => { if (v[0] === 'Tham gia') yes++; else no++; });
  return { yes: yes, no: no };
}

// Chặn chèn công thức vào Sheet (=, +, -, @ ở đầu ô)
function clean_(v, max) {
  let x = String(v == null ? '' : v).trim().slice(0, max);
  if (/^[=+\-@]/.test(x)) x = "'" + x;
  return x;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---- Chạy thử trong trình soạn thảo ----
// Bước A: nhắn "hi" cho bot trên Telegram, rồi chạy hàm này. Xem chat id trong Nhật ký thực thi.
function layChatId() {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  if (!token) throw new Error('Chưa có TELEGRAM_TOKEN trong Thuộc tính tập lệnh');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getUpdates', { muteHttpExceptions: true });
  const data = JSON.parse(res.getContentText());
  const ids = {};
  (data.result || []).forEach(u => {
    const m = u.message || u.edited_message || u.channel_post;
    if (m && m.chat) ids[m.chat.id] = (m.chat.first_name || m.chat.title || '') + ' ' + (m.chat.last_name || '');
  });
  Logger.log(Object.keys(ids).length ? 'CHAT ID của bạn: ' + JSON.stringify(ids) : 'Chưa thấy tin nhắn nào. Hãy mở bot trên Telegram, bấm Start, gửi "hi" rồi chạy lại.');
}

// Bước 0: chạy hàm này để xem Thuộc tính tập lệnh đã lưu đúng tên chưa (không lộ token).
function kiemTra() {
  const p = PropertiesService.getScriptProperties();
  const keys = p.getKeys();
  Logger.log('Các thuộc tính đang có: ' + (keys.length ? keys.map(k => '[' + k + ']').join(' ') : '(chưa có gì)'));
  const t = p.getProperty('TELEGRAM_TOKEN');
  Logger.log(t ? 'TELEGRAM_TOKEN: có, dài ' + t.length + ' ký tự' + (/\s/.test(t) ? ' – CÓ KHOẢNG TRẮNG, hãy xóa!' : '') : 'TELEGRAM_TOKEN: CHƯA CÓ');
}

// Bước C (làm 1 lần sau khi triển khai phiên bản mới): nối bot với script để bot nhận được lệnh.
// Link /exec: dán link "URL ứng dụng web" ở mục Triển khai vào đây (cùng link đang dùng trong index.html).
const WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbzkChapmBjMbqkHCg21EprrDHFQbY9nn34qiORrJizzCHCkg59XeZ5wHYlvpFM69hPSxg/exec';
// Nếu dùng Cloudflare Worker (khuyên dùng, bot nhanh và không trả lời trùng): dán link Worker vào đây.
const WORKER_URL = 'https://kyyeucuatru.hoctaptru.workers.dev/api/telegram';
function secretParam_() {
  const w = PropertiesService.getScriptProperties().getProperty('WORKER_SECRET');
  return w && WORKER_URL ? '&secret_token=' + encodeURIComponent(w) : '';
}
function setWebhook() {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/setWebhook?drop_pending_updates=true&url=' + encodeURIComponent(WORKER_URL || WEBAPP_URL) + secretParam_(), { muteHttpExceptions: true });
  Logger.log(res.getContentText());
}

// Cho biết TELEGRAM_TOKEN đang lưu thuộc bot nào (tên @username) – hãy nhắn đúng bot này.
function botInfo() {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  const r = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getMe', { muteHttpExceptions: true }).getContentText());
  Logger.log(r.ok ? 'Token này thuộc bot: @' + r.result.username + ' (' + r.result.first_name + ')' : 'Token không hợp lệ: ' + JSON.stringify(r));
}

// Kiểm tra: Telegram đang gửi lệnh tới đâu và có lỗi gì không.
function webhookInfo() {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  Logger.log(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getWebhookInfo', { muteHttpExceptions: true }).getContentText());
  Logger.log('CHAT_ID đã lưu: ' + PropertiesService.getScriptProperties().getProperty('TELEGRAM_CHAT_ID'));
}

// Bước B: sau khi đã lưu TELEGRAM_CHAT_ID, chạy hàm này để bot gửi thử một tin cho bạn.
function testNotify() {
  notify_({ name: 'Bạn Thử Nghiệm', status: 'Tham gia', message: 'Thử thông báo', from: 'Nguyễn Quang Trụ' }, { yes: 1, no: 0 });
}

/**
 * CÀI ĐẶT TELEGRAM (một lần):
 * 1. Mở bot của bạn trên Telegram, bấm Start, gửi 1 tin bất kỳ (ví dụ "hi").
 * 2. Apps Script > bánh răng "Cài đặt dự án" > cuối trang "Thuộc tính tập lệnh" > Thêm:
 *      TELEGRAM_TOKEN = <token do BotFather đưa>
 *    Lưu. Rồi chọn hàm layChatId ở thanh trên > Chạy > xem "Nhật ký thực thi" để lấy chat id.
 * 3. Thêm thuộc tính thứ hai:  TELEGRAM_CHAT_ID = <chat id vừa lấy>
 * 4. Chạy hàm testNotify, đồng ý cấp quyền (cho phép kết nối ra ngoài). Telegram sẽ báo về tin thử.
 * 5. Triển khai > Quản lý bản triển khai > bút chì > Phiên bản mới > Triển khai
 *    (lần đầu đổi quyền như vậy bắt buộc phải tạo phiên bản mới).
 * Không dán token vào index.html hay vào code.
 */