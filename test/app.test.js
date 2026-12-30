/* app.js целиком на подставном DOM и с настоящим tv.js каждой платформы: разделы, пульт, указатель, заставка ТВ.
   Сеть, часы и таймеры — ручные. held() — держит ли приложение заставку ТВ отключённой. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const TABS = ['clock', 'fire', 'photo', 'sys', 'speed', 'send'];
const noop = () => {};

function start(platform, saved) {   // saved — что лежит в localStorage
  const byId = {}, on = {}, xhrs = [], timers = [], clock = { t: Date.UTC(2026, 0, 10, 12) };
  const tv = { held: false, calls: 0, imgFail: false, names: {} };
  const canvas2d = new Proxy({}, { get: () => () => ({ addColorStop: noop, data: [] }), set: () => true });
  function el(attrs) {
    return {
      attrs: attrs || {}, style: {}, className: '', innerHTML: '', textContent: '', firstChild: null, width: 100, height: 100,
      naturalWidth: 100, naturalHeight: 100,
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
      addEventListener: noop, appendChild: noop, getContext: () => canvas2d, plays: 0, play() { this.plays++; }, pause: noop, load: noop,
      set src(u) { const f = tv.imgFail ? this.onerror : this.onload; if (f) f(); }
    };
  }
  const tabs = TABS.map(s => el({ 'data-s': s }));
  const document = {
    hidden: false, body: el(), getElementById: id => byId[id] || (byId[id] = el()), querySelectorAll: () => tabs,
    createElement: () => el(), createElementNS: () => el(), addEventListener: (n, f) => { on[n] = f; }
  };
  const later = once => (f, ms) => timers.push({ f, ms, once });
  const clear = id => { if (id) timers[id - 1].off = true; };
  function XHR() { this.head = {}; this.open = (m, u) => { this.url = u; }; this.setRequestHeader = (k, v) => { this.head[k] = v; }; this.abort = noop; this.send = () => xhrs.push(this); }
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.t); } }
  const ctx = {
    document, XMLHttpRequest: XHR, Date: FakeDate, DOMTV_YADISK: 'test', DOMTV_TOPIC: 'test-topic', localStorage: { getItem: k => saved && k in saved ? JSON.stringify(saved[k]) : null, setItem: noop },
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL: noop }, setTimeout: later(true), clearTimeout: clear, setInterval: later(false), clearInterval: clear, console,
    // LG: ТВ спрашивает подписанных «включить заставку?»; занятое имя не освобождается даже после cancel (проверено на OLED55B8PLA)
    PalmServiceBridge: function () {
      this.cancel = noop;
      this.call = (uri, p) => {
        const q = JSON.parse(p);
        if (/registerScreenSaverRequest/.test(uri)) {
          tv.calls++;
          if (tv.names[q.clientName]) return this.onservicecallback('{"returnValue":false,"errorCode":"-3","errorText":"The client is already registered","subscribed":false}');
          tv.names[q.clientName] = this;
          this.onservicecallback('{"returnValue":true,"subscribed":true}');
        } else if (/responseScreenSaverRequest/.test(uri)) tv.held = q.ack === false;
      };
    },
    // Samsung
    webapis: { appcommon: { AppCommonScreenSaverState: { SCREEN_SAVER_ON: 1, SCREEN_SAVER_OFF: 0 }, setScreenSaver: (s, ok) => { tv.held = s === 0; tv.calls++; ok(); } } }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const run = f => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  for (const f of ['util', 'clock', 'speed', 'sendto', 'fire', 'photos', 'sysmon']) run('src/js/' + f + '.js');
  run(`platform/${platform}/js/tv.js`);
  run('src/js/app.js');
  const answer = (part, status, body) => {
    const i = xhrs.findIndex(x => x.url.indexOf(part) >= 0);
    assert.ok(i >= 0, 'нет запроса ' + part);
    const x = xhrs.splice(i, 1)[0];
    x.readyState = 4; x.status = status; x.responseText = x.response = body;
    x.onreadystatechange();
  };
  const fire = p => { for (const t of timers.filter(x => !x.off && p(x))) { if (t.once) t.off = true; t.f(); } };
  return {
    tv, xhrs, byId, tabs, on, clock, timers, answer, fire,
    held: () => {                                              // LG: спросить, как спрашивает ТВ
      const subs = Object.values(tv.names);
      if (subs.length) { tv.held = false; for (const b of subs) b.onservicecallback('{"returnValue":true,"timestamp":"1","instantBoot":false}'); }
      return tv.held;
    },
    diag: () => byId.diag ? byId.diag.textContent : '',
    chips: () => byId.chips.innerHTML,
    active: () => tabs.filter(t => /active/.test(t.className)).map(t => t.attrs['data-s']).join(),
    menuShown: () => !/gone/.test(byId.foot.className),
    menuTimeout: () => fire(t => t.once && t.ms === 10000),
    key: k => on.keydown({ keyCode: ctx.Tv.KEY[k] }),
    go(s) { for (let i = 0; i < TABS.length && this.active() !== s; i++) this.key('RIGHT'); assert.equal(this.active(), s); },
    click: s => on.click({ target: s ? tabs[TABS.indexOf(s)] : el() }),
    wheel: d => on.wheel({ deltaY: d }),
    mse: () => { ctx.MediaSource = function () { this.addEventListener = noop; }; },   // проигрыватель, которому ролик подают кусками
    hide: h => { document.hidden = h; on.visibilitychange(); },
    list: n => answer('cloud-api.yandex.net', 200, JSON.stringify({ _embedded: { items: Array.from({ length: n }, (_, i) =>
      ({ name: i + '.jpg', path: 'app:/' + i + '.jpg', media_type: 'image', preview: 'https://prev/' + i })) } })),
    photo: status => answer('https://prev/', status || 200, 'blob'),
    tick: () => fire(t => t.f.name === 'photoTick')
  };
}
function slideshow(platform) { const a = start(platform); a.go('photo'); a.list(3); a.photo(); return a; }

/* ---------- заставка ТВ ---------- */
test('часы: на OLED заставка разрешена, на Samsung отключена', () => {
  assert.equal(start('webos').held(), false);
  assert.equal(start('tizen').held(), true);
});
for (const p of ['webos', 'tizen']) test(`${p}: камин держит заставку, уход и сворачивание — возвращают`, () => {
  const a = start(p);
  a.go('fire'); assert.equal(a.held(), true);
  a.hide(true); assert.equal(a.held(), false, 'свернули');
  a.hide(false); assert.equal(a.held(), true, 'вернулись');
  a.go('speed'); assert.equal(a.held(), false, 'ушли в другой раздел');
});
test('фото, OLED: заставка отключена, только пока слайд-шоу меняет кадры', () => {
  const a = start('webos');
  a.go('photo');
  assert.equal(a.held(), false, 'фото ещё нет');
  a.list(3); a.photo();
  assert.equal(a.held(), true, 'слайд-шоу идёт');
  a.key('PAUSE');
  assert.equal(a.held(), false, 'пауза');
  assert.match(a.chips(), /Пауза <b>▶<\/b>/);                  // кнопка — из платформы
  a.key('PLAY');
  assert.equal(a.held(), true, 'продолжили');
  a.key('UP'); a.key('OK');                                    // «Листать вручную»
  assert.equal(a.held(), false, 'листают вручную');
  a.key('OK');
  assert.equal(a.held(), true, 'вышли из «Листать»');
  a.tick(); a.photo(500);
  assert.equal(a.held(), false, 'новое фото не загрузилось');
  a.tick(); a.photo();
  assert.equal(a.held(), true, 'снова грузятся');
  a.tv.imgFail = true; a.tick(); a.photo();
  assert.equal(a.held(), false, 'файл не открылся');
});
test('фото, OLED: одно фото или папку очистили — картинка стоит, заставку не держим', () => {
  const a = start('webos');
  a.go('photo'); a.list(1); a.photo(); a.tick(); a.photo();
  assert.equal(a.held(), false, 'одно фото');
  const b = slideshow('webos');
  b.clock.t += 31 * 60 * 1000;                                 // список устарел
  b.tick(); b.list(0);
  assert.equal(b.held(), false, 'папка пуста');
});
test('фото, OLED: уход, сворачивание и возврат', () => {
  const a = slideshow('webos');
  a.hide(true); assert.equal(a.held(), false, 'свернули');
  a.hide(false); assert.equal(a.held(), false, 'вернулись, новое фото ещё грузится');
  a.photo(); assert.equal(a.held(), true);
  a.tick(); a.go('speed');
  const n = a.tv.calls;
  a.photo();                                                   // догрузилось уже после ухода
  assert.deepEqual([a.held(), a.tv.calls], [false, n]);
});
test('фото, Samsung: заставка отключена весь раздел, лишних вызовов нет', () => {
  const a = start('tizen');
  a.go('photo');
  const n = a.tv.calls;
  assert.equal(a.held(), true);
  a.list(3); a.photo(); a.key('PAUSE');
  assert.deepEqual([a.held(), a.tv.calls], [true, n]);
  assert.match(a.chips(), /Пауза <b>⏯<\/b>/);
  a.go('speed'); assert.equal(a.held(), false);
});
test('сдвиг картинки: раз в 5 минут, OLED — до 24 px, Samsung — до 12 px', () => {
  for (const [p, amp] of [['webos', 24], ['tizen', 12]]) {
    const a = start(p); let max = 0;
    for (let i = 0; i < 20; i++) {
      a.fire(t => t.f.name === 'burnShift' && t.ms === 300000);
      for (const n of (a.byId.foot.style.transform || '').match(/-?\d+(?=px)/g) || []) max = Math.max(max, Math.abs(n));
    }
    assert.equal(max, amp, p);
  }
});

