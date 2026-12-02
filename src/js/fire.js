/* Огонь для режима «Камин»: классический алгоритм пламени (как в Doom PSX).
   Работает с сеткой «жара» 0..36 и непрозрачной палитрой — canvas на Tizen 2.4 прозрачность не умеет. ES5. */
(function (root) {
  'use strict';
  var M = {};
  var MAX = 36;
  var STOPS = [[0, 0, 0], [31, 7, 7], [71, 15, 7], [103, 31, 7], [143, 39, 7], [175, 63, 7], [199, 71, 7],
    [223, 87, 7], [231, 111, 15], [239, 135, 23], [247, 163, 39], [251, 191, 63], [253, 215, 105],
    [255, 236, 170], [255, 255, 255]];

  M.palette = function () {
    var p = [], last = STOPS.length - 1;
    for (var i = 0; i <= MAX; i++) {
      var t = i / MAX * last, a = Math.floor(t), b = Math.min(a + 1, last), f = t - a, c = [];
      for (var k = 0; k < 3; k++) c.push(Math.round(STOPS[a][k] + (STOPS[b][k] - STOPS[a][k]) * f));
      p.push(c);
    }
    return p;
  };

  /* cool — вероятность лишнего остывания за шаг: больше → пламя ниже. */
  M.create = function (w, h) { return { w: w, h: h, px: new Uint8Array(w * h), cool: 0.3, spread: 0.42, soft: 2 }; };

  /* Нижняя строка — «угли»: горячо под поленьями (spread — доля ширины от центра), края холодные. */
  M.seed = function (f, intensity, rnd, t) {
    var w = f.w, base = (f.h - 1) * w, half = w / 2;
    for (var x = 0; x < w; x++) {
      var d = Math.abs(x + 0.5 - half) / half;
      var v = 0;
      if (d < f.spread) {
        // t задан → «языки»: жар источника плавает по ширине (0.65..1), каждый язык живёт своей жизнью
        var tongue = 1;
        if (t !== undefined) tongue = 0.825 + 0.175 * Math.sin(x * 0.31 + t * 0.09) * Math.sin(x * 0.13 - t * 0.05 + 1.7);
        v = Math.max(0, Math.round(MAX * intensity * tongue) - Math.floor(rnd() * 3) - (d > f.spread - 0.1 ? 6 : 0));
      }
      f.px[base + x] = v;
    }
  };

  /* Один шаг: каждая клетка поднимается на строку вверх со случайным сдвигом вбок и остывает. */
  M.step = function (f, rnd) {
    var w = f.w, h = f.h, px = f.px, cool = f.cool;
    for (var x = 0; x < w; x++) {
      for (var y = 1; y < h; y++) {
        var src = y * w + x, v = px[src], up = (y - 1) * w;
        if (v === 0) { px[up + x] = 0; continue; }
        var r = Math.floor(rnd() * 4) & 3;
        var nx = x - r + 1;
        if (nx < 0) nx = 0; else if (nx >= w) nx = w - 1;
        var hcool = cool * (1 + 1.2 * (h - 1 - y) / h); // выше → быстрее остывает
        var nv = v - (r & 1) - (rnd() < hcool ? 1 : 0);
        px[up + nx] = nv > 0 ? nv : 0;
      }
    }
  };

  /* Размытие карты жара: soft проходов «крест» (центр ×4 + 4 соседа) / 8.
     Убирает «соль с перцем» алгоритма — языки пламени становятся плавными. На краях берётся своё значение. */
  function smooth(f) {
    var w = f.w, h = f.h, n = w * h, a = f.px;
    if (!f.bufA || f.bufA.length !== n) { f.bufA = new Uint8Array(n); f.bufB = new Uint8Array(n); }
    var src = a, dst = f.bufA;
    for (var pass = 0; pass < f.soft; pass++) {
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var i = y * w + x, c = src[i];
          var l = x > 0 ? src[i - 1] : c, r = x < w - 1 ? src[i + 1] : c;
          var u = y > 0 ? src[i - w] : c, d = y < h - 1 ? src[i + w] : c;
          dst[i] = (c * 4 + l + r + u + d + 4) >> 3;
        }
      }
      src = dst; dst = dst === f.bufA ? f.bufB : f.bufA;
    }
    return src;
  }

  M.render = function (f, data, pal) {
    var px = f.soft > 0 ? smooth(f) : f.px, n = px.length;
    for (var i = 0, j = 0; i < n; i++, j += 4) {
      var c = pal[px[i]];
      data[j] = c[0]; data[j + 1] = c[1]; data[j + 2] = c[2]; data[j + 3] = 255;
    }
  };

  /* Искры: точки, взлетающие от основания огня, с покачиванием, гаснут за ~1–2 с.
     Координаты — в клетках сетки огня (w×h); update(rnd) — один кадр. */
  M.sparks = function (w, h) {
    var S = { list: [], max: 14, w: w, h: h };
    S.update = function (rnd) {
      if (S.list.length < S.max && rnd() < 0.18) {
        S.list.push({ x: w * (0.35 + 0.3 * rnd()), y: h - 4 - 3 * rnd(), vx: (rnd() - 0.5) * 0.3,
          vy: -(0.6 + 0.6 * rnd()), life: 1 });
      }
      for (var i = S.list.length - 1; i >= 0; i--) {
        var p = S.list[i];
        p.x += p.vx + (rnd() - 0.5) * 0.4;
        p.y += p.vy;
        p.life -= 0.02 + 0.02 * rnd();
        if (p.life <= 0 || p.y < 0) S.list.splice(i, 1);
      }
    };
    return S;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.Fire = M;
})(this);
