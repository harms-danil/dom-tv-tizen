/* Платформа LG webOS (OLED55B8PLA, webOS 4.4): всё, что зависит от телевизора. Набор Tv.* — как у platform/tizen,
   его проверяет test/platform.test.js. Службы телевизора — через PalmServiceBridge (luna://), он есть у любого
   приложения webOS, отдельная библиотека не нужна. ES5. */
(function (root) {
  'use strict';
  var M = {};
  M.NAME = 'webos';
  M.OLED = true;       // экран выгорает: на часах заставку ТВ не отключаем, сдвиг картинки больше
  M.POINTER = true;    // у Magic Remote есть указатель: OK при видимом указателе приходит как click, а не как кнопка
  M.HIDE = ['sys', 'send'];   // «Монитор»: память и список приложений webOS не отдаёт; «На ТВ» здесь не нужен

  M.RESUME = '▶';      // кнопка «продолжить» в подсказке паузы
  M.FIRE = [           // ролики «Камина», все в platform/webos/video; первые два сделаны из роликов Samsung (src/video)
    { name: 'костёр в яме', src: ['video/fire-22834.mp4', 'video/fire-22834-b.mp4'] },
    { name: 'яркий камин', src: ['video/fire-17158.mp4', 'video/fire-17158-b.mp4'] },
    { name: 'пламя у полена', src: ['video/log.mp4', 'video/log-b.mp4'] },
    { name: 'тлеющие поленья', src: ['video/coals.mp4', 'video/coals-b.mp4'] }
  ];
  M.DRAWN_FIRE = false;   // нарисованный огонь — только на Samsung

  /* Ролик по кругу. Обычный <video loop> на LG в конце файла перематывает его, и картинка замирает до 0,9 с. Поэтому подаём
     ролик сами, через MediaSource: фрагменты файла один за другим, круг за кругом — конца файла для ТВ нет.
     Файлы готовит tools/fragment.swift. Не вышло — запасной путь, обычный повтор с заминкой. url=null — остановить. */
  var AHEAD = 10, BEHIND = 4, loop = null;     // секунд в запасе впереди и позади
  M.loop = function (v, url) {
    if (loop) { loop.stop(); loop = null; }
    if (url) { loop = endless(v, url); return; }
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* ignore */ }
  };
  function endless(v, url) {
    var ms = null, sb = null, clip = null, next = 0, round = 0, timer = null, xhr = null, href = null, dead = false;
    var starts = [];     // с какой секунды начинается каждый поданный кусок
    function stop() {
      dead = true; v.onerror = null;
      clearInterval(timer);
      if (xhr) xhr.abort();
      if (href) URL.revokeObjectURL(href);
      clip = sb = ms = null;
    }
    function plain() { if (dead) return; stop(); v.setAttribute('src', url); v.play(); }
    function feed() {
      if (dead || !sb || sb.updating) return;
      try {
        var b = sb.buffered, t = v.currentTime, end = b.length ? b.end(b.length - 1) : 0;
        // Убираем только целые сыгранные куски. Браузер всегда стирает до ближайшего ключевого кадра, и «всё старше 4 с»
        // могло бы захватить кусок, который ещё играет. Граница чуть раньше начала куска — чтобы он сам не попал.
        while (starts.length > 1 && starts[1] <= t - BEHIND) starts.shift();
        if (b.length && b.start(0) < starts[0] - 1) { sb.remove(0, starts[0] - 0.1); return; }
        if (end - t > AHEAD) return;
        if (next === clip.parts.length) { next = 1; round++; }     // parts[0] — заголовок, его повторять не надо
        sb.timestampOffset = round * clip.len;
        if (next) starts.push(end);
        sb.appendBuffer(clip.parts[next++]);
      } catch (e) { plain(); }
    }
    function begin() {
      if (dead || !clip || ms.readyState !== 'open' || sb) return;
      try {
        if (!MediaSource.isTypeSupported(clip.type)) return plain();
        sb = ms.addSourceBuffer(clip.type);
        sb.addEventListener('updateend', feed);
        timer = setInterval(feed, 500);
        feed();
      } catch (e) { plain(); }
    }
    if (typeof MediaSource === 'undefined') { plain(); return { stop: stop }; }
    ms = new MediaSource();
    ms.addEventListener('sourceopen', begin);
    v.onerror = plain;
    href = URL.createObjectURL(ms);
    v.setAttribute('src', href);
    xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = function () { if (dead) return; clip = split(xhr.response); if (clip) begin(); else plain(); };   // status у file:// — 0
    xhr.onerror = plain;
    xhr.send();
    return { stop: stop };
  }
  /* Файл → {type, len, parts}: заголовок (всё до первого moof), фрагменты (moof + mdat), длина круга из последнего ящика free. */
  function split(buf) {
    try {
      var d = new DataView(buf), n = d.byteLength, at = 0, from = 0, parts = [], i, box;
      while (at + 8 <= n) {
        box = d.getUint32(at + 4);
        if (box === 0x6d6f6f66 && !parts.length) { parts.push(new Uint8Array(buf, 0, at)); from = at; }     // moof
        at += Math.max(d.getUint32(at), 8);
        if (box === 0x6d646174) { parts.push(new Uint8Array(buf, from, at - from)); from = at; }            // mdat
      }
      var len = d.getUint32(n - 8) / d.getUint32(n - 4), head = parts[0], codec = '';
      for (i = 0; i <= head.length - 8; i++)
        if (d.getUint32(i) === 0x61766343) { codec = (0x1000000 + (d.getUint32(i + 4) & 0xffffff)).toString(16).slice(1); break; }   // avcC
      if (d.getUint32(n - 12) !== 0x66726565 || !(len > 1) || !codec || parts.length < 2) return null;
      return { type: 'video/mp4; codecs="avc1.' + codec + ', mp4a.40.2"', len: len, parts: parts };
    } catch (e) { return null; }
  }

  /* PLAY_PAUSE (179) у LG нет, на пультах отдельные ▶ и ⏸; код — стандартный, для клавиатуры. */
  M.KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, PLAY_PAUSE: 179, PLAY: 415, PAUSE: 19 };

  /* Вызов службы ТВ. cb(ответ|null) — на каждый ответ (у подписки их много). Вернёт мост: пока он нужен, на него
     должна быть ссылка, иначе сборщик мусора оборвёт подписку. */
  function luna(uri, params, cb) {
    if (typeof PalmServiceBridge === 'undefined') { cb(null); return null; }
    try {
      var b = new PalmServiceBridge();
      b.onservicecallback = function (msg) {
        var r = null;
        try { r = JSON.parse(msg); } catch (e) { /* не JSON — как «нет ответа» */ }
        cb(r);
      };
      b.call(uri, JSON.stringify(params));
      return b;
    } catch (e) { cb(null); return null; }
  }

  /* Заставка. Официального способа нет (LG: не включается только при видео на весь экран), поэтому служба tvpower:
     ТВ спрашивает подписанных, можно ли включить заставку, и ответ ack:false её откладывает.
     Подписка одна на запуск, меняется только ответ: cancel() имя не освобождает, и вторая подписка с тем же именем
     получает «The client is already registered». Поэтому же у каждой новой подписки (запуск, обрыв) имя своё. */
  var POWER = 'luna://com.webos.service.tvpower/power/';
  var saver = null, saverOff = false, saverReply = null;
  M.screensaver = function (on, cb) {
    cb = cb || function () {};
    saverOff = !on;
    if (on) return cb('вкл');
    if (saver) return cb('выкл');
    var told = false, refused = false, client = 'com.domtv.app.' + Date.now() + '.' + Math.floor(Math.random() * 1e6);
    var b = luna(POWER + 'registerScreenSaverRequest', { subscribe: true, clientName: client }, function (r) {
      if (refused) return;               // эта подписка уже кончилась, новая живёт отдельно
      if (!r || r.returnValue === false) { refused = true; saver = null; if (saverOff) cb('не отключается'); return; }
      if (!told) { told = true; if (saverOff) cb('выкл'); }
      if (r.timestamp != null)           // вопрос; поле state есть только с webOS 5, на webOS 4 его нет
        saverReply = luna(POWER + 'responseScreenSaverRequest', { clientName: client, ack: !saverOff, timestamp: r.timestamp }, function () {});
    });
    if (!refused) saver = b;             // отказ мог прийти сразу, ещё внутри вызова
  };

  var launching = null;   // мост последнего запуска: держим ссылку, пока не придёт ответ
  function launch(id, params, cb) {
    var done = false;
    launching = luna('luna://com.webos.applicationManager/launch', { id: id, params: params }, function (r) {
      if (done) return; done = true;
      cb(r && r.returnValue ? null : (r && r.errorText) || 'телевизор не ответил');
    });
  }
  M.launchYouTube = function (id, cb) {
    launch('youtube.leanback.v4', { contentTarget: 'v=' + id }, function (err) { cb(err ? 'YouTube не открылся: ' + err : null); });
  };
  M.openBrowser = function (url, cb) { launch('com.webos.app.browser', { target: url }, cb); };

  /* Плеер — обычный <video> поверх всего: mp4 и HLS (.m3u8) webOS играет сам. */
  M.Player = {
    active: false,
    el: null,
    play: function (url, onEnd) {
      var self = this, v = document.createElement('video');
      v.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;background:#000;z-index:5';
      function end(err) { if (self.el !== v) return; self.stop(); onEnd(err); }   // el другой — плеер уже закрыт
      v.onended = function () { end(null); };
      v.onerror = function () { end('ошибка воспроизведения' + (v.error ? ' ' + v.error.code : '')); };
      self.el = v; self.active = true;
      document.body.appendChild(v);
      v.src = url;
      v.play();
    },
    stop: function () {
      var v = this.el;
      this.el = null; this.active = false;
      if (!v) return;
      try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* ignore */ }   // освободить декодер
      if (v.parentNode) v.parentNode.removeChild(v);
    }
  };

  M.exit = function () { window.close(); };

  M.memory = function () { return null; };
  M.storage = function (cb) { cb(null); };
  M.apps = function (cb) { cb(null); };

  root.Tv = M;
})(this);
