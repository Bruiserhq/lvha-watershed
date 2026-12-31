// Browser & Node microscopic evacuation simulator with realistic driver randomness,
// IDM car-following, 4-state traffic signals, narrow Idylberry gate, inbound emergency units,
// wildfire avoidance & fleeing, distribution forecasting, and live jam hotspot diagnosis.
(function (root) {
  'use strict';

  const DT = 0.25;
  const HARD_MIN_GAP = 1.6;   // strictly collision-free even for closest drivers
  const MAX_ACCEL = 1.5;
  const COMF_DECEL = 2.2;
  const DELTA = 4;
  const SIG_CYCLE = 92;
  const SIG_EW_GREEN = 46;
  const SIG_EW_YELLOW = 50;
  const SIG_CLEAR_1 = 52;
  const SIG_NS_GREEN = 86;
  const SIG_NS_YELLOW = 90;
  const STOP_BAR_BACK = 5.0;
  const ROUTE_PERIOD = 10;
  const FIRE_ROUTE_PERIOD = 5;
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

  function clamp(lo, hi, v) { return v < lo ? lo : v > hi ? hi : v; }

  // Kernel-smoothed evacuation time distribution over [0, maxMin] minutes.
  function computeDistribution(values, numBins = 32) {
    if (!values || values.length === 0) {
      return { count: 0, low: null, p25: null, median: null, mean: null, p90: null, high: null, maxMin: 60, bins: [] };
    }
    const sorted = Float64Array.from(values).sort();
    const n = sorted.length;
    const at = p => sorted[Math.min(n - 1, Math.max(0, Math.floor(p * (n - 1))))];
    let sum = 0;
    for (let i = 0; i < n; i++) sum += sorted[i];
    const low = sorted[0], high = sorted[n - 1], mean = sum / n;
    const maxMin = Math.max(15, Math.ceil((high / 60) / 5) * 5);
    const bw = Math.max(1.2, maxMin / 14);
    const bins = new Array(numBins).fill(0);
    // Stride if huge sample for snappy UI recompute.
    const stride = n > 600 ? Math.ceil(n / 600) : 1;
    const inv2Bw2 = 1 / (2 * bw * bw);
    for (let i = 0; i < n; i += stride) {
      const m = sorted[i] / 60;
      for (let b = 0; b < numBins; b++) {
        const x = (b / (numBins - 1)) * maxMin;
        const d = x - m;
        bins[b] += Math.exp(-d * d * inv2Bw2);
      }
    }
    let peak = 0;
    for (let b = 0; b < numBins; b++) if (bins[b] > peak) peak = bins[b];
    if (peak > 0) for (let b = 0; b < numBins; b++) bins[b] = +(bins[b] / peak).toFixed(4);
    return {
      count: n,
      low,
      p25: at(0.25),
      median: at(0.5),
      mean,
      p90: at(0.9),
      high,
      maxMin,
      bins
    };
  }

  function createSimulation(network, initialConfig, fireModel = null) {
    const cfg = Object.assign({
      gateOpen: false,
      occupancyPct: 75,
      staggerMin: 30,
      carsPerHome: 1.5,
      westOpen: false,
      highwayJam: 'normal',
      emergencyMode: 'light',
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
    const edgeMidX = new Float32Array(numE);
    const edgeMidZ = new Float32Array(numE);
    const revEdge = new Int32Array(numE).fill(-1);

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
      const midIdx = ((p.length / 2) >> 1) * 2;
      edgeMidX[i] = p[midIdx];
      edgeMidZ[i] = p[midIdx + 1];
      const key = `${e.from}:${e.to}`;
      if (!pairMap.has(key)) pairMap.set(key, i);
    }
    for (let i = 0; i < numE; i++) {
      const opp = pairMap.get(`${edges[i].to}:${edges[i].from}`);
      if (opp !== undefined) revEdge[i] = opp;
    }

    const laneCars = edges.map(e => Array.from({ length: e.lanes }, () => []));
    const edgeAvgSpeed = Float32Array.from(edges, e => e.vMax);
    const edgeCost = new Float32Array(numE);
    const distToSink = new Float64Array(numN);
    const distToWest = new Float64Array(numN);
    const bestNext = new Int32Array(numN);
    const bestWest = new Int32Array(numN);
    const fireBlocked = new Uint8Array(numE);
    const firePenalty = new Float32Array(numE);
    const nodeLastPass = new Float64Array(numN).fill(-99);
    const nodeMinorStreak = new Uint8Array(numN);
    const sinkLastExit = new Float64Array(numN).fill(-99);
    const edgeGreenSince = new Float64Array(numE).fill(-99);
    const edgeWasGreen = new Uint8Array(numE);
    const laneLastDischarge = edges.map(e => new Float64Array(e.lanes).fill(-99));

    const numSig = Math.max(1, sigClusters.length);
    const sigPreemptPhase = new Int8Array(numSig).fill(-1);
    const sigPreemptStart = new Float64Array(numSig).fill(-999);
    const sigPreemptCooldown = new Float64Array(numSig).fill(-999);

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

    function runDijkstraFrom(seeds, distArr, nextArr) {
      distArr.fill(Infinity);
      nextArr.fill(-1);
      heapNode.length = 0; heapDist.length = 0;
      for (let i = 0; i < seeds.length; i++) {
        distArr[seeds[i]] = 0;
        heapPush(seeds[i], 0);
      }
      while (heapNode.length > 0) {
        const [u, d] = heapPop();
        if (d > distArr[u]) continue;
        const inc = inEdges[u];
        for (let j = 0; j < inc.length; j++) {
          const ei = inc[j];
          const c = edgeCost[ei];
          if (!isFinite(c)) continue;
          const prev = edges[ei].from;
          const nd = d + c;
          if (nd < distArr[prev]) {
            distArr[prev] = nd;
            nextArr[prev] = ei;
            heapPush(prev, nd);
          }
        }
      }
    }

    const emgDist = [];
    const emgNext = [];
    const fireStageDist = new Float64Array(numN).fill(Infinity);
    const fireStageNext = new Int32Array(numN).fill(-1);
    const fireStageLabel = new Array(numN).fill('Fire perimeter');
    let fireStagingNodes = [];
    const stagedEmg = [];
    const MAX_STAGED = 14;
    let simTime = 0;
    let lastRouteTime = -999;
    let lastFireCheckTime = -999;
    let lastEmgTableTime = -999;
    let lastSampleTime = -SAMPLE_PERIOD;
    let prevFireActive = !!(fireModel && fireModel.isActive());
    let fireBlockedCount = 0;
    let fireRerouted = 0;

    function computeFireStagingNodes() {
      fireStagingNodes = [];
      if (!fireModel || !fireModel.isActive()) return;
      let pts = fireModel.getFrontPoints(40);
      if (!pts.length) pts = (fireModel.getStats().ignitionPts || []).map(p => [p[0], p[1], 1]);
      if (!pts.length) return;
      const scored = [];
      for (let u = 0; u < numN; u++) {
        const inc = inEdges[u];
        let hasAccess = false, adjName = '', maxRank = 0;
        for (let j = 0; j < inc.length; j++) {
          const ei = inc[j], e = edges[ei];
          if (fireBlocked[ei] || (e.isConnector && !cfg.gateOpen)) continue;
          hasAccess = true;
          if (e.rank > maxRank) { maxRank = e.rank; adjName = e.name || adjName; }
        }
        if (!hasAccess) continue;
        const nd = nodes[u];
        if (fireModel.stateAt(nd.x, nd.z) !== 0 || fireModel.dangerAt(nd.x, nd.z) >= 0.55) continue;
        let dFire = Infinity, nearFx = nd.x;
        for (let k = 0; k < pts.length; k++) {
          const d = Math.hypot(nd.x - pts[k][0], nd.z - pts[k][1]);
          if (d < dFire) { dFire = d; nearFx = pts[k][0]; }
        }
        let score = dFire < 65 ? 900 + (65 - dFire) * 20 : dFire <= 220 ? Math.abs(dFire - 135) * 0.6 : dFire;
        if (maxRank >= 2) score -= 35;
        if (nd.x >= nearFx) score -= 15;
        scored.push({ node: u, x: nd.x, z: nd.z, score, label: `Fire perimeter (${adjName || 'access road'})` });
      }
      scored.sort((a, b) => a.score - b.score);
      for (let i = 0; i < scored.length && fireStagingNodes.length < 5; i++) {
        const cand = scored[i];
        if (fireStagingNodes.some(s => Math.hypot(s.x - cand.x, s.z - cand.z) < 75)) continue;
        fireStagingNodes.push(cand);
      }
    }

    function refreshStagedSafety() {
      if (!stagedEmg.length) return;
      if (!fireModel || !fireModel.isActive()) { stagedEmg.length = 0; return; }
      let pts = fireModel.getFrontPoints(32);
      if (!pts.length) pts = (fireModel.getStats().ignitionPts || []).map(p => [p[0], p[1], 1]);
      for (let i = stagedEmg.length - 1; i >= 0; i--) {
        const st = stagedEmg[i];
        const tooHot = fireModel.stateAt(st.x, st.z) === 1 || fireModel.dangerAt(st.x, st.z) >= 0.62;
        let dMin = Infinity;
        for (let k = 0; k < pts.length; k++) {
          const d = Math.hypot(st.x - pts[k][0], st.z - pts[k][1]);
          if (d < dMin) dMin = d;
        }
        if (tooHot || dMin > 450) {
          stagedEmg.splice(i, 1);
          if (cfg.emergencyMode !== 'off' && fireStagingNodes.length) {
            queueEmergency(st.kind, simTime + 2);
          }
        }
      }
    }

    function computeEmergencyTables() {
      emgDist.length = 0;
      emgNext.length = 0;
      lastEmgTableTime = simTime;
      const fireOn = fireModel && fireModel.isActive();
      if (fireOn) {
        computeFireStagingNodes();
        fireStageDist.fill(Infinity);
        fireStageNext.fill(-1);
        fireStageLabel.fill(fireStagingNodes[0]?.label || 'Fire perimeter');
        heapNode.length = 0; heapDist.length = 0;
        for (let i = 0; i < fireStagingNodes.length; i++) {
          const sn = fireStagingNodes[i];
          fireStageDist[sn.node] = 0;
          fireStageLabel[sn.node] = sn.label;
          heapPush(sn.node, 0);
        }
        while (heapNode.length > 0) {
          const [u, d] = heapPop();
          if (d > fireStageDist[u]) continue;
          const inc = inEdges[u];
          for (let j = 0; j < inc.length; j++) {
            const ei = inc[j];
            const e = edges[ei];
            if (e.isConnector && !cfg.gateOpen) continue;
            if (fireBlocked[ei]) continue;
            let c = e.len / e.vMax;
            if (e.isConnector) c += 90;
            if (e.rank === 1) c *= 1.35;
            c += firePenalty[ei] * 0.4;
            const prev = e.from;
            if (d + c < fireStageDist[prev]) {
              fireStageDist[prev] = d + c;
              fireStageNext[prev] = ei;
              fireStageLabel[prev] = fireStageLabel[u];
              heapPush(prev, d + c);
            }
          }
        }
        refreshStagedSafety();
        return;
      }
      stagedEmg.length = 0;
      const staticTargets = emgTargets.slice(0, 3);
      for (let t = 0; t < staticTargets.length; t++) {
        const dist = new Float64Array(numN).fill(Infinity);
        const nxt = new Int32Array(numN).fill(-1);
        const targetNode = staticTargets[t].node;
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

    function effectiveVMax(e) {
      if (cfg.highwayJam === 'heavy' && (e.hw === 'motorway' || e.hw === 'motorway_link')) return e.vMax * 0.42;
      return e.vMax;
    }

    function updateFireHazards() {
      let blockedChanged = false;
      fireBlockedCount = 0;
      if (!fireModel || !fireModel.isActive()) {
        for (let i = 0; i < numE; i++) {
          if (fireBlocked[i] !== 0) blockedChanged = true;
          fireBlocked[i] = 0;
          firePenalty[i] = 0;
        }
        return blockedChanged;
      }
      for (let i = 0; i < numE; i++) {
        const e = edges[i];
        const ndA = nodes[e.from], ndB = nodes[e.to];
        const sMid = fireModel.stateAt(edgeMidX[i], edgeMidZ[i]);
        const sTo = fireModel.stateAt(ndB.x, ndB.z);
        const sFrom = fireModel.stateAt(ndA.x, ndA.z);
        const dMid = fireModel.dangerAt(edgeMidX[i], edgeMidZ[i]);
        const dTo = fireModel.dangerAt(ndB.x, ndB.z);
        const danger = Math.max(dMid, dTo);
        const newBlk = (sMid === 1 || sTo === 1 || sFrom === 1 || danger >= 0.72) ? 1 : 0;
        if (newBlk !== fireBlocked[i]) blockedChanged = true;
        fireBlocked[i] = newBlk;
        if (newBlk) {
          firePenalty[i] = 9999;
          fireBlockedCount++;
        } else {
          firePenalty[i] = danger * 380;
        }
      }
      return blockedChanged;
    }

    function recomputeRouting(skipHazard = false) {
      if (!skipHazard) updateFireHazards();
      const heavy = cfg.highwayJam === 'heavy';
      for (let i = 0; i < numE; i++) {
        const e = edges[i];
        if ((e.isConnector && !cfg.gateOpen) || fireBlocked[i]) {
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
        if (firePenalty[i] > 0) cost += firePenalty[i];
        edgeCost[i] = cost;
      }

      const primarySeeds = [];
      const westSeeds = [];
      for (let n = 0; n < numN; n++) {
        const sk = nodes[n].sink;
        if (sk === 'east' || (cfg.westOpen && sk === 'west')) primarySeeds.push(n);
        if (sk === 'west') westSeeds.push(n);
      }
      runDijkstraFrom(primarySeeds, distToSink, bestNext);
      runDijkstraFrom(westSeeds, distToWest, bestWest);

      // If fire severed eastbound escape for a node, fall back to westbound escape automatically.
      if (fireBlockedCount > 0) {
        for (let n = 0; n < numN; n++) {
          if (!isFinite(distToSink[n]) && isFinite(distToWest[n])) {
            distToSink[n] = distToWest[n] + 400;
            bestNext[n] = bestWest[n];
          }
        }
      }
      lastRouteTime = simTime;
    }

    // Heterogeneous, realistic driver population (seeded so Closed vs Open stays apples-to-apples).
    const rng = mulberry32(cfg.seed);
    const stepRng = mulberry32((cfg.seed ^ 0x9e3779b9) >>> 0);
    const spawnQueue = [];
    let upperTotal = 0, lowerTotal = 0;
    const occProb = clamp(0, 100, cfg.occupancyPct) / 100;
    const staggerSec = clamp(60, 7200, cfg.staggerMin * 60);
    const baseCars = Math.floor(cfg.carsPerHome);
    const extraCarProb = cfg.carsPerHome - baseCars;

    for (let i = 0; i < homes.length; i++) {
      const h = homes[i];
      if (rng() >= occProb) continue;
      const nCars = baseCars + (rng() < extraCarProb ? 1 : 0);
      for (let c = 0; c < nCars; c++) {
        const z = gaussian(rng);
        const frac = clamp(0.01, 1.0, 0.40 + z * 0.22);
        const depart = Math.round((frac * staggerSec + c * (45 + rng() * 90)) * 4) / 4;
        const kind = rng() < 0.42 ? 'suv' : 'sedan';
        const isSlowMover = rng() < 0.032; // ~3% extra-cautious / loaded SUV / trailer
        spawnQueue.push({
          homeId: h.id,
          hx: h.x,
          hz: h.z,
          zone: h.zone,
          edge: h.edge,
          offset: clamp(1.0, edges[h.edge].len - 1.0, h.offset),
          depart,
          kind,
          colorIdx: Math.floor(rng() * 7),
          pref: 0.92 + rng() * 0.16,
          speedFactor: isSlowMover ? 0.60 + rng() * 0.14 : clamp(0.72, 1.22, 0.98 + gaussian(rng) * 0.12),
          s0: clamp(1.9, 5.4, 3.0 + gaussian(rng) * 0.95),
          headway: clamp(1.15, 2.8, 1.85 + gaussian(rng) * 0.42),
          accelFactor: clamp(0.68, 1.38, 1.0 + gaussian(rng) * 0.18),
          reactDelay: 0.35 + rng() * 2.1,
          boldness: rng(),
          latJitter: (rng() - 0.5) * 1.1,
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
    const exitTimes = [];
    const driveTimes = [];
    let t50 = null, t90 = null, t100 = null, upperT90 = null, upperT100 = null;
    const totalCars = spawnQueue.length;
    const samples = [];

    function accelerateNearFire() {
      if (!fireModel || !fireModel.isActive()) return;
      const stats = fireModel.getStats();
      if (!stats.ignitionPts.length) return;
      for (let i = nextSpawnIdx; i < spawnQueue.length; i++) {
        const req = spawnQueue[i];
        let near = false;
        for (const [fx, fz] of stats.ignitionPts) {
          const dx = req.hx - fx, dz = req.hz - fz;
          // Nearby homes or homes directly downwind (east) mobilize urgently.
          if (Math.hypot(dx, dz) < 650 || (dx >= 0 && dx < 900 && Math.abs(dz) < 380)) {
            near = true; break;
          }
        }
        if (near && req.depart > simTime + 120) {
          req.depart = simTime + 15 + rng() * 110;
        }
      }
      spawnQueue.sort((a, b) => a.depart - b.depart || a.id - b.id);
    }

    function onFireChanged() {
      const fireOn = !!(fireModel && fireModel.isActive());
      updateFireHazards();
      lastFireCheckTime = simTime;
      recomputeRouting(true);
      computeEmergencyTables();
      accelerateNearFire();
      if (fireOn) {
        const fallbackLabel = fireStagingNodes[0]?.label || 'Fire perimeter';
        let emgActiveCount = 0;
        for (let i = 0; i < activeCars.length; i++) {
          const c = activeCars[i];
          if (!c.isEmergency) continue;
          emgActiveCount++;
          c.targetMode = 'fire';
          c.targetLabel = fireStageLabel[edges[c.edge].to] || fallbackLabel;
          c.nextEdge = -2;
        }
        for (let i = 0; i < pendingEmg.length; i++) {
          pendingEmg[i].targetMode = 'fire';
          pendingEmg[i].targetLabel = fallbackLabel;
        }
        if (cfg.emergencyMode !== 'off' && (!prevFireActive || (emgActiveCount + pendingEmg.length + stagedEmg.length) < 3)) {
          queueEmergency('fire', simTime);
          queueEmergency('fire', simTime + 4);
          queueEmergency('sheriff', simTime + 8);
        }
      } else {
        stagedEmg.length = 0;
        const staticLabel = emgTargets[0]?.label || 'Lucas Valley Rd';
        for (let i = 0; i < activeCars.length; i++) {
          const c = activeCars[i];
          if (!c.isEmergency) continue;
          c.targetMode = 'corridor';
          c.targetIdx = 0;
          c.targetNode = emgTargets[0]?.node ?? -1;
          c.targetLabel = staticLabel;
          c.nextEdge = -2;
        }
      }
      prevFireActive = fireOn;
    }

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

    function sampleEdgePose(edgeIdx, sVal, laneOff) {
      const e = edges[edgeIdx];
      const p = e.pts;
      const cum = edgeCumLen[edgeIdx];
      const s = clamp(0, e.len, sVal);
      let lo = 0, hi = cum.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (cum[mid] <= s) lo = mid;
        else hi = mid - 1;
      }
      const segLen = Math.max(0.01, cum[lo + 1] - cum[lo]);
      const t = clamp(0, 1, (s - cum[lo]) / segLen);
      const ax = p[lo * 2], az = p[lo * 2 + 1], bx = p[lo * 2 + 2], bz = p[lo * 2 + 3];
      const dx = bx - ax, dz = bz - az;
      const inv = 1 / Math.max(0.01, Math.hypot(dx, dz));
      const hx = dx * inv, hz = dz * inv;
      return { x: ax + dx * t - hz * laneOff, z: az + dz * t + hx * laneOff, hx, hz };
    }

    function chooseNextEdge(nodeId, prevEdgeIdx, car) {
      if (car.isEmergency) {
        if (fireModel && fireModel.isActive()) {
          const ne = fireStageNext[nodeId];
          if (ne >= 0 && !fireBlocked[ne]) {
            car.targetLabel = fireStageLabel[nodeId] || car.targetLabel;
            return ne;
          }
          return -1;
        }
        const ne = emgNext[car.targetIdx % Math.max(1, emgNext.length)]?.[nodeId];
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
        if (fireBlocked[oe]) continue;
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
      // If fire severed forward route, allow immediate U-turn away from the flames.
      const rev = revEdge[prevEdgeIdx];
      if (rev >= 0 && !fireBlocked[rev] && isFinite(distToSink[edges[rev].to])) {
        fireRerouted++;
        return rev;
      }
      const bn = bestNext[nodeId];
      return bn >= 0 && !fireBlocked[bn] ? bn : -1;
    }

    function trySpawnCivilian(req) {
      const ei = req.edge;
      if (fireBlocked[ei]) return false; // do not spawn directly into active flames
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
        stopWait: 0,
        braking: false,
        pref: req.pref,
        speedFactor: req.speedFactor,
        s0: req.s0,
        headway: req.headway,
        accelFactor: req.accelFactor,
        reactDelay: req.reactDelay,
        boldness: req.boldness,
        latJitter: req.latJitter,
        hesitateUntil: 0,
        hesitateCool: simTime + 10 + req.boldness * 15,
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

    function pickEmergencyTargetIdx() {
      const cap = Math.min(3, emgTargets.length);
      return cap ? (emgSeq % cap) : 0;
    }

    function queueEmergency(kind = 'fire', nowOverride) {
      if (!emgOrigins.length || !emgTargets.length) return false;
      const k = kind === 'sheriff' ? 'sheriff' : 'fire';
      const orig = emgOrigins[emgSeq % emgOrigins.length];
      const fireOn = !!(fireModel && fireModel.isActive());
      const tgtIdx = pickEmergencyTargetIdx();
      const label = fireOn ? (fireStagingNodes[0]?.label || 'Fire perimeter') : emgTargets[tgtIdx].label;
      emgSeq++;
      pendingEmg.push({
        kind: k,
        unitNum: emgSeq,
        edge: orig.edge,
        targetMode: fireOn ? 'fire' : 'corridor',
        targetIdx: tgtIdx,
        targetNode: emgTargets[tgtIdx].node,
        targetLabel: label,
        depart: nowOverride !== undefined ? nowOverride : simTime,
        id: 100000 + emgSeq
      });
      return true;
    }

    function trySpawnEmergency(req) {
      if (req.depart > simTime) return false;
      const ei = req.edge;
      if (fireBlocked[ei]) return false;
      const len = VEH_LEN[req.kind];
      const laneIdx = pickBestLane(ei);
      const lane = laneCars[ei][laneIdx];
      const s0 = Math.min(edges[ei].len - 0.5, len);
      if (lane.length > 0 && lane[lane.length - 1].s - lane[lane.length - 1].len < s0 + HARD_MIN_GAP) return false;
      const car = {
        id: req.id,
        unitNum: req.unitNum,
        targetMode: req.targetMode || 'corridor',
        targetLabel: req.targetLabel,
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
        stopWait: 0,
        braking: false,
        pref: 1,
        speedFactor: 1.18,
        s0: 2.2,
        headway: 1.35,
        accelFactor: 1.25,
        reactDelay: 0.2,
        boldness: 1,
        latJitter: 0,
        hesitateUntil: 0,
        hesitateCool: 1e9,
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
      const dt = Math.max(0, simTime - car.depart);
      exitTimeSum += dt;
      exitTimes.push(simTime);
      driveTimes.push(dt);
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
      const waitLimit = 1.8 + (1 - car.boldness) * 3.2;
      if (car.wait >= waitLimit && nodeMinorStreak[nodeId] === 0) return false;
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
      for (let g = 0; g < numSig; g++) {
        if (sigPreemptPhase[g] >= 0 && simTime - sigPreemptStart[g] >= PREEMPT_MAX) {
          sigPreemptPhase[g] = -1;
          sigPreemptCooldown[g] = simTime + PREEMPT_COOL;
        }
      }
      const wanted = new Int8Array(numSig).fill(-1);
      for (let i = 0; i < activeCars.length; i++) {
        const car = activeCars[i];
        if (!car.isEmergency) continue;
        const e = edges[car.edge];
        const nd = nodes[e.to];
        if (nd.control === 'signal' && e.len - car.s <= PREEMPT_DIST) wanted[nd.sigGroup] = edgePhase[car.edge];
        else if (car.nextEdge >= 0) {
          const ne = edges[car.nextEdge], nd2 = nodes[ne.to];
          if (nd2.control === 'signal' && (e.len - car.s + ne.len) <= PREEMPT_DIST) wanted[nd2.sigGroup] = edgePhase[car.nextEdge];
        }
      }
      for (let g = 0; g < numSig; g++) {
        if (wanted[g] >= 0) {
          if (sigPreemptPhase[g] < 0 && simTime >= sigPreemptCooldown[g]) {
            sigPreemptPhase[g] = wanted[g]; sigPreemptStart[g] = simTime;
          }
        } else if (sigPreemptPhase[g] >= 0) sigPreemptPhase[g] = -1;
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
      const fireOn = !!(fireModel && fireModel.isActive());
      if (fireOn) {
        fireModel.advance(DT);
        if (simTime - lastFireCheckTime >= FIRE_ROUTE_PERIOD) {
          lastFireCheckTime = simTime;
          const blkChanged = updateFireHazards();
          if (blkChanged || simTime - lastRouteTime >= ROUTE_PERIOD) recomputeRouting(true);
          if (blkChanged || simTime - lastEmgTableTime >= 20) computeEmergencyTables();
        }
      } else if (simTime - lastRouteTime >= ROUTE_PERIOD) {
        recomputeRouting(false);
      }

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

      const emgOnEdge = new Uint8Array(numE);
      let emgInConnector = false;
      for (let i = 0; i < activeCars.length; i++) {
        const c = activeCars[i];
        if (c.isEmergency) {
          emgOnEdge[c.edge] = 1;
          if (edges[c.edge].isConnector) emgInConnector = true;
        }
      }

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
        const isSink = ndTo.sink === 'east' || (cfg.westOpen && ndTo.sink === 'west') || (fireBlockedCount > 0 && ndTo.sink === 'west');
        const sigState = (!isSink && ndTo.control === 'signal') ? getPhaseState(ndTo.sigGroup, edgePhase[ei], simTime) : 'green';
        const closedAhead = e.isConnector && !cfg.gateOpen;
        const oppEi = revEdge[ei];
        const oppHasEmg = oppEi >= 0 && emgOnEdge[oppEi] === 1;
        const stopBarS = ndTo.control === 'signal' ? Math.max(0.5, e.len - STOP_BAR_BACK) : e.len - 1.2;
        const nearFireDanger = fireOn ? (firePenalty[ei] >= 95 ? 1 : 0) : 0;

        for (let l = 0; l < lanes.length; l++) {
          const lane = lanes[l];
          for (let k = 0; k < lane.length; k++) {
            const car = lane[k];
            const fleeing = !car.isEmergency && nearFireDanger > 0.25;
            let v0 = Math.max(2.5, vEdge * car.speedFactor * (fleeing ? 1.24 : 1.0));
            const maxAcc = MAX_ACCEL * car.accelFactor * (fleeing ? 1.3 : 1.0);
            const headway = (e.isConnector ? car.headway * 1.32 : car.headway) * (fleeing ? 0.85 : 1.0);

            if (!car.isEmergency && e.lanes === 1 && oppHasEmg) v0 = Math.min(v0, 2.2);
            if (!car.isEmergency && e.isConnector && emgInConnector) v0 = 0.01;

            // Occasional brief driver hesitation creates natural shockwaves without deadlocking.
            if (!car.isEmergency && !fleeing && !e.isConnector && car.v > 2.5 && simTime >= car.hesitateCool && stepRng() < 0.0007) {
              car.hesitateUntil = simTime + 1.5 + stepRng() * 3.0;
              car.hesitateCool = simTime + 28;
            }
            if (simTime < car.hesitateUntil) v0 = Math.min(v0, 2.0);

            let gap = Infinity, dv = 0;
            let mustStopAtEnd = false;

            if (k > 0) {
              const lead = lane[k - 1];
              gap = Math.max(0.2, lead.s - lead.len - car.s);
              dv = car.v - lead.v;
            } else {
              const rem = Math.max(0.05, e.len - car.s);
              const remToBar = stopBarS - car.s;
              const isEmgGoal = car.isEmergency && (fireOn ? fireStageDist[toNode] === 0 : toNode === car.targetNode);

              if (isEmgGoal) {
                // Keep rolling right into emergency staging node.
              } else if (closedAhead) {
                mustStopAtEnd = true; gap = Math.max(0.2, rem - 1.5); dv = car.v;
              } else if (isSink && !car.isEmergency) {
                const minGapTime = cfg.highwayJam === 'heavy' ? 2.4 : 1.15;
                if (simTime - sinkLastExit[toNode] < minGapTime && rem < 10) {
                  mustStopAtEnd = true; gap = Math.max(0.2, rem - 1.0); dv = car.v;
                }
              } else if (sigState === 'red') {
                if (remToBar >= -1.2) { mustStopAtEnd = true; gap = Math.max(0.2, remToBar); dv = car.v; }
              } else if (sigState === 'yellow') {
                const yellowThresh = 1.3 + (1 - car.boldness) * 1.6;
                if (remToBar > car.v * yellowThresh && remToBar > 2.5) {
                  mustStopAtEnd = true; gap = Math.max(0.2, remToBar); dv = car.v;
                }
              } else if (ndTo.control === 'signal' && !car.isEmergency && remToBar > -1.0 && simTime - edgeGreenSince[ei] < car.reactDelay && car.v < 1.2) {
                mustStopAtEnd = true; gap = Math.max(0.2, remToBar); dv = car.v;
              }

              if (!mustStopAtEnd && !isEmgGoal && !(isSink && !car.isEmergency)) {
                const ne = chooseNextEdge(toNode, ei, car);
                car.nextEdge = ne;
                if (ne < 0) {
                  if (car.isEmergency) exits.push({ car, node: toNode, stage: fireOn });
                  else { mustStopAtEnd = true; gap = Math.max(0.2, rem - 1.5); dv = car.v; }
                } else {
                  const nLane = laneCars[ne][pickBestLane(ne)];
                  if (nLane.length > 0) {
                    const tail = nLane[nLane.length - 1];
                    const tailBack = tail.s - tail.len;
                    gap = Math.max(0.2, rem + tailBack);
                    dv = car.v - tail.v;
                    if (tailBack < Math.max(2.2, car.s0 * 0.85)) mustStopAtEnd = true;
                  }
                  if (!mustStopAtEnd && shouldYieldToMain(toNode, ei, car)) {
                    mustStopAtEnd = true; gap = Math.max(0.2, rem - 2.0); dv = car.v;
                  }
                  if (!mustStopAtEnd && ndTo.control === 'signal' && !car.isEmergency && rem < 10 && simTime - laneLastDischarge[ei][l] < 1.85) {
                    mustStopAtEnd = true; gap = Math.max(0.2, Math.max(0.2, remToBar)); dv = car.v;
                  }
                }
              }
            }

            const sStar = car.s0 + Math.max(0, car.v * headway + (car.v * dv) / (2 * Math.sqrt(maxAcc * COMF_DECEL)));
            let acc = maxAcc * (1 - Math.pow(car.v / Math.max(0.2, v0), DELTA) - (gap < 1e6 ? Math.pow(sStar / gap, 2) : 0));
            if (acc < -5.8) acc = -5.8;

            const nv = Math.max(0, Math.min(v0, car.v + acc * DT));
            let ns = car.s + 0.5 * (car.v + nv) * DT;
            if (k > 0) {
              const lead = lane[k - 1];
              const maxS = lead.s - lead.len - HARD_MIN_GAP;
              if (ns > maxS) ns = Math.max(car.s, maxS);
            }
            if (mustStopAtEnd && sigState === 'red' && stopBarS >= car.s && ns > stopBarS) ns = stopBarS;

            if (nv < 0.8) car.wait += DT;
            else car.wait = 0;
            if (nv < 2.2) car.stopWait += DT;
            else if (nv > 4.5) car.stopWait = 0;

            car.braking = !car.isEmergency && (acc < -0.55 || nv < 1.8);
            car.v = nv;
            car.s = ns;
            if (!car.isEmergency) {
              speedSum[ei] += nv; speedCnt[ei]++;
              if (e.isConnector) { connSpeedSum += nv; connSpeedCnt++; }
            }

            if (k === 0 && car.s >= e.len) {
              if (car.isEmergency && (fireOn ? fireStageDist[toNode] === 0 : toNode === car.targetNode)) exits.push({ car, node: toNode, stage: fireOn });
              else if (isSink && !car.isEmergency) {
                if (!mustStopAtEnd) exits.push({ car, node: toNode });
                else { car.s = e.len - 0.3; car.v = 0; }
              } else if (!mustStopAtEnd && car.nextEdge >= 0) {
                if (car.isEmergency && fireOn && fireBlocked[car.nextEdge]) {
                  exits.push({ car, node: toNode, stage: true });
                } else {
                  transfers.push({ car, fromEdge: ei, fromLane: l, toEdge: car.nextEdge, node: toNode });
                }
              } else {
                car.s = e.len - 0.3; car.v = Math.min(car.v, 0.2);
              }
            }
          }
        }
      }

      const exitSet = new Set();
      for (let i = 0; i < exits.length; i++) {
        const { car, node, stage } = exits[i];
        if (!car.isEmergency) {
          const minGapTime = cfg.highwayJam === 'heavy' ? 2.4 : 1.15;
          if (simTime - sinkLastExit[node] < minGapTime) {
            car.s = edges[car.edge].len - 0.3; car.v = 0; continue;
          }
          sinkLastExit[node] = simTime;
        }
        removeFromLane(car);
        exitSet.add(car);
        recordExit(car);
        if (car.isEmergency && stage && stagedEmg.length < MAX_STAGED) {
          const e = edges[car.edge];
          const pose = sampleEdgePose(car.edge, Math.max(4, e.len - 10), e.lanes >= 2 ? 4.2 : 3.2);
          stagedEmg.push({
            kind: car.kind,
            unitNum: car.unitNum || 0,
            targetLabel: fireStageLabel[node] || car.targetLabel || 'Fire perimeter',
            edge: car.edge,
            depart: car.depart,
            x: pose.x,
            z: pose.z,
            hx: pose.hx,
            hz: pose.hz,
            staged: true
          });
        }
      }

      for (let i = 0; i < transfers.length; i++) {
        const { car, fromEdge, fromLane, toEdge, node } = transfers[i];
        const dest = edges[toEdge];
        if ((dest.isConnector && !cfg.gateOpen) || fireBlocked[toEdge]) {
          car.s = edges[fromEdge].len - 0.3; car.v = 0; continue;
        }
        const laneIdx = pickBestLane(toEdge);
        const destLane = laneCars[toEdge][laneIdx];
        const minHeadway = dest.isConnector ? 2.9 : dest.hw === 'motorway' ? 0.6 : car.isEmergency ? 0.6 : 1.45;
        const needSpace = Math.max(2.2, car.s0 * 0.85);
        const canSpace = destLane.length === 0 || (destLane[destLane.length - 1].s - destLane[destLane.length - 1].len) >= needSpace;
        if (!canSpace || (!car.isEmergency && simTime - nodeLastPass[node] < minHeadway)) {
          car.s = edges[fromEdge].len - 0.3; car.v = 0; continue;
        }
        nodeLastPass[node] = simTime;
        laneLastDischarge[fromEdge][fromLane] = simTime;
        nodeMinorStreak[node] = edges[fromEdge].rank < maxInRank[node] ? 1 : 0;
        removeFromLane(car);
        car.edge = toEdge; car.lane = laneIdx; car.s = 0; car.wait = 0; car.nextEdge = -2;
        if (dest.isConnector && !car.isEmergency && !car.usedConnector) {
          car.usedConnector = true; connectorCrossings++;
        }
        destLane.push(car);
      }

      if (exitSet.size > 0) {
        let w = 0;
        for (let r = 0; r < activeCars.length; r++) if (!exitSet.has(activeCars[r])) activeCars[w++] = activeCars[r];
        activeCars.length = w;
      }

      for (let ei = 0; ei < numE; ei++) {
        if (speedCnt[ei] > 0) edgeAvgSpeed[ei] = edgeAvgSpeed[ei] * 0.94 + (speedSum[ei] / speedCnt[ei]) * 0.06;
        else edgeAvgSpeed[ei] = edgeAvgSpeed[ei] * 0.98 + effectiveVMax(edges[ei]) * 0.02;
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

    function isDone() { return totalCars > 0 && exited === totalCars; }

    function getGapStats() {
      const gaps = [];
      let min = Infinity, sum = 0;
      for (let ei = 0; ei < numE; ei++) {
        for (const lane of laneCars[ei]) {
          for (let k = 1; k < lane.length; k++) {
            const g = lane[k - 1].s - lane[k - 1].len - lane[k].s;
            gaps.push(g); sum += g;
            if (g < min) min = g;
          }
        }
      }
      if (!gaps.length) return { count: 0, min: Infinity, mean: 0, std: 0 };
      const mean = sum / gaps.length;
      let vSum = 0;
      for (let i = 0; i < gaps.length; i++) vSum += (gaps[i] - mean) ** 2;
      return { count: gaps.length, min, mean, std: Math.sqrt(vSum / gaps.length) };
    }

    function getEdgeStats(ei) {
      const e = edges[ei];
      let totalCars = 0, stoppedCars = 0, slowCars = 0, speedSum = 0, maxWaitSec = 0, hasEmergency = false;
      for (const lane of laneCars[ei]) {
        for (const c of lane) {
          if (c.isEmergency) { hasEmergency = true; continue; }
          totalCars++; speedSum += c.v;
          if (c.v < 2.2) stoppedCars++;
          else if (c.v < 5.5) slowCars++;
          if (c.stopWait > maxWaitSec) maxWaitSec = c.stopWait;
        }
      }
      return {
        id: ei,
        name: e.name || (e.isConnector ? 'Idylberry Gate' : 'Residential street'),
        hw: e.hw,
        isConnector: e.isConnector,
        isPinch: !!e.isPinch,
        fireBlocked: !!fireBlocked[ei],
        totalCars,
        stoppedCars,
        avgMph: totalCars ? (speedSum / totalCars) * 2.23694 : (edgeAvgSpeed[ei] * 2.23694),
        maxWaitSec,
        queueMeters: Math.round(stoppedCars * 8.2 + slowCars * 12),
        hasEmergency
      };
    }

    function getHotspots() {
      const cand = [];
      for (let ei = 0; ei < numE; ei++) {
        const e = edges[ei];
        let slow = 0, stopped = 0, tot = 0, speedSum = 0, maxWait = 0;
        for (const lane of laneCars[ei]) {
          for (const c of lane) {
            if (c.isEmergency) continue;
            tot++; speedSum += c.v;
            if (c.v < 2.2) stopped++;
            if (c.v < 5.5) slow++;
            if (c.stopWait > maxWait) maxWait = c.stopWait;
          }
        }
        if (slow >= 2) {
          cand.push({
            ei, x: edgeMidX[ei], z: edgeMidZ[ei],
            name: e.name || (e.isConnector ? 'Idylberry Gate' : 'Residential street'),
            hw: e.hw, isConnector: e.isConnector,
            slow, stopped, tot, speedSum, maxWait
          });
        }
      }
      cand.sort((a, b) => (b.stopped * 2 + b.slow) - (a.stopped * 2 + a.slow));

      const clusters = [];
      for (const c of cand) {
        let hit = null;
        for (const cl of clusters) {
          if (Math.hypot(cl.x - c.x, cl.z - c.z) <= 175) { hit = cl; break; }
        }
        if (!hit) {
          hit = {
            x: c.x, z: c.z, weight: c.slow,
            stoppedCars: 0, slowCars: 0, totalCars: 0, speedSum: 0, maxWaitSec: 0,
            edgeIds: [], nameVotes: {}, hasConn: false, hasHwy: false
          };
          clusters.push(hit);
        } else {
          const w2 = hit.weight + c.slow;
          hit.x = (hit.x * hit.weight + c.x * c.slow) / w2;
          hit.z = (hit.z * hit.weight + c.z * c.slow) / w2;
          hit.weight = w2;
        }
        hit.stoppedCars += c.stopped;
        hit.slowCars += (c.slow - c.stopped);
        hit.totalCars += c.tot;
        hit.speedSum += c.speedSum;
        if (c.maxWait > hit.maxWaitSec) hit.maxWaitSec = c.maxWait;
        hit.edgeIds.push(c.ei);
        hit.nameVotes[c.name] = (hit.nameVotes[c.name] || 0) + c.slow;
        if (c.isConnector) hit.hasConn = true;
        if (c.hw === 'motorway' || c.hw === 'motorway_link') hit.hasHwy = true;
      }

      const out = [];
      const emgPos = [];
      for (const c of activeCars) if (c.isEmergency) emgPos.push([edgeMidX[c.edge], edgeMidZ[c.edge]]);

      for (const cl of clusters) {
        const avgMph = cl.totalCars ? (cl.speedSum / cl.totalCars) * 2.23694 : 0;
        if (cl.totalCars < 5 || avgMph >= 15) continue;
        let topName = 'Side street', topVote = -1;
        for (const [k, v] of Object.entries(cl.nameVotes)) {
          if (v > topVote) { topVote = v; topName = k; }
        }
        const nearFire = fireModel && fireModel.isActive() && fireModel.dangerAt(cl.x, cl.z) >= 0.25;
        const nearEmg = emgPos.some(([ex, ez]) => Math.hypot(ex - cl.x, ez - cl.z) < 75);
        const nearSig = sigClusters.some(s => Math.hypot(s.x - cl.x, s.z - cl.z) < 105);
        const cause = nearFire ? 'Wildfire blocking road ahead'
          : cl.hasConn ? 'Narrow single-file gate (~8 mph crawl)'
          : nearSig ? 'Stoplight queue'
          : cl.hasHwy ? 'US-101 ramp backup'
          : nearEmg ? 'Emergency unit passing (cars slowing)'
          : 'Side-street merge onto main road';
        out.push({
          id: `jam-${out.length}`,
          name: topName,
          cause,
          x: cl.x,
          z: cl.z,
          stoppedCars: cl.stoppedCars,
          totalCars: cl.totalCars,
          avgMph: +avgMph.toFixed(1),
          queueMeters: Math.round(cl.stoppedCars * 8.2 + cl.slowCars * 12),
          maxWaitSec: Math.round(cl.maxWaitSec),
          severity: (avgMph < 7.5 || cl.stoppedCars >= 16) ? 'jam' : 'slow',
          edgeIds: cl.edgeIds
        });
      }
      out.sort((a, b) => (b.stoppedCars * 2 + b.totalCars) - (a.stoppedCars * 2 + a.totalCars));
      return out.slice(0, 6);
    }

    function getSummary() {
      let stopped = 0, emgActive = 0, trappedCars = 0;
      for (let i = 0; i < activeCars.length; i++) {
        const c = activeCars[i];
        if (c.isEmergency) emgActive++;
        else {
          if (c.v < 2.2) stopped++;
          if (fireBlockedCount > 0 && !isFinite(distToSink[edges[c.edge].to])) trappedCars++;
        }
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
        fireBlockedEdges: fireBlockedCount,
        fireRerouted,
        trappedCars,
        avgExitSec: exited ? exitTimeSum / exited : 0,
        t50, t90, t100, upperT90, upperT100,
        gateOpen: cfg.gateOpen,
        westOpen: cfg.westOpen,
        highwayJam: cfg.highwayJam,
        emergencyMode: cfg.emergencyMode,
        samples,
        exitDist: computeDistribution(exitTimes),
        driveDist: computeDistribution(driveTimes)
      };
    }

    function getVehicles(outArr) {
      outArr.length = activeCars.length + stagedEmg.length;
      for (let i = 0; i < activeCars.length; i++) {
        const c = activeCars[i];
        const e = edges[c.edge];
        const jitter = e.isConnector ? c.latJitter * 0.25 : c.latJitter;
        const laneOff = (e.isConnector ? 0 : e.hw === 'motorway' ? (c.lane - (e.lanes - 1) / 2) * 3.4 : 2.1) + jitter;
        const pose = sampleEdgePose(c.edge, c.s, laneOff);
        let rec = outArr[i];
        if (!rec) outArr[i] = rec = { x: 0, z: 0, hx: 0, hz: 0, v: 0, braking: false, kind: 'sedan', colorIdx: 0, zone: 'upper', flash: false, staged: false, unitNum: 0, targetLabel: '', elapsedSec: 0 };
        rec.x = pose.x; rec.z = pose.z; rec.hx = pose.hx; rec.hz = pose.hz; rec.v = c.v;
        rec.braking = c.braking; rec.kind = c.kind; rec.colorIdx = c.colorIdx;
        rec.zone = c.zone; rec.flash = c.isEmergency; rec.staged = false;
        rec.unitNum = c.unitNum || 0;
        rec.targetLabel = c.targetLabel || '';
        rec.elapsedSec = c.isEmergency ? simTime - c.depart : 0;
      }
      for (let i = 0; i < stagedEmg.length; i++) {
        const st = stagedEmg[i], idx = activeCars.length + i;
        let rec = outArr[idx];
        if (!rec) outArr[idx] = rec = { x: 0, z: 0, hx: 0, hz: 0, v: 0, braking: false, kind: 'fire', colorIdx: 0, zone: 'emergency', flash: true, staged: true, unitNum: 0, targetLabel: '', elapsedSec: 0 };
        rec.x = st.x; rec.z = st.z; rec.hx = st.hx; rec.hz = st.hz; rec.v = 0;
        rec.braking = false; rec.kind = st.kind; rec.colorIdx = 0;
        rec.zone = 'emergency'; rec.flash = true; rec.staged = true;
        rec.unitNum = st.unitNum; rec.targetLabel = st.targetLabel;
        rec.elapsedSec = simTime - st.depart;
      }
      return outArr;
    }

    recomputeRouting(false);
    computeEmergencyTables();
    if (fireModel && fireModel.isActive()) {
      accelerateNearFire();
      lastFireCheckTime = simTime;
    }
    sampleIfNeeded(true);

    return {
      cfg,
      step,
      advance,
      setGateOpen,
      setWestOpen,
      onFireChanged,
      dispatchEmergency: kind => queueEmergency(kind),
      isDone,
      getSummary,
      getSignalStates,
      getMinGap: () => getGapStats().min,
      getGapStats,
      getEdgeStats,
      getHotspots,
      getEdgeSpeeds: () => edgeAvgSpeed,
      getFireBlocked: () => fireBlocked,
      getStagedEmergency: () => stagedEmg.slice(),
      getVehicles,
      recomputeRouting
    };
  }

  function makeReplayFire(network, fireSnap, getHeight) {
    if (!fireSnap || !fireSnap.ignitionPts || !fireSnap.ignitionPts.length) return null;
    const api = root && root.EvacFire ? root.EvacFire : (typeof require === 'function' ? require('./fire.js') : null);
    if (!api) return null;
    const fm = api.createFireModel({
      getHeight: getHeight || (() => 0),
      network,
      windMph: fireSnap.windMph || 8,
      template: fireSnap.template || null
    });
    for (const [fx, fz] of fireSnap.ignitionPts) fm.ignite(fx, fz, 48);
    return fm;
  }

  function createForecastRunner(network, baseConfig, fireSnap = null, getHeight = null, maxSeconds = 18000) {
    const fm = makeReplayFire(network, fireSnap, getHeight);
    const sim = createSimulation(network, baseConfig, fm);
    const nowFn = (typeof performance !== 'undefined' && performance.now) ? () => performance.now() : () => Date.now();
    let done = false;
    function step(budgetMs = 10) {
      if (done) return true;
      const t0 = nowFn();
      while (!sim.isDone() && sim.getSummary().simTime < maxSeconds) {
        sim.advance(15);
        if (nowFn() - t0 >= budgetMs) break;
      }
      if (sim.isDone() || sim.getSummary().simTime >= maxSeconds) done = true;
      return done;
    }
    function getResult() {
      const s = sim.getSummary();
      return {
        exitDist: s.exitDist,
        driveDist: s.driveDist,
        totalCars: s.totalCars,
        upperTotal: s.upperTotal,
        lowerTotal: s.lowerTotal,
        exited: s.exited,
        connectorCrossings: s.connectorCrossings,
        connectorAvgMps: s.connectorAvgMps,
        emgAvgArrivalSec: s.emgAvgArrivalSec,
        fireBlockedEdges: s.fireBlockedEdges,
        simTime: s.simTime
      };
    }
    return { step, isDone: () => done, getResult };
  }

  function compareScenarios(network, baseConfig, maxSeconds = 18000, fireSnap = null, getHeight = null) {
    function runOne(gateOpen) {
      const fm = makeReplayFire(network, fireSnap, getHeight);
      const sim = createSimulation(network, Object.assign({}, baseConfig, { gateOpen }), fm);
      while (!sim.isDone() && sim.getSummary().simTime < maxSeconds) sim.advance(15);
      const sum = sim.getSummary();
      sum.samples.push({ t: Math.round(sum.simTime), exited: sum.exited, upperExited: sum.upperExited, lowerExited: sum.lowerExited, active: sum.active, stopped: sum.stopped });
      return sum;
    }
    return { closed: runOne(false), open: runOne(true) };
  }

  function forecastDistribution(network, baseConfig, fireSnap = null, getHeight = null, maxSeconds = 18000) {
    const runner = createForecastRunner(network, baseConfig, fireSnap, getHeight, maxSeconds);
    while (!runner.step(1e9)) {}
    return runner.getResult();
  }

  const api = { createSimulation, compareScenarios, forecastDistribution, createForecastRunner, computeDistribution, DT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.EvacSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
