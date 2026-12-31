// Dry-condition wildfire spread model for the 3D Lucas Valley evacuation simulator.
// Westerly wind blows out of the west toward +x (east) in UTM 10N (x east, z south).
(function (root) {
  'use strict';

  const X0 = -3000, Z0 = -2100, CELL = 24, COLS = 275, ROWS = 150;
  const N = COLS * ROWS;
  const ACRES_PER_CELL = (CELL * CELL) / 4046.8564224;
  const BURN_DURATION = 850; // seconds a cell actively burns before cooling to charred ash
  const DIRS = [
    [1, 0, CELL], [-1, 0, CELL], [0, 1, CELL], [0, -1, CELL],
    [1, 1, CELL * Math.SQRT2], [1, -1, CELL * Math.SQRT2],
    [-1, 1, CELL * Math.SQRT2], [-1, -1, CELL * Math.SQRT2]
  ];

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createFireModel(opts) {
    const o = Object.assign({ getHeight: () => 0, network: null, windMph: 8, seed: 2026 }, opts || {});
    let windMph = Math.max(5, Math.min(15, o.windMph));
    let rng = mulberry32((o.seed ^ 0x51f1e7) >>> 0);
    let active = false;
    let simTime = 0;
    let ignitionPts = [];

    const elev = o.template?.elev || new Float32Array(N);
    const fuel = o.template?.fuel || new Float32Array(N).fill(1.0);
    const state = new Uint8Array(N);      // 0 = unburned, 1 = burning, 2 = charred
    const progress = new Float32Array(N); // 0..1 ignition buildup
    const burnAge = new Float32Array(N);  // seconds spent in state 1
    let activeList = [];
    let burnedCount = 0;
    let version = 0; // incremented whenever burning/charred topology changes

    // Precompute elevation and rough fuel breaks from roads & homes unless reusing template.
    if (!o.template) {
      for (let j = 0; j < ROWS; j++) {
        const cz = Z0 + (j + 0.5) * CELL;
        for (let i = 0; i < COLS; i++) {
          elev[j * COLS + i] = o.getHeight(X0 + (i + 0.5) * CELL, cz) || 0;
        }
      }
      if (o.network) {
        for (const e of o.network.edges) {
          if (e.rank < 2) continue;
          const p = e.pts;
          const f = e.rank >= 4 ? 0.45 : 0.58;
          for (let k = 0; k < p.length; k += 2) {
            const i = Math.floor((p[k] - X0) / CELL), j = Math.floor((p[k + 1] - Z0) / CELL);
            if (i >= 0 && i < COLS && j >= 0 && j < ROWS) {
              const idx = j * COLS + i;
              if (f < fuel[idx]) fuel[idx] = f;
            }
          }
        }
        for (const h of o.network.homes) {
          const i = Math.floor((h.x - X0) / CELL), j = Math.floor((h.z - Z0) / CELL);
          if (i >= 0 && i < COLS && j >= 0 && j < ROWS) {
            const idx = j * COLS + i;
            if (0.68 < fuel[idx]) fuel[idx] = 0.68;
          }
        }
      }
    }

    function cellIndex(x, z) {
      const i = Math.floor((x - X0) / CELL), j = Math.floor((z - Z0) / CELL);
      if (i < 0 || i >= COLS || j < 0 || j >= ROWS) return -1;
      return j * COLS + i;
    }

    function setBurning(k) {
      if (state[k] !== 0) return false;
      state[k] = 1;
      progress[k] = 1;
      burnAge[k] = 0;
      activeList.push(k);
      burnedCount++;
      version++;
      return true;
    }

    function ignite(x, z, radius = 48) {
      if (x < X0 || x >= X0 + COLS * CELL || z < Z0 || z >= Z0 + ROWS * CELL) return 0;
      const ci = Math.floor((x - X0) / CELL), cj = Math.floor((z - Z0) / CELL);
      const rCells = Math.max(1, Math.ceil(radius / CELL));
      let added = 0;
      for (let dj = -rCells; dj <= rCells; dj++) {
        for (let di = -rCells; di <= rCells; di++) {
          const i = ci + di, j = cj + dj;
          if (i < 0 || i >= COLS || j < 0 || j >= ROWS) continue;
          if (Math.hypot(di * CELL, dj * CELL) <= radius) {
            if (setBurning(j * COLS + i)) added++;
          }
        }
      }
      if (added > 0) {
        active = true;
        ignitionPts.push([x, z]);
      }
      return added;
    }

    function clear() {
      state.fill(0);
      progress.fill(0);
      burnAge.fill(0);
      activeList = [];
      burnedCount = 0;
      active = false;
      simTime = 0;
      ignitionPts = [];
      rng = mulberry32((o.seed ^ 0x51f1e7) >>> 0);
      version++;
    }

    function setWindMph(mph) {
      windMph = Math.max(5, Math.min(15, Number(mph) || 8));
    }

    function stepSub(dt) {
      if (!activeList.length) return;
      // Westerly wind out of the west blowing east (+x), with subtle dry gusts.
      const gust = Math.max(3.5, windMph + Math.sin(simTime * 0.045) * 1.4 + Math.cos(simTime * 0.11) * 0.8);
      const headRate = 0.14 + 0.025 * gust; // m/s dry grass/oak brush (~0.34 m/s at 8 mph)
      const nextBurning = [];
      const nextActive = [];

      for (let a = 0; a < activeList.length; a++) {
        const k = activeList[a];
        burnAge[k] += dt;
        const i = k % COLS, j = (k / COLS) | 0;
        const e0 = elev[k];

        // Use max-progress accumulation factor so diagonal + cardinal neighbors do not over-accelerate front.
        const rateMul = 0.56;
        for (let d = 0; d < 8; d++) {
          const [di, dj, dist] = DIRS[d];
          const ni = i + di, nj = j + dj;
          if (ni < 0 || ni >= COLS || nj < 0 || nj >= ROWS) continue;
          const nk = nj * COLS + ni;
          if (state[nk] !== 0) continue;
          const align = (di * CELL) / dist;
          const windMul = align >= 0
            ? (0.28 + 0.72 * align * align)
            : (0.28 + 0.18 * align);
          const slope = (elev[nk] - e0) / dist;
          const slopeMul = slope > 0 ? 1 + Math.min(2.0, 4.8 * slope * slope) : Math.max(0.68, 1 + 0.45 * slope);
          const jit = 0.80 + 0.40 * (((nk * 2654435761) >>> 0) / 4294967296);
          const rate = headRate * rateMul * windMul * slopeMul * fuel[nk] * jit;
          progress[nk] += (rate * dt) / dist;
          if (progress[nk] >= 1.0) nextBurning.push(nk);
        }

        // Occasional short-range dry ember spotting downwind (east, +x).
        if (burnAge[k] < BURN_DURATION * 0.55 && rng() < 0.00045 * (gust / 8) * (dt / 2)) {
          const jumpCells = 2 + Math.floor(rng() * 4); // 48–120 m east
          const driftCells = Math.floor((rng() - 0.5) * 3);
          const si = i + jumpCells, sj = j + driftCells;
          if (si >= 0 && si < COLS && sj >= 0 && sj < ROWS) {
            const sk = sj * COLS + si;
            if (state[sk] === 0 && fuel[sk] >= 0.65) {
              progress[sk] += 0.65 + rng() * 0.5;
              if (progress[sk] >= 1.0) nextBurning.push(sk);
            }
          }
        }

        if (burnAge[k] >= BURN_DURATION) {
          state[k] = 2; // cooled to charred ash
          version++;
        } else {
          nextActive.push(k);
        }
      }

      activeList = nextActive;
      for (let i = 0; i < nextBurning.length; i++) setBurning(nextBurning[i]);
      simTime += dt;
    }

    let acc = 0;
    function advance(seconds) {
      if (!active) return;
      acc += Math.max(0, seconds);
      while (acc >= 2.0) {
        stepSub(2.0);
        acc -= 2.0;
      }
    }

    function stateAt(x, z) {
      const k = cellIndex(x, z);
      return k >= 0 ? state[k] : 0;
    }

    function dangerAt(x, z) {
      if (!active || !activeList.length) return 0;
      const ci = Math.floor((x - X0) / CELL), cj = Math.floor((z - Z0) / CELL);
      if (ci < -4 || ci >= COLS + 4 || cj < -4 || cj >= ROWS + 4) return 0;
      let best = 0;
      for (let dj = -4; dj <= 4; dj++) {
        const j = cj + dj;
        if (j < 0 || j >= ROWS) continue;
        for (let di = -4; di <= 4; di++) {
          const i = ci + di;
          if (i < 0 || i >= COLS) continue;
          const s = state[j * COLS + i];
          if (s === 1) {
            const d = Math.hypot(di, dj);
            const v = d <= 0.5 ? 1.0 : Math.max(0, 1.0 - d / 4.6);
            if (v > best) best = v;
            if (best >= 1.0) return 1.0;
          } else if (s === 2 && di === 0 && dj === 0 && best < 0.28) {
            best = 0.28;
          }
        }
      }
      return best;
    }

    function fillTexture(rgba) {
      // rgba length must be COLS * ROWS * 4.
      for (let k = 0; k < N; k++) {
        const o = k * 4, s = state[k];
        if (s === 1) {
          const heat = Math.max(0.25, 1.0 - (burnAge[k] / BURN_DURATION) * 0.65);
          rgba[o] = Math.round(heat * 255);     // R = active flame
          rgba[o + 1] = Math.round((1 - heat * 0.5) * 140); // G = early char beneath flame
          rgba[o + 2] = 255;                    // B = warm ember aura
        } else if (s === 2) {
          rgba[o] = 0;
          rgba[o + 1] = 235;                    // G = dark charred scar
          rgba[o + 2] = 60;
        } else if (progress[k] > 0.25) {
          rgba[o] = 0;
          rgba[o + 1] = 0;
          rgba[o + 2] = Math.min(180, Math.round(progress[k] * 140));
        } else {
          rgba[o] = rgba[o + 1] = rgba[o + 2] = 0;
        }
        rgba[o + 3] = 255;
      }
    }

    function getFrontPoints(maxPts = 220) {
      if (!activeList.length) return [];
      const stride = Math.max(1, Math.ceil(activeList.length / maxPts));
      const out = [];
      for (let a = 0; a < activeList.length; a += stride) {
        const k = activeList[a];
        const i = k % COLS, j = (k / COLS) | 0;
        const heat = Math.max(0.2, 1.0 - (burnAge[k] / BURN_DURATION) * 0.7);
        out.push([X0 + (i + 0.5) * CELL, Z0 + (j + 0.5) * CELL, heat]);
      }
      return out;
    }

    function getStats(homes) {
      let threatened = 0;
      if (active && homes && activeList.length) {
        for (let i = 0; i < homes.length; i++) {
          if (dangerAt(homes[i].x, homes[i].z) >= 0.25) threatened++;
        }
      }
      return {
        active,
        windMph,
        acresBurned: +(burnedCount * ACRES_PER_CELL).toFixed(1),
        activeCells: activeList.length,
        threatenedHomes: threatened,
        ignitionPts: ignitionPts.slice(),
        version
      };
    }

    function getTemplate() {
      return { elev, fuel };
    }

    function snapshot() {
      return { windMph, ignitionPts: ignitionPts.map(p => [p[0], p[1]]), template: getTemplate() };
    }

    return {
      bounds: { x0: X0, z0: Z0, cols: COLS, rows: ROWS, cell: CELL },
      ignite,
      clear,
      setWindMph,
      advance,
      stateAt,
      dangerAt,
      fillTexture,
      getFrontPoints,
      getStats,
      getTemplate,
      snapshot,
      isActive: () => active,
      getVersion: () => version,
      getWindMph: () => windMph
    };
  }

  const api = { createFireModel, X0, Z0, CELL, COLS, ROWS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.EvacFire = api;
})(typeof window !== 'undefined' ? window : globalThis);
