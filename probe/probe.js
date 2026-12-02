/* DomProbe — одноразовая проба. ES5. */
(function () {
  'use strict';
  var rows = {};
  function row(key, label) {
    if (rows[key]) return rows[key];
    var tr = document.createElement('tr');
    tr.innerHTML = '<td class="k"></td><td class="v wait">…</td>';
    tr.firstChild.textContent = label;
    document.getElementById('t').appendChild(tr);
    rows[key] = tr.lastChild;
    return rows[key];
  }
  function set(key, cls, text) { var c = rows[key]; c.className = 'v ' + cls; c.textContent = text; }
  function errText(e) { return e ? (e.name || '') + ' ' + (e.message || '') : 'error'; }

  function xget(key, url) {
    row(key, url.replace(/^(https?:\/\/[^\/]+).*$/, '$1'));
    var xhr = new XMLHttpRequest(), done = false, t0 = new Date().getTime();
    var timer = setTimeout(function () { if (!done) { done = true; try { xhr.abort(); } catch (e) {} set(key, 'bad', 'таймаут 8 с'); } }, 8000);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4 || done) return;
      done = true; clearTimeout(timer);
      var ms = new Date().getTime() - t0;
      if (xhr.status >= 200 && xhr.status < 400) set(key, 'ok', xhr.status + ' за ' + ms + ' мс: ' + String(xhr.responseText).substr(0, 40));
      else set(key, 'bad', 'статус ' + xhr.status + ' за ' + ms + ' мс');
    };
    try { xhr.open('GET', url, true); xhr.send(); } catch (e) { done = true; clearTimeout(timer); set(key, 'bad', 'исключение ' + errText(e)); }
  }

  var topic = 'domprobe-' + Math.random().toString(36).substr(2, 10);
  var targets = [
    ['meteo', 'api.open-meteo.com/v1/forecast?latitude=59.94&longitude=30.31&current=temperature_2m'],
    ['cbr', 'www.cbr-xml-daily.ru/daily_json.js'],
    ['cf', 'speed.cloudflare.com/__down?bytes=1000'],
    ['ntfy', 'ntfy.sh/' + topic + '/json?poll=1']
  ];
  for (var i = 0; i < targets.length; i++) {
    xget(targets[i][0] + 's', 'https://' + targets[i][1]);
    xget(targets[i][0] + 'h', 'http://' + targets[i][1]);
  }

  // API ТВ
  var hasW = typeof webapis !== 'undefined';
  row('w', 'webapis'); set('w', hasW ? 'ok' : 'bad', hasW ? 'есть' : 'нет');
  row('av', 'webapis.avplay'); set('av', hasW && webapis.avplay ? 'ok' : 'bad', hasW && webapis.avplay ? 'есть' : 'нет');
  var hasSS = hasW && webapis.appcommon && typeof webapis.appcommon.setScreenSaver === 'function';
  row('ac', 'webapis.appcommon.setScreenSaver'); set('ac', hasSS ? 'ok' : 'bad', hasSS ? 'есть' : 'нет');
  row('ss', '[OK] отключить заставку'); set('ss', 'wait', 'нажмите OK');
  row('yt1', '[1] YouTube PAYLOAD {"values":"v=…"}'); set('yt1', 'wait', 'нажмите 1');
  row('yt2', '[2] YouTube PAYLOAD #play=…'); set('yt2', 'wait', 'нажмите 2');
  row('br', '[3] браузер example.com'); set('br', 'wait', 'нажмите 3');
  row('pl', '[4] плеер HLS (test-streams.mux.dev)'); set('pl', 'wait', 'нажмите 4');

  try { tizen.tvinputdevice.registerKey('1'); tizen.tvinputdevice.registerKey('2'); tizen.tvinputdevice.registerKey('3'); tizen.tvinputdevice.registerKey('4'); }
  catch (e) { row('keys', 'регистрация кнопок 1–4'); set('keys', 'bad', errText(e)); }

  function cbOk(key, msg) { return function () { set(key, 'ok', msg || 'успех (что открылось на экране?)'); }; }
  function cbErr(key) { return function (e) { set(key, 'bad', 'ошибка ' + errText(e)); }; }

  function screensaverOff() {
    if (!hasSS) { set('ss', 'bad', 'API нет'); return; }
    try {
      webapis.appcommon.setScreenSaver(webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_OFF, cbOk('ss', 'отключена'), cbErr('ss'));
    } catch (e) { set('ss', 'bad', 'исключение ' + errText(e)); }
  }
  function youtube(key, payload) {
    try {
      var ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', null, null, null,
        [new tizen.ApplicationControlData('PAYLOAD', [payload])]);
      tizen.application.launchAppControl(ctl, '9Ur5IzDKqV.TizenYouTube', cbOk(key), cbErr(key));
    } catch (e) { set(key, 'bad', 'исключение ' + errText(e)); }
  }
  function browser() {
    try {
      var ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', 'https://example.com');
      tizen.application.launchAppControl(ctl, null, cbOk('br'), cbErr('br'));
    } catch (e) { set('br', 'bad', 'исключение ' + errText(e)); }
  }
  var playing = false;
  function play() {
    if (!(hasW && webapis.avplay)) { set('pl', 'bad', 'API нет'); return; }
    try {
      document.getElementById('player').style.display = 'block';
      webapis.avplay.open('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8');
      webapis.avplay.setDisplayRect(0, 0, 1920, 1080);
      webapis.avplay.setListener({ onerror: function (e) { set('pl', 'bad', 'onerror ' + e); } });
      webapis.avplay.prepareAsync(function () { webapis.avplay.play(); playing = true; set('pl', 'ok', 'играет'); }, cbErr('pl'));
      set('pl', 'wait', 'готовлю…');
    } catch (e) { set('pl', 'bad', 'исключение ' + errText(e)); }
  }
  function stop() {
    try { webapis.avplay.stop(); webapis.avplay.close(); } catch (e) {}
    playing = false; document.getElementById('player').style.display = 'none';
  }

  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (k === 10009) { if (playing) { stop(); return; } try { tizen.application.getCurrentApplication().exit(); } catch (x) {} }
    else if (k === 13) screensaverOff();
    else if (k === 49) youtube('yt1', '{"values":"v=dQw4w9WgXcQ"}');
    else if (k === 50) youtube('yt2', '#play=dQw4w9WgXcQ');
    else if (k === 51) browser();
    else if (k === 52) play();
  });
})();
