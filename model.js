/* 卡費管家：資料模型與計算（純函式，不碰畫面，Node 測試也用這份） */
(function (root) {
  'use strict';

  var SCHEMA = 1;

  var PALETTE = ['#5E9E6E', '#C9A227', '#4F7FC0', '#D97B3F', '#3E9A8F', '#7D7D7D',
    '#B85450', '#2C93C9', '#6A9F4F', '#C08A2E', '#8E6BB8', '#C2577F'];

  /* 預設卡片、固定支出：一定要是空的。這個檔案會放在公開的網站上，
     不可以寫任何真實的卡片、扣款日、金額（build_site.py、model_test.js 都會檢查） */
  var DEFAULT_CARDS = [];
  var DEFAULT_FIXED = [];

  var FREQ_LABEL = { monthly: '每個月', even: '雙月（2、4、6…月）', odd: '單月（1、3、5…月）', manual: '不固定（每月自己勾）' };
  var PAYER_LABEL = { me: '我付', wife: '老婆付', half: '各付一半' };
  var SPLIT_KEYS = ['half', 'wife', 'me'];
  var DEDUCTION_PRESETS = ['分期預備款', '預繳', '溢繳扣抵', '其他'];

  var seq = 0;
  function uid(prefix) {
    seq = (seq + 1) % 1e6;
    return (prefix || 'x') + Date.now().toString(36) + seq.toString(36) + Math.floor(Math.random() * 1296).toString(36);
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v) { return isNum(v) ? v : 0; }

  /* ---------- 月份 ---------- */
  function monthKey(y, m) { return y + '-' + pad2(m); }
  function parseKey(k) {
    var p = String(k).split('-');
    return { y: parseInt(p[0], 10), m: parseInt(p[1], 10) };
  }
  function addMonths(k, n) {
    var p = parseKey(k);
    var t = p.y * 12 + (p.m - 1) + n;
    return monthKey(Math.floor(t / 12), (t % 12) + 1);
  }
  function rocYear(k) { return parseKey(k).y - 1911; }
  function monthLabel(k) { var p = parseKey(k); return (p.y - 1911) + ' 年 ' + p.m + ' 月'; }
  function monthShort(k) { var p = parseKey(k); return (p.y - 1911) + '/' + pad2(p.m); }
  function keyOfDate(d) { return monthKey(d.getFullYear(), d.getMonth() + 1); }
  function compareKey(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }

  /* 扣款日：offset=1 表示「這個月的帳單，下個月扣款」 */
  function debitDate(k, day, offset) {
    var p = parseKey(addMonths(k, offset == null ? 1 : offset));
    var d = Math.min(Math.max(1, day | 0 || 1), daysInMonth(p.y, p.m));
    return new Date(p.y, p.m - 1, d);
  }
  function dateOnly(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function daysFrom(today, d) { return Math.round((dateOnly(d) - dateOnly(today)) / 86400000); }
  function fmtMD(d) { return (d.getMonth() + 1) + '/' + d.getDate(); }
  function fmtWeek(d) { return '週' + WEEK[d.getDay()]; }
  function isoDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function fromIso(s) {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    var p = s.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }

  /* ---------- 金額 ---------- */
  function fmt(n) {
    if (!isNum(n)) return '';
    var neg = n < 0;
    var a = Math.abs(n);
    var whole = Math.floor(a + 1e-9);
    var frac = Math.round((a - whole) * 10) / 10;
    if (frac >= 1) { whole += 1; frac = 0; }
    var s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    if (frac > 0) s += '.' + Math.round(frac * 10);
    return (neg ? '-' : '') + s;
  }
  /* 輸入框文字 → 數字；空白 → null；看不懂 → NaN */
  function parseAmount(str) {
    if (str == null) return null;
    var s = String(str)
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[－−–—]/g, '-').replace(/[，,\s]/g, '').replace(/[．。]/g, '.')
      .replace(/^(-?)(?:NTD|NT\$?|TWD|[$＄])/i, '$1').replace(/元$/, '');
    if (s === '') return null;
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    var v = parseFloat(s);
    return Math.round(v * 100) / 100;
  }
  function truncate(n) { return n < 0 ? -Math.floor(-n) : Math.floor(n); }
  function roundDownTo(n, step) {
    if (!isNum(n)) return n;
    return n < 0 ? -Math.floor(-n / step) * step : Math.floor(n / step) * step;
  }

  /* ---------- 資料建立與補齊 ---------- */
  function normCard(c, i) {
    return {
      id: c.id || uid('c'),
      name: String(c.name || '新卡片'),
      debitDay: Math.min(31, Math.max(1, parseInt(c.debitDay, 10) || 1)),
      color: c.color || PALETTE[i % PALETTE.length],
      active: c.active !== false,
      defaultDeductions: (c.defaultDeductions || []).map(function (d) {
        return { label: String(d.label || '扣抵'), amount: isNum(d.amount) ? d.amount : 0 };
      }),
      note: c.note || ''
    };
  }
  function normFixed(f) {
    return {
      id: f.id || uid('f'),
      name: String(f.name || '固定支出'),
      amount: isNum(f.amount) ? f.amount : 0,
      payer: PAYER_LABEL[f.payer] ? f.payer : 'me',
      freq: FREQ_LABEL[f.freq] ? f.freq : 'monthly',
      active: f.active !== false
    };
  }
  function newData(now) {
    now = now || new Date();
    return normalize({
      schema: SCHEMA,
      app: '卡費管家',
      createdAt: now.toISOString(),
      settings: {},
      cards: clone(DEFAULT_CARDS),
      fixedItems: clone(DEFAULT_FIXED),
      months: {}
    });
  }
  function normCardMonth(cm) {
    cm = cm || {};
    return {
      bill: isNum(cm.bill) ? cm.bill : null,
      deductions: (cm.deductions || []).map(function (d) {
        return { id: d.id || uid('d'), label: String(d.label || '扣抵'), amount: isNum(d.amount) ? d.amount : null, note: d.note || '' };
      }),
      items: (cm.items || []).map(function (it) {
        return {
          id: it.id || uid('i'),
          name: String(it.name || ''),
          amount: isNum(it.amount) ? it.amount : null,
          split: SPLIT_KEYS.indexOf(it.split) >= 0 ? it.split : 'half',
          note: it.note || ''
        };
      }),
      wifeManual: isNum(cm.wifeManual) ? cm.wifeManual : null,
      paid: !!cm.paid,
      paidAt: cm.paidAt || null,
      note: cm.note || ''
    };
  }
  function normalize(d) {
    d = d && typeof d === 'object' ? d : {};
    var s = d.settings || {};
    var out = {
      schema: SCHEMA,
      app: '卡費管家',
      createdAt: d.createdAt || new Date().toISOString(),
      settings: {
        spouseName: s.spouseName || '老婆',
        meName: s.meName || '我',
        fontSize: ['standard', 'large', 'xlarge'].indexOf(s.fontSize) >= 0 ? s.fontSize : 'large',
        debitMonthOffset: s.debitMonthOffset === 0 ? 0 : 1,
        report: { showCalc: !(s.report && s.report.showCalc === false), showTotal: !!(s.report && s.report.showTotal) }
      },
      cards: (Array.isArray(d.cards) ? d.cards : clone(DEFAULT_CARDS)).map(normCard),
      fixedItems: (Array.isArray(d.fixedItems) ? d.fixedItems : clone(DEFAULT_FIXED)).map(normFixed),
      months: {}
    };
    var months = d.months || {};
    Object.keys(months).forEach(function (k) {
      if (!/^\d{4}-\d{2}$/.test(k)) return;
      var m = months[k] || {};
      var cards = {};
      Object.keys(m.cards || {}).forEach(function (cid) { cards[cid] = normCardMonth(m.cards[cid]); });
      var fixed = {};
      Object.keys(m.fixed || {}).forEach(function (fid) {
        var f = m.fixed[fid] || {};
        fixed[fid] = { include: !!f.include, amount: isNum(f.amount) ? f.amount : null, paid: !!f.paid, paidAt: f.paidAt || null };
      });
      out.months[k] = { cards: cards, fixed: fixed, memo: m.memo || '', createdAt: m.createdAt || null };
    });
    return out;
  }

  function freqIncludes(freq, k) {
    var m = parseKey(k).m;
    if (freq === 'monthly') return true;
    if (freq === 'even') return m % 2 === 0;
    if (freq === 'odd') return m % 2 === 1;
    return false;
  }

  function newCardMonth(card) {
    return normCardMonth({
      deductions: (card.defaultDeductions || []).map(function (d) { return { label: d.label, amount: d.amount }; })
    });
  }

  function createMonth(data, k, now) {
    var month = { cards: {}, fixed: {}, memo: '', createdAt: (now || new Date()).toISOString() };
    data.cards.forEach(function (c) { if (c.active) month.cards[c.id] = newCardMonth(c); });
    data.fixedItems.forEach(function (f) {
      if (f.active) month.fixed[f.id] = { include: freqIncludes(f.freq, k), amount: f.amount, paid: false, paidAt: null };
    });
    return month;
  }

  function latestKey(data) {
    var ks = Object.keys(data.months).sort();
    return ks.length ? ks[ks.length - 1] : null;
  }

  /* 開程式時先看哪個月：有今天的上個月（帳單月）就用它，不然用最新的 */
  function initialKey(data, today) {
    var billKey = addMonths(keyOfDate(today), -(data.settings.debitMonthOffset === 0 ? 0 : 1));
    if (data.months[billKey]) return billKey;
    return latestKey(data) || billKey;
  }

  /* 打開畫面先看哪個月：帳單月；那個月的卡都繳完、下個月也建好了，就直接看下個月（最多看到這個月） */
  function openKey(data, today) {
    var k = initialKey(data, today), next = addMonths(k, 1);
    if (!data.months[k] || !data.months[next] || next > keyOfDate(today)) return k;
    var mc = monthCalc(data, k, today);
    return mc.billCount > 0 && mc.paidCount === mc.billCount && !mc.est ? next : k;
  }

  /* 記一筆：現在刷的會出現在哪個月的帳單。先抓這個月；那張卡那個月的帳單已經填了（結帳了），就往後一個月 */
  function quickKey(data, cardId, today) {
    var k = addMonths(keyOfDate(today), data.settings.debitMonthOffset === 0 ? 1 : 0);
    for (var i = 0; i < 2; i++) {
      var m = data.months[k], cm = m && m.cards[cardId];
      if (!cm || !isNum(cm.bill)) break;
      k = addMonths(k, 1);
    }
    return k;
  }
  /* 把一筆明細記到某個月的某張卡（月份還沒建立就一起建立）；回傳有沒有新建月份 */
  function addItem(data, k, card, item, now) {
    var made = !data.months[k];
    if (made) data.months[k] = createMonth(data, k, now);
    var m = data.months[k];
    var cm = m.cards[card.id] || (m.cards[card.id] = newCardMonth(card));
    cm.items.push({ id: item.id || uid('i'), name: String(item.name || ''), amount: isNum(item.amount) ? item.amount : null, split: SPLIT_KEYS.indexOf(item.split) >= 0 ? item.split : 'half', note: item.note || '' });
    return made;
  }
  /* 記一筆的卡片順序：最近三個月明細最多的排前面 */
  function cardsByUse(data) {
    var ks = Object.keys(data.months).sort().slice(-3), n = {};
    ks.forEach(function (k) {
      Object.keys(data.months[k].cards).forEach(function (id) { n[id] = (n[id] || 0) + data.months[k].cards[id].items.length; });
    });
    return data.cards.map(function (c, i) { return { c: c, i: i }; }).filter(function (x) { return x.c.active; })
      .sort(function (a, b) { return (n[b.c.id] || 0) - (n[a.c.id] || 0) || a.c.debitDay - b.c.debitDay || a.i - b.i; }).map(function (x) { return x.c; });
  }
  /* 常記的品項（點一下就填好，連算誰的一起帶） */
  function frequentItems(data, max) {
    var seen = {}, list = [];
    Object.keys(data.months).sort().forEach(function (k) {
      var cs = data.months[k].cards;
      Object.keys(cs).forEach(function (id) {
        cs[id].items.forEach(function (it) {
          var nm = String(it.name || '').trim();
          if (!nm) return;
          if (!seen[nm]) { seen[nm] = { name: nm, n: 0, split: it.split }; list.push(seen[nm]); }
          seen[nm].n++; seen[nm].split = it.split;
        });
      });
    });
    return list.sort(function (a, b) { return b.n - a.n; }).slice(0, max || 8);
  }
  /* 這張卡（固定支出）有沒有用過：沒用過才可以整個刪掉，用過的只能停用，舊資料才看得到 */
  function cardUsed(data, id) { return Object.keys(data.months).some(function (k) { return hasData(data.months[k].cards[id]); }); }
  function fixedUsed(data, id) { return Object.keys(data.months).some(function (k) { var e = data.months[k].fixed[id]; return !!(e && e.include && (e.paid || num(e.amount))); }); }

  /* ---------- 計算 ---------- */
  function cardCalc(cm) {
    cm = cm || {};
    var billSet = isNum(cm.bill);
    var bill = billSet ? cm.bill : 0;
    var dedPlan = 0, shared = 0, wifeOwn = 0, meOwn = 0, listed = false;
    (cm.deductions || []).forEach(function (d) { dedPlan += num(d.amount); });
    (cm.items || []).forEach(function (it) {
      var a = num(it.amount);
      if (isNum(it.amount)) listed = true;
      if (it.split === 'wife') wifeOwn += a; else if (it.split === 'me') meOwn += a; else shared += a;
    });
    // 帳單金額還沒填的時候，扣抵先不算（不然有預設扣抵的卡，新月份會變成負數）
    var ded = billSet ? dedPlan : 0;
    var wifeCalc = shared / 2 + wifeOwn;
    var wifeAuto = truncate(wifeCalc);
    var manual = isNum(cm.wifeManual);
    var wife = manual ? cm.wifeManual : wifeAuto;
    // 帳單還沒來、先記了明細：用明細合計當「暫估」（不然會拿 0 去減老婆的份，「我出」變成負的）
    var est = !billSet && (listed || manual);
    var need = billSet ? bill - ded : listed ? shared + wifeOwn + meOwn : manual ? wife : 0;
    var hasItems = (cm.items || []).some(function (it) { return isNum(it.amount) || it.name; });
    return {
      bill: bill, billSet: billSet, ded: ded, dedPlan: dedPlan, need: need, shared: shared, half: shared / 2,
      wifeOwn: wifeOwn, meOwn: meOwn, wifeCalc: wifeCalc, wifeAuto: wifeAuto, wife: wife, manual: manual, est: est,
      me: need - wife, hasBill: billSet || hasItems || manual
    };
  }

  function hasData(cm) {
    if (!cm) return false;
    return isNum(cm.bill) || (cm.items || []).length > 0 || isNum(cm.wifeManual) || !!cm.paid || !!cm.note;
  }

  /* 這個月要顯示的卡：啟用中的，或這個月有資料的（停用前的月份照樣看得到） */
  function cardsForMonth(data, k) {
    var month = data.months[k] || { cards: {} };
    var list = data.cards.map(function (c, i) { return { card: c, order: i }; }).filter(function (x) {
      return x.card.active || hasData(month.cards[x.card.id]);
    });
    list.sort(function (a, b) { return a.card.debitDay - b.card.debitDay || a.order - b.order; });
    return list.map(function (x) { return x.card; });
  }

  function fixedForMonth(data, k) {
    var month = data.months[k] || { fixed: {} };
    return data.fixedItems.filter(function (f) { return f.active || (month.fixed[f.id] && month.fixed[f.id].include); });
  }

  function fixedEntry(month, f) {
    var e = month && month.fixed[f.id];
    return e || { include: false, amount: f.amount, paid: false, paidAt: null };
  }

  function cardStatus(calc, cm, due, today) {
    if (!calc.hasBill) return 'none';
    if (cm && cm.paid) return 'paid';
    if (!calc.billSet) return 'pending';
    if (calc.need === 0) return 'zero';
    var d = daysFrom(today, due);
    if (d === 0) return 'today';
    if (d > 0) return d <= 3 ? 'soon' : 'upcoming';
    return d >= -20 ? 'overdue' : 'unmarked';
  }

  /* 卡片狀態的文字（電腦畫面、手機頁共用） */
  function statusText(r, now) {
    var d = daysFrom(now, r.due);
    switch (r.status) {
      case 'paid': {
        var pd = r.cm && fromIso(r.cm.paidAt);
        return pd ? '已繳 ' + fmtMD(pd) : '已繳';
      }
      case 'today': return '今天扣款';
      case 'soon': return '還有 ' + d + ' 天';
      case 'upcoming': return d + ' 天後扣款';
      case 'overdue': return '過了扣款日 ' + (-d) + ' 天';
      case 'unmarked': return '沒標已繳';
      case 'zero': return '扣抵後 0 元';
      case 'pending': return '帳單還沒填';
      default: return '這期沒帳單';
    }
  }

  function monthCalc(data, k, today) {
    var month = data.months[k];
    var res = {
      exists: !!month, need: 0, wife: 0, me: 0, bill: 0, ded: 0,
      cards: [], billCount: 0, paidCount: 0, next: null, est: 0, waiting: [],
      fixed: [], fixedMe: 0, fixedWife: 0, fixedTotal: 0, fixedCount: 0, fixedPaid: 0
    };
    if (!month) return res;
    var off = data.settings.debitMonthOffset;
    cardsForMonth(data, k).forEach(function (card) {
      var cm = month.cards[card.id];
      var c = cardCalc(cm);
      var due = debitDate(k, card.debitDay, off);
      var st = cardStatus(c, cm, due, today || new Date());
      res.cards.push({ card: card, cm: cm, calc: c, due: due, status: st });
      res.need += c.need; res.wife += c.wife; res.me += c.me; res.bill += c.bill; res.ded += c.ded;
      if (c.est) res.est++;
      if (c.hasBill && !c.billSet) res.waiting.push(card.name); // 有東西了、帳單還沒填
      if (c.hasBill && c.need !== 0) {
        res.billCount++;
        if (cm && cm.paid) res.paidCount++;
        else if (!res.next || due < res.next.due) res.next = { card: card, due: due, need: c.need };
      }
    });
    fixedForMonth(data, k).forEach(function (f) {
      var e = fixedEntry(month, f);
      res.fixed.push({ item: f, entry: e });
      if (!e.include) return;
      var a = num(e.amount);
      res.fixedTotal += a; res.fixedCount++;
      if (e.paid) res.fixedPaid++;
      if (f.payer === 'wife') res.fixedWife += a;
      else if (f.payer === 'half') { var w = truncate(a / 2); res.fixedWife += w; res.fixedMe += a - w; } // 跟卡費一樣，老婆的份去小數
      else res.fixedMe += a;
    });
    return res;
  }

  /* 前兩個月有沒有過了扣款日、還沒標已繳的卡：新的月份一建立，畫面就只看新的，舊的漏繳了不會有人講。
   * 更早的不算（多半只是忘了標），不要一直煩人 */
  function leftUnpaid(data, k, today) {
    var out = [];
    [addMonths(k, -2), addMonths(k, -1)].forEach(function (kk) {
      if (!data.months[kk]) return;
      monthCalc(data, kk, today).cards.forEach(function (r) {
        var late = -daysFrom(today, r.due);
        if (r.calc.hasBill && r.calc.need > 0 && !(r.cm && r.cm.paid) && late > 0 && late <= 62) out.push({ k: kk, name: r.card.name, late: late });
      });
    });
    return out;
  }

  function yearRows(data, year, today) {
    var rows = [];
    for (var m = 1; m <= 12; m++) {
      var k = monthKey(year, m);
      var mc = monthCalc(data, k, today);
      rows.push({ key: k, calc: mc });
    }
    return rows;
  }

  /* 卡片備註要不要印在給老婆的報告上：勾了就在最前面加記號（不用新增欄位，舊版程式打開也不會弄丟）。
   * 沒勾的一律不會出現在她的報告和手機頁 */
  var NOTE_MARK = '【給對方看】';
  function noteParts(note) {
    var t = String(note || '');
    return t.indexOf(NOTE_MARK) === 0 ? { shared: true, text: t.slice(NOTE_MARK.length) } : { shared: false, text: t };
  }
  function joinNote(shared, text) { return (shared ? NOTE_MARK : '') + String(text || ''); }

  /* ---------- 給老婆的報告 ---------- */
  function noteFor(cm) { var n = noteParts(cm && cm.note); return n.shared ? n.text.trim() : ''; }
  function reportModel(data, k, opts, today) {
    opts = opts || {};
    var mc = monthCalc(data, k, today);
    var sp = data.settings.spouseName || '老婆';
    var cards = [];
    mc.cards.forEach(function (r) {
      var c = r.calc;
      var items = (r.cm && r.cm.items) || [];
      var shared = items.filter(function (it) { return it.split === 'half' && (isNum(it.amount) || it.name); });
      var own = items.filter(function (it) { return it.split === 'wife' && (isNum(it.amount) || it.name); });
      if (c.wife === 0 && !shared.length && !own.length) return;
      cards.push({
        name: r.card.name, color: r.card.color, due: r.due, dueText: fmtMD(r.due) + '（' + WEEK[r.due.getDay()] + '）扣款',
        shared: shared, sharedTotal: c.shared, half: c.half, own: own, ownTotal: c.wifeOwn,
        wife: c.wife, wifeCalc: c.wifeCalc, manual: c.manual && c.wife !== c.wifeAuto && (shared.length + own.length) > 0,
        note: noteFor(r.cm), est: c.est
      });
    });
    var fixed = [];
    if (opts.includeFixed !== false) {
      mc.fixed.forEach(function (x) {
        if (!x.entry.include) return;
        if (x.item.payer === 'wife' || x.item.payer === 'half') {
          var a = num(x.entry.amount);
          fixed.push({ name: x.item.name, amount: a, share: x.item.payer === 'half' ? truncate(a / 2) : a, half: x.item.payer === 'half' });
        }
      });
    }
    var fixedShare = fixed.reduce(function (s, f) { return s + f.share; }, 0);
    return {
      key: k, title: monthLabel(k) + ' 卡費', spouse: sp, me: data.settings.meName || '我',
      cards: cards, fixed: fixed, wifeCards: mc.wife, wifeTotal: mc.wife + fixedShare,
      est: cards.some(function (c) { return c.est; }), openCards: cards.filter(function (c) { return c.est; }).map(function (c) { return c.name; }),
      unexplained: cards.filter(function (c) { return !c.shared.length && !c.own.length && !c.note; }).map(function (c) { return { name: c.name, wife: c.wife }; }),
      need: mc.need, showCalc: !!opts.showCalc, showTotal: !!opts.showTotal,
      fileName: rocYear(k) + '年' + pad2(parseKey(k).m) + '月_卡費分攤_' + sp
    };
  }

  var api = {
    SCHEMA: SCHEMA, PALETTE: PALETTE, DEFAULT_CARDS: DEFAULT_CARDS, DEFAULT_FIXED: DEFAULT_FIXED,
    FREQ_LABEL: FREQ_LABEL, PAYER_LABEL: PAYER_LABEL, DEDUCTION_PRESETS: DEDUCTION_PRESETS, WEEK: WEEK,
    uid: uid, clone: clone, pad2: pad2, isNum: isNum, num: num,
    monthKey: monthKey, parseKey: parseKey, addMonths: addMonths, rocYear: rocYear, monthLabel: monthLabel,
    monthShort: monthShort, keyOfDate: keyOfDate, compareKey: compareKey, debitDate: debitDate, daysFrom: daysFrom,
    fmtMD: fmtMD, fmtWeek: fmtWeek, isoDate: isoDate, fromIso: fromIso,
    fmt: fmt, parseAmount: parseAmount, truncate: truncate, roundDownTo: roundDownTo,
    newData: newData, normalize: normalize, normCardMonth: normCardMonth, newCardMonth: newCardMonth,
    createMonth: createMonth, freqIncludes: freqIncludes, latestKey: latestKey, initialKey: initialKey, openKey: openKey, leftUnpaid: leftUnpaid, noteParts: noteParts, joinNote: joinNote,
    quickKey: quickKey, addItem: addItem, cardsByUse: cardsByUse, frequentItems: frequentItems, cardUsed: cardUsed, fixedUsed: fixedUsed,
    cardCalc: cardCalc, hasData: hasData, cardsForMonth: cardsForMonth, fixedForMonth: fixedForMonth,
    fixedEntry: fixedEntry, cardStatus: cardStatus, statusText: statusText, monthCalc: monthCalc, yearRows: yearRows,
    reportModel: reportModel
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.KafeiModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
