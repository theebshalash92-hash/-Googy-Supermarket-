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
// فروع نقطة البيع (pos.html): الحدادة هو الفرع الحالي، وتبقى القديمة مسموحة لقبول مبيعات قديمة لم تُرسل بعد
const POS_BRANCHES = ['فرع الحدادة', 'الفرع الرئيسي - عبدون', 'فرع النخيل'];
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
    if (order && typeof order.action === 'string') {
      if (order.action.indexOf('pos_') === 0) return json_(handlePos_(order));   // نقطة البيع
      return json_(handleAuth_(order));
    }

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

// ===================== نقطة البيع (pos.html) =====================
// ورقة "مبيعات": صف لكل صنف في الفاتورة. ورقة "حركات المخزون": صف لكل جرد/استلام.
// المتبقي لا يُخزَّن هنا، بل تحسبه الصفحة = مجموع الحركات − المبيع بعد أول حركة لكل صنف.
// الحماية: لا يعمل أي طلب بدون رمز المزامنة المحفوظ في Script properties باسم POS_PIN
// (Project Settings → Script properties → Add script property). بدونه يرفض السكربت كل طلبات نقطة البيع.

const POS_SALES_SHEET = 'مبيعات';
const POS_MOVES_SHEET = 'حركات المخزون';
const POS_SALES_HEADERS = ['رقم الفاتورة', 'التاريخ', 'الوقت (ms)', 'الفرع', 'الكاشير', 'القناة', 'الباركود', 'مفتاح الصنف', 'الصنف', 'الكمية', 'السعر', 'قيمة السطر', 'إجمالي الفاتورة', 'المستلم', 'الباقي', 'الشفت', 'الحبات بالعبوة'];
const POS_SALES_TEXT_COLS = [1, 2, 4, 5, 6, 7, 8, 9, 16];
// ورقة الشفتات: صف لكل شفت. الشفت المغلق لا يُعدَّل بعد حفظه (يُحفظ كما أُغلق).
const POS_EDITS_SHEET = 'تعديلات الأصناف';
const POS_EDITS_HEADERS = ['رقم', 'التاريخ', 'الوقت (ms)', 'مفتاح الصنف', 'الباركود', 'الاسم', 'الحجم', 'التصنيف', 'السعر', 'باركودات إضافية (JSON)', 'عدّله'];
const POS_EDITS_TEXT_COLS = [1, 2, 4, 5, 6, 7, 8, 10, 11];
const POS_SHIFTS_SHEET = 'شفتات';
const POS_SHIFTS_HEADERS = ['رقم الشفت', 'الشفت', 'الفرع', 'وقت الفتح (ms)', 'وقت الفتح', 'وقت الإغلاق (ms)', 'وقت الإغلاق', 'فتحه', 'أغلقه', 'العهدة', 'النقد المعدود', 'مصروفات', 'مسلّم للإدارة', 'المتروك', 'المتوقع', 'الفرق', 'عدد الفواتير', 'الإجمالي', 'كاش', 'كريم', 'طلبات', 'أشيائي', 'أول فاتورة', 'آخر فاتورة'];
const POS_SHIFTS_TEXT_COLS = [1, 2, 3, 5, 7, 8, 9, 23, 24];
const POS_SHIFT_NAMES = ['A', 'B', 'C'];
// ورقة الأصناف الجديدة المضافة من نقطة البيع (لا تُعدَّل بعد حفظها؛ انسخها إلى شيت المواد الرئيسي عند الحاجة)
const POS_ITEMS_SHEET = 'أصناف جديدة';
const POS_ITEMS_HEADERS = ['رقم', 'التاريخ', 'الوقت (ms)', 'الباركود', 'الاسم', 'الحجم', 'التصنيف', 'السعر', 'الكمية الافتتاحية', 'أضافه'];
const POS_ITEMS_TEXT_COLS = [1, 2, 4, 5, 6, 7, 10];
const POS_MOVES_HEADERS = ['رقم الحركة', 'التاريخ', 'الوقت (ms)', 'مفتاح الصنف', 'الباركود', 'الصنف', 'النوع', 'التغيير', 'الرصيد بعدها', 'بواسطة'];
const POS_MOVES_TEXT_COLS = [1, 2, 4, 5, 6, 7, 10];
const POS_CHANNELS = ['كاش', 'كريم', 'طلبات', 'أشيائي'];
const POS_MOVE_TYPES = ['استلام', 'جرد'];
const POS_MAX_FAILS = 10;

