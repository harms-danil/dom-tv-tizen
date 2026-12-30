/* Каждая платформа (platform/<имя>/js/tv.js) отдаёт одинаковый набор Tv.* — на нём держится общий app.js. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const API = ['OLED', 'POINTER', 'HIDE', 'RESUME', 'FIRE', 'DRAWN_FIRE', 'loop', 'KEY', 'screensaver', 'launchYouTube', 'openBrowser', 'Player', 'exit', 'memory', 'storage', 'apps'];
const KEYS = ['LEFT', 'UP', 'RIGHT', 'DOWN', 'OK', 'BACK', 'PLAY_PAUSE', 'PLAY', 'PAUSE'];

for (const name of fs.readdirSync(path.join(ROOT, 'platform'))) {
  const file = path.join(ROOT, 'platform', name, 'js', 'tv.js');
  if (!fs.existsSync(file)) continue;
  test(`platform ${name}: Tv API`, () => {
    const ctx = { document: { getElementById: () => null } };   // без API телевизора, как в браузере
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx);
    const Tv = ctx.Tv;
    assert.ok(Tv, 'tv.js должен выставить Tv');
    assert.equal(Tv.NAME, name);
    for (const k of API) assert.ok(Tv[k] !== undefined, `нет Tv.${k}`);
    for (const k of KEYS) assert.equal(typeof Tv.KEY[k], 'number', `нет Tv.KEY.${k}`);
    for (const v of Tv.FIRE) {                                // у каждого ролика две копии (два звука), и обе лежат в репозитории
      assert.equal(v.src.length, 2);
      assert.equal(v.src[1], v.src[0].replace('.mp4', '-b.mp4'));   // вторая — тот же ролик со звуком «костёр»
      const dirs = [path.join(ROOT, 'platform', name), path.join(ROOT, 'src')];   // свои ролики платформы или общие (build.sh)
      for (const s of v.src) assert.ok(dirs.some(d => fs.existsSync(path.join(d, s))), `нет ${s}`);
    }
    // без телевизора — «нет данных», а не исключение
    assert.equal(Tv.memory(), null);
    let st, apps; Tv.storage(v => { st = v; }); Tv.apps(v => { apps = v; });
    assert.equal(st, null); assert.equal(apps, null);
  });
  test(`platform ${name}: манифест и вставка в index.html`, () => {
    const files = fs.readdirSync(path.join(ROOT, 'platform', name));
    assert.ok(files.includes('config.xml') || files.includes('appinfo.json'), 'нет манифеста');
  });
}

/* Подставной PalmServiceBridge: запоминает вызовы, отвечает тем, что даст answer(uri, параметры). */
function webos(answer) {
  const calls = [];
  const ctx = {
    document: { getElementById: () => null },
    PalmServiceBridge: function () {
      this.cancel = () => calls.push({ uri: 'cancel' });
      this.call = (uri, p) => {
        const c = { uri: uri.split('/').pop(), params: JSON.parse(p), reply: r => this.onservicecallback(JSON.stringify(r)) };
        calls.push(c);
        const r = answer(c.uri, c.params); if (r) c.reply(r);
      };
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'platform', 'webos', 'js', 'tv.js'), 'utf8'), ctx);
  return { Tv: ctx.Tv, calls };
}
test('webos: YouTube и браузер через applicationManager, ошибка доходит до app.js', () => {
  let ans = { returnValue: true };
  const { Tv, calls } = webos(() => ans);
  const got = [];
  Tv.launchYouTube('abc123', e => got.push(e));
  Tv.openBrowser('https://ya.ru', e => got.push(e));
  ans = { returnValue: false, errorText: 'нет приложения' };
  Tv.launchYouTube('x', e => got.push(e));
  assert.deepEqual(calls[0].params, { id: 'youtube.leanback.v4', params: { contentTarget: 'v=abc123' } });
  assert.deepEqual(calls[1].params, { id: 'com.webos.app.browser', params: { target: 'https://ya.ru' } });
  assert.deepEqual(got, [null, null, 'YouTube не открылся: нет приложения']);
});
test('webos: заставка — подписка одна на запуск, меняется только ответ', () => {
  const { Tv, calls } = webos(() => null), st = [], reg = () => calls.filter(c => c.uri === 'registerScreenSaverRequest');
  const ack = t => { reg()[0].reply({ returnValue: true, timestamp: t, instantBoot: false }); const c = calls[calls.length - 1]; assert.equal(c.uri, 'responseScreenSaverRequest'); assert.equal(c.params.timestamp, t); return c.params.ack; };
  Tv.screensaver(false, s => st.push(s));                    // «Камин»
  reg()[0].reply({ returnValue: true, subscribed: true });
  assert.equal(ack('1'), false);
  Tv.screensaver(true, s => st.push(s));                     // «Часы»
  assert.equal(ack('2'), true);
  Tv.screensaver(false, s => st.push(s));                    // «Фото»
  assert.equal(ack('3'), false);
  // ТВ не освобождает имя после cancel: вторая подписка получила бы «The client is already registered»
  assert.equal(reg().length, 1);
  assert.equal(calls.filter(c => c.uri === 'cancel').length, 0);
  assert.equal(calls[calls.length - 1].params.clientName, reg()[0].params.clientName);
  assert.deepEqual(st, ['выкл', 'вкл', 'выкл']);
});
test('webos: рабочая подписка оборвалась — следующая с новым именем (старое ТВ не освобождает)', () => {
  const taken = new Set();
  const { Tv, calls } = webos((uri, p) => {
    if (uri !== 'registerScreenSaverRequest') return null;
    if (taken.has(p.clientName)) return { returnValue: false, errorText: 'The client is already registered' };
    taken.add(p.clientName); return { returnValue: true, subscribed: true };
  });
  const st = [];
  Tv.screensaver(false, s => st.push(s));
  calls[0].reply({ returnValue: false, errorText: 'обрыв' });
  Tv.screensaver(false, s => st.push(s));
  calls[0].reply({ returnValue: false });                    // старая подписка ошиблась ещё раз — новую это не трогает
  Tv.screensaver(false, s => st.push(s));
  assert.deepEqual(st, ['выкл', 'не отключается', 'выкл', 'выкл']);
  const reg = calls.filter(c => c.uri === 'registerScreenSaverRequest');
  assert.equal(reg.length, 2);
  reg[1].reply({ state: 'Active', timestamp: '7' });
  assert.equal(calls[calls.length - 1].params.clientName, reg[1].params.clientName);
  assert.equal(calls[calls.length - 1].params.ack, false);
});
test('webos: вопрос о заставке узнаём по метке времени — на webOS 4 поля state нет', () => {
  const { Tv, calls } = webos(() => null), res = () => calls.filter(c => c.uri === 'responseScreenSaverRequest');
  Tv.screensaver(false);
  calls[0].reply({ returnValue: true, subscribed: true });   // подтверждение подписки — ещё не вопрос
  assert.equal(res().length, 0);
  calls[0].reply({ returnValue: true, timestamp: '5', instantBoot: false });        // webOS 4
  calls[0].reply({ returnValue: true, state: 'Active', timestamp: '6' });           // webOS 5 и новее
  assert.deepEqual(res().map(c => [c.params.timestamp, c.params.ack]), [['5', false], ['6', false]]);
});
test('webos: имя подписки у каждого запуска своё', () => {
  const name = () => { const { Tv, calls } = webos(() => null); Tv.screensaver(false); return calls[0].params.clientName; };
  const a = name(), b = name();
  assert.match(a, /^com\.domtv\.app\./);
  assert.notEqual(a, b);
});
test('webos: службу заставки не дали — «не отключается»; на часах об этом не пишем', () => {
  const { Tv } = webos(() => ({ returnValue: false, errorText: 'denied' }));
  let s; Tv.screensaver(false, v => { s = v; });
  assert.equal(s, 'не отключается');
  const b = webos(() => null), st = [];
  b.Tv.screensaver(false, v => st.push(v));
  b.Tv.screensaver(true, v => st.push(v));
  b.calls[0].reply({ returnValue: false });                  // отказ пришёл уже на «Часах»
  assert.deepEqual(st, ['вкл']);
});
test('webos: после отказа, пришедшего сразу, следующая попытка подписывается заново', () => {
  let ans = { returnValue: false };
  const { Tv, calls } = webos(() => ans);
  const st = [];
  Tv.screensaver(false, s => st.push(s));
  ans = { returnValue: true };
  Tv.screensaver(false, s => st.push(s));
  assert.equal(calls.length, 2);
  assert.deepEqual(st, ['не отключается', 'выкл']);
});
/* ---------- LG: ролик по кругу через MediaSource ---------- */
const box = (type, ...body) => { const b = Buffer.concat(body.map(x => Buffer.isBuffer(x) ? x : Buffer.from(x))); const h = Buffer.alloc(8); h.writeUInt32BE(8 + b.length); h.write(type, 4, 'latin1'); return Buffer.concat([h, b]); };
const u32 = (...n) => Buffer.concat(n.map(x => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; }));
const CLIP = Buffer.concat([box('ftyp', 'iso5'), box('moov', box('avcC', [1, 0x64, 0, 0x2a])), box('moof', 'a'), box('mdat', 'AA'), box('moof', 'b'), box('mdat', 'BB'), box('free', u32(8000, 1000))]);
/* Подставные <video>, MediaSource и XHR. Каждый кусок — 4 с, круг — 8 с. */
function player(opt) {
  opt = opt || {};
  const log = [], timers = [], xhrs = [], cut = opt.cut || 4, len = opt.len || 8, keys = [];   // кусок A — до cut, B — до len; оба с ключевого кадра
  const v = { attrs: {}, currentTime: 0, paused: true, setAttribute(k, x) { this.attrs[k] = x; }, getAttribute(k) { return this.attrs[k] || null; }, removeAttribute(k) { delete this.attrs[k]; },
    play() { this.paused = false; }, pause() { this.paused = true; }, load() { log.push('load'); } };
  const sb = { updating: false, timestampOffset: 0, from: 0, to: 0, get buffered() { const s = this; return { length: s.to > s.from ? 1 : 0, start: () => s.from, end: () => s.to }; },
    addEventListener(n, f) { this.done = f; },
    appendBuffer(p) {
      if (opt.quota && log.length > 3) throw new Error('QuotaExceededError');
      const t = Buffer.from(p.buffer, p.byteOffset, p.byteLength).toString('latin1');
      const name = /moov/.test(t) ? 'init' : /AA/.test(t) ? 'A' : 'B';
      log.push(name + '@' + this.timestampOffset); if (name !== 'init') { keys.push(this.timestampOffset + (name === 'A' ? 0 : cut)); this.to = this.timestampOffset + (name === 'A' ? cut : len); }
      this.updating = true;
    },
    // как в браузере: убирается не ровно до b, а до ближайшего ключевого кадра за ним
    remove(a, b) { log.push('remove ' + a + '-' + b); this.from = Math.min(this.to, ...keys.filter(k => k >= b)); this.updating = true; } };
  let ms;
  function MediaSource() { ms = this; this.readyState = 'closed'; this.addEventListener = (n, f) => { this.open = () => { this.readyState = 'open'; f(); }; }; this.addSourceBuffer = m => { log.push(m); return sb; }; }
  MediaSource.isTypeSupported = () => !opt.badType;
  const ctx = { document: { getElementById: () => null }, setInterval: f => timers.push(f), clearInterval: id => { timers[id - 1] = null; },
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL: u => log.push('revoke ' + u) }, Uint8Array, DataView,
    XMLHttpRequest: function () { this.open = (m, u) => { this.url = u; }; this.abort = () => { this.aborted = true; }; this.send = () => xhrs.push(this); } };
  if (!opt.none) ctx.MediaSource = MediaSource;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'platform', 'webos', 'js', 'tv.js'), 'utf8'), ctx);
  const ab = CLIP.buffer.slice(CLIP.byteOffset, CLIP.byteOffset + CLIP.length);
  if (opt.len) { new DataView(ab).setUint32(ab.byteLength - 8, len); new DataView(ab).setUint32(ab.byteLength - 4, 1); }
  return { Tv: ctx.Tv, v, sb, log, xhrs, timers, open: () => ms.open(),
    loaded: (i, r) => { const x = xhrs[i || 0]; x.status = 0; x.response = r === undefined ? ab : r; x.onload(); },   // у file:// статус 0
    step() { if (sb.updating) { sb.updating = false; sb.done(); } else timers.forEach(f => f && f()); } };
}
test('webos: ролик подаётся кусками, круг за кругом встык, старое убирается', () => {
  const p = player();
  p.Tv.loop(p.v, 'video/x.mp4');
  assert.equal(p.v.attrs.src, 'blob:1');
  p.open(); p.loaded();
  for (let i = 0; i < 10; i++) p.step();
  assert.deepEqual(p.log, ['video/mp4; codecs="avc1.64002a, mp4a.40.2"', 'init@0', 'A@0', 'B@0', 'A@8']);   // запас — чуть больше 10 с
  for (; p.v.currentTime < 40; p.v.currentTime += 0.5) { p.step(); p.step(); }
  assert.ok(p.sb.to - p.v.currentTime >= 6, 'запас не кончается');
  const parts = p.log.filter(x => /^[AB]@/.test(x));
  parts.forEach((x, i) => assert.equal(x, 'AB'[i % 2] + '@' + 8 * Math.floor(i / 2)));
  assert.ok(parts.length >= 11);
  assert.ok(p.sb.from >= 28 && p.sb.from < p.v.currentTime, 'сыгранное убрано');
});
test('webos: кусок, который сейчас играет, не убирается, даже если куски длинные', () => {
  for (const [clip, dt] of [[{ cut: 9, len: 12 }, 0.5], [{ cut: 5, len: 10 }, 0.3]]) {   // 5 с — как у настоящих роликов
    const p = player(clip); p.Tv.loop(p.v, 'video/x.mp4'); p.open(); p.loaded();
    for (let i = 0; i < 6; i++) p.step();
    for (; p.v.currentTime < 60; p.v.currentTime += dt) {
      p.step(); p.step(); p.step();
      assert.ok(p.sb.from <= p.v.currentTime, `на ${p.v.currentTime} с в запасе только с ${p.sb.from}`);
    }
    assert.ok(p.sb.from >= 40, 'сыгранное убрано');
  }
});
test('webos: порядок «файл прочитан → источник открылся» тоже работает', () => {
  const p = player(); p.Tv.loop(p.v, 'video/x.mp4'); p.loaded(); p.open();
  for (let i = 0; i < 6; i++) p.step();
  assert.equal(p.log[2], 'A@0');
});
test('webos: другой ролик и остановка — старая подача прекращается', () => {
  const p = player(); p.Tv.loop(p.v, 'video/x.mp4');
  p.Tv.loop(p.v, 'video/y.mp4');
  assert.equal(p.xhrs[0].aborted, true);
  p.loaded(0); assert.equal(p.log.filter(x => /codecs/.test(x)).length, 0);
  p.open(); p.loaded(1);
  assert.equal(p.timers.filter(f => f).length, 1);             // подача идёт
  p.Tv.loop(p.v, null);
  assert.equal(p.v.attrs.src, undefined); assert.equal(p.v.paused, true);
  assert.equal(p.timers.filter(f => f).length, 0);
  assert.equal(p.log.filter(x => x === 'revoke blob:1').length, 2);
});
test('webos: подать кусками нельзя — обычный повтор файла', () => {
  const plain = p => { assert.equal(p.v.attrs.src, 'video/x.mp4'); assert.equal(p.v.paused, false); };
  let p = player({ none: true }); p.Tv.loop(p.v, 'video/x.mp4'); plain(p);                                   // нет MediaSource
  p = player({ badType: true }); p.Tv.loop(p.v, 'video/x.mp4'); p.open(); p.loaded(); plain(p);              // кодек не подходит
  p = player(); p.Tv.loop(p.v, 'video/x.mp4'); p.open(); p.xhrs[0].onerror(); plain(p);                      // файл не прочитан
  p = player(); p.Tv.loop(p.v, 'video/x.mp4'); p.open(); p.loaded(0, new ArrayBuffer(40)); plain(p);         // не те данные
  p = player({ quota: true }); p.Tv.loop(p.v, 'video/x.mp4'); p.open(); p.loaded(); for (let i = 0; i < 8; i++) p.step(); plain(p);
  p = player(); p.Tv.loop(p.v, 'video/x.mp4'); p.v.onerror(); plain(p);                                      // проигрыватель отказался
});
function fragmented(b, s) {
  assert.ok(b.subarray(0, 4096).includes('moof'), s + ' не нарезан');
  const t = b.subarray(-16);
  assert.equal(t.toString('latin1', 4, 8), 'free', s);
  const len = t.readUInt32BE(8) / t.readUInt32BE(12); assert.ok(len > 20 && len < 60, s + ' ' + len);
}
test('webos: ролики нарезаны на фрагменты, длина круга записана в конце (tools/fragment.swift)', () => {
  const { Tv } = webos(() => null);
  for (const v of Tv.FIRE) for (const s of v.src) {
    fragmented(fs.readFileSync(path.join(ROOT, 'platform', 'webos', s)), s);
  }
});
test('сборка узнаёт по tv.js ровно те ролики, что в списке камина, и читает local.js', () => {
  const sh = fs.readFileSync(path.join(ROOT, 'build.sh'), 'utf8'), re = /re\.findall\(r"([^"]+)"/.exec(sh)[1];
  assert.match(sh, /for n in \('tv\.js', 'local\.js'\)/);
  for (const p of ['tizen', 'webos']) {
    const text = fs.readFileSync(path.join(ROOT, 'platform', p, 'js', 'tv.js'), 'utf8'), ctx = {};
    vm.runInNewContext(text, ctx);
    const named = [...new Set([...text.matchAll(new RegExp(re, 'g'))].map(m => 'video/' + m[1]))].sort();
    assert.deepEqual(named, [].concat(...Array.from(ctx.Tv.FIRE, v => Array.from(v.src))).sort(), p);
  }
});
/* Ролики, которые лицензия не даёт выложить: local/<платформа>/ (js/local.js и video/), git их не видит. Папки может и не быть. */
test('свои ролики: local.js идёт после tv.js и до app.js, в репозитории он пустой, папка local/ — вне git', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8');
  const at = f => { const i = html.indexOf(`<script src="js/${f}.js"></script>`); assert.ok(i > 0, f); return i; };
  assert.ok(at('tv') < at('local') && at('local') < at('app'));
  const ctx = { Tv: { FIRE: [1] } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src', 'js', 'local.js'), 'utf8'), ctx);
  assert.deepEqual(ctx.Tv, { FIRE: [1] });
  assert.ok(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split('\n').includes('/local/'));
});
for (const name of ['tizen', 'webos']) {
  const dir = path.join(ROOT, 'local', name), js = path.join(dir, 'js', 'local.js');
  test(`свои ролики ${name}: две копии, файлы на месте, имена не повторяются`, { skip: !fs.existsSync(js) && 'папки local/ нет' }, () => {
    const ctx = { document: { getElementById: () => null } };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'platform', name, 'js', 'tv.js'), 'utf8'), ctx);
    const own = ctx.Tv.FIRE.map(v => v.name);
    vm.runInNewContext(fs.readFileSync(js, 'utf8'), ctx);
    const all = Array.from(ctx.Tv.FIRE), names = all.map(v => v.name);
    assert.equal(new Set(names).size, names.length);
    for (const n of own) assert.ok(names.includes(n), 'пропал ролик ' + n);
    for (const v of all.filter(v => !own.includes(v.name))) {
      assert.equal(v.src.length, 2); assert.equal(v.src[1], v.src[0].replace('.mp4', '-b.mp4'));
      for (const s of v.src) {
        const b = fs.readFileSync(path.join(dir, s));
        if (name === 'webos') fragmented(b, s);
      }
    }
  });
}
test('tizen: ролик повторяет сам телевизор, остановка снимает файл', () => {
  const ctx = {}, log = [];
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'platform', 'tizen', 'js', 'tv.js'), 'utf8'), ctx);
  const v = { attrs: {}, setAttribute(k, x) { this.attrs[k] = x; }, removeAttribute(k) { delete this.attrs[k]; }, pause: () => log.push('pause'), load: () => log.push('load') };
  ctx.Tv.loop(v, 'video/x.mp4'); assert.equal(v.attrs.src, 'video/x.mp4'); assert.deepEqual(log, []);
  ctx.Tv.loop(v, null); assert.equal(v.attrs.src, undefined); assert.deepEqual(log, ['pause', 'load']);
});
test('tizen: ролики камина — те же три, имена не менять (по имени хранится выбранный вид)', () => {
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'platform', 'tizen', 'js', 'tv.js'), 'utf8'), ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.Tv.FIRE)), [
    { name: 'костёр в яме', src: ['video/fire-22834.mp4', 'video/fire-22834-b.mp4'] },
    { name: 'дрова в камине', src: ['video/fire-30252.mp4', 'video/fire-30252-b.mp4'] },
    { name: 'яркий камин', src: ['video/fire-17158.mp4', 'video/fire-17158-b.mp4'] }
  ]);
});
test('index.html: есть все элементы, к которым app.js обращается по id', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8'), js = fs.readFileSync(path.join(ROOT, 'src', 'js', 'app.js'), 'utf8');
  const ids = new Set(Array.from(js.matchAll(/\$\('([\w-]+)'\)/g), m => m[1]));
  assert.ok(ids.size > 40);
  assert.deepEqual([...ids].filter(id => !html.includes(`id="${id}"`)), []);
});
test('webos: что скрыто, указатель, OLED, коды пульта', () => {
  const { Tv } = webos(() => null);
  assert.deepEqual([Tv.OLED, Tv.POINTER, Array.from(Tv.HIDE).join()], [true, true, 'sys,send']);
  assert.deepEqual([Tv.KEY.BACK, Tv.KEY.PLAY, Tv.KEY.PAUSE], [461, 415, 19]);
});
test('index.html: есть место для вставки платформы', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8'), /<!--platform-->/);
});
