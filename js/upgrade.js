// Swaps the drawn stand-ins for photo-scanned assets once they have loaded.
import * as THREE from 'three';
// jacket flap: k (0 calm to 1 running flat out) and a phase that runs faster as k rises, set from the game each frame
export const FLAP = { k: { value: 0 }, ph: { value: 0 }, swing: { value: 0 } };
// wet hands: 1 just after handling a fish, drying back to 0 over a minute (the slime wipe on his jeans dries them faster)
export const HANDWET = { value: 0 };
// how wet things are from rain, 0 to 1 (set from the game)
export const RAINK = { value: 0 };
import { loadTex, loadGLB, loadTrees } from './assets.js';
import { patchUnderwater, heightAt, bankXZ, bankDist, rng, fbm, bakeGroup, U } from './world.js';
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

// Skin and cloth detail for the angler: light bleeding through skin at the shadow edge, and a
// woven fabric bump on the jacket, shirt and jeans.
function weaveNormal(kind) {
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), img = g.createImageData(N, N), h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v;
    if (kind === 'denim') v = Math.sin((x + y) * Math.PI / 4) * 0.6 + Math.sin(y * Math.PI / 2) * 0.2;
    else if (kind === 'canvas') v = (Math.sin(x * Math.PI / 4) * Math.sin(y * Math.PI / 4) > 0 ? 0.5 : -0.5) * (0.7 + 0.3 * Math.sin(x * 0.7 + y * 1.3));
    else v = Math.sin(x * Math.PI / 2) * 0.35 + Math.sin(y * Math.PI / 2) * 0.35;
    h[y * N + x] = v + (Math.random() - 0.5) * 0.25;
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = h[y * N + (x + 1) % N] - h[y * N + (x + N - 1) % N], dy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x];
    const nx = -dx * 0.5, ny = -dy * 0.5, l = Math.hypot(nx, ny, 1), i = (y * N + x) * 4;
    img.data[i] = (nx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (ny / l * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; return t;
}
// fingernails: for each fingertip, the skin on the back of the last joint is marked as nail, with a paler free edge at the tip.
// Worked out once from the bind pose: which bone each vertex rides, the finger's direction and the back of the hand.
// Knuckle creases: for each skin vertex near a finger joint, its distance along the finger (for the fine crease lines),
// how much it faces the back of the hand, and a soft mask; worked out once from the bind pose.
export function knuckleMask(o) {
  const g = o.geometry; if (g.attributes.aKn) return;
  const P = g.attributes.position, N = g.attributes.normal, sk = o.skeleton; if (!P || !N || !sk) return;
  const V = THREE.Vector3, bi = new THREE.Matrix4().copy(o.bindMatrixInverse || new THREE.Matrix4());
  const at = (n) => { const i = sk.bones.findIndex((b) => b.name === n); if (i < 0) return null; return new V().setFromMatrixPosition(new THREE.Matrix4().copy(sk.boneInverses[i]).invert()).applyMatrix4(bi); };
  const J = [];
  for (const sd of ['l', 'r']) {
    const h = at('hand_' + sd), i1 = at('index_01_' + sd), k1 = at('pinky_01_' + sd), m1 = at('middle_01_' + sd); if (!h || !i1 || !k1 || !m1) continue;
    const dors = new V().crossVectors(i1.clone().sub(k1), m1.clone().sub(h)).normalize().multiplyScalar(sd === 'l' ? 1 : -1);
    for (const f of ['index', 'middle', 'ring', 'pinky', 'thumb']) {
      const p1 = at(`${f}_01_${sd}`), p2 = at(`${f}_02_${sd}`), p3 = at(`${f}_03_${sd}`); if (!p1 || !p2 || !p3) continue;
      const tip = p3.clone().add(p3.clone().sub(p2).multiplyScalar(0.8));
      const add = (pos, nxt, r) => J.push({ pos, ax: nxt.clone().sub(pos).normalize(), r, dors });
      if (f !== 'thumb') add(p1, p2, 0.012); add(p2, p3, 0.0095); add(p3, tip, 0.0085);
    }
  }
  if (!J.length) return;
  const A = new Float32Array(P.count * 3), v = new V(), n = new V(), d = new V();
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i); let best = null, bd = 1;
    for (const j of J) { d.copy(v).sub(j.pos); const a = d.dot(j.ax); if (Math.abs(a) > 0.007) continue; const rad = Math.sqrt(Math.max(0, d.lengthSq() - a * a)); if (rad > j.r * 1.3) continue; const q = Math.abs(a) / 0.007; if (q < bd) { bd = q; best = { j, a }; } }
    if (!best) continue;
    n.fromBufferAttribute(N, i); const dor = Math.min(1, Math.max(0, n.dot(best.j.dors) * 1.6 + 0.1));
    A[i * 3] = best.a; A[i * 3 + 1] = dor; A[i * 3 + 2] = 1 - bd * bd;
  }
  g.setAttribute('aKn', new THREE.BufferAttribute(A, 3));
}
export function nailMask(o) {
  const g = o.geometry; if (g.attributes.aNail) return;
  const P = g.attributes.position, N = g.attributes.normal, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight; if (!P || !N || !SI || !SW) return;
  const names = o.skeleton.bones.map((b) => b.name), dom = new Int16Array(P.count);
  const cen = {};
  for (let i = 0; i < P.count; i++) {
    const w = [SW.getX(i), SW.getY(i), SW.getZ(i), SW.getW(i)], ix = [SI.getX(i), SI.getY(i), SI.getZ(i), SI.getW(i)];
    let k = 0; for (let j = 1; j < 4; j++) if (w[j] > w[k]) k = j; dom[i] = w[k] > 0.5 ? ix[k] : -1;
    const n = names[ix[k]]; if (!/_0[23]_[lr]$/.test(n)) continue;
    const c = cen[n] ||= [0, 0, 0, 0]; c[0] += P.getX(i); c[1] += P.getY(i); c[2] += P.getZ(i); c[3]++;
  }
  const V = THREE.Vector3, fing = {};
  for (const f of ['index', 'middle', 'ring', 'pinky', 'thumb']) for (const sd of ['l', 'r']) {
    const a = cen[`${f}_02_${sd}`], b = cen[`${f}_03_${sd}`]; if (!a || !b) continue;
    const c2 = new V(a[0], a[1], a[2]).divideScalar(a[3]), c3 = new V(b[0], b[1], b[2]).divideScalar(b[3]), D = c3.clone().sub(c2).normalize();
    // the back of the hand faces out to the side; the thumb's nail turns forward and out
    const out = sd === 'r' ? -1 : 1, back = f === 'thumb' ? new V(out * 0.55, 0, 0.84) : new V(out, 0, 0);
    back.addScaledVector(D, -back.dot(D)).normalize();
    fing[names.indexOf(`${f}_03_${sd}`)] = { c3, D, back, side: new V().crossVectors(D, back), tip: 0 };
  }
  const p = new V(), nn = new V();
  for (let i = 0; i < P.count; i++) { const F = fing[dom[i]]; if (F) { p.fromBufferAttribute(P, i).sub(F.c3); F.tip = Math.max(F.tip, p.dot(F.D)); } }
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const out = new Float32Array(P.count * 2);
  for (let i = 0; i < P.count; i++) {
    const F = fing[dom[i]]; if (!F) continue;
    p.fromBufferAttribute(P, i).sub(F.c3); nn.fromBufferAttribute(N, i);
    const t = p.dot(F.D), lat = Math.abs(p.dot(F.side));
    const m = ss(0.35, 0.7, nn.dot(F.back)) * ss(-0.007, -0.002, t) * (1 - ss(0.0045, 0.0065, lat));
    out[i * 2] = m; out[i * 2 + 1] = m * ss(F.tip - 0.0045, F.tip - 0.0015, t);
  }
  g.setAttribute('aNail', new THREE.BufferAttribute(out, 2));
}