/* ---------- разделы ---------- */
test('LG: «Монитор» и «На ТВ» спрятаны, стрелки их пропускают, канал ntfy не опрашивается', () => {
  const a = start('webos');
  assert.deepEqual(a.tabs.filter(t => /hidden/.test(t.className)).map(t => t.attrs['data-s']), ['sys', 'send']);
  a.key('LEFT'); assert.equal(a.active(), 'speed');            // от «Часов» влево — «Скорость»
  a.key('LEFT'); assert.equal(a.active(), 'photo');
  a.fire(t => t.ms === 10000 && !t.once);
  assert.equal(a.xhrs.filter(x => /ntfy/.test(x.url)).length, 0);
});
test('Samsung: все разделы на месте, канал ntfy опрашивается', () => {
  const a = start('tizen');
  assert.equal(a.tabs.filter(t => /hidden/.test(t.className)).length, 0);
  a.key('LEFT'); assert.equal(a.active(), 'send');
  assert.equal(a.xhrs.filter(x => /ntfy/.test(x.url)).length, 1);
  assert.equal(a.on.click || a.on.wheel, undefined);           // указателя у пульта нет
});
test('камин: ролики по кругу; нарисованный огонь — только на Samsung', () => {
  for (const [p, last] of [['webos', 'тлеющие поленья'], ['tizen', 'нарисованный огонь']]) {
    const a = start(p), seen = [], view = () => a.chips().match(/Вид: ([^<]+?) *</)[1];
    a.go('fire'); a.fire(t => t.once && t.ms === 60);
    do { seen.push(view()); a.key('OK'); } while (view() !== seen[0] && seen.length < 20);
    assert.equal(seen[seen.length - 1], last, p);
    assert.equal(seen.includes('нарисованный огонь'), p === 'tizen');
  }
});
test('камин: ролик и копия с нужным звуком, запомненный вид восстанавливается', () => {
  const file = a => { a.fire(t => t.once && t.ms === 60); return a.byId.fireVideo.attrs.src; };
  const a = start('tizen'); a.go('fire');
  assert.equal(file(a), 'video/fire-22834.mp4');
  a.key('DOWN'); assert.equal(a.byId.fireVideo.attrs.src, 'video/fire-22834-b.mp4');   // звук «костёр»
  a.key('OK'); assert.equal(a.byId.fireVideo.attrs.src, 'video/fire-30252-b.mp4');
  const b = start('webos', { 'domtv.fireViewName': 'яркий камин' }); b.go('fire');
  assert.equal(file(b), 'video/fire-17158.mp4');
  const c = start('webos', { 'domtv.fireViewName': 'нарисованный огонь' }); c.go('fire');   // вида больше нет — первый
  assert.equal(file(c), 'video/fire-22834.mp4');
});
for (const p of ['webos', 'tizen']) test(`${p}: ушли из камина или свернули — ролик снят, вернулись — играет тот же`, () => {
  const a = start(p), v = () => a.byId.fireVideo, soon = () => a.fire(t => t.once && t.ms === 60);
  const url = p === 'webos' ? () => a.xhrs.filter(x => /^video/.test(x.url)).pop().url : () => v().attrs.src;   // LG читает файл сам (Tv.loop)
  if (p === 'webos') a.mse();
  a.go('fire'); soon(); a.key('OK');
  const src = url(), out = [() => a.go('photo'), () => a.hide(true)], back = [() => a.go('fire'), () => a.hide(false)];
  out.forEach((leave, i) => {
    leave(); assert.equal(v().attrs.src, undefined);
    const n = v().plays, reads = a.xhrs.length;
    back[i](); assert.equal(v().attrs.src, undefined, 'сначала чёрный экран');
    soon(); assert.ok(v().attrs.src); assert.equal(url(), src);
    assert.ok(v().plays > n, 'ролик запущен');
    if (p === 'webos') assert.ok(a.xhrs.length > reads, 'файл читается заново');
  });
});
for (const p of ['webos', 'tizen']) test(`${p}: «без звука» — ролик не перезапускается и остаётся тем же, другой звук — другая копия`, () => {
  const a = start(p), v = a.byId.fireVideo, set = []; v.setAttribute = function (k, x) { this.attrs[k] = x; if (k === 'src') set.push(x); };
  a.go('fire'); a.fire(t => t.once && t.ms === 60);
  a.key('UP'); assert.match(a.chips(), /без звука/); assert.equal(v.muted, true);
  a.key('DOWN'); assert.equal(v.muted, false);
  assert.deepEqual(set, ['video/fire-22834.mp4']);
  a.key('DOWN'); a.key('DOWN'); assert.match(a.chips(), /без звука/);
  assert.deepEqual(set, ['video/fire-22834.mp4', 'video/fire-22834-b.mp4']);
});
for (const p of ['webos', 'tizen']) test(`${p}: камин свернули сразу после входа — ролик в фоне не включается`, () => {
  const a = start(p), soon = () => a.fire(t => t.once && t.ms === 60);
  a.go('fire'); a.hide(true); soon();
  assert.equal(a.byId.fireVideo.attrs.src, undefined);
  assert.equal(a.byId.fireVideo.plays, 0);
  a.hide(false); soon();
  assert.ok(a.byId.fireVideo.attrs.src);
});
test('LG: камин → часы → фото → камин — ТВ не отказывает в отключении заставки', () => {
  const a = start('webos');
  a.go('fire'); assert.equal(a.held(), true);
  a.go('clock'); assert.equal(a.held(), false);
  a.go('photo'); a.list(3); a.photo(); assert.equal(a.held(), true);
  a.go('fire'); assert.equal(a.held(), true);
  assert.doesNotMatch(a.diag(), /заставка/);
});