function handlePos_(req) {
  const pin = PropertiesService.getScriptProperties().getProperty('POS_PIN');
  if (!pin) return { ok: false, error: 'pin_not_set' };
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('posfail') || 0);
  if (fails >= POS_MAX_FAILS) return { ok: false, error: 'locked' };
  if (String(req.pin || '') !== pin) {
    cache.put('posfail', String(fails + 1), LOCK_SECONDS);
    return { ok: false, error: 'bad_pin' };
  }
  cache.remove('posfail');
  switch (req.action) {
    case 'pos_push': return posPush_(req);
    case 'pos_pull': return posPull_();
    default: return { ok: false, error: 'bad_action' };
  }
}

function posPush_(req) {
  const sales = Array.isArray(req.sales) ? req.sales : [];
  const moves = Array.isArray(req.moves) ? req.moves : [];
  const shifts = Array.isArray(req.shifts) ? req.shifts : [];
  const items = Array.isArray(req.items) ? req.items : [];
  const edits = Array.isArray(req.edits) ? req.edits : [];
  if (sales.length > 60 || moves.length > 300 || shifts.length > 30 || items.length > 100 || edits.length > 100) return { ok: false, error: 'too_many' };
  const saved = [], rejected = [], reasons = {};

  if (sales.length) {
    const sheet = getPosSheet_(POS_SALES_SHEET, POS_SALES_HEADERS);
    ensureHeader_(sheet, POS_SALES_HEADERS.length, POS_SALES_HEADERS[POS_SALES_HEADERS.length - 1]);
    ensureHeader_(sheet, 16, 'الشفت');                            // للأوراق القديمة ذات 15 عموداً
    const have = idAtMap_(sheet);
    const rows = [];
    sales.forEach(function (s) {
      const id = s && typeof s.id === 'string' ? s.id : '';
      if (id && (id in have)) {
        // نفس الرقم ونفس وقت البيع = وصلت سابقاً (تكرار آمن). رقم مأخوذ بوقت مختلف = تعارض فلا نخسر أي فاتورة بصمت
        if (have[id] === Number(s.at)) saved.push(id); else { rejected.push(id); reasons[id] = 'conflict'; }
        return;
      }
      const pr = validatePosSale_(s); if (pr) { rejected.push(id); reasons[id] = pr; return; }
      have[id] = Number(s.at); saved.push(id);
      const date = posDate_(s.at);
      s.items.forEach(function (i) {
        rows.push([id, date, Number(s.at), s.branch, s.cashier || '', s.channel, i.b || '', i.k || '', i.n,
          Number(i.q), Number(i.p), Math.round(Number(i.q) * Number(i.p) * 1000) / 1000,
          Number(s.total), Number(s.recv) || 0, Number(s.change) || 0, s.sh || '', Number(i.u) > 1 ? Number(i.u) : ''].map(function (v) { return typeof v === 'string' ? clean_(v) : v; }));
      });
    });
    writeRows_(sheet, rows, POS_SALES_TEXT_COLS);
  }

  if (moves.length) {
    const sheet = getPosSheet_(POS_MOVES_SHEET, POS_MOVES_HEADERS);
    const have = idAtMap_(sheet);
    const rows = [];
    moves.forEach(function (m) {
      const id = m && typeof m.id === 'string' ? m.id : '';
      if (id && (id in have)) { saved.push(id); return; }
      const pr = validatePosMove_(m); if (pr) { rejected.push(id); reasons[id] = pr; return; }
      have[id] = Number(m.at); saved.push(id);
      rows.push([id, posDate_(m.at), Number(m.at), m.k, m.b || '', m.n, m.t, Number(m.q), Number(m.to), m.by || '']
        .map(function (v) { return typeof v === 'string' ? clean_(v) : v; }));
    });
    writeRows_(sheet, rows, POS_MOVES_TEXT_COLS);
  }

  if (shifts.length) {
    const sh = getPosSheet_(POS_SHIFTS_SHEET, POS_SHIFTS_HEADERS);
    const last = sh.getLastRow(), rowOf = {}, closedOf = {};
    if (last > 1) sh.getRange(2, 1, last - 1, 6).getValues().forEach(function (r, i) { rowOf[String(r[0])] = i + 2; closedOf[String(r[0])] = Number(r[5]) > 0; });
    const add = [];
    shifts.forEach(function (x) {
      const id = x && typeof x.id === 'string' ? x.id : '';
      const pr = validatePosShift_(x); if (pr) { rejected.push(id); reasons[id] = pr; return; }
      if (id in rowOf) {
        if (!closedOf[id]) {                                      // الشفت المفتوح يُحدَّث، والمغلق يبقى كما حُفظ
          const row = posShiftRow_(x);
          POS_SHIFTS_TEXT_COLS.forEach(function (c) { sh.getRange(rowOf[id], c, 1, 1).setNumberFormat('@'); });
          sh.getRange(rowOf[id], 1, 1, row.length).setValues([row]);
          if (x.closedAt) closedOf[id] = true;
        }
        saved.push(id); return;
      }
      rowOf[id] = last + add.length + 1; closedOf[id] = !!x.closedAt;
      add.push(posShiftRow_(x)); saved.push(id);
    });
    writeRows_(sh, add, POS_SHIFTS_TEXT_COLS);
  }

  if (edits.length) {
    const sh = getPosSheet_(POS_EDITS_SHEET, POS_EDITS_HEADERS);
    const have = idAtMap_(sh), rows = [];
    edits.forEach(function (e) {
      const id = e && typeof e.id === 'string' ? e.id : '';
      if (id && (id in have)) { saved.push(id); return; }
      const pr = validatePosEdit_(e); if (pr) { rejected.push(id); reasons[id] = pr; return; }
      have[id] = Number(e.at); saved.push(id);
      const cs = (e.codes || []).map(function (c) { return { b: String(c.b), l: String(c.l || ''), u: Number(c.u), p: Number(c.p) || 0 }; });
      rows.push([id, posDate_(e.at), Number(e.at), clean_(e.k), clean_(e.b || ''), clean_(e.n), clean_(e.s || ''), clean_(e.c || ''), Number(e.p), JSON.stringify(cs), clean_(e.by || '')]);
    });
    writeRows_(sh, rows, POS_EDITS_TEXT_COLS);
  }

  if (items.length) {
    const sh = getPosSheet_(POS_ITEMS_SHEET, POS_ITEMS_HEADERS);
    const have = idAtMap_(sh), codes = {}, last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, 4).getValues().forEach(function (r) { if (String(r[3])) codes[String(r[3])] = String(r[0]); });
    const rows = [];
    items.forEach(function (it) {
      const id = it && typeof it.id === 'string' ? it.id : '';
      if (id && (id in have)) { saved.push(id); return; }          // وصل سابقاً
      const pr = validatePosItem_(it); if (pr) { rejected.push(id); reasons[id] = pr; return; }
      const bc = String(it.b || '');
      if (bc && codes[bc] && codes[bc] !== id) { rejected.push(id); reasons[id] = 'dup_barcode'; return; }
      have[id] = Number(it.at); if (bc) codes[bc] = id; saved.push(id);
      rows.push([id, posDate_(it.at), Number(it.at), bc, clean_(it.n), clean_(it.s || ''), clean_(it.c || ''), Number(it.p), Number(it.q) || 0, clean_(it.by || '')]);
    });
    writeRows_(sh, rows, POS_ITEMS_TEXT_COLS);
  }
  return { ok: true, saved: saved, rejected: rejected, reasons: reasons };
}

