"""Subtítulos: estilos virales, reparto de palabras en líneas y resaltado de la palabra que se dice."""
from __future__ import annotations

import re

from .model import DEFAULT_TEXT_STYLE

H = "Inter"
# id, nombre, palabras por línea, mayúsculas, colores alternos, estilo base, y (fracción de alto desde abajo), resaltado por defecto
SUB_STYLES = [
    {"id": "beast", "label": "MrBeast", "words": 2, "upper": True, "colors": ["#ffffff", "#ffe500"],
     "style": {"font": H, "size": 150, "bold": True, "strokeWidth": 16, "strokeColor": "#000000", "shadow": True, "letterSpacing": 2},
     "y": 0.2, "hl": ("pop", "#39ff6a")},
    {"id": "beastGold", "label": "Amarillo grande", "words": 2, "upper": True, "colors": ["#ffd400"],
     "style": {"font": H, "size": 160, "bold": True, "strokeWidth": 18, "strokeColor": "#000000", "shadow": True, "letterSpacing": 2},
     "y": 0.2, "hl": ("pop", "#ffffff")},
    {"id": "hormozi", "label": "Hormozi", "words": 3, "upper": True, "colors": ["#ffffff", "#ffffff", "#27f56b"],
     "style": {"font": H, "size": 104, "bold": True, "strokeWidth": 12, "strokeColor": "#000000", "shadow": True},
     "y": 0.14, "hl": ("color", "#ffe500")},
    {"id": "comic", "label": "Cómic", "words": 2, "upper": True, "colors": ["#fff200", "#ffffff"],
     "style": {"font": H, "size": 140, "bold": True, "strokeWidth": 14, "strokeColor": "#d1001f", "shadow": True, "letterSpacing": 3},
     "y": 0.18, "hl": ("pop", "#ff3d71")},
    {"id": "classic", "label": "Clásico", "words": 5, "upper": False, "colors": ["#ffffff"],
     "style": {"font": H, "size": 58, "bold": True, "bgEnabled": True, "bgColor": "#000000", "bgOpacity": 65},
     "y": 0.38, "hl": ("pill", "#ffd400")},
    {"id": "minimal", "label": "Minimalista", "words": 6, "upper": False, "colors": ["#ffffff"],
     "style": {"font": H, "size": 52, "bold": False, "shadow": True},
     "y": 0.4, "hl": ("underline", "#ffffff")},
    {"id": "neon", "label": "Neón", "words": 3, "upper": True, "colors": ["#00f2fe", "#ff3df2"],
     "style": {"font": H, "size": 100, "bold": True, "strokeWidth": 3, "strokeColor": "#ffffff", "shadow": True},
     "y": 0.2, "hl": ("color", "#ffffff")},
    {"id": "alert", "label": "Alerta roja", "words": 3, "upper": True, "colors": ["#ffffff"],
     "style": {"font": H, "size": 96, "bold": True, "bgEnabled": True, "bgColor": "#e8112d", "bgOpacity": 100},
     "y": 0.2, "hl": ("pill", "#ffffff")},
    {"id": "pastel", "label": "Rosa", "words": 3, "upper": False, "colors": ["#ffffff"],
     "style": {"font": H, "size": 84, "bold": True, "bgEnabled": True, "bgColor": "#ff3d8b", "bgOpacity": 100},
     "y": 0.22, "hl": ("pop", "#ffe500")},
]
HL_MODES = [("none", "Ninguno"), ("color", "Color"), ("pop", "Salto"), ("pill", "Caja"), ("underline", "Subrayado")]
POSITIONS = [("bottom", "Abajo"), ("center", "Centro"), ("top", "Arriba")]


def get_style(sid: str) -> dict:
    return next((s for s in SUB_STYLES if s["id"] == sid), SUB_STYLES[0])


_END = re.compile(r"[.!?…]+[\"')\]]*$")
_SOFT = re.compile(r"[,;:]+[\"')\]]*$")


