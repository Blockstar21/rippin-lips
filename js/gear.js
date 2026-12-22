// Rod and reel: a graphite blank that bends in segments, cork grips, reel seat, guides with ceramic rings,
// and a low-profile baitcasting reel (a big gold lever-drag reel offshore). Rebuilt each frame along the bend.
import * as THREE from 'three';
import { patchUnderwater } from './world.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const UP = new THREE.Vector3(0, 1, 0);
function corkTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#b89160'; g.fillRect(0, 0, 128, 256);
  let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1400; i++) { const x = r() * 128, y = r() * 256, d = r(); g.fillStyle = d < 0.5 ? `rgba(80,52,25,${0.15 + r() * 0.35})` : `rgba(235,205,150,${0.1 + r() * 0.2})`; g.beginPath(); g.ellipse(x, y, 1 + r() * 2.5, 0.8 + r() * 1.5, r() * 3, 0, 7); g.fill(); }
  for (let y = 0; y < 256; y += 18 + r() * 6) { g.fillStyle = 'rgba(70,45,20,.35)'; g.fillRect(0, y, 128, 1.5); } // cork ring joints
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
const mat = (m) => patchUnderwater(m, { caustics: false });

export function buildRod(scene, opts = {}) {
  const salt = !!opts.salt, N = 16, LEN = opts.len || 2.1;
  const root = new THREE.Group(); scene.add(root);
  const blankM = mat(new THREE.MeshPhysicalMaterial({ color: salt ? 0x1c2a44 : 0x16191f, roughness: 0.28, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06 }));
  const wrapM = mat(new THREE.MeshPhysicalMaterial({ color: salt ? 0xc8a040 : 0x8a1a18, roughness: 0.3, metalness: 0.4, clearcoat: 1 }));
  const corkM = mat(new THREE.MeshStandardMaterial({ map: corkTex(), roughness: 0.85 }));
  const metal = mat(new THREE.MeshStandardMaterial({ color: 0x3a3e44, metalness: 0.9, roughness: 0.25 }));
  const chrome = mat(new THREE.MeshStandardMaterial({ color: 0xd8dde2, metalness: 1, roughness: 0.12 }));
  const ring = mat(new THREE.MeshPhysicalMaterial({ color: 0x9aa0a6, metalness: 0.2, roughness: 0.1, clearcoat: 1 }));
  const rubber = mat(new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.7 }));
  // blank segments (unit cylinders, scaled per frame)
  const segGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true); segGeo.translate(0, 0.5, 0);
  const segs = [];
  for (let i = 0; i < N; i++) { const m = new THREE.Mesh(segGeo, blankM); root.add(m); segs.push(m); }
  const radius = (s) => (salt ? 0.0115 : 0.0085) * (1 - s * 0.72) + 0.0016;
  // handle: built along +Y from the hand, +Z is the rod's top side (reel and guides), +X its right side
  const handle = new THREE.Group(); root.add(handle);
  const lathe = (pts, m, seg = 18) => { const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg); const o = new THREE.Mesh(g, m); handle.add(o); return o; };
  const k = salt ? 1.35 : 1;
  lathe([[0.001, -0.34], [0.014, -0.34], [0.0165, -0.33], [0.016, -0.305]].map(([r, y]) => [r * k, y]), rubber); // butt cap
  // split rear grip: a butt section and a short section under the palm, with bare blank and a carbon sleeve between
  lathe([[0.0135, -0.305], [0.0145, -0.27], [0.0146, -0.215], [0.0132, -0.2]].map(([r, y]) => [r * k, y]), corkM, 22);
  lathe([[0.0075, -0.2], [0.0074, -0.15], [0.0075, -0.1]].map(([r, y]) => [r * k, y]), metal, 14);
  for (const y of [-0.2, -0.1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.0095 * k, 0.0095 * k, 0.006, 16), chrome); w.position.y = y; handle.add(w); }
  lathe([[0.0128, -0.1], [0.0142, -0.085], [0.0145, -0.06], [0.0125, -0.035]].map(([r, y]) => [r * k, y]), corkM, 22);
  // threaded reel seat nut: a few raised rings just ahead of the reel
  for (let n = 0; n < 4; n++) { const t = new THREE.Mesh(new THREE.TorusGeometry(0.0121 * k, 0.0009 * k, 4, 20), metal); t.rotation.x = Math.PI / 2; t.position.y = 0.062 + n * 0.005; handle.add(t); }
  lathe([[0.0118, -0.035], [0.0125, -0.03], [0.0118, 0.0], [0.0112, 0.08], [0.0118, 0.09]].map(([r, y]) => [r * k, y]), metal); // reel seat
  lathe([[0.0118, 0.09], [0.0122, 0.1], [0.0115, 0.15], [0.0098, 0.175]].map(([r, y]) => [r * k, y]), corkM); // fore grip
  lathe([[0.0093, 0.175], [0.0098, 0.178], [0.0095, 0.19], [0.009, 0.192]].map(([r, y]) => [r * k, y]), chrome); // winding check
  // trigger under the seat
  { const t = new THREE.Mesh(new THREE.TorusGeometry(0.012 * k, 0.0035 * k, 6, 12, Math.PI * 0.9), metal); t.rotation.set(0, Math.PI / 2, 0); t.position.set(0, 0.0, -0.014 * k); handle.add(t); }
  // decorative thread wraps where the blank leaves the grip
  for (const y of [0.2, 0.215]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.0098 * k, 0.0098 * k, 0.008, 16), wrapM); w.position.y = y; handle.add(w); }

  // guides: ceramic ring on a two-foot frame, top side of the blank
  const guideGeo = (rr, h) => {
    const parts = [];
    const ringO = new THREE.TorusGeometry(rr, rr * 0.28, 6, 16); ringO.rotateX(Math.PI / 2); ringO.translate(0, 0, h); parts.push([ringO, ring]);
    const frame = new THREE.TorusGeometry(rr * 1.32, rr * 0.12, 4, 16); frame.rotateX(Math.PI / 2); frame.translate(0, 0, h); parts.push([frame, chrome]);
    for (const sy of [-1, 1]) { const leg = new THREE.CylinderGeometry(rr * 0.12, rr * 0.14, h * 1.15, 5); leg.rotateX(sy * 0.55); leg.translate(0, -sy * h * 0.3, h * 0.45); parts.push([leg, chrome]); }
    return parts;
  };
  const guideAt = salt ? [0.18, 0.36, 0.52, 0.66, 0.78, 0.89, 1.0] : [0.22, 0.4, 0.55, 0.68, 0.79, 0.89, 1.0];
  const guides = guideAt.map((s, i) => {
    const g = new THREE.Group(); const tip = i === guideAt.length - 1;
    const rr = tip ? 0.0028 : 0.009 * (1 - s * 0.62) * k + 0.0016, h = tip ? 0.0035 : 0.012 * (1 - s * 0.55) * k + 0.004;
    const parts = guideGeo(rr, h), byMat = new Map();
    for (const [geo, m] of parts) { const gg = geo.index ? geo.toNonIndexed() : geo; gg.deleteAttribute('uv'); (byMat.get(m) || byMat.set(m, []).get(m)).push(gg); }
    for (const [m, list] of byMat) g.add(new THREE.Mesh(mergeGeometries(list), m));
    root.add(g); return { g, s, h };
  });

  // reel
  const reel = new THREE.Group(); handle.add(reel);
  const spin = new THREE.Group();
  {
    const R = salt ? 0.048 : 0.031, Wd = salt ? 0.05 : 0.034, side = mat(new THREE.MeshPhysicalMaterial({ color: salt ? 0xc89a32 : 0x2a2e36, metalness: 0.85, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }));
    const accent = mat(new THREE.MeshPhysicalMaterial({ color: salt ? 0x15161a : 0xb3261e, metalness: 0.7, roughness: 0.25, clearcoat: 1 }));
    const lineM = mat(new THREE.MeshStandardMaterial({ color: salt ? 0xd8d0b0 : 0x4a6a3a, roughness: 0.6 }));
    const cy = R + 0.012; // reel centre height above the seat
    // low-profile frame: oval side plates stretched along the rod, domed palming covers and coloured rims
    const ov = salt ? 1.0 : 1.32; // freshwater baitcasters sit long and low; the big offshore reel stays round
    for (const sx of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(R, R, Wd * 0.22, 32), side); plate.rotation.z = Math.PI / 2; plate.scale.set(ov, 1, 1); plate.position.set(sx * Wd * 0.62, 0.012, cy); reel.add(plate);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(R * 0.8, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.36), side); cap.rotation.z = -sx * Math.PI / 2; cap.scale.set(ov, 1, 1); cap.position.set(sx * Wd * 0.71, 0.012, cy); reel.add(cap);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(R * 0.98, R * 0.06, 6, 32), accent); rim.rotation.y = Math.PI / 2; rim.scale.set(1, ov, 1); rim.position.set(sx * Wd * 0.74, 0.012, cy); reel.add(rim);
    }
    // spool with the line laid on in fine bands
    const sp = []; for (let k = 0; k <= 16; k++) { const y = -Wd / 2 + Wd * k / 16; sp.push(new THREE.Vector2(R * (0.76 + (k % 2 ? 0.012 : 0) + (k === 0 || k === 16 ? -0.04 : 0)), y)); }
    const spool = new THREE.Mesh(new THREE.LatheGeometry(sp, 28), lineM); spool.rotation.z = Math.PI / 2; spool.position.set(0, 0.012, cy); reel.add(spool);
    // curved thumb bar across the back of the spool
    const tb = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-Wd * 0.62, -0.006, cy + R * 0.7), new THREE.Vector3(0, -0.016, cy + R * 0.98), new THREE.Vector3(Wd * 0.62, -0.006, cy + R * 0.7)]), 12, 0.0055, 8), side); reel.add(tb);
    // reel foot: a tapered, rounded post down to the seat
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.0065, cy * 0.75, 10), metal); foot.rotation.x = Math.PI / 2; foot.scale.set(1.6, 2.6, 1); foot.position.set(0, 0.012, cy * 0.36); reel.add(foot);
    // level wind: a rounded hood across the front of the frame, the worm gear inside it and the line guide riding on top
    const hood = new THREE.Mesh(new THREE.CapsuleGeometry(R * 0.2, Wd * 1.05, 4, 12), side); hood.rotation.z = Math.PI / 2; hood.scale.set(1, 1, 0.8); hood.position.set(0, 0.012 + R * ov * 0.98, cy - R * 0.42); reel.add(hood);
    const lw = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, Wd * 1.2, 8), chrome); lw.rotation.z = Math.PI / 2; lw.position.set(0, 0.012 + R * ov * 1.02, cy - R * 0.25); reel.add(lw);
    const lg = new THREE.Mesh(new THREE.TorusGeometry(R * 0.13, R * 0.035, 6, 14), chrome); lg.position.set(0, 0.012 + R * ov * 1.0, cy - R * 0.08); lg.rotation.x = Math.PI / 2 - 0.4; reel.add(lg);
    // handle: crank arm with two knobs and a star drag at the hub, on the right side plate
    spin.position.set(Wd * 0.86, 0.012, cy); reel.add(spin);
    const arm = new THREE.Mesh(new RoundedBoxGeometry(0.006, salt ? 0.1 : 0.075, 0.012, 2, 0.003), side); spin.add(arm);
    for (const sy of [-1, 1]) { const kn = new THREE.Mesh(new THREE.CapsuleGeometry(salt ? 0.011 : 0.008, salt ? 0.016 : 0.012, 4, 10), salt ? rubber : accent); kn.rotation.z = Math.PI / 2; kn.position.set(0.012, sy * (salt ? 0.05 : 0.037), 0); spin.add(kn); }
    { // five-point star drag
      const sh = new THREE.Shape(); for (let k = 0; k <= 10; k++) { const a2 = k / 10 * Math.PI * 2, rr = (k % 2 ? 0.55 : 1) * R * 0.44; k ? sh.lineTo(Math.cos(a2) * rr, Math.sin(a2) * rr) : sh.moveTo(rr, 0); }
      const sg = new THREE.ExtrudeGeometry(sh, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 2 }); sg.rotateY(Math.PI / 2);
      const star = new THREE.Mesh(sg, accent); star.position.set(Wd * 0.78, 0.012, cy); reel.add(star);
    }
  }
  reel.position.set(0, 0.03, 0.011 * k);
  // line running from the spool up through the guides to the tip
  const runGeo = new THREE.BufferGeometry(); runGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((guides.length + 1) * 3), 3));
  const run = new THREE.Line(runGeo, new THREE.LineBasicMaterial({ color: 0xc8d0b8, transparent: true, opacity: 0.45 })); run.frustumCulled = false; root.add(run);
  // bake fixed parts into one mesh per material (fewer draw calls on phones)
  const bake = (grp) => {
    const byMat = new Map();
    for (const o of grp.children.slice()) {
      if (!o.isMesh || o.children.length) continue;
      o.updateMatrix(); let g = o.geometry.clone().applyMatrix4(o.matrix); g = g.index ? g.toNonIndexed() : g;
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      (byMat.get(o.material) || byMat.set(o.material, []).get(o.material)).push(g); grp.remove(o);
    }
    for (const [m, list] of byMat) grp.add(new THREE.Mesh(mergeGeometries(list), m));
  };
  bake(reel); bake(handle); bake(spin);
  // only the blank and grips throw shadows; guides and reel are too small to matter
  root.traverse((o) => { if (o.isMesh) { o.castShadow = segs.includes(o) || o.parent === handle; o.receiveShadow = false; } });

  const basis = new THREE.Matrix4(), X = new THREE.Vector3(), Z = new THREE.Vector3(), tmp = new THREE.Vector3(), q = new THREE.Quaternion();
  const pts = Array.from({ length: N + 1 }, () => new THREE.Vector3()), dirs = Array.from({ length: N }, () => new THREE.Vector3());
  const topOf = (dir, out) => { out.copy(UP).addScaledVector(dir, -UP.dot(dir)); if (out.lengthSq() < 1e-6) out.set(0, 0, 1); return out.normalize(); };
  const orient = (obj, dir, top) => { X.crossVectors(dir, top).normalize(); basis.makeBasis(X, dir, top); obj.quaternion.setFromRotationMatrix(basis); };
  return {
    N, LEN, root, segs,
    // base: hand position; dirAt(i) -> unit direction of segment i (already bent); returns the tip
    pose(base, dirAt, vis, reelSpin) {
      root.visible = vis;
      const segLen = LEN / N;
      pts[0].copy(base);
      for (let i = 0; i < N; i++) { dirs[i].copy(dirAt(i, N)); pts[i + 1].copy(pts[i]).addScaledVector(dirs[i], segLen); }
      for (let i = 0; i < N; i++) {
        const m = segs[i], s = (i + 0.5) / N, r = radius(s);
        m.position.copy(pts[i]); m.quaternion.setFromUnitVectors(UP, dirs[i]); m.scale.set(r, segLen * 1.02, r);
      }
      topOf(dirs[0], Z); handle.position.copy(base); orient(handle, dirs[0], Z);
      if (reelSpin) spin.rotation.x -= reelSpin;
      const arr = runGeo.attributes.position.array;
      reel.getWorldPosition(tmp); tmp.addScaledVector(Z, salt ? 0.09 : 0.06).addScaledVector(dirs[0], 0.02); arr[0] = tmp.x; arr[1] = tmp.y; arr[2] = tmp.z;
      guides.forEach((G, gi) => {
        const f = Math.min(N - 1e-4, G.s * N), i = Math.floor(f), u = f - i;
        tmp.copy(pts[i]).addScaledVector(dirs[i], u * segLen);
        topOf(dirs[i], Z); G.g.position.copy(tmp).addScaledVector(Z, radius(G.s) * 0.9); orient(G.g, dirs[i], Z);
        const c = G.g.position.clone().addScaledVector(Z, G.h); arr[(gi + 1) * 3] = c.x; arr[(gi + 1) * 3 + 1] = c.y; arr[(gi + 1) * 3 + 2] = c.z;
      });
      runGeo.attributes.position.needsUpdate = true;
      // the line leaves from the top of the tip-top ring
      return pts[N].clone().addScaledVector(topOf(dirs[N - 1], Z), guides[guides.length - 1].h);
    },
  };
}
