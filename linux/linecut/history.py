"""Descripción en español de cada cambio del historial (compara dos instantáneas del documento)."""
import json

TYPE = {"video": "video", "image": "imagen", "audio": "audio", "text": "texto", "sticker": "sticker", "effect": "efecto"}


def _clips(d):
    return {c["id"]: c for t in d.get("tracks", []) for c in t.get("clips", [])}


def _same(a, b):
    return json.dumps(a, sort_keys=True, default=str) == json.dumps(b, sort_keys=True, default=str)


def describe_change(prev, nxt):
    if prev is None:
        return "Estado inicial"
    a, b = _clips(prev), _clips(nxt)
    added = [i for i in b if i not in a]
    removed = [i for i in a if i not in b]
    if added and removed:
        return "Reemplazar clips" if len(added) > 1 else "Reemplazar clip"
    if len(added) >= 2 and all(b[i].get("type") == "text" and b[i].get("words") for i in added):
        return "Generar subtítulos"
    if added:
        c = b[added[0]]
        if len(added) == 1 and any(o.get("mediaId") and o.get("mediaId") == c.get("mediaId")
                                   and abs(o["start"] + o["duration"] - c["start"]) < 0.02 for o in b.values() if o["id"] != c["id"]):
            return "Dividir clip"
        return f"Añadir {len(added)} clips" if len(added) > 1 else f"Añadir {TYPE.get(c.get('type'), 'clip')}"
    if removed:
        return f"Eliminar {len(removed)} clips" if len(removed) > 1 else f"Eliminar {TYPE.get(a[removed[0]].get('type'), 'clip')}"
    d = len(nxt.get("tracks", [])) - len(prev.get("tracks", []))
    if d > 0:
        return "Añadir pista"
    if d < 0:
        return "Eliminar pista"
    changed = [i for i in b if not _same(a.get(i), b[i])]
    if changed:
        o, c = a[changed[0]], b[changed[0]]
        k = lambda f: not _same(o.get(f), c.get(f))
        if len(changed) > 1 and all(b[i].get("words") for i in changed):
            return "Cambiar estilo de subtítulos"
        for f, label in (("keyframes", "Fotogramas clave"), ("fx", "Efecto"), ("effects", "Efecto"),
                         ("transitionIn", "Transición"), ("transitionOut", "Transición"),
                         ("transform", "Transformar (posición, escala, giro)"), ("color", "Corrección de color"),
                         ("crop", "Recortar encuadre"), ("audio", "Audio del clip"), ("speed", "Velocidad"),
                         ("reverse", "Velocidad"), ("text", "Editar texto"), ("style", "Editar texto"),
                         ("duration", "Recortar clip"), ("trimStart", "Recortar clip")):
            if k(f):
                return label
        if k("start"):
            return "Mover clips" if len(changed) > 1 else "Mover clip"
        return "Editar propiedades"
    for f, label in (("name", "Ajustes del proyecto"), ("ratio", "Ajustes del proyecto"), ("res", "Ajustes del proyecto"),
                     ("fps", "Ajustes del proyecto"), ("markers", "Marcadores")):
        if not _same(prev.get(f), nxt.get(f)):
            return label
    return "Pistas (orden, silencio, bloqueo)"
