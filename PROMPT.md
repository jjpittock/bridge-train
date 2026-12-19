# Prompt to rebuild this app from scratch

Paste the prompt below into a new Claude Code session to recreate this app as it stands. It includes the TfL data pitfalls found during testing, so a rebuild avoids them.

**Last updated:** 19 Dec 2026, to include parallel loading, the loading steps, the bridge-map diagnostics and the Overpass fixes.

**Before you start:** create the GitHub repository first, and make sure the session can reach `api.tfl.gov.uk`, `overpass-api.de` and your `github.io` site, so it can test against live data. To use it elsewhere, change "Walthamstow, E17", the test coordinates and the line names.

```
Build a home-screen web app (PWA) for my iPhone that helps me and my kid
watch London Overground trains from bridges in Walthamstow, E17.

WHAT IT DOES
- On opening, get my GPS location and find the bridges over the railway
  near me (road bridges and footbridges that cross the track, so you stand
  on them and the train goes underneath).
- Show the nearest bridge as the "Selected bridge": its name, distance,
  direction in words ("north-east"), walking time, and a big arrow that
  points to it using the phone compass. On iPhone the compass needs a
  "Turn on compass" button (DeviceOrientationEvent.requestPermission).
  Until the compass is on, point the arrow with north at the top and say so.
  Say "You're on it!" when within ~35 m.
- Show a big countdown to the next train passing under the selected bridge,
  with its destination and which side it comes from, plus the next few
  trains below. Turn red and say "Look down!" as it passes.
- Below that, always show a list of all bridges within a range I pick
  (400 / 600 / 800 / 1000 m buttons, remember my choice, default 600 m).
  Each row: name, distance, direction, which line, a "Selected" marker,
  and a Map button (Apple Maps on iPhone, Google Maps elsewhere). Tapping
  a row selects it. Also add "Walking directions" and "Next nearest"
  buttons on the bridge card.
- Unnamed bridges get a findable label from the nearest station,
  e.g. "Footbridge, 200 m west of Wood Street".
- Sound alerts with an on/off button (off by default, remembered): a chime
  ~30 s before the train and a two-note horn as it passes, made with the
  Web Audio API. Unlock audio on a tap (iPhone rule). Vibrate too where
  supported. Use cool-downs so alerts don't repeat when estimates shift.
- If there are no trains, say why: night-time, TfL unreachable, or none due.
- While loading, show a "Getting ready" panel with steps and spinners/ticks:
  finding your location; getting train lines and times from TfL; getting
  the bridge map from OpenStreetMap ("usually a few seconds, sometimes up
  to 30", and "Server busy, trying another (2 of 4)…" on retries);
  working out trains under the bridge. Hide it once trains are shown.
- Load the bridge map and the TfL data in parallel, and prefetch arrivals
  for the nearby stations while the map loads, so the countdown appears
  as soon as the map arrives.
- Under the bridge list, show a small diagnostic line (railway pieces,
  bridges of any kind, how many cross the railway, how many are over
  Overground lines, which server answered) and a "Reload bridge map"
  button that clears the saved map and fetches it again.
- Test mode: ?at=LAT,LON in the address pretends I'm standing there, with
  a yellow banner.
- Show the build date and time small in the footer. Stamp it into app.js
  automatically on every commit, and cache-bust app.js?v= in index.html.

DATA (no API keys)
- Trains: TfL Unified API (api.tfl.gov.uk, supports CORS).
  - Find lines with /StopPoint?lat&lon&stopTypes=NaptanRailStation
    &radius=2500&modes=overground, using lineModeGroups.
  - Get line shape and stations from /Line/{id}/Route/Sequence/outbound.
  - Get times from /StopPoint/{id}/Arrivals, falling back to
    /StopPoint/{id}/ArrivalDepartures?lineIds=.
  - Estimate when each train reaches the bridge from where the bridge sits
    between the stations either side, learning run times from vehicleIds
    seen at both stations.
- Bridges: OpenStreetMap Overpass API, called from the browser. A bridge
  is where a highway way with bridge=* crosses a railway=rail way that is
  not in a tunnel. Merge duplicate crossings within ~45 m. Also read the
  bridge:name tag. Search 1300 m around me (the largest list range plus
  slack), with [timeout:40].

KNOWN OVERPASS PITFALLS (handle these)
- Busy servers answer "200 OK" with a "remark" saying the query timed
  out, and only part of the data. Treat a remark containing error/timeout,
  or an answer with no railway in it, as a failure and try the next
  server: overpass-api.de, overpass.private.coffee,
  maps.mail.ru/osm/tools/overpass, overpass.kumi.systems.
- Never cache a failed or partial answer. Cache good answers in
  localStorage for 3 days, keyed by location rounded to 3 decimals, and
  version the cache key so a fix can discard old saved maps.

KNOWN TfL PITFALLS (handle these)
- TfL lineStrings are coarse, roughly straight lines between stations.
  Always accept a bridge within 60 m of them. Accept one up to 250 m away
  only if the crossed OSM railway runs in roughly the same direction as
  the TfL line there (within ~45°).
- Work out direction from orderedLineRoutes (full end-to-end station
  lists), not just stopPointSequences, which are branch pieces. Otherwise
  Liverpool Street trains on the Chingford branch get lost.
- Use only 910G… station ids. Ignore "HUB…" interchange ids, which return
  no arrivals.
- Strip " Rail Station" and a leading "London " from destination names.
- Freight trains aren't in TfL's data; say so in the footer.

TECH AND HOSTING
- Plain HTML, CSS and JavaScript (index.html, app.js, manifest, PNG
  icons), no build step. Dark theme, large condensed numbers, the line's
  colour as the accent (Weaver maroon, Suffragette green), 44 px tap
  targets, works at 360 px wide.
- Host on GitHub Pages from a public repo called bridge-train
  (deploy from main, root). Give me step-by-step iPhone instructions:
  turn on Pages, Add to Home Screen from Safari, location permission with
  Precise Location, compass permission, silent switch and Auto-Lock
  caveats for sound.
- Before publishing, test against live TfL data in both directions on
  both the Weaver and Suffragette lines, plus a mocked bridge at
  51.58389, -0.01129. Also test a slow Overpass server and one that
  returns a partial answer with a timeout remark.
```
