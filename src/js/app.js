/* «Дом ТВ»: разделы, пульт, таймеры, плашка «На ТВ», опрос ntfy. Только ES5 (Tizen 2.4). */
(function () {
  'use strict';

  /* Адреса сервисов. Схема (https/http) — по результатам пробы (Task 1). */
  var EP = {
    meteo: 'https://api.open-meteo.com',
    cbr: 'https://www.cbr-xml-daily.ru',
    ntfy: 'https://ntfy.sh'
  };
  var WEATHER_Q = '/v1/forecast?latitude=59.94&longitude=30.31&current=temperature_2m,weather_code,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m' +
    '&daily=temperature_2m_min,temperature_2m_max,weather_code,sunrise,sunset&hourly=temperature_2m,weather_code' +
    '&wind_speed_unit=ms&timezone=Europe%2FMoscow&forecast_days=6';
  var DAYS_SHOWN = 5;
  var HOURLY_SLOTS = 8;
  var ORDER = ['clock', 'fire', 'photo', 'sys', 'speed', 'send'].filter(function (s) { return Tv.HIDE.indexOf(s) < 0; });
  var KEY = Tv.KEY;   // коды кнопок пульта — свои у каждой платформы (platform/*/js/tv.js)

  var App = window.App = {};
  var sections = {}, cur = null, diagState = {}, diagOrder = [];

  function $(id) { return document.getElementById(id); }
  function now() { return new Date().getTime(); }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* нет места — не критично */ } }
  function load(k) { try { var s = localStorage.getItem(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function errMsg(err, status) { return err ? err.message : 'HTTP ' + status; }

  /* ---------- каркас ---------- */
  App.diag = function (k, v) {
    if (!diagState.hasOwnProperty(k)) diagOrder.push(k);
    diagState[k] = v;
    // Показываем только сбои: «ok», «вкл/выкл», «14 шт.» — это норма и места в меню не занимает.
    var parts = [];
    for (var i = 0; i < diagOrder.length; i++) {
      var val = diagState[diagOrder[i]];
      if (!/^(ok|вкл|выкл|\d+ шт\.|жду подписку)/.test(val)) parts.push(diagOrder[i] + ': ' + val);
    }
    $('diag').textContent = parts.length ? 'Проблема — ' + parts.join(' · ') : '';
  };
  App.onSection = function (name, h) { sections[name] = h; };
  /* Плашки настроек текущего раздела справа в меню: раздел отдаёт hints() → [{text, key}]. */
  App.hints = function () {
    var list = cur && sections[cur] && sections[cur].hints ? sections[cur].hints() : [], h = [];
    for (var i = 0; i < list.length; i++)
      h.push('<span class="chip' + (list[i].sel ? ' sel' : '') + '">' + Util.esc(list[i].text) + (list[i].key ? ' <b>' + Util.esc(list[i].key) + '</b>' : '') + '</span>');
    $('chips').innerHTML = h.join('');
  };

  function show(name) {
    if (cur && sections[cur] && sections[cur].leave) sections[cur].leave();
    cur = name;
    for (var i = 0; i < ORDER.length; i++) $('s-' + ORDER[i]).className = 'section' + (ORDER[i] === name ? '' : ' hidden');
    var tabs = document.querySelectorAll('.tab');
    for (var j = 0; j < tabs.length; j++) tabs[j].className = 'tab' + (tabs[j].getAttribute('data-s') === name ? ' active' : '') + (ORDER.indexOf(tabs[j].getAttribute('data-s')) < 0 ? ' hidden' : '');
    footBase = name === 'clock' || name === 'photo' ? 'quiet' : name === 'fire' ? 'quiet fire' : '';
    document.body.className = 's-' + name;   // фон всего экрана под раздел (камин/фото — сразу чёрный)
    if (sections[name] && sections[name].enter) sections[name].enter();
    App.hints();
    menuShow();
  }

  /* Меню внизу: видно 10 с после входа в раздел или нажатия, потом прячется; OK возвращает.
     Раздел может подписаться на показ/скрытие через hook menu(visible) — так камин прячет свои подписи вместе с меню. */
  var footBase = '', menuTimer = null, MENU_MS = 10000;
  function menuSet(visible) {
    $('foot').className = visible ? footBase : footBase + ' gone';
    if (cur && sections[cur] && sections[cur].menu) sections[cur].menu(visible);
  }
  function menuShow() {
    if (menuTimer) clearTimeout(menuTimer);
    menuSet(true);
    menuTimer = setTimeout(function () {
      menuTimer = null;
      if (cur && sections[cur] && sections[cur].pinMenu && sections[cur].pinMenu()) return;   // раздел держит меню открытым
      menuSet(false);
    }, MENU_MS);
  }
  function menuHidden() { return $('foot').className.indexOf('gone') >= 0; }
  function step(dir) {
    var i = 0;
    for (var k = 0; k < ORDER.length; k++) if (ORDER[k] === cur) i = k;
    show(ORDER[(i + dir + ORDER.length) % ORDER.length]);
  }

  /* ---------- экран-часы ---------- */
  var weather = load('domtv.weather'), weatherFresh = false;
  var rates = load('domtv.rates'), ratesFresh = false;
  if (!Clock.isWeatherCache(weather)) weather = null;   // старая/битая форма кэша не роняет старт
  if (!Clock.isRatesCache(rates)) rates = null;
  var RETRY_MS = 2 * 60 * 1000, weatherRetry = null, ratesRetry = null;
  var burnStep = 0;

  var lastPeriod = '';
  function tickClock() {
    var d = new Date(), p = Clock.period(d.getHours());
    var tm = home.time;
    if (tm === 'hms') $('cTime').innerHTML = Util.fmtTime(d) + '<span class="sec">' + Util.pad(d.getSeconds()) + '</span>';
    else $('cTime').textContent = Util.fmtTime(d);
    if (tm === 'analog') {
      var a = Clock.handAngles(d.getHours(), d.getMinutes(), d.getSeconds());
      $('hH').setAttribute('transform', 'rotate(' + a.h + ' 100 100)');
      $('hM').setAttribute('transform', 'rotate(' + a.m + ' 100 100)');
      $('hS').setAttribute('transform', 'rotate(' + a.s + ' 100 100)');
    }
    $('cDate').textContent = Util.fmtDateRu(d);
    $('phTime').textContent = Util.fmtTime(d);
    $('fireTime').textContent = Util.fmtTime(d);   // у видео-камина fireFrame не крутится — часы тикают здесь
    if (p !== lastPeriod) { lastPeriod = p; $('app').className = 'p-' + p; }
  }

  /* Иконки погоды — inline SVG, только контуры (на Tizen 2.4 SVG рисуется, прозрачность не нужна). */
  var CLOUD = '<path d="M18 40h28a9 9 0 0 0 0-18a13 13 0 0 0-25-3a8.5 8.5 0 0 0-3 21z" fill="none" stroke="#dfe6ff" stroke-width="3" stroke-linejoin="round"/>';
  var ICONS = {
    sun: '<circle cx="32" cy="32" r="11" fill="none" stroke="#ffd36e" stroke-width="3"/>' +
      '<g stroke="#ffd36e" stroke-width="3" stroke-linecap="round"><path d="M32 8v7M32 49v7M8 32h7M49 32h7M15 15l5 5M44 44l5 5M15 49l5-5M44 20l5-5"/></g>',
    partly: '<circle cx="22" cy="22" r="8" fill="none" stroke="#ffd36e" stroke-width="3"/>' +
      '<g stroke="#ffd36e" stroke-width="3" stroke-linecap="round"><path d="M22 6v4M6 22h4M10 10l3 3M34 10l-3 3"/></g>' +
      '<path d="M22 50h26a9 9 0 0 0 0-18a13 13 0 0 0-25-3a8.5 8.5 0 0 0-1 21z" fill="#1b2147" stroke="#dfe6ff" stroke-width="3" stroke-linejoin="round"/>',
    cloud: '<g transform="translate(0,6)">' + CLOUD + '</g>',
    fog: CLOUD + '<g stroke="#b9c0e6" stroke-width="3" stroke-linecap="round"><path d="M14 48h36M20 55h28"/></g>',
    rain: CLOUD + '<g stroke="#8fc3ff" stroke-width="3" stroke-linecap="round"><path d="M22 46l-3 8M32 46l-3 8M42 46l-3 8"/></g>',
    snow: CLOUD + '<g fill="#ffffff"><circle cx="21" cy="50" r="2.6"/><circle cx="32" cy="54" r="2.6"/><circle cx="43" cy="50" r="2.6"/></g>',
    storm: CLOUD + '<path d="M33 42l-6 10h7l-4 9" fill="none" stroke="#ffd36e" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>'
  };
  /* Маленькие иконки восхода/заката: полусолнце над горизонтом + стрелка вверх/вниз. */
  function sunIcon(arrow) {
    return '<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="#ffd36e" stroke-width="2.4" stroke-linecap="round">' +
      '<path d="M8 22a8 8 0 0 1 16 0"/><path d="M3 26h26"/><path d="' + arrow + '"/></g></svg>';
  }
  var SUN_UP = sunIcon('M16 3v8M12.5 6.5L16 3l3.5 3.5'), SUN_DOWN = sunIcon('M16 3v8M12.5 7.5L16 11l3.5-3.5');

  function iconSvg(name) { return '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">' + (ICONS[name] || ICONS.cloud) + '</svg>'; }

  function renderWeather() {
    if (!weather) return;
    var w = weather.data;
    $('wIcon').innerHTML = iconSvg(Clock.wmoIcon(w.now.code));
    $('wNowT').textContent = Clock.fmtTemp(w.now.t);
    $('phTemp').textContent = Clock.fmtTemp(w.now.t);
    $('fireTemp').textContent = Clock.fmtTemp(w.now.t);
    $('wNowText').textContent = Clock.wmoText(w.now.code);
    $('wTom').textContent = 'завтра ' + Clock.fmtTemp(w.tomorrow.min) + '…' + Clock.fmtTemp(w.tomorrow.max) + ', ' + Clock.wmoText(w.tomorrow.code);
    $('wStale').textContent = weatherFresh ? '' : '· обновлено ' + Util.fmtStamp(weather.at);
    var sun = weather.sun;
    $('wSun').innerHTML = sun && sun.rise && sun.set
      ? '<span class="s-ico">' + SUN_UP + '</span>восход ' + Util.esc(sun.rise) +
        '<span class="s-ico s-gap">' + SUN_DOWN + '</span>закат ' + Util.esc(sun.set)
      : '';
    var d = weather.details;
    // Столбиком справа от крупной температуры (там свободно, карточка не растёт в высоту).
    $('wDetails').innerHTML = d ? 'ощущается ' + Util.esc(Clock.fmtTemp(d.feels)) + '<br>ветер ' + d.wind + ' м/с, ' + Util.esc(d.dir) +
      '<br>влажность ' + d.hum + '%' : '';
    var days = weather.days instanceof Array ? weather.days : [], dh = [];
    for (var i = 0; i < days.length; i++)
      dh.push('<div class="ww-row"><span class="ww-dow">' + Util.esc(days[i].dow) + '</span><span class="ww-icon">' + iconSvg(Clock.wmoIcon(days[i].code)) +
        '</span><span class="ww-t">' + Util.esc(Clock.fmtTemp(days[i].min) + '…' + Clock.fmtTemp(days[i].max)) + '</span></div>');
    $('daysList').innerHTML = dh.join('');
    renderHourly();
  }
  function renderHourly() {
    var list = weather && weather.hourly instanceof Array ? weather.hourly : [], h = [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      h.push('<div class="h-slot"><div class="h-hour">' + Util.esc(s.hour) + '</div><div class="h-icon">' +
        iconSvg(Clock.wmoIcon(s.code)) + '</div><div class="h-temp">' + Util.esc(Clock.fmtTemp(s.t)) + '</div></div>');
    }
    $('hourly').innerHTML = h.join('');
  }
  function renderRates() {
    if (!rates) return;
    var h = [];
    for (var i = 0; i < rates.data.length; i++) {
      // fmtRate → «USD 83,04 ▲0,67»: код, значение, изменение (стрелка + цвет, не только цвет)
      var parts = Clock.fmtRate(rates.data[i]).split(' ');
      var d = parts[2] || '', cls = d.charAt(0) === '▲' ? 'up' : 'down';
      h.push('<div class="r-tile"><div class="r-code">' + Util.esc(parts[0]) + '</div><div class="r-val">' + Util.esc(parts[1]) +
        (d ? '<span class="r-d ' + cls + '">' + Util.esc(d) + '</span>' : '') + '</div></div>');
    }
    $('rates').innerHTML = h.join('');
    $('rStale').textContent = ratesFresh ? '' : 'курсы обновлены ' + Util.fmtStamp(rates.at);
  }
  function fetchWeather() {
    Util.xhrGet(EP.meteo + WEATHER_Q, 15000, function (err, status, text) {
      var p = !err && status === 200 ? Clock.parseWeather(text) : null;
      if (p) { weather = { data: p, hourly: Clock.parseHourly(text, HOURLY_SLOTS), sun: Clock.parseSun(text), details: Clock.parseDetails(text), days: Clock.parseDays(text, DAYS_SHOWN), at: now() }; weatherFresh = true; store('domtv.weather', weather); App.diag('погода', 'ok'); }
      else {
        weatherFresh = false;
        App.diag('погода', err || status !== 200 ? errMsg(err, status) : 'не разобрать ответ');
        // Wi-Fi ТВ часто поднимается позже приложения — не ждать 30 минут до следующей попытки.
        if (!weatherRetry) weatherRetry = setTimeout(function () { weatherRetry = null; fetchWeather(); }, RETRY_MS);
      }
      renderWeather();
    });
  }
  function fetchRates() {
    Util.xhrGet(EP.cbr + '/daily_json.js', 15000, function (err, status, text) {
      var p = !err && status === 200 ? Clock.parseRates(text) : null;
      if (p) { rates = { data: p, at: now() }; ratesFresh = true; store('domtv.rates', rates); App.diag('курсы', 'ok'); }
      else {
        ratesFresh = false;
        App.diag('курсы', err || status !== 200 ? errMsg(err, status) : 'не разобрать ответ');
        if (!ratesRetry) ratesRetry = setTimeout(function () { ratesRetry = null; fetchRates(); }, RETRY_MS);
      }
      renderRates();
    });
  }
  function burnShift() {
    var o = Clock.burnOffset(burnStep++, Tv.OLED ? 24 : 12), t = 'translate(' + o.x + 'px,' + o.y + 'px)';
    var els = [$('clockBox'), $('foot'), $('fireClock'), $('phOver')];
    for (var i = 0; i < els.length; i++) { els[i].style.webkitTransform = t; els[i].style.transform = t; }
  }
  function screensaver(on) { Tv.screensaver(on, function (s) { App.diag('заставка', s); }); }

  /* ---------- главная: блоки «Подробно», «Дни», «Праздники» — ↑↓ выбор, OK вкл/выкл ---------- */
  /* Настройки главной: ↑↓ — какая, OK — следующее значение по кругу. «Подробно» показывается всегда. */
  var HOME_ITEMS = [
    { id: 'days', el: 'days', name: 'Дни', values: [true, false], labels: ['вкл', 'выкл'] },
    { id: 'hol', el: 'hol', name: 'Праздники', values: [true, false], labels: ['вкл', 'выкл'] },
    { id: 'time', name: 'Время', values: ['hm', 'hms', 'analog'], labels: ['ЧЧ:ММ', 'с секундами', 'стрелки'] },
    { id: 'font', name: 'Шрифт', values: ['regular', 'outline'], labels: ['обычный', 'контурный'] }
  ];
  var home = load('domtv.home');
  if (!home || typeof home !== 'object') home = {};
  for (var hi = 0; hi < HOME_ITEMS.length; hi++)
    if (HOME_ITEMS[hi].values.indexOf(home[HOME_ITEMS[hi].id]) < 0) home[HOME_ITEMS[hi].id] = HOME_ITEMS[hi].values[0];
  var homeSel = 0;
  function homeLabel(it) { return it.labels[it.values.indexOf(home[it.id])]; }
  function applyHome() {
    for (var i = 0; i < HOME_ITEMS.length; i++) {
      if (!HOME_ITEMS[i].el) continue;
      var el = $(HOME_ITEMS[i].el), base = el.className.replace(/\s*hidden/g, '');
      el.className = home[HOME_ITEMS[i].id] ? base : base + ' hidden';
    }
    $('clockBox').className = 'tm-' + home.time + ' f-' + home.font;
    // стрелочные часы: деления рисуем один раз
    if (!$('aTicks').firstChild) {   // через DOM, а не innerHTML: старый WebKit не умеет innerHTML внутри SVG
      for (var k = 0; k < 12; k++) {
        var ln = document.createElementNS('http://www.w3.org/2000/svg', 'line'), big = k % 3 === 0;
        ln.setAttribute('x1', '100'); ln.setAttribute('y1', '10'); ln.setAttribute('x2', '100'); ln.setAttribute('y2', big ? '28' : '20');
        ln.setAttribute('stroke', '#b9c0e6'); ln.setAttribute('stroke-width', big ? '4' : '2');
        ln.setAttribute('transform', 'rotate(' + k * 30 + ' 100 100)');
        $('aTicks').appendChild(ln);
      }
    }
    tickClock();
  }

  /* Праздники: отсчёт до ближайшего праздника РФ (в коде) + «завтра выходной» по производственному календарю
     xmlcalendar.ru — загружается раз в год, хранится в localStorage; нет календаря — только отсчёт. */
  var offDays = load('domtv.offDays'), offBusy = false;
  function renderHol() {
    var now0 = new Date(), t = Clock.holidayText(Clock.nextHoliday(now0));
    if (Clock.isOff(offDays, new Date(now0.getTime() + 86400000)) === true) t = 'завтра выходной · ' + t;
    $('hol').textContent = t ? t.charAt(0).toUpperCase() + t.substr(1) : '';
  }
  function fetchTomorrow() {
    renderHol();   // отсчёт — сразу; календарь подтянется
    var y = new Date(new Date().getTime() + 86400000).getFullYear();
    if ((offDays && offDays.year === y) || offBusy) return;
    offBusy = true;
    Util.xhrGet('https://xmlcalendar.ru/data/ru/' + y + '/calendar.json', 15000, function (err, status, text) {
      offBusy = false;
      var p = !err && status === 200 ? Clock.parseOffDays(text) : null;
      if (p && p.year === y) { offDays = p; store('domtv.offDays', p); App.diag('календарь', 'ok'); }
      else App.diag('календарь', err ? err.message : 'HTTP ' + status);
      renderHol();
    });
  }

  App.onSection('clock', {
    /* Часы — почти неподвижная картинка: на OLED заставку ТВ оставляем, она бережёт экран. */
    enter: function () { screensaver(Tv.OLED); },
    leave: function () { screensaver(true); },
    hints: function () {
      var it = HOME_ITEMS[homeSel];
      return [{ text: 'Настройка ' + (homeSel + 1) + '/' + HOME_ITEMS.length, key: '↑↓' },
              { text: it.name + ': ' + homeLabel(it), key: 'OK', sel: true }];
    },
    updown: function (dir) { homeSel = (homeSel + dir + HOME_ITEMS.length) % HOME_ITEMS.length; App.hints(); },
    ok: function () {
      var it = HOME_ITEMS[homeSel];
      home[it.id] = it.values[(it.values.indexOf(home[it.id]) + 1) % it.values.length];
      store('domtv.home', home);
      applyHome(); App.hints();
    }
  });

  /* ---------- камин ---------- */
  /* Огонь считается в буфере 160×90 и выводится через drawImage со сглаживанием. Анимация — только пока раздел открыт.
     Через 15 с кнопки внизу и часы прячутся; OK возвращает их на 15 с, а когда они видны — OK меняет вид
     (видео или нарисованный огонь). ↑/↓ — выбор звука. Оба выбора запоминаются. */
  /* Ролики — под экран телевизора, поэтому у каждой платформы свои (Tv.FIRE).
     У каждого ролика две копии: со звуком «настоящий камин» и «костёр» (src[0], src[1]). */
  var FIRE_VIEWS = Tv.FIRE.concat(Tv.DRAWN_FIRE ? [{ name: 'нарисованный огонь', src: null }] : []);
  var FIRE_W = 160, FIRE_H = 90, FIRE_UI_MS = 15000;
  var FIRE_SOUNDS = [
    { name: 'настоящий камин', src: 'fire-real.wav', vol: 0.5 }, // запись CC0, opengameart.org «fireplace sound loop»
    { name: 'костёр', src: 'fire.wav', vol: 0.35 },
    { name: 'без звука', src: null, vol: 0 }
  ];
  var fire = null, firePal = null, fireCtx = null, fireBuf = null, fireBufCtx = null, fireImg = null, fireTimer = null;
  var fireT = 0, fireSparks = null, fireUiTimer = null, fireUiShown = false;
  /* Выбор запоминается по названию, а не по номеру: если ролик убрали, номера не «съезжают» —
     открывается первый вид. */
  function pickSaved(key, list) {
    var name = load(key);
    for (var i = 0; i < list.length; i++) if (list[i].name === name) return i;
    return 0;
  }
  function saveName(key, list, idx) { store(key, list[idx].name); }
  var fireViewIdx = pickSaved('domtv.fireViewName', FIRE_VIEWS);
  /* Телевизор не играет <video> и отдельный <audio> одновременно — звук вшит в ролики (tools/mux_fire.swift),
     а для видео ↑/↓ меняют громкость самого ролика. */
  var VIDEO_SOUNDS = [
    { name: 'настоящий камин', copy: 0, vol: 0.7 },
    { name: 'костёр', copy: 1, vol: 0.7 },
    { name: 'без звука', copy: null, vol: 0 } // copy: null — оставить текущую копию, ролик не перезапускается
  ];
  var videoSoundIdx = pickSaved('domtv.videoSoundName', VIDEO_SOUNDS);
  var fireSoundIdx = pickSaved('domtv.fireSoundName', FIRE_SOUNDS);

  function fireFrame() {
    fireT++;
    Fire.seed(fire, 0.94 + Math.random() * 0.06, Math.random, fireT);
    Fire.step(fire, Math.random);
    Fire.render(fire, fireImg.data, firePal);
    fireBufCtx.putImageData(fireImg, 0, 0);
    // drawImage сглаживает при увеличении (CSS-растяжение на этом ТВ — без сглаживания, пиксели видны)
    var W = fireCtx.canvas.width, H = fireCtx.canvas.height, sx = W / FIRE_W, sy = H / FIRE_H;
    fireCtx.drawImage(fireBuf, 0, 0, FIRE_W, FIRE_H, 0, 0, W, H);
    fireSparks.update(Math.random);
    for (var i = 0; i < fireSparks.list.length; i++) {
      var p = fireSparks.list[i], c = firePal[Math.round(22 + 14 * p.life)];
      fireCtx.fillStyle = 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
      fireCtx.fillRect(Math.round(p.x * sx), Math.round(p.y * sy), 3, 3);
    }
  }
  function fireStart() {
    if (!fire) {
      fireCtx = $('fireCanvas').getContext('2d');
      fireCtx.imageSmoothingEnabled = true;
      fireCtx.webkitImageSmoothingEnabled = true;
      fireBuf = document.createElement('canvas');
      fireBuf.width = FIRE_W; fireBuf.height = FIRE_H;
      fireBufCtx = fireBuf.getContext('2d');
      fireImg = fireBufCtx.createImageData(FIRE_W, FIRE_H);
      fire = Fire.create(FIRE_W, FIRE_H);
      firePal = Fire.palette();
      fireSparks = Fire.sparks(FIRE_W, FIRE_H);
    }
    if (!fireTimer) fireTimer = setInterval(fireFrame, 50);
  }
  function fireStop() { if (fireTimer) { clearInterval(fireTimer); fireTimer = null; } }

  var fireFile = null;   // какой ролик сейчас играет
  function isVideoView() { return !!FIRE_VIEWS[fireViewIdx].src; }
  function fireSoundApply() {
    var a = $('fireSound'), snd = FIRE_SOUNDS[fireSoundIdx];
    fireLabel();
    try {
      if (isVideoView()) {
        a.pause();
        var v = $('fireVideo'), vs = VIDEO_SOUNDS[videoSoundIdx];
        v.muted = vs.vol === 0;
        v.volume = vs.vol;
        if (cur === 'fire') fireViewApply(); // другой звук — другая копия ролика
        return;
      }
      if (!snd.src || cur !== 'fire') { a.pause(); return; }
      if (a.getAttribute('src') !== snd.src) a.setAttribute('src', snd.src);
      a.volume = snd.vol;
      a.play();
    } catch (e) { App.diag('звук', 'нет'); }
  }
  /* Настройки камина — в общих плашках меню (App.hints → hints раздела ниже). */
  function fireHints() {
    var sname = isVideoView() ? VIDEO_SOUNDS[videoSoundIdx].name : FIRE_SOUNDS[fireSoundIdx].name;
    return [{ text: 'Вид: ' + FIRE_VIEWS[fireViewIdx].name, key: 'OK' }, { text: 'Звук: ' + sname, key: '↑↓' }];
  }
  function fireLabel() { if (cur === 'fire') App.hints(); }
  /* Вид: ролик со своим звуком (по кругу его ведёт Tv.loop) или нарисованный огонь на canvas. */
  function fireViewApply() {
    var v = FIRE_VIEWS[fireViewIdx], el = $('fireVideo');
    fireLabel();
    try {
      if (v.src && cur === 'fire') {
        fireStop();
        $('fireBox').className = 'video';
        var copy = VIDEO_SOUNDS[videoSoundIdx].copy;
        var want = copy === null ? (v.src.indexOf(fireFile) >= 0 ? fireFile : v.src[0]) : v.src[copy];
        if (fireFile !== want) { fireFile = want; Tv.loop(el, want); }
        el.play();
      } else {
        el.pause();
        $('fireBox').className = '';
        if (cur === 'fire') fireStart();
      }
    } catch (e) { App.diag('видео', 'ошибка'); }
  }
  /* Часы и подписи камина видны вместе с меню (общий таймер 10 с — см. menuShow). */
  function fireUi(show) {
    fireUiShown = show;
    $('fireClock').className = show ? 'fire-clock' : 'fire-clock off';
    $('fireSoundLabel').className = show ? 'fire-sound' : 'fire-sound off';
  }
  /* Полностью выключить звук и видео камина: пауза на этом ТВ не всегда освобождает звуковую дорожку,
     поэтому снимаем источник (enter/fireViewApply/fireSoundApply выставят его заново). */
  function fireSilence() {
    fireFile = null;
    try { Tv.loop($('fireVideo'), null); } catch (e) { /* ignore */ }
    try { var fa = $('fireSound'); fa.pause(); fa.removeAttribute('src'); fa.load(); } catch (e) { /* ignore */ }
  }

  $('fireVideo').addEventListener('error', function () {
    var e = $('fireVideo').error;
    App.diag('видео', 'ошибка ' + (e ? e.code : '?'));
  });

  var fireEnter = null;   // таймер отложенного старта: ушли раньше — ролик не нужен
  App.onSection('fire', {
    hints: fireHints,
    /* Ролик стартует через 60 мс: сначала ТВ успевает отрисовать чёрный экран камина, иначе пока грузится видео виден синий фон. */
    enter: function () {
      screensaver(false); fireUi(true);
      clearTimeout(fireEnter);
      fireEnter = setTimeout(function () { if (cur === 'fire') { fireViewApply(); fireSoundApply(); } }, 60);
    },
    leave: function () {
      clearTimeout(fireEnter);
      screensaver(true); fireStop();
      fireSilence();
    },
    menu: function (visible) { fireUi(visible); },
    ok: function () {
      if (fireUiShown) {
        fireViewIdx = (fireViewIdx + 1) % FIRE_VIEWS.length;
        saveName('domtv.fireViewName', FIRE_VIEWS, fireViewIdx);
        fireViewApply();
        fireSoundApply();
      }
      fireUi(true);
    },
    updown: function (dir) {
      if (isVideoView()) {
        videoSoundIdx = (videoSoundIdx + dir + VIDEO_SOUNDS.length) % VIDEO_SOUNDS.length;
        saveName('domtv.videoSoundName', VIDEO_SOUNDS, videoSoundIdx);
      } else {
        fireSoundIdx = (fireSoundIdx + dir + FIRE_SOUNDS.length) % FIRE_SOUNDS.length;
        saveName('domtv.fireSoundName', FIRE_SOUNDS, fireSoundIdx);
      }
      fireUi(true);
      fireSoundApply();
    }
  });

  /* ---------- тест скорости ---------- */
  var runner = new Speed.SpeedRunner({ get: Util.xhrGet, range: Util.xhrRange, post: Util.xhrPost, now: now });
  var speedHist = load('domtv.speed') || [];
  var PHASE = { ping: 'пинг', down: 'скачивание', up: 'отдача' };

  function renderHist() {
    var h = ['<tr><td>Прошлые замеры</td><td>пинг</td><td>вниз</td><td>вверх</td></tr>'];
    for (var i = 0; i < speedHist.length; i++) {
      var r = speedHist[i], d = new Date(r.at);
      h.push('<tr><td>' + Util.pad(d.getDate()) + '.' + Util.pad(d.getMonth() + 1) + ' ' + Util.fmtTime(d) + '</td><td>' +
        r.ping + ' мс</td><td>' + r.down + ' Мбит/с</td><td>' + r.up + ' Мбит/с</td></tr>');
    }
    $('spHist').innerHTML = speedHist.length ? h.join('') : '';
  }
  function startSpeed() {
    if (runner.running) return;
    $('spPing').textContent = '—'; $('spDown').textContent = '—'; $('spUp').textContent = '—';
    App.pauseNtfy(true);
    runner.start(function (phase, v) {
      if (v === null) { $('spStatus').innerHTML = 'Замер: ' + PHASE[phase] + '…'; return; } // фаза началась
      $({ ping: 'spPing', down: 'spDown', up: 'spUp' }[phase]).textContent = v;
    }, function (res, err) {
      App.pauseNtfy(false);
      if (!res) { $('spStatus').innerHTML = '<span class="bad">Ошибка замера: ' + Util.esc(err.message) + '</span> · OK — повторить'; return; }
      var cls = res.down >= 10 ? 'ok' : res.down >= 5 ? 'warn' : 'bad';
      $('spStatus').innerHTML = '<span class="' + cls + '">' + Speed.verdict(res.down) + '</span> · OK — повторить';
      speedHist = Speed.pushHistory(speedHist, { at: now(), ping: res.ping, down: res.down, up: res.up });
      store('domtv.speed', speedHist);
      renderHist();
    });
    $('spStatus').innerHTML = 'Замер: ' + PHASE.ping + '…';
  }
  /* ---------- монитор: память ТВ и запущенные приложения (бывший TV Monitor) ----------
     Опрос только пока раздел открыт. Загрузку процессора прошивка 2016 года не отдаёт — её нет. */
  var SYS_HIST = 60, sysRamH = [], sysState = { ramFree: null, stFree: null, userApps: null }, sysTimers = [];
  /* График: canvas на ТВ игнорирует прозрачность — фон и заливка непрозрачные, заливка = #338ced 16% поверх #1b2147. */
  function sysSpark() {
    var c = $('sysChart'), x = c.getContext('2d'), W = c.width, H = c.height, i;
    x.fillStyle = '#1b2147'; x.fillRect(0, 0, W, H);
    function y(v) { return 6 + (H - 10) * (1 - v / 100); }
    var stp = W / (SYS_HIST - 1), x0 = W - stp * (sysRamH.length - 1);
    if (sysRamH.length >= 2) {
      x.beginPath(); x.moveTo(x0, H - 4);
      for (i = 0; i < sysRamH.length; i++) x.lineTo(x0 + i * stp, y(sysRamH[i]));
      x.lineTo(W, H - 4); x.closePath(); x.fillStyle = '#1f3262'; x.fill();
    }
    x.strokeStyle = '#2c3260'; x.lineWidth = 1;
    for (var g = 0; g <= 2; g++) { var gy = Math.round(6 + (H - 10) * g / 2) + 0.5; x.beginPath(); x.moveTo(0, gy); x.lineTo(W, gy); x.stroke(); }
    if (sysRamH.length < 2) return;
    x.beginPath();
    for (i = 0; i < sysRamH.length; i++) { if (i) x.lineTo(x0 + i * stp, y(sysRamH[i])); else x.moveTo(x0, y(sysRamH[i])); }
    x.lineWidth = 2; x.strokeStyle = '#338ced'; x.stroke();
  }
  function sysNoData(val, meta) { $(val).textContent = 'н/д'; $(meta).textContent = 'нет данных на этом устройстве'; }
  function sysRam() {
    var m = Tv.memory();
    if (m && m.total) {
      var pct = Math.round((1 - m.free / m.total) * 100);
      sysState.ramFree = m.free / m.total;
      sysRamH.push(pct); if (sysRamH.length > SYS_HIST) sysRamH.shift();
      $('sysRamVal').textContent = pct + '%';
      $('sysRamMeta').textContent = 'свободно ' + SysMon.fmtBytes(m.free) + ' из ' + SysMon.fmtBytes(m.total);
      sysSpark();
    } else { sysState.ramFree = null; sysNoData('sysRamVal', 'sysRamMeta'); }
    sysAdvice();
  }
  function sysStorage() {
    Tv.storage(function (st) {
      if (!st || !st.total) { sysNoData('sysStVal', 'sysStMeta'); return; }
      var pct = Math.round((st.total - st.free) / st.total * 100);
      sysState.stFree = st.free / st.total;
      $('sysStVal').textContent = pct + '%';
      $('sysStMeta').textContent = 'свободно ' + SysMon.fmtBytes(st.free) + ' из ' + SysMon.fmtBytes(st.total);
      $('sysStBar').style.width = pct + '%';
      sysAdvice();
    });
  }
  function sysApps() {
    Tv.apps(function (list) {
      if (!list) { $('sysApps').innerHTML = '<li class="muted">нет данных на этом устройстве</li>'; return; }
      var user = [], sys = [];
      for (var i = 0; i < list.length; i++) {
        var id = list[i].id, name = list[i].name;
        var row = Util.esc(name) + (name !== id ? '<span class="sys-id">' + Util.esc(id) + '</span>' : '');
        if (SysMon.isSystem(id)) sys.push('<li class="sys">' + row + '</li>'); else user.push('<li>' + row + '</li>');
      }
      var rows = user.concat(sys);
      $('sysApps').innerHTML = rows.length ? rows.slice(0, 6).join('') : '<li class="muted">нет данных</li>';
      $('sysAppsCount').textContent = '(ваших: ' + user.length + ', системных: ' + sys.length + ')';
      sysState.userApps = user.length;
      sysAdvice();
    });
  }
  function sysAdvice() {
    var a = SysMon.advice(sysState), icon = { good: '✓', warning: '!', critical: '×' }[a.level], h = [];
    $('sysStatus').className = 'sys-status s-' + a.level;
    $('sysStatus').innerHTML = '<span class="ico">' + icon + '</span>' + Util.esc(a.label);
    for (var i = 0; i < a.tips.length; i++) h.push('<li>' + Util.esc(a.tips[i]) + '</li>');
    $('sysTips').innerHTML = h.join('');
  }
  App.onSection('sys', {
    enter: function () {
      sysRam(); sysStorage(); sysApps();
      sysTimers = [setInterval(sysRam, 1000), setInterval(sysStorage, 30000), setInterval(sysApps, 10000)];
    },
    leave: function () { for (var i = 0; i < sysTimers.length; i++) clearInterval(sysTimers[i]); sysTimers = []; },
    ok: function () { sysStorage(); sysApps(); },
    hints: function () { return [{ text: 'Обновить', key: 'OK' }]; }
  });

  /* Ушли из раздела — замер останавливаем: он занимает сеть, и ссылки «На ТВ» его ждут. */
  function stopSpeed() {
    if (!runner.running) return;
    runner.stop();
    App.pauseNtfy(false);
    $('spStatus').innerHTML = 'Замер остановлен · OK — повторить';
  }
  App.onSection('speed', { ok: startSpeed, leave: stopSpeed, hints: function () { return [{ text: 'Замер', key: 'OK' }]; } });

  /* ---------- «На ТВ»: опрос ntfy ---------- */
  var topic = typeof DOMTV_TOPIC !== 'undefined' ? DOMTV_TOPIC : '';
  var ntfyPaused = false, pauseUntil = 0, inFlight = false;
  var lastId = load('domtv.ntfyLast');
  var inbox = new SendTo.Inbox(), sendLog = load('domtv.sendLog') || [];

  App.pauseNtfy = function (p) { ntfyPaused = p; };

  function poll() {
    if (!topic) { App.diag('ntfy', 'нет канала'); return; }
    if (ntfyPaused || inFlight || now() < pauseUntil) return;
    inFlight = true;
    var since = lastId || '10m';
    Util.xhrGet(EP.ntfy + '/' + topic + '/json?poll=1&since=' + encodeURIComponent(since), 8000, function (err, status, text) {
      inFlight = false;
      if (status === 429) { pauseUntil = now() + 60000; App.diag('ntfy', 'лимит, жду минуту'); return; }
      if (status === 400 && lastId) { lastId = null; store('domtv.ntfyLast', null); return; } // id устарел на сервере
      if (err || status !== 200) { App.diag('ntfy', 'ошибка ' + errMsg(err, status)); return; }
      var msgs = SendTo.parseNtfy(text);
      var fresh = SendTo.newerThan(msgs, lastId, Math.floor(now() / 1000), 600);
      if (msgs.length) { lastId = msgs[msgs.length - 1].id; store('domtv.ntfyLast', lastId); }
      for (var i = 0; i < fresh.length; i++) { var c = SendTo.classify(fresh[i].message); c.at = fresh[i].time * 1000; inbox.push(c); }
      App.diag('ntfy', 'ok');
      $('sndState').textContent = 'проверено в ' + Util.fmtTime(new Date());
      renderBanner();
    });
  }

  /* ---------- плашка: всё состояние — в inbox (SendTo.Inbox), здесь только отрисовка ---------- */
  var errTimer = null;
  var KIND = { youtube: 'YouTube', media: 'видео', web: 'браузер', text: 'сообщение' };

  function setBanner(title, text, keys) {
    $('bTitle').textContent = title;
    $('bText').textContent = text;
    $('bKeys').innerHTML = keys;
    $('banner').className = 'banner';
  }
  function hideBanner() { $('banner').className = 'banner hidden'; }
  function renderBanner() {
    inbox.next();
    var v = inbox.view();
    if (!v) return hideBanner();
    if (v.kind === 'error') {
      setBanner('Не удалось открыть', v.text, '<b>OK</b> — закрыть');
      if (!errTimer) errTimer = setTimeout(closeError, 5000);
      return;
    }
    if (v.item.kind === 'text') setBanner('Сообщение', v.item.label, '<b>OK</b> или <b>BACK</b> — закрыть');
    else setBanner('Открыть на ТВ? (' + KIND[v.item.kind] + ')', v.item.label, '<b>OK</b> — открыть · <b>BACK</b> — отмена');
  }
  function closeError() {
    if (errTimer) { clearTimeout(errTimer); errTimer = null; }
    inbox.clearError();
    renderBanner();
  }
  function logResult(item, res) {
    sendLog = [{ at: item.at || now(), label: item.label, res: res }].concat(sendLog).slice(0, 10);
    store('domtv.sendLog', sendLog);
    renderLog();
  }
  function renderLog() {
    if (!sendLog.length) return;
    var h = [];
    for (var i = 0; i < sendLog.length; i++) {
      var r = sendLog[i];
      h.push('<li><span class="t">' + Util.fmtTime(new Date(r.at)) + '</span>' + Util.esc(r.label) + '<span class="r">' + Util.esc(r.res) + '</span></li>');
    }
    $('sndLog').innerHTML = h.join('');
  }
  function finished(item) {
    return function (err) {
      logResult(item, err ? 'ошибка' : 'открыто');
      inbox.done(err);
      renderBanner();
    };
  }
  function bannerOk() {
    var item = inbox.take();
    hideBanner();
    if (item.kind === 'text') { logResult(item, 'прочитано'); inbox.done(null); return renderBanner(); }
    if (item.kind === 'youtube') return Tv.launchYouTube(item.id, finished(item));
    if (item.kind === 'web') return Tv.openBrowser(item.url, finished(item));
    logResult(item, 'воспроизведение');
    Tv.Player.play(item.url, function (err) { inbox.done(err); renderBanner(); });
  }
  function bannerCancel() {
    logResult(inbox.cancel(), 'отменено');
    renderBanner();
  }
  function stopPlayer() { Tv.Player.stop(); inbox.done(null); renderBanner(); }

  App.onSection('send', {});

  /* ---------- фоторамка: папка приложения на Яндекс Диске (app:/) ---------- */
  var YADISK = typeof DOMTV_YADISK !== 'undefined' ? DOMTV_YADISK : '';
  var DISK_LIST = 'https://cloud-api.yandex.net/v1/disk/resources?path=app%3A%2F&limit=1000' +
    '&preview_size=1920x1080&preview_crop=false' +
    '&fields=_embedded.items.name,_embedded.items.path,_embedded.items.media_type,_embedded.items.preview';
  var PHOTO_LIST_MS = 30 * 60 * 1000;
  var photoSec = load('domtv.photoSec');   // интервал смены, с; настройка «Смена» в «Фото»
  if (Photos.INTERVALS.indexOf(photoSec) < 0) photoSec = Photos.DEFAULT_INTERVAL;
  var photoOrder = load('domtv.photoOrder');   // 'rand' — случайно, 'seq' — по имени файла
  if (Photos.ORDERS.indexOf(photoOrder) < 0) photoOrder = Photos.ORDERS[0];
  var shuffler = new Photos.Shuffler([]), sequencer = new Photos.Sequencer([]), photoUrl = null, photoTimer = null;
  var photoCur = null, photoFree = false, photoPaused = false, photoSel = 0, photoActive = false;   // photoActive — раздел открыт
  var photoLive = false;   // последняя смена показала другое фото — картинка не стоит
  var PHOTO_ITEMS = ['order', 'sec', 'free'];   // настройки «Фото»: ↑↓ — какая, OK — изменить / войти
  var photoListAt = 0, photoListBusy = false, photoBusy = false, photoCount = 0;

  /* XHR с заголовком OAuth и responseType; Util.xhrGet заголовки не умеет. cb(err, status, xhr). */
  function diskGet(url, type, cb) {
    var x = new XMLHttpRequest(), done = false;
    var timer = setTimeout(function () { if (done) return; done = true; try { x.abort(); } catch (e) { /* */ } cb(new Error('таймаут'), 0, null); }, 20000);
    x.onreadystatechange = function () {
      if (x.readyState !== 4 || done) return;
      done = true; clearTimeout(timer);
      cb(x.status ? null : new Error('нет сети'), x.status, x);
    };
    try {
      x.open('GET', url, true);
      if (type) x.responseType = type;
      x.setRequestHeader('Authorization', 'OAuth ' + YADISK);
      x.send();
    } catch (e) { done = true; clearTimeout(timer); cb(e, 0, null); }
  }
  function phMsg(t) { var m = $('phMsg'); m.textContent = t; m.className = t ? 'ph-msg' : 'ph-msg hidden'; }

  /* after — что сделать, когда список придёт (и при ошибке: остаётся старый). Вернёт false, если запрос не пошёл —
     тогда after не вызовется, и вызывающий делает своё сразу. */
  function loadPhotoList(after) {
    if (!YADISK) { phMsg('Нет ключа Яндекс Диска (~/.config/dom-tv/yadisk-token)'); App.diag('фото', 'нет ключа'); return false; }
    if (photoListBusy) return false;
    photoListBusy = true;
    diskGet(DISK_LIST, '', function (err, status, x) {
      photoListBusy = false;
      photoListLoaded(err, status, x);
      if (after && photoActive) after();   // пока список шёл, из раздела могли уйти — тогда ничего не показываем
    });
    return true;
  }
  function photoListLoaded(err, status, x) {
    photoListAt = now();   // и при ошибке: повтор не чаще, чем раз в PHOTO_LIST_MS / по OK
    if (status === 401) { phMsg('Ключ Яндекс Диска не принят — получите новый'); App.diag('фото', 'ключ не принят'); return; }
    var list = !err && status === 200 ? Photos.parseList(x.responseText) : null;
    if (!list) {
      App.diag('фото', 'ошибка ' + (err ? err.message : 'HTTP ' + status));
      if (!photoCount) phMsg('Не удалось получить список фото — повторю через 2 минуты');
      photoListAt = now() - PHOTO_LIST_MS + RETRY_MS;
      return;
    }
    shuffler.update(list); sequencer.update(list); photoHist.remap(list);
    App.diag('фото', list.length + ' шт.');
    if (!list.length) { phMsg('В папке «Приложения/Дом ТВ» на Диске пока нет фото'); return; }
    if (!photoCount && photoActive) photoNext();
  }
  /* Список устарел — сначала обновить его, потом go (иначе go пойдёт по протухшим ссылкам превью). */
  function withFreshList(go) {
    if (now() - photoListAt < PHOTO_LIST_MS) return go();
    if (photoListBusy) return;            // список уже идёт — не тратить нажатие/такт на протухшие ссылки
    if (!loadPhotoList(go)) go();         // запрос не пошёл (нет ключа) — показываем по тому, что есть
  }
  function fitPhoto(el) {
    var w = el.naturalWidth || 1, h = el.naturalHeight || 1, s = Math.min(1920 / w, 1080 / h);
    var W = Math.round(w * s), H = Math.round(h * s);
    el.style.width = W + 'px'; el.style.height = H + 'px';
    el.style.left = Math.round((1920 - W) / 2) + 'px'; el.style.top = Math.round((1080 - H) / 2) + 'px';
  }
  /* Назад/вперёд: сначала по истории показанных, вперёд после её конца — новое из перемешивания. */
  var photoHist = new Photos.History(20);
  function photoNext() {
    if (photoBusy) return;
    var it = photoHist.forward();
    if (!it) { it = (photoOrder === 'seq' ? sequencer : shuffler).next(); if (it) photoHist.push(it); }
    if (it) showPhoto(it); else photoChanged(false);
  }
  function photoPrev() {
    if (photoBusy) return;
    var it = photoHist.back();
    if (it) showPhoto(it);
  }
  function showPhoto(it) {
    photoBusy = true;
    diskGet(it.preview, 'blob', function (err, status, x) {
      if (err || status !== 200 || !x.response) {
        photoBusy = false; photoChanged(false);
        App.diag('фото', 'не загрузилось ' + (err ? err.message : 'HTTP ' + status));
        if (status === 401 || status === 403 || status === 410) photoListAt = 0;  // ссылки превью протухли — обновить список
        return;
      }
      var url = URL.createObjectURL(x.response), el = $('photoImg');
      el.onload = function () {
        fitPhoto(el);
        if (photoUrl) URL.revokeObjectURL(photoUrl);   // не копить картинки в памяти ТВ
        photoChanged(!photoCur || photoCur.path !== it.path);   // в папке одно фото — картинка не меняется
        photoUrl = url; photoCur = it; photoCount++; photoBusy = false;
        phMsg('');
      };
      el.onerror = function () { URL.revokeObjectURL(url); photoBusy = false; photoChanged(false); App.diag('фото', 'не открылось ' + it.name); };
      el.src = url;
    });
  }
  function photoTick() { withFreshList(photoNext); }

  function photoTimerRestart() {
    if (photoTimer) clearInterval(photoTimer);
    photoTimer = null;
    if (!photoFree && !photoPaused) photoTimer = setInterval(photoTick, photoSec * 1000);   // листаем сами или пауза — стоим
    photoSaver();
  }
  /* OLED: пока картинка стоит (пауза, «Листать», новое фото не пришло) — заставку ТВ не держим: кадр выгорит. */
  function photoStatic() { return Tv.OLED && (photoFree || photoPaused || !photoLive); }
  function photoSaver() { if (Tv.OLED && photoActive) screensaver(photoStatic()); }
  function photoChanged(yes) { photoLive = yes; photoSaver(); }

  function photoItemText(id) {
    if (id === 'order') return 'Порядок: ' + Photos.orderLabel(photoOrder);
    if (id === 'sec') return 'Смена: ' + Photos.intervalLabel(photoSec);
    return 'Листать вручную';
  }

  /* Обычный режим: ↑↓ — настройка (Порядок / Смена / Листать), OK — изменить её.
     «Листать»: OK — войти, слайд-шоу стоит, ↑ назад · ↓ вперёд, меню не прячется; OK — выйти.
     ⏯ на пульте — пауза/продолжение слайд-шоу. Уход из раздела сбрасывает «Листать» и паузу. */
  App.onSection('photo', {
    enter: function () {
      photoFree = false; photoPaused = false; photoActive = true; photoLive = false;
      screensaver(photoStatic());
      if (!photoListAt) loadPhotoList(); else withFreshList(photoNext);
      photoTimerRestart();
    },
    hints: function () {
      if (photoFree) return [{ text: 'Листать: ↑ назад · ↓ вперёд', key: '' }, { text: 'Выйти', key: 'OK', sel: true }];
      var h = [{ text: 'Настройка ' + (photoSel + 1) + '/' + PHOTO_ITEMS.length, key: '↑↓' },
               { text: photoItemText(PHOTO_ITEMS[photoSel]), key: 'OK', sel: true }];
      if (photoPaused) h.unshift({ text: 'Пауза', key: Tv.RESUME });
      return h;
    },
    updown: function (dir) {
      if (photoFree) {
        withFreshList(dir < 0 ? photoPrev : photoNext);   // таймер стоит — список (и ссылки превью) обновляем здесь
        return;
      }
      photoSel = (photoSel + dir + PHOTO_ITEMS.length) % PHOTO_ITEMS.length;
      App.hints();
    },
    /* Время и температура видны только вместе с меню. */
    menu: function (visible) { $('phOver').className = visible ? 'ph-over' : 'ph-over off'; },
    pinMenu: function () { return photoFree; },
    leave: function () {
      screensaver(true);
      photoFree = false; photoActive = false;
      if (photoTimer) { clearInterval(photoTimer); photoTimer = null; }
    },
    ok: function () {
      if (!photoCount) { if (!photoListBusy) { photoListAt = 0; loadPhotoList(); } return; }   // фото ещё нет — настройки не трогаем
      var id = PHOTO_ITEMS[photoSel];
      if (photoFree) photoFree = false;
      else if (id === 'free') photoFree = true;
      else if (id === 'sec') {
        photoSec = Photos.cycleInterval(photoSec);
        store('domtv.photoSec', photoSec);
      } else {
        photoOrder = Photos.ORDERS[(Photos.ORDERS.indexOf(photoOrder) + 1) % Photos.ORDERS.length];
        store('domtv.photoOrder', photoOrder);
        photoHist.cut();                         // «вперёд» по старой истории — уже не тот порядок
        if (photoOrder === 'seq') sequencer.from(photoHist.list[photoHist.pos] || photoCur);   // от текущего (или ещё грузящегося) фото
      }
      photoTimerRestart();
      App.hints();
    },
    /* how: 'toggle' — ⏯, 'play' — ▶ (продолжить), 'pause' — ⏸. В ручном режиме слайд-шоу и так стоит — кнопку не трогаем. */
    play: function (how) {
      if (photoFree) return;
      photoPaused = how === 'toggle' ? !photoPaused : how === 'pause';
      photoTimerRestart();
      App.hints();
    }
  });

  /* ---------- пульт ---------- */
  document.addEventListener('keydown', function (e) { onKey(e.keyCode); });
  function onKey(k) {
    if (Tv.Player.active) { if (k === KEY.BACK) stopPlayer(); return; }
    var v = inbox.view();
    if (v && v.kind === 'error') { if (k === KEY.OK || k === KEY.BACK) closeError(); return; }
    if (v && v.kind === 'item') { if (k === KEY.OK) bannerOk(); else if (k === KEY.BACK) bannerCancel(); return; }
    if (k === KEY.LEFT) step(-1);
    else if (k === KEY.RIGHT) step(1);
    else if (k === KEY.OK) {
      if (menuHidden()) { menuShow(); return; }            // первое OK только возвращает меню
      if (sections[cur] && sections[cur].ok) sections[cur].ok();
      menuShow();
    }
    else if ((k === KEY.UP || k === KEY.DOWN) && sections[cur] && sections[cur].updown) { sections[cur].updown(k === KEY.UP ? -1 : 1); menuShow(); }
    else if ((k === KEY.PLAY_PAUSE || k === KEY.PLAY || k === KEY.PAUSE) && sections[cur] && sections[cur].play) {
      sections[cur].play(k === KEY.PLAY ? 'play' : k === KEY.PAUSE ? 'pause' : 'toggle'); menuShow();
    }
    else if (k === KEY.BACK) { if (sections[cur] && sections[cur].leave) sections[cur].leave(); Tv.exit(); }
  }

  /* Указатель пульта (LG Magic Remote): щелчок по вкладке — открыть раздел, в другом месте — OK; колесо — ↑↓. */
  if (Tv.POINTER) {
    var wheelAt = 0;
    document.addEventListener('click', function (e) {
      var s = e.target && e.target.getAttribute ? e.target.getAttribute('data-s') : null;
      if (!s || Tv.Player.active || inbox.view() || menuHidden()) onKey(KEY.OK);
      else if (s === cur) menuShow();   // уже открытый раздел не перезапускаем
      else show(s);
    });
    document.addEventListener('wheel', function (e) {
      if (!e.deltaY || now() - wheelAt < 250) return;   // один щелчок колеса — один шаг
      wheelAt = now();
      onKey(e.deltaY < 0 ? KEY.UP : KEY.DOWN);
    });
  }

  /* Ушли в YouTube/браузер и вернулись — вернуть/снова отключить заставку, остановить плеер. */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (Tv.Player.active) stopPlayer();
      if (cur && sections[cur].leave) sections[cur].leave();
    } else if (cur && sections[cur].enter) { sections[cur].enter(); App.hints(); menuShow(); }   // enter мог сбросить режим раздела
  });

  /* ---------- старт ---------- */
  $('sndTopic').textContent = topic ? topic.substr(0, 12) + '…' : 'не задан';
  tickClock(); renderWeather(); renderRates(); renderHist(); renderLog(); applyHome(); fetchTomorrow();
  show('clock');
  fetchWeather(); fetchRates();
  setInterval(tickClock, 1000);
  setInterval(fetchWeather, 30 * 60 * 1000);
  setInterval(fetchRates, 60 * 60 * 1000);
  setInterval(fetchTomorrow, 60 * 60 * 1000);   // раз в час: сменилась дата — новый запрос, иначе только пересчёт отсчёта
  setInterval(burnShift, 5 * 60 * 1000);
  if (ORDER.indexOf('send') >= 0) { poll(); setInterval(poll, 10000); }   // «На ТВ» скрыт — канал не опрашиваем
})();
