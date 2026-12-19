#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/public/kenney-audio"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
rm -rf "$OUT"
mkdir -p "$OUT"
download_pack() {
  local id="$1" url="$2"
  echo "Descargando paquete Kenney: $id"
  curl --fail --location --silent --show-error --retry 3 "$url" -o "$TMP/$id.zip"
  mkdir -p "$TMP/$id" "$OUT/$id"
  unzip -q "$TMP/$id.zip" -d "$TMP/$id"
  find "$TMP/$id" -type f \( -iname '*.ogg' -o -iname '*.wav' -o -iname '*.mp3' \) -print0 |
    while IFS= read -r -d '' file; do
      cp "$file" "$OUT/$id/$(basename "$file")"
    done
  find "$TMP/$id" -type f \( -iname 'license.txt' -o -iname 'license.md' \) -print -quit |
    while IFS= read -r file; do cp "$file" "$OUT/$id/LICENSE.txt"; done
  test "$(find "$OUT/$id" -type f \( -iname '*.ogg' -o -iname '*.wav' -o -iname '*.mp3' \) | wc -l)" -gt 0
}
download_pack "ui-audio" "https://kenney.nl/media/pages/assets/ui-audio/490d233f68-1677590494/kenney_ui-audio.zip"
download_pack "interface-sounds" "https://kenney.nl/media/pages/assets/interface-sounds/fa43c1dd4d-1677589452/kenney_interface-sounds.zip"
download_pack "impact-sounds" "https://kenney.nl/media/pages/assets/impact-sounds/87b4ddecda-1677589768/kenney_impact-sounds.zip"
download_pack "sci-fi-sounds" "https://kenney.nl/media/pages/assets/sci-fi-sounds/6b296f9ecf-1677589334/kenney_sci-fi-sounds.zip"
download_pack "digital-audio" "https://kenney.nl/media/pages/assets/digital-audio/216eac4753-1677590265/kenney_digital-audio.zip"
download_pack "rpg-audio" "https://kenney.nl/media/pages/assets/rpg-audio/8e99002d76-1677590336/kenney_rpg-audio.zip"
download_pack "casino-audio" "https://kenney.nl/media/pages/assets/casino-audio/2472606a04-1721639069/kenney_casino-audio.zip"
download_pack "music-jingles" "https://kenney.nl/media/pages/assets/music-jingles/f37e530b9e-1677590399/kenney_music-jingles.zip"
download_pack "voiceover-pack" "https://kenney.nl/media/pages/assets/voiceover-pack/3f7f168698-1677589897/kenney_voiceover-pack.zip"
download_pack "voiceover-pack-fighter" "https://kenney.nl/media/pages/assets/voiceover-pack-fighter/6ceb77c6f1-1677589837/kenney_voiceover-pack-fighter.zip"
node "$ROOT/scripts/build-kenney-manifest.mjs"
