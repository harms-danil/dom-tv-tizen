#!/usr/bin/env python3
"""Просмотр «Дом ТВ» в браузере на Маке: http://localhost:8765/preview.html

Отдаёт src/, а поверх — файлы platform/<платформа>/ и local/<платформа>/ (как build.sh): js/tv.js нужной платформы, свои ролики.
Вставку head.html не делает — в браузере API телевизора всё равно нет.
Использование: python3 tools/preview.py [порт] [платформа]   (8765, tizen; переменная PORT важнее)
"""
import functools, http.server, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get('PORT') or (sys.argv[1] if len(sys.argv) > 1 else 8765))   # PORT — если порт назначает среда
NAME = sys.argv[2] if len(sys.argv) > 2 else 'tizen'
OVER = [os.path.join(ROOT, d, NAME) for d in ('local', 'platform')]   # кто первый, тот главнее
SRC = os.path.join(ROOT, 'src')


class Handler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        p = super().translate_path(path)          # путь внутри SRC (directory=SRC)
        rel = os.path.relpath(p, SRC)
        if rel.startswith('..'): return p
        return next((f for f in (os.path.join(d, rel) for d in OVER) if os.path.isfile(f)), p)


print('preview: http://localhost:%d/preview.html (%s)' % (PORT, NAME), flush=True)
http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Handler, directory=SRC)).serve_forever()
