#!/bin/bash
# Сборка, подпись, установка и запуск TV Monitor на телевизоре.
# Использование: ./build.sh            (TV по умолчанию 192.168.1.249)
#                TV_IP=1.2.3.4 ./build.sh
set -euo pipefail

TIZEN="$HOME/tizen-studio/tools/ide/bin/tizen"
SDB="$HOME/tizen-studio/tools/sdb"
PROFILE="tv-k5500"
TV_IP="${TV_IP:-192.168.1.249}"
APP_ID="DomProbe01.Probe"
SRC="$(cd "$(dirname "$0")" && pwd)"

BUILD="$(mktemp -d -t domprobe)"
cp "$SRC"/config.xml "$SRC"/index.html "$SRC"/probe.js "$BUILD"/

echo "== package"
"$TIZEN" package -t wgt -s "$PROFILE" -- "$BUILD" >/dev/null
WGT="$(ls "$BUILD"/*.wgt)"
mv "$WGT" "$BUILD/Probe.wgt"          # ТВ не ставит файлы с пробелом в имени

echo "== connect $TV_IP"
"$SDB" connect "$TV_IP:26101"
TARGET="$("$SDB" devices | awk -v ip="$TV_IP" '$1 ~ ip {print $3; exit}')"
[ -n "$TARGET" ] || { echo "ТВ $TV_IP не подключён"; exit 1; }

echo "== install on $TARGET"
"$TIZEN" install -n Probe.wgt -t "$TARGET" -- "$BUILD" | grep -E 'install (failed|completed)|Installed|Fail'

echo "== run"
"$TIZEN" run -p "$APP_ID" -t "$TARGET" | tail -1
