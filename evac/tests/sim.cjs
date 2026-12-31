const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation, compareScenarios, forecastDistribution } = require('../../public/evac/sim.js');
const { createFireModel } = require('../../public/evac/fire.js');

const net = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'evac', 'data', 'network.json'), 'utf8'));

// 1. Driver randomness & collision-free spacing variance
const randSim = createSimulation(net, { gateOpen: true, occupancyPct: 75, staggerMin: 25, emergencyMode: 'active', seed: 2026 });
let minGap = Infinity, maxStd = 0;
for (let i = 0; i < 36; i++) {
  randSim.advance(30);
  const g = randSim.getGapStats();
  if (g.count > 10) {
    if (g.min < minGap) minGap = g.min;
    if (g.std > maxStd) maxStd = g.std;
  }
}
console.log('Spacing stats: minGap=' + minGap.toFixed(2) + 'm, maxStd=' + maxStd.toFixed(2) + 'm');
assert.ok(minGap >= 1.45, `Cars overlapped: minGap=${minGap}`);
assert.ok(maxStd > 0.4, `Spacing looked robotic/uniform: maxStd=${maxStd}`);

// 2. Live jam hotspots mid-evacuation
const hotspots = randSim.getHotspots();
console.log('Hotspots mid-evac:', hotspots.length, hotspots.slice(0, 3).map(h => `${h.name} (${h.cause}: ${h.stoppedCars} stopped, ${h.avgMph} mph, ${h.queueMeters}m)`));
assert.ok(hotspots.length >= 1, 'Expected at least 1 active jam hotspot mid-evacuation');
assert.ok(hotspots[0].stoppedCars > 0 && hotspots[0].queueMeters > 0 && hotspots[0].avgMph < 15);

// 3. Distribution forecast & occupancy sensitivity & seed variability
const f40 = forecastDistribution(net, { occupancyPct: 40, staggerMin: 30, carsPerHome: 1.5, seed: 2026 });
const t0f = Date.now();
const f75 = forecastDistribution(net, { occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5, seed: 2026 });
console.log('forecastDistribution 75% ms:', Date.now() - t0f);
const f95 = forecastDistribution(net, { occupancyPct: 95, staggerMin: 30, carsPerHome: 1.5, seed: 2026 });
const fSeed2 = forecastDistribution(net, { occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5, seed: 9999 });
for (const f of [f40, f75, f95]) {
  assert.equal(f.exitDist.count, f.totalCars);
  assert.equal(f.exitDist.bins.length, 32);
  assert.ok(f.exitDist.low <= f.exitDist.median && f.exitDist.median <= f.exitDist.p90 && f.exitDist.p90 <= f.exitDist.high);
  assert.ok(f.driveDist.mean > 0 && f.driveDist.bins.length === 32);
}
assert.ok(f95.exitDist.median > f40.exitDist.median && f95.exitDist.mean > f40.exitDist.mean && f95.exitDist.high > f40.exitDist.high);
assert.notEqual(f75.exitDist.mean, fSeed2.exitDist.mean, 'Different seeds should produce varied draws');
console.log('Dist 40% med/90th/high:', (f40.exitDist.median / 60).toFixed(1), (f40.exitDist.p90 / 60).toFixed(1), (f40.exitDist.high / 60).toFixed(1));
console.log('Dist 75% med/90th/high:', (f75.exitDist.median / 60).toFixed(1), (f75.exitDist.p90 / 60).toFixed(1), (f75.exitDist.high / 60).toFixed(1));
console.log('Dist 95% med/90th/high:', (f95.exitDist.median / 60).toFixed(1), (f95.exitDist.p90 / 60).toFixed(1), (f95.exitDist.high / 60).toFixed(1));

// 4. Dry westerly wildfire spread & fire avoidance
const fm = createFireModel({ network: net, windMph: 8, seed: 2026 });
const ix = -600, iz = 400;
fm.ignite(ix, iz, 36);
fm.advance(1200); // 20 min dry westerly wind
const fp = fm.getFrontPoints(400);
let maxEast = 0, maxWest = 0;
for (const [fx] of fp) {
  if (fx - ix > maxEast) maxEast = fx - ix;
  if (ix - fx > maxWest) maxWest = ix - fx;
}
console.log('Fire 20m @ 8mph W:', fm.getStats(net.homes), 'east=', Math.round(maxEast) + 'm', 'west=', Math.round(maxWest) + 'm');
assert.ok(maxEast > maxWest * 1.8, `Expected fire to spread much farther east downwind: east=${maxEast} west=${maxWest}`);
assert.ok(fm.getStats(net.homes).acresBurned > 10);

