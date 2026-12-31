// Browser & Node microscopic evacuation simulator using IDM car-following,
// 4-state traffic signals, narrow Idylberry gate metering, and inbound emergency vehicles.
// Exposes createSimulation() and compareScenarios() on window.EvacSim and module.exports.
(function (root) {
  'use strict';

  const DT = 0.25;            // seconds per physics step
  const S0 = 3.2;             // minimum stopped bumper-to-bumper gap (m)
  const HARD_MIN_GAP = 2.3;   // hard anti-clip gap (m)
  const HEADWAY = 1.85;       // realistic ~2-second moving headway (s)
  const GATE_HEADWAY = 2.4;   // cautious headway inside narrow Idylberry connector
  const MAX_ACCEL = 1.5;      // comfortable acceleration (m/s^2)
  const COMF_DECEL = 2.2;     // comfortable braking (m/s^2)
  const DELTA = 4;
  const SIG_CYCLE = 92;       // 4-state cycle: green / yellow / all-red / red
  const SIG_EW_GREEN = 46;
  const SIG_EW_YELLOW = 50;
  const SIG_CLEAR_1 = 52;
  const SIG_NS_GREEN = 86;
  const SIG_NS_YELLOW = 90;
  const STOP_BAR_BACK = 5.0;  // stop line setback from intersection center (m)
  const ROUTE_PERIOD = 10;
  const SAMPLE_PERIOD = 60;
  const PREEMPT_DIST = 95;
  const PREEMPT_MAX = 14;
  const PREEMPT_COOL = 20;

  const VEH_LEN = { sedan: 4.8, suv: 5.3, fire: 9.6, sheriff: 5.4 };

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

  function computeHeading(edge) {
    const p = edge.pts, n = p.length;
    return Math.atan2(p[n - 1] - p[1], p[n - 2] - p[0]);
  }

  function createSimulation(network, initialConfig) {
    const cfg = Object.assign({
      gateOpen: false,
      occupancyPct: 75,
      staggerMin: 30,
      carsPerHome: 1.5,
      westOpen: false,
      highwayJam: 'normal',
      emergencyMode: 'light', // 'off' | 'light' | 'active'
      seed: 2026
    }, initialConfig || {});

    const nodes = network.nodes;
    const edges = network.edges;
    const homes = network.homes;
    const sigClusters = network.meta.signalClusters || [];
    const emgOrigins = network.meta.emergencyOrigins || [];
    const emgTargets = network.meta.emergencyTargets || [];
    const numN = nodes.length;
    const numE = edges.length;

    const outEdges = Array.from({ length: numN }, () => []);
    const inEdges = Array.from({ length: numN }, () => []);
    const maxInRank = new Uint8Array(numN);
    const edgePhase = new Uint8Array(numE);
    const edgeCumLen = new Array(numE);
    const revEdge = new Int32Array(numE).fill(-1);

    // Map opposite-direction edge lookup for opposing emergency pull-overs.
    const pairMap = new Map();
    for (let i = 0; i < numE; i++) {
      const e = edges[i];
      outEdges[e.from].push(i);
      inEdges[e.to].push(i);
      if (e.rank > maxInRank[e.to]) maxInRank[e.to] = e.rank;
      const h = computeHeading(e);
      edgePhase[i] = Math.abs(Math.cos(h)) >= Math.abs(Math.sin(h)) ? 0 : 1;
      const p = e.pts;
      const cum = new Float32Array(p.length / 2);
      for (let j = 2; j < p.length; j += 2) {
        cum[j / 2] = cum[j / 2 - 1] + Math.hypot(p[j] - p[j - 2], p[j + 1] - p[j - 1]);
      }
      edgeCumLen[i] = cum;
      const key = `${e.from}:${e.to}`;
      if (!pairMap.has(key)) pairMap.set(key, i);
    }
    for (let i = 0; i < numE; i++) {
      const e = edges[i];
      const opp = pairMap.get(`${e.to}:${e.from}`);
      if (opp !== undefined) revEdge[i] = opp;
    }

    // Dynamic state per lane & intersection.
    const laneCars = edges.map(e => Array.from({ length: e.lanes }, () => []));
    const edgeAvgSpeed = Float32Array.from(edges, e => e.vMax);
    const edgeCost = new Float32Array(numE);
    const distToSink = new Float64Array(numN);
    const bestNext = new Int32Array(numN);
    const nodeLastPass = new Float64Array(numN).fill(-99);
    const nodeMinorStreak = new Uint8Array(numN);
    const sinkLastExit = new Float64Array(numN).fill(-99);
    const edgeGreenSince = new Float64Array(numE).fill(-99);
    const edgeWasGreen = new Uint8Array(numE);
    const laneLastDischarge = edges.map(e => new Float64Array(e.lanes).fill(-99));

    // Preemption state per signal cluster.
    const numSig = Math.max(1, sigClusters.length);
    const sigPreemptPhase = new Int8Array(numSig).fill(-1);
    const sigPreemptStart = new Float64Array(numSig).fill(-999);
    const sigPreemptCooldown = new Float64Array(numSig).fill(-999);

    // Precompute westbound emergency routing tables (one reverse-Dijkstra per target).
    const emgDist = [];
    const emgNext = [];
    const heapNode = [], heapDist = [];
    function heapPush(node, dist) {
      let i = heapNode.length;
      heapNode.push(node); heapDist.push(dist);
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

    function computeEmergencyTables() {
      emgDist.length = 0;
      emgNext.length = 0;
      for (let t = 0; t < emgTargets.length; t++) {
        const dist = new Float64Array(numN).fill(Infinity);
        const nxt = new Int32Array(numN).fill(-1);
        const targetNode = emgTargets[t].node;
        dist[targetNode] = 0;
        heapNode.length = 0; heapDist.length = 0;
        heapPush(targetNode, 0);
        while (heapNode.length > 0) {
          const [u, d] = heapPop();
          if (d > dist[u]) continue;
          const inc = inEdges[u];
          for (let j = 0; j < inc.length; j++) {
            const ei = inc[j];
            const e = edges[ei];
            if (e.isConnector && !cfg.gateOpen) continue;
            // Fire engines strongly prefer wide arterials (Lucas Valley Rd / Miller Creek) over narrow Idylberry.
            let c = e.len / e.vMax;
            if (e.isConnector) c += 90;
            if (e.rank === 1) c *= 1.35;
            const prev = e.from;
            if (d + c < dist[prev]) {
              dist[prev] = d + c;
              nxt[prev] = ei;
              heapPush(prev, d + c);
            }
          }
        }
        emgDist.push(dist);
        emgNext.push(nxt);
      }
    }

    let simTime = 0;
    let lastRouteTime = -999;
    let lastSampleTime = -SAMPLE_PERIOD;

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
        const speed = obs * 0.72 + vMax * 0.28;
        let cost = e.len / speed;
        if (nodes[e.to].control === 'signal') cost += 9;
        else if (nodes[e.to].control === 'stop') cost += 3.5;
        if (e.isConnector) cost += e.isPinch ? 14 : 6;
        if (heavy && (e.hw === 'motorway' || e.hw === 'motorway_link')) cost *= 1.4;
        edgeCost[i] = cost;
      }
      distToSink.fill(Infinity);
      bestNext.fill(-1);
      heapNode.length = 0; heapDist.length = 0;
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

    // Build deterministic civilian evacuation spawn list.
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
        const z = gaussian(rng);
        const frac = Math.max(0.01, Math.min(1.0, 0.40 + z * 0.22));
        const depart = Math.round((frac * staggerSec + c * (45 + rng() * 90)) * 4) / 4;
        const kind = rng() < 0.42 ? 'suv' : 'sedan';
        spawnQueue.push({
          homeId: h.id,
          zone: h.zone,
          edge: h.edge,
          offset: Math.max(1.0, Math.min(edges[h.edge].len - 1.0, h.offset)),
          depart,
          kind,
          colorIdx: Math.floor(rng() * 7),
          pref: 0.92 + rng() * 0.16,
          speedFactor: 0.90 + rng() * 0.18,
          id: spawnQueue.length
        });
        if (h.zone === 'upper') upperTotal++;
        else lowerTotal++;
      }
    }
    spawnQueue.sort((a, b) => a.depart - b.depart || a.id - b.id);

    const activeCars = [];
    const pendingSpawns = [];
    const pendingEmg = [];
    let nextSpawnIdx = 0;
    let nextEmgDispatch = cfg.emergencyMode === 'active' ? 25 : cfg.emergencyMode === 'light' ? 45 : Infinity;
    let emgSeq = 0;
    let emgDispatched = 0, emgArrived = 0, emgArrivalSum = 0;

    let spawned = 0, exited = 0, upperExited = 0, lowerExited = 0;
    let connectorCrossings = 0, connSpeedSum = 0, connSpeedCnt = 0;
    let exitTimeSum = 0;
    let t50 = null, t90 = null, t100 = null, upperT90 = null, upperT100 = null;
    const totalCars = spawnQueue.length;
    const samples = [];

    function rawSignalState(sigGroup, phase, t) {
      const cyc = (t + sigGroup * 17) % SIG_CYCLE;
      if (phase === 0) {
        if (cyc < SIG_EW_GREEN) return 'green';
        if (cyc < SIG_EW_YELLOW) return 'yellow';
        return 'red';
      }
      if (cyc >= SIG_CLEAR_1 && cyc < SIG_NS_GREEN) return 'green';
      if (cyc >= SIG_NS_GREEN && cyc < SIG_NS_YELLOW) return 'yellow';
      return 'red';
    }

    function getPhaseState(sigGroup, phase, t) {
      const pPhase = sigPreemptPhase[sigGroup];
      if (pPhase >= 0) return phase === pPhase ? 'green' : 'red';
      return rawSignalState(sigGroup, phase, t);
    }

    function getSignalStates() {
      const out = [];
      for (let g = 0; g < sigClusters.length; g++) {
        out.push({
          sigGroup: g,
          ewState: getPhaseState(g, 0, simTime),
          nsState: getPhaseState(g, 1, simTime),
          preempted: sigPreemptPhase[g] >= 0
        });
      }
      return out;
    }

    function pickBestLane(edgeIdx) {
      const lanes = laneCars[edgeIdx];
      if (lanes.length === 1) return 0;
      let best = 0, bestScore = -Infinity;
      for (let l = 0; l < lanes.length; l++) {
        const arr = lanes[l];
        const score = arr.length === 0 ? 1e9 : arr[arr.length - 1].s - arr[arr.length - 1].len;
        if (score > bestScore) { bestScore = score; best = l; }
      }
      return best;
    }

    function chooseNextEdge(nodeId, prevEdgeIdx, car) {
      if (car.isEmergency) {
        const ne = emgNext[car.targetIdx]?.[nodeId];
        return ne !== undefined ? ne : -1;
      }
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
        if (edges[oe].to === prevFrom && outs.length > 1) continue;
        if (dTo < fallbackDist) { fallbackDist = dTo; fallback = oe; }
        if (dTo < curDist - 1e-4) {
          const jitter = ((oe * 2654435761 + car.id * 97) >>> 0) / 4294967296;
          const mult = 1 + (jitter - 0.5) * 0.08 * (car.pref - 0.92) / 0.16;
          const score = (c + dTo) * mult;
          if (score < bestScore) { bestScore = score; best = oe; }
        }
      }
      if (best >= 0) return best;
      if (fallback >= 0) return fallback;
      return bestNext[nodeId];
    }

    function trySpawnCivilian(req) {
      const ei = req.edge;
      const len = VEH_LEN[req.kind];
      const laneIdx = pickBestLane(ei);
      const lane = laneCars[ei][laneIdx];
      for (let i = 0; i < lane.length; i++) {
        const o = lane[i];
        if (req.offset >= o.s - o.len - HARD_MIN_GAP && req.offset - len <= o.s + HARD_MIN_GAP) return false;
      }
      const car = {
        id: req.id,
        isEmergency: false,
        kind: req.kind,
        colorIdx: req.colorIdx,
        len,
        zone: req.zone,
        edge: ei,
        lane: laneIdx,
        s: req.offset,
        v: Math.min(edges[ei].vMax * 0.55, 6.5),
        depart: req.depart,
        wait: 0,
        braking: false,
        pref: req.pref,
        speedFactor: req.speedFactor,
        usedConnector: false,
        nextEdge: -2
      };
      let idx = lane.length;
      while (idx > 0 && lane[idx - 1].s < car.s) idx--;
      lane.splice(idx, 0, car);
      activeCars.push(car);
      spawned++;
      return true;
    }

    function queueEmergency(kind = 'fire', nowOverride) {
      if (!emgOrigins.length || !emgTargets.length) return false;
      const k = kind === 'sheriff' ? 'sheriff' : 'fire';
      const orig = emgOrigins[emgSeq % emgOrigins.length];
      const tgtIdx = (emgSeq * 3) % emgTargets.length;
      emgSeq++;
      pendingEmg.push({
        kind: k,
        edge: orig.edge,
        targetIdx: tgtIdx,
        targetNode: emgTargets[tgtIdx].node,
        depart: nowOverride !== undefined ? nowOverride : simTime,
        id: 100000 + emgSeq
      });
      return true;
    }

    function trySpawnEmergency(req) {
      const ei = req.edge;
      const len = VEH_LEN[req.kind];
      const laneIdx = pickBestLane(ei);
      const lane = laneCars[ei][laneIdx];
      const s0 = Math.min(edges[ei].len - 0.5, len);
      if (lane.length > 0 && lane[lane.length - 1].s - lane[lane.length - 1].len < s0 + HARD_MIN_GAP) return false;
      const car = {
        id: req.id,
        isEmergency: true,
        kind: req.kind,
        colorIdx: 0,
        len,
        zone: 'emergency',
        edge: ei,
        lane: laneIdx,
        s: s0,
        v: Math.min(edges[ei].vMax, 11.5),
        depart: req.depart,
        targetIdx: req.targetIdx,
        targetNode: req.targetNode,
        wait: 0,
        braking: false,
        pref: 1,
        speedFactor: 1.18,
        usedConnector: false,
        nextEdge: -2
      };
      lane.push(car);
      activeCars.push(car);
      emgDispatched++;
      return true;
    }

    function removeFromLane(car) {
      const lane = laneCars[car.edge][car.lane];
      const idx = lane.indexOf(car);
      if (idx >= 0) lane.splice(idx, 1);
    }

    function recordExit(car) {
      if (car.isEmergency) {
        emgArrived++;
        emgArrivalSum += (simTime - car.depart);
        return;
      }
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
      if (car.isEmergency) return false;
      const e = edges[edgeIdx];
      if (nodes[nodeId].control === 'signal') return false;
      const majorRank = maxInRank[nodeId];
      if (e.rank >= majorRank && nodes[nodeId].control !== 'stop') return false;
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
          if (gap < 18 && lead.v > 1.2) return true;
        }
      }
      return false;
    }

    function updateSignalPreemption() {
      // Clear expired preemptions.
      for (let g = 0; g < numSig; g++) {
        if (sigPreemptPhase[g] >= 0 && simTime - sigPreemptStart[g] >= PREEMPT_MAX) {
          sigPreemptPhase[g] = -1;
          sigPreemptCooldown[g] = simTime + PREEMPT_COOL;
        }
      }
      // Check approaching emergency vehicles.
      const wanted = new Int8Array(numSig).fill(-1);
      for (let i = 0; i < activeCars.length; i++) {
        const car = activeCars[i];
        if (!car.isEmergency) continue;
        const e = edges[car.edge];
        const nd = nodes[e.to];
        if (nd.control === 'signal' && e.len - car.s <= PREEMPT_DIST) {
          wanted[nd.sigGroup] = edgePhase[car.edge];
        } else if (car.nextEdge >= 0) {
          const ne = edges[car.nextEdge];
          const nd2 = nodes[ne.to];
          if (nd2.control === 'signal' && (e.len - car.s + ne.len) <= PREEMPT_DIST) {
            wanted[nd2.sigGroup] = edgePhase[car.nextEdge];
          }
        }
      }
      for (let g = 0; g < numSig; g++) {
        if (wanted[g] >= 0) {
          if (sigPreemptPhase[g] < 0 && simTime >= sigPreemptCooldown[g]) {
            sigPreemptPhase[g] = wanted[g];
            sigPreemptStart[g] = simTime;
          }
        } else if (sigPreemptPhase[g] >= 0) {
          sigPreemptPhase[g] = -1;
        }
      }
    }

    function sampleIfNeeded(force) {
      if (!force && simTime - lastSampleTime < SAMPLE_PERIOD) return;
      lastSampleTime = simTime;
      let stopped = 0;
      for (let i = 0; i < activeCars.length; i++) if (!activeCars[i].isEmergency && activeCars[i].v < 2.2) stopped++;
      samples.push({ t: Math.round(simTime), exited, upperExited, lowerExited, active: activeCars.length, stopped });
    }

    function step() {
      if (simTime - lastRouteTime >= ROUTE_PERIOD) recomputeRouting();

      // Scheduled emergency vehicle dispatches while evacuation is active.
      if (cfg.emergencyMode !== 'off' && !isDone() && simTime >= nextEmgDispatch) {
        queueEmergency(emgSeq % 3 === 1 ? 'sheriff' : 'fire');
        nextEmgDispatch = simTime + (cfg.emergencyMode === 'active' ? 75 : 180);
      }
      for (let i = pendingEmg.length - 1; i >= 0; i--) {
        if (trySpawnEmergency(pendingEmg[i])) pendingEmg.splice(i, 1);
      }

      while (nextSpawnIdx < spawnQueue.length && spawnQueue[nextSpawnIdx].depart <= simTime) {
        pendingSpawns.push(spawnQueue[nextSpawnIdx++]);
      }
      for (let i = pendingSpawns.length - 1; i >= 0; i--) {
        if (trySpawnCivilian(pendingSpawns[i])) pendingSpawns.splice(i, 1);
      }

      updateSignalPreemption();

      // Precompute which edges have an opposing emergency vehicle right now.
      const emgOnEdge = new Uint8Array(numE);
      let emgInConnector = false;
      for (let i = 0; i < activeCars.length; i++) {
        const c = activeCars[i];
        if (c.isEmergency) {
          emgOnEdge[c.edge] = 1;
          if (edges[c.edge].isConnector) emgInConnector = true;
        }
      }

      // Track green transition timestamps for realistic startup delay.
      for (let ei = 0; ei < numE; ei++) {
        const nd = nodes[edges[ei].to];
        if (nd.control !== 'signal') continue;
        const g = getPhaseState(nd.sigGroup, edgePhase[ei], simTime) === 'green';
        if (g && !edgeWasGreen[ei]) edgeGreenSince[ei] = simTime;
        edgeWasGreen[ei] = g ? 1 : 0;
      }

      const speedSum = new Float32Array(numE);
      const speedCnt = new Uint16Array(numE);
      const transfers = [];
      const exits = [];

      for (let ei = 0; ei < numE; ei++) {
        const e = edges[ei];
        const vEdge = effectiveVMax(e);
        const lanes = laneCars[ei];
        const toNode = e.to;
        const ndTo = nodes[toNode];
        const isSink = ndTo.sink === 'east' || (cfg.westOpen && ndTo.sink === 'west');
        const sigState = (!isSink && ndTo.control === 'signal') ? getPhaseState(ndTo.sigGroup, edgePhase[ei], simTime) : 'green';
        const closedAhead = e.isConnector && !cfg.gateOpen;
        const oppEi = revEdge[ei];
        const oppHasEmg = oppEi >= 0 && emgOnEdge[oppEi] === 1;
        const stopBarS = ndTo.control === 'signal' ? Math.max(0.5, e.len - STOP_BAR_BACK) : e.len - 1.2;

        for (let l = 0; l < lanes.length; l++) {
          const lane = lanes[l];
          for (let k = 0; k < lane.length; k++) {
            const car = lane[k];
            let v0 = Math.max(2.5, vEdge * car.speedFactor);
            if (!car.isEmergency && e.lanes === 1 && oppHasEmg) v0 = Math.min(v0, 2.2); // pull over briefly for siren
            if (!car.isEmergency && e.isConnector && emgInConnector) v0 = 0.01;
            const headway = e.isConnector ? GATE_HEADWAY : (car.isEmergency ? 1.35 : HEADWAY);

            let gap = Infinity, dv = 0;
            let mustStopAtEnd = false;

            if (k > 0) {
              const lead = lane[k - 1];
              gap = Math.max(0.2, lead.s - lead.len - car.s);
              dv = car.v - lead.v;
            } else {
              const rem = Math.max(0.05, e.len - car.s);
              const remToBar = stopBarS - car.s;
              const isEmgGoal = car.isEmergency && (toNode === car.targetNode || rem < 14 && car.edge === e.id && e.to === car.targetNode);

              if (isEmgGoal) {
                // Keep rolling right into Upper LV destination.
              } else if (closedAhead) {
                mustStopAtEnd = true;
                gap = Math.max(0.2, rem - 1.5);
                dv = car.v;
              } else if (isSink && !car.isEmergency) {
                const minGapTime = cfg.highwayJam === 'heavy' ? 2.4 : 1.15;
                if (simTime - sinkLastExit[toNode] < minGapTime && rem < 10) {
                  mustStopAtEnd = true;
                  gap = Math.max(0.2, rem - 1.0);
                  dv = car.v;
                }
              } else if (sigState === 'red') {
                if (remToBar >= -1.2) {
                  mustStopAtEnd = true;
                  gap = Math.max(0.2, remToBar);
                  dv = car.v;
                }
              } else if (sigState === 'yellow') {
                // Dilemma zone: stop if comfortably before bar; otherwise clear through.
                if (remToBar > car.v * 2.1 && remToBar > 2.5) {
                  mustStopAtEnd = true;
                  gap = Math.max(0.2, remToBar);
                  dv = car.v;
                }
              } else if (ndTo.control === 'signal' && !car.isEmergency && remToBar > -1.0 && simTime - edgeGreenSince[ei] < 0.7 && car.v < 1.2) {
                // Realistic green-light startup reaction time.
                mustStopAtEnd = true;
                gap = Math.max(0.2, remToBar);
                dv = car.v;
              }

              if (!mustStopAtEnd && !isEmgGoal && !(isSink && !car.isEmergency)) {
                const ne = chooseNextEdge(toNode, ei, car);
                car.nextEdge = ne;
                if (ne < 0) {
                  if (car.isEmergency) {
                    // Reached dead-end near target: count arrived.
                    exits.push({ car, node: toNode });
                  } else {
                    mustStopAtEnd = true;
                    gap = Math.max(0.2, rem - 1.5);
                    dv = car.v;
                  }
                } else {
                  const nLane = laneCars[ne][pickBestLane(ne)];
                  if (nLane.length > 0) {
                    const tail = nLane[nLane.length - 1];
                    const tailBack = tail.s - tail.len;
                    // Cross-intersection lookahead for smooth deceleration into downstream queues.
                    gap = Math.max(0.2, rem + tailBack);
                    dv = car.v - tail.v;
                    if (tailBack < S0 + 0.8) mustStopAtEnd = true;
                  }
                  if (!mustStopAtEnd && shouldYieldToMain(toNode, ei, car)) {
                    mustStopAtEnd = true;
                    gap = Math.max(0.2, Math.max(0.2, rem - 2.0));
                    dv = car.v;
                  }
                  // Discharge headway enforcement at signalized stop bars.
                  if (!mustStopAtEnd && ndTo.control === 'signal' && !car.isEmergency && rem < 10 && simTime - laneLastDischarge[ei][l] < 1.85) {
                    mustStopAtEnd = true;
                    gap = Math.max(0.2, Math.max(0.2, remToBar));
                    dv = car.v;
                  }
                }
              }
            }

            const sStar = S0 + Math.max(0, car.v * headway + (car.v * dv) / (2 * Math.sqrt(MAX_ACCEL * COMF_DECEL)));
            let acc = MAX_ACCEL * (1 - Math.pow(car.v / Math.max(0.2, v0), DELTA) - (gap < 1e6 ? Math.pow(sStar / gap, 2) : 0));
            if (acc < -5.8) acc = -5.8;

            const nv = Math.max(0, Math.min(v0, car.v + acc * DT));
            let ns = car.s + 0.5 * (car.v + nv) * DT;
            if (k > 0) {
              const lead = lane[k - 1];
              const maxS = lead.s - lead.len - HARD_MIN_GAP;
              if (ns > maxS) ns = Math.max(car.s, maxS);
            }
            if (mustStopAtEnd && sigState === 'red' && stopBarS >= car.s && ns > stopBarS) {
              ns = stopBarS;
            }
            if (nv < 0.8) car.wait += DT;
            else car.wait = 0;

            car.braking = !car.isEmergency && (acc < -0.55 || nv < 1.8);
            car.v = nv;
            car.s = ns;
            if (!car.isEmergency) {
              speedSum[ei] += nv;
              speedCnt[ei]++;
              if (e.isConnector) { connSpeedSum += nv; connSpeedCnt++; }
            }

            if (k === 0 && car.s >= e.len) {
              if (car.isEmergency && toNode === car.targetNode) {
                exits.push({ car, node: toNode });
              } else if (isSink && !car.isEmergency) {
                if (!mustStopAtEnd) exits.push({ car, node: toNode });
                else { car.s = e.len - 0.3; car.v = 0; }
              } else if (!mustStopAtEnd && car.nextEdge >= 0) {
                transfers.push({ car, fromEdge: ei, fromLane: l, toEdge: car.nextEdge, node: toNode });
              } else {
                car.s = e.len - 0.3;
                car.v = Math.min(car.v, 0.2);
              }
            }
          }
        }
      }

      const exitSet = new Set();
      for (let i = 0; i < exits.length; i++) {
        const { car, node } = exits[i];
        if (!car.isEmergency) {
          const minGapTime = cfg.highwayJam === 'heavy' ? 2.4 : 1.15;
          if (simTime - sinkLastExit[node] < minGapTime) {
            car.s = edges[car.edge].len - 0.3;
            car.v = 0;
            continue;
          }
          sinkLastExit[node] = simTime;
        }
        removeFromLane(car);
        exitSet.add(car);
        recordExit(car);
      }

      for (let i = 0; i < transfers.length; i++) {
        const { car, fromEdge, fromLane, toEdge, node } = transfers[i];
        const dest = edges[toEdge];
        if (dest.isConnector && !cfg.gateOpen) {
          car.s = edges[fromEdge].len - 0.3;
          car.v = 0;
          continue;
        }
        const laneIdx = pickBestLane(toEdge);
        const destLane = laneCars[toEdge][laneIdx];
        // Strict narrow-gate metering (2.9s single-file entry) vs normal intersection headway.
        const minHeadway = dest.isConnector ? 2.9 : dest.hw === 'motorway' ? 0.6 : car.isEmergency ? 0.6 : 1.45;
        const canSpace = destLane.length === 0 || (destLane[destLane.length - 1].s - destLane[destLane.length - 1].len) >= S0;
        if (!canSpace || (!car.isEmergency && simTime - nodeLastPass[node] < minHeadway)) {
          car.s = edges[fromEdge].len - 0.3;
          car.v = 0;
          continue;
        }
        nodeLastPass[node] = simTime;
        laneLastDischarge[fromEdge][fromLane] = simTime;
        nodeMinorStreak[node] = edges[fromEdge].rank < maxInRank[node] ? 1 : 0;
        removeFromLane(car);
        car.edge = toEdge;
        car.lane = laneIdx;
        car.s = 0;
        car.wait = 0;
        car.nextEdge = -2;
        if (dest.isConnector && !car.isEmergency && !car.usedConnector) {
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
        if (isDone()) break;
      }
    }

    function setGateOpen(open) {
      cfg.gateOpen = !!open;
      recomputeRouting();
      computeEmergencyTables();
    }

    function setWestOpen(open) {
      cfg.westOpen = !!open;
      recomputeRouting();
    }

    function isDone() {
      return totalCars > 0 && exited === totalCars;
    }

    function getMinGap() {
      let min = Infinity;
      for (let ei = 0; ei < numE; ei++) {
        for (const lane of laneCars[ei]) {
          for (let k = 1; k < lane.length; k++) {
            const g = lane[k - 1].s - lane[k - 1].len - lane[k].s;
            if (g < min) min = g;
          }
        }
      }
      return min;
    }

    function getSummary() {
      let stopped = 0, emgActive = 0;
      for (let i = 0; i < activeCars.length; i++) {
        if (activeCars[i].isEmergency) emgActive++;
        else if (activeCars[i].v < 2.2) stopped++;
      }
      return {
        simTime,
        totalCars,
        spawned,
        exited,
        active: activeCars.length - emgActive,
        waitingToSpawn: pendingSpawns.length + (spawnQueue.length - nextSpawnIdx),
        stopped,
        upperTotal,
        upperExited,
        lowerTotal,
        lowerExited,
        connectorCrossings,
        connectorAvgMps: connSpeedCnt ? connSpeedSum / connSpeedCnt : 0,
        emgDispatched,
        emgArrived,
        emgActive,
        emgAvgArrivalSec: emgArrived ? emgArrivalSum / emgArrived : null,
        avgExitSec: exited ? exitTimeSum / exited : 0,
        t50, t90, t100, upperT90, upperT100,
        gateOpen: cfg.gateOpen,
        westOpen: cfg.westOpen,
        highwayJam: cfg.highwayJam,
        emergencyMode: cfg.emergencyMode,
        samples
      };
    }

    function getEdgeSpeeds() { return edgeAvgSpeed; }

    function getVehicles(outArr) {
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
        const ax = p[lo * 2], az = p[lo * 2 + 1], bx = p[lo * 2 + 2], bz = p[lo * 2 + 3];
        const dx = bx - ax, dz = bz - az;
        const inv = 1 / Math.max(0.01, Math.hypot(dx, dz));
        const hx = dx * inv, hz = dz * inv;
        // Right-hand lane offset in (x east, z south): right normal is (-hz, hx).
        const laneOff = e.isConnector ? 0 : e.hw === 'motorway' ? (c.lane - (e.lanes - 1) / 2) * 3.4 : 2.1;
        const x = ax + dx * t - hz * laneOff;
        const z = az + dz * t + hx * laneOff;
        let rec = outArr[i];
        if (!rec) outArr[i] = rec = { x: 0, z: 0, hx: 0, hz: 0, v: 0, braking: false, kind: 'sedan', colorIdx: 0, zone: 'upper', flash: false };
        rec.x = x; rec.z = z; rec.hx = hx; rec.hz = hz; rec.v = c.v;
        rec.braking = c.braking; rec.kind = c.kind; rec.colorIdx = c.colorIdx;
        rec.zone = c.zone; rec.flash = c.isEmergency;
      }
      return outArr;
    }

    recomputeRouting();
    computeEmergencyTables();
    sampleIfNeeded(true);

    return {
      cfg,
      step,
      advance,
      setGateOpen,
      setWestOpen,
      dispatchEmergency: kind => queueEmergency(kind),
      isDone,
      getSummary,
      getSignalStates,
      getMinGap,
      getEdgeSpeeds,
      getVehicles,
      recomputeRouting
    };
  }

  function compareScenarios(network, baseConfig, maxSeconds = 18000) {
    function runOne(gateOpen) {
      const sim = createSimulation(network, Object.assign({}, baseConfig, { gateOpen }));
      while (!sim.isDone() && sim.getSummary().simTime < maxSeconds) sim.advance(15);
      const sum = sim.getSummary();
      sum.samples.push({ t: Math.round(sum.simTime), exited: sum.exited, upperExited: sum.upperExited, lowerExited: sum.lowerExited, active: sum.active, stopped: sum.stopped });
      return sum;
    }
    return { closed: runOne(false), open: runOne(true) };
  }

  const api = { createSimulation, compareScenarios, DT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.EvacSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