test('скорость: ушли из раздела — замер остановлен, ссылки «На ТВ» снова опрашиваются', () => {
  const a = start('tizen'), ntfy = () => a.xhrs.filter(x => /ntfy/.test(x.url)).length;
  const poll = () => a.fire(t => !t.once && t.ms === 10000);
  a.answer('ntfy', 200, ''); assert.equal(ntfy(), 0);
  a.go('speed'); a.key('OK');
  poll(); assert.equal(ntfy(), 0, 'во время замера опрос на паузе');
  assert.ok(a.xhrs.some(x => /get-probes/.test(x.url)));
  a.go('send');
  assert.match(a.byId.spStatus.innerHTML, /остановлен/);
  poll(); assert.equal(ntfy(), 1);
  a.answer('get-probes', 200, '{}');                           // поздний ответ ничего не продолжает
  assert.equal(a.xhrs.filter(x => /cloudflare/.test(x.url)).length, 0);
});

test('скорость: скачивание — порциями, в запросе только первые 5 МБ', () => {
  const a = start('webos'), url = 'https://ya/';
  a.go('speed'); a.key('OK');
  a.answer('get-probes', 200, JSON.stringify({ latency: { probes: [{ url: url + 'ping' }] }, download: { probes: [{ url: url + '50mb' }] }, upload: { probes: [{ url: url + 'up' }] } }));
  for (let i = 0; i < 10; i++) { a.clock.t += 20; a.answer(url + 'ping', 200, ''); }
  for (let i = 0; i < 2; i++) {
    assert.equal(a.xhrs.find(x => x.url.indexOf(url + '50mb') === 0).head.Range, 'bytes=0-4999999');
    a.clock.t += 6000; a.answer(url + '50mb', 206, 'x'.repeat(4814563));
  }
  assert.equal(a.byId.spDown.textContent, 6.7);                // 10 МБ за 12 с
  assert.equal(a.xhrs.find(x => x.url.indexOf(url + 'up') === 0).head.Range, undefined);
});

