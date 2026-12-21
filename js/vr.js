// Rippin' Lips VR: a WebXR mode for headsets like the Meta Quest. You stand on the casting deck at real scale and
// fish with the Touch controllers: the rod is in your right hand, the left hand reels, and the game's menus float
// in front of you as panels you point at. The flat-screen game is untouched; main.js only calls in here while a
// VR session is running.
import * as THREE from 'three';

const V3 = THREE.Vector3;
const UP = new V3(0, 1, 0);

// ---------- floating panels drawn on a canvas, pointed at with the right controller ----------
class Panel {
  constructor(w, h, px = 1024) {
    this.w = w; this.h = h; this.cw = px; this.ch = Math.round(px * h / w);
    this.canvas = document.createElement('canvas'); this.canvas.width = this.cw; this.canvas.height = this.ch;
    this.g = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 4;
    const geo = new THREE.PlaneGeometry(w, h);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: true, toneMapped: false, fog: false }));
    this.mesh.renderOrder = 10; this.mesh.visible = false; this.buttons = []; this.hover = -1; this.key = '';
  }
  // spec: { title, lines: [string], buttons: [{ id, label, primary }] }
  draw(spec) {
    const key = JSON.stringify(spec) + '|' + this.hover; if (key === this.key) return; this.key = key;
    const g = this.g, W = this.cw, H = this.ch, s = W / 1024;
    g.clearRect(0, 0, W, H);
    const r = 36 * s; g.fillStyle = 'rgba(12,22,30,0.86)'; g.beginPath(); g.roundRect(4 * s, 4 * s, W - 8 * s, H - 8 * s, r); g.fill();
    g.strokeStyle = 'rgba(232,196,90,0.9)'; g.lineWidth = 4 * s; g.stroke();
    let y = 26 * s;
    if (spec.title) { g.fillStyle = '#e8c45a'; g.font = `bold ${64 * s}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(spec.title, W / 2, y); y += 84 * s; }
    g.fillStyle = '#f2f4f2'; g.font = `${40 * s}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top';
    for (const ln of spec.lines || []) { for (const part of wrap(g, ln, W - 80 * s)) { g.fillText(part, W / 2, y); y += 50 * s; } }
    this.buttons = [];
    const bs = spec.buttons || []; if (bs.length) {
      const rows = bs.length > 3 ? Math.ceil(bs.length / 2) : 1, cols = bs.length > 3 ? 2 : bs.length;
      const bw = (W - 80 * s - (cols - 1) * 24 * s) / cols, bh = 96 * s;
      const top = Math.max(y + 16 * s, H - 30 * s - rows * (bh + 18 * s));
      bs.forEach((b, i) => {
        const cx = 40 * s + (i % cols) * (bw + 24 * s), cy = top + Math.floor(i / cols) * (bh + 18 * s);
        const hov = i === this.hover;
        g.fillStyle = hov ? '#f5d76e' : b.primary ? '#e8c45a' : 'rgba(255,255,255,0.14)'; g.beginPath(); g.roundRect(cx, cy, bw, bh, 22 * s); g.fill();
        g.fillStyle = hov || b.primary ? '#1a1406' : '#ffffff'; g.font = `bold ${44 * s}px system-ui, sans-serif`; g.textBaseline = 'middle'; g.fillText(b.label, cx + bw / 2, cy + bh / 2);
        this.buttons.push({ id: b.id, x0: cx / W, y0: cy / H, x1: (cx + bw) / W, y1: (cy + bh) / H });
      });
    }
    this.tex.needsUpdate = true;
  }
  hit(uv) { if (!uv) return -1; const x = uv.x, y = 1 - uv.y; return this.buttons.findIndex((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1); }
}
function wrap(g, text, maxW) {
  const words = String(text).split(' '), out = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (g.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; }
  if (cur) out.push(cur); return out;
}

// ---------- hands: smooth gloved hands so you can see where your controllers are ----------
function makeHand(side) {
  const glove = new THREE.MeshStandardMaterial({ color: 0x3b3f35, roughness: 0.75 }), skin = new THREE.MeshStandardMaterial({ color: 0xb98a6c, roughness: 0.6 });
  const g = new THREE.Group();
  const palm = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.05, 6, 12), glove); palm.scale.set(1, 1, 0.62); palm.rotation.x = Math.PI / 2; palm.position.set(0, -0.01, 0.03); g.add(palm);
  for (let i = 0; i < 4; i++) { // fingers curled round the grip
    const f = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0095, 6, 12, Math.PI * 1.15), glove);
    f.rotation.set(0, Math.PI / 2, Math.PI * 0.55); f.position.set(side * (0.012 - i * 0.0), -0.028, 0.0 + i * 0.022 - 0.005); f.position.x = side * 0.004; g.add(f);
  }
  const th = new THREE.Mesh(new THREE.CapsuleGeometry(0.01, 0.035, 4, 8), glove); th.position.set(-side * 0.03, 0.005, -0.01); th.rotation.set(0.6, 0, -side * 0.5); g.add(th);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.04, 16, 1, true), skin); cuff.rotation.x = Math.PI / 2; cuff.position.set(0, -0.005, 0.09); g.add(cuff);
  g.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  return g;
}

