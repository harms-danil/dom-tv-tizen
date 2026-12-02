const test = require('node:test');
const assert = require('node:assert');
const Util = require('../src/js/util.js');

test('fmtTime', () => assert.equal(Util.fmtTime(new Date(2026, 11, 2, 9, 5)), '09:05'));
test('fmtDateRu', () => assert.equal(Util.fmtDateRu(new Date(2026, 11, 2)), 'среда, 2 декабря'));
test('fmtDateRu Jan', () => assert.equal(Util.fmtDateRu(new Date(2027, 0, 1)), 'пятница, 1 января'));
test('fmtStamp: time today, date+time otherwise', () => {
  const now = new Date(2026, 11, 2, 18, 0);
  assert.equal(Util.fmtStamp(new Date(2026, 11, 2, 9, 5).getTime(), now), '09:05');
  assert.equal(Util.fmtStamp(new Date(2026, 11, 1, 23, 40).getTime(), now), '1 дек 23:40');
});
test('esc', () => assert.equal(Util.esc('<a href="x">&'), '&lt;a href=&quot;x&quot;&gt;&amp;'));
test('fmtTimeSec', () => assert.equal(Util.fmtTimeSec(new Date(2026, 11, 3, 0, 16, 7)), '00:16:07'));
