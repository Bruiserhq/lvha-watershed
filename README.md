# Lucas Valley watershed map

An interactive relief model for exploring where hillside water could travel in Lucas Valley and Orris Terrace. Tap a hillside to trace one water path. Hold to form a cloud. The longer you hold, the wider the cloud grows and the harder it rains. Drag while holding to paint across ridges. Drag immediately to pan. Tap a home or search an address to see the hillside that could drain toward it. Select the place name to return to the overview.

Rain is strongest at the center and tapers to zero at the edge. Holding still adds more. Switch between working drains (blue) and blocked drains (orange) for the same stroke. The brush sums relative amounts at junctions. Line widths use a compressed scale for readability. Working drains use the mapped flow directions. Blocked drains trace steepest descent over the filled terrain. The separate home calculation spreads flow across multiple downhill neighbors. This omits infiltration, capacity and travel time. Line width and motion do not represent measured flow, depth, speed or probability.

The bottom bar has address search, **Explore** for viewpoints, history and community tools, and **Layers** for map features, styles and animation. **Local alerts** opens weather and official alert links. A brief opening camera move stops on interaction and is skipped for reduced motion, disabled animation and direct address links. After the opening notice closes, the overview shows all data for 4.5 seconds. Layers pulses as the extra data fades away. Open Layers during the preview to keep it or use **Show all data** to bring it back. **Turkey vultures** defaults to on in Relief and is independent of the data and water switches. Reduced motion keeps the birds hidden. The info button opens the sources. **Map limits** opens the full notice.

For information only. It is not an official warning or a geologist's assessment, and it cannot say whether a home is safe.

**Public map:** https://lvha-watershed.nick-f82.workers.dev

## Get to it in Cloudflare

1. Sign in at https://dash.cloudflare.com and pick the account it was deployed to.
2. Open **Workers & Pages**, then **lvha-watershed**.
3. The public address is on the worker's page and under **Settings > Domains & Routes**. It ends in `workers.dev`.

From there you can:

- **Take it offline:** Settings > Domains & Routes, then disable the `workers.dev` route.
- **Undo a bad update:** Deployments, then roll back to an earlier version.
- **Use your own address:** Settings > Domains & Routes > Add > Custom domain. The domain must be on the same Cloudflare account.
- **See errors:** Logs.

Anyone with the public address can open the map. Search engines are asked not to list it. The notice opens on each page load and can be reopened from Map limits. Its wording is in `public/index.html`, in the `dialog` element.

Anyone with the link can mark a ditch with the **Add ditch** button and leave a short note. Address results change only after the drainage is recalculated. People can delete only the marks they made on that device. The owner's browser can delete any mark.

Marks are kept in a Durable Object called `Marks`. To copy them out, open `/api/ditches` on the public address.

## Comments

Anyone with the link can press **Comment**, or **Does this look wrong? Tell us** on a home's card, and pin a comment to a spot on the ground. An email address is required but not checked. The authenticated owner endpoint includes email addresses. The map does not display them on comments or save them in local storage. The public comment list never includes them.

Each comment is screened by Llama Guard on Cloudflare Workers AI. Comments with links, contact details, swearing or anything flagged wait for the owner to approve them, and so does everything if the check fails or passes 150 in a day. That cap is there to stay inside Cloudflare's free daily allowance. The code is `src/comments.mjs`.

## Make one for another place

`skill/watershed-map` holds instructions an AI coding agent can follow to build this kind of map for another area in the United States: how to find and check local data, what to show when it is missing, and how the page should work. It has not been tried on a second place yet.

## Orris Terrace

A second, separate area: Orris Terrace in San Rafael, the hill above it and Gallinas Creek below. Open the water tank at 999 Old Lucas Valley Rd and select **Go to Orris Terrace**, or visit `?area=orris` directly. **Return to Lucas Valley** stays below the Orris Terrace title. It has its own data file, `public/orris.js`, written by `build/build_orris.py`. Pipes and ditches there come from City of San Rafael records shared by Marin County. Flood ratings are from FEMA's National Flood Hazard Layer.

