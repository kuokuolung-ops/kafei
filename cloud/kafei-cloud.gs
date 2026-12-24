/**
 * 卡費管家・雲端程式（Google Apps Script）
 * 版本 __KAFEI_VERSION__　產生日期 __KAFEI_STAMP__
 *
 * 這份程式是「卡費管家」幫你產生的，用法：
 *   1. 到 script.google.com 按「新專案」，把「程式碼.gs」裡原本的內容全部刪掉，整份貼上這份，按存檔
 *   2. 右上角「部署 → 新增部署作業」（New deployment），類型（齒輪）選「網頁應用程式」
 *      執行身分：我　／　誰可以存取：所有人（Anyone）
 *   3. 把「網頁應用程式網址」（…/exec 結尾）貼回卡費管家
 *
 * 這份程式只用到 Apps Script 內建的「指令碼屬性」存資料（壓縮後存在這個專案裡），
 * 不會讀寫你的 Google 雲端硬碟、Gmail 或其他資料，所以部署時不需要額外授權。
 * 下面的金鑰跟你的電腦是一對的，請不要修改。
 */
var KAFEI_SYNC_KEY = '__KAFEI_SYNC_KEY__';
var KAFEI_CLOUD = { proto: 1, ver: '__KAFEI_VERSION__' };

var LOCK_TTL_MS = 150 * 1000;          // 編輯權：超過 2.5 分鐘沒消息就算放掉
var SNAP_EVERY_MS = 20 * 60 * 1000;    // 歷史版本：同一台電腦最多 20 分鐘留一份
var HISTORY_MAX = 30;                  // 歷史版本最多幾份（空間不夠時先刪最舊的）
var PAST_MAX = 60;                       // 記得最近幾版的指紋（每個 16 個字）
var STORE_LIMIT = 500 * 1024;          // Google 給每個專案的指令碼屬性總容量（一般帳號 500 KB）
var STORE_RESERVE = 16 * 1024;         // 留給編輯權、手機連結等小設定
var CHUNK = 8000;                      // 每個屬性最多 9 KB：壓縮後切成 8000 字一段
var MAX_DATA_CHARS = 3000000;
var MONTHS_ON_PHONE = 13;
var TZ = 'Asia/Taipei';

/* ====================== 電腦呼叫（同步） ====================== */

function doPost(e) {
  var req = null;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || ''); } catch (err) { req = null; }
  if (!req || typeof req !== 'object') return json_({ ok: false, code: 'bad', error: '要求格式不對' });
  if (!safeEq_(String(req.key || ''), KAFEI_SYNC_KEY)) {
    return json_({ ok: false, code: 'auth', error: '金鑰對不上：雲端程式跟這台電腦的設定不是同一組' });
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return json_({ ok: false, code: 'busy', error: '雲端忙碌中，等一下會自動再試' });
  try {
    return json_(handle_(req));
  } catch (err) {
    return json_({ ok: false, code: 'error', error: '雲端程式出錯：' + (err && err.message ? err.message : String(err)) });
  } finally {
    lock.releaseLock();
  }
}

function handle_(req) {
  var dev = String(req.dev || '').slice(0, 64);
  var devName = String(req.devName || '').slice(0, 40) || '電腦';
  if (!dev) return { ok: false, code: 'bad', error: '缺少裝置代號' };
  var now = Date.now();
  switch (req.op) {
    case 'hello': return hello_(now);
    case 'state': return state_(req, dev, devName, now);
    case 'put': return put_(req, dev, devName, now);
    case 'release': return release_(dev, now);
    case 'views': return views_(req);
    case 'history': return history_(now);
    case 'getrev': return getRev_(req, now);
    default: return { ok: false, code: 'bad', error: '不認得的指令：' + req.op };
  }
}

function hello_(now) {
  var meta = checkedMeta_();
  var res = baseRes_(meta, lockInfo_(now), now);
  res.app = 'kafei-cloud';
  res.where = '這個 Apps Script 專案裡（在你的 Google 帳號，壓縮後存放）';
  var p = props_();
  res.views = !!(p.getProperty('VIEW_WIFE') || p.getProperty('VIEW_ME'));
  return res;
}

