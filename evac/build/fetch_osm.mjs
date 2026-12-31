// Builds public/evac/data/network.json aligned to the exact UTM 10N (x, z) coordinates
// used by public/data.js, public/headwaters.js, and public/roofs.bin.
// Usage: node evac/build/fetch_osm.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'evac', 'data');
const OUT_FILE = path.join(OUT_DIR, 'network.json');
const CACHE_FILE = path.join(OUT_DIR, 'osm-raw.json');

const BBOX = [38.0155, -122.610, 38.0405, -122.527]; // [south, west, north, east]

// Exact inverse UTM 10N GRS80 matching public/index.html geo(x, z) -> (lat, lon).
// Output: [x (east, m), z (south, m)].
const projXZ = (lat, lon) => {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const p = lat * Math.PI / 180, l = (lon + 123) * Math.PI / 180;
  const s = Math.sin(p), c = Math.cos(p), t = Math.tan(p);
  const N = a / Math.sqrt(1 - e2 * s * s), T = t * t, C = ep2 * c * c, A = c * l;
  const M_arc = a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * p
    - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * p)
    + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * p)
    - (35 * e2 ** 3 / 3072) * Math.sin(6 * p));
  const E = 5e5 + 0.9996 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120);
  const North = 0.9996 * (M_arc + N * t * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
  return [Math.round((E - 537100) * 5) / 5, Math.round((4209500 - North) * 5) / 5];
};

const geoFromMap = (x, z) => {
  const E = (x + 537100 - 5e5) / 0.9996;
  const N = (4209500 - z) / 0.9996;
  const a = 6378137, f = 1 / 298.257222101, e = f * (2 - f), ep = e / (1 - e);
  const e1 = (1 - Math.sqrt(1 - e)) / (1 + Math.sqrt(1 - e));
  const mu = N / (a * (1 - e / 4 - 3 * e * e / 64 - 5 * e ** 3 / 256));
  const p = mu + (1.5 * e1 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu)
    + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + 151 * e1 ** 3 / 96 * Math.sin(6 * mu);
  const s = Math.sin(p), c = Math.cos(p), t = (s / c) ** 2, k = ep * c * c;
  const n = a / Math.sqrt(1 - e * s * s), R = a * (1 - e) / (1 - e * s * s) ** 1.5, d = E / n;
  return [
    (p - n * s / c / R * (d * d / 2 - (5 + 3 * t + 10 * k - 4 * k * k - 9 * ep) * d ** 4 / 24)) * 180 / Math.PI,
    -123 + (d - (1 + 2 * t + k) * d ** 3 / 6 + (5 - 2 * k + 28 * t - 3 * k * k + 8 * ep + 24 * t * t) * d ** 5 / 120) / c * 180 / Math.PI
  ];
};

const CONNECTOR_WAY_IDS = new Set([881147086, 620216031, 1176917726]);
const PINCH_WAY_IDS = new Set([881147086, 1176917726, -1]);
const SPEED_BY_HW = {
  motorway: 29.0,
  motorway_link: 16.5,
  trunk: 24.5,
  primary: 17.9,
  secondary: 15.6,      // ~35 mph (Lucas Valley Rd)
  secondary_link: 13.4,
  tertiary: 13.4,       // ~30 mph (Miller Creek Rd / Las Gallinas)
  tertiary_link: 11.2,
  unclassified: 5.0,    // ~11 mph narrow emergency connector
  residential: 11.2,    // ~25 mph
  path: 3.1             // ~7 mph bollard pinch points
};

const CLASS_RANK = {
  motorway: 5,
  motorway_link: 4,
  trunk: 5,
  primary: 4,
  secondary: 3,
  secondary_link: 3,
  tertiary: 2,
  tertiary_link: 2,
  unclassified: 1,
  residential: 1,
  path: 1
};

