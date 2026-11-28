#!/bin/bash
# usage: stills.sh <sec> [<sec>...]  -> out/s_<sec>.png + out/sheet.png (half-size contact sheet)
cd "$(dirname "$0")"
rm -f out/s_*.png
for s in "$@"; do
  f=$(python3 -c "print(round($s*30))")
  npx remotion still src/index.ts Demo "out/s_$s.png" --frame=$f --log=error >/dev/null || exit 1
done
n=$#; cols=2; [ $n -eq 1 ] && cols=1
ffmpeg -v error -y -pattern_type glob -i 'out/s_*.png' -vf "scale=960:-1,tile=${cols}x$(( (n+cols-1)/cols ))" -frames:v 1 out/sheet.png
