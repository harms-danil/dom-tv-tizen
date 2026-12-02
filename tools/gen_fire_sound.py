#!/usr/bin/env python3
"""Синтез «шума костра» для режима «Камин» — без чужих записей и лицензий.

Слои: низкий гул (коричневый шум, медленно «дышит»), тихое шипение,
частые мелкие потрескивания и редкие щелчки поленьев. Петля бесшовная:
хвост перетекает в начало.

    python3 tools/gen_fire_sound.py src/fire.wav [секунды] [seed]
"""
import math
import random
import struct
import sys
import wave

RATE = 22050


def generate(seconds=24.0, seed=307):
    rnd = random.Random(seed)
    fade = int(RATE * 1.5)
    n = int(RATE * seconds)
    total = n + fade
    out = [0.0] * total

    # 1) гул: коричневый шум с утечкой + медленная модуляция громкости
    b = 0.0
    lp = 0.0
    for i in range(total):
        b = 0.995 * b + rnd.uniform(-1, 1) * 0.06
        lp += 0.08 * (b - lp)
        breath = 0.75 + 0.25 * math.sin(2 * math.pi * i / RATE / 5.3) * math.sin(2 * math.pi * i / RATE / 2.1 + 1.0)
        out[i] += lp * 0.55 * breath

    # 2) шипение: высокочастотный шум, очень тихо
    prev = 0.0
    for i in range(total):
        w = rnd.uniform(-1, 1)
        out[i] += (w - prev) * 0.012
        prev = w

    # 3) потрескивания (часто, тихо) и 4) щелчки поленьев (редко, громче, с «толчком»)
    def burst(at, amp, tau_ms, thump):
        tau = RATE * tau_ms / 1000.0
        length = int(tau * 6)
        last = 0.0
        for k in range(length):
            j = at + k
            if j >= total:
                break
            env = math.exp(-k / tau)
            w = rnd.uniform(-1, 1)
            hp = w - last  # грубый ВЧ-фильтр — сухой щелчок
            last = w
            out[j] += amp * env * (hp * 0.6 + w * 0.4)
            if thump:
                out[j] += amp * 0.5 * env * math.sin(2 * math.pi * 90 * k / RATE)

    t = 0
    while t < total:
        t += int(rnd.expovariate(7.0) * RATE)  # ~7 потрескиваний в секунду
        burst(t, rnd.uniform(0.03, 0.16), rnd.uniform(0.6, 3.0), False)
        if rnd.random() < 0.06:  # иногда серия
            for _ in range(rnd.randint(2, 5)):
                t += int(rnd.uniform(0.01, 0.05) * RATE)
                burst(t, rnd.uniform(0.05, 0.2), rnd.uniform(0.5, 2.0), False)
    t = 0
    while t < total:
        t += int(rnd.expovariate(0.35) * RATE)  # щелчок примерно раз в 3 с
        burst(t, rnd.uniform(0.3, 0.55), rnd.uniform(5, 12), True)

    # бесшовная петля: хвост (fade) плавно перетекает в начало
    for k in range(fade):
        a = k / fade
        out[k] = out[k] * a + out[n + k] * (1 - a)
    out = out[:n]

    peak = max(abs(v) for v in out) or 1.0
    return [v / peak * 0.7 for v in out]


def write_wav(path, samples):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, s)) * 32767)) for s in samples))


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else "fire.wav"
    secs = float(sys.argv[2]) if len(sys.argv) > 2 else 24.0
    seed = int(sys.argv[3]) if len(sys.argv) > 3 else 307
    write_wav(path, generate(secs, seed))
    print("готово:", path)