export function detailAngler(model) {
  model.updateMatrixWorld(true);
  const weaves = {};
  model.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (/Cloth_(jacket|shirt|jeans)/.test(m.name)) {
      const kind = /jeans/.test(m.name) ? 'denim' : /jacket/.test(m.name) ? 'canvas' : 'knit';
      const t = weaves[kind] || (weaves[kind] = weaveNormal(kind));
      // the cloth already has its own normal map: tile the weave on top through the shader
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uWeave = { value: t }; sh.uniforms.uWeaveRep = { value: kind === 'denim' ? 70 : 55 };
        if (kind === 'denim') { // worn jeans: faded on the front of the thighs and knees, whisker creases at the hip, darker where they stack on the boots
          // the loose cloth of the lower legs ripples in the wind when the boat runs fast
          sh.uniforms.uFlap = FLAP.k; sh.uniforms.uFlapPh = FLAP.ph;
          sh.vertexShader = 'uniform float uFlap, uFlapPh;\nvarying vec3 vJean;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          vJean = position;
          { float lo = smoothstep(0.12, 0.22, position.y) * (1.0 - smoothstep(0.42, 0.55, position.y));
            float w = sin(uFlapPh * 13.0 + position.y * 55.0 + position.x * 30.0) * 0.6 + sin(uFlapPh * 21.0 - position.y * 80.0 + position.z * 40.0) * 0.4;
            transformed += objectNormal * lo * uFlap * (0.002 + 0.0035 * (0.5 + 0.5 * w)); }`);
          sh.fragmentShader = 'varying vec3 vJean;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          { vec3 b = vJean; float front = smoothstep(0.0, 0.07, b.z);
            float wear = front * (exp(-pow((b.y - 0.54) / 0.06, 2.0)) * 0.9 + exp(-pow((b.y - 0.72) / 0.12, 2.0)) * 0.6);
            float whisk = front * exp(-pow((b.y - 0.86) / 0.035, 2.0)) * step(0.55, fract(abs(b.x) * 55.0 + b.y * 20.0)) * step(0.05, abs(b.x));
            float stack = 1.0 - smoothstep(0.1, 0.2, b.y);
            diffuseColor.rgb *= 1.0 + 0.32 * wear + 0.25 * whisk - 0.25 * stack; }`);
        }
        if (kind === 'knit') { // the shirt's button placket: a stitched band down the front and pearl buttons with two holes, raised into the lighting
          sh.vertexShader = 'varying vec3 vShirt;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvShirt = position;');
          sh.fragmentShader = 'varying vec3 vShirt;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { vec3 b = vShirt; float front = smoothstep(0.04, 0.07, b.z) * smoothstep(0.92, 0.95, b.y) * (1.0 - smoothstep(1.335, 1.35, b.y));
            float ax = abs(b.x), band = (1.0 - smoothstep(0.0125, 0.0135, ax)) * front;
            float stitch = band * step(0.5, fract(b.y * 260.0)) * (1.0 - smoothstep(0.0003, 0.0007, abs(ax - 0.0105)));
            float yk = b.y - 1.325, cell = yk - floor(yk / 0.075 + 0.5) * 0.075; vec2 q = vec2(b.x, cell);
            float rb = length(q), btn = (1.0 - smoothstep(0.0048, 0.0056, rb)) * front * step(b.y, 1.33);
            float holes = btn * (1.0 - smoothstep(0.0007, 0.001, min(length(q - vec2(0.0016, 0.0)), length(q + vec2(0.0016, 0.0)))));
            float h = btn * (0.0012 * sqrt(max(0.0, 1.0 - rb * rb / 0.000031))) + band * 0.0004 - holes * 0.0008;
            vec3 sX = dFdx(-vViewPosition), sY = dFdy(-vViewPosition), R1 = cross(sY, normal), R2 = cross(normal, sX);
            float det = dot(sX, R1); vec3 nb = abs(det) * normal - sign(det) * (dFdx(h) * R1 + dFdy(h) * R2); if (dot(nb, nb) > 1e-30) normal = normalize(nb);
            diffuseColor.rgb *= 1.0 - 0.06 * band - 0.25 * stitch;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.84, 0.78), btn * 0.9);
            diffuseColor.rgb *= 1.0 - 0.6 * holes; }`);
        }
        if (kind === 'canvas') { // the jacket's hem lifts and ripples in the breeze; sleeves and shoulders stay put
          sh.uniforms.uTime = U.uTime; sh.uniforms.uFlap = FLAP.k; sh.uniforms.uFlapPh = FLAP.ph;
          // the hem ripples in the breeze, and snaps harder and faster, with the back of the jacket lifting, when the boat runs flat out or the wind picks up
          sh.vertexShader = 'uniform float uTime, uFlap, uFlapPh;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          { float hem = (1.0 - smoothstep(0.8, 0.98, position.y)) * (1.0 - smoothstep(0.2, 0.27, abs(position.x)));
            float fl = sin(uFlapPh * 5.3 + position.x * 18.0 + position.z * 11.0) * 0.6 + sin(uFlapPh * 8.7 + position.x * 31.0 - position.z * 7.0) * 0.4;
            float back = (1.0 - smoothstep(0.86, 1.18, position.y)) * smoothstep(0.02, -0.06, position.z) * (1.0 - smoothstep(0.17, 0.24, abs(position.x)));
            float fl2 = sin(uFlapPh * 11.3 + position.y * 40.0 + position.x * 23.0) * 0.5 + 0.5;
            transformed += objectNormal * hem * (0.006 + 0.006 * fl) * (1.0 + 1.8 * uFlap) + objectNormal * back * uFlap * (0.004 + 0.009 * fl2); }\nvJk = position;`);
          // creased sleeves: soft folds bunched in the crook of each elbow and the cuffs scrunched up above the wrists,
          // worked out on the bind-pose arms so the folds ride with the sleeve, bumped into the lighting with darker valleys
          sh.vertexShader = 'varying vec3 vJk;\n' + sh.vertexShader;
          sh.fragmentShader = 'varying vec3 vJk;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { vec3 p = vec3(abs(vJk.x), vJk.y, vJk.z);
            const vec3 S = vec3(0.170, 1.320, 0.019), E = vec3(0.331, 1.140, 0.020), W = vec3(0.453, 1.016, 0.183);
            vec3 ua = normalize(E - S), fa = normalize(W - E), ea = normalize(ua + fa);
            vec3 d = p - E; float sleeve = smoothstep(0.17, 0.22, p.x);
            float we = (1.0 - smoothstep(0.035, 0.095, length(d))) * (0.3 + 0.7 * smoothstep(-0.015, 0.03, d.z)) * sleeve;
            float fe = sin(dot(d, ea) * 190.0 + sin(p.z * 95.0 + p.y * 40.0) * 1.3);
            float tf = dot(p - W, fa), wc = smoothstep(-0.095, -0.065, tf) * (1.0 - smoothstep(-0.015, 0.005, tf)) * smoothstep(0.28, 0.32, p.x);
            float fc = sin(tf * 230.0 + sin(p.z * 120.0 - p.y * 60.0) * 1.6);
            // a ribbed knit storm cuff showing at the end of each sleeve, snug around the wrist
            vec3 rr = (p - W) - fa * tf, e1 = normalize(cross(fa, vec3(0.0, 0.0, 1.0))), e2 = cross(fa, e1);
            float cuffK = smoothstep(-0.002, 0.003, tf) * smoothstep(0.28, 0.32, p.x), rib = sin(atan(dot(rr, e2), dot(rr, e1)) * 34.0);
            float h = fe * we * 0.0024 + fc * wc * 0.0016 * (1.0 - cuffK) + rib * cuffK * 0.0005;
            vec3 sX = dFdx(-vViewPosition), sY = dFdy(-vViewPosition), R1 = cross(sY, normal), R2 = cross(normal, sX);
            float det = dot(sX, R1); vec3 grad = sign(det) * (dFdx(h) * R1 + dFdy(h) * R2);
            vec3 nb = abs(det) * normal - grad; if (dot(nb, nb) > 1e-30) normal = normalize(nb);
            diffuseColor.rgb *= 1.0 - 0.16 * max(0.0, -fe) * we - 0.12 * max(0.0, -fc) * wc * (1.0 - cuffK);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.12, 0.1) * (0.85 + 0.15 * rib), cuffK * 0.85); }`);
        }
        sh.fragmentShader = 'uniform sampler2D uWeave; uniform float uWeaveRep;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          #ifdef USE_UV
          { vec3 wv = texture2D(uWeave, vUv * uWeaveRep).xyz * 2.0 - 1.0; vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition); vec2 tx = dFdx(vUv), ty = dFdy(vUv);
            vec3 T0 = dpx * ty.y - dpy * tx.y; if (dot(T0, T0) > 1e-30) { vec3 T = normalize(T0), B0 = cross(normal, T); if (dot(B0, B0) > 1e-12) normal = normalize(normal + (T * wv.x + normalize(B0) * wv.y) * 0.35); } }
          #endif`);
      };
      m.customProgramCacheKey = () => 'weave-' + kind + (kind === 'canvas' ? '-hem-folds-cuff' : kind === 'denim' ? '-worn-flap' : '-placket'); m.needsUpdate = true;
    }
    if (/Cloth_boots/.test(m.name) && o.isSkinnedMesh) {
      // boots: a gum rubber sole with a tread edge, a pale welt stitch above it and scuffed toes, read from the bind pose
      m.roughness = 0.62;
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = 'varying vec3 vBoot;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBoot = position;');
        sh.fragmentShader = 'varying vec3 vBoot;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          { float sole = 1.0 - smoothstep(0.02, 0.024, vBoot.y), weltK = smoothstep(0.025, 0.027, vBoot.y) * (1.0 - smoothstep(0.029, 0.031, vBoot.y));
            float tread = step(0.5, fract(vBoot.z * 160.0)) * (1.0 - smoothstep(0.004, 0.008, vBoot.y));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.29, 0.15) * (1.0 - tread * 0.35), sole);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.72, 0.6), weltK * 0.8 * step(0.0, sin(vBoot.z * 900.0)));
            diffuseColor.rgb *= 1.0 - smoothstep(0.15, 0.21, vBoot.z) * (1.0 - sole) * 0.25;
            // laces criss-crossing up the instep between two rows of brass eyelets
            float u = (abs(vBoot.x) - 0.185) / 0.016, yv = vBoot.y;
            float zf = yv < 0.1 ? mix(0.11, 0.063, (yv - 0.06) / 0.04) : mix(0.063, 0.058, (yv - 0.1) / 0.04);
            float inst = (1.0 - smoothstep(0.85, 1.05, abs(u))) * smoothstep(0.058, 0.066, yv) * (1.0 - smoothstep(0.142, 0.15, yv)) * smoothstep(zf - 0.014, zf - 0.006, vBoot.z);
            float ph = fract(yv * 62.0), cr = min(abs(ph - 0.5 - u * 0.42), abs(ph - 0.5 + u * 0.42));
            float lace = inst * (1.0 - smoothstep(0.06, 0.11, cr)) * (1.0 - smoothstep(0.75, 0.9, abs(u)));
            float eye = inst * (1.0 - smoothstep(0.12, 0.2, length(vec2((abs(u) - 0.88) * 0.26, ph - 0.5))));
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.82, inst * 0.5);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.5, 0.33), lace);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.58, 0.3), eye * 0.9); }`)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, 1.0 - smoothstep(0.02, 0.024, vBoot.y));');
      };
      m.customProgramCacheKey = () => 'boots-sole-laces'; m.needsUpdate = true;
    }
    if (m.name === 'Skin' && o.isSkinnedMesh) {
      m.roughness = 0.55; nailMask(o); knuckleMask(o);
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uHandWet = HANDWET; sh.uniforms.uRainK = RAINK;
        // a day's stubble on the jaw, chin and upper lip, picked out in the bind pose so it rides with the face
        sh.vertexShader = 'attribute vec2 aNail;\nattribute vec3 aKn;\nvarying vec2 vNail;\nvarying vec3 vSkinB;\nvarying vec3 vKn;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkinB = position; vNail = aNail; vKn = aKn;');
        sh.fragmentShader = 'uniform float uHandWet, uRainK;\nvarying vec2 vNail;\nvarying vec3 vSkinB;\nvarying vec3 vKn;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          // knuckles: a little darker and ruddier over each joint on the back of the hand, with fine crease lines across the finger
          { float kn = vKn.z * vKn.y, ln = smoothstep(0.55, 1.0, 0.5 + 0.5 * cos(vKn.x * 4188.8)) * (1.0 - smoothstep(0.0035, 0.0055, abs(vKn.x)));
            diffuseColor.rgb *= mix(vec3(1.0), vec3(1.03, 0.9, 0.88), kn * 0.6);
            diffuseColor.rgb *= 1.0 - kn * (0.05 + 0.16 * ln); }
          { float hw = uHandWet * smoothstep(0.37, 0.43, abs(vSkinB.x)) * (1.0 - smoothstep(1.2, 1.3, vSkinB.y)); diffuseColor.rgb *= 1.0 - hw * 0.1; }
          // the cap brim keeps his upper face in its own soft shade, even on phones that draw no shadows
          { float brimSh = smoothstep(1.515, 1.585, vSkinB.y) * smoothstep(0.02, 0.09, vSkinB.z) * (1.0 - smoothstep(0.07, 0.085, abs(vSkinB.x)));
            diffuseColor.rgb *= 1.0 - brimSh * 0.32; }
          // fingernails: pink over the nail bed, a pale free edge at the tip and a faint darker cuticle line
          { float nail = smoothstep(0.35, 0.6, vNail.x), cut = vNail.x * (1.0 - nail) * 4.0 * smoothstep(0.1, 0.3, vNail.x);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 0.9, 0.88) + vec3(0.04, 0.02, 0.02), nail);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.84, 0.76), smoothstep(0.2, 0.6, vNail.y));
            diffuseColor.rgb *= 1.0 - clamp(cut, 0.0, 1.0) * 0.18; }
          { vec3 b = vSkinB; float face = smoothstep(1.43, 1.46, b.y) * (1.0 - smoothstep(1.505, 1.515, b.y)) * smoothstep(0.0, 0.04, b.z);
            float lips = (1.0 - smoothstep(0.022, 0.03, abs(b.x))) * smoothstep(1.476, 1.482, b.y) * (1.0 - smoothstep(1.502, 1.508, b.y)) * step(0.1, b.z);
            float h = fract(sin(dot(floor(b * 1400.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
            float st = face * (1.0 - lips) * (0.55 + 0.45 * h);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.64, 0.68), st * 0.55);
            // weathered by days on the water: sun-reddened nose, cheekbones and ears
            float ax = abs(b.x);
            float nose = (1.0 - smoothstep(0.012, 0.022, ax)) * smoothstep(0.132, 0.15, b.z) * smoothstep(1.5, 1.51, b.y) * (1.0 - smoothstep(1.54, 1.55, b.y));
            vec3 cq = vec3(ax - 0.046, b.y - 1.516, b.z - 0.124); float cheek = exp(-dot(cq, cq) / 0.00045) * step(0.1, b.z);
            float ear = smoothstep(0.068, 0.074, ax) * smoothstep(1.505, 1.515, b.y) * (1.0 - smoothstep(1.57, 1.585, b.y)) * smoothstep(0.005, 0.02, b.z) * (1.0 - smoothstep(0.06, 0.075, b.z));
            float sun = clamp(nose * 0.9 + cheek * 0.7 + ear * 0.75, 0.0, 1.0) * (1.0 - lips);
            diffuseColor.rgb *= mix(vec3(1.0), vec3(1.07, 0.84, 0.8), sun * 0.75);
            // lips: a little more rose than the face, deepest toward the middle, with a faint darker rim where they meet the skin
            float lipE = (1.0 - smoothstep(0.72, 1.0, length(vec2(ax / 0.027, (b.y - 1.4895) / 0.0125)))) * smoothstep(0.11, 0.125, b.z);
            float lipC = (1.0 - smoothstep(0.004, 0.026, ax)) * lipE, rim = lipE * (1.0 - lipE) * 4.0;
            diffuseColor.rgb *= mix(vec3(1.0), vec3(1.04, 0.8, 0.8), lipE * 0.55 + lipC * 0.2);
            diffuseColor.rgb *= 1.0 - rim * 0.1; }`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.28, smoothstep(0.35, 0.6, vNail.x));
          { vec3 b = vSkinB; float lp = (1.0 - smoothstep(0.72, 1.0, length(vec2(abs(b.x) / 0.027, (b.y - 1.4895) / 0.0125)))) * smoothstep(0.11, 0.125, b.z);
            roughnessFactor = mix(roughnessFactor, 0.32, lp * 0.85); // a soft wet sheen on the lips
            float hw = uHandWet * smoothstep(0.37, 0.43, abs(b.x)) * (1.0 - smoothstep(1.2, 1.3, b.y)); roughnessFactor = mix(roughnessFactor, 0.16, hw * 0.9);
            // rain: skin goes slick, and beads of water sit on his face and the backs of his hands
            if (uRainK > 0.02) { vec3 q = b * 230.0, id = floor(q), f = fract(q) - 0.5; float h = fract(sin(dot(id, vec3(127.1, 311.7, 74.7))) * 43758.5453);
              float bead = (1.0 - smoothstep(0.16, 0.26, length(f - (vec3(h, fract(h * 7.1), fract(h * 3.7)) - 0.5) * 0.4))) * step(fract(h * 13.3), uRainK * 0.4);
              roughnessFactor = mix(roughnessFactor, 0.3, uRainK * 0.5); roughnessFactor = mix(roughnessFactor, 0.06, bead); } } // wet, slimy hands after a fish`)
          .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          // light bleeding through skin: a warm glow along the edge of shadow
          #if NUM_DIR_LIGHTS > 0
          { float nl = dot(normal, normalize(directionalLights[0].direction));
            reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.55, 0.16, 0.08) * directionalLights[0].color * smoothstep(-0.35, 0.15, nl) * (1.0 - smoothstep(0.15, 0.6, nl)) * 0.35; }
          #endif`);
      };
      m.customProgramCacheKey = () => 'skin-detail-rainbeads'; m.needsUpdate = true;
    }
  });
}