// Fire directly on Lucas Valley Rd must block road edges and prevent cars entering flames.
const lvrEdge = net.edges.find(e => /lucas valley/i.test(e.name) && e.rank >= 3 && nodesMidLon(e, net) > -122.572 && nodesMidLon(e, net) < -122.566);
assert.ok(lvrEdge, 'Expected central Lucas Valley Rd edge');
const fmRoad = createFireModel({ network: net, windMph: 8, seed: 2026 });
const fireSim = createSimulation(net, { gateOpen: true, occupancyPct: 75, staggerMin: 25, emergencyMode: 'light', seed: 2026 }, fmRoad);
fireSim.advance(300);
const midPtIdx = ((lvrEdge.pts.length / 2) >> 1) * 2;
fmRoad.ignite(lvrEdge.pts[midPtIdx], lvrEdge.pts[midPtIdx + 1], 45);
fireSim.onFireChanged();
const fb = fireSim.getFireBlocked();
assert.ok(fireSim.getSummary().fireBlockedEdges > 0, 'Expected fire to block road edges');
fireSim.advance(600);
const fSum = fireSim.getSummary();
console.log('Fire avoidance mid-run:', { blockedEdges: fSum.fireBlockedEdges, idylCrossings: fSum.connectorCrossings, exited: fSum.exited, active: fSum.active, rerouted: fSum.fireRerouted });
assert.ok(fSum.fireBlockedEdges > 0);
assert.ok(fb[lvrEdge.id] === 1 || fSum.fireBlockedEdges > 2);

// 4b. Fast fire forecast replay & responder perimeter staging
const fmFast = createFireModel({ network: net, windMph: 8, seed: 2026 });
fmFast.ignite(-600, 400, 48);
const tFast0 = Date.now();
const fFastRes = forecastDistribution(net, { occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5, emergencyMode: 'light', windMph: 8, seed: 2026 }, fmFast.snapshot(), () => 50, 18000);
const fastFireMs = Date.now() - tFast0;
console.log('Fast fire forecast ms:', fastFireMs, 'blocked:', fFastRes.fireBlockedEdges, 'exited:', fFastRes.exited, '/', fFastRes.totalCars);
assert.ok(fastFireMs < 2500, `Expected fast fire forecast < 2500ms, got ${fastFireMs}ms`);
assert.equal(fFastRes.exited, fFastRes.totalCars);

const fmResp = createFireModel({ network: net, windMph: 8, seed: 2026 });
const respSim = createSimulation(net, { gateOpen: true, occupancyPct: 75, staggerMin: 30, emergencyMode: 'light', seed: 2026 }, fmResp);
respSim.advance(60);
fmResp.ignite(180, -320, 48);
respSim.onFireChanged();
respSim.advance(450);
const vehs = [];
respSim.getVehicles(vehs);
const staged = vehs.filter(v => v.staged);
const respSum = respSim.getSummary();
console.log('Responder staging:', { staged: staged.length, activeEmg: respSum.emgActive, arrived: respSum.emgArrived, labels: staged.map(s => s.targetLabel) });
assert.ok(staged.length >= 1, 'Expected emergency units to stage at active fire perimeter');
const fpResp = fmResp.getFrontPoints(200);
for (const st of staged) {
  let dMin = Infinity;
  for (const [fx, fz] of fpResp) dMin = Math.min(dMin, Math.hypot(st.x - fx, st.z - fz));
  assert.ok(dMin <= 420, `Staged unit ${st.unitNum} too far from fire perimeter: ${Math.round(dMin)}m`);
}
respSim.advance(5400);
const respDone = respSim.getSummary();
console.log('Post-fire completion:', respDone.exited, '/', respDone.totalCars);
assert.equal(respDone.exited, respDone.totalCars, 'Staged units must not deadlock civilian evacuation');

// 5. Full completion check (0 stranded) at 75% and 100% occupancy without fire
const def = compareScenarios(net, { occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5, emergencyMode: 'light', seed: 2026 });
console.log('75% CLOSED:', fmt(def.closed));
console.log('75% OPEN:  ', fmt(def.open));
assert.equal(def.closed.exited, def.closed.totalCars);
assert.equal(def.open.exited, def.open.totalCars);
assert.equal(def.closed.connectorCrossings, 0);
assert.ok(def.open.connectorCrossings > 0 && def.open.connectorAvgMps <= 5.2);

const stress = compareScenarios(net, { occupancyPct: 100, staggerMin: 20, carsPerHome: 1.5, emergencyMode: 'active', seed: 42 }, 18000);
console.log('100% CLOSED:', fmt(stress.closed));
console.log('100% OPEN:  ', fmt(stress.open));
assert.equal(stress.closed.exited, stress.closed.totalCars);
assert.equal(stress.open.exited, stress.open.totalCars);

console.log('All randomness, distribution, hotspot, wildfire, and 3D evacuation tests passed.');

function nodesMidLon(e, net) {
  return (net.nodes[e.from].lon + net.nodes[e.to].lon) / 2;
}
function fmt(s) {
  const m = v => v === null ? 'n/a' : `${(v / 60).toFixed(1)}m`;
  return `cars=${s.totalCars} exited=${s.exited} t50=${m(s.t50)} t90=${m(s.t90)} t100=${m(s.t100)} idyl=${s.connectorCrossings}@${(s.connectorAvgMps * 2.23694).toFixed(1)}mph emg=${s.emgArrived}/${s.emgDispatched}`;
}