def chunk_words(words: list[dict], per_line: int = 2) -> list[dict]:
    out, cur = [], []

    def flush():
        nonlocal cur
        if cur:
            out.append(cur)
        cur = []

    for w in words:
        if cur and w["s"] - cur[-1]["e"] > 0.7:
            flush()
        cur.append(w)
        if len(cur) >= per_line or _END.search(w["w"]) or (_SOFT.search(w["w"]) and len(cur) >= max(1, per_line - 1) and per_line > 2):
            flush()
    flush()
    return [{"words": ws, "start": ws[0]["s"], "end": ws[-1]["e"]} for ws in out]


def words_from_text(text: str, t0: float, t1: float) -> list[dict]:
    toks = []
    for line in [l.strip() for l in re.split(r"\n+", text) if l.strip()]:
        ws = line.split()
        for i, w in enumerate(ws):
            weight = max(2, len(re.sub(r"[\W_]", "", w))) + (3 if _END.search(w) else 1.5 if _SOFT.search(w) else 0) + (2 if i == len(ws) - 1 else 0)
            toks.append((w, weight))
    if not toks:
        return []
    total = sum(w for _, w in toks)
    span = max(0.5, t1 - t0)
    acc, out = 0.0, []
    for w, wt in toks:
        s = t0 + acc / total * span
        acc += wt
        e = t0 + acc / total * span
        out.append({"w": w, "s": s, "e": max(s + 0.12, e - 0.04)})
    return out


def build_lines(words: list[dict], style_id: str, opts: dict, proj_w: int, proj_h: int) -> list[dict]:
    st = get_style(style_id)
    per = opts.get("perLine") or st["words"]
    k = proj_w / 1080.0
    lines = chunk_words(words, per)
    pos = opts.get("pos", "bottom")
    size_mul = opts.get("size", 100) / 100.0
    y_bottom = round(proj_h * (0.5 - st["y"]))
    y = (y_bottom if pos == "bottom" else 0 if pos == "center" else -y_bottom) + opts.get("yOff", 0)
    upper = opts.get("upper", st["upper"])
    hmode, hcol = st["hl"]
    hl = {"mode": opts.get("hlMode", hmode), "color": opts.get("hlColor", hcol), "dim": bool(opts.get("hlDim"))}
    base_stroke = opts.get("strokeW", st["style"].get("strokeWidth", 0))
    out = []
    for i, ln in enumerate(lines):
        toks = [w["w"].upper() if upper else w["w"] for w in ln["words"]]
        text = " ".join(toks)
        nxt = lines[i + 1] if i + 1 < len(lines) else None
        end = ln["end"] + 0.12
        if nxt and nxt["start"] - ln["end"] < 0.35:
            end = nxt["start"]
        dur = max(0.3, end - ln["start"])
        base = round(st["style"]["size"] * size_mul)
        fit = int((proj_w / k * 0.8) / max(1, len(text) * 0.62 + base_stroke * 0.02))
        size = max(20, min(base, fit))
        style = {**DEFAULT_TEXT_STYLE, **st["style"], "size": size, "hl": hl,
                 "color": opts.get("color") or st["colors"][i % len(st["colors"])],
                 "strokeWidth": round(base_stroke * size_mul * size / max(1, base)),
                 "shadow": bool(opts.get("shadow", st["style"].get("shadow", False)))}
        if opts.get("font"):
            style["font"] = opts["font"]
        for key in ("bold", "italic", "letterSpacing", "strokeColor"):
            if opts.get(key) is not None:
                style[key] = opts[key]
        if opts.get("bg"):
            style.update(bgEnabled=True, bgColor=opts.get("bgColor", "#000000"), bgOpacity=opts.get("bgOpacity", 70))
        out.append({"text": text, "start": ln["start"], "duration": dur, "style": style, "y": y,
                    "words": [{"w": toks[j], "s": max(0.0, w["s"] - ln["start"]), "e": max(0.0, w["e"] - ln["start"])}
                              for j, w in enumerate(ln["words"])]})
    return out