// An inflatable suspender life jacket like the tournament pros wear: two padded straps over the
// shoulders, a waist belt and the inflator pouch. Each piece borrows the skin weights of the nearest
// point on the body so it bends and twists with him.
// Belt gear: a rag towel tucked in the right back pocket and a pliers sheath on the right hip, riding on the pelvis.
// A rain hood rolled down onto his upper back, hanging from the collar with a rim and drawcord, riding on the upper spine.
export function dressHood(model) {
  model.updateMatrixWorld(true);
  const sp3 = model.getObjectByName('spine_03'), nk = model.getObjectByName('neck_01'); if (!sp3 || !nk) return;
  let jacket = null; model.traverse((o) => { if (o.isSkinnedMesh && /jacket/i.test(o.material.name || '')) jacket = o; }); if (!jacket) return;
  const v = new THREE.Vector3(), P = jacket.geometry.attributes.position, back = new Map();
  for (let k = 0; k < P.count; k++) { v.fromBufferAttribute(P, k).applyMatrix4(jacket.matrixWorld); if (Math.abs(v.x) < 0.06 && v.z < 0) { const b = Math.round(v.y * 50); back.set(b, Math.min(back.get(b) ?? 9, v.z)); } }
  const neckY = nk.getWorldPosition(new THREE.Vector3()).y, top = neckY + 0.01;
  const bz = (y) => { const b = Math.round(y * 50); for (let d = 0; d < 6; d++) { if (back.has(b - d)) return back.get(b - d); if (back.has(b + d)) return back.get(b + d); } return -0.1; };
  if (!back.size) return;
  const NU = 14, NV = 10, pos = [], idx = [];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const u = i / NU * 2 - 1, t = j / NV, w = 0.092 * Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.6))), y = top - t * 0.21;
    pos.push(u * w, y, bz(y) - 0.012 - 0.03 * Math.sin(Math.PI * Math.min(1, t * 1.1)) * (1 - u * u) + u * u * 0.012 * (1 - t));
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + NU + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const hoodM = new THREE.MeshStandardMaterial({ name: 'Cloth_hood', color: 0x6a5838, roughness: 0.92, side: THREE.DoubleSide }), grp = new THREE.Group();
  grp.add(new THREE.Mesh(g, hoodM));
  // the rim of the hood opening and the cord through it
  const rim = []; for (let i = 0; i <= 16; i++) { const u = i / 16 * 2 - 1, y = top - 0.012 - 0.025 * (1 - u * u); rim.push(new THREE.Vector3(u * 0.092, y, bz(y) - 0.016 + u * u * 0.012)); }
  grp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim), 24, 0.008, 6), hoodM));
  const cordM = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.8 });
  for (const sx of [-1, 1]) { const y0 = top - 0.012, pts = [new THREE.Vector3(sx * 0.09, y0, bz(y0) - 0.02), new THREE.Vector3(sx * 0.085, y0 - 0.05, bz(y0 - 0.05) - 0.03), new THREE.Vector3(sx * 0.08, y0 - 0.09, bz(y0 - 0.09) + 0.035)]; grp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.0025, 4), cordM)); }
  for (const o of grp.children) o.castShadow = true;
  sp3.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(sp3.matrixWorld).invert();
  const moved = grp.children.slice();
  for (const o of moved) { o.updateMatrix(); o.matrix.premultiply(inv); o.matrix.decompose(o.position, o.quaternion, o.scale); sp3.add(o); }
  return moved;
}

// The same rain hood pulled up over his cap: a soft shell around the head with the face open, the cap brim poking out
// the front, a rim and drawcords at the chin. It rides on the head bone and stays hidden until the rain comes.
export function dressHoodUp(model) {
  model.updateMatrixWorld(true);
  const head = model.getObjectByName('head'), nk = model.getObjectByName('neck_01'); if (!head || !nk) return [];
  const pts = [], v = new THREE.Vector3();
  model.traverse((o) => {
    if (!o.isSkinnedMesh || !/^Skin$/.test(o.material.name || '')) return;
    const hi = o.skeleton.bones.indexOf(head); if (hi < 0) return;
    const P = o.geometry.attributes.position, J = o.geometry.attributes.skinIndex, Wt = o.geometry.attributes.skinWeight;
    for (let k = 0; k < P.count; k++) { const w = (J.getX(k) === hi ? Wt.getX(k) : 0) + (J.getY(k) === hi ? Wt.getY(k) : 0) + (J.getZ(k) === hi ? Wt.getZ(k) : 0) + (J.getW(k) === hi ? Wt.getW(k) : 0); if (w > 0.6) pts.push(v.fromBufferAttribute(P, k).applyMatrix4(o.matrixWorld).clone()); }
  });
  if (pts.length < 50) return [];
  const box = new THREE.Box3().setFromPoints(pts), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const neckY = nk.getWorldPosition(new THREE.Vector3()).y, cy = box.min.y + size.y * 0.55, cz = c.z - size.z * 0.06;
  const rx = size.x / 2 * 1.46, rz = size.z / 2 * 1.2, ryU = box.max.y + 0.035 - cy, ryD = cy - (neckY - 0.045);
  const NU = 40, NV = 18, pos = [], idx = [], th0 = -Math.PI / 2 * 0.92, th1 = Math.PI / 2;
  const at = (ph, th) => {
    const up = th >= 0, f = up ? Math.cos(th) : 1 - 0.2 * Math.pow(Math.sin(-th), 1.4);
    const peak = up ? Math.max(0, -Math.cos(ph)) * Math.sin(th) * 0.018 : 0; // a soft point at the back of the crown
    return new THREE.Vector3(c.x + rx * f * Math.sin(ph), cy + (up ? ryU : ryD) * Math.sin(th) + peak, cz + rz * f * Math.cos(ph) - peak * 0.6);
  };
  const open = (ph, th) => (ph / 0.98) ** 2 + ((th - 0.1) / 0.8) ** 2 < 1;
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const p = at(-Math.PI + 2 * Math.PI * i / NU, th0 + (th1 - th0) * j / NV); pos.push(p.x, p.y, p.z); }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const ph = -Math.PI + 2 * Math.PI * (i + 0.5) / NU, th = th0 + (th1 - th0) * (j + 0.5) / NV; if (open(ph, th)) continue;
    const a = j * (NU + 1) + i, b = a + NU + 1; idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const hoodM = new THREE.MeshStandardMaterial({ name: 'Cloth_hood_up', color: 0x6a5838, roughness: 0.88, side: THREE.DoubleSide }), out = []; // named Cloth so it soaks through and darkens in the rain like the jacket
  out.push(new THREE.Mesh(g, hoodM));
  // a rolled rim round the face opening, and the drawcords hanging from it under the chin
  const rim = []; for (let k = 0; k <= 48; k++) { const a = k / 48 * Math.PI * 2; rim.push(at(Math.cos(a) * 0.98 * 1.02, 0.1 + Math.sin(a) * 0.8 * 1.02)); }
  out.push(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim, true), 64, 0.007, 6, true), hoodM));
  const cordM = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.8 });
  for (const sx of [-1, 1]) {
    const p0 = at(sx * 0.62, -0.5), cp = [p0, p0.clone().add(new THREE.Vector3(-sx * 0.006, -0.05, 0.012)), p0.clone().add(new THREE.Vector3(-sx * 0.01, -0.1, 0.006))];
    out.push(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cp), 10, 0.0022, 5), cordM));
    const tip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0045, 0.012, 3, 6), cordM); tip.position.copy(cp[2]).add(new THREE.Vector3(0, -0.008, 0)); out.push(tip);
  }
  head.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(head.matrixWorld).invert();
  for (const o of out) { o.castShadow = true; o.visible = false; o.updateMatrix(); o.matrix.premultiply(inv); o.matrix.decompose(o.position, o.quaternion, o.scale); head.add(o); }
  return out;
}

