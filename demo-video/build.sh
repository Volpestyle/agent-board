#!/bin/bash
# Renders the demo, mixes the SFX bed, and writes the deliverables into the repo's docs/.
set -euo pipefail
cd "$(dirname "$0")"
DOCS=../docs
CRF=${CRF:-18}
mkdir -p out "$DOCS"
npx remotion render src/index.ts Demo out/video.mp4 --codec=h264 --crf="$CRF" --color-space=bt709 --log=error
node audio.mjs
ffmpeg -v error -y -i out/video.mp4 -i out/audio.wav -c:v copy -c:a aac -b:a 128k -map_metadata -1 -movflags +faststart -shortest "$DOCS/demo.mp4"
npx remotion still src/index.ts Demo "$DOCS/demo-poster.png" --frame=${POSTER_FRAME:-318} --log=error
ffmpeg -v error -y -i out/video.mp4 -vf "fps=10,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" "$DOCS/demo.gif"
ls -la "$DOCS"
