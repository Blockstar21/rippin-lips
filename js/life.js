// Life around the lake: a flock of birds wheeling over the water.
import * as THREE from 'three';

export function makeBirds(scene, n = 14) {
  // one bird: slim body with two wings hinged at the shoulders (wings flap by moving their tips)
  const P = [0, 0, 0.22, 0.035, 0, -0.1, -0.035, 0, -0.1, 0, 0.02, 0.05, 0, 0, -0.25, 0.03, 0, -0.08];
  const geo = new THREE.BufferGeometry();
  const wingL = [0, 0, 0.06, -0.55, 0, -0.06, 0, 0, -0.08, -0.55, 0, -0.06, -0.95, 0, -0.16, 0, 0, -0.08];
  const wingR = wingL.map((v, i) => (i % 3 === 0 ? -v : v));
  const all = [...P, ...wingL, ...wingR];
  geo.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
  // a per-vertex weight tells the shader how far a vertex is from the shoulder (0 body, 1 wing tip)
  const w = all.map((_, i) => i).filter((i) => i % 3 === 0).map((i) => Math.min(1, Math.abs(all[i]) / 0.95));
  geo.setAttribute('flap', new THREE.Float32BufferAttribute(w, 1));
  geo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({ color: 0x1c1f22, side: THREE.DoubleSide });
  const phase = new Float32Array(n);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = { value: 0 }; mat.userData.sh = sh;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float flap; attribute float iPhase; uniform float uT;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat fl = sin(uT * 7.0 + iPhase * 6.2831) * 0.75 + 0.15; transformed.y += flap * flap * fl * 0.5;');
  };
  mat.customProgramCacheKey = () => 'birds';
  for (let i = 0; i < n; i++) phase[i] = Math.random();
  geo.setAttribute('iPhase', new THREE.InstancedBufferAttribute(phase, 1));
  const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; scene.add(im);
  const b = Array.from({ length: n }, (_, i) => ({ r: 30 + Math.random() * 40, a: Math.random() * 6.28, h: 28 + Math.random() * 22, s: (0.18 + Math.random() * 0.08) * (Math.random() < 0.5 ? 1 : 1), off: new THREE.Vector3((Math.random() - 0.5) * 14, 0, (Math.random() - 0.5) * 14), sc: 0.8 + Math.random() * 0.5 }));
  const centre = new THREE.Vector3(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  let t = 0, glide = 0;
  return {
    mesh: im,
    update(dt, anchor, light) {
      t += dt; if (mat.userData.sh) mat.userData.sh.uniforms.uT.value = t * (glide > 0 ? 0.15 : 1);
      glide -= dt; if (glide < -6 && Math.random() < dt * 0.2) glide = 3 + Math.random() * 3;
      centre.lerp(p.set(anchor.x + Math.sin(t * 0.013) * 160, 0, anchor.z + Math.cos(t * 0.011) * 160), Math.min(1, dt * 0.05));
      im.visible = light > 0.15;
      b.forEach((B, i) => {
        B.a += B.s * dt;
        const x = centre.x + Math.cos(B.a) * B.r + B.off.x, z = centre.z + Math.sin(B.a) * B.r + B.off.z, y = B.h + Math.sin(t * 0.3 + i) * 2;
        e.set(Math.sin(t * 0.7 + i) * 0.15, -B.a, -0.35); q.setFromEuler(e);
        m4.compose(p.set(x, y, z), q, s.setScalar(B.sc)); im.setMatrixAt(i, m4);
      });
      im.instanceMatrix.needsUpdate = true;
    },
  };
}

