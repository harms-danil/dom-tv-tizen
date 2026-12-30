/* Экран-часы: разбор погоды (Open-Meteo) и курсов (ЦБ), форматирование, сдвиг от выгорания. ES5. */
(function (root) {
  'use strict';
  var M = {};
  var RATE_CODES = ['USD', 'EUR', 'CNY'];

  M.wmoText = function (code) {
    if (code === 0) return 'ясно';
    if (code === 1) return 'малооблачно';
    if (code === 2) return 'переменная облачность';
    if (code === 3) return 'пасмурно';
    if (code === 45 || code === 48) return 'туман';
    if (code >= 51 && code <= 57) return 'морось';
    if (code >= 61 && code <= 67) return 'дождь';
    if (code >= 71 && code <= 77) return 'снег';
    if (code >= 80 && code <= 82) return 'ливень';
    if (code === 85 || code === 86) return 'снегопад';
    if (code >= 95 && code <= 99) return 'гроза';
    return '—';
  };

  /* Углы стрелок (градусы по часовой от 12): часовая и минутная двигаются плавно. */
  M.handAngles = function (h, m, s) {
    return { h: (h % 12) * 30 + m * 0.5, m: m * 6 + s * 0.1, s: s * 6 };
  };

  /* Время суток для фона экрана-часов. */
  M.period = function (h) {
    if (h >= 5 && h < 10) return 'morning';
    if (h >= 10 && h < 17) return 'day';
    if (h >= 17 && h < 23) return 'evening';
    return 'night';
  };

  /* Иконка погоды: sun | partly | cloud | fog | rain | snow | storm. */
  M.wmoIcon = function (code) {
    if (code === 0) return 'sun';
    if (code === 1 || code === 2) return 'partly';
    if (code === 45 || code === 48) return 'fog';
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if (code >= 95 && code <= 99) return 'storm';
    return 'cloud';
  };

  function parse(json) { try { return JSON.parse(json); } catch (e) { return null; } }
  function num(x) { return typeof x === 'number' && !isNaN(x); }

  M.parseWeather = function (json) {
    var j = parse(json);
    if (!j || !j.current || !j.daily) return null;
    var c = j.current, d = j.daily;
    if (!num(c.temperature_2m) || !num(c.weather_code)) return null;
    if (!d.temperature_2m_min || !d.temperature_2m_max || !d.weather_code) return null;
    if (!num(d.temperature_2m_min[1]) || !num(d.temperature_2m_max[1]) || !num(d.weather_code[1])) return null;
    return {
      now: { t: Math.round(c.temperature_2m), code: c.weather_code },
      tomorrow: { min: Math.round(d.temperature_2m_min[1]), max: Math.round(d.temperature_2m_max[1]), code: d.weather_code[1] }
    };
  };

  /* Почасовой прогноз: n слотов после current.time из того же ответа (часы ТВ не участвуют).
     Время в ответе — местное ISO без зоны, поэтому сравнение строк корректно. */
  M.parseHourly = function (json, n) {
    var j = parse(json), out = [];
    if (!j || !j.current || typeof j.current.time !== 'string' || !j.hourly) return out;
    var h = j.hourly, now = j.current.time;
    if (!h.time || !h.temperature_2m || !h.weather_code) return out;
    for (var i = 0; i < h.time.length && out.length < n; i++) {
      if (typeof h.time[i] !== 'string' || h.time[i] <= now) continue;
      if (!num(h.temperature_2m[i]) || !num(h.weather_code[i])) continue;
      out.push({ hour: h.time[i].substr(11, 5), t: Math.round(h.temperature_2m[i]), code: h.weather_code[i] });
    }
    return out;
  };

  /* Направление ветра (откуда дует) — 8 румбов. */
  var DIRS = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'];
  M.windDir = function (deg) { return DIRS[Math.round(deg / 45) % 8]; };

  /* Подробности: ощущается, влажность, ветер (м/с, запрос с wind_speed_unit=ms). */
  M.parseDetails = function (json) {
    var j = parse(json), c = j && j.current;
    if (!c || !num(c.apparent_temperature) || !num(c.relative_humidity_2m) || !num(c.wind_speed_10m) || !num(c.wind_direction_10m)) return null;
    return { feels: Math.round(c.apparent_temperature), hum: Math.round(c.relative_humidity_2m),
      wind: Math.round(c.wind_speed_10m), dir: M.windDir(c.wind_direction_10m) };
  };

  /* Прогноз по дням: n дней начиная с завтра (daily[1…]). */
  var DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  M.parseDays = function (json, n) {
    var j = parse(json), d = j && j.daily, out = [];
    if (!d || !d.time || !d.temperature_2m_min || !d.temperature_2m_max || !d.weather_code) return out;
    for (var i = 1; i < d.time.length && out.length < n; i++) {
      var p = /^(\d{4})-(\d\d)-(\d\d)/.exec(d.time[i]);
      if (!p || !num(d.temperature_2m_min[i]) || !num(d.temperature_2m_max[i]) || !num(d.weather_code[i])) continue;
      var dow = new Date(Date.UTC(+p[1], +p[2] - 1, +p[3])).getUTCDay();
      out.push({ dow: DOW[dow], min: Math.round(d.temperature_2m_min[i]), max: Math.round(d.temperature_2m_max[i]), code: d.weather_code[i] });
    }
    return out;
  };

  M.plural = function (n, forms) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b === 1) return forms[0];
    if (b >= 2 && b <= 4) return forms[1];
    return forms[2];
  };

  /* Ближайший государственный праздник РФ: [месяц 0–11, день, именительный, родительный]. */
  var HOLIDAYS = [
    [0, 1, 'Новый год', 'Нового года'], [0, 7, 'Рождество', 'Рождества'],
    [1, 23, 'День защитника Отечества', 'Дня защитника Отечества'],
    [2, 8, 'Международный женский день', 'Международного женского дня'],
    [4, 1, 'Праздник Весны и Труда', 'Праздника Весны и Труда'], [4, 9, 'День Победы', 'Дня Победы'],
    [5, 12, 'День России', 'Дня России'], [10, 4, 'День народного единства', 'Дня народного единства']
  ];
  M.nextHoliday = function (date) {
    var today = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()), best = null;
    for (var y = date.getFullYear(); y <= date.getFullYear() + 1; y++) {
      for (var i = 0; i < HOLIDAYS.length; i++) {
        var h = HOLIDAYS[i], days = Math.round((Date.UTC(y, h[0], h[1]) - today) / 86400000);
        if (days >= 0 && (!best || days < best.days)) best = { name: days === 0 ? h[2] : h[3], days: days };
      }
    }
    return best;
  };
  /* Производственный календарь xmlcalendar.ru (/data/ru/<год>/calendar.json): выходные с переносами.
     «9+» — перенесённый выходной (выходной), «30*» — сокращённый рабочий день (рабочий). */
  M.parseOffDays = function (json) {
    var j = parse(json);
    if (!j || !num(j.year) || !(j.months instanceof Array)) return null;
    var off = { year: j.year };
    for (var i = 0; i < j.months.length; i++) {
      var m = j.months[i], list = String(m.days || '').split(',');
      for (var k = 0; k < list.length; k++) {
        var s = list[k].replace(/\s/g, '');
        if (!s || s.indexOf('*') >= 0) continue;
        off[m.month + '-' + parseInt(s, 10)] = true;
      }
    }
    return off;
  };
  /* true — выходной, false — рабочий, null — календаря на этот год нет. */
  M.isOff = function (off, d) {
    if (!off || off.year !== d.getFullYear()) return null;
    return !!off[(d.getMonth() + 1) + '-' + d.getDate()];
  };

  M.holidayText = function (h) {
    if (!h) return '';
    if (h.days === 0) return 'сегодня ' + h.name;
    return 'до ' + h.name + ' ' + h.days + ' ' + M.plural(h.days, ['день', 'дня', 'дней']);
  };

  /* Восход и закат на сегодня (daily[0]), местное время «ЧЧ:ММ». */
  M.parseSun = function (json) {
    var j = parse(json), d = j && j.daily;
    if (!d || !d.sunrise || !d.sunset) return null;
    var r = d.sunrise[0], s = d.sunset[0], re = /T\d\d:\d\d/;
    if (typeof r !== 'string' || typeof s !== 'string' || !re.test(r) || !re.test(s)) return null;
    return { rise: r.substr(11, 5), set: s.substr(11, 5) };
  };

  M.parseRates = function (json) {
    var j = parse(json);
    if (!j || !j.Valute) return null;
    var out = [];
    for (var i = 0; i < RATE_CODES.length; i++) {
      var v = j.Valute[RATE_CODES[i]];
      if (!v || !num(v.Value) || !num(v.Previous)) return null;
      out.push({ code: RATE_CODES[i], value: v.Value, delta: v.Value - v.Previous });
    }
    return out;
  };

  /* Проверка кэша из localStorage: старая/битая форма не должна ронять старт. */
  M.isWeatherCache = function (c) {
    var d = c && c.data;
    return !!(d && num(c.at) && d.now && d.tomorrow && num(d.now.t) && num(d.now.code) &&
      num(d.tomorrow.min) && num(d.tomorrow.max) && num(d.tomorrow.code));
  };
  M.isRatesCache = function (c) {
    if (!c || !num(c.at) || !(c.data instanceof Array) || !c.data.length) return false;
    for (var i = 0; i < c.data.length; i++) {
      var r = c.data[i];
      if (!r || typeof r.code !== 'string' || !num(r.value) || !num(r.delta)) return false;
    }
    return true;
  };

  function comma(x) { return x.toFixed(2).replace('.', ','); }

  M.fmtRate = function (r) {
    var d = Math.round(r.delta * 100) / 100;
    var s = r.code + ' ' + comma(r.value);
    if (d > 0) s += ' ▲' + comma(d);
    else if (d < 0) s += ' ▼' + comma(-d);
    return s;
  };

  M.fmtTemp = function (t) {
    if (t < 0) return '−' + (-t) + '°';
    if (t > 0) return '+' + t + '°';
    return '0°';
  };

  /* Детерминированный «дрейф» по эллипсу: |x|,|y| ≤ amp (12 px). */
  M.burnOffset = function (step, amp) {
    amp = amp || 12;
    return { x: Math.round(amp * Math.sin(step * 0.9)), y: Math.round(amp * Math.cos(step * 1.3)) };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.Clock = M;
})(this);
