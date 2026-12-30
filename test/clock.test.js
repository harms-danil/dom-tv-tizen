const test = require('node:test');
const assert = require('node:assert');
const Clock = require('../src/js/clock.js');

test('wmo', () => {
  assert.equal(Clock.wmoText(0), 'ясно');
  assert.equal(Clock.wmoText(71), 'снег');
  assert.equal(Clock.wmoText(999), '—');
});
test('parseWeather', () => {
  const j = JSON.stringify({ current: { temperature_2m: -2.6, weather_code: 3 }, daily: { temperature_2m_min: [-4, -5.2], temperature_2m_max: [0, -0.6], weather_code: [3, 71] } });
  assert.deepEqual(Clock.parseWeather(j), { now: { t: -3, code: 3 }, tomorrow: { min: -5, max: -1, code: 71 } });
});
test('parseHourly: next N hours after current time from the API', () => {
  const times = [], temps = [], codes = [];
  for (let h = 15; h < 30; h++) { const d = h < 24 ? 2 : 3, hh = h % 24; times.push('2026-12-0' + d + 'T' + String(hh).padStart(2, '0') + ':00'); temps.push(h / 10 - 0.6); codes.push(h === 18 ? 71 : 3); }
  const j = JSON.stringify({ current: { time: '2026-12-02T17:45', temperature_2m: 2, weather_code: 3 }, hourly: { time: times, temperature_2m: temps, weather_code: codes } });
  const h = Clock.parseHourly(j, 8);
  assert.equal(h.length, 8);
  assert.deepEqual(h[0], { hour: '18:00', t: 1, code: 71 });   // первый слот — следующий полный час
  assert.equal(h[7].hour, '01:00');                              // переход через полночь
});
test('parseHourly bad input', () => {
  assert.deepEqual(Clock.parseHourly('<html>', 8), []);
  assert.deepEqual(Clock.parseHourly(JSON.stringify({ current: { time: '2026-12-02T17:45' } }), 8), []);
});
test('parseSun: today sunrise and sunset', () => {
  const j = JSON.stringify({ daily: { sunrise: ['2026-12-02T09:47', '2026-12-03T09:49'], sunset: ['2026-12-02T15:57', '2026-12-03T15:56'] } });
  assert.deepEqual(Clock.parseSun(j), { rise: '09:47', set: '15:57' });
});
test('parseSun bad input', () => {
  assert.equal(Clock.parseSun('<html>'), null);
  assert.equal(Clock.parseSun(JSON.stringify({ daily: { sunrise: [] } })), null);
  assert.equal(Clock.parseSun(JSON.stringify({ daily: { sunrise: [5], sunset: ['x'] } })), null);
});
test('parseWeather bad', () => {
  assert.equal(Clock.parseWeather('<html>'), null);
  assert.equal(Clock.parseWeather('{}'), null);
});
test('parseRates', () => {
  const j = JSON.stringify({ Valute: { USD: { Value: 92.4012, Previous: 92.1 }, EUR: { Value: 101.15, Previous: 101.25 }, CNY: { Value: 12.7, Previous: 12.7 }, GBP: { Value: 1, Previous: 1 } } });
  const r = Clock.parseRates(j);
  assert.deepEqual(r.map(x => x.code), ['USD', 'EUR', 'CNY']);
  assert.equal(Clock.fmtRate(r[0]), 'USD 92,40 ▲0,30');
  assert.equal(Clock.fmtRate(r[1]), 'EUR 101,15 ▼0,10');
  assert.equal(Clock.fmtRate(r[2]), 'CNY 12,70');
});
test('parseRates bad', () => assert.equal(Clock.parseRates('nope'), null));
test('cache validators reject wrong shapes', () => {
  const w = { data: { now: { t: 1, code: 3 }, tomorrow: { min: 0, max: 2, code: 3 } }, at: 1 };
  assert.equal(Clock.isWeatherCache(w), true);
  for (const bad of [null, {}, { data: {} }, { data: { now: { t: 'x' } }, at: 1 }, { data: w.data }]) assert.equal(Clock.isWeatherCache(bad), false);
  const r = { data: [{ code: 'USD', value: 1, delta: 0 }], at: 1 };
  assert.equal(Clock.isRatesCache(r), true);
  for (const bad of [null, { data: 'x', at: 1 }, { data: [{ code: 'USD' }], at: 1 }, { data: [] }]) assert.equal(Clock.isRatesCache(bad), false);
});
test('period of day', () => {
  assert.equal(Clock.period(0), 'night');
  assert.equal(Clock.period(4), 'night');
  assert.equal(Clock.period(5), 'morning');
  assert.equal(Clock.period(9), 'morning');
  assert.equal(Clock.period(10), 'day');
  assert.equal(Clock.period(16), 'day');
  assert.equal(Clock.period(17), 'evening');
  assert.equal(Clock.period(22), 'evening');
  assert.equal(Clock.period(23), 'night');
});
test('weather icon by WMO code', () => {
  assert.equal(Clock.wmoIcon(0), 'sun');
  assert.equal(Clock.wmoIcon(1), 'partly');
  assert.equal(Clock.wmoIcon(2), 'partly');
  assert.equal(Clock.wmoIcon(3), 'cloud');
  assert.equal(Clock.wmoIcon(45), 'fog');
  assert.equal(Clock.wmoIcon(53), 'rain');
  assert.equal(Clock.wmoIcon(63), 'rain');
  assert.equal(Clock.wmoIcon(81), 'rain');
  assert.equal(Clock.wmoIcon(73), 'snow');
  assert.equal(Clock.wmoIcon(86), 'snow');
  assert.equal(Clock.wmoIcon(95), 'storm');
  assert.equal(Clock.wmoIcon(999), 'cloud');
});
test('fmtTemp', () => {
  assert.equal(Clock.fmtTemp(-3), '−3°');
  assert.equal(Clock.fmtTemp(0), '0°');
  assert.equal(Clock.fmtTemp(5), '+5°');
});
test('burnOffset bounded', () => {
  for (let i = 0; i < 500; i++) { const o = Clock.burnOffset(i); assert.ok(Math.abs(o.x) <= 12 && Math.abs(o.y) <= 12); }
  assert.notDeepEqual(Clock.burnOffset(0), Clock.burnOffset(1));
  let max = 0;
  for (let i = 0; i < 500; i++) { const o = Clock.burnOffset(i, 24); max = Math.max(max, Math.abs(o.x), Math.abs(o.y)); }
  assert.ok(max > 12 && max <= 24);   // OLED: сдвиг больше
});

