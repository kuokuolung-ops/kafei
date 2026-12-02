/* 卡費管家：給老婆的報告（HTML 版面 → 圖片 PNG／PDF 分頁） */
(function (root) {
  'use strict';
  var M = root.KafeiModel;

  var CSS = [
    ':host{all:initial;display:block}',
    '.rp{box-sizing:border-box;background:#fff;font-size:16px;color:#1D1B17;font-family:"Microsoft JhengHei UI","Microsoft JhengHei","Noto Sans CJK TC","Noto Sans TC","PingFang TC",sans-serif;padding:26px 24px 20px;line-height:1.45;font-variant-numeric:tabular-nums}',
    '.rp *{box-sizing:border-box}',
    '.rp-head{border-radius:16px;background:#F3EFE7;padding:18px 20px 16px;margin-bottom:16px}',
    '.rp-month{font-size:22px;font-weight:800;letter-spacing:.02em}',
    '.rp-to{font-size:16px;color:#48443C;margin-top:2px}',
    '.rp-total{display:flex;align-items:baseline;gap:8px;margin-top:12px}',
    '.rp-total span{font-size:17px;font-weight:700;color:#48443C}',
    '.rp-total b{font-size:44px;font-weight:800;color:#9E3A69;line-height:1.1}',
    '.rp-allsum{font-size:15px;color:#48443C;margin-top:6px}',
    '.rp-card{border:1px solid #E2DBCD;border-left:8px solid var(--c,#999);border-radius:14px;padding:12px 16px 10px;margin-bottom:12px}',
    '.rp-card-head{display:flex;align-items:baseline;gap:10px}',
    '.rp-nm{font-size:20px;font-weight:800}',
    '.rp-due{font-size:14px;color:#6A655A;flex:1}',
    '.rp-amt{font-size:24px;font-weight:800;color:#9E3A69;white-space:nowrap}',
    '.rp-sub{font-size:14px;font-weight:700;color:#6A655A;margin:8px 0 2px}',
    '.rp-item{display:flex;justify-content:space-between;gap:12px;font-size:17px;padding:3px 0;border-bottom:1px dashed #E8E2D6}',
    '.rp-n{min-width:0;word-break:break-all}',
    '.rp-v{white-space:nowrap}',
    '.rp-note{font-size:13px;color:#6A655A;padding:0 0 3px 2px}',
    '.rp-subtotal{display:flex;justify-content:space-between;gap:12px;font-size:16px;color:#48443C;padding:5px 0 2px}',
    '.rp-subtotal b{color:#1D1B17}',
    '.rp-adjust{font-size:14px;color:#9A5B00;font-weight:700;margin-top:4px}',
    '.rp-noitems{font-size:14px;color:#6A655A;margin-top:4px}',
    '.rp-foot{font-size:13px;color:#8A8477;text-align:center;margin-top:14px}',
    '.rp-cont{font-size:15px;color:#6A655A;font-weight:700;margin:0 0 12px}',
    '.rp-empty{font-size:18px;color:#48443C;text-align:center;padding:30px 0}'
  ].join('\n');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function f(n) { return M.fmt(n); }

  function headHTML(rm) {
    var h = '<div class="rp-head rp-block">' +
      '<div class="rp-month">' + esc(rm.title) + '</div>' +
      '<div class="rp-to">給' + esc(rm.spouse) + '的分攤明細</div>' +
      '<div class="rp-total"><span>這個月你要出</span><b>' + f(rm.wifeTotal) + '</b><span>元</span></div>';
    if (rm.showTotal) {
      h += '<div class="rp-allsum">全部卡費 ' + f(rm.need) + ' 元，其中你出 ' + f(rm.wifeCards) + ' 元</div>';
    }
    return h + '</div>';
  }

  function itemsHTML(list) {
    return list.map(function (it) {
      var h = '<div class="rp-item"><span class="rp-n">' + esc(it.name || '（沒寫品項）') + '</span><span class="rp-v">' +
        (M.isNum(it.amount) ? f(it.amount) : '') + '</span></div>';
      if (it.note) h += '<div class="rp-note">' + esc(it.note) + '</div>';
      return h;
    }).join('');
  }

  function cardHTML(c, rm) {
    var h = '<div class="rp-card rp-block" style="--c:' + esc(c.color) + '">' +
      '<div class="rp-card-head"><span class="rp-nm">' + esc(c.name) + '</span><span class="rp-due">' + esc(c.dueText) +
      '</span><span class="rp-amt">' + f(c.wife) + '</span></div>';
    if (c.shared.length) {
      h += '<div class="rp-sub">一起用的（你出一半）</div>' + itemsHTML(c.shared) +
        '<div class="rp-subtotal"><span>合計 ' + f(c.sharedTotal) + ' ÷ 2</span><b>' + f(c.half) + '</b></div>';
    }
    if (c.own.length) {
      h += '<div class="rp-sub">你自己的</div>' + itemsHTML(c.own) +
        '<div class="rp-subtotal"><span>小計</span><b>' + f(c.ownTotal) + '</b></div>';
    }
    if (!c.shared.length && !c.own.length) h += '<div class="rp-noitems">這張卡這期沒有列明細</div>';
    if (rm.showCalc && c.manual) {
      h += '<div class="rp-adjust">照算 ' + f(c.wifeCalc) + '，這次算你 ' + f(c.wife) + '</div>';
    }
    return h + '</div>';
  }

  function fixedHTML(rm) {
    if (!rm.fixed.length) return '';
    var h = '<div class="rp-card rp-block" style="--c:#8A8477"><div class="rp-card-head"><span class="rp-nm">固定支出</span><span class="rp-due"></span>' +
      '<span class="rp-amt">' + f(rm.fixed.reduce(function (s, x) { return s + x.share; }, 0)) + '</span></div>';
    rm.fixed.forEach(function (x) {
      h += '<div class="rp-item"><span class="rp-n">' + esc(x.name) + (x.half ? '（' + f(x.amount) + ' 各出一半）' : '') +
        '</span><span class="rp-v">' + f(x.share) + '</span></div>';
    });
    return h + '</div>';
  }

  function footHTML(today) {
    return '<div class="rp-foot rp-block">卡費管家製表 · ' + today.getFullYear() + '/' + (today.getMonth() + 1) + '/' + today.getDate() + '</div>';
  }

  /* 整份（PNG、預覽用） */
  function fullHTML(rm, width, today) {
    var body = headHTML(rm);
    if (!rm.cards.length && !rm.fixed.length) body += '<div class="rp-empty rp-block">這個月沒有要分攤的卡費</div>';
    rm.cards.forEach(function (c) { body += cardHTML(c, rm); });
    body += fixedHTML(rm) + footHTML(today || new Date());
    return '<div class="rp" style="width:' + width + 'px">' + body + '</div>';
  }

  function blocksOf(rm, today) {
    var b = [headHTML(rm)];
    rm.cards.forEach(function (c) { b.push(cardHTML(c, rm)); });
    if (rm.fixed.length) b.push(fixedHTML(rm));
    b.push(footHTML(today || new Date()));
    return b;
  }

  /* ---------- 量高度、轉圖 ---------- */
  /* 放在 Shadow DOM 裡量，主畫面的樣式才不會影響報告的排版 */
  function mount(html, width) {
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + width + 'px;pointer-events:none';
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.innerHTML = '<style>' + CSS + '</style>' + html;
    document.body.appendChild(host);
    return { host: host, root: root };
  }

  function rasterize(html, width, height, scale) {
    var m = mount(html, width);
    var el = m.root.querySelector('.rp');
    if (height) el.style.height = height + 'px';
    var h = height || Math.ceil(el.getBoundingClientRect().height);
    var wrap = document.createElement('div');
    wrap.innerHTML = '<style>' + CSS + '</style>';
    wrap.appendChild(el.cloneNode(true));
    var xhtml = new XMLSerializer().serializeToString(wrap);
    document.body.removeChild(m.host);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + h + '">' +
      '<foreignObject x="0" y="0" width="100%" height="100%">' + xhtml + '</foreignObject></svg>';
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var cv = document.createElement('canvas');
          cv.width = Math.round(width * scale);
          cv.height = Math.round(h * scale);
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.setTransform(scale, 0, 0, scale, 0, 0);
          ctx.drawImage(img, 0, 0);
          resolve({ canvas: cv, dataUrl: cv.toDataURL('image/png'), width: cv.width, height: cv.height });
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error('報告轉成圖片失敗')); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
  }

  /* LINE 用：一張長圖，寬 1080 像素 */
  var PNG_WIDTH = 480, PNG_SCALE = 2.25;
  function toPNG(rm, today) {
    return rasterize(fullHTML(rm, PNG_WIDTH, today), PNG_WIDTH, 0, PNG_SCALE);
  }

  /* ---------- 直接用 canvas 畫（手機版用）----------
   * iPhone 的 Safari 把含 foreignObject 的 SVG 畫進 canvas 後，canvas 會被鎖住、存不出圖片（WebKit bug 156176），
   * 所以手機版照上面 CSS 的尺寸自己排版、自己畫，畫出來跟電腦版的 PNG 幾乎一樣。 */
  var CVF = '"PingFang TC","Heiti TC","Noto Sans CJK TC","Noto Sans TC","Microsoft JhengHei UI","Microsoft JhengHei",sans-serif';
  var CK = { ink: '#1D1B17', ink2: '#48443C', ink3: '#6A655A', line: '#E2DBCD', dash: '#E8E2D6', wife: '#9E3A69', warn: '#9A5B00', head: '#F3EFE7', foot: '#8A8477' };
  function cvFont(size, weight) { return (weight || 400) + ' ' + size + 'px ' + CVF; }

  function canvasLayout(ctx, rm, W, today) {
    var ops = [];   // 畫的動作（座標都是 CSS 像素）
    var y = 26, pendingMargin = 0;
    var X0 = 24, IW = W - 48;
    function measure(t, size, weight) { ctx.font = cvFont(size, weight); return ctx.measureText(t).width; }
    function wrap(t, size, weight, maxW) {
      ctx.font = cvFont(size, weight);
      var out = [], cur = '';
      Array.from(String(t)).forEach(function (ch) {
        if (ch === '\n') { out.push(cur); cur = ''; return; }
        if (cur && ctx.measureText(cur + ch).width > maxW) { out.push(cur); cur = ch; } else cur += ch;
      });
      out.push(cur);
      return out;
    }
    function ellipsis(t, size, weight, maxW) {
      if (maxW <= 0) return '';
      if (measure(t, size, weight) <= maxW) return t;
      var a = Array.from(t);
      while (a.length && measure(a.join('') + '…', size, weight) > maxW) a.pop();
      return a.length ? a.join('') + '…' : '';
    }
    /* 同一行、字大小不一樣、照基線對齊（跟 CSS 一樣：半行距＋字身 0.86 是基線） */
    function lineBox(parts) {
      var above = 0, below = 0;
      parts.forEach(function (p) {
        var lh = p.size * (p.lh || 1.45), a = (lh - p.size) / 2 + p.size * 0.86;
        above = Math.max(above, a); below = Math.max(below, lh - a);
      });
      return { h: above + below, base: above };
    }
    function text(t, x, base, size, weight, color, align) { ops.push({ k: 't', t: t, x: x, y: base, f: cvFont(size, weight), c: color, a: align || 'left' }); }
    function margin(top) { y += Math.max(pendingMargin, top || 0); pendingMargin = 0; }

    /* 標題區 */
    margin(0);
    var hx = X0 + 20, hw = IW - 40, top = y;
    var hy = y + 18;
    var lb = lineBox([{ size: 22 }]);
    text(rm.title, hx, hy + lb.base, 22, 800, CK.ink); hy += lb.h;
    hy += 2; lb = lineBox([{ size: 16 }]);
    text('給' + rm.spouse + '的分攤明細', hx, hy + lb.base, 16, 400, CK.ink2); hy += lb.h;
    hy += 12; lb = lineBox([{ size: 17 }, { size: 44, lh: 1.1 }]);
    var t1 = '這個月你要出', t2 = f(rm.wifeTotal), xx = hx;
    text(t1, xx, hy + lb.base, 17, 700, CK.ink2); xx += measure(t1, 17, 700) + 8;
    text(t2, xx, hy + lb.base, 44, 800, CK.wife); xx += measure(t2, 44, 800) + 8;
    text('元', xx, hy + lb.base, 17, 700, CK.ink2); hy += lb.h;
    if (rm.showTotal) {
      hy += 6;
      wrap('全部卡費 ' + f(rm.need) + ' 元，其中你出 ' + f(rm.wifeCards) + ' 元', 15, 400, hw).forEach(function (ln) {
        var b = lineBox([{ size: 15 }]); text(ln, hx, hy + b.base, 15, 400, CK.ink2); hy += b.h;
      });
    }
    hy += 16;
    ops.splice(0, 0, { k: 'box', x: X0, y: top, w: IW, h: hy - top, r: 16, fill: CK.head });
    y = hy; pendingMargin = 16;

    if (!rm.cards.length && !rm.fixed.length) {
      margin(0);
      lb = lineBox([{ size: 18 }]);
      text('這個月沒有要分攤的卡費', W / 2, y + 30 + lb.base, 18, 400, CK.ink2, 'center');
      y += 30 + lb.h + 30;
    }

    function items(list, cx, cw) {
      list.forEach(function (it) {
        var val = M.isNum(it.amount) ? f(it.amount) : '';
        var vw = measure(val, 17, 400);
        var lines = wrap(it.name || '（沒寫品項）', 17, 400, Math.max(40, cw - vw - 12));
        var b = lineBox([{ size: 17 }]);
        var ry = y + 3;
        lines.forEach(function (ln, i) {
          text(ln, cx, ry + b.base, 17, 400, CK.ink);
          if (i === 0) text(val, cx + cw, ry + b.base, 17, 400, CK.ink, 'right');
          ry += b.h;
        });
        ry += 3;
        ops.push({ k: 'dash', x1: cx, x2: cx + cw, y: ry + 0.5, c: CK.dash });
        y = ry + 1;
        if (it.note) {
          var nb = lineBox([{ size: 13 }]);
          wrap(it.note, 13, 400, cw - 2).forEach(function (ln) { text(ln, cx + 2, y + nb.base, 13, 400, CK.ink3); y += nb.h; });
          y += 3;
        }
      });
    }
    function sub(t, cx) { y += 8; var b = lineBox([{ size: 14 }]); text(t, cx, y + b.base, 14, 700, CK.ink3); y += b.h + 2; }
    function subtotal(label, val, cx, cw) {
      y += 5; var b = lineBox([{ size: 16 }]);
      text(label, cx, y + b.base, 16, 400, CK.ink2);
      text(val, cx + cw, y + b.base, 16, 700, CK.ink, 'right');
      y += b.h + 2;
    }
    function card(color, name, due, amount, body) {
      margin(0);
      var top = y, cx = X0 + 8 + 16, cw = IW - 8 - 16 - 16 - 1, start = ops.length;
      y += 1 + 12;
      var aw = measure(amount, 24, 800), nw = measure(name, 20, 800);
      var b = lineBox([{ size: 20 }, { size: 14 }, { size: 24 }]);
      var nameLines = nw + 10 + aw > cw ? wrap(name, 20, 800, cw - aw - 10) : [name];
      text(nameLines[0], cx, y + b.base, 20, 800, CK.ink);
      var dueX = cx + Math.min(nw, cw - aw - 10) + 10;
      if (due && nameLines.length === 1) text(ellipsis(due, 14, 400, cx + cw - aw - 10 - dueX), dueX, y + b.base, 14, 400, CK.ink3);
      text(amount, cx + cw, y + b.base, 24, 800, CK.wife, 'right');
      y += b.h;
      nameLines.slice(1).forEach(function (ln) { var b2 = lineBox([{ size: 20 }]); text(ln, cx, y + b2.base, 20, 800, CK.ink); y += b2.h; });
      body(cx, cw);
      y += 10 + 1;
      ops.splice(start, 0, { k: 'card', x: X0, y: top, w: IW, h: y - top, r: 14, color: color }); // 框先畫、字後畫
      pendingMargin = 12;
    }
    function note(t, size, weight, color, cx, cw) {
      y += 4; var b = lineBox([{ size: size }]);
      wrap(t, size, weight, cw).forEach(function (ln) { text(ln, cx, y + b.base, size, weight, color); y += b.h; });
    }

    rm.cards.forEach(function (c) {
      card(c.color, c.name, c.dueText, f(c.wife), function (cx, cw) {
        if (c.shared.length) { sub('一起用的（你出一半）', cx); items(c.shared, cx, cw); subtotal('合計 ' + f(c.sharedTotal) + ' ÷ 2', f(c.half), cx, cw); }
        if (c.own.length) { sub('你自己的', cx); items(c.own, cx, cw); subtotal('小計', f(c.ownTotal), cx, cw); }
        if (!c.shared.length && !c.own.length) note('這張卡這期沒有列明細', 14, 400, CK.ink3, cx, cw);
        if (rm.showCalc && c.manual) note('照算 ' + f(c.wifeCalc) + '，這次算你 ' + f(c.wife), 14, 700, CK.warn, cx, cw);
      });
    });
    if (rm.fixed.length) {
      var sum = rm.fixed.reduce(function (s0, x) { return s0 + x.share; }, 0);
      card('#8A8477', '固定支出', '', f(sum), function (cx, cw) {
        items(rm.fixed.map(function (x) { return { name: x.name + (x.half ? '（' + f(x.amount) + ' 各出一半）' : ''), amount: x.share, note: '' }; }), cx, cw);
      });
    }
    margin(14);
    var td = today || new Date();
    lb = lineBox([{ size: 13 }]);
    text('卡費管家製表 · ' + td.getFullYear() + '/' + (td.getMonth() + 1) + '/' + td.getDate(), W / 2, y + lb.base, 13, 400, CK.foot, 'center');
    y += lb.h + 20;
    return { ops: ops, height: Math.ceil(y) };
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function paint(ctx, ops) {
    ops.forEach(function (o) {
      if (o.k === 'box') {
        roundRect(ctx, o.x, o.y, o.w, o.h, o.r); ctx.fillStyle = o.fill; ctx.fill();
      } else if (o.k === 'card') {
        roundRect(ctx, o.x + 0.5, o.y + 0.5, o.w - 1, o.h - 1, o.r);
        ctx.fillStyle = '#fff'; ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = CK.line; ctx.stroke();
        ctx.save();
        roundRect(ctx, o.x + 0.5, o.y + 0.5, o.w - 1, o.h - 1, o.r);
        ctx.clip();
        ctx.fillStyle = o.color; ctx.fillRect(o.x, o.y, 8, o.h);
        ctx.restore();
      } else if (o.k === 'dash') {
        ctx.save(); ctx.strokeStyle = o.c; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(o.x1, o.y); ctx.lineTo(o.x2, o.y); ctx.stroke(); ctx.restore();
      } else if (o.k === 't') {
        ctx.font = o.f; ctx.fillStyle = o.c; ctx.textAlign = o.a; ctx.textBaseline = 'alphabetic';
        ctx.fillText(o.t, o.x, o.y);
      }
    });
  }
  var MAX_PIXELS = 16000000; // iPhone 的 canvas 上限大約 1,677 萬像素
  /* → Promise<{ canvas, blob, width, height }> */
  function toCanvasPNG(rm, today, opt) {
    opt = opt || {};
    var W = PNG_WIDTH;
    var cv = (opt.document || document).createElement('canvas');
    var ctx = cv.getContext('2d');
    var lay = canvasLayout(ctx, rm, W, today);
    var scale = Math.min(opt.scale || PNG_SCALE, Math.sqrt(MAX_PIXELS / (W * lay.height)));
    cv.width = Math.round(W * scale);
    cv.height = Math.round(lay.height * scale);
    ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    paint(ctx, lay.ops);
    return new Promise(function (resolve, reject) {
      if (!cv.toBlob) { reject(new Error('這個瀏覽器不能存圖片')); return; }
      cv.toBlob(function (blob) {
        if (!blob) { reject(new Error('報告轉成圖片失敗')); return; }
        resolve({ canvas: cv, blob: blob, width: cv.width, height: cv.height });
      }, 'image/png');
    });
  }

  /* PDF 用：A4 直式，一頁一張圖；卡片不會被切一半（除非一張卡比一頁還長） */
  var PDF_WIDTH = 640, PDF_SCALE = 2;
  var PDF_HEIGHT = Math.floor(PDF_WIDTH * 297 / 210);
  function pdfPages(rm, today) {
    var blocks = blocksOf(rm, today);
    var m = mount('<div class="rp" style="width:' + PDF_WIDTH + 'px">' + blocks.join('') + '</div>', PDF_WIDTH);
    var rpEl = m.root.querySelector('.rp');
    var cs = getComputedStyle(rpEl);
    var padTop = parseFloat(cs.paddingTop), padBottom = parseFloat(cs.paddingBottom);
    var heights = Array.prototype.map.call(m.root.querySelectorAll('.rp-block'), function (el) {
      var st = getComputedStyle(el);
      return el.getBoundingClientRect().height + parseFloat(st.marginTop) + parseFloat(st.marginBottom);
    });
    var contEl = document.createElement('div');
    contEl.className = 'rp-cont';
    contEl.textContent = rm.title + '（續）';
    rpEl.insertBefore(contEl, rpEl.firstChild);
    var contH = contEl.getBoundingClientRect().height + parseFloat(getComputedStyle(contEl).marginBottom);
    document.body.removeChild(m.host);

    var avail = PDF_HEIGHT - padTop - padBottom;
    var pages = [], cur = [], used = 0;
    blocks.forEach(function (b, i) {
      var h = heights[i];
      if (cur.length && used + h > avail) {
        pages.push(cur);
        cur = [];
        used = contH; // 第 2 頁起上面多一行「（續）」
      }
      cur.push(b);
      used += h;
    });
    if (cur.length) pages.push(cur);
    return pages.map(function (blks, i) {
      var cont = i > 0 ? '<div class="rp-cont">' + esc(rm.title) + '（續）· 第 ' + (i + 1) + ' 頁</div>' : '';
      return '<div class="rp" style="width:' + PDF_WIDTH + 'px">' + cont + blks.join('') + '</div>';
    });
  }
  function toPDFImages(rm, today) {
    var pages = pdfPages(rm, today);
    return pages.reduce(function (p, html) {
      return p.then(function (acc) {
        return rasterize(html, PDF_WIDTH, PDF_HEIGHT, PDF_SCALE).then(function (r) { acc.push(r.dataUrl); return acc; });
      });
    }, Promise.resolve([]));
  }

  /* ---------- 文字可以選取、搜尋的 PDF（pdfmake ＋ 電腦裡的微軟正黑體） ---------- */
  var pdfmakeLoading = null;
  function loadPdfmake() {
    if (root.pdfMake) return Promise.resolve(root.pdfMake);
    if (!pdfmakeLoading) {
      pdfmakeLoading = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = '/vendor/pdfmake.min.js';
        s.onload = function () { if (root.pdfMake) resolve(root.pdfMake); else { pdfmakeLoading = null; reject(new Error('PDF 元件載入失敗')); } };
        s.onerror = function () { pdfmakeLoading = null; reject(new Error('PDF 元件載入失敗')); };
        document.head.appendChild(s);
      });
    }
    return pdfmakeLoading;
  }

  var fontsReady = null;
  function ensureFonts(pm, getFont) {
    if (!fontsReady) {
      fontsReady = Promise.all([getFont(false), getFont(true)]).then(function (f) {
        pm.addVirtualFileSystem({ 'kafei-r.ttf': { data: new Uint8Array(f[0]) }, 'kafei-b.ttf': { data: new Uint8Array(f[1]) } });
        pm.setFonts({ JhengHei: { normal: 'kafei-r.ttf', bold: 'kafei-b.ttf', italics: 'kafei-r.ttf', bolditalics: 'kafei-b.ttf' } });
      }).catch(function (e) { fontsReady = null; throw e; });
    }
    return fontsReady;
  }

  var K = { ink: '#1D1B17', ink2: '#48443C', ink3: '#6A655A', line: '#E2DBCD', dash: '#D9D1C2', wife: '#9E3A69', warn: '#9A5B00', head: '#F3EFE7', foot: '#8A8477' };

  function pdfItems(list) {
    var body = [], noteRows = {};
    list.forEach(function (it) {
      body.push([{ text: it.name || '（沒寫品項）' }, { text: M.isNum(it.amount) ? f(it.amount) : '', alignment: 'right', noWrap: true }]);
      if (it.note) { noteRows[body.length] = true; body.push([{ text: it.note, colSpan: 2, fontSize: 9.5, color: K.ink3 }, {}]); }
    });
    return {
      table: { widths: ['*', 'auto'], body: body },
      layout: {
        hLineWidth: function (i, node) { return i === 0 || i === node.table.body.length || noteRows[i] ? 0 : 0.6; },
        vLineWidth: function () { return 0; },
        hLineColor: function () { return K.dash; },
        hLineStyle: function () { return { dash: { length: 2, space: 2 } }; },
        paddingLeft: function () { return 0; },
        paddingRight: function () { return 0; },
        paddingTop: function () { return 2.5; },
        paddingBottom: function () { return 2.5; }
      },
      fontSize: 12,
      margin: [0, 1, 0, 0]
    };
  }
  function pdfSub(t) { return { text: t, fontSize: 10, bold: true, color: K.ink3, margin: [0, 7, 0, 1] }; }
  function pdfTotal(label, val) {
    return { columns: [{ text: label, color: K.ink2 }, { text: val, bold: true, alignment: 'right', width: 'auto' }], fontSize: 11.5, margin: [0, 4, 0, 0] };
  }
  function pdfBox(color, inner, breakable) {
    return {
      stack: [{
        table: { widths: ['*'], body: [[{ stack: inner }]] },
        layout: {
          hLineWidth: function () { return 0.8; },
          vLineWidth: function (i) { return i === 0 ? 5 : 0.8; },
          hLineColor: function () { return K.line; },
          vLineColor: function (i) { return i === 0 ? color : K.line; },
          paddingLeft: function () { return 12; },
          paddingRight: function () { return 12; },
          paddingTop: function () { return 9; },
          paddingBottom: function () { return 8; }
        }
      }],
      unbreakable: !breakable,
      margin: [0, 0, 0, 10]
    };
  }
  function pdfCardHead(name, sub, amount) {
    return {
      columns: [
        { width: '*', text: [{ text: name, bold: true, fontSize: 15 }, { text: sub ? '　' + sub : '', fontSize: 10, color: K.ink3 }] },
        { width: 'auto', text: amount, bold: true, fontSize: 17, color: K.wife, alignment: 'right' }
      ],
      columnGap: 8
    };
  }

  function pdfDefinition(rm, today) {
    var dateText = today.getFullYear() + '/' + (today.getMonth() + 1) + '/' + today.getDate();
    var headStack = [
      { text: rm.title, fontSize: 18, bold: true },
      { text: '給' + rm.spouse + '的分攤明細', fontSize: 11, color: K.ink2, margin: [0, 2, 0, 0] },
      { text: [{ text: '這個月你要出　', fontSize: 12.5, bold: true, color: K.ink2 }, { text: f(rm.wifeTotal), fontSize: 30, bold: true, color: K.wife }, { text: '　元', fontSize: 12.5, bold: true, color: K.ink2 }], margin: [0, 8, 0, 0] }
    ];
    if (rm.showTotal) headStack.push({ text: '全部卡費 ' + f(rm.need) + ' 元，其中你出 ' + f(rm.wifeCards) + ' 元', fontSize: 10.5, color: K.ink2, margin: [0, 4, 0, 0] });
    var content = [{
      table: { widths: ['*'], body: [[{ stack: headStack, fillColor: K.head }]] },
      layout: {
        hLineWidth: function () { return 0; }, vLineWidth: function () { return 0; },
        paddingLeft: function () { return 16; }, paddingRight: function () { return 16; },
        paddingTop: function () { return 14; }, paddingBottom: function () { return 14; }
      },
      margin: [0, 0, 0, 14]
    }];
    if (!rm.cards.length && !rm.fixed.length) content.push({ text: '這個月沒有要分攤的卡費', alignment: 'center', fontSize: 14, color: K.ink2, margin: [0, 30, 0, 0] });
    rm.cards.forEach(function (c) {
      var inner = [pdfCardHead(c.name, c.dueText, f(c.wife))];
      if (c.shared.length) inner.push(pdfSub('一起用的（你出一半）'), pdfItems(c.shared), pdfTotal('合計 ' + f(c.sharedTotal) + ' ÷ 2', f(c.half)));
      if (c.own.length) inner.push(pdfSub('你自己的'), pdfItems(c.own), pdfTotal('小計', f(c.ownTotal)));
      if (!c.shared.length && !c.own.length) inner.push({ text: '這張卡這期沒有列明細', fontSize: 10, color: K.ink3, margin: [0, 3, 0, 0] });
      if (rm.showCalc && c.manual) inner.push({ text: '照算 ' + f(c.wifeCalc) + '，這次算你 ' + f(c.wife), fontSize: 10, bold: true, color: K.warn, margin: [0, 4, 0, 0] });
      content.push(pdfBox(c.color, inner, c.shared.length + c.own.length > 22));
    });
    if (rm.fixed.length) {
      var sum = rm.fixed.reduce(function (s, x) { return s + x.share; }, 0);
      content.push(pdfBox('#8A8477', [
        pdfCardHead('固定支出', '', f(sum)),
        pdfItems(rm.fixed.map(function (x) {
          return { name: x.name + (x.half ? '（' + f(x.amount) + ' 各出一半）' : ''), amount: x.share, note: '' };
        }))
      ], false));
    }
    return {
      pageSize: 'A4',
      pageMargins: [42, 40, 42, 52],
      info: { title: rm.fileName, author: '卡費管家', subject: rm.title, creator: '卡費管家', producer: '卡費管家' },
      defaultStyle: { font: 'JhengHei', fontSize: 11.5, color: K.ink, lineHeight: 1.2 },
      content: content,
      footer: function (cur, total) {
        return { columns: [{ text: '卡費管家製表 · ' + dateText }, { text: '第 ' + cur + ' / ' + total + ' 頁', alignment: 'right' }], margin: [42, 18, 42, 0], fontSize: 9, color: K.foot };
      }
    };
  }

  /* getFont(bold) → Promise<ArrayBuffer>（由畫面跟程式要字型） */
  function toVectorPDF(rm, today, getFont) {
    return loadPdfmake().then(function (pm) {
      return ensureFonts(pm, getFont).then(function () {
        return pm.createPdf(pdfDefinition(rm, today || new Date())).getBase64();
      });
    });
  }

  root.KafeiReport = {
    toVectorPDF: toVectorPDF, pdfDefinition: pdfDefinition, toCanvasPNG: toCanvasPNG, canvasLayout: canvasLayout,
    CSS: CSS, fullHTML: fullHTML, toPNG: toPNG, toPDFImages: toPDFImages, pdfPages: pdfPages,
    PNG_WIDTH: PNG_WIDTH, PDF_WIDTH: PDF_WIDTH, PDF_HEIGHT: PDF_HEIGHT
  };
})(typeof window !== 'undefined' ? window : globalThis);