// Dragonflies hovering and darting low over the water near the boat on bright days.
export function makeDragonflies(scene, n = 7) {
  const pos = [], col = [], flap = [];
  const quad = (pts, c, f) => { for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...pts[i]); col.push(...c); flap.push(f); } };
  const body = [0.1, 0.35, 0.55], wing = [0.85, 0.9, 0.95];
  // long thin abdomen and thorax as two crossed strips
  quad([[-0.004, 0, -0.07], [0.004, 0, -0.07], [0.006, 0, 0.03], [-0.006, 0, 0.03]], body, 0);
  quad([[0, -0.004, -0.07], [0, 0.004, -0.07], [0, 0.007, 0.03], [0, -0.007, 0.03]], body, 0);
  // four wings, hinged on the thorax
  for (const z of [0.018, 0.0]) for (const sx of [-1, 1]) quad([[0, 0, z - 0.004], [sx * 0.055, 0, z - 0.008], [sx * 0.06, 0, z + 0.006], [0, 0, z + 0.006]], wing, sx);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('flap', new THREE.Float32BufferAttribute(flap, 1));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = { value: 0 }; mat.userData.sh = sh;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float flap; uniform float uT;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nif (flap != 0.0) { float a = sin(uT * 70.0 + float(gl_InstanceID)) * 0.6; float r = abs(transformed.x); transformed.y += r * sin(a); transformed.x = sign(transformed.x) * r * cos(a); }');
  };
  mat.customProgramCacheKey = () => 'dfly';
  const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; im.visible = false; im.renderOrder = 6; scene.add(im);
  const D = Array.from({ length: n }, () => ({ p: new THREE.Vector3(), to: new THREE.Vector3(), yaw: 0, wait: 0, set: false }));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(1, 1, 1), tmp = new THREE.Vector3();
  let t = 0;
  return {
    mesh: im,
    update(dt, anchor, on, waterY) {
      im.visible = on; if (!on) return;
      t += dt; if (mat.userData.sh) mat.userData.sh.uniforms.uT.value = t;
      D.forEach((d, i) => {
        if (!d.set || d.p.distanceTo(anchor) > 30) { const a = Math.random() * 6.28, r = 4 + Math.random() * 14; d.p.set(anchor.x + Math.cos(a) * r, 0.5, anchor.z + Math.sin(a) * r); d.to.copy(d.p); d.set = true; }
        d.wait -= dt;
        if (d.wait <= 0) { d.wait = 0.4 + Math.random() * 1.8; const a = Math.random() * 6.28, r = 0.6 + Math.random() * 3; d.to.set(d.p.x + Math.cos(a) * r, 0, d.p.z + Math.sin(a) * r); d.to.y = waterY(d.to.x, d.to.z) + 0.25 + Math.random() * 0.9; }
        tmp.copy(d.to).sub(d.p); const dist = tmp.length();
        if (dist > 0.02) { d.p.addScaledVector(tmp, Math.min(1, dt * 6)); if (dist > 0.08) d.yaw = Math.atan2(tmp.x, tmp.z); }
        d.p.y += Math.sin(t * 9 + i) * 0.002;
        e.set(0, d.yaw, 0); q.setFromEuler(e);
        m4.compose(d.p, q, s.setScalar(1.6)); im.setMatrixAt(i, m4);
      });
      im.instanceMatrix.needsUpdate = true;
    },
  };
}

// Schools of small baitfish that mill about underwater near the lure cam.
export function makeBaitfish(scene, schools = 3, per = 26) {
  const n = schools * per;
  // a slim fish: diamond body with a forked tail, nose toward +z
  const P = [
    0, 0, 0.05, 0, 0.012, 0, 0, -0.012, 0,   0, 0.012, 0, 0, 0, -0.035, 0, -0.012, 0,
    0, 0, 0.05, 0.004, 0, 0, 0, 0.012, 0,     0, 0, 0.05, 0, -0.012, 0, 0.004, 0, 0,
    0, 0, -0.035, 0, 0.012, -0.055, 0, 0, -0.045, 0, 0, -0.035, 0, 0, -0.045, 0, -0.012, -0.055,
  ];
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xc8d2d8, metalness: 0.8, roughness: 0.3, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = { value: 0 }; mat.userData.sh = sh;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat tl = clamp(-position.z / 0.055, 0.0, 1.0); transformed.x += sin(uT * 14.0 + float(gl_InstanceID) * 1.7 - position.z * 60.0) * 0.008 * tl;');
  };
  mat.customProgramCacheKey = () => 'bait';
  const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; im.visible = false; scene.add(im);
  const S = Array.from({ length: schools }, () => ({ c: new THREE.Vector3(), v: new THREE.Vector3(1, 0, 0), wander: Math.random() * 6.28, set: false }));
  const M = Array.from({ length: n }, () => ({ off: new THREE.Vector3((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 1.6), ph: Math.random() * 6.28, sc: 0.7 + Math.random() * 0.6, p: new THREE.Vector3(), yaw: 0 }));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), tgt = new THREE.Vector3(), d = new THREE.Vector3();
  let t = 0;
  return {
    mesh: im,
    update(dt, on, near, floorY, surfY, scare) {
      im.visible = on; if (!on) return;
      t += dt; if (mat.userData.sh) mat.userData.sh.uniforms.uT.value = t;
      S.forEach((sc, k) => {
        if (!sc.set || sc.c.distanceTo(near) > 22) { const a = Math.random() * 6.28, r = 5 + Math.random() * 10; sc.c.set(near.x + Math.cos(a) * r, 0, near.z + Math.sin(a) * r); sc.c.y = Math.min(surfY(sc.c.x, sc.c.z) - 0.6, floorY(sc.c.x, sc.c.z) + 0.8 + Math.random() * 1.5); sc.set = true; }
        sc.wander += (Math.random() - 0.5) * dt * 1.5;
        const away = scare && scare.distanceTo(sc.c) < 3 ? 1 : 0;
        d.set(Math.cos(sc.wander), 0, Math.sin(sc.wander));
        if (away) d.copy(sc.c).sub(scare).setY(0).normalize();
        sc.v.lerp(d.multiplyScalar(away ? 2.6 : 0.7), Math.min(1, dt * (away ? 4 : 0.8)));
        sc.c.addScaledVector(sc.v, dt);
        const fl = floorY(sc.c.x, sc.c.z), sf = surfY(sc.c.x, sc.c.z);
        if (sf - fl < 1.2) { sc.wander += Math.PI * 0.5; sc.c.addScaledVector(sc.v, -dt * 2); }
        sc.c.y = Math.max(fl + 0.5, Math.min(sf - 0.4, sc.c.y));
        for (let i = k * per; i < (k + 1) * per; i++) {
          const m = M[i];
          tgt.copy(sc.c).add(m.off).add(s.set(Math.sin(t * 0.9 + m.ph) * 0.3, Math.sin(t * 1.3 + m.ph) * 0.1, Math.cos(t * 0.8 + m.ph) * 0.3));
          d.copy(tgt).sub(m.p);
          if (m.p.lengthSq() === 0 || d.length() > 6) { m.p.copy(tgt); d.set(0, 0, 0); }
          m.p.addScaledVector(d, Math.min(1, dt * 2.5));
          const vx = d.x + sc.v.x * 0.6, vz = d.z + sc.v.z * 0.6;
          if (vx * vx + vz * vz > 1e-4) m.yaw = Math.atan2(vx, vz);
          e.set(-d.y * 0.6, m.yaw, 0); q.setFromEuler(e);
          m4.compose(m.p, q, s.setScalar(m.sc * 1.6)); im.setMatrixAt(i, m4);
        }
      });
      im.instanceMatrix.needsUpdate = true;
    },
  };
}

