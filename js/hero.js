/* MONK OS hero — cinematic PBR energy core (Three.js r160, global build).
   Procedural PMREM environment, metallic broken-shell core, mechanical rings,
   smoked-glass panels, particles and volumetric-ish beams. Transparent
   background so the CSS AMOLED backdrop shows through. Pauses off-screen or
   when the tab is hidden; prefers-reduced-motion renders one static frame;
   without WebGL the canvas hides and the CSS fallback shows. */
(function () {
  "use strict";

  var canvas = document.getElementById("heroCanvas");
  if (!canvas) return;

  var reduced = !!(window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function fallback() { canvas.style.display = "none"; }
  if (typeof THREE === "undefined") { fallback(); return; }

  var mobile = Math.min(window.innerWidth, window.innerHeight) < 720;

  var renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance"
    });
  } catch (e) { fallback(); return; }
  if (!renderer || !renderer.getContext()) { fallback(); return; }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  if ("outputColorSpace" in renderer && THREE.SRGBColorSpace) {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !mobile;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  var scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x030308, 0.02);

  var camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);
  camera.position.set(0, 0.15, 10.5);

  /* ---------- Procedural environment (no examples modules in global build) ----------
     A tiny gradient room of coloured emissive planes, captured through
     PMREMGenerator so the metals pick up cyan / violet reflections. */
  (function buildEnvironment() {
    try {
      var env = new THREE.Scene();
      var room = new THREE.Mesh(
        new THREE.BoxGeometry(30, 30, 30),
        new THREE.MeshBasicMaterial({ color: 0x05070d, side: THREE.BackSide })
      );
      env.add(room);

      function panel(w, h, rgb, x, y, z) {
        var m = new THREE.Mesh(
          new THREE.PlaneGeometry(w, h),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]) })
        );
        m.position.set(x, y, z);
        m.lookAt(0, 0, 0);
        env.add(m);
      }
      panel(9, 4.5, [1.5, 1.9, 2.1], 6, 6, 7);      // cool white key, top-right
      panel(1.6, 9, [0.0, 1.1, 1.6], -8, 1, 3);     // cyan strip, left
      panel(7, 3.5, [0.85, 0.4, 1.9], -5, -6, -2);  // violet wash, low-left
      panel(10, 1.4, [0.7, 0.9, 1.2], 0, 9, -3);    // thin top strip for ring highlights
      panel(9, 5, [0.12, 0.16, 0.26], 0, -9, 2);    // dim floor bounce

      var pmrem = new THREE.PMREMGenerator(renderer);
      var rt = pmrem.fromScene(env, 0.05);
      scene.environment = rt.texture;
      pmrem.dispose();
      env.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    } catch (e) { /* lights alone still carry the scene */ }
  })();

  /* ---------- Materials ---------- */
  var CYAN = 0x00d9f5, VIOLET = 0x7654e8;

  var chrome = new THREE.MeshPhysicalMaterial({
    color: 0x39404e, metalness: 0.92, roughness: 0.24,
    clearcoat: 0.35, clearcoatRoughness: 0.25,
    flatShading: true, envMapIntensity: 1.3
  });
  var titanium = new THREE.MeshStandardMaterial({
    color: 0x8b94a5, metalness: 0.95, roughness: 0.32, envMapIntensity: 1.15
  });
  var darkMetal = new THREE.MeshStandardMaterial({
    color: 0x1a1f2a, metalness: 0.9, roughness: 0.38, envMapIntensity: 1.0
  });
  var shellDark = new THREE.MeshPhysicalMaterial({
    color: 0x232936, metalness: 0.9, roughness: 0.3,
    clearcoat: 0.25, clearcoatRoughness: 0.3,
    flatShading: true, envMapIntensity: 1.15
  });
  var cyanGlow = new THREE.MeshStandardMaterial({
    color: 0x02181d, emissive: CYAN, emissiveIntensity: 2.1,
    metalness: 0.2, roughness: 0.35
  });
  var violetGlow = new THREE.MeshStandardMaterial({
    color: 0x120a2a, emissive: VIOLET, emissiveIntensity: 1.8,
    metalness: 0.2, roughness: 0.35
  });
  var glass = new THREE.MeshPhysicalMaterial({
    color: 0x9fc6d8, metalness: 0, roughness: 0.12,
    transparent: true, opacity: 0.18,
    clearcoat: 1, clearcoatRoughness: 0.08, ior: 1.45,
    envMapIntensity: 1.5, side: THREE.DoubleSide, depthWrite: false
  });

  /* Soft radial sprite texture, generated — no external assets. */
  function glowTexture() {
    var c = document.createElement("canvas");
    c.width = c.height = 64;
    var g = c.getContext("2d");
    var grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.4, "rgba(255,255,255,0.45)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }
  var softTex = glowTexture();

  var rig = new THREE.Group(); // positioned/scaled by resize()
  scene.add(rig);

  /* ---------- Energy core: broken metallic shells over a glowing heart ---------- */
  // Keep a deterministic subset of icosahedron faces so the shell reads as
  // armour plates with gaps the inner light escapes through.
  function brokenShell(radius, detail, keep, seed) {
    var geo = new THREE.IcosahedronGeometry(radius, detail);
    var pos = geo.attributes.position;
    var kept = [];
    for (var i = 0; i < pos.count; i += 3) {
      var cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
      var cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
      var cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      var h = Math.sin(cx * 12.9898 + cy * 78.233 + cz * 37.719 + seed) * 43758.5453;
      if (h - Math.floor(h) < keep) {
        for (var j = 0; j < 3; j++) kept.push(pos.getX(i + j), pos.getY(i + j), pos.getZ(i + j));
      }
    }
    geo.dispose();
    var out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.Float32BufferAttribute(kept, 3));
    out.computeVertexNormals();
    return out;
  }

  var seg = mobile ? 32 : 48;
  var heartMat = new THREE.MeshStandardMaterial({
    color: 0x06121e, emissive: 0x1599c4, emissiveIntensity: 1.6,
    metalness: 0.1, roughness: 0.4, transparent: true, opacity: 0.88
  });
  var heart = new THREE.Mesh(new THREE.SphereGeometry(0.84, seg, seg * 0.75), heartMat);
  rig.add(heart);
  var heartCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.4, seg, seg * 0.75),
    new THREE.MeshStandardMaterial({
      color: 0x0a1a26, emissive: 0xbdf3ff, emissiveIntensity: 2.6,
      transparent: true, opacity: 0.92, roughness: 0.4
    })
  );
  rig.add(heartCore);

  var shellInner = new THREE.Mesh(brokenShell(1.42, mobile ? 1 : 2, 0.66, 3.7), chrome);
  shellInner.castShadow = shellInner.receiveShadow = true;
  rig.add(shellInner);

  var shellOuter = new THREE.Mesh(brokenShell(1.66, 1, 0.42, 9.1), shellDark);
  shellOuter.castShadow = shellOuter.receiveShadow = true;
  rig.add(shellOuter);

  // Equatorial band with emissive inlay lines.
  var band = new THREE.Group();
  band.rotation.set(1.32, 0, 0.28);
  var bandRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.56, 0.07, mobile ? 10 : 16, mobile ? 96 : 160), titanium);
  bandRing.castShadow = bandRing.receiveShadow = true;
  band.add(bandRing);
  [-0.085, 0.085].forEach(function (z) {
    var inlay = new THREE.Mesh(
      new THREE.TorusGeometry(1.56, 0.014, 8, mobile ? 96 : 160), cyanGlow);
    inlay.position.z = z;
    band.add(inlay);
  });
  rig.add(band);

  // Halo sprites behind the core (restrained, additive).
  function halo(color, scale, opacity, x, y, z) {
    var s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: softTex, color: color, transparent: true, opacity: opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    s.scale.set(scale, scale, 1);
    s.position.set(x, y, z);
    rig.add(s);
    return s;
  }
  halo(0x0e5a74, 7.2, 0.5, 0, 0, -1.4);
  halo(0x2c1e63, 9.5, 0.42, -0.7, -0.4, -2.0);

  /* ---------- Mechanical rings ---------- */
  var rings = [];
  var blockGeo = new THREE.BoxGeometry(0.18, 0.1, 0.12);
  var ringDefs = [
    { r: 2.35, tube: 0.055, mat: titanium,  rx: 1.18, rz: 0.32,  speed: 0.22,  blocks: 12, accent: cyanGlow },
    { r: 2.78, tube: 0.038, mat: darkMetal, rx: 1.72, rz: -0.42, speed: -0.16, blocks: 0,  accent: cyanGlow, inlay: true },
    { r: 3.18, tube: 0.07,  mat: chrome,    rx: 1.95, rz: -0.55, speed: -0.11, blocks: 8,  accent: violetGlow },
    { r: 3.55, tube: 0.026, mat: darkMetal, rx: 0.62, rz: 0.95,  speed: 0.08,  blocks: 0,  accent: violetGlow, inlay: true }
  ];
  ringDefs.forEach(function (d, idx) {
    var pivot = new THREE.Group();
    pivot.rotation.set(d.rx, 0, d.rz);
    var spinner = new THREE.Group();
    pivot.add(spinner);

    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(d.r, d.tube, mobile ? 10 : 16, mobile ? 110 : 190), d.mat);
    ring.castShadow = ring.receiveShadow = true;
    spinner.add(ring);

    if (d.inlay) { // emissive line riding on the ring's face
      var line = new THREE.Mesh(
        new THREE.TorusGeometry(d.r, 0.011, 8, mobile ? 110 : 190), d.accent);
      line.position.z = d.tube + 0.012;
      spinner.add(line);
    }
    for (var i = 0; i < d.blocks; i++) {
      var a = (i / d.blocks) * Math.PI * 2;
      var block = new THREE.Mesh(
        blockGeo, i % 4 === 0 ? d.accent : (i % 2 ? darkMetal : titanium));
      block.position.set(Math.cos(a) * d.r, Math.sin(a) * d.r, 0);
      block.rotation.z = a;
      block.castShadow = true;
      spinner.add(block);
    }
    rig.add(pivot);
    rings.push({ pivot: pivot, spinner: spinner, baseRx: d.rx, speed: d.speed, phase: idx * 1.7 });
  });

  /* ---------- Smoked-glass panels ---------- */
  var panels = [];
  var panelDefs = [
    { w: 1.15, h: 1.75, x: -3.3, y: 1.15, z: -1.3, ry: 0.5,  rx: -0.08, edge: CYAN },
    { w: 0.95, h: 1.4,  x: 3.45, y: -0.9, z: -0.9, ry: -0.55, rx: 0.1,  edge: VIOLET },
    { w: 0.8,  h: 1.15, x: 2.9,  y: 1.85, z: -1.8, ry: -0.35, rx: -0.12, edge: CYAN },
    { w: 1.3,  h: 0.85, x: -2.75, y: -1.8, z: -1.6, ry: 0.42, rx: 0.14, edge: VIOLET },
    { w: 0.62, h: 0.95, x: -3.85, y: -0.35, z: 0.4, ry: 0.72, rx: 0.05, edge: CYAN }
  ];
  if (mobile) panelDefs = panelDefs.slice(0, 3);
  panelDefs.forEach(function (d, i) {
    var geo = new THREE.PlaneGeometry(d.w, d.h);
    var panel = new THREE.Mesh(geo, glass);
    panel.position.set(d.x, d.y, d.z);
    panel.rotation.set(d.rx, d.ry, 0);
    panel.renderOrder = 3;
    var edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: d.edge, transparent: true, opacity: 0.38 })
    );
    edges.renderOrder = 4;
    panel.add(edges);
    rig.add(panel);
    panels.push({ mesh: panel, baseY: d.y, baseRy: d.ry, phase: i * 1.31 });
  });

  /* ---------- Particles ---------- */
  var pCount = mobile ? 320 : 900;
  var pPos = new Float32Array(pCount * 3);
  var pCol = new Float32Array(pCount * 3);
  var palette = [[0.55, 0.85, 1], [0.55, 0.85, 1], [0.55, 0.42, 1], [0.9, 0.95, 1]];
  for (var i = 0; i < pCount; i++) {
    var rad = 3.9 + Math.random() * 4.6;
    var th = Math.random() * Math.PI * 2;
    var ph = Math.acos(2 * Math.random() - 1);
    pPos[i * 3] = rad * Math.sin(ph) * Math.cos(th);
    pPos[i * 3 + 1] = rad * Math.sin(ph) * Math.sin(th) * 0.74;
    pPos[i * 3 + 2] = rad * Math.cos(ph) * 0.7 - 1.6;
    var c = palette[(Math.random() * palette.length) | 0];
    var dim = 0.3 + Math.random() * 0.6;
    pCol[i * 3] = c[0] * dim; pCol[i * 3 + 1] = c[1] * dim; pCol[i * 3 + 2] = c[2] * dim;
  }
  var pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3));
  var particles = new THREE.Points(pGeo, new THREE.PointsMaterial({
    size: 0.055, map: softTex, vertexColors: true, transparent: true,
    opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending,
    sizeAttenuation: true
  }));
  rig.add(particles);

  /* ---------- Volumetric-ish light beams (additive shader cones) ---------- */
  var beams = [];
  function beam(dir, length, radius, color, opacity, phase) {
    var mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uOpacity: { value: opacity }
      },
      vertexShader: [
        "varying vec2 vUv;",
        "varying vec3 vNormal;",
        "varying vec3 vView;",
        "void main() {",
        "  vUv = uv;",
        "  vec4 mv = modelViewMatrix * vec4(position, 1.0);",
        "  vNormal = normalMatrix * normal;",
        "  vView = -mv.xyz;",
        "  gl_Position = projectionMatrix * mv;",
        "}"
      ].join("\n"),
      fragmentShader: [
        "uniform vec3 uColor;",
        "uniform float uOpacity;",
        "varying vec2 vUv;",
        "varying vec3 vNormal;",
        "varying vec3 vView;",
        "void main() {",
        "  float facing = abs(dot(normalize(vNormal), normalize(vView)));",
        "  float axial = pow(vUv.y, 1.7);", // uv.y = 1 at the apex, 0 at the base
        "  float a = uOpacity * axial * pow(facing, 1.4);",
        "  gl_FragColor = vec4(uColor, a);",
        "  #include <tonemapping_fragment>",
        "  #include <colorspace_fragment>",
        "}"
      ].join("\n"),
      transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false
    });
    var mesh = new THREE.Mesh(
      new THREE.ConeGeometry(radius, length, mobile ? 20 : 36, 1, true), mat);
    var d = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
    // Cone base sits at local -Y; aim that axis outward from the core.
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), d);
    mesh.position.copy(d).multiplyScalar(length / 2 - 0.35);
    mesh.renderOrder = 2;
    rig.add(mesh);
    beams.push({ mat: mat, base: opacity, phase: phase });
  }
  beam([-0.55, 0.78, -0.25], 7.4, 1.25, CYAN, 0.24, 0);
  beam([0.62, -0.72, -0.2], 6.8, 1.1, CYAN, 0.19, 2.1);
  beam([0.78, 0.5, -0.35], 7.0, 1.15, VIOLET, 0.18, 4.2);

  /* ---------- Lights ---------- */
  scene.add(new THREE.HemisphereLight(0x2a3550, 0x050508, 0.35));

  var key = new THREE.DirectionalLight(0xdff6ff, 2.3);
  key.position.set(6, 8, 7);
  key.castShadow = !mobile;
  if (!mobile) {
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = key.shadow.camera.bottom = -6;
    key.shadow.camera.right = key.shadow.camera.top = 6;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.bias = -0.0005;
  }
  scene.add(key);
  scene.add(key.target);

  var cyanLight = new THREE.PointLight(CYAN, 30, 20, 2);
  cyanLight.position.set(-5, 2.5, 4);
  rig.add(cyanLight);

  var violetLight = new THREE.PointLight(VIOLET, 26, 20, 2);
  violetLight.position.set(4.5, -3.5, 3);
  rig.add(violetLight);

  var heartLight = new THREE.PointLight(0x35c4e8, 9, 7, 2);
  rig.add(heartLight);

  /* ---------- Pointer parallax (mouse + touch, with inertia) ---------- */
  var tx = 0, ty = 0, mx = 0, my = 0;
  if (!reduced) {
    window.addEventListener("pointermove", function (e) {
      tx = e.clientX / window.innerWidth - 0.5;
      ty = e.clientY / window.innerHeight - 0.5;
    }, { passive: true });
  }

  /* ---------- Sizing: core right on desktop, centred above copy on mobile ---------- */
  var rigBaseY = 0;
  function resize() {
    var w = canvas.clientWidth || window.innerWidth;
    var h = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,
      Math.min(w, h) < 720 ? 1.5 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    /* Monk artwork dominates centre-top; 3D core/rings surround it */
    rig.position.x = 0;
    rigBaseY = h > 900 ? 1.55 : 1.25;
    rig.scale.setScalar(w > 980 ? 1.55 : (w < 560 ? 1.02 : 1.25));
    rig.position.y = rigBaseY;
    key.target.position.set(rig.position.x, rigBaseY, 0);
    if (reduced) { // keep the single static frame correct after a resize
      camera.position.set(0, 0.15, 10.5);
      camera.lookAt(rig.position.x * 0.62, rigBaseY * 0.55, 0);
      renderer.render(scene, camera);
    }
  }
  resize();
  window.addEventListener("resize", resize, { passive: true });

  /* ---------- Animation loop ---------- */
  var visible = true, onScreen = true, raf = null, last = 0;

  function frame(t) {
    raf = requestAnimationFrame(frame);
    var dt = Math.min(0.05, last ? (t - last) / 1000 : 0.016);
    last = t;
    var time = t / 1000;

    // Frame-rate independent inertia toward the pointer target.
    var k = 1 - Math.exp(-dt * 3);
    mx += (tx - mx) * k;
    my += (ty - my) * k;

    shellInner.rotation.y += dt * 0.12;
    shellInner.rotation.x += dt * 0.04;
    shellOuter.rotation.y -= dt * 0.07;
    shellOuter.rotation.z += dt * 0.025;
    band.rotation.z += dt * 0.05;

    var pulse = Math.sin(time * 1.4);
    heart.scale.setScalar(1 + pulse * 0.035);
    heartMat.emissiveIntensity = 1.6 + pulse * 0.25;
    heartLight.intensity = 9 + pulse * 1.6;

    rings.forEach(function (r) {
      r.spinner.rotation.z += dt * r.speed;
      r.pivot.rotation.x = r.baseRx + Math.sin(time * 0.18 + r.phase) * 0.05;
    });

    panels.forEach(function (p) {
      p.mesh.position.y = p.baseY + Math.sin(time * 0.5 + p.phase) * 0.12;
      p.mesh.rotation.y = p.baseRy + Math.sin(time * 0.3 + p.phase) * 0.06;
    });

    beams.forEach(function (b) {
      b.mat.uniforms.uOpacity.value =
        b.base * (0.88 + 0.12 * Math.sin(time * 0.7 + b.phase));
    });

    particles.rotation.y += dt * 0.012;
    rig.position.y = rigBaseY + Math.sin(time * 0.55) * 0.08;

    // Slow cinematic drift plus parallax.
    camera.position.x = Math.sin(time * 0.11) * 0.35 + mx * 1.15;
    camera.position.y = 0.15 + Math.cos(time * 0.09) * 0.22 - my * 0.75;
    camera.position.z = 10.5 + Math.sin(time * 0.07) * 0.3;
    camera.lookAt(rig.position.x * 0.62, rigBaseY * 0.55, 0);

    renderer.render(scene, camera);
  }

  function start() {
    if (raf === null && visible && onScreen && !reduced) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }
  function stop() {
    if (raf !== null) { cancelAnimationFrame(raf); raf = null; }
  }

  document.addEventListener("visibilitychange", function () {
    visible = !document.hidden;
    if (visible) start(); else stop();
  });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) {
      onScreen = entries[0].isIntersecting;
      if (onScreen) start(); else stop();
    }, { threshold: 0.02 }).observe(canvas);
  }
  canvas.addEventListener("webglcontextlost", function (e) {
    e.preventDefault();
    stop();
    fallback();
  });

  if (!reduced) start(); // reduced motion already rendered its static frame in resize()
})();
