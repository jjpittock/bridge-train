#!/bin/sh
# Stamps the current UTC time into app.js (shown in the footer) and the
# script URL in index.html (so phones fetch the new app.js, not a cached one).
cd "$(git rev-parse --show-toplevel)" || exit 1
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
sed -i.bak "s/^const BUILD = '[^']*'/const BUILD = '$now'/" app.js
sed -i.bak "s/app\.js?v=[^\"]*\"/app.js?v=$(date -u +%Y%m%d%H%M%S)\"/" index.html
rm -f app.js.bak index.html.bak
git add app.js index.html
