#!/bin/bash
# Сборка, подпись, установка и запуск «Дом ТВ».
# Использование: ./build.sh [платформа]     tizen (по умолчанию) — Samsung UE32K5500, 192.168.1.249
#                                           webos — LG OLED55B8PLA, устройство ares «lg-b8»
#                TV_IP=1.2.3.4 ./build.sh tizen;  LG_DEVICE=имя ./build.sh webos
#                PACKAGE_ONLY=1 ./build.sh   — только собрать пакет, без ТВ
# Пакет = общие файлы из src/ + поверх них platform/<платформа>/ (манифест, js/tv.js);
# platform/<платформа>/head.html вставляется в index.html вместо <!--platform-->.
# Есть папка local/<платформа>/ (её нет в git) — она ложится сверху: js/local.js и video/ со своими роликами.
set -euo pipefail

PLATFORM="${1:-tizen}"
case "$PLATFORM" in
  tizen|webos) ;;
  *) echo "Неизвестная платформа: $PLATFORM (есть: tizen, webos)"; exit 1 ;;
esac

TIZEN="$HOME/tizen-studio/tools/ide/bin/tizen"
SDB="$HOME/tizen-studio/tools/sdb"
PROFILE="tv-k5500"
TV_IP="${TV_IP:-192.168.1.249}"
APP_ID="DomTvHome3.DomTV"
ROOT="$(cd "$(dirname "$0")" && pwd)"
SRC="$ROOT/src"
PLAT="$ROOT/platform/$PLATFORM"
TOPIC_FILE="$HOME/.config/dom-tv/topic"

# Секретное имя канала ntfy — вне исходников, создаётся один раз.
if [ ! -s "$TOPIC_FILE" ]; then
  mkdir -p "$(dirname "$TOPIC_FILE")"
  printf 'domtv-%s\n' "$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 24)" > "$TOPIC_FILE"
  chmod 600 "$TOPIC_FILE"
  echo "== создан канал ntfy: $TOPIC_FILE"
fi
TOPIC="$(tr -d '[:space:]' < "$TOPIC_FILE")"
[ "$PLATFORM" = webos ] && TOPIC=""   # на LG раздела «На ТВ» нет — имя канала в пакет не кладём

echo "== tests"
node --test "$ROOT/test/" >/dev/null 2>&1 || { echo "тесты не прошли: node --test $ROOT/test/"; exit 1; }

BUILD="$(mktemp -d -t domtv)"; OUT=""   # OUT="" — чтобы не взять чужую папку из окружения
trap '[ -n "${PACKAGE_ONLY:-}" ] || rm -rf "$BUILD" ${OUT:+"$OUT"}' EXIT   # во временных папках ключи и ролики — убираем и при сбое; с PACKAGE_ONLY=1 они остаются: там пакет
cp "$SRC"/index.html "$SRC"/style.css "$SRC"/icon.png "$BUILD"/
for w in "$SRC"/*.wav; do [ -f "$w" ] && cp "$w" "$BUILD"/; done   # звуки камина
mkdir -p "$BUILD/js"
cp "$SRC"/js/*.js "$BUILD/js/"
# Файлы платформы поверх общих; head.html — не файл пакета, а вставка в index.html.
rsync -a --exclude='.*' "$PLAT"/ "$BUILD"/   # без .DS_Store и прочих скрытых файлов
[ -d "$ROOT/local/$PLATFORM" ] && rsync -a --exclude='.*' "$ROOT/local/$PLATFORM"/ "$BUILD"/
python3 - "$BUILD" "$SRC" <<'PY'
import sys, os
b = sys.argv[1]; h = os.path.join(b, 'head.html'); i = os.path.join(b, 'index.html')
head = open(h).read() if os.path.exists(h) else ''
s = open(i).read()
assert '<!--platform-->' in s, 'в index.html нет <!--platform-->'
open(i, 'w').write(s.replace('<!--platform-->\n', head).replace('<!--platform-->', head))
if os.path.exists(h): os.remove(h)
# Видео камина: в пакет идут ровно те ролики, которые называют tv.js платформы и local.js, — свои (platform/<платформа>/video, local/) или общие (src/video).
import re, shutil
video = os.path.join(b, 'video'); os.makedirs(video, exist_ok=True)
want = set()
for n in ('tv.js', 'local.js'): want |= set(re.findall(r"'video/([^']+\.mp4)'", open(os.path.join(b, 'js', n), encoding='utf-8').read()))
for f in want - set(os.listdir(video)): shutil.copy(os.path.join(sys.argv[2], 'video', f), video)   # нет файла — сборка остановится
extra = sorted(set(os.listdir(video)) - want)
assert want, 'в tv.js не названо ни одного ролика'
assert not extra, 'лишние ролики в platform/*/video или local/*/video: %s' % extra
PY
printf "var DOMTV_TOPIC = '%s';\n" "$TOPIC" > "$BUILD/js/config.js"
# Ключ Яндекс Диска (доступ только к папке приложения) — тоже вне исходников; нет файла — раздел «Фото» так и напишет.
YADISK_FILE="$HOME/.config/dom-tv/yadisk-token"; YADISK=""
[ -s "$YADISK_FILE" ] && YADISK="$(tr -d '[:space:]' < "$YADISK_FILE")"
printf "var DOMTV_YADISK = '%s';\n" "$YADISK" >> "$BUILD/js/config.js"

echo "== package ($PLATFORM)"
if [ "$PLATFORM" = webos ]; then
  LG_DEVICE="${LG_DEVICE:-lg-b8}"
  LG_ID="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$PLAT/appinfo.json")"
  OUT="$(mktemp -d -t domtv)"
  ares-package --no-minify "$BUILD" -o "$OUT" >/dev/null
  IPK="$(ls "$OUT"/*.ipk)"
  [ -n "${PACKAGE_ONLY:-}" ] && { echo "== пакет: $IPK"; exit 0; }
  echo "== install on $LG_DEVICE"
  ares-install --device "$LG_DEVICE" "$IPK"
  echo "== run"
  ares-launch --device "$LG_DEVICE" "$LG_ID"
  exit 0
fi
"$TIZEN" package -t wgt -s "$PROFILE" -- "$BUILD" >/dev/null
WGT="$(ls "$BUILD"/*.wgt)"
mv "$WGT" "$BUILD/DomTV.wgt"          # ТВ не ставит файлы с пробелом в имени
[ -n "${PACKAGE_ONLY:-}" ] && { echo "== пакет: $BUILD/DomTV.wgt"; exit 0; }   # PACKAGE_ONLY=1 — без установки

echo "== connect $TV_IP"
"$SDB" connect "$TV_IP:26101"
TARGET="$("$SDB" devices | awk -v ip="$TV_IP" '$1 ~ ip {print $3; exit}')"
[ -n "$TARGET" ] || { echo "ТВ $TV_IP не подключён"; exit 1; }

echo "== install on $TARGET"
"$TIZEN" install -n DomTV.wgt -t "$TARGET" -- "$BUILD" | grep -E 'install (failed|completed)|Installed|Fail'

echo "== run"
"$TIZEN" run -p "$APP_ID" -t "$TARGET" | tail -1
