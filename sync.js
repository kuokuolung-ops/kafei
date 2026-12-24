/* 卡費管家：雲端同步（電腦端）
 * 雲端是使用者自己的 Google Apps Script（web/cloud/kafei-cloud.gs）。
 * 原則：資料永遠先存在這台電腦；雲端有新版本才換，兩邊都改過才請使用者選。
 * 同一時間只有一台電腦有「編輯權」，另一台只能看（可以按「接手編輯」）。 */
(function (root) {
  'use strict';

  var PROTO = 1;
  var URL_RE = /^https:\/\/script\.google\.com\/(macros\/s|a\/macros\/[A-Za-z0-9.-]+\/s)\/[A-Za-z0-9_-]{20,}\/exec$/;

  function assign(t) {
    for (var i = 1; i < arguments.length; i++) {
      var s = arguments[i];
      if (s) for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) t[k] = s[k];
    }
    return t;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function netError(msg) { var e = new Error(msg); e.net = true; return e; }
  function cfgError(msg, code) { var e = new Error(msg); e.cfg = true; e.code = code || ''; return e; }

  /* ---------- 網址、設定碼、程式碼 ---------- */
  function cleanUrl(u) { return String(u || '').trim().replace(/[?#].*$/, ''); }
  function validUrl(u, devOrigin) {
    u = cleanUrl(u);
    if (URL_RE.test(u)) return u;
    if (devOrigin && u.indexOf(devOrigin + '/macros/s/') === 0 && /\/exec$/.test(u)) return u;
    return '';
  }
  function urlProblem(u) {
    u = String(u || '').trim();
    if (!u) return '請先貼上網址';
    if (/\/dev([?#]|$)/.test(u)) return '這是「測試部署」的網址（/dev 結尾）。請用「部署作業」給的網址（/exec 結尾）';
    if (/script\.google\.com\/(home|d\/)/.test(u)) return '這是程式編輯器的網址。請到「部署 → 管理部署作業」複製「網頁應用程式」的網址（/exec 結尾）';
    if (/(docs|drive)\.google\.com/.test(u)) return '這是雲端硬碟的網址。請用 Apps Script 部署後給的網頁應用程式網址（/exec 結尾）';
    return '網址格式不對，應該長得像 https://script.google.com/macros/s/……/exec';
  }

  function b64url(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64url(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  /* 設定碼：給第二台電腦用，裡面是雲端網址＋金鑰 */
  function makeSetupCode(url, key) { return 'KFS1.' + b64url(JSON.stringify({ u: url, k: key })); }
  function parseSetupCode(code, devOrigin) {
    var m = /KFS1\.([A-Za-z0-9_-]+)/.exec(String(code || '').replace(/\s+/g, ''));
    if (!m) return null;
    try {
      var o = JSON.parse(unb64url(m[1]));
      var u = validUrl(o.u, devOrigin);
      if (u && typeof o.k === 'string' && /^[A-Za-z0-9_-]{20,}$/.test(o.k)) return { url: u, key: o.k };
    } catch (e) { /* 看不懂 */ }
    return null;
  }

  function randomId(bytes) {
    var a = new Uint8Array(bytes || 24);
    root.crypto.getRandomValues(a);
    var bin = '';
    for (var i = 0; i < a.length; i++) bin += String.fromCharCode(a[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /* 產生要貼到 Apps Script 的整份程式：範本＋金鑰＋計算程式（model.js、report.js） */
  function buildCloudCode(tpl, model, report, key, ver, stamp) {
    return tpl.replace(/__KAFEI_SYNC_KEY__/g, function () { return key; })
      .replace(/__KAFEI_VERSION__/g, function () { return ver; })
      .replace(/__KAFEI_STAMP__/g, function () { return stamp; })
      .replace('/*__KAFEI_MODEL__*/', function () { return model; })
      .replace('/*__KAFEI_REPORT__*/', function () { return report; });
  }

  function sha256Hex(str) {
    return root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)).then(function (buf) {
      var a = new Uint8Array(buf), s = '';
      for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? '0' : '') + a[i].toString(16);
      return s;
    });
  }

  /* ---------- 連線：先直接連，連不上（例如瀏覽器擋跨網域）再請程式代連 ---------- */
  function parseReply(text, finalUrl, status) {
    var j = null;
    try { j = JSON.parse(text); } catch (e) { j = null; }
    if (j && typeof j === 'object' && 'ok' in j) return j;
    var t = String(text || '').slice(0, 4000);
    if (/accounts\.google\.com|ServiceLogin/i.test(String(finalUrl || '') + ' ' + t)) {
      throw cfgError('雲端要求登入：部署時「誰可以存取」要選「所有人」，改好後要部署新版本', 'login');
    }
    if (/doPost|找不到指令碼函式|Script function not found/i.test(t)) {
      throw cfgError('雲端程式沒貼完整、或還沒部署新版本：請整份重貼、存檔，再「部署 → 管理部署作業 → 編輯 → 版本選新版本 → 部署」', 'nofunc');
    }
    if (status === 404) throw cfgError('找不到這個雲端程式：網址可能貼錯了，或部署已經封存', 'notfound');
    throw cfgError('雲端回傳的不是卡費管家的資料（' + status + '）：請確認 Apps Script 裡是整份程式碼、有存檔，並且部署成「網頁應用程式」', 'notjson');
  }

  /* keepalive：手機切到別的 App 時送的（例如放掉編輯權），頁面被暫停也會送出去；瀏覽器限制 64 KB 以內 */
  function byteLen(s) { try { return new TextEncoder().encode(s).length; } catch (e) { return s.length * 3; } }
  function direct(fetchFn, url, body, timeout, keepalive) {
    var ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var t = setTimeout(function () { if (ac) ac.abort(); }, timeout);
    var init = {
      method: 'POST', body: body, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow', credentials: 'omit', cache: 'no-store', signal: ac ? ac.signal : undefined
    };
    if (keepalive && byteLen(body) < 60000) init.keepalive = true;
    return fetchFn(url, init).then(function (resp) {
      return resp.text().then(function (text) { return parseReply(text, resp.url, resp.status); });
    }).then(function (j) { clearTimeout(t); return j; }, function (e) {
      clearTimeout(t);
      if (e && (e.cfg || e.net)) throw e;
      if (e && e.name === 'AbortError') throw netError('雲端太久沒有回應');
      var ne = netError('連不上雲端');
      ne.direct = true;
      throw ne;
    });
  }

  /* opts: { getCfg(), relay(url, body) → Promise<{ok, status, body, finalUrl, error}>, appVer, fetch, timeout } */
  function makeTransport(opts) {
    var useRelay = false;
    var fetchFn = opts.fetch || function (u, o) { return root.fetch(u, o); };
    var timeout = opts.timeout || 30000;
    var transport = function (req, xo) {
      var cfg = opts.getCfg();
      var body = JSON.stringify(assign({ key: cfg.key, dev: cfg.devId, devName: cfg.devName || '電腦', appVer: opts.appVer, proto: PROTO }, req));
      var viaRelay = function () {
        return Promise.resolve().then(function () { return opts.relay(cfg.url, body); }).then(function (rr) {
          if (!rr || !rr.ok) throw netError((rr && rr.error) || '連不上雲端');
          var j = parseReply(rr.body, rr.finalUrl, rr.status);
          useRelay = true;
          return j;
        }, function (e) {
          if (e && (e.cfg || e.net)) throw e;
          throw netError('連不上雲端');
        });
      };
      if (useRelay || opts.allowDirect === false) return viaRelay();
      return direct(fetchFn, cfg.url, body, timeout, xo && xo.keepalive).catch(function (e) {
        if (e && e.direct && opts.relay) return viaRelay();
        throw e;
      });
    };
    transport.usingRelay = function () { return useRelay; };
    return transport;
  }

  /* ---------- 兩份資料差在哪（給「兩台都改過」的對話框看） ---------- */
  /* 講到「哪個月、哪張卡、哪一筆」；最多列 max 項，其他的說還有幾項 */
  function describeDiff(local, cloud, now, M, max) {
    var out = [], sp = local.settings.spouseName || '老婆', who = { half: '對半', wife: sp, me: local.settings.meName || '我' };
    var same = function (a, b) { return JSON.stringify(a) === JSON.stringify(b); };
    var money = function (v, none) { return M.isNum(v) ? M.fmt(v) : none; };
    var cut = function (t) { t = String(t || '').trim(); return t.length > 14 ? t.slice(0, 14) + '…' : t; };
    var paidText = function (x) { var d = x && x.paid ? M.fromIso(x.paidAt) : null; return x && x.paid ? '已繳' + (d ? ' ' + M.fmtMD(d) : '') : '還沒繳'; };
    var itemText = function (it) { return '「' + (it.name || '沒寫品項') + '」' + money(it.amount, '沒填金額') + '（' + who[it.split] + '）' + (it.note ? '，' + cut(it.note) : ''); };
    function push(label, a, b) { out.push({ label: label, local: a, cloud: b }); }
    /* 一張卡：只講不一樣的地方 */
    function cardDiff(a, b) {
      var L = [], C = [], blank = { bill: null, deductions: [], items: [], wifeManual: null, paid: false, paidAt: null, note: '' };
      a = a || blank; b = b || blank;
      if (!same(a.bill, b.bill)) { L.push('帳單 ' + money(a.bill, '沒填')); C.push('帳單 ' + money(b.bill, '沒填')); }
      var strip = function (l) { return (l || []).map(function (d) { return [d.label, d.amount, d.note]; }); };
      if (!same(strip(a.deductions), strip(b.deductions))) {
        var dt = function (l) { return (l || []).length ? l.map(function (d) { return d.label + ' ' + money(d.amount, '沒填') + (d.note ? '（' + cut(d.note) + '）' : ''); }).join('、') : '沒有扣抵'; };
        L.push(dt(a.deductions)); C.push(dt(b.deductions));
      }
      var ia = a.items || [], ib = b.items || [], find = function (l, id) { return l.filter(function (x) { return x.id === id; })[0]; };
      ia.forEach(function (it) {
        var o = find(ib, it.id);
        if (!o) { L.push('有' + itemText(it)); C.push('沒有「' + (it.name || '沒寫品項') + '」'); } else if (!same([it.name, it.amount, it.split, it.note], [o.name, o.amount, o.split, o.note])) { L.push(itemText(it)); C.push(itemText(o)); }
      });
      ib.forEach(function (it) { if (!find(ia, it.id)) { L.push('沒有「' + (it.name || '沒寫品項') + '」'); C.push('有' + itemText(it)); } });
      if (!same(a.wifeManual, b.wifeManual)) { L.push(sp + '出 ' + M.fmt(M.cardCalc(a).wife)); C.push(sp + '出 ' + M.fmt(M.cardCalc(b).wife)); }
      if (paidText(a) !== paidText(b)) { L.push(paidText(a)); C.push(paidText(b)); }
      if (!same(a.note, b.note)) { L.push(a.note ? '備註「' + cut(a.note) + '」' : '沒寫備註'); C.push(b.note ? '備註「' + cut(b.note) + '」' : '沒寫備註'); }
      return L.length ? [L.join('；'), C.join('；')] : null;
    }
    var names = {};
    [cloud, local].forEach(function (d) { d.cards.concat(d.fixedItems).forEach(function (c) { names[c.id] = c.name; }); });
    var keys = {};
    Object.keys(local.months).concat(Object.keys(cloud.months)).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).sort().reverse().forEach(function (k) {
      var a = local.months[k], b = cloud.months[k], label = M.monthLabel(k);
      if (same(a, b)) return;
      if (!a) { out.push({ label: label, note: '只有雲端有這個月' }); return; }
      if (!b) { out.push({ label: label, note: '只有這台有這個月' }); return; }
      var n0 = out.length;
      local.cards.concat(cloud.cards.filter(function (c) { return !local.cards.some(function (x) { return x.id === c.id; }); })).forEach(function (c) {
        if (same(a.cards[c.id], b.cards[c.id])) return;
        var d = cardDiff(a.cards[c.id], b.cards[c.id]);
        if (d) push(label + ' ' + names[c.id], d[0], d[1]);
      });
      local.fixedItems.concat(cloud.fixedItems.filter(function (c) { return !local.fixedItems.some(function (x) { return x.id === c.id; }); })).forEach(function (f) {
        var x = a.fixed[f.id], y = b.fixed[f.id];
        var t = function (e) { return !e || !e.include ? '這個月不用繳' : money(e.amount, '沒填') + '，' + paidText(e); };
        if (t(x) !== t(y)) push(label + ' ' + names[f.id], t(x), t(y));
      });
      if (!same(a.memo, b.memo)) push(label + ' 備註', a.memo ? '「' + cut(a.memo) + '」' : '沒寫', b.memo ? '「' + cut(b.memo) + '」' : '沒寫');
      if (out.length === n0) out.push({ label: label, note: '看得到的內容都一樣，只有內部編號或建立日期不同，選哪一份都可以' });
    });
    if (!same([local.cards, local.fixedItems, local.settings], [cloud.cards, cloud.fixedItems, cloud.settings])) {
      out.push({ label: '設定', note: '卡片、固定支出或顯示設定不一樣' });
    }
    max = max || 8;
    if (out.length > max) { var more = out.length - max + 1; out = out.slice(0, max - 1); out.push({ label: '', note: '另外還有 ' + more + ' 個地方不一樣' }); }
    return out;
  }

  /* ---------- 同步控制 ----------
   * o: {
   *   call(req) → Promise<回應>（makeTransport 做的）
   *   hash(str) → Promise<hex>
   *   cfg：雲端設定（會直接改 syncedRev／syncedHash，再呼叫 saveCfg）
   *   saveCfg(cfg) → Promise
   *   getJSON() → 目前資料的 JSON 字串（還沒載入時回傳 null）
   *   adopt(json, info) → Promise<換上後這台的 JSON>（要存到這台）
   *   backupLocal(tag) → Promise、backupData(json, tag) → Promise
   *   resolve(info) → Promise<'cloud'|'local'>（兩邊都改過時問使用者）
   *   onChange(state)、onNotice(text)
   *   timing、now()
   *   active() → 使用者現在有沒有在用這台（選填，預設一直是 true）
   *     有在用：沒人編輯就拿編輯權；沒在用（例如家裡電腦開著沒人碰）：不拿、手上的也放掉，
   *     正在用的那台（例如手機）就可以直接改，不用按「接手編輯」
   * } */
  function create(o) {
    var T = assign({ beat: 60000, poll: 30000, pushDelay: 2500, pushMax: 15000, connectTimeout: 15000, retry: [8000, 15000, 30000, 60000], errorRetry: 60000 }, o.timing || {});
    var now = o.now || function () { return Date.now(); };
    var cfg = o.cfg;
    var st = { mode: 'off', pushing: false, pending: false, lock: null, mine: false, cloud: null, lastOkAt: null, error: '', errorCode: '' };
    var running = false, again = false, timer = null, connectTimer = null;
    var needState = true, wantForce = false, lastBeatAt = 0, firstPendingAt = 0, retryIdx = 0, stopped = true;
    var asking = false; // 手上沒有編輯權、正在跟雲端對（例如手機剛切回來）：雲端可能有比較新的資料
    var gen = 0; // 每次 start／resume／stop 加一：手機切出去又回來時，還沒做完的「關程式前」工作要作廢
    var isActive = o.active || function () { return true; };

    function emit() { if (o.onChange) o.onChange(assign({}, st)); }
    function set(extra) { assign(st, extra); emit(); }
    function notice(t) { if (o.onNotice) o.onNotice(t); }
    function enabled() { return !stopped && !!(cfg && cfg.enabled && cfg.url && cfg.key); }
    function schedule(ms) {
      clearTimeout(timer);
      timer = null;
      if (enabled()) timer = setTimeout(kick, Math.max(0, ms));
    }
    function kick() {
      if (!enabled()) return;
      if (running) { again = true; return; }
      running = true;
      clearTimeout(timer);
      timer = null;
      var done = function () { running = false; if (again) { again = false; kick(); } };
      loop().then(done, done);
    }

    function loop() {
      if (st.mode === 'conflict') return Promise.resolve();
      asking = needState && !st.mine;
      return step().then(function () { retryIdx = 0; }, function (e) {
        if (stopped) return;
        if (e && e.net) {
          set({ mode: 'offline', error: e.message, errorCode: '', pushing: false });
          schedule(T.retry[Math.min(retryIdx++, T.retry.length - 1)]);
        } else {
          set({ mode: 'error', error: (e && e.message) || String(e), errorCode: (e && e.code) || '', pushing: false });
          schedule(T.errorRetry);
        }
      }).then(function () { if (asking) { asking = false; if (!stopped) emit(); } });
    }

    function call(req, xo) {
      return o.call(req, xo).then(function (r) {
        if (!r || typeof r !== 'object') throw cfgError('雲端回傳的資料看不懂');
        if (r.proto != null && r.proto !== PROTO) {
          throw cfgError('雲端程式的版本跟這台不合：請到「設定 → 雲端」複製新的程式碼，整份重貼後部署新版本', 'proto');
        }
        if (!r.ok) {
          if (r.code === 'busy') throw netError(r.error || '雲端忙碌中');
          if (r.code === 'locked' || r.code === 'conflict') return r;
          if (r.code === 'auth') {
            throw cfgError('金鑰對不上：Apps Script 裡的程式碼跟這台的設定不是同一組。請到「設定 → 雲端同步」按「複製程式碼」，整份重貼到 Apps Script、存檔，再部署新版本', 'auth');
          }
          throw cfgError(r.error || '雲端回報錯誤', r.code);
        }
        st.lastOkAt = new Date(now()).toISOString();
        return r;
      });
    }

    function localState() {
      var json = o.getJSON();
      if (json == null) return Promise.resolve(null);
      return o.hash(json).then(function (h) { return { json: json, hash: h, pending: h !== (cfg.syncedHash || '') }; });
    }
    function setSynced(rev, hash) {
      cfg.syncedRev = rev;
      cfg.syncedHash = hash;
      cfg.syncedAt = new Date(now()).toISOString();
      return Promise.resolve(o.saveCfg(cfg));
    }
    function blankLocal(json) {
      try { var d = JSON.parse(json); return !d.months || !Object.keys(d.months).length; } catch (e) { return false; }
    }
    function cloudInfo(r) { return { rev: r.rev, updatedAt: r.updatedAt, updatedBy: r.updatedBy, ver: r.ver }; }
    function nextDelay() { return Math.max(1000, T.beat - (now() - lastBeatAt)); }
    function syncedRev() { return cfg.syncedRev | 0; }

    function adopt(r, quiet, first) {
      if (r.data == null) return Promise.reject(cfgError('雲端資料讀不到'));
      return Promise.resolve(o.adopt(r.data, cloudInfo(r))).then(function (json) {
        return o.hash(json);
      }).then(function (h) {
        return setSynced(r.rev, h);
      }).then(function () {
        var src = '（' + (r.updatedBy || '另一台電腦') + ' ' + shortTime(r.updatedAt) + ' 存的）';
        if (!quiet) notice((first ? '已從雲端下載資料' : '已換成雲端最新的資料') + src);
      });
    }

    function lockFree(r) { return !r.lock || !!r.lock.expired; }
    function step() {
      var L, prevMode = st.mode, sentForce = false, sentLock = 'keep';
      return localState().then(function (l0) {
        L = l0;
        if (!L) return null;
        if (!(needState || st.mode !== 'editing' || now() - lastBeatAt >= T.beat - 500)) return 'skip';
        sentForce = wantForce; // 送出之後才按「接手編輯」的話，要留到下一次
        // 沒在用、也沒有要上傳的：不拿編輯權（none＝不動）
        sentLock = sentForce ? 'force' : (L.pending || isActive()) ? 'keep' : 'none';
        return call({ op: 'state', haveRev: syncedRev(), lock: sentLock, wantData: true });
      }).then(function (r) {
        if (!L || r == null) return;
        if (r === 'skip') return afterState(null);
        if (sentForce) wantForce = false;
        needState = false;
        lastBeatAt = now();
        clearTimeout(connectTimer);
        set({ lock: r.lock, mine: !!r.mine, cloud: cloudInfo(r) });
        if (r.lost && r.mine) notice('雲端的資料不見了，會用這台的資料重新上傳');
        return localState().then(function (l1) { // 等回應的時候可能又改了
          L = l1;
          if (r.rev > 0 && r.hash && r.hash === L.hash && (r.rev !== syncedRev() || L.pending)) {
            return setSynced(r.rev, L.hash).then(function () { L.pending = false; });
          }
        }).then(function () {
          if (r.rev === 0) {
            L.pending = true;
            if (syncedRev() !== 0 || cfg.syncedHash) return setSynced(0, '');
            return;
          }
          if (r.rev !== syncedRev()) {
            // 上次傳上去了，只是沒收到回覆就被關掉（手機鎖起來常這樣），之後別台又改過：這台沒有新的修改，直接換成雲端最新的
            var sentAlready = L.pending && cfg.sentHash === L.hash && (r.past || []).indexOf(L.hash.slice(0, 16)) >= 0;
            if (!L.pending || sentAlready || blankLocal(L.json)) {
              return adopt(r, false, blankLocal(L.json) && !syncedRev()).then(function () {
                return localState().then(function (l2) { L = l2; });
              });
            }
            return conflict(r, L, 'changed').then(function () { return 'done'; });
          }
        }).then(function (x) {
          if (x === 'done') return;
          // 沒在用、編輯權也沒人拿：照樣可以改（一改就會拿編輯權），不算「只能看」
          var idleFree = sentLock === 'none' && lockFree(r);
          if (!r.mine && !idleFree) {
            set({ pending: L.pending });
            if (L.pending && r.rev > 0) return conflict(r, L, 'locked');
            if (prevMode === 'editing') notice('「' + ((r.lock && r.lock.devName) || '另一台電腦') + '」接手編輯了，這台現在只能看');
            set({ mode: 'readonly', error: '', errorCode: '', pushing: false });
            schedule(T.poll);
            return;
          }
          if (prevMode === 'readonly' && !sentForce) notice('另一台電腦已經放掉編輯權，這台現在可以編輯了');
          if (sentLock === 'none' && r.mine && !L.pending) {
            // 這台閒置：放掉編輯權，正在用的那台就可以直接改
            return call({ op: 'release' }).then(function () { set({ mine: false, lock: null }); }, function () {}).then(function () { return afterState(L); });
          }
          return afterState(L);
        });
      });

      function afterState(L2) {
        var go = L2 ? Promise.resolve(L2) : localState();
        return go.then(function (cur) {
          set({ pending: cur.pending });
          if (cur.pending) return push(cur);
          set({ mode: 'editing', error: '', errorCode: '', pushing: false });
          schedule(nextDelay());
        });
      }
    }

    /* 送出去之前先記下送的是哪一份（不等它存好）：沒收到回覆就被關掉時，下次才認得出來 */
    function markSent(hash) {
      if (cfg.sentHash === hash) return;
      cfg.sentHash = hash;
      Promise.resolve(o.saveCfg(cfg)).catch(function () {});
    }
    function push(L) {
      set({ mode: 'editing', pushing: true });
      markSent(L.hash);
      return call({ op: 'put', baseRev: syncedRev(), data: L.json, hash: L.hash, force: false }).then(function (r) {
        if (!r.ok) {
          // 雲端被改過或編輯權被拿走：重新問雲端，交給 step 處理（會問使用者）
          set({ pushing: false, lock: r.lock || st.lock });
          needState = true;
          schedule(0);
          return;
        }
        lastBeatAt = now();
        firstPendingAt = 0;
        set({ lock: r.lock, mine: true, cloud: cloudInfo(r) });
        return setSynced(r.rev, L.hash).then(localState).then(function (l2) {
          set({ mode: 'editing', pushing: false, pending: l2 ? l2.pending : false, error: '', errorCode: '' });
          schedule(st.pending ? T.pushDelay : nextDelay());
        });
      }, function (e) { set({ pushing: false }); throw e; });
    }

    function conflict(r, L, kind) {
      var first = !syncedRev() && !cfg.syncedHash;
      set({ mode: 'conflict', pushing: false });
      var getCloud = r.data != null || r.rev === 0 ? Promise.resolve(r.data)
        : call({ op: 'state', haveRev: -1, lock: 'none', wantData: true }).then(function (x) { return x.data; });
      var cloudJSON;
      return getCloud.then(function (cj) {
        cloudJSON = cj;
        return o.resolve({ kind: kind, first: first, cloud: assign(cloudInfo(r), { json: cloudJSON }), lock: r.lock, mine: !!r.mine, localJSON: L.json });
      }).then(function (choice) {
        if (stopped) return;
        if (choice === 'cloud') {
          return Promise.resolve(o.backupLocal('這台沒選的')).then(function () {
            return adopt(assign({}, r, { data: cloudJSON }), true);
          }).then(function () {
            notice('已改用雲端的資料，這台原本的資料已經備份');
            if (r.mine) { set({ mode: 'editing', pending: false }); schedule(nextDelay()); } else { set({ mode: 'readonly', pending: false }); schedule(T.poll); }
          });
        }
        var backup = cloudJSON && r.rev !== syncedRev() ? Promise.resolve(o.backupData(cloudJSON, '雲端沒選的')) : Promise.resolve();
        return backup.then(localState).then(function (L2) {
          return call({ op: 'put', baseRev: r.rev, data: L2.json, hash: L2.hash, force: true }).then(function (p) {
            if (!p.ok) throw cfgError(p.error || '上傳失敗');
            lastBeatAt = now();
            firstPendingAt = 0;
            set({ lock: p.lock, mine: true, cloud: cloudInfo(p) });
            return setSynced(p.rev, L2.hash);
          });
        }).then(function () {
          notice('已用這台的資料蓋掉雲端' + (cloudJSON ? '（雲端原本的資料已經備份在這台）' : ''));
          set({ mode: 'editing', pending: false, error: '', errorCode: '' });
          schedule(nextDelay());
        });
      }).then(function () { needState = false; }, function (e) {
        needState = true;
        throw e;
      });
    }

    function shortTime(iso) {
      if (!iso) return '';
      var d = new Date(iso);
      if (isNaN(d)) return '';
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    var api = {
      start: function () {
        gen++;
        stopped = false;
        if (!enabled()) { set({ mode: 'off' }); return; }
        needState = true;
        retryIdx = 0;
        set({ mode: 'connecting', error: '', errorCode: '' });
        clearTimeout(connectTimer);
        connectTimer = setTimeout(function () {
          if (st.mode === 'connecting') set({ mode: 'offline', error: '雲端一直沒有回應，先用這台的資料，連上後會自動同步' });
        }, T.connectTimeout);
        kick();
      },
      stop: function () {
        gen++;
        stopped = true;
        clearTimeout(timer);
        clearTimeout(connectTimer);
        set({ mode: 'off', pushing: false });
      },
      /* 這台存檔後呼叫：等一下（或最多 pushMax）就上傳 */
      changed: function () {
        if (!enabled()) return;
        if (st.mode === 'readonly' || st.mode === 'connecting' || st.mode === 'conflict') return;
        var t = now();
        if (!firstPendingAt) firstPendingAt = t;
        set({ pending: true });
        if (st.mode === 'offline' || st.mode === 'error') return; // 等重試
        schedule(Math.min(T.pushDelay, Math.max(0, firstPendingAt + T.pushMax - t)));
      },
      takeover: function () { wantForce = true; needState = true; retryIdx = 0; kick(); },
      syncNow: function () { needState = true; retryIdx = 0; kick(); },
      /* 視窗回到前景：太久沒問雲端就問一下 */
      wake: function () {
        if (!enabled() || st.mode === 'conflict') return;
        if (now() - lastBeatAt > 5000) { needState = true; kick(); }
      },
      /* 使用者又開始用這台（閒置後第一次動滑鼠、打字）：手上沒有編輯權就馬上問雲端、能拿就拿 */
      poke: function () {
        if (!enabled() || st.mode === 'conflict') return;
        if (st.mine && st.mode === 'editing') return;
        needState = true;
        retryIdx = 0;
        kick();
      },
      /* 手機切回來（beforeClose 之後）：不顯示「同步中」，直接問雲端、重新拿編輯權 */
      resume: function () {
        gen++;
        stopped = false;
        if (!enabled()) { set({ mode: 'off' }); return; }
        if (st.mode === 'off') { api.start(); return; }
        needState = true;
        retryIdx = 0;
        kick();
      },
      /* 關程式前（手機：切到別的 App 時）：把還沒上傳的傳上去、放掉編輯權（最多等 ms）
       * xo.keepalive：放掉編輯權的要求用 keepalive 送（頁面被暫停也會送到） */
      beforeClose: function (ms, xo) {
        if (!enabled()) return Promise.resolve();
        clearTimeout(timer);
        clearTimeout(connectTimer);
        var my = ++gen;
        var t0 = now();
        var work = (function waitIdle() {
          if (my !== gen) return Promise.resolve(); // 已經切回來了
          if (running && now() - t0 < ms) return sleep(50).then(waitIdle);
          if (my !== gen) return Promise.resolve();
          stopped = true;
          clearTimeout(timer);
          if (running || st.mode === 'readonly' || st.mode === 'conflict' || st.mode === 'connecting') return Promise.resolve();
          return localState().then(function (L) {
            if (!L || !L.pending || my !== gen) return;
            markSent(L.hash);
            // 存檔跟放掉編輯權同一次送出去：手機切走後很快就會被暫停，分兩次送第二次常常送不到
            return call({ op: 'put', baseRev: syncedRev(), data: L.json, hash: L.hash, force: false, release: true }, xo).then(function (r) {
              if (!r.ok) return;
              st.mine = !r.released; // 舊的雲端程式不認得 release，下面會再送一次
              if (my !== gen && r.released && !stopped) { needState = true; schedule(0); } // 存到一半就切回來了：編輯權剛被放掉，馬上再拿
              return setSynced(r.rev, L.hash);
            });
          }).catch(function () {}).then(function () {
            if (st.mine && my === gen) {
              return call({ op: 'release' }, xo).then(function () { if (my === gen) st.mine = false; }).catch(function () {});
            }
          });
        })();
        return Promise.race([work, sleep(ms)]);
      },
      /* 還沒跟雲端對好：這時候「記一筆」先放一邊，對好了再加進去，才不會跟雲端的新資料打架 */
      unsure: function () { return enabled() && st.mode === 'editing' && (asking || (needState && !st.mine)); },
      state: function () { return assign({}, st); },
      shortTime: shortTime
    };
    return api;
  }

  root.KafeiSync = {
    PROTO: PROTO, create: create, makeTransport: makeTransport, parseReply: parseReply,
    validUrl: validUrl, urlProblem: urlProblem, makeSetupCode: makeSetupCode, parseSetupCode: parseSetupCode,
    buildCloudCode: buildCloudCode, sha256Hex: sha256Hex, randomId: randomId, describeDiff: describeDiff
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.KafeiSync;
})(typeof window !== 'undefined' ? window : globalThis);
