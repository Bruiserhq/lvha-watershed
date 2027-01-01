# Interface rules

Use these rules for a full neighborhood map. Only show controls backed by local data.

## On screen at rest

- Keep the terrain central. Place search, Explore and Layers together in one bottom-center pill dock on desktop. On phones expand tools from one thumb-sized button. Keep active alerts visible.
- Keep panels near their controls. Preserve the camera when opening one.
- Guide gestures with subtle, boxless floating white animated icons in the upper screen (click, click and hold, drag, Shift + drag on desktop; tap, hold, drag, two fingers on phones). Avoid cluttering the bottom bar with instruction pills. Hide them during dialogs, active water traces, cards and menus.
- Keep map limits, source links and local emergency guidance accessible in the footer.

## Opening notice

Shown on direct load as a blunt ridgeline dialog (`"Assume this map is wrong."` for watershed, `"Assume this model is rough."` for evacuation) with one button. It says who made the map, that nobody qualified has checked it, that much of it is likely wrong, that it must not be used to decide whether to stay or leave, and to call 911 in an emergency. Link to the county's official alert sign-up and code repository. Skip re-showing it only when switching modes inside the same tab after the user has already dismissed it.

## Home card

In this order:

1. Address
2. One plain line on exposure, with its color
3. One or two sentences on why, starting with past damage if there is any
4. Three or four facts
5. One line on what this is not
6. **Sources**, closed until tapped
7. **Does this look wrong? Tell us**

Sources never appear as footnotes, badges or icons beside each number.

## Colors

- Coral: most hillside water if drains fail (20+ acres in Lucas Valley)
- Amber: moderate hillside water if drains fail (5 to under 20 acres)
- Lavender: documented past street damage at the geographic precision of the source
- Turquoise: near a mapped ditch or channel
- Yellow: ditches people reported
- Blue: water with drains working (orange when comparing blocked drains)
- Purple (connected two-shade slope overlay on home cards): bright purple for steep hillside slopes draining to the home, lighter purple for gentler connecting downhill paths
- Warm cream: neutral buildings with no flagged exposure. Never green. Green reads as safe.

Every color also has words. Anyone can turn home colors off.

## Layers

Primary map data (home colors, storm drains, ditches, and comments) stays visible by default, while live station badges and any radio-tower prompt appear after the opening cloud cue fades and then fade off together. Keep `Stations and sensors` and `Show all data` switches in Layers so users can bring them back anytime. Put map style first, then home colors, then switches for stations, drains and ditches, 3D buildings, hill shading, animation and optional wildlife or comments, then the line key. Home colors are drawn on the buildings, so turning buildings off hides them. Say so in the label.

## Water

Tap a hillside for one path. Hold to grow a rain cloud, or drag while holding to paint rain across slopes. On phones and touchscreens, offset rain clouds above and to the left of the touchpoint (clamped near screen edges with fallback to the exact tap) so the thumb or finger does not block the cloud, while keeping address, station, comment, ditch, and single-tap selection exact. Painted rain spots and runoff streams drain downhill after release (uphill edges clear first while water flows down channels until the map is clean; single taps pause briefly so the path can be read, then drain out too). Right after the opening notice closes and the overview camera settles, run a brief automatic demo that shows on-map click and click-and-hold pointer cues over the hillside right before the trickle and rain cloud appear, then sweeps a rain shower that drains downhill, followed by any radio-tower callout fading off with live sensor badges. Skip the auto-demo under reduced motion, and keep active prompts running without overwriting the user's own water if the user starts engaging. Offer working versus blocked comparisons only where local drainage data supports both. Respect reduced motion and provide an animation switch.

## Sky and night light

Compute real-time sun position, twilight palette, and bright star positions once at load (rounded to about 15 minutes) from the local latitude and longitude so the sky stays accurate without constant polling. When the sky is dim or dark, show a persistent map-light toggle button on the right camera rail so users can brighten the terrain on demand.

## Mode switcher and Evacuation UI

When both Storm and Evacuation modes exist, add a compact typography-only segmented pill under the serif place title (`STORM | EVACUATION`, small tracked uppercase caps with no icons). Preserve the camera pose across switches using `sessionStorage` so users land in the same spot, and hide the toggle on sub-areas without evacuation mode.

In **Evacuation**, mirror the watershed map's dark-glass style, serif masthead, bottom pill dock (`Play`, speed, reset, gate toggle, `Drop fire`, `Views`, `Controls`), right camera rail (night light, compass, `2D/3D`, `+`, `-`), ridgeline limits dialog, and footer. Place the live evacuation time distribution curve in a collapsible card at top right (folding to one bar on phones). Highlight jams with glowing red and amber pavement ribbons and subtle ground rings, and save jam details, cause, counts, waits, signals, gate status, fire stats, and responder status for rollover on desktop or tap on phone. Never leave floating `Jam` popups over the valley. See [evacuation rules](evac.md).

## Comments

- Keep a single speech-bubble toggle beside the camera controls that shows comment pins and activates the ground cursor marker together.
- Email is required and never shown publicly. It is not verified. Name is optional.
- Invite correction: "A lot of this map is probably wrong. If you know better, please say so."
- On a home, offer reasons: ditch is closer or farther, something is missing, another threat, rating too high or too low.
- Screen automatically. Hold anything with abuse, links or contact details for the owner. If screening is down, hold it.
- Say that nobody watches comments for emergencies.

Only one tool is active at a time. Escape and **Done** end it.

## Stations

A small label with one live number. Hover for a quick look, click for readings, charts and history. Show the time of the reading and link to the source.

## Look

- One dark theme. Panels are near-black translucent glass, with one cool cyan accent for actions (and warm ember orange only for active wildfire controls).
- Start in shaded relief for watershed view and satellite for evacuation view, offering alternate styles when supported.
- Sharp photos load only near the camera, so opening stays fast.
- Street labels never overlap.
- On phones, cards are bottom sheets and tool labels sit under their icons. Tap targets are at least 44 px.

## Words

Short sentences. Plain words. No jargon, no exclamation points, no em dashes. "Hillside draining here", not "contributing area". Give distances in feet up to about a thousand, then miles. Round estimates, and say "about".
