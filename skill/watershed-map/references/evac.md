# Optional evacuation and wildfire mode

Add **Evacuation** under `public/evac/` only when the user asks for an evacuation or wildfire view alongside their watershed map. Keep it clearly labeled as an unofficial planning illustration, never an official evacuation order or fire forecast.

Use the Lucas Valley reference implementation in `public/evac/` (`index.html`, `style.css`, `app.js`, `sim.js`, `fire.js`, `data/network.json`), `evac/build/fetch_osm.mjs`, and `evac/tests/sim.cjs`.

## Road network and origins

- Query [OpenStreetMap](https://www.openstreetmap.org/) via Overpass API with explicit `User-Agent` and `Accept: application/json` headers.
- Reproject roads, intersections, traffic signals, highway exit sinks, and local pinch points or barricades into the exact same local metric grid (`UTM` or `AEQD`) used by terrain and buildings so vehicles sit cleanly on roads and roofs align without drift.
- Map residential origins from verified local building footprints or address points inside the study boundary, and draw the study boundary on the map so visitors see what is included and excluded.
- Model known closed emergency connectors, gates, or narrow pinch stretches explicitly (for example, single-file crawl speeds around 7 to 11 mph vs. normal road limits).
- Keep the build script (`evac/build/fetch_osm.mjs`) and test script (`evac/tests/sim.cjs`) outside `public/` so only runtime files are served publicly.

## Traffic simulation

- Use Intelligent Driver Model (IDM) car-following with a strict collision-free minimum gap (1.6 m in the reference).
- Seed driver variation per draw so cars never move like identical robots: vary standstill gap, headway, target speed (plus a small share of slower vehicles), acceleration, green-light reaction lag, yellow/merge boldness, slight lane wander, and occasional brief hesitations. Keep the same seed when comparing gate states so differences stay apples-to-apples.
- Model 4-state traffic signals (`green`, `yellow`, `all-red`, `red`) with emergency vehicle preemption.
- Provide a live evacuation time distribution curve with `Low`, `Median`, `Mean`, `90th`, and `High`, a toggle between `From alert` and `In car`, a dashed curve for the prior setting, a moving playhead, a `New draw` seed shuffle, and a `Closed vs. Open` comparison dialog.

## Instant wildfire drop and responder staging

- Run a lightweight dry-brush cellular spread grid with adjustable wind speed and direction, uphill slope boost, road and home fuel breaks, occasional short-range downwind ember spotting, charred ground, rising flames, and downwind smoke.
- Render flames and smoke immediately on click (`< 16 ms`). On phones and touchscreens, offset fire drops above and to the left of the touchpoint (clamped near screen edges with fallback to the exact tap) so the thumb or finger does not hide the flames. Run the full evacuation time forecast in small non-blocking slices (`createForecastRunner`, ~10 ms per slice) deferred until after the first painted fire frame so the UI never freezes.
- Reuse precomputed elevation and fuel arrays (`template`) across forecast replays, throttle road-hazard checks (every 5 s of sim time) and routing rebuilds (on hazard changes or periodic intervals), and read cached edge danger inside the per-tick car loop instead of rescanning the fire grid on every edge every tick.
- Block burned roads automatically, mobilize nearby and downwind homes sooner, reroute fleeing cars around flames with an alternate escape route (for example westbound fallback) when the primary exit is cut off.
- Route fire engines and police/sheriff units via a single multi-source reverse Dijkstra to safe staging nodes along the active fire perimeter (about 70 to 220 m from the front, outside flames, preferring drivable roads). Immediately retarget active units and dispatch responders when a fire drops. Pull arrived units onto the road shoulder with flashing lights so evacuating traffic can pass cleanly, reposition them if flames reach their spot, and show `On scene` with their staging street on hover or tap.

## Mirrored UI and rollover-only jam inspection

- Match the watershed map's dark-glass surface, Georgia serif title, compact pill dock (`Play`, speed, reset, gate toggle, `Drop fire`, `Views`, `Controls`), right-hand camera rail (`compass`, `2D/3D`, `+`, `-`, plus night light button), ridgeline `Map limits` dialog (`"Assume this model is rough."`), and footer.
- Add a top-left typography-only segmented pill (`STORM | EVACUATION`, no icons) under the place title on both maps, storing the camera pose briefly in `sessionStorage` so switching modes keeps the user's view. Hide the toggle on sub-areas that do not have an evacuation mode. Skip the second limits dialog on mode switch only after the user already dismissed limits in that tab.
- Show traffic backups on the pavement with glowing red and amber road ribbons and subtle ground rings. Never clutter the map with permanent floating `Jam` popups. Put cause, queued and stopped counts, average speed, queue length, longest wait, stoplight state, gate state, fire stats, and responder status inside a rollover tooltip on desktop and a tap card on phone, with click-to-zoom on jams.

## Hosting and verification

- Serve both `/` and `/evac/` from one Cloudflare Worker's `./public` static assets (`wrangler.jsonc`), sharing existing terrain, pitched roofs, aerial photos, and `sky.js` with zero extra server compute.
- List omissions plainly: regional background highway traffic, outside neighborhoods, parked cars, crashes, fuel moisture maps, and firefighting water drops.
- Test before delivery: zero collisions and 100% evacuation completion (at 75% and 100% occupancy, gate closed and open, and post-fire with staged responders), downwind fire spread and road blocking, fast fire forecast timing, responder staging near the active perimeter, instant browser click-to-flame latency, and clean desktop (`1280x800`) and phone (`390x844`) layouts with zero console errors.