// colour a geometry with one flat colour so pieces can be merged into one mesh
function tint(g, hex) { const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); if (g.index) g = g.toNonIndexed(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k); return g; }
function merge(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0;
  for (const g of list) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); C.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); return g;
}

// Painted turtles sunning on the dry ends of laydown logs; they slide off when the boat gets close.
export function makeTurtles(scene, logs, splash) {
  const shell = new THREE.SphereGeometry(0.14, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2); shell.scale(1, 0.45, 1.25);
  const rim = new THREE.CylinderGeometry(0.145, 0.15, 0.012, 16); rim.scale(1, 1, 1.25);
  const head = new THREE.SphereGeometry(0.035, 8, 6); head.scale(1, 0.85, 1.3); head.translate(0, 0.025, 0.2);
  const parts = [tint(shell, 0x2c3220), tint(rim, 0x9a6a2a), tint(head, 0x2a3020)];
  for (const [x, z] of [[0.11, 0.11], [-0.11, 0.11], [0.1, -0.12], [-0.1, -0.12]]) { const f = new THREE.SphereGeometry(0.03, 6, 4); f.scale(1.4, 0.4, 0.9); f.translate(x, 0.0, z); parts.push(tint(f, 0x2a3020)); }
  const tail = new THREE.ConeGeometry(0.015, 0.06, 5); tail.rotateX(-Math.PI / 2); tail.translate(0, 0.005, -0.2); parts.push(tint(tail, 0x2a3020));
  const geo = merge(parts);
  const spots = [];
  for (const L of logs) {
    for (let k = 0; k < 3; k++) {
      const t = 0.1 + Math.random() * 0.5, y = L.y0 + (L.y1 - L.y0) * t;
      if (y < -0.12 || y > 0.35 || Math.random() < 0.45) continue;
      const x = L.x0 + (L.x1 - L.x0) * t, z = L.z0 + (L.z1 - L.z0) * t;
      spots.push({ x, y: y + 0.27, z, yaw: Math.atan2(L.x1 - L.x0, L.z1 - L.z0) + (Math.random() < 0.5 ? 0 : Math.PI) + (Math.random() - 0.5) * 0.6, s: 0.8 + Math.random() * 0.5, gone: 0 });
    }
  }
  const n = Math.max(1, spots.length);
  const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.0 }), n);
  im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; im.count = spots.length; scene.add(im);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const place = (T, i) => { e.set(0, T.yaw, 0); q.setFromEuler(e); m4.compose(p.set(T.x, T.y, T.z), q, s.setScalar(T.gone > 0 ? 0.0001 : T.s)); im.setMatrixAt(i, m4); };
  spots.forEach(place); im.instanceMatrix.needsUpdate = true;
  return {
    mesh: im,
    update(dt, boat) {
      let dirty = false;
      spots.forEach((T, i) => {
        const d = Math.hypot(T.x - boat.x, T.z - boat.z);
        if (T.gone <= 0 && d < 16) { T.gone = 40 + Math.random() * 40; splash(p.set(T.x, 0, T.z), 0.12, d < 30); dirty = true; place(T, i); }
        else if (T.gone > 0) { T.gone -= dt; if (T.gone <= 0 && d > 45) { dirty = true; place(T, i); } else if (T.gone <= 0) T.gone = 5; }
      });
      if (dirty) im.instanceMatrix.needsUpdate = true;
    },
  };
}