export function createVR(o) {
  const { renderer, scene, boat, LAKE } = o;
  const V = { active: false, supported: false, session: null, yawOff: 0, toastT: 0, toastMsg: '', pointing: false, seated: false };
  try { V.seated = localStorage.getItem('rl_vrseated') === '1'; } catch (e) { }
  V.setSeated = (on) => { V.seated = on; try { localStorage.setItem('rl_vrseated', on ? '1' : '0'); } catch (e) { } };
  renderer.xr.setReferenceSpaceType('local-floor');
  // the rig: a dolly that rides the boat (heading only, so the view doesn't rock), with the headset camera on it
  const dolly = new THREE.Group(); dolly.name = 'vrRig'; scene.add(dolly);
  const head = new THREE.PerspectiveCamera(70, 1, 0.04, 6000); dolly.add(head);
  V.dolly = dolly; V.head = head;
  // controllers
  const ctl = [0, 1].map((i) => {
    const c = renderer.xr.getController(i), g = renderer.xr.getControllerGrip(i);
    dolly.add(c); dolly.add(g);
    const C = { c, g, side: '', gp: null, prev: [], hand: null };
    c.addEventListener('connected', (e) => {
      C.side = e.data.handedness; C.gp = e.data.gamepad || null;
      if (!C.hand) { C.hand = makeHand(C.side === 'left' ? -1 : 1); g.add(C.hand); }
      C.hand.visible = C.side === 'left';
    });
    c.addEventListener('disconnected', () => { C.side = ''; C.gp = null; });
    return C;
  });
  const hand = (side) => ctl.find((C) => C.side === side) || null;
  // pointer ray from the right controller for the panels
  const rayGeo = new THREE.BufferGeometry().setFromPoints([new V3(0, 0, 0), new V3(0, 0, -1)]);
  const ray = new THREE.Line(rayGeo, new THREE.LineBasicMaterial({ color: 0xf5d76e, transparent: true, opacity: 0.8 })); ray.scale.z = 3; ray.visible = false;
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff })); dot.visible = false; scene.add(dot);
  // comfort vignette: darkens the edges of your view while the boat is moving or turning
  const vig = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
    const gr = g.createRadialGradient(128, 128, 50, 128, 128, 128); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.55, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
    m.position.set(0, 0, -0.12); m.scale.setScalar(0.42); m.renderOrder = 999; head.add(m); return m;
  })();
  // panels: the menu/catch card in front of you, a toast line, and a wrist display on the left hand
  const main = new Panel(1.0, 0.66), toastP = new Panel(0.9, 0.14, 1024), wrist = new Panel(0.16, 0.1, 512);
  dolly.add(main.mesh); dolly.add(toastP.mesh); // panels ride with you
  main.mesh.material.depthTest = false; toastP.mesh.material.depthTest = false; toastP.mesh.renderOrder = 11;
  let mainSpec = null, mainCb = null, mainKey = '';
  V.showPanel = (key, spec, cb) => {
    if (!spec) { main.mesh.visible = false; mainSpec = null; mainKey = ''; return; }
    mainSpec = spec; mainCb = cb; main.draw(spec);
    if (key !== mainKey) { mainKey = key; V.needPlace = true; main.mesh.visible = false; } // a new menu opens in front of you, once tracking is up
  };
  // the headset reports no pose for the first frames of a session (it reads as lying on the deck), so a panel waits
  // for real tracking before it's placed; it re-centers if you look well away from it for a second
  V.needPlace = false; let awayT = 0;
  const placeMain = (dt) => {
    if (!mainSpec || (!main.mesh.visible && !V.needPlace)) return;
    const hp = head.position, tracked = hp.y > 0.5 || V.seated;
    if (!tracked) { main.mesh.visible = false; return; }
    const hd = new V3(0, 0, -1).applyQuaternion(head.quaternion); hd.y = 0; if (hd.lengthSq() < 1e-6) hd.set(0, 0, -1); hd.normalize();
    const toP = main.mesh.position.clone().sub(hp); toP.y = 0; const ang = toP.lengthSq() > 1e-6 ? hd.angleTo(toP.normalize()) : 3;
    awayT = ang > 1.1 ? awayT + dt : 0;
    if (V.needPlace || awayT > 1.0) {
      V.needPlace = false; awayT = 0;
      main.mesh.position.copy(hp).addScaledVector(hd, 1.0); main.mesh.position.y = hp.y - 0.12;
      main.mesh.rotation.set(0, Math.atan2(-hd.x, -hd.z), 0);
    }
    if (mainSpec) main.mesh.visible = true;
  };
  V.placeMain = placeMain;
  V.toast = (msg, dur = 2.5) => { V.toastMsg = msg; V.toastT = dur; toastP.draw({ lines: [msg] }); };

  // ---------- entering and leaving VR ----------
  if (navigator.xr && navigator.xr.isSessionSupported) navigator.xr.isSessionSupported('immersive-vr').then((ok) => { V.supported = !!ok; if (o.onSupport) o.onSupport(V.supported); }).catch(() => { });
  V.enter = async () => {
    if (V.session) return;
    try {
      try { renderer.xr.setFramebufferScaleFactor(o.fbScale ? o.fbScale() : 1); } catch (e) { }
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
      V.session = session;
      try { renderer.xr.setFoveation(1); } catch (e) { }
      await renderer.xr.setSession(session);
      try { renderer.xr.setFoveation(1); } catch (e) { }
      V.active = true; V.yawOff = 0;
      session.addEventListener('visibilitychange', () => { if (session.visibilityState !== 'visible' && o.onHidden) o.onHidden(); });
      session.addEventListener('end', () => { V.active = false; V.session = null; main.mesh.visible = false; toastP.mesh.visible = false; dot.visible = false; if (o.onExit) o.onExit(); });
      if (o.onEnter) o.onEnter();
    } catch (e) {
      V.session = null;
      if (o.onError) o.onError(e);
    }
  };
  V.exit = () => { if (V.session) V.session.end().catch(() => { }); };

  // ---------- per-frame input from the Touch controllers ----------
  const tip = { prev: new V3(), vel: new V3(), has: false, hist: [], lastG: -9 };
  const crank = { c: new V3(), ang: 0, init: false, rate: 0 }; V._crank = crank;
  let snapReady = true, clock = 0; const rcast = new THREE.Raycaster();
  const btn = (C, i) => !!(C && C.gp && C.gp.buttons[i] && C.gp.buttons[i].pressed);
  const val = (C, i) => (C && C.gp && C.gp.buttons[i] ? C.gp.buttons[i].value : 0);
  const ax = (C, i) => { const v = C && C.gp && C.gp.axes ? C.gp.axes[i] || 0 : 0; return Math.abs(v) < 0.15 ? 0 : v; };
  V.poll = (dt, G, rodTip) => {
    clock += dt;
    const R = hand('right'), Lh = hand('left'), ev = new Set();
    V.noCtlT = R || Lh ? 0 : (V.noCtlT || 0) + dt; if (V.noCtlT > 3 && V.noCtlT - dt <= 3) V.toast('Pick up your Touch controllers to fish. Hand tracking alone is not supported yet.', 5);
    const pr = (C, i) => { if (!C) return false; const now = btn(C, i), was = !!C.prev[i]; return now && !was; };
    // rod tip speed for gestures: the overhead cast, twitches and the hookset
    if (rodTip) {
      if (tip.has && dt > 0) { tip.vel.subVectors(rodTip, tip.prev).divideScalar(dt); }
      tip.prev.copy(rodTip); tip.has = true;
      tip.hist.push({ t: clock, v: tip.vel.clone() }); while (tip.hist.length && clock - tip.hist[0].t > 0.35) tip.hist.shift();
    }
    const rTrig = val(R, 0) > 0.5, lTrig = val(Lh, 0) > 0.5;
    const lx = ax(Lh, 2), ly = ax(Lh, 3), rx = ax(R, 2), ry = ax(R, 3);
    // snap turn on the right stick, in 30 degree steps
    if (Math.abs(rx) > 0.7) { if (snapReady) { V.yawOff -= Math.sign(rx) * Math.PI / 6; snapReady = false; V.turnFlash = 0.25; } } else if (Math.abs(rx) < 0.3) snapReady = true;
    const out = { primary: false, steer: 0, throttle: 0, trollX: 0, trollY: 0, ev };
    const m = G.mode;
    if (m === 'drive') { out.throttle = -ly + val(R, 0) - val(Lh, 0) * 0; out.steer = lx; }
    else { out.trollX = lx; out.trollY = -ly; }
    // reeling: left trigger, right stick pushed up, or turning the reel handle with your left hand in circles
    let cranking = false;
    if (Lh && R && (m === 'retrieve' || m === 'fight' || m === 'bite')) {
      const lp = Lh.g.getWorldPosition(new V3());
      if (!crank.init) { crank.c.copy(lp); crank.init = true; }
      crank.c.lerp(lp, Math.min(1, dt * 1.5));
      const off = lp.clone().sub(crank.c), rodDir = R.g.getWorldDirection(new V3()).negate();
      off.addScaledVector(rodDir, -off.dot(rodDir)); const rad = off.length();
      const ref = new V3().crossVectors(rodDir, UP).normalize(), ref2 = new V3().crossVectors(rodDir, ref);
      const a = Math.atan2(off.dot(ref2), off.dot(ref));
      let da = a - crank.ang; da = Math.atan2(Math.sin(da), Math.cos(da)); crank.ang = a;
      crank.rate += ((rad > 0.025 && rad < 0.2 ? Math.abs(da) / Math.max(dt, 1e-3) : 0) - crank.rate) * Math.min(1, dt * 6);
      cranking = crank.rate > 3.5;
    } else crank.init = false;
    if (m === 'aim' || m === 'charge') out.primary = rTrig;
    else if (m === 'flight') out.primary = rTrig;
    else if (m === 'drive') out.primary = false;
    else out.primary = lTrig || ry < -0.6 || cranking || rTrig;
    V.cranking = cranking;
    // the cast: hold the trigger, swing the rod overhead, and let go of the trigger as it comes forward
    if (m === 'charge' && R) {
      const fw = R.c.getWorldDirection(new V3()).negate(); fw.y = 0; if (fw.lengthSq() > 1e-6) G.aimYaw = Math.atan2(fw.x, fw.z);
      if (!rTrig) {
        let best = null; for (const h of tip.hist) if (!best || h.v.length() > best.length()) best = h.v;
        const sp = best ? best.length() : 0;
        G.power = Math.max(0.12, Math.min(1, (sp - 3) / 22)); // a 2 m rod tip moves fast: an easy flick lobs it, a full overhead whip sends it
        if (best && sp > 1.5) { const hv = best.clone(); hv.y = 0; if (hv.lengthSq() > 0.2) G.aimYaw = Math.atan2(hv.x, hv.z); }
        G.aimWobble = 0;
      }
    }
    if (m === 'aim' && R) { const fw = R.c.getWorldDirection(new V3()).negate(); fw.y = 0; if (fw.lengthSq() > 1e-6) G.aimYaw = Math.atan2(fw.x, fw.z); }
    // wrist flicks: a sharp lift sets the hook (or pumps him up in the fight); a snap down or sideways twitches the lure
    const sp = tip.vel.length();
    if (clock - tip.lastG > 0.3 && sp > 2.4) {
      if ((m === 'bite' || m === 'fight') && tip.vel.y > 1.6) { ev.add('hook'); tip.lastG = clock; }
      else if (m === 'retrieve') { ev.add('twitch'); tip.lastG = clock; }
    }
    // the steering side in the fight: which way the rod is held from the line
    out.rodSide = 0;
    // buttons: A sets the hook / keeps, B drives or fishes / lets go, X tackle, Y pause, stick click recast
    if (pr(R, 4)) ev.add(m === 'catch' ? 'keep' : 'hook');
    if (pr(R, 5)) ev.add(m === 'catch' ? 'release' : 'mode');
    if (pr(Lh, 4)) ev.add('vrLure');
    if (pr(Lh, 5)) ev.add('pause');
    if (pr(R, 3)) ev.add('recast');
    if (pr(Lh, 3)) ev.add('vrCam');
    // pointing at panels
    V.click = false;
    if (main.mesh.visible && R) {
      main.mesh.updateMatrixWorld(true); const o2 = R.c.getWorldPosition(new V3()), d2 = R.c.getWorldDirection(new V3()).negate();
      rcast.set(o2, d2); const hit = rcast.intersectObject(main.mesh, false)[0];
      main.mesh.updateMatrixWorld(true); const hv = hit ? main.hit(hit.uv) : -1; main.hover = hv; if (mainSpec) main.draw(mainSpec);
      ray.visible = true; if (ray.parent !== R.c) R.c.add(ray); ray.scale.z = hit ? hit.distance : 3;
      dot.visible = !!hit; if (hit) dot.position.copy(hit.point);
      if (pr(R, 0) && main.hover >= 0 && mainCb) { const id = main.buttons[main.hover].id; V.click = true; setTimeout(() => mainCb(id), 0); }
      if (pr(R, 0)) { ev.delete('hook'); ev.delete('mode'); }
      out.primary = false;
    } else { ray.visible = false; dot.visible = false; }
    for (const C of [R, Lh]) if (C && C.gp) C.prev = C.gp.buttons.map((b) => b.pressed);
    return out;
  };

  // ---------- per-frame placement ----------
  // lock the rig to the deck exactly, every frame: heading only, so the horizon never tilts under you
  V.place = (G, B) => {
    const drive = G.mode === 'drive';
    const spot = drive ? (LAKE.salt ? V.tmp.set(0.53, 0.37, -1.25) : V.tmp.set(0.55, 0.37, -1.45)) : V.tmp.set(0, 0.37, 1.85);
    if (V.seated) spot.y += 0.45; // playing sitting down: lift you to standing eye height
    boat.updateMatrixWorld(true);
    dolly.position.copy(boat.localToWorld(spot));
    dolly.rotation.set(0, B.heading + Math.PI + V.yawOff, 0);
    dolly.updateMatrixWorld(true);
  };
  V.tmp = new V3();
  V.update = (dt, G, B, info) => {
    const drive = G.mode === 'drive';
    placeMain(dt);
    // vignette from speed and turning
    let dh = B.heading - (V.prevH ?? B.heading); dh = Math.atan2(Math.sin(dh), Math.cos(dh)); V.prevH = B.heading; V.turnRate = (V.turnRate || 0) + (Math.abs(dh) / Math.max(dt, 1e-3) - (V.turnRate || 0)) * Math.min(1, dt * 5);
    const turn = V.turnRate, mv = drive ? Math.min(1, Math.abs(B.speed) / 9 + turn * 0.8) : 0;
    V.turnFlash = Math.max(0, (V.turnFlash || 0) - dt);
    vig.material.opacity += ((mv * 0.85 + (V.turnFlash > 0 ? 0.5 : 0)) - vig.material.opacity) * Math.min(1, dt * 6);
    vig.visible = vig.material.opacity > 0.01;
    // left-hand rod controls show only while fishing; right hand shows when the rod is put away
    const R = hand('right'); if (R && R.hand) R.hand.visible = true; // the glove wraps the rod handle
    // wrist display on the left hand
    const Lh = hand('left');
    if (Lh) {
      if (wrist.mesh.parent !== Lh.g) { Lh.g.add(wrist.mesh); wrist.mesh.position.set(0, 0.035, 0.07); wrist.mesh.rotation.set(-Math.PI / 2 + 0.5, 0, 0); }
      wrist.mesh.visible = true; V.wristT = (V.wristT || 0) - dt;
      if (V.wristT <= 0) { V.wristT = 0.25; wrist.draw({ lines: info.wrist || [] }); }
    }
    // toast line floats just under your view
    V.toastT -= dt;
    if (V.toastT > 0 && (head.position.y > 0.5 || V.seated)) {
      const hp = head.position, hd = new V3(0, 0, -1).applyQuaternion(head.quaternion); hd.y = 0; if (hd.lengthSq() < 1e-6) hd.set(0, 0, -1); hd.normalize();
      const want = hp.clone().addScaledVector(hd, 1.2); want.y = hp.y - 0.38;
      if (!toastP.mesh.visible) toastP.mesh.position.copy(want); else toastP.mesh.position.lerp(want, Math.min(1, dt * 3));
      toastP.mesh.rotation.set(0, Math.atan2(-hd.x, -hd.z), 0); toastP.mesh.visible = true;
    } else toastP.mesh.visible = false;
  };
  // where the rod sits in your right hand: the butt tucked behind the palm, pointing out past your fist
  V.rodPose = (base, dir) => {
    const R = hand('right'); if (!R) return false;
    R.g.updateMatrixWorld(true);
    const q = R.g.getWorldQuaternion(new THREE.Quaternion());
    dir.set(0, 0, -1).applyAxisAngle(new V3(1, 0, 0), 0.55).applyQuaternion(q).normalize();
    base.copy(R.g.getWorldPosition(new V3())).addScaledVector(dir, -0.06);
    return true;
  };
  // turn the boat's bow to wherever you're facing now
  V.recenter = () => { const e = new THREE.Euler().setFromQuaternion(head.quaternion, 'YXZ'); V.yawOff -= e.y; };
  V.leftHandPos = () => { const Lh = hand('left'); return Lh ? Lh.g.getWorldPosition(new V3()) : null; };
  // a hand's grip button, its position, and a buzz in that controller
  V.grip = (side) => { const C = hand(side); if (!C) return null; return { down: btn(C, 1) || val(C, 1) > 0.6, pos: C.g.getWorldPosition(new V3()) }; };
  V.pulse = (side, k = 0.6, ms = 60) => {
    for (const C of ctl) if (C.gp && (!side || C.side === side)) { const h = C.gp.hapticActuators && C.gp.hapticActuators[0]; try { if (h && h.pulse) h.pulse(Math.min(1, k), ms); } catch (e) { } }
  };
  // hang something on the left hand (the lure cam screen sits above the wrist display)
  V.attachLeft = (obj) => { const Lh = hand('left'); if (Lh && obj.parent !== Lh.g) Lh.g.add(obj); return !!Lh; };
  V.setHandVisible = (side, on) => { const C = hand(side); if (C && C.hand) C.hand.visible = on; };
  // the main game's camera follows the headset, so distance checks, fog and sound still work
  V.syncCamera = (camera) => {
    const xc = renderer.xr.getCamera();
    xc.matrixWorld.decompose(camera.position, camera.quaternion, new V3());
    camera.updateMatrixWorld(true);
  };
  return V;
}
