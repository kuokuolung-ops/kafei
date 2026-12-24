/* 卡費管家：畫面 */
(function () {
  'use strict';
  var P = window.htmPreact, M = window.KafeiModel, R = window.KafeiReport, S = window.KafeiSync, C = window.KafeiCalc;
  var html = P.html, render = P.render, useState = P.useState, useEffect = P.useEffect,
    useMemo = P.useMemo, useRef = P.useRef, useCallback = P.useCallback, useLayoutEffect = P.useLayoutEffect || P.useEffect;
  var Calculator = C.makeComponent(P);

  /* 網頁版（iPhone）：platform-web.js 先載入，提供存檔、加密、Face ID 鎖；電腦版沒有這個 */
  var PLAT = window.KafeiPlatform || null;
  var IS_WEB = !!PLAT;
  /* 雲端程式（.gs）的版本：.gs 有改才加。跟程式版本分開，換新版程式不用重新部署雲端 */
  var CLOUD_VER = '1.2.3';
  var DEV_THIS = IS_WEB ? '這支手機' : '這台';

  /* ---------- 連線（token 只放在記憶體與 sessionStorage） ---------- */
  var TOKEN = '';
  if (!IS_WEB) {
    try {
      TOKEN = location.hash.slice(1) || sessionStorage.getItem('kafeiToken') || '';
      if (location.hash) {
        sessionStorage.setItem('kafeiToken', TOKEN);
        history.replaceState(null, '', location.pathname + location.search);
      }
    } catch (e) { TOKEN = location.hash.slice(1); }
  }

  /* 測試用的網址參數只在本機（127.0.0.1）有效：電腦版本來就是本機；網頁版放到 GitHub 後就不理它們 */
  var DEV_HOST = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  var TODAY_OVERRIDE = (function () {
    var m = DEV_HOST && /[?&]today=(\d{4}-\d{2}-\d{2})/.exec(location.search);
    return m ? M.fromIso(m[1]) : null;
  })();
  function today() { return TODAY_OVERRIDE ? new Date(TODAY_OVERRIDE.getTime()) : new Date(); }
  /* 測試用：?syncfast=1 把雲端同步的間隔縮短；?idle=毫秒 改「多久沒動算閒置」 */
  var SYNC_FAST = DEV_HOST && /[?&]syncfast=1/.test(location.search);
  var SYNC_TIMING = SYNC_FAST ? { beat: 1500, poll: 900, pushDelay: 250, pushMax: 1200, connectTimeout: 8000, retry: [700, 1000, 1500], errorRetry: 2000 }
    : IS_WEB ? { pushDelay: 1000, pushMax: 5000 } : null; // 手機：改了很快就傳上去（使用者隨時會切走）
  var IDLE_MS = (function () {
    var m = DEV_HOST && /[?&]idle=(\d+)/.exec(location.search);
    return m ? +m[1] : 5 * 60 * 1000;
  })();
  function verLess(a, b) {
    var x = String(a || '0').split('.'), y = String(b || '0').split('.');
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      var d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0);
      if (d) return d < 0;
    }
    return false;
  }

  function hhmm(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var t = M.pad2(d.getHours()) + ':' + M.pad2(d.getMinutes());
    return M.isoDate(d) === M.isoDate(new Date()) ? t : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + t;
  }
  function noop() {}
  function fmtWhen(iso) {
    var d = iso ? new Date(iso) : null;
    if (!d || isNaN(d)) return '';
    return d.getFullYear() + '/' + M.pad2(d.getMonth() + 1) + '/' + M.pad2(d.getDate()) + ' ' + M.pad2(d.getHours()) + ':' + M.pad2(d.getMinutes());
  }
  function kb(n) { return n < 1024 ? n + ' B' : (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB'; }

  function api(path, body, raw) {
    if (PLAT) return Promise.resolve().then(function () { return PLAT.api(path, raw != null ? JSON.parse(raw) : (body || {})); });
    return fetch('/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kafei-Token': TOKEN },
      body: raw != null ? raw : JSON.stringify(body || {})
    }).then(function (r) {
      if (r.status === 403) throw new Error('連線驗證失敗，請把卡費管家關掉重開');
      if (!r.ok) throw new Error('連線失敗（' + r.status + '）');
      return r.json();
    });
  }

  /* 報告 PDF 用的字型（電腦裡的微軟正黑體，由程式讀出來） */
  function getFont(bold) {
    return fetch('/api/font', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kafei-Token': TOKEN },
      body: JSON.stringify({ bold: !!bold })
    }).then(function (r) {
      if (!r.ok) throw new Error('連線失敗（' + r.status + '）');
      var ct = r.headers.get('Content-Type') || '';
      if (ct.indexOf('application/json') === 0) return r.json().then(function (j) { throw new Error(j.error || '找不到字型'); });
      return r.arrayBuffer();
    });
  }

  /* ---------- 小圖示 ---------- */
  var ICONS = {
    left: '<path d="M15 18l-6-6 6-6"/>',
    right: '<path d="M9 18l6-6-6-6"/>',
    report: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
    pdf: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8 15h1.5a1.5 1.5 0 0 0 0-3H8v5"/>',
    up: '<path d="M18 15l-6-6-6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    close: '<path d="M18 6L6 18M6 6l12 12"/>',
    cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.9 9.6 4.5 4.5 0 0 1 17.5 18.5z"/>',
    cloudOff: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.9 9.6 4.5 4.5 0 0 1 17.5 18.5z"/><path d="M4 4l16 16"/>',
    calc: '<rect x="5" y="2.5" width="14" height="19" rx="2.2"/><path d="M8.5 6.8h7"/><path d="M8.6 11h.01M12 11h.01M15.4 11h.01M8.6 14.5h.01M12 14.5h.01M15.4 14.5h.01M8.6 18h.01M12 18h3.4"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.7-4.3M4 3.5V8h4.5"/><path d="M4 13a8 8 0 0 0 14.7 4.3M20 20.5V16h-4.5"/>',
    phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.2"/><path d="M11 18.3h2"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 1 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 1 0 5.7 5.7l1-1"/>',
    alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
    history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5"/><path d="M12 7.5V12l3 2"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10.5" rx="2.2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    share: '<path d="M12 3v12"/><path d="M7.5 7.5L12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
    download: '<path d="M12 3v12"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19h14"/>',
    upload: '<path d="M12 15V3"/><path d="M7.5 7.5L12 3l4.5 4.5"/><path d="M5 19h14"/>',
    face: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1"/><path d="M9.5 15.5a3.5 3.5 0 0 0 5 0"/>',
    shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.3-7.5 9.5-4.3-1.2-7.5-4.9-7.5-9.5V6z"/><path d="M9 12l2 2 4-4"/>'
  };
  function Icon(props) {
    return html`<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: ICONS[props.n] }}></svg>`;
  }

  var fmt = M.fmt;

  /* ---------- 手機排版 ---------- */
  /* 窄螢幕（手機直拿，或橫拿時高度很矮）用手機排版；電腦版視窗拉很窄也一樣 */
  var NARROW_Q = '(max-width: 640px), (max-height: 500px) and (pointer: coarse)';
  function isNarrowNow() { return !!(window.matchMedia && window.matchMedia(NARROW_Q).matches); }
  function useNarrow() {
    var s = useState(isNarrowNow), v = s[0], setV = s[1];
    useEffect(function () {
      if (!window.matchMedia) return;
      var mq = window.matchMedia(NARROW_Q);
      var fn = function () { setV(mq.matches); };
      if (mq.addEventListener) mq.addEventListener('change', fn); else mq.addListener(fn);
      fn();
      return function () { if (mq.removeEventListener) mq.removeEventListener('change', fn); else mq.removeListener(fn); };
    }, []);
    return v;
  }
  /* 整個畫面共用：現在是不是手機排版、計算機有沒有開（金額欄要不要叫出手機鍵盤） */
  var UI = P.createContext({ narrow: false, calcOpen: false });
  function useUI() { return P.useContext(UI); }

  /* 手機：打開的面板（卡片明細、對話框）可以用「返回」手勢關掉
   * 每個打開的面板在瀏覽紀錄放一筆；按「返回」關最上面那個。用按鈕關掉時把那筆退掉（history.go），
   * 退的動作還沒完成前不放新的（不然很快開、關、再開時，紀錄會對不上，返回就跳出卡費管家）。 */
  var panels = [], backReq = 0, backTimer = null, awaitingPop = false;
  function syncPanels() {
    if (awaitingPop || backReq) return;
    panels.forEach(function (e) {
      if (e.pushed || e.done) return;
      e.pushed = true;
      try { history.pushState({ kafeiPanel: 1 }, ''); } catch (x) { /* 不支援就算了 */ }
    });
  }
  function requestBack() {
    backReq++;
    if (backTimer) return;
    backTimer = setTimeout(function () {
      var n = backReq;
      backReq = 0; backTimer = null;
      awaitingPop = true;
      try { history.go(-n); } catch (x) { awaitingPop = false; }
      setTimeout(function () { if (awaitingPop) { awaitingPop = false; syncPanels(); } }, 1500); // 保險：沒收到就當作退好了
    }, 0);
  }
  window.addEventListener('popstate', function () {
    if (awaitingPop) { awaitingPop = false; syncPanels(); return; }
    for (var i = panels.length - 1; i >= 0; i--) {
      var e = panels[i];
      if (e.pushed && !e.done) { e.done = true; panels.splice(i, 1); e.close(); return; }
    }
  });
  function useBackClose(active, onClose) {
    var ref = useRef(onClose);
    ref.current = onClose;
    // 畫面一出來就要放好紀錄（useLayoutEffect）：不然很快按「返回」時紀錄還沒放，會直接跳出卡費管家
    useLayoutEffect(function () {
      if (!active) return;
      var entry = { done: false, pushed: false, close: function () { ref.current(); } };
      panels.push(entry);
      syncPanels();
      return function () {
        if (entry.done) return; // 是按「返回」關的，紀錄已經退了
        entry.done = true;
        var i = panels.indexOf(entry);
        if (i >= 0) panels.splice(i, 1);
        if (entry.pushed) requestBack();
      };
    }, [active]);
  }

  /* Esc 一次只關最上面那一個（確認視窗開著時，不要連後面的設定一起關掉） */
  var escs = [];
  window.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || e.defaultPrevented || !escs.length) return;
    e.preventDefault();
    escs[escs.length - 1].current();
  });
  function useEscClose(onClose, off) {
    var ref = useRef(onClose);
    ref.current = onClose;
    useLayoutEffect(function () {
      if (off) return;
      escs.push(ref);
      return function () { escs = escs.filter(function (r) { return r !== ref; }); };
    }, []);
  }

  /* ---------- 共用元件 ---------- */
  function AmountInput(p) {
    var ui = useUI();
    var st = useState(null), text = st[0], setText = st[1];
    var shown = text != null ? text : (M.isNum(p.value) ? fmt(p.value) : '');
    var parsed = text != null ? M.parseAmount(text) : null;
    var bad = text != null && typeof parsed === 'number' && isNaN(parsed);
    /* 點進來先全選，直接打就換掉。電腦忙的時候，全選可能排在前幾個字後面才做，8315 會變成 15：
     * 所以一開始打字就馬上全選，已經打了就不再選 */
    var fresh = useRef(false);
    function selectNow(t) { if (!fresh.current) return; fresh.current = false; try { t.select(); } catch (x) { /* 沒關係 */ } }
    // 手機開著計算機時，點金額欄不要跳出鍵盤（用計算機「帶入」）
    return html`<input class=${'amt ' + (p.cls || '') + (bad ? ' bad' : '')} inputmode=${ui.narrow && ui.calcOpen ? 'none' : 'decimal'} autocomplete="off"
      value=${shown} placeholder=${p.placeholder || ''} aria-label=${p.label || ''} disabled=${p.disabled}
      ref=${p.inputRef}
      onFocus=${function (e) { setText(M.isNum(p.value) ? String(p.value) : ''); var t = e.target; fresh.current = true; setTimeout(function () { selectNow(t); }, 0); }}
      onBeforeInput=${function (e) { selectNow(e.target); }}
      onInput=${function (e) {
        fresh.current = false;
        var t = e.target.value; setText(t);
        var v = M.parseAmount(t);
        if (v === null) p.onChange(null); else if (!isNaN(v)) p.onChange(v);
      }}
      onBlur=${function () { setText(null); }}
      onKeyDown=${function (e) {
        if (e.key === 'Enter') { e.preventDefault(); if (p.onEnter) p.onEnter(); else e.target.blur(); return; }
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) selectNow(e.target);
      }} />`;
  }

  function Modal(p) {
    var ui = useUI();
    useBackClose(ui.narrow && !p.noBack, p.onClose);
    useEscClose(p.onClose, p.noEsc);
    return html`<div class="overlay" onMouseDown=${function (e) { if (e.target === e.currentTarget) p.onClose(); }}>
      <div class=${'modal ' + (p.cls || '')} role="dialog" aria-label=${p.title}>
        <div class="modal-head"><h2>${p.title}</h2>${p.head}
          <button class="btn ghost icon" title="關閉（Esc）" onClick=${p.onClose}><${Icon} n="close" /></button></div>
        ${p.tabs}
        <div class="modal-body">${p.children}</div>
        ${p.foot && html`<div class="modal-foot">${p.foot}</div>`}
      </div></div>`;
  }

  function Confirm(p) {
    return html`<${Modal} title=${p.title || '確認'} cls="narrow" onClose=${p.onCancel}
      foot=${html`<button class="btn" onClick=${p.onCancel}>取消</button>
        <button class=${'btn ' + (p.danger ? 'danger' : 'primary')} onClick=${p.onOk}>${p.okText || '確定'}</button>`}>
      <p style="margin:.2rem 0;white-space:pre-line">${p.msg}</p></${Modal}>`;
  }

  var statusText = M.statusText;
  /* 還沒填帳單的卡：只說離扣款日多久 */
  function dueText(r, now) { var d = M.daysFrom(now, r.due); return d === 0 ? '今天扣款' : d > 14 ? '' : d + ' 天後扣款'; }
  function rowText(r, now) { return !r.calc.hasBill || r.status === 'upcoming' ? dueText(r, now) : statusText(r, now); }

  /* ---------- 上方列 ---------- */
  function TopBar(p) {
    var st = useState(false), open = st[0], setOpen = st[1];
    var ref = useRef(null);
    useEffect(function () {
      if (!open) return;
      function onDoc(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }
      document.addEventListener('pointerdown', onDoc);
      return function () { document.removeEventListener('pointerdown', onDoc); };
    }, [open]);
    var keys = Object.keys(p.data.months).sort().reverse();
    var groups = [];
    keys.forEach(function (k) {
      var y = M.rocYear(k);
      if (!groups.length || groups[groups.length - 1].y !== y) groups.push({ y: y, ks: [] });
      groups[groups.length - 1].ks.push(k);
    });
    var latest = keys[0];
    var nextNew = latest ? M.addMonths(latest, 1) : p.k;
    var s = p.save;
    var saveText = s.state === 'saving' ? '儲存中…' : s.state === 'error' ? '⚠ 存檔失敗，點這裡重試' :
      s.state === 'dirty' ? '準備存檔…' : s.at ? '已存檔 ' + s.at : '';
    var chip = cloudChip(p.sync || { mode: 'off' });
    var chipBtn = chip ? html`<button class=${'cloud-chip ' + chip.cls} title=${chip.title} onClick=${function () { p.open('settings:cloud'); }}>
        <${Icon} n=${chip.icon} /><span>${p.narrow ? chip.short || chip.text : chip.text}</span></button>` : null;
    var addBtn = html`<button class="btn primary add-btn" title="記一筆（F4）" disabled=${p.addOff} onClick=${p.openAdd}><${Icon} n="plus" />記一筆</button>`;
    var nav = html`<nav class="month-nav" ref=${ref}>
        <button class="btn ghost icon" title="上個月" aria-label="上個月" onClick=${function () { p.go(M.addMonths(p.k, -1)); }}><${Icon} n="left" /></button>
        <button class="month-label" onClick=${function () { setOpen(!open); }} aria-haspopup="true" aria-expanded=${open}>
          ${p.narrow ? M.monthLabel(p.k).replace(' 年 ', '年').replace(' 月', '月') : M.monthLabel(p.k)}<span class="caret">▼</span></button>
        <button class="btn ghost icon" title="下個月" aria-label="下個月" onClick=${function () { p.go(M.addMonths(p.k, 1)); }}><${Icon} n="right" /></button>
        ${open && html`<div class="popover">
          ${groups.map(function (g) {
            return html`<div key=${g.y}><div class="year">${g.y} 年</div>
              ${g.ks.map(function (k) {
                var mc = M.monthCalc(p.data, k, p.now);
                return html`<button key=${k} class=${k === p.k ? 'on' : ''} onClick=${function () { setOpen(false); p.go(k); }}>
                  <span>${M.parseKey(k).m} 月</span><small>要繳 ${fmt(mc.need)}</small></button>`;
              })}</div>`;
          })}
          <div class="sep"></div>
          <button onClick=${function () { setOpen(false); p.go(nextNew); }}><span>＋ ${M.monthLabel(nextNew)}</span><small>建立新月份</small></button>
        </div>`}
      </nav>`;
    if (p.narrow) {
      // 手機：上面只放月份、雲端狀態、鎖；其他按鈕在下面那一排
      return html`<header class="top phone">
        ${nav}
        <div class="spacer"></div>
        ${chipBtn}
        ${PLAT && PLAT.lockNow ? html`<button class="btn ghost icon lock-btn" title="鎖起來" aria-label="鎖起來" onClick=${function () { PLAT.lockNow(); }}><${Icon} n="lock" /></button>` : null}
      </header>`;
    }
    return html`<header class="top">
      <div class="brand"><img src="icon.svg" alt="" /><span>卡費管家</span></div>
      ${nav}
      <div class="spacer"></div>
      <span class=${'save-state ' + (s.state === 'error' ? 'err' : s.state === 'saving' || s.state === 'dirty' ? 'saving' : '')}
        onClick=${s.state === 'error' ? p.retrySave : null} title=${s.err || ''}>${saveText}</span>
      ${chipBtn}
      ${addBtn}
      ${PLAT && PLAT.lockNow ? html`<button class="btn" title="鎖起來" onClick=${function () { PLAT.lockNow(); }}><${Icon} n="lock" />鎖</button>` : null}
      <button class=${'btn' + (p.calcOpen ? ' on' : '')} title="計算機（F2）" aria-pressed=${!!p.calcOpen} onClick=${p.toggleCalc}><${Icon} n="calc" /><span class="nb2">計算機</span></button>
      <button class="btn" title=${p.data.settings.spouseName + '的報告'} disabled=${!p.monthExists} onClick=${function () { p.open('report'); }}><${Icon} n="report" /><span><span class="nb">${p.data.settings.spouseName}的</span><span class="nb3">報告</span></span></button>
      <button class="btn" title="年度" onClick=${function () { p.open('year'); }}><${Icon} n="cal" /><span class="nb3">年度</span></button>
      <button class="btn" title="設定" onClick=${function () { p.open('settings'); }}><${Icon} n="gear" /><span class="nb3">設定</span></button>
    </header>`;
  }

  /* 手機：下面那一排按鈕 */
  function BottomBar(p) {
    return html`<nav class="bottom-bar" aria-label="功能">
      <button disabled=${!p.monthExists} aria-label=${p.data.settings.spouseName + '的報告'} onClick=${function () { p.open('report'); }}><${Icon} n="report" /><span>報告</span></button>
      <button class=${p.calcOpen ? 'on' : ''} aria-pressed=${!!p.calcOpen} onClick=${p.toggleCalc}><${Icon} n="calc" /><span>計算機</span></button>
      <button class="add" disabled=${p.addOff} onClick=${p.openAdd}><${Icon} n="plus" /><span>記一筆</span></button>
      <button onClick=${function () { p.open('year'); }}><${Icon} n="cal" /><span>年度</span></button>
      <button onClick=${function () { p.open('settings'); }}><${Icon} n="gear" /><span>設定</span></button>
    </nav>`;
  }

  function cloudChip(st) {
    switch (st.mode) {
      case 'connecting': return { cls: 'busy', icon: 'cloud', text: '同步中…', title: '正在跟雲端同步' };
      case 'editing':
        return st.pushing || st.pending ? { cls: 'busy', icon: 'cloud', text: '上傳中…', title: '正在把修改傳到雲端' }
          : { cls: 'ok', icon: 'cloud', text: '已同步' + (st.lastOkAt ? ' ' + hhmm(st.lastOkAt) : ''), short: '已同步', title: DEV_THIS + '可以編輯，修改會自動傳到雲端' };
      case 'readonly': return { cls: 'ro', icon: 'eye', text: '只能看', title: '另一台正在編輯' };
      case 'offline': return { cls: 'warn', icon: 'cloudOff', text: st.pending ? '離線，還沒上傳' : '離線', short: '離線', title: (st.error || '連不上雲端') + '。改的資料會先存在' + DEV_THIS + '，連上網路後自動上傳' };
      case 'error': return { cls: 'err', icon: 'alert', text: '雲端有問題', short: '有問題', title: st.error || '' };
      case 'conflict': return { cls: 'warn', icon: 'alert', text: '等你選擇', title: '兩邊的資料不一樣，請選要用哪一份' };
      default: return null;
    }
  }

  /* 只能看、同步中、有問題時，在上方列下面提醒 */
  function SyncBanner(p) {
    var st = p.sync, ui = useUI();
    if (st.mode === 'readonly') {
      var l = st.lock || {};
      if (ui.narrow) {
        return html`<div class="sync-banner ro slim" role="status"><div><b>現在只能看</b>，「${l.devName || '另一台電腦'}」正在編輯${p.waiting ? html`<br /><b>剛記的 ${p.waiting} 筆</b>先留在這支手機，接手編輯就會加進去` : null}</div>
          <button class="btn primary" onClick=${p.takeover}>接手編輯</button></div>`;
      }
      return html`<div class="sync-banner ro" role="status"><${Icon} n="eye" />
        <div><b>${DEV_THIS}現在只能看</b>：「${l.devName || '另一台電腦'}」正在編輯${l.beat ? '（最後連線 ' + hhmm(l.beat) + '）' : ''}。要在${DEV_THIS}改，請按「接手編輯」。${p.waiting ? html`<br /><b>剛記的 ${p.waiting} 筆</b>先留在${DEV_THIS}，接手編輯就會加進去。` : null}</div>
        <button class="btn primary" onClick=${p.takeover}>接手編輯</button></div>`;
    }
    if (st.mode === 'error') {
      return html`<div class="sync-banner err" role="alert"><${Icon} n="alert" />
        <div><b>雲端同步有問題</b>：${st.error}<br /><small>${DEV_THIS}照樣可以改，資料先存在${DEV_THIS}。</small></div>
        <button class="btn" onClick=${p.openCloud}>看雲端設定</button></div>`;
    }
    return null;
  }

  /* ---------- 這個月的總數 ---------- */
  /* 主角是「我要準備多少」（我出的卡費＋我付的固定支出）；其他的當說明 */
  function Summary(p) {
    var mc = p.mc, sp = p.data.settings.spouseName, me = p.data.settings.meName;
    var n = mc.next, nd = n ? M.daysFrom(p.now, n.due) : 0;
    var nextCls = !n ? '' : nd < 0 ? ' late' : nd <= 3 ? ' soon' : '';
    var left = mc.billCount - mc.paidCount;
    var done = mc.billCount > 0 && !left && mc.fixedPaid === mc.fixedCount && !mc.waiting.length;
    var old = M.leftUnpaid(p.data, p.k, p.now), oldKs = old.map(function (x) { return x.k; }).filter(function (x, i, l) { return l.indexOf(x) === i; });
    return html`<section class="sum">
      <div class="sum-main">
        <h2 class="sum-lab">${me}${done ? '總共出' : '要準備'}${mc.est ? html`<span class="est">暫估</span>` : null}</h2>
        <div class="big">${fmt(mc.me + mc.fixedMe)}<span class="yen">元</span></div>
        <div class="sum-sub">${mc.fixedMe ? '卡費 ' + fmt(mc.me) + ' ＋ 固定支出 ' + fmt(mc.fixedMe) : '都是卡費，這個月沒有' + me + '付的固定支出'}</div>
      </div>
      <dl class="sum-side">
        <div class="s-wife"><dt>${sp}出</dt><dd class="big">${fmt(mc.wife + mc.fixedWife)}</dd>
          ${mc.fixedWife ? html`<dd class="s-sub">${p.narrow ? '含' : '卡費 ' + fmt(mc.wife) + ' ＋ '}固定支出 ${fmt(mc.fixedWife)}</dd>` : null}</div>
        <div class="s-all"><dt>全部卡費</dt><dd class="big">${fmt(mc.need)}</dd>
          ${mc.ded && !p.narrow ? html`<dd class="s-sub">帳單 ${fmt(mc.bill)} − 扣抵 ${fmt(mc.ded)}</dd>` : null}</div>
      </dl>
      <p class=${'sum-next' + nextCls}>${n
        ? html`下一筆 <b>${p.narrow ? '' : M.fmtMD(n.due) + '（' + M.WEEK[n.due.getDay()] + '）'}${n.card.name} ${fmt(n.need)}</b>，${nd < 0 ? '過了扣款日 ' + (-nd) + ' 天' : nd === 0 ? '今天扣款' : '還有 ' + nd + ' 天'}${left > 1 ? html`<span class="left-n">${p.narrow ? '剩 ' + left + ' 張' : '總共還有 ' + left + ' 張沒繳'}</span>` : null}`
        : mc.billCount ? '這個月的卡費都繳完了' : '這個月還沒有帳單'}</p>
      ${old.length ? html`<p class="sum-old" onClick=${function () { p.go(oldKs[0]); }}><span>${oldKs.map(function (kk, i) {
        return html`${i ? '；' : ''}<b>${M.parseKey(kk).m} 月的${old.filter(function (x) { return x.k === kk; }).map(function (x) { return x.name; }).join('、')}</b>`;
      })}過了扣款日，還沒標已繳</span><a class="go" href="#" onClick=${function (e) { e.preventDefault(); }}>去 ${M.parseKey(oldKs[0]).m} 月看</a></p>` : null}
      ${mc.waiting.length ? html`<p class="sum-est">${mc.waiting.join('、')}的帳單還沒填${mc.est ? '，先用記下來的明細估' : ''}</p>` : null}
    </section>`;
  }

  /* ---------- 帳本：卡片、固定支出 ---------- */
  /* 已繳就像蓋了日期章；再點一下就取消 */
  function PaidBtn(p) {
    var d = p.paid ? M.fromIso(p.paidAt) : null;
    return html`<button class=${'paid-btn' + (p.paid ? ' on' : '')} disabled=${p.disabled} aria-pressed=${!!p.paid}
      title=${p.paid ? '點一下取消已繳' : '繳了就點一下'} onClick=${function (e) { e.stopPropagation(); p.onClick(); }}>
      ${p.paid ? html`<b>已繳</b>${d ? html`<small>${M.fmtMD(d)}</small>` : null}` : '標已繳'}</button>`;
  }

  function CardRow(p) {
    var r = p.r, c = r.calc, sp = p.spouse, paid = !!(r.cm && r.cm.paid);
    return html`<li class=${'card-row st-' + r.status + (p.sel ? ' sel' : '')}
        onClick=${p.onSelect} tabindex="0" onKeyDown=${function (e) { if (e.key === 'Enter' && e.target === e.currentTarget) p.onSelect(); }}>
      <div class="r-date" title=${'每月 ' + r.card.debitDay + ' 日扣款'}><b>${M.fmtMD(r.due)}</b><small>${M.fmtWeek(r.due)}</small></div>
      <div class="r-name"><span class="r-id"><i class="cc" style=${'background:' + r.card.color}></i><span class="nm">${r.card.name}</span></span>
        ${paid ? null : html`<span class="st-text">${rowText(r, p.now)}</span>`}
        ${c.ded ? html`<span class="ded">扣抵 ${fmt(c.ded)}</span>` : null}</div>
      ${c.hasBill ? html`<div class="row-split">
          <span class="w"><em>${sp}</em><b>${fmt(c.wife)}</b></span>
          <span class="m"><em>${p.me}</em><b>${fmt(c.me)}</b></span></div>
        <div class="row-amount">${c.est ? html`<small class="est">暫估</small>` : null}<b>${fmt(c.need)}</b></div>
        <${PaidBtn} paid=${paid} paidAt=${r.cm && r.cm.paidAt} onClick=${p.onPaid} />`
        : html`<button class="btn small r-fill" onClick=${function (e) { e.stopPropagation(); p.onFill(); }}>填帳單</button>`}
    </li>`;
  }

  function FixedRow(p) {
    var f = p.item, e = p.entry;
    var who = f.payer === 'wife' ? p.spouse + '付' : f.payer === 'half' ? '各付一半' : p.me + '付';
    return html`<li class=${'fixed-row' + (e.include ? '' : ' off')}>
      <label class="f-name"><input type="checkbox" checked=${e.include} onChange=${function (ev) { p.onChange({ include: ev.target.checked }); }} />
        <span>${f.name}<span class=${'f-meta ' + f.payer}>${M.FREQ_LABEL[f.freq]}，${who}${e.include ? '' : '（這個月不用繳）'}</span></span></label>
      <${AmountInput} value=${e.amount} disabled=${!e.include} label=${f.name + '金額'} onChange=${function (v) { p.onChange({ amount: v }); }} />
      <${PaidBtn} paid=${e.paid} paidAt=${e.paidAt} disabled=${!e.include} onClick=${function () { p.onChange({ paid: !e.paid, paidAt: !e.paid ? M.isoDate(p.now) : null }); }} />
    </li>`;
  }

  /* ---------- 卡片明細 ---------- */
  function CardDetail(p) {
    var r = p.r, card = r.card, cm = r.cm || M.newCardMonth(card), c = r.calc;
    var sp = p.data.settings.spouseName, me = p.data.settings.meName, ui = useUI();
    var fs = useState(null), focusId = fs[0], setFocusId = fs[1];
    var refs = useRef({}), billRef = useRef(null);
    // 按「填帳單」進來的：游標直接放在帳單金額
    useLayoutEffect(function () {
      if (p.focusBill && billRef.current) { billRef.current.focus(); if (p.onFocused) p.onFocused(); }
    }, [p.focusBill]);
    useEffect(function () {
      if (focusId && refs.current[focusId]) { refs.current[focusId].focus(); setFocusId(null); }
    }, [focusId]);
    // 這個月還沒有這張卡的資料（例如月份建立後才新增的卡）：先建一筆空的，扣抵、明細的編號才會固定
    useEffect(function () {
      if (!r.cm && !p.ro) p.updateCard(card, function () {});
    }, [card.id, p.ro]);

    function setCM(fn) { p.updateCard(card, fn); }
    function addItem(split) {
      var id = M.uid('i');
      setCM(function (x) { x.items.push({ id: id, name: '', amount: null, split: split || 'half', note: '' }); });
      setFocusId(id);
    }
    function addDed() {
      var id = M.uid('d');
      setCM(function (x) { x.deductions.push({ id: id, label: '預繳', amount: null, note: '' }); });
    }
    var note = M.noteParts(cm.note);
    var noItems = !cm.items.some(function (it) { return M.isNum(it.amount); });
    var itemSum = Math.round(cm.items.reduce(function (t, it) { return t + (M.isNum(it.amount) ? it.amount : 0); }, 0) * 100) / 100;
    var calcText = c.manual
      ? (noItems ? '沒有列明細，直接填的金額' : c.wife !== c.wifeAuto ? '已手動調整（照算 ' + fmt(c.wifeCalc) + '）' : '手動輸入（跟照算一樣）')
      : (c.wifeCalc !== c.wifeAuto ? '照算 ' + fmt(c.wifeCalc) + '，去掉小數' : '照明細自動算');

    return html`<div class="detail">
      <div class="detail-head">
        <div style="flex:1;min-width:0">
          <div class="detail-title"><i class="cc" style=${'background:' + card.color}></i>${card.name}</div>
          <div class="detail-sub">${M.fmtMD(r.due)}（${M.WEEK[r.due.getDay()]}）扣款${cm.paid ? '' : !c.hasBill && M.daysFrom(p.now, r.due) >= 0 ? '，帳單還沒填' : '，' + statusText(r, p.now)}</div>
        </div>
        <${PaidBtn} paid=${cm.paid} paidAt=${cm.paidAt} onClick=${p.onPaid} />
      </div>

      <div class="block">
        <label class="field"><span>帳單金額</span>
          <${AmountInput} value=${cm.bill} placeholder="帳單上的金額" label="帳單金額" inputRef=${billRef} onChange=${function (v) { setCM(function (x) { x.bill = v; }); }} /></label>
        ${cm.deductions.map(function (d) {
          return html`<div class="ded-row" key=${d.id}>
            <input list="ded-presets" value=${d.label} aria-label="扣抵名稱" onInput=${function (e) { var v = e.target.value; setCM(function (x) { var t = x.deductions.find(function (q) { return q.id === d.id; }); if (t) t.label = v; }); }} />
            <${AmountInput} value=${d.amount} label="扣抵金額" placeholder="金額" onChange=${function (v) { setCM(function (x) { var t = x.deductions.find(function (q) { return q.id === d.id; }); if (t) t.amount = v; }); }} />
            <input value=${d.note} placeholder="備註（例：剩 8 期）" aria-label="扣抵備註" onInput=${function (e) { var v = e.target.value; setCM(function (x) { var t = x.deductions.find(function (q) { return q.id === d.id; }); if (t) t.note = v; }); }} />
            <button class="x-btn" title="刪掉這筆扣抵" aria-label="刪掉這筆扣抵" onClick=${function () { p.removeEntry(card, 'deductions', d.id, '扣抵「' + (d.label || '') + '」'); }}>✕</button>
          </div>`;
        })}
        <datalist id="ded-presets">${M.DEDUCTION_PRESETS.map(function (s) { return html`<option value=${s} />`; })}</datalist>
        <button class="link-btn" onClick=${addDed}>＋ 加扣抵（分期預備款、預繳…）</button>
        <div class="need-line"><span>這期要繳</span><b>${fmt(c.need)}</b>${c.est ? html`<span class="est">暫估</span>` : null}
          ${c.est ? html`<small>帳單還沒填，先用${noItems ? sp + '的金額' : '明細合計'}估</small>` : null}
          ${c.ded ? html`<small>＝ 帳單 ${fmt(c.bill)} − 扣抵 ${fmt(c.ded)}</small>` : null}
          ${!c.billSet && c.dedPlan ? html`<small>（填了帳單金額才會扣掉上面的 ${fmt(c.dedPlan)}）</small>` : null}</div>
      </div>

      <div class="block">
        <div class="block-head"><h3>明細</h3><small>只要列跟${sp}有關的；沒列的都算${me}的</small></div>
        ${cm.items.length ? html`<div class="items"><div class="items-head">
            <span>品項</span><span class="num">金額</span><span>算誰的</span><span class="h-note">備註</span><span></span></div>
          ${cm.items.map(function (it, idx) {
            function set(fn) { setCM(function (x) { var t = x.items.find(function (q) { return q.id === it.id; }); if (t) fn(t); }); }
            var last = idx === cm.items.length - 1;
            return html`<div class="item-row" key=${it.id}>
              <input class="c-name" value=${it.name} placeholder="品項" aria-label="品項"
                ref=${function (el) { if (el) refs.current[it.id] = el; }}
                onInput=${function (e) { var v = e.target.value; set(function (t) { t.name = v; }); }} />
              <div class="c-amt"><${AmountInput} value=${it.amount} label=${it.name ? it.name + '的金額' : '明細金額'} placeholder="0"
                onChange=${function (v) { set(function (t) { t.amount = v; }); }}
                onEnter=${last ? function () { addItem(it.split); } : null} /></div>
              <div class="seg c-seg" role="group" aria-label="算誰的">
                ${[['half', '對半'], ['wife', sp], ['me', me]].map(function (o) {
                  return html`<button key=${o[0]} class=${o[0] + (it.split === o[0] ? ' on' : '')} aria-pressed=${it.split === o[0]}
                    onClick=${function () { set(function (t) { t.split = o[0]; }); }}>${o[1]}</button>`;
                })}</div>
              <input class="c-note" value=${it.note} placeholder="備註" aria-label="備註" onInput=${function (e) { var v = e.target.value; set(function (t) { t.note = v; }); }} />
              <button class="x-btn c-x" title="刪掉這筆" aria-label="刪掉這筆" onClick=${function () { p.removeEntry(card, 'items', it.id, '「' + (it.name || '這筆') + '」'); }}>✕</button>
            </div>`;
          })}</div>` : html`<div class="items-empty">還沒有明細。按下面的按鈕新增${ui.narrow ? '' : '；金額欄按 Enter 會自動多一列'}。</div>`}
        <div style="display:flex;gap:.5rem;flex-wrap:wrap">
          <button class="btn small" onClick=${function () { addItem('half'); }}><${Icon} n="plus" />新增一筆（對半）</button>
          <button class="btn small" onClick=${function () { addItem('wife'); }}><${Icon} n="plus" />${sp}自己的</button>
        </div>
        <div class="items-sum">
          <span>共同 <b>${fmt(c.shared)}</b> ÷ 2 ＝ <b>${fmt(c.half)}</b></span>
          <span>${sp}自己的 <b>${fmt(c.wifeOwn)}</b></span>
          <span class="w">照算 <b>${fmt(c.wifeCalc)}</b></span>
        </div>
        ${c.billSet && itemSum > c.bill ? html`<p class="check" role="status">明細加起來 ${fmt(itemSum)}，比帳單多 ${fmt(itemSum - c.bill)}。看一下帳單有沒有少打數字，或有明細該記到別的月份</p>`
          : c.billSet && c.me < 0 ? html`<p class="check" role="status">${sp}出的比這期要繳多 ${fmt(-c.me)}，看一下金額</p>` : null}
      </div>

      <div class="block">
        <div class="share">
          <span class="lbl w">${sp}這張卡出</span>
          <div class="wife-in">
            <${AmountInput} value=${c.wife} label=${sp + '這張卡出'} onChange=${function (v) { setCM(function (x) { x.wifeManual = v; }); }} />
            <button class="btn small" onClick=${function () { setCM(function (x) { x.wifeManual = null; }); }} title="照明細算（去掉小數）">照算</button>
            <button class="btn small" onClick=${function () { setCM(function (x) { x.wifeManual = M.roundDownTo(c.wifeCalc, 10); }); }}>抓整十</button>
            <button class="btn small" onClick=${function () { setCM(function (x) { x.wifeManual = M.roundDownTo(c.wifeCalc, 100); }); }}>抓整百</button>
          </div>
          <span class=${'calc-note' + (c.manual && c.wife !== c.wifeAuto && !noItems ? ' manual' : '')}>${calcText}</span>
          <span class="lbl m">${me}這張卡出</span>
          <span class="me-out">${fmt(c.me)}<small>＝ 這期要繳 − ${sp}</small></span>
        </div>
      </div>

      <div class="block">
        <div class="paid-line">
          <label class="paid-line"><span style="font-weight:700;color:var(--ink-2)">已繳日期</span>
            <input type="date" value=${cm.paidAt || ''} onChange=${function (e) { var v = e.target.value; setCM(function (x) { x.paidAt = v || null; x.paid = !!v || x.paid; }); }} /></label>
        </div>
        <textarea class="note-area" placeholder="這張卡這期的備註" aria-label="這張卡這期的備註" value=${note.text}
          onInput=${function (e) { var v = e.target.value; setCM(function (x) { x.note = M.joinNote(M.noteParts(x.note).shared, v); }); }}></textarea>
        ${note.text || note.shared ? html`<label class="note-share"><input type="checkbox" checked=${note.shared} onChange=${function (e) { var v = e.target.checked; setCM(function (x) { x.note = M.joinNote(v, M.noteParts(x.note).text); }); }} />
          <span>印在給${sp}的報告上（她的手機頁也看得到）</span></label>` : null}
      </div>
    </div>`;
  }

  /* ---------- 月份畫面 ---------- */
  function MonthView(p) {
    var mc = p.mc, data = p.data, sp = data.settings.spouseName, me = data.settings.meName;
    // 有帳單的、還沒到扣款日的都列出來（照扣款日排）；過了扣款日還沒有帳單的，收成一行
    var shown = function (r) { return r.calc.hasBill || M.daysFrom(p.now, r.due) >= 0; };
    var withBill = mc.cards.filter(shown);
    var noBill = mc.cards.filter(function (r) { return !shown(r); });
    var byId = function (id) { return id && mc.cards.find(function (r) { return r.card.id === id; }); };
    var selRow = byId(p.sel) || byId(mc.next && mc.next.card.id) || withBill[0] || mc.cards[0];
    var month = data.months[p.k];
    var as = useState(false), askDel = as[0], setAskDel = as[1];
    function delText() {
      var n = 0;
      Object.keys(month.cards).forEach(function (id) { n += month.cards[id].items.length; });
      return '會刪掉這個月所有卡片的帳單、' + (n ? n + ' 筆明細、' : '') + '固定支出和備註' + (mc.need ? '（卡費合計 ' + fmt(mc.need) + ' 元）' : '') + '。\n其他月份不受影響。刪之前會自動備份一份，之後可以到「設定 → 資料」還原。';
    }
    // 手機：點卡片打開整頁的明細；電腦：右邊顯示明細
    var pick = p.narrow ? p.openCard : p.setSel;
    var listPart = html`
          <div class="led-head" aria-hidden="true"><span>扣款日</span><span>卡片</span><span class="num h-w">${sp}</span><span class="num h-m">${me}</span><span class="num">要繳</span><span></span></div>
          <ul class="card-list">${withBill.map(function (r) {
            return html`<${CardRow} key=${r.card.id} r=${r} sel=${!p.narrow && selRow && selRow.card.id === r.card.id} spouse=${sp} me=${me} now=${p.now}
              onSelect=${function () { pick(r.card.id); }} onPaid=${function () { p.togglePaid(r.card); }} onFill=${function () { p.fillBill(r.card.id); }} />`;
          })}</ul>
          ${withBill.length ? html`<div class="led-total"><span>卡費合計</span>
            <span class="num w"><em>${sp}</em>${fmt(mc.wife)}</span><span class="num m"><em>${me}</em>${fmt(mc.me)}</span><b class="num">${fmt(mc.need)}</b>
            <span class="paid-n">${mc.billCount ? '繳了 ' + mc.paidCount + '/' + mc.billCount : ''}</span></div>` : null}
          ${noBill.length ? html`<div class="nobill-note">這期沒帳單：${noBill.map(function (r, i) {
            return html`<span key=${r.card.id}>${i ? '、' : ''}<a class="link-btn" href="#" onClick=${function (e) { e.preventDefault(); pick(r.card.id); }}>${r.card.name}</a></span>`;
          })}（點卡名可以補帳單）</div>` : null}
          <div class="sec-head"><h2>固定支出</h2><small>不是刷卡的，像管理費</small></div>
          ${mc.fixed.length ? html`<ul class="fixed-list">${mc.fixed.map(function (x) {
            return html`<${FixedRow} key=${x.item.id} item=${x.item} entry=${x.entry} spouse=${sp} me=${me} now=${p.now}
              onChange=${function (patch) { p.updateFixed(x.item, patch); }} />`;
          })}</ul>
          <div class="led-total fx"><span>固定支出合計</span>
            <span class="num w">${mc.fixedWife ? html`<em>${sp}</em>${fmt(mc.fixedWife)}` : null}</span><span class="num m">${mc.fixedMe ? html`<em>${me}</em>${fmt(mc.fixedMe)}` : null}</span><b class="num">${fmt(mc.fixedTotal)}</b>
            <span class="paid-n">${mc.fixedCount ? '繳了 ' + mc.fixedPaid + '/' + mc.fixedCount : ''}</span></div>` : html`<p class="nobill-note" style="margin-top:0">還沒有固定支出，可以到「設定 → 固定支出」新增。</p>`}
          <div class="memo-box"><div class="sec-head"><h2>這個月的備註</h2></div>
            <textarea placeholder="例：帳戶裡有預繳一筆" value=${month.memo}
              onInput=${function (e) { var v = e.target.value; p.update(function (d) { d.months[p.k].memo = v; }); }}></textarea></div>
          <p class="del-line"><button class="link-btn quiet" onClick=${function () { setAskDel(true); }}>刪掉整個 ${M.parseKey(p.k).m} 月…</button></p>
          ${askDel ? html`<${Confirm} title=${'刪掉 ' + M.monthLabel(p.k)} danger=${true} okText="刪掉這個月" msg=${delText()}
            onCancel=${function () { setAskDel(false); }} onOk=${function () { setAskDel(false); p.removeMonth(p.k); }} />` : null}`;
    if (p.narrow) {
      return html`<${Summary} mc=${mc} data=${data} k=${p.k} go=${p.go} now=${p.now} narrow=${true} />
        <section class="m-list">${listPart}
          ${!mc.cards.length ? html`<p class="nobill-note">還沒有卡片，到「設定 → 卡片」新增。</p>` : null}</section>`;
    }
    // 電腦：像攤開的帳本，左頁是這個月、右頁是選到的那張卡
    return html`<div class="cols">
        <section class="pg-l"><${Summary} mc=${mc} data=${data} k=${p.k} go=${p.go} now=${p.now} />${listPart}
        </section>
        <section class="pg-r">${selRow ? html`<${CardDetail} key=${selRow.card.id + p.k} r=${selRow} data=${data} now=${p.now} ro=${p.ro}
            focusBill=${p.focusBill === selRow.card.id} onFocused=${p.onFocused}
            updateCard=${p.updateCard} onPaid=${function () { p.togglePaid(selRow.card); }} removeEntry=${p.removeEntry} />`
          : html`<div class="detail empty-detail">還沒有卡片，到「設定 → 卡片」新增。</div>`}</section>
      </div>`;
  }

  /* 手機：卡片明細（整頁蓋上來；左上「返回」或滑回去就關掉；下面可以換上一張、下一張） */
  function CardSheet(p) {
    var r = p.r;
    useBackClose(true, p.onClose);
    useEscClose(p.onClose);
    var ref = useRef(null);
    useEffect(function () { if (ref.current) ref.current.scrollTop = 0; }, [r.card.id]);
    var list = p.list;
    var idx = list.findIndex(function (x) { return x.card.id === r.card.id; });
    var prev = idx > 0 ? list[idx - 1] : null, next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
    return html`<div class="sheet" role="dialog" aria-label=${r.card.name + '的明細'}>
      <div class="sheet-head">
        <button class="btn ghost back-btn" onClick=${p.onClose}><${Icon} n="left" />返回</button>
        <b class="sheet-title">${M.monthLabel(p.k)}</b>
        <span class="spacer"></span>
        ${p.chip}
        <button class=${'btn ghost icon sheet-calc' + (p.calcOpen ? ' on' : '')} aria-label="計算機" aria-pressed=${!!p.calcOpen} onClick=${p.toggleCalc}><${Icon} n="calc" /></button>
      </div>
      ${p.banner}
      <div class="sheet-body" ref=${ref}>
        <fieldset class="plain" disabled=${p.ro}>
          <${CardDetail} key=${r.card.id + p.k} r=${r} data=${p.data} now=${p.now} ro=${p.ro}
            focusBill=${p.focusBill === r.card.id} onFocused=${p.onFocused}
            updateCard=${p.updateCard} onPaid=${p.onPaid} removeEntry=${p.removeEntry} />
        </fieldset>
      </div>
      <div class="sheet-foot">
        <button class="btn" disabled=${!prev} onClick=${function () { if (prev) p.go(prev.card.id); }}><${Icon} n="left" /><span>${prev ? prev.card.name : '上一張'}</span></button>
        <button class="btn" disabled=${!next} onClick=${function () { if (next) p.go(next.card.id); }}><span>${next ? next.card.name : '下一張'}</span><${Icon} n="right" /></button>
      </div>
    </div>`;
  }

  function EmptyMonth(p) {
    var d = p.data;
    var active = d.cards.filter(function (c) { return c.active; });
    var deds = [];
    active.forEach(function (c) { c.defaultDeductions.forEach(function (x) { deds.push(c.name + ' ' + x.label + ' ' + fmt(x.amount)); }); });
    var fixed = d.fixedItems.filter(function (f) { return f.active && M.freqIncludes(f.freq, p.k); }).map(function (f) { return f.name + ' ' + fmt(f.amount); });
    return html`<div class="empty-month">
      <h2>${M.monthLabel(p.k)}還沒建立</h2>
      <p>${active.length || fixed.length ? html`建立後會帶入 ${active.length} 張卡${deds.length ? '、' + deds.join('、') : ''}${fixed.length ? '，固定支出：' + fixed.join('、') : ''}。` : '還沒有卡片：建立後到「設定 → 卡片」新增。'}</p>
      <button class="btn primary" disabled=${p.ro} onClick=${p.onCreate}><${Icon} n="plus" />建立 ${M.monthLabel(p.k)}</button>
      ${p.ro ? html`<p class="hint">${DEV_THIS}現在只能看，要在正在編輯的那台建立（或按上面的「接手編輯」）。</p>` : null}
      ${p.latest ? html`<p style="margin-top:1rem"><button class="link-btn" onClick=${function () { p.go(p.latest); }}>回到 ${M.monthLabel(p.latest)}</button></p>` : null}
    </div>`;
  }

  /* ---------- 記一筆 ---------- */
  /* 剛刷完就記：金額 → 哪張卡 → 算誰的。手機用自己的數字鍵（有加減、有退款），不用等 iPhone 的鍵盤 */
  var lastAdd = { cardId: null, split: 'half' };
  function QuickAdd(p) {
    var ui = useUI(), data = p.data, sp = data.settings.spouseName, me = data.settings.meName;
    var cards = useMemo(function () { return M.cardsByUse(data); }, [data.cards]);
    var names = useMemo(function () { return M.frequentItems(data, 8); }, []);
    var first = cards.some(function (c) { return c.id === lastAdd.cardId; }) ? lastAdd.cardId : cards[0] && cards[0].id;
    var es = useState(''), expr = es[0], setExpr = es[1];
    var cs = useState(first), cardId = cs[0], setCardId = cs[1];
    var ss = useState(lastAdd.split), split = ss[0], setSplit = ss[1];
    var ns = useState(''), name = ns[0], setName = ns[1];
    var rs = useState(false), refund = rs[0], setRefund = rs[1];
    var ks = useState(null), kPick = ks[0], setKPick = ks[1];    // 自己改過月份才記著，不然跟著卡片自動算
    var ds = useState(null), saved = ds[0], setSaved = ds[1];
    var amtRef = useRef(null);
    useLayoutEffect(function () { if (!ui.narrow && amtRef.current) amtRef.current.focus(); }, []);
    useBackClose(ui.narrow, p.onClose);
    useEscClose(p.onClose);

    var pv = C.preview(expr), v = pv.value != null && isFinite(pv.value) ? Math.round(pv.value * 100) / 100 : null;
    var amount = v == null || v === 0 ? null : refund ? -Math.abs(v) : v;
    var hasOp = /[+\-*/]/.test(C.normalize(expr).replace(/^-/, ''));
    var card = data.cards.find(function (c) { return c.id === cardId; });
    var k = kPick || (card ? M.quickKey(data, card.id, p.now) : M.keyOfDate(p.now));
    var due = card ? M.debitDate(k, card.debitDay, data.settings.debitMonthOffset) : null;
    var ok = amount != null && !!card;

    function save(again) {
      if (!ok) return;
      lastAdd.cardId = cardId; lastAdd.split = split;
      var it = { name: name.trim(), amount: amount, split: split };
      var undo = p.onSave(card, k, it, again);
      if (!again) { p.onClose(); return; }
      setSaved({ text: M.parseKey(k).m + ' 月 ' + card.name + '：' + (it.name ? it.name + ' ' : '') + fmt(amount), undo: undo });
      setExpr(''); setName(''); setRefund(false);
      if (!ui.narrow && amtRef.current) amtRef.current.focus();
    }
    function press(key) { setSaved(null); setExpr(function (x) { return C.press(x, key, false); }); }
    function enter(e) { if (e.key === 'Enter') { e.preventDefault(); save(false); } }

    var monthPick = html`<div class="qa-month">
        <button class="btn ghost icon" aria-label="前一個月" onClick=${function () { setKPick(M.addMonths(k, -1)); }}><${Icon} n="left" /></button>
        <b>${M.parseKey(k).m} 月帳單</b>
        <button class="btn ghost icon" aria-label="後一個月" onClick=${function () { setKPick(M.addMonths(k, 1)); }}><${Icon} n="right" /></button></div>`;
    var monthNote = (due ? M.fmtMD(due) + ' 扣款' : '') + (data.months[k] ? '' : '，會一起建立這個月');
    var refundBox = html`<label class="qa-refund"><input type="checkbox" checked=${refund} onChange=${function (e) { setRefund(e.target.checked); }} />退款</label>`;
    var amtPart = ui.narrow
      ? html`<div class="qa-amt" aria-live="polite"><small>${monthNote}</small><span class="qa-expr">${hasOp ? C.pretty(expr) : ''}</span>
          <b class=${amount == null ? 'dim' : ''}>${amount == null ? '0' : fmt(amount)}</b><span class="yen">元</span></div>`
      : html`<label class="qa-row"><span>金額</span><span class="qa-in"><input class="amt" ref=${amtRef} value=${expr} inputmode="decimal" autocomplete="off" placeholder="0" aria-label="金額"
          onInput=${function (e) { setSaved(null); setExpr(e.target.value); }} onKeyDown=${enter} />
          ${hasOp && v != null ? html`<b class="qa-eq">＝ ${fmt(v)}</b>` : null}</span></label>`;
    if (!ui.narrow) amtPart = html`<div class="qa-top">${amtPart}${refundBox}</div>`;
    var body = html`
      ${amtPart}
      ${saved ? html`<p class="qa-saved" role="status"><span>記好了　${saved.text}</span><button class="link-btn" onClick=${function () { saved.undo(); setSaved(null); }}>復原</button></p>` : null}
      <div class="qa-row"><span>哪張卡</span><div class="qa-cards" role="group" aria-label="哪張卡">${cards.map(function (c) {
        return html`<button key=${c.id} class=${'pick' + (c.id === cardId ? ' on' : '')} aria-pressed=${c.id === cardId} onClick=${function () { setCardId(c.id); setKPick(null); }}><i class="cc" style=${'background:' + c.color}></i>${c.name}</button>`;
      })}</div></div>
      <div class="qa-row"><span>算誰的</span><div class="seg" role="group" aria-label="算誰的">${[['half', '對半'], ['wife', sp], ['me', me]].map(function (o) {
        return html`<button key=${o[0]} class=${o[0] + (split === o[0] ? ' on' : '')} aria-pressed=${split === o[0]} onClick=${function () { setSplit(o[0]); }}>${o[1]}</button>`;
      })}</div>${ui.narrow ? refundBox : null}</div>
      <div class="qa-row"><span>品項</span><div class="qa-name"><input value=${name} placeholder="可以不寫" aria-label="品項" enterkeyhint="done" onInput=${function (e) { setName(e.target.value); }}
          onKeyDown=${function (e) { if (e.key !== 'Enter') return; if (ui.narrow) e.target.blur(); else enter(e); }} />
        ${names.length ? html`<div class="qa-names">${names.map(function (n) {
          return html`<button key=${n.name} class=${'pick' + (n.name === name ? ' on' : '')} onClick=${function () { if (n.name === name) { setName(''); return; } setName(n.name); setSplit(n.split); }}>${n.name}</button>`;
        })}</div>` : null}</div></div>
      ${ui.narrow ? null : html`<div class="qa-row"><span>記到</span><div class="qa-when">${monthPick}<small>${monthNote}</small></div></div>`}`;

    if (!cards.length) body = html`<p>還沒有卡片，先到「設定 → 卡片」新增，再回來記。</p>`;
    if (!ui.narrow) {
      return html`<${Modal} title="記一筆" cls="narrow qa" noEsc=${true} noBack=${true} onClose=${p.onClose}
        foot=${cards.length ? html`<button class="btn" disabled=${!ok} onClick=${function () { save(true); }}>記好，再記一筆</button>
          <button class="btn primary" disabled=${!ok} onClick=${function () { save(false); }}>記好</button>` : null}>${body}</${Modal}>`;
    }
    return html`<div class="sheet qa" role="dialog" aria-label="記一筆">
      <div class="sheet-head"><button class="btn ghost back-btn" onClick=${p.onClose}><${Icon} n="left" />返回</button><b class="sheet-title">記一筆</b><span class="spacer"></span>${cards.length ? monthPick : null}</div>
      <div class="sheet-body">${body}</div>
      ${cards.length ? html`<div class="qa-pad">
        ${['7', '8', '9', 'back', '4', '5', '6', '-', '1', '2', '3', '+', '0', '00', '.', 'clear'].map(function (key) {
          var t = { back: '⌫', '-': '−', '+': '＋', clear: 'C' }[key] || key, l = { back: '倒退', '-': '減', '+': '加', clear: '清除', '.': '小數點' }[key] || key;
          return html`<button key=${key} class=${'ck' + (/^[0-9.]/.test(key) ? '' : ' fn')} aria-label=${l} onClick=${function () { press(key); }}>${t}</button>`;
        })}
        <button class="btn qa-again" disabled=${!ok} onClick=${function () { save(true); }}>記好，再記一筆</button>
        <button class="btn primary qa-ok" disabled=${!ok} onClick=${function () { save(false); }}>記好</button></div>` : null}
    </div>`;
  }

  /* ---------- 報告 ---------- */
  function ReportPreview(p) {
    var ref = useRef(null);
    useEffect(function () {
      var el = ref.current;
      if (!el) return;
      var root = el.shadowRoot || (el.attachShadow ? el.attachShadow({ mode: 'open' }) : el);
      root.innerHTML = p.html;
    }, [p.html]);
    return html`<div class="rp-host" ref=${ref}></div>`;
  }

  /* 輸出前提醒：有老婆的份、可是沒列明細也沒寫備註的卡，她看了不知道是什麼 */
  function ReportGaps(p) {
    var l = p.rm.unexplained;
    if (!l.length) return null;
    return html`<div class="gap-note" role="note"><b>${l.length} 張卡沒寫是什麼錢</b>
      <span>${l.map(function (c) { return c.name + ' ' + fmt(c.wife); }).join('、')}。${p.rm.spouse}只會看到金額。可以到那張卡列明細，或在備註寫一句、勾「印在報告上」。</span></div>`;
  }
  function ReportModal(p) {
    if (IS_WEB) return html`<${ReportModalWeb} ...${p} />`;
    var data = p.data, k = p.k, now = p.now;
    var opts = data.settings.report;
    var bs = useState(''), busy = bs[0], setBusy = bs[1];
    var ds = useState(''), done = ds[0], setDone = ds[1];
    var rm = M.reportModel(data, k, { showCalc: opts.showCalc, showTotal: opts.showTotal }, now);
    var empty = !rm.cards.length && !rm.fixed.length;
    var previewHTML = '<style>' + R.CSS + '</style>' + R.fullHTML(rm, R.PNG_WIDTH, now);

    function setOpt(name, v) { p.update(function (d) { d.settings.report[name] = v; }); }
    function run(label, fn) {
      if (busy) return;
      setBusy(label); setDone('');
      Promise.resolve().then(fn).then(function (msg) { setBusy(''); if (msg) setDone(msg); })
        .catch(function (e) { setBusy(''); p.toast((e && e.message) || String(e), { err: true }); });
    }
    function savePNG() {
      run('png', function () {
        return R.toPNG(rm, now).then(function (r) {
          return api('export', { kind: 'png', name: rm.fileName, pages: [r.dataUrl], open: true });
        }).then(function (res) { if (!res.ok) throw new Error(res.error); return '已存好：' + res.file; });
      });
    }
    function savePDF() {
      run('pdf', function () {
        return R.toVectorPDF(rm, now, getFont).then(function (b64) {
          return api('export', { kind: 'pdfdoc', name: rm.fileName, pages: [b64], open: true }).then(function (res) {
            if (!res.ok) throw new Error(res.error);
            return '已存好：' + res.file + '（裡面的字可以選取、搜尋）';
          });
        }, function (err) {
          // 備案：找不到字型之類的狀況，改存圖片式 PDF
          p.toast('文字版 PDF 做不出來（' + ((err && err.message) || err) + '），改存圖片式 PDF', { err: true, ms: 7000 });
          return R.toPDFImages(rm, now).then(function (pages) {
            return api('export', { kind: 'pdf', name: rm.fileName, pages: pages, open: true });
          }).then(function (res) { if (!res.ok) throw new Error(res.error); return '已存好：' + res.file + '（圖片式）'; });
        });
      });
    }
    function copyImg() {
      run('copy', function () {
        return R.toPNG(rm, now).then(function (r) {
          return new Promise(function (resolve, reject) {
            r.canvas.toBlob(function (blob) {
              if (!blob || !navigator.clipboard || !window.ClipboardItem) { reject(new Error('這台電腦不能直接複製圖片，請改用「存成 PNG」')); return; }
              navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(resolve, function () {
                reject(new Error('複製失敗，請改用「存成 PNG」'));
              });
            }, 'image/png');
          });
        }).then(function () { return '已複製圖片，到 LINE 對話框按 Ctrl+V 貼上'; });
      });
    }
    return html`<${Modal} title=${M.monthLabel(k) + ' 給' + rm.spouse + '的報告'} onClose=${p.onClose}>
      <div class="report-wrap">
        <div class="report-side">
          <${ReportGaps} rm=${rm} />
          <button class="btn primary" disabled=${empty || !!busy} onClick=${savePNG}><${Icon} n="image" />${busy === 'png' ? '製作中…' : '存成 PNG（傳 LINE）'}</button>
          <button class="btn" disabled=${empty || !!busy} onClick=${savePDF}><${Icon} n="pdf" />${busy === 'pdf' ? '製作中…' : '存成 PDF'}</button>
          <button class="btn" disabled=${empty || !!busy} onClick=${copyImg}><${Icon} n="copy" />${busy === 'copy' ? '複製中…' : '複製圖片'}</button>
          <button class="btn" onClick=${function () { api('open', { target: 'reports' }).catch(function (e) { p.toast(e.message, { err: true }); }); }}><${Icon} n="folder" />開啟報告資料夾</button>
          ${done && html`<div class="done">✓ ${done}</div>`}
          <div class="hint">存好會打開資料夾並選好檔案，直接拖進 LINE 就可以。PDF 裡的字可以選取、搜尋。</div>
          <hr style="border:none;border-top:1px solid var(--line);width:100%" />
          <label><input type="checkbox" disabled=${p.ro} checked=${opts.showCalc} onChange=${function (e) { setOpt('showCalc', e.target.checked); }} />有調整過的卡，加註照算金額</label>
          <label><input type="checkbox" disabled=${p.ro} checked=${opts.showTotal} onChange=${function (e) { setOpt('showTotal', e.target.checked); }} />顯示全部卡費總額</label>
          ${p.ro ? html`<div class="hint">這台現在只能看，選項要在編輯中的電腦改。</div>` : null}
          <div class="hint">檔名：${rm.fileName}</div>
        </div>
        <div class="report-stage"><${ReportPreview} html=${previewHTML} /></div>
      </div>
    </${Modal}>`;
  }

  /* 網頁版（手機）的報告：直接用 canvas 畫成圖片（iPhone 的 Safari 不能用電腦版的畫法），
   * 按「分享」叫出 iPhone 的分享選單（LINE、存到照片…）；也可以長按圖片。 */
  function ReportModalWeb(p) {
    var data = p.data, k = p.k, now = p.now;
    var opts = data.settings.report;
    var rm = M.reportModel(data, k, { showCalc: opts.showCalc, showTotal: opts.showTotal }, now);
    var empty = !rm.cards.length && !rm.fixed.length;
    var is = useState(null), img = is[0], setImg = is[1];
    var es = useState(''), err = es[0], setErr = es[1];
    var sig = JSON.stringify(rm) + '|' + M.isoDate(now);
    useEffect(function () {
      var alive = true, url = null;
      setImg(null); setErr('');
      R.toCanvasPNG(rm, now).then(function (r) {
        if (!alive) return;
        url = URL.createObjectURL(r.blob);
        var file = null;
        try { file = new File([r.blob], rm.fileName + '.png', { type: 'image/png' }); } catch (e) { file = null; }
        setImg({ url: url, blob: r.blob, file: file, w: r.width, h: r.height });
      }).catch(function (e) { if (alive) setErr((e && e.message) || String(e)); });
      return function () { alive = false; if (url) URL.revokeObjectURL(url); };
    }, [sig]);
    function setOpt(name, v) { p.update(function (d) { d.settings.report[name] = v; }); }
    var canShare = !!(img && img.file && navigator.canShare && navigator.share && (function () { try { return navigator.canShare({ files: [img.file] }); } catch (e) { return false; } })());
    // 分享要在按下去的當下呼叫（iPhone 規定），所以圖片先做好
    function share() {
      if (!img) return;
      if (!canShare) { p.toast('這裡不能直接分享圖片：請長按上面的圖片 →「儲存到照片」，再到 LINE 傳', { err: true, ms: 7000 }); return; }
      navigator.share({ files: [img.file] }).catch(function (e) {
        if (e && e.name === 'AbortError') return; // 自己按取消
        p.toast('分享沒有成功（' + ((e && e.message) || e) + '）。可以長按圖片 →「儲存到照片」', { err: true, ms: 7000 });
      });
    }
    function copy() {
      if (!img) return;
      var job; // 剪貼簿也要在按下去的當下呼叫（iPhone 規定）
      try { job = navigator.clipboard.write([new ClipboardItem({ 'image/png': img.blob })]); } catch (e) { job = Promise.reject(e); }
      Promise.resolve(job).then(function () { p.toast('已複製圖片，到 LINE 對話框長按 →「貼上」'); }, function () {
        p.toast('這裡不能複製圖片：請長按上面的圖片 →「拷貝」', { err: true, ms: 6000 });
      });
    }
    return html`<${Modal} title=${M.monthLabel(k) + ' 給' + rm.spouse + '的報告'} cls="report-web" onClose=${p.onClose}>
      <div class="rw">
        <div class="rw-actions">
          <${ReportGaps} rm=${rm} />
          <button class="btn primary big" disabled=${empty || !img} onClick=${share}><${Icon} n="share" />${img ? '分享圖片（LINE、存到照片）' : '圖片製作中…'}</button>
          <div class="rw-row">
            <button class="btn" disabled=${empty || !img} onClick=${copy}><${Icon} n="copy" />複製圖片</button>
            ${img ? html`<a class="btn" href=${img.url} download=${rm.fileName + '.png'}><${Icon} n="download" />下載</a>` : null}
          </div>
          <p class="hint">也可以<b>長按下面的圖片</b> →「儲存到照片」或「拷貝」，再到 LINE 傳給${rm.spouse}。</p>
          ${err ? html`<div class="cloud-err" role="alert"><${Icon} n="alert" /><span>圖片做不出來：${err}</span></div>` : null}
          <details class="rw-opts"><summary>報告選項</summary>
            <label><input type="checkbox" disabled=${p.ro} checked=${opts.showCalc} onChange=${function (e) { setOpt('showCalc', e.target.checked); }} />有調整過的卡，加註照算金額</label>
            <label><input type="checkbox" disabled=${p.ro} checked=${opts.showTotal} onChange=${function (e) { setOpt('showTotal', e.target.checked); }} />顯示全部卡費總額</label>
            ${p.ro ? html`<div class="hint">${DEV_THIS}現在只能看，選項要在正在編輯的那台改。</div>` : null}
          </details>
        </div>
        <div class="rw-stage">${img ? html`<img class="rw-img" src=${img.url} alt=${rm.title + ' 給' + rm.spouse + '的分攤明細'} width=${Math.round(img.w / 2.25)} />`
          : !err ? html`<div class="rw-wait">製作中…</div>` : null}</div>
      </div>
    </${Modal}>`;
  }

  /* ---------- 年度 ---------- */
  function YearModal(p) {
    var ys = useState(M.parseKey(p.k).y), y = ys[0], setY = ys[1];
    var rows = M.yearRows(p.data, y, p.now);
    var sp = p.data.settings.spouseName, me = p.data.settings.meName;
    var tot = { need: 0, wife: 0, me: 0, fixed: 0 };
    rows.forEach(function (r) { if (r.calc.exists) { tot.need += r.calc.need; tot.wife += r.calc.wife; tot.me += r.calc.me; tot.fixed += r.calc.fixedTotal; } });
    // 沒有資料的月份收成一行（1～9 月、12 月）
    var blank = [], run = null;
    rows.forEach(function (r) {
      var m = M.parseKey(r.key).m;
      if (r.calc.exists) { run = null; return; }
      if (!run) { run = [m, m]; blank.push(run); } else run[1] = m;
    });
    var blankText = blank.map(function (b) { return b[0] === b[1] ? b[0] + ' 月' : b[0] + '～' + b[1] + ' 月'; }).join('、');
    return html`<${Modal} title=${(y - 1911) + ' 年總覽'} cls="" onClose=${p.onClose}
      head=${html`<button class="btn small" onClick=${function () { setY(y - 1); }}><${Icon} n="left" />${y - 1912} 年</button>
        <button class="btn small" onClick=${function () { setY(y + 1); }}>${y - 1910} 年<${Icon} n="right" /></button>`}>
      <table class="year"><thead><tr><th>月份</th><th>要繳</th><th>${sp}</th><th>${me}</th><th>固定支出</th><th>繳款</th></tr></thead>
        <tbody>${rows.map(function (r) {
          var c = r.calc;
          if (!c.exists) return null;
          return html`<tr key=${r.key} class="go" onClick=${function () { p.go(r.key); }}>
            <td><b>${M.parseKey(r.key).m} 月</b></td><td data-l="要繳">${fmt(c.need)}</td><td class="w" data-l=${sp}>${fmt(c.wife)}</td><td class="m" data-l=${me}>${fmt(c.me)}</td>
            <td data-l="固定支出">${fmt(c.fixedTotal)}</td><td data-l="繳款">${c.billCount ? c.paidCount + ' / ' + c.billCount + (c.paidCount === c.billCount ? ' ✓' : '') : '—'}</td></tr>`;
        })}</tbody>
        <tfoot><tr><td>合計</td><td data-l="要繳">${fmt(tot.need)}</td><td class="w" data-l=${sp}>${fmt(tot.wife)}</td><td class="m" data-l=${me}>${fmt(tot.me)}</td><td data-l="固定支出">${fmt(tot.fixed)}</td><td></td></tr></tfoot>
      </table>
      <p class="nobill-note" style="margin:1rem 0 0">${blankText ? blankText + '還沒有資料。' : ''}點任一個月就會跳過去。「要繳」是扣掉分期預備款、預繳之後的金額。</p>
    </${Modal}>`;
  }

  /* ---------- 設定 ---------- */
  function SettingsModal(p) {
    var ts = useState(p.tab || 'cards'), tab = ts[0], setTab = ts[1];
    var data = p.data, sp = data.settings.spouseName, me = data.settings.meName;
    var list = [['cards', '卡片'], ['fixed', '固定支出'], ['display', '顯示'], ['data', '資料'], ['cloud', '雲端同步']];
    if (PLAT && PLAT.security) list.push(['phone', '手機安全']);
    var tabs = html`<div class="tabs">${list.map(function (t) {
      return html`<button key=${t[0]} class=${tab === t[0] ? 'on' : ''} onClick=${function () { setTab(t[0]); }}>${t[1]}</button>`;
    })}</div>`;
    var roNote = p.ro ? html`<p class="ro-note"><${Icon} n="eye" />${DEV_THIS}現在只能看，設定要在正在編輯的那台改（或到「雲端同步」按「接手編輯」）。</p>` : null;
    return html`<${Modal} title="設定" tabs=${tabs} onClose=${p.onClose}>
      ${tab === 'cards' && html`<div>${roNote}<fieldset class="plain" disabled=${p.ro}><${CardsSettings} data=${data} update=${p.update} removeSetting=${p.removeSetting} /></fieldset></div>`}
      ${tab === 'fixed' && html`<div>${roNote}<fieldset class="plain" disabled=${p.ro}><${FixedSettings} data=${data} update=${p.update} removeSetting=${p.removeSetting} spouse=${sp} me=${me} /></fieldset></div>`}
      ${tab === 'display' && html`<div><${DisplaySettings} data=${data} update=${p.update} ro=${p.ro} roNote=${roNote} font=${p.font} setFont=${p.setFont} theme=${p.theme} setTheme=${p.setTheme} /></div>`}
      ${tab === 'data' && html`<${DataSettings} info=${p.info} toast=${p.toast} onRestored=${p.onRestored} ro=${p.ro} cloudOn=${p.cloud && p.cloud.sync.mode !== 'off'} getJSON=${p.getJSON} />`}
      ${tab === 'cloud' && html`<${CloudSettings} cloud=${p.cloud} info=${p.info} toast=${p.toast} />`}
      ${tab === 'phone' && html`<${SecuritySettings} toast=${p.toast} pending=${!!(p.cloud && p.cloud.sync && (p.cloud.sync.pending || ((p.cloud.cfg && p.cloud.cfg.inbox) || []).length))} />`}
    </${Modal}>`;
  }

  function CardsSettings(p) {
    var ps = useState(null), picker = ps[0], setPicker = ps[1];
    var data = p.data;
    function setCard(id, fn) { p.update(function (d) { var c = d.cards.find(function (x) { return x.id === id; }); if (c) fn(c, d); }); }
    var days = []; for (var i = 1; i <= 31; i++) days.push(i);
    return html`<div class="set-section">
      <p class="hint">卡片的扣款日、顏色、預設扣抵（例如每月固定的分期預備款）。預設扣抵會在建立新月份時自動帶入，每個月還是可以改金額。卡片一律照扣款日排。</p>
      <p class="hint">不用的卡按「停用」：新月份不會再出現，以前的資料還在。從來沒記過資料的卡才能「刪掉」。</p>
      <div class="set-list">${data.cards.map(function (c) {
        return html`<div key=${c.id} class=${'set-row cards' + (c.active ? '' : ' off')}>
          <div class="rel"><button class="swatch" style=${'background:' + c.color} title="換顏色" onClick=${function () { setPicker(picker === c.id ? null : c.id); }}></button>
            ${picker === c.id && html`<div class="swatches">${M.PALETTE.map(function (col) {
              return html`<button key=${col} style=${'background:' + col} title=${col} onClick=${function () { setCard(c.id, function (x) { x.color = col; }); setPicker(null); }}></button>`;
            })}</div>`}</div>
          <input value=${c.name} aria-label="卡名" onInput=${function (e) { var v = e.target.value; setCard(c.id, function (x) { x.name = v; }); }} />
          <select value=${c.debitDay} aria-label="扣款日" onChange=${function (e) { var v = parseInt(e.target.value, 10); setCard(c.id, function (x) { x.debitDay = v; }); }}>
            ${days.map(function (dd) { return html`<option key=${dd} value=${dd}>每月 ${dd} 日</option>`; })}</select>
          <div class="dd-mini">
            ${c.defaultDeductions.map(function (dd, di) {
              return html`<div class="r" key=${di}>
                <input value=${dd.label} list="ded-presets-set" aria-label="預設扣抵名稱" onInput=${function (e) { var v = e.target.value; setCard(c.id, function (x) { x.defaultDeductions[di].label = v; }); }} />
                <${AmountInput} value=${dd.amount} label="預設扣抵金額" onChange=${function (v) { setCard(c.id, function (x) { x.defaultDeductions[di].amount = v == null ? 0 : v; }); }} />
                <button class="x-btn" title="刪掉" onClick=${function () { setCard(c.id, function (x) { x.defaultDeductions.splice(di, 1); }); }}>✕</button></div>`;
            })}
            <button class="link-btn" style="justify-self:start;font-size:.9rem" onClick=${function () { setCard(c.id, function (x) { x.defaultDeductions.push({ label: '分期預備款', amount: 0 }); }); }}>＋ 預設扣抵</button>
          </div>
          <div class="set-actions">
            <button class="btn small" onClick=${function () { setCard(c.id, function (x) { x.active = !x.active; }); }}>${c.active ? '停用' : '啟用'}</button>
            ${M.cardUsed(data, c.id) ? null : html`<button class="btn small" onClick=${function () { p.removeSetting('cards', c.id, '卡片「' + c.name + '」'); }}>刪掉</button>`}
          </div>
        </div>`;
      })}</div>
      <datalist id="ded-presets-set">${M.DEDUCTION_PRESETS.map(function (s) { return html`<option value=${s} />`; })}</datalist>
      <p><button class="btn primary" onClick=${function () {
        p.update(function (d) {
          d.cards.push({ id: M.uid('c'), name: '新卡片', debitDay: 15, color: M.PALETTE[d.cards.length % M.PALETTE.length], active: true, defaultDeductions: [], note: '' });
        });
      }}><${Icon} n="plus" />新增卡片</button></p>
    </div>`;
  }

  function FixedSettings(p) {
    var data = p.data;
    function setF(id, fn) { p.update(function (d) { var f = d.fixedItems.find(function (x) { return x.id === id; }); if (f) fn(f); }); }
    return html`<div class="set-section">
      <p class="hint">管理費這類每月或隔月要付、但不是刷卡的錢。這裡的金額是「預設值」，只影響之後新建的月份；已經建立的月份請在主畫面直接改金額、勾要不要繳。用過的只能「停用」，沒用過的可以「刪掉」。</p>
      <div class="set-list">${data.fixedItems.map(function (f) {
        return html`<div key=${f.id} class=${'set-row fixed' + (f.active ? '' : ' off')}>
          <input value=${f.name} aria-label="名稱" onInput=${function (e) { var v = e.target.value; setF(f.id, function (x) { x.name = v; }); }} />
          <${AmountInput} value=${f.amount} label="預設金額" onChange=${function (v) { setF(f.id, function (x) { x.amount = v == null ? 0 : v; }); }} />
          <select value=${f.freq} aria-label="多久繳一次" onChange=${function (e) { var v = e.target.value; setF(f.id, function (x) { x.freq = v; }); }}>
            ${Object.keys(M.FREQ_LABEL).map(function (k) { return html`<option key=${k} value=${k}>${M.FREQ_LABEL[k]}</option>`; })}</select>
          <select value=${f.payer} aria-label="誰付" onChange=${function (e) { var v = e.target.value; setF(f.id, function (x) { x.payer = v; }); }}>
            <option value="me">${p.me}付</option><option value="wife">${p.spouse}付</option><option value="half">各付一半</option></select>
          <button class="btn small" onClick=${function () { setF(f.id, function (x) { x.active = !x.active; }); }}>${f.active ? '停用' : '啟用'}</button>
          ${M.fixedUsed(data, f.id) ? null : html`<button class="btn small" onClick=${function () { p.removeSetting('fixedItems', f.id, '固定支出「' + f.name + '」'); }}>刪掉</button>`}
        </div>`;
      })}</div>
      <p><button class="btn primary" onClick=${function () {
        p.update(function (d) { d.fixedItems.push({ id: M.uid('f'), name: '新的固定支出', amount: 0, payer: 'me', freq: 'monthly', active: true }); });
      }}><${Icon} n="plus" />新增固定支出</button></p>
    </div>`;
  }

  /* 畫面顏色：每一台各自記。按鈕本身就是那個顏色的樣子 */
  function hourText(h) { return h === 0 ? '半夜 12 點' : h < 12 ? '早上 ' + h + ' 點' : h < 18 ? '下午 ' + (h - 12) + ' 點' : '晚上 ' + (h - 12) + ' 點'; }
  function hourOpts(list, v) { return (list.indexOf(v) >= 0 ? list : list.concat([v])).map(function (h) { return html`<option key=${h} value=${h}>${hourText(h)}</option>`; }); }
  function ThemeSettings(p) {
    var T = window.KafeiTheme, v = T.parse(p.theme), auto = v.mode === 'auto', dev = IS_WEB ? 'iPhone' : 'Windows';
    function set(ch) { p.setTheme(T.build(Object.assign({}, v, ch))); }
    var hint = auto ? (v.clock ? '到了深夜時間，或 ' : '') + dev + ' 開著深色模式' + (v.clock ? '' : '時') + '，就換成深夜；其他時候用平常那個顏色。'
      : { light: '白底深字，白天、辦公室看最清楚。', eye: '米黃底深字，比白底暗一點、柔一點。', dark: '黑底淺字，晚上燈光暗的時候用。' }[v.mode];
    return html`<div class="set-section"><h3>畫面顏色（只改${DEV_THIS}）</h3>
      <div class="theme-choices" role="group" aria-label="畫面顏色">${[['light', '一般'], ['eye', '護眼'], ['dark', '深夜'], ['auto', '自動']].map(function (o) {
        var on = v.mode === o[0];
        return html`<button key=${o[0]} class=${'t-' + o[0] + (auto && v.day === 'eye' ? ' eye' : '') + (on ? ' on' : '')} aria-pressed=${on} onClick=${function () { if (!on) set({ mode: o[0], day: v.mode === 'eye' ? 'eye' : 'light' }); }}><b>${o[1]}</b></button>`;
      })}</div>
      <p class="hint">${hint}</p>
      ${auto ? html`<div class="theme-auto">
        <div class="ta-row"><span class="ta-l">平常用</span><div class="seg" role="group" aria-label="平常用哪一種">${[['light', '一般'], ['eye', '護眼']].map(function (o) {
          return html`<button key=${o[0]} class=${v.day === o[0] ? 'on half' : ''} aria-pressed=${v.day === o[0]} onClick=${function () { set({ day: o[0] }); }}>${o[1]}</button>`;
        })}</div></div>
        <div class="ta-row"><span class="ta-l">深夜時間</span><span class="ta-r"><select aria-label="深夜時間從幾點開始" value=${v.clock ? String(v.from) : 'off'} onChange=${function (e) { set(e.target.value === 'off' ? { clock: false } : { clock: true, from: +e.target.value }); }}>
            ${hourOpts([16, 17, 18, 19, 20, 21, 22, 23, 0], v.from)}<option value="off">不看時間</option></select>
          ${v.clock ? html`<span class="ta-to">到 <select aria-label="深夜時間到幾點結束" value=${String(v.to)} onChange=${function (e) { set({ to: +e.target.value }); }}>${hourOpts([4, 5, 6, 7, 8, 9, 10], v.to)}</select></span>` : null}</span></div>
      </div>` : null}
    </div>`;
  }

  function DisplaySettings(p) {
    var s = p.data.settings;
    function set(fn) { p.update(function (d) { fn(d.settings); }); }
    var ex = M.debitDate('2026-10', 15, 1), ex0 = M.debitDate('2026-10', 15, 0);
    // 網頁版：字體大小只改這支手機（不會跟著雲端改到電腦）
    var local = !!(PLAT && p.setFont);
    var cur = local ? (p.font || s.fontSize) : s.fontSize;
    return html`<div>
      ${p.setTheme ? html`<${ThemeSettings} theme=${p.theme} setTheme=${p.setTheme} />` : null}
      <div class="set-section"><h3>字體大小${local ? '（只改這支手機）' : ''}</h3>
        <fieldset class="plain" disabled=${!local && p.ro}>
        <div class="font-choices">${[['standard', '標準', '16px'], ['large', '大', '18px'], ['xlarge', '特大', '21px']].map(function (o) {
          return html`<button key=${o[0]} class=${cur === o[0] ? 'on' : ''} style=${'font-size:' + o[2]} onClick=${function () { if (local) p.setFont(o[0]); else set(function (x) { x.fontSize = o[0]; }); }}>${o[1]}　字</button>`;
        })}</div></fieldset>
        <p class="hint">${local ? '電腦上的字體大小另外設定，互不影響。' : '也可以按住 Ctrl 滾滑鼠滾輪臨時放大縮小。'}</p></div>
      ${p.roNote}
      <fieldset class="plain" disabled=${p.ro}>
      <div class="set-section"><h3>稱呼</h3>
        <div style="display:flex;gap:1rem;flex-wrap:wrap">
          <label class="field" style="grid-template-columns:auto 8rem"><span>自己</span><input value=${s.meName} onInput=${function (e) { var v = e.target.value; set(function (x) { x.meName = v || '我'; }); }} /></label>
          <label class="field" style="grid-template-columns:auto 8rem"><span>對方</span><input value=${s.spouseName} onInput=${function (e) { var v = e.target.value; set(function (x) { x.spouseName = v || '老婆'; }); }} /></label>
        </div><p class="hint">報告的標題、檔名會用這裡的稱呼。</p></div>
      <div class="set-section"><h3>扣款月份</h3>
        <div class="radio-list">
          <label><input type="radio" name="off" checked=${s.debitMonthOffset === 1} onChange=${function () { set(function (x) { x.debitMonthOffset = 1; }); }} />
            <span>帳單的下一個月扣款<br /><small style="color:var(--ink-3)">例：10 月帳單、每月 15 日扣款的卡 → ${M.fmtMD(ex)} 扣款</small></span></label>
          <label><input type="radio" name="off" checked=${s.debitMonthOffset === 0} onChange=${function () { set(function (x) { x.debitMonthOffset = 0; }); }} />
            <span>同一個月扣款<br /><small style="color:var(--ink-3)">例：10 月帳單、每月 15 日扣款的卡 → ${M.fmtMD(ex0)} 扣款</small></span></label>
        </div></div>
      </fieldset>
    </div>`;
  }

  function DataSettings(p) {
    var bs = useState(null), list = bs[0], setList = bs[1];
    var cs = useState(null), confirm = cs[0], setConfirm = cs[1];
    var fileRef = useRef(null);
    var os = useState(null), off = os[0], setOff = os[1];
    useEffect(function () {
      if (!PLAT || !PLAT.offline) return;
      var alive = true;
      PLAT.offline().then(function (r) { if (alive) setOff(r); });
      return function () { alive = false; };
    }, []);
    function refresh() { api('backups').then(function (r) { setList(r.items || []); }).catch(function (e) { p.toast(e.message, { err: true }); }); }
    useEffect(refresh, []);
    var info = p.info || {};
    function backupNow() {
      api('backup').then(function (r) { if (!r.ok) throw new Error(r.error); p.toast('已備份：' + (r.label || r.name)); refresh(); }).catch(function (e) { p.toast(e.message, { err: true }); });
    }
    /* 網頁版：匯出成 .json 檔（iPhone 會存到「檔案」App），換手機或給電腦用 */
    function exportFile() {
      var json = p.getJSON ? p.getJSON() : null;
      if (!json) return;
      var d = new Date();
      var name = '卡費管家備份_' + d.getFullYear() + M.pad2(d.getMonth() + 1) + M.pad2(d.getDate()) + '-' + M.pad2(d.getHours()) + M.pad2(d.getMinutes()) + '.json';
      var url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      var a = document.createElement('a');
      a.href = url; a.download = name; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      p.toast('已匯出 ' + name + '（iPhone 在「檔案」App 的「下載項目」）', { ms: 6000 });
    }
    function importFile(e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      if (f.size > 32 * 1024 * 1024) { p.toast('檔案太大，不像卡費管家的資料', { err: true }); return; }
      var rd = new FileReader();
      rd.onload = function () {
        var d = null;
        try { d = JSON.parse(String(rd.result).replace(/^﻿/, '')); } catch (x) { d = null; }
        if (!d || typeof d !== 'object' || Array.isArray(d) || !d.months || typeof d.months !== 'object') {
          p.toast('這個檔案不是卡費管家的資料（.json）', { err: true, ms: 6000 }); return;
        }
        setConfirm({ file: f.name, data: d, time: f.name });
      };
      rd.onerror = function () { p.toast('檔案讀不出來', { err: true }); };
      rd.readAsText(f);
    }
    function doRestore(c) {
      var job = c.data ? api('restore-data', { data: c.data, from: c.file }) : api('restore', { name: c.name });
      job.then(function (r) {
        if (!r.ok) throw new Error(r.error);
        p.onRestored(r.data);
        p.toast(c.data ? '已用「' + c.file + '」還原' : '已還原 ' + c.time + ' 的備份');
        refresh();
      }).catch(function (e) { p.toast(e.message, { err: true }); });
    }
    var where = IS_WEB ? html`<div class="set-section"><h3>資料放在哪裡</h3>
        <p class="hint">資料存在這支手機裡，加密保存（要 Face ID 或密碼才打得開）${p.cloudOn ? '；也同步到你自己的 Google Apps Script 雲端' : ''}。每次打開後第一次存檔前，會自動備份一份（保留最近 ${info.keepBackups || 30} 份）。</p>
        <div class="btn-row">
          <button class="btn" onClick=${backupNow}>立即備份</button>
          <button class="btn" onClick=${exportFile}><${Icon} n="download" />匯出備份檔</button>
          <button class="btn" disabled=${p.ro} onClick=${function () { if (fileRef.current) fileRef.current.click(); }}><${Icon} n="upload" />從備份檔還原</button>
          <input type="file" accept=".json,application/json" ref=${fileRef} style="display:none" onChange=${importFile} />
        </div>
        <p class="hint">「匯出備份檔」會存成 .json 檔（iPhone 存在「檔案」App）；電腦版的備份檔也可以用「從備份檔還原」讀進來。</p></div>`
      : html`<div class="set-section"><h3>資料檔</h3>
        <div class="path">${info.dataFile}</div>
        ${info.fellBack ? html`<p class="hint" style="color:var(--warn)">程式所在的資料夾不能寫入，所以資料改存在上面這個位置。</p>` : null}
        <p class="hint">每次開程式後第一次存檔前，會自動備份一份到「備份」資料夾（保留最近 60 份）。要換電腦時，把整個程式資料夾複製過去就好。</p>
        <div style="display:flex;gap:.6rem;flex-wrap:wrap">
          <button class="btn" onClick=${function () { api('open', { target: 'data' }).catch(function (e) { p.toast(e.message, { err: true }); }); }}><${Icon} n="folder" />開啟資料夾</button>
          <button class="btn" onClick=${backupNow}>立即備份</button>
          <button class="btn" onClick=${function () { api('open', { target: 'backups' }).catch(function (e) { p.toast(e.message, { err: true }); }); }}><${Icon} n="folder" />開啟備份資料夾</button>
        </div></div>`;
    return html`<div>
      ${where}
      <div class="set-section"><h3>從備份還原</h3>
        ${list == null ? html`<p class="hint">讀取中…</p>` : !list.length ? html`<p class="hint">還沒有備份。</p>` :
          html`<ul class="backup-list">${list.slice(0, 30).map(function (b) {
            return html`<li key=${b.name}><span>${b.time}${b.tag ? html`<span class="bk-tag">${b.tag}</span>` : null}<small style="color:var(--ink-3);margin-left:.6rem">${Math.max(1, Math.round(b.size / 1024))} KB</small></span>
              <button class="btn small" disabled=${p.ro} onClick=${function () { setConfirm(b); }}>還原這份</button></li>`;
          })}</ul>`}
        ${p.ro ? html`<p class="hint">${DEV_THIS}現在只能看，要還原請先到「雲端同步」按「接手編輯」。</p>` : p.cloudOn ? html`<p class="hint">還原後會自動傳到雲端，其他電腦、手機也會換成還原的資料。</p>` : null}</div>
      <div class="set-section"><h3>關於</h3><p class="hint">卡費管家${IS_WEB ? ' 網頁版' : ''} ${info.version}。${IS_WEB ? '' : p.cloudOn ? '資料存在這台電腦，也同步到你自己的 Google Apps Script 雲端。' : '資料存在這台電腦；有開「雲端同步」才會傳到你自己的 Google Apps Script 雲端。'}</p>
        ${PLAT && PLAT.offline ? html`<p class="hint">沒網路也打得開：${!off ? '檢查中…' : off.ok ? '準備好了 ✓' : '還沒準備好（' + (off.why || '缺 ' + off.missing + ' 個檔案') + '）。連著網路再打開一次試試。'}</p>` : null}</div>
      ${confirm && html`<${Confirm} title=${confirm.data ? '從備份檔還原' : '從備份還原'}
        msg=${(confirm.data ? '要用「' + confirm.file + '」的資料' : '要用 ' + confirm.time + ' 的備份') + '蓋掉目前的資料嗎？\n（目前的資料會先自動備份一份）'} okText="還原"
        onCancel=${function () { setConfirm(null); }}
        onOk=${function () { var c = confirm; setConfirm(null); doRestore(c); }} />`}
    </div>`;
  }

  /* ---------- 兩邊資料都改過：請使用者選 ---------- */
  function ConflictDialog(p) {
    var inf = p.info;
    var bs = useState(false), busy = bs[0], setBusy = bs[1];
    var diff = useMemo(function () {
      try {
        if (!inf.cloud.json) return [];
        return S.describeDiff(M.normalize(JSON.parse(inf.localJSON)), M.normalize(JSON.parse(inf.cloud.json)), p.now, M);
      } catch (e) { return []; }
    }, [inf]);
    var who = inf.cloud.updatedBy || '另一台電腦';
    var when = hhmm(inf.cloud.updatedAt);
    var holder = (inf.lock && inf.lock.devName) || '另一台電腦';
    var t;
    var me = DEV_THIS;
    if (inf.first) {
      t = { title: '雲端已經有資料', msg: '雲端的資料是「' + who + '」' + when + ' 存的，' + (IS_WEB ? '這支手機' : '這台電腦') + '原本也有資料。要用哪一份？',
        cloud: '用雲端的資料（建議）', local: '用' + me + '的資料蓋掉雲端', primary: 'cloud' };
    } else if (inf.kind === 'locked') {
      t = { title: me + '有修改還沒上傳', msg: me + '有還沒上傳的修改（可能是離線時改的），但「' + holder + '」現在正在編輯。',
        cloud: '放棄' + me + '的修改，改用雲端的', local: '接手編輯，上傳' + me + '的修改', primary: 'local' };
    } else {
      t = { title: '兩邊都改過資料', msg: '「' + who + '」' + when + ' 改過雲端的資料，' + me + '也有還沒上傳的修改。要留哪一份？',
        cloud: '用雲端的（' + who + '）', local: '用' + me + '的', primary: '' };
    }
    function choose(c) { if (busy) return; setBusy(true); p.onChoose(c); }
    return html`<div class="overlay"><div class="modal narrow conflict" role="alertdialog" aria-label=${t.title}>
      <div class="modal-head"><h2><${Icon} n="alert" />${t.title}</h2></div>
      <div class="modal-body">
        <p style="margin-top:0">${t.msg}</p>
        ${diff.length ? html`<div class="diff">${diff.map(function (d, i) {
          return html`<div class="diff-row" key=${i}><b>${d.label}</b>${d.note ? html`<span class="diff-note">${IS_WEB ? d.note.replace('這台', '手機') : d.note}</span>` : html`<div class="diff-pair">
            <span><i>雲端</i>${d.cloud}</span><span><i>${IS_WEB ? '手機' : '這台'}</i>${d.local}</span></div>`}</div>`;
        })}</div>` : null}
        <p class="hint">沒選的那一份會先備份起來，之後可以在「設定 → 資料 → 從備份還原」找回來。</p>
      </div>
      <div class="modal-foot conflict-foot">
        <button class=${'btn' + (t.primary === 'local' ? ' primary' : '')} disabled=${busy} onClick=${function () { choose('local'); }}>${t.local}</button>
        <button class=${'btn' + (t.primary === 'cloud' ? ' primary' : '')} disabled=${busy} onClick=${function () { choose('cloud'); }}>${t.cloud}</button>
      </div></div></div>`;
  }

  /* ---------- 設定 → 雲端同步 ---------- */
  function CloudSettings(p) {
    var c = p.cloud, cfg = c.cfg || {}, st = c.sync || { mode: 'off' }, a = c.act, inf = p.info || {};
    var sp = c.sp, me = c.me;
    var configured = !!(cfg.url && cfg.key);
    var firstView = IS_WEB ? 'second' : 'first'; // 手機：雲端要先在電腦上設定，這裡只貼設定碼
    var vs = useState(configured ? 'main' : firstView), view = vs[0], setView = vs[1];
    var us = useState(''), url = us[0], setUrl = us[1];
    var ss = useState(''), scode = ss[0], setScode = ss[1];
    var bs = useState(''), busy = bs[0], setBusy = bs[1];
    var es = useState(''), err = es[0], setErr = es[1];
    var cs = useState(''), code = cs[0], setCode = cs[1];
    var ns = useState(cfg.devName || ''), name = ns[0], setName = ns[1];
    var ws = useState(cfg.views || null), views = ws[0], setViews = ws[1];
    var cf = useState(null), confirm = cf[0], setConfirm = cf[1];
    var hs = useState(null), hist = hs[0], setHist = hs[1];

    useEffect(function () { setView(configured ? 'main' : firstView); setErr(''); }, [configured]);
    useEffect(function () {
      if (!configured || views || !cfg.enabled) return;
      if (st.mode !== 'editing' && st.mode !== 'readonly') return;
      a.views('get').then(setViews, function () { /* 等下次 */ });
    }, [configured, st.mode, views]);

    function run(label, fn) {
      if (busy) return Promise.resolve();
      setBusy(label);
      setErr('');
      return Promise.resolve().then(fn).then(function (x) { setBusy(''); return x; }, function (e) { setBusy(''); setErr((e && e.message) || String(e)); });
    }
    function loadCode() { return a.prepareKey().then(a.buildCode).then(function (t) { setCode(t); return t; }); }
    function copyCode() {
      return run('code', function () {
        return loadCode().then(function (t) { return a.copy(t, '已複製雲端程式碼（' + t.split('\n').length + ' 行），到 Apps Script 整份貼上'); });
      });
    }
    function afterConnect() { p.toast('已連上雲端'); setUrl(''); setScode(''); }
    function loadHist() { run('hist', function () { return a.history().then(setHist); }); }
    function saveRev(h) {
      run('rev', function () {
        return a.saveRev(h.rev).then(function () {
          p.toast('已把雲端第 ' + h.rev + ' 版存成' + DEV_THIS + '的備份；要還原請到「資料」分頁', { ms: 6000 });
        });
      });
    }
    function connectUrl() {
      var u = S.validUrl(url, inf.cloudDev);
      if (!u) { setErr(S.urlProblem(url)); return; }
      if (!cfg.key) { setErr('請先做第 1 步「複製程式碼」：程式碼裡有這台的金鑰'); return; }
      run('connect', function () { return a.setName(name).then(function () { return a.connect(u, cfg.key); }).then(afterConnect); });
    }
    function connectCode() {
      var sc = S.parseSetupCode(scode, inf.cloudDev);
      if (!sc) { setErr('設定碼看不懂：請把第一台電腦的設定碼整段複製過來（KFS1. 開頭）'); return; }
      run('connect', function () { return a.setName(name).then(function () { return a.connect(sc.url, sc.key); }).then(afterConnect); });
    }
    function selectAll(e) { var t = e.target; setTimeout(function () { try { t.select(); } catch (x) { /* 沒關係 */ } }, 0); }
    var codeBox = html`<details class="code-box" onToggle=${function (e) { if (e.target.open && !code) loadCode().catch(function (x) { setErr(x.message); }); }}>
      <summary>複製不了？打開這裡自己選取複製</summary>
      <textarea readonly class="code-text" aria-label="雲端程式碼" value=${code} onFocus=${selectAll}></textarea></details>`;
    var nameBox = html`<div class="cloud-name">
      <label class="field name-field"><span>${IS_WEB ? '這支手機叫' : '這台電腦叫'}</span>
        <input value=${name} maxlength="20" aria-label=${IS_WEB ? '這支手機的名字' : '這台電腦的名字'} onInput=${function (e) { setName(e.target.value); }}
          onBlur=${function () { if (name.trim() && name !== cfg.devName) a.setName(name.trim()); }} /></label>
      <div class="chips">${(IS_WEB ? ['iPhone', '手機'] : ['家裡電腦', '公司電腦', '筆電']).map(function (n) {
        return html`<button key=${n} class=${'chip' + (name === n ? ' on' : '')} onClick=${function () { setName(n); a.setName(n); }}>${n}</button>`;
      })}</div>
      <p class="hint">${IS_WEB ? '電腦會看到這個名字，例如「iPhone 正在編輯」。' : '另一台電腦會看到這個名字，例如「家裡電腦正在編輯」。'}</p></div>`;
    var errBox = err ? html`<div class="cloud-err" role="alert"><${Icon} n="alert" /><span>${err}</span></div>` : null;

    if (!configured) {
      return html`<div class="cloud">
        <div class="cloud-intro"><${Icon} n="cloud" /><div><b>雲端同步</b>
          <p>${IS_WEB ? '手機跟家裡、公司的電腦用同一份資料。雲端要先在電腦上設定好（電腦版「設定 → 雲端同步 → 這是第一台電腦」），再把設定碼傳到手機貼在下面。'
            : html`家裡、公司兩台電腦用同一份資料；手機也能看（${sp}看她的分攤、${me}看全部）。資料存在你自己的 Google 帳號（Apps Script），不經過別人的伺服器。`}</p></div></div>
        ${IS_WEB ? null : html`<div class="choice2">
          <button class=${view === 'first' ? 'on' : ''} onClick=${function () { setView('first'); setErr(''); }}><b>這是第一台電腦</b><small>還沒設定過雲端</small></button>
          <button class=${view === 'second' ? 'on' : ''} onClick=${function () { setView('second'); setErr(''); }}><b>我有設定碼</b><small>另一台電腦已經設定好了</small></button>
        </div>`}
        ${view === 'first' ? html`<ol class="steps">
          <li><b>複製雲端程式碼</b>
            <div class="row"><button class="btn primary" disabled=${!!busy} onClick=${copyCode}><${Icon} n="copy" />${busy === 'code' ? '準備中…' : '複製程式碼'}</button></div>
            ${codeBox}</li>
          <li><b>到 Apps Script 建立新專案</b>：按「新專案」，把「程式碼.gs」裡原本的內容全部刪掉，整份貼上，按存檔。
            <div class="row"><button class="btn" onClick=${function () { a.openScript().catch(function (e) { setErr(e.message); }); }}><${Icon} n="link" />開啟 script.google.com</button></div></li>
          <li><b>部署</b>：右上角「部署 → 新增部署作業」（New deployment），類型（齒輪）選「網頁應用程式」；執行身分選「<b>我</b>」、誰可以存取選「<b>所有人</b>」（Anyone，不是要 Google 帳戶的那個），按「部署」。
            <small class="sub">這份程式只用 Apps Script 自己的空間存資料，不會讀你的雲端硬碟、信箱，所以一般不會跳出授權；萬一跳出來，照畫面按「允許」就好。</small></li>
          <li><b>把「網頁應用程式網址」貼過來</b>（/exec 結尾）
            <div class="row"><input class="url-in" placeholder="https://script.google.com/macros/s/…/exec" aria-label="網頁應用程式網址" value=${url}
              onInput=${function (e) { setUrl(e.target.value); }} onKeyDown=${function (e) { if (e.key === 'Enter') connectUrl(); }} /></div></li>
          <li>${nameBox}</li>
        </ol>
        ${errBox}
        <div class="row"><button class="btn primary big" disabled=${!!busy} onClick=${connectUrl}><${Icon} n="cloud" />${busy === 'connect' ? '連線中…' : '連線'}</button></div>`
        : html`<div class="steps-2">
          <p>在電腦上打開「設定 → 雲端同步」，按「複製設定碼」，用 LINE 傳給自己，再貼到這裡：</p>
          <textarea class="code-in" rows="3" placeholder="KFS1.……" aria-label="設定碼" value=${scode} onInput=${function (e) { setScode(e.target.value); }}></textarea>
          ${IS_WEB && navigator.clipboard && navigator.clipboard.readText ? html`<div class="row"><button class="btn" onClick=${function () {
            navigator.clipboard.readText().then(function (t) { setScode(t || ''); }, function () { setErr('讀不到剪貼簿：請長按上面的框框 →「貼上」'); });
          }}><${Icon} n="copy" />貼上</button></div>` : null}
          ${nameBox}
          ${errBox}
          <div class="row"><button class="btn primary big" disabled=${!!busy} onClick=${connectCode}><${Icon} n="cloud" />${busy === 'connect' ? '連線中…' : '連線'}</button></div>
          <p class="hint">${IS_WEB ? '連上後會自動下載雲端的資料。' : '連上後，如果這台原本也有資料，會問你要用哪一份。'}</p></div>`}
      </div>`;
    }

    var mode = cfg.enabled ? st.mode : 'off';
    var holder = st.lock && st.lock.devName;
    var sm = {
      editing: { cls: 'ok', icon: 'cloud', title: '已連上雲端，' + DEV_THIS + '可以編輯', sub: st.pending || st.pushing ? '正在上傳修改…' : st.lastOkAt ? '最後同步 ' + hhmm(st.lastOkAt) : '' },
      readonly: { cls: 'ro', icon: 'eye', title: '只能看：「' + (holder || '另一台電腦') + '」正在編輯', sub: '要在' + DEV_THIS + '改，請按「接手編輯」' },
      connecting: { cls: 'busy', icon: 'cloud', title: '正在跟雲端同步…', sub: '' },
      offline: { cls: 'warn', icon: 'cloudOff', title: '現在連不上雲端', sub: (st.error ? st.error + '。' : '') + '改的資料先存在' + DEV_THIS + '，連上後會自動上傳' },
      error: { cls: 'err', icon: 'alert', title: '雲端同步有問題', sub: st.error },
      conflict: { cls: 'warn', icon: 'alert', title: '等你選擇要用哪一份資料', sub: '' },
      off: { cls: 'off', icon: 'cloudOff', title: DEV_THIS + '的雲端同步已停用', sub: '雲端的資料還在；重新啟用就會再同步' }
    }[mode] || { cls: 'off', icon: 'cloud', title: '', sub: '' };
    var setup = S.makeSetupCode(cfg.url, cfg.key);
    var wifeLink = views && views.wife ? cfg.url + '?v=' + views.wife : '';
    var meLink = views && views.me ? cfg.url + '?v=' + views.me : '';
    var cloudVer = (st.cloud && st.cloud.ver) || cfg.cloudVer || '';
    var outdated = !!cloudVer && verLess(cloudVer, CLOUD_VER);
    var confirms = {
      wife: { title: '換新' + sp + '的連結', msg: '換新以後，舊的連結就不能用了，要把新的連結再傳給' + sp + '。要換嗎？', ok: '換新連結',
        run: function () { return a.views('rotate', 'wife').then(function (v) { setViews(v); p.toast('已換新' + sp + '的連結，記得把新的傳給她'); }); } },
      me: { title: '換新我的連結', msg: '換新以後，舊的連結就不能用了。要換嗎？', ok: '換新連結',
        run: function () { return a.views('rotate', 'me').then(function (v) { setViews(v); p.toast('已換新你的連結'); }); } },
      disable: { title: '停用雲端同步', msg: '停用後，' + DEV_THIS + '的資料只存在' + DEV_THIS + '，不會再跟雲端同步。\n（雲端的資料不會刪掉，之後可以重新啟用）', ok: '停用',
        run: function () { return a.disable().then(function () { p.toast('已停用' + DEV_THIS + '的雲端同步'); }); } },
      reset: { title: '清除雲端設定', msg: '要清除' + DEV_THIS + '的雲端設定（網址、金鑰）嗎？\n之後要重新貼設定碼' + (IS_WEB ? '' : '，或重新部署雲端程式') + '。\n雲端的資料、' + DEV_THIS + '的資料都不會刪掉。', ok: '清除設定',
        run: function () { return a.reset().then(function () { setViews(null); setCode(''); p.toast('已清除雲端設定'); }); } }
    };
    var cfm = confirm && confirms[confirm];
    return html`<div class="cloud">
      <div class=${'cloud-status ' + sm.cls}><${Icon} n=${sm.icon} />
        <div class="cs-text"><b>${sm.title}</b>${sm.sub ? html`<small>${sm.sub}</small>` : null}</div>
        <div class="cs-act">
          ${mode === 'readonly' ? html`<button class="btn primary" onClick=${a.takeover}>接手編輯</button>` : null}
          ${cfg.enabled ? html`<button class="btn" onClick=${a.syncNow}><${Icon} n="refresh" />立即同步</button>`
            : html`<button class="btn primary" onClick=${function () { run('enable', a.enable); }}>重新啟用</button>`}
        </div></div>
      ${errBox}
      <div class="set-section">${nameBox}</div>
      <div class="set-section"><h3><${Icon} n="link" />另一台電腦、手機</h3>
        <p class="hint">在另一台電腦（或手機網頁版）的卡費管家打開「設定 → 雲端同步 → 我有設定碼」，貼上這段就好（不用再弄 Apps Script）。</p>
        <div class="copy-row"><code class="mono">${setup.slice(0, 26)}…</code>
          <button class="btn" onClick=${function () { a.copy(setup, '已複製設定碼，用 LINE 傳給自己，到另一台電腦貼上'); }}><${Icon} n="copy" />複製設定碼</button></div>
        <p class="hint warn-text">設定碼就像這份資料的鑰匙：只傳給自己，不要貼到群組。</p></div>
      <div class="set-section"><h3><${Icon} n="phone" />手機查看</h3>
        ${views ? html`<div class="view-list">
            <div class="view-row"><div><b>${sp}的連結</b><small>只看得到${sp}要出的部分（跟「${sp}的報告」一樣）</small></div>
              <button class="btn primary" onClick=${function () { a.copy(wifeLink, '已複製' + sp + '的連結，用 LINE 傳給她'); }}><${Icon} n="copy" />複製連結</button>
              <button class="btn small" onClick=${function () { setConfirm('wife'); }}>換新連結</button></div>
            <div class="view-row"><div><b>${me}的連結</b><small>看得到全部，只能看、不能改</small></div>
              <button class="btn" onClick=${function () { a.copy(meLink, '已複製你的連結，用 LINE 傳給自己'); }}><${Icon} n="copy" />複製連結</button>
              <button class="btn small" onClick=${function () { setConfirm('me'); }}>換新連結</button></div></div>
          <p class="hint">手機點開連結就能看，不用裝 App、不用登入；看到的是雲端最新的資料，重新打開就會更新。連結換新後，舊的就不能用了。</p>`
        : html`<p class="hint">${mode === 'editing' || mode === 'readonly' ? '讀取中…' : '連上雲端後才拿得到手機連結。'}</p>`}</div>
      <div class="set-section"><h3><${Icon} n="cloud" />雲端程式</h3>
        ${outdated ? (IS_WEB ? html`<div class="cloud-warn"><b>雲端程式是 v${cloudVer}，新版是 v${CLOUD_VER}</b>
            <p>同步照樣可以用。要更新雲端程式，請在電腦版的「設定 → 雲端同步 → 雲端程式」照步驟更新（網址不會變）。</p></div>`
          : html`<div class="cloud-warn"><b>雲端程式是 v${cloudVer}，新版是 v${CLOUD_VER}</b>
            <p>同步照樣可以用。換成新的，老婆的連結才會有深夜模式：</p>
            <ol><li>按下面「複製程式碼」</li><li>到 Apps Script 把程式碼整份換掉、存檔</li><li>「部署 → 管理部署作業」→ 鉛筆圖示 → 版本選「新版本」→「部署」（網址不會變）</li></ol></div>`)
          : html`<p class="hint">${cloudVer ? '雲端程式 v' + cloudVer + '（是最新的）。' : ''}${cfg.where ? '資料放在：' + cfg.where : ''}</p>`}
        ${IS_WEB ? null : html`<div class="row"><button class="btn" disabled=${!!busy} onClick=${copyCode}><${Icon} n="copy" />${busy === 'code' ? '準備中…' : '複製程式碼'}</button></div>
        ${codeBox}`}</div>
      <div class="set-section"><h3><${Icon} n="history" />雲端的歷史版本</h3>
        <p class="hint">雲端會自動留舊版本（換一台改時、或同一台每隔 20 分鐘留一份，最多 30 份）。需要時可以取回來存成${DEV_THIS}的備份，再到「資料」分頁還原。</p>
        ${hist ? (hist.list.length ? html`<ul class="backup-list cloud-hist">${hist.list.map(function (h) {
            return html`<li key=${h.rev}><span>${fmtWhen(h.at)}<span class="bk-tag">${h.by || '電腦'}</span><small style="color:var(--ink-3);margin-left:.5rem">第 ${h.rev} 版</small></span>
              <button class="btn small" disabled=${!!busy} onClick=${function () { saveRev(h); }}>存到${DEV_THIS}的備份</button></li>`;
          })}</ul>` : html`<p class="hint">還沒有舊版本。</p>`)
          : html`<div class="row"><button class="btn" disabled=${!!busy || !(mode === 'editing' || mode === 'readonly')} onClick=${loadHist}><${Icon} n="history" />${busy === 'hist' ? '讀取中…' : '查看雲端的歷史版本'}</button></div>`}
        ${hist && hist.usage ? html`<p class="hint">雲端空間：用了 ${kb(hist.usage.bytes)}／${kb(hist.usage.limit)}${hist.usage.bytes > hist.usage.limit * 0.8 ? '（快滿了：舊的歷史版本會自動刪掉）' : ''}</p>` : null}
      </div>
      <div class="set-section"><h3>停用或重新設定</h3>
        <div class="row">
          ${cfg.enabled ? html`<button class="btn" onClick=${function () { setConfirm('disable'); }}>停用${DEV_THIS}的雲端同步</button>` : null}
          <button class="btn" onClick=${function () { setConfirm('reset'); }}>清除設定，重新設定</button></div>
        <p class="hint">停用、清除都不會刪掉雲端的資料，也不會動到${DEV_THIS}的資料。</p></div>
      ${cfm ? html`<${Confirm} title=${cfm.title} msg=${cfm.msg} okText=${cfm.ok} onCancel=${function () { setConfirm(null); }}
        onOk=${function () { setConfirm(null); run(confirm, cfm.run); }} />` : null}
    </div>`;
  }

  /* ---------- 設定 → 手機安全（網頁版） ---------- */
  function SecuritySettings(p) {
    var sec = PLAT.security;
    var is = useState(sec.info), inf = is[0], setInf = is[1];
    var bs = useState(''), busy = bs[0], setBusy = bs[1];
    var cs = useState(false), wipeAsk = cs[0], setWipeAsk = cs[1];
    function refresh() { setInf(sec.info()); }
    /* Face ID 要在按下去的當下呼叫（iPhone 規定），所以先呼叫、再等結果 */
    function run(label, promise, okMsg) {
      setBusy(label);
      Promise.resolve(promise).then(function (r) {
        setBusy(''); refresh();
        if (r !== false && okMsg) p.toast(okMsg, { ms: 5000 });
      }, function (e) {
        setBusy(''); refresh();
        if (e && e.message) p.toast(e.message, { err: true, ms: 8000 });
      });
    }
    var faceText = inf.face === 'prf' ? '已開啟：打開卡費管家時用 Face ID 解鎖（資料用 Face ID 產生的金鑰加密）。'
      : inf.face === 'gate' ? '已開啟：打開卡費管家時用 Face ID 解鎖。（這支手機的瀏覽器不支援用 Face ID 產生金鑰，資料改用手機裡的金鑰加密，Face ID 當門鎖用）'
        : inf.faceSupported ? '還沒開啟：現在打開卡費管家要輸入 6 位數密碼。開啟後看一下就能解鎖。' : '這個瀏覽器不能用 Face ID（要用 iPhone 的 Safari，加到主畫面後打開）。';
    return html`<div class="secset">
      <div class="set-section"><h3><${Icon} n="face" />Face ID</h3>
        <p class="hint">${faceText}</p>
        <div class="btn-row">
          ${inf.face ? html`<button class="btn" disabled=${!!busy} onClick=${function () { run('face', sec.enableFace(), '已重新設定 Face ID'); }}>${busy === 'face' ? '設定中…' : '重新設定 Face ID'}</button>
              <button class="btn" disabled=${!!busy} onClick=${function () { run('noface', sec.disableFace(), '已關掉 Face ID，之後用密碼解鎖'); }}>關掉 Face ID</button>`
            : html`<button class="btn primary" disabled=${!!busy || !inf.faceSupported} onClick=${function () { run('face', sec.enableFace(), '已開啟 Face ID'); }}><${Icon} n="face" />${busy === 'face' ? '設定中…' : '開啟 Face ID'}</button>`}
        </div></div>
      <div class="set-section"><h3><${Icon} n="lock" />密碼（6 位數）</h3>
        <p class="hint">Face ID 認不出來、或還沒開 Face ID 時，用這組密碼解鎖。</p>
        <div class="btn-row"><button class="btn" disabled=${!!busy} onClick=${function () { run('pin', sec.changePin(), '已改好密碼'); }}>改密碼</button></div></div>
      <div class="set-section"><h3>自動鎖起來</h3>
        <p class="hint">切到別的 App、或手機螢幕關掉超過這個時間，回來要再解鎖一次。關掉 App 重新打開一定要解鎖。</p>
        <div class="font-choices">${[[0, '馬上'], [1, '1 分鐘'], [5, '5 分鐘'], [15, '15 分鐘']].map(function (o) {
          return html`<button key=${o[0]} class=${inf.autoLockMin === o[0] ? 'on' : ''} onClick=${function () { sec.setAutoLock(o[0]); refresh(); }}>${o[1]}</button>`;
        })}</div>
        <div class="btn-row"><button class="btn" onClick=${function () { PLAT.lockNow(); }}><${Icon} n="lock" />現在鎖起來</button></div></div>
      <div class="set-section"><h3>清除這支手機的資料</h3>
        <p class="hint">忘記密碼又不能用 Face ID、或不再用這支手機時用。只會刪掉這支手機裡的資料和設定；雲端、電腦裡的資料都不會動，之後重新貼設定碼就能再下載回來。</p>
        ${p.pending ? html`<p class="hint warn-text">注意：這支手機還有修改沒傳到雲端，清除後就沒了。</p>` : null}
        <div class="btn-row"><button class="btn" onClick=${function () { setWipeAsk(true); }}>清除這支手機的資料…</button></div></div>
      ${wipeAsk ? html`<${Confirm} title="清除這支手機的資料" danger=${true} okText="清除"
        msg=${'要刪掉這支手機裡的卡費管家資料、密碼、Face ID 設定和雲端設定嗎？\n雲端、電腦裡的資料不會動。' + (p.pending ? '\n⚠ 還有修改沒傳到雲端，會一起刪掉。' : '')}
        onCancel=${function () { setWipeAsk(false); }} onOk=${function () { setWipeAsk(false); sec.wipe(); }} />` : null}
    </div>`;
  }

  /* ---------- 讀不到資料時 ---------- */
  function ErrorScreen(p) {
    var bs = useState(null), list = bs[0], setList = bs[1];
    useEffect(function () { api('backups').then(function (r) { setList(r.items || []); }).catch(function () { setList([]); }); }, []);
    return html`<div class="err-screen"><h2>資料讀不出來</h2>
      <p style="white-space:pre-line">${p.error}</p>
      ${p.info && p.info.dataFile ? html`<div class="path">${p.info.dataFile}</div>` : null}
      <h3>可以這樣處理</h3>
      ${list && list.length ? html`<p>從最近的備份還原（建議）：</p><ul class="backup-list">${list.slice(0, 10).map(function (b) {
        return html`<li key=${b.name}><span>${b.time}</span><button class="btn small primary" onClick=${function () {
          api('restore', { name: b.name }).then(function (r) { if (!r.ok) throw new Error(r.error); p.onRestored(r.data); }).catch(function (e) { alert(e.message); });
        }}>還原這份</button></li>`;
      })}</ul>` : html`<p>沒有找到備份。</p>`}
      <p style="margin-top:1rem"><button class="btn" onClick=${p.onFresh}>改用一份新的空白資料（壞掉的檔案會先自動備份）</button></p>
    </div>`;
  }

  /* ---------- 主程式 ---------- */
  function App() {
    var bootS = useState({ phase: 'loading' }), boot = bootS[0], setBoot = bootS[1];
    var dS = useState(null), data = dS[0], setData = dS[1];
    var kS = useState(null), k = kS[0], setK = kS[1];
    var sS = useState(null), sel = sS[0], setSel = sS[1];
    var mS = useState(null), modal = mS[0], setModal = mS[1];
    var svS = useState({ state: 'idle', at: null, err: null }), save = svS[0], setSave = svS[1];
    var tS = useState([]), toasts = tS[0], setToasts = tS[1];
    var nowS = useState(today()), now = nowS[0], setNow = nowS[1];
    var syS = useState({ mode: 'off' }), sync = syS[0], setSync = syS[1];
    var cvS = useState(0), setCfgVer = cvS[1];
    var cnS = useState(null), conflict = cnS[0], setConflict = cnS[1];
    var caS = useState(false), calcOpen = caS[0], setCalcOpen = caS[1];
    var shS = useState(null), sheet = shS[0], setSheet = shS[1];   // 手機：打開的卡片明細
    var qaS = useState(false), adding = qaS[0], setAdding = qaS[1];   // 記一筆
    var fbS = useState(null), focusBill = fbS[0], setFocusBill = fbS[1];   // 按「填帳單」：打開那張卡、游標放在帳單金額
    var fpS = useState(function () { return PLAT && PLAT.getPref ? PLAT.getPref('fontSize') : null; }), fontPref = fpS[0], setFontPref = fpS[1];
    var thS = useState(function () { return window.KafeiTheme ? window.KafeiTheme.get() : 'light'; }), themePref = thS[0], setThemePref = thS[1];   // 畫面顏色（只記在這台）
    var narrow = useNarrow();
    var lastInput = useRef(Date.now());   // 最後一次有人動這台（滑鼠、鍵盤、手指）
    var info = useRef(null);
    var lastSaved = useRef(null);
    var timer = useRef(null);
    var dataRef = useRef(null);
    var cloud = useRef({ cfg: null, ctl: null, transport: null });
    var syncMode = useRef('off');
    var userNav = useRef(false);
    var roToastAt = useRef(0);
    var openAddRef = useRef(null);
    var inboxBusy = useRef(false);
    var cfgQueue = useRef(Promise.resolve());
    dataRef.current = data;
    syncMode.current = sync.mode;
    // 雲端同步中、別台在編輯、等使用者選資料時：這台只能看
    var ro = sync.mode === 'connecting' || sync.mode === 'readonly' || sync.mode === 'conflict';

    var toast = useCallback(function (msg, o) {
      o = o || {};
      var id = M.uid('t');
      setToasts(function (l) { return l.concat([{ id: id, msg: msg, err: o.err, action: o.action }]).slice(-3); }); // 最多疊 3 個，不要蓋住畫面
      setTimeout(function () { setToasts(function (l) { return l.filter(function (t) { return t.id !== id; }); }); }, o.ms || (o.action ? 7000 : 3500));
    }, []);

    function go(key) { userNav.current = true; setK(key); }

    /* 畫面顏色：手機由 theme.js 自己記；電腦存在雲端設定檔（不是帳的資料），下次打開由程式先寫進頁面 */
    function setTheme(v) {
      window.KafeiTheme.set(v);
      v = window.KafeiTheme.get();
      setThemePref(v);
      if (IS_WEB) return;
      var cfg = cloud.current.cfg;
      if (!cfg) { toast('這次先用這個顏色；設定檔讀不到，下次打開會變回原本的', { err: true, ms: 6000 }); return; }
      cfg.theme = v;
      saveCfg(cfg).catch(function (e) { toast('顏色設定沒有存到：' + e.message, { err: true, ms: 6000 }); });
    }
    // 電腦：視窗最上面的標題列也跟著換顏色
    useEffect(function () {
      if (IS_WEB || !window.KafeiTheme) return;
      var tell = function (t) { api('theme', { theme: t }).catch(noop); };
      tell(window.KafeiTheme.shown());
      return window.KafeiTheme.onChange(tell);
    }, []);

    function adopt(raw, isNew) {
      var d = M.normalize(raw || M.newData());
      var key0 = M.openKey(d, today());
      var json = JSON.stringify(d);
      // 檔案跟整理過的格式不一樣（舊版、匯入的）→ 存一次整理過的，之後每次開程式內容都一樣（雲端比對才準）
      lastSaved.current = isNew || JSON.stringify(raw) !== json ? null : json;
      dataRef.current = d;
      setData(d); setK(key0); setBoot({ phase: 'ready' });
      var ctl = cloud.current.ctl;
      if (ctl && !isNew) setTimeout(function () { ctl.changed(); }, 0); // 從備份還原 → 也要傳到雲端
    }

    /* ---------- 雲端同步 ---------- */
    function relay(url, body) { return api('cloud-relay', { url: url, body: body }); }
    /* 一次存一份、照順序：同步紀錄跟「先記著」的那幾筆會搶著存，亂了順序舊的會蓋掉新的 */
    function saveCfg(cfg) {
      setCfgVer(function (v) { return v + 1; });
      var job = cfgQueue.current.then(function () { return api('cloud-config', { op: 'save', cfg: cfg }); })
        .then(function (r) { if (!r.ok) throw new Error(r.error || '雲端設定存不起來'); });
      cfgQueue.current = job.catch(noop);
      return job;
    }
    /* 換成雲端的資料（同時存到這台） */
    function adoptCloud(json) {
      var d = M.normalize(JSON.parse(json));
      var out = JSON.stringify(d);
      dataRef.current = d;
      lastSaved.current = out;
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      setData(d);
      if (!userNav.current) setK(M.openKey(d, today()));
      return api('save', null, '{"data":' + out + '}').then(function (r) {
        if (!r.ok) throw new Error(r.error || '存檔失敗');
        setSave({ state: 'saved', at: r.savedAt, err: null });
        return out;
      });
    }
    function stopSync() {
      var c = cloud.current;
      if (c.ctl) { c.ctl.stop(); c.ctl = null; }
    }
    function startSync() {
      var c = cloud.current;
      stopSync();
      var cfg = c.cfg;
      if (!cfg || !cfg.enabled || !cfg.url || !cfg.key) { setSync({ mode: 'off' }); return; }
      c.ctl = S.create({
        call: c.transport,
        hash: S.sha256Hex,
        cfg: cfg,
        saveCfg: saveCfg,
        getJSON: function () { return dataRef.current ? JSON.stringify(dataRef.current) : null; },
        adopt: adoptCloud,
        backupLocal: function (tag) {
          return flushSave().then(function () { return api('backup', { tag: tag }); }).then(function (r) {
            if (!r.ok && !/不用備份/.test(r.error || '')) throw new Error('備份失敗：' + r.error);
          });
        },
        backupData: function (json, tag) {
          return api('backup-data', null, '{"tag":' + JSON.stringify(tag) + ',"data":' + json + '}').then(function (r) {
            if (!r.ok) throw new Error('備份失敗：' + r.error);
          });
        },
        resolve: function (inf) {
          return new Promise(function (res) {
            setConflict({ info: inf, done: function (choice) { setConflict(null); res(choice); } });
          });
        },
        onChange: setSync,
        onNotice: function (t) { toast(IS_WEB ? t.replace(/這台/g, '這支手機') : t, { ms: 5000 }); },
        timing: SYNC_TIMING,
        // 有人在用這台才拿編輯權；開著沒人碰（或視窗縮小）就讓給正在用的那台
        active: function () { return !document.hidden && Date.now() - lastInput.current < IDLE_MS; }
      });
      c.ctl.start();
      if (SYNC_FAST) window.kafeiSyncState = function () { return c.ctl ? c.ctl.state() : null; }; // 測試用
    }
    function loadCloud() {
      return api('cloud-config', { op: 'load' }).then(function (r) {
        var cfg = (r.ok && r.cfg) || {};
        var mach = (info.current && info.current.machine) || '電腦';
        var changed = false;
        if (cfg.machine !== mach) {
          // 整個資料夾從另一台電腦複製過來：換一個裝置代號，不然兩台會被當成同一台
          if (cfg.machine) { cfg.devId = ''; cfg.devName = ''; }
          cfg.machine = mach;
          changed = true;
        }
        if (!cfg.devId) { cfg.devId = S.randomId(18); changed = true; }
        if (!cfg.devName) { cfg.devName = mach; changed = true; }
        cloud.current.cfg = cfg;
        cloud.current.transport = S.makeTransport({ getCfg: function () { return cloud.current.cfg; }, relay: IS_WEB ? null : relay, appVer: info.current.version });
        return (changed && cfg.key ? saveCfg(cfg) : Promise.resolve()).then(startSync);
      }).catch(function (e) { toast('雲端設定讀不到：' + e.message, { err: true, ms: 6000 }); });
    }

    var cloudAct = {
      prepareKey: function () {
        var cfg = cloud.current.cfg;
        if (cfg.key) return Promise.resolve(cfg.key);
        cfg.key = S.randomId(24);
        return saveCfg(cfg).then(function () { return cfg.key; });
      },
      buildCode: function (key) {
        function get(path) {
          return fetch(path, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('讀不到 ' + path); return r.text(); });
        }
        return Promise.all([get('cloud/kafei-cloud.gs'), get('model.js'), get('report.js')]).then(function (a) {
          var d = today();
          return S.buildCloudCode(a[0], a[1], a[2], key, CLOUD_VER, d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate());
        });
      },
      connect: function (url, key) {
        var cfg = cloud.current.cfg;
        var cand = { url: url, key: key, devId: cfg.devId, devName: cfg.devName };
        var t = S.makeTransport({ getCfg: function () { return cand; }, relay: IS_WEB ? null : relay, appVer: info.current.version });
        return t({ op: 'hello' }).then(function (r) {
          if (!r.ok) {
            if (r.code === 'auth') {
              throw new Error(key === cfg.key && !cfg.url
                ? '金鑰對不上：Apps Script 裡要貼「這台」剛剛複製的程式碼（整份重貼、存檔，再部署新版本）'
                : '金鑰對不上：設定碼跟雲端程式不是同一組，請到第一台電腦重新複製設定碼');
            }
            throw new Error(r.error || '連線失敗');
          }
          if (r.app !== 'kafei-cloud') throw new Error('這個網址不是卡費管家的雲端程式');
          if (r.proto !== S.PROTO) throw new Error('雲端程式的版本不合，請複製新的程式碼重新部署');
          if (cfg.connectedUrl !== url) { cfg.syncedRev = 0; cfg.syncedHash = ''; cfg.sentHash = ''; cfg.views = null; }
          cfg.url = url;
          cfg.key = key;
          cfg.enabled = true;
          cfg.connectedUrl = url;
          cfg.where = r.where || '';
          cfg.cloudVer = r.ver || '';
          return saveCfg(cfg).then(function () { startSync(); return r; });
        });
      },
      setName: function (n) {
        var cfg = cloud.current.cfg;
        n = String(n || '').trim().slice(0, 20);
        if (!n || n === cfg.devName) return Promise.resolve();
        cfg.devName = n;
        if (!cfg.key) { setCfgVer(function (v) { return v + 1; }); return Promise.resolve(); }
        return saveCfg(cfg);
      },
      syncNow: function () { if (cloud.current.ctl) cloud.current.ctl.syncNow(); },
      takeover: function () { if (cloud.current.ctl) cloud.current.ctl.takeover(); },
      views: function (action, which) {
        return cloud.current.transport({ op: 'views', action: action, which: which }).then(function (r) {
          if (!r.ok) throw new Error(r.error || '拿不到手機連結');
          var cfg = cloud.current.cfg;
          cfg.views = { wife: r.wife, me: r.me };
          return saveCfg(cfg).then(function () { return cfg.views; });
        });
      },
      disable: function () {
        var c = cloud.current;
        return (c.ctl ? c.ctl.beforeClose(5000) : Promise.resolve()).then(function () {
          stopSync();
          c.cfg.enabled = false;
          setSync({ mode: 'off' });
          return saveCfg(c.cfg);
        });
      },
      enable: function () {
        var c = cloud.current;
        c.cfg.enabled = true;
        return saveCfg(c.cfg).then(startSync);
      },
      reset: function () {
        var c = cloud.current;
        return (c.ctl ? c.ctl.beforeClose(5000) : Promise.resolve()).then(function () {
          stopSync();
          setSync({ mode: 'off' });
          c.cfg = { devId: c.cfg.devId, devName: c.cfg.devName, machine: c.cfg.machine, inbox: c.cfg.inbox, theme: c.cfg.theme };
          return saveCfg(c.cfg);
        });
      },
      history: function () {
        return cloud.current.transport({ op: 'history' }).then(function (r) {
          if (!r.ok) throw new Error(r.error || '拿不到雲端的歷史版本');
          return { list: r.list || [], usage: r.usage || null };
        });
      },
      saveRev: function (rev) {
        return cloud.current.transport({ op: 'getrev', rev: rev }).then(function (r) {
          if (!r.ok) throw new Error(r.error || '雲端找不到這個版本');
          return api('backup-data', null, '{"tag":' + JSON.stringify('雲端第' + rev + '版') + ',"data":' + r.data + '}');
        }).then(function (r) {
          if (!r.ok) throw new Error('備份失敗：' + r.error);
        });
      },
      openScript: function () {
        if (IS_WEB) { window.open('https://script.google.com/home', '_blank', 'noopener'); return Promise.resolve(); }
        return api('open-url', { which: 'script' }).then(function (r) { if (!r.ok) throw new Error(r.error); });
      },
      copy: function (text, msg) {
        var job; // 在按下去的當下呼叫（iPhone 規定）
        try { job = navigator.clipboard.writeText(text); } catch (e) { job = Promise.reject(e); }
        return Promise.resolve(job).then(function () { toast(msg); }, function () {
          toast('複製失敗：請打開旁邊的「自己選取複製」', { err: true, ms: 6000 });
        });
      }
    };

    useEffect(function () {
      var alive = true;
      api('load').then(function (r) {
        if (!alive) return;
        info.current = r.info;
        if (!r.ok) { setBoot({ phase: 'error', error: r.error }); return; }
        adopt(r.data, r.data == null);
        loadCloud();
      }).catch(function (e) { if (alive) setBoot({ phase: 'error', error: e.message }); });
      var t = setInterval(function () { setNow(today()); }, 60000);
      function stopDrop(e) { e.preventDefault(); }
      // 右鍵選單只留在輸入框（複製、貼上用）
      function onMenu(e) {
        if (!IS_WEB && !(e.target && e.target.closest && e.target.closest('input, textarea, select'))) e.preventDefault();
      }
      function onKey(e) {
        // F5／Ctrl+R 重新整理前先把還沒存的存好
        if (!IS_WEB && (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R')))) {
          e.preventDefault();
          var f = window.kafeiFlush ? window.kafeiFlush() : Promise.resolve();
          Promise.resolve(f).then(function () { location.reload(); }, function () { location.reload(); });
        }
        if (e.key === 'F2') { e.preventDefault(); setCalcOpen(function (o) { return !o; }); }
        if (e.key === 'F4' && !e.altKey) { e.preventDefault(); if (openAddRef.current) openAddRef.current(); }
      }
      // 視窗回到前景：問一下雲端有沒有新的（網頁版由 platform 處理切到背景、切回來）
      function wake() { var ctl = cloud.current.ctl; if (ctl && !document.hidden) ctl.wake(); }
      // 有人在用：閒置後第一次動 → 手上沒有編輯權就馬上去拿
      var lastMove = 0;
      function onAct(e) {
        var t0 = Date.now();
        if (e && e.type === 'mousemove') { if (t0 - lastMove < 1000) return; lastMove = t0; }
        var wasIdle = t0 - lastInput.current >= IDLE_MS;
        lastInput.current = t0;
        var ctl = cloud.current.ctl;
        if (wasIdle && ctl) ctl.poke();
      }
      var acts = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'];
      window.addEventListener('dragover', stopDrop);
      window.addEventListener('drop', stopDrop);
      window.addEventListener('contextmenu', onMenu);
      window.addEventListener('keydown', onKey);
      acts.forEach(function (n) { window.addEventListener(n, onAct, { passive: true, capture: true }); });
      if (!IS_WEB) {
        document.addEventListener('visibilitychange', wake);
        window.addEventListener('focus', wake);
      }
      // 網頁版：切到別的 App → 存好、上傳、放掉編輯權；切回來 → 重新跟雲端對；鎖起來之前 → 全部收好
      if (PLAT && PLAT.setHooks) {
        PLAT.setHooks({
          background: function () {
            lastInput.current = 0;
            return flushRef.current().catch(noop).then(function () {
              var ctl = cloud.current.ctl;
              return ctl ? ctl.beforeClose(4000, { keepalive: true }) : null;
            });
          },
          foreground: function () {
            lastInput.current = Date.now();
            setNow(today());
            var ctl = cloud.current.ctl;
            if (ctl) ctl.resume();
          },
          beforeLock: function () { return window.kafeiBeforeClose ? window.kafeiBeforeClose() : Promise.resolve(); }
        });
      }
      return function () {
        alive = false;
        clearInterval(t);
        window.removeEventListener('dragover', stopDrop);
        window.removeEventListener('drop', stopDrop);
        window.removeEventListener('contextmenu', onMenu);
        window.removeEventListener('keydown', onKey);
        acts.forEach(function (n) { window.removeEventListener(n, onAct, { passive: true, capture: true }); });
        document.removeEventListener('visibilitychange', wake);
        window.removeEventListener('focus', wake);
        if (PLAT && PLAT.setHooks) PLAT.setHooks(null);
        stopSync();
        window.kafeiBeforeClose = null;
        window.kafeiFlush = null;
      };
    }, []);

    /* 還沒跟雲端對好（剛打開、剛切回來）就先記的那幾筆：放在 cfg.inbox，跟雲端設定一起存（手機版有加密），
     * 對好了、這台可以改了才加進去，所以不會跟雲端的新資料打架，關掉再開也還在。編號一樣的不會加第二次 */
    function inboxOf() { var c = cloud.current.cfg; return (c && c.inbox) || []; }
    function holdOff() {
      var c = cloud.current, g = c.cfg, m = syncMode.current;
      if (m === 'connecting' || m === 'readonly' || m === 'conflict') return true;
      if (m === 'off') return !!(g && g.enabled && g.url && g.key); // 有開雲端、只是還沒開始同步（剛打開那一瞬間）
      return !!(c.ctl && c.ctl.unsure());
    }
    function drainInbox() {
      var list = inboxOf();
      if (!list.length || inboxBusy.current || !dataRef.current || holdOff()) return;
      inboxBusy.current = true;
      var gone = list.filter(function (q) { return !dataRef.current.cards.some(function (c) { return c.id === q.card; }); });
      update(function (d) {
        list.forEach(function (q) {
          var card = d.cards.find(function (c) { return c.id === q.card; }), cm = d.months[q.k] && d.months[q.k].cards[q.card];
          if (card && !(cm && cm.items.some(function (i) { return i.id === q.it.id; }))) q.made = M.addItem(d, q.k, card, q.it, today()) || q.made;
        });
      });
      gone.forEach(function (q) { toast('「' + q.name + '」這張卡已經刪掉了，剛剛記的 ' + (q.it.name ? q.it.name + ' ' : '') + fmt(q.it.amount) + ' 沒有加進去', { err: true, ms: 12000 }); });
      setTimeout(function () {
        flushRef.current().catch(noop).then(function () {
          inboxBusy.current = false;
          var saved = lastSaved.current || '', cfg = cloud.current.cfg;
          var left = inboxOf().filter(function (q) { return gone.indexOf(q) < 0 && saved.indexOf('"' + q.it.id + '"') < 0; }); // 真的存進去了才清掉
          if (!cfg || left.length === inboxOf().length) return;
          cfg.inbox = left;
          return saveCfg(cfg);
        }).catch(noop);
      }, 50);
    }
    var drainRef = useRef(null);
    drainRef.current = drainInbox;
    useEffect(function () { if (boot.phase === 'ready') drainRef.current(); }, [sync, boot.phase]);

    var fontSize = fontPref || (data && data.settings.fontSize);
    useEffect(function () {
      if (fontSize) document.documentElement.setAttribute('data-font', fontSize);
    }, [fontSize]);
    useEffect(function () {
      var cl = document.documentElement.classList;
      cl.toggle('narrow', narrow);
      cl.toggle('calc-open', narrow && calcOpen);
      if (!narrow && sheet) setSheet(null);
    }, [narrow, calcOpen]);
    useEffect(function () { setSheet(null); window.scrollTo(0, 0); }, [k]);

    function doSave(json) {
      setSave(function (s) { return { state: 'saving', at: s.at, err: null }; });
      return api('save', null, '{"data":' + json + '}').then(function (r) {
        if (!r.ok) throw new Error(r.error || '存檔失敗');
        lastSaved.current = json;
        setSave({ state: 'saved', at: r.savedAt, err: null });
        var ctl = cloud.current.ctl;
        if (ctl) ctl.changed();
      }).catch(function (e) {
        setSave({ state: 'error', at: null, err: e.message });
        toast('存檔失敗：' + e.message, { err: true, ms: 6000 });
      });
    }
    useEffect(function () {
      if (!data) return;
      var json = JSON.stringify(data);
      if (json === lastSaved.current) return;
      setSave(function (s) { return { state: 'dirty', at: s.at, err: null }; });
      clearTimeout(timer.current);
      timer.current = setTimeout(function () { timer.current = null; doSave(json); }, 350);
    }, [data]);

    var flushRef = useRef(null);
    flushRef.current = flushSave;
    function flushSave() {
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      if (!dataRef.current) return Promise.resolve();
      var json = JSON.stringify(dataRef.current);
      if (json === lastSaved.current) return Promise.resolve();
      return doSave(json);
    }
    /* 關程式前：存檔 → 把還沒上傳的傳到雲端、放掉編輯權（最多 8 秒）→ 通知可以關 */
    window.kafeiBeforeClose = function () {
      return flushSave().catch(noop).then(function () {
        var ctl = cloud.current.ctl;
        return ctl ? ctl.beforeClose(8000) : null;
      }).catch(noop).then(function () { return api('close-ready'); }).catch(noop);
    };
    window.kafeiFlush = flushSave;

    var update = useCallback(function (fn) {
      var m = syncMode.current;
      if (m === 'connecting' || m === 'readonly' || m === 'conflict') {
        var t = Date.now();
        if (t - roToastAt.current > 2500) {
          roToastAt.current = t;
          toast(m === 'connecting' ? '正在跟雲端同步，等一下就可以改' : m === 'conflict' ? '請先選要用哪一份資料'
            : DEV_THIS + '現在只能看。要修改請按上面的「接手編輯」', { err: true });
        }
        return;
      }
      setData(function (d) { var n = structuredClone(d); fn(n); return n; });
    }, []);

    if (boot.phase === 'loading') return html`<div class="boot">卡費管家載入中…</div>`;
    if (boot.phase === 'error') {
      return html`<${ErrorScreen} error=${boot.error} info=${info.current}
        onRestored=${function (raw) { adopt(raw, false); }}
        onFresh=${function () { adopt(null, true); }} />`;
    }

    var month = data.months[k];
    var mc = M.monthCalc(data, k, now);

    function updateCard(card, fn) {
      update(function (d) {
        var m = d.months[k]; if (!m) return;
        var cm = m.cards[card.id] || (m.cards[card.id] = M.newCardMonth(card));
        fn(cm);
      });
    }
    function togglePaid(card) {
      updateCard(card, function (cm) { cm.paid = !cm.paid; cm.paidAt = cm.paid ? M.isoDate(now) : null; });
    }
    function updateFixed(item, patch) {
      update(function (d) {
        var m = d.months[k]; if (!m) return;
        var e = m.fixed[item.id] || (m.fixed[item.id] = { include: false, amount: item.amount, paid: false, paidAt: null });
        Object.keys(patch).forEach(function (x) { e[x] = patch[x]; });
        if (!e.include) { e.paid = false; e.paidAt = null; }
      });
    }
    /* 刪一筆扣抵或明細。復原只把那一筆放回原位，刪掉之後改的其他東西都留著 */
    function removeEntry(card, list, id, label) {
      var kk = k, m0 = dataRef.current.months[kk], cm0 = m0 && m0.cards[card.id];
      var at = cm0 ? cm0[list].findIndex(function (q) { return q.id === id; }) : -1;
      if (at < 0 || ro) return;
      var cut = M.clone(cm0[list][at]);
      updateCard(card, function (x) { x[list] = x[list].filter(function (q) { return q.id !== id; }); });
      toast('已刪掉' + label, { action: { label: '復原', run: function () {
        update(function (d) {
          var m = d.months[kk], cm = m && m.cards[card.id];
          if (!cm || cm[list].some(function (q) { return q.id === id; })) return;
          cm[list].splice(Math.min(at, cm[list].length), 0, cut);
        });
      } } });
    }
    /* 記一筆：月份還沒建立就一起建立；復原只拿掉這一筆（月份是這次建的、裡面沒別的東西，就一起收掉） */
    function addQuick(card, kk, it, again) {
      var id = M.uid('i'), q = { k: kk, card: card.id, name: card.name, made: false, it: { id: id, name: it.name, amount: it.amount, split: it.split } };
      var cfg = cloud.current.cfg, later = !!cfg && holdOff();
      if (later) {
        cfg.inbox = inboxOf().concat([q]);
        saveCfg(cfg).catch(function (e) {
          cfg.inbox = inboxOf().filter(function (x) { return x !== q; });
          toast('剛剛那一筆沒有存到，請再記一次（' + e.message + '）', { err: true, ms: 10000 });
        });
      } else {
        update(function (d) { q.made = M.addItem(d, kk, card, q.it, today()); });
      }
      var who = { half: '對半', wife: data.settings.spouseName, me: data.settings.meName }[it.split];
      var undo = function () {
        var c = cloud.current.cfg, left = inboxOf().filter(function (x) { return x.it.id !== id; });
        if (c && left.length !== inboxOf().length) { c.inbox = left; saveCfg(c).catch(noop); }
        var m0 = dataRef.current.months[kk], cm0 = m0 && m0.cards[card.id];
        if (!cm0 || !cm0.items.some(function (x) { return x.id === id; })) return; // 還沒加進去，拿掉暫存的就好
        update(function (d) {
          var m = d.months[kk], cm = m && m.cards[card.id];
          if (!cm) return;
          cm.items = cm.items.filter(function (x) { return x.id !== id; });
          if (q.made && !m.memo && !Object.keys(m.cards).some(function (c) { return M.hasData(m.cards[c]); }) && !Object.keys(m.fixed).some(function (f) { return m.fixed[f].paid; })) delete d.months[kk];
        });
      };
      // 接著記下一筆時不跳提示（會蓋住數字鍵），「記好了」和復原顯示在記一筆的畫面裡
      if (!again) toast((later ? '先記下來了，' : '已記到 ') + M.parseKey(kk).m + ' 月 ' + card.name + '：' + (it.name ? it.name + ' ' : '') + fmt(it.amount) + '（' + who + '）'
        + (later ? (addOff ? '。接手編輯就會加進去' : '。跟雲端對好就加進去') : ''), { ms: 7000, action: { label: '復原', run: undo } });
      return undo;
    }
    /* 刪掉沒用過的卡片、固定支出（用過的只能停用，不然舊月份會對不起來） */
    function removeSetting(list, id, label) {
      var at = dataRef.current[list].findIndex(function (x) { return x.id === id; });
      if (at < 0 || ro) return;
      var cut = M.clone(dataRef.current[list][at]), bag = list === 'cards' ? 'cards' : 'fixed', left = {};
      update(function (d) {
        d[list] = d[list].filter(function (x) { return x.id !== id; });
        Object.keys(d.months).forEach(function (kk) { if (d.months[kk][bag][id]) { left[kk] = d.months[kk][bag][id]; delete d.months[kk][bag][id]; } });
      });
      toast('已刪掉' + label, { action: { label: '復原', run: function () {
        update(function (d) {
          if (d[list].some(function (x) { return x.id === id; })) return;
          d[list].splice(Math.min(at, d[list].length), 0, cut);
          Object.keys(left).forEach(function (kk) { if (d.months[kk] && !d.months[kk][bag][id]) d.months[kk][bag][id] = left[kk]; });
        });
      } } });
    }
    /* 刪掉整個月：先自動備份一份，再刪；馬上按復原就放回來 */
    function removeMonth(kk) {
      var cut = M.clone(dataRef.current.months[kk]);
      if (!cut || ro) return Promise.resolve();
      return flushSave().catch(noop).then(function () { return api('backup', { tag: '刪掉' + M.parseKey(kk).m + '月之前' }); }).catch(noop).then(function () {
        update(function (d) { delete d.months[kk]; });
        toast(M.monthLabel(kk) + '已刪掉', { ms: 10000, action: { label: '復原', run: function () { update(function (d) { if (!d.months[kk]) d.months[kk] = cut; }); } } });
      });
    }

    var latest = M.latestKey(data);
    var settingsOpen = modal === 'settings' || modal === 'settings:cloud';
    var cloudProps = { cfg: cloud.current.cfg || {}, sync: sync, act: cloudAct, sp: data.settings.spouseName, me: data.settings.meName };
    var toggleCalc = function () { setCalcOpen(!calcOpen); };
    var addOff = ro && sync.mode !== 'connecting'; // 還在同步也可以先記（見 addQuick）
    var openAdd = function () { if (addOff) { update(noop); return; } setCalcOpen(false); setAdding(true); }; // 不能記的時候，update 會說為什麼
    openAddRef.current = openAdd;
    var fillBill = function (id) { setFocusBill(id); if (narrow) setSheet(id); else setSel(id); };
    var onFocused = function () { setFocusBill(null); };
    var banner = html`<${SyncBanner} sync=${sync} waiting=${inboxOf().length} takeover=${cloudAct.takeover} openCloud=${function () { setModal('settings:cloud'); }} />`;
    var sheetRow = narrow && month && sheet ? mc.cards.find(function (r) { return r.card.id === sheet; }) : null;
    var chipS = cloudChip(sync);
    return html`<${UI.Provider} value=${{ narrow: narrow, calcOpen: calcOpen }}><div class=${narrow ? 'app phone' : 'app'}>
      <${TopBar} data=${data} k=${k} now=${now} go=${go} save=${save} monthExists=${!!month} sync=${sync} narrow=${narrow}
        calcOpen=${calcOpen} toggleCalc=${toggleCalc} ro=${ro} addOff=${addOff} openAdd=${openAdd}
        open=${setModal} retrySave=${function () { flushSave(); }} />
      ${banner}
      <main>${month
        ? html`<fieldset class="plain" disabled=${ro}><${MonthView} data=${data} k=${k} go=${go} mc=${mc} sel=${sel} setSel=${setSel} now=${now} update=${update} ro=${ro}
            narrow=${narrow} openCard=${setSheet} fillBill=${fillBill} focusBill=${focusBill} onFocused=${onFocused} removeMonth=${removeMonth}
            updateCard=${updateCard} togglePaid=${togglePaid} updateFixed=${updateFixed} removeEntry=${removeEntry} /></fieldset>`
        : html`<${EmptyMonth} data=${data} k=${k} latest=${latest !== k ? latest : null} go=${go} ro=${ro}
            onCreate=${function () { update(function (d) { d.months[k] = M.createMonth(d, k, today()); }); if (!ro) toast(M.monthLabel(k) + '已建立'); }} />`}
      </main>
      ${narrow && html`<${BottomBar} data=${data} monthExists=${!!month} calcOpen=${calcOpen} toggleCalc=${toggleCalc} open=${setModal} addOff=${addOff} openAdd=${openAdd} />`}
      ${sheetRow && html`<${CardSheet} r=${sheetRow} list=${mc.cards} k=${k} data=${data} now=${now} ro=${ro} banner=${banner}
        chip=${chipS ? html`<span class=${'cloud-chip mini ' + chipS.cls}><${Icon} n=${chipS.icon} /></span>` : null}
        go=${setSheet} onClose=${function () { setSheet(null); }} calcOpen=${calcOpen} toggleCalc=${toggleCalc}
        focusBill=${focusBill} onFocused=${onFocused}
        updateCard=${updateCard} onPaid=${function () { togglePaid(sheetRow.card); }} removeEntry=${removeEntry} />`}
      ${adding ? html`<${QuickAdd} data=${data} now=${now} onSave=${addQuick} onClose=${function () { setAdding(false); }} />` : null}
      ${modal === 'report' && month && html`<${ReportModal} data=${data} k=${k} now=${now} update=${update} toast=${toast} ro=${ro} onClose=${function () { setModal(null); }} />`}
      ${modal === 'year' && html`<${YearModal} data=${data} k=${k} now=${now} go=${function (key) { go(key); setModal(null); }} onClose=${function () { setModal(null); }} />`}
      ${settingsOpen && html`<${SettingsModal} key=${modal} tab=${modal === 'settings:cloud' ? 'cloud' : 'cards'} data=${data} update=${update} removeSetting=${removeSetting}
        info=${info.current} toast=${toast} ro=${ro} cloud=${cloudProps}
        theme=${themePref} setTheme=${window.KafeiTheme ? setTheme : null}
        font=${fontPref} setFont=${PLAT && PLAT.setPref ? function (v) { PLAT.setPref('fontSize', v); setFontPref(v); } : null}
        getJSON=${function () { return dataRef.current ? JSON.stringify(dataRef.current) : null; }}
        onRestored=${function (raw) { adopt(raw, false); }} onClose=${function () { setModal(null); }} />`}
      ${conflict && html`<${ConflictDialog} info=${conflict.info} now=${now} onChoose=${conflict.done} />`}
      ${calcOpen && html`<${Calculator} sheet=${narrow} onClose=${function () { setCalcOpen(false); }} toast=${toast} />`}
      <div class="toast-box" aria-live="polite">${toasts.map(function (t) {
        return html`<div key=${t.id} class=${'toast' + (t.err ? ' err' : '')}><span>${t.msg}</span>
          ${t.action && html`<button onClick=${function () { t.action.run(); setToasts(function (l) { return l.filter(function (x) { return x.id !== t.id; }); }); }}>${t.action.label}</button>`}</div>`;
      })}</div>
    </div></${UI.Provider}>`;
  }

  /* 電腦版：直接畫；網頁版：解鎖之後才畫，鎖起來就整個收掉（記憶體裡不留資料） */
  var appRoot = document.getElementById('app');
  function mountApp() { render(html`<${App} />`, appRoot); }
  function unmountApp() { render(null, appRoot); }
  if (PLAT && PLAT.attach) PLAT.attach({ mount: mountApp, unmount: unmountApp });
  else mountApp();
})();