## Update it

You need Node.js.

```bash
npx wrangler login --device
```

```bash
npx wrangler deploy
```

The first command prints a link and a code you can enter on any device. To try changes on your own computer first, run `npx wrangler dev`.

## What is here

| Path | What it is |
|---|---|
| `public/index.html` | The map page and terrain rendering |
| `public/table.css` | The relief map controls and responsive layout |
| `public/data.js` | Terrain, imagery, buildings, addresses, ditches and pipes |
| `src/worker.mjs` | Routes, plus the `Feeds` store that refreshes readings every 5 minutes |
| `src/feeds.mjs` | Reads each station, creek gauge, alert and forecast source, with history |
| `src/marks.mjs` | Ditch marks people add |
| `src/comments.mjs` | Comments and their screening |
| `build/photos.py` | Downloads sharp USGS photos and cuts them into tiles in `public/photo/`, loaded as people zoom in |
| `public/roofs.bin`, `public/roofs-orris.bin` | Roof shapes, made by `build/roofs.py` |
| `skill/watershed-map/` | Instructions for building this map somewhere else |
| `build/ditches.py` | Ditches reported by neighbors. Edit this to correct a ditch line. |
| `build/flow2.py`, `flow3.py`, `build3.py` | Work out where water runs and write `data.js` |
| `build/expose.py`, `spread.py` | For each home, the hillside area whose water could reach it if ditches and pipes fail |
| `build/inputs/` | Marin County storm pipes, catch basins, channels and structures |

The build scripts also need terrain, imagery, building and address downloads that are too large to keep here, and they expect a specific folder layout. They will not run from this repo alone.

## Sources

- Terrain: USGS 3DEP, 1 m in the neighborhood, 3 m in the wider valley, 30 m in the surrounding hills
- Imagery: USGS National Map
- Addresses, storm pipes and catch basins: Marin County
- Building outlines: Marin County, with OpenStreetMap filling gaps
- Roof shapes and heights: Marin County lidar survey
- Streets and the Miller Creek line: OpenStreetMap contributors
- Hill sensors: USGS BALT2. Positions from USGS data release doi.org/10.5066/P13T8KQH
- Weather stations: National Weather Service, Iowa Environmental Mesonet, Marin County OneRain and Weather Underground (KCASANRA852)
- Creek gauges: USGS and NOAA
- Alerts and forecast: National Weather Service

## Known limits

- Reported ditch lines were traced from terrain and descriptions and still need checking on the ground.
- Some private pipes, debris racks and walls are missing.
- "Beside" means within about 60 ft of a mapped ditch or channel. No geologist has reviewed that cutoff.
- "If drains fail" uses ground slope alone, on a 6 m grid, with no ditches, pipes, curbs or gutters. Coral is 20 or more hillside acres, amber is 5 to under 20. Lavender marks past damage and turquoise marks proximity to a ditch or channel. Those cutoffs were checked only against Mt Palomar Ct and Mt Tenaya, and no geologist or engineer has reviewed them. Several homes on Mt Darwin Ct, damaged in 2006, score low.
- 65 of 3,017 addresses, none on LVHA streets, have no building outline, so their color does not show on the map. Their address cards still work.
- Roofs come from a past survey. Additions since then will not show, and roofs hidden by trees are plain boxes.
- Exposure is sensitive to exactly where a building sits. Correcting outlines by about 10 ft moved some homes between colors.
- Miller Creek has no live gauge.
- KCASANRA852 history starts December 30, 2026, when this map began recording it.
- The Big Rock station's published position is rounded and may be off.

## License

The code is under the [MIT License](LICENSE). Fork it, change it and reuse it, including commercially, as long as you keep the license notice.

The license covers this project's code only. The data in `public/*.js`, `public/lots.json` and `build/inputs/` comes from the sources above and keeps their terms. In particular, OpenStreetMap data is under the [Open Database License](https://www.openstreetmap.org/copyright). Check each source before reusing its data.
