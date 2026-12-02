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
    var raw = readRev_(meta.rev, meta.n);
    if (raw == null) {
      meta = resetMeta_();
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
    l = setLock_(dev, devName, now, keepAt);
    var same = baseRes_(meta, l, now);
    same.mine = true; same.same = true;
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

  var newRev = meta.rev + 1;
  var oldRev = meta.rev, oldN = meta.n;
  var newMeta = {
    rev: newRev, hash: hash, updatedAt: new Date(now).toISOString(), updatedBy: devName, updatedDev: dev,
    size: data.length, n: parts.length, bytes: bytes, snapAt: keepPrev ? now : (meta.snapAt || 0)
  };
  var set = { META: JSON.stringify(newMeta), HIST: JSON.stringify(hist) };
  parts.forEach(function (c, i) { set[chunkKey_(newRev, i)] = c; });
  props_().setProperties(set);
  if (oldRev > 0 && !keepPrev) deleteRev_(oldRev, oldN);

  l = setLock_(dev, devName, now, keepAt);
  var res = baseRes_(newMeta, l, now);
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
    rev: m.rev | 0, hash: m.hash || '', updatedAt: m.updatedAt || null, updatedBy: m.updatedBy || '',
    updatedDev: m.updatedDev || '', size: m.size | 0, n: m.n | 0, bytes: m.bytes | 0, snapAt: m.snapAt || 0
  };
}
function hist_() {
  var h = readJSONProp_('HIST');
  return Array.isArray(h) ? h.filter(function (x) { return x && x.rev > 0 && x.n > 0; }) : [];
}
/* 資料不見了（例如在專案設定裡被刪掉）→ 當作雲端是空的，讓正在編輯的電腦重新上傳 */
function checkedMeta_() {
  var meta = meta_();
  if (meta.rev > 0 && (meta.n < 1 || props_().getProperty(chunkKey_(meta.rev, 0)) == null)) {
    meta = resetMeta_();
    meta.lost = true;
  }
  return meta;
}
function resetMeta_() {
  var m = { rev: 0, hash: '', updatedAt: null, updatedBy: '', updatedDev: '', size: 0, n: 0, bytes: 0, snapAt: 0 };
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
  var meta = checkedMeta_();
  var raw = meta.rev > 0 ? readRev_(meta.rev, meta.n) : null;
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
  'html,body{margin:0;background:#F3EFE7}',
  'body{color:#1D1B17;font-family:"Microsoft JhengHei UI","Microsoft JhengHei","Noto Sans CJK TC","Noto Sans TC","PingFang TC","Heiti TC",sans-serif;font-size:17px;line-height:1.5;-webkit-text-size-adjust:100%;font-variant-numeric:tabular-nums}',
  '.wrap{max-width:560px;margin:0 auto;padding:10px 12px 28px}',
  '.bar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;background:#F3EFE7;padding:8px 0 10px}',
  '.bar button{flex:none;width:46px;height:46px;border-radius:12px;border:1px solid #CFC6B4;background:#fff;font-size:24px;font-weight:800;color:#2B6556}',
  '.bar button:disabled{opacity:.35}',
  '.bar select{flex:1;min-width:0;height:46px;border-radius:12px;border:1px solid #CFC6B4;background:#fff;font-size:19px;font-weight:800;padding:0 10px;color:#1D1B17}',
  '.badge{display:inline-block;font-size:13px;font-weight:700;color:#2B6556;background:#E1EDE8;border-radius:99px;padding:1px 10px;margin-bottom:6px}',
  '.upd{font-size:13px;color:#6A655A;text-align:center;margin-top:14px}',
  '.msg{max-width:30em;margin:15vh auto;background:#fff;border-radius:16px;padding:22px 20px;text-align:center}',
  '.msg b{font-size:20px}.msg p{color:#48443C}',
  /* 老婆版：沿用報告版面，手機上改成流動寬度 */
  '.rp{border-radius:16px;box-shadow:0 1px 3px rgba(40,33,20,.08)}',
  '@media (max-width:420px){.rp{padding:18px 14px 14px!important}.rp-card-head{flex-wrap:wrap;row-gap:0}.rp-due{order:3;flex-basis:100%}.rp-card-head .rp-amt{margin-left:auto}.rp-total b{font-size:38px}}',
  /* 我的全部版 */
  '.sum{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}',
  '.tile{background:#fff;border:1px solid #E2DBCD;border-radius:14px;padding:10px 12px}',
  '.tile .l{font-size:14px;font-weight:700;color:#48443C}',
  '.tile .v{font-size:26px;font-weight:800;line-height:1.2}',
  '.tile .s{font-size:12.5px;color:#6A655A}',
  '.tile.w .v{color:#9E3A69}.tile.m .v{color:#2A5A8C}',
  '.prog{height:8px;border-radius:99px;background:#ECE7DD;margin:6px 0 2px;overflow:hidden}.prog i{display:block;height:100%;background:#2B7346}',
  'h3{font-size:16px;margin:16px 4px 8px;color:#48443C}',
  'details.card{background:#fff;border:1px solid #E2DBCD;border-left:7px solid var(--c,#999);border-radius:14px;margin-bottom:8px}',
  'details.card summary{list-style:none;display:flex;align-items:center;gap:10px;padding:10px 12px;cursor:pointer}',
  'details.card summary::-webkit-details-marker{display:none}',
  '.chip{flex:none;width:58px;text-align:center;border-radius:10px;padding:3px 2px;line-height:1.2;background:#FAF7F1;border:1px solid #E2DBCD}',
  '.chip b{display:block;font-size:18px}.chip small{font-size:12px;color:#48443C}',
  '.st-paid .chip{background:#DFF1E5;border-color:#B9DEC6;color:#2B7346}',
  '.st-soon .chip,.st-today .chip{background:#FCEFD6;border-color:#EFCF95;color:#9A5B00}',
  '.st-overdue .chip{background:#FCE5E2;border-color:#F1B9B2;color:#B0241A}',
  '.st-none .chip,.st-zero .chip,.st-unmarked .chip,.st-pending .chip{background:#ECE7DD;color:#6A655A}',
  '.mid{flex:1;min-width:0}',
  '.nm{font-size:18px;font-weight:800;margin-right:6px}',
  '.st{font-size:12.5px;font-weight:700;border-radius:99px;padding:1px 8px;background:#ECE7DD;color:#48443C;white-space:nowrap}',
  '.st-paid .st{background:#DFF1E5;color:#2B7346}.st-soon .st,.st-today .st,.st-pending .st{background:#FCEFD6;color:#9A5B00}.st-overdue .st{background:#FCE5E2;color:#B0241A}',
  '.split{display:block;font-size:14px;color:#48443C}.split b.w{color:#9E3A69}.split b.m{color:#2A5A8C}',
  '.amt{flex:none;text-align:right;font-size:20px;font-weight:800}.amt small{display:block;font-size:11.5px;color:#6A655A;font-weight:400}',
  '.body{border-top:1px dashed #E2DBCD;padding:8px 12px 10px;font-size:15px}',
  '.ln{display:flex;justify-content:space-between;gap:10px;padding:3px 0}',
  '.ln .n{min-width:0;word-break:break-all}.ln .x{white-space:nowrap}',
  '.tag{display:inline-block;font-size:12px;font-weight:700;border-radius:6px;padding:0 6px;margin-right:6px;color:#fff;background:#2B6556}',
  '.tag.wife{background:#9E3A69}.tag.me{background:#2A5A8C}',
  '.note{font-size:13.5px;color:#6A655A}',
  '.hl{font-weight:800}.hl .w{color:#9E3A69}',
  '.fx{background:#fff;border:1px solid #E2DBCD;border-radius:14px;padding:6px 12px;margin-bottom:8px}',
  '.fx .ln{border-bottom:1px dashed #E8E2D6}.fx .ln:last-child{border-bottom:none}',
  '.off{color:#9A9486}',
  '.memo{background:#fff;border:1px solid #E2DBCD;border-radius:14px;padding:10px 12px;white-space:pre-wrap;font-size:15px}',
  '.nob{font-size:14px;color:#6A655A;margin:0 4px 8px}'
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
    '<div class="badge">' + esc_(badge) + '</div>' + secs +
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

function defaultKey_(data, keys, today) {
  var k = KafeiModel.initialKey(data, today);
  return keys.indexOf(k) >= 0 ? k : keys[0];
}

/* 老婆版：跟「老婆的報告」一樣，只有她要出的部分 */
function wifePage_(data, today, stamp) {
  var M = KafeiModel, R = KafeiReport;
  var keys = phoneMonths_(data);
  if (!keys.length) return page_('卡費管家', '<div class="msg"><b>還沒有任何月份的資料</b></div>');
  var sp = data.settings.spouseName || '老婆';
  var opts = { showCalc: data.settings.report.showCalc, showTotal: data.settings.report.showTotal };
  return monthsPage_('卡費・' + sp + '的分攤', '卡費管家・' + sp + '的分攤明細', keys, defaultKey_(data, keys, today), function (k) {
    var rm = M.reportModel(data, k, opts, today);
    return R.fullHTML(rm, R.PNG_WIDTH, today).replace(/^<div class="rp" style="width:\d+px">/, '<div class="rp">');
  }, stamp, R.CSS);
}

/* 我的全部版：整個月份畫面，只能看 */
function mePage_(data, today, stamp) {
  var keys = phoneMonths_(data);
  if (!keys.length) return page_('卡費管家', '<div class="msg"><b>還沒有任何月份的資料</b></div>');
  return monthsPage_('卡費管家（只能看）', '卡費管家・全部明細（只能看）', keys, defaultKey_(data, keys, today), function (k) {
    return meMonth_(data, k, today);
  }, stamp);
}

function meMonth_(data, k, today) {
  var M = KafeiModel, f = M.fmt;
  var mc = M.monthCalc(data, k, today);
  var month = data.months[k];
  var sp = esc_(data.settings.spouseName), me = esc_(data.settings.meName);
  var pct = mc.billCount ? Math.round(mc.paidCount * 100 / mc.billCount) : 0;
  var h = '<div class="sum">' +
    '<div class="tile"><div class="l">這個月要繳</div><div class="v">' + f(mc.need) + '</div><div class="s">' +
    (mc.ded ? '帳單 ' + f(mc.bill) + ' − 扣抵 ' + f(mc.ded) : mc.billCount + ' 張卡有帳單') + '</div></div>' +
    '<div class="tile"><div class="l">繳款進度</div><div class="v">' + mc.paidCount + ' / ' + mc.billCount + '</div>' +
    '<div class="prog"><i style="width:' + pct + '%"></i></div><div class="s">' +
    (mc.billCount === 0 ? '還沒有帳單' : mc.next ? '下一筆 ' + M.fmtMD(mc.next.due) + ' ' + esc_(mc.next.card.name) : '卡費都繳完了 ✓') + '</div></div>' +
    '<div class="tile w"><div class="l">' + sp + '出</div><div class="v">' + f(mc.wife) + '</div><div class="s">' +
    (mc.fixedWife ? '固定支出另 ' + f(mc.fixedWife) : '卡費的部分') + '</div></div>' +
    '<div class="tile m"><div class="l">' + me + '出</div><div class="v">' + f(mc.me) + '</div><div class="s">' +
    (mc.fixedMe ? '＋固定支出 ' + f(mc.fixedMe) : '卡費的部分') + '</div></div></div>';

  var withBill = mc.cards.filter(function (r) { return r.calc.hasBill; });
  var noBill = mc.cards.filter(function (r) { return !r.calc.hasBill; });
  h += '<h3>這個月的卡（照扣款日）</h3>';
  if (!withBill.length) h += '<div class="nob">這個月還沒有帳單</div>';
  withBill.forEach(function (r) { h += meCard_(r, data, today, sp, me); });
  if (noBill.length) {
    h += '<div class="nob">這期沒帳單：' + noBill.map(function (r) { return esc_(r.card.name); }).join('、') + '</div>';
  }
  var fx = mc.fixed.filter(function (x) { return x.entry.include || x.item.active; });
  if (fx.length) {
    h += '<h3>固定支出</h3><div class="fx">';
    fx.forEach(function (x) {
      var who = x.item.payer === 'wife' ? sp + '付' : x.item.payer === 'half' ? '各付一半' : me + '付';
      var right = !x.entry.include ? '這個月不用繳' : f(x.entry.amount) + (x.entry.paid ? '　✓ 已繳' : '');
      h += '<div class="ln' + (x.entry.include ? '' : ' off') + '"><span class="n">' + esc_(x.item.name) + '<br><span class="note">' + who + '</span></span><span class="x">' + right + '</span></div>';
    });
    h += '</div>';
  }
  if (month && month.memo) h += '<h3>這個月的備註</h3><div class="memo">' + esc_(month.memo) + '</div>';
  return h;
}

function meCard_(r, data, today, sp, me) {
  var M = KafeiModel, f = M.fmt, c = r.calc, cm = r.cm || {};
  var splitName = { half: '對半', wife: sp, me: me };
  var h = '<details class="card st-' + r.status + '" style="--c:' + esc_(r.card.color) + '"><summary>' +
    '<span class="chip"><b>' + M.fmtMD(r.due) + '</b><small>' + M.fmtWeek(r.due) + '</small></span>' +
    '<span class="mid"><span class="nm">' + esc_(r.card.name) + '</span><span class="st">' + esc_(M.statusText(r, today)) + '</span>' +
    '<span class="split">' + sp + ' <b class="w">' + f(c.wife) + '</b>・' + me + ' <b class="m">' + f(c.me) + '</b>' +
    (c.ded ? '・扣抵 ' + f(c.ded) : '') + '</span></span>' +
    '<span class="amt"><small>要繳</small>' + f(c.need) + '</span></summary><div class="body">';
  if (c.billSet) {
    h += '<div class="ln"><span class="n">帳單</span><span class="x">' + f(c.bill) + '</span></div>';
    (cm.deductions || []).forEach(function (d) {
      if (!M.isNum(d.amount)) return;
      h += '<div class="ln"><span class="n">− ' + esc_(d.label) + (d.note ? '<br><span class="note">' + esc_(d.note) + '</span>' : '') + '</span><span class="x">' + f(d.amount) + '</span></div>';
    });
    h += '<div class="ln hl"><span class="n">這期要繳</span><span class="x">' + f(c.need) + '</span></div>';
  } else {
    h += '<div class="note">帳單金額還沒填</div>';
  }
  var items = (cm.items || []).filter(function (it) { return M.isNum(it.amount) || it.name; });
  if (items.length) {
    h += '<div style="margin-top:6px">';
    items.forEach(function (it) {
      h += '<div class="ln"><span class="n"><span class="tag ' + it.split + '">' + splitName[it.split] + '</span>' + esc_(it.name || '（沒寫品項）') +
        (it.note ? '<br><span class="note">' + esc_(it.note) + '</span>' : '') + '</span><span class="x">' + (M.isNum(it.amount) ? f(it.amount) : '') + '</span></div>';
    });
    h += '</div>';
  }
  var adj = c.manual && c.wife !== c.wifeAuto && items.length ? '（照算 ' + f(c.wifeCalc) + '，有調整）' : '';
  h += '<div class="ln hl"><span class="n">' + sp + '這張卡出' + adj + '</span><span class="x w">' + f(c.wife) + '</span></div>';
  h += '<div class="ln hl"><span class="n">' + me + '這張卡出</span><span class="x">' + f(c.me) + '</span></div>';
  if (cm.note) h += '<div class="note">' + esc_(cm.note) + '</div>';
  return h + '</div></details>';
}

/* ====================== 以下是卡費管家的計算程式（跟電腦版同一份） ====================== */
/*__KAFEI_MODEL__*/
/*__KAFEI_REPORT__*/
