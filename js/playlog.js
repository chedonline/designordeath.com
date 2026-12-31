/* Play log: a small technical diary kept in this browser, for finding bugs.
   Nothing is sent anywhere. To read it, add ?log to the site's address.

   <script src="playlog.js" data-site="example.com"></script>   (before the site's own scripts)
   data-days="7"   forget events after this many days (default 30)
   data-strict     keep error types and places, never error messages

   Site code may add its own technical events:
     window.PlayLog && PlayLog.add('start', 'game name')
   Never pass in anything a visitor typed, said or answered. */
(function () {
  'use strict';
  if (window.PlayLog) return;

  var tag = document.currentScript;
  var opt = (tag && tag.dataset) || {};
  var SITE = opt.site || location.hostname;
  var KEY = 'playlog:' + SITE;
  var MAX_EVENTS = 300;
  var MAX_CHARS = 40000;
  var MAX_AGE = (Number(opt.days) || 30) * 864e5;
  var STRICT = 'strict' in opt;

  var pending = [];
  var timer = 0;
  var memory = [];   // stands in when the browser refuses storage

  function read() {
    try {
      var list = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { return memory; }
  }

  function write(list) {
    memory = list;
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* memory only */ }
  }

  // An event is [time, type, detail, repeats]. Repeats keep a looping error to one line.
  function push(list, ev) {
    var last = list[list.length - 1];
    if (last && ev[1] !== 'visit' && last[1] === ev[1] && last[2] === ev[2]) last[3] = (last[3] || 1) + (ev[3] || 1);
    else list.push(ev);
  }

  function flush() {
    clearTimeout(timer);
    timer = 0;
    if (!pending.length) return;
    var list = read();   // read again each time, so two open tabs don't erase each other
    pending.forEach(function (ev) { push(list, ev); });
    pending = [];
    var oldest = Date.now() - MAX_AGE;
    list = list.filter(function (ev) { return ev[0] > oldest; }).slice(-MAX_EVENTS);
    while (list.length > 1 && JSON.stringify(list).length > MAX_CHARS) list.splice(0, Math.ceil(list.length / 10));
    write(list);
  }

  function add(type, detail) {
    push(pending, [Date.now(), String(type).slice(0, 24), detail == null ? '' : String(detail).slice(0, 240)]);
    if (pending.length > MAX_EVENTS) pending.shift();
    if (!timer) timer = setTimeout(flush, 1000);
  }

  // Addresses lose everything after ? and #, where some sites keep a visitor's own words.
  function place(url) {
    try {
      var u = new URL(url, location.href);
      return u.origin === location.origin ? u.pathname : u.hostname;
    } catch (e) { return ''; }
  }

  function clean(message) {
    return String(message || '')
      .replace(/https?:\/\/[^\s"')]+/g, place)
      .replace(/"[^"]*"/g, '"\u2026"');
  }

  function describe(err, fallback) {
    var name = (err && err.name) || 'Error';
    return STRICT ? name : name + ': ' + clean((err && err.message) || fallback);
  }

  function browser() {
    var ua = navigator.userAgent;
    var m = /(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome)\/(\d+)/.exec(ua) || /(Version)\/(\d+).*Safari/.exec(ua);
    var names = { Edg: 'Edge', OPR: 'Opera', FxiOS: 'Firefox', CriOS: 'Chrome', Version: 'Safari' };
    var os = /iPhone|iPad|Android|Windows|Mac OS X|CrOS|Linux/.exec(ua);
    return (m ? (names[m[1]] || m[1]) + ' ' + m[2] : 'unknown browser') + ' on ' + (os ? os[0].replace(' OS X', '') : 'unknown system');
  }

  /* ---------- what every site records by itself ---------- */

  add('visit', place(location.href) + ', ' + browser() + ', ' + innerWidth + 'x' + innerHeight +
    (window.matchMedia && matchMedia('(pointer: coarse)').matches ? ', touch' : ''));

  addEventListener('error', function (e) {
    if (e.target && e.target !== window && e.target.tagName) {
      add('missing', e.target.tagName.toLowerCase() + ' ' + place(e.target.currentSrc || e.target.src || e.target.href || ''));
      return;
    }
    add('error', describe(e.error, e.message) + ' at ' + place(e.filename) + ':' + e.lineno + ':' + e.colno);
  }, true);

  addEventListener('unhandledrejection', function (e) {
    add('error', describe(e.reason, typeof e.reason === 'string' ? e.reason : 'promise failed') + ' (promise)');
  });

  addEventListener('offline', function () { add('offline'); });
  addEventListener('online', function () { add('online'); });
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); });

  /* ---------- controllers: which one, and the first press of each button ---------- */

  var seen = {};
  var plugged = {};
  var watching = false;

  function pads() {
    try { return Array.prototype.filter.call(navigator.getGamepads(), Boolean); } catch (e) { return []; }
  }

  function watch() {
    var list = pads();
    list.forEach(function (p) {
      p.buttons.forEach(function (b, i) {
        var k = p.index + ' button ' + i;
        if (b.pressed && !seen[k]) { seen[k] = 1; add('pad', 'slot ' + k + ' works'); }
      });
      p.axes.forEach(function (v, i) {
        var k = p.index + ' stick axis ' + i;
        if (Math.abs(v) > 0.6 && !seen[k]) { seen[k] = 1; add('pad', 'slot ' + k + ' at ' + v.toFixed(1)); }
      });
    });
    // An empty list isn't proof that it was unplugged: a site may hide controllers for a while.
    if (list.length) requestAnimationFrame(watch);
    else if (Object.keys(plugged).length) setTimeout(watch, 500);
    else watching = false;
  }

  addEventListener('gamepadconnected', function (e) {
    var p = e.gamepad;
    if (!p) return;
    add('pad', 'connected in slot ' + p.index + ': ' + p.id + ', layout ' + (p.mapping || 'not standard') +
      ', ' + p.buttons.length + ' buttons, ' + p.axes.length + ' axes');
    plugged[p.index] = 1;
    if (!watching) { watching = true; requestAnimationFrame(watch); }
  });
  addEventListener('gamepaddisconnected', function (e) {
    if (!e.gamepad) return;
    delete plugged[e.gamepad.index];
    add('pad', 'disconnected from slot ' + e.gamepad.index);
  });

  /* ---------- reading and copying ---------- */

  function text() {
    flush();
    var lines = read().map(function (ev) {
      return (ev[1] === 'visit' ? '\n' : '') + new Date(ev[0]).toLocaleString('sv') + '  ' + ev[1] +
        (ev[2] ? '  ' + ev[2] : '') + (ev[3] > 1 ? '  (x' + ev[3] + ')' : '');
    });
    return 'Play log for ' + SITE + '\nPage dated ' + document.lastModified + '\n' + (lines.join('\n') || '\nNothing recorded yet.');
  }

  function open() {
    if (document.getElementById('playlog')) return;
    var host = document.createElement('div');
    host.id = 'playlog';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
    // Keys pressed in here shouldn't also play the game underneath.
    ['keydown', 'keyup', 'keypress', 'pointerdown', 'mousedown', 'touchstart', 'click'].forEach(function (t) {
      host.addEventListener(t, function (e) { e.stopPropagation(); });
    });
    var root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>' +
      ':host{all:initial}' +
      '.w{position:absolute;inset:0;display:flex;flex-direction:column;gap:12px;box-sizing:border-box;padding:16px;background:#fff;color:#111;font:16px/1.4 system-ui,sans-serif}' +
      'h2{margin:0;font-size:20px}p{margin:0}' +
      'textarea{flex:1;min-height:0;box-sizing:border-box;width:100%;padding:12px;border:1px solid #767676;border-radius:4px;background:#f6f6f6;color:#111;font:13px/1.5 ui-monospace,Consolas,monospace;resize:none}' +
      '.b{display:flex;gap:8px;flex-wrap:wrap}' +
      'button{min-height:44px;padding:0 16px;border:1px solid #111;border-radius:4px;background:#fff;color:#111;font:inherit;cursor:pointer}' +
      '.c{background:#111;color:#fff}button:focus-visible,textarea:focus-visible{outline:3px solid #1a73e8;outline-offset:2px}' +
      '</style><div class="w" role="dialog" aria-modal="true" aria-labelledby="t"><h2 id="t">Play log</h2>' +
      '<p>Technical notes kept only in this browser. Nothing is sent anywhere.</p>' +
      '<textarea readonly aria-label="Play log"></textarea>' +
      '<div class="b"><button class="c">Copy log</button><button class="x">Clear log</button><button class="q">Close</button></div>' +
      '<p role="status"></p></div>';
    var box = root.querySelector('textarea');
    var status = root.querySelector('[role=status]');
    box.value = text();
    root.querySelector('.c').addEventListener('click', function () {
      box.value = text();
      var byHand = function () {
        box.focus(); box.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { /* selected, at least */ }
        status.textContent = ok ? 'Copied.' : 'The log is selected. Copy it from here.';
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(box.value).then(function () { status.textContent = 'Copied.'; }, byHand);
      } else byHand();
    });
    root.querySelector('.x').addEventListener('click', function () {
      pending = []; write([]);
      box.value = text();
      status.textContent = 'Cleared.';
    });
    root.querySelector('.q').addEventListener('click', function () { host.remove(); });
    host.addEventListener('keydown', function (e) { if (e.key === 'Escape') host.remove(); });
    document.body.appendChild(host);
    root.querySelector('.c').focus();
  }

  window.PlayLog = { add: add, text: text, open: open };

  if (new URLSearchParams(location.search).has('log')) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', open);
    else open();
  }
})();