function posPull_() {
  const out = { ok: true, sales: [], moves: [], shifts: [], items: [], edits: [] };
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sh = ss.getSheetByName(POS_SALES_SHEET);
  if (sh && sh.getLastRow() > 1) {
    const byId = {};
    sh.getRange(2, 1, sh.getLastRow() - 1, POS_SALES_HEADERS.length).getValues().forEach(function (r) {
      const id = String(r[0]);
      let s = byId[id];
      if (!s) {
        s = byId[id] = { id: id, at: Number(r[2]), branch: String(r[3]), cashier: String(r[4]), channel: String(r[5]), items: [],
          total: Number(r[12]), recv: Number(r[13]), change: Number(r[14]) };
        out.sales.push(s);
      }
      if (r[15] && !s.sh) s.sh = String(r[15]);
      const it = { b: String(r[6]), k: String(r[7]), n: String(r[8]), q: Number(r[9]), p: Number(r[10]) };
      if (Number(r[16]) > 1) it.u = Number(r[16]);
      s.items.push(it);
    });
  }

  const eh = ss.getSheetByName(POS_EDITS_SHEET);
  if (eh && eh.getLastRow() > 1) {
    eh.getRange(2, 1, eh.getLastRow() - 1, POS_EDITS_HEADERS.length).getValues().forEach(function (r) {
      let codes = []; try { codes = JSON.parse(String(r[9] || '[]')); } catch (x) {}
      out.edits.push({ id: String(r[0]), at: Number(r[2]), k: String(r[3]), b: String(r[4]), n: String(r[5]), s: String(r[6]), c: String(r[7]), p: Number(r[8]) || 0, codes: codes, by: String(r[10]) });
    });
  }

  const ih = ss.getSheetByName(POS_ITEMS_SHEET);
  if (ih && ih.getLastRow() > 1) {
    ih.getRange(2, 1, ih.getLastRow() - 1, POS_ITEMS_HEADERS.length).getValues().forEach(function (r) {
      out.items.push({ id: String(r[0]), at: Number(r[2]), b: String(r[3]), n: String(r[4]), s: String(r[5]), c: String(r[6]), p: Number(r[7]) || 0, q: Number(r[8]) || 0, by: String(r[9]) });
    });
  }

  const hh = ss.getSheetByName(POS_SHIFTS_SHEET);
  if (hh && hh.getLastRow() > 1) {
    hh.getRange(2, 1, hh.getLastRow() - 1, POS_SHIFTS_HEADERS.length).getValues().forEach(function (r) {
      const closed = Number(r[5]) > 0;
      const x = { id: String(r[0]), name: String(r[1]), branch: String(r[2]), openedAt: Number(r[3]), openedBy: String(r[7]), opening: Number(r[9]) || 0,
        closedAt: closed ? Number(r[5]) : null, no: Number((/-(\d+)$/.exec(String(r[0])) || [0, 0])[1]) };
      if (closed) {
        x.closedBy = String(r[8]); x.counted = Number(r[10]) || 0; x.expenses = Number(r[11]) || 0; x.drops = Number(r[12]) || 0; x.left = Number(r[13]) || 0;
        x.expected = Number(r[14]) || 0; x.diff = Number(r[15]) || 0; x.count = Number(r[16]) || 0; x.total = Number(r[17]) || 0;
        x.by = {}; POS_CHANNELS.forEach(function (c, i) { x.by[c] = Number(r[18 + i]) || 0; });
        x.first = String(r[22]); x.last = String(r[23]);
      }
      out.shifts.push(x);
    });
  }

  const mh = ss.getSheetByName(POS_MOVES_SHEET);
  if (mh && mh.getLastRow() > 1) {
    mh.getRange(2, 1, mh.getLastRow() - 1, POS_MOVES_HEADERS.length).getValues().forEach(function (r) {
      out.moves.push({ id: String(r[0]), at: Number(r[2]), k: String(r[3]), b: String(r[4]), n: String(r[5]), t: String(r[6]),
        q: Number(r[7]), to: Number(r[8]), by: String(r[9]) });
    });
  }
  return out;
}

