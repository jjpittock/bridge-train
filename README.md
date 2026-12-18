# Train under the bridge

A home-screen web app that finds the nearest bridge over the London Overground (Weaver and Suffragette lines around Walthamstow), points you to it, and counts down to the next train passing underneath.

- Train times: TfL Unified API (live arrival predictions), interpolated to the bridge's position between stations.
- Bridges: OpenStreetMap via the Overpass API.
- Hosted with GitHub Pages; no build step. Edit `index.html` and `app.js` directly.
