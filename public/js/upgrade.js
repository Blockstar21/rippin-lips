// Swaps the drawn stand-ins for photo-scanned assets once they have loaded.
import * as THREE from 'three';
import { loadTex, loadGLB, loadTrees } from './assets.js';
import { patchUnderwater, heightAt, bankXZ, bankDist, rng, fbm } from './world.js';
import { makeForest } from './impostor.js';

const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), e3 = new THREE.Euler();

// Pull every mesh out of a glTF scene as {geometry, material}, baked into scene space and normalised
// so the base sits at y=0 and the footprint is centred.
function meshesOf(gltf, opts = {}) {
  const out = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld);
    if (opts.xUp) g.rotateZ(Math.PI / 2);
    out.push({ g, m: o.material, name: o.name });
  });
  if (opts.separate) return out.map((p) => normalise([p]));
  return [normalise(out)];
}
function normalise(parts) {
  const box = new THREE.Box3();
  for (const p of parts) { p.g.computeBoundingBox(); box.union(p.g.boundingBox); }
  const c = box.getCenter(new THREE.Vector3());
  for (const p of parts) p.g.translate(-c.x, -box.min.y, -c.z);
  const size = box.getSize(new THREE.Vector3());
  return { parts, size, radius: Math.max(size.x, size.z) / 2 };
}
function prepMat(m, o = {}) {
  m = m.clone();
  if (o.color) m.color.multiply(new THREE.Color(o.color));
  m.envMapIntensity = o.env ?? 0.6;
  if (o.side) m.side = o.side;
  if (m.map) m.map.anisotropy = 8;
  return patchUnderwater(m, { caustics: o.caustics });
}
function instanced(model, list, scene, o = {}) {
  // list: [x, y, z, scale, yaw, tiltX, tiltZ] or a matrix in place of the list entry
  const meshes = [];
  for (const p of model.parts) {
    const im = new THREE.InstancedMesh(p.g, prepMat(p.m, o), list.length);
    list.forEach((t, i) => {
      if (t.isMatrix4) im.setMatrixAt(i, t);
      else { q4.setFromEuler(e3.set(t[5] || 0, t[4] || 0, t[6] || 0, 'YXZ')); m4.compose(v3.set(t[0], t[1], t[2]), q4, s3.set(t[3], t[3] * (t[7] || 1), t[3])); im.setMatrixAt(i, m4); }
    });
    im.castShadow = o.cast !== false; im.receiveShadow = true;
    im.userData.maxDist = o.maxDist || 0; im.userData.noRefl = !!o.noRefl;
    if (p.m.color && list.length) { /* keep material colour */ }
    scene.add(im); meshes.push(im);
  }
  return meshes;
}

// Break a big InstancedMesh into grid cells so the camera, shadow and reflection passes can skip cells out of view,
// and so cells beyond a set distance can be switched off.
export function splitInstanced(im, cell = 150) {
  const n = im.count, buckets = new Map(), mm = new THREE.Matrix4(), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    im.getMatrixAt(i, mm); const k = Math.floor(mm.elements[12] / cell) + ',' + Math.floor(mm.elements[14] / cell);
    if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(i);
  }
  if (buckets.size <= 1) { im.computeBoundingSphere(); return [im]; }
  const out = [];
  for (const idx of buckets.values()) {
    const m = new THREE.InstancedMesh(im.geometry, im.material, idx.length);
    idx.forEach((j, i) => { im.getMatrixAt(j, mm); m.setMatrixAt(i, mm); if (im.instanceColor) { im.getColorAt(j, c); m.setColorAt(i, c); } });
    m.castShadow = im.castShadow; m.receiveShadow = im.receiveShadow; m.customDepthMaterial = im.customDepthMaterial;
    m.userData = { ...im.userData }; m.visible = im.visible; m.renderOrder = im.renderOrder;
    m.computeBoundingSphere(); im.parent.add(m); out.push(m);
  }
  im.parent.remove(im);
  return out;
}

