# Фоторамка «Дом ТВ» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (выбран владельцем ранее: inline). Steps use `- [ ]`.

**Goal:** Раздел «Фото» в «Дом ТВ»: слайд-шоу из папки приложения на Яндекс Диске.
**Architecture:** чистая логика (разбор списка Диска, перемешивание без повторов) — `src/js/photos.js` с тестами `node --test`; сеть/blob/DOM — в `app.js`/`tv.js`, проверка на ТВ по фото.
**Tech Stack:** как у «Дом ТВ» (ES5, Tizen 2.4), Яндекс Диск REST API `cloud-api.yandex.net/v1/disk`.
**Spec:** `~/monjaro_dev/dom-tv-tizen/docs/2026-12-02-photo-frame-design.md`

## Global Constraints
- ES5, без CSS-переменных; ID приложения `DomTvHome3.DomTV` не менять (кэш иконок ленты).
- Токен: `~/.config/dom-tv/yadisk-token`, в сборку как `var DOMTV_YADISK = '…';` в `js/config.js`; в исходники/логи/вывод не попадает.
- API: `GET /v1/disk/resources?path=app:/&limit=1000&fields=_embedded.items.name,_embedded.items.path,_embedded.items.media_type,_embedded.items.preview,_embedded.items.mime_type&preview_size=XXL&preview_crop=false`, заголовок `Authorization: OAuth <token>`.
- Смена фото 15 000 мс; обновление списка 30 мин; при ошибке списка — повтор через 2 мин.

## Review Focus
1. Папка пустая или нет картинок — понятная надпись, не чёрный экран.
2. Токен отозван/неверный (401) — надпись «ключ Диска не принят», без цикла запросов чаще раза в 2 мин.
3. Одно фото в папке — показывать его, без вечной перезагрузки.
4. Утечка памяти от object URL — `URL.revokeObjectURL` предыдущего кадра.
5. Не-картинки в папке (видео, pdf) — пропускаются.

### Task 1: Проба на ТВ (одноразовая)
- [ ] probe2/: XHR списка `app:/` с токеном → статус, число картинок; затем первая картинка: XHR blob превью → `createObjectURL` → `<img>`; запасной — `/resources/download?path=…` → `href` → `<img src>`. Результаты строками на экране.
- [ ] Владелец: ключ получен, в папке ≥ 2 фото (одно HEIC с iPhone). Фото экрана пробы → «Результаты пробы» ниже. Если blob не работает — ruling на запасной путь.

### Task 2: `photos.js` (TDD)
- `Photos.parseList(json): [{name, path, preview}]` — только `media_type==='image'` с `preview`; невалидный JSON → `null` (отличать от пустого списка `[]`).
- `Photos.Shuffler(items, rnd)` → `.next(): item|null` — случайный порядок без повторов до конца круга; новый круг перемешивается заново и не начинается с последнего показанного (если элементов > 1); `.update(items)` — заменить список, сохраняя уже показанные в этом круге.
- Тесты: фильтр не-картинок; null на мусоре; круг из N без повторов; 1 элемент — всегда он; пустой — null; первый нового круга ≠ последний старого.

### Task 3: Раздел «Фото»
- index.html: секция `s-photo` (img на весь экран, оверлей время+температура, строка состояния), вкладка «Фото».
- app.js: загрузка списка по ключу, Shuffler, показ кадра раз в 15 с (blob + revoke), OK — следующий, enter/leave — заставка выкл/вкл, оверлей сдвигается burnOffset; состояния: нет ключа / 401 / пусто / ошибка сети.
- build.sh: `DOMTV_YADISK` в config.js, если файл ключа есть (иначе пустая строка).

### Task 4: Проверка на ТВ
- Фото слайд-шоу; вертикальное фото целиком; оверлей; OK листает; пустая папка → надпись.

## Результаты пробы
2026-12-02, фото экрана: ключ принят; список `app:/` 200 за 1,3 с — 14 картинок (JPEG); A: превью → blob 200 за 0,5 с, 424 КБ, `createObjectURL` + `<img>` 1280×960 — работает; Б: `/resources/download` href → `<img>` 1280×960 — работает. **Выбран способ A** (подходит и для HEIC). Превью Диск отдаёт не больше 1280 px по ширине при запросе 1920×1080 — принимается.