/* ---------- фоторамка ---------- */
for (const p of ['webos', 'tizen']) test(`${p}: ушли из «Фото» или свернули — слайд-шоу стоит и на Диск не ходит, вернулись — таймер один`, () => {
  const timers = a => a.timers.filter(t => !t.off && t.f.name === 'photoTick').length, disk = a => a.xhrs.filter(x => /prev\/|cloud-api/.test(x.url)).length;
  for (const [leave, back] of [[a => a.go('clock'), a => a.go('photo')], [a => a.hide(true), a => a.hide(false)]]) {
    const a = slideshow(p); assert.equal(timers(a), 1);
    a.tick(); assert.equal(disk(a), 1);                        // уходим, пока грузится фото
    leave(a); a.photo();
    assert.deepEqual([timers(a), disk(a)], [0, 0]);
    back(a); assert.equal(timers(a), 1);
    const b = start(p); b.go('photo'); leave(b); b.list(3);    // уходим, пока грузится список
    assert.deepEqual([timers(b), disk(b)], [0, 0]);
    back(b); assert.deepEqual([timers(b), disk(b)], [1, 1]);
    const c = slideshow(p); c.clock.t += 3600e3; c.tick();     // уходим, пока обновляется устаревший список
    assert.ok(c.xhrs.some(x => /cloud-api/.test(x.url)));
    leave(c); c.list(3); assert.deepEqual([timers(c), disk(c)], [0, 0]);
  }
});