export async function upgradeWorld(world, scene, ctx) {
  const jobs = [];
  const R = rng(9182);
  const rr = (a, b) => a + R() * (b - a);

  // ---- ground: photo-scanned textures blended by height, slope and tree cover ----
  jobs.push((async () => {
    const names = { tGrassD: 'grass_d', tGrassN: 'grass_n', tMossD: 'moss_d', tMossN: 'moss_n', tForD: 'forest_d', tForN: 'forest_n', tGravD: 'gravel_d', tGravN: 'gravel_n', tMudD: 'mud_d' };
    const texs = await Promise.all(Object.entries(names).map(([k, f]) => loadTex('tex/' + f + '.webp', f.endsWith('_d')).then((t) => [k, t])));
    if (texs.some(([, t]) => !t)) return;
    for (const [k, t] of texs) world.splatU[k].value = t;
    const mat = world.terrain.material;
    mat.defines = Object.assign(mat.defines || {}, { RL_SPLAT: '' }, ctx.low ? { RL_SPLAT_LO: '' } : {});
    mat.vertexColors = true; mat.needsUpdate = true;
  })());

  // ---- docks and cabins: weathered planks ----
  jobs.push((async () => {
    const [d, n] = await Promise.all([loadTex('tex/planks_d.webp'), loadTex('tex/planks_n.webp', false)]);
    if (!d || !n) return;
    for (const g of world.docks || []) g.traverse((o) => {
      if (!o.isMesh || !o.geometry.parameters) return;
      const p = o.geometry.parameters, isWall = o.material.color.getHex() === 0x6b4630;
      if (o.geometry.type === 'ConeGeometry') return;
      let rx = 1, ry = 1;
      if (o.geometry.type === 'BoxGeometry') { rx = Math.max(1, Math.round(p.width / 1.6)); ry = Math.max(1, Math.round(Math.max(p.depth, p.height) / 2)); }
      else { rx = 0.5; ry = Math.max(1, Math.round(p.height / 2)); }
      const dd = d.clone(), nn = n.clone(); dd.repeat.set(rx, ry); nn.repeat.set(rx, ry); dd.needsUpdate = nn.needsUpdate = true;
      const m = new THREE.MeshStandardMaterial({ map: dd, normalMap: nn, roughness: 0.9, color: isWall ? 0x9a7a62 : 0xd8c8b0, envMapIntensity: 0.5 });
      o.material = patchUnderwater(m, { caustics: !isWall });
    });
  })());

  // ---- scanned rocks ----
  jobs.push((async () => {
    const gl = await loadGLB('rock_moss_set_01'); if (!gl) return;
    const models = meshesOf(gl, { separate: true });
    const lists = models.map(() => []);
    world.rockList.forEach(([x, z, s], i) => {
      const k = i % models.length, M = models[k];
      const sc = s * 1.25 / M.radius;
      lists[k].push([x, heightAt(x, z) - s * 0.25, z, sc, R() * 6.28, rr(-0.25, 0.25), rr(-0.25, 0.25)]);
    });
    models.forEach((M, k) => instanced(M, lists[k], scene, { env: 0.5, maxDist: 420 }));
    world.rocks.visible = false;
  })());

  // ---- drowned timber, laydown logs and stumps ----
  jobs.push((async () => {
    const [trunk, stump] = await Promise.all([loadGLB('dead_tree_trunk'), loadGLB('tree_stump_01')]);
    if (trunk) {
      const T = meshesOf(trunk, { xUp: true })[0];
      const tall = [], fallen = [];
      for (const [x, by, z, h] of world.snagList) {
        if (h > 2.2) tall.push([x, by - 0.3, z, (h + 0.5) / T.size.y * 0.75, R() * 6.28, rr(-0.08, 0.08), rr(-0.08, 0.08), 1 / 0.75]);
      }
      // laydown logs: the dead trunk lying from the bank out into the water
      for (const L of world.logList) {
        const a = new THREE.Vector3(L.x0, L.y0 - 0.15, L.z0), b = new THREE.Vector3(L.x1, L.y1 - 0.1, L.z1), dir = b.clone().sub(a);
        const len = dir.length(); dir.normalize();
        q4.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const spin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * 6.28);
        q4.multiply(spin);
        const sc = len / T.size.y; m4.compose(a, q4, s3.set(sc * 0.6, sc, sc * 0.6)); fallen.push(m4.clone());
      }
      instanced(T, tall, scene, { env: 0.4 });
      instanced(T, fallen, scene, { env: 0.4 });
      world.logs.visible = false;
      if (stump) {
        const S = meshesOf(stump)[0];
        const st = [];
        for (const [x, by, z, h] of world.snagList) if (h <= 2.2) st.push([x, by - 0.2, z, Math.max(0.6, (h + 0.3) / S.size.y), R() * 6.28, 0, 0, 1.4]);
        // stumps along the bank
        let tries = 0;
        while (st.length < world.snagList.length + 60 && tries++ < 2000) {
          const th = R() * 6.283, e = rr(1, 30), [x, z] = bankXZ(th, e), y = heightAt(x, z);
          if (y < 0.3) continue; st.push([x, y - 0.1, z, rr(0.7, 1.3), R() * 6.28, 0, 0, rr(0.7, 1.2)]);
        }
        instanced(S, st, scene, { env: 0.4, maxDist: 260, noRefl: true });
      }
      world.snags.visible = false;
    }
  })());

  // ---- undergrowth: scanned shrubs and ferns on the banks ----
  jobs.push((async () => {
    const fern = await loadGLB('fern_02');
    const place = (n, eMin, eMax, sMin, sMax) => {
      const out = []; let tries = 0;
      while (out.length < n && tries++ < n * 20) {
        const th = R() * 6.283, e = eMin + Math.pow(R(), 1.5) * (eMax - eMin), [x, z] = bankXZ(th, e), y = heightAt(x, z);
        if (y < 0.5 || fbm(x * 0.05, z * 0.05, 2, 71) < 0.35) continue;
        out.push([x, y - 0.05, z, rr(sMin, sMax), R() * 6.28]);
      }
      return out;
    };
    if (fern) {
      const Fs = meshesOf(fern, { separate: true });
      Fs.forEach((F) => instanced(F, place(Math.round(500 * ctx.density), 1, 40, 0.7 / F.size.y, 1.3 / F.size.y), scene, { env: 0.35, side: THREE.DoubleSide, cast: false, maxDist: 110, noRefl: true }));
    }
  })());

  // ---- forest: baked photo-scanned trees ----
  jobs.push((async () => {
    const T = await loadTrees();
    const firs = ['fir0', 'fir1', 'fir2'].filter((k) => T[k]);
    if (!firs.length) return;
    const lists = firs.map(() => []);
    // the photo trees are cheap, so thicken the forest beyond the drawn fallback
    const all = world.treeList.slice(); let tries = 0;
    while (all.length < world.treeList.length + 2600 * ctx.density && tries++ < 30000) {
      const x = rr(-690, 690), z = rr(-690, 690), y = heightAt(x, z), e = bankDist(x, z);
      if (y < 1.0 || e < 6) continue;
      if (fbm(x * 0.02, z * 0.02, 2, 33) < 0.3 && e < 40) continue;
      all.push([x, y, z, e]);
    }
    tries = 0; const band = all.length + 1500 * ctx.density;
    while (all.length < band && tries++ < 20000) {
      const th = R() * 6.283, e = 5 + Math.pow(R(), 1.6) * 45, [x, z] = bankXZ(th, e), y = heightAt(x, z);
      if (y < 0.9) continue; all.push([x, y, z, e]);
    }
    all.forEach(([x, y, z, e], i) => {
      const h = rr(13, 24) * (e < 25 ? rr(0.8, 1.05) : 1), t = rr(0.82, 1.08);
      lists[i % firs.length].push([x, y - 0.4, z, h, R() * 6.28, t * rr(0.92, 1.05), t, t * rr(0.85, 1.0)]);
    });
    firs.forEach((k, i) => makeForest(scene, T[k], lists[i], { shadows: ctx.shadows, a2c: ctx.msaa, sunDir: ctx.sunDir, sunCol: ctx.sunCol }));
    if (T.leafy0) {
      const L = world.decList.map(([x, y, z]) => { const t = rr(0.8, 1.1); return [x, y - 0.3, z, rr(8, 14), R() * 6.28, t * rr(0.9, 1.1), t, t * rr(0.8, 1.0)]; });
      makeForest(scene, T.leafy0, L, { shadows: ctx.shadows, a2c: ctx.msaa, sunDir: ctx.sunDir, sunCol: ctx.sunCol });
    }
    for (const m of world.trees) m.visible = false;
    if (T.grass0) {
      // photo-scanned wild grass on the banks, and the same grass as rushes standing in the shallows
      const RG = rng(77), gl = []; let tries = 0;
      while (gl.length < 26000 * ctx.density && tries++ < 160000) {
        const th = RG() * 6.283, e = -1 + Math.pow(RG(), 2.0) * 60, [x, z] = bankXZ(th, e), y = heightAt(x, z);
        if (y < 0.3 || (e > 12 && fbm(x * 0.04, z * 0.04, 2, 91) < 0.42)) continue;
        const t = 1.25 + RG() * 0.4; gl.push([x, y - 0.06, z, 0.6 + RG() * 0.8, RG() * 6.28, t * (0.95 + RG() * 0.15), t, t * 0.85]);
      }
      makeForest(scene, T.grass0, gl, { far: ctx.low ? 70 : 130, sway: 0.03, upN: 0.6, sunDir: ctx.sunDir, sunCol: ctx.sunCol });
      world.grass.visible = false;
      if (world.reeds && world.reedList) {
        const rl = world.reedList.map(([x, y, z]) => { const t = 1.1 + RG() * 0.3; return [x, y - 0.1, z, 1.3 + RG() * 0.9, RG() * 6.28, t, t * 1.02, t * 0.8]; });
        makeForest(scene, T.grass0, rl, { far: ctx.low ? 110 : 220, sway: 0.02, upN: 0.5, sunDir: ctx.sunDir, sunCol: ctx.sunCol });
        world.reeds.visible = false;
      }
    }
  })());

  // ---- angler: CC0 MakeHuman body with fitted clothes ----
  jobs.push((async () => {
    const gl = await loadGLB('angler'); if (!gl || !ctx.angler) return;
    const angler = ctx.angler, model = gl.scene;
    const box = new THREE.Box3().setFromObject(model), h = box.max.y - box.min.y;
    const sc = 1.78 / h; model.scale.setScalar(sc); model.position.y = -box.min.y * sc;
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
        const m = o.material; m.envMapIntensity = 0.7;
        if (m.name === 'Skin') { m.roughness = 0.58; }
        else if (/Cloth/.test(m.name)) { m.roughness = Math.max(m.roughness, 0.85); }
        if (/Hair|Eyebrow|Eyelash/.test(m.name)) { m.alphaTest = 0.4; m.transparent = false; m.side = THREE.DoubleSide; m.depthWrite = true; }
      }
    });
    for (const c of angler.children.slice()) c.visible = false;
    angler.add(model);
    const B = (n) => model.getObjectByName(n);
    const bones = ['upperarm_r', 'lowerarm_r', 'hand_r', 'upperarm_l', 'lowerarm_l', 'hand_l', 'spine_02', 'neck_01', 'head', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r'].reduce((o, n) => (o[n] = B(n), o), {});
    const fingers = {};
    for (const side of ['r', 'l']) for (const f of ['index', 'middle', 'ring', 'pinky', 'thumb']) for (const j of ['01', '02', '03']) { const n = `${f}_${j}_${side}`; const b = B(n); if (b) { bones[n] = b; } }
    const rest = new Map(); for (const k in bones) if (bones[k]) rest.set(k, bones[k].quaternion.clone());
    const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qp = new THREE.Quaternion(), va = new THREE.Vector3(), vb = new THREE.Vector3(), vt = new THREE.Vector3();
    const aim = (bn, cn, dir) => {
      const b = bones[bn], c = bones[cn]; if (!b || !c) return;
      b.getWorldPosition(va); c.getWorldPosition(vb); vb.sub(va).normalize();
      angler.getWorldQuaternion(qp); vt.copy(dir).normalize().applyQuaternion(qp);
      qa.setFromUnitVectors(vb, vt);
      b.getWorldQuaternion(qb); qb.premultiply(qa);
      b.parent.getWorldQuaternion(qp); b.quaternion.copy(qp.invert().multiply(qb)); b.updateMatrixWorld(true);
    };
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const qr = new THREE.Quaternion(), ax = new THREE.Vector3(), hd = new THREE.Vector3(), vc = new THREE.Vector3();
    const rotW = (b, axis, ang) => { qr.setFromAxisAngle(axis, ang); b.getWorldQuaternion(qb); qb.premultiply(qr); b.parent.getWorldQuaternion(qp); b.quaternion.copy(qp.invert().multiply(qb)); b.updateMatrixWorld(true); };
    const fist = (side, k) => {
      const h = bones['hand_' + side], i1 = bones['index_01_' + side], p1 = bones['pinky_01_' + side], m1 = bones['middle_01_' + side]; if (!h || !i1 || !p1 || !m1) return;
      i1.getWorldPosition(va); p1.getWorldPosition(vb); ax.copy(va).sub(vb).normalize();
      h.getWorldPosition(vc); m1.getWorldPosition(hd); hd.sub(vc).normalize();
      for (const f of ['index', 'middle', 'ring', 'pinky']) [1.0, 1.2, 0.8].forEach((a, j) => { const b = bones[`${f}_0${j + 1}_${side}`]; if (b) rotW(b, ax, a * k); });
      const t1 = bones['thumb_01_' + side], t2 = bones['thumb_02_' + side]; if (t1) rotW(t1, hd, 0.5 * k); if (t2) rotW(t2, ax, 0.6 * k);
    };
    let curlSign = 1;
    // grip: a point in the right palm the rod butt follows
    const grip = new THREE.Object3D(); if (bones.hand_r) { bones.hand_r.add(grip); grip.position.set(0, 0.08 / sc, 0); }
    angler.userData.handR = grip;
    let raise = 0, fight = 0;
    angler.userData.pose = (mode, power, dt) => {
      const tr = mode === 'charge' ? 0.4 + power * 0.6 : 0, tf = mode === 'fight' ? 1 : mode === 'bite' ? 0.5 : 0;
      raise += (tr - raise) * Math.min(1, dt * 10); fight += (tf - fight) * Math.min(1, dt * 4);
      for (const [k, q] of rest) bones[k].quaternion.copy(q);
      model.updateMatrixWorld(true);
      // legs: relaxed stance, knees a touch bent
      aim('thigh_l', 'calf_l', V(0.08, -1, 0.06)); aim('thigh_r', 'calf_r', V(-0.08, -1, 0.06));
      aim('calf_l', 'foot_l', V(0.05, -1, -0.05)); aim('calf_r', 'foot_r', V(-0.05, -1, -0.05));
      const up = fight * 0.55;
      aim('upperarm_r', 'lowerarm_r', V(-0.28 - raise * 0.2, -0.85 + raise * 0.75 + up * 0.3, 0.42 + raise * 0.1));
      aim('lowerarm_r', 'hand_r', V(-0.02, -0.05 + raise * 1.2 + up, 1 - raise * 0.5));
      aim('upperarm_l', 'lowerarm_l', V(0.22, -0.88 + up * 0.3, 0.42));
      aim('lowerarm_l', 'hand_l', V(-0.5, 0.02 + up, 0.86));
      fist('r', curlSign);
    };
    // two-bone IK: put the left hand on the rod above the reel
    const S = new THREE.Vector3(), E = new THREE.Vector3(), H = new THREE.Vector3(), T = new THREE.Vector3(), pole = new THREE.Vector3(), dir = new THREE.Vector3();
    const armIK = (sd, target, px, py, pz, k = curlSign) => {
      const u = bones['upperarm_' + sd], l = bones['lowerarm_' + sd], h = bones['hand_' + sd]; if (!u || !l || !h) return;
      u.getWorldPosition(S); l.getWorldPosition(E); h.getWorldPosition(H);
      const L1 = S.distanceTo(E), L2 = E.distanceTo(H);
      T.copy(target); dir.copy(T).sub(S); let d = dir.length(); d = Math.min(Math.max(d, 0.05), (L1 + L2) * 0.999); dir.normalize();
      angler.getWorldQuaternion(qp); pole.set(px, py, pz).applyQuaternion(qp);
      pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const a = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
      const upDir = dir.clone().multiplyScalar(Math.cos(a)).addScaledVector(pole, Math.sin(a));
      const inv = qp.clone().invert();
      aim('upperarm_' + sd, 'lowerarm_' + sd, upDir.applyQuaternion(inv));
      l.getWorldPosition(E); aim('lowerarm_' + sd, 'hand_' + sd, T.clone().sub(E).applyQuaternion(inv));
      if (k) fist(sd, k);
    };
    angler.userData.leftHand = (target) => armIK('l', target, 0.45, -0.9, -0.1);
    // hero shot: right hand lips the fish, left hand cradles its belly
    angler.userData.holdFish = (mouth, belly) => { armIK('r', mouth, -0.5, -0.9, -0.2, 0); armIK('l', belly, 0.6, -0.8, -0.3, 0.55); };
    angler.userData.pose('aim', 0, 1);
  })());

  await Promise.all(jobs.map((j) => j.catch((e) => console.warn('upgrade step failed', e))));
  // chunk every large instanced set and register distance limits
  const big = [];
  scene.traverse((o) => { if (o.isInstancedMesh && o.count > 60 && o.visible) big.push(o); });
  world.lod = [];
  for (const im of big) for (const m of splitInstanced(im)) {
    if (m.userData.maxDist) world.lod.push(m);
    if (m.userData.noRefl) (world.noRefl = world.noRefl || []).push(m);
  }
}
