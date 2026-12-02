/* Тест скорости через speed.cloudflare.com. ES5. */
(function (root) {
  'use strict';
  var M = {};
  var DOWN_BYTES = 5000000, DOWN_MAX_REQ = 5, DOWN_MIN_MS = 8000;
  var UP_BYTES = 1000000, UP_REQ = 3, PINGS = 10;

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

  /* io = {get: Util.xhrGet, post: Util.xhrPost, now: function(){ms}} */
  function SpeedRunner(io) {
    this.io = io;
    this.running = false;
    this.base = 'https://speed.cloudflare.com';
  }

  SpeedRunner.prototype.start = function (onProgress, onDone) {
    if (this.running) return false;
    this.running = true;
    var self = this, io = this.io, base = this.base;
    var pings = [], pingMs = 0, downMbps = 0;

    function fail(err) { self.running = false; onDone(null, err); }
    function check(err, status) { if (err) return err; if (status !== 200) return new Error('HTTP ' + status); return null; }

    /* onProgress(phase, null) — фаза началась; onProgress(phase, число) — промежуточный/итоговый результат. */
    function ping(i) {
      if (i === 0) onProgress('ping', null);
      if (i >= PINGS) { pingMs = Math.round(M.median(pings)); onProgress('ping', pingMs); onProgress('down', null); return down(0, 0, 0); }
      var t0 = io.now();
      io.get(base + '/__down?bytes=0&r=' + i + '_' + t0, 5000, function (err, status) {
        var e = check(err, status); if (e) return fail(e);
        pings.push(io.now() - t0);
        ping(i + 1);
      });
    }

    function down(n, bytes, ms) {
      if (n >= DOWN_MAX_REQ || (n > 0 && ms >= DOWN_MIN_MS)) {
        downMbps = M.mbps(bytes, ms); onProgress('down', downMbps); onProgress('up', null); return up(0, 0, 0);
      }
      var t0 = io.now();
      io.get(base + '/__down?bytes=' + DOWN_BYTES + '&r=' + t0, 30000, function (err, status, text) {
        var e = check(err, status); if (e) return fail(e);
        var dt = io.now() - t0;
        var got = text && text.length ? text.length : DOWN_BYTES;
        onProgress('down', M.mbps(got, dt));
        down(n + 1, bytes + got, ms + dt);
      });
    }

    var body = null;
    function up(n, bytes, ms) {
      if (n >= UP_REQ) {
        var upMbps = M.mbps(bytes, ms);
        onProgress('up', upMbps);
        self.running = false;
        return onDone({ ping: pingMs, down: downMbps, up: upMbps }, null);
      }
      if (!body) body = new Array(UP_BYTES + 1).join('0');
      var t0 = io.now();
      io.post(base + '/__up?r=' + t0, body, 30000, function (err, status) {
        var e = check(err, status); if (e) return fail(e);
        var dt = io.now() - t0;
        onProgress('up', M.mbps(UP_BYTES, dt));
        up(n + 1, bytes + UP_BYTES, ms + dt);
      });
    }

    ping(0);
    return true;
  };
  M.SpeedRunner = SpeedRunner;

  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.Speed = M;
})(this);