// A great blue heron stalking the shallows; it lifts off and flaps away when the boat comes near.
export function makeHeron(scene, spots, waterY) {
  const body = new THREE.SphereGeometry(0.16, 12, 8); body.scale(0.8, 0.85, 1.6); body.translate(0, 0.95, 0);
  const neck = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, 1.0, 0.18), new THREE.Vector3(0, 1.22, 0.24), new THREE.Vector3(0, 1.3, 0.16), new THREE.Vector3(0, 1.42, 0.24)]), 10, 0.035, 6);
  const head = new THREE.SphereGeometry(0.05, 8, 6); head.scale(0.9, 0.9, 1.2); head.translate(0, 1.44, 0.27);
  const beak = new THREE.ConeGeometry(0.018, 0.17, 6); beak.rotateX(Math.PI / 2); beak.translate(0, 1.43, 0.39);
  const crest = new THREE.ConeGeometry(0.01, 0.12, 4); crest.rotateX(-Math.PI / 2 - 0.3); crest.translate(0, 1.47, 0.18);
  const parts = [tint(body, 0x7c8a9a), tint(neck, 0xa8b0b8), tint(head, 0xdcdcd8), tint(beak, 0xc8a040), tint(crest, 0x1a1c20)];
  for (const sx of [-0.05, 0.05]) { const l = new THREE.CylinderGeometry(0.009, 0.009, 0.85, 5); l.translate(sx, 0.43, -0.02); parts.push(tint(l, 0x3a3a30)); }
  const wingG = new THREE.SphereGeometry(0.16, 8, 6); wingG.scale(0.25, 0.5, 1.3); wingG.translate(0, 0.98, -0.02);
  for (const sx of [-0.11, 0.11]) { const w = wingG.clone(); w.translate(sx, 0, 0); parts.push(tint(w, 0x5a6878)); }
  const geo = merge(parts);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  mesh.castShadow = true; mesh.visible = spots.length > 0; scene.add(mesh);
  const H = { x: 0, z: 0, y: 0, yaw: 0, fly: -1, peck: 0, step: 0, set: false };
  const pick = (boat) => { for (let k = 0; k < 30; k++) { const s = spots[Math.floor(Math.random() * spots.length)]; if (Math.hypot(s[0] - boat.x, s[2] - boat.z) > 50) { H.x = s[0]; H.z = s[2]; H.y = Math.max(s[1], waterY(s[0], s[2]) - 0.3); H.yaw = Math.random() * 6.28; H.set = true; H.fly = -1; return; } } };
  let t = 0;
  return {
    mesh,
    update(dt, boat, on) {
      if (!spots.length) return; mesh.visible = on; if (!on) return; t += dt;
      if (!H.set) pick(boat);
      const d = Math.hypot(H.x - boat.x, H.z - boat.z);
      if (H.fly < 0 && d < 28) H.fly = 0;
      if (H.fly >= 0) {
        H.fly += dt; const away = Math.atan2(H.x - boat.x, H.z - boat.z); H.yaw = away;
        H.x += Math.sin(away) * dt * 6; H.z += Math.cos(away) * dt * 6; H.y += dt * Math.min(3, H.fly * 2);
        mesh.rotation.set(-0.5, H.yaw, Math.sin(t * 9) * 0.15);
        mesh.scale.set(1 + Math.abs(Math.sin(t * 6)) * 0.6, 1, 1);
        if (H.fly > 6) { H.set = false; mesh.scale.set(1, 1, 1); }
      } else {
        H.step -= dt; if (H.step <= 0) { H.step = 2 + Math.random() * 5; H.yaw += (Math.random() - 0.5) * 1.2; }
        H.peck = Math.max(0, H.peck - dt); if (Math.random() < dt * 0.08) H.peck = 0.6;
        mesh.rotation.set(H.peck > 0 ? 0.5 : 0, H.yaw, 0); mesh.scale.set(1, 1, 1);
      }
      mesh.position.set(H.x, H.y, H.z);
    },
  };
}
