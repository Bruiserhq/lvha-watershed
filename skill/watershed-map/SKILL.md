---
name: watershed-map
description: Build a private interactive 3D drainage map around a center point and radius, with an optional matching evacuation and wildfire mode. Use for requests to trace hillside runoff, make a watershed relief map for a neighborhood, add a Follow the water / Escape the fire switcher, or adapt the Lucas Valley map to coordinates, an address, a ZIP code or a boundary.
---

# Watershed map

## Start with a private preview

Work in the extracted watershed-map directory. If the user has not specified a center and radius, ask for the missing details together and suggest one mile. A town and state, public landmark or pin is enough. If you cannot execute Python or download terrain, say which capability is missing. Never claim a map was generated without opening the output.

Build the circular preview with the included script. Use the [Lucas Valley repository](https://github.com/Bruiserhq/lvha-watershed) as the reference for the full neighborhood map, including downhill-draining rain, connected two-shade purple slope drainage, real-time sky and stars with a night light button, floating upper-screen gesture icons, and the optional **Escape the fire** evacuation mode. When a feature depends on missing local records, show the working terrain first and explain the gap.

## Locate the center

Resolve the pin to WGS84 latitude then longitude. Verify the place and hemisphere against a map. Ask only when the location or units are ambiguous. If the user accepts the suggested radius, pass `--radius 1 --unit mi`. Preserve any supplied radius exactly. A radius measures distance from the center to the edge.

For a US ZIP use the Census ZCTA as an approximate boundary. For GeoJSON, KML or KMZ validate the boundary and projection. Use an enclosing circle for a preliminary view only. Clip the final display and address selection to the requested polygon.

Keep names, emails, notes and private addresses out of commands, filenames, titles and public artifacts. The map includes exact coordinates. Confirm the intended public center before publishing. The tile service receives tile coordinates. Use an approved local dataset for sensitive locations.

## Generate a terrain preview

Run from this skill directory with Python 3.9+, curl and a virtual environment. Choose a fresh output directory.

```sh
python3 -m venv /tmp/watershed-env
/tmp/watershed-env/bin/python -m pip install -r scripts/requirements.txt
/tmp/watershed-env/bin/python scripts/build_radius.py \
  --center 37.8715 -122.273 --radius 1 --unit mi \
  --name Berkeley --out /tmp/berkeley-map
```

Use m, km or mi. Supported radii are 100 m through 50 km within tile coverage near ±85° latitude. For larger regions use an appropriate regional elevation model or split the study into overlapping catchments. Never silently shrink a request.

Open `index.html` with WebGL and internet access for Three.js. Keep `sources.json` alongside it. It records the center, projection, radius, spacing, maximum depression fill, build time and tile URLs. Use `--cache` with a new directory for fresh tiles. Build time is separate from survey date.

The preview supports tapping to trace one downhill path and holding to paint rain; after release, wet paths drain downhill until the map is clear. The builder samples [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on a centered grid up to 361 cells across. It fills depressions on a square 2.6 radii wide and traces each cell to one downhill neighbor. Ties on flats are arbitrary. Only the circle is shown. Paths stop at its edge. Padding cannot establish complete upstream coverage. Do not infer individual ditches, damage, flood depth, safety or property exposure from this preview.

## Build a full neighborhood map when requested

1. Read [data rules](references/data.md) and [interface rules](references/ui.md). Start from the [Lucas Valley project](https://github.com/Bruiserhq/lvha-watershed). Its build scripts require external inputs. Replace area-specific projections, bounds, labels, sky coordinates, alerts, feeds and contacts. Keep unrelated areas and private records separate.
2. Inventory local elevation, imagery, buildings, streets, storm infrastructure and gauges. Record each source, owner, date, terms, coverage and verification status in the manifest. Show gaps before drawing conclusions. Outside the US use local agencies and units.
3. Extend computation uphill to ridges and downstream to receiving water. Expand again if a selected home's contributing area touches the calculation boundary. Keep the requested display radius. Compare surface paths with mapped drainage only where connections and directions are supported.
4. Regenerate roofs in building order. Cite every card fact, distinguish reported observations from calculations and avoid applying street history to individual buildings. Check at least five addresses against imagery and compare known events. Explain discrepancies. Omit unsupported features and never transfer Marin thresholds or emergency links by default.
5. **Optional Escape the fire mode:** If the user asks for an evacuation or wildfire simulator, read [evacuation rules](references/evac.md). Add `/evac/` in the same Cloudflare Worker's `./public` directory, mirror the watershed UI, link both modes with a top-left mode switcher that preserves camera pose, keep jam details on rollover or tap only, make fire drops instant with non-blocking forecast updates, and route emergency units to the active fire perimeter.

## Verify and deliver

Run `python -B scripts/test_radius.py` in the environment. Check coordinates, scale, edge clipping, low points and flat stretches against independent local mapping. Test tap, hold, downhill drain, rotation, zoom, clear, reset and source links at phone and desktop widths. For a full map also check search, layers, sky/night light, keyboard access and private submissions locally. If evacuation mode is included, also run traffic completion, fire spread, forecast speed and responder staging checks. Deliver a private preview and source manifest. Publish only on request.
