(function () {
  'use strict';

  /* ---------------------------------------------------------------- *
   *  Config & state
   * ---------------------------------------------------------------- */
  const N = 3000;
  const R = 1.6;
  const CONN = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
                [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

  const $ = id => document.getElementById(id);
  const video = $('video'), glCanvas = $('gl'), skelCanvas = $('skel'), statusEl = $('status');
  const g2d = skelCanvas.getContext('2d');

  let cameraOn = true, audioOn = true;
  let camReady = false;
  let W = window.innerWidth, H = window.innerHeight, DPR = Math.min(window.devicePixelRatio || 1, 2);

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  function setStatus(msg, warn) { statusEl.textContent = msg; statusEl.classList.toggle('warn', !!warn); }

  /* ---------------------------------------------------------------- *
   *  Three.js scene
   * ---------------------------------------------------------------- */
  const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, W / H, 0.1, 100);
  camera.position.z = 6;

  const home = new Float32Array(N * 3);
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const size = new Float32Array(N);
  const hoff = new Float32Array(N);
  const seed = new Float32Array(N);

  (function initParticles() {
    const ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i + 0.5) / N * 2;
      const r = Math.sqrt(1 - y * y);
      const phi = i * ga;
      const rr = R * (0.97 + Math.random() * 0.06);
      home[i*3]   = Math.cos(phi) * r * rr;
      home[i*3+1] = y * rr;
      home[i*3+2] = Math.sin(phi) * r * rr;
      pos[i*3] = home[i*3]; pos[i*3+1] = home[i*3+1]; pos[i*3+2] = home[i*3+2];
      size[i] = 0.26 + Math.random() * 0.28;
      hoff[i] = y * 0.5 + (Math.random() - 0.5) * 0.4;
      seed[i] = Math.random() * 1000;
    }
  })();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: { uPR: { value: DPR }, uTime: { value: 0 }, uBoost: { value: 1 } },
    vertexShader: `
      attribute vec3 aColor; attribute float aSize;
      uniform float uPR, uTime, uBoost;
      varying vec3 vColor;
      void main() {
        vColor = aColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float tw = 0.85 + 0.15 * sin(uTime * 3.0 + position.x * 9.0 + position.y * 7.0 + position.z * 5.0);
        gl_PointSize = aSize * uBoost * tw * uPR * (120.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d);
        float core = smoothstep(0.18, 0.0, d);
        a = a * a;
        gl_FragColor = vec4(vColor * (0.8 + 1.4 * core), a);
        if (gl_FragColor.a < 0.01) discard;
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });

  const points = new THREE.Points(geo, mat);
  const group = new THREE.Group();
  group.add(points);
  scene.add(group);

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(DPR);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    skelCanvas.width = Math.round(W * DPR); skelCanvas.height = Math.round(H * DPR);
    g2d.setTransform(DPR, 0, 0, DPR, 0, 0);
    mat.uniforms.uPR.value = DPR;
  }
  window.addEventListener('resize', resize);
  resize();

  /* ---------------------------------------------------------------- *
   *  Sound engine (WebAudio, all synthesized)
   * ---------------------------------------------------------------- */
  const Snd = {
    ctx: null, master: null, tone: null, toneGain: null, filt: null, osc1: null, osc2: null, noiseBuf: null,
    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const c = this.ctx = new AC();
      this.master = c.createGain();
      this.master.gain.value = audioOn ? 0.7 : 0;
      this.master.connect(c.destination);

      this.filt = c.createBiquadFilter(); this.filt.type = 'lowpass'; this.filt.frequency.value = 400; this.filt.Q.value = 6;
      this.toneGain = c.createGain(); this.toneGain.gain.value = 0;
      this.osc1 = c.createOscillator(); this.osc1.type = 'sawtooth'; this.osc1.frequency.value = 110;
      this.osc2 = c.createOscillator(); this.osc2.type = 'sine'; this.osc2.frequency.value = 220;
      this.osc1.connect(this.filt); this.osc2.connect(this.filt);
      this.filt.connect(this.toneGain); this.toneGain.connect(this.master);
      this.osc1.start(); this.osc2.start();

      const len = c.sampleRate;
      this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    },
    setEnabled(on) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(on ? 0.7 : 0, t, 0.03);
    },
    setCharge(c) {
      if (!this.ctx || !audioOn) { if (this.ctx) this.toneGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); return; }
      const t = this.ctx.currentTime;
      this.toneGain.gain.setTargetAtTime(c > 0.02 ? 0.05 + c * 0.11 : 0, t, 0.06);
      const f = 90 + c * c * 520;
      this.osc1.frequency.setTargetAtTime(f, t, 0.05);
      this.osc2.frequency.setTargetAtTime(f * 2.005, t, 0.05);
      this.filt.frequency.setTargetAtTime(250 + c * 3200, t, 0.06);
    },
    explode(s) {
      if (!this.ctx || !audioOn) return;
      const c = this.ctx, t = c.currentTime;
      // noise blast
      const n = c.createBufferSource(); n.buffer = this.noiseBuf;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.9;
      bp.frequency.setValueAtTime(5000, t); bp.frequency.exponentialRampToValueAtTime(220, t + 1.3);
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(0.55 * s, t + 0.012);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      n.connect(bp); bp.connect(ng); ng.connect(this.master); n.start(t); n.stop(t + 1.5);
      // sub thump
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.55);
      const og = c.createGain();
      og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.7 * s, t + 0.01);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      o.connect(og); og.connect(this.master); o.start(t); o.stop(t + 0.8);
    },
    reform() {
      if (!this.ctx || !audioOn) return;
      const c = this.ctx, t = c.currentTime;
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(900, t + 1.7);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 2);
    },
    settle() {
      if (!this.ctx || !audioOn) return;
      const c = this.ctx, t = c.currentTime;
      [523.25, 659.25, 783.99].forEach((f, i) => {
        const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
        const g = c.createGain(); const s = t + i * 0.07;
        g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(0.045, s + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, s + 1.1);
        o.connect(g); g.connect(this.master); o.start(s); o.stop(s + 1.2);
      });
    }
  };

  /* ---------------------------------------------------------------- *
   *  Simulation state
   * ---------------------------------------------------------------- */
  const rot = { x: 0.25, y: 0 }, rotT = { x: 0.25, y: 0 };
  let scaleCur = 1, scaleT = 1;
  let charge = 0, flash = 0;
  let phase = 'idle', explodeT = 0, reformSounded = false;
  let pinching = false, prevPinching = false;
  let twoHandsPrev = false, startDist = 1, startScale = 1;
  let time = 0;

  function resetSphere() {
    for (let i = 0; i < N * 3; i++) { pos[i] = home[i]; vel[i] = 0; }
    rot.x = rotT.x = 0.25; rot.y = rotT.y = 0;
    scaleCur = scaleT = 1;
    charge = 0; flash = 0; phase = 'idle'; explodeT = 0;
    pinching = prevPinching = false; mouse.down = false;
    Snd.setCharge(0);
  }

  function explode() {
    const c0 = charge;
    const strength = 0.45 + 0.55 * c0;
    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      let dx = home[i3] / R + (Math.random() - 0.5) * 0.9;
      let dy = home[i3+1] / R + (Math.random() - 0.5) * 0.9;
      let dz = home[i3+2] / R + (Math.random() - 0.5) * 0.9;
      const l = Math.hypot(dx, dy, dz) || 1;
      const sp = (4 + Math.random() * 9) * (0.55 + 0.75 * c0);
      vel[i3] = dx / l * sp; vel[i3+1] = dy / l * sp; vel[i3+2] = dz / l * sp;
    }
    phase = 'explode'; explodeT = 0; reformSounded = false;
    flash = 1; charge = 0;
    Snd.explode(strength);
  }

  const tmpColor = new THREE.Color();

  function stepParticles(dt) {
    let k = 12, damp = 5.5;
    if (phase === 'explode') {
      explodeT += dt;
      const r = smooth(0.45, 2.4, explodeT);
      k = 0.15 + r * 11.85;
      damp = 0.8 + r * 4.7;
      if (!reformSounded && explodeT > 0.45) { reformSounded = true; Snd.reform(); }
      if (explodeT > 2.6) { phase = 'idle'; Snd.settle(); }
    }
    const ce = charge * (2 - charge);
    const rm = 1 - 0.75 * ce;
    const jit = charge * 0.07;
    const decay = Math.exp(-damp * dt);
    for (let i = 0; i < N; i++) {
      const i3 = i * 3, s = seed[i];
      const tx = home[i3] * rm   + (jit ? Math.sin(time * 19 + s) * jit : 0);
      const ty = home[i3+1] * rm + (jit ? Math.sin(time * 17 + s * 1.3) * jit : 0);
      const tz = home[i3+2] * rm + (jit ? Math.sin(time * 21 + s * 0.7) * jit : 0);
      vel[i3]   = (vel[i3]   + (tx - pos[i3])   * k * dt) * decay;
      vel[i3+1] = (vel[i3+1] + (ty - pos[i3+1]) * k * dt) * decay;
      vel[i3+2] = (vel[i3+2] + (tz - pos[i3+2]) * k * dt) * decay;
      pos[i3]   += vel[i3] * dt;
      pos[i3+1] += vel[i3+1] * dt;
      pos[i3+2] += vel[i3+2] * dt;
    }
    geo.attributes.position.needsUpdate = true;

    // colours: cyan/blue -> magenta/white-hot with charge, orange flash on explosion
    flash *= Math.exp(-2.2 * dt);
    const cc = charge * charge;
    for (let i = 0; i < N; i++) {
      const ho = hoff[i];
      let h = 0.52 + 0.1 * ho;
      h = lerp(h, 0.87 + 0.06 * ho, ce);
      h = lerp(h, 0.07 + 0.08 * ho, flash);
      const sat = clamp(0.88 - 0.55 * cc - 0.15 * flash, 0.2, 1);
      const lit = 0.52 + 0.22 * ce + 0.2 * flash;
      tmpColor.setHSL(((h % 1) + 1) % 1, sat, lit);
      col[i*3] = tmpColor.r; col[i*3+1] = tmpColor.g; col[i*3+2] = tmpColor.b;
    }
    geo.attributes.aColor.needsUpdate = true;
    mat.uniforms.uBoost.value = 1 + charge * 0.45 + flash * 0.5;
  }

  /* ---------------------------------------------------------------- *
   *  Hand tracking
   * ---------------------------------------------------------------- */
  let latest = null, latestAt = 0, hands = null, busy = false, handsReady = false;
  const pinchState = [false, false];

  function mapPoint(lm) {
    const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
    const sc = Math.max(W / vw, H / vh);
    const dw = vw * sc, dh = vh * sc, ox = (W - dw) / 2, oy = (H - dh) / 2;
    return { x: ox + (1 - lm.x) * dw, y: oy + lm.y * dh };
  }

  function processHands() {
    const out = [];
    if (!latest || performance.now() - latestAt > 350) return out;
    const lms = latest.multiHandLandmarks || [];
    const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
    lms.forEach((lm, idx) => {
      const pts = lm.map(mapPoint);
      const d = (a, b) => Math.hypot((lm[a].x - lm[b].x) * vw, (lm[a].y - lm[b].y) * vh);
      const ratio = d(4, 8) / (d(0, 9) || 1);
      if (idx < 2) {
        if (ratio < 0.32) pinchState[idx] = true;
        else if (ratio > 0.5) pinchState[idx] = false;
      }
      let cx = 0, cy = 0;
      [0, 5, 9, 13, 17].forEach(j => { cx += pts[j].x; cy += pts[j].y; });
      out.push({ pts, ratio, pinch: !!pinchState[idx], palm: { x: cx / 5, y: cy / 5 },
                 pp: { x: (pts[4].x + pts[8].x) / 2, y: (pts[4].y + pts[8].y) / 2 } });
    });
    if (out.length < 1) { pinchState[0] = pinchState[1] = false; }
    else if (out.length < 2) { pinchState[1] = false; }
    return out;
  }

  async function trackLoop() {
    if (hands && handsReady && !busy && video.readyState >= 2) {
      busy = true;
      try { await hands.send({ image: video }); } catch (e) { /* ignore frame errors */ }
      busy = false;
    }
    requestAnimationFrame(trackLoop);
  }

  async function startHands() {
    if (typeof Hands === 'undefined') {
      setStatus('MediaPipe failed to load — mouse mode: move=rotate, hold=charge, release=explode, wheel=scale', true);
      return;
    }
    hands = new Hands({ locateFile: f => 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/' + f });
    hands.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
    hands.onResults(r => { latest = r; latestAt = performance.now(); });
    setStatus('Loading hand model…');
    try {
      await hands.initialize();
      handsReady = true;
      setStatus('Show your hand to the camera');
    } catch (e) {
      setStatus('Hand model failed to load — using mouse mode', true);
    }
  }

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false
      });
      video.srcObject = stream;
      await video.play().catch(() => {});
      camReady = true;
      startHands();
      trackLoop();
    } catch (e) {
      camReady = false;
      document.body.classList.add('cam-off');
      setStatus('Camera unavailable — mouse mode: move=rotate, hold=charge, release=explode, wheel=scale', true);
    }
  }

  /* ---------------------------------------------------------------- *
   *  Mouse fallback (used only when no hand is being tracked)
   * ---------------------------------------------------------------- */
  const mouse = { x: 0.5, y: 0.5, down: false, moved: false };
  window.addEventListener('pointermove', e => { mouse.x = e.clientX / W; mouse.y = e.clientY / H; mouse.moved = true; });
  window.addEventListener('pointerdown', e => {
    Snd.init();
    if (e.target.closest && e.target.closest('#bar')) return;
    mouse.down = true;
  });
  window.addEventListener('pointerup', () => { mouse.down = false; });
  window.addEventListener('blur', () => { mouse.down = false; });
  window.addEventListener('keydown', () => Snd.init());
  window.addEventListener('wheel', e => {
    scaleT = clamp(scaleT * Math.exp(-e.deltaY * 0.0015), 0.35, 3);
  }, { passive: true });

  /* ---------------------------------------------------------------- *
   *  Skeleton overlay (camera-off mode)
   * ---------------------------------------------------------------- */
  function drawSkeleton(hs) {
    g2d.clearRect(0, 0, W, H);
    if (cameraOn || !hs.length) return;
    hs.forEach((h, idx) => {
      const c = idx === 0 ? '90,230,255' : '255,90,220';
      g2d.lineCap = 'round'; g2d.lineJoin = 'round';
      g2d.shadowColor = 'rgba(' + c + ',1)'; g2d.shadowBlur = 14;
      g2d.strokeStyle = 'rgba(' + c + ',0.85)'; g2d.lineWidth = 1.6;
      g2d.beginPath();
      CONN.forEach(([a, b]) => { g2d.moveTo(h.pts[a].x, h.pts[a].y); g2d.lineTo(h.pts[b].x, h.pts[b].y); });
      g2d.stroke();
      g2d.lineWidth = 1.2;
      h.pts.forEach((p, j) => {
        const tip = j === 4 || j === 8 || j === 12 || j === 16 || j === 20;
        g2d.beginPath(); g2d.arc(p.x, p.y, tip ? 5 : 3, 0, Math.PI * 2);
        g2d.strokeStyle = 'rgba(' + c + ',0.95)'; g2d.stroke();
        if (tip) { g2d.fillStyle = 'rgba(' + c + ',0.25)'; g2d.fill(); }
      });
      if (h.pinch) {
        g2d.shadowColor = 'rgba(255,255,255,1)'; g2d.shadowBlur = 20;
        g2d.strokeStyle = 'rgba(255,255,255,0.95)'; g2d.lineWidth = 2.5;
        g2d.beginPath(); g2d.moveTo(h.pts[4].x, h.pts[4].y); g2d.lineTo(h.pts[8].x, h.pts[8].y); g2d.stroke();
        g2d.fillStyle = 'rgba(255,255,255,0.9)';
        g2d.beginPath(); g2d.arc(h.pp.x, h.pp.y, 6, 0, Math.PI * 2); g2d.fill();
      }
    });
    g2d.shadowBlur = 0;
  }

  /* ---------------------------------------------------------------- *
   *  Main loop
   * ---------------------------------------------------------------- */
  let last = performance.now();
  let handsSeenStatus = false;

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    time += dt;
    mat.uniforms.uTime.value = time;

    const hs = processHands();
    const nh = hs.length;
    let wantPinch = false;
    let suppress = false;

    if (nh > 0) {
      if (!handsSeenStatus) { handsSeenStatus = true; setStatus('Tracking ' + nh + (nh > 1 ? ' hands' : ' hand')); }
      if (nh >= 2) {
        // two-hand scaling
        const a = hs[0].palm, b = hs[1].palm;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        rotT.y = (mid.x / W - 0.5) * Math.PI * 2.4;
        rotT.x = (mid.y / H - 0.5) * Math.PI * 1.1;
        const dist = Math.hypot(a.x - b.x, a.y - b.y) / H;
        if (!twoHandsPrev) { startDist = Math.max(dist, 0.05); startScale = scaleT; }
        scaleT = clamp(startScale * dist / startDist, 0.35, 3);
        suppress = true;
        twoHandsPrev = true;
      } else {
        twoHandsPrev = false;
        const h = hs[0];
        rotT.y = (h.palm.x / W - 0.5) * Math.PI * 2.4;
        rotT.x = (h.palm.y / H - 0.5) * Math.PI * 1.1;
        wantPinch = h.pinch;
      }
    } else {
      twoHandsPrev = false;
      if (handsSeenStatus) { handsSeenStatus = false; setStatus(handsReady ? 'Show your hand to the camera' : statusEl.textContent, !handsReady); }
      if (mouse.moved) {
        rotT.y = (mouse.x - 0.5) * Math.PI * 2.4;
        rotT.x = (mouse.y - 0.5) * Math.PI * 1.1;
        wantPinch = mouse.down;
      } else {
        rotT.y += dt * 0.25;
        rotT.x = lerp(rotT.x, 0.25, 1 - Math.exp(-2 * dt));
      }
    }

    // pinch -> charge / release -> explode
    if (suppress) {
      pinching = false; prevPinching = false;
    } else {
      pinching = wantPinch;
      if (pinching && phase === 'explode') explodeT = Math.max(explodeT, 2.45);
      if (!pinching && prevPinching) explode();
    }
    prevPinching = pinching;

    if (pinching) charge = Math.min(1, charge + dt * 0.8);
    else if (phase !== 'explode') charge = Math.max(0, charge - dt * 3);
    Snd.setCharge(pinching ? charge : Math.max(0, charge - 0.0));

    // smooth rotation & scale
    const kr = 1 - Math.exp(-8 * dt);
    rot.x += (rotT.x - rot.x) * kr;
    rot.y += (rotT.y - rot.y) * kr;
    scaleCur += (scaleT - scaleCur) * (1 - Math.exp(-6 * dt));
    group.rotation.set(rot.x, rot.y, 0);
    const pulse = 1 + charge * 0.02 * Math.sin(time * 30);
    group.scale.setScalar(scaleCur * pulse);

    stepParticles(dt);
    renderer.render(scene, camera);
    drawSkeleton(hs);
  }

  /* ---------------------------------------------------------------- *
   *  UI wiring
   * ---------------------------------------------------------------- */
  const btnCam = $('btnCam'), btnAudio = $('btnAudio'), btnReset = $('btnReset');
  btnCam.addEventListener('click', () => {
    cameraOn = !cameraOn;
    btnCam.classList.toggle('on', cameraOn);
    document.body.classList.toggle('cam-off', !cameraOn);
    if (cameraOn) g2d.clearRect(0, 0, W, H);
  });
  btnAudio.addEventListener('click', () => {
    audioOn = !audioOn;
    btnAudio.classList.toggle('on', audioOn);
    Snd.init();
    Snd.setEnabled(audioOn);
  });
  btnReset.addEventListener('click', resetSphere);

  startCamera();
  requestAnimationFrame(frame);
})();