async function fetchOsm() {
  if (fs.existsSync(CACHE_FILE)) {
    const stat = fs.statSync(CACHE_FILE);
    if (Date.now() - stat.mtimeMs < 24 * 3600 * 1000 && stat.size > 10000) {
      console.log('Using cached OSM raw file:', CACHE_FILE);
      return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    }
  }
  const [s, w, n, e] = BBOX;
  const query = `[out:json][timeout:35];
(
  way["highway"~"^(motorway|motorway_link|trunk|primary|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential)$"](${s},${w},${n},${e});
  way(id:881147086,620216031,1176917726);
  node["highway"~"^(traffic_signals|stop)$"](${s},${w},${n},${e});
);
out body;
>;
out skel qt;`;
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ];
  let lastErr;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'User-Agent': 'lvha-evac-builder/1.0',
          'Accept': 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({ data: query })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      const json = await res.json();
      if (!Array.isArray(json.elements) || json.elements.length < 100) {
        throw new Error(`Unexpected Overpass payload from ${url}`);
      }
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(CACHE_FILE, JSON.stringify(json));
      return json;
    } catch (err) {
      lastErr = err;
      console.warn('Overpass attempt failed:', err.message);
    }
  }
  throw lastErr;
}

const distM = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function parseSpeed(tags, hw) {
  if (tags.maxspeed) {
    const m = String(tags.maxspeed).match(/(\d+(?:\.\d+)?)\s*(mph|km\/h)?/i);
    if (m) {
      const val = parseFloat(m[1]);
      if (/km/i.test(m[2] || '')) return Math.max(6.7, val / 3.6);
      return Math.max(6.7, val * 0.44704);
    }
  }
  return SPEED_BY_HW[hw] || 11.2;
}

function parseLanes(tags, hw, isOneway, isConn) {
  if (isConn) return 1;
  if (hw === 'motorway') return 3;
  if (hw === 'motorway_link') return 1;
  const raw = tags.lanes ? parseInt(tags.lanes, 10) : 0;
  if (raw > 0) {
    if (isOneway) return Math.min(4, raw);
    return Math.max(1, Math.min(2, Math.round(raw / 2)));
  }
  return 1;
}

function parseOneway(tags, hw) {
  const ow = String(tags.oneway || '').toLowerCase();
  if (ow === 'yes' || ow === '1' || ow === 'true') return 1;
  if (ow === '-1' || ow === 'reverse') return -1;
  if (ow === 'no' || ow === '0' || ow === 'false') return 0;
  if (hw === 'motorway' || hw === 'motorway_link' || tags.junction === 'roundabout') return 1;
  return 0;
}

function isPointOnConnector(lat, lon) {
  return lat >= 38.0277 && lat <= 38.0292 && lon > -122.56895 && lon < -122.56445;
}

function buildMillerCreekBoundary(ways, osmNodes) {
  const segs = [];
  for (const w of ways) {
    if (!/^Miller Creek Road$/i.test(w.tags?.name || '')) continue;
    for (let i = 0; i < w.nodes.length - 1; i++) {
      const a = osmNodes.get(w.nodes[i]), b = osmNodes.get(w.nodes[i + 1]);
      if (!a || !b) continue;
      if (Math.min(a.lon, b.lon) < -122.5502) segs.push([a.lat, a.lon, b.lat, b.lon]);
    }
  }
  return function isWestOfMillerCreek(lat, lon) {
    if (lat < 38.0200 || lat > 38.0400) return false;
    if (lat > 38.0338) return lon < -122.5640;
    if (lat < 38.02705) return lon < -122.55298;
    let minLon = Infinity;
    for (const [la1, lo1, la2, lo2] of segs) {
      if ((la1 <= lat && la2 >= lat) || (la2 <= lat && la1 >= lat)) {
        const dy = la2 - la1;
        const t = Math.abs(dy) < 1e-9 ? 0.5 : (lat - la1) / dy;
        const xLon = lo1 + t * (lo2 - lo1);
        if (xLon < minLon) minLon = xLon;
      }
    }
    if (!isFinite(minLon)) return lon < -122.5523;
    return lon < minLon - 0.00018;
  };
}

function pointToSegDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
  return { d: Math.hypot(px - (ax + t * dx), pz - (az + t * dz)), t };
}

