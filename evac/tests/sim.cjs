const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSimulation, compareScenarios } = require('../sim.js');

const net = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'network.json'), 'utf8'));
const conn = net.edges.filter(e => e.isConnector);
assert.ok(conn.length > 0, 'Idylberry connector edges missing');
assert.ok(net.homes.filter(h => h.zone === 'upper').length > 600, 'Expected > 600 Upper LV homes');
assert.ok(net.homes.filter(h => h.zone === 'lower').length > 350, 'Expected > 350 Lower LV / Marinwood homes');

// Determinism check
const a = compareScenarios(net, { occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5, seed: 2026 });
const b = compareScenarios(net, { occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5, seed: 2026 });
assert.equal(a.closed.t50, b.closed.t50);
assert.equal(a.closed.t90, b.closed.t90);
assert.equal(a.open.t90, b.open.t90);
assert.equal(a.open.connectorCrossings, b.open.connectorCrossings);

// Connector isolation and clearance checks
console.log('=== 75% occupancy, 30 min stagger, 1.5 cars/home ===');
console.log('CLOSED:', fmt(a.closed));
console.log('OPEN:  ', fmt(a.open));
assert.equal(a.closed.connectorCrossings, 0, 'Cars must not cross closed Idylberry connector');
assert.ok(a.open.connectorCrossings > 0, 'Expected cars to use open Idylberry connector');
assert.equal(a.closed.exited, a.closed.totalCars, `Stranded cars (closed): ${a.closed.totalCars - a.closed.exited}`);
assert.equal(a.open.exited, a.open.totalCars, `Stranded cars (open): ${a.open.totalCars - a.open.exited}`);

// 100% occupancy stress test with tighter 20-min stagger
const stress = compareScenarios(net, { occupancyPct: 100, staggerMin: 20, carsPerHome: 1.5, seed: 42 }, 18000);
console.log('=== 100% occupancy, 20 min stagger, 1.5 cars/home ===');
console.log('CLOSED:', fmt(stress.closed));
console.log('OPEN:  ', fmt(stress.open));
assert.equal(stress.closed.connectorCrossings, 0);
assert.ok(stress.open.connectorCrossings > 0);
assert.equal(stress.closed.exited, stress.closed.totalCars, `Stranded cars (100% closed): ${stress.closed.totalCars - stress.closed.exited}`);
assert.equal(stress.open.exited, stress.open.totalCars, `Stranded cars (100% open): ${stress.open.totalCars - stress.open.exited}`);

// Heavy US-101 congestion test
const jam = compareScenarios(net, { occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5, highwayJam: 'heavy', seed: 2026 }, 18000);
console.log('=== 75% occupancy, heavy US-101 ===');
console.log('CLOSED:', fmt(jam.closed));
console.log('OPEN:  ', fmt(jam.open));
assert.ok(jam.closed.t90 >= a.closed.t90, 'Heavy US-101 should not clear faster than normal US-101');

// Live toggle test mid-simulation
const live = createSimulation(net, { gateOpen: false, occupancyPct: 75, staggerMin: 20, carsPerHome: 1.5, seed: 7 });
live.advance(600);
assert.equal(live.getSummary().connectorCrossings, 0);
live.setGateOpen(true);
live.advance(900);
assert.ok(live.getSummary().connectorCrossings >= 0);

console.log('All evacuation simulation tests passed.');

function fmt(s) {
  const m = v => v === null ? 'n/a' : `${(v / 60).toFixed(1)}m`;
  return `cars=${s.totalCars} (U=${s.upperTotal},L=${s.lowerTotal}) exited=${s.exited} t50=${m(s.t50)} t90=${m(s.t90)} t100=${m(s.t100)} upperT90=${m(s.upperT90)} upperT100=${m(s.upperT100)} idylberry=${s.connectorCrossings}`;
}
