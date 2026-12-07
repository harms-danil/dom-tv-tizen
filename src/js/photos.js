/* Фоторамка: разбор списка папки Яндекс Диска и случайный порядок без повторов. ES5. */
(function (root) {
  'use strict';
  var M = {};

  /* Ответ GET /v1/disk/resources → [{name, path, preview}] только картинок с превью.
     Невалидный ответ → null (это не то же самое, что пустая папка → []). */
  M.parseList = function (json) {
    var j;
    try { j = JSON.parse(json); } catch (e) { return null; }
    if (!j || !j._embedded || !(j._embedded.items instanceof Array)) return null;
    var out = [], items = j._embedded.items;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it && it.media_type === 'image' && it.preview && it.path)
        out.push({ name: it.name, path: it.path, preview: it.preview });
    }
    return out;
  };

  function shuffle(a, rnd) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1)), t = a[i];
      a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* Случайный порядок кругами: внутри круга без повторов; новый круг не начинается с последнего показанного. */
  function Shuffler(items, rnd) {
    this.rnd = rnd || Math.random;
    this.items = (items || []).slice();
    this.queue = [];
    this.shown = {};
    this.last = null;
  }
  Shuffler.prototype.refill = function () {
    this.shown = {};
    this.queue = shuffle(this.items.slice(), this.rnd);
    if (this.queue.length > 1 && this.queue[0].path === this.last) {
      var k = 1 + Math.floor(this.rnd() * (this.queue.length - 1)), t = this.queue[0];
      this.queue[0] = this.queue[k]; this.queue[k] = t;
    }
  };
  Shuffler.prototype.next = function () {
    if (!this.items.length) return null;
    if (!this.queue.length) this.refill();
    var it = this.queue.shift();
    this.shown[it.path] = 1;
    this.last = it.path;
    return it;
  };
  /* Новый список папки: удалённые пропадают, новые встают в текущий круг, показанные в нём не повторяются. */
  Shuffler.prototype.update = function (items) {
    this.items = (items || []).slice();
    var rest = [];
    for (var i = 0; i < this.items.length; i++) if (!this.shown[this.items[i].path]) rest.push(this.items[i]);
    this.queue = shuffle(rest, this.rnd);
  };
  M.Shuffler = Shuffler;

  /* «По порядку»: по имени файла (у фото с iPhone имя начинается с даты), после последнего — снова первое.
     Тот же интерфейс, что у Shuffler: next(), update(items); from(item) — продолжить после этого фото. */
  function byName(a, b) {
    var x = a.name + '\u0000' + a.path, y = b.name + '\u0000' + b.path;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  function Sequencer(items) { this.last = null; this.update(items); }
  Sequencer.prototype.update = function (items) { this.items = (items || []).slice().sort(byName); };
  Sequencer.prototype.from = function (it) { this.last = it ? { name: it.name, path: it.path } : null; };
  Sequencer.prototype.next = function () {
    if (!this.items.length) return null;
    var it = this.items[0];
    if (this.last) for (var i = 0; i < this.items.length; i++)
      if (byName(this.items[i], this.last) > 0) { it = this.items[i]; break; }
    this.from(it);
    return it;
  };
  M.Sequencer = Sequencer;

  M.ORDERS = ['rand', 'seq'];
  M.orderLabel = function (o) { return o === 'seq' ? 'по порядку' : 'случайно'; };

  /* Интервал смены фото, секунды. dir: +1 — дольше, −1 — чаще; на краях не выходит за список. */
  M.INTERVALS = [5, 10, 15, 30, 60, 120, 300];
  M.DEFAULT_INTERVAL = 15;
  M.stepInterval = function (cur, dir) {
    var i = -1, k;
    for (k = 0; k < M.INTERVALS.length; k++) if (M.INTERVALS[k] === cur) i = k;
    if (i < 0) for (k = 0; k < M.INTERVALS.length; k++) if (M.INTERVALS[k] === M.DEFAULT_INTERVAL) i = k;
    i = Math.max(0, Math.min(M.INTERVALS.length - 1, i + (dir > 0 ? 1 : -1)));
    return M.INTERVALS[i];
  };
  /* OK в «Фото»: следующий интервал по кругу (5 мин → 5 с). */
  M.cycleInterval = function (cur) {
    var i = M.INTERVALS.indexOf(cur);
    if (i < 0) i = M.INTERVALS.indexOf(M.DEFAULT_INTERVAL);
    return M.INTERVALS[(i + 1) % M.INTERVALS.length];
  };

  /* История показанных фото для «назад»/«вперёд». push — новое из перемешивания (обрезает «хвост вперёд»);
     back/forward ходят по истории; forward() === null — история кончилась, пора брать новое. */
  function History(max) { this.max = max || 20; this.list = []; this.pos = -1; }
  History.prototype.push = function (item) {
    this.list = this.list.slice(0, this.pos + 1);
    this.list.push(item);
    while (this.list.length > this.max) this.list.shift();
    this.pos = this.list.length - 1;
  };
  /* Новый список папки: в истории — свежие объекты (ссылки превью могут протухнуть), удалённых фото нет.
     Текущее фото остаётся, даже если его удалили: оно на экране, и ↑ должно вести к предыдущему, а не через него;
     следующий remap, когда текущим станет другое, его уберёт. */
  History.prototype.remap = function (items) {
    var byPath = {}, out = [], pos = -1, i;
    for (i = 0; i < (items || []).length; i++) byPath[items[i].path] = items[i];
    for (i = 0; i < this.list.length; i++) {
      var it = byPath[this.list[i].path] || (i === this.pos ? this.list[i] : null);
      if (!it) continue;
      out.push(it);
      if (i <= this.pos) pos = out.length - 1;
    }
    this.list = out; this.pos = pos;
  };
  /* Сменили порядок — «вперёд» по старой истории больше не нужно. */
  History.prototype.cut = function () { this.list = this.list.slice(0, this.pos + 1); };
  History.prototype.back = function () {
    if (this.pos <= 0) return null;
    this.pos--;
    return this.list[this.pos];
  };
  History.prototype.forward = function () {
    if (this.pos >= this.list.length - 1) return null;
    this.pos++;
    return this.list[this.pos];
  };
  M.History = History;

  M.intervalLabel = function (s) { return s < 60 ? s + ' с' : (s / 60) + ' мин'; };

  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.Photos = M;
})(this);
