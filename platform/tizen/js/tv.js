/* Платформа Samsung Tizen: всё, что зависит от телевизора. Общий код (src/js/app.js) зовёт только Tv.*.
   У каждой платформы (platform/<имя>/js/tv.js) тот же набор: OLED, POINTER, HIDE, RESUME, FIRE, DRAWN_FIRE, loop, KEY, screensaver, launchYouTube,
   openBrowser, Player, exit, memory, storage, apps — test/platform.test.js это проверяет. ES5. */
(function (root) {
  'use strict';
  var M = {};
  M.NAME = 'tizen';
  M.OLED = false;     // OLED: беречь экран от выгорания
  M.POINTER = false;  // у пульта есть указатель-мышь
  M.HIDE = [];        // разделы, которых на этом ТВ нет
  M.RESUME = '⏯';     // кнопка «продолжить» в подсказке паузы
  M.FIRE = [          // ролики «Камина», 720p, src/video
    { name: 'костёр в яме', src: ['video/fire-22834.mp4', 'video/fire-22834-b.mp4'] },
    { name: 'дрова в камине', src: ['video/fire-30252.mp4', 'video/fire-30252-b.mp4'] },
    { name: 'яркий камин', src: ['video/fire-17158.mp4', 'video/fire-17158-b.mp4'] }
  ];
  M.DRAWN_FIRE = true;   // последним видом — нарисованный огонь
  /* Ролик по кругу: повторяет сам ТВ (<video loop>). url=null — остановить и отпустить видео и звук. */
  M.loop = function (v, url) {
    if (url) { v.setAttribute('src', url); return; }
    v.pause(); v.removeAttribute('src'); v.load();
  };

  /* Пульт Samsung. ⏯ / ▶ / ⏸ приходят, только если их зарегистрировать (привилегия tv.inputdevice). */
  M.KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 10009, PLAY_PAUSE: 10252, PLAY: 415, PAUSE: 19 };
  function hasW() { return typeof webapis !== 'undefined'; }
  function hasT() { return typeof tizen !== 'undefined'; }
  function errText(e) { return e ? ((e.name || '') + ' ' + (e.message || '')).replace(/^\s+|\s+$/g, '') : 'ошибка'; }

  /* on=false — отключить заставку ТВ, on=true — вернуть. cb(state: 'выкл'|'вкл'|'не отключается') */
  M.screensaver = function (on, cb) {
    cb = cb || function () {};
    if (!hasW() || !webapis.appcommon || typeof webapis.appcommon.setScreenSaver !== 'function') return cb('не отключается');
    try {
      var S = webapis.appcommon.AppCommonScreenSaverState;
      webapis.appcommon.setScreenSaver(on ? S.SCREEN_SAVER_ON : S.SCREEN_SAVER_OFF,
        function () { cb(on ? 'вкл' : 'выкл'); },
        function () { cb('не отключается'); });
    } catch (e) { cb('не отключается'); }
  };

  /* YouTube: по пробе launchAppControl с PAYLOAD приложение не открывает нужное видео,
     а DIAL-сервер самого ТВ (порт 8080) открывает — так же, как «Транслировать» с телефона.
     Если DIAL не ответил — запасной путь: просто открыть приложение YouTube. */
  M.DIAL_YOUTUBE = 'http://127.0.0.1:8080/ws/apps/YouTube';

  M.launchYouTube = function (id, cb) {
    Util.xhrPost(M.DIAL_YOUTUBE, 'v=' + encodeURIComponent(id), 8000, function (err, status) {
      if (!err && (status === 201 || status === 200)) return cb(null);
      try {
        tizen.application.launch('9Ur5IzDKqV.TizenYouTube',
          function () { cb(null); },
          function (e) { cb('YouTube не открылся: ' + errText(e)); });
      } catch (e) { cb('YouTube не открылся: ' + errText(e)); }
    });
  };

  M.openBrowser = function (url, cb) {
    try {
      var ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', url);
      tizen.application.launchAppControl(ctl, null, function () { cb(null); }, function (e) { cb(errText(e)); });
    } catch (e) { cb(errText(e)); }
  };

  /* Встроенный плеер: <object id="player" type="application/avplayer"> в index.html. */
  M.Player = {
    active: false,
    play: function (url, onEnd) {
      var self = this, el = document.getElementById('player');
      if (!hasW() || !webapis.avplay) return onEnd('плеер недоступен');
      try {
        el.style.display = 'block';
        webapis.avplay.open(url);
        webapis.avplay.setDisplayRect(0, 0, 1920, 1080);
        webapis.avplay.setListener({
          onstreamcompleted: function () { self.stop(); onEnd(null); },
          onerror: function (e) { self.stop(); onEnd('ошибка воспроизведения ' + e); }
        });
        self.active = true;
        webapis.avplay.prepareAsync(function () {
          if (!self.active) return; // BACK нажали, пока видео готовилось — плеер уже закрыт
          webapis.avplay.play();
        }, function (e) { if (self.active) { self.stop(); onEnd(errText(e)); } });
      } catch (e) { self.stop(); onEnd(errText(e)); }
    },
    stop: function () {
      try { webapis.avplay.stop(); } catch (e) { /* ignore */ }
      try { webapis.avplay.close(); } catch (e) { /* ignore */ }
      this.active = false;
      var el = document.getElementById('player');
      if (el) el.style.display = 'none';
    }
  };

  M.exit = function () { try { tizen.application.getCurrentApplication().exit(); } catch (e) { /* ignore */ } };

  /* «Монитор». memory() → {total, free} в байтах или null; storage(cb), apps(cb) → то же через колбэк, null — нет данных.
     apps: [{id, name}] запущенных приложений, кроме нашего. */
  M.memory = function () {
    try { return { total: tizen.systeminfo.getTotalMemory(), free: tizen.systeminfo.getAvailableMemory() }; } catch (e) { return null; }
  };
  M.storage = function (cb) {
    if (!hasT()) return cb(null);
    try {
      tizen.systeminfo.getPropertyValue('STORAGE', function (s) {
        var u = null;
        for (var i = 0; i < s.units.length; i++) if (s.units[i].type === 'INTERNAL' && !u) u = s.units[i];
        cb(u && u.capacity ? { total: u.capacity, free: u.availableCapacity } : null);
      }, function () { cb(null); });
    } catch (e) { cb(null); }
  };
  M.apps = function (cb) {
    if (!hasT()) return cb(null);
    try {
      tizen.application.getAppsContext(function (ctxs) {
        var out = [], seen = {}, self = '';
        try { self = tizen.application.getCurrentApplication().appInfo.id; } catch (e) { /* ignore */ }
        for (var i = 0; i < ctxs.length; i++) {
          var id = ctxs[i].appId, name = id;
          if (seen[id] || id === self) continue; seen[id] = 1;
          try { var info = tizen.application.getAppInfo(id); if (info && info.name) name = info.name; } catch (e) { /* нет прав — id */ }
          out.push({ id: id, name: name });
        }
        cb(out);
      }, function () { cb(null); });
    } catch (e) { cb(null); }
  };

  if (hasT() && tizen.tvinputdevice) {
    var names = ['MediaPlayPause', 'MediaPlay', 'MediaPause'];
    for (var i = 0; i < names.length; i++) {
      try { tizen.tvinputdevice.registerKey(names[i]); } catch (e) { /* на этом пульте/ТВ нет такой кнопки */ }
    }
  }

  root.Tv = M;
})(this);
