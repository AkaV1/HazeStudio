#!/usr/bin/env python3
"""Download a small curated set of Freesound CC0 previews for offline bundling."""
import json, os, re, sys, time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API_KEY = os.environ.get("FREESOUND_API_KEY", "").strip()
if not API_KEY:
    print("FREESOUND_API_KEY is not set; keeping the Kenney-only audio library.")
    raise SystemExit(0)

ROOT = Path(__file__).resolve().parents[1] / "public" / "kenney-audio"
OUT = ROOT / "freesound"
OUT.mkdir(parents=True, exist_ok=True)
QUERIES = [
    ("Ambientes naturales", "nature ambience", "effects"),
    ("Ambientes urbanos", "city ambience", "effects"),
    ("Agua", "water sound", "effects"),
    ("Viento", "wind ambience", "effects"),
    ("Animales", "birds nature animal", "effects"),
    ("Interfaz", "interface notification click", "effects"),
    ("Instrumentos", "musical instrument melody", "music"),
    ("Percusión", "percussion rhythm", "music"),
]
MAX_PER_QUERY = 8
FIELDS = "id,name,username,license,duration,previews,url,original_filename"

def get_json(url):
    req = Request(url, headers={"User-Agent": "LineCut-AudioLibrary/1.0"})
    with urlopen(req, timeout=45) as response:
        return json.loads(response.read().decode("utf-8"))

def safe_name(value):
    value = re.sub(r"[^a-zA-Z0-9_-]+", "-", value).strip("-_")
    return value[:70] or "sound"

records, seen = [], set()
for label, query, category in QUERIES:
    params = urlencode({
        "query": query,
        "fields": FIELDS,
        "page_size": 40,
        "page": 1,
        "token": API_KEY,
    })
    payload = get_json(f"https://freesound.org/apiv2/search/?{params}")
    added = 0
    results = payload.get("results", [])
    print(f"{label}: {len(results)} resultados de búsqueda")
    for sound in results:
        if added >= MAX_PER_QUERY:
            break
        license_value = str(sound.get("license", "")).strip().lower().rstrip("/")
        is_cc0 = license_value == "creative commons 0" or "creativecommons.org/publicdomain/zero" in license_value or license_value == "cc0" or license_value == "cc0-1.0"
        if not is_cc0 or sound.get("id") in seen:
            continue
        previews = sound.get("previews") or {}
        preview = previews.get("preview-hq-mp3") or previews.get("preview-hq-ogg")
        if not preview:
            continue
        ext = ".mp3" if "mp3" in preview.lower() else ".ogg"
        filename = f"{sound['id']}-{safe_name(sound.get('name', 'sound'))}{ext}"
        destination = OUT / filename
        req = Request(preview, headers={"User-Agent": "LineCut-AudioLibrary/1.0"})
        try:
            with urlopen(req, timeout=60) as response:
                data = response.read()
            if len(data) < 256:
                continue
            destination.write_bytes(data)
        except Exception as exc:
            print(f"Skipping sound {sound.get('id')}: {exc}")
            continue
        seen.add(sound["id"])
        records.append({
            "id": f"freesound/{sound['id']}",
            "name": sound.get("name") or "Freesound audio",
            "filename": filename,
            "url": f"/kenney-audio/freesound/{filename}",
            "mime": "audio/mpeg" if ext == ".mp3" else "audio/ogg",
            "category": category,
            "packName": "Freesound · CC0",
            "source": sound.get("url") or f"https://freesound.org/s/{sound['id']}/",
            "license": "CC0-1.0",
            "creator": sound.get("username", ""),
            "duration": sound.get("duration"),
        })
        added += 1
    time.sleep(0.25)

manifest_path = ROOT / "manifest.json"
manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
manifest["packs"] = [p for p in manifest.get("packs", []) if p.get("id") != "freesound-cc0"]
for category, pack_id, pack_name in [
    ("effects", "freesound-cc0-effects", "Freesound · Efectos CC0"),
    ("music", "freesound-cc0-music", "Freesound · Música CC0"),
]:
    selected = [item for item in records if item["category"] == category]
    manifest["packs"].append({
        "id": pack_id,
        "name": pack_name,
        "category": category,
        "source": "https://freesound.org/",
        "files": selected,
    })
manifest["total"] = sum(len(p.get("files", [])) for p in manifest["packs"])
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
(ROOT / "FREESOUND-CREDITS.json").write_text(
    json.dumps({"license": "CC0-1.0", "notice": "Only Freesound items whose API license field exactly equals Creative Commons 0 were bundled.", "sounds": records}, ensure_ascii=False, indent=2),
    encoding="utf-8",
)
print(f"Freesound CC0 integrado: {len(records)} audios; catálogo total: {manifest['total']}")
