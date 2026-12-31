(function () {
  'use strict';

  const M = window.MAP;
  const west = window.HEADWATERS;
  const pad = west?.pad || 0;
  const photoOffset = pad / 48;
  const W = M.w + pad, H = M.h + pad, C = 6;
  const $ = id => document.getElementById(id);
  const bin = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  // Unpack exact 3D height grid (identical to the flood simulator).
  const Hh = new Uint16Array(W * H);
  {
    const orig = new Uint16Array(bin(M.H).buffer);
    for (let j = 0; j < M.h; j++) Hh.set(orig.subarray(j * M.w, (j + 1) * M.w), (j + pad) * W + pad);
    if (west) {
      const extra = new Uint16Array(bin(west.H).buffer);
      Hh.set(extra.subarray(0, pad * W));
      for (let j = 0; j < M.h; j++) Hh.set(extra.subarray(pad * (W + j), pad * (W + j + 1)), (pad + j) * W);
      M.x0 -= pad * C;
      M.z0 -= pad * C;
    }
  }
  const X = M.cx, Xh = new Uint16Array(bin(X.H).buffer);
  const inC = (x, z, m) => x > M.x0 + m && z > M.z0 + m && x < M.x0 + W * C - m && z < M.z0 + H * C - m;
  const ht = (x, z) => {
    let a = (x - M.x0) / C - 0.5, b = (z - M.z0) / C - 0.5;
    a = Math.max(0, Math.min(W - 1.001, a));
    b = Math.max(0, Math.min(H - 1.001, b));
    const i = a | 0, j = b | 0, u = a - i, v = b - j, k = j * W + i;
    return ((Hh[k] * (1 - u) + Hh[k + 1] * u) * (1 - v) + (Hh[k + W] * (1 - u) + Hh[k + W + 1] * u) * v) / 50;
  };
  const gh = (x, z) => {
    if (inC(x, z, 0)) return ht(x, z);
    const i = Math.max(0, Math.min(X.w - 1, Math.floor((x - X.x0) / X.c)));
    const j = Math.max(0, Math.min(X.h - 1, Math.floor((z - X.z0) / X.c)));
    return Xh[j * X.w + i] / 10;
  };

  // Three.js scene, renderer, camera, MapControls.
  const R = new THREE.WebGLRenderer({ antialias: true });
  R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  R.setSize(window.innerWidth, window.innerHeight);
  $('view').append(R.domElement);

  const sc = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 3, 36000);
  const ct = new THREE.MapControls(cam, R.domElement);
  ct.enableDamping = true;
  ct.dampingFactor = 0.1;
  ct.maxPolarAngle = Math.PI * 0.485;
  ct.minDistance = 45;
  ct.maxDistance = 12000;
  ct.screenSpacePanning = false;

  // Bright clear afternoon lighting.
  const sunDir = new THREE.Vector3(-0.42, 0.72, 0.55).normalize();
  sc.add(new THREE.HemisphereLight(0xd9ecff, 0x3b453a, 0.56));
  const dirLight = new THREE.DirectionalLight(0xfff1d6, 0.65);
  dirLight.position.copy(sunDir).multiplyScalar(3000);
  sc.add(dirLight);

  // Sky dome.
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(26000, 28, 18),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: {
        zenith: { value: new THREE.Color(0x4b7fa1) },
        horizon: { value: new THREE.Color(0xcbdbe0) },
        nadir: { value: new THREE.Color(0x1b2d30) }
      },
      vertexShader: `varying vec3 vD;void main(){vD=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 zenith,horizon,nadir;varying vec3 vD;
      void main(){float y=vD.y;vec3 c=y>=0.?mix(horizon,zenith,pow(clamp(y,0.,1.),.6)):mix(horizon,nadir,smoothstep(0.,-.25,y));gl_FragColor=vec4(c,1.);}`
    })
  );
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  sc.add(skyDome);

  // Core 6 m terrain mesh + backdrop (keeps US-101 and Marinwood grounded seamlessly).
  const pos = new Float32Array(W * H * 3), uv = new Float32Array(W * H * 2), ix = new Uint32Array((W - 1) * (H - 1) * 6);
  for (let j = 0, k = 0; j < H; j++) {
    for (let i = 0; i < W; i++, k++) {
      pos[k * 3] = M.x0 + (i + 0.5) * C;
      pos[k * 3 + 1] = Hh[k] / 50;
      pos[k * 3 + 2] = M.z0 + (j + 0.5) * C;
      uv[k * 2] = (i + 0.5) / W;
      uv[k * 2 + 1] = 1 - (j + 0.5) / H;
    }
  }
  for (let j = 0, n = 0; j < H - 1; j++) {
    for (let i = 0; i < W - 1; i++) {
      const a = j * W + i;
      ix.set([a, a + W, a + 1, a + 1, a + W, a + W + 1], n);
      n += 6;
    }
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  tg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  tg.setIndex(new THREE.BufferAttribute(ix, 1));
  tg.computeVertexNormals();

  const satTex = new THREE.TextureLoader().load(M.sat);
  satTex.anisotropy = 8;
  const TF = () => ({ value: new THREE.Vector4(1, 1, 0, 0) });
  const U = {
    sat: { value: satTex },
    tf: TF(),
    md: { value: 1 }, // 1 = Satellite, 4 = Relief
    sunDir: { value: sunDir.clone() },
    fogColor: { value: new THREE.Color(0xcbdbe0) }
  };
  if (west) {
    U.outer = { value: new THREE.TextureLoader().load('/shared/headwaters.webp') };
    U.coreUV = { value: new THREE.Vector3(W / M.w, H / M.h, pad / M.w) };
  }

  const terrainMat = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: `varying vec3 p,n;varying vec2 u;varying float d;
    void main(){p=position;n=normal;u=uv;vec4 v=modelViewMatrix*vec4(position,1.);d=-v.z;gl_Position=projectionMatrix*v;}`,
    fragmentShader: `#ifdef HEADWATERS
    uniform sampler2D outer;
    uniform vec3 coreUV;
    #endif
    uniform sampler2D sat;uniform vec4 tf;uniform float md;uniform vec3 sunDir,fogColor;varying vec3 p,n;varying vec2 u;varying float d;
    void main(){
      vec3 m=normalize(n),sd=normalize(sunDir);
      float l=mix(.65,clamp(dot(m,sd),0.,1.),1.);
      #ifdef HEADWATERS
      vec2 local=u*coreUV.xy-vec2(coreUV.z,0.);
      float inside=smoothstep(0.,.004,min(local.x,1.-local.y));
      vec3 photo=mix(texture2D(outer,u).rgb,texture2D(sat,local).rgb,inside);
      #else
      vec3 photo=texture2D(sat,u*tf.xy+tf.zw).rgb;
      #endif
      vec3 c;
      if(md>3.5){
        float tone=dot(photo,vec3(.26,.6,.14));
        vec3 grass=mix(vec3(.29,.42,.33),vec3(.78,.75,.51),smoothstep(.09,.76,tone));
        float shade=smoothstep(-.2,.75,dot(m,sd));
        c=mix(vec3(.13,.23,.22),grass,shade*.85+.15);
      } else {
        c=photo*(.76+.42*l);
      }
      float haze=smoothstep(7500.,23000.,d)*.42;
      gl_FragColor=vec4(mix(c,fogColor,haze),1.);
    }`
  });
  if (west) terrainMat.defines = { HEADWATERS: 1 };
  const terrainMesh = new THREE.Mesh(tg, terrainMat);
  sc.add(terrainMesh);

  // Surrounding terrain backdrop (always rendered so US-101 & eastern Marinwood sit on solid hills).
  {
    const w = X.w, h = X.h;
    const bp = new Float32Array(w * h * 3), bu = new Float32Array(w * h * 2), bid = new Uint32Array((w - 1) * (h - 1) * 6);
    for (let j = 0, k = 0; j < h; j++) {
      for (let i = 0; i < w; i++, k++) {
        const x = X.x0 + (i + 0.5) * X.c, z = X.z0 + (j + 0.5) * X.c;
        bp[k * 3] = x; bp[k * 3 + 1] = Xh[k] / 10 - (inC(x, z, 40) ? 55 : 0); bp[k * 3 + 2] = z;
        bu[k * 2] = (i + 0.5) / w; bu[k * 2 + 1] = 1 - (j + 0.5) / h;
      }
    }
    for (let j = 0, n = 0; j < h - 1; j++) {
      for (let i = 0; i < w - 1; i++) {
        const a = j * w + i;
        bid.set([a, a + w, a + 1, a + 1, a + w, a + w + 1], n);
        n += 6;
      }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(bp, 3));
    bg.setAttribute('uv', new THREE.BufferAttribute(bu, 2));
    bg.setIndex(new THREE.BufferAttribute(bid, 1));
    bg.computeVertexNormals();
    const bm = terrainMat.clone();
    bm.defines = {};
    bm.uniforms = { sat: { value: new THREE.TextureLoader().load(X.sat) }, tf: TF(), md: U.md, sunDir: U.sunDir, fogColor: U.fogColor };
    bm.polygonOffset = true; bm.polygonOffsetFactor = 4; bm.polygonOffsetUnits = 4;
    sc.add(new THREE.Mesh(bg, bm));
  }

  // Sharp 288 m aerial photo tiles near the camera (reused read-only from /shared/photo/lv/).
  const PT = 48 * C, PX = Math.ceil((W - 1) / 48), PY = Math.ceil((H - 1) / 48);
  const tiles = new Map(), TL = new THREE.TextureLoader(), V4 = new THREE.Vector3();
  let tq = 0, tb = 0, PH = null;
  fetch('/shared/photo/tiles.json').then(r => r.ok ? r.json() : null).then(j => { if (j?.lv) PH = new Set(j.lv); }).catch(() => {});
  function tileMesh(i, j, tex) {
    const w = Math.min(48, W - 1 - i * 48), h = Math.min(48, H - 1 - j * 48);
    const q = new Uint32Array(w * h * 6);
    for (let b = 0, n = 0; b < h; b++) for (let a = 0; a < w; a++) {
      const k = (j * 48 + b) * W + i * 48 + a;
      q.set([k, k + W, k + 1, k + 1, k + W, k + W + 1], n); n += 6;
    }
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'uv', 'normal']) g.setAttribute(k, tg.attributes[k]);
    g.setIndex(new THREE.BufferAttribute(q, 1));
    const x = M.x0 + (i + 0.5) * PT, z = M.z0 + (j + 0.5) * PT;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, ht(x, z), z), PT);
    const m = terrainMat.clone(); m.defines = {};
    const kx = W * C / PT, ky = H * C / PT;
    m.uniforms = { ...U, sat: { value: tex }, tf: { value: new THREE.Vector4(kx, ky, -C / 2 / PT - i, 1 - ky + C / 2 / PT + j) } };
    const o = new THREE.Mesh(g, m); o.renderOrder = 0.1; return o;
  }
  function sharp(now) {
    if (now - tq < 280 || !PH || U.md.value > 3) return;
    tq = now;
    const p = cam.position, L = [], cap = window.innerWidth <= 760 ? 12 : 28;
    for (let j = 0; j < PY; j++) for (let i = 0; i < PX; i++) {
      if (!PH.has((i - photoOffset) + '_' + (j - photoOffset))) continue;
      const x = M.x0 + (i + 0.5) * PT, z = M.z0 + (j + 0.5) * PT;
      const d = Math.hypot(Math.max(0, Math.abs(p.x - x) - PT / 2), Math.max(0, Math.abs(p.z - z) - PT / 2), p.y - ht(x, z));
      if (d < 1600) {
        V4.set(x, ht(x, z), z).project(cam);
        if (d < 260 || (V4.z < 1 && Math.abs(V4.x) < 1.5 && Math.abs(V4.y) < 1.6)) L.push([d, i, j]);
      }
    }
    L.sort((a, b) => a[0] - b[0]);
    for (const [d, i, j] of L.slice(0, cap)) {
      const k = i + '_' + j;
      if (tb >= 4 || tiles.has(k)) continue;
      const t = { busy: 1 }; tiles.set(k, t); tb++;
      TL.load(`/shared/photo/lv/${i - photoOffset}_${j - photoOffset}.webp`, tex => {
        tb--; t.busy = 0; tex.anisotropy = 8; t.o = tileMesh(i, j, tex); sc.add(t.o);
      }, undefined, () => { tb--; t.busy = 0; });
    }
  }

  // Real 3D buildings + measured roofs from /shared/roofs.bin.
  let homesMesh = null;
  function blockShape(b, h) {
    let lo = 1e9;
    for (let i = 0; i < b.length; i += 2) lo = Math.min(lo, ht(b[i], b[i + 1]));
    const y0 = lo - 0.5, y1 = lo + h, n = b.length / 2, v = [], m = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = b[i * 2], az = b[i * 2 + 1], bx = b[j * 2], bz = b[j * 2 + 1];
      const sh = 0.55 + 0.25 * Math.abs(bx - ax) / (Math.hypot(bx - ax, bz - az) || 1);
      v.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
      for (let k = 0; k < 6; k++) m.push(sh);
    }
    const shape = new THREE.Shape(Array.from({ length: n }, (_, i) => new THREE.Vector2(b[i * 2], -b[i * 2 + 1])));
    for (const [A, B, Cc] of THREE.ShapeUtils.triangulateShape(shape.getPoints(), [])) {
      const P = shape.getPoints();
      v.push(P[A].x, y1, -P[A].y, P[B].x, y1, -P[B].y, P[Cc].x, y1, -P[Cc].y);
      m.push(1, 1, 1);
    }
    return [v, m];
  }
  function isWestZoneBuild(b) {
    let x = 0, z = 0; const n = b.length / 2;
    for (let i = 0; i < b.length; i += 2) { x += b[i] / n; z += b[i + 1] / n; }
    // Miller Creek Rd sits near x ~ 2140 on the north/west side of Marinwood.
    return x < 2145 && z > -750;
  }
  function buildHomes(shp) {
    const N = shp.reduce((s, q) => s + q[0].length, 0);
    const P = new Float32Array(N), Ccol = new Float32Array(N);
    let o = 0;
    shp.forEach((q, i) => {
      const inZone = isWestZoneBuild(M.b[i]);
      const base = inZone ? [1.0, 0.94, 0.80] : [0.64, 0.71, 0.75];
      const v = q[0], m = q[1], one = m.length * 3 === v.length;
      P.set(v, o);
      for (let j = 0; j < v.length; j++) Ccol[o++] = base[j % 3] * m[one ? (j / 3 | 0) : j];
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('color', new THREE.BufferAttribute(Ccol, 3));
    if (homesMesh) { sc.remove(homesMesh); homesMesh.geometry.dispose(); }
    homesMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    sc.add(homesMesh);
  }
  let shp = M.b.map(b => blockShape(b, 4.2));
  buildHomes(shp);
  fetch('/shared/roofs.bin').then(r => r.ok ? r.arrayBuffer() : null).then(buf => {
    if (!buf) return;
    const d = new DataView(buf); let o = 4;
    if (d.getUint32(0, true) !== M.b.length) return;
    const L = [0.35, 0.86, 0.37];
    const out = [];
    for (const b of M.b) {
      const n = d.getUint16(o, true);
      if (!n) { o += 2; out.push(null); continue; }
      const ax = d.getUint8(o + 2), F = k => d.getFloat32(o + 4 + 4 * k, true);
      const x0 = F(0), z0 = F(1), co = Math.cos(F(2)), si = Math.sin(F(2)), cu = F(3), cv = F(4), base = F(5);
      o += 28;
      const Rl = [], on = new Set();
      for (let k = 0; k < n; k++, o += 7) {
        const q = [0, 1, 2, 3, 4, 5, 6].map(i => d.getUint8(o + i));
        Rl.push(q);
        for (let e = 0; e < q[2]; e++) on.add(q[0] * 256 + q[1] + e);
      }
      let lo = 1e9; for (let i = 0; i < b.length; i += 2) lo = Math.min(lo, ht(b[i], b[i + 1])); lo -= 0.3;
      const v = [], m = [];
      const at = (i, j, y) => { const a = (ax ? j : i) * cu, e = (ax ? i : j) * cv; return [x0 + a * co - e * si, y, z0 - (a * si + e * co)]; };
      const quad = (A, B, Cc, D, k) => { v.push(...A, ...B, ...Cc, ...A, ...Cc, ...D); for (let i = 0; i < 6; i++) m.push(k); };
      const wall = (A, B) => { const h = Math.hypot(B[0] - A[0], B[2] - A[2]) || 1; quad([A[0], lo, A[2]], [B[0], lo, B[2]], B, A, 0.56 + 0.2 * Math.abs(B[0] - A[0]) / h); };
      for (const [j, i, l, a, e, f, g] of Rl) {
        const y = h => Math.max(lo + 0.5, base + h / 10);
        const A = at(i, j, y(a)), B = at(i + l, j, y(e)), Cc = at(i + l, j + 1, y(f)), D = at(i, j + 1, y(g));
        const p = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], q = [D[0] - A[0], D[1] - A[1], D[2] - A[2]];
        const w = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
        const t = (w[1] < 0 ? -1 : 1) / (Math.hypot(...w) || 1);
        quad(A, B, Cc, D, Math.min(1.06, 0.42 + 0.62 * Math.max(0, w[0] * t * L[0] + w[1] * t * L[1] + w[2] * t * L[2])));
        if (!on.has(j * 256 + i - 1)) wall(A, D);
        if (!on.has(j * 256 + i + l)) wall(B, Cc);
        const mx = (P, Q, s) => P.map((val, idx) => val + (Q[idx] - val) * s);
        for (const [r, P, Q] of [[j - 1, A, B], [j + 1, D, Cc]]) {
          let st = -1;
          for (let k = 0; k <= l; k++) {
            const open = k < l && !on.has(r * 256 + i + k);
            if (open && st < 0) st = k;
            if (!open && st >= 0) { wall(mx(P, Q, st / l), mx(P, Q, k / l)); st = -1; }
          }
        }
      }
      out.push([v, m]);
    }
    shp = shp.map((q, i) => out[i] || q);
    buildHomes(shp);
  }).catch(() => {});

  // Simple geometry merger for sculpted 3D vehicles (box parts with optional color tags).
  function makeBox(cx, cy, cz, sx, sy, sz) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.translate(cx, cy, cz);
    return g;
  }
  function mergeGeos(geos) {
    let totalV = 0;
    const nonIdx = geos.map(g => { const ng = g.index ? g.toNonIndexed() : g; totalV += ng.attributes.position.count; return ng; });
    const pos = new Float32Array(totalV * 3), norm = new Float32Array(totalV * 3);
    let o = 0;
    for (const g of nonIdx) {
      pos.set(g.attributes.position.array, o);
      norm.set(g.attributes.normal.array, o);
      o += g.attributes.position.array.length;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    return out;
  }

  // Sculpted 3D vehicle geometries (forward is +Z, rear is -Z).
  const sedanBodyGeo = mergeGeos([
    makeBox(0, 0.72, 0, 1.9, 0.65, 4.75),       // chassis / hood / trunk
    makeBox(0, 1.24, -0.25, 1.66, 0.56, 2.25)   // cabin roof
  ]);
  const sedanTrimGeo = mergeGeos([
    makeBox(0, 1.19, -0.25, 1.72, 0.38, 1.92),  // tinted windows
    makeBox(-0.88, 0.38, 1.38, 0.28, 0.66, 0.68),
    makeBox(0.88, 0.38, 1.38, 0.28, 0.66, 0.68),
    makeBox(-0.88, 0.38, -1.35, 0.28, 0.66, 0.68),
    makeBox(0.88, 0.38, -1.35, 0.28, 0.66, 0.68)
  ]);
  const suvBodyGeo = mergeGeos([
    makeBox(0, 0.88, 0, 2.08, 0.82, 5.2),
    makeBox(0, 1.56, -0.45, 1.88, 0.68, 3.05)
  ]);
  const suvTrimGeo = mergeGeos([
    makeBox(0, 1.52, -0.45, 1.94, 0.44, 2.72),
    makeBox(-0.96, 0.44, 1.58, 0.32, 0.78, 0.76),
    makeBox(0.96, 0.44, 1.58, 0.32, 0.78, 0.76),
    makeBox(-0.96, 0.44, -1.55, 0.32, 0.78, 0.76),
    makeBox(0.96, 0.44, -1.55, 0.32, 0.78, 0.76)
  ]);
  const brakeGeo = mergeGeos([
    makeBox(-0.62, 0.88, -2.56, 0.56, 0.26, 0.24),
    makeBox(0.62, 0.88, -2.56, 0.56, 0.26, 0.24)
  ]);

  // Fire Engine (9.6 m long): crimson cab/body + white stripe & ladder rack + dark trim + flashing lightbars!
  const fireBodyGeo = mergeGeos([
    makeBox(0, 1.55, 2.85, 2.55, 2.25, 3.35),   // front cab
    makeBox(0, 1.48, -1.75, 2.6, 2.05, 5.9)     // rear pump/hose body
  ]);
  const fireWhiteGeo = mergeGeos([
    makeBox(0, 1.42, -0.25, 2.66, 0.34, 9.25),  // white reflective stripe
    makeBox(0, 2.62, -1.85, 1.15, 0.18, 5.4)    // roof ladder rack
  ]);
  const fireTrimGeo = mergeGeos([
    makeBox(0, 2.05, 4.3, 2.32, 0.72, 0.55),    // windshield
    makeBox(-1.24, 0.55, 2.8, 0.42, 0.95, 0.95),
    makeBox(1.24, 0.55, 2.8, 0.42, 0.95, 0.95),
    makeBox(-1.24, 0.55, -1.8, 0.42, 0.95, 0.95),
    makeBox(1.24, 0.55, -1.8, 0.42, 0.95, 0.95),
    makeBox(-1.24, 0.55, -3.1, 0.42, 0.95, 0.95),
    makeBox(1.24, 0.55, -3.1, 0.42, 0.95, 0.95)
  ]);
  // Sheriff SUV (black & white + roof lightbar)
  const shWhiteGeo = mergeGeos([
    makeBox(0, 0.92, 0, 2.16, 0.85, 5.35),
    makeBox(0, 1.62, -0.35, 1.92, 0.68, 2.95)
  ]);
  const shBlackGeo = mergeGeos([
    makeBox(0, 0.92, 1.82, 2.2, 0.88, 1.72),
    makeBox(0, 0.92, -1.82, 2.2, 0.88, 1.72),
    makeBox(0, 1.56, -0.35, 1.98, 0.44, 2.62)
  ]);
  const barHalfGeo = makeBox(0, 0, 0, 0.85, 0.34, 0.46);

  const MAX_CIV = 2200, MAX_EMG = 40;
  const sedanBody = new THREE.InstancedMesh(sedanBodyGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX_CIV);
  const sedanTrim = new THREE.InstancedMesh(sedanTrimGeo, new THREE.MeshLambertMaterial({ color: 0x1e2529 }), MAX_CIV);
  const suvBody = new THREE.InstancedMesh(suvBodyGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX_CIV);
  const suvTrim = new THREE.InstancedMesh(suvTrimGeo, new THREE.MeshLambertMaterial({ color: 0x1c2327 }), MAX_CIV);
  const brakeLights = new THREE.InstancedMesh(brakeGeo, new THREE.MeshBasicMaterial({ color: 0xff221c }), MAX_CIV);

  for (const im of [sedanBody, sedanTrim, suvBody, suvTrim, brakeLights]) {
    im.count = 0; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); sc.add(im);
  }
  const CAR_COLORS = ['#dfe4e6', '#8d99a3', '#272f37', '#23538c', '#8f2924', '#2f5f44', '#c98624'].map(h => new THREE.Color(h));

  // Glow halo texture for emergency beacons (high visibility even from whole-valley altitude!).
  function makeHaloTex(rgb) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    gr.addColorStop(0, `rgba(255,255,255,1)`);
    gr.addColorStop(0.28, `rgba(${rgb},0.95)`);
    gr.addColorStop(0.65, `rgba(${rgb},0.32)`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }
  const redHaloTex = makeHaloTex('255,55,48');
  const blueHaloTex = makeHaloTex('58,155,255');
  const emgPool = [];
  for (let i = 0; i < MAX_EMG; i++) {
    const g = new THREE.Group(); g.visible = false;
    const isFireGroup = new THREE.Group();
    isFireGroup.add(new THREE.Mesh(fireBodyGeo, new THREE.MeshLambertMaterial({ color: 0xe31d19 })));
    isFireGroup.add(new THREE.Mesh(fireWhiteGeo, new THREE.MeshLambertMaterial({ color: 0xf4f6f6 })));
    isFireGroup.add(new THREE.Mesh(fireTrimGeo, new THREE.MeshLambertMaterial({ color: 0x1a1f22 })));
    const fBarL = new THREE.Mesh(barHalfGeo, new THREE.MeshBasicMaterial({ color: 0xff221c }));
    fBarL.position.set(-0.5, 2.86, 3.6);
    const fBarR = new THREE.Mesh(barHalfGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
    fBarR.position.set(0.5, 2.86, 3.6);
    isFireGroup.add(fBarL, fBarR);

    const shGroup = new THREE.Group();
    shGroup.add(new THREE.Mesh(shWhiteGeo, new THREE.MeshLambertMaterial({ color: 0xf2f4f5 })));
    shGroup.add(new THREE.Mesh(shBlackGeo, new THREE.MeshLambertMaterial({ color: 0x181e22 })));
    const sBarL = new THREE.Mesh(barHalfGeo, new THREE.MeshBasicMaterial({ color: 0xff221c }));
    sBarL.position.set(-0.46, 2.12, 0.25);
    const sBarR = new THREE.Mesh(barHalfGeo, new THREE.MeshBasicMaterial({ color: 0x2692ff }));
    sBarR.position.set(0.46, 2.12, 0.25);
    shGroup.add(sBarL, sBarR);

    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: redHaloTex, depthTest: false, transparent: true, blending: THREE.AdditiveBlending }));
    halo.position.set(0, 5.2, 0);
    halo.renderOrder = 8;

    g.add(isFireGroup, shGroup, halo);
    g.userData = { isFireGroup, shGroup, fBarL, fBarR, sBarL, sBarR, halo };
    emgPool.push(g);
    sc.add(g);
  }

  // Labels sprite builder
  function makeLabel(text, kind) {
    const k = document.createElement('canvas');
    const g = k.getContext('2d');
    const fs = kind === 'area' ? 30 : kind === 'hwy' ? 28 : 24;
    const F = `${kind === 'area' || kind === 'hwy' ? 700 : 600} ${fs}px -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif`;
    g.font = F;
    const w = Math.ceil(g.measureText(text).width) + 28, h = fs + 18;
    k.width = w; k.height = h;
    g.font = F; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 7; g.strokeStyle = 'rgba(8,18,21,0.9)'; g.lineJoin = 'round';
    g.strokeText(text, w / 2, h / 2 + 1);
    g.fillStyle = kind === 'hwy' ? '#8be8dc' : kind === 'area' ? '#fff' : '#dce8e4';
    g.fillText(text, w / 2, h / 2 + 1);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(k), sizeAttenuation: false, depthTest: false, transparent: true }));
    sp.material.map.minFilter = THREE.LinearFilter;
    sp.scale.set(0.024 * (w / h), 0.024, 1);
    sp.renderOrder = 7;
    sp.userData = { kind, text };
    return sp;
  }

  // State & network references.
  let network = null, sim = null;
  let running = false, speedMult = 15, lastFrame = 0, simAcc = 0, lastRoadTint = 0;
  let roadMesh = null, connRibbon = null;
  const gateArms = [];
  const signalHeads = [];
  const labelSprites = [];
  const vehBuf = [];
  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';

  const cfg = {
    gateOpen: false,
    occupancyPct: 75,
    staggerMin: 30,
    carsPerHome: 1.5,
    westOpen: false,
    highwayJam: 'normal',
    emergencyMode: 'light',
    seed: 2026
  };

  function buildRoadGeometry(edges, lift, widthOf) {
    const v = [], c = [], idx = [], edgeVertRange = [];
    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei];
      const hw = widthOf(e) * 0.5;
      const p = e.pts;
      const startV = v.length / 3;
      for (let i = 0; i < p.length - 2; i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
        const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
        const nx = -dz / l * hw, nz = dx / l * hw;
        const ya = gh(ax, az) + lift, yb = gh(bx, bz) + lift;
        const s = v.length / 3;
        v.push(ax + nx, ya, az + nz, ax - nx, ya, az - nz, bx + nx, yb, bz + nz, bx - nx, yb, bz - nz);
        for (let k = 0; k < 4; k++) c.push(0.22, 0.27, 0.29);
        idx.push(s, s + 1, s + 2, s + 2, s + 1, s + 3);
      }
      edgeVertRange.push([startV, v.length / 3]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    g.setIndex(idx);
    return { geo: g, edgeVertRange };
  }

  function build3DNetwork(net) {
    // Non-connector roads
    const normalEdges = net.edges.filter(e => !e.isConnector);
    const { geo, edgeVertRange } = buildRoadGeometry(normalEdges, 1.0, e =>
      e.hw === 'motorway' ? 14 : e.hw === 'secondary' ? 9.5 : e.hw === 'tertiary' ? 8 : e.hw === 'motorway_link' ? 6.5 : 5.2
    );
    roadMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false }));
    roadMesh.userData = { normalEdges, edgeVertRange };
    roadMesh.renderOrder = 1;
    sc.add(roadMesh);

    // Narrow Idylberry connector highlight ribbon
    const connEdges = net.edges.filter(e => e.isConnector);
    const cg = buildRoadGeometry(connEdges, 1.35, () => 6.4).geo;
    connRibbon = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ color: 0xff5b52, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false }));
    connRibbon.renderOrder = 2;
    sc.add(connRibbon);

    // Dashed teal line marking Miller Creek Rd boundary
    const bp = [];
    for (let i = 0; i < net.boundary.length; i += 2) {
      const x = net.boundary[i], z = net.boundary[i + 1];
      bp.push(x, gh(x, z) + 2.2, z);
    }
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
    const bLine = new THREE.Line(bGeo, new THREE.LineDashedMaterial({ color: 0x72e0cf, dashSize: 28, gapSize: 18 }));
    bLine.computeLineDistances();
    bLine.renderOrder = 3;
    sc.add(bLine);

    // 3D Barricade Gate Posts & hinged striped barrier arms at Mt Lassen & Huckleberry pinch points.
    const postMat = new THREE.MeshLambertMaterial({ color: 0xffc83b });
    const armMat = new THREE.MeshBasicMaterial({ color: 0xff4940 });
    for (const gp of net.meta.gatePosts) {
      const [gx, gz] = gp.pos;
      const gy = gh(gx, gz);
      const grp = new THREE.Group();
      grp.position.set(gx, gy, gz);
      const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 3.8, 8), postMat);
      postL.position.set(0, 1.9, -4.2);
      const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 3.8, 8), postMat);
      postR.position.set(0, 1.9, 4.2);
      const pivot = new THREE.Group();
      pivot.position.set(0, 2.3, -4.2);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.48, 8.4), armMat);
      arm.position.set(0, 0, 4.2);
      pivot.add(arm);
      grp.add(postL, postR, pivot);
      sc.add(grp);
      gateArms.push({ pivot, arm });
    }

    // 3D Live Traffic Light Poles & glowing lens heads at each signal cluster.
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x2a3338 });
    for (const scInfo of net.meta.signalClusters) {
      const gy = gh(scInfo.x, scInfo.z);
      const g = new THREE.Group();
      g.position.set(scInfo.x, gy, scInfo.z);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.72, 13, 8), poleMat);
      mast.position.set(0, 6.5, 0);
      const armEW = new THREE.Mesh(new THREE.BoxGeometry(10, 0.5, 0.5), poleMat);
      armEW.position.set(0, 12.2, 0);
      const armNS = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 10), poleMat);
      armNS.position.set(0, 12.2, 0);
      const ewMat = new THREE.MeshBasicMaterial({ color: 0x26e37d });
      const nsMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
      const preMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const headEW = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 8), ewMat);
      headEW.position.set(4.5, 11.4, 0);
      const headEW2 = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 8), ewMat);
      headEW2.position.set(-4.5, 11.4, 0);
      const headNS = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), nsMat);
      headNS.position.set(0, 11.4, 4.5);
      const headNS2 = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), nsMat);
      headNS2.position.set(0, 11.4, -4.5);
      const preBulb = new THREE.Mesh(new THREE.SphereGeometry(1.3, 8, 6), preMat);
      preBulb.position.set(0, 14.2, 0);
      preBulb.visible = false;
      g.add(mast, armEW, armNS, headEW, headEW2, headNS, headNS2, preBulb);
      sc.add(g);
      signalHeads.push({ sigGroup: scInfo.sigGroup, ewMat, nsMat, preBulb });
    }

    // Floating crisp area / road labels.
    for (const lb of net.labels) {
      const sp = makeLabel(lb.text, lb.kind);
      sp.position.set(lb.x, gh(lb.x, lb.z) + (lb.kind === 'area' ? 58 : 26), lb.z);
      sc.add(sp);
      labelSprites.push(sp);
    }
  }

  let fl = null;
  function go(eye, tgt, ms = 1100) {
    fl = { a: cam.position.clone(), b: new THREE.Vector3(...eye), c: ct.target.clone(), d: new THREE.Vector3(...tgt), t: performance.now(), ms };
  }
  function preset(name, instant = false) {
    if (!network) return;
    const p = network.meta.presets[name];
    if (!p) return;
    const [tx, tz] = p.target;
    const ty = gh(tx, tz);
    const [ox, oy, oz] = p.eyeOffset;
    const scalePhone = window.innerWidth <= 760 && name === 'valley' ? 1.55 : 1;
    const eye = [tx + ox * scalePhone, ty + oy * scalePhone, tz + oz * scalePhone];
    if (instant) {
      fl = null;
      cam.position.set(...eye);
      ct.target.set(tx, ty, tz);
      ct.update();
    } else go(eye, [tx, ty, tz], 950);
  }

  function updateOccMeta() {
    if (!network) return;
    const hEst = Math.round(network.homes.length * cfg.occupancyPct / 100);
    const cEst = Math.round(hEst * cfg.carsPerHome);
    $('occMeta').textContent = `~${hEst.toLocaleString()} homes · ~${cEst.toLocaleString()} cars (west of Miller Creek Rd)`;
  }

  function syncGateUI() {
    $('gateClosed').setAttribute('aria-pressed', String(!cfg.gateOpen));
    $('gateOpen').setAttribute('aria-pressed', String(cfg.gateOpen));
    $('gateHint').textContent = cfg.gateOpen
      ? 'Gate open (narrow, ~7 to 11 mph single file).'
      : 'Gate closed. Upper valley routes via Lucas Valley Rd.';
    const b = $('gateBadge');
    b.setAttribute('aria-pressed', String(cfg.gateOpen));
    b.textContent = window.innerWidth <= 760
      ? (cfg.gateOpen ? 'Gate · Open' : 'Gate · Closed')
      : (cfg.gateOpen ? 'Idylberry gate · Open (narrow)' : 'Idylberry gate · Closed');
    if (connRibbon) connRibbon.material.color.setHex(cfg.gateOpen ? 0x36d7a8 : 0xff5b52);
    for (const g of gateArms) g.arm.material.color.setHex(cfg.gateOpen ? 0x36d7a8 : 0xff4940);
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
    const m = Math.floor(s.simTime / 60), sec = Math.floor(s.simTime % 60);
    $('mTime').textContent = `${m}:${String(sec).padStart(2, '0')}`;
    $('mPct').textContent = (s.totalCars ? Math.round(s.exited / s.totalCars * 100) : 0) + '%';
    $('mUpper').textContent = (s.upperTotal ? Math.round(s.upperExited / s.upperTotal * 100) : 0) + '%';
    $('mStop').textContent = String(s.stopped);
    $('emgStat').hidden = s.emgDispatched === 0;
    $('mEmg').textContent = `${s.emgArrived}/${s.emgDispatched}`;
    if (sim.isDone() && running) { running = false; $('playBtn').textContent = 'Play'; }
  }

  const SIG_HEX = { green: 0x26e37d, yellow: 0xffd02b, red: 0xff3b30 };
  function updateScene(now) {
    // Smooth gate arm raise/lower.
    const wantRot = cfg.gateOpen ? -1.35 : 0;
    for (const g of gateArms) g.pivot.rotation.x += (wantRot - g.pivot.rotation.x) * 0.14;

    if (!sim) return;
    const flash = Math.floor(now / 150) % 2 === 0;

    // Update live 3D stoplight colors & emergency preemption beacons.
    const states = sim.getSignalStates();
    for (const sh of signalHeads) {
      const st = states[sh.sigGroup];
      if (!st) continue;
      sh.ewMat.color.setHex(SIG_HEX[st.ewState] || 0xff3b30);
      sh.nsMat.color.setHex(SIG_HEX[st.nsState] || 0xff3b30);
      sh.preBulb.visible = st.preempted && flash;
    }

    // Update subtle road congestion tint every 400 ms.
    if (roadMesh && now - lastRoadTint > 400) {
      lastRoadTint = now;
      const speeds = sim.getEdgeSpeeds();
      const { normalEdges, edgeVertRange } = roadMesh.userData;
      const colAttr = roadMesh.geometry.attributes.color;
      const arr = colAttr.array;
      for (let i = 0; i < normalEdges.length; i++) {
        const e = normalEdges[i];
        const ratio = speeds[e.id] / e.vMax;
        let r = 0.21, g = 0.25, b = 0.28;
        if (ratio < 0.35) { r = 0.92; g = 0.27; b = 0.24; }
        else if (ratio < 0.62) { r = 0.92; g = 0.68; b = 0.22; }
        const [a, z] = edgeVertRange[i];
        for (let k = a; k < z; k++) { arr[k * 3] = r; arr[k * 3 + 1] = g; arr[k * 3 + 2] = b; }
      }
      colAttr.needsUpdate = true;
    }

    // Update sculpted 3D vehicles (sedans, SUVs, brake lights, fire engines, sheriff SUVs).
    sim.getVehicles(vehBuf);
    let nSed = 0, nSuv = 0, nBrk = 0, nEmg = 0;
    const camPos = cam.position;
    for (let i = 0; i < vehBuf.length; i++) {
      const v = vehBuf[i];
      const y = gh(v.x, v.z) + 1.0;
      const yf = gh(v.x + v.hx * 2.5, v.z + v.hz * 2.5);
      const yb = gh(v.x - v.hx * 2.5, v.z - v.hz * 2.5);
      const dist = Math.hypot(camPos.x - v.x, camPos.y - y, camPos.z - v.z);
      // Graceful distance scale so vehicles remain unmistakable cars from overview altitude!
      const sScale = v.flash ? Math.max(1.25, Math.min(3.1, dist / 620)) : Math.max(1.0, Math.min(2.15, dist / 820));
      dummy.position.set(v.x, y, v.z);
      dummy.rotation.set(-Math.atan2(yf - yb, 5.0), Math.atan2(v.hx, v.hz), 0);
      dummy.scale.setScalar(sScale);
      dummy.updateMatrix();

      if (v.flash) {
        if (nEmg < MAX_EMG) {
          const g = emgPool[nEmg++];
          g.visible = true;
          g.position.copy(dummy.position);
          g.rotation.copy(dummy.rotation);
          g.scale.setScalar(sScale);
          const u = g.userData;
          const isFire = v.kind === 'fire';
          u.isFireGroup.visible = isFire;
          u.shGroup.visible = !isFire;
          if (isFire) {
            u.fBarL.material.color.setHex(flash ? 0xff221c : 0x550808);
            u.fBarR.material.color.setHex(flash ? 0x606060 : 0xffffff);
            u.halo.material.map = flash ? redHaloTex : blueHaloTex;
            u.halo.scale.setScalar(Math.max(14, Math.min(36, dist * 0.032)));
          } else {
            u.sBarL.material.color.setHex(flash ? 0xff221c : 0x440808);
            u.sBarR.material.color.setHex(flash ? 0x0b2548 : 0x2692ff);
            u.halo.material.map = flash ? redHaloTex : blueHaloTex;
            u.halo.scale.setScalar(Math.max(12, Math.min(30, dist * 0.026)));
          }
        }
      } else if (v.kind === 'suv' && nSuv < MAX_CIV) {
        suvBody.setMatrixAt(nSuv, dummy.matrix);
        suvTrim.setMatrixAt(nSuv, dummy.matrix);
        suvBody.setColorAt(nSuv, CAR_COLORS[v.colorIdx % CAR_COLORS.length]);
        nSuv++;
        if (v.braking && nBrk < MAX_CIV) brakeLights.setMatrixAt(nBrk++, dummy.matrix);
      } else if (nSed < MAX_CIV) {
        sedanBody.setMatrixAt(nSed, dummy.matrix);
        sedanTrim.setMatrixAt(nSed, dummy.matrix);
        sedanBody.setColorAt(nSed, CAR_COLORS[v.colorIdx % CAR_COLORS.length]);
        nSed++;
        if (v.braking && nBrk < MAX_CIV) brakeLights.setMatrixAt(nBrk++, dummy.matrix);
      }
    }
    for (let i = nEmg; i < MAX_EMG; i++) emgPool[i].visible = false;
    sedanBody.count = sedanTrim.count = nSed;
    suvBody.count = suvTrim.count = nSuv;
    brakeLights.count = nBrk;
    for (const im of [sedanBody, sedanTrim, suvBody, suvTrim, brakeLights]) im.instanceMatrix.needsUpdate = true;
    if (sedanBody.instanceColor) sedanBody.instanceColor.needsUpdate = true;
    if (suvBody.instanceColor) suvBody.instanceColor.needsUpdate = true;

    // Update floating gate badge position in screen space.
    if (network) {
      const [gx, gz] = network.meta.connectorCenter;
      const p3 = new THREE.Vector3(gx, gh(gx, gz) + 12, gz).project(cam);
      const b = $('gateBadge');
      const sx = (p3.x + 1) * 0.5 * window.innerWidth, sy = (1 - p3.y) * 0.5 * window.innerHeight;
      const off = p3.z > 1 || sx < 40 || sx > window.innerWidth - 40 || sy < 40 || sy > window.innerHeight - 40;
      b.hidden = off;
      if (!off) { b.style.left = Math.round(sx) + 'px'; b.style.top = Math.round(sy) + 'px'; }
      for (const sp of labelSprites) {
        const d = cam.position.distanceTo(sp.position);
        sp.visible = sp.userData.kind === 'area' || sp.userData.kind === 'hwy' || d < 2800;
      }
    }
  }

  function loop(now) {
    if (!lastFrame) lastFrame = now;
    const dt = Math.min(0.08, (now - lastFrame) / 1000);
    lastFrame = now;
    if (fl) {
      const t = Math.min(1, (now - fl.t) / fl.ms);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      cam.position.lerpVectors(fl.a, fl.b, e);
      ct.target.lerpVectors(fl.c, fl.d, e);
      if (t >= 1) fl = null;
    }
    if (running && sim) {
      simAcc += dt * speedMult;
      const step = Math.min(15, simAcc);
      if (step >= 0.25) { sim.advance(step); simAcc -= step; updateHud(); }
    }
    ct.update();
    skyDome.position.copy(cam.position);
    sharp(now);
    updateScene(now);
    $('z2d').textContent = ct.getPolarAngle() > 0.18 ? '2D' : '3D';
    R.render(sc, cam);
    requestAnimationFrame(loop);
  }

  const fmtMin = s => s === null || s === undefined ? 'n/a' : `${(s / 60).toFixed(1)} min`;
  function renderComparison(res) {
    const c = res.closed, o = res.open;
    const diff = (a, b) => (a === null || b === null) ? 'n/a'
      : a - b > 0 ? `-${((a - b) / 60).toFixed(1)} min`
      : a - b < 0 ? `+${((b - a) / 60).toFixed(1)} min`
      : 'Same';
    $('cmpMeta').textContent =
      `${cfg.occupancyPct}% occupied (~${c.totalCars.toLocaleString()} cars: ${c.upperTotal} Upper LV, ${c.lowerTotal} Lower/Marinwood) · ${cfg.staggerMin} min stagger · US-101 ${cfg.highwayJam}`;
    const emgLine = s => s.emgArrived ? `${fmtMin(s.emgAvgArrivalSec)}` : 'n/a';
    $('cmpCards').innerHTML = `
      <div class="cmpCard closed">
        <h4>Gate closed</h4>
        <div class="cmpRow"><span>50% cleared</span><strong>${fmtMin(c.t50)}</strong></div>
        <div class="cmpRow"><span>90% cleared</span><strong>${fmtMin(c.t90)}</strong></div>
        <div class="cmpRow"><span>Upper LV 90%</span><strong>${fmtMin(c.upperT90)}</strong></div>
        <div class="cmpRow"><span>All cleared</span><strong>${fmtMin(c.t100)}</strong></div>
        <div class="cmpRow"><span>Via Idylberry</span><strong>0</strong></div>
        <div class="cmpRow"><span>Fire avg in</span><strong>${emgLine(c)}</strong></div>
      </div>
      <div class="cmpCard open">
        <h4>Gate open (narrow)</h4>
        <div class="cmpRow"><span>50% cleared</span><strong>${fmtMin(o.t50)}</strong></div>
        <div class="cmpRow"><span>90% cleared</span><strong>${fmtMin(o.t90)}</strong></div>
        <div class="cmpRow"><span>Upper LV 90%</span><strong>${fmtMin(o.upperT90)}</strong></div>
        <div class="cmpRow"><span>All cleared</span><strong>${fmtMin(o.t100)}</strong></div>
        <div class="cmpRow"><span>Via Idylberry</span><strong>${o.connectorCrossings} (${(o.connectorAvgMps * 2.23694).toFixed(1)} mph)</strong></div>
        <div class="cmpRow"><span>Fire avg in</span><strong>${emgLine(o)}</strong></div>
      </div>
      <div class="cmpCard saved">
        <h4>Difference</h4>
        <div class="cmpRow"><span>50% cleared</span><strong>${diff(c.t50, o.t50)}</strong></div>
        <div class="cmpRow"><span>90% cleared</span><strong>${diff(c.t90, o.t90)}</strong></div>
        <div class="cmpRow"><span>Upper LV 90%</span><strong>${diff(c.upperT90, o.upperT90)}</strong></div>
        <div class="cmpRow"><span>All cleared</span><strong>${diff(c.t100, o.t100)}</strong></div>
      </div>`;
    const W2 = 540, H2 = 205, L = 44, Ri = 14, T = 28, B = 32;
    const maxT = Math.max(c.simTime, o.simTime, 600), tot = Math.max(1, c.totalCars);
    const Xs = t => L + (t / maxT) * (W2 - L - Ri), Ys = n => H2 - B - (n / tot) * (H2 - T - B);
    const pathOf = arr => arr.map((s, i) => `${i ? 'L' : 'M'}${Xs(s.t).toFixed(1)},${Ys(s.exited).toFixed(1)}`).join('');
    let grid = '';
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const y = Ys(tot * p).toFixed(1);
      grid += `<line x1="${L}" x2="${W2 - Ri}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,0.1)"/>`;
      grid += `<text x="${L - 6}" y="${+y + 4}" text-anchor="end" font-size="10.5" fill="#9eb5ae">${Math.round(p * 100)}%</text>`;
    }
    const maxM = Math.ceil(maxT / 60 / 15) * 15;
    for (let m = 0; m <= maxM; m += Math.max(15, Math.round(maxM / 5 / 15) * 15)) {
      if (m * 60 > maxT) break;
      grid += `<text x="${Xs(m * 60).toFixed(1)}" y="${H2 - 10}" text-anchor="middle" font-size="10.5" fill="#9eb5ae">${m}m</text>`;
    }
    $('cmpChart').innerHTML = `<svg viewBox="0 0 ${W2} ${H2}" role="img" aria-label="Clearance curve comparing closed versus open narrow gate">${grid}<path d="${pathOf(c.samples)}" fill="none" stroke="#ff695e" stroke-width="2.5" stroke-dasharray="6 4"/><path d="${pathOf(o.samples)}" fill="none" stroke="#36d7a8" stroke-width="2.5"/><g font-size="11" font-weight="600"><line x1="${W2 - 180}" x2="${W2 - 160}" y1="11" y2="11" stroke="#ff695e" stroke-width="2.5" stroke-dasharray="5 3"/><text x="${W2 - 154}" y="14.5" fill="#ffb3ad">Closed</text><line x1="${W2 - 95}" x2="${W2 - 75}" y1="11" y2="11" stroke="#36d7a8" stroke-width="2.5"/><text x="${W2 - 69}" y="14.5" fill="#a7f6dc">Open</text></g></svg>`;
  }

  // UI handlers.
  function setGate(open) { cfg.gateOpen = !!open; syncGateUI(); if (sim) sim.setGateOpen(cfg.gateOpen); }
  $('gateClosed').onclick = () => setGate(false);
  $('gateOpen').onclick = () => setGate(true);
  $('gateBadge').onclick = () => setGate(!cfg.gateOpen);

  document.querySelectorAll('[data-emg]').forEach(btn => {
    btn.onclick = () => {
      cfg.emergencyMode = btn.dataset.emg;
      document.querySelectorAll('[data-emg]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      resetSim(running);
    };
  });
  $('sendFireBtn').onclick = () => {
    if (!sim) return;
    sim.dispatchEmergency('fire');
    if (!running) { running = true; $('playBtn').textContent = 'Pause'; }
  };

  $('playBtn').onclick = () => {
    if (!sim) return;
    if (sim.isDone()) resetSim(true);
    else { running = !running; $('playBtn').textContent = running ? 'Pause' : 'Play'; }
  };
  $('resetBtn').onclick = () => resetSim(false);
  document.querySelectorAll('.speeds button').forEach(btn => {
    btn.onclick = () => {
      speedMult = Number(btn.dataset.speed);
      document.querySelectorAll('.speeds button').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    };
  });

  $('occSlider').oninput = e => { cfg.occupancyPct = Number(e.target.value); $('occVal').textContent = cfg.occupancyPct + '%'; updateOccMeta(); };
  $('occSlider').onchange = () => resetSim(running);
  $('stagSlider').oninput = e => { cfg.staggerMin = Number(e.target.value); $('stagVal').textContent = cfg.staggerMin + ' min'; };
  $('stagSlider').onchange = () => resetSim(running);
  $('carsSlider').oninput = e => { cfg.carsPerHome = Number(e.target.value); $('carsVal').textContent = cfg.carsPerHome.toFixed(1); updateOccMeta(); };
  $('carsSlider').onchange = () => resetSim(running);

  $('westClosed').onclick = () => { cfg.westOpen = false; $('westClosed').setAttribute('aria-pressed', 'true'); $('westOpen').setAttribute('aria-pressed', 'false'); if (sim) sim.setWestOpen(false); };
  $('westOpen').onclick = () => { cfg.westOpen = true; $('westClosed').setAttribute('aria-pressed', 'false'); $('westOpen').setAttribute('aria-pressed', 'true'); if (sim) sim.setWestOpen(true); };
  $('hwyNorm').onclick = () => { cfg.highwayJam = 'normal'; $('hwyNorm').setAttribute('aria-pressed', 'true'); $('hwyHeavy').setAttribute('aria-pressed', 'false'); resetSim(running); };
  $('hwyHeavy').onclick = () => { cfg.highwayJam = 'heavy'; $('hwyNorm').setAttribute('aria-pressed', 'false'); $('hwyHeavy').setAttribute('aria-pressed', 'true'); resetSim(running); };

  $('bgBtn').onclick = () => {
    const isSat = U.md.value < 3;
    U.md.value = isSat ? 4 : 1;
    $('bgBtn').setAttribute('aria-pressed', String(!isSat));
    $('bgBtn').textContent = isSat ? 'Relief' : 'Satellite';
    for (const t of tiles.values()) if (t.o) t.o.visible = !isSat;
  };
  document.querySelectorAll('#views button').forEach(btn => { btn.onclick = () => preset(btn.dataset.view); });
  $('zIn').onclick = () => {
    const v = cam.position.clone().sub(ct.target).multiplyScalar(0.65);
    go(ct.target.clone().add(v).toArray(), ct.target.toArray(), 350);
  };
  $('zOut').onclick = () => {
    const v = cam.position.clone().sub(ct.target).multiplyScalar(1.55);
    go(ct.target.clone().add(v).toArray(), ct.target.toArray(), 350);
  };
  $('z2d').onclick = () => {
    const l = cam.position.distanceTo(ct.target), t = ct.target;
    const po = ct.getPolarAngle() > 0.18 ? 0.04 : 0.92;
    const az = ct.getAzimuthalAngle();
    go([t.x + l * Math.sin(po) * Math.sin(az), t.y + l * Math.cos(po), t.z + l * Math.sin(po) * Math.cos(az)], t.toArray(), 550);
  };

  $('compareBtn').onclick = () => {
    if (!network) return;
    $('compareBtn').disabled = true;
    $('compareBtn').textContent = 'Running both...';
    setTimeout(() => {
      try {
        renderComparison(window.EvacSim.compareScenarios(network, cfg, 18000));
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
  $('drawerBtn').onclick = () => { document.body.classList.add('drawerOpen'); $('drawerBtn').setAttribute('aria-expanded', 'true'); };
  $('panelClose').onclick = () => { document.body.classList.remove('drawerOpen'); $('drawerBtn').setAttribute('aria-expanded', 'false'); };

  ct.addEventListener('start', () => { fl = null; });
  window.addEventListener('resize', () => {
    R.setSize(window.innerWidth, window.innerHeight);
    cam.aspect = window.innerWidth / window.innerHeight;
    cam.setViewOffset(window.innerWidth, window.innerHeight, window.innerWidth > 760 ? -145 : 0, 0, window.innerWidth, window.innerHeight);
    cam.updateProjectionMatrix();
    syncGateUI();
  });

  async function init() {
    cam.setViewOffset(window.innerWidth, window.innerHeight, window.innerWidth > 760 ? -145 : 0, 0, window.innerWidth, window.innerHeight);
    cam.updateProjectionMatrix();
    const res = await fetch('data/network.json');
    if (!res.ok) throw new Error('Failed to load road network');
    network = await res.json();
    build3DNetwork(network);
    preset('valley', true);
    syncGateUI();
    resetSim(false);
    $('loading').remove();
    $('aboutDlg').showModal();
    window.__evac = {
      state: () => sim && sim.getSummary(),
      signals: () => sim && sim.getSignalStates(),
      setGate,
      play: () => { running = true; $('playBtn').textContent = 'Pause'; },
      pause: () => { running = false; $('playBtn').textContent = 'Play'; },
      advance: sec => { if (sim) { sim.advance(sec); updateHud(); } },
      sendFire: () => { if (sim) { sim.dispatchEmergency('fire'); sim.dispatchEmergency('sheriff'); } },
      preset: name => preset(name, true),
      reset: () => resetSim(false)
    };
    requestAnimationFrame(loop);
  }

  init().catch(err => {
    console.error(err);
    $('loading').textContent = 'Could not load 3D valley. Please refresh.';
  });
})();
