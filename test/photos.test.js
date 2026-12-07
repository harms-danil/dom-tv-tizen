const test = require('node:test');
const assert = require('node:assert');
const Photos = require('../src/js/photos.js');

const list = JSON.stringify({ _embedded: { items: [
  { name: 'a.jpg', path: 'app:/a.jpg', media_type: 'image', preview: 'https://p/a' },
  { name: 'v.mov', path: 'app:/v.mov', media_type: 'video', preview: 'https://p/v' },
  { name: 'b.heic', path: 'app:/b.heic', media_type: 'image', preview: 'https://p/b' },
  { name: 'nopreview.png', path: 'app:/n.png', media_type: 'image' },
  { name: 'doc.pdf', path: 'app:/doc.pdf', media_type: 'document', preview: 'https://p/d' },
] } });

test('parseList keeps only images with preview', () => {
  assert.deepEqual(Photos.parseList(list), [
    { name: 'a.jpg', path: 'app:/a.jpg', preview: 'https://p/a' },
    { name: 'b.heic', path: 'app:/b.heic', preview: 'https://p/b' },
  ]);
});
test('parseList: garbage → null, empty folder → []', () => {
  assert.equal(Photos.parseList('<html>'), null);
  assert.equal(Photos.parseList('{"error":"x"}'), null);
  assert.deepEqual(Photos.parseList(JSON.stringify({ _embedded: { items: [] } })), []);
});

// детерминированный генератор для тестов
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
const items = n => Array.from({ length: n }, (_, i) => ({ path: 'p' + i }));

test('shuffler: full round without repeats', () => {
  const sh = new Photos.Shuffler(items(6), rng(7));
  const seen = new Set();
  for (let i = 0; i < 6; i++) seen.add(sh.next().path);
  assert.equal(seen.size, 6);
});
test('shuffler: next round does not start with the last shown', () => {
  for (let seed = 1; seed < 40; seed++) {
    const sh = new Photos.Shuffler(items(3), rng(seed));
    let last;
    for (let i = 0; i < 3; i++) last = sh.next().path;
    assert.notEqual(sh.next().path, last, 'seed ' + seed);
  }
});
test('shuffler: one item repeats, empty gives null', () => {
  const one = new Photos.Shuffler(items(1), rng(3));
  assert.equal(one.next().path, 'p0');
  assert.equal(one.next().path, 'p0');
  assert.equal(new Photos.Shuffler([], rng(3)).next(), null);
});
test('shuffler.update keeps already shown out of the current round', () => {
  const sh = new Photos.Shuffler(items(4), rng(5));
  const shown = [sh.next().path, sh.next().path];
  sh.update(items(5));                 // добавилось p4
  const rest = [sh.next().path, sh.next().path, sh.next().path];
  assert.deepEqual([...shown, ...rest].sort(), ['p0', 'p1', 'p2', 'p3', 'p4']);
});
test('shuffler.update removes deleted photos', () => {
  const sh = new Photos.Shuffler(items(3), rng(9));
  sh.update([{ path: 'p1' }]);
  assert.equal(sh.next().path, 'p1');
  assert.equal(sh.next().path, 'p1');
});

test('interval steps: up = longer, down = shorter, clamped at ends', () => {
  assert.deepEqual(Photos.INTERVALS, [5, 10, 15, 30, 60, 120, 300]);
  assert.equal(Photos.stepInterval(15, 1), 30);
  assert.equal(Photos.stepInterval(15, -1), 10);
  assert.equal(Photos.stepInterval(300, 1), 300);
  assert.equal(Photos.stepInterval(5, -1), 5);
  assert.equal(Photos.stepInterval(42, 1), 30); // неизвестное значение (старый кэш) считается как 15 с
});
test('interval label', () => {
  assert.equal(Photos.intervalLabel(15), '15 с');
  assert.equal(Photos.intervalLabel(60), '1 мин');
  assert.equal(Photos.intervalLabel(300), '5 мин');
});

