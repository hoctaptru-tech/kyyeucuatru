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
    const row = {
      code: clean_(d.code, 40),
      from: clean_(d.from, 40),
      name: clean_(d.name, 60),
      status: d.status === 'Tham gia' ? 'Tham gia' : 'Vắng mặt',
      message: clean_(d.message, 500)
    };
    if (!row.name) return json_({ status: 'error', message: 'Thiếu tên' });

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

// ---- Tra tên khách theo mã (tab "KhachMoi": cột A mã, B tên, C chức danh) ----
function doGet(e) {
  const code = e && e.parameter && e.parameter.code;
  if (!code) return json_({ status: 'ok' });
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
  const icon = row.status === 'Tham gia' ? '🎓' : '😢';
  const text =
    icon + ' ' + row.name + ' – ' + row.status +
    (row.message ? '\nLời nhắn: ' + row.message : '') +
    (row.from ? '\n(Khách của: ' + row.from + ')' : '') +
    '\n\nTổng cộng: ' + t.yes + ' người đi, ' + t.no + ' người vắng';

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
