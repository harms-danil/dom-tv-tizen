const test = require('node:test');
const assert = require('node:assert');
const SysMon = require('../src/js/sysmon.js');

test('isSystem: Samsung/Tizen services vs user apps', () => {
  for (const id of ['org.tizen.menu', 'org.volt.firstscreen', 'com.samsung.tv.x', 'adplatform'])
    assert.equal(SysMon.isSystem(id), true, id);
  for (const id of ['9Ur5IzDKqV.TizenYouTube', 'DomTvHome3.DomTV', '4uI12bRGkE.OkkoHD'])
    assert.equal(SysMon.isSystem(id), false, id);
});
test('advice: all good', () => {
  const a = SysMon.advice({ ramFree: 0.3, stFree: 0.4, userApps: 1 });
  assert.equal(a.level, 'good');
  assert.equal(a.label, 'В норме');
  assert.equal(a.tips.length, 1);
});
test('advice: low RAM is a warning, very low is critical', () => {
  assert.equal(SysMon.advice({ ramFree: 0.12, stFree: 0.4, userApps: 1 }).level, 'warning');
  assert.equal(SysMon.advice({ ramFree: 0.05, stFree: 0.4, userApps: 1 }).level, 'critical');
});
test('advice: storage thresholds and many apps tip', () => {
  assert.equal(SysMon.advice({ ramFree: 0.3, stFree: 0.1, userApps: 1 }).level, 'warning');
  assert.equal(SysMon.advice({ ramFree: 0.3, stFree: 0.03, userApps: 1 }).level, 'critical');
  const many = SysMon.advice({ ramFree: 0.3, stFree: 0.4, userApps: 5 });
  assert.equal(many.level, 'good');
  assert.ok(many.tips.some(t => /5/.test(t)));
});
test('advice: unknown values do not raise alarms', () => {
  assert.equal(SysMon.advice({ ramFree: null, stFree: null, userApps: null }).level, 'good');
});
test('fmtBytes', () => {
  assert.equal(SysMon.fmtBytes(252 * 1024 * 1024), '252 МБ');
  assert.equal(SysMon.fmtBytes(1.1 * 1024 * 1024 * 1024), '1.1 ГБ');
  assert.equal(SysMon.fmtBytes(512), '512 Б');
});
