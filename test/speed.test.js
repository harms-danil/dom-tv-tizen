const test = require('node:test');
const assert = require('node:assert');
const Speed = require('../src/js/speed.js');

test('mbps', () => assert.equal(Speed.mbps(12500000, 1000), 100));
test('median', () => {
  assert.equal(Speed.median([5, 1, 9]), 5);
  assert.equal(Speed.median([4, 1, 3, 2]), 2.5);
});
test('verdict', () => {
  assert.equal(Speed.verdict(10), 'хватает на Full HD');
  assert.equal(Speed.verdict(9.9), 'хватает на HD');
  assert.equal(Speed.verdict(5), 'хватает на HD');
  assert.equal(Speed.verdict(4.9), 'будет буферизация');
});
test('history cap', () => {
  let h = [];
  for (let i = 0; i < 7; i++) h = Speed.pushHistory(h, { at: i, ping: 1, down: 1, up: 1 });
  assert.equal(h.length, 5);
  assert.equal(h[0].at, 6);
});
test('progress announces each phase before measuring it', () => {
  let t = 0;
  const io = {
    now: () => (t += 100),
    get: (u, to, cb) => cb(null, 200, u.indexOf('bytes=0') >= 0 ? '' : 'x'.repeat(1000)),
    range: (u, n, to, cb) => cb(null, 206, 'x'.repeat(1000)),
    post: (u, b, to, cb) => cb(null, 200, ''),
  };
  const starts = [];
  const r = new Speed.SpeedRunner(io);
  r.start((phase, v) => { if (v === null) starts.push(phase); }, () => {});
  assert.deepEqual(starts, ['ping', 'down', 'up']);
});
/* Подставная сеть: list — ответ на список серверов Яндекса (null — не ответил). */
function speedRun(list, opt) {
  opt = opt || {};
  let t = 0, res, err; const urls = [], ranges = [], seen = {}, ms = v => typeof v === 'function' ? v() : v || 100;
  const io = {
    now: () => t,
    get: (u, to, cb) => { t += 100; urls.push(u); if (/get-probes/.test(u)) return list === null ? cb(new Error('нет сети'), 0, '') : cb(null, 200, list); if (opt.dead && u.indexOf(opt.dead) >= 0) return cb(new Error('таймаут'), 0, ''); cb(null, 200, /bytes=0/.test(u) ? '' : 'x'.repeat(5000000)); },
    range: (u, n, to, cb) => { t += ms(opt.downMs); urls.push(u); ranges.push(n); cb(null, 206, 'x'.repeat(opt.got === undefined ? 4814563 : opt.got)); },   // двоичные байты как текст — символов меньше, чем байт
    post: (u, b, to, cb) => { t += ms(opt.upMs); urls.push(u); cb(null, 200, 'OK'); }
  };
  new Speed.SpeedRunner(io).start((p, v) => { if (v !== null) (seen[p] = seen[p] || []).push(v); }, (r, e) => { res = r; err = e; });
  return { res, err, urls, ranges, seen, ms: t };
}
const LIST = JSON.stringify({ latency: { probes: [{ url: 'https://ya/ping?mid=1' }] },
  download: { probes: [{ url: 'https://ya/100kb?timeout=100', timeout: 100 }, { url: 'https://ya/50mb?mid=1' }] },
  upload: { probes: [{ url: 'https://ya/up-small?timeout=100', timeout: 100 }, { url: 'https://ya/up?mid=1' }] } });