function validatePosSale_(s) {
  if (!s || typeof s !== 'object') return 'bad sale';
  if (typeof s.id !== 'string' || !/^S\d{8}(-[A-Z0-9]{2,4})?-\d{4}$/.test(s.id)) return 'bad id';
  if (!posTime_(s.at)) return 'bad time';
  if (POS_BRANCHES.indexOf(s.branch) === -1) return 'bad branch';
  if (POS_CHANNELS.indexOf(s.channel) === -1) return 'bad channel';
  if (!Array.isArray(s.items) || s.items.length < 1 || s.items.length > 200) return 'bad items';
  for (const i of s.items) {
    if (!i || typeof i.n !== 'string' || !i.n || i.n.length > 300) return 'bad item';
    if (typeof i.q !== 'number' || !isFinite(i.q) || i.q <= 0 || i.q > 100000) return 'bad qty';
    if (typeof i.p !== 'number' || !isFinite(i.p) || i.p < 0 || i.p > 100000) return 'bad price';
    if (i.u !== undefined && (typeof i.u !== 'number' || !isFinite(i.u) || i.u < 1 || i.u > 100000)) return 'bad qty';
  }
  if (typeof s.total !== 'number' || !isFinite(s.total) || s.total < 0 || s.total > 10000000) return 'bad total';
  if (s.sh !== undefined && s.sh !== '' && !/^SH\d{8}-\d{1,3}$/.test(String(s.sh))) return 'bad shift';
  return null;
}