function loadAddresses() {
  const raw = fs.readFileSync(path.join(ROOT, 'public', 'data.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(raw, sandbox);
  return sandbox.window.MAP.addr;
}

async function main() {
  const osm = await fetchOsm();
  const osmNodes = new Map();
  const ways = [];
  const signalNodes = [];
  const stopNodes = [];

  for (const el of osm.elements) {
    if (el.type === 'node') {
      osmNodes.set(el.id, el);
      if (el.tags?.highway === 'traffic_signals') signalNodes.push(el);
      if (el.tags?.highway === 'stop') stopNodes.push(el);
    } else if (el.type === 'way' && el.nodes && el.nodes.length >= 2) {
      ways.push(el);
    }
  }

  const bridgePairs = [
    [9710722066, 11945843210],
    [10934031451, 2504446956]
  ];
  const fixedNodes = new Set();
  for (const [u, v] of bridgePairs) { fixedNodes.add(u); fixedNodes.add(v); }

  const rawAdj = new Map();
  const addRawSeg = (u, v, way) => {
    const nu = osmNodes.get(u), nv = osmNodes.get(v);
    if (!nu || !nv) return;
    const hw = way.tags?.highway || 'residential';
    const isConn = CONNECTOR_WAY_IDS.has(way.id)
      || way.id === -1
      || (/idylberry/i.test(way.tags?.name || '') && isPointOnConnector((nu.lat + nv.lat) / 2, (nu.lon + nv.lon) / 2));
    const isPinch = isConn && PINCH_WAY_IDS.has(way.id);
    const oneway = parseOneway(way.tags || {}, hw);
    const vMax = isPinch ? 3.1 : isConn ? 5.0 : parseSpeed(way.tags || {}, hw);
    const lanes = parseLanes(way.tags || {}, hw, oneway !== 0, isConn);
    const name = way.tags?.name || (isConn ? 'Idylberry Connector' : '');
    const meta = { hw, name, vMax, lanes, isConnector: isConn, isPinch, rank: CLASS_RANK[hw] || 1, wayId: way.id };
    if (!rawAdj.has(u)) rawAdj.set(u, []);
    if (!rawAdj.has(v)) rawAdj.set(v, []);
    if (oneway === 1) rawAdj.get(u).push({ to: v, meta });
    else if (oneway === -1) rawAdj.get(v).push({ to: u, meta });
    else {
      rawAdj.get(u).push({ to: v, meta });
      rawAdj.get(v).push({ to: u, meta });
    }
  };

  for (const w of ways) {
    fixedNodes.add(w.nodes[0]);
    fixedNodes.add(w.nodes.at(-1));
    for (let i = 0; i < w.nodes.length - 1; i++) {
      if (w.nodes[i] === w.nodes[i + 1]) continue;
      addRawSeg(w.nodes[i], w.nodes[i + 1], w);
    }
  }
  for (const [u, v] of bridgePairs) {
    if (!osmNodes.has(u) || !osmNodes.has(v)) {
      throw new Error(`Missing Idylberry connector bridge node: ${u} -> ${v}`);
    }
    addRawSeg(u, v, { id: -1, tags: { highway: 'path', name: 'Idylberry Gate' } });
  }

  const sigPts = signalNodes.map(s => projXZ(s.lat, s.lon));
  const stopPts = stopNodes.map(s => projXZ(s.lat, s.lon));
  const signalOsmIds = new Set(signalNodes.map(s => s.id));
  for (const [nid] of rawAdj) {
    const nd = osmNodes.get(nid);
    const p = projXZ(nd.lat, nd.lon);
    if (signalOsmIds.has(nid) || stopPts.some(sp => distM(p, sp) <= 4)) fixedNodes.add(nid);
  }

  const undir = new Map();
  for (const [u, outs] of rawAdj) {
    if (!undir.has(u)) undir.set(u, new Set());
    for (const o of outs) {
      undir.get(u).add(o.to);
      if (!undir.has(o.to)) undir.set(o.to, new Set());
      undir.get(o.to).add(u);
    }
  }
  const isKept = nid => fixedNodes.has(nid) || (undir.get(nid)?.size || 0) !== 2;

  const nodeIdx = new Map();
  const nodes = [];
  const ensureNode = nid => {
    if (nodeIdx.has(nid)) return nodeIdx.get(nid);
    const nd = osmNodes.get(nid);
    const [x, z] = projXZ(nd.lat, nd.lon);
    const id = nodes.length;
    nodes.push({ id, osmId: nid, x, z, lat: +nd.lat.toFixed(6), lon: +nd.lon.toFixed(6), control: 'none', sigGroup: -1, sink: null });
    nodeIdx.set(nid, id);
    return id;
  };

  const edges = [];
  const seenKey = new Set();
  for (const [startId, outs] of rawAdj) {
    if (!isKept(startId)) continue;
    for (const first of outs) {
      let prev = startId, cur = first.to;
      const meta = first.meta;
      const pts = [projXZ(osmNodes.get(startId).lat, osmNodes.get(startId).lon)];
      const p1 = projXZ(osmNodes.get(cur).lat, osmNodes.get(cur).lon);
      let len = distM(pts[0], p1);
      pts.push(p1);
      let guard = 0;
      while (!isKept(cur) && guard++ < 500) {
        const nexts = (rawAdj.get(cur) || []).filter(o =>
          o.to !== prev && o.meta.isConnector === meta.isConnector && o.meta.isPinch === meta.isPinch && o.meta.hw === meta.hw
        );
        if (nexts.length !== 1) break;
        prev = cur;
        cur = nexts[0].to;
        const pCur = projXZ(osmNodes.get(cur).lat, osmNodes.get(cur).lon);
        len += distM(pts.at(-1), pCur);
        pts.push(pCur);
      }
      if (len < 0.5 || startId === cur) continue;
      const key = `${startId}->${cur}:${meta.isConnector ? 1 : 0}:${meta.isPinch ? 1 : 0}:${meta.hw}:${pts.length}:${Math.round(len)}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      const from = ensureNode(startId);
      const to = ensureNode(cur);
      edges.push({
        id: edges.length,
        from,
        to,
        len: Math.round(len * 10) / 10,
        vMax: meta.vMax,
        lanes: meta.lanes,
        hw: meta.hw,
        rank: meta.rank,
        name: meta.name,
        isConnector: meta.isConnector,
        isPinch: meta.isPinch,
        pts: pts.flatMap(p => p)
      });
    }
  }

  // Cluster signal nodes into clean intersections (e.g. Lucas Valley & Miller Creek Rd, Las Gallinas, US-101 ramps).
  const sigClustersRaw = [];
  for (const s of signalNodes) {
    const p = projXZ(s.lat, s.lon);
    let grp = sigClustersRaw.findIndex(c => distM(c, p) <= 55);
    if (grp < 0) {
      grp = sigClustersRaw.length;
      sigClustersRaw.push([p[0], p[1], 1]);
    } else {
      const c = sigClustersRaw[grp];
      c[0] = (c[0] * c[2] + p[0]) / (c[2] + 1);
      c[1] = (c[1] * c[2] + p[1]) / (c[2] + 1);
      c[2]++;
    }
  }
  const signalClusters = sigClustersRaw.map((c, sigGroup) => ({
    sigGroup,
    x: Math.round(c[0] * 5) / 5,
    z: Math.round(c[1] * 5) / 5
  }));
  for (const nd of nodes) {
    if (signalOsmIds.has(nd.osmId)) {
      const grp = sigClustersRaw.findIndex(c => distM(c, [nd.x, nd.z]) <= 55);
      nd.control = 'signal';
      nd.sigGroup = grp >= 0 ? grp : 0;
    } else if (stopPts.some(sp => distM([nd.x, nd.z], sp) <= 4)) {
      nd.control = 'stop';
    }
  }

  // Boundary sinks
  const outDeg = new Array(nodes.length).fill(0);
  const maxRankAt = new Array(nodes.length).fill(0);
  const namesAt = Array.from({ length: nodes.length }, () => []);
  for (const e of edges) {
    outDeg[e.from]++;
    if (e.rank > maxRankAt[e.from]) maxRankAt[e.from] = e.rank;
    if (e.rank > maxRankAt[e.to]) maxRankAt[e.to] = e.rank;
    if (e.name) { namesAt[e.from].push(e.name); namesAt[e.to].push(e.name); }
  }
  for (const nd of nodes) {
    const isLvr = namesAt[nd.id].some(n => /lucas valley/i.test(n));
    const isEastArterial = maxRankAt[nd.id] >= 2;
    if (nd.lon < -122.603 && isLvr) {
      nd.sink = 'west';
    } else if (nd.lon > -122.542 && maxRankAt[nd.id] >= 4 && (nd.lat > 38.0342 || nd.lat < 38.0176)) {
      nd.sink = 'east';
    } else if (isEastArterial && nd.lon > -122.5315 && nd.lat < 38.026) {
      nd.sink = 'east';
    } else if (isEastArterial && nd.lat < 38.0172 && nd.lon > -122.548) {
      nd.sink = 'east';
    } else if (outDeg[nd.id] === 0 && maxRankAt[nd.id] >= 4 && nd.lon > -122.545) {
      nd.sink = 'east';
    }
  }

  // Reachability to east sinks (closed gate).
  const revAdjClosed = Array.from({ length: nodes.length }, () => []);
  for (const e of edges) if (!e.isConnector) revAdjClosed[e.to].push(e.from);
  const reachEastClosed = new Uint8Array(nodes.length);
  const rq = [];
  for (const nd of nodes) if (nd.sink === 'east') { reachEastClosed[nd.id] = 1; rq.push(nd.id); }
  for (let i = 0; i < rq.length; i++) {
    for (const p of revAdjClosed[rq[i]]) if (!reachEastClosed[p]) { reachEastClosed[p] = 1; rq.push(p); }
  }

  // Snap homes west of Miller Creek Rd.
  const isWestOfMillerCreek = buildMillerCreekBoundary(ways, osmNodes);
  const snapEdges = edges.filter(e =>
    !e.isConnector && e.hw !== 'motorway' && e.hw !== 'motorway_link' && reachEastClosed[e.to]
  );

  const rawAddr = loadAddresses();
  const homes = [];
  const seenAddr = new Set();
  for (const a of rawAddr) {
    const [label, mx, mz] = a;
    if (seenAddr.has(label) || /jeannette prandi/i.test(label)) continue;
    const [lat, lon] = geoFromMap(mx, mz);
    if (!isWestOfMillerCreek(lat, lon)) continue;
    const [hx, hz] = projXZ(lat, lon);
    let bestE = null, bestD = 120, bestT = 0.5;
    for (const e of snapEdges) {
      for (let i = 0; i < e.pts.length - 2; i += 2) {
        const res = pointToSegDist(hx, hz, e.pts[i], e.pts[i + 1], e.pts[i + 2], e.pts[i + 3]);
        const pen = e.hw === 'residential' ? 0 : 8;
        if (res.d + pen < bestD) {
          bestD = res.d + pen;
          bestE = e;
          let acc = 0;
          for (let j = 0; j < i; j += 2) acc += Math.hypot(e.pts[j + 2] - e.pts[j], e.pts[j + 3] - e.pts[j + 1]);
          acc += res.t * Math.hypot(e.pts[i + 2] - e.pts[i], e.pts[i + 3] - e.pts[i + 1]);
          bestT = e.len > 0 ? Math.max(0.05, Math.min(0.95, acc / e.len)) : 0.5;
        }
      }
    }
    if (!bestE) continue;
    seenAddr.add(label);
    homes.push({
      id: homes.length,
      label,
      x: hx,
      z: hz,
      edge: bestE.id,
      offset: Math.round(bestT * bestE.len * 10) / 10,
      zone: lon < -122.5670 ? 'upper' : 'lower'
    });
  }

  // Forward reachability from east-side arterial nodes so inbound fire/sheriff units can always reach Upper LV!
  const fwdClosed = Array.from({ length: nodes.length }, () => []);
  for (const e of edges) if (!e.isConnector) fwdClosed[e.from].push(e.to);

  // Pick Upper LV emergency target nodes (distributed across Upper LV streets).
  const targetSpecs = [
    ['Mt Foraker / Mt Lyell', 38.0310, -122.5735],
    ['Mt Tenaya / Idylberry', 38.0298, -122.5705],
    ['Mt Whitney / Red Mountain', 38.0328, -122.5758],
    ['Oak Mountain / Rubicon', 38.0318, -122.5815],
    ['Bridgegate / Silver Lace', 38.0332, -122.5858],
    ['Creekside Dr', 38.0362, -122.5905],
    ['Mt Rainier / Mt Lassen', 38.0273, -122.5732],
    ['Westgate / Lucas Valley', 38.0335, -122.5930]
  ];
  const emergencyTargets = [];
  for (const [label, tLat, tLon] of targetSpecs) {
    const [tx, tz] = projXZ(tLat, tLon);
    let best = -1, bestD = 300;
    for (const nd of nodes) {
      if (nd.lon >= -122.5695 || !reachEastClosed[nd.id]) continue;
      const d = distM([tx, tz], [nd.x, nd.z]);
      if (d < bestD) { bestD = d; best = nd.id; }
    }
    if (best >= 0 && !emergencyTargets.some(t => t.node === best)) {
      emergencyTargets.push({ node: best, label, x: nodes[best].x, z: nodes[best].z });
    }
  }

  // Pick emergency origin edges on westbound Lucas Valley Rd & Miller Creek Rd near US-101 / Marinwood.
  const canReachUpper = new Set();
  const revForTarget = Array.from({ length: nodes.length }, () => []);
  for (const e of edges) if (!e.isConnector) revForTarget[e.to].push(e.from);
  const tq = emergencyTargets.map(t => t.node);
  for (const id of tq) canReachUpper.add(id);
  for (let i = 0; i < tq.length; i++) {
    for (const prev of revForTarget[tq[i]]) {
      if (!canReachUpper.has(prev)) { canReachUpper.add(prev); tq.push(prev); }
    }
  }
  const emergencyOrigins = [];
  for (const e of edges) {
    if (e.isConnector || !canReachUpper.has(e.to)) continue;
    const a = nodes[e.from], b = nodes[e.to];
    if (b.lon >= a.lon) continue; // heading westbound toward Upper Lucas Valley
    const isLvrIn = /lucas valley/i.test(e.name) && e.rank >= 3 && a.lon > -122.546 && a.lon < -122.536 && a.lat < 38.027;
    const isMcIn = /miller creek/i.test(e.name) && e.rank >= 2 && a.lon > -122.543 && a.lon < -122.537 && a.lat > 38.0315;
    if (isLvrIn || isMcIn) emergencyOrigins.push({ edge: e.id, name: e.name, x: a.x, z: a.z });
  }
  // Keep up to 4 well-spaced westbound entry points (prefer farthest east on LVR and Miller Creek).
  const lvrOrigins = emergencyOrigins.filter(o => /lucas valley/i.test(o.name)).sort((p, q) => q.x - p.x).slice(0, 2);
  const mcOrigins = emergencyOrigins.filter(o => /miller creek/i.test(o.name)).sort((p, q) => q.x - p.x).slice(0, 1);
  const chosenOrigins = [...lvrOrigins, ...mcOrigins];
  if (!chosenOrigins.length) {
    // Fallback: any westbound arterial edge east of Marinwood reaching Upper LV
    for (const e of edges) {
      if (e.rank >= 2 && nodes[e.from].lon > -122.550 && nodes[e.to].lon < nodes[e.from].lon && canReachUpper.has(e.to)) {
        chosenOrigins.push({ edge: e.id, name: e.name, x: nodes[e.from].x, z: nodes[e.from].z });
        if (chosenOrigins.length >= 2) break;
      }
    }
  }

  // Gate posts & connector center
  const connEdges = edges.filter(e => e.isConnector);
  let cx = 0, cz = 0, cn = 0;
  for (const e of connEdges) {
    for (let i = 0; i < e.pts.length; i += 2) { cx += e.pts[i]; cz += e.pts[i + 1]; cn++; }
  }
  const connectorCenter = cn ? [Math.round(cx / cn * 5) / 5, Math.round(cz / cn * 5) / 5] : projXZ(38.0284, -122.5666);
  const gatePosts = [
    { side: 'west', pos: projXZ(38.02847, -122.56878) },
    { side: 'east', pos: projXZ(38.02831, -122.56468) }
  ];

  // Miller Creek Rd boundary line in (x, z)
  const mcPts = [];
  for (const w of ways) {
    if (!/^Miller Creek Road$/i.test(w.tags?.name || '')) continue;
    for (const nid of w.nodes) {
      const p = osmNodes.get(nid);
      if (p && p.lon < -122.5495 && p.lat >= 38.0270 && p.lat <= 38.0338) mcPts.push(p);
    }
  }
  mcPts.sort((a, b) => a.lat - b.lat);
  const boundarySample = [projXZ(38.0215, -122.5530), projXZ(38.02705, -122.55298)];
  for (let i = 0; i < mcPts.length; i += Math.max(1, Math.floor(mcPts.length / 26))) {
    boundarySample.push(projXZ(mcPts[i].lat, mcPts[i].lon));
  }
  const boundary = boundarySample.flatMap(p => p);

  // Signal cluster at Lucas Valley Rd & Miller Creek Rd for camera preset
  const mcSignal = projXZ(38.02705, -122.55298);
  const presets = {
    valley: { target: projXZ(38.0285, -122.5660), eyeOffset: [-420, 2250, 3150] },
    gate: { target: connectorCenter, eyeOffset: [-120, 240, 280] },
    signal: { target: mcSignal, eyeOffset: [160, 220, 270] },
    hwy: { target: projXZ(38.0225, -122.5390), eyeOffset: [260, 520, 620] }
  };

  const labelDef = [
    ['Upper Lucas Valley', 38.0322, -122.5785, 'area'],
    ['Juvenile Hall', 38.0272, -122.5673, 'poi'],
    ['Marinwood', 38.0288, -122.5562, 'area'],
    ['Lucas Valley Rd', 38.0243, -122.5700, 'road'],
    ['Idylberry Rd', 38.0306, -122.5746, 'road'],
    ['Mt Lassen Dr', 38.0294, -122.5718, 'road'],
    ['Huckleberry Rd', 38.0268, -122.5637, 'road'],
    ['Miller Creek Rd', 38.0309, -122.5515, 'road'],
    ['Las Gallinas Ave', 38.0214, -122.5425, 'road'],
    ['US-101', 38.0245, -122.5367, 'hwy']
  ];
  const labels = labelDef.map(([text, lat, lon, kind]) => {
    const [x, z] = projXZ(lat, lon);
    return { text, x, z, kind };
  });

  const out = {
    meta: {
      connectorCenter,
      gatePosts,
      signalClusters,
      emergencyOrigins: chosenOrigins,
      emergencyTargets,
      presets,
      generatedAt: new Date().toISOString(),
      source: 'OpenStreetMap (Overpass) & Marin County Addresses'
    },
    nodes,
    edges,
    homes,
    boundary,
    labels
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out));

  console.log(JSON.stringify({
    nodes: nodes.length,
    edges: edges.length,
    connectorEdges: connEdges.length,
    pinchEdges: connEdges.filter(e => e.isPinch).length,
    signalClusters: signalClusters.length,
    signalNodes: nodes.filter(n => n.control === 'signal').length,
    eastSinks: nodes.filter(n => n.sink === 'east').length,
    westSinks: nodes.filter(n => n.sink === 'west').length,
    homesTotal: homes.length,
    homesUpper: homes.filter(h => h.zone === 'upper').length,
    homesLower: homes.filter(h => h.zone === 'lower').length,
    emergencyOrigins: chosenOrigins.length,
    emergencyTargets: emergencyTargets.length,
    unreachableClosed: homes.filter(h => !reachEastClosed[edges[h.edge].to]).length,
    fileKB: Math.round(fs.statSync(OUT_FILE).size / 1024)
  }, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
