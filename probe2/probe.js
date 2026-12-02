/* DomProbe2 — ES5. Токен никогда не выводится на экран. */
(function () {
  'use strict';
  var API = 'https://cloud-api.yandex.net/v1/disk';
  var TOKEN = typeof DOMTV_YADISK !== 'undefined' ? DOMTV_YADISK : '';
  var cells = {};
  function row(k, label) {
    var tr = document.createElement('tr'); tr.innerHTML = '<td class="k"></td><td class="wait">…</td>';
    tr.firstChild.textContent = label; document.getElementById('t').appendChild(tr); cells[k] = tr.lastChild;
  }
  function set(k, cls, text) { cells[k].className = cls; cells[k].textContent = text; }
  function req(url, type, cb) {
    var x = new XMLHttpRequest(), done = false, t0 = new Date().getTime();
    var timer = setTimeout(function () { if (!done) { done = true; try { x.abort(); } catch (e) {} cb('таймаут 15 с', 0, null, 0); } }, 15000);
    x.onreadystatechange = function () {
      if (x.readyState !== 4 || done) return; done = true; clearTimeout(timer);
      cb(null, x.status, x, new Date().getTime() - t0);
    };
    try {
      x.open('GET', url, true);
      if (type) x.responseType = type;
      x.setRequestHeader('Authorization', 'OAuth ' + TOKEN);
      x.send();
    } catch (e) { done = true; clearTimeout(timer); cb('исключение ' + e.name + ' ' + e.message, 0, null, 0); }
  }
  row('key', 'ключ в сборке'); row('list', 'список app:/'); row('blob', 'A: превью → blob → objectURL');
  row('img', 'A: картинка отрисовалась'); row('dl', 'Б: ссылка /resources/download'); row('imgb', 'Б: картинка отрисовалась');
  row('api', 'URL.createObjectURL / responseType blob');
  set('api', 'ok', (typeof URL !== 'undefined' && URL.createObjectURL ? 'URL.createObjectURL есть' : 'createObjectURL НЕТ') +
    ' · ' + (typeof Blob !== 'undefined' ? 'Blob есть' : 'Blob НЕТ'));
  if (!TOKEN) { set('key', 'bad', 'нет — положите ключ в ~/.config/dom-tv/yadisk-token и пересоберите'); return; }
  set('key', 'ok', 'есть (' + TOKEN.length + ' символов)');

  var fields = '_embedded.items.name,_embedded.items.path,_embedded.items.media_type,_embedded.items.preview,_embedded.items.mime_type';
  req(API + '/resources?path=' + encodeURIComponent('app:/') + '&limit=1000&preview_size=1920x1080&preview_crop=false&fields=' + fields, null,
    function (err, st, x, ms) {
      if (err || st !== 200) { set('list', 'bad', (err || 'HTTP ' + st) + (x ? ' ' + String(x.responseText).substr(0, 120) : '')); return; }
      var j; try { j = JSON.parse(x.responseText); } catch (e) { set('list', 'bad', 'не JSON'); return; }
      var items = (j._embedded && j._embedded.items) || [], imgs = [];
      for (var i = 0; i < items.length; i++) if (items[i].media_type === 'image') imgs.push(items[i]);
      set('list', imgs.length ? 'ok' : 'bad', st + ' за ' + ms + ' мс · всего ' + items.length + ', картинок ' + imgs.length +
        (imgs.length ? ' · первая: ' + imgs[0].name + ' (' + imgs[0].mime_type + ')' : ''));
      if (!imgs.length) return;
      var it = imgs[0];
      if (!it.preview) set('blob', 'bad', 'у файла нет preview');
      else req(it.preview, 'blob', function (err2, st2, x2, ms2) {
        if (err2 || st2 !== 200) { set('blob', 'bad', err2 || 'HTTP ' + st2); return; }
        var b = x2.response;
        set('blob', b ? 'ok' : 'bad', st2 + ' за ' + ms2 + ' мс · ' + (b ? (b.size + ' байт, ' + b.type) : 'response пустой'));
        try {
          var u = URL.createObjectURL(b), im = document.getElementById('imgA');
          im.onload = function () { set('img', 'ok', 'да, ' + im.naturalWidth + '×' + im.naturalHeight); };
          im.onerror = function () { set('img', 'bad', 'onerror — не отрисовалась'); };
          im.src = u;
        } catch (e) { set('img', 'bad', 'исключение ' + e.name + ' ' + e.message); }
      });
      req(API + '/resources/download?path=' + encodeURIComponent(it.path), null, function (err3, st3, x3) {
        if (err3 || st3 !== 200) { set('dl', 'bad', err3 || 'HTTP ' + st3); return; }
        var href; try { href = JSON.parse(x3.responseText).href; } catch (e) {}
        if (!href) { set('dl', 'bad', 'нет href'); return; }
        set('dl', 'ok', 'href получен');
        var im2 = document.getElementById('imgB');
        im2.onload = function () { set('imgb', 'ok', 'да, ' + im2.naturalWidth + '×' + im2.naturalHeight); };
        im2.onerror = function () { set('imgb', 'bad', 'onerror (формат ' + it.mime_type + ' ТВ не открыл?)'); };
        im2.src = href;
      });
    });
  document.addEventListener('keydown', function (e) { if (e.keyCode === 10009) { try { tizen.application.getCurrentApplication().exit(); } catch (x) {} } });
})();
