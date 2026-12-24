/* 卡費管家：畫面顏色（一般、護眼、深夜、自動）
 * 放在 <head>，畫面畫出來之前就先決定好，深夜模式打開時才不會先閃一下白的。
 *
 * 自動：手機（電腦）開著深色模式，或是到了深夜時間，就用深夜；其他時間用平常那個顏色。
 *   兩個條件都要看：iPhone 可以設定日落自動變深色，Windows 不一定會自己變。
 *
 * 每一台各自記，不放進帳的資料（不會跟著雲端改到別台、舊版程式也不受影響）：
 *   手機：localStorage
 *   電腦：每次打開的埠號不同，localStorage 記不住，所以存在雲端設定檔，由程式寫在 <html data-theme-pref>
 * 存成一個短字串：light、eye、dark、auto（平常一般）、auto-eye（平常護眼），
 *   後面可以接深夜時間：@20-7（晚上 8 點到早上 7 點）、@off（不看時間）；沒寫就是 @19-6。theme.go 用同一套規則 */
(function () {
  'use strict';
  var KEY = 'kafeiTheme', FROM = 19, TO = 6;
  var RULE = /^(light|eye|dark|auto|auto-eye)(?:@(?:(off)|(1?\d|2[0-3])-(1?\d|2[0-3])))?$/;
  var BAR = { light: '#FFFFFF', eye: '#F5ECD6', dark: '#121A16' }; // 手機最上面狀態列的顏色
  var root = document.documentElement, subs = [], cur = '';
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function parse(s) {
    var m = RULE.exec(s || '') || ['', 'light'];
    return { mode: m[1] === 'auto-eye' ? 'auto' : m[1], day: m[1] === 'auto-eye' ? 'eye' : 'light', clock: !m[2], from: m[3] ? +m[3] : FROM, to: m[4] ? +m[4] : TO };
  }
  function build(o) {
    return (o.mode === 'auto' && o.day === 'eye' ? 'auto-eye' : o.mode) + (!o.clock ? '@off' : o.from === FROM && o.to === TO ? '' : '@' + o.from + '-' + o.to);
  }
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return ''; } }
  var pref = build(parse(root.hasAttribute('data-theme-pref') ? root.getAttribute('data-theme-pref') : stored()));

  function night(o) {
    var h = new Date().getHours();
    return o.clock && (o.from > o.to ? h >= o.from || h < o.to : h >= o.from && h < o.to);
  }
  function shown() {
    var o = parse(pref);
    if (o.mode !== 'auto') return o.mode;
    return (mq && mq.matches) || night(o) ? 'dark' : o.day;
  }
  function apply() {
    var t = shown(), m = document.querySelector('meta[name="theme-color"]');
    if (t === cur) return;
    cur = t;
    root.setAttribute('data-theme', t);
    if (m) m.setAttribute('content', BAR[t]);
    subs.slice().forEach(function (f) { f(t); });
  }
  window.KafeiTheme = {
    get: function () { return pref; },
    shown: shown, parse: parse, build: build,
    set: function (v) {
      pref = build(parse(v));
      try { localStorage.setItem(KEY, pref); } catch (e) { /* 記不住就只有這次 */ }
      apply();
    },
    forget: function () { try { localStorage.removeItem(KEY); } catch (e) { /* 沒關係 */ } },
    onChange: function (f) { subs.push(f); return function () { subs = subs.filter(function (x) { return x !== f; }); }; }
  };
  if (mq) { if (mq.addEventListener) mq.addEventListener('change', apply); else if (mq.addListener) mq.addListener(apply); }
  // 開著沒關、睡眠醒來、手機切回來：時間到了就換
  setInterval(apply, 20000);
  document.addEventListener('visibilitychange', apply);
  window.addEventListener('focus', apply);
  apply();
})();
