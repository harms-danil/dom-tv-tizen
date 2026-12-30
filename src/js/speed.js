/* Тест скорости через серверы Интернетометра Яндекса; не ответил — через speed.cloudflare.com. ES5.
   Cloudflare — запасной: без VPN поток с него обрывается после первых ~25 КБ (замер на LG 29.12.2026). */
(function (root) {
  'use strict';
  var M = {};
  var DOWN_BYTES = 5000000, UP_BYTES = 1000000, PINGS = 10;
  /* Сколько мерить: порция за порцией, пока не наберётся время, но не больше стольких порций (трафик).
     Cloudflare на частые запросы отвечает отказом, поэтому через него — коротко. */
  var LONG = { downMs: 10000, downMax: 60, upMs: 8000, upMax: 100 }, SHORT = { downMs: 8000, downMax: 5, upMs: 8000, upMax: 3 };

  M.mbps = function (bytes, ms) { return Math.round(bytes * 8 / ms / 1000 * 10) / 10; };

  M.median = function (arr) {
    var a = arr.slice().sort(function (x, y) { return x - y; }), n = a.length;
    return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
  };

  M.verdict = function (down) {
    if (down >= 10) return 'хватает на Full HD';
    if (down >= 5) return 'хватает на HD';
    return 'будет буферизация';
  };

  M.pushHistory = function (list, item) { return [item].concat(list || []).slice(0, 5); };

  /* Адреса замера из ответа Яндекса: {ping, down, up} или null. Пробы с timeout — разогрев на 10–100 КБ, берём основные. */
  function yandex(text) {
    function url(part) {
      var p = part.probes;
      for (var i = 0; i < p.length; i++) if (!p[i].timeout && /^https:/.test(p[i].url)) return p[i].url;
      throw new Error('нет адреса');
    }
    try { var d = JSON.parse(text); return { ping: url(d.latency), down: url(d.download), up: url(d.upload) }; } catch (e) { return null; }
  }

  /* io = {get: Util.xhrGet, range: Util.xhrRange, post: Util.xhrPost, now: function(){ms}} */
  function SpeedRunner(io) {
    this.io = io;
    this.running = false;
    this.id = 0;                    // номер замера: ответы остановленного не нужны
    this.probes = 'https://yandex.ru/internet/api/v0/get-probes';
    this.spare = 'https://speed.cloudflare.com';
  }

  SpeedRunner.prototype.stop = function () { this.id++; this.running = false; };
  SpeedRunner.prototype.start = function (onProgress, onDone) {
    if (this.running) return false;
    this.running = true;
    var self = this, io = this.io, src = null, id = ++this.id;
    function live(cb) { return function (err, status, text) { if (id === self.id) cb(err, status, text); }; }
    function enough(n, ms, maxMs, max) { return n >= max || (n > 0 && ms >= maxMs); }
    function plan() { return src === spare ? SHORT : LONG; }
    var pings = [], pingMs = 0, downMbps = 0;
    var spare = { ping: this.spare + '/__down?bytes=0', down: this.spare + '/__down?bytes=' + DOWN_BYTES, up: this.spare + '/__up' };

    function fail(err) { self.running = false; onDone(null, err); }
    function check(err, status) { if (err) return err; if (status !== 200 && status !== 206) return new Error('HTTP ' + status); return null; }
    function fresh(url, t) { return url + (url.indexOf('?') < 0 ? '?' : '&') + 'r=' + t; }   // мимо кеша

    /* onProgress(phase, null) — фаза началась; onProgress(phase, число) — промежуточный/итоговый результат. */
    function ping(i) {
      if (i === 0) onProgress('ping', null);
      if (i >= PINGS) { pingMs = Math.round(M.median(pings)); onProgress('ping', pingMs); onProgress('down', null); return down(0, 0, 0); }
      var t0 = io.now();
      io.get(fresh(src.ping, i + '_' + t0), 5000, live(function (err, status) {
        var e = check(err, status);
        if (e && i === 0 && src !== spare) { src = spare; return ping(0); }   // сервер Яндекса молчит — запасной
        if (e) return fail(e);
        pings.push(io.now() - t0);
        ping(i + 1);
      }));
    }

    function down(n, bytes, ms) {
      if (enough(n, ms, plan().downMs, plan().downMax)) {
        downMbps = M.mbps(bytes, ms); onProgress('down', downMbps); onProgress('up', null); return up(0, 0, 0);
      }
      var t0 = io.now();
      io.range(fresh(src.down, t0), DOWN_BYTES, 30000, live(function (err, status, text) {
        var e = check(err, status); if (e) return fail(e);
        var dt = io.now() - t0, got = text ? text.length : 0;
        if (!got) return fail(new Error('пустой ответ'));
        if (status === 206 && got > DOWN_BYTES * 0.9) got = DOWN_BYTES;   // порция целиком: в двоичном тексте символов на ~4 % меньше, чем байт
        onProgress('down', M.mbps(bytes + got, ms + dt));
        down(n + 1, bytes + got, ms + dt);
      }));
    }

    var body = null;
    function up(n, bytes, ms) {
      if (enough(n, ms, plan().upMs, plan().upMax)) {
        var upMbps = M.mbps(bytes, ms);
        onProgress('up', upMbps);
        self.running = false;
        return onDone({ ping: pingMs, down: downMbps, up: upMbps }, null);
      }
      if (!body) body = new Array(UP_BYTES + 1).join('0');
      var t0 = io.now();
      io.post(fresh(src.up, t0), body, 30000, live(function (err, status) {
        var e = check(err, status); if (e) return fail(e);
        var dt = io.now() - t0;
        onProgress('up', M.mbps(bytes + UP_BYTES, ms + dt));
        up(n + 1, bytes + UP_BYTES, ms + dt);
      }));
    }

    io.get(this.probes, 8000, live(function (err, status, text) {
      src = (!err && status === 200 && yandex(text)) || spare;
      ping(0);
    }));
    return true;
  };
  M.SpeedRunner = SpeedRunner;

  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.Speed = M;
})(this);
