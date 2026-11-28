/**
 * سوبر ماركت جي جي — استقبال الطلبات وحسابات الزبائن في Google Sheet.
 *
 * يخدم أمرين عبر نفس الرابط:
 *  1) تسجيل الطلبات في ورقة "الطلبات".
 *  2) حسابات الزبائن (تسجيل/دخول/جلسة) في ورقة "الحسابات" — الرسالة فيها حقل action.
 *
 * طريقة الاستخدام (مرة واحدة): انظر README.md → "ربط الطلبات والحسابات بجوجل شيت".
 * هذا السكربت منفصل عن سكربت المنتجات الحالي، ويجب أن يُنشأ داخل ملف Google Sheet جديد للطلبات.
 * مهم: ورقة "الحسابات" تحتوي بصمات كلمات المرور وأرقام الجلسات، فلا تشارك الملف مع أحد.
 */

const SHEET_NAME = 'الطلبات';

const USERS_SHEET = 'الحسابات';
const USER_HEADERS = ['الهاتف', 'الاسم', 'الملح', 'بصمة كلمة المرور', 'بصمة رمز الجلسة', 'انتهاء الجلسة', 'تاريخ التسجيل'];
const SESSION_DAYS = 30;
const MAX_FAILS = 5;          // محاولات دخول فاشلة مسموحة
const LOCK_SECONDS = 600;     // مدة الإيقاف المؤقت بعد تجاوزها (10 دقائق)

const HEADERS = [
  'رقم الطلب', 'التاريخ', 'الفرع', 'الاسم', 'الهاتف',
  'طريقة الاستلام', 'العنوان', 'ملاحظات', 'الأصناف', 'الإجمالي (د.أ)', 'الحالة'
];

// الفروع المسموحة (يجب أن تطابق أسماء الفروع في index.html تماماً)
const ALLOWED_BRANCHES = ['الفرع الرئيسي - عبدون', 'فرع النخيل'];
const MAX_ITEMS = 100;

// فتح الرابط من المتصفح يؤكد فقط أن السكربت شغال
function doGet() {
  return ContentService.createTextOutput('Orders endpoint is running');
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    lock.waitLock(15000);
    locked = true;

    const order = JSON.parse(e.postData.contents);

    // رسائل الحسابات تحمل action؛ الطلبات القديمة لا تحمله
    if (order && typeof order.action === 'string') return json_(handleAuth_(order));

    const problem = validate_(order);
    if (problem) return json_({ ok: false, error: problem });

    const sheet = getSheet_();

    // منع تسجيل نفس الطلب مرتين (يتكرر لو ضغط الزبون "إرسال" أكثر من مرة)
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().map(r => String(r[0]));
      if (ids.indexOf(order.orderId) !== -1) return json_({ ok: true, duplicate: true });
    }

    const total = order.items.reduce((sum, i) => sum + i.price * i.qty, 0);
    const itemsText = order.items.map(i =>
      i.name + ' × ' + i.qty + (i.barcode ? ' (' + i.barcode + ')' : '') +
      ' = ' + (i.price * i.qty).toFixed(2)
    ).join('\n');

    const row = [
      order.orderId,
      Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'),
      order.branch,
      order.name,
      order.phone,
      order.mode,
      order.address || '',
      order.notes || '',
      itemsText,
      total.toFixed(2),
      'جديد'
    ].map(clean_);

    // تنسيق "نص" يمنع تنفيذ أي معادلة قد يكتبها شخص خبيث في الاسم أو الملاحظات
    const target = sheet.getRange(sheet.getLastRow() + 1, 1, 1, HEADERS.length);
    target.setNumberFormat('@');
    target.setValues([row]);

    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    if (locked) lock.releaseLock();
  }
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setRightToLeft(true);
  }
  return sheet;
}

function validate_(o) {
  if (!o || typeof o !== 'object') return 'bad payload';
  if (typeof o.orderId !== 'string' || !/^JJ-[0-9A-Z-]{6,30}$/.test(o.orderId)) return 'bad orderId';
  if (ALLOWED_BRANCHES.indexOf(o.branch) === -1) return 'bad branch';
  if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 100) return 'bad name';
  if (typeof o.phone !== 'string' || !/^[+\d][\d\s\-()]{6,25}$/.test(o.phone)) return 'bad phone';
  if (o.mode !== 'توصيل' && o.mode !== 'استلام من الفرع') return 'bad mode';
  if (!Array.isArray(o.items) || o.items.length < 1 || o.items.length > MAX_ITEMS) return 'bad items';
  for (const i of o.items) {
    if (!i || typeof i.name !== 'string' || !i.name || i.name.length > 200) return 'bad item name';
    if (!Number.isInteger(i.qty) || i.qty < 1 || i.qty > 99) return 'bad qty';
    if (typeof i.price !== 'number' || !isFinite(i.price) || i.price < 0 || i.price > 100000) return 'bad price';
  }
  return null;
}

