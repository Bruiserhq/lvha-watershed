# Lucas Valley watershed map

**Live map:** https://lvha-watershed.nick-f82.workers.dev

> **Assume this map is wrong.** This is a volunteer project made by one neighbor. No geologist or engineer has checked it. It cannot predict floods or landslides, and it must never be used to decide whether to stay or leave. In an emergency, call **911**, check [Marin County official alerts](https://emergency.marincounty.gov/see-latest-alerts), and sign up for [AlertMarin](https://emergency.marincounty.gov/pages/alertmarin).

## What the map shows

An interactive 3D relief map for exploring where hillside water could travel in Lucas Valley, with a separate view for Orris Terrace in San Rafael (accessible from the water tank at 999 Old Lucas Valley Rd or `?area=orris`).

- **Follow the water:** Tap a hillside to trace one water path. Press and hold to grow a rain cloud, or drag while holding to paint rain across ridges. Wet spots and streams drain downhill after release. Switch between working drains (blue) and blocked drains (orange) to compare paths.
- **Escape the fire (`/evac/`):** Use the pill under the Lucas Valley title to switch between Follow the water and Escape the fire while keeping your camera view (hidden on Orris Terrace). Models 1,178 homes west of Miller Creek Rd, the narrow Idylberry gate between Mt Lassen and Huckleberry, stoplights, randomized driver variation, a live evacuation time curve, rollover/tap jam inspection, instant dry-brush wildfire spread under westerly winds, and fire engines and sheriff SUVs staging along the active fire perimeter.
- **Real-time sky and night light:** Sun position, twilight palette, and bright stars are computed once at load (rounded to about 15 minutes). At night, a map-light button appears on the camera rail to brighten the terrain.
- **Home estimates:** Tap a home or search an address to see connected two-shade purple slope shading for hillside area that could drain toward it if ditches and pipes fail, along with nearest mapped channels and per-home sources.
- **Live conditions:** View nearby weather stations, USGS Big Rock Ridge soil and rain sensors, creek gauges, and official National Weather Service alerts.
- **Community corrections:** Use **Add ditch** to mark a missing ditch or **Comment** to pin a note to the map. Comment emails are required for owner follow-up only, are never shown publicly, and are not stored in public lists. Comments with links, contact details, or flagged language wait for owner review before appearing.

## Known limits

- Reported ditch lines were traced from terrain and neighbor descriptions and still need checking on the ground.
- Some private pipes, debris racks, and retaining walls are missing.
- Rain traces and home exposure omit soil infiltration, pipe capacity, and travel time. Line width and motion show relative amounts, not measured flow, depth, speed, or flood probability.
- "If drains fail" uses ground slope alone on a 6 m grid, with no ditches, pipes, curbs, or gutters. Coral marks 20 or more hillside acres, amber marks 5 to under 20, lavender marks streets with past damage reports, and turquoise marks proximity to a ditch or channel. These cutoffs were checked only against Mt Palomar Ct and Mt Tenaya, and no geologist or engineer has reviewed them. Several homes on Mt Darwin Ct, damaged in 2006, score low.
- "Beside" means within about 60 ft of a mapped ditch or channel. No geologist has reviewed that cutoff.
- 65 of 3,017 addresses (none on LVHA streets) have no building outline, so their color does not show on the map. Their address cards still work.
- Roof shapes come from a past lidar survey. Newer additions will not show, and roofs hidden by trees appear as plain boxes.
- Exposure is sensitive to exact building placement. Shifting outlines by about 10 ft moved some homes between colors.
- Miller Creek has no live gauge.
- Weather Underground station KCASANRA852 history starts December 30, 2026, when this map began recording it.
- The Big Rock station's published position is rounded and may be off.

## Sources

- **Terrain:** [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program) (1 m in the neighborhood, 3 m in the wider valley, 30 m in the surrounding hills)
- **Aerial imagery:** [USGS The National Map](https://apps.nationalmap.gov/viewer/)
- **Addresses:** [Marin County address points](https://gisopendata.marincounty.gov/datasets/72f8b207d6d241618d66d983a14346ea/explore)
- **Storm pipes, catch basins, and channels:** [Marin County storm drains](https://gisopendata.marincounty.gov/datasets/493287fbc7044512918333c57470feb0/explore) and [City of San Rafael channels via Marin County](https://gisopendata.marincounty.gov/datasets/3abfefa82cdb464385cc36c8d4803f66/explore)
- **Building outlines:** [Marin County building footprints](https://gisopendata.marincounty.gov/datasets/5d3f9cc7541d4a539a53cf43484dd19a/explore), with gaps filled from [OpenStreetMap](https://www.openstreetmap.org/copyright)
- **Roof shapes and heights:** [Marin County lidar survey](https://gis.marinpublic.com/arcgis/rest/services/LIDAR/DSM_Harn/ImageServer)
- **Streets and creek lines:** [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- **Orris Terrace flood zones** come from the [FEMA National Flood Hazard Layer](https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28). Run `python3 build/orris_zones.py` with Shapely 2 and curl after updating the building outlines. The cards use the building footprint and report when a zone boundary crosses it. Purple shading shows modeled steep hillside contributions, separate from FEMA flood zones. Run `node tests/orris.cjs` to check the shading against the stored acreage.
- **Past street damage (Lucas Valley):** [LVHA Emergency Response guide](https://www.lvha.org/emergency-response/) (member sign-in, street-level reports only, not individual homes)
- **Hill sensors:** [USGS BALT2](https://www.usgs.gov/programs/landslide-hazards/science/san-francisco-bay-area-marin-county-balt2-site-near-san-rafael) (sensor positions from [USGS data release doi.org/10.5066/P13T8KQH](https://doi.org/10.5066/P13T8KQH))
- **Weather, creek gauges, alerts, and forecast:** [National Weather Service](https://forecast.weather.gov/MapClick.php?lat=38.032&lon=-122.577), [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/), [Marin County OneRain](https://marin.onerain.com/), [USGS Water Data](https://waterdata.usgs.gov/), [NOAA National Water Prediction Service](https://water.noaa.gov/), and [Weather Underground KCASANRA852](https://www.wunderground.com/dashboard/pws/KCASANRA852)

## Upper Miller Creek

Choose **Explore → Big Rock & the headwaters** or open `/#big-rock`. The relief extends 1,728 metres west and north beyond the original home grid. The extension uses [Mapzen terrain](https://registry.opendata.aws/terrain-tiles/), USGS National Map imagery and OpenStreetMap's [Big Rock](https://www.openstreetmap.org/way/891794867) and [Miller Creek](https://www.openstreetmap.org/way/1083068639). See the [watershed description](https://www.streetstocreeks.org/miller-creek-watershed).

Rain touching the extension uses a six-metre surface model for the entire stroke. The drain comparison and home calculations retain the original coverage. The rectangular display includes neighboring slopes outside the watershed. It does not delineate a surveyed watershed boundary.

Rebuild the additional assets with `python3 build/headwaters.py /path/to/cache` using NumPy, SciPy, Pillow, pyproj and curl. Run `node tests/headwaters.cjs` to check grid alignment and downstream continuity.

## Make one for another place

Choose **Make yours** in the map footer or Explore. Download the [skill ZIP](public/watershed-map.zip), attach it to an AI coding assistant with Python and internet access, then paste the prompt from the guide. The assistant asks for a center and radius and builds the map in its own workspace. No location or email is needed to copy the prompt or download the skill.

After editing the skill, run `python3 build/package_skill.py` to refresh the download and `python3 build/package_skill.py --check` to verify it.

The [watershed-map skill](skill/watershed-map/SKILL.md) generates a circular 3D terrain map from a center and radius with downhill-draining tap and hold rain. It also includes [evacuation and wildfire instructions](skill/watershed-map/references/evac.md) for adding an optional Escape the fire mode in the same Cloudflare Worker. The generator was tested in Berkeley. Address cards, infrastructure, gauges, road bottlenecks, and historical reports require separate local records and checks.

## What is here

| Path | What it is |
|---|---|
| `public/index.html` | The Follow the water map page and 3D terrain rendering |
| `public/table.css` | Controls, mode switcher, upper-screen gesture icons, and responsive layout |
| `public/runoff.js` | Interactive rain brush and downhill-draining runoff path model |
| `public/sky.js` | Real-time sun, stars, and sky palette |
| `public/evac/` | Escape the fire 3D evacuation and wildfire simulator (`index.html`, `style.css`, `app.js`, `sim.js`, `fire.js`, `data/network.json`) |
| `public/build.html`, `public/watershed-map.zip` | Make yours guide and packaged skill download |
| `public/data.js`, `public/orris.js` | Terrain, imagery, buildings, addresses, ditches, and pipes |
| `public/roofs.bin`, `public/roofs-orris.bin` | Roof shapes, generated by `build/roofs.py` |
| `src/worker.mjs` | HTTP routes and scheduled feed refresh |
| `src/feeds.mjs` | Weather station, creek gauge, alert, and forecast fetchers |
| `src/marks.mjs` | Neighbor-submitted ditch marks |
| `src/comments.mjs` | Pinned comments and moderation rules |
| `build/ditches.py` | Neighbor-reported ditch lines |
| `build/flow2.py`, `flow3.py`, `build3.py`, `build_orris.py` | Drainage routing and map data builders |
| `build/expose.py`, `spread.py` | Per-home hillside exposure calculation |
| `build/photos.py`, `buildings.py`, `roofs.py` | Imagery tiles, building footprints, and lidar roof builders |
| `build/package_skill.py` | Packages `skill/watershed-map/` into `public/watershed-map.zip` |
| `build/inputs/` | Marin County storm pipes, catch basins, channels, and structures |
| `evac/build/fetch_osm.mjs`, `evac/tests/sim.cjs` | OpenStreetMap road-network builder and evacuation/wildfire tests |
| `tests/runoff.cjs`, `tests/sky.cjs`, `tests/orris.cjs`, `tests/headwaters.cjs` | Unit checks for runoff, sky, Orris Terrace, and headwaters |
| `skill/watershed-map/` | Instructions and generator for Follow the water and optional Escape the fire maps |

The scripts in `build/` depend on large terrain, imagery, building, and address source downloads that are not stored in this repository. They will not run from this repo alone.

## Run your own copy

Requires Node.js. The site runs as a Cloudflare Worker (`wrangler.jsonc`) serving static files from `public/` and live endpoints from `src/`.

```bash
npx wrangler dev
```

To run the checks:

```bash
node tests/runoff.cjs && node tests/sky.cjs && node tests/orris.cjs && node tests/headwaters.cjs && node evac/tests/sim.cjs
python3 build/package_skill.py --check
```

To deploy your own copy to a Cloudflare account:

```bash
npx wrangler login --device
npx wrangler deploy
```

## License

The code is under the [MIT License](LICENSE). Fork it, change it, and reuse it, including commercially, as long as you keep the license notice.

The license covers this project's code only. The data in `public/*.js`, `public/lots.json`, and `build/inputs/` comes from the sources above and keeps their terms. In particular, OpenStreetMap data is under the [Open Database License](https://www.openstreetmap.org/copyright). Check each source before reusing its data.