test('windDir: 8 compass points in Russian', () => {
  assert.equal(Clock.windDir(0), 'С');
  assert.equal(Clock.windDir(44), 'СВ');
  assert.equal(Clock.windDir(90), 'В');
  assert.equal(Clock.windDir(225), 'ЮЗ');
  assert.equal(Clock.windDir(315), 'СЗ');
  assert.equal(Clock.windDir(350), 'С');
});
test('parseDetails: feels like, wind m/s with direction, humidity', () => {
  const j = JSON.stringify({ current: { apparent_temperature: -1.4, relative_humidity_2m: 87, wind_speed_10m: 4.6, wind_direction_10m: 310 } });
  assert.deepEqual(Clock.parseDetails(j), { feels: -1, hum: 87, wind: 5, dir: 'СЗ' });
  assert.equal(Clock.parseDetails('{}'), null);
  assert.equal(Clock.parseDetails('<html>'), null);
});
test('parseDays: n days starting tomorrow with Russian weekday', () => {
  const j = JSON.stringify({ daily: {
    time: ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'],
    temperature_2m_min: [0, 0.6, -2.4, -5], temperature_2m_max: [2, 3.2, 0, -1], weather_code: [3, 61, 71, 0] } });
  assert.deepEqual(Clock.parseDays(j, 5), [
    { dow: 'пт', min: 1, max: 3, code: 61 },
    { dow: 'сб', min: -2, max: 0, code: 71 },
    { dow: 'вс', min: -5, max: -1, code: 0 },
  ]);
  assert.deepEqual(Clock.parseDays('<html>', 5), []);
});
test('plural ru', () => {
  assert.equal(Clock.plural(1, ['день', 'дня', 'дней']), 'день');
  assert.equal(Clock.plural(3, ['день', 'дня', 'дней']), 'дня');
  assert.equal(Clock.plural(11, ['день', 'дня', 'дней']), 'дней');
  assert.equal(Clock.plural(22, ['день', 'дня', 'дней']), 'дня');
  assert.equal(Clock.plural(29, ['день', 'дня', 'дней']), 'дней');
});
test('nextHoliday: nearest official RF holiday', () => {
  assert.deepEqual(Clock.nextHoliday(new Date(2026, 11, 3)), { name: 'Нового года', days: 29 });
  assert.deepEqual(Clock.nextHoliday(new Date(2027, 0, 1)), { name: 'Новый год', days: 0 });
  assert.deepEqual(Clock.nextHoliday(new Date(2027, 1, 10)), { name: 'Дня защитника Отечества', days: 13 });
  assert.deepEqual(Clock.nextHoliday(new Date(2027, 10, 5)), { name: 'Нового года', days: 57 });
});
test('holidayText', () => {
  assert.equal(Clock.holidayText({ name: 'Нового года', days: 29 }), 'до Нового года 29 дней');
  assert.equal(Clock.holidayText({ name: 'Новый год', days: 0 }), 'сегодня Новый год');
  assert.equal(Clock.holidayText({ name: 'Дня России', days: 1 }), 'до Дня России 1 день');
});
test('parseOffDays: xmlcalendar days off, «+» = moved day off, «*» = short work day', () => {
  const j = JSON.stringify({ year: 2026, months: [
    { month: 1, days: '1,2,3,9+,10' }, { month: 4, days: '4,5,30*' }, { month: 12, days: '5,6,31' } ] });
  const off = Clock.parseOffDays(j);
  assert.equal(Clock.isOff(off, new Date(2026, 0, 9)), true);
  assert.equal(Clock.isOff(off, new Date(2026, 3, 30)), false);  // сокращённый — рабочий
  assert.equal(Clock.isOff(off, new Date(2026, 11, 5)), true);
  assert.equal(Clock.isOff(off, new Date(2026, 11, 4)), false);
  assert.equal(Clock.isOff(off, new Date(2027, 0, 1)), null);     // другой год — неизвестно
  assert.equal(Clock.parseOffDays('<html>'), null);
});
test('handAngles: degrees from 12 o\'clock, hands move smoothly', () => {
  assert.deepEqual(Clock.handAngles(0, 0, 0), { h: 0, m: 0, s: 0 });
  assert.deepEqual(Clock.handAngles(3, 0, 0), { h: 90, m: 0, s: 0 });
  assert.deepEqual(Clock.handAngles(15, 30, 0), { h: 105, m: 180, s: 0 });
  assert.deepEqual(Clock.handAngles(23, 59, 30), { h: 359.5, m: 357, s: 180 });
});