function clean_(v) {
  return String(v == null ? '' : v).slice(0, 2000);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ===================== الحسابات =====================

function handleAuth_(req) {
  const phone = normPhone_(req.phone);
  if (!phone) return { ok: false, error: 'bad_phone' };

  const sheet = getUsersSheet_();
  const found = findUser_(sheet, phone);

  switch (req.action) {
    case 'register': {
      const name = String(req.name || '').trim();
      const password = String(req.password || '');
      if (!name || name.length > 100) return { ok: false, error: 'bad_name' };
      if (password.length < 6 || password.length > 72) return { ok: false, error: 'bad_password' };
      if (found) return { ok: false, error: 'exists' };

      const salt = Utilities.getUuid();
      const token = newToken_();
      const row = [phone, name, salt, hash_(salt, password), hash_('tok', token), sessionExpiry_(), nowText_()].map(clean_);
      const target = sheet.getRange(sheet.getLastRow() + 1, 1, 1, USER_HEADERS.length);
      target.setNumberFormat('@');   // يمنع تنفيذ أي معادلة في الاسم
      target.setValues([row]);
      return { ok: true, token: token, name: name, phone: phone };
    }

    case 'login': {
      if (isLocked_(phone)) return { ok: false, error: 'locked' };
      const password = String(req.password || '');
      const user = found ? sheet.getRange(found, 1, 1, USER_HEADERS.length).getValues()[0].map(String) : null;
      if (!user || hash_(user[2], password) !== user[3]) {
        registerFail_(phone);
        return { ok: false, error: 'invalid' };   // نفس الرسالة لرقم غير موجود أو كلمة مرور خاطئة
      }
      clearFails_(phone);
      const token = newToken_();
      sheet.getRange(found, 5, 1, 2).setValues([[hash_('tok', token), sessionExpiry_()]]);
      return { ok: true, token: token, name: user[1], phone: phone };
    }

    case 'session': {
      if (!found) return { ok: false, error: 'invalid' };
      const user = sheet.getRange(found, 1, 1, USER_HEADERS.length).getValues()[0].map(String);
      const valid = user[4] && user[4] === hash_('tok', String(req.token || '')) && Number(user[5]) > Date.now();
      return valid ? { ok: true, name: user[1], phone: phone } : { ok: false, error: 'invalid' };
    }

    case 'logout': {
      if (found) {
        const user = sheet.getRange(found, 1, 1, USER_HEADERS.length).getValues()[0].map(String);
        if (user[4] && user[4] === hash_('tok', String(req.token || ''))) sheet.getRange(found, 5, 1, 2).setValues([['', '']]);
      }
      return { ok: true };
    }

    default:
      return { ok: false, error: 'bad_action' };
  }
}

// يوحّد صيغة الرقم: 0791234567 و +962791234567 و 00962791234567 كلها تصبح 962791234567
function normPhone_(p) {
  let d = String(p == null ? '' : p).replace(/\D/g, '');
  if (d.indexOf('00') === 0) d = d.slice(2);
  if (d.length === 10 && d.charAt(0) === '0') d = '962' + d.slice(1);
  return /^\d{9,15}$/.test(d) ? d : null;
}

function hash_(salt, text) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function newToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function sessionExpiry_() {
  return String(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
}

function nowText_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
}

function getUsersSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(USERS_SHEET);
  if (!sheet) sheet = ss.insertSheet(USERS_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(USER_HEADERS);
    sheet.getRange(1, 1, 1, USER_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setRightToLeft(true);
  }
  return sheet;
}

// رقم الصف (من 1) للمستخدم أو 0 إن لم يوجد
function findUser_(sheet, phone) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const phones = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < phones.length; i++) {
    if (String(phones[i][0]) === phone) return i + 2;
  }
  return 0;
}

// حماية من تخمين كلمات المرور: بعد 5 محاولات فاشلة يُوقَف الدخول لهذا الرقم 10 دقائق
function isLocked_(phone) {
  return Number(CacheService.getScriptCache().get('fail:' + phone) || 0) >= MAX_FAILS;
}

function registerFail_(phone) {
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('fail:' + phone) || 0) + 1;
  cache.put('fail:' + phone, String(n), LOCK_SECONDS);
}

function clearFails_(phone) {
  CacheService.getScriptCache().remove('fail:' + phone);
}
