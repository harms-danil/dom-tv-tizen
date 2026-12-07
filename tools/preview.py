#!/usr/bin/env python3
"""Просмотр «Дом ТВ» в браузере на Маке: http://localhost:8765/preview.html

Отдаёт src/, а поверх — файлы platform/<платформа>/ (как build.sh): js/tv.js нужной платформы.
Вставку head.html не делает — в браузере API телевизора всё равно нет.
Использование: python3 tools/preview.py [порт] [платформа]   (8765, tizen; переменная PORT важнее)
"""
import functools, http.server, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get('PORT') or (sys.argv[1] if len(sys.argv) > 1 else 8765))   # PORT — если порт назначает среда
PLAT = os.path.join(ROOT, 'platform', sys.argv[2] if len(sys.argv) > 2 else 'tizen')
SRC = os.path.join(ROOT, 'src')


class Handler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        p = super().translate_path(path)          # путь внутри SRC (directory=SRC)
        rel = os.path.relpath(p, SRC)
        over = os.path.join(PLAT, rel)
        return over if not rel.startswith('..') and os.path.isfile(over) else p


print('preview: http://localhost:%d/preview.html (%s)' % (PORT, os.path.basename(PLAT)), flush=True)
http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Handler, directory=SRC)).serve_forever()
