/* 卡費管家 網頁版（iPhone 加到主畫面用）
 * 電腦版的存檔、備份由 Windows 程式負責；網頁版沒有程式，這個檔案代替它：
 *   1. 資料存在手機的 IndexedDB，全部用 AES-GCM 加密（金鑰平常不存在手機上）
 *   2. 金鑰用兩種方式包起來：6 位數密碼（PBKDF2 60 萬次）、Face ID（WebAuthn 通行密鑰的 PRF）
 *   3. 打開、切回來超過設定時間 → 鎖起來（畫面收掉、記憶體裡的資料清掉），要 Face ID 或密碼才打得開
 *   4. 第一次打開：加到主畫面說明 → 貼設定碼（連到你自己的 Apps Script 雲端）→ 設密碼 → 開 Face ID
 * 跟雲端同步的部分跟電腦版共用 sync.js，畫面共用 app.js。 */
(function () {
  'use strict';
  var P = window.htmPreact, S = window.KafeiSync;
  var html = P.html, render = P.render, useState = P.useState, useEffect = P.useEffect, useRef = P.useRef;

  var VERSION = '1.5.0';
  var DB_NAME = 'kafei-guanjia', DB_VER = 1;
  var KEEP_BACKUPS = 30;
  var PIN_LEN = 6, PBKDF2_ITER = 600000;
  var DEV_HOST = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  function qp(name) {
    if (!DEV_HOST) return null; // 測試用的網址參數只在本機有效
    var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search);
    return m ? decodeURIComponent(m[1]) : null;
  }
  var CLOUD_DEV = (function () { var o = qp('cloudorigin'); return o && /^http:\/\/127\.0\.0\.1:\d+$/.test(o) ? o : ''; })();
  var AUTO_FACE = qp('noautoface') !== '1';
  function noop() {}
  function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function isStandalone() {
    return navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || qp('standalone') === '1';
  }
  function defaultDevName() { return /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : '手機'; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function withTimeout(p, ms) { return Promise.race([p, new Promise(function (r) { setTimeout(r, ms); })]); }

  /* ---------- IndexedDB ---------- */
  var dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise(function (resolve, reject) {
        if (!window.indexedDB) { reject(new Error('這個瀏覽器不能存資料（沒有 IndexedDB）。請用 iPhone 的 Safari。')); return; }
        var rq = indexedDB.open(DB_NAME, DB_VER);
        rq.onupgradeneeded = function () {
          var d = rq.result;
          if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
          if (!d.objectStoreNames.contains('backups')) d.createObjectStore('backups');
        };
        rq.onsuccess = function () {
          var d = rq.result;
          d.onversionchange = function () { d.close(); dbp = null; };
          resolve(d);
        };
        rq.onerror = function () { dbp = null; reject(rq.error || new Error('手機的儲存空間打不開')); };
        rq.onblocked = function () { dbp = null; reject(new Error('卡費管家在別的分頁開著，請先關掉其他分頁')); };
      });
    }
    return dbp;
  }
  function req(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  function idbGet(store, key) { return db().then(function (d) { return req(d.transaction(store).objectStore(store).get(key)); }); }
  function idbWrite(store, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction(store, 'readwrite');
        fn(t.objectStore(store));
        t.oncomplete = function () { res(); };
        t.onerror = t.onabort = function () {
          var e = t.error;
          rej(e && e.name === 'QuotaExceededError' ? new Error('手機的空間不夠，存不進去') : e || new Error('存不進手機'));
        };
      });
    });
  }
  function idbPut(store, key, val) { return idbWrite(store, function (s) { s.put(val, key); }); }
  function idbDel(store, key) { return idbWrite(store, function (s) { s.delete(key); }); }
  function idbAll(store) {
    return db().then(function (d) {
      var s = d.transaction(store).objectStore(store);
      return Promise.all([req(s.getAllKeys()), req(s.getAll())]).then(function (r) {
        return r[0].map(function (k, i) { return { key: k, val: r[1][i] }; });
      });
    });
  }
  var writeQ = Promise.resolve();
  function queued(fn) { var r = writeQ.then(fn); writeQ = r.catch(noop); return r; }

  /* ---------- 加密 ---------- */
  var subtle = window.crypto && window.crypto.subtle;
  var te = new TextEncoder(), td = new TextDecoder();
  function rand(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return a; }
  function u8(x) { return x instanceof Uint8Array ? x : new Uint8Array(x); }
  function aesKey(raw) { return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']); }
  function seal(key, bytes, aad) {
    var iv = rand(12);
    return subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: te.encode(aad) }, key, bytes).then(function (ct) { return { iv: iv, ct: new Uint8Array(ct) }; });
  }
  function unseal(key, box, aad) {
    return subtle.decrypt({ name: 'AES-GCM', iv: u8(box.iv), additionalData: te.encode(aad) }, key, u8(box.ct)).then(function (pt) { return new Uint8Array(pt); });
  }
  function pinKek(pin, salt, iter) {
    return subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return subtle.deriveKey({ name: 'PBKDF2', salt: u8(salt), iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function prfKek(prf, salt) {
    return subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']).then(function (base) {
      return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: u8(salt), info: te.encode('kafei-face-kek-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function gateKek(face) {
    if (face.gateKey) return Promise.resolve(face.gateKey);
    if (face.gateRaw) return aesKey(u8(face.gateRaw));
    return Promise.reject(new Error('Face ID 的金鑰不見了，請用密碼解鎖後重新設定 Face ID'));
  }

  /* ---------- 保險箱（解鎖後才有金鑰） ---------- */
  var V = { meta: null, raw: null, key: null, backedUp: false };
  function saveMeta() { return queued(function () { return idbPut('kv', 'meta', V.meta); }); }
  function needKey() { if (!V.key) throw new Error('卡費管家鎖起來了，請先解鎖'); return V.key; }
  function sealJSON(json, aad) { return seal(needKey(), te.encode(json), aad); }
  function unsealJSON(box, aad) { return unseal(needKey(), box, aad).then(function (b) { return td.decode(b); }); }

  function loadData() {
    return idbGet('kv', 'data').then(function (rec) {
      if (!rec) return null;
      return unsealJSON(rec.box, 'kafei:data').then(function (json) { return JSON.parse(json); });
    });
  }
  function stamp(d) { return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()); }
  function cleanTag(t) { return Array.from(String(t || '')).filter(function (c) { return /[\p{L}\p{N}]/u.test(c); }).slice(0, 16).join(''); }
  /* 備份：把加密好的盒子（同一把鑰匙）放進 backups，名字跟電腦版一樣 卡費管家_日期-時間-註記.json */
  function addBackup(box, size, tag) {
    var t = cleanTag(tag);
    return idbAll('backups').then(function (list) {
      var names = {};
      list.forEach(function (x) { names[x.key] = 1; });
      var base = '卡費管家_' + stamp(new Date()) + (t ? '-' + t : '');
      var name = base + '.json';
      for (var i = 2; names[name]; i++) name = base + '-' + i + '.json';
      return idbPut('backups', name, { at: new Date().toISOString(), tag: t, size: size, box: box }).then(function () {
        var keys = Object.keys(names).concat([name]).sort().reverse();
        var old = keys.slice(KEEP_BACKUPS);
        return Promise.all(old.map(function (k) { return idbDel('backups', k); })).then(function () { return name; });
      });
    });
  }
  function backupCurrent(tag) {
    return idbGet('kv', 'data').then(function (rec) {
      if (!rec) return null;
      return addBackup(rec.box, rec.size || 0, tag);
    });
  }
  function saveData(json) {
    return queued(function () {
      var pre = V.backedUp ? Promise.resolve() : backupCurrent('').then(function () { V.backedUp = true; });
      return pre.then(function () { return sealJSON(json, 'kafei:data'); }).then(function (box) {
        return idbPut('kv', 'data', { box: box, size: te.encode(json).length, at: new Date().toISOString() });
      });
    });
  }
  function listBackups() {
    return idbAll('backups').then(function (list) {
      return list.sort(function (a, b) { return a.key < b.key ? 1 : -1; }).map(function (x) {
        var d = new Date(x.val.at);
        return { name: x.key, size: x.val.size || 0, tag: x.val.tag || '', time: d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) };
      });
    });
  }
  function validData(d) { return d && typeof d === 'object' && !Array.isArray(d) && d.months && typeof d.months === 'object'; }
  function replaceData(json) {
    return queued(function () {
      return backupCurrent('還原前').then(function () { return sealJSON(json, 'kafei:data'); }).then(function (box) {
        V.backedUp = true;
        return idbPut('kv', 'data', { box: box, size: te.encode(json).length, at: new Date().toISOString() });
      });
    });
  }
  function loadCloud() {
    return idbGet('kv', 'cloud').then(function (rec) {
      if (!rec) return null;
      return unsealJSON(rec.box, 'kafei:cloud').then(function (j) { return JSON.parse(j); });
    });
  }
  function saveCloud(cfg) {
    return queued(function () {
      return sealJSON(JSON.stringify(cfg || {}), 'kafei:cloud').then(function (box) { return idbPut('kv', 'cloud', { box: box }); });
    });
  }

  function info() {
    return {
      version: VERSION, platform: 'web', machine: V.meta ? V.meta.machine : 'web', cloudDev: CLOUD_DEV,
      dataFile: '這支手機（加密保存）', keepBackups: KEEP_BACKUPS
    };
  }
  function hhmmss(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
  function errMsg(e) { return (e && e.message) || String(e); }

  /* app.js 的 api(path, body)：跟電腦版的 /api/… 一樣的回答格式 */
  function api(path, body) {
    body = body || {};
    var job;
    switch (path) {
      case 'load':
        job = loadData().then(function (d) { return { ok: true, data: d, info: info() }; }, function (e) {
          return { ok: false, error: '手機裡的資料讀不出來（' + errMsg(e) + '）。可以從備份還原，或清除後重新貼設定碼從雲端下載。', info: info() };
        });
        return job;
      case 'save':
        if (!validData(body.data)) return Promise.resolve({ ok: false, error: '資料格式不對，沒有存' });
        return saveData(JSON.stringify(body.data)).then(function () { return { ok: true, savedAt: hhmmss(new Date()) }; });
      case 'backup':
        return queued(function () { return backupCurrent(body.tag); }).then(function (name) {
          return name ? { ok: true, name: name, label: name.replace(/^卡費管家_/, '').replace(/\.json$/, '') } : { ok: false, error: '還沒有資料，不用備份' };
        });
      case 'backup-data':
        if (!validData(body.data)) return Promise.resolve({ ok: false, error: '資料格式不對，沒有備份' });
        return queued(function () {
          var json = JSON.stringify(body.data);
          return sealJSON(json, 'kafei:data').then(function (box) { return addBackup(box, te.encode(json).length, body.tag); });
        }).then(function (name) { return { ok: true, name: name }; });
      case 'backups':
        return listBackups().then(function (items) { return { ok: true, items: items }; });
      case 'restore':
        return idbGet('backups', String(body.name || '')).then(function (rec) {
          if (!rec) throw new Error('找不到這份備份');
          return unsealJSON(rec.box, 'kafei:data');
        }).then(function (json) {
          var d = JSON.parse(json);
          if (!validData(d)) throw new Error('這份備份內容壞掉了，沒有還原');
          return replaceData(json).then(function () { return { ok: true, data: d }; });
        });
      case 'restore-data':
        if (!validData(body.data)) return Promise.resolve({ ok: false, error: '這不是卡費管家的資料' });
        return replaceData(JSON.stringify(body.data)).then(function () { return { ok: true, data: body.data }; });
      case 'cloud-config':
        if (body.op === 'load') return loadCloud().then(function (cfg) { return { ok: true, cfg: cfg }; });
        if (body.op === 'save') return saveCloud(body.cfg).then(function () { return { ok: true }; });
        return Promise.resolve({ ok: false, error: '不知道要做什麼' });
      case 'close-ready':
        return Promise.resolve({ ok: true });
      default:
        return Promise.resolve({ ok: false, error: '手機版沒有這個功能（' + path + '）' });
    }
  }

  /* ---------- Face ID（WebAuthn 通行密鑰） ---------- */
  var faceAvail = false;
  function faceApi() { return !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create && window.isSecureContext); }
  function checkFace() {
    if (!faceApi() || !PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) return Promise.resolve(false);
    return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(function (v) { faceAvail = !!v; return faceAvail; }, function () { return false; });
  }
  function faceErr(e) {
    var n = e && e.name;
    if (n === 'NotAllowedError' || n === 'AbortError') return new Error('Face ID 沒有完成（取消了或太久沒動作）');
    if (n === 'InvalidStateError') return new Error('這支手機已經有卡費管家的 Face ID 了，請再試一次');
    if (n === 'SecurityError') return new Error('這個網址不能用 Face ID（要用 https 網址）');
    if (n === 'NotSupportedError') return new Error('這支手機不支援用 Face ID 登入網頁');
    return new Error('Face ID 出錯：' + errMsg(e));
  }
  /* 第 1 步：建立通行密鑰（一定要在按鈕按下去的當下呼叫） */
  function faceCreate() {
    var userId = V.meta.userId ? u8(V.meta.userId) : rand(16);
    var prfSalt = rand(32);
    var p = navigator.credentials.create({
      publicKey: {
        rp: { name: '卡費管家' },
        user: { id: userId, name: '卡費管家', displayName: '卡費管家（' + defaultDevName() + '）' },
        challenge: rand(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', requireResidentKey: false, userVerification: 'required' },
        timeout: 120000,
        attestation: 'none',
        extensions: { prf: { eval: { first: prfSalt } } }
      }
    });
    return p.then(function (cred) {
      if (!cred) throw new Error('Face ID 沒有建立成功');
      var ext = (cred.getClientExtensionResults && cred.getClientExtensionResults()) || {};
      var prf = ext.prf || null;
      return {
        userId: userId, prfSalt: prfSalt, credId: new Uint8Array(cred.rawId),
        prfEnabled: !!(prf && (prf.enabled || (prf.results && prf.results.first))),
        prfFirst: prf && prf.results && prf.results.first ? new Uint8Array(prf.results.first) : null
      };
    }, function (e) { throw faceErr(e); });
  }
  /* 用 Face ID 驗證；PRF 模式會拿到 32 bytes 的秘密（同一把通行密鑰＋同一個 salt 每次都一樣） */
  function faceGet(face) {
    var pk = {
      challenge: rand(32),
      allowCredentials: [{ type: 'public-key', id: u8(face.credId), transports: ['internal'] }],
      userVerification: 'required',
      timeout: 120000
    };
    if (face.mode !== 'gate') pk.extensions = { prf: { eval: { first: u8(face.prfSalt) } } };
    return navigator.credentials.get({ publicKey: pk }).then(function (as) {
      if (!as) throw new Error('Face ID 沒有完成');
      var ad = new Uint8Array(as.response.authenticatorData);
      if (ad.length < 33 || !(ad[32] & 0x04)) throw new Error('沒有完成 Face ID 驗證');
      var ext = (as.getClientExtensionResults && as.getClientExtensionResults()) || {};
      var first = ext.prf && ext.prf.results && ext.prf.results.first;
      return first ? new Uint8Array(first) : null;
    }, function (e) { throw faceErr(e); });
  }
  function wrapWithFace(cred, prfOut) {
    var face = { credId: cred.credId, prfSalt: cred.prfSalt, at: new Date().toISOString() };
    var kek;
    if (prfOut) { face.mode = 'prf'; kek = prfKek(prfOut, cred.prfSalt); }
    else {
      face.mode = 'gate';
      // 瀏覽器不支援 PRF：用一把不能匯出的裝置金鑰包（Face ID 當門鎖用）
      kek = subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']).then(function (k) { face.gateKey = k; return k; });
    }
    return kek.then(function (k) { return seal(k, V.raw, 'kafei:key:face'); }).then(function (box) {
      face.box = box;
      V.meta.face = face;
      V.meta.userId = cred.userId;
      return saveMeta().catch(function (e) {
        if (face.mode !== 'gate' || !e || e.name !== 'DataCloneError') throw e;
        // 存不了 CryptoKey 的瀏覽器：改存可以匯出的金鑰
        return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']).then(function (k2) {
          return subtle.exportKey('raw', k2).then(function (raw) {
            delete face.gateKey;
            face.gateRaw = new Uint8Array(raw);
            return seal(k2, V.raw, 'kafei:key:face');
          });
        }).then(function (box2) { face.box = box2; return saveMeta(); });
      });
    }).then(function () { return face.mode; });
  }
  /* 開啟 Face ID（設定頁、第一次設定都用）：一定要在按下去的當下呼叫。
   * 建立時拿不到 PRF 秘密的話（iPhone 常見），要再驗證一次（第 2 次掃臉，要使用者再按一次）。 */
  function enableFace() {
    if (!faceApi()) return Promise.reject(new Error('這個瀏覽器不能用 Face ID（要用 iPhone 的 Safari，加到主畫面後打開）'));
    if (!V.raw) return Promise.reject(new Error('請先解鎖'));
    return faceCreate().then(function (cred) {
      if (cred.prfFirst) return wrapWithFace(cred, cred.prfFirst);
      if (!cred.prfEnabled) return wrapWithFace(cred, null);
      return askStep2(cred);
    });
  }
  function askStep2(cred) {
    return new Promise(function (resolve, reject) {
      overlay({
        kind: 'face2',
        go: function () {
          // 第 2 次掃臉（使用者按下去的當下呼叫）
          return faceGet({ mode: 'prf', credId: cred.credId, prfSalt: cred.prfSalt }).then(function (prf) {
            return wrapWithFace(cred, prf);
          }).then(function (mode) { overlay(null); resolve(mode); });
        },
        cancel: function () { overlay(null); reject(new Error('Face ID 沒有設定完成，現在還是用密碼解鎖')); }
      });
    });
  }
  function disableFace() {
    V.meta.face = null;
    return saveMeta().then(function () { return true; });
  }

  /* ---------- 解鎖、鎖起來 ---------- */
  var state = 'boot';          // boot｜new｜locked｜unlocked｜locking｜wiping
  var app = null, hooks = null;
  var hiddenAt = 0;
  var uiState = { screen: 'loading' }, ov = null, banner = null;
  var lockEl = null;

  function finishUnlock(raw) {
    V.raw = raw;
    return aesKey(raw).then(function (k) {
      V.key = k;
      V.backedUp = false;
      state = 'unlocked';
      show(null);
      document.body.classList.remove('privacy');
      if (app) app.mount();
    });
  }
  function clearSecrets() {
    if (V.raw) { try { V.raw.fill(0); } catch (e) { /* 沒關係 */ } }
    V.raw = null;
    V.key = null;
  }
  function waitLeft() { return Math.max(0, (V.meta.waitUntil || 0) - Date.now()); }
  function unlockPin(pin) {
    var m = V.meta;
    if (waitLeft() > 0) return Promise.reject(new Error('錯太多次了，請等 ' + Math.ceil(waitLeft() / 1000) + ' 秒'));
    return pinKek(pin, m.pin.salt, m.pin.iter).then(function (k) { return unseal(k, m.pin.box, 'kafei:key:pin'); }).then(function (raw) {
      if (m.fails || m.waitUntil) { m.fails = 0; m.waitUntil = 0; saveMeta().catch(noop); }
      return finishUnlock(raw);
    }, function (e) {
      if (e && e.name !== 'OperationError') throw e;
      m.fails = (m.fails || 0) + 1;
      if (m.fails >= 5) m.waitUntil = Date.now() + Math.min(15 * 60000, 30000 * Math.pow(2, m.fails - 5));
      return saveMeta().catch(noop).then(function () {
        throw new Error(m.fails >= 5 ? '密碼不對。錯太多次了，請等 ' + Math.ceil(waitLeft() / 1000) + ' 秒再試' : '密碼不對' + (m.fails >= 3 ? '（再錯 ' + (5 - m.fails) + ' 次要等一下）' : ''));
      });
    });
  }
  function unlockFace() {
    var f = V.meta && V.meta.face;
    if (!f) return Promise.reject(new Error('還沒開啟 Face ID'));
    return faceGet(f).then(function (prf) {
      if (f.mode === 'prf') {
        if (!prf) throw new Error('Face ID 沒有給解鎖用的金鑰，請用密碼解鎖（可以到「設定 → 手機安全」重新設定 Face ID）');
        return prfKek(prf, f.prfSalt);
      }
      return gateKek(f);
    }).then(function (k) {
      return unseal(k, f.box, 'kafei:key:face').catch(function () { throw new Error('Face ID 的金鑰對不上，請用密碼解鎖後重新設定 Face ID'); });
    }).then(function (raw) {
      if (V.meta.fails || V.meta.waitUntil) { V.meta.fails = 0; V.meta.waitUntil = 0; saveMeta().catch(noop); }
      return finishUnlock(raw);
    });
  }
  function lock(reason) {
    if (state !== 'unlocked') return Promise.resolve();
    state = 'locking';
    document.body.classList.add('privacy');
    var h = hooks;
    var pre = !h ? null : reason === 'hide' ? h.background && h.background() : h.beforeLock && h.beforeLock();
    return withTimeout(Promise.resolve(pre).catch(noop), reason === 'hide' ? 3000 : 9000).then(function () {
      if (app) { try { app.unmount(); } catch (e) { /* 收不掉也要鎖 */ } }
      hooks = null;
      clearSecrets();
      state = 'locked';
      overlay(null);
      // 切回來才鎖的：馬上叫 Face ID；自己按「鎖起來」的：不要馬上又解鎖
      show('unlock', { autoFace: reason === 'return' && !document.hidden });
      document.body.classList.remove('privacy');
    });
  }
  function onHide() {
    if (hiddenAt) return;
    hiddenAt = Date.now();
    if (state !== 'unlocked') return;
    document.body.classList.add('privacy'); // 多工切換畫面不要露出金額
    if ((V.meta.autoLockMin | 0) === 0) { lock('hide'); return; }
    if (hooks && hooks.background) { try { hooks.background(); } catch (e) { /* 沒關係 */ } }
  }
  function onShow() {
    if (!hiddenAt) return;
    var away = Date.now() - hiddenAt;
    hiddenAt = 0;
    if (state === 'unlocked') {
      if (away >= (V.meta.autoLockMin | 0) * 60000) { lock('return'); return; }
      document.body.classList.remove('privacy');
      if (hooks && hooks.foreground) { try { hooks.foreground(); } catch (e) { /* 沒關係 */ } }
    } else if (state === 'locked' && uiState.screen === 'unlock') {
      show('unlock', { autoFace: true });
    }
    if (swReg) swReg.update().catch(noop);
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden) onHide(); else onShow(); });
  window.addEventListener('pagehide', onHide);
  window.addEventListener('pageshow', function (e) { if (e.persisted) onShow(); });

  /* ---------- 第一次設定 ---------- */
  var setup = { cloud: null, pin1: '' };
  function makeVault(pin) {
    var raw = rand(32), salt = rand(16);
    return pinKek(pin, salt, PBKDF2_ITER).then(function (k) { return seal(k, raw, 'kafei:key:pin'); }).then(function (box) {
      var meta = {
        v: 1, created: new Date().toISOString(), machine: 'web-' + S.randomId(9),
        pin: { salt: salt, iter: PBKDF2_ITER, box: box }, face: null, userId: rand(16),
        fails: 0, waitUntil: 0, autoLockMin: 5, prefs: { fontSize: 'large' }
      };
      V.meta = meta;
      V.raw = raw;
      return idbPut('kv', 'meta', meta).then(function () { return aesKey(raw); });
    }).then(function (k) {
      V.key = k;
      if (setup.cloud) {
        var c = setup.cloud;
        return saveCloud({
          url: c.url, key: c.key, devId: c.devId, devName: c.devName, machine: V.meta.machine,
          enabled: true, connectedUrl: c.url, where: c.where || '', cloudVer: c.cloudVer || '', syncedRev: 0, syncedHash: ''
        });
      }
    }).then(function () {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(noop);
    });
  }
  function tryCloud(code, devName) {
    var sc = S.parseSetupCode(code, CLOUD_DEV);
    if (!sc) return Promise.reject(new Error('設定碼看不懂：請把電腦上「複製設定碼」的整段貼過來（KFS1. 開頭）'));
    var cand = { url: sc.url, key: sc.key, devId: S.randomId(18), devName: devName || defaultDevName() };
    var t = S.makeTransport({ getCfg: function () { return cand; }, appVer: VERSION, timeout: 25000 });
    return t({ op: 'hello' }).then(function (r) {
      if (!r.ok) {
        if (r.code === 'auth') throw new Error('金鑰對不上：設定碼跟雲端程式不是同一組，請到電腦重新複製設定碼');
        throw new Error(r.error || '連線失敗');
      }
      if (r.app !== 'kafei-cloud') throw new Error('這個網址不是卡費管家的雲端程式');
      if (r.proto !== S.PROTO) throw new Error('雲端程式的版本不合，請先在電腦上更新雲端程式');
      cand.where = r.where || '';
      cand.cloudVer = r.ver || '';
      cand.hasData = r.rev > 0;
      return cand;
    });
  }

  /* ---------- 畫面 ---------- */
  function Icon(p) {
    var paths = {
      lock: '<rect x="4.5" y="10.5" width="15" height="10.5" rx="2.2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
      face: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1"/><path d="M9.5 15.5a3.5 3.5 0 0 0 5 0"/>',
      share: '<path d="M12 3v12"/><path d="M7.5 7.5L12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
      plusSq: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8.5v7M8.5 12h7"/>',
      cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.9 9.6 4.5 4.5 0 0 1 17.5 18.5z"/>',
      back: '<path d="M15 18l-6-6 6-6"/>',
      check: '<path d="M20 6L9 17l-5-5"/>',
      alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5h.01"/>'
    };
    return html`<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
      aria-hidden="true" dangerouslySetInnerHTML=${{ __html: paths[p.n] }}></svg>`;
  }

  /* 數字鍵盤（大字，不用叫出手機鍵盤） */
  function PinPad(p) {
    var s = useState(''), pin = s[0], setPin = s[1];
    var pinRef = useRef('');
    pinRef.current = pin;
    useEffect(function () { setPin(''); }, [p.reset]);
    function press(k) {
      if (p.busy || p.disabled) return;
      var cur = pinRef.current;
      if (k === 'back') { pinRef.current = cur.slice(0, -1); setPin(pinRef.current); return; }
      if (cur.length >= PIN_LEN) return;
      var n = cur + k;
      pinRef.current = n; // 連續按很快時，下一個鍵要接在這個後面
      setPin(n);
      if (n.length === PIN_LEN) setTimeout(function () { pinRef.current = ''; setPin(''); p.onDone(n); }, 140);
    }
    useEffect(function () {
      function onKey(e) {
        if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); } else if (e.key === 'Backspace') { e.preventDefault(); press('back'); }
      }
      window.addEventListener('keydown', onKey);
      return function () { window.removeEventListener('keydown', onKey); };
    });
    var dots = [];
    for (var i = 0; i < PIN_LEN; i++) dots.push(html`<i key=${i} class=${i < pin.length ? 'on' : ''}></i>`);
    return html`<div class=${'pin' + (p.error ? ' bad' : '')}>
      ${p.title ? html`<div class="pin-title">${p.title}</div>` : null}
      ${p.sub ? html`<div class="pin-sub">${p.sub}</div>` : null}
      <div class="pin-dots" role="status" aria-label=${'已輸入 ' + pin.length + ' 位，共 ' + PIN_LEN + ' 位'}>${dots}</div>
      <div class="pin-msg" role="alert">${p.busy ? '確認中…' : p.error || ''}</div>
      <div class="pin-keys">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'].map(function (k, idx) {
        if (!k) return html`<span key=${'e' + idx}></span>`;
        return html`<button key=${k} class=${'pk' + (k === 'back' ? ' fn' : '')} disabled=${p.busy || p.disabled}
          aria-label=${k === 'back' ? '倒退' : k} onClick=${function () { press(k); }}>${k === 'back' ? '⌫' : k}</button>`;
      })}</div>
    </div>`;
  }

  function Brand(p) {
    return html`<div class="lk-brand"><img src="icon.svg" alt="" /><div><b>卡費管家</b><small>${p.sub || '網頁版 v' + VERSION}</small></div></div>`;
  }

  /* 第一次：加到主畫面 */
  function A2HS() {
    return html`<div class="lk-page">
      <${Brand} />
      <h1>先把卡費管家加到主畫面</h1>
      <p class="lk-lead">加到主畫面後，從主畫面的圖示打開，就像一般 App：全螢幕、可以用 Face ID，資料也比較不會被 Safari 清掉。</p>
      <ol class="lk-steps">
        <li>按網址列旁邊的「⋯」，再按 <span class="lk-ic"><${Icon} n="share" /></span>「分享」（畫面上直接看得到分享按鈕的話，按它就好）</li>
        <li>往下滑，按 <span class="lk-ic"><${Icon} n="plusSq" /></span>「加入主畫面」</li>
        <li>「網頁 App」的開關（英文 Open as Web App）要開著 → 按「加入」</li>
        <li>回到主畫面，點「卡費管家」圖示打開，再照畫面設定</li>
      </ol>
      <p class="hint">在主畫面打開的卡費管家，資料跟 Safari 分頁裡的是分開的，所以請從主畫面打開後再設定。</p>
      <button class="lk-link" onClick=${function () { show('welcome'); }}>先在 Safari 裡用（不建議）</button>
    </div>`;
  }

  function Welcome() {
    return html`<div class="lk-page">
      <${Brand} />
      <h1>手機版卡費管家</h1>
      <ul class="lk-points">
        <li><b>跟電腦同一份資料</b>：連到你自己的 Google Apps Script 雲端（電腦版設定好的那個）</li>
        <li><b>只有你打得開</b>：資料加密存在這支手機，要 Face ID 或 6 位數密碼才看得到</li>
        <li><b>隨時可以記</b>：帳單、明細、標已繳，存好會自動傳到雲端</li>
      </ul>
      <div class="lk-need"><b>需要：</b>電腦版卡費管家的「設定碼」（電腦上：設定 → 雲端同步 → 複製設定碼，用 LINE 傳給自己）</div>
      <button class="btn primary big lk-go" onClick=${function () { show('code'); }}>開始設定</button>
    </div>`;
  }

  function CodeStep() {
    var cs = useState(''), code = cs[0], setCode = cs[1];
    var ns = useState(defaultDevName()), name = ns[0], setName = ns[1];
    var bs = useState(false), busy = bs[0], setBusy = bs[1];
    var es = useState(''), err = es[0], setErr = es[1];
    var fs = useState(false), failedNet = fs[0], setFailedNet = fs[1];
    function paste() {
      if (!navigator.clipboard || !navigator.clipboard.readText) { setErr('請長按下面的框框 →「貼上」'); return; }
      navigator.clipboard.readText().then(function (t) { setCode(t || ''); setErr(''); setFailedNet(false); }, function () { setErr('讀不到剪貼簿：請長按下面的框框 →「貼上」'); });
    }
    function go() {
      if (busy) return;
      setBusy(true); setErr(''); setFailedNet(false);
      tryCloud(code, name.trim() || defaultDevName()).then(function (cand) {
        setup.cloud = cand;
        setBusy(false);
        show('pin');
      }, function (e) {
        setBusy(false);
        setErr(errMsg(e));
        setFailedNet(!!(e && e.net));
      });
    }
    return html`<div class="lk-page">
      <${Brand} sub="設定 1／3：連到雲端" />
      <h1>貼上設定碼</h1>
      <p class="lk-lead">在電腦的卡費管家：<b>設定 → 雲端同步 → 複製設定碼</b>，用 LINE 傳給自己，在 LINE 長按那段訊息「拷貝」，再回來按「貼上」。</p>
      <div class="lk-row"><button class="btn big" onClick=${paste}>貼上</button></div>
      <textarea class="lk-code" rows="3" placeholder="KFS1.……" aria-label="設定碼" value=${code} onInput=${function (e) { setCode(e.target.value); setErr(''); setFailedNet(false); }}></textarea>
      <label class="lk-field"><span>這支手機叫</span>
        <input value=${name} maxlength="20" aria-label="這支手機的名字" onInput=${function (e) { setName(e.target.value); }} /></label>
      <div class="lk-chips">${['iPhone', '手機'].map(function (n) {
        return html`<button key=${n} class=${'chip' + (name === n ? ' on' : '')} onClick=${function () { setName(n); }}>${n}</button>`;
      })}</div>
      <p class="hint">電腦會看到這個名字，例如「iPhone 正在編輯」。</p>
      ${err ? html`<div class="lk-err" role="alert"><${Icon} n="alert" /><span>${err}</span></div>` : null}
      <button class="btn primary big lk-go" disabled=${busy || !code.trim()} onClick=${go}>${busy ? '連線中…' : '連線，下一步'}</button>
      ${failedNet ? html`<button class="lk-link" onClick=${function () {
        var sc = S.parseSetupCode(code, CLOUD_DEV);
        if (!sc) return;
        setup.cloud = { url: sc.url, key: sc.key, devId: S.randomId(18), devName: name.trim() || defaultDevName() };
        show('pin');
      }}>現在沒網路：先存起來，有網路再自動連</button>` : null}
      <button class="lk-link" onClick=${function () { setup.cloud = null; show('pin'); }}>先不連雲端（只用這支手機）</button>
    </div>`;
  }

  function PinStep() {
    var ps = useState(''), first = ps[0], setFirst = ps[1];
    var es = useState(''), err = es[0], setErr = es[1];
    var bs = useState(false), busy = bs[0], setBusy = bs[1];
    var rs = useState(0), reset = rs[0], setReset = rs[1];
    function done(pin) {
      if (!first) {
        if (/^(\d)\1{5}$/.test(pin) || pin === '123456' || pin === '654321') { setErr('這組太好猜了，換一組'); setReset(reset + 1); return; }
        setFirst(pin); setErr(''); return;
      }
      if (pin !== first) { setFirst(''); setErr('兩次不一樣，請重新設定'); setReset(reset + 1); return; }
      setBusy(true);
      makeVault(pin).then(function () {
        setBusy(false);
        show(faceAvail ? 'face' : 'done');
      }, function (e) { setBusy(false); setFirst(''); setErr('存不起來：' + errMsg(e)); });
    }
    return html`<div class="lk-page">
      <${Brand} sub=${'設定 2／3：密碼'} />
      <${PinPad} title=${first ? '再輸入一次' : '設定 6 位數密碼'} sub=${first ? '確認一下剛剛的密碼' : 'Face ID 認不出來的時候用（不要跟手機的解鎖密碼一樣比較好）'}
        error=${err} busy=${busy} reset=${reset + (first ? 100 : 0)} onDone=${done} />
      ${first && !busy ? html`<button class="lk-link" onClick=${function () { setFirst(''); setErr(''); setReset(reset + 1); }}>重新設定</button>` : null}
    </div>`;
  }

  function FaceStep() {
    var bs = useState(false), busy = bs[0], setBusy = bs[1];
    var es = useState(''), err = es[0], setErr = es[1];
    function go() {
      setBusy(true); setErr('');
      enableFace().then(function () { setBusy(false); show('done'); }, function (e) { setBusy(false); setErr(errMsg(e)); });
    }
    return html`<div class="lk-page">
      <${Brand} sub="設定 3／3：Face ID" />
      <div class="lk-face"><${Icon} n="face" /></div>
      <h1>用 Face ID 解鎖</h1>
      <p class="lk-lead">按下面的按鈕，iPhone 會問要不要儲存「通行密鑰」，按「繼續」；有時候要掃兩次臉。</p>
      <p class="lk-lead">之後每次打開，iPhone 會先跳出「登入」視窗（網站寫 github.io，是正常的），按<b>「使用通行密鑰」</b>再掃臉就解鎖。</p>
      ${err ? html`<div class="lk-err" role="alert"><${Icon} n="alert" /><span>${err}</span></div>` : null}
      <button class="btn primary big lk-go" disabled=${busy} onClick=${go}><${Icon} n="face" />${busy ? '設定中…' : '開啟 Face ID'}</button>
      <button class="lk-link" disabled=${busy} onClick=${function () { show('done'); }}>先不要，用密碼就好</button>
    </div>`;
  }

  function Done() {
    var hasCloud = !!setup.cloud;
    return html`<div class="lk-page">
      <${Brand} />
      <div class="lk-face ok"><${Icon} n="check" /></div>
      <h1>設定好了</h1>
      <p class="lk-lead">${hasCloud ? '進去後會自動從雲端下載資料（幾秒鐘）。之後在手機改的，會自動傳到雲端，電腦也看得到。' : '資料只存在這支手機。之後可以在「設定 → 雲端同步」貼設定碼連到雲端。'}</p>
      <p class="hint">切到別的 App 超過 5 分鐘會自動鎖起來（可以在「設定 → 手機安全」改）。</p>
      <button class="btn primary big lk-go" onClick=${function () {
        state = 'unlocked'; V.backedUp = false; show(null); if (app) app.mount();
      }}>開始使用</button>
    </div>`;
  }

  function Unlock(p) {
    var face = V.meta && V.meta.face;
    var bs = useState(''), busy = bs[0], setBusy = bs[1];
    var es = useState(''), err = es[0], setErr = es[1];
    var rs = useState(0), reset = rs[0], setReset = rs[1];
    var ws = useState(waitLeft()), wait = ws[0], setWait = ws[1];
    var tried = useRef(false);
    useEffect(function () {
      if (wait <= 0) return;
      var t = setInterval(function () { var w = waitLeft(); setWait(w); if (w <= 0) { clearInterval(t); setErr(''); } }, 500);
      return function () { clearInterval(t); };
    }, [wait > 0]);
    function viaFace() {
      if (busy || !face) return;
      setBusy('face'); setErr('');
      unlockFace().catch(function (e) { setBusy(''); setErr(errMsg(e)); });
    }
    // 打開、切回來：自動叫 Face ID 一次（不行的話使用者按按鈕）
    useEffect(function () {
      if (!p.autoFace || !face || tried.current || !AUTO_FACE) return;
      tried.current = true;
      setBusy('face');
      unlockFace().catch(function () { setBusy(''); });
    }, [p.autoFace, p.nonce]);
    function viaPin(pin) {
      setBusy('pin'); setErr('');
      unlockPin(pin).catch(function (e) { setBusy(''); setErr(errMsg(e)); setReset(reset + 1); setWait(waitLeft()); });
    }
    return html`<div class="lk-page lk-unlock">
      <${Brand} sub="已經鎖起來" />
      ${face ? html`<button class="btn primary big lk-go lk-facebtn" disabled=${!!busy} onClick=${viaFace}><${Icon} n="face" />${busy === 'face' ? '按「使用通行密鑰」再掃臉' : '用 Face ID 解鎖'}</button>` : null}
      <${PinPad} title=${face ? '或輸入密碼' : '輸入密碼'} error=${wait > 0 ? '錯太多次了，' + Math.ceil(wait / 1000) + ' 秒後可以再試' : err}
        busy=${busy === 'pin'} disabled=${busy === 'face' || wait > 0} reset=${reset} onDone=${viaPin} />
      <button class="lk-link" onClick=${function () { show('forgot'); }}>忘記密碼？</button>
    </div>`;
  }

  function Forgot() {
    return html`<div class="lk-page">
      <${Brand} />
      <h1>忘記密碼</h1>
      <p class="lk-lead">密碼沒辦法查回來（資料是用密碼加密的）。${V.meta && V.meta.face ? '可以先試試 Face ID。' : ''}</p>
      <p class="lk-lead">真的打不開的話，可以<b>清除這支手機的資料</b>，再重新設定：重新貼設定碼，資料會從雲端下載回來。手機上還沒傳到雲端的修改會不見。</p>
      <button class="btn big lk-go danger" onClick=${function () { if (confirmWipeFlag()) wipe(); }}>清除這支手機的資料，重新設定</button>
      <button class="lk-link" onClick=${function () { show('unlock'); }}>回去解鎖</button>
    </div>`;
  }
  var wipeArmed = 0;
  function confirmWipeFlag() {
    // 按兩次才清除（不用跳出瀏覽器的確認視窗）
    if (Date.now() - wipeArmed < 6000) return true;
    wipeArmed = Date.now();
    message('再按一次「清除」才會真的清除');
    return false;
  }

  function Fatal(p) {
    return html`<div class="lk-page">
      <${Brand} />
      <h1>卡費管家打不開</h1>
      <div class="lk-err"><${Icon} n="alert" /><span>${p.error}</span></div>
      <p class="hint">請確認是用 iPhone 的 Safari（或從主畫面的圖示）打開，而且沒有開「無痕瀏覽」。</p>
      <button class="btn big lk-go" onClick=${function () { location.reload(); }}>重新整理</button>
    </div>`;
  }

  /* 解鎖後蓋在畫面上的小視窗：改密碼、Face ID 第 2 次掃臉 */
  function Overlay(p) {
    var o = p.o;
    var bs = useState(false), busy = bs[0], setBusy = bs[1];
    var es = useState(''), err = es[0], setErr = es[1];
    var fs = useState(''), first = fs[0], setFirst = fs[1];
    var rs = useState(0), reset = rs[0], setReset = rs[1];
    if (o.kind === 'face2') {
      return html`<div class="lk-ov"><div class="lk-card">
        <div class="lk-face"><${Icon} n="face" /></div>
        <h2>再掃一次臉，完成設定</h2>
        <p class="hint">iPhone 要再驗證一次，才能用 Face ID 產生解鎖用的金鑰。</p>
        ${err ? html`<div class="lk-err" role="alert"><${Icon} n="alert" /><span>${err}</span></div>` : null}
        <button class="btn primary big lk-go" disabled=${busy} onClick=${function () {
          setBusy(true); setErr('');
          o.go().catch(function (e) { setBusy(false); setErr(errMsg(e)); });
        }}><${Icon} n="face" />${busy ? '按「使用通行密鑰」再掃臉' : '完成 Face ID 設定'}</button>
        <button class="lk-link" disabled=${busy} onClick=${o.cancel}>取消</button>
      </div></div>`;
    }
    if (o.kind === 'pin') {
      return html`<div class="lk-ov"><div class="lk-card">
        <${PinPad} title=${first ? '再輸入一次新密碼' : '輸入新的 6 位數密碼'} error=${err} busy=${busy} reset=${reset + (first ? 100 : 0)}
          onDone=${function (pin) {
            if (!first) {
              if (/^(\d)\1{5}$/.test(pin) || pin === '123456' || pin === '654321') { setErr('這組太好猜了，換一組'); setReset(reset + 1); return; }
              setFirst(pin); setErr(''); return;
            }
            if (pin !== first) { setFirst(''); setErr('兩次不一樣，請重新輸入'); setReset(reset + 1); return; }
            setBusy(true);
            o.save(pin).then(function () { overlay(null); }, function (e) { setBusy(false); setFirst(''); setErr(errMsg(e)); });
          }} />
        <button class="lk-link" disabled=${busy} onClick=${o.cancel}>取消</button>
      </div></div>`;
    }
    return null;
  }

  function Root() {
    var u = uiState;
    var screen = null;
    switch (u.screen) {
      case 'loading': screen = html`<div class="lk-page"><${Brand} /><p class="lk-lead">載入中…</p></div>`; break;
      case 'a2hs': screen = html`<${A2HS} />`; break;
      case 'welcome': screen = html`<${Welcome} />`; break;
      case 'code': screen = html`<${CodeStep} />`; break;
      case 'pin': screen = html`<${PinStep} />`; break;
      case 'face': screen = html`<${FaceStep} />`; break;
      case 'done': screen = html`<${Done} />`; break;
      case 'unlock': screen = html`<${Unlock} autoFace=${!!u.autoFace} nonce=${u.nonce} />`; break;
      case 'forgot': screen = html`<${Forgot} />`; break;
      case 'fatal': screen = html`<${Fatal} error=${u.error} />`; break;
      default: screen = null;
    }
    return html`<div>
      ${screen ? html`<div class="lk-screen" key=${u.screen === 'unlock' ? 'unlock' + u.nonce : u.screen}>${screen}</div>` : null}
      ${ov ? html`<${Overlay} key=${ov.kind + ov.n} o=${ov} />` : null}
      ${banner ? html`<div class=${'lk-banner' + (banner.err ? ' err' : '')} role="status"><span>${banner.text}</span>
        ${banner.action ? html`<button onClick=${banner.action.run}>${banner.action.label}</button>` : null}
        <button class="lk-x" aria-label="關閉" onClick=${function () { banner = null; paint(); }}>✕</button></div>` : null}
    </div>`;
  }
  var nonce = 0;
  function paint() {
    if (!lockEl) return;
    lockEl.classList.toggle('on', !!uiState.screen);
    document.documentElement.classList.toggle('locked', !!uiState.screen);
    render(html`<${Root} />`, lockEl);
  }
  function show(screen, extra) {
    uiState = Object.assign({ screen: screen, nonce: ++nonce }, extra || {});
    paint();
  }
  var ovN = 0;
  function overlay(o) { ov = o ? Object.assign({ n: ++ovN }, o) : null; paint(); }
  var msgTimer = null;
  function message(text, o) {
    banner = Object.assign({ text: text }, o || {});
    paint();
    clearTimeout(msgTimer);
    if (!(o && o.sticky)) msgTimer = setTimeout(function () { banner = null; paint(); }, (o && o.ms) || 4000);
  }

  /* ---------- 清除這支手機的資料 ---------- */
  function wipe() {
    if (state === 'wiping') return Promise.resolve();
    var h = hooks;
    state = 'wiping';
    return withTimeout(Promise.resolve(h && h.beforeLock ? h.beforeLock() : null).catch(noop), 6000).then(function () {
      if (app) { try { app.unmount(); } catch (e) { /* 沒關係 */ } }
      clearSecrets();
      return db().then(function (d) { d.close(); }, noop);
    }).then(function () {
      dbp = null;
      return new Promise(function (res) {
        var rq = indexedDB.deleteDatabase(DB_NAME);
        rq.onsuccess = rq.onerror = rq.onblocked = function () { res(); };
      });
    }).then(function () {
      try { localStorage.removeItem('kafeiCalcPos'); } catch (e) { /* 沒關係 */ }
      if (window.KafeiTheme) window.KafeiTheme.forget();
      location.reload();
    });
  }

  /* ---------- 新版本（Service Worker） ---------- */
  var swReg = null, reloading = false;
  /* 沒網路（或網站下架）也打得開嗎：每次打開都檢查一次，缺的順便補回來。{ ok, total, missing, why } */
  var offline = null;
  function checkOffline() {
    return navigator.serviceWorker.ready.then(function (reg) {
      return new Promise(function (resolve) {
        var ch = new MessageChannel();
        ch.port1.onmessage = function (e) { resolve({ ok: !e.data.missing, total: e.data.total, missing: e.data.missing }); };
        reg.active.postMessage('offline-check', [ch.port2]);
        setTimeout(function () { resolve({ ok: false, why: '檢查沒有回應' }); }, 20000);
      });
    }).then(function (r) { offline = r; return r; }, function (e) { offline = { ok: false, why: errMsg(e) }; return offline; });
  }
  function setupSW() {
    if (!('serviceWorker' in navigator) || qp('nosw') === '1') return;
    if (location.protocol !== 'https:' && !DEV_HOST) return;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      swReg = reg;
      function waiting(w) {
        if (!w || !navigator.serviceWorker.controller) return;
        if (state !== 'unlocked') { w.postMessage('skipWaiting'); return; } // 鎖著：直接換新版
        message('卡費管家有新版本', {
          sticky: true,
          action: {
            label: '更新', run: function () {
              banner = null; paint();
              Promise.resolve(hooks && hooks.beforeLock ? withTimeout(hooks.beforeLock(), 9000) : null).catch(noop).then(function () { w.postMessage('skipWaiting'); });
            }
          }
        });
      }
      if (reg.waiting) waiting(reg.waiting);
      reg.addEventListener('updatefound', function () {
        var w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', function () { if (w.state === 'installed') waiting(w); });
      });
      setInterval(function () { reg.update().catch(noop); }, 6 * 60 * 60 * 1000);
      checkOffline();
    }).catch(function (e) { offline = { ok: false, why: errMsg(e) }; });
    var had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      // 第一次安裝好也會走到這裡：不用重新載入，不然設定到一半會跳回第一頁
      if (!had) { had = true; return; }
      if (reloading || !navigator.serviceWorker.controller) return;
      reloading = true;
      location.reload();
    });
  }

  /* ---------- 開始 ---------- */
  function boot() {
    lockEl = document.getElementById('lock');
    show('loading');
    if (!subtle || !window.isSecureContext) { show('fatal', { error: '這個網址不能加密資料（要用 https 網址打開）' }); return; }
    Promise.all([idbGet('kv', 'meta'), checkFace()]).then(function (r) {
      var meta = r[0];
      if (!meta) {
        state = 'new';
        show(isIOS() && !isStandalone() ? 'a2hs' : 'welcome');
        return;
      }
      V.meta = meta;
      state = 'locked';
      show('unlock', { autoFace: !document.hidden });
    }).catch(function (e) { show('fatal', { error: errMsg(e) }); });
    setupSW();
  }

  window.KafeiPlatform = {
    kind: 'web',
    version: VERSION,
    attach: function (a) {
      app = a;
      if (state === 'boot') boot();
    },
    api: api,
    setHooks: function (h) { hooks = h; },
    lockNow: function () { return lock('button'); },
    offline: function () {
      if (!('serviceWorker' in navigator) || !swReg) return Promise.resolve(offline || { ok: false, why: '這個瀏覽器不支援' });
      return checkOffline();
    },
    getPref: function (k) { return V.meta && V.meta.prefs ? V.meta.prefs[k] || null : null; },
    setPref: function (k, v) {
      if (!V.meta) return;
      V.meta.prefs = V.meta.prefs || {};
      V.meta.prefs[k] = v;
      saveMeta().catch(noop);
    },
    security: {
      info: function () {
        var m = V.meta || {};
        return { face: m.face ? m.face.mode : null, faceSupported: faceApi() && faceAvail, autoLockMin: m.autoLockMin | 0, standalone: isStandalone() };
      },
      enableFace: enableFace,
      disableFace: disableFace,
      changePin: function () {
        return new Promise(function (resolve, reject) {
          overlay({
            kind: 'pin',
            save: function (pin) {
              var salt = rand(16);
              return pinKek(pin, salt, PBKDF2_ITER).then(function (k) { return seal(k, V.raw, 'kafei:key:pin'); }).then(function (box) {
                V.meta.pin = { salt: salt, iter: PBKDF2_ITER, box: box };
                return saveMeta();
              }).then(function () { resolve(true); });
            },
            cancel: function () { overlay(null); resolve(false); }
          });
        });
      },
      setAutoLock: function (min) { V.meta.autoLockMin = min | 0; saveMeta().catch(noop); },
      wipe: wipe
    }
  };
  // 測試用（只在本機）
  if (DEV_HOST) {
    window.kafeiPlatformState = function () {
      return { state: state, screen: uiState.screen, face: V.meta && V.meta.face ? V.meta.face.mode : null, unlocked: !!V.key, overlay: ov ? ov.kind : null, autoLockMin: V.meta ? V.meta.autoLockMin : null, fails: V.meta ? V.meta.fails | 0 : null };
    };
    window.kafeiPlatformTest = { hide: onHide, show: onShow, setHiddenAt: function (t) { hiddenAt = t; } };
  }
})();
