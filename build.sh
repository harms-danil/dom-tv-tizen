#!/bin/bash
# Сборка, подпись, установка и запуск «Дом ТВ».
# Использование: ./build.sh            (TV по умолчанию 192.168.1.249)
#                TV_IP=1.2.3.4 ./build.sh
set -euo pipefail

TIZEN="$HOME/tizen-studio/tools/ide/bin/tizen"
SDB="$HOME/tizen-studio/tools/sdb"
PROFILE="tv-k5500"
TV_IP="${TV_IP:-192.168.1.249}"
APP_ID="DomTvHome3.DomTV"
ROOT="$(cd "$(dirname "$0")" && pwd)"
SRC="$ROOT/src"
TOPIC_FILE="$HOME/.config/dom-tv/topic"

# Секретное имя канала ntfy — вне исходников, создаётся один раз.
if [ ! -s "$TOPIC_FILE" ]; then
  mkdir -p "$(dirname "$TOPIC_FILE")"
  printf 'domtv-%s\n' "$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 24)" > "$TOPIC_FILE"
  chmod 600 "$TOPIC_FILE"
  echo "== создан канал ntfy: $TOPIC_FILE"
fi
TOPIC="$(tr -d '[:space:]' < "$TOPIC_FILE")"

echo "== tests"
node --test "$ROOT/test/" >/dev/null 2>&1 || { echo "тесты не прошли: node --test $ROOT/test/"; exit 1; }

BUILD="$(mktemp -d -t domtv)"
cp "$SRC"/config.xml "$SRC"/index.html "$SRC"/style.css "$SRC"/icon.png "$BUILD"/
for w in "$SRC"/*.wav; do [ -f "$w" ] && cp "$w" "$BUILD"/; done   # звуки камина
mkdir -p "$BUILD/video"; for v in "$SRC"/video/*.mp4; do [ -f "$v" ] && cp "$v" "$BUILD/video/"; done   # видео камина
mkdir -p "$BUILD/js"
cp "$SRC"/js/*.js "$BUILD/js/"
printf "var DOMTV_TOPIC = '%s';\n" "$TOPIC" > "$BUILD/js/config.js"
# Ключ Яндекс Диска (доступ только к папке приложения) — тоже вне исходников; нет файла — раздел «Фото» так и напишет.
YADISK_FILE="$HOME/.config/dom-tv/yadisk-token"; YADISK=""
[ -s "$YADISK_FILE" ] && YADISK="$(tr -d '[:space:]' < "$YADISK_FILE")"
printf "var DOMTV_YADISK = '%s';\n" "$YADISK" >> "$BUILD/js/config.js"

echo "== package"
"$TIZEN" package -t wgt -s "$PROFILE" -- "$BUILD" >/dev/null
WGT="$(ls "$BUILD"/*.wgt)"
mv "$WGT" "$BUILD/DomTV.wgt"          # ТВ не ставит файлы с пробелом в имени

echo "== connect $TV_IP"
"$SDB" connect "$TV_IP:26101"
TARGET="$("$SDB" devices | awk -v ip="$TV_IP" '$1 ~ ip {print $3; exit}')"
[ -n "$TARGET" ] || { echo "ТВ $TV_IP не подключён"; exit 1; }

echo "== install on $TARGET"
"$TIZEN" install -n DomTV.wgt -t "$TARGET" -- "$BUILD" | grep -E 'install (failed|completed)|Installed|Fail'

echo "== run"
"$TIZEN" run -p "$APP_ID" -t "$TARGET" | tail -1
