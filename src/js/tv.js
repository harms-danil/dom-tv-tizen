/* Обёртки API телевизора (Tizen/Samsung webapis). На ТВ только; в node не тестируется. ES5. */
(function (root) {
  'use strict';
  var M = {};
  function hasW() { return typeof webapis !== 'undefined'; }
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

  /* Кнопки пульта сверх стрелок/OK/BACK надо зарегистрировать (привилегия tv.inputdevice). Нет кнопки — пропускаем. */
  M.registerKeys = function (names) {
    if (typeof tizen === 'undefined' || !tizen.tvinputdevice) return;
    for (var i = 0; i < names.length; i++) {
      try { tizen.tvinputdevice.registerKey(names[i]); } catch (e) { /* на этом пульте/ТВ нет такой кнопки */ }
    }
  };

  M.exit = function () { try { tizen.application.getCurrentApplication().exit(); } catch (e) { /* ignore */ } };

  root.Tv = M;
})(this);
