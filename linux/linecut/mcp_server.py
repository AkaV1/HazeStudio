"""Servidor MCP (stdio) para controlar Haze Studio desde agentes de IA: `LineCut --mcp`.

Trabaja sobre los mismos proyectos que la app (carpeta de datos del usuario) y no abre ventanas.
Protocolo: JSON-RPC 2.0, un mensaje por línea (MCP 2024-11-05).
"""
from __future__ import annotations

import json
import sys
import tempfile
import traceback
from pathlib import Path

from . import storage
from .model import Document, clip_end, media_clip, new_project, text_clip

VERSION = "1.0"


def _doc(pid: str) -> Document:
    return storage.load(pid)


def _summary(doc: Document) -> dict:
    d = doc.data
    return {
        "id": d["id"], "name": d["name"], "ratio": d.get("ratio"), "fps": d["fps"],
        "media": {k: {"name": m["name"], "kind": m["kind"], "duration": round(m["duration"], 2)} for k, m in d["media"].items()},
        "tracks": [{"id": t["id"], "kind": t["kind"], "name": t["name"],
                    "clips": [{"id": c["id"], "type": c["type"], "name": c.get("name"), "start": round(c["start"], 3),
                               "duration": round(c["duration"], 3), "text": c.get("text")} for c in t["clips"]]} for t in d["tracks"]],
    }


def _find(doc: Document, cid: str) -> dict:
    for t in doc.data["tracks"]:
        for c in t["clips"]:
            if c["id"] == cid:
                return c
    raise ValueError(f"No existe el clip {cid}")


def t_list_projects(a):
    return [{"id": p["id"], "name": p["name"]} for p in storage.list_projects()]


def t_create_project(a):
    doc = Document(new_project(a.get("name", "Proyecto MCP"), a.get("ratio", "16:9")))
    storage.create(doc)
    return _summary(doc)


def t_get_project(a):
    return _summary(_doc(a["project"]))


def t_import_media(a):
    doc = _doc(a["project"])
    item = storage.import_media(doc, a["path"])
    storage.save(doc)
    return {"media_id": item["id"], "kind": item["kind"], "duration": item["duration"]}


def t_add_clip(a):
    doc = _doc(a["project"])
    m = doc.data["media"][a["media_id"]]
    start = a.get("start")
    if start is None:
        start = max([clip_end(c) for t in doc.data["tracks"] for c in t["clips"] if t["kind"] != "text"] + [0.0])
    cid = doc.insert_clip(media_clip(m, float(start)))
    storage.save(doc)
    return {"clip_id": cid}


def t_add_text(a):
    doc = _doc(a["project"])
    c = text_clip(None, float(a.get("start", 0)))
    c["text"] = a["text"]
    c["duration"] = float(a.get("duration", 3))
    cid = doc.insert_clip(c)
    storage.save(doc)
    return {"clip_id": cid}


def t_split_clip(a):
    doc = _doc(a["project"])
    doc.split_clip(a["clip_id"], float(a["time"]))
    storage.save(doc)
    return _summary(doc)


def t_delete_clip(a):
    doc = _doc(a["project"])
    doc.delete_clip(a["clip_id"])
    storage.save(doc)
    return _summary(doc)


def t_set_clip(a):
    """Cambia propiedades: volume (0-200), speed (0.25-4), start, duration, x, y, scale, rotation, opacity."""
    doc = _doc(a["project"])
    cid = a["clip_id"]
    _find(doc, cid)
    if "volume" in a:
        doc.patch_group(cid, "audio", {"volume": float(a["volume"])})
    tf = {k: float(a[k]) for k in ("x", "y", "scale", "rotation", "opacity") if k in a}
    if tf:
        doc.patch_group(cid, "transform", tf)
    top = {k: float(a[k]) for k in ("start", "duration", "speed") if k in a}
    if top:
        doc.patch_clip(cid, lambda c: c.update(top))
    storage.save(doc)
    return _summary(doc)


def t_add_subtitles(a):
    """Subtítulos con el estilo indicado. Con `text` se reparten en el tiempo; sin él, se transcribe la voz (faster-whisper)."""
    from . import asr
    from .subtitles import SUB_STYLES, words_from_text
    doc = _doc(a["project"])
    style = a.get("style", "beast")
    if style not in [s["id"] for s in SUB_STYLES]:
        raise ValueError("Estilo no válido. Opciones: " + ", ".join(s["id"] for s in SUB_STYLES))
    if a.get("text"):
        end = max([clip_end(c) for t in doc.data["tracks"] for c in t["clips"]] + [1.0])
        words = words_from_text(a["text"], 0.0, end)
    else:
        if not asr.available():
            raise RuntimeError("Falta faster-whisper para la voz a texto; pasa el parámetro `text`.")
        paths = storage.media_paths(doc)
        words = []
        for t in doc.data["tracks"]:
            if t["kind"] == "audio" or t.get("subs"):
                continue
            for c in t["clips"]:
                if c.get("mediaId") and doc.data["media"][c["mediaId"]]["kind"] != "image":
                    words += asr.transcribe_clip(c, paths[c["mediaId"]], a.get("model", "base"), a.get("lang", "es"))
    n = doc.apply_subtitles(words, style, {k: a[k] for k in ("hlMode", "hlColor", "pos", "size") if k in a})
    storage.save(doc)
    return {"subtitle_lines": n}