/* 開程式、定時確認、接手編輯都用這個。lock：keep＝沒人用就拿、force＝搶過來、none＝不動 */
function state_(req, dev, devName, now) {
  var meta = checkedMeta_();
  var l = lockInfo_(now);
  var mine = !!(l && l.dev === dev && !l.expired);
  var mode = req.lock;
  if (mode === 'force' || (mode === 'keep' && (!l || l.expired || l.dev === dev))) {
    l = setLock_(dev, devName, now, l && l.dev === dev && !l.expired ? l.at : null);
    mine = true;
  }
  var res = baseRes_(meta, l, now);
  res.mine = mine;
  if (req.wantData && meta.rev > 0 && meta.rev !== (req.haveRev | 0)) {
    res.past = meta.past;
    var raw = readRev_(meta.rev, meta.n);
    if (raw == null) {
      meta = resetMeta_(meta.top);
      meta.lost = true;
      res = baseRes_(meta, l, now);
      res.mine = mine;
    } else {
      res.data = raw;
    }
  }
  return res;
}

function put_(req, dev, devName, now) {
  var data = req.data;
  if (typeof data !== 'string' || !data) return { ok: false, code: 'bad', error: '沒有收到資料' };
  if (data.length > MAX_DATA_CHARS) return { ok: false, code: 'toolarge', error: '資料太大，雲端存不下' };
  var parsed = null;
  try { parsed = JSON.parse(data); } catch (err) { parsed = null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.months || typeof parsed.months !== 'object') {
    return { ok: false, code: 'bad', error: '這不是卡費管家的資料' };
  }
  var meta = checkedMeta_();
  var l = lockInfo_(now);
  var force = !!req.force;
  if (!force && l && !l.expired && l.dev !== dev) {
    var r1 = baseRes_(meta, l, now);
    r1.ok = false; r1.code = 'locked'; r1.mine = false;
    r1.error = (l.devName || '另一台電腦') + ' 正在編輯';
    return r1;
  }
  if (!force && (req.baseRev | 0) !== meta.rev) {
    var r2 = baseRes_(meta, l, now);
    r2.ok = false; r2.code = 'conflict';
    r2.error = '雲端的資料已經被「' + (meta.updatedBy || '另一台電腦') + '」改過了';
    return r2;
  }
  var hash = sha256Hex_(data);
  var keepAt = l && l.dev === dev && !l.expired ? l.at : null;
  if (meta.rev > 0 && hash === meta.hash) {
    var same = afterPut_(meta, req, l, dev, devName, now, keepAt);
    same.same = true;
    return same;
  }

  var parts = pack_(data);
  var bytes = sumLen_(parts);
  var hist = hist_();
  // 換電腦、隔 20 分鐘、或強制蓋掉時，把寫入前的版本留下來當歷史
  var keepPrev = meta.rev > 0 && (force || meta.updatedDev !== dev || now - (meta.snapAt || 0) > SNAP_EVERY_MS);
  if (keepPrev) {
    hist.unshift({ rev: meta.rev, at: meta.updatedAt, by: meta.updatedBy, n: meta.n, bytes: meta.bytes, size: meta.size });
  }
  // 空間：新資料＋歷史＋（寫完才刪的舊版本）不能超過容量；不夠就從最舊的歷史開始刪
  var limit = STORE_LIMIT - STORE_RESERVE;
  var peak = function () {
    return bytes + sumBytes_(hist) + (meta.rev > 0 && !keepPrev ? meta.bytes : 0);
  };
  var drop = [];
  while (hist.length && (hist.length > HISTORY_MAX || peak() > limit)) drop.push(hist.pop());
  if (peak() > limit) {
    return { ok: false, code: 'toolarge', error: '資料太大，雲端存不下（壓縮後 ' + Math.round(bytes / 1024) + ' KB）' };
  }
  drop.forEach(function (h) { deleteRev_(h.rev, h.n); });

  var newRev = meta.top + 1; // 版本號只會往上加，不會倒退、也不會重複
  var oldRev = meta.rev, oldN = meta.n;
  var newMeta = {
    rev: newRev, top: newRev, hash: hash, updatedAt: new Date(now).toISOString(), updatedBy: devName, updatedDev: dev,
    size: data.length, n: parts.length, bytes: bytes, snapAt: keepPrev ? now : (meta.snapAt || 0),
    // 最近幾版的指紋：手機剛傳完、還沒收到回覆就被關掉時，下次靠這個知道「這份早就傳過了」，不用再問要用哪一份
    past: (meta.rev > 0 && meta.hash ? [meta.hash.slice(0, 16)] : []).concat(meta.past).slice(0, PAST_MAX)
  };
  var set = { META: JSON.stringify(newMeta), HIST: JSON.stringify(hist) };
  parts.forEach(function (c, i) { set[chunkKey_(newRev, i)] = c; });
  props_().setProperties(set);
  if (oldRev > 0 && !keepPrev) deleteRev_(oldRev, oldN);

  return afterPut_(newMeta, req, l, dev, devName, now, keepAt);
}
/* 存好之後：平常把編輯權留在這台；要關掉、切到別的 App 時（release）在同一次就放掉，
 * 不用再多送一次——手機切走後，第二次常常送不出去，別台就要多等 2.5 分鐘 */
