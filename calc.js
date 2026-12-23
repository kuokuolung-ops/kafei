/* 卡費管家：小計算機（浮動視窗，可以拖著移動；算好的數字可以「帶入」金額欄） */
(function (root) {
  'use strict';

  /* ---------- 算式（不用 eval） ---------- */
  function normalize(s) {
    return String(s || '')
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[×xX＊]/g, '*').replace(/[÷／]/g, '/').replace(/[－−–—]/g, '-').replace(/[＋]/g, '+')
      .replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[．。]/g, '.')
      .replace(/[,，\s]/g, '');
  }

  function tokenize(s) {
    var out = [], i = 0;
    while (i < s.length) {
      var c = s[i];
      if (/[0-9.]/.test(c)) {
        var m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
        if (!m) return null;
        out.push({ t: 'n', v: parseFloat(m[1]) });
        i += m[1].length;
      } else if ('+-*/()'.indexOf(c) >= 0) {
        out.push({ t: c });
        i++;
      } else {
        return null;
      }
    }
    return out;
  }

  var PREC = { '+': 1, '-': 1, '*': 2, '/': 2, neg: 3 };

  /* 回傳 { value } 或 { error } */
  function evaluate(expr) {
    var s = normalize(expr);
    if (!s) return { error: 'empty' };
    var toks = tokenize(s);
    if (!toks) return { error: '看不懂的符號' };
    var outQ = [], ops = [], prev = null;
    for (var i = 0; i < toks.length; i++) {
      var tk = toks[i], unary = false;
      if (tk.t === 'n') {
        if (prev && (prev.t === 'n' || prev.t === ')')) return { error: '少了運算符號' };
        outQ.push(tk);
      } else if (tk.t === '(') {
        if (prev && (prev.t === 'n' || prev.t === ')')) return { error: '少了運算符號' };
        ops.push(tk);
      } else if (tk.t === ')') {
        if (!prev || (prev.t !== 'n' && prev.t !== ')')) return { error: '括號裡沒有數字' };
        while (ops.length && ops[ops.length - 1].t !== '(') outQ.push(ops.pop());
        if (!ops.length) return { error: '括號沒對好' };
        ops.pop();
      } else {
        unary = tk.t === '-' && (!prev || (prev.t !== 'n' && prev.t !== ')'));
        if (unary) {
          ops.push({ t: 'neg' });
        } else {
          if (!prev || (prev.t !== 'n' && prev.t !== ')')) return { error: '運算符號重複' };
          while (ops.length) {
            var top = ops[ops.length - 1];
            if (top.t === '(' || PREC[top.t] < PREC[tk.t]) break;
            outQ.push(ops.pop());
          }
          ops.push(tk);
        }
      }
      prev = unary ? { t: 'op' } : tk;
    }
    if (prev && prev.t !== 'n' && prev.t !== ')') return { error: '算式還沒打完' };
    while (ops.length) {
      var op = ops.pop();
      if (op.t === '(') return { error: '括號沒對好' };
      outQ.push(op);
    }
    var st = [];
    for (var j = 0; j < outQ.length; j++) {
      var q = outQ[j];
      if (q.t === 'n') { st.push(q.v); continue; }
      if (q.t === 'neg') { if (!st.length) return { error: '算式不對' }; st.push(-st.pop()); continue; }
      if (st.length < 2) return { error: '算式不對' };
      var b = st.pop(), a = st.pop(), r;
      if (q.t === '+') r = a + b;
      else if (q.t === '-') r = a - b;
      else if (q.t === '*') r = a * b;
      else { if (b === 0) return { error: '不能除以 0' }; r = a / b; }
      st.push(r);
    }
    if (st.length !== 1 || !isFinite(st[0])) return { error: '算式不對' };
    return { value: Math.round(st[0] * 1e8) / 1e8 };
  }

  /* 邊打邊算：最後是運算符號或括號沒關時，先用前面算得出來的部分 */
  function preview(expr) {
    var s = normalize(expr);
    var r = evaluate(s);
    if (r.value != null) return r;
    var t = s.replace(/[+\-*/(]+$/, '');
    var open = (t.match(/\(/g) || []).length - (t.match(/\)/g) || []).length;
    for (var i = 0; i < open; i++) t += ')';
    return t && t !== s ? evaluate(t) : r;
  }

  function round2(v) { return Math.round(v * 100) / 100; }
  function fmtNum(v) {
    if (v == null || !isFinite(v)) return '';
    var neg = v < 0, a = Math.abs(round2(v));
    var whole = Math.floor(a), frac = Math.round((a - whole) * 100);
    var s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    if (frac) s += '.' + (frac < 10 ? '0' : '') + frac;
    return (neg ? '-' : '') + s.replace(/(\.\d)0$/, '$1');
  }
  /* 顯示用：× ÷ −，數字加千分位 */
  function pretty(expr) {
    return normalize(expr).replace(/\d+(\.\d*)?|\.\d+/g, function (n) {
      var p = n.split('.');
      return p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (p.length > 1 ? '.' + p[1] : '');
    }).replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/\+/g, ' + ')
      .replace(/(^|[(\s])-/g, '$1−').replace(/-/g, ' − ').replace(/\s+/g, ' ').replace(/\(\s/g, '(').replace(/\s\)/g, ')').trim();
  }

  /* 按一個鍵之後的算式（擋掉不合理的組合） */
  function press(expr, key, fresh) {
    var s = normalize(expr);
    var last = s.slice(-1);
    var isOp = function (c) { return '+-*/'.indexOf(c) >= 0; };
    if (/^[0-9]$/.test(key) || key === '00') {
      if (fresh) s = '';
      if (key === '00' && !/[0-9]$/.test(s)) key = '0';
      if (last === ')' && !fresh) s += '*';
      // 單獨的 0 後面再打數字 → 換掉
      if (/(^|[+\-*/(])0$/.test(s) && key !== '.') s = s.slice(0, -1);
      return s + key;
    }
    if (key === '.') {
      if (fresh) s = '';
      var cur = /[0-9.]*$/.exec(s)[0];
      if (cur.indexOf('.') >= 0) return s;
      if (!cur) s += (last === ')' ? '*' : '') + '0';
      return s + '.';
    }
    if (isOp(key)) {
      if (!s) return key === '-' ? '-' : '';
      if (last === '(') return key === '-' ? s + '-' : s;
      if (isOp(last)) {
        if (key === '-' && (last === '*' || last === '/')) return s + '-';
        // 換掉最後的運算符號（連「*-」一起換）
        s = s.replace(/[+\-*/]+$/, '');
        return s ? s + key : (key === '-' ? '-' : '');
      }
      if (last === '.') s = s.slice(0, -1);
      return s + key;
    }
    if (key === '(') {
      if (fresh) s = '';
      if (/[0-9.)]$/.test(s)) s += '*';
      return s + '(';
    }
    if (key === ')') {
      var open = (s.match(/\(/g) || []).length - (s.match(/\)/g) || []).length;
      if (open <= 0 || !/[0-9.)]$/.test(s)) return s;
      return s + ')';
    }
    if (key === 'back') return fresh ? '' : s.slice(0, -1);
    if (key === 'clear') return '';
    return s;
  }

  /* ---------- 記住最後點過的金額欄（帶入用） ---------- */
  var lastAmt = null, listeners = [];
  if (typeof document !== 'undefined') {
    document.addEventListener('focusin', function (e) {
      var t = e.target;
      if (t && t.matches && t.matches('input.amt')) {
        lastAmt = t;
        listeners.forEach(function (fn) { fn(t); });
      }
    });
  }
  function targetInfo() {
    var el = lastAmt;
    if (!el || !document.contains(el)) return null;
    return { el: el, label: el.getAttribute('aria-label') || '金額欄', disabled: !!(el.disabled || el.readOnly) };
  }
  /* 不移動游標（計算機保持在前面）：直接改值、送出 input 跟 blur，金額欄會照平常一樣存檔、加千分位 */
  function insertInto(el, value, center) {
    if (!el || !document.contains(el) || el.disabled || el.readOnly) return false;
    var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new FocusEvent('blur'));
    try { el.scrollIntoView({ block: center ? 'center' : 'nearest' }); } catch (e) { /* 舊瀏覽器 */ }
    el.classList.remove('flash');
    void el.offsetWidth; // 重新開始閃一下
    el.classList.add('flash');
    setTimeout(function () { el.classList.remove('flash'); }, 1200);
    return true;
  }

  /* ---------- 畫面 ---------- */
  function makeComponent(P) {
    var html = P.html, useState = P.useState, useEffect = P.useEffect, useRef = P.useRef;
    // 跟電腦鍵盤右邊的數字鍵一樣排；括號用鍵盤打
    var KEYS = [
      ['clear', 'C', 'fn', '清除'], ['back', '⌫', 'fn', '倒退'], ['/', '÷', 'op', '除'], ['*', '×', 'op', '乘'],
      ['7', '7'], ['8', '8'], ['9', '9'], ['-', '−', 'op', '減'],
      ['4', '4'], ['5', '5'], ['6', '6'], ['+', '+', 'op', '加'],
      ['1', '1'], ['2', '2'], ['3', '3'], ['=', '=', 'eq', '等於'],
      ['0', '0'], ['00', '00'], ['.', '.', '', '小數點']
    ];
    function loadPos() {
      try { var p = JSON.parse(localStorage.getItem('kafeiCalcPos') || 'null'); if (p && isFinite(p.x) && isFinite(p.y)) return p; } catch (e) { /* 沒有就用預設位置 */ }
      return null;
    }
    function savePos(p) { try { localStorage.setItem('kafeiCalcPos', JSON.stringify(p)); } catch (e) { /* 存不了沒關係 */ } }
    /* 整個計算機都要留在視窗裡（拖到邊邊、視窗縮小、紀錄變多都一樣） */
    function clampPos(p, el) {
      var w = el ? el.offsetWidth : 340, h = el ? el.offsetHeight : 500;
      return { x: Math.min(Math.max(4, p.x), Math.max(4, root.innerWidth - w - 4)), y: Math.min(Math.max(4, p.y), Math.max(4, root.innerHeight - h - 4)) };
    }

    return function Calculator(p) {
      var es = useState(''), expr = es[0], setExpr = es[1];
      var fs = useState(false), fresh = fs[0], setFresh = fs[1];
      var hs = useState([]), hist = hs[0], setHist = hs[1];
      var ps = useState(loadPos), pos = ps[0], setPos = ps[1];
      var ts = useState(targetInfo), target = ts[0], setTarget = ts[1];
      var ref = useRef(null), drag = useRef(null);

      /* 剛好蓋住要填的那一格：自己讓到旁邊（先左邊、不夠再右邊、再不行就上下），不改你拖過的位置 */
      function dodge(el) {
        if (p.sheet || !ref.current) return;
        var a = ref.current.getBoundingClientRect(), b = el.getBoundingClientRect(), gap = 12;
        if (!b.width || a.right + 4 < b.left || a.left - 4 > b.right || a.bottom + 4 < b.top || a.top - 4 > b.bottom) return;
        var W = root.innerWidth, H = root.innerHeight, x = a.left, y = a.top;
        if (b.left - a.width - gap >= 4) x = b.left - a.width - gap;
        else if (b.right + gap + a.width <= W - 4) x = b.right + gap;
        else if (b.top - a.height - gap >= 4) y = b.top - a.height - gap;
        else if (b.bottom + gap + a.height <= H - 4) y = b.bottom + gap;
        else return;
        setPos(clampPos({ x: x, y: y }, ref.current));
      }
      useEffect(function () {
        var fn = function (el) { setTarget(targetInfo()); if (el) dodge(el); };
        listeners.push(fn);
        var t = setInterval(function () { fn(null); }, 1000); // 欄位被畫面重畫掉時，「帶入」要跟著變灰
        if (ref.current) ref.current.focus();
        var t0 = targetInfo();
        if (t0) dodge(t0.el);
        return function () { listeners = listeners.filter(function (x) { return x !== fn; }); clearInterval(t); };
      }, []);
      useEffect(function () {
        if (p.sheet) return;
        if (pos && ref.current && !drag.current) {
          var c = clampPos(pos, ref.current);
          if (c.x !== pos.x || c.y !== pos.y) setPos(c);
        }
      });
      useEffect(function () {
        var onResize = function () {
          setPos(function (cur) { return cur && ref.current ? clampPos(cur, ref.current) : cur; });
        };
        root.addEventListener('resize', onResize);
        return function () { root.removeEventListener('resize', onResize); };
      }, []);

      var pv = preview(expr);
      var value = pv.value != null ? round2(pv.value) : null;
      var full = evaluate(expr);

      function key(k) {
        if (k === '=') return equals();
        var n = press(expr, k, fresh && /^[0-9.(]|^00$/.test(k));
        setExpr(n);
        setFresh(false);
      }
      function equals() {
        if (full.value == null) {
          if (expr && p.toast) p.toast(full.error === 'empty' ? '先打算式' : full.error, { err: true, ms: 2500 });
          return;
        }
        var v = round2(full.value);
        setHist(function (h) { return [{ expr: expr, value: v }].concat(h).slice(0, 6); });
        setExpr(String(v));
        setFresh(true);
      }
      function onKeyDown(e) {
        var k = e.key;
        if (k === 'F2' || k === 'Escape') { e.preventDefault(); e.stopPropagation(); p.onClose(); return; }
        if (e.target && e.target.tagName === 'BUTTON' && (k === 'Enter' || k === ' ')) return; // 讓按鈕自己處理
        var map = { 'x': '*', 'X': '*', '×': '*', '÷': '/', 'Enter': '=', '=': '=', 'Backspace': 'back', 'Delete': 'clear', 'c': 'clear', 'C': 'clear', ',': null };
        var kk = Object.prototype.hasOwnProperty.call(map, k) ? map[k] : k;
        if (kk === null) { e.preventDefault(); return; }
        if (/^[0-9]$/.test(kk) || '.+-*/()'.indexOf(kk) >= 0 && kk.length === 1 || kk === '=' || kk === 'back' || kk === 'clear') {
          e.preventDefault();
          e.stopPropagation();
          key(kk);
        }
      }
      function startDrag(e) {
        if (p.sheet) return; // 手機：固定在下面，不能拖
        if (e.button !== 0 || (e.target.closest && e.target.closest('button'))) return;
        var r = ref.current.getBoundingClientRect();
        drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
      function moveDrag(e) {
        if (!drag.current) return;
        setPos(clampPos({ x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy }, ref.current));
      }
      function endDrag(e) {
        if (!drag.current) return;
        drag.current = null;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (x) { /* 已經放掉 */ }
        setPos(function (cur) { if (cur) savePos(cur); return cur; });
      }
      function doInsert() {
        if (value == null || !target || target.disabled) return;
        if (insertInto(target.el, value, p.sheet)) {
          if (p.toast) p.toast('已帶入 ' + fmtNum(value) + ' 到「' + target.label + '」');
          if (ref.current) ref.current.focus();
        }
      }
      function doCopy() {
        if (value == null) return;
        var t = String(value), job;
        try { job = navigator.clipboard.writeText(t); } catch (e) { job = Promise.reject(e); }
        Promise.resolve(job).then(function () { if (p.toast) p.toast('已複製 ' + fmtNum(value)); }, function () { if (p.toast) p.toast('複製失敗', { err: true }); });
      }

      var style = pos && !p.sheet ? 'left:' + pos.x + 'px;top:' + pos.y + 'px' : '';
      var canInsert = value != null && target && !target.disabled;
      return html`<div class=${'calc' + (p.sheet ? ' sheet' : pos ? ' placed' : '')} style=${style} ref=${ref} tabindex="-1" role="dialog" aria-label="計算機" onKeyDown=${onKeyDown}>
        <div class="calc-head" onPointerDown=${startDrag} onPointerMove=${moveDrag} onPointerUp=${endDrag} onPointerCancel=${endDrag} title=${p.sheet ? '' : '按住這裡可以拖著移動'}>
          <b>計算機</b><small>${p.sheet ? '點金額欄，算好按「帶入」' : 'F2 開關，可以拖著走'}</small>
          <button class="calc-x" title="關閉（Esc）" aria-label="關閉" onClick=${p.onClose}>✕</button>
        </div>
        <div class="calc-screen" aria-live="polite">
          <div class="calc-expr">${expr ? pretty(expr) : ' '}</div>
          <div class=${'calc-val' + (value == null ? ' dim' : '')}>${value == null ? (expr ? '…' : '0') : (fresh || !expr || full.value != null && String(full.value) === normalize(expr) ? '' : '= ') + fmtNum(value)}</div>
        </div>
        <div class="calc-keys">
          ${KEYS.map(function (k) {
            return html`<button key=${k[0]} class=${'ck ' + (k[2] || '')} onClick=${function () { key(k[0]); }} aria-label=${k[3] || k[1]}>${k[1]}</button>`;
          })}
        </div>
        <div class="calc-actions">
          <button class="btn primary" disabled=${!canInsert} onClick=${doInsert}
            title=${target ? '把結果填進「' + target.label + '」' : '先點一下要帶入的金額欄'}>帶入${target ? '「' + target.label + '」' : ''}</button>
          <button class="btn" disabled=${value == null} onClick=${doCopy}>複製</button>
        </div>
        ${!target ? html`<div class="calc-hint">要帶入金額：先點一下畫面上的金額欄${p.sheet ? '（開著計算機時不會跳出鍵盤）' : ''}，再按「帶入」</div>` : null}
        ${hist.length ? html`<ul class="calc-hist">${hist.map(function (h, i) {
          return html`<li key=${i}><button onClick=${function () { setExpr(String(h.value)); setFresh(true); if (ref.current) ref.current.focus(); }} title="用這個結果繼續算">
            <span>${pretty(h.expr)}</span><b>= ${fmtNum(h.value)}</b></button></li>`;
        })}</ul>` : null}
      </div>`;
    };
  }

  root.KafeiCalc = { evaluate: evaluate, preview: preview, press: press, pretty: pretty, fmtNum: fmtNum, normalize: normalize, makeComponent: makeComponent, insertInto: insertInto };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.KafeiCalc;
})(typeof window !== 'undefined' ? window : globalThis);
