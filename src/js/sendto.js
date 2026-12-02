/* «На ТВ»: распознавание ссылок и разбор ответов ntfy.sh. ES5. */
(function (root) {
  'use strict';
  var M = {};
  var LABEL_MAX = 80;

  M.youtubeId = function (url) {
    var m = /(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/)|youtu\.be\/)([\w-]{11})/i.exec(url || '');
    return m ? m[1] : null;
  };

  function label(s) { return s.length > LABEL_MAX ? s.substr(0, LABEL_MAX - 1) + '…' : s; }

  M.classify = function (text) {
    var s = String(text || '').replace(/^\s+|\s+$/g, '');
    var url = null;
    if (/^https?:\/\/\S+$/i.test(s)) url = s;
    else if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(s) && !/\.(txt|jpe?g|png|gif|pdf|docx?|xlsx?|zip)$/i.test(s)) url = 'https://' + s;
    if (!url) return { kind: 'text', url: null, id: null, label: label(s) };
    var id = M.youtubeId(url);
    if (id) return { kind: 'youtube', url: url, id: id, label: label(url) };
    var path = url.split('#')[0].split('?')[0];
    if (/\.(mp4|m3u8)$/i.test(path)) return { kind: 'media', url: url, id: null, label: label(url) };
    return { kind: 'web', url: url, id: null, label: label(url) };
  };

  M.parseNtfy = function (body) {
    var lines = String(body || '').split('\n'), out = [];
    for (var i = 0; i < lines.length; i++) {
      if (!lines[i]) continue;
      var m;
      try { m = JSON.parse(lines[i]); } catch (e) { continue; }
      if (!m || m.event !== 'message' || !m.id) continue;
      // Пустая публикация (команда без ссылки) приходит от ntfy как «triggered» — это не сообщение.
      if (!m.message || (m.message === 'triggered' && !m.title)) continue;
      out.push({ id: m.id, time: m.time, message: m.message });
    }
    return out; // ntfy отдаёт по порядку; сортировка по секундам на старом WebKit могла бы перемешать
  };

  /* lastId есть → сервер (since=<lastId>) уже отдал только новое; если lastId в ответе всё же
     встретился — берём то, что после него. Проверка возраста — только при первом запуске
     (lastId нет): часам ТВ не доверяем, сбитые часы не должны терять сообщения. */
  M.newerThan = function (msgs, lastId, nowSec, maxAgeSec) {
    var i, out = [];
    if (lastId) {
      for (i = 0; i < msgs.length; i++) if (msgs[i].id === lastId) return msgs.slice(i + 1);
      return msgs.slice();
    }
    for (i = 0; i < msgs.length; i++) if (nowSec - msgs[i].time <= maxAgeSec) out.push(msgs[i]);
    return out;
  };

  /* Очередь плашек. Одно состояние вместо разрозненных флагов:
     current — плашка на экране; busy — открываем/играем выбранное; error — показ ошибки.
     Новая плашка появляется, только когда нет ни current, ни busy, ни error. */
  function Inbox() { this.queue = []; this.current = null; this.busy = false; this.error = null; }
  Inbox.prototype.push = function (item) { this.queue.push(item); };
  Inbox.prototype.next = function () {
    if (this.current || this.busy || this.error || !this.queue.length) return null;
    this.current = this.queue.shift();
    return this.current;
  };
  Inbox.prototype.take = function () { var it = this.current; this.current = null; this.busy = true; return it; };
  Inbox.prototype.cancel = function () { var it = this.current; this.current = null; return it; };
  Inbox.prototype.done = function (err) { this.busy = false; if (err) this.error = String(err); };
  Inbox.prototype.clearError = function () { this.error = null; };
  Inbox.prototype.view = function () {
    if (this.error) return { kind: 'error', text: this.error };
    if (this.current) return { kind: 'item', item: this.current };
    return null;
  };
  M.Inbox = Inbox;

  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.SendTo = M;
})(this);
