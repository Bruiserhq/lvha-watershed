# Data rules

## Order of trust

1. What a resident or official saw on the ground, with a date
2. City or county records for that exact place
3. State records
4. National datasets
5. What we computed from those

A higher source wins a conflict. If a resident corrects the map and a dataset disagrees, draw what they said, label it as reported, and tell them about the disagreement.

## National layers, good for all 50 states

Look for these first. Endpoints move, so confirm each one responds before relying on it.

| Layer | Where | Notes |
|---|---|---|
| Terrain | USGS 3DEP | 1 m where lidar exists, else 1/3 arc-second (about 10 m). Check which one you got. Below 3 m detail, ditches are invisible. |
| Aerial photos | USGS National Map (NAIP) | Public domain. The sharp service is slow, so download once in blocks, retry and cache. |
| Streams | USGS 3D Hydrography Program or NHD | |
| Building outlines | County building footprints first, then OpenStreetMap or FEMA USA Structures for gaps | Never rely on OpenStreetMap alone. Overlay every source on the lidar surface and shift any that sit off the roofs. |
| Roof shapes and heights | Lidar surface model minus bare ground, from the county or the USGS point cloud | Gives real ridges, flat roofs and courtyards. Use plain boxes where trees hide the roof, and say so. |
| Streets, creek names | OpenStreetMap | Credit required. |
| Flood zones | FEMA National Flood Hazard Layer | A rating, not a forecast. Link to the address search on msc.fema.gov. |
| Alerts and forecast | National Weather Service API | |
| Creek and rain gauges | USGS Water Data, NOAA | Note how far the nearest one is. |
| Past slides | USGS landslide inventory, state geological survey | |
| Boundaries | Census TIGERweb | ZIP areas, county and city. |

Alaska and Hawaii have patchier terrain and photo coverage. Check before promising anything.

## Local layers

Storm pipes, catch basins, ditches, addresses and parcels belong to whoever runs the drains. For each layer, stop at the first good answer:

1. The county's open data site or ArcGIS REST directory. Search for storm, drainage, pipe, culvert, catch basin, channel, situs, address, parcel.
2. The city's, if the place is inside city limits.
3. The flood control or public works district.
4. ArcGIS Online, searched by county name and layer, checking that the owner is the agency.
5. A regional or state GIS clearinghouse.
6. For addresses only: the National Address Database, then OpenStreetMap.
7. For past damage: HOA or city hazard plans, public works reports, local news. Cite the document and page.

Then check what you found:

- Does it cover this area, or does it stop at the city line?
- When was it last edited?
- Do the pipes connect to inlets and outfalls that make sense against the terrain?
- What are the reuse terms? If none are posted, say so. Do not assume public domain.

Respect sign-ins and limits. Do not work around a login. Use a plain client name and never send the person's name, email or project in a request.

## When something is missing

| Missing | The map does this |
|---|---|
| Storm pipes | Leaves the layer out and says "This county doesn't publish storm pipes" in Layers and About. Still shows the "if drains fail" result, which doesn't need them. |
| Ditches | Traces candidates from 1 m terrain only if they are clear. Labels them unconfirmed. Otherwise relies on people adding them. |
| 1 m terrain | Uses the coarser grid, widens the "near a channel" distance, and says how coarse it is on the card. |
| A nearby gauge | Says there isn't one. Does not stand in a distant one without its distance. |
| Past damage | Says no records were found. That is not the same as no damage. |

## Every fact has one of four labels

- **Record:** looked up. Link to that exact record or address.
- **Our measurement:** a distance or height we measured between things in other sources. Name both.
- **Our estimate:** computed. Name the source it is based on and link to the method.
- **Reported:** a person or document said so. Name the document and page, or "a neighbor", with the date.

Link as deep as the source allows: the address record, the map at that spot, the stream's own page. If a source needs a sign-in, say so beside the link. If a fact cannot be traced, the card says that.

## Computing drainage

- Use one flat, metric grid (the local UTM zone). Reproject everything to it once.
- Fill pits before tracing flow, or water stops in every backyard.
- **Drains working:** lower the terrain along ditches and pipes so flow follows them.
- **Drains fail:** leave them all out, and spread flow across downhill neighbors. A single path makes the house next door look dry when it isn't.
- Score a home by the acres of steep hillside whose water can reach its walls or yard, not by distance to a line.
- The reference cutoffs are 20 acres for most exposed and 5 for exposed. They were set for one valley and no engineer has reviewed them. Recheck them against past damage in each new place, and publish the cutoffs used.
- A house on a bluff can be close to a creek and not exposed. Compare heights as well as distance.

## Live readings

Fetch on a server on a schedule, store history, and serve the last good value with its time. Never let a page call a gauge directly. Drop readings older than a few hours rather than showing them as current. Check units: a 15 minute rain rate in inches per hour is not inches fallen.

## Check the buildings

- Count addresses with no building, and compare the map from above with the aerial photo. Fix gaps before publishing.
- Match each address to the outline it falls inside. Only then use the nearest building of house size, within about 16 m.
- Home colors are drawn on buildings, so a missing building hides an exposed home. List any that remain in the known limits.
- Remeasure exposure after changing outlines, and report how many homes changed color.