function afterPut_(meta, req, l, dev, devName, now, keepAt) {
  var res;
  if (req.release) {
    if (l && l.dev === dev) props_().deleteProperty('LOCK');
    res = baseRes_(meta, l && l.dev !== dev ? l : null, now);
    res.mine = false; res.released = true;
    return res;
  }
  res = baseRes_(meta, setLock_(dev, devName, now, keepAt), now);
  res.mine = true;
  return res;
}

function release_(dev, now) {
  var l = lockInfo_(now);
  if (l && l.dev === dev) props_().deleteProperty('LOCK');
  return { ok: true, proto: KAFEI_CLOUD.proto, ver: KAFEI_CLOUD.ver };
}

/* 手機連結：action get＝沒有就建立、rotate＝換新（舊連結失效） */
function views_(req) {
  var p = props_();
  var which = req.which;
  ['wife', 'me'].forEach(function (k) {
    var name = k === 'wife' ? 'VIEW_WIFE' : 'VIEW_ME';
    if (!p.getProperty(name) || (req.action === 'rotate' && (which === k || which === 'both'))) {
      p.setProperty(name, newKey_());
    }
  });
  return { ok: true, proto: KAFEI_CLOUD.proto, wife: p.getProperty('VIEW_WIFE'), me: p.getProperty('VIEW_ME') };
}

/* 雲端的歷史版本（新的在前） */
function history_(now) {
  var meta = checkedMeta_();
  var res = baseRes_(meta, lockInfo_(now), now);
  var hist = hist_();
  res.list = hist.map(function (h) { return { rev: h.rev, at: h.at, by: h.by, size: h.size }; });
  res.usage = { bytes: meta.bytes + sumBytes_(hist), limit: STORE_LIMIT };
  return res;
}
function getRev_(req, now) {
  var rev = req.rev | 0;
  var meta = checkedMeta_();
  var h = rev === meta.rev ? { rev: meta.rev, n: meta.n, at: meta.updatedAt, by: meta.updatedBy } :
    hist_().filter(function (x) { return x.rev === rev; })[0];
  var raw = h && h.rev > 0 ? readRev_(h.rev, h.n) : null;
  if (raw == null) return { ok: false, code: 'notfound', error: '雲端找不到這個版本' };
  var res = baseRes_(meta, lockInfo_(now), now);
  res.version = { rev: h.rev, at: h.at, by: h.by };
  res.data = raw;
  return res;
}

/* ---------- 狀態、鎖 ---------- */
function props_() { return PropertiesService.getScriptProperties(); }
function readJSONProp_(name) {
  var s = props_().getProperty(name);
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}
function writeJSONProp_(name, v) { props_().setProperty(name, JSON.stringify(v)); }

function meta_() {
  var m = readJSONProp_('META') || {};
  return {
    rev: m.rev | 0, top: Math.max(m.top | 0, m.rev | 0), hash: m.hash || '', updatedAt: m.updatedAt || null, updatedBy: m.updatedBy || '',
    updatedDev: m.updatedDev || '', size: m.size | 0, n: m.n | 0, bytes: m.bytes | 0, snapAt: m.snapAt || 0,
    past: Array.isArray(m.past) ? m.past : []
  };
}
function hist_() {
  var h = readJSONProp_('HIST');
  return Array.isArray(h) ? h.filter(function (x) { return x && x.rev > 0 && x.n > 0; }) : [];
}
/* 資料不見了（例如在專案設定裡被刪掉）→ 當作雲端是空的，讓正在編輯的電腦重新上傳。
 * 會寫入，只能在 doPost 裡（有上鎖）呼叫；手機查看（doGet）沒有上鎖，只能讀 */
