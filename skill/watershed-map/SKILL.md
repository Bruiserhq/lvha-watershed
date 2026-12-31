---
name: watershed-map
description: Build a navigable 3D drainage map for any area in the United States from a ZIP code, address, lat/long and radius, or a polygon (KML, KMZ or GeoJSON). Finds and checks the local data itself, cites every fact, and shows where hill water could go if drains fail. Use for "make one of these maps for my neighborhood", watershed, flood, mudflow or debris flow maps of a specific place.
---

# Watershed map

Give it a place. It builds a 3D map that anyone can search by address, showing where water runs, what drains toward each home, live gauges and where every fact came from.

The reference build is https://github.com/Bruiserhq/lvha-watershed. Start from its page and scripts. Do not start from a blank file.

Two rulebooks. Read both before building:

- `references/data.md`: how to find, check, cite and fill in data for an area nobody has mapped before.
- `references/ui.md`: what the page contains, how it behaves and how it words risk.

## Input

| They give | Do this |
|---|---|
| ZIP code | Use the Census ZCTA boundary. If it is over 15 sq km, ask which neighborhood, or use the part they name. |
| Address or lat/long | Use the radius given. With none, use 1.5 km. |
| Polygon (KML, KMZ, GeoJSON) | Use it as the area people can search. |

The area people search is not the area to compute. Extend the terrain uphill to the ridge line, so every drop that can reach a home starts inside the grid, and downhill to the first named creek or river. Check this: if a home's contributing area touches the grid edge, the grid is too small.

Ask a question only if the place is ambiguous. Otherwise pick defaults and say what they were.

## Steps

1. **Fix the area.** Resolve the input, work out the state, county and city, choose the UTM zone, and set the compute area.
2. **Find the data.** Follow `references/data.md`. Write `sources.json` as you go: one entry per layer with its URL, owner, date, terms, coverage, and status (`found`, `partial`, `missing`).
3. **Show the source list before building.** One short table: what was found, what is missing, and what the map will not be able to say because of it.
4. **Compute.** Trace flow twice: once with known ditches and pipes working, once with none of them. The second is the "if drains fail" result and it sets home colors.
5. **Build the page.** Follow `references/ui.md`.
6. **Check it.** Run every check below.
7. **Deliver.** Give a private preview first. Publish only when the person says to.

## Checks

- Every home card renders with no blank, `NaN` or `undefined`, and has a source for every fact.
- Pick five homes. Compare computed drainage with a satellite photo and the terrain. Streams must sit in the low ground, not on streets or roofs.
- Find a place with known past flooding or slides. If those homes score low, the method is wrong for this terrain. Fix it, or say so on the map.
- Neighbors on the same drainage should not get very different results. If they do, find out why.
- Open every source link.
- Test at 1440, 820, 390 and 320 px wide.
- Ask someone who lives there to check the ditches and creeks. Local knowledge beats terrain data. Until then, those lines are labeled unconfirmed.

## Never

- Never call a home safe, or give odds of a slide or flood.
- Never fill a gap with a guess. Say it is missing.
- Never show who lives at an address, or single out the person who asked for the map.
- Never publish a commenter's email.