test('cycleInterval goes round', () => {
  assert.equal(Photos.cycleInterval(15), 30);
  assert.equal(Photos.cycleInterval(300), 5);
  assert.equal(Photos.cycleInterval(42), 30); // неизвестное → как 15 с
});
test('history: back, forward, then null to continue shuffle', () => {
  const h = new Photos.History(20);
  ['a', 'b', 'c'].forEach(p => h.push({ path: p }));
  assert.equal(h.back().path, 'b');
  assert.equal(h.back().path, 'a');
  assert.equal(h.back(), null);            // дальше назад некуда
  assert.equal(h.forward().path, 'b');
  assert.equal(h.forward().path, 'c');
  assert.equal(h.forward(), null);         // история кончилась — берём новое из перемешивания
  h.push({ path: 'd' });
  assert.equal(h.back().path, 'c');
});
test('history: push after going back drops the forward tail', () => {
  const h = new Photos.History(20);
  ['a', 'b', 'c'].forEach(p => h.push({ path: p }));
  h.back(); h.back();                      // на 'a'
  h.push({ path: 'x' });
  assert.equal(h.forward(), null);
  assert.equal(h.back().path, 'a');
});
test('history keeps at most N', () => {
  const h = new Photos.History(3);
  ['a', 'b', 'c', 'd', 'e'].forEach(p => h.push({ path: p }));
  assert.equal(h.back().path, 'd');
  assert.equal(h.back().path, 'c');
  assert.equal(h.back(), null);
});

test('sequencer: by name, wraps round', () => {
  const s = new Photos.Sequencer([{ name: 'c.jpg', path: 'c' }, { name: 'a.jpg', path: 'a' }, { name: 'b.jpg', path: 'b' }]);
  assert.deepEqual([s.next(), s.next(), s.next(), s.next()].map(x => x.path), ['a', 'b', 'c', 'a']);
});
test('sequencer: from(item) continues after that photo', () => {
  const s = new Photos.Sequencer([{ name: 'a', path: 'a' }, { name: 'b', path: 'b' }, { name: 'c', path: 'c' }]);
  s.from({ name: 'b', path: 'b' });
  assert.equal(s.next().path, 'c');
  s.from({ name: 'zz', path: 'gone' });     // удалённое фото: продолжить с того места, где оно стояло бы
  assert.equal(s.next().path, 'a');
});
test('sequencer: update keeps position, new photos join in name order', () => {
  const s = new Photos.Sequencer([{ name: 'a', path: 'a' }, { name: 'c', path: 'c' }]);
  s.next();                                  // a
  s.update([{ name: 'a', path: 'a' }, { name: 'b', path: 'b' }, { name: 'c', path: 'c' }]);
  assert.equal(s.next().path, 'b');
  assert.equal(new Photos.Sequencer([]).next(), null);
});
test('history: cut drops the forward tail', () => {
  const h = new Photos.History(20);
  ['a', 'b', 'c'].forEach(p => h.push({ path: p }));
  h.back(); h.cut();
  assert.equal(h.forward(), null);
  assert.equal(h.back().path, 'a');
});
test('order labels', () => {
  assert.deepEqual(Photos.ORDERS, ['rand', 'seq']);
  assert.equal(Photos.orderLabel('rand'), 'случайно');
  assert.equal(Photos.orderLabel('seq'), 'по порядку');
});
test('history: remap to a fresh list keeps position, swaps objects, drops deleted', () => {
  const h = new Photos.History(20);
  ['a', 'b', 'c', 'd'].forEach(p => h.push({ path: p, preview: 'old-' + p }));
  h.back();                                // на 'c'
  h.remap([{ path: 'a', preview: 'new-a' }, { path: 'c', preview: 'new-c' }, { path: 'd', preview: 'new-d' }]);
  assert.equal(h.list[h.pos].path, 'c');   // текущее осталось текущим
  assert.equal(h.back().preview, 'new-a');  // 'b' удалён, ссылки свежие
  assert.equal(h.forward().path, 'c');
  assert.equal(h.forward().preview, 'new-d');
});
test('history: current photo deleted — stays until the next remap, back() does not skip', () => {
  const h = new Photos.History(20);
  ['a', 'b', 'c'].forEach(p => h.push({ path: p }));
  h.remap([{ path: 'a' }, { path: 'b' }]);   // 'c' удалили, но он на экране
  assert.equal(h.list[h.pos].path, 'c');
  assert.equal(h.back().path, 'b');           // не перескакивает через 'b'
  h.remap([{ path: 'a' }, { path: 'b' }]);   // теперь текущее — 'b', 'c' уходит
  assert.equal(h.forward(), null);
  h.remap([]);
  assert.equal(h.list.length, 1); assert.equal(h.back(), null); assert.equal(h.forward(), null);
  assert.deepEqual(new Photos.History(5).remap([]), undefined);
});