function checkedMeta_() {
  var meta = meta_();
  if (meta.rev > 0 && (meta.n < 1 || props_().getProperty(chunkKey_(meta.rev, 0)) == null)) {
    meta = resetMeta_(meta.top);
    meta.lost = true;
  }
  return meta;
}
function resetMeta_(top) {
  var m = { rev: 0, top: top | 0, hash: '', updatedAt: null, updatedBy: '', updatedDev: '', size: 0, n: 0, bytes: 0, snapAt: 0, past: [] };
  writeJSONProp_('META', m);
  return m;
}
function lockInfo_(now) {
  var l = readJSONProp_('LOCK');
  if (!l || !l.dev) return null;
  l.expired = now > (l.exp || 0);
  return l;
}
function setLock_(dev, devName, now, at) {
  var l = { dev: dev, devName: devName, at: at || new Date(now).toISOString(), beat: new Date(now).toISOString(), exp: now + LOCK_TTL_MS };
  writeJSONProp_('LOCK', l);
  l.expired = false;
  return l;
}
function baseRes_(meta, l, now) {
  var res = {
    ok: true, proto: KAFEI_CLOUD.proto, ver: KAFEI_CLOUD.ver,
    rev: meta.rev, hash: meta.hash, updatedAt: meta.updatedAt, updatedBy: meta.updatedBy, updatedDev: meta.updatedDev,
    lock: l ? { dev: l.dev, devName: l.devName, at: l.at, beat: l.beat, expired: now > l.exp } : null,
    serverTime: new Date(now).toISOString()
  };
  if (meta.lost) res.lost = true;
  return res;
}

/* ---------- 資料存放：JSON → gzip → base64 → 每 8000 字一段，存成 D<版本>_<段> ---------- */
function chunkKey_(rev, i) { return 'D' + rev + '_' + i; }
function pack_(json) {
  var gz = Utilities.gzip(Utilities.newBlob(json, 'application/json', 'data.json'));
  var b64 = Utilities.base64Encode(gz.getBytes());
  var parts = [];
  for (var i = 0; i < b64.length; i += CHUNK) parts.push(b64.slice(i, i + CHUNK));
  return parts;
}
function readRev_(rev, n) {
  if (!(rev > 0) || !(n > 0)) return null;
  var p = props_(), parts = [];
  for (var i = 0; i < n; i++) {
    var c = p.getProperty(chunkKey_(rev, i));
    if (c == null) return null;
    parts.push(c);
  }
  try {
    var blob = Utilities.newBlob(Utilities.base64Decode(parts.join('')), 'application/x-gzip', 'data.json.gz');
    return Utilities.ungzip(blob).getDataAsString('UTF-8');
  } catch (e) {
    return null;
  }
}
function deleteRev_(rev, n) {
  var p = props_();
  for (var i = 0; i < n; i++) p.deleteProperty(chunkKey_(rev, i));
}
function sumLen_(parts) { var s = 0; for (var i = 0; i < parts.length; i++) s += parts[i].length; return s; }
function sumBytes_(hist) { var s = 0; for (var i = 0; i < hist.length; i++) s += hist[i].bytes | 0; return s; }

/* ---------- 小工具 ---------- */
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function safeEq_(a, b) {
  a = String(a); b = String(b);
  if (!a || !b || a.length !== b.length) return false;
  var x = 0;
  for (var i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
function sha256Hex_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}
function newKey_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40); }

/* ====================== 手機查看（只能看） ====================== */

