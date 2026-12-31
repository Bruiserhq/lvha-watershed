// Browser & Node microscopic traffic simulator using the Intelligent Driver Model (IDM).
// Exposes createSimulation() and compareScenarios() on window.EvacSim and module.exports.
(function (root) {
  'use strict';

  const DT = 0.25;          // seconds per physics step
  const CAR_LEN = 4.6;      // meters
  const S0 = 2.2;           // minimum bumper-to-bumper jam gap (m)
  const MIN_ENTER_GAP = CAR_LEN + S0;
  const HEADWAY = 1.4;      // IDM safe time headway T (s)
  const MAX_ACCEL = 1.9;    // IDM a (m/s^2)
  const COMF_DECEL = 2.6;   // IDM b (m/s^2)
  const DELTA = 4;          // IDM acceleration exponent
  const SIG_CYCLE = 90;     // traffic light cycle length (s)
  const SIG_EW_GREEN = 50;  // main east-west green (s)
  const SIG_CLEAR_1 = 54;   // yellow / all-red clearance
  const SIG_NS_GREEN = 86;  // cross-street green
  const ROUTE_PERIOD = 10;  // seconds between dynamic reroutes
  const SAMPLE_PERIOD = 60; // seconds between clearance curve samples

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussian(rng) {
    let u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  function computeEdgeHeading(edge) {
    const p = edge.pts;
    const n = p.length;
    const dx = p[n - 2] - p[0];
    const dy = p[n - 1] - p[1];
    return Math.atan2(dy, dx);
  }

  function createSimulation(network, initialConfig) {
    const cfg = Object.assign({
      gateOpen: false,
      occupancyPct: 75,
      staggerMin: 30,
      carsPerHome: 1.5,
      westOpen: false,
      highwayJam: 'normal',
      seed: 2026
    }, initialConfig || {});

    const nodes = network.nodes;
    const edges = network.edges;
    const homes = network.homes;
    const numN = nodes.length;
    const numE = edges.length;

    // Precompute adjacency, reverse adjacency, headings, signal phases, and lane queues.
    const outEdges = Array.from({ length: numN }, () => []);
    const inEdges = Array.from({ length: numN }, () => []);
    const maxInRank = new Uint8Array(numN);
    const edgePhase = new Uint8Array(numE);
    const edgeCumLen = new Array(numE);

    for (let i = 0; i < numE; i++) {
      const e = edges[i];
      outEdges[e.from].push(i);
      inEdges[e.to].push(i);
      if (e.rank > maxInRank[e.to]) maxInRank[e.to] = e.rank;
      const h = computeEdgeHeading(e);
      edgePhase[i] = Math.abs(Math.cos(h)) >= Math.abs(Math.sin(h)) ? 0 : 1;
      const p = e.pts;
      const cum = new Float32Array(p.length / 2);
      for (let j = 2; j < p.length; j += 2) {
        cum[j / 2] = cum[j / 2 - 1] + Math.hypot(p[j] - p[j - 2], p[j + 1] - p[j - 1]);
      }
      edgeCumLen[i] = cum;
    }

    // Dynamic state per edge/lane.
    const laneCars = edges.map(e => Array.from({ length: e.lanes }, () => []));
    const edgeAvgSpeed = Float32Array.from(edges, e => e.vMax);
    const edgeCost = new Float32Array(numE);
    const distToSink = new Float64Array(numN);
    const bestNext = new Int32Array(numN);
    const nodeLastPass = new Float64Array(numN);
    const nodeMinorStreak = new Uint8Array(numN);
    const sinkLastExit = new Float64Array(numN);

    let simTime = 0;
    let lastRouteTime = -999;
    let lastSampleTime = -SAMPLE_PERIOD;

    // Reverse Dijkstra from active sinks.
    const heapNode = [];
    const heapDist = [];
    function heapPush(node, dist) {
      let i = heapNode.length;
      heapNode.push(node);
      heapDist.push(dist);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapDist[p] <= dist) break;
        heapNode[i] = heapNode[p]; heapDist[i] = heapDist[p];
        i = p;
      }
      heapNode[i] = node; heapDist[i] = dist;
    }
    function heapPop() {
      const n = heapNode[0], d = heapDist[0];
      const ln = heapNode.pop(), ld = heapDist.pop();
      if (heapNode.length > 0) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 1;
          if (c >= heapNode.length) break;
          if (c + 1 < heapNode.length && heapDist[c + 1] < heapDist[c]) c++;
          if (heapDist[c] >= ld) break;
          heapNode[i] = heapNode[c]; heapDist[i] = heapDist[c];
          i = c;
        }
        heapNode[i] = ln; heapDist[i] = ld;
      }
      return [n, d];
    }

    function effectiveVMax(e) {
      if (cfg.highwayJam === 'heavy' && (e.hw === 'motorway' || e.hw === 'motorway_link')) {
        return e.vMax * 0.42;
      }
      return e.vMax;
    }

    function recomputeRouting() {
      const heavy = cfg.highwayJam === 'heavy';
      for (let i = 0; i < numE; i++) {
        const e = edges[i];
        if (e.isConnector && !cfg.gateOpen) {
          edgeCost[i] = Infinity;
          continue;
        }
        const vMax = effectiveVMax(e);
        const obs = Math.max(1.2, Math.min(vMax, edgeAvgSpeed[i]));
        // Blend observed speed with free-flow so congested routes divert gradually.
        const speed = obs * 0.72 + vMax * 0.28;
        let cost = e.len / speed;
        if (nodes[e.to].control === 'signal') cost += 7;
        else if (nodes[e.to].control === 'stop') cost += 3;
        if (e.isConnector) cost += 2.5;
        if (heavy && (e.hw === 'motorway' || e.hw === 'motorway_link')) cost *= 1.35;
        edgeCost[i] = cost;
      }

      distToSink.fill(Infinity);
      bestNext.fill(-1);
      heapNode.length = 0;
      heapDist.length = 0;
      for (let n = 0; n < numN; n++) {
        const sk = nodes[n].sink;
        if (sk === 'east' || (cfg.westOpen && sk === 'west')) {
          distToSink[n] = 0;
          heapPush(n, 0);
        }
      }
      while (heapNode.length > 0) {
        const [u, d] = heapPop();
        if (d > distToSink[u]) continue;
        const inc = inEdges[u];
        for (let j = 0; j < inc.length; j++) {
          const ei = inc[j];
          const c = edgeCost[ei];
          if (!isFinite(c)) continue;
          const prev = edges[ei].from;
          const nd = d + c;
          if (nd < distToSink[prev]) {
            distToSink[prev] = nd;
            bestNext[prev] = ei;
            heapPush(prev, nd);
          }
        }
      }
      lastRouteTime = simTime;
    }

    // Build deterministic spawn list from homes west of Miller Creek Rd.
    const rng = mulberry32(cfg.seed);
    const spawnQueue = [];
    let upperTotal = 0, lowerTotal = 0;
    const occProb = Math.max(0, Math.min(100, cfg.occupancyPct)) / 100;
    const staggerSec = Math.max(60, Math.min(7200, cfg.staggerMin * 60));
    const baseCars = Math.floor(cfg.carsPerHome);
    const extraCarProb = cfg.carsPerHome - baseCars;

    for (let i = 0; i < homes.length; i++) {
      const h = homes[i];
      if (rng() >= occProb) continue;
      const nCars = baseCars + (rng() < extraCarProb ? 1 : 0);
      for (let c = 0; c < nCars; c++) {
        // Second car from the same household leaves a bit after the first.
        const z = gaussian(rng);
        const frac = Math.max(0.01, Math.min(1.0, 0.40 + z * 0.22));
        const depart = Math.round((frac * staggerSec + c * (45 + rng() * 90)) * 4) / 4;
        spawnQueue.push({
          homeId: h.id,
          zone: h.zone,
          edge: h.edge,
          offset: Math.max(0.5, Math.min(edges[h.edge].len - 0.5, h.offset)),
          depart,
          pref: 0.92 + rng() * 0.16, // mild per-driver route preference
          speedFactor: 0.90 + rng() * 0.20,
          id: spawnQueue.length
        });
        if (h.zone === 'upper') upperTotal++;
        else lowerTotal++;
      }
    }
    spawnQueue.sort((a, b) => a.depart - b.depart || a.id - b.id);

    const activeCars = [];
    const pendingSpawns = [];
    let nextSpawnIdx = 0;

    let spawned = 0, exited = 0, upperExited = 0, lowerExited = 0;
    let connectorCrossings = 0;
    let exitTimeSum = 0;
    let t50 = null, t90 = null, t100 = null, upperT90 = null, upperT100 = null;
    const totalCars = spawnQueue.length;
    const samples = [];

    function signalIsGreen(nodeId, edgeIdx, t) {
      const nd = nodes[nodeId];
      if (nd.control !== 'signal') return true;
      const cyc = (t + nd.sigGroup * 17) % SIG_CYCLE;
      const ph = edgePhase[edgeIdx];
      if (ph === 0) return cyc < SIG_EW_GREEN;
      return cyc >= SIG_CLEAR_1 && cyc < SIG_NS_GREEN;
    }

    function pickBestLane(edgeIdx) {
      const lanes = laneCars[edgeIdx];
      if (lanes.length === 1) return 0;
      let best = 0, bestScore = -Infinity;
      for (let l = 0; l < lanes.length; l++) {
        const arr = lanes[l];
        const score = arr.length === 0 ? 1e9 : arr[arr.length - 1].s;
        if (score > bestScore) { bestScore = score; best = l; }
      }
      return best;
    }

    function chooseNextEdge(nodeId, prevEdgeIdx, car) {
      const outs = outEdges[nodeId];
      if (outs.length === 0) return -1;
      const prevFrom = edges[prevEdgeIdx].from;
      const curDist = distToSink[nodeId];
      let best = -1, bestScore = Infinity;
      let fallback = -1, fallbackDist = Infinity;

      for (let i = 0; i < outs.length; i++) {
        const oe = outs[i];
        const c = edgeCost[oe];
        if (!isFinite(c)) continue;
        const dTo = distToSink[edges[oe].to];
        if (!isFinite(dTo)) continue;
        if (edges[oe].to === prevFrom && outs.length > 1) continue; // avoid U-turn if alternatives exist
        if (dTo < fallbackDist) { fallbackDist = dTo; fallback = oe; }
        // Only apply mild driver preference to edges that strictly make progress toward a sink,
        // preventing any back-and-forth routing loops.
        if (dTo < curDist - 1e-4) {
          const jitter = ((oe * 2654435761 + car.id * 97) >>> 0) / 4294967296;
          const mult = 1 + (jitter - 0.5) * 0.08 * (car.pref - 0.92) / 0.16;
          const score = (c + dTo) * mult;
          if (score < bestScore) { bestScore = score; best = oe; }
        }
      }
      if (best >= 0) return best;
      if (fallback >= 0) return fallback;
      // Dead-end cul-de-sac fallback: allow U-turn onto reverse edge
      return bestNext[nodeId];
    }

    function trySpawnCar(req) {
      const ei = req.edge;
      const laneIdx = pickBestLane(ei);
      const lane = laneCars[ei][laneIdx];
      for (let i = 0; i < lane.length; i++) {
        if (Math.abs(lane[i].s - req.offset) < MIN_ENTER_GAP) return false;
      }
      const car = {
        id: req.id,
        zone: req.zone,
        edge: ei,
        lane: laneIdx,
        s: req.offset,
        v: Math.min(edges[ei].vMax * 0.6, 7),
        depart: req.depart,
        wait: 0,
        pref: req.pref,
        speedFactor: req.speedFactor,
        usedConnector: false,
        nextEdge: -2
      };
      // Insert maintaining descending `s` order (index 0 is farthest down the edge).
      let idx = lane.length;
      while (idx > 0 && lane[idx - 1].s < car.s) idx--;
      lane.splice(idx, 0, car);
      activeCars.push(car);
      spawned++;
      return true;
    }

    function removeFromLane(car) {
      const lane = laneCars[car.edge][car.lane];
      const idx = lane.indexOf(car);
      if (idx >= 0) lane.splice(idx, 1);
    }

    function recordExit(car) {
      exited++;
      exitTimeSum += (simTime - car.depart);
      if (car.zone === 'upper') {
        upperExited++;
        if (upperT90 === null && upperTotal > 0 && upperExited / upperTotal >= 0.9) upperT90 = simTime;
        if (upperT100 === null && upperTotal > 0 && upperExited === upperTotal) upperT100 = simTime;
      } else {
        lowerExited++;
      }
      if (t50 === null && totalCars > 0 && exited / totalCars >= 0.5) t50 = simTime;
      if (t90 === null && totalCars > 0 && exited / totalCars >= 0.9) t90 = simTime;
      if (t100 === null && totalCars > 0 && exited === totalCars) t100 = simTime;
    }

    function shouldYieldToMain(nodeId, edgeIdx, car) {
      const e = edges[edgeIdx];
      if (nodes[nodeId].control === 'signal') return false;
      const majorRank = maxInRank[nodeId];
      if (e.rank >= majorRank && nodes[nodeId].control !== 'stop') return false;
      // Courteous zipper merge: after waiting 3.2s, take the next turn.
      if (car.wait >= 3.2 && nodeMinorStreak[nodeId] === 0) return false;
      const inc = inEdges[nodeId];
      for (let i = 0; i < inc.length; i++) {
        const ie = inc[i];
        if (ie === edgeIdx || edges[ie].rank < e.rank) continue;
        if (edges[ie].rank === e.rank && nodes[nodeId].control !== 'stop') continue;
        const lanes = laneCars[ie];
        for (let l = 0; l < lanes.length; l++) {
          if (lanes[l].length === 0) continue;
          const lead = lanes[l][0];
          const gap = edges[ie].len - lead.s;
          if (gap < 15 && lead.v > 1.2) return true;
        }
      }
      return false;
    }

    function sampleIfNeeded(force) {
      if (!force && simTime - lastSampleTime < SAMPLE_PERIOD) return;
      lastSampleTime = simTime;
      let stopped = 0;
      for (let i = 0; i < activeCars.length; i++) if (activeCars[i].v < 2.2) stopped++;
      samples.push({
        t: Math.round(simTime),
        exited,
        upperExited,
        lowerExited,
        active: activeCars.length,
        stopped
      });
    }

    function step() {
      if (simTime - lastRouteTime >= ROUTE_PERIOD) recomputeRouting();

      // Release newly due departures into pendingSpawns and try inserting into their street.
      while (nextSpawnIdx < spawnQueue.length && spawnQueue[nextSpawnIdx].depart <= simTime) {
        pendingSpawns.push(spawnQueue[nextSpawnIdx++]);
      }
      for (let i = pendingSpawns.length - 1; i >= 0; i--) {
        if (trySpawnCar(pendingSpawns[i])) {
          pendingSpawns.splice(i, 1);
        }
      }

      const speedSum = new Float32Array(numE);
      const speedCnt = new Uint16Array(numE);
      const transfers = [];
      const exits = [];

      // Update IDM acceleration & position on every occupied lane (front to back).
      for (let ei = 0; ei < numE; ei++) {
        const e = edges[ei];
        const vEdge = effectiveVMax(e);
        const lanes = laneCars[ei];
        const toNode = e.to;
        const isSink = nodes[toNode].sink === 'east' || (cfg.westOpen && nodes[toNode].sink === 'west');
        const green = isSink || signalIsGreen(toNode, ei, simTime);
        const closedAhead = e.isConnector && !cfg.gateOpen;

        for (let l = 0; l < lanes.length; l++) {
          const lane = lanes[l];
          for (let k = 0; k < lane.length; k++) {
            const car = lane[k];
            const v0 = Math.max(2.5, vEdge * car.speedFactor);
            let gap = Infinity, dv = 0;
            let mustStopAtEnd = false;

            if (k > 0) {
              const lead = lane[k - 1];
              gap = Math.max(0.2, lead.s - car.s - CAR_LEN);
              dv = car.v - lead.v;
            } else {
              // Lead vehicle in this lane checks signal, closed gate, or downstream edge.
              const rem = Math.max(0.1, e.len - car.s);
              if (closedAhead) {
                mustStopAtEnd = true;
                gap = Math.max(0.2, rem - 1.5);
                dv = car.v;
              } else if (isSink) {
                const minGapTime = cfg.highwayJam === 'heavy' ? 2.4 : 1.05;
                if (simTime - sinkLastExit[toNode] < minGapTime && rem < 8) {
                  mustStopAtEnd = true;
                  gap = Math.max(0.2, rem - 1.0);
                  dv = car.v;
                }
              } else if (!green) {
                mustStopAtEnd = true;
                gap = Math.max(0.2, rem - 1.5);
                dv = car.v;
              } else {
                const ne = chooseNextEdge(toNode, ei, car);
                car.nextEdge = ne;
                if (ne < 0) {
                  mustStopAtEnd = true;
                  gap = Math.max(0.2, rem - 1.5);
                  dv = car.v;
                } else {
                  const nLane = laneCars[ne][pickBestLane(ne)];
                  const enterSpace = nLane.length === 0 ? Infinity : nLane[nLane.length - 1].s;
                  if (nLane.length > 0 && enterSpace < MIN_ENTER_GAP) {
                    mustStopAtEnd = true;
                    gap = Math.max(0.2, rem + enterSpace - CAR_LEN);
                    dv = car.v - nLane[nLane.length - 1].v;
                  } else if (shouldYieldToMain(toNode, ei, car)) {
                    mustStopAtEnd = true;
                    gap = Math.max(0.2, rem - 1.5);
                    dv = car.v;
                  }
                }
              }
            }

            // Intelligent Driver Model (IDM) acceleration.
            const sStar = S0 + Math.max(0, car.v * HEADWAY + (car.v * dv) / (2 * Math.sqrt(MAX_ACCEL * COMF_DECEL)));
            let acc = MAX_ACCEL * (1 - Math.pow(car.v / v0, DELTA) - (gap < 1e6 ? Math.pow(sStar / gap, 2) : 0));
            if (acc < -6.5) acc = -6.5;

            const nv = Math.max(0, Math.min(v0, car.v + acc * DT));
            let ns = car.s + 0.5 * (car.v + nv) * DT;
            if (k > 0) {
              const maxS = lane[k - 1].s - CAR_LEN - 0.6;
              if (ns > maxS) { ns = Math.max(car.s, maxS); }
            }
            if (nv < 0.8) car.wait += DT;
            else car.wait = 0;

            car.v = nv;
            car.s = ns;
            speedSum[ei] += nv;
            speedCnt[ei]++;

            if (k === 0 && car.s >= e.len) {
              if (isSink) {
                if (!mustStopAtEnd) exits.push({ car, node: toNode });
                else { car.s = e.len - 0.3; car.v = 0; }
              } else if (!mustStopAtEnd && car.nextEdge >= 0) {
                transfers.push({ car, fromEdge: ei, toEdge: car.nextEdge, node: toNode });
              } else {
                car.s = e.len - 0.3;
                car.v = Math.min(car.v, 0.2);
              }
            }
          }
        }
      }

      // Process sink exits (discharge caps US-101 throughput naturally).
      const exitSet = new Set();
      for (let i = 0; i < exits.length; i++) {
        const { car, node } = exits[i];
        const minGapTime = cfg.highwayJam === 'heavy' ? 2.4 : 1.05;
        if (simTime - sinkLastExit[node] < minGapTime) {
          car.s = edges[car.edge].len - 0.3;
          car.v = 0;
          continue;
        }
        sinkLastExit[node] = simTime;
        removeFromLane(car);
        exitSet.add(car);
        recordExit(car);
      }

      // Process intersection transfers with minimum discharge headway & receiving lane space check.
      for (let i = 0; i < transfers.length; i++) {
        const { car, fromEdge, toEdge, node } = transfers[i];
        if (edges[toEdge].isConnector && !cfg.gateOpen) {
          car.s = edges[fromEdge].len - 0.3;
          car.v = 0;
          continue;
        }
        const laneIdx = pickBestLane(toEdge);
        const destLane = laneCars[toEdge][laneIdx];
        const minHeadway = edges[toEdge].hw === 'motorway' ? 0.55 : 1.25;
        const canSpace = destLane.length === 0 || destLane[destLane.length - 1].s >= MIN_ENTER_GAP;
        if (!canSpace || simTime - nodeLastPass[node] < minHeadway) {
          car.s = edges[fromEdge].len - 0.3;
          car.v = 0;
          continue;
        }
        nodeLastPass[node] = simTime;
        if (edges[fromEdge].rank < maxInRank[node]) nodeMinorStreak[node] = 1;
        else nodeMinorStreak[node] = 0;
        removeFromLane(car);
        car.edge = toEdge;
        car.lane = laneIdx;
        car.s = 0;
        car.wait = 0;
        car.nextEdge = -2;
        if (edges[toEdge].isConnector && !car.usedConnector) {
          car.usedConnector = true;
          connectorCrossings++;
        }
        destLane.push(car);
      }

      if (exitSet.size > 0) {
        let w = 0;
        for (let r = 0; r < activeCars.length; r++) {
          if (!exitSet.has(activeCars[r])) activeCars[w++] = activeCars[r];
        }
        activeCars.length = w;
      }

      // Update EWMA observed speeds for dynamic rerouting.
      for (let ei = 0; ei < numE; ei++) {
        if (speedCnt[ei] > 0) {
          const avg = speedSum[ei] / speedCnt[ei];
          edgeAvgSpeed[ei] = edgeAvgSpeed[ei] * 0.94 + avg * 0.06;
        } else {
          const vMax = effectiveVMax(edges[ei]);
          edgeAvgSpeed[ei] = edgeAvgSpeed[ei] * 0.98 + vMax * 0.02;
        }
      }

      simTime += DT;
      sampleIfNeeded(false);
    }

    function advance(seconds) {
      const steps = Math.max(0, Math.round(seconds / DT));
      for (let i = 0; i < steps; i++) {
        step();
        if (totalCars > 0 && exited === totalCars) break;
      }
    }

    function setGateOpen(open) {
      cfg.gateOpen = !!open;
      recomputeRouting();
    }

    function setWestOpen(open) {
      cfg.westOpen = !!open;
      recomputeRouting();
    }

    function isDone() {
      return totalCars > 0 && exited === totalCars;
    }

    function getSummary() {
      let stopped = 0;
      for (let i = 0; i < activeCars.length; i++) if (activeCars[i].v < 2.2) stopped++;
      return {
        simTime,
        totalCars,
        spawned,
        exited,
        active: activeCars.length,
        waitingToSpawn: pendingSpawns.length + (spawnQueue.length - nextSpawnIdx),
        stopped,
        upperTotal,
        upperExited,
        lowerTotal,
        lowerExited,
        connectorCrossings,
        avgExitSec: exited > 0 ? exitTimeSum / exited : 0,
        t50,
        t90,
        t100,
        upperT90,
        upperT100,
        gateOpen: cfg.gateOpen,
        westOpen: cfg.westOpen,
        highwayJam: cfg.highwayJam,
        samples
      };
    }

    function getEdgeSpeeds() {
      return edgeAvgSpeed;
    }

    function getVehicles(outArr) {
      // Returns lightweight flat records for fast canvas rendering.
      outArr.length = activeCars.length;
      for (let i = 0; i < activeCars.length; i++) {
        const c = activeCars[i];
        const e = edges[c.edge];
        const p = e.pts;
        const cum = edgeCumLen[c.edge];
        const s = Math.max(0, Math.min(e.len, c.s));
        let lo = 0, hi = cum.length - 2;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (cum[mid] <= s) lo = mid;
          else hi = mid - 1;
        }
        const segLen = Math.max(0.01, cum[lo + 1] - cum[lo]);
        const t = Math.max(0, Math.min(1, (s - cum[lo]) / segLen));
        const ax = p[lo * 2], ay = p[lo * 2 + 1], bx = p[lo * 2 + 2], by = p[lo * 2 + 3];
        const dx = bx - ax, dy = by - ay;
        const inv = 1 / Math.max(0.01, Math.hypot(dx, dy));
        // Slight right-hand lane offset so opposing directions do not overlap on two-way streets.
        const laneOff = e.hw === 'motorway' ? (c.lane - (e.lanes - 1) / 2) * 3.2 : 1.7;
        const x = ax + dx * t + (dy * inv) * laneOff;
        const y = ay + dy * t - (dx * inv) * laneOff;
        let rec = outArr[i];
        if (!rec) outArr[i] = rec = { x: 0, y: 0, hx: 0, hy: 0, v: 0, zone: 'upper' };
        rec.x = x; rec.y = y; rec.hx = dx * inv; rec.hy = dy * inv; rec.v = c.v; rec.zone = c.zone;
      }
      return outArr;
    }

    recomputeRouting();
    sampleIfNeeded(true);

    return {
      cfg,
      step,
      advance,
      setGateOpen,
      setWestOpen,
      isDone,
      getSummary,
      getEdgeSpeeds,
      getVehicles,
      recomputeRouting
    };
  }

  function compareScenarios(network, baseConfig, maxSeconds = 10800) {
    function runOne(gateOpen) {
      const sim = createSimulation(network, Object.assign({}, baseConfig, { gateOpen }));
      const stepChunk = 15;
      while (!sim.isDone() && sim.getSummary().simTime < maxSeconds) {
        sim.advance(stepChunk);
      }
      const sum = sim.getSummary();
      // Ensure final point is captured cleanly.
      sum.samples.push({
        t: Math.round(sum.simTime),
        exited: sum.exited,
        upperExited: sum.upperExited,
        lowerExited: sum.lowerExited,
        active: sum.active,
        stopped: sum.stopped
      });
      return sum;
    }
    return {
      closed: runOne(false),
      open: runOne(true)
    };
  }

  const api = { createSimulation, compareScenarios, DT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.EvacSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
