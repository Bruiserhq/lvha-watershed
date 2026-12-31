const assert = require('node:assert/strict');
const sky = require('../public/sky.js');

// quantizeTime rounds to nearest 15-minute boundary within +-7.5 min.
for (const iso of [
  '2026-12-31T04:10:39Z',
  '2026-12-31T04:07:29Z',
  '2026-12-31T04:07:31Z',
  '2026-12-31T00:00:00Z',
  '2026-06-21T19:53:12Z',
]) {
  const raw = Date.parse(iso);
  const q = sky.quantizeTime(raw, 15);
  assert.equal(q % (15 * 60e3), 0, `not on 15m boundary: ${iso}`);
  assert(Math.abs(q - raw) <= 7.5 * 60e3, `drift > 7.5m: ${iso}`);
}

// parseSkyTime handles empty query, Pacific local time, and UTC.
const nowSample = Date.parse('2026-12-31T04:10:39Z');
const qNow = sky.parseSkyTime('', nowSample);
assert.equal(qNow.toISOString(), '2026-12-31T04:15:00.000Z');

const pacNoon = sky.parseSkyTime('?at=2026-12-30T12:12', nowSample);
assert.equal(pacNoon.toISOString(), '2026-12-30T20:12:00.000Z');

const pdtNoon = sky.parseSkyTime('?at=2026-06-21T13:12', nowSample);
assert.equal(pdtNoon.toISOString(), '2026-06-21T20:12:00.000Z');

const utcNight = sky.parseSkyTime('?at=2026-12-31T04:15:00Z', nowSample);
assert.equal(utcNight.toISOString(), '2026-12-31T04:15:00.000Z');

const lat = 38.03;
const lon = -122.57;

// Winter solar noon (Dec 30 2026, 12:12 PST)
const winterNoon = sky.skyState(new Date('2026-12-30T20:12:00Z'), lat, lon);
assert(winterNoon.sunAltDeg >= 28.0 && winterNoon.sunAltDeg <= 29.5, `winterNoon alt=${winterNoon.sunAltDeg}`);
assert(winterNoon.sunAzDeg >= 177 && winterNoon.sunAzDeg <= 183, `winterNoon az=${winterNoon.sunAzDeg}`);
assert(winterNoon.sunDir[2] > 0.85, `winterNoon z=${winterNoon.sunDir[2]}`);
assert.equal(winterNoon.phase, 'day');
assert.equal(winterNoon.starAlpha, 0);

// Summer solstice solar noon (Jun 21 2026, 13:12 PDT)
const summerNoon = sky.skyState(new Date('2026-06-21T20:12:00Z'), lat, lon);
assert(summerNoon.sunAltDeg >= 74.5 && summerNoon.sunAltDeg <= 76.2, `summerNoon alt=${summerNoon.sunAltDeg}`);
assert(summerNoon.sunAzDeg >= 177 && summerNoon.sunAzDeg <= 183, `summerNoon az=${summerNoon.sunAzDeg}`);

// Winter sunset (Dec 30 2026, 16:59 PST)
const winterSunset = sky.skyState(new Date('2026-12-31T00:59:00Z'), lat, lon);
assert(winterSunset.sunAltDeg >= -1.5 && winterSunset.sunAltDeg <= 1.5, `sunset alt=${winterSunset.sunAltDeg}`);
assert(winterSunset.sunAzDeg >= 238 && winterSunset.sunAzDeg <= 245, `sunset az=${winterSunset.sunAzDeg}`);
assert(winterSunset.sunDir[0] < -0.8 && winterSunset.sunDir[2] > 0.4, `sunset dir=${winterSunset.sunDir}`);

// Winter night (Dec 30 2026, 20:15 PST)
const night = sky.skyState(new Date('2026-12-31T04:15:00Z'), lat, lon);
assert(night.sunAltDeg < -35, `night alt=${night.sunAltDeg}`);
assert.equal(night.starAlpha, 1);
assert.equal(night.daylight, 0);
assert.equal(night.phase, 'night');

// Every star position must be a finite unit vector.
for (let i = 0; i < night.starCount; i++) {
  const k = i * 3;
  const x = night.stars.positions[k];
  const y = night.stars.positions[k + 1];
  const z = night.stars.positions[k + 2];
  const len = Math.hypot(x, y, z);
  assert(Number.isFinite(len) && Math.abs(len - 1) < 1e-4, `bad star vector at ${i}: ${len}`);
}

function findStar(raTarget, decTarget, maxDeg = 1.0) {
  for (let i = 0; i < night.starCount; i++) {
    const o = i * 4;
    const ra = sky.STARS[o] / 10;
    const dec = sky.STARS[o + 1] / 10;
    const dRa = Math.min(Math.abs(ra - raTarget), 360 - Math.abs(ra - raTarget));
    if (dRa <= maxDeg && Math.abs(dec - decTarget) <= maxDeg) {
      const k = i * 3;
      return {
        ra, dec,
        mag: sky.STARS[o + 2] / 10,
        kel: sky.STARS[o + 3] * 100,
        x: night.stars.positions[k],
        y: night.stars.positions[k + 1],
        z: night.stars.positions[k + 2],
        r: night.stars.colors[k],
        g: night.stars.colors[k + 1],
        b: night.stars.colors[k + 2],
        size: night.stars.sizes[i],
      };
    }
  }
  return null;
}

// Polaris: due North at altitude ~38.0 deg.
const polaris = findStar(38.0, 89.3, 1.0);
assert(polaris, 'Polaris missing');
const polarisAlt = Math.asin(polaris.y) * 180 / Math.PI;
assert(Math.abs(polarisAlt - lat) <= 1.2, `Polaris alt=${polarisAlt}`);
assert(polaris.z < -0.75 && Math.abs(polaris.x) < 0.04, `Polaris dir=(${polaris.x},${polaris.y},${polaris.z})`);

// Betelgeuse: warm red-orange, up in eastern sky at 20:15 PST Dec 30.
const betelgeuse = findStar(88.8, 7.4, 0.5);
assert(betelgeuse, 'Betelgeuse missing');
assert(betelgeuse.r > betelgeuse.b, `Betelgeuse should be warm: r=${betelgeuse.r} b=${betelgeuse.b}`);
assert(betelgeuse.x > 0.45 && betelgeuse.y > 0.45, `Betelgeuse dir=(${betelgeuse.x},${betelgeuse.y},${betelgeuse.z})`);

// Sirius: cool blue-white, up above southeastern horizon at 20:15 PST Dec 30.
const sirius = findStar(101.3, -16.7, 0.5);
assert(sirius, 'Sirius missing');
assert(sirius.b >= sirius.r, `Sirius should be cool: r=${sirius.r} b=${sirius.b}`);
assert(sirius.x > 0.55 && sirius.y > 0.12 && sirius.z > 0.45, `Sirius dir=(${sirius.x},${sirius.y},${sirius.z})`);

console.log(
  `Sky tests passed (${night.starCount} stars). ` +
  `winterNoon=${winterNoon.sunAltDeg.toFixed(1)}deg/${winterNoon.sunAzDeg.toFixed(1)}az, ` +
  `summerNoon=${summerNoon.sunAltDeg.toFixed(1)}deg, ` +
  `sunset=${winterSunset.sunAltDeg.toFixed(1)}deg/${winterSunset.sunAzDeg.toFixed(1)}az, ` +
  `night=${night.sunAltDeg.toFixed(1)}deg, ` +
  `Polaris=${polarisAlt.toFixed(1)}deg`
);
