#!/bin/sh
# Rebuilds every app icon from the Cogitii "ii" geometry (scripts/draw-icon.swift):
# macOS (.icns, Apple's grid with a margin), Windows (rounded, nearly edge to edge),
# and iOS (opaque full-bleed square; iOS rounds it). Needs macOS (Swift, sips, iconutil).
set -e
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
swift scripts/draw-icon.swift mac "$tmp/mac.png"
swift scripts/draw-icon.swift full "$tmp/full.png"
swift scripts/draw-icon.swift win "$tmp/win.png"
rm -rf assets/icon.iconset && mkdir assets/icon.iconset
for s in 16 32 128 256 512; do
  sips -z $s $s "$tmp/mac.png" --out "assets/icon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$tmp/mac.png" --out "assets/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns assets/icon.iconset -o assets/icon.icns
cp "$tmp/mac.png" assets/icon-1024.png
sips -z 512 512 "$tmp/mac.png" --out assets/icon-512.png >/dev/null
sips -z 512 512 "$tmp/win.png" --out assets/icon-win.png >/dev/null
cp "$tmp/full.png" ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
rm -rf "$tmp"
echo "Icons rebuilt."