def t_remove_subtitles(a):
    doc = _doc(a["project"])
    doc.remove_subtitles()
    storage.save(doc)
    return {"ok": True}


def t_clean_voice(a):
    from .audio import clean_voice_file
    doc = _doc(a["project"])
    c = _find(doc, a["clip_id"])
    src = storage.media_paths(doc)[c["mediaId"]]
    tmp = Path(tempfile.mkdtemp()) / "voz.wav"
    clean_voice_file(src, str(tmp))
    item = storage.import_media(doc, str(tmp))
    import copy
    from .util import uid
    n = copy.deepcopy(c)
    n.update(id=uid("clip"), type="audio", mediaId=item["id"], name=f"{c.get('name', 'Audio')} (voz limpia)", transitionIn=None)
    doc.patch_group(c["id"], "audio", {"volume": 0.0})
    cid = doc.insert_clip(n)
    storage.save(doc)
    return {"clip_id": cid}


def t_export(a):
    from .export import export_project
    doc = _doc(a["project"])
    export_project(doc.data, storage.media_paths(doc), a["out_path"], a.get("resolution"), a.get("fps"))
    return {"file": a["out_path"]}


def _schema(props: dict, req: list[str]):
    return {"type": "object", "properties": props, "required": req}


S = {"type": "string"}
N = {"type": "number"}
TOOLS = {
    "list_projects": (t_list_projects, "Lista los proyectos de Haze Studio.", _schema({}, [])),
    "create_project": (t_create_project, "Crea un proyecto nuevo (ratio: 16:9, 9:16, 1:1).", _schema({"name": S, "ratio": S}, [])),
    "get_project": (t_get_project, "Devuelve medios, pistas y clips de un proyecto.", _schema({"project": S}, ["project"])),
    "import_media": (t_import_media, "Importa un video, imagen, GIF o audio (ruta local) al proyecto.", _schema({"project": S, "path": S}, ["project", "path"])),
    "add_clip": (t_add_clip, "Pone un medio importado en la línea de tiempo (start en segundos; por defecto al final).", _schema({"project": S, "media_id": S, "start": N}, ["project", "media_id"])),
    "add_text": (t_add_text, "Añade un clip de texto.", _schema({"project": S, "text": S, "start": N, "duration": N}, ["project", "text"])),
    "split_clip": (t_split_clip, "Divide un clip en el segundo indicado de la línea de tiempo.", _schema({"project": S, "clip_id": S, "time": N}, ["project", "clip_id", "time"])),
    "delete_clip": (t_delete_clip, "Elimina un clip.", _schema({"project": S, "clip_id": S}, ["project", "clip_id"])),
    "set_clip": (t_set_clip, "Cambia volume, speed, start, duration, x, y, scale, rotation u opacity de un clip.",
                 _schema({"project": S, "clip_id": S, "volume": N, "speed": N, "start": N, "duration": N, "x": N, "y": N, "scale": N, "rotation": N, "opacity": N}, ["project", "clip_id"])),
    "add_subtitles": (t_add_subtitles, "Crea subtítulos virales con palabra resaltada (style: beast, beastGold, hormozi, comic, classic, minimal, neon, alert, pastel; hlMode: none, color, pop, pill, underline).",
                      _schema({"project": S, "style": S, "text": S, "hlMode": S, "hlColor": S, "pos": S, "lang": S}, ["project"])),
    "remove_subtitles": (t_remove_subtitles, "Quita los subtítulos.", _schema({"project": S}, ["project"])),
    "clean_voice": (t_clean_voice, "Quita el ruido de fondo del audio de un clip (RNNoise) y lo deja en una pista nueva.", _schema({"project": S, "clip_id": S}, ["project", "clip_id"])),
    "export_video": (t_export, "Exporta el proyecto a un archivo MP4.", _schema({"project": S, "out_path": S, "resolution": N, "fps": N}, ["project", "out_path"])),
}


def _reply(id_, result=None, error=None):
    msg = {"jsonrpc": "2.0", "id": id_}
    if error:
        msg["error"] = error
    else:
        msg["result"] = result
    sys.stdout.write(json.dumps(msg, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle(req: dict):
    m, id_, p = req.get("method"), req.get("id"), req.get("params") or {}
    if m == "initialize":
        return _reply(id_, {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}},
                            "serverInfo": {"name": "haze-studio", "version": VERSION}})
    if m == "ping":
        return _reply(id_, {})
    if m == "tools/list":
        return _reply(id_, {"tools": [{"name": k, "description": v[1], "inputSchema": v[2]} for k, v in TOOLS.items()]})
    if m == "tools/call":
        name = p.get("name")
        if name not in TOOLS:
            return _reply(id_, error={"code": -32602, "message": f"Herramienta desconocida: {name}"})
        try:
            out = TOOLS[name][0](p.get("arguments") or {})
            return _reply(id_, {"content": [{"type": "text", "text": json.dumps(out, ensure_ascii=False, indent=1)}]})
        except Exception as e:  # noqa: BLE001
            traceback.print_exc(file=sys.stderr)
            return _reply(id_, {"isError": True, "content": [{"type": "text", "text": f"{type(e).__name__}: {e}"}]})
    if id_ is not None:
        return _reply(id_, error={"code": -32601, "message": f"Método no soportado: {m}"})


def main() -> int:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            handle(json.loads(line))
        except Exception:  # noqa: BLE001
            traceback.print_exc(file=sys.stderr)
    return 0
