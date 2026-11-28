/**
 * Nhận xác nhận tham dự từ thiệp kỷ yếu:
 *  1) Ghi vào Google Sheet (tab "XacNhan")
 *  2) Báo về cho bạn qua email và/hoặc Telegram
 *
 * Cách dùng: mở Google Sheet > Tiện ích mở rộng > Apps Script > dán toàn bộ file này.
 * Điền NOTIFY_EMAIL bên dưới (và Telegram nếu muốn, xem hướng dẫn ở cuối file).
 */

const SHEET_NAME = 'XacNhan';
const NOTIFY_EMAIL = '';      // ví dụ: 'ban@gmail.com' (để trống = không gửi email)

// ---- Nhận dữ liệu từ thiệp ----
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const d = JSON.parse(e.postData.contents);
    const row = {
      code: clean_(d.code, 40),
      name: clean_(d.name, 60),
      status: d.status === 'Tham gia' ? 'Tham gia' : 'Vắng mặt',
      message: clean_(d.message, 500)
    };
    if (!row.name) return json_({ status: 'error', message: 'Thiếu tên' });

    const sh = sheet_();
    sh.appendRow([new Date(), row.code, row.name, row.status, row.message]);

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
    '\n\nTổng cộng: ' + t.yes + ' người đi, ' + t.no + ' người vắng';

  if (NOTIFY_EMAIL) {
    try { MailApp.sendEmail(NOTIFY_EMAIL, 'Kỷ yếu: ' + row.name + ' – ' + row.status, text); } catch (e) {}
  }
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
    sh.appendRow(['Thời gian', 'Mã', 'Tên', 'Tham dự', 'Lời nhắn']);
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

// ---- Chạy thử trong trình soạn thảo (bấm Run để cấp quyền email) ----
function testNotify() {
  notify_({ name: 'Bạn Thử Nghiệm', status: 'Tham gia', message: 'Thử thông báo' }, { yes: 1, no: 0 });
}

/**
 * TELEGRAM (tuỳ chọn, miễn phí, điện thoại rung ngay):
 * 1. Telegram > tìm @BotFather > gửi /newbot > làm theo > nhận TOKEN.
 * 2. Mở bot vừa tạo, bấm Start, gửi 1 tin bất kỳ.
 * 3. Mở trình duyệt: https://api.telegram.org/bot<TOKEN>/getUpdates
 *    -> tìm "chat":{"id": 123456789 ...} -> đó là CHAT_ID.
 * 4. Apps Script > Cài đặt dự án (bánh răng) > Thuộc tính tập lệnh > Thêm:
 *    TELEGRAM_TOKEN = <token>,  TELEGRAM_CHAT_ID = <chat id>
 *    (Không dán token vào file HTML của thiệp.)
 *
 * TRIỂN KHAI:
 * Triển khai > Quản lý bản triển khai > bút chì > Phiên bản mới > Triển khai.
 * Làm vậy thì link /exec cũ trong thiệp vẫn dùng được.
 * Lần đầu có thể phải bấm Run testNotify và đồng ý cấp quyền gửi email.
 */