/* ---------- указатель LG ---------- */
test('указатель: щелчок по вкладке открывает раздел, по уже открытой — не перезапускает, мимо — OK', () => {
  const a = start('webos');
  a.click('photo'); assert.equal(a.active(), 'photo');
  a.list(3); a.photo(); a.key('PAUSE');
  const n = a.tv.calls, before = a.chips();
  a.click('photo');
  assert.deepEqual([a.tv.calls, a.chips()], [n, before]);
  a.click(null);
  assert.notEqual(a.chips(), before);                          // OK сменил настройку
});
test('указатель: меню спрятано — любой щелчок только возвращает его', () => {
  const a = start('webos'), before = a.chips();
  for (const target of [null, 'photo']) {
    a.menuTimeout(); assert.equal(a.menuShown(), false);
    a.click(target);
    assert.deepEqual([a.menuShown(), a.active(), a.chips()], [true, 'clock', before]);
  }
});
test('колесо: вниз — следующая настройка, вверх — предыдущая, не чаще раза в 250 мс', () => {
  const a = start('webos');
  a.wheel(1); assert.match(a.chips(), /Настройка 2\/4/);
  a.clock.t += 100; a.wheel(1); assert.match(a.chips(), /Настройка 2\/4/);
  a.clock.t += 300; a.wheel(1); assert.match(a.chips(), /Настройка 3\/4/);
  a.clock.t += 300; a.wheel(-1); assert.match(a.chips(), /Настройка 2\/4/);
});
