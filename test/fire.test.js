const test = require('node:test');
const assert = require('node:assert');
const Fire = require('../src/js/fire.js');

test('palette: 37 opaque colors from black to white-hot', () => {
  const p = Fire.palette();
  assert.equal(p.length, 37);
  assert.deepEqual(p[0], [0, 0, 0]);
  assert.deepEqual(p[36], [255, 255, 255]);
  for (const c of p) for (const v of c) assert.ok(v >= 0 && v <= 255 && Number.isInteger(v));
});

test('seed: hot source only under the logs, cold edges', () => {
  const f = Fire.create(100, 20);
  Fire.seed(f, 1, () => 0.5);
  const row = Array.from(f.px.slice(19 * 100, 20 * 100));
  assert.equal(row[0], 0);
  assert.equal(row[99], 0);
  assert.ok(row[50] >= 30);
});

test('step: heat only rises and cools, never negative, bottom row untouched', () => {
  const f = Fire.create(40, 30);
  Fire.seed(f, 1, () => 0.5);
  const bottom = Array.from(f.px.slice(29 * 40));
  let r = 0;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 60; i++) Fire.step(f, rnd);
  assert.deepEqual(Array.from(f.px.slice(29 * 40)), bottom);
  for (const v of f.px) assert.ok(v >= 0 && v <= 36);
  const top = Array.from(f.px.slice(0, 40)).reduce((a, b) => a + b, 0);
  const low = Array.from(f.px.slice(25 * 40, 26 * 40)).reduce((a, b) => a + b, 0);
  assert.ok(low > top, 'внизу горячее, чем вверху');
});

test('render: writes opaque RGBA from palette', () => {
  const f = Fire.create(2, 1);
  f.soft = 0; // без размытия — проверяем чистое соответствие палитре
  f.px[0] = 0; f.px[1] = 36;
  const data = new Uint8ClampedArray(8);
  Fire.render(f, data, Fire.palette());
  assert.deepEqual(Array.from(data), [0, 0, 0, 255, 255, 255, 255, 255]);
});

test('soft render: smooths heat so neighbours blend (no salt-and-pepper)', () => {
  const f = Fire.create(5, 5);
  assert.ok(f.soft > 0, 'размытие включено по умолчанию');
  f.px[12] = 36; // одна горячая точка в центре
  const data = new Uint8ClampedArray(5 * 5 * 4);
  const pal = Fire.palette();
  Fire.render(f, data, pal);
  const red = i => data[i * 4];
  assert.ok(red(12) > 0 && red(12) < 255, 'центр остыл после усреднения');
  assert.ok(red(11) > 0 && red(13) > 0 && red(7) > 0 && red(17) > 0, 'соседи нагрелись');
  assert.equal(red(0), 0, 'дальний угол остался тёмным');
  for (let i = 0; i < 25; i++) assert.equal(data[i * 4 + 3], 255);
});

test('soft render: uniform heat stays uniform', () => {
  const f = Fire.create(4, 3);
  f.px.fill(20);
  const data = new Uint8ClampedArray(4 * 3 * 4);
  const pal = Fire.palette();
  Fire.render(f, data, pal);
  for (let i = 0; i < 12; i++) assert.deepEqual(Array.from(data.slice(i * 4, i * 4 + 3)), pal[20]);
});

test('seed with time: separate flame tongues (source heat varies across width)', () => {
  const f = Fire.create(120, 10);
  Fire.seed(f, 1, () => 0, 50);
  const row = Array.from(f.px.slice(9 * 120, 10 * 120));
  const inside = row.slice(40, 80);
  assert.ok(Math.max(...inside) - Math.min(...inside) >= 6, 'жар под поленьями неравномерный — отдельные языки');
  assert.equal(row[0], 0);
  assert.equal(row[119], 0);
  Fire.seed(f, 1, () => 0, 51);
  const next = Array.from(f.px.slice(9 * 120, 10 * 120));
  assert.notDeepEqual(next, row, 'языки меняются со временем');
});

test('step: upper rows cool faster (flames taper)', () => {
  const f = Fire.create(60, 80);
  let r = 7;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  for (let t = 0; t < 200; t++) { Fire.seed(f, 1, rnd, t); Fire.step(f, rnd); }
  const rowSum = y => Array.from(f.px.slice(y * 60, (y + 1) * 60)).reduce((a, b) => a + b, 0);
  assert.ok(rowSum(70) > rowSum(40) && rowSum(40) > rowSum(15), 'жар убывает снизу вверх');
  assert.equal(rowSum(0), 0, 'самый верх пустой');
});

test('sparks: spawn near the base, fly up, fade and disappear', () => {
  const s = Fire.sparks(100, 50);
  s.update(() => 0); // rnd=0 → гарантированный спавн
  assert.ok(s.list.length >= 1);
  const p = s.list[0];
  assert.ok(p.y > 40 && p.x > 25 && p.x < 75, 'рождаются у основания, над поленьями');
  const y0 = p.y, life0 = p.life;
  s.update(() => 0.99); // без новых спавнов
  assert.ok(p.y < y0, 'летят вверх');
  assert.ok(p.life < life0, 'гаснут');
  for (let i = 0; i < 500; i++) s.update(() => 0.99);
  assert.equal(s.list.length, 0, 'все погасли');
});

test('sparks: never more than max at once', () => {
  const s = Fire.sparks(100, 50);
  for (let i = 0; i < 200; i++) s.update(() => 0);
  assert.ok(s.list.length <= s.max);
});
