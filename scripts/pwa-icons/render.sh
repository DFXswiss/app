#!/bin/bash
# Renders the app icons in public/icons/ from the DFX mark of src/static/assets/logo-dark.svg (the "D" with its two
# circles, without the letters "FX"), on white, because iOS fills a transparent home screen icon with black.
#   icon-192.png, icon-512.png   purpose "any": the mark at 72 % of the width
#   icon-maskable-512.png        purpose "maskable": the mark inside the central circle of 80 % that every mask keeps
#   apple-touch-icon.png         180 x 180 for iOS, the mark at 66 % of the width
# Needs rsvg-convert (librsvg2-bin). Run it from the repository root: bash scripts/pwa-icons/render.sh
set -euo pipefail

OUT=public/icons
mkdir -p "$OUT"

# The mark spans x 0..208.27 and y 0..170.02 in logo-dark.svg.
MARK_W=208.27
MARK_H=170.02

mark_paths() {
  cat <<'EOF'
<path fill-rule="evenodd" clip-rule="evenodd" d="M61.5031 0H124.245C170.646 0 208.267 36.5427 208.267 84.0393C208.267 131.536 169.767 170.018 122.288 170.018H61.5031V135.504H114.046C141.825 135.504 164.541 112.789 164.541 85.009C164.541 57.2293 141.825 34.5136 114.046 34.5136H61.5031V0Z" fill="#072440"/>
<path d="M86.1582 126.274C109.821 126.274 129.004 107.092 129.004 83.4287C129.004 59.7657 109.821 40.583 86.1582 40.583C62.4952 40.583 43.3126 59.7657 43.3126 83.4287C43.3126 107.092 62.4952 126.274 86.1582 126.274Z" fill="url(#a)"/>
<path d="M47.1374 132.146C73.1707 132.146 94.2748 111.042 94.2748 85.009C94.2748 58.9757 73.1707 37.8716 47.1374 37.8716C21.1041 37.8716 0 58.9757 0 85.009C0 111.042 21.1041 132.146 47.1374 132.146Z" fill="url(#b)"/>
<defs>
<linearGradient id="a" x1="122.111" y1="64.6777" x2="45.9618" y2="103.949" gradientUnits="userSpaceOnUse">
<stop offset="0.04" stop-color="#F5516C"/><stop offset="0.14" stop-color="#C74863"/><stop offset="0.31" stop-color="#853B57"/>
<stop offset="0.44" stop-color="#55324E"/><stop offset="0.55" stop-color="#382D49"/><stop offset="0.61" stop-color="#2D2B47"/>
</linearGradient>
<linearGradient id="b" x1="75.8868" y1="50.7468" x2="15.2815" y2="122.952" gradientUnits="userSpaceOnUse">
<stop offset="0.2" stop-color="#F5516C"/><stop offset="1" stop-color="#6B3753"/>
</linearGradient>
</defs>
EOF
}

# icon <file> <size> <share of the width the mark takes>
icon() {
  local file=$1 size=$2 share=$3
  local scale offset_x offset_y
  scale=$(awk -v s="$size" -v r="$share" -v w="$MARK_W" 'BEGIN { printf "%.6f", s * r / w }')
  offset_x=$(awk -v s="$size" -v k="$scale" -v w="$MARK_W" 'BEGIN { printf "%.4f", (s - w * k) / 2 }')
  offset_y=$(awk -v s="$size" -v k="$scale" -v h="$MARK_H" 'BEGIN { printf "%.4f", (s - h * k) / 2 }')
  {
    echo "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"$size\" height=\"$size\" viewBox=\"0 0 $size $size\">"
    echo "<rect width=\"$size\" height=\"$size\" fill=\"#ffffff\"/>"
    echo "<g transform=\"translate($offset_x $offset_y) scale($scale)\">"
    mark_paths
    echo "</g></svg>"
  } | rsvg-convert --width "$size" --height "$size" --format png --output "$OUT/$file"
}

icon icon-192.png 192 0.72
icon icon-512.png 512 0.72
# The mark's diagonal (269 of 208 width) stays inside a circle of 80 % of the side: 0.8 / (269 / 208) = 0.62.
icon icon-maskable-512.png 512 0.60
icon apple-touch-icon.png 180 0.66
