/* جيجي — مساعد التسوق التفاعلي لسوبر ماركت جي جي
 *
 * أفاتار متحرك يحكي معه الزبون كتابةً أو بالصوت (عربي / English):
 * يبحث عن الأصناف، يخبر بالأسعار، يضيف للسلة، يعرض العروض والأقسام والفروع.
 * يعمل بقواعد جاهزة داخل المتصفح: بدون خادم، بدون مفتاح، وبدون أي تكلفة.
 *
 * يعتمد على متغيرات ودوال المتجر في index.html (allProducts, cart, setQty, openCart, lang ...)
 * ويُحمَّل بعد سكربت المتجر الرئيسي.
 *
 * الملف مقسوم إلى جزأين: (1) "العقل": دوال نقية قابلة للاختبار بدون متصفح،
 * (2) الواجهة: الأفاتار والمحادثة والصوت.
 */
(function () {
  'use strict';

  /* ======================================================================
   * 1) العقل: تطبيع النص العربي، البحث في الأصناف، وفهم نية الزبون
   * ==================================================================== */

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[ً-ٰٟـ]/g, '')            // التشكيل والتطويل
      .replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x6F0); })
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  function stem(t) {
    if (/^[a-z0-9]+$/.test(t)) return (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) ? t.slice(0, -1) : t;
    t = t.replace(/^(وال|بال|كال|فال)/, '');
    if (t.startsWith('لل') && t.length > 4) t = t.slice(2);
    if (t.startsWith('ال') && t.length > 3) t = t.slice(2);
    return t;
  }

  function toks(s) { return norm(s).split(' ').filter(Boolean); }

  function setOf(arr) { const o = Object.create(null); arr.forEach(function (w) { o[w] = true; }); return o; }

  // كل الكلمات هنا بعد التطبيع (ة→ه، أ→ا، ى→ي)
  const ADD_VERBS = setOf(['ضيف', 'ضيفلي', 'اضف', 'اضيف', 'زيد', 'حط', 'حطلي', 'حطي', 'خلي', 'بدي', 'بدنا', 'ابغي', 'ابي', 'اريد',
    'اعطني', 'اعطيني', 'عطيني', 'جيب', 'جيبلي', 'جبلي', 'هات', 'هاتلي', 'اطلب', 'اشتري', 'add', 'get', 'want', 'need', 'buy', 'order', 'put', 'give', 'take']);
  const PRICE_WORDS = setOf(['بكم', 'سعر', 'سعره', 'سعرها', 'اسعار', 'اسعاره', 'قديش', 'ثمن', 'يسوي', 'تكلف', 'price', 'cost', 'much', 'how']);
  const GREET_WORDS = setOf(['مرحبا', 'مرحبتين', 'هلا', 'اهلا', 'اهلين', 'هلا', 'سلام', 'السلام', 'عليكم', 'صباح', 'مساء', 'الخير', 'النور', 'hi', 'hello', 'hey', 'good', 'morning', 'evening']);
  const STOP = setOf(['لو', 'سمحت', 'من', 'فضلك', 'للسله', 'الي', 'الى', 'ل', 'لي', 'ليا', 'انا', 'يا', 'جيجي', 'jiji', 'ممكن', 'كمان', 'كل', 'عن', 'في', 'فيه',
    'عندكم', 'عندك', 'هل', 'ايش', 'شو', 'هاد', 'هاي', 'هذا', 'هيدا', 'او', 'مع', 'قطعه', 'حبه', 'علبه', 'متوفر', 'موجود', 'بتبيعوا', 'بتبيعو',
    'the', 'a', 'an', 'to', 'my', 'please', 'me', 'some', 'of', 'and', 'for', 'i', 'can', 'you', 'could', 'would', 'like', 'this', 'that', 'is', 'are',
    'there', 'do', 'have', 'got', 'any', 'available', 'it', 'in', 'on', 'with', 'سله', 'سلتي', 'cart', 'basket', 'اخر', 'last', 'وين']);
  const THANKS = setOf(['شكرا', 'شكرن', 'مشكور', 'مشكوره', 'يسلمو', 'يعطيك', 'العافيه', 'جزيلا', 'كتير', 'thanks', 'thank', 'thx', 'much', 'so', 'very', 'a', 'lot']);
  const CAT_WORDS = setOf(['اقسام', 'قسم', 'فئات', 'تصنيفات', 'categories', 'category', 'sections', 'departments']);
  const LANG_WORDS = setOf(['انجليزي', 'انكليزي', 'english', 'عربي', 'arabic', 'عربيه']);
  const LANG_FILL = setOf(['تكلم', 'احكي', 'حكي', 'حكيني', 'تحدث', 'speak', 'talk', 'switch', 'change', 'in', 'to', 'language', 'لغه', 'غير', 'حول', 'خليك', 'خلي']);
  const QTY_WORDS = {
    واحد: 1, وحده: 1, one: 1, اثنين: 2, اتنين: 2, ثنتين: 2, two: 2, ثلاثه: 3, ثلاث: 3, تلاته: 3, تلات: 3, three: 3,
    اربعه: 4, اربع: 4, four: 4, خمسه: 5, خمس: 5, five: 5, سته: 6, ست: 6, six: 6, سبعه: 7, سبع: 7, seven: 7,
    ثمانيه: 8, ثماني: 8, تمانيه: 8, eight: 8, تسعه: 9, تسع: 9, nine: 9, عشره: 10, عشر: 10, ten: 10, دزينه: 12, dozen: 12
  };
  const ORDINALS = { اول: 0, اولي: 0, first: 0, '1st': 0, ثاني: 1, ثانيه: 1, second: 1, '2nd': 1, ثالث: 2, ثالثه: 2, third: 2, '3rd': 2, رابع: 3, رابعه: 3, fourth: 3, '4th': 3 };
  const YES = setOf(['ايوه', 'ايوا', 'اه', 'نعم', 'اكيد', 'تمام', 'ماشي', 'اوكي', 'yes', 'yeah', 'yep', 'sure', 'ok', 'okay']);
  const NO = setOf(['لا', 'لأ', 'الغي', 'الغ', 'no', 'nope', 'cancel']);

  // مرادفات شائعة بين اللهجات (تُضاف للفهرس فقط)
  const SYNONYMS = [['بندوره', 'طماطم', 'tomato'], ['بطاطا', 'بطاطس', 'potato'], ['كوسا', 'كوسه'], ['جزر', 'carrot'], ['بصل', 'onion'],
    ['خبز', 'bread'], ['حليب', 'milk'], ['بيض', 'egg'], ['جبنه', 'cheese'], ['رز', 'ارز', 'rice'], ['سكر', 'sugar'], ['زيت', 'oil'], ['شاي', 'tea'], ['قهوه', 'coffee']];

  function buildIndex(products) {
    return products.map(function (p) {
      const nameN = norm((p.name || '') + ' ' + (p.nameEn || ''));
      const groupN = norm((p.group || '') + ' ' + (p.groupEn || ''));
      const nt = nameN.split(' ').filter(Boolean).map(stem);
      const n0 = nt.length;
      // أضف المرادفات: إن احتوى الاسم كلمة من مجموعة، أضف بقية المجموعة
      SYNONYMS.forEach(function (grp) {
        if (grp.some(function (w) { return nt.indexOf(stem(w)) !== -1; })) grp.forEach(function (w) { nt.push(stem(w)); });
      });
      return { p: p, nameN: nameN, nt: nt, n0: n0, gt: groupN.split(' ').filter(Boolean).map(stem) };
    });
  }

  function tokenScore(q, list) {
    let best = 0;
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      let s = 0;
      if (w === q) s = 3;
      else if (q.length >= 2 && w.startsWith(q)) s = 2.2;
      else if (q.length >= 3 && w.length >= 3 && q.startsWith(w)) s = 1.6;
      else if (q.length >= 3 && w.indexOf(q) !== -1) s = 1.2;
      if (s > best) best = s;
    }
    return best;
  }

  // يرجع [{p, score}] مرتّبة؛ كل كلمات السؤال لازم تتطابق، وإلا نرجع للتطابق الجزئي
  function search(index, query) {
    const raw = toks(query);
    if (!raw.length) return [];
    const compact = raw.join('');
    if (/^\d{6,}$/.test(compact)) {
      return index.filter(function (e) { return String(e.p.barcode || '') === compact; }).map(function (e) { return { p: e.p, score: 99 }; });
    }
    const q = raw.map(stem).filter(function (t) { return t.length > 1 || /\d/.test(t); });
    if (!q.length) return [];
    const full = raw.join(' ');

    const rows = index.map(function (e) {
      let score = 0, matched = 0;
      q.forEach(function (t) {
        const ns = tokenScore(t, e.nt);
        const gs = ns ? 0 : tokenScore(t, e.gt) * 0.4;
        if (ns || gs) { matched++; score += ns || gs; }
      });
      if (matched && e.nameN.indexOf(full) !== -1) score += 2;
      if (matched === q.length && e.n0 === q.length) score += 2;
      score -= Math.max(0, e.n0 - q.length) * 0.05;
      return { p: e.p, score: score, matched: matched };
    }).filter(function (r) { return r.matched > 0; });
    // (n0 = عدد كلمات الاسم الأصلية قبل إضافة المرادفات)

    let strict = rows.filter(function (r) { return r.matched === q.length; });
    if (!strict.length && q.length > 1) {
      const need = Math.ceil(q.length / 2);
      strict = rows.filter(function (r) { return r.matched >= need; });
    }
    strict.sort(function (a, b) { return b.score - a.score || a.p.name.length - b.p.name.length; });
    return strict;
  }

  // يفصل الكمية والكلمات الجوهرية عن بقية الجملة
  function parseQuery(raw) {
    let qty = 0;
    const rest = [];
    raw.forEach(function (w) {
      const s = stem(w);
      if (/^\d{1,3}$/.test(w) && !qty) { qty = Math.min(99, Math.max(1, parseInt(w, 10))); return; }
      if (QTY_WORDS[w] && !qty) { qty = QTY_WORDS[w]; return; }
      if (ADD_VERBS[w] || ADD_VERBS[s] || PRICE_WORDS[w] || GREET_WORDS[w] || STOP[w] || STOP[s]) return;
      if (w.length < 2 && !/\d/.test(w)) return;
      rest.push(w);
    });
    return { qty: qty, rest: rest };
  }

  /* يحوّل جملة الزبون إلى نية: { type, ... }
   * ctx: { hasCards, pending, hasLastOrder } */
  function understand(text, ctx) {
    ctx = ctx || {};
    const raw = toks(text);
    if (!raw.length) return { type: 'none' };
    const st = raw.map(stem);
    const has = function () {
      for (let i = 0; i < arguments.length; i++) if (raw.indexOf(arguments[i]) !== -1 || st.indexOf(arguments[i]) !== -1) return true;
      return false;
    };
    const joined = raw.join(' ');
    const parsed = parseQuery(raw);
    const rest = parsed.rest;
    const verb = raw.some(function (w) { return ADD_VERBS[w]; });
    const cartWord = has('سله', 'سلتي', 'سلتك', 'cart', 'basket', 'عربيتي');

    // أجوبة على سؤال سابق (تأكيد تفريغ السلة)
    if (ctx.pending === 'clear') {
      if (raw.some(function (w) { return YES[w]; })) return { type: 'confirm-yes' };
      if (raw.some(function (w) { return NO[w]; })) return { type: 'confirm-no' };
    }

    // اختيار من النتائج السابقة: "الأول" / "ضيف الثاني"
    if (ctx.hasCards && rest.length && rest.every(function (w) { return ORDERS(w) !== undefined; })) {
      return { type: 'pick', index: ORDERS(rest[0]), qty: parsed.qty || 1 };
    }

    if (/(^| )(مع السلامه|باي|bye|goodbye|see you)( |$)/.test(joined)) return { type: 'bye' };
    if (has('شكرا', 'شكرن', 'مشكور', 'مشكوره', 'يسلمو', 'يعطيك', 'العافيه', 'thanks', 'thank', 'thx') &&
        rest.every(function (w) { return THANKS[w] || THANKS[stem(w)]; })) return { type: 'thanks' };
    if (raw.some(function (w) { return GREET_WORDS[w]; }) && !rest.length && !verb) return { type: 'greet' };

    // تبديل اللغة فقط إذا الجملة كلها عن اللغة ("عربي"، "تكلم انجليزي")، حتى ما نخلطها مع "خبز عربي"
    if (raw.some(function (w) { return LANG_WORDS[w] || LANG_WORDS[stem(w)]; }) &&
        rest.every(function (w) { return LANG_WORDS[w] || LANG_WORDS[stem(w)] || LANG_FILL[w] || LANG_FILL[stem(w)]; })) {
      return { type: 'lang', to: has('انجليزي', 'انكليزي', 'english') ? 'en' : 'ar' };
    }

    if (has('فرغ', 'افرغ', 'فضي', 'امسح', 'احذف', 'شيل', 'clear', 'empty', 'remove') && cartWord) return { type: 'clear' };

    if (has('مجددا', 'تاني', 'again', 'reorder', 'repeat') && has('طلب', 'طلبي', 'اطلب', 'عيد', 'order')) return { type: 'reorder' };
    if (/(نفس الطلب|اخر طلب|last order|same order)/.test(joined)) return { type: 'reorder' };

    const finishWord = has('اكمل', 'اتمام', 'انهي', 'خلص', 'ارسل', 'اكد', 'تاكيد', 'checkout', 'finish', 'complete', 'submit', 'confirm', 'place');
    if (has('checkout') || (finishWord && has('طلب', 'طلبي', 'order', 'سله', 'سلتي', 'cart'))) return { type: 'checkout' };
    if (has('افتح', 'افتحي', 'روح', 'open') && cartWord) return { type: 'checkout' };

    // إضافة للسلة: فعل + صنف، أو "2 حليب"
    if (rest.length && (verb || parsed.qty) && !has('بكم', 'سعر', 'price')) {
      return { type: 'add', qty: parsed.qty || 1, query: rest.join(' ') };
    }

    if (cartWord || has('مجموع', 'اجمالي', 'اجمالي', 'total')) return { type: 'cart' };

    if (raw.some(function (w) { return PRICE_WORDS[w] && w !== 'how' && w !== 'much'; }) || (has('how') && has('much')) || (has('كم') && has('يسوي', 'سعر', 'ثمن', 'تكلف'))) {
      return rest.length ? { type: 'price', query: rest.join(' ') } : { type: 'ask-product' };
    }

    if (has('عروض', 'عرض', 'خصم', 'خصومات', 'تخفيضات', 'تخفيض', 'اوفر', 'offers', 'offer', 'deals', 'deal', 'sale', 'discount', 'discounts')) return { type: 'discounts' };
    if (has('اقسام', 'قسم', 'فئات', 'تصنيفات', 'categories', 'category', 'sections', 'departments')) {
      return { type: 'categories', query: rest.filter(function (w) { return !CAT_WORDS[w] && !CAT_WORDS[stem(w)]; }).join(' ') };
    }
    if (raw.some(function (w) { return /^(فرع|فروع|عنوان|موقع|وينكم)/.test(stem(w)); }) || has('branches', 'branch', 'address', 'location', 'where')) return { type: 'branches' };
    if (has('دوام', 'ساعات', 'مواعيد', 'تفتحوا', 'تسكروا', 'تسكرو', 'hours', 'opening', 'closing') || /(مفتوح|open now|are you open)/.test(joined)) return { type: 'hours' };
    if (has('توصيل', 'دليفري', 'ديليفري', 'deliver', 'delivery', 'رسوم')) return { type: 'delivery' };
    if (raw.some(function (w) { return /^(ب|ا)?دفع/.test(stem(w)); }) || has('كاش', 'فيزا', 'payment', 'pay', 'cash', 'card', 'visa')) return { type: 'payment' };
    if (has('مساعده', 'help', 'ساعدني') || /(شو بتعرف|شو تقدر|ايش تقدر|what can you do|how do you work)/.test(joined)) return { type: 'help' };
    if (has('اقترح', 'ترشح', 'انصح', 'انصحني', 'recommend', 'suggest', 'suggestion')) return { type: 'recommend' };

    if (rest.length) return { type: 'search', query: rest.join(' '), soft: !has('عندكم', 'عندك', 'متوفر', 'موجود', 'available', 'have', 'got') };
    return { type: 'unknown' };
  }

  function ORDERS(w) {
    const k = ORDINALS[w] !== undefined ? w : (ORDINALS[stem(w)] !== undefined ? stem(w) : null);
    return k === null ? undefined : ORDINALS[k];
  }

  const brain = { norm: norm, stem: stem, buildIndex: buildIndex, search: search, understand: understand, parseQuery: parseQuery };

  if (typeof module !== 'undefined' && module.exports) module.exports = brain;
  if (typeof document === 'undefined') return;

  /* ======================================================================
   * 2) النصوص (عربي / English)
   * ==================================================================== */

  const TEXT = {
    ar: {
      name: 'جيجي', ready: 'جاهز أساعدك', thinking: 'عم أفكّر…', listening: 'عم أسمعك 🎤', speaking: 'عم أحكي…',
      ph: 'اكتب أو احكي…', send: 'إرسال', mic: 'تحدّث', micStop: 'إيقاف الاستماع', voiceOn: 'الصوت شغّال (اضغط للكتم)', voiceOff: 'الصوت مكتوم (اضغط للتشغيل)',
      close: 'إغلاق', launch: 'اسأل جيجي', tip: 'محتاج مساعدة؟ اسأل جيجي 👋', dialog: 'محادثة مع جيجي',
      cur: 'دينار', add: 'أضف', addedN: '✓ {n}',
      cOffers: '🏷️ العروض', cCats: '🗂️ الأقسام', cCart: '🛒 سلتي', cBranches: '📍 الفروع', cHelp: '❓ مساعدة',
      cOpenCart: '🛒 افتح السلة', cCheckout: '✅ إتمام الطلب', cKeep: 'كمّل تسوّق', cYesClear: 'أيوه، فضّيها', cNo: 'لا', cShowStore: 'اعرضها بالمتجر', cWa: '💬 واتساب {b}',
      greet: 'هلا فيك! أنا جيجي، مساعدك بالتسوق 👋\nاسألني عن أي صنف أو سعر، أو قلّي شو بدك وأضيفه لسلتك.',
      greetName: 'هلا {name}! أنا جيجي، مساعدك بالتسوق 👋\nاسألني عن أي صنف أو سعر، أو قلّي شو بدك وأضيفه لسلتك.',
      hi: 'هلا فيك! شو بدك اليوم؟ 😊', thanks: 'العفو! بخدمتك دايماً 😊 في شي ثاني؟', bye: 'مع السلامة! أنا هون لو احتجت شي 👋',
      help: 'بقدر أساعدك بـ:\n• أدوّر على أي صنف ("في عندكم حليب؟")\n• أخبرك بسعره ("بكم الجبنة؟")\n• أضيفه لسلتك ("ضيف 2 حليب")\n• أعرض لك العروض والأقسام والفروع\n• أراجع سلتك وأفتحها لإتمام الطلب\nوتقدر تحكي معي بالصوت 🎤',
      loading: 'لسا عم أحمّل الأصناف، جرّب بعد ثواني 🙏',
      notFound: 'ما لقيت "{q}" 😕 جرّب اسم ثاني أو جزء من الاسم، أو شوف الأقسام.',
      askProduct: 'سعر أي صنف بدك؟ اكتب اسمه.',
      foundN: 'لقيت {n} من الأصناف القريبة من "{q}":', foundMore: 'لقيت {n} صنف قريب من "{q}"، هاي أقرب {m}:',
      priceOne: '{name}: {price} {cur}.', priceOneOld: '{name}: {price} {cur} (كان {old} {cur}).', priceMany: 'لقيت أكثر من صنف بهالاسم، هاي أسعارهم:',
      added: 'تمام، أضفت {qty} × {name} للسلة 🛒\nمجموع السلة: {total} {cur}.', capped: '\n(الحد الأقصى 99 للصنف الواحد)',
      chooseAdd: 'لقيت أكثر من خيار، أي واحد بدك أضيف؟', pickNone: 'ما في نتائج قدامي لأختار منها. اكتب اسم الصنف.',
      cartEmpty: 'سلتك فاضية هلأ. قلّي شو بدك وأضيفه 🛒', cartHead: 'بسلتك {units} قطعة، المجموع {total} {cur}:', cartMore: '… و{n} أصناف ثانية',
      cartCleared: 'فضّيت السلة 🧺', clearAsk: 'متأكد بدك أفضّي السلة؟', clearNo: 'تمام، خليتها زي ما هي.',
      checkoutEmpty: 'سلتك فاضية، ضيف أصناف أول.', checkout: 'تمام، بفتحلك السلة لإتمام الطلب 👌',
      discHead: 'هاي أحلى العروض هلأ 🏷️', discNone: 'ما في عروض مسجّلة هلأ.',
      catHead: 'هاي أقسام المتجر، اختر واحد:', catMore: 'وفي أقسام ثانية، اسألني عن أي صنف مباشرة.', catItems: 'من قسم "{g}" ({n} صنف)، هاي بعضها:',
      branches: 'عندنا فرعين:\n📍 {b1}\n{a1}\n\n📍 {b2}\n{a2}', branchNow: '\n\nطلبك الحالي لـ {b}.',
      hours: 'ما عندي مواعيد الدوام مؤكدة، الأفضل تسأل الفرع مباشرة على واتساب.',
      delivery: 'بتقدر تختار "توصيل" وانت بتكمل الطلب من السلة. أما الرسوم والمناطق فاسأل الفرع على واتساب.',
      payment: 'الموقع ما بياخد دفع إلكتروني، طلبك بينبعت للفرع على واتساب. وعن طرق الدفع اسأل الفرع.',
      reorderNone: 'ما في طلب سابق محفوظ على هالجهاز.', reorder: 'رجّعت أصناف آخر طلب لسلتك 🔁',
      recommend: 'قلّي شو بدك تشتري وبدوّرلك عليه، أو شوف العروض.',
      unknown: 'ما فهمت عليك تماماً 🤔 جرّب تكتب اسم صنف (مثل "حليب") أو "ضيف 2 …"، أو اسأل عن العروض والأقسام.',
      langTo: 'تمام، بحكي معك بالعربي.',
      noVoice: 'ملاحظة: جهازك ما فيه صوت عربي، فرح أرد بالكتابة بس.',
      micDenied: 'ما قدرت أستعمل الميكروفون. فعّل إذن الميكروفون للموقع من إعدادات المتصفح.', micNoSpeech: 'ما سمعتك، جرّب مرة ثانية.', micErr: 'صار خلل بالميكروفون، جرّب الكتابة.'
    },
    en: {
      name: 'Jiji', ready: 'Ready to help', thinking: 'Thinking…', listening: 'Listening 🎤', speaking: 'Speaking…',
      ph: 'Type or speak…', send: 'Send', mic: 'Speak', micStop: 'Stop listening', voiceOn: 'Sound on (tap to mute)', voiceOff: 'Sound muted (tap to unmute)',
      close: 'Close', launch: 'Ask Jiji', tip: 'Need help? Ask Jiji 👋', dialog: 'Chat with Jiji',
      cur: 'JD', add: 'Add', addedN: '✓ {n}',
      cOffers: '🏷️ Offers', cCats: '🗂️ Categories', cCart: '🛒 My cart', cBranches: '📍 Branches', cHelp: '❓ Help',
      cOpenCart: '🛒 Open cart', cCheckout: '✅ Checkout', cKeep: 'Keep shopping', cYesClear: 'Yes, clear it', cNo: 'No', cShowStore: 'Show in store', cWa: '💬 WhatsApp {b}',
      greet: 'Hi! I\'m Jiji, your shopping helper 👋\nAsk me about any item or price, or tell me what you want and I\'ll add it to your cart.',
      greetName: 'Hi {name}! I\'m Jiji, your shopping helper 👋\nAsk me about any item or price, or tell me what you want and I\'ll add it to your cart.',
      hi: 'Hi there! What are you looking for today? 😊', thanks: 'You\'re welcome! Anything else? 😊', bye: 'Bye! I\'m here if you need anything 👋',
      help: 'I can help you:\n• Find any item ("do you have milk?")\n• Tell you its price ("how much is cheese?")\n• Add it to your cart ("add 2 milk")\n• Show offers, categories and branches\n• Review your cart and open it to checkout\nYou can also talk to me by voice 🎤',
      loading: 'Still loading the items, try again in a few seconds 🙏',
      notFound: 'I couldn\'t find "{q}" 😕 Try another name or part of it, or browse the categories.',
      askProduct: 'Which item\'s price? Type its name.',
      foundN: 'Found {n} close to "{q}":', foundMore: 'Found {n} items close to "{q}". Here are the best {m}:',
      priceOne: '{name}: {price} {cur}.', priceOneOld: '{name}: {price} {cur} (was {old} {cur}).', priceMany: 'Several items match, here are their prices:',
      added: 'Done, added {qty} × {name} to your cart 🛒\nCart total: {total} {cur}.', capped: '\n(Maximum 99 per item)',
      chooseAdd: 'I found a few options, which one should I add?', pickNone: 'I have no results to pick from. Type the item name.',
      cartEmpty: 'Your cart is empty. Tell me what you want and I\'ll add it 🛒', cartHead: 'Your cart has {units} items, total {total} {cur}:', cartMore: '… and {n} more items',
      cartCleared: 'Cart cleared 🧺', clearAsk: 'Are you sure you want to clear the cart?', clearNo: 'Okay, I left it as it is.',
      checkoutEmpty: 'Your cart is empty, add some items first.', checkout: 'Okay, opening your cart to finish the order 👌',
      discHead: 'Here are the best current offers 🏷️', discNone: 'There are no listed offers right now.',
      catHead: 'Here are the store categories, pick one:', catMore: 'There are more categories, just ask me about any item.', catItems: 'From "{g}" ({n} items), here are some:',
      branches: 'We have two branches:\n📍 {b1}\n{a1}\n\n📍 {b2}\n{a2}', branchNow: '\n\nYour current order is for {b}.',
      hours: 'I don\'t have confirmed opening hours, it\'s best to ask the branch directly on WhatsApp.',
      delivery: 'You can choose "Delivery" when you finish the order in the cart. For fees and areas, ask the branch on WhatsApp.',
      payment: 'The site doesn\'t take online payments, your order is sent to the branch on WhatsApp. Ask the branch about payment methods.',
      reorderNone: 'There is no previous order saved on this device.', reorder: 'I put your last order\'s items back in the cart 🔁',
      recommend: 'Tell me what you want to buy and I\'ll look for it, or check the offers.',
      unknown: 'I didn\'t quite get that 🤔 Try an item name (like "milk") or "add 2 …", or ask about offers and categories.',
      langTo: 'Sure, I\'ll speak English.',
      noVoice: 'Note: this device has no English voice, I\'ll reply in text only.',
      micDenied: 'I couldn\'t use the microphone. Allow microphone access for this site in your browser settings.', micNoSpeech: 'I didn\'t hear you, try again.', micErr: 'Something went wrong with the microphone, try typing.'
    }
  };

  /* ======================================================================
   * 3) الواجهة: الأفاتار، المحادثة، الصوت
   * ==================================================================== */

  const VOICE_KEY = 'jv_voice_v1';
  const TIP_KEY = 'jv_tip_v1';
  const MAX_IN = 160;

  function L() { return (typeof lang !== 'undefined' && lang === 'en') ? 'en' : 'ar'; }
  function t(key, vars) {
    let s = TEXT[L()][key];
    if (s === undefined) s = TEXT.ar[key];
    if (s === undefined) s = key;
    if (vars) for (const k in vars) s = s.split('{' + k + '}').join(vars[k]);
    return s;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  // متغيرات المتجر (معرّفة بـ let/const في سكربت المتجر الرئيسي)
  function products() { return (typeof allProducts !== 'undefined' && Array.isArray(allProducts)) ? allProducts : []; }
  function curSession() { return typeof session !== 'undefined' ? session : null; }
  function curBranch() { return typeof selectedBranchName !== 'undefined' ? selectedBranchName : ''; }
  function branchNumbers() { return typeof BRANCH_WHATSAPP !== 'undefined' ? BRANCH_WHATSAPP : {}; }
  function productMap() { return typeof productsByKey !== 'undefined' ? productsByKey : null; }
  function money(n) { return Number(n).toFixed(2); }
  function pName(p) { return typeof pname === 'function' ? pname(p) : p.name; }
  function gName(p) { return typeof gname === 'function' ? gname(p) : p.group; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* التخزين غير متاح */ } }

  const SVG = '<svg class="jv-svg" viewBox="0 0 120 120" aria-hidden="true" focusable="false">' +
    '<g class="jv-bob">' +
    '<path d="M16 122c2-24 20-36 44-36s42 12 44 36z" fill="#E8470C"/>' +
    '<path d="M46 88l14 16 14-16z" fill="#fff"/>' +
    '<rect x="52" y="78" width="16" height="16" rx="6" fill="#F2B98C"/>' +
    '<ellipse cx="29" cy="66" rx="5" ry="7" fill="#F2B98C"/><ellipse cx="91" cy="66" rx="5" ry="7" fill="#F2B98C"/>' +
    '<ellipse cx="60" cy="60" rx="31" ry="34" fill="#FFD3A8"/>' +
    '<path d="M27 55c0-22 14-34 33-34s33 12 33 34z" fill="#FFC20E"/>' +
    '<path d="M24 56c0-3 2-5 5-5h62c3 0 5 2 5 5s-2 5-5 5H29c-3 0-5-2-5-5z" fill="#E6A800"/>' +
    '<text x="60" y="43" text-anchor="middle" font-size="15" font-weight="800" fill="#1f1f1f" font-family="Arial,sans-serif">JJ</text>' +
    '<g class="jv-brows" fill="none" stroke="#7a4a2a" stroke-width="2.4" stroke-linecap="round"><path d="M40 68q7-4 14 0"/><path d="M66 68q7-4 14 0"/></g>' +
    '<g class="jv-eye"><ellipse cx="47" cy="75" rx="6.5" ry="7.2" fill="#fff"/><g class="jv-pupil"><circle cx="47" cy="75.5" r="3.6" fill="#2b1d14"/><circle cx="48.2" cy="74" r="1.1" fill="#fff"/></g></g>' +
    '<g class="jv-eye"><ellipse cx="73" cy="75" rx="6.5" ry="7.2" fill="#fff"/><g class="jv-pupil"><circle cx="73" cy="75.5" r="3.6" fill="#2b1d14"/><circle cx="74.2" cy="74" r="1.1" fill="#fff"/></g></g>' +
    '<ellipse cx="38" cy="85" rx="5" ry="3" fill="#FF9E8A" opacity=".55"/><ellipse cx="82" cy="85" rx="5" ry="3" fill="#FF9E8A" opacity=".55"/>' +
    '<path class="jv-m-closed" d="M51 89q9 7 18 0" stroke="#7a2e12" stroke-width="3" fill="none" stroke-linecap="round"/>' +
    '<g class="jv-m-open"><ellipse cx="60" cy="90" rx="7.5" ry="6" fill="#7a2e12"/><ellipse cx="60" cy="93" rx="4.5" ry="2.6" fill="#E8776B"/></g>' +
    '</g>' +
    '<g class="jv-hand"><path d="M98 108L104 94" stroke="#E8470C" stroke-width="9" stroke-linecap="round"/><circle cx="105" cy="90" r="7" fill="#FFD3A8"/></g>' +
    '</svg>';

  const CSS = '' +
    '.jv-launch,.jv-tip,.jv-panel,.jv-back{display:none}' +
    '.app-container[data-screen="store-screen"] .jv-launch,.app-container[data-screen="cart-screen"] .jv-launch{display:flex}' +
    '.app-container[data-screen="store-screen"] .jv-panel,.app-container[data-screen="cart-screen"] .jv-panel,.app-container[data-screen="store-screen"] .jv-back,.app-container[data-screen="cart-screen"] .jv-back{display:flex}' +
    '.app-container[data-screen="store-screen"] .jv-tip.show{display:block}' +
    '.jv-launch{position:absolute;inset-inline-end:14px;bottom:calc(88px + env(safe-area-inset-bottom));width:58px;height:58px;border-radius:50%;padding:0;border:3px solid #fff;background:var(--brand,#FFC20E);box-shadow:0 8px 20px rgba(0,0,0,.28);cursor:pointer;z-index:8;overflow:hidden;align-items:flex-end;justify-content:center;transition:transform .15s}' +
    '.app-container[data-screen="cart-screen"] .jv-launch{bottom:calc(96px + env(safe-area-inset-bottom))}' +
    '.jv-launch:active{transform:scale(.94)}.jv-launch .jv-svg{width:100%;height:100%}' +
    '.jv-open .jv-launch,.jv-open .jv-tip{display:none!important}' +
    '.jv-tip{position:absolute;inset-inline-end:14px;bottom:calc(154px + env(safe-area-inset-bottom));max-width:200px;background:#fff;color:#1f1f1f;border-radius:14px;padding:9px 12px;font-size:13px;font-weight:700;box-shadow:0 8px 22px rgba(0,0,0,.22);z-index:8;cursor:pointer;animation:jv-pop .25s ease-out}' +
    '.jv-back{position:absolute;inset:0;background:rgba(0,0,0,.35);z-index:40;opacity:0;pointer-events:none;transition:opacity .2s}' +
    '.jv-open .jv-back{opacity:1;pointer-events:auto}' +
    '.jv-panel{position:absolute;left:0;right:0;bottom:0;height:min(78%,600px);background:#fff;border-radius:22px 22px 0 0;z-index:41;flex-direction:column;box-shadow:0 -10px 30px rgba(0,0,0,.25);transform:translateY(105%);visibility:hidden;transition:transform .28s ease,visibility .28s}' +
    '.jv-open .jv-panel{transform:none;visibility:visible}' +
    '.jv-head{display:flex;align-items:center;gap:10px;padding:10px 12px;border-bottom:1px solid var(--line,#ececec);background:var(--brand-soft,#FFF7D6);border-radius:22px 22px 0 0}' +
    '.jv-face{width:54px;height:54px;border-radius:50%;background:#fff;border:2px solid var(--brand,#FFC20E);overflow:hidden;flex-shrink:0;display:flex;align-items:flex-end}' +
    '.jv-face .jv-svg{width:100%;height:100%}' +
    '.jv-title{flex:1;min-width:0;display:flex;flex-direction:column}.jv-title b{font-size:16px}.jv-title small{font-size:12px;color:var(--muted,#6b6b6b)}' +
    '.jv-ibtn{width:36px;height:36px;border-radius:50%;border:1px solid var(--line,#ececec);background:#fff;font-size:16px;cursor:pointer;flex-shrink:0}' +
    '.jv-msgs{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;background:#fafafa}' +
    '.jv-msg{display:flex;flex-direction:column;gap:6px;max-width:92%;animation:jv-pop .18s ease-out}' +
    '.jv-bot{align-self:flex-start}.jv-user{align-self:flex-end}' +
    '.jv-bubble{padding:9px 12px;border-radius:16px;font-size:14px;line-height:1.55;white-space:pre-line;word-break:break-word}' +
    '.jv-bot .jv-bubble{background:#fff;border:1px solid var(--line,#ececec);color:#1f1f1f}' +
    '.jv-user .jv-bubble{background:var(--brand,#FFC20E);color:#1f1f1f;font-weight:600}' +
    '.jv-typing{display:flex;gap:4px;padding:12px 14px}.jv-typing i{width:7px;height:7px;border-radius:50%;background:#999;animation:jv-dots 1s infinite}' +
    '.jv-typing i:nth-child(2){animation-delay:.15s}.jv-typing i:nth-child(3){animation-delay:.3s}' +
    '.jv-cards{display:flex;flex-direction:column;gap:6px}' +
    '.jv-card{display:flex;align-items:center;gap:8px;background:#fff;border:1px solid var(--line,#ececec);border-radius:12px;padding:6px 8px}' +
    '.jv-card img{width:44px;height:44px;object-fit:contain;border-radius:8px;background:#fff;flex-shrink:0;cursor:pointer}' +
    '.jv-cinfo{flex:1;min-width:0;cursor:pointer}.jv-cname{font-size:13px;font-weight:700;line-height:1.3}' +
    '.jv-cprice{font-size:12px;color:var(--accent,#E8470C);font-weight:800}.jv-cprice s{color:#999;font-weight:400;margin-inline-start:4px}' +
    '.jv-cadd{border:none;border-radius:10px;padding:7px 12px;background:var(--brand,#FFC20E);font-weight:800;font-size:12px;cursor:pointer;flex-shrink:0;min-width:54px}' +
    '.jv-cadd.done{background:#1f1f1f;color:#fff}' +
    '.jv-actions{display:flex;flex-wrap:wrap;gap:6px}' +
    '.jv-act{border:1px solid var(--brand-dark,#E6A800);background:#fff;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer}' +
    '.jv-act:hover{background:var(--brand-soft,#FFF7D6)}' +
    '.jv-quick{display:flex;gap:6px;overflow-x:auto;padding:8px 12px;border-top:1px solid var(--line,#ececec);background:#fff;scrollbar-width:none}' +
    '.jv-quick::-webkit-scrollbar{display:none}.jv-quick .jv-act{flex:none;white-space:nowrap}' +
    '.jv-form{display:flex;gap:8px;align-items:center;padding:8px 12px calc(10px + env(safe-area-inset-bottom));background:#fff}' +
    '.jv-form input{flex:1;min-width:0;border:2px solid #eaeaea;border-radius:999px;padding:10px 14px;font-size:14px;background:#fafafa;outline:none}' +
    '.jv-form input:focus{border-color:#1f1f1f;background:#fff}' +
    '.jv-send{width:42px;height:42px;border-radius:50%;border:none;background:var(--brand,#FFC20E);font-size:17px;cursor:pointer;flex-shrink:0}' +
    '.jv-mic{width:42px;height:42px;border-radius:50%;border:1px solid var(--line,#ececec);background:#fff;font-size:18px;cursor:pointer;flex-shrink:0}' +
    '.jv-mic.on{background:#E8470C;color:#fff;border-color:#E8470C;animation:jv-pulse 1.1s infinite}' +
    '.jv-ibtn:focus-visible,.jv-send:focus-visible,.jv-mic:focus-visible,.jv-act:focus-visible,.jv-cadd:focus-visible,.jv-launch:focus-visible{outline:3px solid #1f1f1f;outline-offset:2px}' +
    '.jv-svg *{transform-box:fill-box}' +
    '.jv-eye{transform-origin:center;animation:jv-blink 4.6s infinite}' +
    '.jv-pupil{transform:translate(var(--px,0px),var(--py,0px));transition:transform .12s}' +
    '.jv-bob{animation:jv-bob 3.4s ease-in-out infinite}' +
    '.jv-m-open{opacity:0;transform-origin:center}' +
    '.jv-talk .jv-m-open{opacity:1;animation:jv-talk .26s ease-in-out infinite}.jv-talk .jv-m-closed{opacity:0}' +
    '.jv-hand{opacity:0;transform-box:view-box;transform-origin:98px 108px}' +
    '.jv-wave .jv-hand{opacity:1;animation:jv-wave .7s ease-in-out 3}' +
    '.jv-think .jv-pupil{--py:-2.2px}' +
    '.jv-listen .jv-brows{transform:translateY(-3px)}' +
    '.jv-listen.jv-face,.jv-listen.jv-launch{animation:jv-pulse 1.1s infinite}' +
    '.jv-happy .jv-bob{animation:jv-hop .5s ease-out 1}' +
    '@keyframes jv-blink{0%,91%,100%{transform:scaleY(1)}94%{transform:scaleY(.08)}}' +
    '@keyframes jv-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-1.6px)}}' +
    '@keyframes jv-talk{0%,100%{transform:scaleY(.3)}50%{transform:scaleY(1)}}' +
    '@keyframes jv-wave{0%,100%{transform:rotate(0)}25%{transform:rotate(24deg)}75%{transform:rotate(-14deg)}}' +
    '@keyframes jv-hop{0%{transform:translateY(0)}40%{transform:translateY(-6px)}100%{transform:translateY(0)}}' +
    '@keyframes jv-pulse{0%{box-shadow:0 0 0 0 rgba(232,71,12,.5)}100%{box-shadow:0 0 0 14px rgba(232,71,12,0)}}' +
    '@keyframes jv-dots{0%,80%,100%{opacity:.25}40%{opacity:1}}' +
    '@keyframes jv-pop{from{transform:scale(.92);opacity:0}to{transform:scale(1);opacity:1}}' +
    '@media (prefers-reduced-motion:reduce){.jv-svg *,.jv-msg,.jv-tip,.jv-panel,.jv-mic{animation:none!important;transition:none!important}}';

  function mount() {
    const app = document.querySelector('.app-container');
    if (!app || app.querySelector('.jv-launch')) return;

    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    // --- العناصر ---
    const launch = el('button', 'jv-launch');
    launch.type = 'button';
    launch.innerHTML = SVG;

    const tip = el('div', 'jv-tip');
    const back = el('div', 'jv-back');

    const panel = el('section', 'jv-panel');
    panel.setAttribute('role', 'dialog');

    const head = el('div', 'jv-head');
    const face = el('div', 'jv-face');
    face.innerHTML = SVG;
    const title = el('div', 'jv-title');
    const nameEl = el('b');
    const statusEl = el('small');
    title.append(nameEl, statusEl);
    const voiceBtn = el('button', 'jv-ibtn');
    voiceBtn.type = 'button';
    const closeBtn = el('button', 'jv-ibtn', '✕');
    closeBtn.type = 'button';
    head.append(face, title, voiceBtn, closeBtn);

    const msgs = el('div', 'jv-msgs');
    msgs.setAttribute('aria-live', 'polite');
    const quick = el('div', 'jv-quick');

    const form = el('form', 'jv-form');
    form.setAttribute('autocomplete', 'off');
    const mic = el('button', 'jv-mic', '🎤');
    mic.type = 'button';
    const input = el('input');
    input.type = 'text';
    input.maxLength = MAX_IN;
    input.enterKeyHint = 'send';
    const sendBtn = el('button', 'jv-send', '➤');
    sendBtn.type = 'submit';
    form.append(mic, input, sendBtn);

    panel.append(head, msgs, quick, form);
    app.append(back, panel, launch, tip);

    const svgs = [launch, face];           // عنصرا الأفاتار (الأيقونة والرأس)
    const speakers = [launch, face];

    // --- الحالة ---
    let isOpen = false;
    let greeted = false;
    let voiceOn = lsGet(VOICE_KEY) !== '0';
    let pending = null;                     // سؤال بانتظار جواب (تفريغ السلة)
    let lastCards = [];                     // آخر نتائج معروضة
    let index = [];
    let indexRef = null;
    let indexLen = -1;
    let queue = Promise.resolve();
    let talkTimer = 0;
    let noVoiceNoted = false;
    let rec = null;
    let listening = false;

    const synth = ('speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') ? window.speechSynthesis : null;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) mic.hidden = true;

    // --- ضبط النصوص الثابتة حسب اللغة ---
    function relabel() {
      nameEl.textContent = t('name');
      panel.setAttribute('aria-label', t('dialog'));
      launch.setAttribute('aria-label', t('launch'));
      closeBtn.setAttribute('aria-label', t('close'));
      closeBtn.title = t('close');
      input.placeholder = t('ph');
      input.setAttribute('aria-label', t('ph'));
      sendBtn.setAttribute('aria-label', t('send'));
      mic.setAttribute('aria-label', listening ? t('micStop') : t('mic'));
      mic.title = listening ? t('micStop') : t('mic');
      tip.textContent = t('tip');
      voiceBtn.textContent = voiceOn ? '🔊' : '🔇';
      voiceBtn.setAttribute('aria-label', voiceOn ? t('voiceOn') : t('voiceOff'));
      voiceBtn.title = voiceOn ? t('voiceOn') : t('voiceOff');
      voiceBtn.setAttribute('aria-pressed', voiceOn ? 'true' : 'false');
      if (!listening) setStatus('ready');
      renderQuick();
    }

    function setStatus(key) { statusEl.textContent = t(key); }

    function setCls(cls, on) { svgs.forEach(function (s) { s.classList.toggle(cls, on); }); }

    function talkFor(ms) {
      setCls('jv-talk', true);
      clearTimeout(talkTimer);
      talkTimer = setTimeout(function () { if (!(synth && synth.speaking)) { setCls('jv-talk', false); if (!listening) setStatus('ready'); } }, ms);
    }

    function stopTalking() { clearTimeout(talkTimer); setCls('jv-talk', false); }

    function wave() {
      setCls('jv-wave', false);
      void face.offsetWidth;
      setCls('jv-wave', true);
      setTimeout(function () { setCls('jv-wave', false); }, 2300);
    }

    function happy() {
      setCls('jv-happy', false);
      void face.offsetWidth;
      setCls('jv-happy', true);
      setTimeout(function () { setCls('jv-happy', false); }, 600);
    }

    // --- الصوت (نطق) ---
    function emojiFree(s) { return String(s).replace(/[\p{Extended_Pictographic}‍️•]/gu, ' ').replace(/\s+/g, ' ').trim(); }

    function pickVoice() {
      if (!synth) return null;
      const want = L() === 'ar' ? 'ar' : 'en';
      const vs = synth.getVoices() || [];
      return vs.find(function (v) { return v.lang && v.lang.toLowerCase().indexOf(want) === 0; }) || null;
    }

    function speak(text) {
      const clean = emojiFree(text);
      if (!clean) return;
      const est = Math.min(9000, 700 + clean.length * 55);
      if (!voiceOn || !synth) { talkFor(est); return; }
      const v = pickVoice();
      if (!v) {
        if (!noVoiceNoted) { noVoiceNoted = true; setTimeout(function () { say({ text: t('noVoice') }, true); }, 600); }
        talkFor(est);
        return;
      }
      try {
        synth.cancel();
        const u = new SpeechSynthesisUtterance(clean);
        u.voice = v; u.lang = v.lang; u.rate = 1; u.pitch = 1.05;
        u.onstart = function () { setCls('jv-talk', true); setStatus('speaking'); };
        u.onend = u.onerror = function () { stopTalking(); if (!listening) setStatus('ready'); };
        synth.speak(u);
      } catch (e) { talkFor(est); }
    }

    function stopSpeaking() { if (synth) { try { synth.cancel(); } catch (e) { /* لا شيء */ } } stopTalking(); }

    // --- رسائل المحادثة ---
    function scrollDown() { msgs.scrollTop = msgs.scrollHeight; }

    function addUser(text) {
      const m = el('div', 'jv-msg jv-user');
      m.appendChild(el('div', 'jv-bubble', text));
      msgs.appendChild(m);
      scrollDown();
    }

    function addCart(p, n) {
      const key = p.key;
      const cur = (typeof cart !== 'undefined' && cart[key]) ? cart[key].qty : 0;
      const target = Math.min(99, cur + (n || 1));
      if (typeof setQty === 'function') setQty(p, target);
      happy();
      return target;
    }

    function cardFor(p, qty) {
      const row = el('div', 'jv-card');
      const img = el('img');
      img.alt = pName(p);
      img.loading = 'lazy';
      try { if (typeof bindProductImage === 'function') bindProductImage(img, p, { now: true }); } catch (e) { /* بدون صورة */ }
      const info = el('div', 'jv-cinfo');
      info.appendChild(el('div', 'jv-cname', pName(p)));
      const price = el('div', 'jv-cprice', money(p.price) + ' ' + t('cur'));
      if (p.oldPrice) price.appendChild(el('s', '', money(p.oldPrice)));
      info.appendChild(price);

      const open = function () { closePanel(); try { if (typeof openProduct === 'function') openProduct(p); } catch (e) { /* لا شيء */ } };
      img.onclick = open;
      info.onclick = open;

      const btn = el('button', 'jv-cadd');
      btn.type = 'button';
      const paint = function () {
        const q = (typeof cart !== 'undefined' && cart[p.key]) ? cart[p.key].qty : 0;
        btn.textContent = q ? t('addedN', { n: q }) : t('add');
        btn.classList.toggle('done', q > 0);
        btn.setAttribute('aria-label', (q ? t('addedN', { n: q }) + ' ' : '') + t('add') + ' ' + pName(p));
      };
      paint();
      btn.onclick = function () { addCart(p, qty || 1); paint(); };
      row.append(img, info, btn);
      return row;
    }

    function actionBtn(a) {
      const b = el('button', 'jv-act', a.label);
      b.type = 'button';
      b.onclick = function () { if (a.say) { handle(a.say); } else if (a.run) { a.run(); } };
      return b;
    }

    function say(r, instant) {
      const m = el('div', 'jv-msg jv-bot');
      if (r.text) m.appendChild(el('div', 'jv-bubble', r.text));
      if (r.cards && r.cards.length) {
        const box = el('div', 'jv-cards');
        r.cards.forEach(function (c) { box.appendChild(cardFor(c.p, c.qty)); });
        m.appendChild(box);
        lastCards = r.cards.map(function (c) { return c.p; });
      }
      if (r.actions && r.actions.length) {
        const box = el('div', 'jv-actions');
        r.actions.forEach(function (a) { box.appendChild(actionBtn(a)); });
        m.appendChild(box);
      }
      msgs.appendChild(m);
      scrollDown();
      if (r.text && !instant) speak(r.text);
      else if (r.text && instant) talkFor(900);
    }

    function showTyping() {
      const m = el('div', 'jv-msg jv-bot jv-tm');
      const b = el('div', 'jv-bubble jv-typing');
      b.append(el('i'), el('i'), el('i'));
      m.appendChild(b);
      msgs.appendChild(m);
      scrollDown();
      setCls('jv-think', true);
      setStatus('thinking');
    }
    function hideTyping() {
      const m = msgs.querySelector('.jv-tm');
      if (m) m.remove();
      setCls('jv-think', false);
      if (!listening) setStatus('ready');
    }

    function deliver(r) {
      queue = queue.then(function () {
        showTyping();
        return new Promise(function (res) { setTimeout(res, 380 + Math.random() * 260); });
      }).then(function () { hideTyping(); say(r); });
    }

    // أزرار سريعة: [مفتاح النص، الجملة العربية، الجملة الإنجليزية]
    const QUICK = [['cOffers', 'العروض', 'offers'], ['cCats', 'الأقسام', 'categories'], ['cCart', 'سلتي', 'my cart'],
      ['cBranches', 'الفروع', 'branches'], ['cHelp', 'مساعدة', 'help']];
    function renderQuick() {
      quick.innerHTML = '';
      QUICK.forEach(function (c) { quick.appendChild(actionBtn({ label: t(c[0]), say: L() === 'ar' ? c[1] : c[2] })); });
    }

    // --- منطق الردود ---
    function ensureIndex() {
      const list = products();
      if (list !== indexRef || list.length !== indexLen) { index = buildIndex(list); indexRef = list; indexLen = list.length; }
      return list.length > 0;
    }

    function waBtns() {
      const map = branchNumbers();
      const sel = curBranch();
      const keys = sel && map[sel] ? [sel] : Object.keys(map);
      return keys.filter(function (k) { return map[k]; }).map(function (k) {
        const label = typeof branchLabel === 'function' ? branchLabel(k) : k;
        return { label: t('cWa', { b: label }), run: function () { window.open('https://wa.me/' + String(map[k]).replace(/\D/g, ''), '_blank', 'noopener'); } };
      });
    }

    function cartActions() {
      return [{ label: t('cCheckout'), run: function () { closePanel(); if (typeof openCart === 'function') openCart(); } }, { label: t('cKeep'), run: closePanel }];
    }

    function showInStore(q) {
      closePanel();
      try {
        if (typeof backToStore === 'function' && document.getElementById('cart-screen').classList.contains('active')) backToStore();
        const s = document.getElementById('search-input');
        if (s) { s.value = q; if (typeof filterProducts === 'function') filterProducts(); }
      } catch (e) { /* لا شيء */ }
    }

    function showGroupInStore(groupKey) {
      closePanel();
      try {
        if (typeof backToStore === 'function' && document.getElementById('cart-screen').classList.contains('active')) backToStore();
        const s = document.getElementById('search-input');
        if (s && s.value) { s.value = ''; }
        if (typeof filterByGroup === 'function') filterByGroup(groupKey, null);
      } catch (e) { /* لا شيء */ }
    }

    function groupReply(groupKey) {
      const items = products().filter(function (p) { return p.group === groupKey; });
      if (!items.length) return { text: t('notFound', { q: groupKey }) };
      const label = gName(items[0]);
      return {
        text: t('catItems', { g: label, n: items.length }),
        cards: items.slice(0, 5).map(function (p) { return { p: p }; }),
        actions: [{ label: t('cShowStore'), run: function () { showGroupInStore(groupKey); } }]
      };
    }

    function findGroup(query) {
      const q = toks(query).map(stem);
      if (!q.length) return null;
      const seen = {};
      let best = null, bestScore = 0;
      products().forEach(function (p) {
        if (seen[p.group]) return;
        seen[p.group] = true;
        const gt = toks(p.group + ' ' + (p.groupEn || '')).map(stem);
        let sc = 0, ok = 0;
        q.forEach(function (w) { const s = tokenScore(w, gt); if (s) { ok++; sc += s; } });
        if (ok === q.length && sc > bestScore) { best = p.group; bestScore = sc; }
      });
      return best;
    }

    function cartText() {
      const items = Object.keys(cart).map(function (k) { return cart[k]; });
      if (!items.length) return null;
      const units = items.reduce(function (s, i) { return s + i.qty; }, 0);
      const total = items.reduce(function (s, i) { return s + i.qty * i.price; }, 0);
      const byKey = productMap();
      const lines = items.slice(0, 8).map(function (i) {
        const p = byKey && byKey.get ? byKey.get(i.key) : null;
        return '• ' + (p ? pName(p) : i.name) + ' × ' + i.qty + ' = ' + money(i.qty * i.price);
      });
      let text = t('cartHead', { units: units, total: money(total), cur: t('cur') }) + '\n' + lines.join('\n');
      if (items.length > 8) text += '\n' + t('cartMore', { n: items.length - 8 });
      return text;
    }

    function respond(text) {
      const ctx = { hasCards: lastCards.length > 0, pending: pending, hasLastOrder: typeof loadLastOrder === 'function' && loadLastOrder().length > 0 };
      const it = understand(text, ctx);
      pending = null;
      const needProducts = { add: 1, price: 1, search: 1, pick: 0, discounts: 1, categories: 1, recommend: 1 };
      if (needProducts[it.type] && !ensureIndex()) return { text: t('loading') };

      switch (it.type) {
        case 'none': return null;
        case 'greet': return { text: t('hi') };
        case 'thanks': return { text: t('thanks') };
        case 'bye': return { text: t('bye') };
        case 'help': return { text: t('help') };
        case 'lang': {
          if (typeof toggleLang === 'function' && L() !== it.to) { toggleLang(); }
          return { text: t('langTo') };
        }
        case 'ask-product': return { text: t('askProduct') };

        case 'confirm-yes': {
          if (typeof clearCart === 'function') clearCart();
          return { text: t('cartCleared') };
        }
        case 'confirm-no': return { text: t('clearNo') };
        case 'clear': {
          if (!Object.keys(cart).length) return { text: t('cartEmpty') };
          pending = 'clear';
          return { text: t('clearAsk'), actions: [{ label: t('cYesClear'), say: L() === 'ar' ? 'ايوه' : 'yes' }, { label: t('cNo'), say: L() === 'ar' ? 'لا' : 'no' }] };
        }

        case 'cart': {
          const txt = cartText();
          return txt ? { text: txt, actions: cartActions() } : { text: t('cartEmpty') };
        }
        case 'checkout': {
          if (!Object.keys(cart).length) return { text: t('checkoutEmpty') };
          setTimeout(function () { closePanel(); if (typeof openCart === 'function') openCart(); }, 900);
          return { text: t('checkout') };
        }
        case 'reorder': {
          if (!ctx.hasLastOrder || typeof reorderLast !== 'function') return { text: t('reorderNone') };
          setTimeout(function () { closePanel(); reorderLast(); }, 900);
          return { text: t('reorder') };
        }

        case 'add': {
          const res = search(index, it.query);
          if (!res.length) return { text: t('notFound', { q: it.query }) };
          const top = res[0], second = res[1];
          if (res.length === 1 || top.score - second.score >= 2) {
            const before = cart[top.p.key] ? cart[top.p.key].qty : 0;
            const after = addCart(top.p, it.qty);
            const added = after - before;
            const total = Object.keys(cart).reduce(function (s, k) { return s + cart[k].qty * cart[k].price; }, 0);
            let msg = t('added', { qty: added, name: pName(top.p), total: money(total), cur: t('cur') });
            if (before + it.qty > 99) msg += t('capped');
            return { text: msg, cards: [{ p: top.p }], actions: cartActions() };
          }
          return { text: t('chooseAdd'), cards: res.slice(0, 5).map(function (r) { return { p: r.p, qty: it.qty }; }) };
        }

        case 'pick': {
          const p = lastCards[it.index];
          if (!p) return { text: t('pickNone') };
          const before = cart[p.key] ? cart[p.key].qty : 0;
          const after = addCart(p, it.qty);
          const total = Object.keys(cart).reduce(function (s, k) { return s + cart[k].qty * cart[k].price; }, 0);
          return { text: t('added', { qty: after - before, name: pName(p), total: money(total), cur: t('cur') }), cards: [{ p: p }], actions: cartActions() };
        }

        case 'price': {
          const res = search(index, it.query);
          if (!res.length) return { text: t('notFound', { q: it.query }) };
          if (res.length === 1 || res[0].score - res[1].score >= 2) {
            const p = res[0].p;
            const vars = { name: pName(p), price: money(p.price), old: p.oldPrice ? money(p.oldPrice) : '', cur: t('cur') };
            return { text: t(p.oldPrice ? 'priceOneOld' : 'priceOne', vars), cards: [{ p: p }] };
          }
          return { text: t('priceMany'), cards: res.slice(0, 4).map(function (r) { return { p: r.p }; }) };
        }

        case 'search': {
          const res = search(index, it.query);
          if (!res.length) return { text: t('notFound', { q: it.query }) };
          const shown = res.slice(0, 5);
          const acts = res.length > shown.length ? [{ label: t('cShowStore'), run: function () { showInStore(it.query); } }] : [];
          return {
            text: res.length > shown.length ? t('foundMore', { n: res.length, q: it.query, m: shown.length }) : t('foundN', { n: res.length, q: it.query }),
            cards: shown.map(function (r) { return { p: r.p }; }), actions: acts
          };
        }

        case 'discounts':
        case 'recommend': {
          const deals = products().filter(function (p) { return p.oldPrice > p.price; })
            .sort(function (a, b) { return (b.oldPrice - b.price) / b.oldPrice - (a.oldPrice - a.price) / a.oldPrice; }).slice(0, 5);
          if (!deals.length) return { text: it.type === 'recommend' ? t('recommend') : t('discNone') };
          return { text: t('discHead'), cards: deals.map(function (p) { return { p: p }; }) };
        }

        case 'categories': {
          if (it.query) {
            const gk = findGroup(it.query);
            if (gk) return groupReply(gk);
          }
          const seen = {}, groups = [];
          products().forEach(function (p) { if (!seen[p.group]) { seen[p.group] = true; groups.push(p); } });
          const shown = groups.slice(0, 14);
          const r = { text: t('catHead'), actions: shown.map(function (p) { return { label: gName(p), run: function () { addUser(gName(p)); deliver(groupReply(p.group)); } }; }) };
          if (groups.length > shown.length) r.text += '\n' + t('catMore');
          return r;
        }

        case 'branches': {
          const sel = curBranch();
          let text = t('branches', { b1: t2('b1Name'), a1: t2('b1Addr'), b2: t2('b2Name'), a2: t2('b2Addr') });
          if (sel && typeof branchLabel === 'function') text += t('branchNow', { b: branchLabel(sel) });
          return { text: text, actions: waBtns() };
        }
        case 'hours': return { text: t('hours'), actions: waBtns() };
        case 'delivery': return { text: t('delivery'), actions: waBtns() };
        case 'payment': return { text: t('payment'), actions: waBtns() };
        default: return { text: t('unknown') };
      }
    }

    // نصوص الفروع من قاموس المتجر نفسه (tr)
    function t2(key) { return typeof tr === 'function' ? tr(key) : key; }

    function handle(text) {
      text = String(text || '').trim().slice(0, MAX_IN);
      if (!text) return;
      stopSpeaking();
      addUser(text);
      input.value = '';
      const r = respond(text);
      if (r) deliver(r);
    }

    // --- الميكروفون ---
    function stopListening() {
      listening = false;
      mic.classList.remove('on');
      setCls('jv-listen', false);
      mic.setAttribute('aria-pressed', 'false');
      mic.setAttribute('aria-label', t('mic'));
      if (rec) { try { rec.stop(); } catch (e) { /* لا شيء */ } }
      setStatus('ready');
    }

    function startListening() {
      if (!SR) return;
      stopSpeaking();
      try {
        rec = new SR();
        rec.lang = L() === 'ar' ? 'ar-JO' : 'en-US';
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.continuous = false;
        let finalText = '';
        let gotSpeech = false;
        rec.onresult = function (e) {
          let txt = '';
          for (let i = 0; i < e.results.length; i++) txt += e.results[i][0].transcript;
          gotSpeech = true;
          input.value = txt.slice(0, MAX_IN);
          if (e.results[e.results.length - 1].isFinal) finalText = txt;
        };
        rec.onerror = function (e) {
          const err = e && e.error;
          if (err === 'not-allowed' || err === 'service-not-allowed') say({ text: t('micDenied') }, true);
          else if (err === 'no-speech') say({ text: t('micNoSpeech') }, true);
          else if (err !== 'aborted') say({ text: t('micErr') }, true);
          gotSpeech = true;
        };
        rec.onend = function () {
          const wasListening = listening;
          stopListening();
          if (finalText) handle(finalText);
          else if (wasListening && !gotSpeech) say({ text: t('micNoSpeech') }, true);
        };
        rec.start();
        listening = true;
        mic.classList.add('on');
        mic.setAttribute('aria-pressed', 'true');
        mic.setAttribute('aria-label', t('micStop'));
        setCls('jv-listen', true);
        setStatus('listening');
      } catch (e) {
        stopListening();
        say({ text: t('micErr') }, true);
      }
    }

    // --- فتح وإغلاق ---
    function openPanel() {
      if (isOpen) return;
      isOpen = true;
      app.classList.add('jv-open');
      hideTip();
      relabel();
      if (!greeted) {
        greeted = true;
        const ses = curSession();
        const nm = (ses && ses.name) ? String(ses.name).split(' ')[0] : '';
        say({ text: nm ? t('greetName', { name: nm }) : t('greet') });
        wave();
      }
      if (window.matchMedia && window.matchMedia('(pointer:fine)').matches) setTimeout(function () { input.focus(); }, 280);
      scrollDown();
    }

    function closePanel() {
      if (!isOpen) return;
      isOpen = false;
      app.classList.remove('jv-open');
      stopSpeaking();
      if (listening) stopListening();
    }

    function hideTip() { tip.classList.remove('show'); }

    // --- الأحداث ---
    launch.addEventListener('click', openPanel);
    tip.addEventListener('click', openPanel);
    back.addEventListener('click', closePanel);
    closeBtn.addEventListener('click', closePanel);
    form.addEventListener('submit', function (e) { e.preventDefault(); handle(input.value); });
    mic.addEventListener('click', function () { listening ? stopListening() : startListening(); });
    voiceBtn.addEventListener('click', function () {
      voiceOn = !voiceOn;
      lsSet(VOICE_KEY, voiceOn ? '1' : '0');
      if (!voiceOn) stopSpeaking();
      relabel();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen) closePanel(); });
    window.addEventListener('pagehide', stopSpeaking);
    if (synth && synth.addEventListener) synth.addEventListener('voiceschanged', function () { /* تحديث قائمة الأصوات */ synth.getVoices(); });

    // عيون الأفاتار تتبع المؤشر
    let raf = 0;
    app.addEventListener('pointermove', function (e) {
      if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        svgs.forEach(function (s) {
          const r = s.getBoundingClientRect();
          if (!r.width || s.offsetParent === null) return;
          const dx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / 160));
          const dy = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / 160));
          s.style.setProperty('--px', (dx * 2.6).toFixed(2) + 'px');
          s.style.setProperty('--py', (dy * 2.2).toFixed(2) + 'px');
        });
      });
    });

    // إغلاق المحادثة عند مغادرة المتجر (تسجيل الخروج، تغيير الفرع...)
    new MutationObserver(function () {
      const s = app.dataset.screen;
      if (s !== 'store-screen' && s !== 'cart-screen') { closePanel(); hideTip(); }
    }).observe(app, { attributes: true, attributeFilter: ['data-screen'] });

    // تبديل اللغة من زر المتجر يحدّث نصوص الأفاتار
    try {
      const origApply = window.applyLang;
      if (typeof origApply === 'function') {
        window.applyLang = function () { const r = origApply.apply(this, arguments); try { relabel(); } catch (e) { /* لا شيء */ } return r; };
      }
    } catch (e) { /* لا شيء */ }

    // فقاعة ترحيب صغيرة مرة واحدة في الجلسة
    setTimeout(function () {
      let seen = false;
      try { seen = sessionStorage.getItem(TIP_KEY) === '1'; } catch (e) { /* لا شيء */ }
      if (seen || isOpen || app.dataset.screen !== 'store-screen') return;
      try { sessionStorage.setItem(TIP_KEY, '1'); } catch (e) { /* لا شيء */ }
      tip.classList.add('show');
      wave();
      setTimeout(hideTip, 7000);
    }, 3500);

    relabel();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