function validatePosMove_(m) {
  if (!m || typeof m !== 'object') return 'bad move';
  if (typeof m.id !== 'string' || !/^M\d{10,14}-[A-Z0-9]{2,4}-[A-Z0-9]{2,8}$/.test(m.id)) return 'bad id';
  if (!posTime_(m.at)) return 'bad time';
  if (typeof m.k !== 'string' || !m.k || m.k.length > 300) return 'bad key';
  if (typeof m.n !== 'string' || !m.n || m.n.length > 300) return 'bad name';
  if (POS_MOVE_TYPES.indexOf(m.t) === -1) return 'bad type';
  if (typeof m.q !== 'number' || !isFinite(m.q) || Math.abs(m.q) > 10000000) return 'bad qty';
  if (typeof m.to !== 'number' || !isFinite(m.to) || Math.abs(m.to) > 10000000) return 'bad balance';
  return null;
}

function validatePosEdit_(e) {
  if (!e || typeof e !== 'object') return 'bad item';
  if (typeof e.id !== 'string' || !/^E\d{10,14}-[A-Z0-9]{2,4}-[A-Z0-9]{2,8}$/.test(e.id)) return 'bad id';
  if (!posTime_(e.at)) return 'bad time';
  if (typeof e.k !== 'string' || !e.k || e.k.length > 300) return 'bad key';
  if (typeof e.n !== 'string' || !e.n.trim() || e.n.length > 300) return 'bad name';
  if (e.b !== undefined && e.b !== null && (typeof e.b !== 'string' || e.b.length > 60)) return 'bad barcode';
  if (typeof e.p !== 'number' || !isFinite(e.p) || e.p < 0 || e.p > 100000) return 'bad price';
  if (!Array.isArray(e.codes) || e.codes.length > 20) return 'bad codes';
  for (const c of e.codes) {
    if (!c || typeof c.b !== 'string' || !c.b || c.b.length > 60) return 'bad codes';
    if (typeof c.u !== 'number' || !isFinite(c.u) || c.u <= 0 || c.u > 100000) return 'bad codes';
    if (c.p !== undefined && c.p !== null && (typeof c.p !== 'number' || !isFinite(c.p) || c.p < 0 || c.p > 100000)) return 'bad codes';
    if (c.l !== undefined && c.l !== null && (typeof c.l !== 'string' || c.l.length > 40)) return 'bad codes';
  }
  return null;
}

