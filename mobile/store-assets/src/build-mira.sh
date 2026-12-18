#!/usr/bin/env bash
# MIRA Play Store screenshots (1080 x 1920). Run from mobile/:  bash store-assets/src/build-mira.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/../play-store/screenshots-mira"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
export SP="$HERE/.build"
mkdir -p "$SP" "$OUT"
node "$HERE/mira-store.js"
names=(01-attendance 02-leave 03-approvals 04-tasks-timesheet 05-field-visits 06-payslips 07-document-vault 08-crm)
for i in 1 2 3 4 5 6 7 8; do
  "$CHROME" --headless --disable-gpu --no-sandbox --hide-scrollbars \
    --screenshot="$OUT/${names[$((i-1))]}.png" --window-size=360,640 --force-device-scale-factor=3 "$SP/m$i.html" >/dev/null 2>&1
done
echo "Written to $OUT"
"$CHROME" --headless --disable-gpu --no-sandbox --hide-scrollbars \
  --screenshot="$HERE/../play-store/feature-graphic-mira-1024x500.png" --window-size=1024,500 --force-device-scale-factor=1 "$SP/mira-feature.html" >/dev/null 2>&1
echo "Feature graphic written"
