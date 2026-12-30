/* Общие функции. ES5: работает и на Tizen 2.4, и в node (тесты). */
(function (root) {
  'use strict';
  var M = {};
  var DAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  var MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  M.pad = function (n) { return (n < 10 ? '0' : '') + n; };

  M.esc = function (s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  };

  M.fmtTime = function (d) { return M.pad(d.getHours()) + ':' + M.pad(d.getMinutes()); };
  M.fmtTimeSec = function (d) { return M.fmtTime(d) + ':' + M.pad(d.getSeconds()); };

  var MON_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  /* «09:05», если сегодня, иначе «1 дек 23:40». */
  M.fmtStamp = function (ts, now) {
    var d = new Date(ts), n = now || new Date();
    var same = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
    return same ? M.fmtTime(d) : d.getDate() + ' ' + MON_SHORT[d.getMonth()] + ' ' + M.fmtTime(d);
  };

  M.fmtDateRu = function (d) { return DAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };

  /* XHR с собственным таймаутом: свойство xhr.timeout на WebKit 2016 ненадёжно.
     cb(err, status, text); при сетевой ошибке/таймауте err != null и status 0. */
  function request(method, url, body, timeoutMs, cb, range) {
    var xhr = new XMLHttpRequest(), done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      try { xhr.abort(); } catch (e) { /* ignore */ }
      cb(new Error('таймаут'), 0, '');
    }, timeoutMs);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4 || done) return;
      done = true;
      clearTimeout(timer);
      if (xhr.status === 0) cb(new Error('нет сети'), 0, '');
      else cb(null, xhr.status, xhr.responseText);
    };
    try {
      xhr.open(method, url, true);
      if (range) xhr.setRequestHeader('Range', 'bytes=0-' + (range - 1));
      xhr.send(body === undefined ? null : body);
    } catch (e) {
      done = true;
      clearTimeout(timer);
      cb(e, 0, '');
    }
  }
  M.xhrGet = function (url, timeoutMs, cb) { request('GET', url, undefined, timeoutMs, cb); };
  /* Только первые bytes байт файла (ответ 206). */
  M.xhrRange = function (url, bytes, timeoutMs, cb) { request('GET', url, undefined, timeoutMs, cb, bytes); };
  M.xhrPost = function (url, body, timeoutMs, cb) { request('POST', url, body, timeoutMs, cb); };

  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.Util = M;
})(this);