function validatePosItem_(it) {
  if (!it || typeof it !== 'object') return 'bad item';
  if (typeof it.id !== 'string' || !/^P\d{10,14}-[A-Z0-9]{2,4}-[A-Z0-9]{2,8}$/.test(it.id)) return 'bad id';
  if (!posTime_(it.at)) return 'bad time';
  if (typeof it.n !== 'string' || !it.n.trim() || it.n.length > 300) return 'bad name';
  if (it.b !== undefined && it.b !== null && (typeof it.b !== 'string' || it.b.length > 60)) return 'bad barcode';
  if (typeof it.p !== 'number' || !isFinite(it.p) || it.p < 0 || it.p > 100000) return 'bad price';
  if (it.q !== undefined && it.q !== null && (typeof it.q !== 'number' || !isFinite(it.q) || it.q < 0 || it.q > 10000000)) return 'bad qty';
  return null;
}

function validatePosShift_(x) {
  if (!x || typeof x !== 'object') return 'bad shift';
  if (typeof x.id !== 'string' || !/^SH\d{8}-\d{1,3}$/.test(x.id)) return 'bad id';
  if (POS_SHIFT_NAMES.indexOf(x.name) === -1) return 'bad name';
  if (POS_BRANCHES.indexOf(x.branch) === -1) return 'bad branch';
  if (!posTime_(x.openedAt)) return 'bad open time';
  if (x.closedAt && (!posTime_(x.closedAt) || x.closedAt < x.openedAt)) return 'bad close time';
  const nums = [x.opening, x.counted, x.expenses, x.drops, x.left, x.expected, x.diff, x.count, x.total];
  for (const n of nums) if (n !== undefined && n !== null && (typeof n !== 'number' || !isFinite(n) || Math.abs(n) > 10000000)) return 'bad number';
  return null;
}

function posShiftRow_(x) {
  const closed = !!x.closedAt, by = x.by || {}, n = function (v) { return Number(v) || 0; };
  return [x.id, x.name, x.branch, Number(x.openedAt), posDate_(x.openedAt), closed ? Number(x.closedAt) : 0, closed ? posDate_(x.closedAt) : '',
    clean_(x.openedBy || ''), closed ? clean_(x.closedBy || '') : '', n(x.opening),
    closed ? n(x.counted) : '', closed ? n(x.expenses) : '', closed ? n(x.drops) : '', closed ? n(x.left) : '', closed ? n(x.expected) : '', closed ? n(x.diff) : '',
    closed ? n(x.count) : '', closed ? n(x.total) : ''].concat(
    POS_CHANNELS.map(function (c) { return closed ? n(by[c]) : ''; }),
    [closed ? clean_(x.first || '') : '', closed ? clean_(x.last || '') : '']);
}

// رقم الصف الأول → وقت العملية (ms) لكل رقم فاتورة/حركة، لتمييز التكرار الآمن عن تعارض الأرقام
function idAtMap_(sheet) {
  const m = {}, last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, 3).getValues().forEach(function (r) { m[String(r[0])] = Number(r[2]); });
  return m;
}

// يضيف عنواناً ناقصاً لورقة قديمة دون المساس ببياناتها
function ensureHeader_(sheet, col, text) {
  const c = sheet.getRange(1, col, 1, 1);
  if (String(c.getValues()[0][0]) === '') { c.setValues([[text]]); c.setFontWeight('bold'); }
}

function posTime_(t) {
  return typeof t === 'number' && isFinite(t) && t > 1e12 && t < Date.now() + 24 * 3600 * 1000;
}

function posDate_(ms) {
  return Utilities.formatDate(new Date(Number(ms)), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
}

function getPosSheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setRightToLeft(true);
  }
  return sheet;
}

// أرقام الفواتير/الحركات الموجودة (العمود الأول) لمنع التكرار
function idSet_(sheet) {
  const set = {};
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { set[String(r[0])] = true; });
  return set;
}

// أعمدة النص بتنسيق "نص" فلا تُنفَّذ معادلة مكتوبة في اسم صنف، أما الأرقام فتبقى أرقاماً قابلة للجمع
function writeRows_(sheet, rows, textCols) {
  if (!rows.length) return;
  const start = sheet.getLastRow() + 1;
  textCols.forEach(function (c) { sheet.getRange(start, c, rows.length, 1).setNumberFormat('@'); });
  sheet.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
}
