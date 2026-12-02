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
    post: (u, b, to, cb) => cb(null, 200, ''),
  };
  const starts = [];
  const r = new Speed.SpeedRunner(io);
  r.start((phase, v) => { if (v === null) starts.push(phase); }, () => {});
  assert.deepEqual(starts, ['ping', 'down', 'up']);
});
test('no double start', () => {
  const r = new Speed.SpeedRunner({ get(u, t, cb) {}, post(u, b, t, cb) {}, now: () => 0 });
  assert.equal(r.start(() => {}, () => {}), true);
  assert.equal(r.running, true);
  assert.equal(r.start(() => {}, () => {}), false);
});
