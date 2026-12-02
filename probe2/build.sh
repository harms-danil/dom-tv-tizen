#!/bin/bash
# Проба Яндекс Диска на ТВ. Ключ берётся из ~/.config/dom-tv/yadisk-token и в вывод не печатается.
set -euo pipefail
TIZEN="$HOME/tizen-studio/tools/ide/bin/tizen"; SDB="$HOME/tizen-studio/tools/sdb"
SRC="$(cd "$(dirname "$0")" && pwd)"; KEY="$HOME/.config/dom-tv/yadisk-token"
BUILD="$(mktemp -d -t domprobe2)"
cp "$SRC"/config.xml "$SRC"/index.html "$SRC"/probe.js "$BUILD"/
T=""; [ -s "$KEY" ] && T="$(tr -d '[:space:]' < "$KEY")"
printf "var DOMTV_YADISK = '%s';\n" "$T" > "$BUILD/config.js"
"$TIZEN" package -t wgt -s tv-k5500 -- "$BUILD" >/dev/null
mv "$(ls "$BUILD"/*.wgt)" "$BUILD/Probe2.wgt"
"$SDB" connect 192.168.1.249:26101 >/dev/null
"$TIZEN" install -n Probe2.wgt -t UE32K5500 -- "$BUILD" | grep -E 'install (failed|completed)|Fail'
"$TIZEN" run -p DomProbe02.Probe2 -t UE32K5500 | tail -1
