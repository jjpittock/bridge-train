# Train under the bridge

A home-screen web app that finds the nearest bridge over the London Overground (Weaver and Suffragette lines around Walthamstow), points you to it, and counts down to the next train passing underneath.

- Train times: TfL Unified API (live arrival predictions), interpolated to the bridge's position between stations.
- Bridges: OpenStreetMap via the Overpass API.
- Hosted with GitHub Pages; no build step. Edit `index.html` and `app.js` directly.

## Version stamp

The footer shows when the running version was built. `stamp.sh` sets it; run it before each commit, or install it as a hook once with:

    printf '#!/bin/sh\nexec ./stamp.sh\n' > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