export function dressGear(model) {
  model.updateMatrixWorld(true);
  const pel = model.getObjectByName('pelvis'); if (!pel) return;
  const pts = [], v = new THREE.Vector3();
  model.traverse((o) => { if (!o.isSkinnedMesh) return; const P = o.geometry.attributes.position; for (let k = 0; k < P.count; k += 2) { v.fromBufferAttribute(P, k).applyMatrix4(o.matrixWorld); if (v.y > 0.8 && v.y < 1.02) pts.push(v.clone()); } });
  if (pts.length < 50) return;
  const near = (x, y, r) => pts.filter((q) => Math.abs(q.x - x) < r && Math.abs(q.y - y) < r);
  const back = near(-0.1, 0.9, 0.035), side = near(-0.16, 0.92, 0.06);
  if (!back.length || !side.length) return;
  const zb = Math.min(...back.map((q) => q.z)), xs = Math.min(...side.map((q) => q.x)), zs = side.reduce((a, q) => a + q.z, 0) / side.length;
  const grp = new THREE.Group();
  // towel: a soft cloth hanging from the pocket, curling away from the leg, with two coloured bands
  const tw = 0.12, tl = 0.27, NX = 6, NY = 12, P = [], UV = [], I = [];
  for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) { const u = i / NX, t = j / NY; P.push(-0.1 + (u - 0.5) * tw * (1 - t * 0.12), 0.95 - t * tl, zb - 0.012 - t * t * 0.05 - Math.sin(u * Math.PI) * 0.012 * t + Math.sin(t * 5 + u * 2) * 0.006); UV.push(u, t); }
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; I.push(a, b, a + 1, a + 1, b, b + 1); }
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); tg.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); tg.setIndex(I); tg.computeVertexNormals();
  const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d');
  if (g) { g.fillStyle = '#d9d3c4'; g.fillRect(0, 0, 64, 128); g.fillStyle = '#2f5c8a'; g.fillRect(0, 92, 64, 8); g.fillRect(0, 104, 64, 4); g.fillStyle = 'rgba(0,0,0,.06)'; for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 64, 1); }
  const towM = new THREE.MeshStandardMaterial({ map: g ? new THREE.CanvasTexture(c) : null, color: g ? 0xffffff : 0xd9d3c4, roughness: 1, side: THREE.DoubleSide });
  if (towM.map) towM.map.colorSpace = THREE.SRGBColorSpace;
  // the towel's free end swings as he walks, stirs in a breeze and streams back when the boat runs fast
  towM.onBeforeCompile = (sh) => {
    sh.uniforms.uFlap = FLAP.k; sh.uniforms.uFlapPh = FLAP.ph; sh.uniforms.uSwing = FLAP.swing;
    sh.vertexShader = 'uniform float uFlap, uFlapPh, uSwing;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      { float t = clamp((0.95 - position.y) / 0.27, 0.0, 1.0), tt = t * t;
        float fl = sin(uFlapPh * 9.0 + t * 7.0) * 0.6 + sin(uFlapPh * 15.0 - t * 11.0 + position.x * 40.0) * 0.4;
        transformed.z -= tt * (0.006 + uFlap * (0.03 + 0.012 * fl)); transformed.y += tt * uFlap * 0.025;
        transformed.x += tt * (uSwing * 0.05 + sin(uFlapPh * 2.3 + t * 2.0) * 0.004 + uFlap * fl * 0.012); }`);
  };
  towM.customProgramCacheKey = () => 'towel-swing';
  grp.add(new THREE.Mesh(tg, towM));
  // pliers sheath on the right hip with the two handles showing
  const shM = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.7 }), chM = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 1, roughness: 0.25 }), grM = new THREE.MeshStandardMaterial({ color: 0xc23a22, roughness: 0.5 });
  const sh = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.1, 4, 10), shM); sh.scale.set(0.7, 1, 1); sh.position.set(xs - 0.012, 0.86, zs); sh.rotation.z = -0.08; grp.add(sh);
  for (const dz of [-0.008, 0.008]) { const hnd = new THREE.Mesh(new THREE.CapsuleGeometry(0.0055, 0.07, 3, 8), grM); hnd.position.set(xs - 0.012, 0.95, zs + dz); hnd.rotation.x = dz * 6; grp.add(hnd); const jaw = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.004, 0.02, 6), chM); jaw.position.set(xs - 0.012, 0.92, zs + dz * 0.5); grp.add(jaw); }
  for (const o of grp.children) o.castShadow = true;
  pel.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(pel.matrixWorld).invert();
  for (const o of grp.children.slice()) { o.updateMatrix(); o.matrix.premultiply(inv); o.matrix.decompose(o.position, o.quaternion, o.scale); pel.add(o); }
}

export function dressPFD(model) {
  model.updateMatrixWorld(true);
  let body = null; const pts = [];
  model.traverse((o) => { if (o.isSkinnedMesh && /jacket|shirt/i.test(o.name)) { if (!body || /jacket/i.test(o.name)) body = o; } });
  if (!body) return;
  const v = new THREE.Vector3(), Pb = body.geometry.attributes.position;
  for (let k = 0; k < Pb.count; k++) pts.push(v.fromBufferAttribute(Pb, k).applyMatrix4(body.matrixWorld).clone());
  const bone = (n) => { const b = model.getObjectByName(n); return b ? b.getWorldPosition(new THREE.Vector3()) : null; };
  const pel = bone('pelvis'), sp3 = bone('spine_03'), clL = bone('clavicle_l'), nk = bone('neck_01');
  if (!pel || !sp3 || !clL || !nk) return;
  const side = Math.sign(clL.x - nk.x) || 1;
  const cx = (pel.x + sp3.x) / 2, cz = (pel.z + sp3.z) / 2;
  const near = (x, y, r = 0.03) => pts.filter((q) => Math.abs(q.x - x) < r && Math.abs(q.y - y) < r);
  const surf = (x, y, front) => { const n = near(x, y); if (!n.length) return front ? cz + 0.12 : cz - 0.12; return n.reduce((m, q) => front ? Math.max(m, q.z) : Math.min(m, q.z), front ? -9 : 9); };
  const topY = (x, z) => { const n = pts.filter((q) => Math.abs(q.x - x) < 0.025 && Math.abs(q.z - z) < 0.03); return n.length ? n.reduce((m, q) => Math.max(m, q.y), -9) : nk.y - 0.03; };
  const waistY = pel.y + 0.1, shY = nk.y - 0.06, off = 0.013;
  const strapM = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.7 });
  const trimM = new THREE.MeshStandardMaterial({ color: 0xc8202a, roughness: 0.55 });
  const tabM = new THREE.MeshStandardMaterial({ color: 0xf2c418, roughness: 0.5 });
  const parts = [];
  for (const sd of [-1, 1]) {
    const c = [];
    const xs = (t) => cx + sd * side * (0.1 - 0.012 * t);
    for (let k = 0; k <= 8; k++) { const t = k / 8, y = waistY + (shY - waistY) * t, x = xs(t); c.push(new THREE.Vector3(x, y, surf(x, y, true) + off)); }
    const xt = xs(1), zf = surf(xt, shY, true), zb = surf(xt, shY, false);
    for (let k = 1; k < 6; k++) { const a = k / 6, z = zf + (zb - zf) * a; c.push(new THREE.Vector3(xt, Math.min(shY + 0.045, Math.max(shY, topY(xt, z))) + off, z)); }
    for (let k = 0; k <= 8; k++) { const t = 1 - k / 8, y = waistY + (shY - waistY) * t, x = cx + sd * side * (0.088 + 0.012 * (1 - t)); c.push(new THREE.Vector3(x, y, surf(x, y, false) - off)); }
    const curve = new THREE.CatmullRomCurve3(c);
    const g = new THREE.TubeGeometry(curve, 48, 0.019, 7, false);
    // flatten the tube into a wide padded strap lying on the body
    { const P = g.attributes.position, tan = new THREE.Vector3(), q = new THREE.Vector3(), w = new THREE.Vector3();
      for (let k = 0; k < P.count; k++) {
        q.fromBufferAttribute(P, k); const u = Math.floor(k / 8) / 48; const ctr = curve.getPointAt(Math.min(1, u)); curve.getTangentAt(Math.min(1, u), tan);
        w.copy(q).sub(ctr); const nrm = new THREE.Vector3(ctr.x - cx, 0, ctr.z - cz); if (ctr.y > shY - 0.01) nrm.set(0, 1, 0); nrm.normalize();
        const dn = w.dot(nrm); w.addScaledVector(nrm, -dn * 0.55); P.setXYZ(k, ctr.x + w.x, ctr.y + w.y, ctr.z + w.z);
      }
      g.computeVertexNormals(); }
    parts.push([g, strapM]);
    // red piping stripe down the front of each strap
    const pg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(c.slice(0, 9).map((p) => p.clone().add(new THREE.Vector3(0, 0, 0.011)))), 20, 0.004, 4, false);
    parts.push([pg, trimM]);
  }
  // waist belt
  const ring = [];
  for (let k = 0; k < 28; k++) {
    const a = k / 28 * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
    const n = pts.filter((q) => Math.abs(q.y - waistY) < 0.03 && Math.abs(q.x - cx) < 0.165 && ((q.x - cx) * dx + (q.z - cz) * dz) > 0 && Math.abs((q.x - cx) * dz - (q.z - cz) * dx) < 0.03).map((q) => (q.x - cx) * dx + (q.z - cz) * dz).sort((a, b) => a - b);
    const r = n.length ? Math.min(0.2, n[Math.floor(n.length * 0.8)]) : 0.15;
    ring.push(new THREE.Vector3(cx + dx * (r + off), waistY, cz + dz * (r + off)));
  }
  const belt = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring, true), 56, 0.016, 6, true);
  belt.scale(1, 1.5, 1); belt.translate(0, -waistY * 0.5, 0);
  parts.push([belt, strapM]);
  // inflator pouch on the right hip with its yellow pull tab
  const hipA = side > 0 ? -0.5 : 0.5, hp = ring[Math.round(((hipA / (Math.PI * 2)) + 1) % 1 * 28) % 28];
  // a soft padded pouch: a squashed pillow, fuller at the bottom where the folded bladder sits, flat against the belt
  const pouch = new THREE.SphereGeometry(1, 20, 14);
  { const P = pouch.attributes.position; for (let k = 0; k < P.count; k++) { const x = P.getX(k), y = P.getY(k), z = P.getZ(k); const sq = (q, e) => Math.sign(q) * Math.pow(Math.abs(q), e);
      P.setXYZ(k, sq(x, 0.7) * 0.04, sq(y, 0.75) * 0.031 * (y < 0 ? 1.08 : 1), (z < 0 ? z * 0.35 : z) * 0.022); } pouch.computeVertexNormals(); }
  const ang = Math.atan2(hp.x - cx, hp.z - cz);
  pouch.rotateY(ang); pouch.translate(hp.x + Math.sin(ang) * 0.015, waistY - 0.005, hp.z + Math.cos(ang) * 0.015);
  parts.push([pouch, trimM]);
  // pull cord: a short webbing strap ending in a teardrop toggle
  const tx = hp.x + Math.sin(ang) * 0.036 + Math.cos(ang) * 0.02, tz = hp.z + Math.cos(ang) * 0.036 - Math.sin(ang) * 0.02;
  const tab = new THREE.CapsuleGeometry(0.005, 0.03, 2, 8); tab.scale(1.4, 1, 0.45); tab.rotateY(ang); tab.translate(tx, waistY - 0.038, tz); parts.push([tab, tabM]);
  const tog = new THREE.SphereGeometry(0.009, 12, 8); { const P = tog.attributes.position; for (let k = 0; k < P.count; k++) { const y = P.getY(k); P.setY(k, y * (y < 0 ? 1.6 : 1)); P.setX(k, P.getX(k) * (1 - Math.max(0, y) * 40)); } tog.computeVertexNormals(); }
  tog.rotateY(ang); tog.translate(tx, waistY - 0.064, tz); parts.push([tog, tabM]);
  // skin every piece to the nearest body vertex
  const J = body.geometry.attributes.skinIndex, W = body.geometry.attributes.skinWeight;
  const inv = body.matrixWorld.clone().invert();
  const GC = [J.getX, J.getY, J.getZ, J.getW];
  for (const [g, m] of parts) {
    const P = g.attributes.position, n = P.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let k = 0; k < n; k++) {
      v.fromBufferAttribute(P, k);
      let best = 0, bd = 1e9; for (let j = 0; j < pts.length; j += 2) { const d = pts[j].distanceToSquared(v); if (d < bd) { bd = d; best = j; } }
      for (let c = 0; c < 4; c++) { si[k * 4 + c] = GC[c].call(J, best); sw[k * 4 + c] = GC[c].call(W, best); }
      v.applyMatrix4(inv); P.setXYZ(k, v.x, v.y, v.z);
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4)); g.computeVertexNormals();
    const sm = new THREE.SkinnedMesh(g, m); sm.castShadow = true; sm.receiveShadow = true; sm.frustumCulled = false;
    body.parent.add(sm); sm.position.copy(body.position); sm.quaternion.copy(body.quaternion); sm.scale.copy(body.scale);
    sm.bind(body.skeleton, body.bindMatrix);
  }
}

// A fishing cap and wrap-around polarized sunglasses, sized from the head of the scanned angler and
// parented to the head bone so they follow every look and cast.
export function dressAngler(model) {
  model.updateMatrixWorld(true);
  const head = model.getObjectByName('head'); if (!head) return;
  const pts = [], v = new THREE.Vector3();
  let eyes = null;
  model.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const hi = o.skeleton.bones.indexOf(head); if (hi < 0) return;
    const P = o.geometry.attributes.position, J = o.geometry.attributes.skinIndex, Wt = o.geometry.attributes.skinWeight;
    const isEye = /^Eyes/.test(o.name) || /Eye/.test(o.material.name || '');
    for (let k = 0; k < P.count; k++) {
      const w = (J.getX(k) === hi ? Wt.getX(k) : 0) + (J.getY(k) === hi ? Wt.getY(k) : 0) + (J.getZ(k) === hi ? Wt.getZ(k) : 0) + (J.getW(k) === hi ? Wt.getW(k) : 0);
      if (w < 0.6) continue;
      v.fromBufferAttribute(P, k).applyMatrix4(o.matrixWorld);
      if (isEye) { if (!eyes) eyes = new THREE.Box3(); eyes.expandByPoint(v); } else pts.push(v.clone());
    }
  });
  if (pts.length < 50) return;
  const box = new THREE.Box3().setFromPoints(pts), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  // head shell: widest part of the skull above the eyes
  const top = box.max.y, rx = size.x / 2, rz = size.z / 2;
  const eyeY = eyes ? eyes.getCenter(new THREE.Vector3()).y : top - size.y * 0.42, eyeZ = eyes ? eyes.max.z : box.max.z;
  const grp = new THREE.Group();
  const capM = new THREE.MeshStandardMaterial({ name: 'Cloth_cap', color: 0x22313f, roughness: 0.88 });
  const brimM = new THREE.MeshStandardMaterial({ name: 'Cloth_capbrim', color: 0x1a2530, roughness: 0.8, side: THREE.DoubleSide });
  // embroidered front badge: a rounded orange patch with a stitched edge, and a leaping bass, instead of a flat orange block
  const badge = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 150; const g = c.getContext('2d'); if (!g) return null;
    const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    rr(6, 6, 244, 138, 40); g.fillStyle = '#e2722a'; g.fill();
    g.lineWidth = 6; g.strokeStyle = '#7a3410'; g.stroke();
    rr(18, 18, 220, 114, 30); g.setLineDash([9, 6]); g.lineWidth = 3; g.strokeStyle = '#ffd9a8'; g.stroke(); g.setLineDash([]);
    // a bass: dorsal fin, full body with a forked tail, open mouth, eye and gill line
    g.fillStyle = '#fff4e2';
    g.beginPath(); g.moveTo(104, 46); g.lineTo(112, 30); g.lineTo(122, 37); g.lineTo(132, 31); g.lineTo(140, 47); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(60, 72); g.quadraticCurveTo(70, 48, 100, 45); g.bezierCurveTo(130, 42, 158, 54, 178, 74); g.lineTo(204, 58); g.lineTo(196, 86); g.lineTo(212, 110); g.lineTo(182, 96);
    g.bezierCurveTo(158, 108, 118, 108, 92, 100); g.bezierCurveTo(80, 96, 70, 92, 64, 86); g.lineTo(50, 92); g.lineTo(60, 80); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(118, 102); g.lineTo(124, 116); g.lineTo(134, 104); g.closePath(); g.fill();
    g.fillStyle = '#7a3410'; g.beginPath(); g.arc(78, 63, 4.5, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#e2722a'; g.lineWidth = 3; g.beginPath(); g.moveTo(92, 54); g.quadraticCurveTo(100, 72, 92, 92); g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  })();
  const patchM = badge ? new THREE.MeshStandardMaterial({ map: badge, transparent: true, alphaTest: 0.35, roughness: 0.75 }) : new THREE.MeshStandardMaterial({ color: 0xe8792a, roughness: 0.6 });
  const base = eyeY + (top - eyeY) * 0.4, crownH = (top - base) * 1.18, cx = rx * 1.09, cz = rz * 1.07;
  // ball-cap crown: a dome that sits low on the forehead and a touch higher at the back
  const cg = new THREE.SphereGeometry(1, 30, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
  { const p = cg.attributes.position; for (let k = 0; k < p.count; k++) { const z = p.getZ(k), y = p.getY(k); p.setY(k, y * (1 - 0.12 * y) - Math.max(0, -z) * 0.1 * (1 - y)); } cg.computeVertexNormals(); }
  // a cap that has seen a few seasons: sun-faded toward the top of the crown, a darker sweat line just above the brim
  const crownM = capM.clone(); crownM.name = 'Cloth_cap';
  crownM.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vCap;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCap = position;');
    sh.fragmentShader = 'varying vec3 vCap;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      { float y = vCap.y, a = atan(vCap.x, vCap.z), n = sin(a * 7.0) * 0.5 + sin(a * 13.0 + 1.7) * 0.3 + sin(a * 23.0) * 0.2;
        diffuseColor.rgb *= mix(1.0, 1.32, smoothstep(0.35, 1.0, y) * (0.85 + 0.15 * n));
        float band = smoothstep(0.03, 0.07, y) * (1.0 - smoothstep(0.13 + 0.04 * n, 0.2 + 0.05 * n, y)) * smoothstep(-0.2, 0.4, vCap.z + 0.3);
        diffuseColor.rgb *= 1.0 - band * 0.22; }`);
  };
  crownM.customProgramCacheKey = () => 'cap-faded-sweat';
  const crown = new THREE.Mesh(cg, crownM); crown.scale.set(cx, crownH, cz); crown.position.set(c.x, base, c.z); grp.add(crown);
  const button = new THREE.Mesh(new THREE.SphereGeometry(rx * 0.09, 10, 6), capM); button.position.set(c.x, base + crownH * 0.88, c.z); grp.add(button);
  // panel seams and a bright logo patch on the front panel
  const patch = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 6, Math.PI / 2 - 0.26, 0.52, Math.PI * 0.27, Math.PI * 0.11), patchM);
  patch.scale.set(cx * 1.01, crownH * 1.01, cz * 1.01); patch.position.copy(crown.position); grp.add(patch);
  // curved visor: a strip from the crown's front edge out about seven centimetres, bowed down at the sides
  const N = 18, L = rz * 0.85, vp = [], vi = [];
  for (let k = 0; k <= N; k++) {
    const t = -1.15 + 2.3 * k / N, sx = Math.sin(t), cs = Math.cos(t);
    const ix = cx * sx, iz = cz * cs, ox = cx * 1.02 * sx, oz = cz * cs + L * Math.pow(Math.max(cs, 0), 0.8);
    const droop = 0.35 * sx * sx * L;
    vp.push(ix, -droop * 0.3, iz, ox, -droop - L * 0.12, oz);
  }
  for (let k = 0; k < N; k++) { const a0 = k * 2; vi.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2); }
  const vg = new THREE.BufferGeometry(); vg.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3)); vg.setIndex(vi); vg.computeVertexNormals();
  const visor = new THREE.Mesh(vg, brimM); visor.position.set(c.x, base + 0.002, c.z); grp.add(visor);
  const v2 = new THREE.Mesh(vg, capM); v2.position.set(c.x, base + 0.008, c.z); grp.add(v2);
  // wrap-around sunglasses: two mirrored blue lenses, a bridge and arms back to the ears
  const lensM = new THREE.MeshPhysicalMaterial({ color: 0x18346e, metalness: 0.9, roughness: 0.06, clearcoat: 1, side: THREE.DoubleSide });
  const frameM = new THREE.MeshPhysicalMaterial({ color: 0x0c0c0e, roughness: 0.35, clearcoat: 1 });
  const gr = rx * 1.02, gz = eyeZ + 0.012 - gr, gh = Math.max(0.03, (top - eyeY) * 0.2), gy = eyeY + gh * 0.05;
  const lensGeo = (t0, t1) => {
    const g = new THREE.CylinderGeometry(gr, gr, gh, 14, 6, true, t0, t1 - t0), p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const th = Math.atan2(p.getX(k), p.getZ(k)), u = (th - t0) / (t1 - t0) * 2 - 1, y = p.getY(k) / gh * 2;
      const hh = Math.sqrt(Math.max(0.05, 1 - Math.pow(Math.abs(u), 3))) * (y < 0 ? (0.85 + 0.15 * u * Math.sign(t0 + t1)) : 1);
      p.setY(k, (y * hh * gh) / 2);
    }
    g.computeVertexNormals(); return g;
  };
  // raindrops beading on the lenses when it rains: little bright beads with a dark rim, more as he gets wetter
  lensM.onBeforeCompile = (sh) => {
    sh.uniforms.uRainK = RAINK;
    sh.vertexShader = 'varying vec3 vLens;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLens = position;');
    sh.fragmentShader = 'uniform float uRainK;\nvarying vec3 vLens;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (uRainK > 0.02) { vec2 q = vec2(atan(vLens.x, vLens.z) * 24.0, vLens.y * 270.0), id = floor(q), f = fract(q) - 0.5;
        float h = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453), h2 = fract(h * 17.31);
        float r = length(f - (vec2(h, h2) - 0.5) * 0.4), on = step(h2, uRainK * 0.45);
        float bead = (1.0 - smoothstep(0.12, 0.2, r)) * on, rim = smoothstep(0.14, 0.2, r) * (1.0 - smoothstep(0.2, 0.26, r)) * on;
        totalEmissiveRadiance += vec3(0.32, 0.36, 0.4) * bead * (0.6 + 0.4 * smoothstep(0.12, 0.0, length(f - vec2(-0.05, 0.05)))); diffuseColor.rgb *= 1.0 - rim * 0.5; }`);
  };
  lensM.customProgramCacheKey = () => 'lens-raindrops';
  lensM.vertexColors = true; // gradient tint: darkest across the top of the lens, a touch lighter low down
  const tint = (g) => { const p = g.attributes.position, col = []; for (let k = 0; k < p.count; k++) { const y = p.getY(k) / gh + 0.5, v = 0.55 + 0.45 * Math.min(1, Math.max(0, 1 - y)); col.push(v * 0.85, v * 0.92, v); } g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g; };
  const lensL = new THREE.Mesh(tint(lensGeo(0.07, 0.95)), lensM), lensR = new THREE.Mesh(tint(lensGeo(-0.95, -0.07)), lensM);
  const gls = new THREE.Group(), glsPivot = new THREE.Vector3(); grp.add(gls); // the glasses ride in their own group so he can push them up onto his cap after dark
  for (const l of [lensL, lensR]) { l.position.set(c.x, gy, gz); gls.add(l); }
  const topBar = new THREE.Mesh(new THREE.CylinderGeometry(gr * 1.004, gr * 1.004, gh * 0.16, 24, 1, true, -1.0, 2.0), frameM);
  topBar.position.set(c.x, gy + gh * 0.45, gz); gls.add(topBar);
  // temple arms: slim rounded arms from a hinge at each lens corner, running back over the ear and hooking down behind it (was a flat box)
  for (const sx of [-1, 1]) {
    const hx = c.x + sx * gr * Math.sin(0.98), hy = gy + gh * 0.3, hz = gz + gr * Math.cos(0.98), L = rz * 1.25;
    const pts = [[0, 0, 0], [0.002, 0.0005, -L * 0.25], [0.005, 0.001, -L * 0.55], [0.0075, 0, -L * 0.85], [0.0075, -0.008, -L * 1.0], [0.006, -0.02, -L * 1.06]]
      .map(([x, y, z]) => new THREE.Vector3(hx + sx * x, hy + y, hz + z));
    const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 1, 6, false), tp = tg.attributes.position;
    // taper: thick at the hinge, thinner over the ear, a rounded tip; flattened a little top to bottom
    { const cen = new THREE.CatmullRomCurve3(pts).getSpacedPoints(24); for (let k = 0; k < tp.count; k++) { const seg = Math.floor(k / 7), q = cen[Math.min(24, seg)], t = seg / 24;
      const r = 0.0028 * (1 - 0.35 * t) * (t > 0.92 ? 1.25 : 1), dx = tp.getX(k) - q.x, dy = tp.getY(k) - q.y, dz = tp.getZ(k) - q.z, l = Math.hypot(dx, dy, dz) || 1;
      tp.setXYZ(k, q.x + dx / l * r * 0.8, q.y + dy / l * r * 1.15, q.z + dz / l * r); } tg.computeVertexNormals(); }
    gls.add(new THREE.Mesh(tg, frameM));
    const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.0034, 0.0034, 0.008, 10), frameM); hinge.position.set(hx, hy, hz - 0.002); gls.add(hinge);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.0036, 8, 6), frameM); tip.position.copy(pts[pts.length - 1]); gls.add(tip);
    glsPivot.set(c.x, hy, hz - L * 0.85);
  }
  bakeGroup(gls);
  // the back of the cap: six stitched panel seams, an arched opening over the hair with the snapback strap across it
  {
    const onCap = (th, ph, r = 1.012) => { const sy = Math.cos(th), sx2 = Math.sin(th) * Math.sin(ph), sz = Math.sin(th) * Math.cos(ph);
      const y = sy * (1 - 0.12 * sy) - Math.max(0, -sz) * 0.1 * (1 - sy); return new THREE.Vector3(c.x + sx2 * cx * r, base + y * crownH * r, c.z + sz * cz * r); };
    const seamM = new THREE.MeshStandardMaterial({ color: 0x141c25, roughness: 0.9 });
    for (let k = 0; k < 6; k++) { const ph = k / 6 * Math.PI * 2 + Math.PI / 6, pts = []; for (let i = 1; i <= 10; i++) pts.push(onCap(i / 10 * Math.PI * 0.48, ph, 1.008)); grp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.0012, 4), seamM)); }
    const patch = (ph0, ph1, thTop, thBot, r, mat) => { // a small surface patch on the crown between two longitudes; thTop(ph) gives its upper edge
      const P = [], I = [], NU = 12, NV = 6;
      for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const ph = ph0 + (ph1 - ph0) * i / NU, t0 = thTop(ph), th = t0 + (thBot - t0) * j / NV, q = onCap(th, ph, r); P.push(q.x, q.y, q.z); }
      for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + NU + 1; I.push(a, a + 1, b, a + 1, b + 1, b); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat); m.material.side = THREE.DoubleSide; grp.add(m); return m;
    };
    const W2 = 0.38, arch = (ph) => Math.PI / 2 - 0.36 * Math.sqrt(Math.max(0, 1 - Math.pow((ph - Math.PI) / W2, 2)));
    patch(Math.PI - W2, Math.PI + W2, arch, Math.PI / 2, 1.014, new THREE.MeshStandardMaterial({ color: 0x17110c, roughness: 0.95 })); // hair showing through the opening
    patch(Math.PI - W2 - 0.04, Math.PI + W2 + 0.04, () => Math.PI / 2 - 0.085, Math.PI / 2 + 0.01, 1.02, new THREE.MeshStandardMaterial({ color: 0x1a2530, roughness: 0.8 })); // the strap
    const snapM = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.8, roughness: 0.35 });
    for (const d of [-0.12, 0, 0.12]) { const q = onCap(Math.PI / 2 - 0.045, Math.PI + d, 1.035), sn = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 8, 6), snapM); sn.position.copy(q); grp.add(sn); }
  }
  // sunglass retainer cord from the ends of the arms, looping down behind the neck
  {
    const cordM = new THREE.MeshStandardMaterial({ color: 0x2a6a8a, roughness: 0.8 }), endY = gy + gh * 0.3, endZ = gz + gr * Math.cos(0.98) - rz * 1.22;
    const pts = [new THREE.Vector3(c.x + gr * Math.sin(0.98), endY, endZ), new THREE.Vector3(c.x + rx * 0.75, endY - 0.07, c.z - rz * 1.02), new THREE.Vector3(c.x, endY - 0.115, c.z - rz * 1.1), new THREE.Vector3(c.x - rx * 0.75, endY - 0.07, c.z - rz * 1.02), new THREE.Vector3(c.x - gr * Math.sin(0.98), endY, endZ)];
    grp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.0016, 5), cordM));
  }
  for (const o of grp.children) o.castShadow = true;
  bakeGroup(grp);
  // re-express in the head bone's frame so it rides on the head
  head.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(head.matrixWorld).invert();
  for (const o of grp.children.slice()) { o.updateMatrix(); o.matrix.premultiply(inv); o.matrix.decompose(o.position, o.quaternion, o.scale); o.castShadow = true; head.add(o); }
  // glasses up: swing the frames up about the arms' rest over the ears, onto the front of the cap
  { const M0 = gls.matrix.clone(), Ph = glsPivot.clone().applyMatrix4(inv), ax = new THREE.Vector3(1, 0, 0).transformDirection(inv), upH = new THREE.Vector3(0, 1, 0).transformDirection(inv), fwH = new THREE.Vector3(0, 0, 1).transformDirection(inv), T1 = new THREE.Matrix4(), R1 = new THREE.Matrix4(), T2 = new THREE.Matrix4(), M = new THREE.Matrix4(); let last = -1;
    head.userData.glassUp = (k) => { if (Math.abs(k - last) < 0.002) return; last = k; const lift = upH.clone().multiplyScalar(GLASS_DY * k).addScaledVector(fwH, GLASS_DZ * k); T1.makeTranslation(Ph.x + lift.x, Ph.y + lift.y, Ph.z + lift.z); R1.makeRotationAxis(ax, -k * GLASS_UP); T2.makeTranslation(-Ph.x, -Ph.y, -Ph.z);
      M.copy(T1).multiply(R1).multiply(T2).multiply(M0); M.decompose(gls.position, gls.quaternion, gls.scale); }; }
}
const GLASS_UP = 0.24, GLASS_DY = 0.075, GLASS_DZ = 0.03;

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
    // one shared material per surface; each part's plank repeat is baked into its UVs so the parts can merge
    const deckM = patchUnderwater(new THREE.MeshStandardMaterial({ map: d, normalMap: n, roughness: 0.9, color: 0xd8c8b0, envMapIntensity: 0.5 }), { caustics: true });
    const wallM = patchUnderwater(new THREE.MeshStandardMaterial({ map: d, normalMap: n, roughness: 0.9, color: 0x9a7a62, envMapIntensity: 0.5 }), { caustics: false });
    for (const g of world.docks || []) {
      g.traverse((o) => {
        if (!o.isMesh || !o.geometry.parameters) return;
        const p = o.geometry.parameters, isWall = o.material.color.getHex() === 0x6b4630;
        if (o.geometry.type === 'ConeGeometry') return;
        let rx = 1, ry = 1;
        if (o.geometry.type === 'BoxGeometry') { rx = Math.max(1, Math.round(p.width / 1.6)); ry = Math.max(1, Math.round(Math.max(p.depth, p.height) / 2)); }
        else { rx = 0.5; ry = Math.max(1, Math.round(p.height / 2)); }
        const geo = o.geometry.clone(), uv = geo.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * rx, uv.getY(k) * ry);
        o.geometry = geo; o.material = isWall ? wallM : deckM;
      });
      const groups = []; g.traverse((o) => { if (o.isGroup || o === g) groups.push(o); });
      for (const grp of groups) bakeGroup(grp);
    }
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
    const gl = await loadGLB('angler'); if (!gl || !ctx.angler) { window.__anglerOK = false; return; }
    const angler = ctx.angler, model = gl.scene;
    const box = new THREE.Box3().setFromObject(model), h = box.max.y - box.min.y;
    const sc = 1.78 / h; model.scale.setScalar(sc); model.position.y = -box.min.y * sc;
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = !/Eye|Iris|Cornea/.test(o.material.name) && o.material.name !== "Eyebrow"; o.receiveShadow = true; o.frustumCulled = false;
        const m = o.material; m.envMapIntensity = 0.7;
        if (m.name === 'Skin') { m.roughness = 0.58; }
        else if (/Cloth/.test(m.name)) { m.roughness = Math.max(m.roughness, 0.85); }
        if (/Hair|Eyebrow|Eyelash/.test(m.name)) { m.alphaTest = 0.4; m.transparent = false; m.side = THREE.DoubleSide; m.depthWrite = true; }
      }
    });
    for (const c of angler.children.slice()) c.visible = false;
    window.__anglerModel = model;
    try { dressAngler(model); } catch (e) { console.warn('cap and glasses skipped', e); }
    try { dressPFD(model); } catch (e) { console.warn('life jacket skipped', e); }
    try { detailAngler(model); } catch (e) { console.warn('skin detail skipped', e); }
    try { dressGear(model); } catch (e) { console.warn('belt gear skipped', e); }
    let hoodDown = [], hoodUp = [];
    try { hoodDown = dressHood(model) || []; } catch (e) { console.warn('hood skipped', e); }
    try { hoodUp = dressHoodUp(model) || []; } catch (e) { console.warn('raised hood skipped', e); }
    if (hoodUp.length) angler.userData.hoodUp = (on) => { for (const o of hoodDown) o.visible = !on; for (const o of hoodUp) o.visible = on; };
    angler.add(model);
    const B = (n) => model.getObjectByName(n);
    const bones = ['clavicle_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'upperarm_l', 'lowerarm_l', 'hand_l', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r'].reduce((o, n) => (o[n] = B(n), o), {});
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
      // the index-to-pinky axis runs the same way on both hands, so the left hand turns the other way to close into its palm
      if (side === 'l') k = -k;
      const h = bones['hand_' + side], i1 = bones['index_01_' + side], p1 = bones['pinky_01_' + side], m1 = bones['middle_01_' + side]; if (!h || !i1 || !p1 || !m1) return;
      i1.getWorldPosition(va); p1.getWorldPosition(vb); ax.copy(va).sub(vb).normalize();
      h.getWorldPosition(vc); m1.getWorldPosition(hd); hd.sub(vc).normalize();
      for (const f of ['index', 'middle', 'ring', 'pinky']) [1.0, 1.2, 0.8].forEach((a, j) => { const b = bones[`${f}_0${j + 1}_${side}`]; if (b) rotW(b, ax, a * k); });
      const t1 = bones['thumb_01_' + side], t2 = bones['thumb_02_' + side], t3 = bones['thumb_03_' + side]; if (t1) rotW(t1, hd, 0.5 * k);
      // the thumb's own joints bend in toward the palm, so it wraps whatever the hand holds instead of standing straight up
      if (t2 && t3) {
        const kk = Math.abs(k), pal = vt.crossVectors(ax, hd).multiplyScalar(side === 'l' ? -1 : 1).normalize(); // palm side of the hand
        for (const [tb, a] of [[t2, 0.45], [t3, 0.55]]) { tb.getWorldPosition(va); (tb === t2 ? t3 : null)?.getWorldPosition(vb); if (tb === t3) { t2.getWorldPosition(vb); vb.sub(va).negate(); } else vb.sub(va);
          const fx = vb.normalize().clone().cross(pal).normalize(); rotW(tb, fx, a * kk); }
      }
    };
    let curlSign = 1;
    // grip: a point in the right palm the rod butt follows
    const grip = new THREE.Object3D(); if (bones.hand_r) { bones.hand_r.add(grip); grip.position.set(0, 0.08 / sc, 0); }
    angler.userData.handR = grip;
    let raise = 0, fight = 0; const baseY = model.position.y;
    // body motion: wind-up and follow-through on the cast, leaning back into a fish, and a little breathing at rest
    let lastMode = '', modeT = 0, clock = 0, lean = 0, twist = 0, snapTw = 0, slamY = 0, slamV = 0, headY = 0, headP = 0, sway = 0, kneel = 0, sit = 0, breathPh = 0, castShift = 0, stretchT = -1, stretchNext = 20, steerS = 0;
    const qAx = new THREE.Quaternion(), qPar = new THREE.Quaternion(), tAx = new THREE.Vector3();
    const tilt = (bn, x, y, a, z = 0) => {
      const b = bones[bn]; if (!b || Math.abs(a) < 1e-4) return;
      angler.getWorldQuaternion(qp); tAx.set(x, y, z).applyQuaternion(qp);
      b.parent.getWorldQuaternion(qPar); tAx.applyQuaternion(qPar.invert()).normalize();
      b.quaternion.premultiply(qAx.setFromAxisAngle(tAx, a));
    };
    const qBal = new THREE.Quaternion(), vBal = new THREE.Vector3(); let balX = 0, balZ = 0;
    angler.userData.pose = (mode, power, dt) => {
      const tr = mode === 'charge' ? 0.4 + power * 0.6 : 0, tf = mode === 'fight' ? 1 : mode === 'bite' ? 0.5 : 0;
      raise += (tr - raise) * Math.min(1, dt * 10); fight += (tf - fight) * Math.min(1, dt * 4);
      if (mode !== lastMode) { lastMode = mode; modeT = 0; } modeT += dt; clock += dt;
      let tl = Math.sin(clock * 1.5) * 0.012, tt = 0;
      if (mode === 'charge') { tl = -0.1 * power; tt = -0.32 * power; }
      else if (mode === 'flight') { const k = Math.exp(-modeT * 2.2); tl = 0.2 * k + 0.04; tt = 0.18 * k; }
      else if (mode === 'fight') { const tn = angler.userData.tension || 0; tl = -0.1 - tn * 0.2 + Math.sin(clock * 1.3) * 0.03; tt = Math.sin(clock * 0.7) * 0.06 - (angler.userData.rodSide || 0) * 0.28; }
      else if (mode === 'bite') tl = Math.min(1, modeT * 4) * 0.15 + Math.sin(clock * 11) * 0.006; // feels the tap: leans in over the rod, coiled for the hookset
      else if (mode === 'drive') tl = 0.26 - sit * 0.2; // seated at the wheel he sits nearly upright
      else if (mode === 'catch') tl = angler.userData.bigCatch ? 0.5 + Math.sin(clock * 0.9) * 0.03 : modeT < 0.75 ? 0.42 * (1 - modeT / 0.75) : 0.03;
      else if (mode === 'retrieve') tl += 0.05 - (angler.userData.snagPull || 0) * 0.22;
      const rk = angler.userData.releaseK || 0;
      if (rk > 0.001) tl = tl * (1 - rk) + rk * (1.75 + Math.sin(clock * 1.1) * 0.03); // bent right over the gunwale to put a fish back
      // a fish too big to lift: he drops to a knee-bend crouch and leans out over the side to hold it
      kneel += ((mode === 'catch' && angler.userData.bigCatch ? 1 : 0) - kneel) * Math.min(1, dt * 3);
      const deep = rk; // releasing: down on his knees, not just a crouch
      sit += ((mode === 'drive' && !angler.userData.standToDrive ? 1 : 0) - sit) * Math.min(1, dt * 4); // driving: sat in the driver's seat
      const jo = angler.userData.jolt || 0; if (jo > 0) { tl -= 0.28 * jo; angler.userData.jolt = Math.max(0, jo - dt * 3.5); }
      const kk = Math.min(1, dt * (mode === 'flight' || jo > 0 ? 14 : 6)); lean += (tl - lean) * kk; twist += (tt - twist) * kk;
      for (const [k, q] of rest) bones[k].quaternion.copy(q);
      tilt('spine_01', 1, 0, lean * 0.35); tilt('spine_02', 1, 0, lean * 0.4); tilt('spine_03', 1, 0, lean * 0.25);
      { const bw = angler.userData.bow || 0; if (bw > 0.01) { tilt('spine_02', 1, 0, bw * 0.24); tilt('spine_03', 1, 0, bw * 0.14); tilt('head', 1, 0, -bw * 0.12); } } // bowing to a jumping fish
      tilt('spine_02', 0, 1, twist * 0.5); tilt('spine_03', 0, 1, twist * 0.5);
      tilt('neck_01', 1, 0, -lean * 0.5);
      // head and eyes follow the lure, the fish, or the spot he's aiming at
      const lk = angler.userData.look;
      let ty = 0, tp = 0;
      if (lk && bones.head) {
        model.updateMatrixWorld(true); bones.head.getWorldPosition(va); vb.copy(lk).sub(va);
        angler.getWorldQuaternion(qp); vb.applyQuaternion(qp.invert());
        const rawY = Math.atan2(vb.x, vb.z); ty = Math.max(-0.75, Math.min(0.75, rawY));
        // a sudden thing well off to the side (a fish blowing up): the chest turns with the head to reach it
        if (angler.userData.snapLook) { const ex = Math.sign(rawY) * Math.min(0.55, Math.max(0, Math.abs(rawY) - 0.6)); snapTw += (ex - snapTw) * Math.min(1, dt * 7); }
        tp = Math.max(-0.35, Math.min(0.6, Math.atan2(-vb.y, Math.hypot(vb.x, vb.z)) - lean * 0.3));
      } else if (mode === 'drive') { ty = Math.sin(clock * 0.23) * 0.25; tp = 0.05; }
      else { ty = Math.sin(clock * 0.31) * 0.2; tp = 0.15; }
      // reactions: hangs his head after losing one, shakes it after a miss, hops and looks up after a big one
      const rc = angler.userData.react; let shake = 0, hop = 0;
      if (rc) {
        rc.t += dt; const rt = rc.t / rc.dur, env = rt <= 0 ? 0 : Math.sin(Math.min(1, rt) * Math.PI);
        if (rc.kind === 'lost') { tilt('spine_03', 1, 0, 0.22 * env); tp += 0.5 * env; shake = Math.sin(clock * 8) * 0.22 * env; }
        else if (rc.kind === 'miss') { tp += 0.2 * env; shake = Math.sin(clock * 13) * 0.3 * env; }
        else if (rc.kind === 'release') { tilt('spine_03', 1, 0, 0.35 * env); tilt('spine_02', 1, 0, 0.2 * env); tp += 0.45 * env; }
        else if (rc.kind === 'cheer') { tp -= 0.4 * env; hop = Math.abs(Math.sin(rt * Math.PI * 3)) * 0.05 * env; }
        else if (rc.kind === 'shrug') { const sh = Math.sin(Math.min(1, rt * 1.6) * Math.PI); tilt('clavicle_l', 0, 0, 0.22 * sh, 1); tilt('clavicle_r', 0, 0, -0.22 * sh, 1); tilt('head', 0, 0, 0.16 * env, 1); }
        if (rt >= 1) angler.userData.react = null;
      }
      // the hull slamming down off a wave: he's jolted down into the seat (or into his knees standing), his head nodding with it, then rides back up
      { const hit = angler.userData.slamHit || 0; if (hit > 0) { slamV -= hit * 0.9; angler.userData.slamHit = 0; }
        slamV += (-slamY * 260 - slamV * 16) * dt; slamY += slamV * dt; if (Math.abs(slamY) < 1e-4 && Math.abs(slamV) < 1e-3) slamY = slamV = 0;
        if (slamY !== 0) { tp -= slamY * 5; tilt('spine_03', 1, 0, -slamY * 2.2); } }
      model.position.y = slamY + baseY + hop - fight * 0.035 - kneel * 0.2 - deep * 0.66 - sit * (angler.userData.sitDrop ?? 0.38);
      // shifting weight from foot to foot while he waits
      const idle = mode === 'aim' || mode === 'drive' || (mode === 'retrieve' && fight < 0.1);
      sway += ((idle ? Math.sin(clock * 0.45) * 0.022 : 0) - sway) * Math.min(1, dt * 2); model.position.x = sway;
      if (idle) { tilt('spine_01', 0, 1, Math.sin(clock * 0.45) * 0.04); }
      // casting: the hips rock back onto the rear foot as he loads the rod, then drive forward through the release; the feet stay planted
      const csT = mode === 'charge' ? -0.045 * power : mode === 'flight' ? 0.055 * Math.exp(-modeT * 2.0) : 0;
      castShift += (csT - castShift) * Math.min(1, dt * (mode === 'flight' ? 12 : 6)); model.position.z = castShift;
      // breathing: the chest lifts and settles, quicker and deeper while he fights a fish; the neck takes it back out so the head stays steady
      // after a long fight he is winded for a while: big, quick breaths that lift his shoulders
      const wnd = angler.userData.winded || 0;
      breathPh += dt * Math.PI * 2 * (0.24 + fight * 0.22 + wnd * 0.32); const br = Math.max(0, Math.sin(breathPh)) * (0.018 + fight * 0.02 + wnd * 0.03);
      tilt('spine_03', 1, 0, -br); tilt('neck_01', 1, 0, br * 0.8);
      if (wnd > 0.02) { const sh = Math.max(0, Math.sin(breathPh)) * wnd * 0.06; tilt('clavicle_l', 0, 0, sh, 1); tilt('clavicle_r', 0, 0, -sh, 1); }
      // at the wheel: he leans into the turns and his head keeps level, and the hull's slap on the chop jolts through his back
      const stT = mode === 'drive' ? (angler.userData.steer || 0) : 0, spK = mode === 'drive' ? (angler.userData.speedK || 0) : 0;
      steerS += (stT - steerS) * Math.min(1, dt * 2.5);
      if (Math.abs(steerS) > 0.002) { tilt('spine_02', 0, 0, steerS * 0.09, 1); tilt('spine_03', 0, 0, steerS * 0.07, 1); tilt('neck_01', 0, 0, -steerS * 0.1, 1); }
      if (spK > 0.05) { const jb = (Math.sin(clock * 9.3) * 0.6 + Math.sin(clock * 14.1 + 1.3) * 0.4) * 0.018 * spK; tilt('spine_03', 1, 0, jb); tilt('head', 1, 0, -jb * 0.6); }
      // now and then, waiting on a cast, he works the stiffness out: rolls his head toward one shoulder, then the other, and arches his upper back
      if (mode === 'aim' && modeT > 3 && (angler.userData.walkK || 0) < 0.1 && stretchT < 0) { stretchNext -= dt; if (stretchNext < 0) { stretchT = 0; stretchNext = 35 + Math.random() * 35; } }
      if (stretchT >= 0) {
        stretchT += dt; const u = stretchT / 2.8;
        if (u >= 1 || mode !== 'aim') stretchT = -1;
        else { const env = Math.sin(Math.PI * u), roll = Math.sin(u * Math.PI * 2) * 0.27 * env;
          tilt('neck_01', 0, 0, roll * 0.45, 1); tilt('head', 0, 0, roll * 0.55, 1); tilt('spine_03', 1, 0, -0.07 * env * env); tilt('head', 1, 0, 0.05 * env * env); }
      }
      if (!angler.userData.snapLook) snapTw *= Math.max(0, 1 - dt * 3);
      { const hu = angler.userData.hunch || 0; if (hu > 0.01) { tp += 0.32 * hu; tilt('clavicle_l', 0, 0, 0.16 * hu, 1); tilt('clavicle_r', 0, 0, -0.16 * hu, 1); tilt('spine_03', 1, 0, 0.08 * hu); } }
      if (Math.abs(snapTw) > 0.005) { tilt('spine_02', 0, 1, snapTw * 0.45); tilt('spine_03', 0, 1, snapTw * 0.55); }
      const hk = Math.min(1, dt * (angler.userData.snapLook ? 11 : 5)); headY += (ty - headY) * hk; headP += (tp - headP) * hk;
      tilt('neck_01', 0, 1, headY * 0.45); tilt('head', 0, 1, headY * 0.55 + shake);
      tilt('neck_01', 1, 0, headP * 0.4); tilt('head', 1, 0, headP * 0.6);
      model.updateMatrixWorld(true);
      // balance: as the boat rocks, he rides it from the hips, leaning back against the tilt so his head stays level instead of rocking with the hull
      { angler.getWorldQuaternion(qBal); vBal.set(0, 1, 0).applyQuaternion(qBal.invert()); // world up, seen from his own frame
        const ang = Math.acos(Math.min(1, Math.max(-1, vBal.y))), k = (1 - sit) * (1 - deep) * (1 - kneel * 0.5) * (1 - Math.min(1, angler.userData.walkK || 0));
        balX += ((ang > 1e-4 ? vBal.z / Math.sin(ang) : 0) * ang - balX) * Math.min(1, dt * 6); balZ += ((ang > 1e-4 ? -vBal.x / Math.sin(ang) : 0) * ang - balZ) * Math.min(1, dt * 6);
        if (k > 0.01 && Math.hypot(balX, balZ) > 0.002) { const a = Math.hypot(balX, balZ), ux = balX / a, uz = balZ / a, A = Math.min(a, 0.25) * k;
          tilt('spine_01', ux, 0, A * 0.35, uz); tilt('spine_02', ux, 0, A * 0.25, uz); tilt('spine_03', ux, 0, A * 0.15, uz); tilt('neck_01', ux, 0, A * 0.1, uz); tilt('head', ux, 0, A * 0.1, uz); } }
      // legs: relaxed stance, knees a touch bent
      // fighting stance: feet wider, knees bent, sitting back into the pull
      const wide = fight * 0.13 + kneel * 0.08 + deep * 0.1, bend = fight * (0.2 + (angler.userData.tension || 0) * 0.15) + kneel * 0.8 + deep * 2.8;
      const Lp = (a, b) => V(a.x + (b.x - a.x) * sit, a.y + (b.y - a.y) * sit, a.z + (b.z - a.z) * sit);
      // walking: legs swing in turn, the back leg's knee folds as it comes through
      const wk = angler.userData.walkK || 0, ph = angler.userData.walkPh || 0;
      if (wk > 0.01) { const sw = Math.sin(ph) * 0.5 * wk, fl = (c) => Math.max(0, c) * 0.7 * wk;
        aim('thigh_l', 'calf_l', V(0.08, -1, 0.06 + sw)); aim('thigh_r', 'calf_r', V(-0.08, -1, 0.06 - sw));
        aim('calf_l', 'foot_l', V(0.05, -1, -0.05 - fl(Math.cos(ph)))); aim('calf_r', 'foot_r', V(-0.05, -1, -0.05 - fl(-Math.cos(ph))));
        model.position.y += Math.abs(Math.cos(ph)) * 0.025 * wk;
      } else {
      const shf = angler.userData.shuffle, shk = shf && shf.k > 0.02 ? shf.k : 0, cp = idle && mode !== 'drive' && sit < 0.1 && fight < 0.1 ? sway / 0.022 : 0; // weight on one leg: the other knee eases off
      const lfL = (shk ? Math.max(0, Math.sin(shf.ph)) * 0.4 * shk : 0) + Math.max(0, -cp) * 0.13, lfR = (shk ? Math.max(0, -Math.sin(shf.ph)) * 0.4 * shk : 0) + Math.max(0, cp) * 0.13;
      aim('thigh_l', 'calf_l', Lp(V(0.08 + wide, -1, 0.06 + bend - castShift * 1.1 + lfL * 0.6), V(0.14, -0.3, 1))); aim('thigh_r', 'calf_r', Lp(V(-0.08 - wide, -1, 0.06 + bend - castShift * 1.1 + lfR * 0.6), V(-0.14, -0.3, 1)));
      aim('calf_l', 'foot_l', Lp(V(0.05 + wide * 0.3, -1, -0.05 - bend * 0.9 - castShift * 1.1 - lfL), V(0.06, -1, 0.12))); aim('calf_r', 'foot_r', Lp(V(-0.05 - wide * 0.3, -1, -0.05 - bend * 0.9 - castShift * 1.1 - lfR), V(-0.06, -1, 0.12)));
      }
      const up = fight * 0.55;
      // follow-through: after the release the casting arm drives forward and down toward the target
      const ft = mode === 'flight' ? Math.exp(-modeT * 2.6) * (angler.userData.castKind === 'pitch' ? 0.4 : 1) : 0;
      aim('upperarm_r', 'lowerarm_r', V(-0.28 - raise * 0.2 + ft * 0.08, -0.85 + raise * 0.75 + up * 0.3 + ft * 0.35, 0.42 + raise * 0.1 + ft * 0.5));
      const sn = angler.userData.snap || 0; if (sn > 0) angler.userData.snap = Math.max(0, sn - dt * 5);
      aim('lowerarm_r', 'hand_r', V(-0.02, -0.05 + raise * 1.2 + up + ft * 0.1 - Math.sin(sn * Math.PI) * 0.7, 1 - raise * 0.5 + ft * 0.3));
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
    angler.userData.headBone = bones.head; angler.userData.thighL = bones.thigh_l; angler.userData.calfL = bones.calf_l;
    // a foot on the trolling motor pedal: two-bone leg IK with the knee pointing forward
    angler.userData.footOn = (sd, target, k = 1) => {
      const u = bones['thigh_' + sd], l = bones['calf_' + sd], h = bones['foot_' + sd]; if (!u || !l || !h || k <= 0.01) return;
      model.updateMatrixWorld(true); u.getWorldPosition(S); l.getWorldPosition(E); h.getWorldPosition(H);
      const L1 = S.distanceTo(E), L2 = E.distanceTo(H);
      T.copy(H).lerp(target, k); dir.copy(T).sub(S); let d = dir.length(); d = Math.min(Math.max(d, 0.1), (L1 + L2) * 0.995); dir.normalize();
      angler.getWorldQuaternion(qp); pole.set(sd === 'l' ? 0.1 : -0.1, 0.2, 1).applyQuaternion(qp); pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const a = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
      const kneeDir = dir.clone().multiplyScalar(Math.cos(a)).addScaledVector(pole, Math.sin(a)), inv = qp.clone().invert();
      aim('thigh_' + sd, 'calf_' + sd, kneeDir.applyQuaternion(inv)); l.getWorldPosition(E); aim('calf_' + sd, 'foot_' + sd, T.clone().sub(E).applyQuaternion(inv));
    };
    // both hands on the wheel while he drives
    angler.userData.driveHands = (l, r) => { armIK('l', l, 0.5, -0.8, -0.2, 0.9); armIK('r', r, -0.5, -0.8, -0.2, 0.9); };
    const twistW = (sd, ang) => { const l = bones['lowerarm_' + sd], h = bones['hand_' + sd]; if (!l || !h) return; l.getWorldPosition(E); h.getWorldPosition(H); rotW(h, H.clone().sub(E).normalize(), ang); };
    // turn a hand so its fingers point along fingW and the back of the hand faces dorsW (both world directions)
    const fA = new THREE.Vector3(), dA = new THREE.Vector3(), sA = new THREE.Vector3(), fB = new THREE.Vector3(), dB = new THREE.Vector3(), sB = new THREE.Vector3();
    const mA = new THREE.Matrix4(), mB = new THREE.Matrix4(), qA = new THREE.Quaternion(), qB = new THREE.Quaternion();
    const orientHand = (sd, fingW, dorsW, k = 1) => {
      const h = bones['hand_' + sd], i1 = bones['index_01_' + sd], p1 = bones['pinky_01_' + sd], m1 = bones['middle_01_' + sd]; if (!h || !i1 || !p1 || !m1) return;
      h.updateMatrixWorld(true); h.getWorldPosition(vc); m1.getWorldPosition(fA); fA.sub(vc).normalize();
      i1.getWorldPosition(va); p1.getWorldPosition(vb); sA.copy(va).sub(vb);
      dA.crossVectors(sA, fA).multiplyScalar(sd === 'l' ? 1 : -1).normalize(); sA.crossVectors(fA, dA).normalize();
      fB.copy(fingW).normalize(); dB.copy(dorsW).addScaledVector(fB, -dorsW.dot(fB)).normalize(); sB.crossVectors(fB, dB).normalize();
      qA.setFromRotationMatrix(mA.makeBasis(fA, dA, sA)); qB.setFromRotationMatrix(mB.makeBasis(fB, dB, sB));
      qB.multiply(qA.invert()); if (k < 1) qB.slerp(qA.identity(), 1 - k);
      h.getWorldQuaternion(qb); qb.premultiply(qB); h.parent.getWorldQuaternion(qp); h.quaternion.copy(qp.invert().multiply(qb)); h.updateMatrixWorld(true);
    };
    // hero shot: thumb over the lower jaw and fingers under it; the other hand flat under the belly, palm up, fingers reaching across and curling round
    const DOWN = new THREE.Vector3(0, -1, 0), cr = new THREE.Vector3(), hangT = new THREE.Vector3(), fwW = new THREE.Vector3(), sdW = new THREE.Vector3();
    const resetFingers = (sd) => { for (const fn of ['index', 'middle', 'ring', 'pinky', 'thumb']) for (const j of ['01', '02', '03']) { const k = `${fn}_${j}_${sd}`; if (bones[k] && rest.has(k)) bones[k].quaternion.copy(rest.get(k)); } };
    angler.userData.holdFish = (mouth, belly) => {
      // fingers start from rest so the rod grip from the main pose doesn't stack on top: a firm hook under the jaw, thumb pressed over the lip
      resetFingers('r'); resetFingers('l');
      armIK('r', mouth, -0.5, -0.9, -0.2, 0); twistW('r', -1.2); fist('r', curlSign * 0.95);
      armIK('l', belly, 0.35, -1, -0.35, 0);
      // fingers run across the belly, away from his chest, so they can wrap up the far side
      angler.getWorldQuaternion(qp); fwW.set(0, 0, 1).applyQuaternion(qp); fwW.y = 0;
      cr.copy(mouth).sub(belly); cr.y = 0; cr.set(-cr.z, 0, cr.x).normalize(); if (cr.dot(fwW) < 0) cr.negate();
      bones.lowerarm_l.getWorldPosition(E); H.copy(belly).sub(E).setY(0).normalize();
      cr.lerp(H, 0.35).normalize(); cr.y = 0.12;
      orientHand('l', cr, DOWN); fist('l', curlSign * 0.55);
    };
    // empty-handed: arms hang from the shoulders and swing a little with his step, palms in toward the legs, fingers loosely curled.
    // Hanging from the shoulders means they stay natural when he stoops over the livewell too.
    angler.userData.hangHands = (swing = 0) => {
      model.updateMatrixWorld(true); angler.getWorldQuaternion(qp);
      fwW.set(0, 0, 1).applyQuaternion(qp); fwW.y = 0; fwW.normalize(); sdW.set(-fwW.z, 0, fwW.x);
      for (const [sd, sx, sg] of [['l', 1, 1], ['r', -1, -1]]) {
        const u = bones['upperarm_' + sd]; if (!u) continue; u.getWorldPosition(hangT);
        hangT.y -= 0.5; hangT.addScaledVector(fwW, 0.05 + swing * sg).addScaledVector(sdW, -sx * 0.035);
        // start the fingers from their rest pose so the rod grip from the main pose doesn't stack on top of this loose curl
        resetFingers(sd);
        armIK(sd, hangT, sx * 0.25, -0.3, -1, 0);
        bones['lowerarm_' + sd].getWorldPosition(E); bones['hand_' + sd].getWorldPosition(H);
        orientHand(sd, H.clone().sub(E).addScaledVector(fwW, 0.08), sdW.clone().multiplyScalar(-sx)); fist(sd, curlSign * 0.32);
      }
    };
    // when he switches from one hold to another (rod to wheel, fish to rod, seat to standing) the limbs ease over instead of jumping in one frame
    const smB = Object.values(bones).filter(Boolean), smQ = smB.map((b) => b.quaternion.clone());
    angler.userData.limbEase = (k) => { for (let i = 0; i < smB.length; i++) { const b = smB[i]; if (k < 1) b.quaternion.copy(smQ[i].slerp(b.quaternion, k)); else smQ[i].copy(b.quaternion); } };
    angler.userData.pose('aim', 0, 1);
    window.__anglerOK = true;
  })().catch((e) => {
    // setup failed after the swap: put the backup figure back so he's never invisible, and say why on the title screen
    window.__anglerOK = false; window.__anglerErr = 'setup: ' + ((e && e.message) || e);
    const m = window.__anglerModel, a = ctx.angler;
    if (m && a) { a.remove(m); for (const c of a.children) c.visible = true; }
    throw e;
  }));

  await Promise.all(jobs.map((j) => j.catch((e) => console.warn('upgrade step failed', e))));
  // chunk every large instanced set and register distance limits
  const big = [];
  scene.traverse((o) => { if (o.isInstancedMesh && (o.count > 60 || (o.userData.maxDist && o.count > 1)) && o.visible) big.push(o); });
  world.lod = [];
  for (const im of big) for (const m of splitInstanced(im)) {
    if (m.userData.maxDist) world.lod.push(m);
    if (m.userData.noRefl) (world.noRefl = world.noRefl || []).push(m);
  }
}