test('замер идёт через серверы Яндекса, скачивание — порциями по 5 МБ', () => {
  const r = speedRun(LIST);
  assert.equal(r.err, null);
  assert.equal(r.urls.filter(u => /^https:\/\/ya\/ping\?mid=1&r=/.test(u)).length, 10);
  assert.ok(!r.urls.some(u => /cloudflare|small|100kb/.test(u)));
  assert.ok(r.ranges.every(n => n === 5000000));
  assert.equal(r.res.down, 400);                               // 5 МБ за 100 мс, а не 4,8 млн символов
});
test('замер длится: скачивание не меньше 10 с, отдача не меньше 8 с, но трафик ограничен', () => {
  const n = (r, re) => r.urls.filter(u => re.test(u)).length;
  let r = speedRun(LIST, { downMs: 460, upMs: 160 });              // 87 и 50 Мбит/с, как на LG
  assert.equal(n(r, /50mb/), 22); assert.equal(n(r, /ya\/up/), 50);
  assert.equal(r.res.down, 87); assert.equal(r.res.up, 50);
  r = speedRun(LIST, { downMs: 12000, upMs: 9000 });               // медленная сеть: хватает одной порции
  assert.equal(n(r, /50mb/), 1); assert.equal(n(r, /ya\/up/), 1);
  r = speedRun(LIST, { downMs: 40, upMs: 8 });                     // гигабит: 300 МБ и 100 МБ — и хватит
  assert.equal(n(r, /50mb/), 60); assert.equal(n(r, /ya\/up/), 100);
});
test('порции разной скорости: на экране среднее с начала замера, а не скорость последней порции', () => {
  const down = [4000, 1000, 1000, 4000], up = [4000, 1000, 3000];
  const r = speedRun(LIST, { downMs: () => down.shift(), upMs: () => up.shift() });
  assert.deepEqual(r.seen.down, [10, 16, 20, 16, 16]);         // последнее число — итог
  assert.deepEqual(r.seen.up, [2, 3.2, 3, 3]);
  assert.deepEqual([r.res.down, r.res.up], [16, 3]);
});
test('через Cloudflare — короткий замер: на частые запросы он отвечает отказом', () => {
  const r = speedRun(null);
  assert.equal(r.urls.filter(u => /__down\?bytes=5000000/.test(u)).length, 5);
  assert.equal(r.urls.filter(u => /__up/.test(u)).length, 3);
});
test('остановка посреди замера: новых запросов нет, результата нет, можно начать заново', () => {
  const wait = []; let done = 0, n = 0;
  const io = { now: () => 0, get: (u, t, cb) => { n++; wait.push(() => cb(null, 200, 'x')); }, range() { n++; }, post() { n++; } };
  const r = new Speed.SpeedRunner(io);
  r.start(() => {}, () => { done++; });
  r.stop(); assert.equal(r.running, false);
  wait.shift()(); assert.equal(n, 1); assert.equal(done, 0);
  assert.equal(r.start(() => {}, () => {}), true);
});
test('Яндекс не ответил или прислал не то — замер через Cloudflare', () => {
  for (const bad of [null, '<html>', '{}', '{"latency":{"probes":[]},"download":{"probes":[]},"upload":{"probes":[]}}']) {
    const r = speedRun(bad);
    assert.equal(r.err, null); assert.equal(r.res.down, 400);
    assert.equal(r.urls.filter(u => /cloudflare\.com\/__down\?bytes=0/.test(u)).length, 10);
    assert.equal(r.urls.filter(u => /cloudflare\.com\/__up/.test(u)).length, 3);
  }
});
test('скачалось меньше порции — считаем то, что пришло; пусто — ошибка, а не 5 МБ', () => {
  assert.equal(speedRun(LIST, { got: 1000000 }).res.down, 80);   // 1 МБ за 100 мс
  assert.equal(speedRun(LIST, { got: 25000 }).res.down, 2);      // обрыв потока не должен выглядеть как быстрая сеть
  const r = speedRun(LIST, { got: 0 });
  assert.equal(r.res, null); assert.match(r.err.message, /пустой ответ/);
});
test('список пришёл, но сервер замера молчит — замер через Cloudflare; молчат оба — ошибка', () => {
  const r = speedRun(LIST, { dead: 'https://ya/' });
  assert.equal(r.err, null);
  assert.equal(r.urls.filter(u => /ya\/ping/.test(u)).length, 1);
  assert.equal(r.urls.filter(u => /cloudflare\.com\/__down\?bytes=0/.test(u)).length, 10);
  assert.equal(speedRun(null, { dead: 'cloudflare' }).err.message, 'таймаут');
});
test('no double start', () => {
  const r = new Speed.SpeedRunner({ get(u, t, cb) {}, post(u, b, t, cb) {}, now: () => 0 });
  assert.equal(r.start(() => {}, () => {}), true);
  assert.equal(r.running, true);
  assert.equal(r.start(() => {}, () => {}), false);
});
