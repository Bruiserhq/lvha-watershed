(function () {
  'use strict';

  const M = window.MAP;
  const west = window.HEADWATERS;
  const pad = west?.pad || 0;
  const photoOffset = pad / 48;
  const W = M.w + pad, H = M.h + pad, C = 6;
  const $ = id => document.getElementById(id);
  const bin = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const phone = () => window.innerWidth <= 760;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const Hh = new Uint16Array(W * H);
  {
    const orig = new Uint16Array(bin(M.H).buffer);
    for (let j = 0; j < M.h; j++) Hh.set(orig.subarray(j * M.w, (j + 1) * M.w), (j + pad) * W + pad);
    if (west) {
      const extra = new Uint16Array(bin(west.H).buffer);
      Hh.set(extra.subarray(0, pad * W));
      for (let j = 0; j < M.h; j++) Hh.set(extra.subarray(pad * (W + j), pad * (W + j + 1)), (pad + j) * W);
      M.x0 -= pad * C; M.z0 -= pad * C;
    }
  }
  const X = M.cx, Xh = new Uint16Array(bin(X.H).buffer);
  const inC = (x, z, m) => x > M.x0 + m && z > M.z0 + m && x < M.x0 + W * C - m && z < M.z0 + H * C - m;
  const ht = (x, z) => {
    let a = (x - M.x0) / C - 0.5, b = (z - M.z0) / C - 0.5;
    a = Math.max(0, Math.min(W - 1.001, a)); b = Math.max(0, Math.min(H - 1.001, b));
    const i = a | 0, j = b | 0, u = a - i, v = b - j, k = j * W + i;
    return ((Hh[k] * (1 - u) + Hh[k + 1] * u) * (1 - v) + (Hh[k + W] * (1 - u) + Hh[k + W + 1] * u) * v) / 50;
  };
  const gh = (x, z) => {
    if (inC(x, z, 0)) return ht(x, z);
    const i = Math.max(0, Math.min(X.w - 1, Math.floor((x - X.x0) / X.c)));
    const j = Math.max(0, Math.min(X.h - 1, Math.floor((z - X.z0) / X.c)));
    return Xh[j * X.w + i] / 10;
  };

  // Inverse UTM 10N GRS80 matching public/index.html for sky.js sun and star angles.
  const geo = (x, z) => {
    const E = (x + 537100 - 5e5) / 0.9996, N = (4209500 - z) / 0.9996;
    const a = 6378137, f = 1 / 298.257222101, e = f * (2 - f), ep = e / (1 - e);
    const e1 = (1 - Math.sqrt(1 - e)) / (1 + Math.sqrt(1 - e));
    const mu = N / (a * (1 - e / 4 - 3 * e * e / 64 - 5 * e ** 3 / 256));
    const p = mu + (1.5 * e1 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + 151 * e1 ** 3 / 96 * Math.sin(6 * mu);
    const s = Math.sin(p), c = Math.cos(p), t = (s / c) ** 2, k = ep * c * c;
    const n = a / Math.sqrt(1 - e * s * s), Rr = a * (1 - e) / (1 - e * s * s) ** 1.5, d = E / n;
    return [
      (p - n * s / c / Rr * (d * d / 2 - (5 + 3 * t + 10 * k - 4 * k * k - 9 * ep) * d ** 4 / 24)) * 180 / Math.PI,
      -123 + (d - (1 + 2 * t + k) * d ** 3 / 6 + (5 - 2 * k + 28 * t - 3 * k * k + 8 * ep + 24 * t * t) * d ** 5 / 120) / c * 180 / Math.PI
    ];
  };

  const R = new THREE.WebGLRenderer({ antialias: true });
  R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  R.setSize(window.innerWidth, window.innerHeight);
  $('view').append(R.domElement);

  const sc = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 3, 36000);
  const ct = new THREE.MapControls(cam, R.domElement);
  ct.enableDamping = !calm; ct.dampingFactor = 0.1; ct.maxPolarAngle = 2.25;
  ct.minDistance = 70; ct.maxDistance = 18000; ct.screenSpacePanning = false;

  const hemiLight = new THREE.HemisphereLight(0xd9ecff, 0x3b453a, 0.58);
  const dirLight = new THREE.DirectionalLight(0xfff1d6, 0.65);
  dirLight.position.set(-1260, 2160, 1650);
  sc.add(hemiLight, dirLight);

  // Real-time sky dome, stars (BSC5), and sun sprite via shared /sky.js.
  const [obsLat, obsLon] = geo(M.home[0], M.home[1]);
  const skyGroup = new THREE.Group(); sc.add(skyGroup);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0, -1, 0) },
      uDaylight: { value: 1 }, uTwilight: { value: 0 },
      uZenith: { value: new THREE.Color(0x3d6c88) },
      uHorizon: { value: new THREE.Color(0xb8ccd0) },
      uNadir: { value: new THREE.Color(0x112124) },
      uGlowColor: { value: new THREE.Color(0xffb478) }
    },
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    vertexShader: `varying vec3 vDir;void main(){vDir=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec3 uSunDir,uZenith,uHorizon,uNadir,uGlowColor;uniform float uDaylight,uTwilight;varying vec3 vDir;
    void main(){vec3 d=normalize(vDir);float y=d.y;vec3 col=y>=0.?mix(uHorizon,uZenith,pow(clamp(y,0.,1.),.58)):mix(uHorizon,uNadir,smoothstep(0.,-.28,y));
    float sunDot=max(0.,dot(d,normalize(uSunDir)));
    float band=exp(-abs(y)*6.2)*smoothstep(-.35,.95,dot(normalize(vec3(d.x,0.,d.z)+vec3(1e-5,0.,0.)),normalize(vec3(uSunDir.x,0.,uSunDir.z)+vec3(1e-5,0.,0.))));
    col+=uGlowColor*uTwilight*band*.55;
    float mie=pow(sunDot,14.)*uDaylight*.22+pow(sunDot,6.)*uTwilight*.28;
    col+=mix(vec3(1.,.96,.88),uGlowColor,uTwilight*.75)*mie*smoothstep(-.08,.12,y);
    col+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.;
    gl_FragColor=vec4(col,1.);}`
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(26000, 32, 24), skyMat);
  skyDome.renderOrder = -10; skyDome.frustumCulled = false; skyGroup.add(skyDome);

  const starGeo = new THREE.BufferGeometry();
  const starMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 }, uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) } },
    transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 aColor;attribute float aSize,aPhase;uniform float uTime,uPixelRatio;varying vec3 vColor;varying float vAlpha;
    void main(){vec3 d=normalize(position);float h=smoothstep(-.005,.12,d.y);
    float tw=sin(uTime*1.3+aPhase)*.6+sin(uTime*2.1+aPhase*1.7)*.4;
    vColor=aColor;vAlpha=h*(.88+.12*tw);
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    gl_PointSize=aSize*uPixelRatio*(1.+.12*tw)*step(.001,h);}`,
    fragmentShader: `uniform float uOpacity;varying vec3 vColor;varying float vAlpha;
    void main(){vec2 p=gl_PointCoord-.5;float r=length(p)*2.;if(r>1.)discard;
    float core=smoothstep(.58,0.,r)*.95+exp(-r*r*4.2)*.65;
    float halo=exp(-r*r*1.8)*.32;
    gl_FragColor=vec4(vColor*1.35,min(1.,(core+halo)*vAlpha*uOpacity));}`
  });
  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.renderOrder = -9; starPoints.frustumCulled = false; skyGroup.add(starPoints);

  const sunSprite = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,254,245,1)'); gr.addColorStop(0.14, 'rgba(255,244,210,.96)');
    gr.addColorStop(0.32, 'rgba(255,212,150,.48)'); gr.addColorStop(0.62, 'rgba(255,178,108,.14)');
    gr.addColorStop(1, 'rgba(255,160,90,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, fog: false }));
    sp.scale.set(2900, 2900, 1); sp.renderOrder = -8; sp.frustumCulled = false; return sp;
  })();
  skyGroup.add(sunSprite);

  // Wildfire GPU texture overlay shared by core terrain, backdrop, and sharp photo tiles.
  const F_COLS = window.EvacFire.COLS, F_ROWS = window.EvacFire.ROWS;
  const fireRgba = new Uint8Array(F_COLS * F_ROWS * 4);
  const fireTex = new THREE.DataTexture(fireRgba, F_COLS, F_ROWS, THREE.RGBAFormat);
  fireTex.minFilter = fireTex.magFilter = THREE.LinearFilter;
  fireTex.needsUpdate = true;

  const pos = new Float32Array(W * H * 3), uv = new Float32Array(W * H * 2), ix = new Uint32Array((W - 1) * (H - 1) * 6);
  for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k++) {
    pos[k * 3] = M.x0 + (i + 0.5) * C; pos[k * 3 + 1] = Hh[k] / 50; pos[k * 3 + 2] = M.z0 + (j + 0.5) * C;
    uv[k * 2] = (i + 0.5) / W; uv[k * 2 + 1] = 1 - (j + 0.5) / H;
  }
  for (let j = 0, n = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = j * W + i; ix.set([a, a + W, a + 1, a + 1, a + W, a + W + 1], n); n += 6;
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  tg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  tg.setIndex(new THREE.BufferAttribute(ix, 1));
  tg.computeVertexNormals();

  const satTex = new THREE.TextureLoader().load(M.sat); satTex.anisotropy = 8;
  const TF = () => ({ value: new THREE.Vector4(1, 1, 0, 0) });
  const U = {
    sat: { value: satTex },
    tf: TF(),
    md: { value: 1 },
    sunDir: { value: new THREE.Vector3(-0.42, 0.72, 0.55).normalize() },
    daylight: { value: 1 },
    twilight: { value: 0 },
    fogColor: { value: new THREE.Color(0xcbdbe0) },
    fireMap: { value: fireTex },
    fireBounds: { value: new THREE.Vector4(window.EvacFire.X0, window.EvacFire.Z0, 1 / (F_COLS * window.EvacFire.CELL), 1 / (F_ROWS * window.EvacFire.CELL)) }
  };
  if (west) {
    U.outer = { value: new THREE.TextureLoader().load('/headwaters.webp') };
    U.coreUV = { value: new THREE.Vector3(W / M.w, H / M.h, pad / M.w) };
  }

  const terrainMat = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: `varying vec3 p,n;varying vec2 u;varying float d;
    void main(){p=position;n=normal;u=uv;vec4 v=modelViewMatrix*vec4(position,1.);d=-v.z;gl_Position=projectionMatrix*v;}`,
    fragmentShader: `#ifdef HEADWATERS
    uniform sampler2D outer;uniform vec3 coreUV;
    #endif
    uniform sampler2D sat,fireMap;uniform vec4 tf,fireBounds;uniform float md,daylight,twilight;uniform vec3 sunDir,fogColor;varying vec3 p,n;varying vec2 u;varying float d;
    void main(){
      vec3 m=normalize(n),sd=normalize(sunDir);float l=mix(.62,clamp(dot(m,sd),0.,1.),1.);
      vec3 warm=vec3(1.06,.95,.84),cool=vec3(.82,.89,.99);
      vec3 sunTint=mix(mix(cool,vec3(1.),daylight),warm,twilight*.48);
      float amb=mix(.62,1.,daylight);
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
        grass=mix(grass,vec3(.79,.75,.57),.24*smoothstep(90.,370.,p.y));
        c=mix(vec3(.095,.20,.19),grass,smoothstep(-.22,.72,dot(m,sd))*.86+.14)*sunTint*amb;
        c+=vec3(.16,.08,.03)*twilight*.35;
      } else {
        c=photo*(.72+.46*l)*mix(vec3(1.),sunTint,.75)*amb;
      }
      vec2 fuv=(p.xz-fireBounds.xy)*fireBounds.zw;
      if(fuv.x>=0.&&fuv.x<=1.&&fuv.y>=0.&&fuv.y<=1.){
        vec3 fm=texture2D(fireMap,fuv).rgb;
        c=mix(c,vec3(.10,.085,.075),fm.g*.82);
        c=mix(c,vec3(.96,.38,.08),smoothstep(.05,.65,fm.b)*.28*(1.-fm.r));
        vec3 flameCol=mix(vec3(1.,.24,.04),vec3(1.,.90,.28),smoothstep(.35,.95,fm.r));
        c=mix(c,flameCol,clamp(fm.r*1.1,0.,1.));
      }
      float haze=smoothstep(7500.,23000.,d)*.36;
      gl_FragColor=vec4(mix(c,fogColor,haze),1.);
    }`
  });
  if (west) terrainMat.defines = { HEADWATERS: 1 };
  const terrainMesh = new THREE.Mesh(tg, terrainMat);
  sc.add(terrainMesh);

  let backdropMesh = null;
  {
    const w = X.w, h = X.h;
    const bp = new Float32Array(w * h * 3), bu = new Float32Array(w * h * 2), bid = new Uint32Array((w - 1) * (h - 1) * 6);
    for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) {
      const x = X.x0 + (i + 0.5) * X.c, z = X.z0 + (j + 0.5) * X.c;
      bp[k * 3] = x; bp[k * 3 + 1] = Xh[k] / 10 - (inC(x, z, 40) ? 55 : 0); bp[k * 3 + 2] = z;
      bu[k * 2] = (i + 0.5) / w; bu[k * 2 + 1] = 1 - (j + 0.5) / h;
    }
    for (let j = 0, n = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
      const a = j * w + i; bid.set([a, a + w, a + 1, a + 1, a + w, a + w + 1], n); n += 6;
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(bp, 3));
    bg.setAttribute('uv', new THREE.BufferAttribute(bu, 2));
    bg.setIndex(new THREE.BufferAttribute(bid, 1));
    bg.computeVertexNormals();
    const bm = terrainMat.clone(); bm.defines = {};
    bm.uniforms = { ...U, sat: { value: new THREE.TextureLoader().load(X.sat) }, tf: TF() };
    bm.polygonOffset = true; bm.polygonOffsetFactor = 4; bm.polygonOffsetUnits = 4;
    backdropMesh = new THREE.Mesh(bg, bm);
    sc.add(backdropMesh);
  }

  let skyNow = null, mapLight = false;
  const _cA = new THREE.Color(), _cB = new THREE.Color();
  const _moonDir = new THREE.Vector3(-0.45, 0.58, 0.68).normalize();
  const _lampDir = new THREE.Vector3(-0.65, 0.62, 0.44).normalize();
  const _sunV = new THREE.Vector3();
  const mixCol = (out, c1, c2, t) => { _cA.setHex(c1); _cB.setHex(c2); return out.copy(_cA).lerp(_cB, t); };

  function syncTerrainLight() {
    if (!skyNow) return;
    const isNight = skyNow.daylight < 0.7, btn = $('lightBtn');
    btn.hidden = !isNight;
    const lit = isNight && mapLight;
    btn.setAttribute('aria-pressed', String(lit));
    const label = lit ? 'Return to night lighting' : 'Turn map light on';
    btn.setAttribute('aria-label', label); btn.title = label;
    if (lit) {
      U.sunDir.value.copy(_lampDir); U.daylight.value = 1; U.twilight.value = 0;
      hemiLight.intensity = 0.6; dirLight.intensity = 0.68;
    } else {
      _sunV.set(skyNow.sunDir[0], Math.max(skyNow.sunDir[1], 0.16), skyNow.sunDir[2]).normalize();
      const sunBlend = Math.max(0, Math.min(1, (skyNow.sunAltDeg + 6) / 10));
      U.sunDir.value.copy(_moonDir).lerp(_sunV, sunBlend).normalize();
      U.daylight.value = skyNow.daylight; U.twilight.value = skyNow.twilight;
      hemiLight.intensity = 0.42 + 0.2 * skyNow.daylight;
      dirLight.intensity = 0.35 + 0.33 * skyNow.daylight;
    }
    dirLight.position.copy(U.sunDir.value).multiplyScalar(3000);
  }
  $('lightBtn').onclick = () => { mapLight = !mapLight; syncTerrainLight(); };

  function syncSkyPalette() {
    if (!skyNow) return;
    const isRelief = U.md.value > 3, dl = skyNow.daylight, tw = skyNow.twilight;
    skyMat.uniforms.uSunDir.value.set(...skyNow.sunDir);
    skyMat.uniforms.uDaylight.value = dl;
    skyMat.uniforms.uTwilight.value = tw;
    if (isRelief) {
      mixCol(skyMat.uniforms.uZenith.value, 0x061019, 0x3d6c88, dl);
      mixCol(skyMat.uniforms.uHorizon.value, 0x122631, 0xb8ccd0, dl);
      _cA.setHex(0x17253e); skyMat.uniforms.uZenith.value.lerp(_cA, tw * 0.55);
      _cA.setHex(0x8c6858); skyMat.uniforms.uHorizon.value.lerp(_cA, tw * 0.62);
      mixCol(skyMat.uniforms.uNadir.value, 0x0d1b1e, 0x112124, dl);
      skyMat.uniforms.uGlowColor.value.setHex(0xf2a879);
    } else {
      mixCol(skyMat.uniforms.uZenith.value, 0x050b16, 0x2d6496, dl);
      mixCol(skyMat.uniforms.uHorizon.value, 0x101f30, 0xd4e2ea, dl);
      _cA.setHex(0x1d2d4e); skyMat.uniforms.uZenith.value.lerp(_cA, tw * 0.5);
      _cA.setHex(0xc9895b); skyMat.uniforms.uHorizon.value.lerp(_cA, tw * 0.72);
      skyMat.uniforms.uNadir.value.copy(skyMat.uniforms.uHorizon.value).multiplyScalar(0.55);
      skyMat.uniforms.uGlowColor.value.setHex(0xffb275);
    }
    U.fogColor.value.copy(skyMat.uniforms.uHorizon.value);
    starMat.uniforms.uOpacity.value = skyNow.starAlpha;
    const sv = Math.max(0, Math.min(1, (skyNow.sunAltDeg + 2.5) / 3.5));
    sunSprite.visible = sv > 0.01;
    if (sunSprite.visible) {
      sunSprite.position.set(skyNow.sunDir[0] * 24600, skyNow.sunDir[1] * 24600, skyNow.sunDir[2] * 24600);
      const low = Math.max(0, Math.min(1, 1 - skyNow.sunAltDeg / 10));
      mixCol(sunSprite.material.color, 0xfff7e6, 0xffb36b, low);
      sunSprite.material.opacity = sv * 0.95;
    }
  }
  function applySky(date) {
    if (!window.SKY) return;
    skyNow = window.SKY.skyState(date, obsLat, obsLon);
    const rad = 25200, src = skyNow.stars.positions, scaled = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) scaled[i] = src[i] * rad;
    starGeo.setAttribute('position', new THREE.BufferAttribute(scaled, 3));
    starGeo.setAttribute('aColor', new THREE.BufferAttribute(skyNow.stars.colors, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(skyNow.stars.sizes, 1));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(skyNow.stars.phases, 1));
    syncTerrainLight(); syncSkyPalette();
  }

  // Sharp aerial tiles.
  const PT = 48 * C, PX = Math.ceil((W - 1) / 48), PY = Math.ceil((H - 1) / 48);
  const tiles = new Map(), TL = new THREE.TextureLoader(), V4 = new THREE.Vector3();
  let tq = 0, tb = 0, PH = null;
  fetch('/photo/tiles.json').then(r => r.ok ? r.json() : null).then(j => { if (j?.lv) PH = new Set(j.lv); }).catch(() => {});
  function tileMesh(i, j, tex) {
    const w = Math.min(48, W - 1 - i * 48), h = Math.min(48, H - 1 - j * 48);
    const q = new Uint32Array(w * h * 6);
    for (let b = 0, n = 0; b < h; b++) for (let a = 0; a < w; a++) {
      const k = (j * 48 + b) * W + i * 48 + a; q.set([k, k + W, k + 1, k + 1, k + W, k + W + 1], n); n += 6;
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
  function dropTile(k, t) {
    if (t.o) { sc.remove(t.o); t.o.geometry.dispose(); t.o.material.dispose(); }
    if (t.x) t.x.dispose();
    tiles.delete(k);
  }
  function sharp(now) {
    if (now - tq < 280 || !PH || U.md.value > 3) return;
    tq = now;
    const p = cam.position, L = [], cap = phone() ? 12 : 28;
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
    const want = new Set(L.slice(0, cap).map(q => q[1] + '_' + q[2]));
    for (const [k, t] of tiles) {
      if (!want.has(k) && tiles.size > cap && !t.busy) dropTile(k, t);
    }
    for (const [, i, j] of L.slice(0, cap)) {
      const k = i + '_' + j;
      if (tb >= 4 || tiles.has(k)) continue;
      const t = { busy: 1 }; tiles.set(k, t); tb++;
      TL.load(`/photo/lv/${i - photoOffset}_${j - photoOffset}.webp`, tex => {
        tb--; t.busy = 0; tex.anisotropy = 8; t.x = tex; t.o = tileMesh(i, j, tex); sc.add(t.o);
      }, undefined, () => { tb--; t.busy = 0; });
    }
  }

  // Buildings + roofs.bin.
  let homesMesh = null;
  function blockShape(b, h) {
    let lo = 1e9; for (let i = 0; i < b.length; i += 2) lo = Math.min(lo, ht(b[i], b[i + 1]));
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
    return x < 2145 && z > -750;
  }
  function buildHomes(shp) {
    const N = shp.reduce((s, q) => s + q[0].length, 0);
    const P = new Float32Array(N), Ccol = new Float32Array(N);
    let o = 0;
    shp.forEach((q, i) => {
      const base = isWestZoneBuild(M.b[i]) ? [1.0, 0.94, 0.80] : [0.64, 0.71, 0.75];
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
  let shp = M.b.map(b => blockShape(b, 4.2)); buildHomes(shp);
  fetch('/roofs.bin').then(r => r.ok ? r.arrayBuffer() : null).then(buf => {
    if (!buf) return;
    const d = new DataView(buf); let o = 4; if (d.getUint32(0, true) !== M.b.length) return;
    const L = [0.35, 0.86, 0.37], out = [];
    for (const b of M.b) {
      const n = d.getUint16(o, true); if (!n) { o += 2; out.push(null); continue; }
      const ax = d.getUint8(o + 2), F = k => d.getFloat32(o + 4 + 4 * k, true);
      const x0 = F(0), z0 = F(1), co = Math.cos(F(2)), si = Math.sin(F(2)), cu = F(3), cv = F(4), base = F(5); o += 28;
      const Rl = [], on = new Set();
      for (let k = 0; k < n; k++, o += 7) { const q = [0, 1, 2, 3, 4, 5, 6].map(i => d.getUint8(o + i)); Rl.push(q); for (let e = 0; e < q[2]; e++) on.add(q[0] * 256 + q[1] + e); }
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
        if (!on.has(j * 256 + i - 1)) wall(A, D); if (!on.has(j * 256 + i + l)) wall(B, Cc);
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
    shp = shp.map((q, i) => out[i] || q); buildHomes(shp);
  }).catch(() => {});

  // 3D flames & drifting eastbound smoke particles.
  const MAX_FLAMES = 320, MAX_SMOKE = 260;
  function makePuffTex(inner, mid) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    gr.addColorStop(0, inner); gr.addColorStop(0.45, mid); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }
  const flamePos = new Float32Array(MAX_FLAMES * 3);
  const flameGeo = new THREE.BufferGeometry();
  flameGeo.setAttribute('position', new THREE.BufferAttribute(flamePos, 3));
  flameGeo.setDrawRange(0, 0);
  const flamePts = new THREE.Points(flameGeo, new THREE.PointsMaterial({
    map: makePuffTex('rgba(255,240,120,0.95)', 'rgba(255,95,20,0.75)'),
    size: 28, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  }));
  flamePts.frustumCulled = false; flamePts.renderOrder = 6; sc.add(flamePts);

  const smokePos = new Float32Array(MAX_SMOKE * 3);
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
  smokeGeo.setDrawRange(0, 0);
  const smokePts = new THREE.Points(smokeGeo, new THREE.PointsMaterial({
    map: makePuffTex('rgba(165,148,136,0.42)', 'rgba(92,86,82,0.20)'),
    size: 135, transparent: true, depthWrite: false
  }));
  smokePts.frustumCulled = false; smokePts.renderOrder = 7; sc.add(smokePts);

  // Sculpted 3D vehicles.
  function makeBox(cx, cy, cz, sx, sy, sz) { const g = new THREE.BoxGeometry(sx, sy, sz); g.translate(cx, cy, cz); return g; }
  function mergeGeos(geos) {
    let totalV = 0; const nonIdx = geos.map(g => { const ng = g.index ? g.toNonIndexed() : g; totalV += ng.attributes.position.count; return ng; });
    const pos = new Float32Array(totalV * 3), norm = new Float32Array(totalV * 3); let o = 0;
    for (const g of nonIdx) { pos.set(g.attributes.position.array, o); norm.set(g.attributes.normal.array, o); o += g.attributes.position.array.length; }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    return out;
  }
  const sedanBodyGeo = mergeGeos([makeBox(0, 0.72, 0, 1.9, 0.65, 4.75), makeBox(0, 1.24, -0.25, 1.66, 0.56, 2.25)]);
  const sedanTrimGeo = mergeGeos([
    makeBox(0, 1.19, -0.25, 1.72, 0.38, 1.92),
    makeBox(-0.88, 0.38, 1.38, 0.28, 0.66, 0.68), makeBox(0.88, 0.38, 1.38, 0.28, 0.66, 0.68),
    makeBox(-0.88, 0.38, -1.35, 0.28, 0.66, 0.68), makeBox(0.88, 0.38, -1.35, 0.28, 0.66, 0.68)
  ]);
  const suvBodyGeo = mergeGeos([makeBox(0, 0.88, 0, 2.08, 0.82, 5.2), makeBox(0, 1.56, -0.45, 1.88, 0.68, 3.05)]);
  const suvTrimGeo = mergeGeos([
    makeBox(0, 1.52, -0.45, 1.94, 0.44, 2.72),
    makeBox(-0.96, 0.44, 1.58, 0.32, 0.78, 0.76), makeBox(0.96, 0.44, 1.58, 0.32, 0.78, 0.76),
    makeBox(-0.96, 0.44, -1.55, 0.32, 0.78, 0.76), makeBox(0.96, 0.44, -1.55, 0.32, 0.78, 0.76)
  ]);
  const brakeGeo = mergeGeos([makeBox(-0.62, 0.88, -2.56, 0.56, 0.26, 0.24), makeBox(0.62, 0.88, -2.56, 0.56, 0.26, 0.24)]);
  const fireBodyGeo = mergeGeos([makeBox(0, 1.55, 2.85, 2.55, 2.25, 3.35), makeBox(0, 1.48, -1.75, 2.6, 2.05, 5.9)]);
  const fireWhiteGeo = mergeGeos([makeBox(0, 1.42, -0.25, 2.66, 0.34, 9.25), makeBox(0, 2.62, -1.85, 1.15, 0.18, 5.4)]);
  const fireTrimGeo = mergeGeos([
    makeBox(0, 2.05, 4.3, 2.32, 0.72, 0.55),
    makeBox(-1.24, 0.55, 2.8, 0.42, 0.95, 0.95), makeBox(1.24, 0.55, 2.8, 0.42, 0.95, 0.95),
    makeBox(-1.24, 0.55, -1.8, 0.42, 0.95, 0.95), makeBox(1.24, 0.55, -1.8, 0.42, 0.95, 0.95),
    makeBox(-1.24, 0.55, -3.1, 0.42, 0.95, 0.95), makeBox(1.24, 0.55, -3.1, 0.42, 0.95, 0.95)
  ]);
  const shWhiteGeo = mergeGeos([makeBox(0, 0.92, 0, 2.16, 0.85, 5.35), makeBox(0, 1.62, -0.35, 1.92, 0.68, 2.95)]);
  const shBlackGeo = mergeGeos([makeBox(0, 0.92, 1.82, 2.2, 0.88, 1.72), makeBox(0, 0.92, -1.82, 2.2, 0.88, 1.72), makeBox(0, 1.56, -0.35, 1.98, 0.44, 2.62)]);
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

  function makeHaloTex(rgb) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.28, `rgba(${rgb},0.95)`);
    gr.addColorStop(0.65, `rgba(${rgb},0.32)`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
  }
  const redHaloTex = makeHaloTex('255,55,48'), blueHaloTex = makeHaloTex('58,155,255');
  const emgPool = [];
  for (let i = 0; i < MAX_EMG; i++) {
    const g = new THREE.Group(); g.visible = false;
    const isFireGroup = new THREE.Group();
    isFireGroup.add(new THREE.Mesh(fireBodyGeo, new THREE.MeshLambertMaterial({ color: 0xe31d19 })));
    isFireGroup.add(new THREE.Mesh(fireWhiteGeo, new THREE.MeshLambertMaterial({ color: 0xf4f6f6 })));
    isFireGroup.add(new THREE.Mesh(fireTrimGeo, new THREE.MeshLambertMaterial({ color: 0x1a1f22 })));
    const fBarL = new THREE.Mesh(barHalfGeo, new THREE.MeshBasicMaterial({ color: 0xff221c })); fBarL.position.set(-0.5, 2.86, 3.6);
    const fBarR = new THREE.Mesh(barHalfGeo, new THREE.MeshBasicMaterial({ color: 0xffffff })); fBarR.position.set(0.5, 2.86, 3.6);
    isFireGroup.add(fBarL, fBarR);
    const shGroup = new THREE.Group();
    shGroup.add(new THREE.Mesh(shWhiteGeo, new THREE.MeshLambertMaterial({ color: 0xf2f4f5 })));
    shGroup.add(new THREE.Mesh(shBlackGeo, new THREE.MeshLambertMaterial({ color: 0x181e22 })));
    const sBarL = new THREE.Mesh(barHalfGeo, new THREE.MeshBasicMaterial({ color: 0xff221c })); sBarL.position.set(-0.46, 2.12, 0.25);
    const sBarR = new THREE.Mesh(barHalfGeo, new THREE.MeshBasicMaterial({ color: 0x2692ff })); sBarR.position.set(0.46, 2.12, 0.25);
    shGroup.add(sBarL, sBarR);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: redHaloTex, depthTest: false, transparent: true, blending: THREE.AdditiveBlending }));
    halo.position.set(0, 5.2, 0); halo.renderOrder = 8;
    g.add(isFireGroup, shGroup, halo);
    g.userData = { isFireGroup, shGroup, fBarL, fBarR, sBarL, sBarR, halo };
    emgPool.push(g); sc.add(g);
  }

  // Subtle 3D ground rings for active jam heads (no floating text popups).
  const MAX_JAMS = 6;
  const jamRings = [];
  for (let i = 0; i < MAX_JAMS; i++) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(12, 19, 28),
      new THREE.MeshBasicMaterial({ color: 0xff3830, side: THREE.DoubleSide, transparent: true, opacity: 0.55, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2; ring.visible = false; ring.renderOrder = 5;
    sc.add(ring); jamRings.push(ring);
  }
  const gateRings = [];

  function makeLabel(text, kind) {
    const k = document.createElement('canvas'), g = k.getContext('2d');
    const fs = kind === 'area' ? 30 : kind === 'hwy' ? 28 : 24;
    const F = `${kind === 'area' || kind === 'hwy' ? 700 : 600} ${fs}px -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif`;
    g.font = F;
    const w = Math.ceil(g.measureText(text).width) + 28, h = fs + 18; k.width = w; k.height = h;
    g.font = F; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 7; g.strokeStyle = 'rgba(8,18,21,0.9)'; g.lineJoin = 'round';
    g.strokeText(text, w / 2, h / 2 + 1);
    g.fillStyle = kind === 'hwy' ? '#a4e1ed' : kind === 'area' ? '#faf6e9' : '#dce8e4';
    g.fillText(text, w / 2, h / 2 + 1);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(k), sizeAttenuation: false, depthTest: false, transparent: true }));
    sp.material.map.minFilter = THREE.LinearFilter;
    sp.scale.set(0.024 * (w / h), 0.024, 1); sp.renderOrder = 7; sp.userData = { kind, text };
    return sp;
  }

  // Runtime state.
  let network = null, sim = null, fire = null;
  let running = false, speedMult = 15, lastFrame = 0, simAcc = 0, lastRoadTint = 0, lastFireTexVer = -1, lastHotspotCheck = 0;
  let lastJamSimTime = -1, lastJamFireVer = -1, lastHotspotSimTime = -1, lastHotspotFireVer = -1;
  let lastVehSimTime = -1, lastVehFireVer = -1, lastVehCamDist = -1, activeEmgCount = 0;
  let interacting = false;
  let fireDropMode = false, distMode = 'exit', forecastData = null, prevForecastData = null, forecastTimer = null, forecastRunId = 0, fireBannerTimer = null;
  let roadMesh = null, jamMesh = null, connRibbon = null;
  let activeHotspots = [];
  let hoveredEntity = null, pinnedInspect = false;
  let emgScreenBuf = [];
  const gateArms = [], signalHeads = [], labelSprites = [], vehBuf = [];
  const raycaster = new THREE.Raycaster();
  const dummy = new THREE.Object3D(); dummy.rotation.order = 'YXZ';
  const SPEED_STEPS = [1, 5, 15, 30];

  const cfg = {
    gateOpen: false, occupancyPct: 75, staggerMin: 30, carsPerHome: 1.5,
    westOpen: false, highwayJam: 'normal', emergencyMode: 'light', windMph: 8, seed: 2026
  };

  function buildRoadGeometry(edges, lift, widthOf) {
    const v = [], c = [], idx = [], edgeVertRange = [];
    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei], hw = widthOf(e) * 0.5, p = e.pts, startV = v.length / 3;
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
    const normalEdges = net.edges.filter(e => !e.isConnector);
    const { geo, edgeVertRange } = buildRoadGeometry(normalEdges, 1.0, e =>
      e.hw === 'motorway' ? 14 : e.hw === 'secondary' ? 9.5 : e.hw === 'tertiary' ? 8 : e.hw === 'motorway_link' ? 6.5 : 5.2
    );
    roadMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false }));
    roadMesh.userData = { normalEdges, edgeVertRange }; roadMesh.renderOrder = 1; sc.add(roadMesh);

    jamMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false }));
    jamMesh.renderOrder = 2.5; sc.add(jamMesh);

    const connEdges = net.edges.filter(e => e.isConnector);
    connRibbon = new THREE.Mesh(buildRoadGeometry(connEdges, 1.35, () => 7.2).geo, new THREE.MeshBasicMaterial({ color: 0xff5b52, side: THREE.DoubleSide, transparent: true, opacity: 0.94, depthWrite: false }));
    connRibbon.renderOrder = 3; sc.add(connRibbon);

    const bp = [];
    for (let i = 0; i < net.boundary.length; i += 2) bp.push(net.boundary[i], gh(net.boundary[i], net.boundary[i + 1]) + 2.2, net.boundary[i + 1]);
    const bGeo = new THREE.BufferGeometry(); bGeo.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
    const bLine = new THREE.Line(bGeo, new THREE.LineDashedMaterial({ color: 0xa4e1ed, dashSize: 28, gapSize: 18 }));
    bLine.computeLineDistances(); bLine.renderOrder = 3; sc.add(bLine);

    const postMat = new THREE.MeshLambertMaterial({ color: 0xffc83b });
    const armMat = new THREE.MeshBasicMaterial({ color: 0xff4940 });
    for (const gp of net.meta.gatePosts) {
      const [gx, gz] = gp.pos, gy = gh(gx, gz);
      const grp = new THREE.Group(); grp.position.set(gx, gy, gz);
      const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 3.8, 8), postMat); postL.position.set(0, 1.9, -4.2);
      const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 3.8, 8), postMat); postR.position.set(0, 1.9, 4.2);
      const pivot = new THREE.Group(); pivot.position.set(0, 2.3, -4.2);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.48, 8.4), armMat); arm.position.set(0, 0, 4.2);
      pivot.add(arm); grp.add(postL, postR, pivot); sc.add(grp);
      gateArms.push({ pivot, arm });

      const gRing = new THREE.Mesh(new THREE.RingGeometry(12, 20, 24), new THREE.MeshBasicMaterial({ color: 0xff473e, side: THREE.DoubleSide, transparent: true, opacity: 0.65, depthWrite: false }));
      gRing.rotation.x = -Math.PI / 2; gRing.position.set(gx, gy + 1.8, gz); gRing.renderOrder = 4;
      sc.add(gRing); gateRings.push(gRing);
    }

    const poleMat = new THREE.MeshLambertMaterial({ color: 0x2a3338 });
    for (const scInfo of net.meta.signalClusters) {
      const gy = gh(scInfo.x, scInfo.z), g = new THREE.Group(); g.position.set(scInfo.x, gy, scInfo.z);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.72, 13, 8), poleMat); mast.position.set(0, 6.5, 0);
      const armEW = new THREE.Mesh(new THREE.BoxGeometry(10, 0.5, 0.5), poleMat); armEW.position.set(0, 12.2, 0);
      const armNS = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 10), poleMat); armNS.position.set(0, 12.2, 0);
      const ewMat = new THREE.MeshBasicMaterial({ color: 0x26e37d }), nsMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 }), preMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const headEW = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 8), ewMat); headEW.position.set(4.5, 11.4, 0);
      const headEW2 = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 8), ewMat); headEW2.position.set(-4.5, 11.4, 0);
      const headNS = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), nsMat); headNS.position.set(0, 11.4, 4.5);
      const headNS2 = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), nsMat); headNS2.position.set(0, 11.4, -4.5);
      const preBulb = new THREE.Mesh(new THREE.SphereGeometry(1.3, 8, 6), preMat); preBulb.position.set(0, 14.2, 0); preBulb.visible = false;
      g.add(mast, armEW, armNS, headEW, headEW2, headNS, headNS2, preBulb); sc.add(g);
      signalHeads.push({ sigGroup: scInfo.sigGroup, x: scInfo.x, y: gy + 11.5, z: scInfo.z, ewMat, nsMat, preBulb });
    }

    for (const lb of net.labels) {
      const sp = makeLabel(lb.text, lb.kind);
      sp.position.set(lb.x, gh(lb.x, lb.z) + (lb.kind === 'area' ? 58 : 26), lb.z);
      sc.add(sp); labelSprites.push(sp);
    }
  }

  // Camera transitions & presets.
  let fl = null;
  function go(eye, tgt, ms = 1000) {
    const ey = Math.max(eye[1], gh(eye[0], eye[2]) + 30);
    fl = { a: cam.position.clone(), b: new THREE.Vector3(eye[0], ey, eye[2]), c: ct.target.clone(), d: new THREE.Vector3(...tgt), t: performance.now(), ms: calm ? 1 : ms };
  }
  function preset(name, instant = false) {
    if (!network) return;
    const p = network.meta.presets[name]; if (!p) return;
    const [tx, tz] = p.target, ty = gh(tx, tz), [ox, oy, oz] = p.eyeOffset;
    const sPhone = phone() && name === 'valley' ? 1.55 : 1;
    const eye = [tx + ox * sPhone, ty + oy * sPhone, tz + oz * sPhone];
    if (instant) { fl = null; cam.position.set(...eye); ct.target.set(tx, ty, tz); ct.update(); }
    else go(eye, [tx, ty, tz], 900);
  }

  // 6-layer ridgeline header in Map limits modal (matches watershed map).
  function drawRidges() {
    const colors = ['#91a584', '#708f79', '#53786b', '#375c55', '#254440', '#162c2c'];
    $('ridgeline').innerHTML = colors.map((fill, i) => {
      const row = Math.round(H * (0.12 + i * 0.069)) * W;
      const heights = Array.from({ length: 161 }, (_, n) => Hh[row + Math.round((W - 1) * n / 160)]);
      const low = Math.min(...heights), range = Math.max(1, Math.max(...heights) - low);
      const line = heights.map((h, n) => n * 3 + ',' + (75 + 8 * i - (h - low) / range * (31 - 2 * i)).toFixed(1)).join(' ');
      return `<polygon fill="${fill}" points="0,113 ${line} 480,113"/>`;
    }).join('');
  }
  function showLimits() {
    if (!$('ridgeline').childElementCount) drawRidges();
    $('aboutDlg').showModal();
    $('aboutDlg').scrollTop = 0;
  }

  // Live evacuation time distribution card & SVG curve.
  const fmtM = s => (s === null || s === undefined) ? '–' : `${(s / 60).toFixed(1)}m`;
  function distCurvePath(dist, maxMin, W2, H2, L, Ri, T, B) {
    if (!dist || !dist.bins || !dist.bins.length) return '';
    const n = dist.bins.length;
    const pts = dist.bins.map((y, i) => [
      L + ((i / (n - 1)) * dist.maxMin / maxMin) * (W2 - L - Ri),
      H2 - B - y * (H2 - T - B)
    ]);
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const mx = (pts[i - 1][0] + pts[i][0]) / 2;
      d += ` Q${pts[i - 1][0].toFixed(1)},${pts[i - 1][1].toFixed(1)} ${mx.toFixed(1)},${((pts[i - 1][1] + pts[i][1]) / 2).toFixed(1)}`;
    }
    const last = pts.at(-1);
    d += ` L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
    return d;
  }

  function renderDistCard() {
    if (!forecastData) return;
    const cur = distMode === 'drive' ? forecastData.driveDist : forecastData.exitDist;
    const prv = prevForecastData ? (distMode === 'drive' ? prevForecastData.driveDist : prevForecastData.exitDist) : null;
    $('stLow').textContent = fmtM(cur.low);
    $('stMed').textContent = fmtM(cur.median);
    $('stMean').textContent = fmtM(cur.mean);
    $('stP90').textContent = fmtM(cur.p90);
    $('stHigh').textContent = fmtM(cur.high);
    $('distPillSummary').textContent = cur.count ? `Med ${fmtM(cur.median)} · 90th ${fmtM(cur.p90)}` : '';

    const W2 = 300, H2 = 96, L = 10, Ri = 10, T = 18, B = 20;
    const maxMin = Math.max(15, cur.maxMin, prv ? prv.maxMin : 0);
    const Xs = m => L + (m / maxMin) * (W2 - L - Ri);
    const curve = distCurvePath(cur, maxMin, W2, H2, L, Ri, T, B);
    const endX = Xs(cur.maxMin).toFixed(1), baseY = (H2 - B).toFixed(1);
    const area = curve ? `${curve} L${endX},${baseY} L${L},${baseY} Z` : '';
    const ghost = prv ? distCurvePath(prv, maxMin, W2, H2, L, Ri, T, B) : '';
    const playX = (distMode === 'exit' && sim) ? Math.min(W2 - Ri, Xs(sim.getSummary().simTime / 60)) : null;

    let ticks = '';
    const step = maxMin <= 30 ? 10 : maxMin <= 70 ? 15 : 30;
    for (let m = 0; m <= maxMin; m += step) {
      ticks += `<text x="${Xs(m).toFixed(1)}" y="${H2 - 5}" text-anchor="${m === 0 ? 'start' : m === maxMin ? 'end' : 'middle'}" font-size="9.5" fill="#9db2ad">${m}m</text>`;
    }
    const medX = cur.median !== null ? Xs(cur.median / 60) : null;
    const meanX = cur.mean !== null ? Xs(cur.mean / 60) : null;

    $('distChart').innerHTML = `<svg viewBox="0 0 ${W2} ${H2}" role="img" aria-label="Distribution of evacuation times">
      <defs>
        <linearGradient id="dGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#a4e1ed" stop-opacity="0.46"/><stop offset="100%" stop-color="#a4e1ed" stop-opacity="0.04"/></linearGradient>
        <clipPath id="pClip"><rect x="0" y="0" width="${playX !== null ? playX.toFixed(1) : 0}" height="${H2}"/></clipPath>
      </defs>
      <line x1="${L}" x2="${W2 - Ri}" y1="${baseY}" y2="${baseY}" stroke="rgba(231,238,224,0.2)"/>
      ${ghost ? `<path d="${ghost}" fill="none" stroke="rgba(255,154,98,0.72)" stroke-width="1.5" stroke-dasharray="4 3"/>` : ''}
      ${area ? `<path d="${area}" fill="url(#dGrad)"/>` : ''}
      ${area && playX !== null && playX > L ? `<path d="${area}" fill="rgba(164,225,237,0.3)" clip-path="url(#pClip)"/>` : ''}
      ${curve ? `<path d="${curve}" fill="none" stroke="#a4e1ed" stroke-width="2.1"/>` : ''}
      ${medX !== null && meanX !== null && Math.abs(meanX - medX) < 34
        ? `<line x1="${medX.toFixed(1)}" x2="${medX.toFixed(1)}" y1="${T}" y2="${baseY}" stroke="#faf6e9" stroke-width="1.4" stroke-dasharray="2 2"/><text x="${(Math.min(medX, meanX) - 4).toFixed(1)}" y="11" text-anchor="end" font-size="9" font-weight="650" fill="#faf6e9">${medX <= meanX ? 'Med' : 'Mean'}</text><line x1="${meanX.toFixed(1)}" x2="${meanX.toFixed(1)}" y1="${T + 2}" y2="${baseY}" stroke="#ffcf5c" stroke-width="1.4"/><text x="${(Math.max(medX, meanX) + 4).toFixed(1)}" y="11" text-anchor="start" font-size="9" font-weight="650" fill="#ffcf5c">${medX <= meanX ? 'Mean' : 'Med'}</text>`
        : `${medX !== null ? `<line x1="${medX.toFixed(1)}" x2="${medX.toFixed(1)}" y1="${T}" y2="${baseY}" stroke="#faf6e9" stroke-width="1.4" stroke-dasharray="2 2"/><text x="${medX.toFixed(1)}" y="11" text-anchor="middle" font-size="9" font-weight="650" fill="#faf6e9">Med</text>` : ''}${meanX !== null ? `<line x1="${meanX.toFixed(1)}" x2="${meanX.toFixed(1)}" y1="${T + 2}" y2="${baseY}" stroke="#ffcf5c" stroke-width="1.4"/><text x="${meanX.toFixed(1)}" y="11" text-anchor="middle" font-size="9" font-weight="650" fill="#ffcf5c">Mean</text>` : ''}`}
      ${playX !== null && playX > L + 1 ? `<line x1="${playX.toFixed(1)}" x2="${playX.toFixed(1)}" y1="${T - 2}" y2="${baseY}" stroke="#ff6b2b" stroke-width="2"/>` : ''}
      ${ticks}
    </svg>`;

    const fireNote = forecastData.fireBlockedEdges > 0 ? ` · ${forecastData.fireBlockedEdges} segs cut by end` : '';
    const s = sim ? sim.getSummary() : null;
    const prog = s && s.exited > 0 ? `${s.exited}/${s.totalCars} exited` : `Forecast for ${forecastData.totalCars.toLocaleString()} cars`;
    $('distNote').textContent = `${prog}${fireNote}${ghost ? ' · dashed = prior' : ''}`;
  }

  function scheduleForecast(instant = false) {
    if (!network) return;
    if (forecastTimer) { clearTimeout(forecastTimer); forecastTimer = null; }
    const runId = ++forecastRunId;
    $('distNote').textContent = 'Updating forecast...';
    const start = () => {
      if (runId !== forecastRunId) return;
      const snap = fire && fire.isActive() ? fire.snapshot() : null;
      const runner = window.EvacSim.createForecastRunner(network, cfg, snap, gh, 18000);
      const pump = () => {
        if (runId !== forecastRunId) return;
        if (interacting) { forecastTimer = setTimeout(pump, 60); return; }
        const done = runner.step(phone() ? 5 : 10);
        if (done) {
          if (forecastData) prevForecastData = forecastData;
          forecastData = runner.getResult();
          renderDistCard();
        } else {
          forecastTimer = setTimeout(pump, 0);
        }
      };
      pump();
    };
    if (instant) {
      requestAnimationFrame(() => {
        if (runId !== forecastRunId) return;
        forecastTimer = setTimeout(start, 0);
      });
    } else {
      forecastTimer = setTimeout(start, 200);
    }
  }

  // UI Sync helpers.
  function syncPlayUI() {
    $('playBtn').setAttribute('aria-pressed', String(running));
    $('playLabel').textContent = running ? 'Pause' : 'Play';
    $('playIcon').innerHTML = running
      ? '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none"/>'
      : '<path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none"/>';
  }

  function syncSpeedUI() {
    $('speedBtn').textContent = `${speedMult}x`;
    document.querySelectorAll('.speeds button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === speedMult)));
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
    $('gateQuickBtn').setAttribute('aria-pressed', String(cfg.gateOpen));
    $('gateQuickLabel').textContent = phone() ? (cfg.gateOpen ? 'Open' : 'Gate') : (cfg.gateOpen ? 'Gate open' : 'Gate closed');
    $('gateHint').textContent = cfg.gateOpen ? 'Gate open (narrow, ~7 to 11 mph single file).' : 'Gate closed. Upper valley routes via Lucas Valley Rd.';
    const b = $('gateBadge');
    b.setAttribute('aria-pressed', String(cfg.gateOpen));
    b.textContent = phone()
      ? (cfg.gateOpen ? 'Gate · Open' : 'Gate · Closed')
      : (cfg.gateOpen ? 'Idylberry gate · Open (narrow)' : 'Idylberry gate · Closed');
    if (connRibbon) connRibbon.material.color.setHex(cfg.gateOpen ? 0x36d7a8 : 0xff5b52);
    for (const g of gateArms) g.arm.material.color.setHex(cfg.gateOpen ? 0x36d7a8 : 0xff4940);
  }

  function syncFireUI() {
    const active = fire && fire.isActive();
    $('clearFireBtn').hidden = !active;
    $('dropFireBtn').classList.toggle('hasFire', !!active);
    const p = $('fireStats');
    p.hidden = !active;
    if (active) {
      const st = fire.getStats(network.homes);
      const blk = sim ? sim.getSummary().fireBlockedEdges : 0;
      p.textContent = `${st.acresBurned} acres burned · ${blk} roads cut off · ${st.threatenedHomes} homes near fire · ${st.windMph} mph W wind`;
    }
  }

  function setFireDropMode(on) {
    fireDropMode = !!on;
    $('dropFireBtn').setAttribute('aria-pressed', String(fireDropMode));
    $('dropFireMenuBtn').setAttribute('aria-pressed', String(fireDropMode));
    $('fireBanner').hidden = !fireDropMode;
    document.body.classList.toggle('fireCursor', fireDropMode);
    if (fireDropMode) { pvo(false); lmo(false); }
  }

  const pvo = o => { $('pv').hidden = !o; $('vb').setAttribute('aria-expanded', String(o)); };
  const lmo = o => { $('lm').hidden = !o; $('ly').setAttribute('aria-expanded', String(o)); };

  function resetSim(keepRunning = false) {
    if (fire) { fire.clear(); fire.fillTexture(fireRgba); fireTex.needsUpdate = true; lastFireTexVer = fire.getVersion(); }
    sim = window.EvacSim.createSimulation(network, cfg, fire);
    running = keepRunning;
    syncPlayUI();
    simAcc = 0;
    activeHotspots = [];
    lastJamSimTime = -1; lastJamFireVer = -1; lastHotspotSimTime = -1; lastHotspotFireVer = -1;
    lastVehSimTime = -1; lastVehFireVer = -1; lastVehCamDist = -1; activeEmgCount = 0;
    updateHud(); updateOccMeta(); syncFireUI();
    scheduleForecast(true);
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
    if (sim.isDone() && running) { running = false; syncPlayUI(); }
  }

  function rebuildJamMesh(now) {
    if (!sim || !roadMesh || !jamMesh) return;
    const speeds = sim.getEdgeSpeeds();
    const fb = sim.getFireBlocked();
    const { normalEdges } = roadMesh.userData;
    const v = [], c = [], idx = [];
    const pulse = 0.78 + 0.22 * Math.sin(now * 0.006);
    for (let i = 0; i < normalEdges.length; i++) {
      const e = normalEdges[i];
      const ratio = speeds[e.id] / e.vMax;
      const isFireCut = fb[e.id] === 1;
      if (!isFireCut && ratio >= 0.58) continue;
      let r, g, b;
      if (isFireCut) { r = 1.0; g = 0.36; b = 0.06; }
      else if (ratio < 0.35) { r = 1.0 * pulse; g = 0.16; b = 0.12; }
      else { r = 1.0; g = 0.72; b = 0.14; }
      const hw = (e.hw === 'motorway' ? 11.5 : e.hw === 'secondary' ? 8.2 : 6.4);
      const p = e.pts;
      for (let k = 0; k < p.length - 2; k += 2) {
        const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
        const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
        const nx = -dz / l * hw, nz = dx / l * hw;
        const ya = gh(ax, az) + 1.48, yb = gh(bx, bz) + 1.48;
        const s = v.length / 3;
        v.push(ax + nx, ya, az + nz, ax - nx, ya, az - nz, bx + nx, yb, bz + nz, bx - nx, yb, bz - nz);
        for (let t = 0; t < 4; t++) c.push(r, g, b);
        idx.push(s, s + 1, s + 2, s + 2, s + 1, s + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    if (v.length) {
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      g.setIndex(idx);
    }
    jamMesh.geometry.dispose();
    jamMesh.geometry = g;
  }

  function updateFireParticles(now) {
    if (!fire || !fire.isActive()) {
      flameGeo.setDrawRange(0, 0); smokeGeo.setDrawRange(0, 0); return;
    }
    const pts = fire.getFrontPoints(MAX_FLAMES);
    const wind = fire.getWindMph();
    const tSec = now * 0.001;
    let nf = 0;
    for (let i = 0; i < pts.length && nf < MAX_FLAMES; i++) {
      const [fx, fz, heat] = pts[i];
      const phase = ((i * 0.618 + tSec * 1.4) % 1);
      flamePos[nf * 3] = fx + phase * wind * 0.8 + Math.sin(i * 3.1 + tSec * 5) * 3;
      flamePos[nf * 3 + 1] = gh(fx, fz) + 4 + phase * (16 + heat * 22);
      flamePos[nf * 3 + 2] = fz + Math.cos(i * 2.3 + tSec * 4) * 3;
      nf++;
    }
    flameGeo.attributes.position.needsUpdate = true;
    flameGeo.setDrawRange(0, nf);

    const sPts = fire.getFrontPoints(60);
    let ns = 0;
    for (let i = 0; i < sPts.length && ns < MAX_SMOKE; i++) {
      const [fx, fz] = sPts[i];
      for (let p = 0; p < 4 && ns < MAX_SMOKE; p++) {
        const age = ((i * 0.37 + p * 0.25 + tSec * 0.14) % 1);
        const driftX = age * wind * 48;
        const driftZ = Math.sin(i * 1.7 + p * 2.1 + tSec * 0.3) * age * 42;
        smokePos[ns * 3] = fx + driftX;
        smokePos[ns * 3 + 1] = gh(fx + Math.min(200, driftX * 0.4), fz) + 18 + age * 145;
        smokePos[ns * 3 + 2] = fz + driftZ;
        ns++;
      }
    }
    smokeGeo.attributes.position.needsUpdate = true;
    smokeGeo.setDrawRange(0, ns);
  }

  // Hover & tap inspection engine (all jam detail lives here on rollover/tap).
  function formatQueueLen(m) {
    const ft = Math.round(m * 3.28084);
    return ft >= 1320 ? `${(ft / 5280).toFixed(2)} mi` : `${ft} ft`;
  }
  function buildInspectHtml(ent) {
    if (ent.type === 'hotspot') {
      const h = ent.data;
      const cls = h.severity === 'jam' ? '' : 'slow';
      return `<h4><span>${esc(h.name)}</span><span class="badge ${cls}">${h.severity === 'jam' ? 'Heavy jam' : 'Slowdown'}</span></h4>
        <p class="cause">${esc(h.cause)}</p>
        <dl>
          <div><dt>Vehicles queued</dt><dd>${h.totalCars} (${h.stoppedCars} stopped)</dd></div>
          <div><dt>Average speed</dt><dd>${h.avgMph} mph</dd></div>
          <div><dt>Queue length</dt><dd>${formatQueueLen(h.queueMeters)}</dd></div>
          <div><dt>Longest wait</dt><dd>${(h.maxWaitSec / 60).toFixed(1)} min</dd></div>
        </dl><p class="footHint">Click to zoom in</p>`;
    }
    if (ent.type === 'edge') {
      const s = ent.data;
      const badge = s.fireBlocked ? '<span class="badge fire">Fire cut off</span>'
        : s.avgMph < 8 ? '<span class="badge">Stopped</span>'
        : '<span class="badge slow">Slow</span>';
      return `<h4><span>${esc(s.name)}</span>${badge}</h4>
        <p class="cause">${s.fireBlocked ? 'Closed by active wildfire' : s.isConnector ? 'Narrow single-file gate (~7 to 11 mph)' : 'Congested road segment'}</p>
        <dl>
          <div><dt>Vehicles on segment</dt><dd>${s.totalCars} (${s.stoppedCars} stopped)</dd></div>
          <div><dt>Average speed</dt><dd>${s.avgMph.toFixed(1)} mph</dd></div>
          <div><dt>Longest wait</dt><dd>${(s.maxWaitSec / 60).toFixed(1)} min</dd></div>
        </dl><p class="footHint">Click to zoom in</p>`;
    }
    if (ent.type === 'signal') {
      const s = ent.data;
      const st = sim.getSignalStates()[s.sigGroup];
      return `<h4><span>Stoplight</span><span class="badge ${st?.preempted ? 'emg' : 'ok'}">${st?.preempted ? 'Preempted' : 'Active'}</span></h4>
        <p class="cause">${st?.preempted ? 'Held green for approaching emergency unit' : '4-state cycle (green, yellow, all-red, red)'}</p>
        <dl>
          <div><dt>Main road (E/W)</dt><dd>${st ? st.ewState.toUpperCase() : '–'}</dd></div>
          <div><dt>Cross street (N/S)</dt><dd>${st ? st.nsState.toUpperCase() : '–'}</dd></div>
        </dl>`;
    }
    if (ent.type === 'gate') {
      const sum = sim.getSummary();
      return `<h4><span>Idylberry gate</span><span class="badge ${cfg.gateOpen ? 'ok' : ''}">${cfg.gateOpen ? 'Open' : 'Closed'}</span></h4>
        <p class="cause">Mt Lassen Dr to Huckleberry Rd past Juvenile Hall</p>
        <dl>
          <div><dt>Speed limit</dt><dd>${cfg.gateOpen ? '~7 to 11 mph single file' : 'Barricade closed'}</dd></div>
          <div><dt>Cars crossed</dt><dd>${sum.connectorCrossings}</dd></div>
          <div><dt>Avg gate speed</dt><dd>${(sum.connectorAvgMps * 2.23694).toFixed(1)} mph</dd></div>
        </dl><p class="footHint">Click badge to ${cfg.gateOpen ? 'close' : 'open'}</p>`;
    }
    if (ent.type === 'emg') {
      const v = ent.data;
      const badge = v.staged ? '<span class="badge ok">On scene</span>' : '<span class="badge emg">Inbound</span>';
      const cause = v.staged
        ? `Staged at ${esc(v.targetLabel || 'fire perimeter')}`
        : `Responding to ${esc(v.targetLabel || 'fire perimeter')}`;
      const statusRow = v.staged
        ? '<div><dt>Status</dt><dd>Holding fire perimeter</dd></div>'
        : `<div><dt>Speed</dt><dd>${(v.v * 2.23694).toFixed(1)} mph</dd></div>`;
      return `<h4><span>${v.kind === 'fire' ? 'Fire Engine' : 'Sheriff SUV'} #${v.unitNum}</span>${badge}</h4>
        <p class="cause">${cause}</p>
        <dl>
          ${statusRow}
          <div><dt>Time since dispatch</dt><dd>${(v.elapsedSec / 60).toFixed(1)} min</dd></div>
        </dl>`;
    }
    if (ent.type === 'fire') {
      const st = fire.getStats(network.homes);
      const blk = sim.getSummary().fireBlockedEdges;
      return `<h4><span>Active wildfire</span><span class="badge fire">Dry</span></h4>
        <p class="cause">${st.windMph} mph westerly wind blowing east</p>
        <dl>
          <div><dt>Acres burned</dt><dd>${st.acresBurned}</dd></div>
          <div><dt>Road segments cut</dt><dd>${blk}</dd></div>
          <div><dt>Homes near fire</dt><dd>${st.threatenedHomes}</dd></div>
        </dl>`;
    }
    return '';
  }

  function showInspect(sx, sy, ent, pinned = false) {
    const tip = $('inspectTip');
    const closeBtn = pinned ? '<button class="tipX" id="tipCloseBtn" type="button" aria-label="Close">×</button>' : '';
    tip.innerHTML = buildInspectHtml(ent).replace('</h4>', closeBtn + '</h4>');
    tip.classList.toggle('pinned', pinned);
    tip.hidden = false;
    if (pinned && $('tipCloseBtn')) $('tipCloseBtn').onclick = () => hideInspect(true);
    if (!phone()) {
      const tx = Math.max(16, Math.min(window.innerWidth - 266, sx + 16));
      const ty = Math.max(76, Math.min(window.innerHeight - 230, sy - 16));
      tip.style.left = Math.round(tx) + 'px';
      tip.style.top = Math.round(ty) + 'px';
    }
  }
  function hideInspect(force = false) {
    if (pinnedInspect && !force) return;
    pinnedInspect = false; hoveredEntity = null; $('inspectTip').hidden = true;
    document.body.classList.remove('hoverInspect');
  }

  function proj2D(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(cam);
    return { x: (v.x + 1) * 0.5 * window.innerWidth, y: (1 - v.y) * 0.5 * window.innerHeight, z: v.z };
  }
  function inspectAt(sx, sy) {
    if (!sim || !network) return null;
    for (const e of emgScreenBuf) {
      if (Math.hypot(e.sx - sx, e.sy - sy) <= 26) return { type: 'emg', data: e.v };
    }
    for (const sh of signalHeads) {
      const p = proj2D(sh.x, sh.y, sh.z);
      if (p.z < 1 && Math.hypot(p.x - sx, p.y - sy) <= 24) return { type: 'signal', data: sh };
    }
    for (const h of activeHotspots) {
      const p = proj2D(h.x, gh(h.x, h.z) + 12, h.z);
      if (p.z < 1 && Math.hypot(p.x - sx, p.y - sy) <= 34) return { type: 'hotspot', data: h };
    }
    const [gx, gz] = network.meta.connectorCenter;
    const gp = proj2D(gx, gh(gx, gz) + 8, gz);
    if (gp.z < 1 && Math.hypot(gp.x - sx, gp.y - sy) <= 28) return { type: 'gate', data: {} };

    const speeds = sim.getEdgeSpeeds(), fb = sim.getFireBlocked();
    let bestE = null, bestD = 22;
    for (const e of network.edges) {
      if (!fb[e.id] && speeds[e.id] / e.vMax >= 0.58) continue;
      const p = e.pts;
      for (let i = 0; i < p.length - 2; i += 2) {
        const a = proj2D(p[i], gh(p[i], p[i + 1]) + 1.5, p[i + 1]);
        const b = proj2D(p[i + 2], gh(p[i + 2], p[i + 3]) + 1.5, p[i + 3]);
        if (a.z > 1 || b.z > 1) continue;
        const dx = b.x - a.x, dz = b.y - a.y, l2 = dx * dx + dz * dz;
        const t = l2 > 1 ? Math.max(0, Math.min(1, ((sx - a.x) * dx + (sy - a.y) * dz) / l2)) : 0;
        const d = Math.hypot(sx - (a.x + t * dx), sy - (a.y + t * dz));
        if (d < bestD) { bestD = d; bestE = e; }
      }
    }
    if (bestE) return { type: 'edge', data: sim.getEdgeStats(bestE.id), edge: bestE };

    if (fire && fire.isActive()) {
      const rect = R.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((sx - rect.left) / rect.width) * 2 - 1, -((sy - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, cam);
      const hits = raycaster.intersectObject(terrainMesh, false);
      if (hits.length && fire.dangerAt(hits[0].point.x, hits[0].point.z) >= 0.2) {
        return { type: 'fire', data: {} };
      }
    }
    return null;
  }

  let lastHoverTs = 0;
  R.domElement.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || e.buttons || fireDropMode || pinnedInspect) return;
    const now = performance.now();
    if (now - lastHoverTs < 40) return;
    lastHoverTs = now;
    const hit = inspectAt(e.clientX, e.clientY);
    document.body.classList.toggle('hoverInspect', Boolean(hit));
    if (hit) { hoveredEntity = hit; showInspect(e.clientX, e.clientY, hit, false); }
    else hideInspect();
  });
  R.domElement.addEventListener('pointerleave', () => { if (!pinnedInspect) hideInspect(); });

  function terrainHitAt(sx, sy) {
    const rect = R.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((sx - rect.left) / rect.width) * 2 - 1,
      -((sy - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, cam);
    const hits = raycaster.intersectObject(terrainMesh, false);
    return hits.length ? hits[0].point : null;
  }
  function mobileDropPoint(sx, sy) {
    const rect = R.domElement.getBoundingClientRect();
    return [
      Math.max(Math.min(sx, rect.left + 28), sx - 46),
      Math.max(Math.min(sy, rect.top + 96), sy - 52)
    ];
  }
  function inFireBounds(pt) {
    if (!pt || !fire || !fire.bounds) return Boolean(pt);
    const b = fire.bounds;
    return pt.x >= b.x0 && pt.x < b.x0 + b.cols * b.cell && pt.z >= b.z0 && pt.z < b.z0 + b.rows * b.cell;
  }

  const activePointers = new Set();
  let pDownXY = null, multiTouch = false;
  R.domElement.addEventListener('wheel', () => { fl = null; }, { passive: true });
  R.domElement.addEventListener('touchstart', () => { interacting = true; }, { passive: true });
  for (const ev of ['touchend', 'touchcancel']) {
    R.domElement.addEventListener(ev, e => { if (e.touches.length === 0) interacting = false; }, { passive: true });
  }
  R.domElement.addEventListener('pointerdown', e => {
    fl = null;
    pvo(false);
    if (phone()) lmo(false);
    activePointers.add(e.pointerId);
    if (activePointers.size > 1 || !e.isPrimary) {
      multiTouch = true;
      pDownXY = null;
      return;
    }
    pDownXY = [e.clientX, e.clientY];
  });
  function endPointer(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) multiTouch = false;
    pDownXY = null;
  }
  R.domElement.addEventListener('pointercancel', endPointer);
  R.domElement.addEventListener('lostpointercapture', endPointer);
  window.addEventListener('blur', () => { activePointers.clear(); multiTouch = false; pDownXY = null; interacting = false; });
  R.domElement.addEventListener('pointerup', e => {
    activePointers.delete(e.pointerId);
    const wasMulti = multiTouch || activePointers.size > 0;
    if (activePointers.size === 0) multiTouch = false;
    if (wasMulti || !pDownXY || e.button) { pDownXY = null; return; }
    const moved = Math.hypot(e.clientX - pDownXY[0], e.clientY - pDownXY[1]);
    pDownXY = null;
    const slop = e.pointerType === 'touch' ? 12 : 8;
    if (moved > slop) return;
    if (fireDropMode) {
      let pt = null;
      if (phone() || e.pointerType === 'touch') {
        const [ox, oy] = mobileDropPoint(e.clientX, e.clientY);
        const offPt = terrainHitAt(ox, oy);
        if (inFireBounds(offPt)) pt = offPt;
      }
      if (!pt) pt = terrainHitAt(e.clientX, e.clientY);
      if (pt && dropFireAt(pt.x, pt.z)) setFireDropMode(false);
      return;
    }
    const hit = inspectAt(e.clientX, e.clientY);
    if (phone()) {
      if (hit) { pinnedInspect = true; showInspect(e.clientX, e.clientY, hit, true); }
      else hideInspect(true);
    } else if (hit?.type === 'hotspot') {
      const h = hit.data;
      go([h.x - 90, gh(h.x, h.z) + 250, h.z + 290], [h.x, gh(h.x, h.z), h.z], 850);
    } else if (hit?.type === 'edge' && hit.edge) {
      const p = hit.edge.pts, mi = ((p.length / 2) >> 1) * 2, ex = p[mi], ez = p[mi + 1];
      go([ex - 90, gh(ex, ez) + 240, ez + 260], [ex, gh(ex, ez), ez], 850);
    }
  });

  function dropFireAt(x, z) {
    if (!fire || !sim) return false;
    const added = fire.ignite(x, z, 48);
    if (!added) {
      if (fireBannerTimer) clearTimeout(fireBannerTimer);
      $('fireBanner').textContent = 'Click inside Lucas Valley or Marinwood to drop a fire';
      $('fireBanner').hidden = false;
      fireBannerTimer = setTimeout(() => {
        $('fireBanner').textContent = 'Click anywhere in the valley to drop a fire · Esc to cancel';
        if (!fireDropMode) $('fireBanner').hidden = true;
      }, 2500);
      return false;
    }
    fire.fillTexture(fireRgba); fireTex.needsUpdate = true; lastFireTexVer = fire.getVersion();
    updateFireParticles(performance.now());
    sim.onFireChanged();
    syncFireUI();
    if (!running) { running = true; syncPlayUI(); }
    scheduleForecast(true);
    return true;
  }

  // Main render & physics loop.
  const SIG_HEX = { green: 0x26e37d, yellow: 0xffd02b, red: 0xff3b30 };
  function updateScene(now) {
    const wantRot = cfg.gateOpen ? -1.35 : 0;
    for (const g of gateArms) g.pivot.rotation.x += (wantRot - g.pivot.rotation.x) * 0.14;
    const gPulse = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(now * 0.005));
    for (const r of gateRings) {
      r.visible = !cfg.gateOpen;
      r.material.opacity = gPulse;
      r.scale.setScalar(1 + 0.32 * (0.5 + 0.5 * Math.sin(now * 0.005)));
    }
    if (!sim) return;
    const flash = Math.floor(now / 150) % 2 === 0;

    if (fire && fire.isActive()) {
      if (fire.getVersion() !== lastFireTexVer) {
        fire.fillTexture(fireRgba); fireTex.needsUpdate = true; lastFireTexVer = fire.getVersion();
        syncFireUI();
      }
      updateFireParticles(now);
    } else {
      flameGeo.setDrawRange(0, 0); smokeGeo.setDrawRange(0, 0);
    }

    const states = sim.getSignalStates();
    for (const sh of signalHeads) {
      const st = states[sh.sigGroup]; if (!st) continue;
      sh.ewMat.color.setHex(SIG_HEX[st.ewState] || 0xff3b30);
      sh.nsMat.color.setHex(SIG_HEX[st.nsState] || 0xff3b30);
      sh.preBulb.visible = st.preempted && flash;
    }

    const simT = sim.getSummary().simTime;
    const fVer = fire ? fire.getVersion() : -1;
    if ((simT !== lastJamSimTime || fVer !== lastJamFireVer) && (now - lastRoadTint > 380 || lastJamSimTime < 0)) {
      lastRoadTint = now;
      lastJamSimTime = simT; lastJamFireVer = fVer;
      rebuildJamMesh(now);
    }

    if ((simT !== lastHotspotSimTime || fVer !== lastHotspotFireVer) && (now - lastHotspotCheck > 700 || lastHotspotSimTime < 0)) {
      lastHotspotCheck = now;
      lastHotspotSimTime = simT; lastHotspotFireVer = fVer;
      activeHotspots = sim.getHotspots();
    }

    const camDist = cam.position.distanceTo(ct.target);
    const needVehRebuild = simT !== lastVehSimTime || fVer !== lastVehFireVer || lastVehSimTime < 0 || Math.abs(camDist - lastVehCamDist) / Math.max(1, lastVehCamDist) > 0.08;
    if (needVehRebuild) {
      lastVehSimTime = simT; lastVehFireVer = fVer; lastVehCamDist = camDist;
      sim.getVehicles(vehBuf);
      emgScreenBuf = [];
      let nSed = 0, nSuv = 0, nBrk = 0, nEmg = 0;
      const camPos = cam.position;
      for (let i = 0; i < vehBuf.length; i++) {
        const v = vehBuf[i];
        const y = gh(v.x, v.z) + 1.0;
        const yf = gh(v.x + v.hx * 2.5, v.z + v.hz * 2.5), yb = gh(v.x - v.hx * 2.5, v.z - v.hz * 2.5);
        const dist = Math.hypot(camPos.x - v.x, camPos.y - y, camPos.z - v.z);
        const sScale = v.flash ? Math.max(1.25, Math.min(3.1, dist / 620)) : Math.max(1.0, Math.min(2.15, dist / 820));
        dummy.position.set(v.x, y, v.z);
        dummy.rotation.set(-Math.atan2(yf - yb, 5.0), Math.atan2(v.hx, v.hz), 0);
        dummy.scale.setScalar(sScale); dummy.updateMatrix();
        if (v.flash) {
          if (nEmg < MAX_EMG) {
            const g = emgPool[nEmg++]; g.visible = true;
            g.position.copy(dummy.position); g.rotation.copy(dummy.rotation); g.scale.setScalar(sScale);
            const u = g.userData, isFire = v.kind === 'fire';
            u.isFireGroup.visible = isFire; u.shGroup.visible = !isFire;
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
            const sp = proj2D(v.x, y + 4, v.z);
            if (sp.z < 1) emgScreenBuf.push({ sx: sp.x, sy: sp.y, v });
          }
        } else if (v.kind === 'suv' && nSuv < MAX_CIV) {
          suvBody.setMatrixAt(nSuv, dummy.matrix); suvTrim.setMatrixAt(nSuv, dummy.matrix);
          suvBody.setColorAt(nSuv, CAR_COLORS[v.colorIdx % CAR_COLORS.length]); nSuv++;
          if (v.braking && nBrk < MAX_CIV) brakeLights.setMatrixAt(nBrk++, dummy.matrix);
        } else if (nSed < MAX_CIV) {
          sedanBody.setMatrixAt(nSed, dummy.matrix); sedanTrim.setMatrixAt(nSed, dummy.matrix);
          sedanBody.setColorAt(nSed, CAR_COLORS[v.colorIdx % CAR_COLORS.length]); nSed++;
          if (v.braking && nBrk < MAX_CIV) brakeLights.setMatrixAt(nBrk++, dummy.matrix);
        }
      }
      activeEmgCount = nEmg;
      for (let i = nEmg; i < MAX_EMG; i++) emgPool[i].visible = false;
      sedanBody.count = sedanTrim.count = nSed; suvBody.count = suvTrim.count = nSuv; brakeLights.count = nBrk;
      for (const im of [sedanBody, sedanTrim, suvBody, suvTrim, brakeLights]) im.instanceMatrix.needsUpdate = true;
      if (sedanBody.instanceColor) sedanBody.instanceColor.needsUpdate = true;
      if (suvBody.instanceColor) suvBody.instanceColor.needsUpdate = true;
    } else if (activeEmgCount > 0) {
      for (let i = 0; i < activeEmgCount; i++) {
        const u = emgPool[i].userData;
        if (u.isFireGroup.visible) {
          u.fBarL.material.color.setHex(flash ? 0xff221c : 0x550808);
          u.fBarR.material.color.setHex(flash ? 0x606060 : 0xffffff);
        } else {
          u.sBarL.material.color.setHex(flash ? 0xff221c : 0x440808);
          u.sBarR.material.color.setHex(flash ? 0x0b2548 : 0x2692ff);
        }
        u.halo.material.map = flash ? redHaloTex : blueHaloTex;
      }
    }

    if (network) {
      const [gx, gz] = network.meta.connectorCenter;
      const gp = proj2D(gx, gh(gx, gz) + 12, gz);
      const b = $('gateBadge');
      const off = gp.z > 1 || gp.x < 40 || gp.x > window.innerWidth - 40 || gp.y < 60 || gp.y > window.innerHeight - 100;
      b.hidden = off;
      if (!off) { b.style.left = Math.round(gp.x) + 'px'; b.style.top = Math.round(gp.y) + 'px'; }
      for (const sp of labelSprites) sp.visible = sp.userData.kind === 'area' || sp.userData.kind === 'hwy' || cam.position.distanceTo(sp.position) < 2800;
    }

    for (let i = 0; i < MAX_JAMS; i++) {
      const ring = jamRings[i], h = activeHotspots[i];
      if (!h) { ring.visible = false; continue; }
      ring.visible = true;
      ring.position.set(h.x, gh(h.x, h.z) + 2.0, h.z);
      ring.material.color.setHex(h.severity === 'jam' ? 0xff3830 : 0xffba30);
      ring.material.opacity = h.severity === 'jam' ? 0.55 : 0.38;
      ring.scale.setScalar(1 + 0.22 * Math.sin(now * 0.005 + i));
    }
  }

  let lastDistRefresh = 0;
  function loop(now) {
    if (!lastFrame) lastFrame = now;
    const dt = Math.min(0.08, (now - lastFrame) / 1000); lastFrame = now;
    if (fl) {
      const t = Math.min(1, (now - fl.t) / fl.ms), e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      cam.position.lerpVectors(fl.a, fl.b, e); ct.target.lerpVectors(fl.c, fl.d, e);
      if (t >= 1) fl = null;
    }
    if (running && sim) {
      simAcc += dt * speedMult;
      const step = Math.min(15, simAcc);
      if (step >= 0.25) { sim.advance(step); simAcc -= step; updateHud(); }
      if (now - lastDistRefresh > 500) { lastDistRefresh = now; renderDistCard(); }
    }
    ct.update();
    const minY = gh(cam.position.x, cam.position.z) + 6;
    if (cam.position.y < minY) cam.position.y = minY;
    skyGroup.position.copy(cam.position);
    starMat.uniforms.uTime.value = now / 1000;
    sharp(now); updateScene(now);
    $('z2d').textContent = ct.getPolarAngle() > 0.15 ? '2D' : '3D';
    $('n').firstChild.style.transform = `rotate(${ct.getAzimuthalAngle()}rad)`;
    R.render(sc, cam);
    requestAnimationFrame(loop);
  }

  const fmtMin = s => s === null || s === undefined ? 'n/a' : `${(s / 60).toFixed(1)} min`;
  function openCompare() {
    if (!network) return;
    pvo(false); lmo(false);
    $('compareBtn').disabled = true; $('compareBtn').textContent = 'Running both...';
    setTimeout(() => {
      try {
        const snap = fire?.isActive() ? fire.snapshot() : null;
        renderComparison(window.EvacSim.compareScenarios(network, cfg, 18000, snap, gh));
        $('compareDlg').showModal();
      } finally {
        $('compareBtn').disabled = false; $('compareBtn').textContent = 'Compare Closed vs. Open';
      }
    }, 20);
  }
  function renderComparison(res) {
    const c = res.closed, o = res.open;
    const diff = (a, b) => (a === null || b === null) ? 'n/a' : a - b > 0 ? `-${((a - b) / 60).toFixed(1)} min` : a - b < 0 ? `+${((b - a) / 60).toFixed(1)} min` : 'Same';
    $('cmpMeta').textContent = `${cfg.occupancyPct}% occupied (~${c.totalCars.toLocaleString()} cars: ${c.upperTotal} Upper LV, ${c.lowerTotal} Lower/Marinwood) · ${cfg.staggerMin} min stagger · US-101 ${cfg.highwayJam}`;
    const emgLine = s => s.emgArrived ? `${fmtMin(s.emgAvgArrivalSec)}` : 'n/a';
    $('cmpCards').innerHTML = `
      <div class="cmpCard closed"><h4>Gate closed</h4>
        <div class="cmpRow"><span>50% cleared</span><strong>${fmtMin(c.t50)}</strong></div>
        <div class="cmpRow"><span>90% cleared</span><strong>${fmtMin(c.t90)}</strong></div>
        <div class="cmpRow"><span>Upper LV 90%</span><strong>${fmtMin(c.upperT90)}</strong></div>
        <div class="cmpRow"><span>All cleared</span><strong>${fmtMin(c.t100)}</strong></div>
        <div class="cmpRow"><span>Via Idylberry</span><strong>0</strong></div>
        <div class="cmpRow"><span>Fire avg in</span><strong>${emgLine(c)}</strong></div>
      </div>
      <div class="cmpCard open"><h4>Gate open (narrow)</h4>
        <div class="cmpRow"><span>50% cleared</span><strong>${fmtMin(o.t50)}</strong></div>
        <div class="cmpRow"><span>90% cleared</span><strong>${fmtMin(o.t90)}</strong></div>
        <div class="cmpRow"><span>Upper LV 90%</span><strong>${fmtMin(o.upperT90)}</strong></div>
        <div class="cmpRow"><span>All cleared</span><strong>${fmtMin(o.t100)}</strong></div>
        <div class="cmpRow"><span>Via Idylberry</span><strong>${o.connectorCrossings} (${(o.connectorAvgMps * 2.23694).toFixed(1)} mph)</strong></div>
        <div class="cmpRow"><span>Fire avg in</span><strong>${emgLine(o)}</strong></div>
      </div>
      <div class="cmpCard saved"><h4>Difference</h4>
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
      grid += `<line x1="${L}" x2="${W2 - Ri}" y1="${y}" y2="${y}" stroke="rgba(231,238,224,0.12)"/>`;
      grid += `<text x="${L - 6}" y="${+y + 4}" text-anchor="end" font-size="10.5" fill="#a8bcb6">${Math.round(p * 100)}%</text>`;
    }
    const maxM = Math.ceil(maxT / 60 / 15) * 15;
    for (let m = 0; m <= maxM; m += Math.max(15, Math.round(maxM / 5 / 15) * 15)) {
      if (m * 60 > maxT) break;
      grid += `<text x="${Xs(m * 60).toFixed(1)}" y="${H2 - 10}" text-anchor="middle" font-size="10.5" fill="#a8bcb6">${m}m</text>`;
    }
    $('cmpChart').innerHTML = `<svg viewBox="0 0 ${W2} ${H2}" role="img" aria-label="Clearance curve comparing closed versus open narrow gate">${grid}<path d="${pathOf(c.samples)}" fill="none" stroke="#ff695e" stroke-width="2.5" stroke-dasharray="6 4"/><path d="${pathOf(o.samples)}" fill="none" stroke="#36d7a8" stroke-width="2.5"/><g font-size="11" font-weight="600"><line x1="${W2 - 180}" x2="${W2 - 160}" y1="11" y2="11" stroke="#ff695e" stroke-width="2.5" stroke-dasharray="5 3"/><text x="${W2 - 154}" y="14.5" fill="#ffb3ad">Closed</text><line x1="${W2 - 95}" x2="${W2 - 75}" y1="11" y2="11" stroke="#36d7a8" stroke-width="2.5"/><text x="${W2 - 69}" y="14.5" fill="#a7f6dc">Open</text></g></svg>`;
  }

  function setMapStyle(style) {
    const isRelief = style === 'relief';
    U.md.value = isRelief ? 4 : 1;
    document.querySelectorAll('#ms button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.style === style)));
    for (const t of tiles.values()) if (t.o) t.o.visible = !isRelief;
    syncSkyPalette();
  }

  // Event bindings.
  $('toWaterMode').addEventListener('click', () => {
    try { sessionStorage.setItem('lvhaCam', JSON.stringify({ p: cam.position.toArray(), t: ct.target.toArray(), ts: Date.now() })); } catch {}
  });
  $('overview').onclick = () => preset('valley');
  $('vb').onclick = () => { lmo(false); pvo($('pv').hidden); };
  $('ly').onclick = () => { pvo(false); lmo($('lm').hidden); };
  $('lx').onclick = () => { lmo(false); $('ly').focus(); };

  document.addEventListener('pointerdown', e => {
    const inside = id => $(id).contains(e.target);
    if (!inside('pv') && !inside('vb')) pvo(false);
    if (!inside('lm') && !inside('ly')) lmo(false);
  }, true);

  function setGate(open) { cfg.gateOpen = !!open; syncGateUI(); if (sim) sim.setGateOpen(cfg.gateOpen); scheduleForecast(true); }
  $('gateClosed').onclick = () => setGate(false);
  $('gateOpen').onclick = () => setGate(true);
  $('gateQuickBtn').onclick = () => setGate(!cfg.gateOpen);
  $('gateBadge').onclick = () => setGate(!cfg.gateOpen);
  $('gateBadge').addEventListener('pointerenter', () => {
    if (pinnedInspect) return;
    const r = $('gateBadge').getBoundingClientRect();
    showInspect(r.left + r.width / 2, r.bottom + 14, { type: 'gate' }, false);
  });
  $('gateBadge').addEventListener('pointerleave', () => { if (!pinnedInspect) hideInspect(); });

  $('dropFireBtn').onclick = () => setFireDropMode(!fireDropMode);
  $('dropFireMenuBtn').onclick = () => setFireDropMode(!fireDropMode);
  $('clearFireBtn').onclick = () => {
    setFireDropMode(false);
    if (fire) { fire.clear(); fire.fillTexture(fireRgba); fireTex.needsUpdate = true; lastFireTexVer = fire.getVersion(); }
    if (sim) sim.onFireChanged();
    syncFireUI(); scheduleForecast(true);
  };
  $('windSlider').oninput = e => {
    cfg.windMph = Number(e.target.value);
    $('windVal').textContent = `${cfg.windMph} mph`;
    if (fire) fire.setWindMph(cfg.windMph);
    syncFireUI();
  };
  $('windSlider').onchange = () => { if (fire?.isActive()) scheduleForecast(true); };

  document.querySelectorAll('[data-emg]').forEach(btn => {
    btn.onclick = () => {
      cfg.emergencyMode = btn.dataset.emg;
      document.querySelectorAll('[data-emg]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      resetSim(running);
    };
  });
  const sendEngineNow = () => {
    if (!sim) return;
    sim.dispatchEmergency('fire');
    if (!running) { running = true; syncPlayUI(); }
    pvo(false);
  };
  $('sendFireBtn').onclick = sendEngineNow;
  $('pvSendFireBtn').onclick = sendEngineNow;

  $('distToggle').onclick = () => {
    const collapsed = $('distCard').classList.toggle('collapsed');
    $('distToggle').setAttribute('aria-expanded', String(!collapsed));
    $('distChevron').textContent = collapsed ? '+' : '−';
  };
  $('distModeExit').onclick = () => {
    distMode = 'exit'; $('distModeExit').setAttribute('aria-pressed', 'true'); $('distModeDrive').setAttribute('aria-pressed', 'false'); renderDistCard();
  };
  $('distModeDrive').onclick = () => {
    distMode = 'drive'; $('distModeExit').setAttribute('aria-pressed', 'false'); $('distModeDrive').setAttribute('aria-pressed', 'true'); renderDistCard();
  };
  $('newDrawBtn').onclick = () => { cfg.seed = (cfg.seed + 137) % 100000; resetSim(running); };
  $('distCmpBtn').onclick = openCompare;

  $('playBtn').onclick = () => {
    if (!sim) return;
    if (sim.isDone()) resetSim(true);
    else { running = !running; syncPlayUI(); }
  };
  $('resetBtn').onclick = () => resetSim(false);
  $('resetMenuBtn').onclick = () => resetSim(false);
  $('speedBtn').onclick = () => {
    const i = SPEED_STEPS.indexOf(speedMult);
    speedMult = SPEED_STEPS[(i + 1) % SPEED_STEPS.length];
    syncSpeedUI();
  };
  document.querySelectorAll('.speeds button').forEach(btn => {
    btn.onclick = () => { speedMult = Number(btn.dataset.speed); syncSpeedUI(); };
  });

  $('occSlider').oninput = e => { cfg.occupancyPct = Number(e.target.value); $('occVal').textContent = cfg.occupancyPct + '%'; updateOccMeta(); scheduleForecast(false); };
  $('occSlider').onchange = () => resetSim(running);
  $('stagSlider').oninput = e => { cfg.staggerMin = Number(e.target.value); $('stagVal').textContent = cfg.staggerMin + ' min'; scheduleForecast(false); };
  $('stagSlider').onchange = () => resetSim(running);
  $('carsSlider').oninput = e => { cfg.carsPerHome = Number(e.target.value); $('carsVal').textContent = cfg.carsPerHome.toFixed(1); updateOccMeta(); scheduleForecast(false); };
  $('carsSlider').onchange = () => resetSim(running);

  $('westClosed').onclick = () => { cfg.westOpen = false; $('westClosed').setAttribute('aria-pressed', 'true'); $('westOpen').setAttribute('aria-pressed', 'false'); if (sim) sim.setWestOpen(false); scheduleForecast(true); };
  $('westOpen').onclick = () => { cfg.westOpen = true; $('westClosed').setAttribute('aria-pressed', 'false'); $('westOpen').setAttribute('aria-pressed', 'true'); if (sim) sim.setWestOpen(true); scheduleForecast(true); };
  $('hwyNorm').onclick = () => { cfg.highwayJam = 'normal'; $('hwyNorm').setAttribute('aria-pressed', 'true'); $('hwyHeavy').setAttribute('aria-pressed', 'false'); resetSim(running); };
  $('hwyHeavy').onclick = () => { cfg.highwayJam = 'heavy'; $('hwyNorm').setAttribute('aria-pressed', 'false'); $('hwyHeavy').setAttribute('aria-pressed', 'true'); resetSim(running); };

  document.querySelectorAll('#ms button').forEach(btn => { btn.onclick = () => setMapStyle(btn.dataset.style); });
  document.querySelectorAll('#pv [data-view]').forEach(btn => { btn.onclick = () => { pvo(false); preset(btn.dataset.view); }; });

  const orb = (az, po) => {
    const l = cam.position.distanceTo(ct.target), t = ct.target;
    go([t.x + l * Math.sin(po) * Math.sin(az), t.y + l * Math.cos(po), t.z + l * Math.sin(po) * Math.cos(az)], t.toArray(), 600);
  };
  const zoom = f => {
    const v = cam.position.clone().sub(ct.target).multiplyScalar(f), l = v.length();
    if (l < ct.minDistance || l > ct.maxDistance) return;
    go(ct.target.clone().add(v).toArray(), ct.target.toArray(), 350);
  };
  $('n').onclick = () => orb(0, ct.getPolarAngle());
  $('z2d').onclick = () => orb(ct.getAzimuthalAngle(), ct.getPolarAngle() > 0.15 ? 0.01 : 1.0);
  $('zIn').onclick = () => zoom(0.6);
  $('zOut').onclick = () => zoom(1.65);

  $('compareBtn').onclick = openCompare;
  $('pvCompareBtn').onclick = openCompare;
  $('cmpClose').onclick = () => $('compareDlg').close();
  $('ab').onclick = showLimits;
  $('limitsLink').onclick = showLimits;
  $('aboutClose').onclick = () => $('aboutDlg').close();
  $('aboutOk').onclick = () => $('aboutDlg').close();
  $('aboutDlg').addEventListener('close', () => {
    $('aboutOk').textContent = 'Back to map';
    try { sessionStorage.setItem('lvhaSeenLimits', '1'); } catch {}
  });
  $('aboutDlg').onclick = e => {
    if (e.target !== $('aboutDlg')) return;
    const r = $('aboutDlg').getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) $('aboutDlg').close();
  };

  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || $('aboutDlg').open || $('compareDlg').open) return;
    if (fireDropMode) setFireDropMode(false);
    else if (pinnedInspect) hideInspect(true);
    else if (!$('pv').hidden) { pvo(false); $('vb').focus(); }
    else if (!$('lm').hidden) { lmo(false); $('ly').focus(); }
  });
  ct.addEventListener('start', () => { interacting = true; fl = null; if (!pinnedInspect) hideInspect(); });
  ct.addEventListener('end', () => { interacting = false; });
  window.addEventListener('resize', () => {
    R.setSize(window.innerWidth, window.innerHeight);
    cam.aspect = window.innerWidth / window.innerHeight;
    cam.updateProjectionMatrix();
    syncGateUI();
  });

  async function init() {
    if (phone()) {
      $('distCard').classList.add('collapsed');
      $('distToggle').setAttribute('aria-expanded', 'false');
      $('distChevron').textContent = '+';
    }
    cam.updateProjectionMatrix();
    applySky(window.SKY ? window.SKY.parseSkyTime(location.search) : new Date());
    const res = await fetch('/evac/data/network.json');
    if (!res.ok) throw new Error('Failed to load road network');
    network = await res.json();
    fire = window.EvacFire.createFireModel({ getHeight: gh, network, windMph: cfg.windMph, seed: cfg.seed });
    build3DNetwork(network);

    let fromSwitch = false, seenLimits = false;
    try {
      seenLimits = sessionStorage.getItem('lvhaSeenLimits') === '1';
      const raw = sessionStorage.getItem('lvhaCam');
      if (raw) {
        sessionStorage.removeItem('lvhaCam');
        const saved = JSON.parse(raw);
        if (saved && Array.isArray(saved.p) && Array.isArray(saved.t) && Date.now() - saved.ts < 15000) {
          cam.position.set(saved.p[0], saved.p[1], saved.p[2]);
          ct.target.set(saved.t[0], saved.t[1], saved.t[2]);
          ct.update();
          fromSwitch = true;
        }
      }
    } catch {}
    if (!fromSwitch) preset('valley', true);

    syncGateUI(); syncSpeedUI(); syncPlayUI();
    resetSim(false);
    $('loading').remove();
    if (!(fromSwitch && seenLimits)) showLimits();

    window.__evac = {
      state: () => sim && sim.getSummary(),
      signals: () => sim && sim.getSignalStates(),
      hotspots: () => activeHotspots,
      forecast: () => forecastData,
      dropFire: (x, z) => dropFireAt(x, z),
      fireActive: () => Boolean(fire && fire.isActive()),
      fireIgnitions: () => fire ? fire.getStats().ignitionPts : [],
      gh,
      cam,
      ct,
      tiles,
      staged: () => sim ? sim.getStagedEmergency() : [],
      clearFire: () => $('clearFireBtn').click(),
      inspectAt: (sx, sy) => inspectAt(sx, sy),
      proj2D,
      setGate,
      setMapStyle,
      setSky: d => applySky(d instanceof Date ? d : new Date(d)),
      openControls: () => { pvo(false); lmo(true); },
      closeControls: () => lmo(false),
      play: () => { running = true; syncPlayUI(); },
      pause: () => { running = false; syncPlayUI(); },
      advance: sec => { if (sim) { sim.advance(sec); activeHotspots = sim.getHotspots(); rebuildJamMesh(performance.now()); updateHud(); renderDistCard(); } },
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
