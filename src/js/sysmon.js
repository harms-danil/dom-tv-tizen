/* «Монитор»: оценка состояния ТВ по памяти и приложениям (перенесено из tv-monitor). ES5. */
(function (root) {
  'use strict';
  var M = {};

  /* Системные службы Samsung/Tizen — их не закрыть, «лишними» не считаем. */
  M.isSystem = function (id) {
    return /^(org\.(tizen|volt)\.|com\.samsung\.|com\.tizen\.)/.test(id) || id.indexOf('.') === -1;
  };

  M.fmtBytes = function (b) {
    var u = ['Б', 'КБ', 'МБ', 'ГБ'], i = 0;
    while (b >= 1024 && i < 3) { b /= 1024; i++; }
    return (i > 0 && b < 10 ? b.toFixed(1) : Math.round(b)) + ' ' + u[i];
  };

  function up(cur, next) { var o = { good: 0, warning: 1, critical: 2 }; return o[next] > o[cur] ? next : cur; }

  /* s = {ramFree: доля 0..1|null, stFree: доля|null, userApps: число|null} → {level, label, tips[]} */
  M.advice = function (s) {
    var level = 'good', tips = [];
    if (s.ramFree !== null && s.ramFree < 0.08) { level = 'critical'; tips.push('Оперативной памяти почти не осталось — выключите телевизор из розетки на минуту, это освободит её полностью.'); }
    else if (s.ramFree !== null && s.ramFree < 0.15) { level = up(level, 'warning'); tips.push('Свободной оперативной памяти мало. Закройте лишние приложения или перезагрузите ТВ по питанию.'); }
    if (s.stFree !== null && s.stFree < 0.05) { level = 'critical'; tips.push('Внутренняя память почти заполнена — удалите неиспользуемые приложения (Apps → шестерёнка → Удалить).'); }
    else if (s.stFree !== null && s.stFree < 0.12) { level = up(level, 'warning'); tips.push('Внутренней памяти мало. Удалите ненужные приложения; не поможет — «Сброс Smart Hub» в Самодиагностике.'); }
    if (s.userApps && s.userApps > 3) tips.push('Открыто ваших приложений: ' + s.userApps + '. Долгое удержание BACK в приложении закрывает его полностью.');
    if (!tips.length) tips.push('Всё в норме. Если ТВ всё же тормозит — выключите его из розетки на минуту: кнопка на пульте лишь переводит в режим ожидания.');
    return { level: level, label: { good: 'В норме', warning: 'Есть замечания', critical: 'Нужно вмешательство' }[level], tips: tips };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.SysMon = M;
})(this);