function doGet(e) {
  var p = (e && e.parameter) || {};
  var v = String(p.v || '');
  var props = props_();
  var wifeKey = props.getProperty('VIEW_WIFE'), meKey = props.getProperty('VIEW_ME');
  var kind = v && wifeKey && safeEq_(v, wifeKey) ? 'wife' : v && meKey && safeEq_(v, meKey) ? 'me' : '';
  if (!kind) {
    return page_('卡費管家', '<div class="msg"><b>這個連結不能用</b><p>連結不完整，或已經換新了。<br>請跟家人要新的連結。</p></div>');
  }
  // 只讀、不寫。剛好碰到電腦正在存新版本時，舊的那份可能已經換掉，等一下再讀就有
  var meta = meta_(), raw = null;
  for (var i = 0; i < 4 && meta.rev > 0 && raw == null; i++) {
    if (i) { Utilities.sleep(400); meta = meta_(); }
    raw = readRev_(meta.rev, meta.n);
  }
  if (!raw) {
    return page_('卡費管家', '<div class="msg"><b>雲端還沒有資料</b><p>請在電腦上打開卡費管家，資料會自動上傳。</p></div>');
  }
  var data;
  try { data = KafeiModel.normalize(JSON.parse(raw)); } catch (err) {
    return page_('卡費管家', '<div class="msg"><b>雲端資料讀不出來</b><p>請在電腦上打開卡費管家，資料會自動重新上傳。</p></div>');
  }
  var today = todayTaipei_();
  var stamp = meta.updatedAt ? Utilities.formatDate(new Date(meta.updatedAt), TZ, 'M/d HH:mm') + (meta.updatedBy ? '（' + meta.updatedBy + '）' : '') : '';
  return kind === 'wife' ? wifePage_(data, today, stamp) : mePage_(data, today, stamp);
}

