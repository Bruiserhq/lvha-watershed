// Builds evac/data/network.json from OpenStreetMap (Overpass) and public/data.js addresses.
// Usage: node evac/build/fetch_osm.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'evac', 'data');
const OUT_FILE = path.join(OUT_DIR, 'network.json');
const CACHE_FILE = path.join(OUT_DIR, 'osm-raw.json');

// Bounding box covering Big Rock / Upper Lucas Valley, Juvenile Hall, Lower Lucas Valley,
// Marinwood, Miller Creek Rd, Las Gallinas Ave, and US-101 ramps.
const BBOX = [38.0155, -122.610, 38.0405, -122.527]; // [south, west, north, east]
const LAT0 = 38.0285;
const LON0 = -122.565;
const M_PER_LAT = 111132;
const M_PER_LON = 111320 * Math.cos(LAT0 * Math.PI / 180);

const proj = (lat, lon) => [
  Math.round(((lon - LON0) * M_PER_LON) * 2) / 2,
  Math.round(((lat - LAT0) * M_PER_LAT) * 2) / 2
];
const unproj = (x, y) => [LAT0 + y / M_PER_LAT, LON0 + x / M_PER_LON];

// Exact UTM 10N GRS80 conversion matching public/index.html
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
const SPEED_BY_HW = {
  motorway: 29.0,       // ~65 mph
  motorway_link: 16.5,  // ~37 mph
  trunk: 24.5,
  primary: 17.9,
  secondary: 15.6,      // ~35 mph (Lucas Valley Rd)
  secondary_link: 13.4,
  tertiary: 13.4,       // ~30 mph (Miller Creek Rd / Las Gallinas)
  tertiary_link: 11.2,
  unclassified: 8.9,    // ~20 mph (emergency connector)
  residential: 11.2,    // ~25 mph
  path: 8.9             // Idylberry bollard emergency gate section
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

function distM(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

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

function parseLanes(tags, hw, isOneway) {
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
      // Only keep the main north-south leg west of -122.5508 to define "west of Miller Creek Rd"
      if (Math.min(a.lon, b.lon) < -122.5502) {
        segs.push([a.lat, a.lon, b.lat, b.lon]);
      }
    }
  }
  return function isWestOfMillerCreek(lat, lon) {
    if (lat < 38.0200 || lat > 38.0400) return false;
    // Upper Lucas Valley extends north of 38.0338 (Creekside, Red Cedar, Silver Pine, Mt Whitney).
    // East of -122.564 and north of 38.0338 is Blackstone/Pacheco (Novato side), outside the zone.
    if (lat > 38.0338) return lon < -122.5640;
    // South of Miller Creek Rd / Lucas Valley Rd intersection (38.02705, -122.55298),
    // use the intersection longitude so Canyon Oak / Upper Oak are included and Marinwood East is excluded.
    if (lat < 38.02705) return lon < -122.55298;
    // Interpolate westernmost Miller Creek Rd crossing at this latitude.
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

function pointToSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return { d: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t };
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

  // Track raw adjacency so we can contract degree-2 pass-through nodes cleanly.
  // Keep endpoints of connector ways, all junctions, and explicit bridges fixed.
  const bridgePairs = [
    [9710722066, 11945843210], // Mt Lassen / Idylberry west bollard -> path
    [10934031451, 2504446956]  // path -> Idylberry Road past Juvenile Hall
  ];
  const nodeWayCount = new Map();
  const fixedNodes = new Set();
  for (const [u, v] of bridgePairs) { fixedNodes.add(u); fixedNodes.add(v); }

  const rawAdj = new Map();
  const addRawSeg = (u, v, way) => {
    const nu = osmNodes.get(u), nv = osmNodes.get(v);
    if (!nu || !nv) return;
    const hw = way.tags?.highway || 'residential';
    const isConn = CONNECTOR_WAY_IDS.has(way.id)
      || (/idylberry/i.test(way.tags?.name || '') && isPointOnConnector((nu.lat + nv.lat) / 2, (nu.lon + nv.lon) / 2));
    const oneway = parseOneway(way.tags || {}, hw);
    const vMax = parseSpeed(way.tags || {}, hw);
    const lanes = parseLanes(way.tags || {}, hw, oneway !== 0);
    const name = way.tags?.name || (isConn ? 'Idylberry Connector' : '');
    const meta = { hw, name, vMax, lanes, isConnector: isConn, rank: CLASS_RANK[hw] || 1, wayId: way.id };
    if (!rawAdj.has(u)) rawAdj.set(u, []);
    if (!rawAdj.has(v)) rawAdj.set(v, []);
    if (oneway === 1) {
      rawAdj.get(u).push({ to: v, meta, dir: 1 });
    } else if (oneway === -1) {
      rawAdj.get(v).push({ to: u, meta, dir: -1 });
    } else {
      rawAdj.get(u).push({ to: v, meta, dir: 1 });
      rawAdj.get(v).push({ to: u, meta, dir: -1 });
    }
    nodeWayCount.set(u, (nodeWayCount.get(u) || 0) + 1);
    nodeWayCount.set(v, (nodeWayCount.get(v) || 0) + 1);
  };

  for (const w of ways) {
    if (CONNECTOR_WAY_IDS.has(w.id)) {
      fixedNodes.add(w.nodes[0]);
      fixedNodes.add(w.nodes.at(-1));
    }
    // Keep way endpoints fixed for junctions, stop nodes, signals, and connector transitions.
    fixedNodes.add(w.nodes[0]);
    fixedNodes.add(w.nodes.at(-1));
    for (let i = 0; i < w.nodes.length - 1; i++) {
      const u = w.nodes[i], v = w.nodes[i + 1];
      if (u === v) continue;
      addRawSeg(u, v, w);
    }
  }

  // Add synthetic emergency connector bridge segments across the bollards (if both OSM nodes exist).
  for (const [u, v] of bridgePairs) {
    if (!osmNodes.has(u) || !osmNodes.has(v)) {
      throw new Error(`Missing Idylberry connector bridge node: ${u} -> ${v}`);
    }
    const syntheticWay = { id: -1, tags: { highway: 'unclassified', name: 'Idylberry Connector' } };
    addRawSeg(u, v, syntheticWay);
  }

  // Also keep nodes near traffic signals / stops fixed so intersection controls land accurately.
  const sigPts = signalNodes.map(s => proj(s.lat, s.lon));
  const stopPts = stopNodes.map(s => proj(s.lat, s.lon));
  for (const [nid] of rawAdj) {
    const nd = osmNodes.get(nid);
    const p = proj(nd.lat, nd.lon);
    if (sigPts.some(sp => distM(p, sp) <= 30) || stopPts.some(sp => distM(p, sp) <= 10)) {
      fixedNodes.add(nid);
    }
  }

  // Build compacted directed graph: only keep nodes that are fixed or have degree != 2
  // (counting distinct undirected neighbors).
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
    const [x, y] = proj(nd.lat, nd.lon);
    const id = nodes.length;
    nodes.push({ id, osmId: nid, x, y, lat: +nd.lat.toFixed(6), lon: +nd.lon.toFixed(6), control: 'none', sigGroup: -1, sink: null });
    nodeIdx.set(nid, id);
    return id;
  };

  // Contract chains between kept nodes for every directed edge.
  const edges = [];
  const seenKey = new Set();
  for (const [startId, outs] of rawAdj) {
    if (!isKept(startId)) continue;
    for (const first of outs) {
      let prev = startId, cur = first.to;
      const meta = first.meta;
      const pts = [proj(osmNodes.get(startId).lat, osmNodes.get(startId).lon)];
      let len = distM(pts[0], proj(osmNodes.get(cur).lat, osmNodes.get(cur).lon));
      pts.push(proj(osmNodes.get(cur).lat, osmNodes.get(cur).lon));
      let guard = 0;
      while (!isKept(cur) && guard++ < 500) {
        const nexts = (rawAdj.get(cur) || []).filter(o => o.to !== prev && o.meta.isConnector === meta.isConnector && o.meta.hw === meta.hw);
        if (nexts.length !== 1) break;
        prev = cur;
        cur = nexts[0].to;
        const pCur = proj(osmNodes.get(cur).lat, osmNodes.get(cur).lon);
        len += distM(pts.at(-1), pCur);
        pts.push(pCur);
      }
      if (len < 0.5 || startId === cur) continue;
      const key = `${startId}->${cur}:${meta.isConnector ? 1 : 0}:${meta.hw}:${pts.length}:${Math.round(len)}`;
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
        pts: pts.flatMap(p => p)
      });
    }
  }

  // Assign signal clusters so nearby carriageways share the same timing phase.
  const sigClusters = [];
  for (const s of signalNodes) {
    const p = proj(s.lat, s.lon);
    let grp = sigClusters.findIndex(c => distM(c, p) <= 55);
    if (grp < 0) {
      grp = sigClusters.length;
      sigClusters.push([p[0], p[1], 1]);
    } else {
      const c = sigClusters[grp];
      c[0] = (c[0] * c[2] + p[0]) / (c[2] + 1);
      c[1] = (c[1] * c[2] + p[1]) / (c[2] + 1);
      c[2]++;
    }
  }
  const signalOsmIds = new Set(signalNodes.map(s => s.id));
  for (const nd of nodes) {
    if (signalOsmIds.has(nd.osmId)) {
      const p = [nd.x, nd.y];
      const grp = sigClusters.findIndex(c => distM(c, p) <= 55);
      nd.control = 'signal';
      nd.sigGroup = grp >= 0 ? grp : 0;
    } else if (stopPts.some(sp => distM([nd.x, nd.y], sp) <= 4)) {
      nd.control = 'stop';
    }
  }

  // Identify boundary sinks.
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
      nd.sink = 'east'; // US-101 northbound / southbound
    } else if (isEastArterial && nd.lon > -122.5315 && nd.lat < 38.026) {
      nd.sink = 'east'; // Smith Ranch Rd east
    } else if (isEastArterial && nd.lat < 38.0172 && nd.lon > -122.548) {
      nd.sink = 'east'; // Las Gallinas Ave south
    } else if (outDeg[nd.id] === 0 && maxRankAt[nd.id] >= 4 && nd.lon > -122.545) {
      nd.sink = 'east';
    }
  }

  // Compute reverse reachability to east sinks WITH gate CLOSED so we only snap homes to reachable roads.
  const revAdj = Array.from({ length: nodes.length }, () => []);
  for (const e of edges) if (!e.isConnector) revAdj[e.to].push(e.from);
  const reachEastClosed = new Uint8Array(nodes.length);
  const rq = [];
  for (const nd of nodes) if (nd.sink === 'east') { reachEastClosed[nd.id] = 1; rq.push(nd.id); }
  for (let i = 0; i < rq.length; i++) {
    for (const p of revAdj[rq[i]]) {
      if (!reachEastClosed[p]) { reachEastClosed[p] = 1; rq.push(p); }
    }
  }

  // Build Miller Creek Rd boundary and extract residential homes strictly west of Miller Creek Rd.
  const isWestOfMillerCreek = buildMillerCreekBoundary(ways, osmNodes);
  const snapEdges = edges.filter(e =>
    !e.isConnector &&
    e.hw !== 'motorway' &&
    e.hw !== 'motorway_link' &&
    reachEastClosed[e.to]
  );

  // Deduplicate exact same address text/spot if duplicated in Marin County file.
  const rawAddr = loadAddresses();
  const homes = [];
  const seenAddr = new Set();
  let droppedOutside = 0, droppedFar = 0;
  for (const a of rawAddr) {
    const [label, mx, mz] = a;
    if (seenAddr.has(label)) continue;
    const [lat, lon] = geoFromMap(mx, mz);
    if (!isWestOfMillerCreek(lat, lon)) { droppedOutside++; continue; }
    // Skip clearly non-residential public/school buildings with huge parking or Juvenile Hall itself
    if (/jeannette prandi/i.test(label)) continue;
    const [hx, hy] = proj(lat, lon);
    let bestE = null, bestD = 120, bestT = 0.5;
    for (const e of snapEdges) {
      for (let i = 0; i < e.pts.length - 2; i += 2) {
        const res = pointToSegDist(hx, hy, e.pts[i], e.pts[i + 1], e.pts[i + 2], e.pts[i + 3]);
        // Slight preference for residential streets over secondary arterials.
        const pen = e.hw === 'residential' ? 0 : 8;
        if (res.d + pen < bestD) {
          bestD = res.d + pen;
          bestE = e;
          // Approximate fraction along edge
          let acc = 0;
          for (let j = 0; j < i; j += 2) acc += Math.hypot(e.pts[j + 2] - e.pts[j], e.pts[j + 3] - e.pts[j + 1]);
          acc += res.t * Math.hypot(e.pts[i + 2] - e.pts[i], e.pts[i + 3] - e.pts[i + 1]);
          bestT = e.len > 0 ? Math.max(0.05, Math.min(0.95, acc / e.len)) : 0.5;
        }
      }
    }
    if (!bestE) { droppedFar++; continue; }
    seenAddr.add(label);
    homes.push({
      id: homes.length,
      label,
      x: hx,
      y: hy,
      edge: bestE.id,
      offset: Math.round(bestT * bestE.len * 10) / 10,
      zone: lon < -122.5670 ? 'upper' : 'lower'
    });
  }

  // Also test reverse reachability with gate OPEN to confirm connector works!
  const revAll = Array.from({ length: nodes.length }, () => []);
  for (const e of edges) revAll[e.to].push(e.from);
  const reachEastOpen = new Uint8Array(nodes.length);
  const rq2 = [];
  for (const nd of nodes) if (nd.sink === 'east') { reachEastOpen[nd.id] = 1; rq2.push(nd.id); }
  for (let i = 0; i < rq2.length; i++) {
    for (const p of revAll[rq2[i]]) {
      if (!reachEastOpen[p]) { reachEastOpen[p] = 1; rq2.push(p); }
    }
  }

  // Connector midpoint for the clickable map badge.
  const connEdges = edges.filter(e => e.isConnector);
  let cx = 0, cy = 0, cn = 0;
  for (const e of connEdges) {
    for (let i = 0; i < e.pts.length; i += 2) { cx += e.pts[i]; cy += e.pts[i + 1]; cn++; }
  }
  const connectorCenter = cn ? [Math.round(cx / cn * 10) / 10, Math.round(cy / cn * 10) / 10] : proj(38.0284, -122.5666);

  // Build Miller Creek Rd visual boundary line (projected)
  const boundaryPts = [];
  const mcWay = ways
    .filter(w => /^Miller Creek Road$/i.test(w.tags?.name || ''))
    .map(w => w.nodes.map(id => osmNodes.get(id)).filter(Boolean))
    .filter(pts => pts.some(p => p.lon < -122.550));
  const mcSorted = [];
  for (const pts of mcWay) {
    for (const p of pts) if (p.lon < -122.5495 && p.lat >= 38.0270 && p.lat <= 38.0338) mcSorted.push(p);
  }
  mcSorted.sort((a, b) => a.lat - b.lat);
  const mcSample = [proj(38.0215, -122.5530), proj(38.02705, -122.55298)];
  for (let i = 0; i < mcSorted.length; i += Math.max(1, Math.floor(mcSorted.length / 28))) {
    mcSample.push(proj(mcSorted[i].lat, mcSorted[i].lon));
  }
  for (const p of mcSample) boundaryPts.push(p[0], p[1]);

  // Curated map labels.
  const labelDef = [
    ['Upper Lucas Valley', 38.0320, -122.5785, 'area'],
    ['Marinwood', 38.0285, -122.5562, 'area'],
    ['Juvenile Hall', 38.0273, -122.5673, 'poi'],
    ['Lucas Valley Rd', 38.0243, -122.5695, 'road'],
    ['Idylberry Rd', 38.0308, -122.5750, 'road'],
    ['Mt Lassen Dr', 38.0294, -122.5720, 'road'],
    ['Huckleberry Rd', 38.0268, -122.5637, 'road'],
    ['Miller Creek Rd', 38.0309, -122.5515, 'road'],
    ['Las Gallinas Ave', 38.0215, -122.5425, 'road'],
    ['US-101', 38.0252, -122.5367, 'hwy']
  ];
  const labels = labelDef.map(([text, lat, lon, kind]) => {
    const [x, y] = proj(lat, lon);
    return { text, x, y, kind };
  });

  // Check if west connector edge actually bridges Upper -> Lower!
  const upperCount = homes.filter(h => h.zone === 'upper').length;
  const lowerCount = homes.filter(h => h.zone === 'lower').length;

  const out = {
    meta: {
      origin: { lat0: LAT0, lon0: LON0, mPerLat: M_PER_LAT, mPerLon: M_PER_LON },
      bbox: BBOX,
      connectorCenter,
      generatedAt: new Date().toISOString(),
      source: 'OpenStreetMap (Overpass) & Marin County Addresses'
    },
    nodes,
    edges,
    homes,
    boundary: boundaryPts,
    labels
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out));

  const eastSinks = nodes.filter(n => n.sink === 'east').length;
  const westSinks = nodes.filter(n => n.sink === 'west').length;
  const signals = nodes.filter(n => n.control === 'signal').length;
  console.log(JSON.stringify({
    nodes: nodes.length,
    edges: edges.length,
    connectorEdges: connEdges.length,
    signals,
    eastSinks,
    westSinks,
    homesTotal: homes.length,
    homesUpper: upperCount,
    homesLower: lowerCount,
    droppedOutside,
    droppedFar,
    unreachableClosed: homes.filter(h => !reachEastClosed[edges[h.edge].to]).length,
    unreachableOpen: homes.filter(h => !reachEastOpen[edges[h.edge].to]).length,
    fileKB: Math.round(fs.statSync(OUT_FILE).size / 1024)
  }, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
