#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/public/kenney-audio"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
rm -rf "$OUT"
mkdir -p "$OUT"

# Sparse checkout: only the general-purpose Kenney packs used by the editor.
git clone --depth 1 --filter=blob:none --sparse https://github.com/Mcamento8/open-game-sfx-index.git "$TMP/source"
git -C "$TMP/source" sparse-checkout set audio/ui-audio audio/interface-sounds audio/music-jingles audio/voiceover-pack

for id in ui-audio interface-sounds music-jingles voiceover-pack; do
  mkdir -p "$OUT/$id"
  cp -R "$TMP/source/audio/$id/." "$OUT/$id/"
done

cat > "$OUT/README.txt" <<'EOF'
Kenney audio assets bundled with LineCut.
Included packs: UI Audio, Interface Sounds, Music Jingles, Voiceover Pack.
Original source: https://kenney.nl/
License: Creative Commons Zero 1.0 Universal (CC0 1.0).
Attribution is not required; credit to Kenney is appreciated.
EOF

node "$ROOT/scripts/build-kenney-manifest.mjs"
