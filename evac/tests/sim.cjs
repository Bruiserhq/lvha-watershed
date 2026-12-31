const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation, compareScenarios } = require('../sim.js');

const net = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'network.json'), 'utf8'));
assert.ok(net.edges.some(e => e.isConnector && e.isPinch), 'Narrow pinch edges missing');
assert.ok(net.meta.emergencyOrigins.length > 0, 'Emergency origins missing');
assert.ok(net.meta.emergencyTargets.length >= 6, 'Emergency targets missing');
assert.ok(net.meta.signalClusters.length >= 4, 'Signal clusters missing');

// 1. Verify 4-state signal cycling (green, yellow, red).
const sigSim = createSimulation(net, { occupancyPct: 50, emergencyMode: 'off', seed: 11 });
const seenStates = new Set();
for (let i = 0; i < 100; i++) {
  for (const s of sigSim.getSignalStates()) { seenStates.add(s.ewState); seenStates.add(s.nsState); }
  sigSim.advance(1);
}
assert.ok(seenStates.has('green') && seenStates.has('yellow') && seenStates.has('red'), `States seen: ${[...seenStates]}`);

// 2. Verify minimum bumper-to-bumper spacing across active simulation (no overlapping vehicles).
const gapSim = createSimulation(net, { gateOpen: true, occupancyPct: 75, staggerMin: 25, emergencyMode: 'active', seed: 2026 });
let minGap = Infinity;
for (let i = 0; i < 36; i++) {
  gapSim.advance(30);
  const g = gapSim.getMinGap();
  if (g < minGap) minGap = g;
}
console.log('Min bumper-to-bumper gap observed:', minGap.toFixed(2) + 'm');
assert.ok(minGap >= 1.8, `Cars overlapped or followed too closely: minGap=${minGap}`);

// 3. Default 75% occupancy, 30 min stagger, 1.5 cars/home, light emergency traffic.
const def = compareScenarios(net, { occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5, emergencyMode: 'light', seed: 2026 });
console.log('=== 75% occupancy, 30m stagger, narrow gate, 4-state lights, light emergency ===');
console.log('CLOSED:', fmt(def.closed));
console.log('OPEN:  ', fmt(def.open));
assert.equal(def.closed.connectorCrossings, 0);
assert.ok(def.open.connectorCrossings > 0, 'Expected cars to use open Idylberry gate');
assert.ok(def.open.connectorAvgMps <= 5.2, `Narrow Idylberry speed too fast: ${def.open.connectorAvgMps.toFixed(2)} m/s`);
assert.equal(def.closed.exited, def.closed.totalCars, `Stranded (closed): ${def.closed.totalCars - def.closed.exited}`);
assert.equal(def.open.exited, def.open.totalCars, `Stranded (open): ${def.open.totalCars - def.open.exited}`);
assert.ok(def.closed.emgArrived > 0 && def.open.emgArrived > 0, 'Expected inbound emergency units to arrive');

// 4. 100% occupancy stress test with active emergency dispatches.
const stress = compareScenarios(net, { occupancyPct: 100, staggerMin: 20, carsPerHome: 1.5, emergencyMode: 'active', seed: 42 }, 18000);
console.log('=== 100% occupancy, 20m stagger, active emergency ===');
console.log('CLOSED:', fmt(stress.closed));
console.log('OPEN:  ', fmt(stress.open));
assert.equal(stress.closed.exited, stress.closed.totalCars, `Stranded (100% closed): ${stress.closed.totalCars - stress.closed.exited}`);
assert.equal(stress.open.exited, stress.open.totalCars, `Stranded (100% open): ${stress.open.totalCars - stress.open.exited}`);

// 5. On-demand fire engine dispatch test.
const fdSim = createSimulation(net, { occupancyPct: 50, staggerMin: 20, emergencyMode: 'off', seed: 9 });
assert.ok(fdSim.dispatchEmergency('fire'));
fdSim.advance(900);
const fds = fdSim.getSummary();
console.log('On-demand fire engine:', { dispatched: fds.emgDispatched, arrived: fds.emgArrived, avgMin: fds.emgAvgArrivalSec ? (fds.emgAvgArrivalSec / 60).toFixed(1) : null });
assert.equal(fds.emgDispatched, 1);
assert.ok(fds.emgArrived === 1 || fds.emgActive === 1);

console.log('All 3D evacuation physics tests passed.');

function fmt(s) {
  const m = v => v === null ? 'n/a' : `${(v / 60).toFixed(1)}m`;
  return `cars=${s.totalCars} exited=${s.exited} t50=${m(s.t50)} t90=${m(s.t90)} t100=${m(s.t100)} upperT90=${m(s.upperT90)} idylberry=${s.connectorCrossings}@${(s.connectorAvgMps * 2.23694).toFixed(1)}mph emg=${s.emgArrived}/${s.emgDispatched}(avg=${m(s.emgAvgArrivalSec)})`;
}
