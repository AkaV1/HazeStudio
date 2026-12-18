"""Rampas de velocidad: curva de puntos (t en 0..1 de la fuente, v = multiplicador) interpolada en escala logarítmica."""
import math

PRESETS = {
    "Cámara lenta al centro": [(0, 1), (0.3, 1), (0.5, 0.25), (0.7, 1), (1, 1)],
    "Frenazo": [(0, 2.5), (0.55, 2), (0.8, 0.4), (1, 0.25)],
    "Aceleración": [(0, 0.4), (0.5, 1), (1, 3)],
    "Impulso (rápido, lento, rápido)": [(0, 3), (0.25, 3), (0.4, 0.3), (0.6, 0.3), (0.75, 3), (1, 3)],
    "Pulso": [(0, 1), (0.2, 0.3), (0.4, 1), (0.6, 0.3), (0.8, 1), (1, 0.5)],
}


def speed_at(points, u):
    p = sorted(points, key=lambda a: a[0])
    if u <= p[0][0]:
        return p[0][1]
    for i in range(1, len(p)):
        if u <= p[i][0]:
            k = (u - p[i - 1][0]) / max(1e-6, p[i][0] - p[i - 1][0])
            return math.exp(math.log(p[i - 1][1]) * (1 - k) + math.log(p[i][1]) * k)
    return p[-1][1]


def resulting_duration(clip, points):
    S = clip["duration"] * clip["speed"]
    return sum(S / 32 / (clip["speed"] * speed_at(points, (i + 0.5) / 32)) for i in range(32))