function todayTaipei_() {
  var s = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd').split('-');
  return new Date(+s[0], +s[1] - 1, +s[2]);
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function phoneMonths_(data) {
  return Object.keys(data.months).sort().reverse().slice(0, MONTHS_ON_PHONE);
}

var PHONE_CSS = [
  '*{box-sizing:border-box}',
  'html,body{margin:0;background:#fff}',
  'body{color:#14201B;font-family:"Microsoft JhengHei UI","Microsoft JhengHei","Noto Sans CJK TC","Noto Sans TC","PingFang TC","Heiti TC",sans-serif;font-size:18px;line-height:1.45;-webkit-text-size-adjust:100%;font-variant-numeric:tabular-nums}',
  '.wrap{max-width:560px;margin:0 auto;padding:0 14px 28px}',
  '.bar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;background:#fff;padding:8px 0;border-bottom:2px solid #1F5E4C}',
  '.bar button{flex:none;width:46px;height:46px;border-radius:4px;border:1px solid #8FA59A;background:#fff;font-size:24px;font-weight:700;color:#1F5E4C}',
  '.bar button:disabled{opacity:.35}',
  '.bar select{flex:1;min-width:0;height:46px;border-radius:4px;border:1px solid #8FA59A;background:#fff;font-size:20px;font-weight:700;padding:0 10px;color:#14201B}',
  '.who{margin:10px 0 0;color:#52615A;font-size:16px}',
  '.upd{font-size:16px;color:#52615A;margin-top:22px}',
  '.msg{max-width:30em;margin:15vh auto;padding:22px 20px;border-top:2px solid #1F5E4C;border-bottom:4px double #14201B}',
  '.msg b{font-size:21px}.msg p{color:#33413A}',
  /* 老婆版：沿用報告版面，手機上改成流動寬度 */
  '.wrap .rp{padding:14px 0 6px!important}',
  /* 我的全部版 */
  '.sum{padding:12px 0 0}',
  '.sum .l{font-weight:700;color:#33413A}',
  '.sum .v{font-size:46px;font-weight:800;line-height:1.12}.sum .v small{font-size:18px;margin-left:5px}',
  '.sum .s{font-size:16px;color:#52615A}',
  '.two{display:grid;grid-template-columns:1fr 1fr;margin-top:10px;border-top:1px solid #C6D6CD;border-bottom:1px solid #C6D6CD}',
  '.two>div{padding:4px 0 6px}.two>div+div{border-left:1px solid #C6D6CD;padding-left:14px}',
  '.two b{display:block;font-size:25px;line-height:1.2}.two .w b{color:#9B2A60}',
  '.next{margin:10px 0 0;padding:6px 10px;background:#F1F6F3}.next.soon{background:#FFF0D3;color:#8A4B00}.next.late{background:#FDE8E5;color:#B0241A}',
  '.est{display:inline-block;margin-left:7px;padding:0 6px;font-size:16px;font-weight:700;line-height:1.45;color:#33413A;border:1px dashed #8FA59A;border-radius:3px}',
  'h3{font-size:19px;margin:24px 0 4px}',
  '.list{border-top:2px solid #1F5E4C}',
  'details.card{border-bottom:1px solid #C6D6CD}',
  'details.card summary{list-style:none;display:grid;grid-template-columns:54px minmax(0,1fr) auto;column-gap:8px;align-items:baseline;padding:7px 0 8px;cursor:pointer}',
  'details.card summary::-webkit-details-marker{display:none}',
  '.dt b{display:block;font-size:19px}.dt small{font-size:16px;color:#52615A}',
  '.nm{font-size:20px;font-weight:700;margin-right:7px}',
  '.st{font-size:16px;color:#52615A;white-space:nowrap}',
  '.st-paid .st{color:#1F5E4C;font-weight:700}.st-soon .st,.st-today .st{color:#8A4B00;font-weight:700}.st-overdue .st{color:#B0241A;font-weight:700}',
  '.split{display:block}.split b{font-weight:600;margin-right:10px}.split b.w,.x.w{color:#9B2A60}.split b.m{color:#1D518C}',
  '.amt{text-align:right;font-size:22px;font-weight:800;white-space:nowrap}',
  '.amt .est{display:block;margin:0 0 0 auto;width:max-content}',
  '.body{padding:2px 0 12px 62px}',
  '.ln{display:flex;justify-content:space-between;gap:10px;padding:4px 0}',
  '.ln .n{min-width:0;word-break:break-all}.ln .x{white-space:nowrap}',
  '.tag{font-weight:700;margin-right:8px;color:#33413A}',
  '.tag.wife{color:#9B2A60}.tag.me{color:#1D518C}',
  '.note{font-size:16px;color:#52615A}',
  '.hl{font-weight:800}',
  '.tot{display:flex;justify-content:space-between;gap:10px;align-items:baseline;font-weight:700;border-top:1px solid #14201B;border-bottom:4px double #14201B;padding:5px 0}.tot b{font-size:22px}',
  '.fx .ln{border-bottom:1px solid #C6D6CD}',
  '.off{color:#6F7D76}',
  '.memo{white-space:pre-wrap}',
  '.nob{font-size:16px;color:#52615A;margin:8px 0}'
].join('\n');

function page_(title, body, extraCss) {
  var html = '<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><base target="_top">' +
    '<style>' + (extraCss || '') + '\n' + PHONE_CSS + '</style></head><body>' + body + '</body></html>';
  return HtmlService.createHtmlOutput(html).setTitle(title).addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* 月份切換列＋每個月一段（只在手機上用 JS 切換顯示，不用重新開連結） */
function monthsPage_(title, badge, keys, def, renderMonth, stamp, extraCss) {
  var M = KafeiModel;
  var opts = keys.map(function (k) { return '<option value="' + k + '">' + esc_(M.monthLabel(k)) + '</option>'; }).join('');
  var secs = keys.map(function (k) { return '<section data-k="' + k + '" hidden>' + renderMonth(k) + '</section>'; }).join('');
  var body = '<div class="wrap"><div class="bar"><button id="prev" aria-label="上個月">‹</button>' +
    '<select id="sel" data-default="' + def + '" aria-label="月份">' + opts + '</select>' +
    '<button id="next" aria-label="下個月">›</button></div>' +
    (badge ? '<div class="who">' + esc_(badge) + '</div>' : '') + secs +
    '<div class="upd">' + (stamp ? '資料更新：' + esc_(stamp) + '<br>' : '') + '要看最新的，重新打開連結就好</div></div>' +
    '<script>(function(){var secs=[].slice.call(document.querySelectorAll("section[data-k]"));var sel=document.getElementById("sel");' +
    'var prev=document.getElementById("prev"),next=document.getElementById("next");' +
    'function show(k){secs.forEach(function(s){s.hidden=s.getAttribute("data-k")!==k});sel.value=k;' +
    'prev.disabled=sel.selectedIndex>=sel.options.length-1;next.disabled=sel.selectedIndex<=0;window.scrollTo(0,0)}' +
    'sel.onchange=function(){show(sel.value)};' +
    'prev.onclick=function(){var i=sel.selectedIndex;if(i<sel.options.length-1)show(sel.options[i+1].value)};' +
    'next.onclick=function(){var i=sel.selectedIndex;if(i>0)show(sel.options[i-1].value)};' +
    'show(sel.getAttribute("data-default"))})();</script>';
  return page_(title, body, extraCss);
}

function defaultKey_(data, keys, today, mine) {
  var k = mine ? KafeiModel.openKey(data, today) : KafeiModel.initialKey(data, today);
  return keys.indexOf(k) >= 0 ? k : keys[0];
}

/* 老婆版：跟「老婆的報告」一樣，只有她要出的部分 */
function wifePage_(data, today, stamp) {
  var M = KafeiModel, R = KafeiReport;
  var keys = phoneMonths_(data);
  if (!keys.length) return page_('卡費管家', '<div class="msg"><b>還沒有任何月份的資料</b></div>');
  var sp = data.settings.spouseName || '老婆';
  var opts = { showCalc: data.settings.report.showCalc, showTotal: data.settings.report.showTotal };
  return monthsPage_(sp + '的卡費分攤', '', keys, defaultKey_(data, keys, today), function (k) {
    var rm = M.reportModel(data, k, opts, today);
    return R.fullHTML(rm, R.PNG_WIDTH, today).replace(/^<div class="rp" style="width:\d+px">/, '<div class="rp">');
  }, stamp, R.CSS);
}

/* 我的全部版：整個月份畫面，只能看 */
function mePage_(data, today, stamp) {
  var keys = phoneMonths_(data);
  if (!keys.length) return page_('卡費管家', '<div class="msg"><b>還沒有任何月份的資料</b></div>');
  return monthsPage_('卡費管家（只能看）', '這裡只能看，要改請到電腦或手機的卡費管家', keys, defaultKey_(data, keys, today, true), function (k) {
    return meMonth_(data, k, today);
  }, stamp);
}

function meMonth_(data, k, today) {
  var M = KafeiModel, f = M.fmt;
  var mc = M.monthCalc(data, k, today);
  var month = data.months[k];
  var sp = esc_(data.settings.spouseName), me = esc_(data.settings.meName);
  var n = mc.next, nd = n ? M.daysFrom(today, n.due) : 0, left = mc.billCount - mc.paidCount;
  var h = '<div class="sum"><div class="l">' + me + '要準備' + (mc.est ? '<span class="est">暫估</span>' : '') + '</div>' +
    '<div class="v">' + f(mc.me + mc.fixedMe) + '<small>元</small></div>' +
    '<div class="s">' + (mc.fixedMe ? '卡費 ' + f(mc.me) + ' ＋ 固定支出 ' + f(mc.fixedMe) : '都是卡費') + '</div>' +
    '<div class="two"><div class="w">' + sp + '出<b>' + f(mc.wife + mc.fixedWife) + '</b>' + (mc.fixedWife ? '<span class="s">含固定支出 ' + f(mc.fixedWife) + '</span>' : '') + '</div>' +
    '<div>全部卡費<b>' + f(mc.need) + '</b></div></div>' +
    '<div class="next' + (!n ? '' : nd < 0 ? ' late' : nd <= 3 ? ' soon' : '') + '">' +
    (n ? '下一筆 <b>' + M.fmtMD(n.due) + ' ' + esc_(n.card.name) + ' ' + f(n.need) + '</b>' + (left > 1 ? '，剩 ' + left + ' 張沒繳' : '')
      : mc.billCount ? '這個月的卡費都繳完了' : '這個月還沒有帳單') + '</div>' +
    (mc.waiting.length ? '<div class="nob">' + esc_(mc.waiting.join('、')) + '的帳單還沒填' + (mc.est ? '，先用記下來的明細估' : '') + '</div>' : '') + '</div>';

  var withBill = mc.cards.filter(function (r) { return r.calc.hasBill; });
  var noBill = mc.cards.filter(function (r) { return !r.calc.hasBill; });
  if (withBill.length) {
    h += '<h3>卡費</h3><div class="list">';
    withBill.forEach(function (r) { h += meCard_(r, data, today, sp, me); });
    h += '</div><div class="tot"><span>卡費合計</span><b>' + f(mc.need) + '</b></div>';
  }
  if (noBill.length) {
    h += '<div class="nob">還沒有帳單：' + noBill.map(function (r) { return esc_(r.card.name); }).join('、') + '</div>';
  }
  var fx = mc.fixed.filter(function (x) { return x.entry.include || x.item.active; });
  if (fx.length) {
    h += '<h3>固定支出</h3><div class="list fx">';
    fx.forEach(function (x) {
      var who = x.item.payer === 'wife' ? sp + '付' : x.item.payer === 'half' ? '各付一半' : me + '付';
      var right = !x.entry.include ? '這個月不用繳' : f(x.entry.amount) + (x.entry.paid ? '　已繳' : '');
      h += '<div class="ln' + (x.entry.include ? '' : ' off') + '"><span class="n">' + esc_(x.item.name) + '<br><span class="note">' + who + '</span></span><span class="x">' + right + '</span></div>';
    });
    h += '</div><div class="tot"><span>固定支出合計</span><b>' + f(mc.fixedTotal) + '</b></div>';
  }
  if (month && month.memo) h += '<h3>這個月的備註</h3><div class="memo">' + esc_(month.memo) + '</div>';
  return h;
}

function meCard_(r, data, today, sp, me) {
  var M = KafeiModel, f = M.fmt, c = r.calc, cm = r.cm || {};
  var splitName = { half: '對半', wife: sp, me: me };
  var h = '<details class="card st-' + r.status + '"><summary>' +
    '<span class="dt"><b>' + M.fmtMD(r.due) + '</b><small>' + M.fmtWeek(r.due) + '</small></span>' +
    '<span><span class="nm">' + esc_(r.card.name) + '</span><span class="st">' + esc_(M.statusText(r, today)) + '</span>' +
    '<span class="split">' + sp + ' <b class="w">' + f(c.wife) + '</b>' + me + ' <b class="m">' + f(c.me) + '</b></span></span>' +
    '<span class="amt">' + (c.est ? '<span class="est">暫估</span>' : '') + f(c.need) + '</span></summary><div class="body">';
  if (c.billSet) {
    h += '<div class="ln"><span class="n">帳單</span><span class="x">' + f(c.bill) + '</span></div>';
    (cm.deductions || []).forEach(function (d) {
      if (!M.isNum(d.amount)) return;
      h += '<div class="ln"><span class="n">− ' + esc_(d.label) + (d.note ? '<br><span class="note">' + esc_(d.note) + '</span>' : '') + '</span><span class="x">' + f(d.amount) + '</span></div>';
    });
    h += '<div class="ln hl"><span class="n">這期要繳</span><span class="x">' + f(c.need) + '</span></div>';
  } else {
    h += '<div class="note">帳單金額還沒填' + (c.est ? '，先用明細估' : '') + '</div>';
  }
  var items = (cm.items || []).filter(function (it) { return M.isNum(it.amount) || it.name; });
  items.forEach(function (it) {
    h += '<div class="ln"><span class="n"><span class="tag ' + it.split + '">' + splitName[it.split] + '</span>' + esc_(it.name || '（沒寫品項）') +
      (it.note ? '<br><span class="note">' + esc_(it.note) + '</span>' : '') + '</span><span class="x">' + (M.isNum(it.amount) ? f(it.amount) : '') + '</span></div>';
  });
  var adj = c.manual && c.wife !== c.wifeAuto && items.length ? '（照算 ' + f(c.wifeCalc) + '，有調整）' : '';
  h += '<div class="ln hl"><span class="n">' + sp + '這張卡出' + adj + '</span><span class="x w">' + f(c.wife) + '</span></div>';
  h += '<div class="ln hl"><span class="n">' + me + '這張卡出</span><span class="x">' + f(c.me) + '</span></div>';
  var note = M.noteParts(cm.note);
  if (note.text) h += '<div class="note">備註：' + esc_(note.text) + (note.shared ? '（' + sp + '也看得到）' : '') + '</div>';
  return h + '</div></details>';
}

/* ====================== 以下是卡費管家的計算程式（跟電腦版同一份） ====================== */
/*__KAFEI_MODEL__*/
/*__KAFEI_REPORT__*/
