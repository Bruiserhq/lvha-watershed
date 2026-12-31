(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const canvas = $('map');
  const ctx = canvas.getContext('2d');

  let network = null;
  let sim = null;
  let running = false;
  let speedMult = 30;
  let showSat = true;
  let lastFrame = 0;
  let simAcc = 0;
  const vehBuf = [];

  // Camera state in local meters (x east, y north)
  let camX = 0, camY = 0, scale = 0.22; // px per meter
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let width = 1280, height = 800;

  // Web Mercator tile cache for optional dimmed USGS imagery underlay.
  const tileCache = new Map();
  const TILE_URL = (z, x, y) =>
    `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`;

  const cfg = {
    gateOpen: false,
    occupancyPct: 75,
    staggerMin: 30,
    carsPerHome: 1.5,
    westOpen: false,
    highwayJam: 'normal',
    seed: 2026
  };

  function metersToLatLon(mx, my) {
    const o = network.meta.origin;
    return [o.lat0 + my / o.mPerLat, o.lon0 + mx / o.mPerLon];
  }
  function latLonToMeters(lat, lon) {
    const o = network.meta.origin;
    return [(lon - o.lon0) * o.mPerLon, (lat - o.lat0) * o.mPerLat];
  }
  function worldToScreen(wx, wy) {
    return [
      width * 0.5 + (wx - camX) * scale,
      height * 0.5 - (wy - camY) * scale
    ];
  }
  function screenToWorld(sx, sy) {
    return [
      camX + (sx - width * 0.5) / scale,
      camY - (sy - height * 0.5) / scale
    ];
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function fitValley() {
    if (!network) return;
    // Frame Upper Lucas Valley, Idylberry gate, Marinwood, Miller Creek Rd, and US-101.
    const [minX, minY] = latLonToMeters(38.0185, -122.596);
    const [maxX, maxY] = latLonToMeters(38.0375, -122.533);
    const leftPad = width > 760 ? 320 : 20;
    const rightPad = 36;
    const topPad = 76;
    const botPad = 56;
    const availW = Math.max(200, width - leftPad - rightPad);
    const availH = Math.max(200, height - topPad - botPad);
    scale = Math.min(availW / (maxX - minX), availH / (maxY - minY));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    // Shift center slightly left so the valley sits centered inside the open map area.
    camX = cx - (leftPad - rightPad) / 2 / scale;
    camY = cy - (topPad - botPad) / 2 / scale;
  }

  function fmtClock(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  function fmtMin(sec) {
    if (sec === null || sec === undefined) return 'n/a';
    return `${(sec / 60).toFixed(1)} min`;
  }

  function updateOccMeta() {
    if (!network) return;
    const homesEst = Math.round(network.homes.length * cfg.occupancyPct / 100);
    const carsEst = Math.round(homesEst * cfg.carsPerHome);
    $('occMeta').textContent = `~${homesEst.toLocaleString()} homes · ~${carsEst.toLocaleString()} cars (west of Miller Creek Rd)`;
  }

  function syncGateUI() {
    $('gateClosed').setAttribute('aria-pressed', String(!cfg.gateOpen));
    $('gateOpen').setAttribute('aria-pressed', String(cfg.gateOpen));
    $('gateHint').textContent = cfg.gateOpen
      ? 'Gate open: Upper Lucas Valley can also exit via Idylberry Rd.'
      : 'Gate closed: Upper Lucas Valley routes via Lucas Valley Rd.';
    const b = $('gateBadge');
    b.setAttribute('aria-pressed', String(cfg.gateOpen));
    b.textContent = width <= 760
      ? (cfg.gateOpen ? 'Idylberry · Open' : 'Idylberry · Closed')
      : (cfg.gateOpen ? 'Idylberry gate · Open' : 'Idylberry gate · Closed');
  }

  function resetSim(keepRunning = false) {
    sim = window.EvacSim.createSimulation(network, cfg);
    running = keepRunning;
    $('playBtn').textContent = running ? 'Pause' : 'Play';
    simAcc = 0;
    updateHud();
    updateOccMeta();
  }

  function updateHud() {
    if (!sim) return;
    const s = sim.getSummary();
    $('mTime').textContent = fmtClock(s.simTime);
    const pct = s.totalCars ? Math.round(s.exited / s.totalCars * 100) : 0;
    const uPct = s.upperTotal ? Math.round(s.upperExited / s.upperTotal * 100) : 0;
    $('mPct').textContent = pct + '%';
    $('mUpper').textContent = uPct + '%';
    $('mStop').textContent = String(s.stopped);
    if (sim.isDone() && running) {
      running = false;
      $('playBtn').textContent = 'Play';
    }
  }

  function drawSatellite() {
    if (!showSat || !network) return;
    const [nLat, wLon] = metersToLatLon(...screenToWorld(0, 0));
    const [sLat, eLon] = metersToLatLon(...screenToWorld(width, height));
    const targetZ = Math.max(12, Math.min(16, Math.round(Math.log2(scale * 24000))));
    const lon2x = (lo, z) => Math.floor(((lo + 180) / 360) * (1 << z));
    const lat2y = (la, z) => Math.floor((1 - Math.log(Math.tan(la * Math.PI / 180) + 1 / Math.cos(la * Math.PI / 180)) / Math.PI) / 2 * (1 << z));
    const x2lon = (x, z) => x / (1 << z) * 360 - 180;
    const y2lat = (y, z) => {
      const n = Math.PI - 2 * Math.PI * y / (1 << z);
      return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    };
    const x0 = lon2x(wLon, targetZ), x1 = lon2x(eLon, targetZ);
    const y0 = lat2y(nLat, targetZ), y1 = lat2y(sLat, targetZ);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 80) return;

    for (let tx = x0; tx <= x1; tx++) {
      for (let ty = y0; ty <= y1; ty++) {
        const key = `${targetZ}/${tx}/${ty}`;
        let entry = tileCache.get(key);
        if (!entry) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          entry = { img, ok: false };
          img.onload = () => { entry.ok = true; };
          img.src = TILE_URL(targetZ, tx, ty);
          tileCache.set(key, entry);
          if (tileCache.size > 160) {
            const firstKey = tileCache.keys().next().value;
            tileCache.delete(firstKey);
          }
        }
        if (!entry.ok) continue;
        const [sx0, sy0] = worldToScreen(...latLonToMeters(y2lat(ty, targetZ), x2lon(tx, targetZ)));
        const [sx1, sy1] = worldToScreen(...latLonToMeters(y2lat(ty + 1, targetZ), x2lon(tx + 1, targetZ)));
        ctx.drawImage(entry.img, sx0, sy0, sx1 - sx0 + 0.6, sy1 - sy0 + 0.6);
      }
    }
    // Darken imagery so roads, gate, and speed-colored cars read cleanly.
    ctx.fillStyle = 'rgba(10, 19, 22, 0.56)';
    ctx.fillRect(0, 0, width, height);
  }

  function strokePolyline(pts) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      const [sx, sy] = worldToScreen(pts[i], pts[i + 1]);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
  }

  function render() {
    ctx.fillStyle = '#0f191d';
    ctx.fillRect(0, 0, width, height);
    if (!network) return;

    drawSatellite();

    // Miller Creek Road boundary line (dashed teal).
    if (network.boundary && network.boundary.length >= 4) {
      ctx.save();
      ctx.strokeStyle = 'rgba(114, 224, 207, 0.72)';
      ctx.lineWidth = Math.max(1.8, scale * 7);
      ctx.setLineDash([8, 6]);
      strokePolyline(network.boundary);
      ctx.restore();
    }

    const speeds = sim ? sim.getEdgeSpeeds() : null;
    const baseColor = showSat ? 'rgba(218, 232, 228, 0.42)' : 'rgba(195, 212, 208, 0.34)';

    // Draw roads grouped by rank for clean visual hierarchy.
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < network.edges.length; i++) {
        const e = network.edges[i];
        if (e.isConnector) continue;
        const p = e.rank >= 4 ? 2 : e.rank >= 2 ? 1 : 0;
        if (p !== pass) continue;
        const w = e.hw === 'motorway' ? Math.max(3.6, scale * 18)
          : e.hw === 'secondary' ? Math.max(2.6, scale * 12)
          : e.hw === 'tertiary' ? Math.max(2.1, scale * 9.5)
          : e.hw === 'motorway_link' ? Math.max(2.0, scale * 8.5)
          : Math.max(1.1, scale * 5.2);
        let col = baseColor;
        if (speeds && speeds[i] < e.vMax * 0.55) {
          const mph = speeds[i] * 2.23694;
          col = mph < 7 ? 'rgba(255, 95, 86, 0.78)'
            : mph < 15 ? 'rgba(255, 190, 79, 0.68)'
            : baseColor;
        }
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        strokePolyline(e.pts);
      }
    }

    // Highlight Idylberry connector (Mt Lassen to Huckleberry).
    ctx.save();
    ctx.strokeStyle = cfg.gateOpen ? '#36d7a8' : '#ff695e';
    ctx.lineWidth = Math.max(3.5, scale * 16);
    if (!cfg.gateOpen) ctx.setLineDash([7, 5]);
    for (const e of network.edges) {
      if (e.isConnector) strokePolyline(e.pts);
    }
    ctx.restore();

    // Subtle home dots when paused before start or zoomed in close.
    if (scale >= 0.25) {
      ctx.fillStyle = showSat ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.14)';
      for (const h of network.homes) {
        const [sx, sy] = worldToScreen(h.x, h.y);
        if (sx < -6 || sx > width + 6 || sy < -6 || sy > height + 6) continue;
        ctx.fillRect(sx - 1.2, sy - 1.2, 2.4, 2.4);
      }
    }

    // Draw moving vehicles as oriented speed-colored capsules.
    if (sim) {
      sim.getVehicles(vehBuf);
      const len = Math.max(4.5, Math.min(11, scale * 10));
      const rad = Math.max(2.1, Math.min(4.6, scale * 4.5));
      for (let i = 0; i < vehBuf.length; i++) {
        const c = vehBuf[i];
        const [sx, sy] = worldToScreen(c.x, c.y);
        if (sx < -12 || sx > width + 12 || sy < -12 || sy > height + 12) continue;
        const mph = c.v * 2.23694;
        ctx.fillStyle = mph < 8 ? '#ff5d55' : mph < 20 ? '#ffbe4f' : '#38d996';
        if (scale < 0.22) {
          ctx.beginPath();
          ctx.arc(sx, sy, rad, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(Math.atan2(-c.hy, c.hx));
          ctx.beginPath();
          ctx.roundRect(-len * 0.5, -rad * 0.65, len, rad * 1.3, rad * 0.55);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // Clean street and neighborhood labels.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const lb of network.labels) {
      if (lb.text === 'Mt Lassen Dr' && scale < 0.30) continue;
      if (lb.kind === 'road' && scale < 0.16) continue;
      if (lb.kind === 'poi' && scale < 0.19) continue;
      let [sx, sy] = worldToScreen(lb.x, lb.y);
      if (lb.text === 'Upper Lucas Valley' && width <= 760) { sx -= 28; sy -= 22; }
      if (sx < 10 || sx > width - 10 || sy < 10 || sy > height - 10) continue;
      ctx.font = lb.kind === 'area' ? '700 13px -apple-system,system-ui,sans-serif'
        : lb.kind === 'hwy' ? '700 12px -apple-system,system-ui,sans-serif'
        : '600 11px -apple-system,system-ui,sans-serif';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(8, 16, 19, 0.9)';
      ctx.strokeText(lb.text, sx, sy);
      ctx.fillStyle = lb.kind === 'area' ? '#f4f8f7'
        : lb.kind === 'hwy' ? '#8be8dc'
        : '#d3e1dd';
      ctx.fillText(lb.text, sx, sy);
    }

    // Position the clickable Idylberry gate badge over the connector midpoint.
    const [gx, gy] = worldToScreen(...network.meta.connectorCenter);
    const badge = $('gateBadge');
    const off = gx < 40 || gx > width - 40 || gy < 40 || gy > height - 40;
    badge.hidden = off;
    if (!off) {
      badge.style.left = Math.round(gx) + 'px';
      badge.style.top = Math.round(gy) + 'px';
    }
  }

  function loop(now) {
    if (!lastFrame) lastFrame = now;
    const dt = Math.min(0.08, (now - lastFrame) / 1000);
    lastFrame = now;
    if (running && sim) {
      simAcc += dt * speedMult;
      const step = Math.min(15, simAcc);
      if (step >= 0.25) {
        sim.advance(step);
        simAcc -= step;
        updateHud();
      }
    }
    render();
    requestAnimationFrame(loop);
  }

  function renderComparison(res) {
    const c = res.closed, o = res.open;
    const diff = (a, b) => (a === null || b === null) ? 'n/a'
      : a - b > 0 ? `-${((a - b) / 60).toFixed(1)} min`
      : a - b < 0 ? `+${((b - a) / 60).toFixed(1)} min`
      : 'Same';
    $('cmpMeta').textContent =
      `${cfg.occupancyPct}% occupied (~${c.totalCars.toLocaleString()} cars: ${c.upperTotal.toLocaleString()} Upper LV, ${c.lowerTotal.toLocaleString()} Lower/Marinwood) · ${cfg.staggerMin} min stagger · ${cfg.carsPerHome.toFixed(1)} cars/home · US-101 ${cfg.highwayJam}`;
    $('cmpCards').innerHTML = `
      <div class="cmpCard closed">
        <h4>Gate closed</h4>
        <div class="cmpRow"><span>50% cleared</span><strong>${fmtMin(c.t50)}</strong></div>
        <div class="cmpRow"><span>90% cleared</span><strong>${fmtMin(c.t90)}</strong></div>
        <div class="cmpRow"><span>Upper LV 90%</span><strong>${fmtMin(c.upperT90)}</strong></div>
        <div class="cmpRow"><span>All cleared</span><strong>${fmtMin(c.t100)}</strong></div>
        <div class="cmpRow"><span>Via Idylberry</span><strong>${c.connectorCrossings}</strong></div>
      </div>
      <div class="cmpCard open">
        <h4>Gate open</h4>
        <div class="cmpRow"><span>50% cleared</span><strong>${fmtMin(o.t50)}</strong></div>
        <div class="cmpRow"><span>90% cleared</span><strong>${fmtMin(o.t90)}</strong></div>
        <div class="cmpRow"><span>Upper LV 90%</span><strong>${fmtMin(o.upperT90)}</strong></div>
        <div class="cmpRow"><span>All cleared</span><strong>${fmtMin(o.t100)}</strong></div>
        <div class="cmpRow"><span>Via Idylberry</span><strong>${o.connectorCrossings.toLocaleString()}</strong></div>
      </div>
      <div class="cmpCard saved">
        <h4>Difference</h4>
        <div class="cmpRow"><span>50% cleared</span><strong>${diff(c.t50, o.t50)}</strong></div>
        <div class="cmpRow"><span>90% cleared</span><strong>${diff(c.t90, o.t90)}</strong></div>
        <div class="cmpRow"><span>Upper LV 90%</span><strong>${diff(c.upperT90, o.upperT90)}</strong></div>
        <div class="cmpRow"><span>All cleared</span><strong>${diff(c.t100, o.t100)}</strong></div>
      </div>`;

    const W = 540, H = 205, L = 44, R = 14, T = 28, B = 32;
    const maxT = Math.max(c.simTime, o.simTime, 600);
    const total = Math.max(1, c.totalCars);
    const X = t => L + (t / maxT) * (W - L - R);
    const Y = n => H - B - (n / total) * (H - T - B);
    const pathOf = samples => samples.map((s, i) => `${i ? 'L' : 'M'}${X(s.t).toFixed(1)},${Y(s.exited).toFixed(1)}`).join('');
    let grid = '';
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const y = Y(total * p).toFixed(1);
      grid += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,0.1)"/>`;
      grid += `<text x="${L - 6}" y="${+y + 4}" text-anchor="end" font-size="10.5" fill="#9eb5ae">${Math.round(p * 100)}%</text>`;
    }
    const maxM = Math.ceil(maxT / 60 / 15) * 15;
    for (let m = 0; m <= maxM; m += Math.max(15, Math.round(maxM / 5 / 15) * 15)) {
      if (m * 60 > maxT) break;
      const x = X(m * 60).toFixed(1);
      grid += `<text x="${x}" y="${H - 10}" text-anchor="middle" font-size="10.5" fill="#9eb5ae">${m}m</text>`;
    }
    $('cmpChart').innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evacuation clearance over time comparing closed versus open gate">
        ${grid}
        <path d="${pathOf(c.samples)}" fill="none" stroke="#ff695e" stroke-width="2.5" stroke-dasharray="6 4"/>
        <path d="${pathOf(o.samples)}" fill="none" stroke="#36d7a8" stroke-width="2.5"/>
        <g font-size="11" font-weight="600">
          <line x1="${W - 180}" x2="${W - 160}" y1="11" y2="11" stroke="#ff695e" stroke-width="2.5" stroke-dasharray="5 3"/>
          <text x="${W - 154}" y="14.5" fill="#ffb3ad">Closed</text>
          <line x1="${W - 95}" x2="${W - 75}" y1="11" y2="11" stroke="#36d7a8" stroke-width="2.5"/>
          <text x="${W - 69}" y="14.5" fill="#a7f6dc">Open</text>
        </g>
      </svg>`;
  }

  // Pan and pinch/wheel zoom.
  const pointers = new Map();
  let lastPinchDist = 0;
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });
  canvas.addEventListener('pointermove', e => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      camX -= dx / scale;
      camY += dy / scale;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinchDist > 0 && d > 0) {
        scale = Math.max(0.06, Math.min(2.2, scale * (d / lastPinchDist)));
      }
      lastPinchDist = d;
    }
  });
  const endPtr = e => { pointers.delete(e.pointerId); if (pointers.size < 2) lastPinchDist = 0; };
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const [wx, wy] = screenToWorld(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    scale = Math.max(0.06, Math.min(2.2, scale * factor));
    const [wx2, wy2] = screenToWorld(e.clientX, e.clientY);
    camX += wx - wx2;
    camY += wy - wy2;
  }, { passive: false });

  function setGate(open) {
    cfg.gateOpen = !!open;
    syncGateUI();
    if (sim) sim.setGateOpen(cfg.gateOpen);
  }

  $('gateClosed').onclick = () => setGate(false);
  $('gateOpen').onclick = () => setGate(true);
  $('gateBadge').onclick = () => setGate(!cfg.gateOpen);

  $('playBtn').onclick = () => {
    if (!sim) return;
    if (sim.isDone()) resetSim(true);
    else {
      running = !running;
      $('playBtn').textContent = running ? 'Pause' : 'Play';
    }
  };
  $('resetBtn').onclick = () => resetSim(false);
  document.querySelectorAll('.speeds button').forEach(btn => {
    btn.onclick = () => {
      speedMult = Number(btn.dataset.speed);
      document.querySelectorAll('.speeds button').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    };
  });

  $('occSlider').oninput = e => {
    cfg.occupancyPct = Number(e.target.value);
    $('occVal').textContent = cfg.occupancyPct + '%';
    updateOccMeta();
  };
  $('occSlider').onchange = () => resetSim(running);

  $('stagSlider').oninput = e => {
    cfg.staggerMin = Number(e.target.value);
    $('stagVal').textContent = cfg.staggerMin + ' min';
  };
  $('stagSlider').onchange = () => resetSim(running);

  $('carsSlider').oninput = e => {
    cfg.carsPerHome = Number(e.target.value);
    $('carsVal').textContent = cfg.carsPerHome.toFixed(1);
    updateOccMeta();
  };
  $('carsSlider').onchange = () => resetSim(running);

  $('westClosed').onclick = () => {
    cfg.westOpen = false;
    $('westClosed').setAttribute('aria-pressed', 'true');
    $('westOpen').setAttribute('aria-pressed', 'false');
    if (sim) sim.setWestOpen(false);
  };
  $('westOpen').onclick = () => {
    cfg.westOpen = true;
    $('westClosed').setAttribute('aria-pressed', 'false');
    $('westOpen').setAttribute('aria-pressed', 'true');
    if (sim) sim.setWestOpen(true);
  };
  $('hwyNorm').onclick = () => {
    cfg.highwayJam = 'normal';
    $('hwyNorm').setAttribute('aria-pressed', 'true');
    $('hwyHeavy').setAttribute('aria-pressed', 'false');
    resetSim(running);
  };
  $('hwyHeavy').onclick = () => {
    cfg.highwayJam = 'heavy';
    $('hwyNorm').setAttribute('aria-pressed', 'false');
    $('hwyHeavy').setAttribute('aria-pressed', 'true');
    resetSim(running);
  };

  $('bgBtn').onclick = () => {
    showSat = !showSat;
    $('bgBtn').setAttribute('aria-pressed', String(showSat));
    $('bgBtn').textContent = showSat ? 'Satellite' : 'Map';
  };
  $('zIn').onclick = () => { scale = Math.min(2.2, scale * 1.3); };
  $('zOut').onclick = () => { scale = Math.max(0.06, scale / 1.3); };
  $('zFit').onclick = fitValley;

  $('compareBtn').onclick = () => {
    if (!network) return;
    $('compareBtn').disabled = true;
    $('compareBtn').textContent = 'Running both...';
    setTimeout(() => {
      try {
        const res = window.EvacSim.compareScenarios(network, cfg, 14400);
        renderComparison(res);
        $('compareDlg').showModal();
      } finally {
        $('compareBtn').disabled = false;
        $('compareBtn').textContent = 'Compare Closed vs. Open';
      }
    }, 20);
  };
  $('cmpClose').onclick = () => $('compareDlg').close();
  $('aboutBtn').onclick = () => $('aboutDlg').showModal();
  $('limitsLink').onclick = () => $('aboutDlg').showModal();
  $('aboutClose').onclick = () => $('aboutDlg').close();
  $('aboutOk').onclick = () => $('aboutDlg').close();

  $('drawerBtn').onclick = () => {
    document.body.classList.add('drawerOpen');
    $('drawerBtn').setAttribute('aria-expanded', 'true');
  };
  $('panelClose').onclick = () => {
    document.body.classList.remove('drawerOpen');
    $('drawerBtn').setAttribute('aria-expanded', 'false');
  };

  window.addEventListener('resize', () => { resize(); syncGateUI(); });

  async function init() {
    resize();
    const res = await fetch('data/network.json');
    if (!res.ok) throw new Error('Failed to load road network');
    network = await res.json();
    fitValley();
    syncGateUI();
    resetSim(false);
    $('loading').remove();
    // Show concise disclaimer on load so assumptions are always transparent.
    $('aboutDlg').showModal();
    window.__evac = {
      state: () => sim && sim.getSummary(),
      setGate,
      play: () => { running = true; $('playBtn').textContent = 'Pause'; },
      pause: () => { running = false; $('playBtn').textContent = 'Play'; },
      reset: () => resetSim(false),
      compare: () => window.EvacSim.compareScenarios(network, cfg, 14400),
      homes: () => network.homes.length,
      focusGate: () => {
        [camX, camY] = network.meta.connectorCenter;
        scale = 0.72;
      }
    };
    requestAnimationFrame(loop);
  }

  init().catch(err => {
    console.error(err);
    $('loading').textContent = 'Could not load road network. Please refresh.';
  });
})();
