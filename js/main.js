// Rippin' Lips: game state, controls, lures, fish fights, camera and HUD.
import * as THREE from 'three';
import { buildWorld, buildBoat, bakeGroup, heightAt, waveHeight, waveState, habitatAt, cover, U, HALF, shorePoint, bankXZ, sstep, patchUnderwater, LAKE } from './world.js';
import { LAKES, chooseLake } from './lakes.js';
import { Online } from './online.js';
import { SPECIES, SPECIES_ALL, makeSpeciesAssets, spawnFish, hookedMaterials, setHookedSwim, setHookedGasp, randWeight, lengthIn } from './fish.js';
import { Sfx } from './audio.js';
import { SkyBlend, setSkyRes, assetStatus } from './assets.js';
import { upgradeWorld, FLAP, HANDWET, RAINK } from './upgrade.js';
import { buildRod } from './gear.js';
import { createVR } from './vr.js';
let VR = null, vrDt = 1 / 72, vrTackle = null, vrSonarT = 0, vrEnvT = 0;
// VR smoothness: if the headset starts dropping frames, shed shadows, then distant detail, then small effects
const vrPerf = { stage: 0, lod: 1, acc: 0, n: 0, t: 0, warm: 3, saved: 0 };
try { vrPerf.saved = +(localStorage.getItem('rl_vrperf') || 0); } catch (e) { } // set up near the end; used by input, toasts and the camera
import { makeBirds, makeDragonflies, makeBaitfish, makeTurtles, makeHeron } from './life.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { AtmosPass, mistFor, tagLook } from './atmos.js';

const $ = (id) => document.getElementById(id);
const V3 = THREE.Vector3;
const UP = new V3(0, 1, 0);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const sfx = new Sfx();

// ---------- renderer / scene ----------
const QUALITY = {
  // pr is the most pixels per CSS pixel we draw; the frame-rate governor below drops toward prMin when a device struggles
  high: { name: 'High', atmos: true, ao: 1, pr: 1.5, prMin: 0.85, shadows: true, refl: true, reflDiv: 2, bloom: true, msaa: 4, density: 1, shadowMap: 2048 },
  medium: { name: 'Medium', atmos: true, ao: 0, pr: 1.5, prMin: 0.75, shadows: true, refl: true, reflDiv: 3, reflEvery: 2, shadowEvery: 2, bloom: true, msaa: 0, fxaa: true, density: 0.75, shadowMap: 1024, lite: true },
  low: { name: 'Low', pr: 1, prMin: 0.6, shadows: false, refl: false, bloom: false, msaa: 0, fxaa: true, density: 0.45, lite: true },
};
let qName = matchMedia('(pointer: coarse)').matches || /OculusBrowser|Quest|Pico/i.test(navigator.userAgent || '') ? (/OculusBrowser|Quest|Pico/i.test(navigator.userAgent || '') ? 'low' : 'medium') : 'high'; // headsets start on Low so VR stays smooth
try { qName = localStorage.getItem('rl_q2') || qName; } catch (e) { }
const Q = QUALITY[qName] || QUALITY.high;
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const DPR = window.devicePixelRatio || 1;
let inFrame = false; try { inFrame = window.top !== window.self; } catch (e) { inFrame = true; }
const PHONE_FRAME = inFrame && matchMedia('(pointer: coarse)').matches; // a phone showing the game inside another page has less graphics memory to spare
const PR_MAX = Math.min(DPR, PHONE_FRAME ? Math.min(Q.pr, 1.25) : Q.pr), PR_MIN = Math.min(PR_MAX, Q.prMin);
let prNow = PR_MAX;
renderer.setPixelRatio(prNow);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.xr.enabled = true; // WebXR for the VR mode; does nothing until a headset session starts
renderer.shadowMap.enabled = Q.shadows; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.04, 6000);
const sun = new THREE.DirectionalLight(0xffffff, 2.5); scene.add(sun, sun.target);
sun.castShadow = Q.shadows;
sun.shadow.mapSize.set(Q.shadowMap || 2048, Q.shadowMap || 2048);
{ const sc = sun.shadow.camera; sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 50; sc.far = 700; }
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04;
const hemi = new THREE.HemisphereLight(0xbcd6ff, 0x3a4a2a, 0.4); scene.add(hemi);
const fogAbove = new THREE.FogExp2(0xbcd6e6, 0.0011);
const fogUnder = new THREE.FogExp2(0x0e4a44, 0.08);
scene.fog = fogAbove;
const world = buildWorld(scene, Q.density);
makeSpeciesAssets({ lite: !!Q.lite });
const fishes = spawnFish(scene);
const boat = buildBoat(); scene.add(boat);
const angler = boat.userData.angler;
scene.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && o !== world.water && o !== world.sky && o !== world.terrain) { o.castShadow = true; o.receiveShadow = true; } });
world.water.castShadow = false; world.sky.castShadow = false; world.terrain.castShadow = false;
setSkyRes(qName === 'high');
const skyBlend = new SkyBlend();
const assetsReady = upgradeWorld(world, scene, { angler: boat.userData.angler, low: qName === 'low', density: Q.density, shadows: Q.shadows, msaa: Q.msaa > 0, sunDir: world.skyU.uSunDir, sunCol: world.skyU.uSunCol });
// rim light on the boat and the fisherman, and light glowing through his skin (ears and fingers) with the sun behind him
const skinSSS = (m) => (/^Skin$/.test(m.name || '') ? [1.0, 0.38, 0.25] : null);
tagLook(boat, { sss: skinSSS }); assetsReady.then(() => tagLook(boat, { sss: skinSSS })).catch(() => { });
{ let n = 0; const iv = setInterval(() => { if (window.__anglerOK || ++n > 30) { clearInterval(iv); tagLook(boat, { sss: skinSSS }); } }, 1000); } // the detailed fisherman arrives a little later

// post-processing
// High and Medium keep the scene's depth as a texture so the atmosphere pass can read it (both composer buffers get one)
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: Q.msaa, depthTexture: Q.atmos ? new THREE.DepthTexture(4, 4) : undefined }));
composer.addPass(new RenderPass(scene, camera));
// contact shading in corners and under things (High) and a low sunlit mist over the water (High and Medium)
const atmos = Q.atmos ? new AtmosPass(camera, { ao: Q.ao || 0 }) : null;
if (atmos) composer.addPass(atmos);
// one bad pixel (not-a-number or an overflowed highlight) gets smeared over the whole screen by the bloom blur and turns it black,
// so clean every pixel here first: anything that isn't a sane number becomes black, and very bright highlights are capped
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv);
      bool bad = isnan(c.r) || isnan(c.g) || isnan(c.b) || isinf(c.r) || isinf(c.g) || isinf(c.b) || !(abs(c.r) < 60000.0) || !(abs(c.g) < 60000.0) || !(abs(c.b) < 60000.0);
      gl_FragColor = bad ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(clamp(c.rgb, 0.0, 48.0), c.a); }`,
}));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.6, 0.92);
if (Q.bloom) composer.addPass(bloom);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uUnder: { value: 0 }, uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 0, 0) }, uAspect: { value: 1 }, uSunCol: { value: new THREE.Color(1, 0.9, 0.75) }, uDanger: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uUnder, uTime, uAspect, uDanger; uniform vec3 uSun, uSunCol; varying vec2 vUv;
    void main(){
      vec2 uv = vUv;
      if (uUnder > 0.5) uv += vec2(sin(uv.y * 23.0 + uTime * 1.7), cos(uv.x * 19.0 + uTime * 1.3)) * 0.0018;
      vec4 c = texture2D(tDiffuse, uv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.1);
      // gentle filmic contrast around mid-grey, then cool shadows and warm highlights
      c.rgb = 0.18 * pow(max(c.rgb, vec3(0.0)) / 0.18, vec3(1.06));
      float lt = smoothstep(0.02, 0.9, l);
      c.rgb *= mix(vec3(0.95, 0.99, 1.06), vec3(1.05, 1.0, 0.93), lt);
      // soft lens flare when the sun itself is in view and not hidden behind trees or land
      if (uSun.z > 0.0) {
        vec3 sc = texture2D(tDiffuse, uSun.xy).rgb;
        float vis = smoothstep(2.0, 6.0, dot(sc, vec3(0.33))) * uSun.z;
        if (vis > 0.0) {
          vec2 d = vUv - uSun.xy; d.x *= uAspect;
          c.rgb += uSunCol * vis * (exp(-length(d) * 9.0) * 0.35 + exp(-abs(d.y) * 160.0) * exp(-abs(d.x) * 3.0) * 0.06);
          vec2 axis = vec2(0.5) - uSun.xy;
          for (int k = 0; k < 4; k++) {
            float t = float(k) * 0.55 + 0.45, rad = 0.025 + float(k) * 0.018;
            vec2 g = vUv - (uSun.xy + axis * t * 2.0); g.x *= uAspect;
            float ring = smoothstep(rad, rad * 0.7, length(g));
            vec3 tint = k == 0 ? vec3(0.4, 0.8, 0.5) : k == 1 ? vec3(0.9, 0.6, 0.3) : k == 2 ? vec3(0.4, 0.5, 0.9) : vec3(0.8, 0.8, 0.5);
            c.rgb += tint * uSunCol * ring * vis * 0.045;
          }
        }
      }
      float v = smoothstep(1.0, 0.25, length(vUv - 0.5) * (1.1 + uUnder * 0.5));
      c.rgb *= mix(1.0, v, 0.4 + uUnder * 0.3);
      // red creeping in at the edges when the line is close to breaking
      c.rgb = mix(c.rgb, vec3(0.55, 0.02, 0.0), (1.0 - v) * uDanger * (0.55 + 0.15 * sin(uTime * 18.0)));
      gl_FragColor = c;
    }`,
});
composer.addPass(grade);
composer.addPass(new OutputPass());
// phones and Low skip MSAA, so smooth the edges with a cheap FXAA pass on the final image
const fxaa = Q.fxaa ? new ShaderPass(FXAAShader) : null;
if (fxaa) composer.addPass(fxaa);

// planar water reflection
const reflRT = new THREE.WebGLRenderTarget(512, 256, { type: THREE.HalfFloatType });
const reflCam = new THREE.PerspectiveCamera();
const reflClip = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.12)];
const reflBias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
let reflFrame = 0;
function renderReflection() {
  const wu = world.waterU;
  if (!Q.refl || G.camUnder) { wu.uUseRefl.value = 0; return; }
  if (Q.reflEvery && wu.uUseRefl.value && (reflFrame++ % Q.reflEvery)) return; // phones: refresh the mirror every other frame
  reflCam.fov = camera.fov; reflCam.aspect = camera.aspect; reflCam.near = 0.1; reflCam.far = camera.far; reflCam.updateProjectionMatrix();
  const p = camera.position, d = camera.getWorldDirection(new THREE.Vector3());
  reflCam.position.set(p.x, -p.y, p.z);
  reflCam.up.set(0, 1, 0);
  reflCam.lookAt(p.x + d.x, -(p.y + d.y), p.z + d.z);
  reflCam.updateMatrixWorld();
  wu.uReflMat.value.copy(reflBias).multiply(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse);
  const hidden = [world.water, ...(world.waterOuter ? [world.waterOuter] : []), motes, rain, lureObj, lineMesh, rod.root, birds.mesh, dflies.mesh, bait.mesh, wake.m, spray.p, splDrops, bubbles.p, mist.m, flies.p, rainRings.m, leaves.m, glint, bowFoam.m, ...bowFoam.sides, aimRing, ...splashFlat, ...(world.noRefl || [])];
  const vis = hidden.map((o) => o.visible); hidden.forEach((o) => (o.visible = false));
  const su = renderer.shadowMap.autoUpdate, sn = renderer.shadowMap.needsUpdate;
  renderer.clippingPlanes = reflClip; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
  renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, reflCam);
  renderer.setRenderTarget(null); renderer.clippingPlanes = []; renderer.shadowMap.autoUpdate = su; renderer.shadowMap.needsUpdate = sn;
  hidden.forEach((o, i) => (o.visible = vis[i]));
  wu.uRefl.value = reflRT.texture; wu.uUseRefl.value = 1;
}

// sky-lit environment map for shiny materials
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene(); envScene.add(new THREE.Mesh(world.sky.geometry, world.sky.material));
let envRT = null, envClock = -999, envWeather = null, envSky = '';
function skyKey() { return skyBlend.ready ? skyBlend.cur.key + (skyBlend.next ? skyBlend.next.key + Math.round(skyBlend.mix * 3) : '') : 'proc'; }
function updateEnvMap() {
  const sk = skyKey();
  if (envRT && Math.abs(G.clock - envClock) < 15 && envWeather === G.weather && envSky === sk) return;
  envClock = G.clock; envWeather = G.weather; envSky = sk;
  const su = world.skyU, mx = su.uHdrMax.value; su.uHdrMax.value = 12;
  const old = envRT; envRT = pmrem.fromScene(envScene, 0, 1, 5000); if (!G.camUnder) scene.environment = envRT.texture; if (old) old.dispose();
  su.uHdrMax.value = mx;
}

// underwater light shafts
const shafts = (() => {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 256);
  const gx = g.createLinearGradient(0, 0, 64, 0); gx.addColorStop(0, 'rgba(0,0,0,1)'); gx.addColorStop(0.5, 'rgba(0,0,0,0)'); gx.addColorStop(1, 'rgba(0,0,0,1)');
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = gx; g.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(c);
  const grp = new THREE.Group(); const list = [];
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0), new THREE.MeshBasicMaterial({ map: tex, color: 0xcfe8c0, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    m.userData = { ox: Math.random() * 20 - 10, oz: Math.random() * 20 - 10, w: 0.4 + Math.random() * 1.4, ph: Math.random() * 6 };
    grp.add(m); list.push(m);
  }
  grp.visible = false; scene.add(grp); grp.userData.list = list; return grp;
})();

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(prNow);
  renderer.setSize(w, h, false); composer.setPixelRatio(prNow); composer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  const rd = Q.reflDiv || 2;
  reflRT.setSize(Math.min(1024, Math.round(w * prNow / rd)), Math.min(1024, Math.round(h * prNow / rd)));
  if (fxaa) fxaa.material.uniforms.resolution.value.set(1 / Math.max(1, w * prNow), 1 / Math.max(1, h * prNow));
}
addEventListener('resize', resize);
// Frame-rate governor: watches real frame times and trades resolution for smoothness.
// Slow phones drop toward PR_MIN; when there is headroom it climbs back to PR_MAX.
const perf = { acc: 0, n: 0, t: 0, warm: 4, cool: 0 };
function governFrameRate(rawDt) {
  if (rawDt > 0.25 || document.visibilityState === 'hidden') return; // tab switch or a one-off stall
  perf.warm -= rawDt; if (perf.warm > 0) return; // let shaders and assets settle first
  perf.acc += rawDt; perf.n++; perf.t += rawDt; perf.cool -= rawDt;
  if (perf.t < 1.5) return;
  const avg = perf.acc / perf.n; perf.acc = 0; perf.n = 0; perf.t = 0;
  if (perf.cool > 0) return;
  let next = prNow;
  if (avg > 1 / 42) next = Math.max(PR_MIN, prNow * (avg > 1 / 28 ? 0.8 : 0.9));
  else if (avg < 1 / 57 && prNow < PR_MAX) next = Math.min(PR_MAX, prNow * 1.08);
  if (next > prNow && perf.capped) next = prNow; // it climbed and had to drop again: stay put instead of rebuilding the screen buffers back and forth
  if (Math.abs(next - prNow) > 0.06 || (next === PR_MIN && prNow !== PR_MIN)) { const down = next < prNow; if (down && perf.rose) perf.capped = true; if (!down) perf.rose = true; prNow = next; resize(); perf.cool = down ? 3 : 8; }
}

// ---------- lures ----------
const FRESH_LURES = [
  { id: 'crank', name: 'Deep Diver Crankbait', info: 'Dives to 12 ft on a steady retrieve. Bang it off rocks and wood.', cast: 36, noise: 0.6, action: 'steady', hook: 0.9,
    colors: [['Firetiger', 0xc8e83a, 0xff6a1a, 'bright'], ['Ghost Shad', 0xc9d2d8, 0x404a55, 'natural'], ['Craw', 0x8a4a22, 0xd86a2a, 'dark'], ['Sexy Shad', 0x3a4a5a, 0xdfe2e4, 'natural'], ['Citrus Shad', 0xe8f04a, 0x4a7a9a, 'bright'], ['Bluegill', 0x5a6a2a, 0xd88a3a, 'natural']] },
  { id: 'spin', name: 'Willow Spinnerbait', info: 'Slow-roll it through weeds and wood. Faster runs shallower.', cast: 34, noise: 0.8, action: 'steady', hook: 0.85,
    colors: [['White/Chartreuse', 0xf2f2e8, 0xd8ff3a, 'bright'], ['Shad', 0xb8c4cc, 0x7a8a94, 'natural'], ['Black/Blue', 0x14161c, 0x2a4aa8, 'dark'], ['Chartreuse/Blue', 0xd8ff3a, 0x2a5ad8, 'bright'], ['Bluegill', 0x6a7a3a, 0xe0963a, 'natural']] },
  { id: 'worm', name: 'Texas-rigged Worm', info: 'Weedless. Let it sink, hop it, then pause. Bites come on the fall.', cast: 28, noise: 0.2, action: 'pause', hook: 0.8,
    colors: [['Junebug', 0x2a1438, 0x3a8a3a, 'dark'], ['Watermelon', 0x5a6a3a, 0x2a2a1a, 'natural'], ['Bubblegum', 0xff7aa8, 0xff9ac0, 'bright'], ['Red Shad', 0x6a1a1a, 0x2a0a0a, 'dark'], ['Green Pumpkin', 0x4a5228, 0x2a2410, 'natural'], ['Plum', 0x3a1a3a, 0x8a3a8a, 'dark']] },
  { id: 'top', name: 'Cupped Popper', info: 'Floats. Twitch to pop, then let it sit. Deadly at dawn and dusk.', cast: 30, noise: 0.9, action: 'pause', hook: 0.75,
    colors: [['Bone', 0xece4cc, 0xc84a3a, 'natural'], ['Frog', 0x4a8a2a, 0xf2e8a8, 'natural'], ['Chartreuse', 0xd8ff3a, 0x2a2a2a, 'bright'], ['Black', 0x161616, 0xd82a2a, 'dark'], ['Shad', 0xc8d0d4, 0x3a4652, 'natural']] },
  { id: 'jig', name: 'Football Jig', info: 'Sinks fast. Drag it and hop it along rocky bottom.', cast: 30, noise: 0.3, action: 'pause', hook: 0.9,
    colors: [['Green Pumpkin', 0x4a5a2a, 0x8a5a2a, 'natural'], ['Black/Blue', 0x14161c, 0x2a4aa8, 'dark'], ['White', 0xf0f0f0, 0xd8ff3a, 'bright'], ['Brown/Orange', 0x4a2a14, 0xd86a1a, 'natural'], ['PB&J', 0x2a1830, 0x6a3a7a, 'dark']] },
  { id: 'jerk', name: 'Suspending Jerkbait', info: 'Twitch, twitch, pause. Hangs at 5 ft when you stop.', cast: 32, noise: 0.5, action: 'pause', hook: 0.85,
    colors: [['Clown', 0xf2e84a, 0xd82a2a, 'bright'], ['Ghost Minnow', 0xdfe6ea, 0x6a7a8a, 'natural'], ['Perch', 0xb8a43a, 0x3a4a1a, 'natural'], ['Chartreuse Shad', 0xe0f05a, 0x3a5a8a, 'bright'], ['Pro Blue', 0xd8dfe6, 0x1a3a9a, 'natural']] },
  { id: 'inline', name: 'Inline Spinner', info: 'The blade thumps on a steady retrieve. Everything eats it.', cast: 27, noise: 0.8, action: 'steady', hook: 0.8,
    colors: [['Gold', 0xd8b04a, 0xd84a2a, 'bright'], ['Silver', 0xdfe4e8, 0x222222, 'natural'], ['Black', 0x15161a, 0xd8ff3a, 'dark'], ['Copper', 0xc8703a, 0x2a3a1a, 'natural'], ['Firetiger', 0xd8ff3a, 0xff6a1a, 'bright']] },
  { id: 'spoon', name: 'Casting Spoon', info: 'Long casts. Flutters on the fall, wobbles on the retrieve.', cast: 42, noise: 0.6, action: 'steady', hook: 0.75,
    colors: [['Silver', 0xe8ecef, 0xc8ccd0, 'natural'], ['Gold', 0xe0b84a, 0xc8902a, 'bright'], ['Red/White', 0xd82a2a, 0xf2f2f2, 'bright'], ['Hammered Copper', 0xc8783a, 0xa85a2a, 'natural'], ['Chartreuse/Black', 0xd8ff3a, 0x1a1a1a, 'bright']] },

  { id: 'chatter', name: 'Chatter Bait', info: 'A bladed swim jig. The hex blade knocks and vibrates on a steady retrieve. Great through grass.', cast: 32, noise: 0.85, action: 'steady', hook: 0.85,
    colors: [['Green Pumpkin', 0x4a5a2a, 0x8a5a2a, 'natural'], ['White', 0xf2f2ea, 0xc8d0d4, 'bright'], ['Black/Blue', 0x14161c, 0x2a4aa8, 'dark'], ['Chartreuse/White', 0xd8ff3a, 0xf2f2ea, 'bright'], ['Bluegill', 0x5a6a2a, 0xd88a3a, 'natural']] },
  { id: 'lipless', name: 'Lipless Rattle Bait', info: 'Sinks fast, rattles hard. Burn it over grass or yo-yo it off the bottom.', cast: 38, noise: 0.95, action: 'steady', hook: 0.85,
    colors: [['Red Craw', 0xb82a1a, 0x5a1a10, 'bright'], ['Chrome/Blue', 0xe2e8ec, 0x2a4a9a, 'natural'], ['Gold Shiner', 0xe0c050, 0x6a5a2a, 'bright'], ['Sexy Shad', 0x3a4a5a, 0xdfe2e4, 'natural'], ['Black/Chartreuse', 0x1a1c16, 0xd8ff3a, 'dark']] },
  { id: 'swim', name: 'Paddle-tail Swimbait', info: 'Soft body with a kicking tail. Slow, steady retrieve. Big fish love it.', cast: 30, noise: 0.35, action: 'steady', hook: 0.8,
    colors: [['Pearl Shad', 0xe8ecef, 0x6a7a8a, 'natural'], ['Bluegill', 0x5a6a2a, 0xd88a3a, 'natural'], ['Rainbow Trout', 0x6a8a5a, 0xd87a8a, 'natural'], ['Chartreuse Sparkle', 0xd8ff3a, 0x8aa83a, 'bright'], ['Smoke', 0x3a3a3c, 0x7a7a80, 'dark']] },
  { id: 'buzz', name: 'Buzzbait', info: 'Topwater that never stops. Keep reeling and the prop sputters across the surface.', cast: 30, noise: 1.0, action: 'steady', hook: 0.75,
    colors: [['White', 0xf2f2ea, 0xdfe4e8, 'bright'], ['Black', 0x141416, 0x2a2a30, 'dark'], ['Chartreuse', 0xd8ff3a, 0xf2f2ea, 'bright'], ['Snow Shad', 0xdfe4e8, 0x5a6a7a, 'natural'], ['Bluegill', 0x5a6a2a, 0xd88a3a, 'natural']] },
  { id: 'frog', name: 'Hollow-body Frog', info: 'Weedless topwater. Walk it over lily pads and slop. Twitch, pause, hold on.', cast: 30, noise: 0.6, action: 'pause', hook: 0.7,
    colors: [['Leopard', 0x4a8a2a, 0xf2e8a8, 'natural'], ['Black', 0x161616, 0x5a5a5a, 'dark'], ['White', 0xf0f0ea, 0xe8e0c8, 'bright'], ['Brown Toad', 0x6a4a2a, 0xd8c890, 'natural'], ['Chartreuse', 0xc8e83a, 0xf2f2c0, 'bright']] },
  { id: 'senko', name: 'Wacky Stick Worm', info: 'Hooked in the middle. Sinks slowly with a shimmy. Just let it fall.', cast: 26, noise: 0.1, action: 'pause', hook: 0.8,
    colors: [['Green Pumpkin', 0x4a5228, 0x2a2410, 'natural'], ['Watermelon Red', 0x5a6a3a, 0x8a2a2a, 'natural'], ['Black/Blue Flake', 0x161618, 0x2a4aa8, 'dark'], ['Bubblegum', 0xff7aa8, 0xff9ac0, 'bright'], ['Junebug', 0x2a1438, 0x3a8a3a, 'dark']] },
];
const SALT_LURES = [
  { id: 'troll', name: 'Skirted Trolling Lure', info: 'Big resin head and a long skirt. Troll it on the surface at 6 to 9 knots for marlin, tuna and wahoo.', cast: 30, noise: 1, action: 'troll', hook: 0.85, size: 2.4,
    colors: [['Black/Purple', 0x1a1020, 0x6a2a9a, 'dark'], ['Blue/White', 0x2a5ad8, 0xf2f2f2, 'natural'], ['Pink/White', 0xff6aa8, 0xf2f2f2, 'bright'], ['Green Machine', 0x3ad84a, 0xd8ff3a, 'bright'], ['Mackerel', 0x2a6a5a, 0xc8d8d0, 'natural']] },
  { id: 'bally', name: 'Rigged Ballyhoo', info: 'A real baitfish rigged with a small skirt. Troll it slow, 4 to 7 knots. Sailfish and mahi can\'t resist it.', cast: 30, noise: 0.6, action: 'troll', hook: 0.8, size: 2.2,
    colors: [['Plain', 0xc8d0d4, 0x3a4a5a, 'natural'], ['Blue Skirt', 0xc8d0d4, 0x2a5ad8, 'natural'], ['Pink Skirt', 0xc8d0d4, 0xff6aa8, 'bright'], ['Chartreuse Skirt', 0xc8d0d4, 0xd8ff3a, 'bright'], ['Black Skirt', 0xc8d0d4, 0x141414, 'dark']] },
  { id: 'diver', name: 'Deep Trolling Plug', info: 'Big-lipped plug that dives 20 to 30 feet behind the boat. Wahoo and kingfish candy.', cast: 34, noise: 0.8, action: 'troll', hook: 0.85, size: 1.8,
    colors: [['Bonito', 0x2a3a6a, 0xd8e0e8, 'natural'], ['Firetiger', 0xc8e83a, 0xff6a1a, 'bright'], ['Purple Haze', 0x5a2a8a, 0xd8c8e8, 'dark'], ['Red/Black', 0xc82a2a, 0x141414, 'dark'], ['Silver/Blue', 0xdfe4e8, 0x2a4a9a, 'natural']] },
  { id: 'spop', name: 'Saltwater Popper', info: 'Cast it at birds, boils and the weed line. Rip it and let it rest. Tuna, mahi and cudas blow up on it.', cast: 40, noise: 1, action: 'pause', hook: 0.75, size: 1.7,
    colors: [['Bone', 0xece4cc, 0xc84a3a, 'natural'], ['Flying Fish', 0x2a4a8a, 0xdfe6ea, 'natural'], ['Pink', 0xff7aa8, 0xf2f2f2, 'bright'], ['Sardine', 0x3a5a6a, 0xe8ecef, 'natural'], ['Black', 0x141416, 0xd82a2a, 'dark']] },
  { id: 'buck', name: 'Bucktail Jig', info: 'Lead head and deer hair. Drop it to the reef and hop it. Catches nearly everything.', cast: 30, noise: 0.3, action: 'pause', hook: 0.9, size: 1.6,
    colors: [['White', 0xf2f2ea, 0xf2f2ea, 'bright'], ['Chartreuse', 0xd8ff3a, 0xf2f2ea, 'bright'], ['Pink', 0xff7aa8, 0xf2f2f2, 'bright'], ['Brown/Orange', 0x5a3a1a, 0xd86a1a, 'natural'], ['Black', 0x141416, 0x6a2a2a, 'dark']] },
  { id: 'vjig', name: 'Vertical Speed Jig', info: 'Long metal jig. Drop it to the bottom, then rip it up fast. Amberjack and tuna crush it.', cast: 24, noise: 0.7, action: 'pause', hook: 0.85, size: 1.8,
    colors: [['Glow', 0xe8f0d8, 0x8af08a, 'bright'], ['Sardine', 0x3a5a8a, 0xdfe6ea, 'natural'], ['Pink Silver', 0xff7aa8, 0xdfe4e8, 'bright'], ['Gold', 0xe0b84a, 0x8a5a2a, 'natural'], ['Purple', 0x5a2a8a, 0xc8b8e8, 'dark']] },
  { id: 'chunk', name: 'Bottom Rig with Cut Bait', info: 'Heavy sinker and a circle hook with fresh squid or cut bait. Drop it to the bottom and wait.', cast: 22, noise: 0.4, action: 'pause', hook: 0.95, size: 1.6,
    colors: [['Squid', 0xf0e0d8, 0xd8a0a0, 'natural'], ['Cut Mullet', 0x8a8a90, 0xd8c8c0, 'natural'], ['Cigar Minnow', 0x3a4a6a, 0xdfe4e8, 'natural'], ['Shrimp', 0xe8a08a, 0xf0d0c0, 'bright'], ['Pinfish', 0x8a9a7a, 0xd8c060, 'natural']] },
];
const LURES = LAKE.salt ? SALT_LURES : FRESH_LURES;
const TROLL = new Set(['troll', 'bally', 'diver']), VERT = new Set(['buck', 'vjig', 'chunk']);
const TOPW = new Set(['top', 'buzz', 'frog', 'spop']), WEEDLESS = new Set(['worm', 'top', 'frog', 'senko']);
const ALIKE = { chatter: ['spin', 1.05], lipless: ['crank', 1.0], swim: ['jerk', 1.05], buzz: ['top', 0.95], frog: ['top', 0.9], senko: ['worm', 1.05] };
const LINES = LAKE.salt ? [20, 30, 50, 80, 130] : [8, 12, 17, 25];
const LINE_VIS = LAKE.salt ? { 20: 1.1, 30: 1.05, 50: 1.0, 80: 0.85, 130: 0.7 } : { 8: 1.1, 12: 1.0, 17: 0.9, 25: 0.78 };
const REEL = [0.35, 0.55, 0.8, 1.05, 1.4];

// ---------- realistic lure models ----------
const LM = {};
function lmat(key, make) { return LM[key] || (LM[key] = patchUnderwater(make(), { caustics: false })); }
const steelM = () => lmat('steel', () => new THREE.MeshPhysicalMaterial({ color: 0x9aa2aa, metalness: 1, roughness: 0.18 }));
const hookM = () => lmat('hook', () => new THREE.MeshPhysicalMaterial({ color: 0x2a2d33, metalness: 1, roughness: 0.25, clearcoat: 1 }));
const clearM = () => lmat('clear', () => new THREE.MeshPhysicalMaterial({ color: 0xe8f0f0, roughness: 0.05, transparent: true, opacity: 0.45, clearcoat: 1, side: THREE.DoubleSide }));
const eyeIris = () => lmat('iris', () => new THREE.MeshPhysicalMaterial({ color: 0xe8c030, metalness: 0.6, roughness: 0.2, clearcoat: 1 }));
const eyePup = () => lmat('pup', () => new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.05, clearcoat: 1 }));
let lureBump = null;
function lureBumpTex() {
  if (lureBump) return lureBump;
  const c = document.createElement('canvas'); c.width = 128; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#808080'; g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 18; y++) for (let x = 0; x < 18; x++) { const cx = x * 7.5 + (y % 2 ? 3.7 : 0), cy = y * 7.5; const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 4.5); gr.addColorStop(0, '#a8a8a8'); gr.addColorStop(1, '#606060'); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, 4.5, 0, 7); g.fill(); }
  lureBump = new THREE.CanvasTexture(c); lureBump.wrapS = lureBump.wrapT = THREE.RepeatWrapping; lureBump.repeat.set(3, 3);
  return lureBump;
}
// paint a body by vertex colour: back colour on top, side colour, pale belly, optional bars/spots
function paintBody(geo, back, side, belly, pattern) {
  geo.computeVertexNormals();
  const p = geo.attributes.position, n = geo.attributes.normal, c = new Float32Array(p.count * 3);
  const cb = new THREE.Color(back), cs = new THREE.Color(side), cl = new THREE.Color(belly), t = new THREE.Color();
  let zmin = Infinity, zmax = -Infinity; for (let k = 0; k < p.count; k++) { zmin = Math.min(zmin, p.getZ(k)); zmax = Math.max(zmax, p.getZ(k)); }
  for (let k = 0; k < p.count; k++) {
    const ny = n.getY(k), z = (p.getZ(k) - zmin) / (zmax - zmin);
    if (ny > 0.25) t.copy(cs).lerp(cb, Math.min(1, (ny - 0.25) * 2.2)); else t.copy(cs).lerp(cl, Math.min(1, (0.25 - ny) * 1.4));
    if (pattern === 'bars' && ny > -0.3 && Math.sin(z * 34) > 0.55) t.multiplyScalar(0.45);
    if (pattern === 'spots' && ny > 0 && Math.sin(z * 50 + p.getX(k) * 400) * Math.sin(z * 31 - p.getY(k) * 300) > 0.6) t.multiplyScalar(0.35);
    if (pattern === 'tiger' && ny > -0.1 && Math.sin(z * 26 + ny * 4) > 0.5) t.lerp(new THREE.Color(0x1a2a10), 0.8);
    c.set([t.r, t.g, t.b], k * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}
function bodyMat(metal = false) {
  return patchUnderwater(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: metal ? 0.15 : 0.32, metalness: metal ? 0.85 : 0.05, clearcoat: 1, clearcoatRoughness: 0.04, bumpMap: lureBumpTex(), bumpScale: 0.25 }), { caustics: false });
}
function latheBody(profile, seg = 28, sx = 1, sy = 1) {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), z)), seg);
  g.rotateX(Math.PI / 2); g.scale(sx, sy, 1);
  return g;
}
function treble(scale = 1) {
  const g = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([new V3(0, 0, 0), new V3(0, -0.012, 0), new V3(0, -0.02, 0.004), new V3(0, -0.019, 0.009), new V3(0, -0.012, 0.009)]);
  const hg = new THREE.TubeGeometry(curve, 12, 0.0007, 5);
  for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(hg, hookM()); m.rotation.y = i * 2.094; g.add(m); }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0035, 0.0006, 6, 14), steelM()); ring.position.y = 0.002; g.add(ring);
  g.scale.setScalar(scale); g.userData.treble = true;
  return g;
}
function skirt(n, len, rad, cA, cB) {
  const gs = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283, flare = 0.4 + Math.random() * 0.4;
    const pts = [new V3(Math.cos(a) * rad, Math.sin(a) * rad, 0)];
    for (let k = 1; k <= 4; k++) { const t = k / 4; pts.push(new V3(Math.cos(a) * rad * (1 + t * flare * 3) + Math.sin(t * 6 + i) * 0.002, Math.sin(a) * rad * (1 + t * flare * 3), -t * len)); }
    const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 6, 0.0006, 3);
    const cc = new THREE.Color(i % 3 === 0 ? cB : cA), col = new Float32Array(tg.attributes.position.count * 3);
    for (let k = 0; k < col.length; k += 3) col.set([cc.r, cc.g, cc.b], k);
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3)); tg.deleteAttribute('uv'); gs.push(tg.index ? tg.toNonIndexed() : tg);
  }
  const merged = new THREE.BufferGeometry();
  const total = gs.reduce((s, g) => s + g.attributes.position.count, 0);
  const P = new Float32Array(total * 3), Nn = new Float32Array(total * 3), Cc = new Float32Array(total * 3); let o = 0;
  for (const g of gs) { P.set(g.attributes.position.array, o * 3); Nn.set(g.attributes.normal.array, o * 3); Cc.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
  merged.setAttribute('position', new THREE.BufferAttribute(P, 3)); merged.setAttribute('normal', new THREE.BufferAttribute(Nn, 3)); merged.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
  return new THREE.Mesh(merged, patchUnderwater(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, side: THREE.DoubleSide }), { caustics: false }));
}
function blade(len, wid, cup, metalCol) {
  const g = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.32);
  g.scale(wid, cup, len); g.translate(0, -cup * 0.85, 0);
  return new THREE.Mesh(g, patchUnderwater(new THREE.MeshPhysicalMaterial({ color: metalCol, metalness: 1, roughness: 0.08, side: THREE.DoubleSide, clearcoat: 1 }), { caustics: false }));
}
function lureEyes(g, x, y, z, r) {
  for (const s of [-1, 1]) {
    const iris = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), eyeIris()); iris.scale.set(0.35, 1, 1); iris.position.set(s * x, y, z); g.add(iris);
    const pup = new THREE.Mesh(new THREE.SphereGeometry(r * 0.55, 12, 8), eyePup()); pup.scale.set(0.35, 1, 1); pup.position.set(s * (x + r * 0.12), y, z); g.add(pup);
  }
}
function RoundedBoxLite(w, h, d) { const g = new THREE.SphereGeometry(1, 14, 10); const p = g.attributes.position; for (let k = 0; k < p.count; k++) { const x = p.getX(k), y = p.getY(k), z = p.getZ(k); const m = Math.pow(x ** 8 + y ** 8 + z ** 8, 1 / 8) || 1; p.setXYZ(k, x / m * w / 2, y / m * h / 2, z / m * d / 2); } g.computeVertexNormals(); return g; }
function makeLure(id, c1, c2) {
  const g = new THREE.Group(); const blades = [];
  const pale = new THREE.Color(0xf2efe6);
  const add = (m, x = 0, y = 0, z = 0) => { m.position.set(x, y, z); g.add(m); return m; };
  if (id === 'crank') {
    const geo = latheBody([[0, 0.045], [0.008, 0.043], [0.016, 0.034], [0.02, 0.018], [0.02, 0.0], [0.017, -0.018], [0.011, -0.032], [0.004, -0.04], [0, -0.042]], 32, 0.72, 1);
    add(new THREE.Mesh(paintBody(geo, new THREE.Color(c1).multiplyScalar(0.35).getHex(), c1, c2 === 0xff6a1a ? c2 : pale, c2 === 0xff6a1a ? 'tiger' : 'spots'), bodyMat()));
    const lipG = new THREE.CircleGeometry(0.024, 24, 0, Math.PI); lipG.scale(0.85, 1, 1);
    const lip = add(new THREE.Mesh(lipG, clearM()), 0, -0.006, 0.046); lip.rotation.x = Math.PI / 2 + 0.45;
    lureEyes(g, 0.0112, 0.007, 0.03, 0.0048);
    const t1 = add(treble(1.2), 0, -0.02, 0.008), t2 = add(treble(1.1), 0, -0.004, -0.046); t2.rotation.x = -0.3;
  }
  if (id === 'jerk') {
    const geo = latheBody([[0, 0.06], [0.006, 0.058], [0.01, 0.048], [0.012, 0.025], [0.012, -0.01], [0.009, -0.035], [0.005, -0.052], [0.003, -0.06], [0, -0.061]], 28, 0.75, 1.1);
    add(new THREE.Mesh(paintBody(geo, c2, c1, pale, c1 === 0xb8a43a ? 'bars' : null), bodyMat()));
    const lip = add(new THREE.Mesh(new THREE.PlaneGeometry(0.016, 0.014), clearM()), 0, -0.004, 0.064); lip.rotation.x = Math.PI / 2 + 0.25;
    lureEyes(g, 0.0074, 0.004, 0.045, 0.0038);
    for (const z of [0.022, -0.012, -0.06]) add(treble(0.95), 0, -0.012, z);
  }
  if (id === 'top') {
    const geo = latheBody([[0.008, 0.032], [0.0125, 0.033], [0.0135, 0.025], [0.013, 0.005], [0.011, -0.015], [0.007, -0.028], [0.003, -0.033], [0, -0.034]], 28);
    add(new THREE.Mesh(paintBody(geo, c2, c1, pale, null), bodyMat()));
    const cup = add(new THREE.Mesh(new THREE.SphereGeometry(0.009, 16, 10, 0, 6.283, 0, 1.2), patchUnderwater(new THREE.MeshStandardMaterial({ color: 0x1a1010, side: THREE.BackSide }), { caustics: false })), 0, 0, 0.038); cup.rotation.x = -Math.PI / 2;
    lureEyes(g, 0.0118, 0.005, 0.022, 0.004);
    add(treble(1), 0, -0.012, 0.005); add(treble(1), 0, 0, -0.036);
    const fe = skirt(14, 0.03, 0.002, c2, 0xf8f8f8); fe.position.z = -0.038; g.add(fe);
  }
  if (id === 'spin') {
    const head = add(new THREE.Mesh(paintBody(latheBody([[0, 0.012], [0.006, 0.01], [0.008, 0.002], [0.007, -0.006], [0.004, -0.01], [0, -0.011]], 20), c1, c1, c1, null), bodyMat()), 0, 0, 0.025);
    lureEyes(g, 0.005, 0.002, 0.028, 0.0028);
    const sk = skirt(36, 0.06, 0.004, c1, c2); sk.position.z = 0.016; g.add(sk);
    const armPts = [new V3(0, 0.002, 0.036), new V3(0, 0.03, 0.045), new V3(0, 0.05, 0.02), new V3(0, 0.055, -0.01)];
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(armPts), 20, 0.0007, 5), steelM()));
    const hk = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, 0.02), new V3(0, 0, -0.03), new V3(0, 0.012, -0.036), new V3(0, 0.014, -0.028)]), 14, 0.0011, 5), hookM()); g.add(hk);
    for (const [z, s] of [[-0.012, 1], [0.012, 0.7]]) {
      const bl = new THREE.Group(); const b = blade(0.028 * s, 0.01 * s, 0.004, z < 0 ? 0xe8c060 : 0xdfe4e8); b.position.z = -0.018 * s; bl.add(b);
      bl.position.set(0, 0.055, z); g.add(bl); blades.push(bl);
    }
  }
  if (id === 'worm') {
    const pts = []; for (let i = 0; i <= 20; i++) pts.push(new V3(Math.sin(i * 0.55) * 0.006 * (i / 20), Math.cos(i * 0.4) * 0.002, 0.08 - i * 0.0085));
    const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.0058, 12);
    const p = tg.attributes.position, uv = tg.attributes.uv;
    for (let k = 0; k < p.count; k++) { const u = uv.getX(k); const ring = 1 + Math.max(0, Math.sin(u * 140)) * 0.08 * (u < 0.35 ? 1 : 0.4); const tap = u > 0.6 ? 1 - (u - 0.6) * 2.2 : 1; const cx = new V3(p.getX(k), p.getY(k), p.getZ(k)); const c0 = tg.parameters.path.getPointAt(u); cx.sub(c0).multiplyScalar(ring * Math.max(0.15, tap)).add(c0); p.setXYZ(k, cx.x, cx.y, cx.z); }
    tg.computeVertexNormals();
    const wm = patchUnderwater(new THREE.MeshPhysicalMaterial({ color: c1, roughness: 0.35, transmission: 0.25, thickness: 0.01, clearcoat: 0.5, sheen: 0.6, sheenColor: new THREE.Color(c2) }), { caustics: false });
    g.add(new THREE.Mesh(tg, wm));
    add(new THREE.Mesh(new THREE.ConeGeometry(0.0055, 0.018, 16), lmat('lead', () => new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.6, roughness: 0.35 }))), 0, 0, 0.09).rotation.x = Math.PI / 2;
  }
  if (id === 'jig') {
    const head = add(new THREE.Mesh(paintBody(latheBody([[0, 0.012], [0.006, 0.01], [0.009, 0.0], [0.006, -0.009], [0, -0.011]], 20, 1.3, 0.9), c1, c1, c1, null), bodyMat()), 0, 0, 0.022);
    lureEyes(g, 0.0095, 0.003, 0.025, 0.003);
    const sk = skirt(48, 0.055, 0.005, c1, c2); sk.position.z = 0.012; g.add(sk);
    for (let i = 0; i < 14; i++) { const b = add(new THREE.Mesh(new THREE.CylinderGeometry(0.00025, 0.00035, 0.02, 4), lmat('guard', () => new THREE.MeshStandardMaterial({ color: 0x1a1a14, roughness: 0.5, transparent: true, opacity: 0.85 }))), (i / 13 - 0.5) * 0.007, 0.012, 0.018 + (i % 3) * 0.001); b.rotation.set(-0.7 + (i % 4) * 0.06, 0, (i / 13 - 0.5) * 0.5); }
    for (const s of [-1, 1]) { const claw = add(new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), lmat('craw' + c2, () => new THREE.MeshPhysicalMaterial({ color: c2, roughness: 0.4, transmission: 0.2, thickness: 0.01 }))), s * 0.008, 0, -0.06); claw.scale.set(0.007, 0.002, 0.02); claw.rotation.y = s * 0.35; }
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, 0.02), new V3(0, 0, -0.035), new V3(0, 0.014, -0.042), new V3(0, 0.018, -0.032)]), 14, 0.0012, 5), hookM()));
  }
  if (id === 'inline') {
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.0006, 0.0006, 0.06, 5), steelM()), 0, 0, 0.0).rotation.x = Math.PI / 2;
    for (let i = 0; i < 3; i++) add(new THREE.Mesh(new THREE.SphereGeometry(0.0035 - i * 0.0004, 14, 10), lmat('bead' + c2, () => new THREE.MeshPhysicalMaterial({ color: c2, metalness: 0.7, roughness: 0.2, clearcoat: 1 }))), 0, 0, -0.004 - i * 0.006);
    const body = add(new THREE.Mesh(paintBody(latheBody([[0, 0.006], [0.004, 0.004], [0.005, -0.004], [0.003, -0.01], [0, -0.012]], 16), c2, c2, c2, null), bodyMat(true)), 0, 0, -0.024);
    const bl = new THREE.Group(); const b = blade(0.022, 0.012, 0.004, c1); b.position.z = -0.012; b.rotation.z = 0.5; bl.add(b); bl.position.z = 0.018; g.add(bl); blades.push(bl);
    add(treble(1.1), 0, 0, -0.04).rotation.x = Math.PI / 2;
    const fe = skirt(16, 0.025, 0.002, 0x202020, c1); fe.position.z = -0.04; g.add(fe);
  }
  if (id === 'spoon') {
    const sg = new THREE.SphereGeometry(1, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.3); sg.scale(0.018 / 0.81, 0.006, 0.042 / 0.81); sg.translate(0, -0.005, 0);
    const p = sg.attributes.position; for (let k = 0; k < p.count; k++) { const z = p.getZ(k); p.setY(k, p.getY(k) + Math.sin(z * 60) * 0.0015); }
    sg.computeVertexNormals();
    const top = new THREE.Mesh(sg, patchUnderwater(new THREE.MeshPhysicalMaterial({ color: c1, metalness: 1, roughness: 0.12, clearcoat: 1, side: THREE.DoubleSide, bumpMap: lureBumpTex(), bumpScale: 0.6 }), { caustics: false }));
    g.add(top);
    if (c2 !== c1) { const st = new THREE.Mesh(new THREE.PlaneGeometry(0.008, 0.06), patchUnderwater(new THREE.MeshStandardMaterial({ color: c2, roughness: 0.3 }), { caustics: false })); st.rotation.x = -Math.PI / 2; st.position.y = 0.0012; g.add(st); }
    add(treble(1.2), 0, 0, -0.046).rotation.x = Math.PI / 2;
  }
  if (id === 'chatter') {
    const head = add(new THREE.Mesh(paintBody(latheBody([[0, 0.011], [0.006, 0.009], [0.0085, 0.0], [0.006, -0.008], [0, -0.01]], 20, 1.1, 1.0), c1, c1, c1, null), bodyMat()), 0, 0, 0.022);
    lureEyes(g, 0.0085, 0.003, 0.026, 0.0028);
    const sk = skirt(44, 0.055, 0.0045, c1, c2); sk.position.z = 0.013; g.add(sk);
    // hexagonal vibrating blade on a snap at the nose
    const hb = new THREE.CircleGeometry(0.013, 6); hb.scale(1, 1.25, 1);
    const bladeM = patchUnderwater(new THREE.MeshPhysicalMaterial({ color: 0xd8dde2, metalness: 1, roughness: 0.12, clearcoat: 1, side: THREE.DoubleSide }), { caustics: false });
    const piv = new THREE.Group(); piv.position.set(0, 0, 0.036); g.add(piv);
    const hm = new THREE.Mesh(hb, bladeM); hm.position.set(0, 0, 0.013); hm.rotation.x = -Math.PI / 2 + 0.35; piv.add(hm);
    piv.userData = { ax: 'y', f: 38, a: 0.5 };
    add(new THREE.Mesh(new THREE.TorusGeometry(0.0025, 0.0006, 6, 12), steelM()), 0, 0, 0.034).rotation.y = Math.PI / 2;
    // trailer: paddle-tail soft plastic
    const tr = add(new THREE.Mesh(latheBody([[0, 0.02], [0.004, 0.016], [0.004, -0.01], [0.002, -0.022], [0, -0.024]], 12, 1, 0.8), patchUnderwater(new THREE.MeshPhysicalMaterial({ color: c1, roughness: 0.4, transmission: 0.2, thickness: 0.01 }), { caustics: false })), 0, 0.001, -0.045);
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, 0.02), new V3(0, 0, -0.032), new V3(0, 0.013, -0.038), new V3(0, 0.016, -0.03)]), 14, 0.0011, 5), hookM()));
    g.userData.wig = [piv];
  }
  if (id === 'lipless') {
    const geo = latheBody([[0, 0.034], [0.006, 0.032], [0.011, 0.024], [0.014, 0.01], [0.015, -0.006], [0.012, -0.02], [0.007, -0.03], [0, -0.034]], 28, 0.42, 1.35);
    const m = add(new THREE.Mesh(paintBody(geo, new THREE.Color(c2).getHex(), c1, c1 === 0xb82a1a ? c1 : pale, 'spots'), bodyMat(c1 === 0xe2e8ec || c1 === 0xe0c050)));
    lureEyes(g, 0.0062, 0.008, 0.024, 0.0036);
    add(new THREE.Mesh(new THREE.TorusGeometry(0.0025, 0.0006, 6, 12), steelM()), 0, 0.02, 0.02).rotation.y = Math.PI / 2;
    add(treble(1.1), 0, -0.02, 0.012); add(treble(1.1), 0, -0.016, -0.02);
  }
  if (id === 'swim') {
    const geo = latheBody([[0, 0.05], [0.007, 0.047], [0.012, 0.036], [0.013, 0.015], [0.011, -0.01], [0.007, -0.03], [0.004, -0.045], [0.0035, -0.05]], 28, 0.75, 1.1);
    const sm = patchUnderwater(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, transmission: 0.12, thickness: 0.02, clearcoat: 0.4, sheen: 0.5 }), { caustics: false });
    add(new THREE.Mesh(paintBody(geo, c2, c1, pale, c1 === 0x5a6a2a ? 'bars' : null), sm));
    lureEyes(g, 0.0084, 0.005, 0.038, 0.0036);
    const tailP = new THREE.Group(); tailP.position.z = -0.05; g.add(tailP);
    const tg = new THREE.CylinderGeometry(0.011, 0.011, 0.003, 20); tg.rotateZ(Math.PI / 2);
    const tail = new THREE.Mesh(tg, patchUnderwater(new THREE.MeshPhysicalMaterial({ color: c1, roughness: 0.4, transmission: 0.12, thickness: 0.01 }), { caustics: false })); tail.position.set(0, -0.002, -0.008); tail.scale.set(1, 1, 0.7); tailP.add(tail);
    tailP.userData = { ax: 'y', f: 16, a: 0.6 };
    add(new THREE.Mesh(new THREE.ConeGeometry(0.0075, 0.016, 16), lmat('lead', () => new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.6, roughness: 0.35 }))), 0, 0, 0.056).rotation.x = Math.PI / 2;
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0.004, 0.05), new V3(0, 0.006, 0.0), new V3(0, 0.016, -0.006)]), 10, 0.0011, 5), hookM()));
    g.userData.wig = [tailP];
  }
  if (id === 'buzz') {
    add(new THREE.Mesh(paintBody(latheBody([[0, 0.011], [0.005, 0.009], [0.007, 0.001], [0.005, -0.007], [0, -0.009]], 20), c1, c1, c1, null), bodyMat()), 0, 0, 0.022);
    lureEyes(g, 0.0048, 0.002, 0.026, 0.0026);
    const sk = skirt(36, 0.055, 0.004, c1, c2); sk.position.z = 0.014; g.add(sk);
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0.002, 0.03), new V3(0, 0.024, 0.04), new V3(0, 0.034, 0.02), new V3(0, 0.036, -0.005)]), 20, 0.0007, 5), steelM()));
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, 0.02), new V3(0, 0, -0.03), new V3(0, 0.012, -0.036), new V3(0, 0.014, -0.028)]), 14, 0.0011, 5), hookM()));
    // two-wing prop spinning around the wire
    const pr = new THREE.Group(); pr.position.set(0, 0.036, -0.002);
    const pm = patchUnderwater(new THREE.MeshPhysicalMaterial({ color: c1 === 0x141416 ? 0x1a1a1e : 0xdfe4e8, metalness: 1, roughness: 0.15, side: THREE.DoubleSide }), { caustics: false });
    for (const s2 of [-1, 1]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 0.007), pm); w.position.x = s2 * 0.008; w.rotation.y = s2 * 0.6; pr.add(w); }
    g.add(pr); blades.push(pr);
  }
  if (id === 'frog') {
    const geo = new THREE.SphereGeometry(0.014, 28, 18); geo.scale(1, 0.62, 1.35);
    const p = geo.attributes.position; for (let k = 0; k < p.count; k++) { const z = p.getZ(k); if (z > 0) p.setX(k, p.getX(k) * (1 - z * 12)); }
    const fm = patchUnderwater(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.55, sheen: 0.4 }), { caustics: false });
    add(new THREE.Mesh(paintBody(geo, c1, c1, c2, c1 === 0x4a8a2a || c1 === 0x6a4a2a ? 'spots' : null), fm));
    lureEyes(g, 0.0068, 0.008, 0.01, 0.0032);
    // double hook riding up against the back, and silicone skirt legs
    for (const s2 of [-1, 1]) add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(s2 * 0.004, 0.006, 0.012), new V3(s2 * 0.007, 0.009, -0.014), new V3(s2 * 0.008, 0.012, -0.02)]), 10, 0.0009, 5), hookM()));
    for (const s2 of [-1, 1]) { const lg = skirt(10, 0.035, 0.0015, c2, c1); lg.position.set(s2 * 0.006, -0.002, -0.016); lg.rotation.y = s2 * 0.35; g.add(lg); }
  }
  if (id === 'senko') {
    const pts = []; for (let i = 0; i <= 16; i++) { const t = i / 16 - 0.5; pts.push(new V3(0, -t * t * 0.06, t * 0.12)); }
    const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.0055, 12);
    const p = tg.attributes.position, uv = tg.attributes.uv;
    for (let k = 0; k < p.count; k++) { const u = uv.getX(k); const tap = Math.min(1, Math.min(u, 1 - u) * 14 + 0.25); const cx = new V3(p.getX(k), p.getY(k), p.getZ(k)); const c0 = tg.parameters.path.getPointAt(u); cx.sub(c0).multiplyScalar(tap * (1 + Math.sin(u * 300) * 0.03)).add(c0); p.setXYZ(k, cx.x, cx.y, cx.z); }
    tg.computeVertexNormals();
    g.add(new THREE.Mesh(tg, patchUnderwater(new THREE.MeshPhysicalMaterial({ color: c1, roughness: 0.32, transmission: 0.25, thickness: 0.01, clearcoat: 0.5, sheen: 0.7, sheenColor: new THREE.Color(c2) }), { caustics: false })));
    add(new THREE.Mesh(new THREE.TorusGeometry(0.007, 0.0006, 6, 14), lmat('oring', () => new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.6 }))), 0, 0.0, 0).rotation.y = Math.PI / 2;
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0.012, 0.004), new V3(0, 0.0, 0.006), new V3(0, -0.012, 0.0), new V3(0, -0.006, -0.008)]), 12, 0.0009, 5), hookM()));
  }
  if (id === 'troll') { // bullet resin head with a pearl insert and a long two-tone skirt
    const head = add(new THREE.Mesh(latheBody([[0.006, 0.03], [0.011, 0.029], [0.013, 0.02], [0.013, 0.0], [0.012, -0.012]], 24), patchUnderwater(new THREE.MeshPhysicalMaterial({ color: c2, roughness: 0.05, transmission: 0.55, thickness: 0.02, clearcoat: 1, ior: 1.5 }), { caustics: false })), 0, 0, 0.02);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 0.03, 16), lmat('abalone', () => new THREE.MeshPhysicalMaterial({ color: 0xc8d8e0, metalness: 0.7, roughness: 0.2, iridescence: 1, clearcoat: 1 }))), 0, 0, 0.02).rotation.x = Math.PI / 2;
    lureEyes(g, 0.0118, 0.004, 0.038, 0.004);
    const sk = skirt(56, 0.11, 0.011, c1, c2); sk.position.z = 0.008; g.add(sk);
    for (const z of [-0.06, -0.1]) add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, z + 0.03), new V3(0, 0, z - 0.012), new V3(0, 0.016, z - 0.02), new V3(0, 0.02, z - 0.008)]), 12, 0.0016, 5), hookM()));
  }
  if (id === 'bally') { // rigged ballyhoo: slim silver baitfish with a skirt over its head
    const geo = latheBody([[0, 0.075], [0.003, 0.07], [0.007, 0.05], [0.008, 0.0], [0.007, -0.05], [0.003, -0.08], [0, -0.085]], 20, 0.7, 1);
    add(new THREE.Mesh(paintBody(geo, 0x2a3a5a, c1, 0xf2f2f2, null), bodyMat(true)));
    add(new THREE.Mesh(new THREE.ConeGeometry(0.0012, 0.03, 6), lmat('beak', () => new THREE.MeshStandardMaterial({ color: 0xc83a2a, roughness: 0.4 }))), 0, -0.002, 0.09).rotation.x = Math.PI / 2;
    const tail = add(new THREE.Mesh(new THREE.CircleGeometry(0.012, 3), patchUnderwater(new THREE.MeshStandardMaterial({ color: 0x5a6a7a, side: THREE.DoubleSide }), { caustics: false })), 0, 0, -0.09); tail.rotation.y = Math.PI / 2;
    const sk = skirt(30, 0.04, 0.006, c2, c2); sk.position.z = 0.07; g.add(sk);
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, -0.006, 0.02), new V3(0, -0.012, -0.005), new V3(0, -0.004, -0.012)]), 10, 0.0013, 5), hookM()));
  }
  if (id === 'diver') {
    const geo = latheBody([[0, 0.06], [0.008, 0.058], [0.013, 0.045], [0.015, 0.02], [0.015, -0.01], [0.012, -0.035], [0.006, -0.055], [0, -0.06]], 28, 0.8, 1.05);
    add(new THREE.Mesh(paintBody(geo, c2, c1, pale, c1 === 0xc8e83a ? 'tiger' : 'spots'), bodyMat()));
    const lipG = new THREE.PlaneGeometry(0.036, 0.04); const lip = add(new THREE.Mesh(lipG, clearM()), 0, -0.012, 0.075); lip.rotation.x = Math.PI / 2 + 0.55;
    lureEyes(g, 0.0112, 0.006, 0.045, 0.005);
    add(treble(1.6), 0, -0.016, 0.01); add(treble(1.6), 0, -0.004, -0.064);
  }
  if (id === 'spop') {
    const geo = latheBody([[0.012, 0.045], [0.016, 0.044], [0.016, 0.03], [0.015, 0.0], [0.012, -0.025], [0.007, -0.042], [0.003, -0.048], [0, -0.05]], 28);
    add(new THREE.Mesh(paintBody(geo, c2, c1, pale, null), bodyMat()));
    const cup = add(new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 10, 0, 6.283, 0, 1.2), patchUnderwater(new THREE.MeshStandardMaterial({ color: 0x1a1010, side: THREE.BackSide }), { caustics: false })), 0, 0, 0.05); cup.rotation.x = -Math.PI / 2;
    lureEyes(g, 0.014, 0.006, 0.03, 0.005);
    add(treble(1.5), 0, -0.014, 0.0); add(treble(1.5), 0, 0, -0.052);
  }
  if (id === 'buck') {
    add(new THREE.Mesh(paintBody(latheBody([[0, 0.014], [0.008, 0.011], [0.011, 0.0], [0.008, -0.01], [0, -0.012]], 20, 1, 1.1), c1, c1, c1, null), bodyMat()), 0, 0, 0.022);
    lureEyes(g, 0.0102, 0.003, 0.026, 0.0035);
    const sk = skirt(70, 0.07, 0.006, c1, c2); sk.position.z = 0.012; g.add(sk);
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, 0.02), new V3(0, 0, -0.045), new V3(0, 0.016, -0.052), new V3(0, 0.02, -0.04)]), 14, 0.0014, 5), hookM()));
  }
  if (id === 'vjig') {
    const geo = latheBody([[0, 0.07], [0.006, 0.065], [0.009, 0.04], [0.009, -0.03], [0.006, -0.06], [0, -0.07]], 20, 0.55, 1);
    add(new THREE.Mesh(paintBody(geo, c2, c1, 0xe8ecef, null), bodyMat(true)));
    lureEyes(g, 0.0052, 0.003, 0.05, 0.004);
    for (const s2 of [-1, 1]) add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, 0.075), new V3(s2 * 0.006, 0.002, 0.07), new V3(s2 * 0.008, 0.012, 0.056), new V3(s2 * 0.005, 0.014, 0.064)]), 10, 0.0012, 5), hookM()));
  }
  if (id === 'chunk') {
    add(new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), lmat('lead', () => new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.6, roughness: 0.35 }))), 0, 0, 0.09).scale.set(1, 1, 1.5);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.0005, 0.0005, 0.08, 4), clearM()), 0, 0, 0.045).rotation.x = Math.PI / 2;
    add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new V3(0, 0, 0.006), new V3(0, -0.012, -0.004), new V3(0, -0.004, -0.018), new V3(0, 0.01, -0.012), new V3(0, 0.006, -0.002)]), 16, 0.0014, 5), hookM()));
    const bait = new THREE.Mesh(new RoundedBoxLite(0.022, 0.012, 0.03), patchUnderwater(new THREE.MeshPhysicalMaterial({ color: c1, roughness: 0.45, sheen: 0.6, sheenColor: new THREE.Color(c2), transmission: 0.15, thickness: 0.01 }), { caustics: false }));
    bait.position.set(0, -0.004, -0.008); bait.rotation.set(0.3, 0.2, 0.1); g.add(bait);
  }
  bakeGroup(g);
  g.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  g.scale.setScalar(1.3 * ((LURES.find((l) => l.id === id) || {}).size || 1));
  g.userData.blades = blades;
  return g;
}

// ---------- game state ----------
const WEATHERS = [
  { name: 'Sunny', cloud: 0.12, act: -0.05, wind: [2, 7] },
  { name: 'Partly cloudy', cloud: 0.42, act: 0.05, wind: [3, 9] },
  { name: 'Overcast', cloud: 0.82, act: 0.2, wind: [4, 11] },
  { name: 'Light rain', cloud: 0.95, act: 0.25, wind: [5, 13], rain: true },
  { name: 'Thunderstorms', cloud: 1, act: 0.32, wind: [8, 16], rain: true, storm: true },
];
const G = {
  mode: 'menu', prev: 'drive', game: 'free', clock: 6 * 60, day: 1, weather: WEATHERS[0], wind: 4, temp: 71,
  livewell: [], log: [], lure: 0, colors: LURES.map(() => 0), line: LAKE.salt ? 50 : 12, drag: LAKE.salt ? 30 : 7, reel: 3,
  aimYaw: 0, power: 0, powerDir: 1, camView: 'under', camYawOff: 0, light: 1, midday: 0, input: 'kb',
  hooked: null, biteFish: null, biteT: 0, biteWin: 1, F: null, ended: false, shake: 0, kick: 0,
};
const B = { pos: new V3(), heading: 0, speed: 0, throttle: 0, drift: new V3() };
const L = { state: 'rod', pos: new V3(), prev: new V3(), dir: new V3(0, 0, 1), speed: 0, flight: null, reelT: 0, pauseT: 0, twitchT: -9, bumpT: -9, dart: 0, hop: 0, sinking: false, onBottom: false, travel: 0, fouled: false, snagged: false, snagT: 0 };
let records = {}, bestTour = 0;
try { records = JSON.parse(localStorage.getItem('rl_records') || '{}'); bestTour = +localStorage.getItem('rl_best_tour') || 0; } catch (e) { }
function saveRecords() { try { localStorage.setItem('rl_records', JSON.stringify(records)); localStorage.setItem('rl_best_tour', String(bestTour)); } catch (e) { } }

const lureObj = new THREE.Group(); scene.add(lureObj);
let lureMesh = null;
function tieLure() {
  if (lureMesh) lureObj.remove(lureMesh);
  const lu = LURES[G.lure], c = lu.colors[G.colors[G.lure]];
  lureMesh = makeLure(lu.id, c[1], c[2]); lureObj.add(lureMesh);
  $('lureName').textContent = lu.name;
  $('lureInfo').textContent = c[0] + ' · ' + G.line + ' lb line';
}

// Rod and line
const rod = buildRod(scene, { salt: LAKE.salt });
const birds = makeBirds(scene, LAKE.salt ? 10 : 14);
const dflies = makeDragonflies(scene, 7);
const bait = makeBaitfish(scene, LAKE.salt ? 4 : 3, Q.lite ? 18 : 26);
const turtles = makeTurtles(scene, LAKE.salt ? [] : (world.logList || []), (p, size, sound) => splash(p, size, sound));
const heron = makeHeron(scene, LAKE.salt ? [] : (world.reedList || []).filter((r) => r[1] < 0.05 && r[1] > -0.35), (x, z) => waveHeight(x, z, U.uTime.value));
const LINE_PTS = 40;
const lineGeo = new THREE.BufferGeometry(); lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LINE_PTS * 3), 3));
// the line is drawn as a thin camera-facing ribbon about 1.5 pixels wide, so it reads on high-density phone screens
const ribGeo = new THREE.BufferGeometry();
ribGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LINE_PTS * 2 * 3), 3));
ribGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(LINE_PTS * 2 * 3), 3));
{ const ix = []; for (let i = 0; i < LINE_PTS - 1; i++) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } ribGeo.setIndex(ix); }
const lineMesh = new THREE.Mesh(ribGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }));
lineMesh.frustumCulled = false; lineMesh.renderOrder = 7; scene.add(lineMesh);
const LINE_ABOVE = new THREE.Color(0xd6e6c8), LINE_BELOW = new THREE.Color(0x4f6a58);
function buildLineRibbon() {
  const a = lineGeo.attributes.position.array, p = ribGeo.attributes.position.array, c = ribGeo.attributes.color.array;
  const cp = camera.position, H = Math.max(1, renderer.domElement.height || innerHeight), kpx = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / H * 1.2 * renderer.getPixelRatio();
  const t = new V3(), v = new V3(), sd = new V3(), P = new V3(), lt = U.uTime.value;
  for (let i = 0; i < LINE_PTS; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(LINE_PTS - 1, i + 1);
    t.set(a[i1 * 3] - a[i0 * 3], a[i1 * 3 + 1] - a[i0 * 3 + 1], a[i1 * 3 + 2] - a[i0 * 3 + 2]).normalize();
    P.set(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]); v.copy(cp).sub(P); const d = v.length();
    sd.crossVectors(t, v).normalize().multiplyScalar(Math.max(0.0006, d * kpx) * 0.5);
    p.set([P.x + sd.x, P.y + sd.y, P.z + sd.z, P.x - sd.x, P.y - sd.y, P.z - sd.z], i * 6);
    const under = P.y < waveHeight(P.x, P.z, lt) - 0.01, col = under ? LINE_BELOW : LINE_ABOVE, k = under ? Math.max(0.35, 1 - (waveHeight(P.x, P.z, lt) - P.y) * 0.25) : 0.75 + 0.25 * G.light;
    for (const o of [0, 3]) { c[i * 6 + o] = col.r * k; c[i * 6 + o + 1] = col.g * k; c[i * 6 + o + 2] = col.b * k; }
  }
  ribGeo.attributes.position.needsUpdate = true; ribGeo.attributes.color.needsUpdate = true;
}
const rodTip = new V3(), rodBase = new V3();
let rodPitch = 0.85, rodKick = 0, rodYaw = 0;

// Splashes and particles: soft droplets, a foam patch and two spreading ripple rings
const softTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d');
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c);
})();
const rippleTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.72, 'rgba(255,255,255,0)'); gr.addColorStop(0.86, 'rgba(255,255,255,.9)'); gr.addColorStop(0.9, 'rgba(255,255,255,.35)'); gr.addColorStop(0.95, 'rgba(255,255,255,.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
})();
const foamTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  for (let i = 0; i < 260; i++) { const r = Math.pow(Math.random(), 0.7) * 50, a = Math.random() * 6.28, x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r, rr = 2 + Math.random() * 7; const gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - rr, y - rr, rr * 2, rr * 2); }
  return new THREE.CanvasTexture(c);
})();
// all splashes share three draw calls: one instanced mesh of ripple rings, one of foam patches and one cloud of droplets
const NSPL = 16, ND = 48;
const flatGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
function fadeInst(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float iAlpha; varying float vA;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvA = iAlpha;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vA;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vA;');
  };
  mat.customProgramCacheKey = () => 'fadeInst'; return mat;
}
const mkFlat = (tex, n) => { const g = flatGeo.clone(); g.setAttribute('iAlpha', new THREE.InstancedBufferAttribute(new Float32Array(n), 1)); const m = new THREE.InstancedMesh(g, fadeInst(new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff, transparent: true, depthWrite: false })), n); m.frustumCulled = false; m.renderOrder = 5; for (let i = 0; i < n; i++) m.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); scene.add(m); return m; };
const splRings = mkFlat(rippleTex, NSPL * 2), splFoam = mkFlat(foamTex, NSPL), splashFlat = [splRings, splFoam];
const splDrops = (() => {
  const n = NSPL * ND, g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-80), 3));
  g.setAttribute('pA', new THREE.BufferAttribute(new Float32Array(n), 1)); g.setAttribute('pS', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  const mat = new THREE.PointsMaterial({ map: softTex, color: 0xf2f8ff, size: 0.07, transparent: true, depthWrite: false });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float pA; attribute float pS; varying float vA;').replace('gl_PointSize = size;', 'gl_PointSize = size * pS; vA = pA;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vA;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vA;');
  };
  mat.customProgramCacheKey = () => 'splDrops';
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; scene.add(pts); return pts;
})();
const splashes = Array.from({ length: NSPL }, () => ({ t: 9, size: 1, rot: 0, drops: false, vel: new Float32Array(ND * 3), origin: new V3() }));
let splashIdx = 0;
function splash(p, size = 1, sound = true, dropsOn = true) {
  const k = splashIdx++ % NSPL, s = splashes[k];
  s.t = 0; s.size = size; s.origin.set(p.x, waveHeight(p.x, p.z, U.uTime.value) + 0.02, p.z); s.rot = rand(0, 6.28); s.drops = dropsOn;
  const a = splDrops.geometry.attributes.position.array, ps = splDrops.geometry.attributes.pS.array, col = size > 0.7, sz = (0.05 + Math.min(0.08, size * 0.035)) / 0.07;
  for (let i = 0; i < ND; i++) {
    const j = k * ND + i;
    a[j * 3] = s.origin.x; a[j * 3 + 1] = dropsOn ? s.origin.y : -80; a[j * 3 + 2] = s.origin.z; ps[j] = sz;
    const th = rand(0, 6.28), column = col && i < ND * 0.3, r = (column ? rand(0.05, 0.3) : rand(0.3, 1.3)) * size;
    s.vel[i * 3] = Math.cos(th) * r; s.vel[i * 3 + 1] = (column ? rand(2.6, 4.2) : rand(1.0, 3.0)) * Math.sqrt(size); s.vel[i * 3 + 2] = Math.sin(th) * r;
  }
  splDrops.geometry.attributes.pS.needsUpdate = true;
  if (sound) sfx.splash(size);
}
const _sm = new THREE.Matrix4(), _sq = new THREE.Quaternion(), _sv = new V3(), _ss = new V3();
function updateSplashes(dt) {
  const ra = splRings.geometry.attributes.iAlpha.array, fa = splFoam.geometry.attributes.iAlpha.array;
  const a = splDrops.geometry.attributes.position.array, pa = splDrops.geometry.attributes.pA.array;
  let any = false;
  splashes.forEach((s, k) => {
    if (s.t > 2.6) {
      if (s.t < 9) { s.t = 9; _sm.makeScale(0, 0, 0); splRings.setMatrixAt(k * 2, _sm); splRings.setMatrixAt(k * 2 + 1, _sm); splFoam.setMatrixAt(k, _sm); ra[k * 2] = ra[k * 2 + 1] = fa[k] = 0; for (let i = 0; i < ND; i++) { a[(k * ND + i) * 3 + 1] = -80; pa[k * ND + i] = 0; } any = true; }
      return;
    }
    any = true; s.t += dt;
    const y = s.origin.y + 0.005, sz = s.size;
    const r1 = 0.12 + s.t * 1.3 * (0.4 + sz * 0.6), t2 = Math.max(0, s.t - 0.35), r2 = 0.08 + t2 * 1.0 * (0.4 + sz * 0.6);
    _sq.identity();
    splRings.setMatrixAt(k * 2, _sm.compose(_sv.set(s.origin.x, y, s.origin.z), _sq, _ss.setScalar(r1))); ra[k * 2] = Math.max(0, 0.6 - s.t * 0.26);
    splRings.setMatrixAt(k * 2 + 1, _sm.compose(_sv.set(s.origin.x, y + 0.001, s.origin.z), _sq, _ss.setScalar(r2))); ra[k * 2 + 1] = t2 > 0 ? Math.max(0, 0.42 - t2 * 0.2) : 0;
    _sq.setFromAxisAngle(UP, s.rot);
    splFoam.setMatrixAt(k, _sm.compose(_sv.set(s.origin.x, y + 0.002, s.origin.z), _sq, _ss.setScalar(0.15 + sz * 0.35 + s.t * 0.12))); fa[k] = Math.max(0, Math.min(1, s.t * 8) * (0.75 - s.t * 0.38));
    if (s.drops) {
      const al = Math.max(0, 0.95 - s.t * 0.7);
      for (let i = 0; i < ND; i++) { const j = k * ND + i; s.vel[i * 3 + 1] -= 9.8 * dt; a[j * 3] += s.vel[i * 3] * dt; a[j * 3 + 1] = Math.max(s.origin.y - 0.1, a[j * 3 + 1] + s.vel[i * 3 + 1] * dt); a[j * 3 + 2] += s.vel[i * 3 + 2] * dt; pa[j] = al; }
    }
  });
  if (!any) return;
  splRings.instanceMatrix.needsUpdate = splFoam.instanceMatrix.needsUpdate = true;
  splRings.geometry.attributes.iAlpha.needsUpdate = splFoam.geometry.attributes.iAlpha.needsUpdate = true;
  splDrops.geometry.attributes.position.needsUpdate = splDrops.geometry.attributes.pA.needsUpdate = true;
}
// bubbles trailing a moving lure (and from a hooked fish shaking its head) for the lure cam
const bubbles = (() => {
  const n = 160, g = new THREE.BufferGeometry(), a = new Float32Array(n * 3).fill(-80);
  g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ map: softTex, color: 0xdff4ff, size: 0.022, transparent: true, opacity: 0.7, depthWrite: false }));
  p.frustumCulled = false; scene.add(p);
  return { p, a, life: new Float32Array(n), ph: new Float32Array(n), i: 0, acc: 0 };
})();
function bubbleAt(x, y, z) { const b = bubbles, i = b.i++ % b.life.length; b.a.set([x + rand(-0.02, 0.02), y, z + rand(-0.02, 0.02)], i * 3); b.life[i] = rand(1.5, 3); b.ph[i] = rand(0, 6.28); }
function updateBubbles(dt) {
  const b = bubbles, t = U.uTime.value;
  // a topwater bait leaves a little V of rings as it walks across the surface
  if (L.state === 'water' && G.mode === 'retrieve' && TOPW.has(LURES[G.lure].id) && L.speed > 0.25) { b.topT = (b.topT || 0) - dt; if (b.topT <= 0) { b.topT = 0.16; splash(L.pos, 0.06, false, false); } }
  if (L.state === 'water' && G.mode !== 'fight' && L.speed > 0.5 && L.pos.y < waveHeight(L.pos.x, L.pos.z, t) - 0.15) {
    b.acc += dt * L.speed * 9;
    while (b.acc > 1) { b.acc -= 1; bubbleAt(L.pos.x, L.pos.y, L.pos.z); }
  }
  if (G.mode === 'fight' && G.hooked && G.F && G.F.shock > 0.3 && Math.random() < dt * 20) { const f = G.hooked; if (f.pos.y < -0.2) bubbleAt(f.pos.x, f.pos.y + 0.05, f.pos.z); }
  let any = false;
  for (let i = 0; i < b.life.length; i++) {
    if (b.life[i] <= 0) continue;
    b.life[i] -= dt; any = true;
    const y = b.a[i * 3 + 1] + dt * (0.35 + (i % 5) * 0.06);
    b.a[i * 3] += Math.sin(t * 6 + b.ph[i]) * dt * 0.05; b.a[i * 3 + 1] = y; b.a[i * 3 + 2] += Math.cos(t * 5 + b.ph[i]) * dt * 0.05;
    if (b.life[i] <= 0 || y > waveHeight(b.a[i * 3], b.a[i * 3 + 2], t) - 0.02) { b.life[i] = 0; b.a[i * 3 + 1] = -80; }
  }
  b.p.visible = any; if (any) b.p.geometry.attributes.position.needsUpdate = true;
}

// water dripping off a fish held up for the photo
const capTug = { next: 18, t: -1 }, graphGlance = { next: 9, t: -1 }, skyGlance = { next: 7, t: -1 }, capHold = { next: 6, t: -1 }, browWipe = { next: 12, t: -1 }, slimeWipe = { t: -1, last: '', pend: false }, hoodSt = { on: false, pendT: -1 };
let dripT = 0;
function updateDrips(dt) {
  if (!((G.mode === 'catch') || (G.mode === 'keep' && G.keep && G.keep.stage !== 'well') || (G.mode === 'release' && G.rel && G.rel.t < 1.0)) || !G.hooked) return;
  dripT -= dt; if (dripT > 0) return; dripT = rand(0.05, 0.18);
  const f = G.hooked, fw = new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)), a = spray.p.geometry.attributes.position.array, i = spray.i++ % spray.life.length;
  const o = f.pos.clone().addScaledVector(fw, rand(-0.45, 0.4) * f.lm).addScaledVector(UP, -f.lm * 0.08);
  a.set([o.x, o.y, o.z], i * 3); spray.v[i * 3] = rand(-0.05, 0.05); spray.v[i * 3 + 1] = -0.2; spray.v[i * 3 + 2] = rand(-0.05, 0.05); spray.life[i] = 1.2;
}
// fight effects: boils and thrashing when the fish is near the top, and spray where a tight line cuts the water
const fightFx = { boilT: 0, cutT: 0 };
function updateFightFx(dt) {
  const f = G.hooked, F = G.F; if (!f || !F) return;
  const t = U.uTime.value, wy = waveHeight(f.pos.x, f.pos.z, t), depth = wy - f.pos.y;
  if (F.jumpT < 0 && depth < 0.9 && depth > -0.2) {
    fightFx.boilT -= dt * (0.6 + f.vel.length() * 0.8 + F.shock * 0.4);
    if (fightFx.boilT <= 0) {
      fightFx.boilT = rand(0.35, 0.8);
      const thrash = depth < 0.35 && Math.random() < 0.5 + F.S * 0.3;
      splash(f.pos, (thrash ? 0.35 : 0.18) + f.lm * (thrash ? 0.5 : 0.25), thrash && Math.random() < 0.5, thrash);
      if (thrash) G.shake = Math.max(G.shake, 0.05 + f.lm * 0.05);
    }
  }
  // the line slicing through the surface under load
  const load = F.slack ? 0 : clamp(F.Td / Math.max(1, G.drag), 0, 1.3);
  if (load > 0.55 && f.pos.y < wy && rodTip.y > wy) {
    const k = (rodTip.y - wy) / (rodTip.y - f.pos.y), ex = rodTip.x + (f.pos.x - rodTip.x) * k, ez = rodTip.z + (f.pos.z - rodTip.z) * k;
    fightFx.cutT -= dt * (2 + load * 10 + f.vel.length() * 4);
    if (fightFx.cutT <= 0) {
      fightFx.cutT = 1;
      const a = spray.p.geometry.attributes.position.array, side = new V3(f.vel.x, 0, f.vel.z);
      for (let n = 0; n < 3; n++) {
        const i = spray.i++ % spray.life.length;
        a[i * 3] = ex + rand(-0.05, 0.05); a[i * 3 + 1] = wy + 0.02; a[i * 3 + 2] = ez + rand(-0.05, 0.05);
        spray.v[i * 3] = side.x * 0.4 + rand(-0.4, 0.4); spray.v[i * 3 + 1] = rand(0.6, 1.6) * (0.5 + load * 0.5); spray.v[i * 3 + 2] = side.z * 0.4 + rand(-0.4, 0.4); spray.life[i] = 0.7;
      }
    }
  }
}
// life on the water: baitfish dimples and the odd fish clearing the surface, near cover and in low light
let riseT = 3;
const riseLook = { t: -1, pos: new V3() };
function updateRises(dt) {
  if (G.mode === 'menu' || G.camUnder) return;
  riseT -= dt * (0.6 + lowLight(G.clock / 60) * 1.4);
  if (riseT > 0) return;
  riseT = rand(2.5, 7);
  for (let i = 0; i < 6; i++) {
    const a = rand(0, 6.283), r = rand(14, 70), x = B.pos.x + Math.cos(a) * r, z = B.pos.z + Math.sin(a) * r;
    if (heightAt(x, z) > -0.8) continue;
    const h = habitatAt(x, z), cov = Math.max(h.weed, h.pad, h.wood, h.dock);
    if (Math.random() > 0.35 + cov) continue;
    const big = Math.random() < 0.18;
    splash(new V3(x, 0, z), big ? rand(0.35, 0.6) : rand(0.08, 0.16), big && r < 40);
    if (big && r < 45) { riseLook.pos.set(x, 0, z); riseLook.t = 0; } // a good fish blowing up close by: he'll snap his head round to it
    break;
  }
}
// boat wake foam
const wake = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  for (let i = 0; i < 160; i++) { const r = Math.random() * 26, a = Math.random() * 6.28, x = 32 + Math.cos(a) * r, y = 32 + Math.sin(a) * r; const gr = g.createRadialGradient(x, y, 0, x, y, 3 + Math.random() * 4); gr.addColorStop(0, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }
  const tex = new THREE.CanvasTexture(c);
  const n = 260, geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: 0xffffff }), n);
  m.frustumCulled = false; m.renderOrder = 6; scene.add(m);
  const parts = Array.from({ length: n }, () => ({ t: 99, x: 0, z: 0, vx: 0, vz: 0, s: 1, life: 4 }));
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  return { m, parts, i: 0, acc: 0 };
})();
const spray = (() => {
  const n = 300, g = new THREE.BufferGeometry(), a = new Float32Array(n * 3);
  g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ map: softTex, color: 0xf2f8ff, size: 0.1, transparent: true, opacity: 0.6, depthWrite: false }));
  p.frustumCulled = false; scene.add(p);
  return { p, v: new Float32Array(n * 3), life: new Float32Array(n), i: 0 };
})();
function updateWake(dt) {
  const sp = Math.abs(B.speed), fwd = new V3(Math.sin(B.heading), 0, Math.cos(B.heading)), right = new V3(fwd.z, 0, -fwd.x);
  wake.acc += dt * Math.min(30, sp * 2.5);
  while (wake.acc > 1 && sp > 1) {
    wake.acc -= 1;
    for (const sd of [-1, 1]) {
      const P = wake.parts[wake.i++ % wake.parts.length];
      const base = B.pos.clone().addScaledVector(fwd, sd > 0 ? -2.6 : -2.6).addScaledVector(right, sd * 0.8);
      P.t = 0; P.x = base.x + rand(-0.2, 0.2); P.z = base.z + rand(-0.2, 0.2); P.vx = right.x * sd * sp * 0.2 - fwd.x * sp * 0.05; P.vz = right.z * sd * sp * 0.2 - fwd.z * sp * 0.05; P.s = 0.8 + sp * 0.08; P.life = 3 + sp * 0.25; P.k = Math.min(1, sp / 8);
    }
    const P = wake.parts[wake.i++ % wake.parts.length];
    const prop = B.pos.clone().addScaledVector(fwd, -3.4);
    P.t = 0; P.x = prop.x; P.z = prop.z; P.vx = -fwd.x * 0.5; P.vz = -fwd.z * 0.5; P.s = 1.2; P.life = 4 + sp * 0.3; P.k = Math.min(1, sp / 6) * 1.2;
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new V3(), p = new V3(), arr = wake.m.instanceColor.array, t = U.uTime.value;
  wake.parts.forEach((P, i) => {
    P.t += dt; const k = P.t < P.life ? (1 - P.t / P.life) * (P.k || 0) : 0;
    P.x += P.vx * dt; P.z += P.vz * dt; P.vx *= Math.exp(-dt * 0.8); P.vz *= Math.exp(-dt * 0.8);
    const sc = P.s * (1 + P.t * 0.9);
    q.setFromAxisAngle(UP, i * 1.7); m4.compose(p.set(P.x, waveHeight(P.x, P.z, t) + 0.03, P.z), q, s.set(sc, 1, sc)); wake.m.setMatrixAt(i, m4);
    arr[i * 3] = arr[i * 3 + 1] = arr[i * 3 + 2] = k * 0.2 * (1 - Math.min(1, P.t * 0.6) * 0.5);
  });
  wake.m.instanceMatrix.needsUpdate = true; wake.m.instanceColor.needsUpdate = true;
  // bow spray when planing
  const a = spray.p.geometry.attributes.position.array;
  const emit = sp > 5 ? Math.floor(sp * dt * 14) : 0;
  for (let e = 0; e < emit; e++) {
    const i = spray.i++ % spray.life.length, sd = e % 2 ? 1 : -1;
    const o = B.pos.clone().addScaledVector(fwd, 0.6).addScaledVector(right, sd * 1.15);
    a[i * 3] = o.x; a[i * 3 + 1] = 0.1; a[i * 3 + 2] = o.z;
    spray.v[i * 3] = right.x * sd * rand(1, 3) + fwd.x * sp * 0.3; spray.v[i * 3 + 1] = rand(1, 2.5); spray.v[i * 3 + 2] = right.z * sd * rand(1, 3) + fwd.z * sp * 0.3; spray.life[i] = 1;
  }
  // rooster tail off the prop at speed
  const rt = sp > 7 ? Math.floor(sp * dt * 10 + Math.random()) : 0;
  for (let e = 0; e < rt; e++) {
    const i = spray.i++ % spray.life.length, o = B.pos.clone().addScaledVector(fwd, -3.5).addScaledVector(right, rand(-0.12, 0.12));
    a[i * 3] = o.x; a[i * 3 + 1] = 0.15; a[i * 3 + 2] = o.z;
    const up = rand(2.2, 4.2) * Math.min(1, sp / 14);
    spray.v[i * 3] = fwd.x * sp * 0.55 - fwd.x * rand(2, 5) + right.x * rand(-0.5, 0.5); spray.v[i * 3 + 1] = up; spray.v[i * 3 + 2] = fwd.z * sp * 0.55 - fwd.z * rand(2, 5) + right.z * rand(-0.5, 0.5); spray.life[i] = 1.4;
  }
  for (let i = 0; i < spray.life.length; i++) {
    if (spray.life[i] <= 0) { a[i * 3 + 1] = -50; continue; }
    spray.life[i] -= dt; spray.v[i * 3 + 1] -= 9.8 * dt;
    a[i * 3] += spray.v[i * 3] * dt; a[i * 3 + 1] += spray.v[i * 3 + 1] * dt; a[i * 3 + 2] += spray.v[i * 3 + 2] * dt;
    if (a[i * 3 + 1] < 0) spray.life[i] = 0;
  }
  spray.p.geometry.attributes.position.needsUpdate = true;
}
// underwater motes
const motes = (() => {
  const n = 500, g = new THREE.BufferGeometry(), a = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) a[i] = rand(-8, 8);
  g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xc8d8b0, size: 0.025, transparent: true, opacity: 0.5, depthWrite: false }));
  p.frustumCulled = false; scene.add(p); return p;
})();
const rain = (() => {
  const n = 900, g = new THREE.BufferGeometry(), a = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) { const x = rand(-30, 30), y = rand(0, 25), z = rand(-30, 30); a.set([x, y, z, x + 0.05, y - 0.5, z], i * 6); }
  g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x9aa4ac, transparent: true, opacity: 0.16 }));
  m.frustumCulled = false; m.visible = false; scene.add(m); return m;
})();

// low mist lying on the water at dawn and dusk, drifting slowly with the wind
const mist = (() => {
  const n = 46, geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshBasicMaterial({ map: softTex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: true });
  const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.renderOrder = 4; m.visible = false; scene.add(m);
  const P = Array.from({ length: n }, () => ({ x: rand(-90, 90), z: rand(-90, 90), s: rand(10, 22), h: rand(0.6, 2.2), ph: rand(0, 6.28) }));
  return { m, P };
})();
function updateMist(dt) {
  const h = G.clock / 60, dawn = Math.exp(-((h - 6.6) ** 2) / 1.4), dusk = Math.exp(-((h - 19.6) ** 2) / 1.6) * 0.55;
  const amt = clamp((dawn + dusk) * (1 - (G.wind || 4) / 18) + (G.weather.rain ? 0.25 : 0), 0, 1) * (G.camUnder ? 0 : 1);
  mist.m.visible = amt > 0.02;
  if (!mist.m.visible) return;
  const cp = camera.position, t = U.uTime.value, m4 = new THREE.Matrix4(), q = camera.quaternion, sc = new V3(), p = new V3();
  mist.m.material.opacity = 0.32 * amt; mist.m.material.color.copy(fogAbove.color).lerp(new THREE.Color(1, 1, 1), 0.35);
  const wx = Math.cos(t * 0.01) * 0.6, wz = 0.35;
  mist.P.forEach((P, i) => {
    P.x += wx * dt; P.z += wz * dt;
    if (P.x - cp.x > 90) P.x -= 180; if (P.x - cp.x < -90) P.x += 180; if (P.z - cp.z > 90) P.z -= 180; if (P.z - cp.z < -90) P.z += 180;
    const land = heightAt(P.x, P.z) > 0.2;
    p.set(P.x, P.h * 0.5 + Math.sin(t * 0.2 + P.ph) * 0.2, P.z);
    m4.compose(p, q, sc.set(land ? 0.001 : P.s, land ? 0.001 : P.s * 0.28, 1)); mist.m.setMatrixAt(i, m4);
  });
  mist.m.instanceMatrix.needsUpdate = true;
}
// raindrops dimpling the water: small rings that pop up and spread around the camera
const rainRings = (() => {
  const n = 90, g = flatGeo.clone(); g.setAttribute('iAlpha', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
  const m = new THREE.InstancedMesh(g, fadeInst(new THREE.MeshBasicMaterial({ map: rippleTex, color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false })), n);
  m.frustumCulled = false; m.renderOrder = 5; m.visible = false; scene.add(m);
  return { m, P: Array.from({ length: n }, () => ({ x: 0, z: 0, t: rand(0, 0.8) })) };
})();
// feeding swirls from real fish: now and then a fish near the top swirls on bait, more at dawn, dusk and under clouds; cast to it
let feedT = 6;
function updateFeeding(dt) {
  if (G.mode === 'menu' || G.mode === 'paused' || G.mode === 'results') return;
  for (const f of fishes) if (f.hot > 0) f.hot -= dt;
  const prime = G.light > 0.08 && G.light < 0.55 ? 2.2 : /overcast|cloud/i.test(G.weather.name || '') ? 1.5 : 0.7;
  feedT -= dt * prime; if (feedT > 0) return; feedT = rand(5, 14);
  const cands = fishes.filter((f) => f.state === 'idle' && f.pos.y > -3.2 && !f.sp.deep && (() => { const d = Math.hypot(f.pos.x - B.pos.x, f.pos.z - B.pos.z); return d > 9 && d < 48; })());
  if (!cands.length) return;
  const f = cands[Math.floor(Math.random() * cands.length)], at = new V3(f.pos.x, 0, f.pos.z);
  f.hot = 35;
  const bust = f.weight > 2 && Math.random() < 0.45;
  splash(at, 0.22 + f.lm * 0.35, true, bust);
  if (bust) for (let i = 1; i < 4; i++) setTimeout(() => splash(at.clone().add(new V3(rand(-0.8, 0.8), 0, rand(-0.8, 0.8))), 0.12 + f.lm * 0.15, false, true), i * rand(120, 260));
  if (!G.tipRise && G.mode !== 'drive') { G.tipRise = true; toast('See that swirl? A fish just fed there. Cast to it.', 3); }
}
function updateRainRings(dt) {
  rainRings.m.visible = !!G.weather.rain && !G.camUnder && G.mode !== 'menu';
  if (!rainRings.m.visible) return;
  const cp = camera.position, t = U.uTime.value, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new V3(), p = new V3(), col = rainRings.m.geometry.attributes.iAlpha.array;
  const fw = camera.getWorldDirection(new V3()); fw.y = 0; fw.normalize();
  rainRings.P.forEach((P, i) => {
    P.t += dt;
    if (P.t > 0.8) { P.t = rand(0, 0.15); const r = Math.sqrt(Math.random()) * 26, a = rand(-1.3, 1.3), d = fw.clone().applyAxisAngle(UP, a); P.x = cp.x + d.x * r; P.z = cp.z + d.z * r; }
    const k = P.t / 0.8, wet = heightAt(P.x, P.z) < -0.05;
    m4.compose(p.set(P.x, waveHeight(P.x, P.z, t) + 0.01, P.z), q, sc.setScalar(wet ? 0.03 + k * 0.16 : 0.0001)); rainRings.m.setMatrixAt(i, m4);
    col[i] = (1 - k) * 0.9;
  });
  rainRings.m.instanceMatrix.needsUpdate = true; rainRings.m.geometry.attributes.iAlpha.needsUpdate = true;
}
// fallen leaves and bits of weed floating near the banks, bobbing on the ripples
const leaves = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const cols = ['#7a5a22', '#9a6a28', '#6a7a2a', '#a8462a'];
  for (let k = 0; k < 4; k++) { const ox = (k % 2) * 32 + 16, oy = Math.floor(k / 2) * 32 + 16; g.fillStyle = cols[k]; g.beginPath(); g.ellipse(ox, oy, 6, 12, 0.3, 0, Math.PI * 2); g.fill(); g.strokeStyle = 'rgba(40,30,10,.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(ox - 3, oy + 10); g.lineTo(ox + 3, oy - 10); g.stroke(); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const n = Q.lite ? 120 : 220, geo = new THREE.PlaneGeometry(0.12, 0.12).rotateX(-Math.PI / 2);
  const uv = geo.attributes.uv; const off = new Float32Array(n * 2);
  geo.setAttribute('uvOff', new THREE.InstancedBufferAttribute(off, 2));
  const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 uvOff;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = uv * 0.5 + uvOff;'); };
  mat.customProgramCacheKey = () => 'leaves';
  const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.visible = false; m.receiveShadow = true; scene.add(m);
  const P = Array.from({ length: n }, (_, i) => { off[i * 2] = (i % 2) * 0.5; off[i * 2 + 1] = (Math.floor(i / 2) % 2) * 0.5; return { x: 0, z: 0, r: Math.random() * 6.28, sp: 0.6 + Math.random() * 0.8, set: false }; });
  return { m, P };
})();
function updateLeaves(dt) {
  leaves.m.visible = !LAKE.salt && !G.camUnder;
  if (!leaves.m.visible) return;
  const cp = camera.position, t = U.uTime.value, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new V3(1, 1, 1), p = new V3();
  const wx = Math.cos(1.1) * G.wind * 0.012, wz = Math.sin(1.1) * G.wind * 0.012;
  leaves.P.forEach((P, i) => {
    if (!P.set || Math.hypot(P.x - cp.x, P.z - cp.z) > 45) {
      if (P.set) P.wait = 0; P.set = false;
      if ((P.wait = (P.wait || 0) - dt) > 0) return; P.wait = 1 + Math.random(); // open water has nowhere to put a leaf: don't search again every frame
      for (let k = 0; k < 4 && !P.set; k++) { const a = rand(0, 6.283), r = rand(4, 40), x = cp.x + Math.cos(a) * r, z = cp.z + Math.sin(a) * r, h = heightAt(x, z), hb = habitatAt(x, z); if (h < -0.05 && h > -3 && (h > -1.2 || hb.pad > 0.2 || hb.weed > 0.3)) { P.x = x; P.z = z; P.set = true; } }
      if (!P.set) { m4.makeScale(0, 0, 0); leaves.m.setMatrixAt(i, m4); return; }
    }
    P.x += (wx + Math.sin(t * 0.3 + i) * 0.01) * dt * P.sp; P.z += (wz + Math.cos(t * 0.27 + i) * 0.01) * dt * P.sp; P.r += dt * 0.05 * (i % 2 ? 1 : -1);
    if (heightAt(P.x, P.z) > -0.03) P.set = false;
    const y = waveHeight(P.x, P.z, t) + 0.012;
    e.set(Math.sin(t * 1.3 + i) * 0.08, P.r, Math.cos(t * 1.1 + i) * 0.08); q.setFromEuler(e);
    m4.compose(p.set(P.x, y, P.z), q, sc.setScalar(0.8 + (i % 5) * 0.12)); leaves.m.setMatrixAt(i, m4);
  });
  leaves.m.instanceMatrix.needsUpdate = true;
}
// a spinner blade or crankbait catching the light in the lure cam
const glint = (() => {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ map: softTex, color: 0xfff6dc, size: 0.12, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  p.frustumCulled = false; p.visible = false; scene.add(p); return p;
})();
const FLASHY = new Set(['spin', 'crank', 'spoon', 'jerk', 'lipless', 'chatter', 'swim', 'diver', 'buck']);
function updateGlint() {
  const lu = LURES[G.lure], t = U.uTime.value;
  const on = G.camUnder && L.state === 'water' && G.mode === 'retrieve' && FLASHY.has(lu.id) && L.speed > 0.4;
  glint.visible = on; if (!on) return;
  const f = Math.pow(Math.max(0, Math.sin(t * (lu.id === 'spin' || lu.id === 'chatter' ? 26 : 11))), 10) * Math.min(1, G.light * 1.4) * (1 - G.weather.cloud * 0.5);
  glint.material.opacity = f; glint.material.size = 0.08 + f * 0.16;
  glint.geometry.attributes.position.array.set([L.pos.x, L.pos.y + 0.02, L.pos.z]); glint.geometry.attributes.position.needsUpdate = true;
}
// white water peeling off the bow and along the hull when the boat is under way
const bowFoam = (() => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: foamTex, transparent: true, opacity: 0, depthWrite: false, color: 0xffffff }));
  m.renderOrder = 5; m.visible = false; scene.add(m);
  const sides = [-1, 1].map(() => { const s = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), m.material); s.renderOrder = 5; s.visible = false; scene.add(s); return s; });
  return { m, sides };
})();
function updateBowFoam() {
  const sp = Math.abs(B.speed), k = clamp((sp - 1.5) / 8, 0, 1), on = k > 0.01 && !G.camUnder;
  bowFoam.m.visible = on; bowFoam.sides.forEach((s) => (s.visible = on)); if (!on) return;
  const t = U.uTime.value, fwd = new V3(Math.sin(B.heading), 0, Math.cos(B.heading)), right = new V3(fwd.z, 0, -fwd.x);
  // planing lifts the bow, so the white water moves back toward the middle of the hull at speed
  const bowAt = 2.3 - clamp((sp - 6) / 10, 0, 1) * 1.6;
  const p = B.pos.clone().addScaledVector(fwd, bowAt); p.y = waveHeight(p.x, p.z, t) + 0.03;
  bowFoam.m.position.copy(p); bowFoam.m.rotation.y = B.heading + Math.sin(t * 3) * 0.1; bowFoam.m.scale.set(1.6 + k * 1.2, 1, 1.2 + k * 0.8);
  bowFoam.sides.forEach((s, i) => { const sd = i ? 1 : -1; const q = B.pos.clone().addScaledVector(fwd, bowAt - 1.6).addScaledVector(right, sd * 1.15); q.y = waveHeight(q.x, q.z, t) + 0.03; s.position.copy(q); s.rotation.y = B.heading + sd * 0.25; s.scale.set(0.7 + k * 0.5, 1, 2.6 + k * 1.5); });
  bowFoam.m.material.opacity = 0.55 * k;
}
// a target ring on the water showing where the cast will land as you charge it
const aimRing = (() => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: rippleTex, color: 0xd8ff3a, transparent: true, opacity: 0, depthWrite: false, fog: false }));
  m.renderOrder = 8; m.visible = false; scene.add(m); return m;
})();
function updateAimRing() {
  const lu = LURES[G.lure], on = (G.mode === 'aim' || G.mode === 'charge') && !TROLL.has(lu.id) && !G.camUnder;
  aimRing.visible = on; if (!on) return;
  const t = U.uTime.value, charging = G.mode === 'charge', p = charging ? G.power : 0.75;
  const d = Math.max(4, p * lu.cast), at = rodTip.clone().addScaledVector(aimDir(), d);
  at.y = Math.max(waveHeight(at.x, at.z, t), heightAt(at.x, at.z)) + 0.04;
  aimRing.position.copy(at); aimRing.scale.setScalar((0.5 + d * 0.025) * (1 + Math.sin(t * 6) * 0.06));
  aimRing.material.opacity = charging ? 0.85 : 0.3;
  aimRing.material.color.set(charging && G.power > 0.95 ? 0xff6a1a : 0xd8ff3a);
}
// fireflies blinking along the banks after sundown on freshwater lakes
const flies = (() => {
  const n = LAKE.salt ? 0 : 120, g = new THREE.BufferGeometry(), a = new Float32Array(Math.max(1, n) * 3).fill(-80), c = new Float32Array(Math.max(1, n) * 3);
  g.setAttribute('position', new THREE.BufferAttribute(a, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ map: softTex, size: 0.14, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  p.frustumCulled = false; p.visible = false; scene.add(p);
  const F = Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0, ph: rand(0, 6.28), sp: rand(0.5, 1.4), set: false }));
  return { p, a, c, F };
})();
function updateFlies(dt) {
  const h = G.clock / 60, dark = clamp((h - 19.6) / 1.2, 0, 1) * (G.weather.rain ? 0 : 1) + clamp((5.6 - h) / 1, 0, 1) * 0.5;
  flies.p.visible = flies.F.length > 0 && dark > 0.02 && !G.camUnder;
  if (!flies.p.visible) return;
  const t = U.uTime.value, cp = camera.position;
  flies.F.forEach((f, i) => {
    if (!f.set || Math.hypot(f.x - cp.x, f.z - cp.z) > 70) {
      f.retry = (f.retry || 0) - dt;
      if (f.retry > 0) { flies.a[i * 3 + 1] = -80; return; }
      f.set = false;
      for (let k = 0; k < 6 && !f.set; k++) {
        const [x, z] = bankXZ(rand(0, 6.283), rand(-2, 6));
        if (Math.hypot(x - cp.x, z - cp.z) < 60) { f.x = x; f.z = z; f.y = Math.max(0.3, heightAt(x, z)) + rand(0.4, 2.2); f.set = true; }
      }
      if (!f.set) { f.retry = rand(1, 3); flies.a[i * 3 + 1] = -80; return; }
    }
    f.x += Math.sin(t * 0.7 * f.sp + f.ph) * dt * 0.4; f.z += Math.cos(t * 0.6 * f.sp + f.ph * 1.3) * dt * 0.4; f.y += Math.sin(t * 1.1 + f.ph) * dt * 0.15;
    const blink = Math.pow(Math.max(0, Math.sin(t * f.sp * 1.6 + f.ph)), 6) * dark;
    flies.a.set([f.x, f.y, f.z], i * 3); flies.c.set([blink * 1.0, blink * 0.95, blink * 0.35], i * 3);
  });
  flies.p.geometry.attributes.position.needsUpdate = true; flies.p.geometry.attributes.color.needsUpdate = true;
}
// ---------- input ----------
const keys = {}, edges = new Set();
let mouseL = false, mouseDX = 0, wheel = 0;
addEventListener('keydown', (e) => {
  if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return; // typing in a form
  if (!keys[e.code]) edges.add(e.code);
  keys[e.code] = true; G.input = 'kb';
  if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  sfx.init();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseL = false; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  sfx.init();
  if (e.pointerType !== 'mouse') return;
  G.input = 'kb';
  if (e.button === 0) mouseL = true;
  if (e.button === 2) edges.add('Mouse2');
});
addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse' && e.button === 0) mouseL = false; });
canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && (G.mode === 'aim' || G.mode === 'charge' || (e.buttons && G.mode === 'drive'))) mouseDX += e.movementX; });
// pull the rod back to set the hook: a quick flick down with the mouse, or a quick swipe down on a touch screen
const pull = { mouse: 0, mouseT: 0, touch: new Map() };
canvas.addEventListener('pointermove', (e) => {
  if (G.mode !== 'bite' && G.mode !== 'fight') return;
  if (e.pointerType === 'mouse') {
    const now = performance.now(); pull.mouse = Math.max(0, pull.mouse * Math.exp(-(now - pull.mouseT) / 160) + (e.movementY || 0)); pull.mouseT = now;
    if (pull.mouse > 70) { pull.mouse = 0; edges.add('PullBack'); }
  } else { const t0 = pull.touch.get(e.pointerId); if (t0 && e.clientY - t0.y > 45 && performance.now() - t0.t < 450) { pull.touch.delete(e.pointerId); edges.add('PullBack'); } }
});
canvas.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') pull.touch.set(e.pointerId, { y: e.clientY, t: performance.now() }); });
addEventListener('pointerup', (e) => pull.touch.delete(e.pointerId));
addEventListener('pointercancel', (e) => pull.touch.delete(e.pointerId));
canvas.addEventListener('wheel', (e) => { wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });

// touch
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const T = { x: 0, y: 0, main: false, stickId: null, tx: 0, ty: 0, trollId: null };
if (isTouch) { $('touch').classList.add('on'); document.body.classList.add('touch'); G.input = 'touch'; }
addEventListener('touchstart', () => { if (!$('touch').classList.contains('on')) { $('touch').classList.add('on'); document.body.classList.add('touch'); } G.input = 'touch'; sfx.init(); }, { passive: true });
{
  const stick = $('stick'), knob = $('knob');
  const move = (e) => {
    const r = stick.getBoundingClientRect(); let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    T.x = x; T.y = y; knob.style.transform = `translate(${x * 37}px,${y * 37}px)`;
  };
  stick.addEventListener('pointerdown', (e) => { T.stickId = e.pointerId; stick.setPointerCapture(e.pointerId); move(e); });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === T.stickId) move(e); });
  const end = (e) => { if (e.pointerId === T.stickId) { T.stickId = null; T.x = 0; T.y = 0; knob.style.transform = ''; } };
  stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
  // trolling motor stick: nudge the boat while fishing
  const troll = $('troll'), tknob = $('tknob');
  const tmove = (e) => {
    const r = troll.getBoundingClientRect(); if (!r.width) return; let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    T.tx = x; T.ty = y; tknob.style.transform = `translate(${x * r.width * 0.3}px,${y * r.width * 0.3}px)`;
  };
  troll.addEventListener('pointerdown', (e) => { e.preventDefault(); T.trollId = e.pointerId; try { troll.setPointerCapture(e.pointerId); } catch (_) {} G.input = 'touch'; tmove(e); });
  troll.addEventListener('pointermove', (e) => { if (e.pointerId === T.trollId) { const was = T.ty; tmove(e); if ((G.mode === 'bite' || G.mode === 'fight') && was < 0.55 && T.ty >= 0.55) edges.add('PullBack'); } });
  const tend = (e) => { if (e.pointerId === T.trollId) { T.trollId = null; T.tx = 0; T.ty = 0; tknob.style.transform = ''; } };
  troll.addEventListener('pointerup', tend); troll.addEventListener('pointercancel', tend);
  const btn = (id, code, hold) => {
    const el = $(id);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (_) {} el.classList.add('on'); sfx.init(); G.input = 'touch'; if (hold) T.main = true; else edges.add(code); });
    const up = () => { el.classList.remove('on'); if (hold) T.main = false; };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  btn('tMain', null, true); btn('tTw', 'Twitch'); btn('tHook', 'Hook'); btn('tCam', 'KeyC'); btn('tLure', 'KeyL'); btn('tRecast', 'KeyX'); btn('tMode', 'KeyF'); btn('tMap', 'Tab'); btn('tMenu', 'Escape'); btn('tSlow', 'ReelDown'); btn('tFast', 'ReelUp');
}

// gamepad
const padPrev = [];
let padIdx = null;
addEventListener('gamepadconnected', (e) => { padIdx = e.gamepad.index; toast('Controller connected: ' + (e.gamepad.id.split('(')[0].trim() || 'gamepad')); G.input = 'pad'; });
addEventListener('gamepaddisconnected', () => { padIdx = null; toast('Controller disconnected'); });
// Controllers report buttons two ways. Browsers that know the pad use the "standard" layout (A B X Y LB RB LT RT
// View Menu L3 R3, d-pad 12-15). Many Bluetooth pads on Android phones come through raw instead: X and Y shifted
// to 3 and 4, the stick clicks at 13 and 14, triggers on 8 and 9 or on axes, and the d-pad on a pair of axes.
// Everything below reads the pad back into the standard layout, and merges every connected pad.
const RAW_TO_STD = { 0: 0, 1: 1, 3: 2, 4: 3, 6: 4, 7: 5, 8: 6, 9: 7, 10: 8, 11: 9, 13: 10, 14: 11, 12: 16 };
const padInfo = { id: '', mapping: '', last: -1, lastRaw: -1, base: new Map() };
function stdPad(gp) {
  const pr = (x) => (typeof x === 'object' ? x.pressed || x.value > 0.5 : x === 1), vl = (x) => (typeof x === 'object' ? x.value : x) || 0;
  const n = 17, b = new Array(n).fill(false), v = new Array(n).fill(0), ax = gp.axes || [];
  let lx = ax[0] || 0, ly = ax[1] || 0, rx = ax[2] || 0, ry = ax[3] || 0;
  if (gp.mapping === 'standard' || gp.buttons.length < 13) {
    gp.buttons.forEach((x, i) => { if (i < n) { b[i] = pr(x); v[i] = vl(x); } });
  } else {
    gp.buttons.forEach((x, i) => { const j = RAW_TO_STD[i]; if (j !== undefined) { b[j] = b[j] || pr(x); v[j] = Math.max(v[j], vl(x)); } });
    // the d-pad and triggers may be axes: a hat pair only ever reads -1, 0 or 1 and sits at its resting value
    const base = padInfo.base; if (!base.has(gp.index)) base.set(gp.index, ax.slice());
    const rest = base.get(gp.index);
    for (let i = 4; i + 1 < ax.length; i += 2) {
      const x = ax[i], y = ax[i + 1], hat = [x, y].every((q) => Math.abs(q) < 1e-3 || Math.abs(Math.abs(q) - 1) < 1e-3) && (rest[i] === 0 || rest[i] === undefined) && (rest[i + 1] === 0 || rest[i + 1] === undefined);
      if (hat && (x || y)) { if (y < -0.5) b[12] = true; if (y > 0.5) b[13] = true; if (x < -0.5) b[14] = true; if (x > 0.5) b[15] = true; }
    }
    if (ax.length > 9 && Math.abs(ax[9]) <= 1.01) { // single-axis hat: up -1, right -3/7, down 1/7, left 5/7
      const h = Math.round((ax[9] + 1) * 3.5) % 8; if (h === 0 || h === 1 || h === 7) b[12] = true; if (h >= 1 && h <= 3) b[15] = true; if (h >= 3 && h <= 5) b[13] = true; if (h >= 5 && h <= 7) b[14] = true;
    }
    // analog triggers on axes that rest at -1 or 0 and move toward +1
    for (let i = 4; i < ax.length && i < 8; i++) { const r = rest[i] ?? 0; if ((r <= -0.99 || Math.abs(r) < 1e-3) && ax[i] > r + 0.3 && !(Math.abs(Math.abs(ax[i]) - 1) < 1e-3 && Math.abs(r) < 1e-3)) { const tv = r <= -0.99 ? (ax[i] + 1) / 2 : ax[i]; const j = i % 2 === 0 ? 6 : 7; v[j] = Math.max(v[j], tv); b[j] = b[j] || tv > 0.5; } }
  }
  // the d-pad on some pads also shows up as buttons 12-15 only when pressed hard; treat light presses as pressed
  for (let i = 12; i <= 15; i++) b[i] = b[i] || v[i] > 0.3;
  return { b, v, lx, ly, rx, ry };
}
let stickNav = { y: 0, x: 0, t: 0 }, flick = { lowT: 0, low: true, rlowT: 0, rlow: true };
function readPad() {
  if (VR && VR.active) return null; // in VR the Touch controllers come through WebXR; some headset browsers also list them here
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  let gp = null, M = null;
  for (const p of pads) {
    if (!p || p.connected === false || p.mapping === 'xr-standard' || /oculus|touch|quest|openxr/i.test(p.id || '')) continue;
    const s = stdPad(p);
    if (!M) { M = s; gp = p; continue; }
    for (let i = 0; i < M.b.length; i++) { M.b[i] = M.b[i] || s.b[i]; M.v[i] = Math.max(M.v[i], s.v[i]); }
    for (const k of ['lx', 'ly', 'rx', 'ry']) if (Math.abs(s[k]) > Math.abs(M[k])) M[k] = s[k];
    if (p.index === padIdx) gp = p;
  }
  if (!M) return null;
  const b = M.b, val = (i) => M.v[i] || 0;
  const dz = (v) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
  const prev = padPrev.slice(); // compare against last frame: padPrev is updated below, before the game reads these presses
  const pr = (i) => b[i] && !prev[i];
  const out = { gp, lx: dz(M.lx), ly: dz(M.ly), rx: dz(M.rx), ry: dz(M.ry), a: b[0], rt: val(7), lt: val(6), pr };
  padInfo.id = gp.id; padInfo.mapping = gp.mapping || 'raw';
  for (let i = 0; i < b.length; i++) if (pr(i)) padInfo.last = i;
  gp.buttons.forEach((x, i) => { if ((typeof x === 'object' ? x.pressed : x === 1)) padInfo.lastRaw = i; });
  if (b.some(Boolean) || Math.abs(out.lx) + Math.abs(out.ly) > 0) { G.input = 'pad'; sfx.init(); }
  for (let i = 0; i < b.length; i++) padPrev[i] = b[i];
  // menus: the left stick moves the highlight too, with a repeat while it's held
  const now = U.uTime.value, ny = Math.abs(out.ly) > 0.6 ? Math.sign(out.ly) : 0, nx = Math.abs(out.lx) > 0.6 ? Math.sign(out.lx) : 0;
  out.nav = 0;
  if ((ny || nx) && ((ny !== stickNav.y || nx !== stickNav.x) || now > stickNav.t)) { out.nav = ny ? (ny < 0 ? 12 : 13) : (nx < 0 ? 14 : 15); stickNav.t = now + ((ny === stickNav.y && nx === stickNav.x) ? 0.14 : 0.4); }
  stickNav.y = ny; stickNav.x = nx;
  // a quick flick of the rod stick (left stick, or the right stick) from near the middle is a twitch
  const lm = Math.hypot(out.lx, out.ly), rm = Math.hypot(out.rx, out.ry);
  out.flick = false;
  if (lm < 0.3) { flick.low = true; flick.lowT = now; } else if (flick.low && lm > 0.75) { if (now - flick.lowT < 0.16) out.flick = true; flick.low = false; }
  if (rm < 0.3) { flick.rlow = true; flick.rlowT = now; } else if (flick.rlow && rm > 0.75) { if (now - flick.rlowT < 0.16 && out.ry > 0.3) out.flick = true; flick.rlow = false; }
  return out;
}
function rumble(ms, strong = 0.6, weak = 0.4) {
  if (VR && VR.active) { VR.pulse('right', Math.max(strong, weak), ms); return; }
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const p of pads) if (p && p.vibrationActuator && p.vibrationActuator.playEffect) { p.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => { }); }
  if (G.input === 'touch' && navigator.vibrate) try { navigator.vibrate(ms); } catch (e) { }
}

const I = { steer: 0, throttle: 0, primary: false, trollX: 0, trollY: 0, ev: new Set() };
function pollInput() {
  const pad = readPad();
  const k = (c) => !!keys[c];
  const ev = new Set();
  for (const e of edges) {
    if (e === 'Mouse2') { ev.add('twitch'); ev.add('hook'); }
    if (e === 'ShiftLeft' || e === 'ShiftRight' || e === 'Twitch') ev.add('twitch');
    if (e === 'KeyE' || e === 'Hook') ev.add('hook');
    if (e === 'PullBack' || ((e === 'KeyS' || e === 'ArrowDown') && (G.mode === 'bite' || G.mode === 'fight'))) ev.add('hook');
    if (e === 'KeyC') ev.add('cam');
    if (e === 'KeyL') ev.add('lure');
    if (e === 'KeyF' || e === 'KeyG') ev.add('mode');
    if (e === 'Tab' || e === 'KeyM') ev.add('map');
    if (e === 'Escape' || e === 'KeyP') ev.add('pause');
    if (e === 'BracketLeft') ev.add('dragDown');
    if (e === 'BracketRight') ev.add('dragUp');
    if (e === 'ReelUp' || e === 'Equal') ev.add('reelUp');
    if (e === 'ReelDown' || e === 'Minus') ev.add('reelDown');
    if (e === 'KeyX') ev.add('recast');
    if (e === 'KeyK') ev.add('keep');
    if (e === 'KeyR') ev.add('release');
    if (/^Digit[1-5]$/.test(e)) ev.add('reel' + e.slice(5));
  }
  edges.clear();
  if (wheel) { ev.add(wheel > 0 ? 'reelDown' : 'reelUp'); wheel = 0; }
  let steer = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0) + T.x;
  let thr = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0) - (G.mode === 'drive' ? T.y : 0);
  let tx = (k('ArrowRight') ? 1 : 0) - (k('ArrowLeft') ? 1 : 0), ty = (k('ArrowUp') ? 1 : 0) - (k('ArrowDown') ? 1 : 0);
  if (G.mode !== 'drive') { tx += T.tx; ty -= T.ty; }
  let prim = k('Space') || mouseL || T.main;
  I.rodX = 0; I.rodY = 0;
  if (pad) {
    steer += pad.lx; thr += pad.rt - pad.lt; prim = prim || pad.a;
    tx += pad.rx; ty -= pad.ry;
    if (G.mode !== 'drive' && G.mode !== 'retrieve' && G.mode !== 'bite' && Math.abs(pad.ly) > 0.6) ty -= pad.ly; // while working a lure the left stick is the rod
    if (pad.pr(2)) ev.add('twitch');
    if (pad.flick && (G.mode === 'retrieve' || G.mode === 'bite')) ev.add('twitch');
    if (G.mode === 'retrieve' || G.mode === 'bite') { I.rodX = pad.lx; I.rodY = pad.ly; }
    if (pad.pr(10) || pad.pr(11)) ev.add('mode');
    if (G.mode === 'catch') { if (pad.pr(2)) ev.add('keep'); if (pad.pr(3)) ev.add('release'); }
    if (pad.pr(1) || pad.pr(5)) ev.add('hook');
    { const back = Math.max(pad.ly, pad.ry) > 0.7; if (back && !pull.pad && (G.mode === 'bite' || G.mode === 'fight')) ev.add('hook'); pull.pad = back; }
    if (pad.pr(3)) ev.add('cam');
    if (pad.pr(4)) ev.add('lure');
    if (pad.pr(8)) ev.add('map');
    if (pad.pr(6) && G.mode !== 'drive') ev.add('recast');
    if (pad.pr(9)) ev.add('pause');
    if (pad.pr(12)) ev.add('reelUp');
    if (pad.pr(13)) ev.add('reelDown');
    if (pad.pr(14)) ev.add('dragDown');
    if (pad.pr(15)) ev.add('dragUp');
    if (pad.pr(0)) ev.add('padA');
    if (pad.pr(1)) ev.add('padB');
    if (pad.pr(12)) ev.add('navUp'); if (pad.pr(13)) ev.add('navDown'); if (pad.pr(14)) ev.add('navLeft'); if (pad.pr(15)) ev.add('navRight');
    if (pad.nav === 12) ev.add('navUp'); if (pad.nav === 13) ev.add('navDown'); if (pad.nav === 14) ev.add('navLeft'); if (pad.nav === 15) ev.add('navRight');
  }
  if (VR && VR.active) {
    const v = VR.poll(vrDt, G, rodTip);
    for (const e of v.ev) ev.add(e);
    prim = prim || v.primary; steer += v.steer; thr += v.throttle; tx += v.trollX; ty += v.trollY;
    if (G.mode === 'fight' && G.hooked) { // which side the rod is held from the line steers the fish
      const rb = new V3(), rd = new V3();
      if (VR.rodPose(rb, rd)) { const ld = G.hooked.pos.clone().sub(rb).setY(0).normalize(); rd.y = 0; rd.normalize(); const a = Math.atan2(ld.x * rd.z - ld.z * rd.x, ld.dot(rd)); steer += clamp(-a / 0.7, -1, 1); }
    }
    if (ev.has('vrCam')) { vrCam.on = !vrCam.on; toast(vrCam.on ? 'Lure cam on your wrist' : 'Lure cam off', 1.4); }
    if (ev.has('vrLure')) { if (vrTackle) vrTackle = null; else if (L.state === 'rod' && G.mode !== 'drive') vrTackle = { page: 0 }; else toast('Reel in first'); }
  }
  if (G.mode === 'drive') { steer += tx; thr += ty; }
  if (G.mode === 'bite' && ev.has('twitch')) ev.add('hook');
  I.steer = clamp(steer, -1, 1); I.throttle = clamp(thr, -1, 1); I.primary = prim;
  I.trollX = clamp(tx, -1, 1); I.trollY = clamp(ty, -1, 1); I.ev = ev;
  I.mouseDX = mouseDX; mouseDX = 0;
}

// ---------- helpers ----------
function lbOz(w) { let lb = Math.floor(w), oz = Math.round((w - lb) * 16); if (oz === 16) { lb++; oz = 0; } return `${lb} lb ${oz} oz`; }
function clockStr(m) { const h = Math.floor(m / 60) % 24, mm = Math.floor(m % 60); return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
let toastT = 0;
function toast(msg, dur = 2.2) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); toastT = dur; if (VR && VR.active) VR.toast(msg, Math.max(2.5, dur)); }
const PROMPTS = {
  cast: { kb: 'Hold Space to wind up', pad: 'Hold A to wind up', touch: 'Hold CAST to wind up' },
  release: { kb: 'Release to cast', pad: 'Release A to cast', touch: 'Release to cast' },
  feather: { kb: 'Tap Space to thumb the spool and drop it soft', pad: 'Tap A to thumb the spool and drop it soft', touch: 'Tap REEL to thumb the spool and drop it soft' },
  reel: { kb: 'Hold Space to reel · Shift to twitch', pad: 'Hold A to reel · X or flick the stick to twitch', touch: 'Hold REEL · TWITCH to jerk' },
  hook: { kb: 'SET THE HOOK! Pull back (S, flick mouse down, or E)', pad: 'SET THE HOOK! Pull the stick back (or B)', touch: 'SET THE HOOK! Swipe down (or HOOK)' },
  drive: { kb: 'W/S throttle · A/D steer · F to fish', pad: 'RT/LT throttle · stick steer · click a stick to fish', touch: 'Stick to drive · BOAT to fish' },
};
const P = (k) => PROMPTS[k][G.input] || PROMPTS[k].kb;
function bowWorld() { return angler.getWorldPosition(new V3()); }
function aimDir() { return new V3(Math.sin(G.aimYaw), 0, Math.cos(G.aimYaw)); }
function lureFwd(lu) { return lu; }

// ---------- environment ----------
const cTmp = new THREE.Color(), cA = new THREE.Color(), cB = new THREE.Color();
const C = (h) => new THREE.Color(h);
const NIGHT_TOP = C(0x0a1426), DAY_TOP = C(0x2c68b0), GREY_TOP = C(0x7d8893);
const NIGHT_HOR = C(0x1b2438), DAY_HOR = C(0xbdd5e4), WARM_HOR = C(0xf1a46a), GREY_HOR = C(0xa9b1b6);
const UNDER_DAY = LAKE.salt ? C(0x0f5a8a) : C(0x14544a), UNDER_NIGHT = LAKE.salt ? C(0x020c1c) : C(0x03140f);
// thunderstorm days: lightning flickers through the clouds now and then, thunder rolls in a few seconds later
const storm = { next: 12, t: -1, flash: 0, pulses: [] };
function updateStorm(dt) {
  storm.flash = 0;
  if (!G.weather.storm || G.mode === 'menu') { storm.t = -1; return; }
  storm.next -= dt;
  if (storm.next <= 0) {
    storm.next = rand(18, 45); storm.t = 0; const d = rand(0.4, 1);
    storm.pulses = [[0, d], [rand(0.09, 0.16), d * rand(0.5, 0.9)], ...(Math.random() < 0.5 ? [[rand(0.3, 0.5), d * 0.6]] : [])];
    const delay = 0.6 + (1 - d) * 4; setTimeout(() => { try { sfx.thunder(d); } catch (e) { } }, delay * 1000);
  }
  if (storm.t >= 0) {
    storm.t += dt; let f = 0;
    for (const [t0, a] of storm.pulses) { const x = storm.t - t0; if (x >= 0) f = Math.max(f, a * Math.exp(-x * 14)); }
    storm.flash = G.camUnder ? f * 0.3 : f; if (storm.t > 1.5) storm.t = -1;
  }
}
// in the rain his clothes soak through: darker and glossier, drying out slowly once it stops
const wet = { k: 0, mats: [], scanT: 0 };
function updateWet(dt) {
  wet.scanT -= dt;
  if (wet.scanT <= 0) {
    wet.scanT = 5; const seen = new Set();
    angler.traverse((o) => { if (o.isMesh && o.material) for (const m of [].concat(o.material)) if (!seen.has(m) && m.roughness !== undefined && m.color && /^(Cloth|Hair|Skin)/.test(m.name)) { seen.add(m); if (!m.userData.wetBase) m.userData.wetBase = { c: m.color.clone(), r: m.roughness, dark: m.name === 'Skin' ? 0 : 0.32 }; } });
    // the boat gets wet too: the carpet soaks up darker, the vinyl seats and wheel pick up a wet shine
    boat.traverse((o) => { if (o.isMesh && o.material) for (const m of [].concat(o.material)) if (!seen.has(m) && m.roughness !== undefined && m.color && /^Deck_/.test(m.name)) { seen.add(m); if (!m.userData.wetBase) m.userData.wetBase = { c: m.color.clone(), r: m.roughness, dark: m.name === 'Deck_carpet' ? 0.38 : 0.1 }; } });
    wet.mats = [...seen];
  }
  const tgt = G.weather.rain && G.mode !== 'menu' ? 1 : 0, prev = wet.k;
  wet.k += (tgt - wet.k) * Math.min(1, dt / (tgt ? 25 : 90));
  if (Math.abs(wet.k - prev) < 1e-4 && wet.k < 0.002 && !wet.dirty) return;
  wet.dirty = wet.k > 0.002;
  for (const m of wet.mats) { const b = m.userData.wetBase; if (!b) continue; m.color.copy(b.c).multiplyScalar(1 - b.dark * wet.k); m.roughness = b.r * (1 - (b.dark ? 0.5 : 0.3) * wet.k); }
}
function updateEnv() {
  const h = G.clock / 60;
  const dayT = (h - 6) / 13;
  const el = Math.sin(clamp(dayT, -0.08, 1.08) * Math.PI) * 1.05;
  const az = Math.PI * 0.15 + dayT * Math.PI;
  const sd = new V3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
  const light = clamp(Math.sin(el) * 1.8 + 0.15, 0, 1); G.light = light;
  world.skyU.uNight.value = 1 - sstep(0.12, 0.45, light);
  const warm = 1 - sstep(0.05, 0.5, Math.sin(el));
  const cloud = G.weather.cloud;
  // photographed sky: pick by weather and time of day, rotate it so its sun sits where the game sun is
  const wx = G.weather.cloud > 0.7 ? 'overcast' : G.weather.cloud > 0.3 ? 'partly' : 'clear';
  skyBlend.request(wx === 'overcast' ? 'overcast' : h < 8.2 ? 'sunrise' : h > 17.4 ? 'dusk' : wx);
  const su = world.skyU, hdr = skyBlend.ready;
  su.uHdrOn.value = hdr ? 1 : 0;
  let skyDim = 1;
  if (hdr) {
    const A = skyBlend.cur, Bk = skyBlend.b;
    skyDim = 0.2 + 0.8 * sstep(0.0, 0.4, light);
    su.uHdrA.value = A.tex; su.uHdrB.value = Bk.tex; su.uHdrMix.value = skyBlend.mix;
    su.uHdrRot.value.set(az - A.sunAz, az - Bk.sunAz);
    su.uHdrScale.value.set(A.scale * skyDim, Bk.scale * skyDim);
    if (wx !== 'overcast') {
      const e2 = clamp(skyBlend.blend((i) => i.sunEl), 0.03, 1.2);
      const ee = el < 0.05 ? Math.min(e2, Math.max(el, 0.01)) : e2;
      sd.set(Math.cos(ee) * Math.cos(az), Math.sin(ee), Math.cos(ee) * Math.sin(az)).normalize();
    }
  }
  world.skyU.uSunDir.value.copy(sd);
  G.midday = Math.exp(-((h - 13) ** 2) / 8) * (1 - cloud);
  cA.copy(NIGHT_TOP).lerp(DAY_TOP, light).lerp(C(0x3a5a9a), warm * 0.5 * light).lerp(GREY_TOP, cloud * 0.75 * light); world.skyU.uTop.value.copy(cA);
  cB.copy(NIGHT_HOR).lerp(DAY_HOR, light).lerp(WARM_HOR, Math.min(1, warm * 1.15) * Math.max(light, 0.35) * (1 - cloud * 0.6)).lerp(GREY_HOR, cloud * 0.6 * light); world.skyU.uHor.value.copy(cB);
  cTmp.setRGB(1, 0.93, 0.82).lerp(C(0xff6a20), Math.pow(warm, 0.8)); cTmp.multiplyScalar(1 - cloud * 0.6); world.skyU.uSunCol.value.copy(cTmp);
  world.skyU.uCloud.value = clamp(cloud * 0.95 + 0.05, 0, 1);
  // cloud shadows show most on a partly cloudy day and fade out under full overcast or at night
  U.uCloudSh.value.set(clamp((cloud - 0.15) / 0.25, 0, 1) * clamp((0.85 - cloud) / 0.2, 0, 1) * light, cloud);
  world.skyU.uCloudCol.value.setRGB(1, 1, 1).lerp(C(0x8a8f96), cloud * 0.6).multiplyScalar(0.3 + light * 0.8);
  { const fp = G.mode === 'retrieve' || G.mode === 'fight' || G.mode === 'bite' ? L.pos : B.pos; sun.position.copy(fp).addScaledVector(sd, 300); sun.target.position.copy(fp); }
  sun.color.copy(cTmp); sun.intensity = 3.4 * light * (1 - cloud * 0.6);
  fogAbove.density = 0.0009 + cloud * 0.0009 + (G.weather.rain ? 0.0012 : 0);
  hemi.color.copy(cA).lerp(C(0xffffff), 0.3); hemi.groundColor.setHex(0x3a4a2a); hemi.intensity = 0.12 + 0.3 * light;
  fogAbove.color.copy(cB);
  if (hdr) {
    const A = skyBlend.cur, Bk = skyBlend.b, m = skyBlend.mix;
    cA.copy(A.hor).lerp(Bk.hor, m).multiplyScalar(skyDim); cB.copy(A.zen).lerp(Bk.zen, m).multiplyScalar(skyDim);
    fogAbove.color.copy(cA).multiplyScalar(0.55);
    world.skyU.uHor.value.copy(cA); world.skyU.uTop.value.copy(cB);
    hemi.intensity = 0.04 + 0.1 * light;
  }
  cTmp.copy(UNDER_NIGHT).lerp(UNDER_DAY, light).multiplyScalar(1 - cloud * 0.25);
  fogUnder.color.copy(cTmp); U.uTint.value.copy(cTmp).multiplyScalar(0.8);
  world.waterU.uUnderCol.value.copy(cTmp);
  if (LAKE.salt) { world.waterU.uDeep.value.setRGB(0.002, 0.02, 0.07).multiplyScalar(0.3 + light); world.waterU.uShallow.value.setRGB(0.02, 0.12, 0.16).multiplyScalar(0.3 + light); }
  else { world.waterU.uDeep.value.setRGB(0.006, 0.04, 0.04).multiplyScalar(0.3 + light); world.waterU.uShallow.value.setRGB(0.06, 0.13, 0.08).multiplyScalar(0.3 + light); }
  if (storm.flash > 0.01) { const k = storm.flash; hemi.intensity += k * 1.7; hemi.color.lerp(C(0xdfe6ff), Math.min(1, k)); fogAbove.color.lerp(C(0x9aa4c0), Math.min(0.7, k * 0.8)); world.skyU.uCloudCol.value.lerp(C(0xe8ecff), Math.min(0.85, k)); }
  world.waterU.uFogCol.value.copy(fogAbove.color);
  if (atmos) { const au = atmos.uniforms, mf = mistFor(h, G.weather); au.uMist.value = mf.den; au.uMistH.value = mf.h; au.uSunDir.value.copy(sd).normalize(); au.uSunCol.value.copy(cTmp);
    au.uSunVis.value = clamp(sd.y * 5 + 0.25, 0, 1) * (1 - cloud * 0.85); au.uFogCol.value.copy(fogAbove.color); au.uTime.value = U.uTime.value; au.uUnder.value = G.camUnder ? 1 : 0; }
  world.mtn.material.emissive.copy(fogAbove.color).multiplyScalar(0.55); world.waterU.uFogDen.value = fogAbove.density; world.waterU.uRain.value = G.weather.rain ? 1 : 0;
  U.uCaustic.value = 0.8 * light * (1 - cloud * 0.75);
  waveState.amp = LAKE.salt ? 0.22 + G.wind * 0.03 : 0.06 + G.wind * 0.018; world.waterU.uAmp.value = waveState.amp;
  renderer.toneMappingExposure = 0.95 + (1 - light) * 0.35;
  // running lights: red and green on the bow, white on the stern pole, brighter as it gets dark
  const nl = boat.userData.navLights;
  if (nl) {
    const k = clamp((0.42 - light) / 0.24, 0, 1) * (G.camUnder ? 0 : 1);
    nl.mats.forEach((m) => { m.emissiveIntensity = 1 + k * 7; });
    nl.glows.forEach((g, i) => { g.visible = k > 0.01; g.material.opacity = k * (i === 2 ? 0.75 : 0.9); });
  }
  const cl = world.cabinLights;
  if (cl) { const k = clamp((0.45 - light) / 0.25, 0, 1); cl.win.emissiveIntensity = k * 1.8; cl.glowMat.opacity = k * 0.85; cl.glows.forEach((g) => { g.visible = k > 0.01; }); }
}

// ---------- fishing logic ----------
function lowLight(h) { return Math.max(Math.exp(-((h - 6.8) ** 2) / 2.2), Math.exp(-((h - 19) ** 2) / 2.2)); }
function activity(sp) {
  const h = G.clock / 60;
  // water temperature matters: fish are most active in the low 70s, sluggish when it's cooler or hot
  const wt = waterTemp(), tk = clamp(1.12 - Math.abs(wt - 72) / 28, 0.65, 1.12);
  return clamp((0.8 + sp.low * lowLight(h) * 0.7 - sp.low * 0.35 * G.midday + G.weather.act) * tk, 0.3, 1.6);
}
// the shallows warm a few degrees through a sunny day and cool again in the evening
function waterTemp() {
  const h = G.clock / 60, sunK = clamp(Math.sin((h - 9) / 9 * Math.PI), 0, 1) * (1 - G.weather.cloud * 0.7);
  return G.temp + 3.5 * sunK;
}
function attract(f) {
  const sp = f.sp, lu = LURES[G.lure], tone = lu.colors[G.colors[G.lure]][3];
  let s = sp.lures[lu.id] ?? (ALIKE[lu.id] ? Math.min(1, (sp.lures[ALIKE[lu.id][0]] ?? 0.3) * ALIKE[lu.id][1]) : 0.3);
  s *= activity(sp);
  if (f.hot > 0) s *= 1.5; // a fish that just fed at the top is on the prowl
  const lowL = G.light < 0.55 || G.weather.cloud > 0.6;
  s *= tone === 'bright' ? (lowL ? 1.2 : 0.85) : tone === 'natural' ? (lowL ? 0.9 : 1.2) : (G.light < 0.45 ? 1.25 : 0.85);
  const dv = Math.abs(L.pos.y - f.pos.y);
  s *= dv < 2 ? 1 : dv < 4 ? 0.55 : 0.15;
  if (sp.picky) s *= sp.picky;
  s *= 1 / (1 + Math.max(0, f.weight / sp.mean - 1) * 0.12);
  s *= LINE_VIS[G.line];
  return Math.min(1.6, s);
}
function actionBonus() {
  const lu = LURES[G.lure], now = U.uTime.value;
  let b;
  if (lu.action === 'troll') b = L.speed > 1.6 && L.speed < 5.5 ? 1.5 : L.speed > 0.6 ? 0.6 : 0.2;
  else if (lu.action === 'steady') b = (L.reelT > 1.2 ? 1.3 : L.reelT > 0 ? 0.9 : 0.45) + (now - L.bumpT < 1.2 ? 1.6 : 0);
  else {
    const cadence = L.twRun >= 2 && L.twRun <= 4 && L.pauseT > 0.5 && L.pauseT < 3.5 ? 1.5 : 1;
    const overwork = L.twRun > 6 ? 0.55 : 1;
    b = ((L.pauseT > 0.4 && L.pauseT < 5 ? 1.6 : 0.5) + (now - L.twitchT < 1.0 ? 0.9 : 0) + (L.sinking ? 0.8 : 0)) * cadence * overwork;
  }
  return b;
}
function lureActive() { return L.state === 'water' && G.mode === 'retrieve' && !L.fouled && !L.snagged; }

function rehome(f) {
  const sp = f.sp;
  for (let i = 0; i < 400; i++) {
    const x = rand(-LAKE.ext[0], LAKE.ext[0]), z = rand(-LAKE.ext[1], LAKE.ext[1]);
    if (Math.hypot(x - B.pos.x, z - B.pos.z) < 60) continue;
    const h = habitatAt(x, z); if (h.depth < sp.depth[0] * 0.7 || h.depth > sp.depth[1] * 1.4) continue;
    const H = sp.hab, sc = Math.max(H.weed * h.weed, H.pad * h.pad, H.wood * h.wood, H.rock * h.rock, H.dock * h.dock, H.open);
    if (Math.random() > sc) continue;
    f.home.set(x, 0, z); break;
  }
  f.weight = randWeight(sp); f.len = lengthIn(sp, f.weight); f.lm = f.len * 0.0254; f.mesh.scale.setScalar(f.lm);
  f.mesh.material = sp.mat; f.pickTarget(); f.pos.copy(f.target); f.state = 'idle'; f.cool = 20; f.vel.set(0, 0, 0);
}

function updateFish(dt) {
  const now = U.uTime.value, active = lureActive();
  const camUnder = G.camUnder;
  let followers = 0;
  for (const f of fishes) if (f.state === 'follow' || f.state === 'strike') followers++;
  for (const f of fishes) {
    if (f === G.hooked) continue;
    if (f.state === 'released' || f.state === 'kept') {
      f.relT += dt; const t = f.relT;
      if (f.state === 'kept') {
        const to = B.pos.clone().add(new V3(0, 0.55, 0)), k = Math.min(1, t / 0.45);
        f.pos.lerpVectors(f.relFrom, to, k * k); f.mesh.visible = k < 1; f.syncMesh();
        if (t > 0.5) rehome(f);
        continue;
      }
      if (!f.relDir) f.relDir = new V3(f.relFrom.x - B.pos.x, 0, f.relFrom.z - B.pos.z).normalize();
      const entry = B.pos.clone().addScaledVector(f.relDir, 2.1); entry.y = waveHeight(entry.x, entry.z, U.uTime.value) - 0.05;
      if (t < 0.9) { const k = t / 0.9; f.pos.lerpVectors(f.relFrom, entry, k * k * (3 - 2 * k)); f.pitch = 0.5 * k; f.yaw = Math.atan2(f.relDir.x, f.relDir.z) + Math.sin(t * 20) * 0.2; }
      else {
        if (!f.relSplash) { f.relSplash = true; splash(f.relEntry || entry, 0.45 + f.lm * 0.5); }
        if (!f.relKick && t > 1.15) { f.relKick = true; splash(f.pos.clone().setY(entry.y), 0.3 + f.lm * 0.3, false); } // a tail kick as he swims off
        f.vel.copy(f.relDir).multiplyScalar(1.2 + (t - 0.9) * 2.2); f.vel.y = -0.45;
        f.pos.addScaledVector(f.vel, dt); f.yaw = Math.atan2(f.relDir.x, f.relDir.z); f.pitch = 0.35;
      }
      f.mesh.visible = true; f.syncMesh();
      if (t > 3.0) { f.relDir = null; f.relSplash = false; f.relKick = false; f.relEntry = null; rehome(f); }
      continue;
    }
    const dc = f.pos.distanceTo(camera.position);
    f.mesh.visible = camUnder ? dc < 38 : dc < 28 && f.pos.y > -3;
    const far = f.pos.distanceToSquared(B.pos) > 160 * 160 && (L.state !== 'water' || f.pos.distanceToSquared(L.pos) > 60 * 60);
    if (far && Math.random() > 0.2) continue; // cheap updates for distant fish
    const fdt = far ? dt * 5 : dt;
    f.cool -= fdt;
    const sp = f.sp;
    // running the big motor over shallow fish spooks them: they bolt away and stay off the bite for a while
    if (G.mode === 'drive' && Math.abs(B.speed) > 4 && (f.state === 'idle' || f.state === 'cool') && f.cool < 10) {
      const bd = Math.hypot(f.pos.x - B.pos.x, f.pos.z - B.pos.z), wd = -heightAt(f.pos.x, f.pos.z);
      if (bd < 7 + Math.abs(B.speed) * 0.5 && wd < 5 + Math.abs(B.speed) * 0.15) {
        f.state = 'cool'; f.cool = rand(18, 35); f.t = 3; G.motorSpooks = (G.motorSpooks || 0) + 1;
        const ax = (f.pos.x - B.pos.x) / (bd || 1), az = (f.pos.z - B.pos.z) / (bd || 1);
        f.target.set(f.pos.x + ax * 10, Math.max(heightAt(f.pos.x + ax * 10, f.pos.z + az * 10) + 0.4, f.pos.y - 1.5), f.pos.z + az * 10);
        if (G.motorSpooks >= 3 && !G.tipMotor && !far) { G.tipMotor = true; toast('Running the big motor over shallow fish spooks them. Shut it down early and ease in on the trolling motor.', 4); }
      }
    }
    if (f.state === 'idle' || f.state === 'cool') {
      f.t -= fdt;
      const d = f.steer(fdt, f.target, 0.25 + 0.25 * sp.speed, 1.6);
      if (d < 0.6 || f.t < 0) { f.pickTarget(sp.mode === 'cover' ? G.midday * 3 : 0); f.t = rand(4, 12); }
      if (f.state === 'cool' && f.cool <= 0) f.state = 'idle';
      if (active && f.state === 'idle' && f.cool <= 0) {
        const lu = LURES[G.lure];
        const det = (4.5 + lu.noise * 6 + G.light * 3) * (G.weather.rain ? 0.85 : 1) * (sp.sense || 1);
        const dl = f.pos.distanceTo(L.pos);
        if (dl < det) {
          f.checkT -= fdt;
          if (f.checkT <= 0) {
            f.checkT = 0.7;
            if (followers < 2 && Math.random() < attract(f) * 0.2) { f.state = 'follow'; f.followT = 0; f.followDur = rand(2, 7); followers++; }
          }
        }
      }
    } else if (f.state === 'follow') {
      f.followT += dt;
      if (!active) { f.state = 'cool'; f.cool = rand(6, 14); f.pickTarget(); continue; }
      const back = L.dir.clone().multiplyScalar(-(f.lm * 0.6 + 0.3));
      const tgt = L.pos.clone().add(back);
      f.steer(dt, tgt, Math.max(0.5, L.speed * 1.25 + 0.3) * Math.min(1.3, sp.speed + 0.3), 3.5);
      const boatD = Math.hypot(L.pos.x - rodTip.x, L.pos.z - rodTip.z);
      f.checkT -= dt;
      if (f.checkT <= 0 && f.followT > 0.8) {
        f.checkT = 0.5;
        const again = G.short && G.short.f === f && (I.primary || U.uTime.value - L.twitchT < 1) ? 3 : 1;
        if (Math.random() < attract(f) * actionBonus() * 0.085 * again) { f.state = 'strike'; }
      }
      if (L.fig && L.fig.f === f && f.state === 'follow') {
        // figure-8 at the boat: keep the bait moving and he may finally commit
        L.fig.t += dt;
        if (Math.random() < dt * attract(f) * (L.fig.speedK || 0.5) * 0.3 * (sp.id === 'musky' ? 2.2 : 1)) { f.state = 'strike'; toast('He ate it at the boat!', 1.4); }
        else if (L.fig.t > 7) { f.state = 'cool'; f.cool = rand(12, 25); f.pickTarget(); L.fig = null; toast('He lost interest and sank away.', 1.6); }
      } else if (boatD < 4 && f.state === 'follow' && !L.fig && !TROLL.has(LURES[G.lure].id) && !VERT.has(LURES[G.lure].id) && f.weight > 1) {
        L.fig = { f, ph: 0, t: 0 }; f.followDur = 99; toast('He followed it in! Keep reeling and sweep the rod to figure-8 at the boat.', 3);
      } else if (boatD < 4 && f.state === 'follow') {
        if (sp.id === 'musky' && Math.random() < 0.012 && L.reelT > 0) f.state = 'strike';
        else if (boatD < 3) { f.state = 'cool'; f.cool = rand(12, 25); f.pickTarget(); if (G.camView === 'under' && f.weight > 3) toast(`Big ${sp.name.toLowerCase()} followed it to the boat...`); }
      }
      if (f.followT > f.followDur * 2) { f.state = 'cool'; f.cool = rand(8, 16); f.pickTarget(); }
    } else if (f.state === 'strike') {
      if (!active) { f.state = 'cool'; f.cool = 10; continue; }
      const mouth = f.pos.clone().add(new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)).multiplyScalar(f.lm * 0.5));
      f.steer(dt, L.pos, 3.2 * sp.speed, 9);
      if (mouth.distanceTo(L.pos) < 0.12 + f.lm * 0.15) bite(f);
    } else if (f.state === 'bite') {
      const away = new V3(L.pos.x - rodTip.x, 0, L.pos.z - rodTip.z).normalize();
      f.steer(dt, f.pos.clone().addScaledVector(away, 1).add(new V3(0, -0.3, 0)), 0.5, 3);
    }
    // a fish charging just under the surface pushes a bulge of water
    if ((f.state === 'follow' || f.state === 'strike') && f.vel.lengthSq() > 0.5) {
      const wy = waveHeight(f.pos.x, f.pos.z, U.uTime.value);
      if (f.pos.y > wy - 0.6 - f.lm * 0.3) { f.wakeT = (f.wakeT || 0) - dt; if (f.wakeT <= 0) { f.wakeT = 0.22; splash(f.pos, 0.1 + f.lm * 0.12, false, false); } }
    }
    f.clampWater(); f.syncMesh();
  }
}

function bite(f) {
  // short strike: he swipes and misses. Keep it moving and he often comes right back; yank on it and he's gone.
  { const lu0 = LURES[G.lure];
    if (lu0.action !== 'troll' && !(G.short && G.short.f === f) && Math.random() < (TOPW.has(lu0.id) ? 0.3 : 0.16)) {
      G.short = { f, t: 3.2 }; f.state = 'follow'; f.followT = 0.5; f.followDur = 4; f.checkT = 0.6;
      rumble(90, 0.5, 0.3); rodKick = 0.25; sfx.bite();
      if (TOPW.has(lu0.id) || L.pos.y > -0.4) splash(L.pos, 0.5 + f.lm * 0.6);
      toast(TOPW.has(lu0.id) ? 'He blew up on it and missed! Keep it coming.' : 'Tap! He nipped at it. Keep it coming.', 1.8);
      return;
    } }
  G.mode = 'bite'; G.biteFish = f; G.biteT = 0; f.state = 'bite';
  const lu = LURES[G.lure];
  G.biteWin = (lu.action === 'pause' ? 1.25 : 0.85) + (LAKE.salt ? 0.35 : 0) + (f.sp.id === 'cat' ? 0.4 : 0);
  sfx.bite(); rumble(180, 0.9, 0.5); rodKick = 0.5;
  if (TOPW.has(lu.id) || L.pos.y > -0.4) { splash(L.pos, 0.8 + f.lm); G.shake = Math.max(G.shake, 0.15 + f.lm * 0.1); }
  const autoHook = (lu.action === 'troll' && L.speed > 1) || lu.id === 'chunk' && Math.random() < 0.5 || (L.reelT > 0.5 && lu.action === 'steady' && Math.random() < 0.35);
  if (autoHook) { toast('He hooked himself!'); startFight(f); }
}
function tryHook() {
  const f = G.biteFish; if (!f) return;
  const lu = LURES[G.lure];
  // timing: wait for him to turn with it, then sweep hard. Too quick pulls it away, too slow and he drops it.
  const tq = G.biteT / G.biteWin, early = G.biteT < 0.12, sweet = !early && tq < 0.55, late = tq > 0.7;
  const timing = early ? 0.55 : late ? 0.75 : sweet ? 1.12 : 1;
  // a long line stretches and soaks up the hookset
  const dist = Math.hypot(L.pos.x - rodTip.x, L.pos.z - rodTip.z), reach = clamp(1.15 - dist / 70, 0.6, 1.05);
  rodKick = 1.1; if (angler.userData) angler.userData.jolt = 1; G.shake = Math.max(G.shake, 0.08);
  if (Math.random() < lu.hook * timing * reach * 0.97) {
    rumble(250, 1, 0.8); startFight(f);
    G.F.hookQ = clamp((sweet ? 1 : 0.8) * (reach > 0.85 ? 1 : 0.8), 0.5, 1);
    if (sweet && reach > 0.85) toast('Buried it! Solid hookset.', 1.4); else if (reach < 0.75) toast('Long way out. The hook barely caught.', 1.8);
  } else { angler.userData.react = { kind: 'miss', t: 0, dur: 1.2 }; toast(early ? 'Too early! You pulled it away from him.' : dist > 30 ? 'Too much line out. Missed him.' : 'Missed him!'); f.state = 'cool'; f.cool = 25; G.biteFish = null; G.mode = 'retrieve'; }
}

const hookedMatCache = {};
function startFight(f) {
  G.mode = 'fight'; G.hooked = f; G.biteFish = null;
  if (!hookedMatCache[f.sp.id]) hookedMatCache[f.sp.id] = hookedMaterials(f.sp);
  f.mesh.material = hookedMatCache[f.sp.id]; f.mesh.visible = true; f.state = 'hooked';
  const power = f.weight * f.sp.fight * 0.85 + 1.2;
  G.F = { S: 1, line: Math.max(2, f.pos.distanceTo(rodTip)), Td: 0, runT: 0, runDir: new V3(), runSpeed: 0, runY: f.pos.y, slackT: 0, overT: 0, shock: 0, jumpT: -1, jumpDur: 1, jumpFrom: new V3(), jumpVel: new V3(), power, slack: false, slip: 0, lateral: 0 };
  sfx.splash(0.6); G.shake = Math.max(G.shake, 0.12 + f.lm * 0.1); G.kick = 1;
  G.fightLog = { t0: U.uTime.value, jumps: 0 };
}

const rodRecoil = { t: -1, a: 0, last: 0 }, dragChk = { t: -1, wait: -1 }, idleCrank = { t: -1, next: 9, engage: 0 };
function endFight(msg) {
  const f = G.hooked; angler.userData.react = { kind: 'lost', t: 0, dur: 2.2 }; if (f) f.roll = 0;
  rodRecoil.t = 0; rodRecoil.a = clamp(rodRecoil.last, 0.3, 0.85); dragChk.wait = 1.3; // and once it settles he looks down and fiddles the drag star a click or two // the loaded rod springs back when the fish comes off
  if (f) { f.mesh.material = f.sp.mat; f.state = 'cool'; f.cool = 40; f.pickTarget(); }
  const lp = (f ? f.pos : L.pos).clone(); G.hooked = null; G.F = null; toast(msg, 2.6); lureHome();
  angler.userData.jolt = Math.max(angler.userData.jolt || 0, 0.55); // he rocks back a touch as the load lets go
  if (lp.distanceTo(rodTip) < 40) { const d = lp.distanceTo(rodTip); if (lp.y < 0) lp.y = 0; L.fly = { t: 0, from: lp, d: Math.min(10, d) }; if (L.pend) L.pend.p.copy(lp); }
}

function updateFight(dt) {
  const f = G.hooked, F = G.F, sp = f.sp;
  const toFish = f.pos.clone().sub(rodTip); const D = toFish.length();
  const away = toFish.clone().divideScalar(D);
  const awayH = new V3(away.x, 0, away.z).normalize();
  const reeling = I.primary;
  F.runT -= dt;
  const effort = 0.25 + 0.75 * F.S;
  if (F.runT <= 0) {
    let ang = rand(-1.2, 1.2);
    if (Math.random() < 0.22 - F.S * 0.08) ang = Math.PI + rand(-0.5, 0.5);
    F.runDir.copy(awayH).applyAxisAngle(UP, ang);
    F.runSpeed = sp.speed * (0.7 + Math.pow(f.weight, 0.33) * 0.45) * (0.3 + 0.8 * F.S) * rand(0.6, 1.2);
    const bottom = heightAt(f.pos.x, f.pos.z);
    F.runY = Math.random() < 0.5 ? bottom + 0.4 : Math.max(bottom + 0.3, rand(-2.5, -0.4));
    F.runT = rand(1, 3.5);
  }
  F.shock *= Math.exp(-dt * 6);
  if (Math.random() < dt * 0.9 * F.S) { F.shock += F.power * rand(0.12, 0.35); rumble(90, 0.4, 0.6); }

  // jump
  if (F.jumpT >= 0) {
    F.jumpT += dt;
    const k = F.jumpT / F.jumpDur;
    f.pos.copy(F.jumpFrom).addScaledVector(F.jumpVel, F.jumpT); f.pos.y = Math.sin(Math.min(1, k) * Math.PI) * (0.5 + f.lm * 1.2);
    f.pitch = -0.8 + k * 1.6; f.yaw += dt * 3; f.roll = Math.sin(F.jumpT * 31) * 0.45 * Math.sin(Math.min(1, k) * Math.PI); // head-shaking in the air, gills rattling, trying to throw the lure
    { const a = spray.p.geometry.attributes.position.array; for (let n = 0; n < 2; n++) { const i = spray.i++ % spray.life.length; a.set([f.pos.x + rand(-0.1, 0.1) * f.lm * 3, f.pos.y, f.pos.z + rand(-0.1, 0.1) * f.lm * 3], i * 3); spray.v[i * 3] = F.jumpVel.x * 0.6 + rand(-0.6, 0.6); spray.v[i * 3 + 1] = rand(-0.5, 1.2); spray.v[i * 3 + 2] = F.jumpVel.z * 0.6 + rand(-0.6, 0.6); spray.life[i] = 1; } }
    if (reeling || F.Td > G.drag * 0.85) F.jumpRisk = true;
    if (k >= 1) {
      F.jumpT = -1; splash(f.pos, 1 + f.lm); f.pos.y = -0.4; G.shake = Math.max(G.shake, 0.2 + f.lm * 0.2);
      if (F.jumpRisk && Math.random() < 0.45 * sp.jump * (1.4 - (F.hookQ || 0.8) * 0.6)) { endFight('He threw the hook on the jump!'); return; }
    }
  } else if (sp.jump && F.S > 0.25 && f.pos.y > -3.5 && Math.random() < dt * 0.1 * sp.jump) {
    F.jumpT = 0; F.jumpDur = rand(0.8, 1.2); F.jumpFrom.copy(f.pos); F.jumpFrom.y = 0; F.jumpRisk = false; if (G.fightLog) G.fightLog.jumps++;
    F.jumpVel.copy(F.runDir).multiplyScalar(1.2); splash(f.pos, 1 + f.lm); rumble(300, 1, 1);
  }

  if (F.jumpT < 0) {
    const want = F.runDir.clone().multiplyScalar(F.runSpeed); want.y = clamp((F.runY - f.pos.y) * 0.8, -1.2, 1.2);
    f.vel.lerp(want, Math.min(1, dt * 2.2));
    f.pos.addScaledVector(f.vel, dt);
    if (f.vel.lengthSq() > 0.01) { f.yaw = Math.atan2(f.vel.x, f.vel.z); f.pitch = clamp(-f.vel.y * 0.5, -0.5, 0.5); }
  }

  // pumping: pull back to lift him toward the boat, then reel down fast on the slack
  if (G.pumpReq) { G.pumpReq = false; if (!(F.pumpT > 0) && F.jumpT < 0) { F.pumpT = 0.9; angler.userData.jolt = 0.7; rodKick = 0.5; } }
  let pumpAdd = 0; F.pumpK = 0;
  if (F.pumpT > 0) {
    F.pumpT -= dt; const k = Math.sin(clamp(1 - F.pumpT / 0.9, 0, 1) * Math.PI); F.pumpK = k;
    const give = clamp(1.25 - F.Td / G.drag, 0, 1);
    if (F.line - f.pos.distanceTo(rodTip) < 0.45) { f.pos.addScaledVector(rodTip.clone().sub(f.pos).normalize(), dt * 2.2 * k * give); f.pos.y += dt * 0.5 * k * give; }
    F.pumpGrace = 1.0;
    pumpAdd = F.power * 0.35 * k;
  }
  if (!G.tipPump && F.fightT > 7 && F.S > 0.45) { G.tipPump = true; toast("He's stubborn. Pull back to pump him up, then reel down on the slack.", 3.5); }
  F.fightT = (F.fightT || 0) + dt;
  // tension model (lb)
  const velDir = f.vel.lengthSq() > 1e-4 ? f.vel.clone().normalize() : awayH;
  const pullAway = F.power * effort * (0.3 + 0.7 * Math.max(0, velDir.dot(away))) * Math.min(1, f.vel.length() / Math.max(0.2, F.runSpeed) + 0.3);
  const reelF = reeling ? (1.2 + G.reel * 0.55) * Math.pow(G.line / 12, 0.75) : 0;
  // rod angle vs fish's sideways run
  const lateral = Math.sign(new V3().crossVectors(awayH, velDir).y || 0);
  const rodSide = I.steer;
  let sideMul = 1, sideAdd = 0;
  if (Math.abs(rodSide) > 0.3 && lateral !== 0) { if (Math.sign(rodSide) === -lateral) { sideMul = 1.9; } else { sideMul = 0.6; sideAdd = 0.8; } }
  F.lateral = lateral;
  let Tt = pullAway + reelF + sideAdd + pumpAdd;
  if (F.pumpT > 0) sideMul *= 2.4;

  const rate = REEL[G.reel - 1] * 1.1;
  const D2 = f.pos.distanceTo(rodTip);
  if (reeling) F.line -= rate * dt * (Tt > G.drag ? 0.15 : 1) * (F.line - D2 > 0.2 ? 2.2 : 1);
  F.line = Math.max(1.2, F.line);
  F.slip = 0;
  if (D2 > F.line) {
    if (Tt > G.drag) { const s = Math.min(D2 - F.line, (f.vel.length() + 0.3) * dt * (1 - G.drag / Tt + 0.2)); F.line += s; F.slip = clamp((Tt - G.drag) / G.drag + 0.3, 0, 1); }
    if (f.pos.distanceTo(rodTip) > F.line && F.jumpT < 0) { const dir = f.pos.clone().sub(rodTip).normalize(); f.pos.copy(rodTip).addScaledVector(dir, F.line); }
    F.slack = false;
  } else F.slack = F.line - D2 > 0.8;
  F.pumpGrace = Math.max(0, (F.pumpGrace || 0) - dt);
  if (F.slack) { Tt = reelF * 0.3; if (!(F.pumpGrace > 0 && reeling)) F.slackT += dt; } else F.slackT = Math.max(0, F.slackT - dt * 2);
  let Tcap = Tt <= G.drag ? Tt : G.drag + (reeling ? (Tt - G.drag) * 0.75 : (Tt - G.drag) * 0.12);
  Tcap += F.shock * (F.slack ? 0.1 : 1);
  F.Td += (Tcap - F.Td) * Math.min(1, dt * 7);

  if (F.Td > G.line) { F.overT += dt; if (F.overT > 0.25) { sfx.snap(); rumble(400, 1, 1); endFight(`SNAP! Line broke. ${lbOz(f.weight)} ${sp.name.toLowerCase()} gone.`); return; } }
  else F.overT = 0;
  if (F.slackT > 1.1 && Math.random() < dt * 0.55 * (1.4 - (F.hookQ || 0.8) * 0.6)) { endFight('Slack line. He shook loose.'); return; }

  F.S = clamp(F.S - dt * (F.Td / F.power) * 0.05 * sideMul / sp.stamina + (F.Td < F.power * 0.2 ? dt * 0.012 : 0), 0, 1);
  if (F.jumpT >= 0) setHookedSwim(0.24, 27); else setHookedSwim(0.07 + effort * 0.12, 9 + effort * 12);

  // a beaten fish comes up and rolls on its side, flashing its belly; a green one shakes its head at the top
  { const wy = waveHeight(f.pos.x, f.pos.z, U.uTime.value), nearTop = f.pos.y > wy - 0.8;
    let rt = 0;
    if (F.S < 0.25 && F.jumpT < 0) { F.runY = Math.max(F.runY, wy - 0.25); rt = nearTop ? 1.25 + Math.sin(U.uTime.value * 1.7) * 0.15 : 0.4;
      if (!F.tiredTold && nearTop) { F.tiredTold = true; toast("He's rolling on his side. Bring him in!", 1.8); } }
    else if (nearTop && F.S < 0.6 && F.jumpT < 0 && Math.random() < dt * 0.25) { F.shakeT = 0.6; F.shock += F.power * 0.25; }
    if (F.shakeT > 0) { F.shakeT -= dt; rt = Math.sin(U.uTime.value * 30) * 0.55; if (Math.random() < dt * 10) splash(f.pos, 0.15 + f.lm * 0.2, false, false); }
    if (F.jumpT < 0) f.roll = (f.roll || 0) + (rt - (f.roll || 0)) * Math.min(1, dt * (F.shakeT > 0 ? 20 : 3)); }
  if (F.jumpT < 0) f.clampWater();
  f.syncMesh();
  L.pos.copy(f.pos).add(new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)).multiplyScalar(f.lm * 0.5));

  const dist = Math.hypot(f.pos.x - rodTip.x, f.pos.z - rodTip.z);
  // boat-side surge: the first look at the boat often sends him on one last run
  if (!F.surged && dist < 5 && F.S < 0.55 && F.jumpT < 0) {
    F.surged = true;
    if (Math.random() < 0.65) {
      F.runDir.copy(awayH).applyAxisAngle(UP, rand(-0.8, 0.8)); F.runSpeed = 2.2 + f.lm; F.runT = 1.3; F.runY = Math.max(heightAt(f.pos.x, f.pos.z) + 0.3, f.pos.y - 1.5);
      F.shock += F.power * 0.5; F.S = Math.min(1, F.S + 0.12); rumble(260, 1, 0.9); G.shake = Math.max(G.shake, 0.1);
      toast('Boat-side surge! Let the drag work.', 1.8);
    }
  }
  if (dist < 2.6 && F.jumpT < 0) {
    if (F.S < 0.3) { landFish(); return; }
    if (F.runT > 0.5) { F.runT = 0; }
  }
}

function landFish() {
  const f = G.hooked, sp = f.sp;
  G.mode = 'catch'; G.F = null; G.catchFace = angler.rotation.y + B.heading; G.catchT = 0; G.landFrom = f.pos.clone(); f.roll = 0;
  angler.userData.bigCatch = f.lm > 1.3;
  const w = f.weight, len = f.len;
  const prev = records[sp.id] || 0;
  let note = '';
  if (w > prev) { records[sp.id] = w; saveRecords(); note = prev ? `New personal best! Old one was ${lbOz(prev)}.` : 'First one of these!'; }
  if (G.livewell.length >= 5) { const mn = Math.min(...G.livewell.map((x) => x.w)); note += (note ? ' ' : '') + (w > mn ? `Keeping it culls your ${lbOz(mn)}.` : 'Smaller than your whole limit.'); }
  const tier = w >= Math.min(sp.mean * 2.2, sp.max * 0.6) ? 3 : w >= sp.mean * 1.5 ? 2 : w >= sp.mean ? 1 : 0;
  if (tier >= 2) angler.userData.react = { kind: 'cheer', t: -0.8, dur: 1.6 };
  else if (w < sp.mean * 0.55) angler.userData.react = { kind: 'shrug', t: -0.6, dur: 1.3 }; // a dink: a little shrug and a tilt of the head
  const tag = $('cTag'); tag.className = tier ? 'q' + tier : ''; tag.textContent = ['', 'Quality fish', 'Lunker', 'Trophy'][tier];
  const lu = LURES[G.lure], col = lu.colors[G.colors[G.lure]];
  $('cSp').textContent = sp.name; $('cW').textContent = lbOz(w);
  $('cL').textContent = `${len.toFixed(1)} in · ${clockStr(G.clock)} · ${col ? col[0] + ' ' : ''}${lu.name}`; $('cNote').textContent = note;
  // the fight in numbers, how this fish stacks up against the others of its kind here, and what keeping it does to your place
  try {
    const bits = [], FL = G.fightLog;
    if (FL) { const sec = Math.max(1, Math.round(U.uTime.value - FL.t0)); bits.push(`Fight ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`); if (FL.jumps) bits.push(FL.jumps === 1 ? '1 jump' : `${FL.jumps} jumps`); }
    const same = fishes.filter((x) => x.sp.id === sp.id && x !== f);
    if (same.length >= 4) { const pct = Math.round(100 * same.filter((x) => x.weight < w).length / same.length); if (pct >= 50) bits.push(`Bigger than ${pct}% of the ${sp.name.toLowerCase()} here`); }
    let stand = '';
    if (G.game === 'tour' && (G.field || []).length) {
      const now = standings().findIndex((r) => r.me) + 1, wl = G.livewell.map((x) => x.w);
      if (wl.length >= 5) { const mi = wl.indexOf(Math.min(...wl)); if (w > wl[mi]) wl[mi] = w; } else wl.push(w);
      const mine = wl.reduce((a, b) => a + b, 0), after = standings().filter((r) => !r.me && r.w > mine).length + 1;
      if (after < now) stand = `Keeping it moves you up to ${ord(after)}.`; else if (after === 1 && now === 1) stand = 'Keeping it adds to your lead.';
    }
    $('cFight').textContent = bits.join(' · '); $('cStand').textContent = stand;
  } catch (e) { $('cFight').textContent = ''; $('cStand').textContent = ''; }
  if (tier >= 2) { G.shake = Math.max(G.shake, 0.12); for (let k = 0; k < 3; k++) splash(f.pos.clone().add(new V3(rand(-0.4, 0.4), 0, rand(-0.4, 0.4))), 0.25, false); }
  $('bKeep').textContent = G.input === 'pad' ? 'Keep (X)' : G.input === 'touch' ? 'Keep' : 'Keep (K)'; $('bRel').textContent = G.input === 'pad' ? 'Release (Y)' : G.input === 'touch' ? 'Release' : 'Release (R)';
  show('catchCard', true);
  focusFirst('catchCard');
  sfx.ding(); rumble(200, 0.5, 0.5);
  G.log.push({ sp: sp.name, id: sp.id, w, len, t: G.clock });
  setHookedSwim(0.05, 6);
}
function finishCatch(keep) {
  const f = G.hooked; if (!f) return;
  const w = f.weight; let kept = false;
  if (keep) {
    if (G.livewell.length < 5) { G.livewell.push({ sp: f.sp.name, id: f.sp.id, w }); toast('In the livewell'); kept = true; }
    else {
      let mi = 0; G.livewell.forEach((x, i) => { if (x.w < G.livewell[mi].w) mi = i; });
      if (w > G.livewell[mi].w) { toast(`Culled the ${lbOz(G.livewell[mi].w)}`); G.livewell[mi] = { sp: f.sp.name, id: f.sp.id, w }; kept = true; }
      else toast('Too small to cull. Released.');
    }
    G.log[G.log.length - 1].kept = true;
  } else { toast('Released. Good luck, buddy.'); }
  show('catchCard', false); angler.userData.bigCatch = false;
  if (!kept && f.lm <= 1.3 && !(VR && VR.active)) { startRelease(f); renderWell(); return; }
  if (kept && f.lm <= 1.3 && boat.userData.well && !(VR && VR.active)) { startKeep(f); renderWell(); return; }
  // he lowers a released fish back in and it kicks off; a keeper goes down into the livewell
  f.mesh.material = f.sp.mat; f.state = kept ? 'kept' : 'released'; f.relT = 0; f.relFrom = f.pos.clone(); f.mesh.visible = true;
  G.relCam = { f, t: 0, dur: kept ? 1.1 : 2.8 }; // the camera stays on the fish while it goes back or into the livewell
  if (!kept) angler.userData.react = { kind: 'release', t: 0, dur: 1.1 };
  G.hooked = null; lureHome(); G.mode = 'aim';
  renderWell();
}

// a proper release: he turns to the gunwale, kneels and lowers the fish into the water with one hand on its lip
// and the other under its belly, holds it there while it gets its breath back, then lets it kick away
// a keeper: he carries it back to the livewell, kneels, opens the lid, lowers it into the water, shuts the lid and walks back up
function startKeep(f) {
  lureHome();
  G.keep = { f, t: 0, stage: 'out', needPath: true, back: false, lid: 0, crouch: 0, a: 0, arrived: false, gone: false };
  G.mode = 'keep'; G.relCam = null; f.mesh.visible = true;
}
function updateKeep(dt) {
  const K = G.keep; if (!K) { G.mode = 'aim'; return; }
  K.t += dt; const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }, wl = boat.userData.well;
  if (K.stage === 'out' && (K.arrived || K.t > 8)) { K.stage = 'well'; K.a = 0; }
  if (K.stage === 'well') {
    K.a += dt; const a = K.a;
    K.lid = ease((a - 0.15) / 0.5) * (1 - ease((a - 2.35) / 0.45));
    K.crouch = ease(a / 0.7) * (1 - ease((a - 2.1) / 0.7));
    const wp = boat.localToWorld(new V3(wl.cx, 0.375, wl.cz));
    if (a > 1.5 && !K.splashed) { K.splashed = true; splash(wp, 0.16, false); sfx.splash(0.25); rumble(80, 0.2, 0.3); }
    if (a > 1.75 && !K.gone) { K.gone = true; const f = K.f; G.hooked = null; f.mesh.material = f.sp.mat; f.state = 'kept'; f.relT = 0.6; f.relFrom = f.pos.clone(); f.mesh.visible = false; }
    if (a > 3.0) { K.stage = 'back'; K.back = true; K.needPath = true; K.arrived = false; K.t = 0; }
  }
  if (K.stage === 'back' && (K.arrived || K.t > 8)) { G.keep = null; G.mode = 'aim'; K.lid = 0; }
  wl.hinge.rotation.x = -1.95 * K.lid; wl.water.visible = wl.liner.visible = K.lid > 0.02;
}
// where the keeper is while he carries it: held across his body, then lowered into the well
function keepFishPose() {
  const K = G.keep; if (!K || K.gone || !G.hooked) return;
  const f = K.f, h = angler.rotation.y + B.heading, crouchDrop = K.crouch * 0.45;
  const carry = angler.localToWorld(new V3(-0.05, 1.12 - crouchDrop, 0.42 + K.crouch * 0.1));
  const wl = boat.userData.well, a = K.stage === 'well' ? K.a : 0, ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const above = boat.localToWorld(new V3(wl.cx - 0.04, 0.5, wl.cz + 0.05)), inside = boat.localToWorld(new V3(wl.cx - 0.04, 0.25, wl.cz + 0.05));
  f.pos.copy(carry).lerp(above, ease((a - 0.4) / 0.6)).lerp(inside, ease((a - 1.05) / 0.6));
  f.yaw = h - Math.PI / 2 + Math.sin(U.uTime.value * 9) * 0.08 * (1 - ease((a - 1) / 0.4)); f.pitch = 0; f.roll = 0;
  f.syncMesh(); f.mesh.visible = true;
}
function startRelease(f) {
  const bs = new V3(Math.cos(B.heading), 0, -Math.sin(B.heading)), face0 = angler.rotation.y + B.heading;
  const side = new V3(Math.sin(face0), 0, Math.cos(face0)).dot(bs) >= 0 ? 1 : -1;
  G.rel = { f, t: 0, k: 0, side, face0, from: f.pos.clone(), yaw0: f.yaw, gone: false, ringT: 0 };
  G.mode = 'release'; G.relCam = { f, t: 0, dur: 5.2 };
}
function updateRelease(dt) {
  const R = G.rel; if (!R) { G.mode = 'aim'; return; }
  R.t += dt; const t = R.t, f = R.f, wt = U.uTime.value, ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const T_DOWN = 1.3, T_GO = 3.0, T_UP = 3.9;
  R.k = t < T_GO ? ease(t / 0.9) : 1 - ease((t - T_GO) / 0.9);
  if (!R.gone) {
    // the spot in the water just off the gunwale, beside where he kneels
    const W = boat.localToWorld(new V3(R.side * 1.0, 0, 1.95)); W.y = waveHeight(W.x, W.z, wt) + 0.05;
    // head toward his right hand, which holds the lip
    const aimYaw = B.heading + (R.side > 0 ? Math.PI : 0) + Math.sin(t * 2.2) * 0.06 * ease((t - T_DOWN) / 0.4);
    if (t < T_DOWN) {
      const k = ease(t / T_DOWN); f.pos.lerpVectors(R.from, W, k); f.pos.y += Math.sin(k * Math.PI) * 0.08;
      let dy = aimYaw - R.yaw0; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); f.yaw = R.yaw0 + dy * k; f.pitch = 0; f.roll = 0;
    } else {
      // holding him upright in the water: a gentle sway forward and back while the gills work
      const bf = new V3(Math.sin(B.heading), 0, Math.cos(B.heading));
      f.pos.copy(W).addScaledVector(bf, Math.sin((t - T_DOWN) * 3.2) * 0.05); f.yaw = aimYaw; f.pitch = 0; f.roll = Math.sin(t * 5) * 0.06;
      R.ringT -= dt; if (R.ringT <= 0) { R.ringT = 0.55; splash(f.pos, 0.12, false, false); }
    }
    // never let the fish leave his hands: where the water is just past his reach, the fish sits at his fingertips
    R.hand = R.hand || angler.getObjectByName('hand_r');
    if (R.hand && t > 0.2) {
      const hp = R.hand.getWorldPosition(new V3()), fwd = new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw));
      const mouth = f.pos.clone().addScaledVector(fwd, f.lm * 0.42).addScaledVector(UP, f.lm * 0.02), gap = hp.sub(mouth);
      // the lift always eases back down a little, so the fish settles as low as his arms can reach and no lower
      const want = gap.multiplyScalar(0.92); want.y = Math.max(0, want.y - 0.03);
      R.lift = (R.lift || new V3()).lerp(want, Math.min(1, dt * 10)); f.pos.add(R.lift);
    }
    f.syncMesh(); f.mesh.visible = true;
    if (t >= T_GO) {
      // he opens his hands and the fish kicks off with a flick of its tail
      R.gone = true; G.hooked = null;
      const out = new V3(Math.sin(B.heading + R.side * Math.PI / 2), 0, Math.cos(B.heading + R.side * Math.PI / 2));
      f.mesh.material = f.sp.mat; f.state = 'released'; f.relT = 0.9; f.relFrom = f.pos.clone(); f.relEntry = f.pos.clone();
      f.relDir = out.multiplyScalar(0.6).add(new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)).multiplyScalar(0.8)).normalize();
      splash(f.pos, 0.35 + f.lm * 0.35); sfx.splash(0.4); toast('Released. Good luck, buddy.');
      lureHome(); G.mode = 'release'; G.relCam = { f, t: 1.2, dur: 3.4 }; // he stays down a moment, then gets back up
    }
  }
  if (t >= T_UP) { G.rel = null; G.mode = 'aim'; angler.userData.releaseK = 0; }
}
function lureHome() {
  L.state = 'rod'; L.fouled = false; L.snagged = false; L.travel = 0; L.lineOut = 0; L.reelT = 0; L.pauseT = 0; L.fig = null;
  for (const f of fishes) if (f.state === 'follow' || f.state === 'strike' || f.state === 'bite') { f.state = 'cool'; f.cool = 8; }
  G.biteFish = null;
  if (G.mode !== 'drive' && G.mode !== 'menu') G.mode = 'aim';
}

function doCast() {
  const lu = LURES[G.lure];
  const p = G.power;
  // maxed out on a baitcaster now and then the spool overruns into a bird's nest
  const backlash = !TROLL.has(lu.id) && p > 0.97 && Math.random() < 0.12;
  const pitchCast = !TROLL.has(lu.id) && p < 0.35;
  const dist = Math.max(4, p * lu.cast * rand(0.93, 1.05) * (backlash ? 0.6 : 1));
  const wob = Math.min(1, G.aimWobble || 0);
  const dir = (TROLL.has(lu.id) ? new V3(-Math.sin(B.heading), 0, -Math.cos(B.heading)) : aimDir()).applyAxisAngle(UP, rand(-0.05, 0.05) * (1 + (p > 0.95 ? 2 : 0) + wob * 2.5));
  G.aimWobble = 0;
  // wind: a tailwind carries the cast, a headwind knocks it down, a crosswind pushes it sideways; light baits suffer most
  const wv = new V3(Math.cos(1.1), 0, Math.sin(1.1)), wk = TROLL.has(lu.id) || pitchCast ? 0 : (G.wind || 0) * clamp((44 - lu.cast) / 16, 0.35, 1.1);
  const along = dir.dot(wv), dist2 = dist * clamp(1 + along * wk * 0.014, 0.7, 1.25);
  const cross = wv.clone().addScaledVector(dir, -along);
  const to = rodTip.clone().addScaledVector(dir, dist2).addScaledVector(cross, dist2 * wk * 0.006); to.y = 0;
  if (!G.tipWind && wk > 7 && along < -0.5) { G.tipWind = true; setTimeout(() => toast(`Casting into a ${Math.round(G.wind)} mph wind cuts your distance. Heavier baits punch through it, or turn and cast downwind.`, 3.6), 900); }
  L.flight = { from: rodTip.clone(), to, t: 0, dur: 0.55 + dist / 32, h: pitchCast ? 0.5 + dist * 0.07 : 2 + dist * 0.22, p, backlash, pitch: pitchCast };
  if (pitchCast) { L.flight.dur *= 0.8; }
  L.state = 'flight'; G.mode = 'flight'; G.featherReq = false; sfx.whoosh(); rodKick = pitchCast ? 0.45 : -0.9; G.castKind = pitchCast ? 'pitch' : 'over';
  L.dir.copy(dir).negate();
}

function updateLure(dt) {
  const lu = LURES[G.lure], now = U.uTime.value;
  if (L.state === 'rod') {
    // the lure dangles from the tip on a short line and swings as the rod moves
    const P = L.pend || (L.pend = { p: rodTip.clone().add(new V3(0, -0.25, 0)), v: new V3() });
    const prev = P.p.clone(); P.v.y -= 9.8 * dt; P.v.multiplyScalar(Math.exp(-dt * 1.6)); P.p.addScaledVector(P.v, dt);
    const dl = P.p.clone().sub(rodTip), len = dl.length() || 1; dl.multiplyScalar(0.25 / len); const np = rodTip.clone().add(dl);
    P.v.copy(np).sub(prev).divideScalar(Math.max(dt, 1e-3)); if (P.v.length() > 12) P.v.setLength(12); P.p.copy(np);
    if (L.fly) { // the fish came off: the lure springs back out of the water on the slack line and flies home to the rod tip
      L.fly.t += dt; const u = Math.min(1, L.fly.t / 0.6), e = 1 - Math.pow(1 - u, 2);
      const fp = L.fly.from.clone().lerp(rodTip.clone().add(new V3(0, -0.25, 0)), e).add(new V3(0, Math.sin(u * Math.PI) * (0.6 + L.fly.d * 0.08), 0));
      if (u >= 1) L.fly = null; else { P.v.copy(fp).sub(P.p).divideScalar(Math.max(dt, 1e-3)); if (P.v.length() > 12) P.v.setLength(12); P.p.copy(fp); }
    } else if (P.p.distanceTo(rodTip) > 1) { P.p.copy(rodTip).add(new V3(0, -0.25, 0)); P.v.set(0, 0, 0); }
    L.pos.copy(P.p);
  } else if (L.state === 'flight') {
    const F = L.flight;
    let landed = false;
    const fq = G.featherReq; G.featherReq = false;
    if (!F.feather && fq && F.t > 0.15 && F.t < 0.9) {
      // thumb the spool: the lure stops short, drops nearly straight down and lands soft
      const t0 = Math.min(1, F.t), t1 = Math.min(1, t0 + 0.02);
      const p1 = new V3().lerpVectors(F.from, F.to, t1); p1.y = F.from.y * (1 - t1) + F.h * 4 * t1 * (1 - t1);
      F.vel = p1.sub(L.pos).divideScalar(0.02 * F.dur); F.vel.multiplyScalar(0.55); F.feather = true; rodKick = 0.35; sfx.click();
    }
    if (F.feather) {
      F.vel.x *= Math.exp(-dt * 2.5); F.vel.z *= Math.exp(-dt * 2.5); F.vel.y = Math.max(-9, F.vel.y - 18 * dt);
      L.pos.addScaledVector(F.vel, dt); if (L.pos.y <= 0) { L.pos.y = 0; landed = true; }
    } else {
      F.t += dt / F.dur; const t = Math.min(1, F.t);
      L.pos.lerpVectors(F.from, F.to, t); L.pos.y = F.from.y * (1 - t) + F.h * 4 * t * (1 - t);
      landed = t >= 1;
    }
    if (landed) {
      const by = heightAt(L.pos.x, L.pos.z);
      if (by > -0.08) { toast("That's the bank! Reel it back."); lureHome(); return; }
      const nearDock = cover.docks.some((d) => Math.hypot(L.pos.x - d.x1, L.pos.z - d.z1) < 3);
      L.state = 'water'; G.mode = 'retrieve'; L.pos.y = 0; idleCrank.engage = 0.5; // the moment it lands he turns the handle to close the bail
      const heavy = lu.id === 'spoon' || lu.id === 'jig' || lu.id === 'lipless' || lu.id === 'buck' || lu.id === 'vjig' || lu.id === 'chunk';
      const soft = !!F.feather || F.pitch, loud = !soft && (F.p > 0.85 || heavy) && F.dur > 1;
      splash(L.pos, soft ? 0.22 : heavy ? 0.6 : 0.45);
      // a soft entry draws nearby fish in, a big splashdown right on top of them sends them off
      let spooked = 0, drawn = 0;
      for (const f of fishes) {
        if (f.state !== 'idle') continue;
        const d = Math.hypot(f.pos.x - L.pos.x, f.pos.z - L.pos.z);
        if (loud && d < 2.2 + lu.noise * 1.5 && f.pos.y > -4) { f.state = 'cool'; f.cool = rand(6, 12); spooked++; }
        else if (soft && d < 7 && f.cool <= 0 && Math.random() < 0.3) { f.checkT = 0; f.state = 'follow'; f.followT = 0; f.followDur = rand(2, 6); drawn++; }
      }
      if (F.backlash) { L.backlashT = 2.6; toast("Backlash! Picking out the bird's nest...", 2.4); sfx.click(); }
      else if (soft) toast(F.pitch ? (drawn ? 'Pitched it in quiet. Something turned to look.' : 'Pitched it in quiet.') : drawn ? 'Soft landing. Something turned to look.' : 'Soft landing.', 1.3);
      else if (spooked && !G.tipFeather) { G.tipFeather = true; toast('That splashdown spooked a fish. Tap again mid-cast to drop it soft.', 3.2); }
      L.reelT = 0; L.pauseT = 0; L.travel = 0; L.fouled = false; L.snagged = false; if (!F.backlash) L.backlashT = 0;
      const h = habitatAt(L.pos.x, L.pos.z);
      if (h.pad > 0.4 && !WEEDLESS.has(lu.id) && Math.random() < 0.3) { L.fouled = true; toast('Hung in the lily pads. Twitch it free.'); }
      if (nearDock && Math.random() < 0.5) toast('Nice skip under the dock.');
    }
  } else if (L.state === 'water' && G.mode === 'retrieve') {
    const toTip = new V3(rodTip.x - L.pos.x, 0, rodTip.z - L.pos.z); const hd = toTip.length(); toTip.divideScalar(hd || 1);
    const bottom = heightAt(L.pos.x, L.pos.z), surf = waveHeight(L.pos.x, L.pos.z, now);
    if (L.backlashT > 0) L.backlashT -= dt;
    const reeling = I.primary && !L.snagged && !(L.backlashT > 0);
    const rs = REEL[G.reel - 1];
    L.prev.copy(L.pos);
    if (reeling) { L.reelT += dt; L.pauseT = 0; } else { L.reelT = 0; L.pauseT += dt; }
    if (I.ev.has('twitch')) {
      // cadence: a rhythm of quick twitches then a pause is what triggers them; nonstop ripping turns them off
      const gap = now - L.twitchT; L.twitchT = now;
      L.twRun = gap > 0.22 && gap < 0.85 ? (L.twRun || 0) + 1 : 1;
      L.walk = -(L.walk || 1);
      rodKick = -0.55; if (angler.userData) angler.userData.snap = 1;
      if (L.snagged) { if (Math.random() < 0.45) { L.snagged = false; toast('Popped it free!'); } }
      else if (L.fouled) { if (Math.random() < 0.5) { L.fouled = false; toast('Ripped the weeds off.'); } }
      else { L.dart = 0.3; if (lu.id === 'worm' || lu.id === 'jig' || lu.id === 'senko' || lu.id === 'lipless') L.hop = 0.35; if (TOPW.has(lu.id)) { sfx.pop(); splash(L.pos, lu.id === 'frog' ? 0.15 : 0.25, false); } }
    }
    if (L.snagged) {
      if (I.primary) { L.snagT += dt; if (L.snagT > 2.5) { sfx.snap(); toast('Broke it off. Tied on a fresh one.'); lureHome(); return; } } else L.snagT = 0;
    } else {
      let hv = 0, vy = 0; const y = L.pos.y;
      switch (lu.id) {
        case 'top': hv = reeling ? rs * 0.55 : 0; break;
        case 'crank': { hv = reeling ? rs : 0; const tg = -Math.min(3.7, 0.8 + rs * 2.3) * Math.min(1, L.travel / 7 + 0.15); vy = reeling ? clamp((tg - y) * 1.2, -0.9, 0.4) : 0.3; break; }
        case 'jerk': hv = reeling ? rs * 0.8 : 0; vy = reeling ? clamp((-1.5 - y) * 1.4, -0.6, 0.4) : 0; break;
        case 'spin': { hv = reeling ? rs : 0; const tg = -Math.max(0.3, 3.2 - rs * 2.2); vy = reeling ? clamp((tg - y), -0.6, 0.8) : -0.35; break; }
        case 'inline': { hv = reeling ? rs : 0; const tg = -Math.max(0.4, 2.8 - rs * 2); vy = reeling ? clamp((tg - y), -0.5, 0.8) : -0.45; break; }
        case 'spoon': { hv = reeling ? rs : 0; const tg = -Math.max(0.5, 4.5 - rs * 3); vy = reeling ? clamp((tg - y), -0.8, 0.8) : -0.8; break; }
        case 'worm': hv = reeling ? rs * 0.5 : 0; vy = reeling ? clamp((bottom + (rs > 0.8 ? 0.6 : 0.05) - y) * 2, -0.3, 0.6) : -0.3; break;
        case 'jig': hv = reeling ? rs * 0.6 : 0; vy = reeling ? clamp((bottom + 0.25 - y) * 2, -0.9, 0.5) : -0.9; break;
        case 'troll': hv = reeling ? rs : 0; vy = clamp((-0.15 - y) * 3, -1, 1); break;
        case 'bally': hv = reeling ? rs : 0; vy = clamp((-0.5 - y) * 2, -1, 1); break;
        case 'diver': { hv = reeling ? rs : 0; const tg = -Math.min(8, 0.6 + Math.max(L.speed, reeling ? rs : 0) * 1.9); vy = clamp((tg - y) * 0.8, -1.2, 1); break; }
        case 'spop': hv = reeling ? rs * 0.6 : 0; break;
        case 'buck': hv = reeling ? rs * 0.5 : 0; vy = reeling ? clamp((bottom + 0.6 - y) * 2, -1.6, 0.8) : -1.6; break;
        case 'vjig': hv = reeling ? rs * 0.15 : 0; vy = reeling ? rs * 1.7 : -2.2; break;
        case 'chunk': hv = reeling ? rs * 0.15 : 0; vy = reeling ? rs * 1.3 : -2.8; break;
        case 'chatter': { hv = reeling ? rs : 0; const tg = -Math.max(0.5, 3.6 - rs * 2.2); vy = reeling ? clamp((tg - y), -0.7, 0.8) : -0.6; break; }
        case 'lipless': { hv = reeling ? rs * 1.05 : 0; const tg = -Math.max(0.4, 3.4 - rs * 2.4); vy = reeling ? clamp((tg - y), -0.8, 0.9) : -1.0; break; }
        case 'swim': { hv = reeling ? rs * 0.85 : 0; const tg = -Math.max(0.6, 3.0 - rs * 1.8); vy = reeling ? clamp((tg - y), -0.5, 0.6) : -0.4; break; }
        case 'buzz': hv = reeling ? rs * 0.9 : 0; break;
        case 'frog': hv = reeling ? rs * 0.5 : 0; break;
        case 'senko': hv = reeling ? rs * 0.45 : 0; vy = reeling ? clamp((bottom + (rs > 0.8 ? 0.7 : 0.1) - y) * 2, -0.25, 0.6) : -0.16; break;
      }
      L.sinking = vy < -0.1 && !L.onBottom && !reeling;
      if (lu.id === 'troll' && L.speed > 1.5) { L.buzzT = (L.buzzT || 0) - dt; if (L.buzzT <= 0) { L.buzzT = 0.25; splash(L.pos, 0.2, false); } }
      if (lu.id === 'buzz' && reeling && rs > 0.3) { L.buzzT = (L.buzzT || 0) - dt; if (L.buzzT <= 0) { L.buzzT = 0.11; splash(L.pos, 0.1, false); } }
      if (L.dart > 0) {
        L.dart -= dt; hv += 1.3;
        // topwater walks the dog: each twitch kicks it the other way; subsurface baits dart off to a side
        const sideAmt = TOPW.has(lu.id) ? (L.walk || 1) * 1.6 : (L.walk || 1) * 0.9;
        L.pos.add(new V3(-toTip.z, 0, toTip.x).multiplyScalar(sideAmt * dt * (L.dart / 0.3)));
      }
      if (L.hop > 0) { L.hop -= dt; vy += 2.2; }
      L.pos.addScaledVector(toTip, hv * dt); L.pos.y += vy * dt;
      if (lu.id === 'spoon' && L.sinking) L.pos.x += Math.sin(now * 7) * 0.3 * dt;
      if (TROLL.has(lu.id)) { // trolled lures stay at the end of the line and follow the boat
        const dx = L.pos.x - rodTip.x, dz = L.pos.z - rodTip.z, dh = Math.hypot(dx, dz);
        if (!L.lineOut || (reeling && dh < L.lineOut)) L.lineOut = dh;
        if (dh > L.lineOut) { L.pos.x = rodTip.x + dx / dh * L.lineOut; L.pos.z = rodTip.z + dz / dh * L.lineOut; }
      }
      L.travel += hv * dt;
    }
    const surfY = surf - 0.02;
    if (TOPW.has(lu.id)) L.pos.y = surf;
    if (!VERT.has(lu.id)) L.pos.y = Math.max(L.pos.y, surf - Math.max(0.3, hd * 0.85));
    L.pos.y = Math.min(L.pos.y, surfY);
    const nb = heightAt(L.pos.x, L.pos.z) + 0.03;
    const wasBottom = L.onBottom;
    L.onBottom = L.pos.y <= nb + 0.01;
    if (L.pos.y < nb) L.pos.y = nb;
    if (L.onBottom && !wasBottom && (lu.id === 'worm' || lu.id === 'jig' || lu.id === 'senko')) sfx.click();
    if (L.onBottom && reeling && lu.action === 'steady' && now - L.bumpT > 0.4) {
      L.bumpT = now; sfx.click(); rodKick = 0.2;
      const h = habitatAt(L.pos.x, L.pos.z);
      if ((h.wood > 0.5 || h.rock > 0.6) && Math.random() < 0.05) { L.snagged = true; L.snagT = 0; toast('Snagged! Twitch to pop it free, or hold reel to break off.', 3); }
    }
    if (!L.fouled && !L.snagged && !WEEDLESS.has(lu.id) && lu.id !== 'buzz') {
      const h = habitatAt(L.pos.x, L.pos.z);
      if (h.weed > 0.5 && L.pos.y < bottom + (-bottom) * 0.6 && Math.random() < dt * (lu.id === 'spin' || lu.id === 'chatter' ? 0.08 : 0.3)) { L.fouled = true; toast('Weeds on your lure. Twitch to rip it clean.'); }
    }
    if (L.fig && (!L.fig.f || L.fig.f.state !== 'follow')) L.fig = null;
    if (L.fig) {
      const fg = L.fig;
      if (!fg.c) { fg.out = new V3(L.prev.x - rodTip.x, 0, L.prev.z - rodTip.z).normalize(); fg.c = new V3(rodTip.x, 0, rodTip.z).addScaledVector(fg.out, 2.3); fg.from = L.prev.clone(); }
      const sw = reeling ? 1.5 + Math.abs(I.steer) * 1.6 : 0.3; fg.speedK = reeling ? 0.6 + Math.abs(I.steer) * 0.8 : 0.15;
      fg.ph += dt * sw; const lat = new V3(-fg.out.z, 0, fg.out.x), ease = Math.min(1, fg.t / 0.8);
      const p8 = fg.c.clone().addScaledVector(lat, Math.sin(fg.ph) * 1.3).addScaledVector(fg.out, Math.sin(fg.ph * 2) * 0.55); p8.y = -0.35;
      L.pos.lerpVectors(fg.from, p8, ease);
    }
    const mv = L.pos.clone().sub(L.prev); L.speed = mv.length() / Math.max(dt, 1e-3);
    if (L.speed > 0.05) L.dir.copy(mv).normalize();
    if (hd < 2.2 && !L.fig && !(VERT.has(lu.id) && L.pos.y < -1.5)) { lureHome(); }
  }
  // orient lure
  lureObj.position.copy(L.pos);
  if (L.state === 'water' || L.state === 'flight') {
    let fd;
    if (L.state === 'flight') fd = L.flight.to.clone().sub(L.flight.from).setY(0).normalize();
    else {
      const hz = new V3(L.dir.x, 0, L.dir.z);
      if (hz.length() < 0.3) hz.set(rodTip.x - L.pos.x, 0, rodTip.z - L.pos.z);
      hz.normalize(); fd = hz.add(new V3(0, clamp(L.dir.y, -0.5, 0.5) * 0.4, 0)).normalize();
    }
    const look = L.pos.clone().add(fd);
    lureObj.lookAt(look);
    if (lu.id === 'crank' || lu.id === 'spoon' || lu.id === 'jerk' || lu.id === 'lipless' || lu.id === 'chatter') lureObj.rotateZ(Math.sin(now * (lu.id === 'spoon' ? 12 : lu.id === 'chatter' || lu.id === 'lipless' ? 34 : 24)) * (L.reelT > 0 ? (lu.id === 'chatter' ? 0.18 : 0.35) : 0.05));
    if (lu.id === 'swim' && L.reelT > 0) lureObj.rotateY(Math.sin(now * 9) * 0.12);
    if (lu.id === 'senko' && !L.onBottom) lureObj.rotateZ(Math.sin(now * 5) * 0.4);
    if (lu.id === 'worm' && L.onBottom) lureObj.rotateX(-0.1);
  } else lureObj.rotation.set(Math.PI / 2, 0, 0);
  for (const b of lureMesh.userData.blades) b.rotation.z += dt * (L.reelT > 0 || L.sinking ? 40 : 2);
  for (const b of lureMesh.userData.wig || []) b.rotation[b.userData.ax] = Math.sin(now * b.userData.f) * (L.reelT > 0 ? b.userData.a : b.userData.a * 0.15);
  // the trebles swing on their split rings: trailing back under the bait as it swims, wobbling with its action, hanging loose when it stops
  { const tt = U.uTime.value, sk = clamp(L.speed / 1.5, 0, 1); let i = 0;
    lureObj.traverse((o) => { if (!o.userData.treble) return; if (o.userData.rx0 === undefined) { o.userData.rx0 = o.rotation.x; o.userData.rz0 = o.rotation.z; }
      i++; o.rotation.x = o.userData.rx0 + sk * 0.5 + Math.sin(tt * (9 + i * 2.3) + i) * (0.08 + sk * 0.1); o.rotation.z = o.userData.rz0 + Math.sin(tt * (7 + i * 1.7) + i * 2) * (0.1 + sk * 0.12); }); }
  lureObj.visible = G.mode !== 'catch' && G.mode !== 'release' && G.mode !== 'keep';
  // on the catch card the lure is still pinned in the corner of his jaw, dangling from the lip, with the line running back up to the rod
  if (G.mode === 'catch' && G.hooked && G.hooked.mesh) { const f = G.hooked, fw = new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)), sd = new V3(fw.z, 0, -fw.x);
    const lip = f.mesh.getWorldPosition(new V3()).addScaledVector(fw, f.lm * 0.47).addScaledVector(sd, f.lm * 0.05).addScaledVector(UP, -f.lm * 0.06 - 0.045);
    lureObj.position.copy(lip); lureObj.rotation.set(Math.PI / 2 - 0.2 + Math.sin(U.uTime.value * 2.1) * 0.08, f.yaw + 0.6, 0); lureObj.visible = true; L.pos.copy(lip); }
}

// ---------- boat ----------
function placeBoatStart() {
  if (LAKE.start) { B.pos.set(LAKE.start[0], 0, LAKE.start[1]); B.heading = 0; B.speed = 0; G.aimYaw = 0; return; }
  const sp = shorePoint(LAKE.startTh), inn = LAKE.type === 'river' ? 30 : sp.r * 0.18;
  B.pos.set(sp.x + sp.ix * inn, 0, sp.z + sp.iz * inn); B.heading = Math.atan2(sp.ix, sp.iz); B.speed = 0;
  G.aimYaw = B.heading;
}
function updateBoat(dt) {
  const fwd = new V3(Math.sin(B.heading), 0, Math.cos(B.heading));
  if (G.mode === 'drive') {
    // nobody's at the wheel until he has walked back and sat down: the boat waits for him instead of taking off on its own
    const AWk = angler.userData.walk, atWheel = (VR && VR.active) || !AWk || !AWk.path.length;
    B.throttle += ((atWheel ? I.throttle : 0) - B.throttle) * Math.min(1, dt * 3);
    const acc = B.throttle > 0 ? B.throttle * 4.5 : B.throttle * 3.5;
    B.speed += acc * dt;
    B.heading -= (atWheel ? I.steer : 0) * 0.75 * dt * clamp(B.speed / 4, -1, 1);
    if (I.mouseDX) G.camYawOff = clamp(G.camYawOff - I.mouseDX * 0.004, -2.5, 2.5);
    else G.camYawOff *= Math.exp(-dt * 0.6);
  } else {
    B.throttle *= Math.exp(-dt * 4);
    // trolling motor
    if (G.mode !== 'catch' && G.mode !== 'release' && G.mode !== 'keep' && (I.trollX || I.trollY)) {
      if (LAKE.salt) { const tr = I.trollX * 0.45 * dt * (I.trollY < -0.1 ? -1 : 1); B.heading -= tr; G.aimYaw -= tr; }
      const a = LAKE.salt ? new V3(Math.sin(B.heading), 0, Math.cos(B.heading)) : aimDir(), r = new V3(a.z, 0, -a.x);
      const TS = LAKE.salt ? 4.2 : 2.0; B.drift.lerp(a.multiplyScalar(I.trollY * TS).addScaledVector(r, LAKE.salt ? 0 : -I.trollX * TS * 0.7), Math.min(1, dt * 1.5));
    } else B.drift.multiplyScalar(Math.exp(-dt * 1.5));
  }
  B.speed -= B.speed * 0.22 * dt + Math.sign(B.speed) * 0.25 * dt;
  if (Math.abs(B.speed) < 0.05 && G.mode === 'drive' && Math.abs(B.throttle) < 0.05) B.speed = 0;
  B.speed = clamp(B.speed, -3, 17);
  const next = B.pos.clone().addScaledVector(fwd, B.speed * dt).addScaledVector(B.drift, dt);
  const wind = new V3(Math.cos(1.1), 0, Math.sin(1.1)).multiplyScalar(G.wind * 0.012);
  if (G.mode !== 'drive') next.addScaledVector(wind, dt);
  const bow = next.clone().addScaledVector(fwd, 3 * Math.sign(B.speed || 1));
  if (-heightAt(bow.x, bow.z) < 0.55 || -heightAt(next.x, next.z) < 0.55 || Math.hypot(next.x, next.z) > HALF - 20) {
    if (Math.abs(B.speed) > 3) { toast('Whoa, watch the bank!'); rumble(300, 1, 1); sfx.splash(0.6); G.shake = Math.max(G.shake, 0.35); }
    B.speed = -B.speed * 0.25; B.drift.set(0, 0, 0);
  } else B.pos.copy(next);
  const t = U.uTime.value, wy = waveHeight(B.pos.x, B.pos.z, t);
  const plane = sstep(3, 10, B.speed);
  // running at speed the hull skips off the chop, leans into hard turns and settles with a little inertia
  const BA = B.att || (B.att = { p: 0, r: 0, y: 0, vy: 0 });
  if (G.mode === 'drive' && B.speed > 6 && BA.y <= 0 && Math.random() < dt * (B.speed / 14) * (0.4 + waveState.amp * 6)) BA.vy = 0.25 + waveState.amp * 1.5 + B.speed * 0.02;
  BA.vy -= 9.8 * dt; BA.y += BA.vy * dt;
  if (BA.y < 0) { if (BA.vy < -1.2) { angler.userData.slamHit = (angler.userData.slamHit || 0) + Math.min(1, -BA.vy * 0.35); splash(boat.localToWorld(new V3(0, 0, 2.4)), 0.35 + Math.min(0.5, -BA.vy * 0.15), false, false); G.shake = Math.max(G.shake, Math.min(0.08, -BA.vy * 0.02)); } BA.y = 0; BA.vy = 0; }
  let boatY = wy + plane * 0.12 - 0.05 + BA.y;
  if (VR && VR.active) { BA.vrY = BA.vrY === undefined ? boatY : BA.vrY + (boatY - BA.vrY) * Math.min(1, dt * 1.2); boatY = BA.vrY; } else BA.vrY = undefined; // in VR the boat rides the swell slowly, so your head isn't bounced
  boat.position.set(B.pos.x, boatY, B.pos.z);
  const pitch = -(sstep(1, 6, B.speed) - plane * 0.6) * 0.12 + (waveHeight(B.pos.x + fwd.x * 2, B.pos.z + fwd.z * 2, t) - waveHeight(B.pos.x - fwd.x * 2, B.pos.z - fwd.z * 2, t)) * -0.2 - BA.vy * 0.03;
  const roll = I.steer * B.speed * 0.011 * (G.mode === 'drive' ? 1 : 0) + Math.sin(t * 1.3) * waveState.amp * 0.15;
  const rollR = G.rel ? -G.rel.side * 0.075 * G.rel.k : 0; // the boat lists toward the side he leans over
  BA.p += (pitch - BA.p) * Math.min(1, dt * 5); BA.r += (roll + rollR - BA.r) * Math.min(1, dt * 2.5);
  { const k = VR && VR.active ? 0.25 : 1; boat.rotation.set(BA.p * k, B.heading, BA.r * k, 'YXZ'); } // and barely tilts
  // angler faces aim / lure
  let face = G.aimYaw;
  if (L.state === 'water' && G.mode !== 'aim' && G.mode !== 'charge') face = Math.atan2(L.pos.x - B.pos.x, L.pos.z - B.pos.z);
  if (G.hooked && G.mode === 'fight') face = Math.atan2(G.hooked.pos.x - B.pos.x, G.hooked.pos.z - B.pos.z);
  if (G.mode === 'catch') face = G.catchFace;
  if (G.mode === 'drive') face = B.heading;
  // fighting or working a lure he doesn't swivel like a turret: he turns after the line, shuffling his feet round in little steps when it swings fast
  { const SH = angler.userData.shuffle || (angler.userData.shuffle = { f: face, k: 0, ph: 0 });
    if (G.mode === 'fight' || G.mode === 'retrieve' || G.mode === 'bite') { const d = ((face - SH.f + 3 * Math.PI) % (2 * Math.PI)) - Math.PI, st = d * Math.min(1, dt * 3.2); SH.f += st;
      const rate = Math.abs(st) / Math.max(dt, 1e-3); SH.k += (clamp((rate - 0.25) / 0.9, 0, 1) - SH.k) * Math.min(1, dt * 6); face = SH.f; }
    else { SH.f = face; SH.k *= Math.max(0, 1 - dt * 6); }
    if (SH.k > 0.02) SH.ph += dt * 10; }
  // releasing: he turns to the side, steps to the gunwale and kneels over it
  const rk = G.rel ? G.rel.k : G.keep ? G.keep.crouch * 0.85 : 0;
  if (G.mode === 'release' && G.rel) face = B.heading + G.rel.side * Math.PI / 2 + (1 - rk) * (G.rel.face0 - B.heading - G.rel.side * Math.PI / 2);
  angler.userData.standToDrive = !!LAKE.salt; // offshore boats are driven standing at the centre console
  const tgt = new V3(G.mode === 'drive' ? (LAKE.salt ? 0.53 : 0.55) : (G.rel ? G.rel.side * 0.4 * rk : 0), 0.34, G.mode === 'drive' ? (LAKE.salt ? -0.76 : -1.1) : 1.9);
  // he walks between the driver's seat and the front deck, down the gap between the consoles, instead of jumping there
  const AW = angler.userData.walk || (angler.userData.walk = { pos: tgt.clone(), path: [], ph: 0, k: 0 });
  if (G.mode === 'keep' && G.keep) {
    const K = G.keep; tgt.set(K.back ? 0 : 0.66, 0.34, K.back ? 1.9 : -1.72);
    if (K.needPath) {
      K.needPath = false; const via = LAKE.salt ? [[-0.3, 0.6], [-0.2, -0.6], [0.1, -1.45]] : [[0, 0.35], [0, -0.75], [0.05, -1.55]];
      AW.path = (K.back ? via.slice().reverse() : via).map(([x, z]) => new V3(x, 0.34, z)); AW.path.push(tgt.clone());
    }
    if (K.stage === 'well') face = B.heading + Math.PI;
  }
  if (AW.pos.distanceTo(tgt) > 0.5 && !AW.path.length && G.mode !== 'menu') {
    AW.path = []; const fwd2 = tgt.z > AW.pos.z;
    if ((AW.pos.z < -0.45) !== (tgt.z < -0.45)) AW.path.push(new V3(0, 0.34, fwd2 ? -0.75 : 0.35), new V3(0, 0.34, fwd2 ? 0.35 : -0.75));
    AW.path.push(tgt.clone());
  }
  let walking = false;
  if (AW.path.length) {
    AW.path[AW.path.length - 1].copy(tgt);
    const wp = AW.path[0], dv = wp.clone().sub(AW.pos), dl = dv.length(), wr = Math.atan2(dv.x, dv.z), al = AW.relS === undefined ? 1 : clamp(Math.cos(Math.atan2(Math.sin(wr - AW.relS), Math.cos(wr - AW.relS))), 0.12, 1), st = Math.min(dl, dt * 1.5 * al); // he turns toward where he's going before he strides off
    if (dl > 1e-4) { AW.pos.addScaledVector(dv, st / dl); face = B.heading + Math.atan2(dv.x, dv.z); AW.ph += st * 7.5; walking = true; }
    if (dl - st < 0.02) AW.path.shift();
  } else AW.pos.copy(tgt);
  AW.k += ((walking ? 1 : 0) - AW.k) * Math.min(1, dt * 8);
  angler.userData.walkK = AW.k; angler.userData.walkPh = AW.ph;
  // running the big motor through rain or cold spray: he ducks his chin and hunches his shoulders against it
  { const hk = G.mode === 'drive' ? clamp((Math.abs(B.speed) - 7) / 10, 0, 1) * clamp((G.weather && G.weather.rain ? 1 : 0) + Math.max(0, (G.wind || 0) - 12) / 10, 0, 1) : 0; angler.userData.hunch = (angler.userData.hunch || 0) + (hk - (angler.userData.hunch || 0)) * Math.min(1, dt * 2.5); }
  if (G.keep) G.keep.arrived = !AW.path.length && AW.pos.distanceTo(tgt) < 0.03;
  // he turns his body rather than snapping round: a quick pivot, never an instant about-face (relative to the boat, so a hard turn at the wheel doesn't twist him in the seat)
  { const rel = face - B.heading; if (AW.relS === undefined || (VR && VR.active) || G.mode === 'menu') AW.relS = rel;
    else { const d = Math.atan2(Math.sin(rel - AW.relS), Math.cos(rel - AW.relS)), mx = dt * (walking ? 8 : 6.5); AW.relS += clamp(d * Math.min(1, dt * 12), -mx, mx); }
    angler.rotation.y = AW.relS; }
  angler.position.copy(AW.pos);
  angler.userData.releaseK = rk;
  boat.userData.motor.rotation.y = -I.steer * 0.4 * (G.mode === 'drive' ? 1 : 0);
  // power trim: the big motor tucks down to run and tilts the lower unit up out of the way while he fishes, hydraulically slow, about the transom bracket
  if (!LAKE.salt) { const mo = boat.userData.motor, tt = G.mode === 'drive' ? 0.04 + clamp(Math.abs(B.speed) / 30, 0, 1) * 0.06 : 0.46; G.trim = (G.trim ?? tt) + clamp(tt - (G.trim ?? tt), -dt * 0.35, dt * 0.35);
    const a = G.trim, c = Math.cos(a), s = Math.sin(a); mo.rotation.x = a; mo.position.set(0, 0.35 - (0.35 * c - 0.3 * s), -3.3 + 0.3 - (0.35 * s + 0.3 * c)); }
  // props: the outboard spins with the throttle, the trolling motor with the MOTOR stick
  const trollIn = G.mode !== 'drive' && G.mode !== 'catch' && G.mode !== 'release' && G.mode !== 'keep' ? Math.hypot(I.trollX, I.trollY) : 0;
  // the pedal rocks heel-to-toe with the steering, and on the front deck his left foot works it
  const pd = boat.userData.pedal;
  if (pd) { pd.rotation.x = clamp(I.trollX, -1, 1) * -0.22; G.pedalK = (G.pedalK || 0) + (((trollIn > 0.05 && (G.mode === 'aim' || G.mode === 'retrieve' || G.mode === 'bite')) ? 1 : 0) - (G.pedalK || 0)) * Math.min(1, dt * 6); }
  { const gz = boat.userData.gauges; if (gz && gz.length === 2) { const rpm = G.mode === 'drive' ? clamp(0.12 + Math.abs(B.throttle) * 0.68 + Math.sin(U.uTime.value * 40) * 0.004, 0, 1) : 0, mph = clamp(Math.abs(B.speed) / 24, 0, 1);
    { const h = G.clock / 60, dk = clamp((h - 18.8) / 1.2, 0, 1) + clamp((6.2 - h) / 1.0, 0, 1); for (const gm of boat.userData.gaugeMats || []) gm.emissiveIntensity = 0.18 + Math.min(1, dk) * 0.9; } // the dials light up after dark
    gz[0].rotation.y = -(-2.36 + rpm * 4.72); gz[1].rotation.y += (-(-2.36 + mph * 4.72) - gz[1].rotation.y) * Math.min(1, dt * 4); } }
  // the bow trolling motor folds up and lies back on the deck to run between spots, and drops back in when he's fishing; deployed, the shaft turns as he steers it
  { const tm = boat.userData.tm; if (tm) { const tgt = G.mode === 'drive' || G.mode === 'menu' ? 1 : 0; G.tmStow = (G.tmStow ?? tgt) + (tgt - (G.tmStow ?? tgt)) * Math.min(1, dt * 1.6);
    const k = G.tmStow, e = k * k * (3 - 2 * k); tm.rotation.x = 0.05 - e * 1.52; tm.position.y = 0.32 + e * 0.12; tm.position.z = 2.72 - e * 0.62; G.tmYaw = (G.tmYaw || 0) + ((1 - e) * clamp(I.trollX || 0, -1, 1) * -0.6 - (G.tmYaw || 0)) * Math.min(1, dt * 3); tm.rotation.y = G.tmYaw;
    // pushing on the pedal, the little motor kicks up a soft boil of prop wash behind its pod
    if (e < 0.05 && trollIn > 0.25 && !G.camUnder) { G.tmWashT = (G.tmWashT || 0) - dt * (2 + trollIn * 4); if (G.tmWashT < 0) { G.tmWashT = 1; const q = boat.localToWorld(new V3(-0.58 + Math.sin(G.tmYaw) * -0.3, 0, 2.72 - Math.cos(G.tmYaw) * 0.3)); q.y = 0; splash(q, 0.05 + trollIn * 0.04, false, false); } } } }
  for (const pr of boat.userData.props || []) pr.rotation.z += dt * (pr.name === 'prop' ? (G.mode === 'drive' ? 6 + Math.abs(B.throttle) * 55 + Math.abs(B.speed) * 2 : 0) : trollIn * 30);
}

// ---------- rod + line ----------
const tmpA = new V3(), tmpB = new V3();
let crankA = 0, crankK = 0, wheelTurn = 0;
// rain running off his cap: drops gather on the front of the brim and fall in front of his face
const brim = (() => {
  const n = 64, g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-80), 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ map: softTex, color: 0xe6f0ff, size: 0.022, transparent: true, opacity: 0.85, depthWrite: false }));
  pts.frustumCulled = false; scene.add(pts);
  return { pts, n, v: new Float32Array(n * 3), life: new Float32Array(n), next: 0, i: 0, fNext: 0, heldT: 0, tNext: 0 };
})();
function updateBrimDrips(dt) {
  const hb = angler.userData.headBone, a = brim.pts.geometry.attributes.position, arr = a.array, on = hb && wet.k > 0.25 && G.weather.rain && angler.visible && !(VR && VR.active);
  if (on) { brim.next -= dt * (2 + 5 * wet.k); while (brim.next < 0) { brim.next += 1 + Math.random() * 0.6;
    const k = brim.i++ % brim.n, fw = new V3(Math.sin(angler.rotation.y + B.heading), 0, Math.cos(angler.rotation.y + B.heading)), sd = new V3(fw.z, 0, -fw.x);
    const p = hb.getWorldPosition(new V3()).addScaledVector(fw, 0.165).addScaledVector(UP, 0.068).addScaledVector(sd, (Math.random() - 0.5) * 0.13);
    arr[k * 3] = p.x; arr[k * 3 + 1] = p.y; arr[k * 3 + 2] = p.z; brim.v[k * 3] = fw.x * 0.15; brim.v[k * 3 + 1] = -0.2; brim.v[k * 3 + 2] = fw.z * 0.15; brim.life[k] = 0.55; } }
  // a fish just lifted out of the water streams drops off its belly and tail, tapering off over the first several seconds
  const f = G.hooked, held = f && f.mesh && (G.mode === 'catch' || (G.mode === 'keep' && G.keep && G.keep.stage !== 'well')) && !(VR && VR.active);
  brim.heldT = held ? brim.heldT + dt : 0;
  if (held) { brim.fNext -= dt * (2 + 10 * Math.exp(-brim.heldT / 3)); while (brim.fNext < 0) { brim.fNext += 1 + Math.random() * 0.5;
    const k = brim.i++ % brim.n, fw = new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)), p = f.mesh.getWorldPosition(new V3()).addScaledVector(fw, (Math.random() - 0.65) * f.lm * 0.9).addScaledVector(UP, -f.lm * 0.07);
    arr[k * 3] = p.x; arr[k * 3 + 1] = p.y; arr[k * 3 + 2] = p.z; brim.v[k * 3] = (Math.random() - 0.5) * 0.1; brim.v[k * 3 + 1] = -0.1; brim.v[k * 3 + 2] = (Math.random() - 0.5) * 0.1; brim.life[k] = 0.6; } }
  // a fish clearing the water trails a shower of drops off its flanks and tail through the whole jump
  const jf = G.F && G.hooked && G.F.jumpT >= 0 && G.hooked.mesh && !(VR && VR.active) ? G.hooked : null;
  if (jf) { brim.jNext = (brim.jNext || 0) - dt * 30; while (brim.jNext < 0) { brim.jNext += 1;
    const k = brim.i++ % brim.n, fw = new V3(Math.sin(jf.yaw), 0, Math.cos(jf.yaw)), p = jf.mesh.getWorldPosition(new V3()).addScaledVector(fw, (Math.random() - 0.7) * jf.lm * 0.9);
    arr[k * 3] = p.x; arr[k * 3 + 1] = p.y; arr[k * 3 + 2] = p.z; brim.v[k * 3] = (Math.random() - 0.5) * 1.2; brim.v[k * 3 + 1] = Math.random() * 0.8; brim.v[k * 3 + 2] = (Math.random() - 0.5) * 1.2; brim.life[k] = 0.8; } }
  // cranking line in off the water: it sheds a fine spray at the tip-top guide, more when he burns it in or a fish is on
  const reelOn = (G.mode === 'retrieve' || G.mode === 'fight') && I.primary && L.state === 'water' && !(VR && VR.active);
  if (reelOn) { brim.tNext -= dt * (G.mode === 'fight' ? 9 : 3 + REEL[G.reel - 1] * 3); while (brim.tNext < 0) { brim.tNext += 1 + Math.random();
    const k = brim.i++ % brim.n; arr[k * 3] = rodTip.x; arr[k * 3 + 1] = rodTip.y - 0.01; arr[k * 3 + 2] = rodTip.z;
    brim.v[k * 3] = (Math.random() - 0.5) * 0.7; brim.v[k * 3 + 1] = Math.random() * 0.3; brim.v[k * 3 + 2] = (Math.random() - 0.5) * 0.7; brim.life[k] = 0.7; } }
  let any = false;
  for (let k = 0; k < brim.n; k++) { if (brim.life[k] <= 0) continue; any = true; brim.life[k] -= dt; brim.v[k * 3 + 1] -= 9.8 * dt;
    arr[k * 3] += brim.v[k * 3] * dt; arr[k * 3 + 1] += brim.v[k * 3 + 1] * dt; arr[k * 3 + 2] += brim.v[k * 3 + 2] * dt; if (brim.life[k] <= 0) arr[k * 3 + 1] = -80; }
  if (any || on || held || reelOn || jf) a.needsUpdate = true;
}
// after dark he switches on a cap-mounted headlamp: a warm lens on the front of the cap and a soft beam where he looks (no real light, so phones pay almost nothing)
const headlamp = (() => {
  const g = new THREE.Group(); g.visible = false;
  const house = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.022, 14).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.5 })); g.add(house);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.012, 16), new THREE.MeshBasicMaterial({ color: 0xfff1c4, fog: false })); lens.position.z = 0.0115; g.add(lens);
  const cg = new THREE.ConeGeometry(0.7, 3.2, 20, 1, true).translate(0, -1.6, 0).rotateX(-Math.PI / 2), cp = cg.attributes.position, col = [];
  for (let k = 0; k < cp.count; k++) { const t = Math.min(1, cp.getZ(k) / 3.2), v = Math.pow(1 - t, 1.6); col.push(v, v * 0.95, v * 0.8); }
  cg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const beam = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  beam.position.z = 0.012; beam.frustumCulled = false; g.add(beam);
  return { g, beam, lens, parented: false };
})();
// the bilge pump: in the rain it kicks on every so often and pees a thin stream out of the outlet near the stern into the lake
const bilge = (() => {
  const pts = []; for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(new V3(1.205 + 0.34 * t, 0.3 + 0.05 * t - 0.33 * t * t, -2.3)); }
  const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.009, 6, false);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xd4e6ee, transparent: true, opacity: 0, depthWrite: false })); m.visible = false; m.renderOrder = 5;
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 14), new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 0.9, roughness: 0.3 })); ring.rotation.z = Math.PI / 2; ring.position.set(1.2, 0.3, -2.3);
  if (!LAKE.salt) { boat.add(m); boat.add(ring); }
  return { m, t: -1, next: 14, splT: 0 };
})();
function updateBilge(dt) {
  if (LAKE.salt) return;
  bilge.next -= dt; if (bilge.t < 0 && bilge.next < 0 && wet.k > 0.35 && G.mode !== 'menu') { bilge.t = 0; bilge.next = 35 + Math.random() * 30; }
  if (bilge.t < 0) { bilge.m.visible = false; return; }
  bilge.t += dt; const on = Math.min(1, bilge.t / 0.4, (7 - bilge.t) / 0.8); if (bilge.t > 7) { bilge.t = -1; bilge.m.visible = false; return; }
  bilge.m.visible = true; bilge.m.material.opacity = 0.5 * on; bilge.m.scale.set(1, 1 + Math.sin(U.uTime.value * 23) * 0.03, 1 + Math.sin(U.uTime.value * 17) * 0.15);
  bilge.splT -= dt; if (bilge.splT < 0 && on > 0.5) { bilge.splT = 0.35 + Math.random() * 0.3; splash(boat.localToWorld(new V3(1.53, 0, -2.3)).setY(0), 0.04, false, false); }
}
// the shallow-water anchors on the transom: once the boat sits still while he fishes, their black spikes drive down into the bottom; they pull up when he trolls or runs
const spikes = (() => {
  const m = new THREE.MeshPhysicalMaterial({ color: 0x0c0d10, roughness: 0.35, metalness: 0.3, clearcoat: 0.6 }), list = [];
  const g = new THREE.CylinderGeometry(0.018, 0.022, 1, 10).translate(0, -0.5, 0);
  for (const sx of [-1, 1]) { const sp = new THREE.Mesh(g, m); sp.position.set(sx * 0.72, 0.2, -3.0); sp.scale.y = 0.001; sp.visible = false; if (!LAKE.salt) boat.add(sp); list.push(sp); }
  return { list, k: 0, still: 0 };
})();
function updateSpikes(dt) {
  if (LAKE.salt) return; const S = spikes, fishing = G.mode === 'aim' || G.mode === 'charge' || G.mode === 'flight' || G.mode === 'retrieve' || G.mode === 'bite' || G.mode === 'fight' || G.mode === 'catch' || G.mode === 'release' || G.mode === 'keep';
  const still = fishing && Math.abs(B.speed) < 0.05 && B.drift.length() < 0.05 && Math.hypot(I.trollX || 0, I.trollY || 0) < 0.05;
  S.still = still ? S.still + dt : 0; const tgt = S.still > 2.5 ? 1 : 0, k0 = S.k; S.k += clamp(tgt - S.k, -dt / 0.9, dt / 1.6);
  // a little splash where each spike punches in, and again as it pulls clear
  if ((k0 < 0.12) !== (S.k < 0.12) && !G.camUnder) for (const sp of S.list) splash(boat.localToWorld(sp.position.clone()).setY(0), 0.07, false, false);
  if (tgt === 0 && S.k > 0.02 && S.k < 0.98 && Math.random() < dt * 14) { const sp = S.list[Math.random() < 0.5 ? 0 : 1], p = boat.localToWorld(sp.position.clone()); const arr = brim.pts.geometry.attributes.position.array, k = brim.i++ % brim.n;
    arr[k * 3] = p.x; arr[k * 3 + 1] = Math.max(0.05, p.y - 0.25 + Math.random() * 0.2); arr[k * 3 + 2] = p.z; brim.v[k * 3] = (Math.random() - 0.5) * 0.05; brim.v[k * 3 + 1] = 0; brim.v[k * 3 + 2] = (Math.random() - 0.5) * 0.05; brim.life[k] = 0.4; brim.pts.geometry.attributes.position.needsUpdate = true; } // water running off the spikes as they come up
  for (const sp of S.list) { if (S.k < 0.002) { sp.visible = false; continue; } sp.visible = true; const wp = boat.localToWorld(sp.position.clone()), floor = heightAt(wp.x, wp.z);
    const reach = clamp(wp.y - floor, 0.3, 2.6); sp.scale.y = Math.max(0.001, reach * S.k); }
}
// rain hitting the boat: little crowns of spray popping up all over the front and rear decks
const deckRain = (() => {
  const n = 48, c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); const gr = g.createRadialGradient(16, 16, 6, 16, 16, 15); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xc8d4dc }), n);
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); m.frustumCulled = false; m.renderOrder = 6; m.count = 0;
  if (!LAKE.salt) boat.add(m);
  return { m, p: Array.from({ length: n }, () => ({ t: 9, x: 0, z: 0 })), acc: 0, mx: new THREE.Matrix4(), col: new THREE.Color() };
})();
function updateDeckRain(dt) {
  if (LAKE.salt) return; const D = deckRain, k = G.weather.rain && G.mode !== 'menu' ? wet.k : 0;
  if (k < 0.05 && D.m.count === 0) return;
  D.acc += dt * 60 * k * (G.weather.name && /Thunder|Heavy/.test(G.weather.name) ? 1.8 : 1);
  while (D.acc > 1) { D.acc -= 1; const q = D.p.find((x) => x.t > 0.3); if (!q) break; q.t = 0; q.x = (Math.random() * 2 - 1) * 0.85; q.z = Math.random() < 0.6 ? 0.7 + Math.random() * 2.0 : -2.5 + Math.random() * 0.9; }
  let n = 0; for (const q of D.p) { if (q.t > 0.3) continue; q.t += dt; const u = q.t / 0.3, sc = (0.02 + u * 0.07) * DRS;
    D.mx.makeScale(sc, 1, sc).setPosition(q.x, DRY, q.z); D.m.setMatrixAt(n, D.mx); D.col.setScalar((1 - u) * 0.8); D.m.setColorAt(n, D.col); n++; }
  D.m.count = n; D.m.instanceMatrix.needsUpdate = true; if (D.m.instanceColor) D.m.instanceColor.needsUpdate = true;
}
const limbEase = { key: '', t: 0 }; let deckK = 0;
let glassK = 0; const DECKY = 0.43, DRY = 0.437, DRS = 1;
function updateHeadlamp() {
  const hb = angler.userData.headBone; if (!hb) return;
  const h = G.clock / 60, dark = clamp((h - 19.3) / 0.9, 0, 1) + clamp((5.8 - h) / 0.8, 0, 1);
  const on = dark > 0.05 && angler.visible && !(VR && VR.active) && G.mode !== 'menu';
  // after sundown the sunglasses come off his eyes and get pushed up onto the cap
  if (hb.userData.glassUp) { glassK += ((dark > 0.25 ? 1 : 0) - glassK) * Math.min(1, 0.03 * 1.8); hb.userData.glassUp(glassK * glassK * (3 - 2 * glassK)); }
  if (!headlamp.parented) { // fix the lamp to the front of the cap once, in the head bone's own frame
    angler.updateMatrixWorld(true); const fw = new V3(Math.sin(angler.rotation.y + B.heading), 0, Math.cos(angler.rotation.y + B.heading));
    const wp = hb.getWorldPosition(new V3()).addScaledVector(fw, 0.15).addScaledVector(UP, 0.118);
    const look = new THREE.Matrix4().lookAt(wp.clone().add(fw.clone().add(new V3(0, -0.36, 0))), wp, UP); // +z of the lamp toward his line of sight, tipped down
    const wq = new THREE.Quaternion().setFromRotationMatrix(look), hq = hb.getWorldQuaternion(new THREE.Quaternion());
    hb.add(headlamp.g); headlamp.g.position.copy(hb.worldToLocal(wp.clone())); headlamp.g.quaternion.copy(hq.invert().multiply(wq)); headlamp.parented = true;
  }
  headlamp.g.visible = on; headlamp.beam.material.opacity = on ? 0.16 * Math.min(1, dark) * (G.weather && G.weather.rain ? 1.4 : 1) : 0;
}
let gaspK = 0, bowK = 0; const flop = { t: -1, next: 1.5, dur: 0.6 };
function updateRod(dt) {
  if (VR && VR.active) VR.place(G, B); // put you on the deck before the rod and line are worked out, so they never lag your hand
  // when the rain sets in he reaches up and pulls his hood over his cap, and pushes it back down once it stops
  if (angler.userData.hoodUp) {
    const want = !!G.weather.rain && wet.k > 0.12 && G.mode !== 'menu';
    if (hoodSt.pendT >= 0) { hoodSt.pendT -= dt; if (hoodSt.pendT < 0) { hoodSt.on = !hoodSt.on; angler.userData.hoodUp(hoodSt.on); } }
    else if (want !== hoodSt.on) {
      if (G.mode === 'aim' && capTug.t < 0 && !((angler.userData.walkK || 0) > 0.2)) { capTug.t = 0; hoodSt.pendT = 0.85; }
      else if (G.mode === 'drive') { hoodSt.on = want; angler.userData.hoodUp(want); }
    }
  }
  angler.userData.steer = G.mode === 'drive' ? I.steer * clamp(Math.abs(B.speed) / 10, 0, 1) : 0;
  angler.userData.speedK = G.mode === 'drive' ? clamp(Math.abs(B.speed) / 14, 0, 1) * (0.5 + 0.5 * clamp(waveState.amp * 4, 0, 1)) : 0;
  updateBrimDrips(dt); updateHeadlamp(); updateBilge(dt); updateDeckRain(dt); updateSpikes(dt); RAINK.value = wet.k; U.uRainK.value = wet.k;
  { const ud = angler.userData; if (G.mode === 'fight') ud.fightT = (ud.fightT || 0) + dt; else if (ud.fightT) { ud.winded = Math.max(ud.winded || 0, clamp((ud.fightT - 12) / 30, 0, 1)); ud.fightT = 0; }
    if (ud.winded) ud.winded = Math.max(0, ud.winded - dt / 14); }
  { const handling = G.hooked && (G.mode === 'catch' || G.mode === 'keep' || G.mode === 'release'); // hands wet from the fish, drying over a minute; wiping them on his jeans dries them fast; rain keeps them damp
    HANDWET.value = handling ? Math.min(1, HANDWET.value + dt * 3) : Math.max(0.55 * (wet.k || 0), HANDWET.value - dt * (slimeWipe.t >= 0 ? 0.45 : 1 / 50)); }
  { const gt = (G.mode === 'catch' || G.mode === 'keep') ? 1 : 0; gaspK += (gt - gaspK) * Math.min(1, dt * (gt ? 2 : 6)); setHookedGasp(gaspK);
    // held up out of the water, the fish lies quiet for a few seconds, then thrashes its tail in a short burst
    const held = G.hooked && (G.mode === 'catch' || (G.mode === 'keep' && G.keep && G.keep.stage !== 'well'));
    if (held) { flop.next -= dt; if (flop.next <= 0 && flop.t < 0) { flop.t = 0; flop.dur = rand(0.45, 0.9); flop.next = rand(2.6, 5.5); }
      if (flop.t >= 0) { flop.t += dt; const e = Math.sin(Math.PI * Math.min(1, flop.t / flop.dur)); setHookedSwim(0.05 + 0.17 * e, 6 + 12 * e); if (flop.t >= flop.dur) { flop.t = -1; setHookedSwim(0.05, 6); } }
    } else if (flop.t >= 0) { flop.t = -1; flop.next = rand(1.2, 2.5); setHookedSwim(0.05, 6); } }
  { const tk = clamp((G.mode === 'drive' ? Math.abs(B.speed) / 16 : 0) + Math.max(0, (G.wind || 0) - 6) / 24, 0, 1); FLAP.k.value += (tk - FLAP.k.value) * Math.min(1, dt * 1.5); FLAP.ph.value += dt * (1 + FLAP.k.value * 1.4); FLAP.swing.value += (Math.sin(angler.userData.walkPh || 0) * (angler.userData.walkK || 0) - FLAP.swing.value) * Math.min(1, dt * 8); }
  if (slimeWipe.last !== G.mode) { if (G.mode === 'aim') slimeWipe.pend = slimeWipe.last === 'release' || slimeWipe.last === 'keep' || slimeWipe.last === 'catch'; else slimeWipe.pend = false; slimeWipe.last = G.mode; }
  const aw = bowWorld();
  const face = angler.rotation.y + B.heading;
  const dir = new V3(Math.sin(face), 0, Math.cos(face)), right = new V3(dir.z, 0, -dir.x);
  if (angler.userData.pose) {
    let look = null;
    if ((G.mode === 'fight' || G.mode === 'release' || G.mode === 'keep') && G.hooked) look = G.hooked.pos;
    // holding up a catch: he looks the fish over, then up at you with it, then back down at it
    else if (G.mode === 'catch' && G.hooked) { const ct = (G.catchT || 0) % 6; look = ct > 1.6 && ct < 3.8 && !(VR && VR.active) ? camera.getWorldPosition(new V3()) : G.hooked.pos; } else if (L.state === 'water' || L.state === 'flight') look = L.pos;
    else if (G.mode === 'aim' || G.mode === 'charge') look = rodTip.clone().addScaledVector(dir, 18).setY(0);
    // every so often he glances down at the bow graph to check depth and fish, then back out to the water
    const bs = boat.userData.bowScreen;
    if (bs && (G.mode === 'aim' || G.mode === 'retrieve') && !G.F) {
      if (graphGlance.t < 0) { graphGlance.next -= dt; if (graphGlance.next < 0) { graphGlance.t = 0; graphGlance.next = 12 + Math.random() * 14; } }
      else { graphGlance.t += dt; if (graphGlance.t < 1.3) look = bs.getWorldPosition(new V3()); else graphGlance.t = -1; }
    } else graphGlance.t = -1;
    // when rain is falling or the wind is up he keeps an eye on the weather: a look up at the sky upwind every so often
    if ((G.mode === 'aim' || G.mode === 'retrieve') && !G.F && graphGlance.t < 0 && ((G.weather && G.weather.rain) || (G.wind || 0) > 11)) {
      if (skyGlance.t < 0) { skyGlance.next -= dt; if (skyGlance.next < 0) { skyGlance.t = 0; skyGlance.next = 16 + Math.random() * 20; } }
      else { skyGlance.t += dt; if (skyGlance.t < 1.8) { const hp = angler.getWorldPosition(new V3()); look = hp.add(new V3(Math.cos(1.1) * -30, 26, Math.sin(1.1) * -30)); } else skyGlance.t = -1; }
    } else skyGlance.t = -1;
    // a big fish crashing the surface nearby: a beat to react, then his head whips round to the rings and stays there a couple of seconds
    if (riseLook.t >= 0) { riseLook.t += dt; if (riseLook.t > 2.6 || !(G.mode === 'aim' || G.mode === 'retrieve' || G.mode === 'charge') || G.F) riseLook.t = -1; else if (riseLook.t > 0.28) look = riseLook.pos; }
    if (L.fly) look = L.pos.clone(); // eyes on the lure as it comes flying back at him
    if (dragChk.t > 0.15 && dragChk.t < 1.6) look = rodBase.clone().addScaledVector(right, 0.08); // eyes down on the reel while he sets it
    angler.userData.snapLook = riseLook.t > 0.28;
    angler.userData.look = look;
    angler.userData.castKind = G.castKind;
    angler.userData.tension = G.mode === 'fight' && G.F ? clamp(G.F.Td / Math.max(1, G.drag), 0, 1.4) : 0;
    angler.userData.rodSide = G.mode === 'fight' ? I.steer : 0;
    angler.userData.pose(G.mode, G.power || 0, dt);
    const pd = boat.userData.pedal, rel = ((angler.rotation.y % 6.283) + 9.425) % 6.283 - 3.1416; // facing relative to the bow
    if (pd && angler.userData.footOn && (G.pedalK || 0) > 0.01 && Math.abs(rel) < 1.3) angler.userData.footOn('l', pd.localToWorld(new V3(0.0, 0.1, 0)), G.pedalK * (Math.abs(rel) < 0.6 ? 1 : 1 - (Math.abs(rel) - 0.6) / 0.7));
    angler.userData.handR.getWorldPosition(rodBase);
  }
  else { boat.userData.handR.getWorldPosition(rodBase); rodBase.addScaledVector(dir, -0.12).addScaledVector(UP, -0.05); }
  let pitch = 0.85, yawOff = 0, bend = 0, lineDir = new V3(0, -1, 0);
  if (G.mode === 'charge') pitch = 0.85 + G.power * 1.2;
  if (G.mode === 'retrieve' || G.mode === 'bite') { pitch = 0.45 - clamp(I.rodY || 0, -0.5, 1) * 0.32; yawOff = -(I.rodX || 0) * 0.5; } // the rod follows the left stick
  // reeling a crankbait, spinnerbait or other wobbling lure, the rod tip throbs with its beat
  if (G.mode === 'retrieve' && I.primary && L.state === 'water') { const lu = LURES[G.lure]; if (lu && lu.action === 'steady') { const tt = U.uTime.value, nz = lu.noise || 0.5; bend += (0.03 + 0.05 * nz) * (0.6 + 0.4 * Math.sin(tt * 41)); pitch += Math.sin(tt * 37) * 0.007 * nz; } }
  // hung up on a stump or rock: reeling loads the rod right over against it, the tip trembling with the strain, and he leans back on it
  if (G.mode === 'retrieve' && L.snagged && L.state === 'water') { const k = I.primary ? 0.5 + 0.35 * clamp((L.snagT || 0) / 2.5, 0, 1) : 0.2; bend = Math.max(bend, k); pitch += (I.primary ? 0.28 : 0.08) + Math.sin(U.uTime.value * 31) * 0.012 * k; angler.userData.snagPull = I.primary ? k : 0; } else angler.userData.snagPull = 0;
  if (G.mode === 'bite') pitch -= 0.18 * clamp((G.biteT || 0) * 3, 0, 1); // he drops the rod tip toward the fish, giving it a beat before he sets
  if (G.mode === 'fight') { pitch = 1.0 + (G.F && G.F.pumpK ? G.F.pumpK * 0.5 : 0); yawOff = -I.steer * 0.7; bend = clamp(G.F ? G.F.Td / G.line : 0, 0, 1) * 1.2 + 0.1 + (G.F ? Math.min(0.35, G.F.shock / Math.max(1, G.F.power) * 0.6) * Math.sin(U.uTime.value * 38) : 0); }
  // when the fish jumps he bows to it: rod tip dropped toward the water and a lean forward, so the fish can't throw the hook against a tight line
  { const F = G.F, bt = G.mode === 'fight' && F && F.jumpT >= 0 ? Math.sin(Math.PI * Math.min(1, F.jumpT / Math.max(0.3, F.jumpDur || 1))) : 0;
    bowK += (bt - bowK) * Math.min(1, dt * 9); if (bowK > 0.01) pitch -= 0.85 * bowK; angler.userData.bow = bowK; }
  if (G.mode === 'drive') pitch = 1.2;
  if (rodRecoil.t >= 0 && rodRecoil.t < 0.4) pitch += rodRecoil.a * 0.55 * (1 - rodRecoil.t / 0.4); // the tip flies up as the load lets go
  rodKick *= Math.exp(-dt * 6);
  rodPitch += (pitch + rodKick - rodPitch) * Math.min(1, dt * (G.mode === 'flight' ? 20 : 8));
  rodYaw += (yawOff - rodYaw) * Math.min(1, dt * 5);
  const d0 = dir.clone().applyAxisAngle(UP, rodYaw).multiplyScalar(Math.cos(rodPitch)).addScaledVector(UP, Math.sin(rodPitch)).normalize();
  if (G.mode === 'keep') keepFishPose();
  if ((G.mode === 'catch' || (G.mode === 'keep' && G.keep && !G.keep.gone) || (G.mode === 'release' && G.rel && !G.rel.gone)) && G.hooked && G.hooked.lm <= 1.3 && angler.userData.holdFish) {
    const f = G.hooked, fw = new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw));
    // lifting: the other hand cradles the belly; in the water it steadies him along the back, near the tail
    const belly = G.mode === 'release' && G.rel && G.rel.t > 0.8
      ? f.pos.clone().addScaledVector(fw, -f.lm * 0.14).addScaledVector(UP, f.lm * 0.09).addScaledVector(angler.getWorldPosition(new V3()).sub(f.pos).setY(0).normalize(), 0.03)
      : f.pos.clone().addScaledVector(fw, -f.lm * 0.12).addScaledVector(UP, -f.lm * 0.125).addScaledVector(angler.getWorldPosition(new V3()).sub(f.pos).setY(0).normalize(), 0.05);
    angler.userData.holdFish(f.pos.clone().addScaledVector(fw, f.lm * 0.42).addScaledVector(UP, f.lm * 0.02), belly);
  } else if (G.mode === 'keep' && (angler.userData.hangHands || angler.userData.driveHands)) {
    // hands back down at his sides once the fish is in the well, hanging from his shoulders and swinging with his stride
    const sw = Math.sin((angler.userData.walkPh || 0)) * 0.11 * (angler.userData.walkK || 0);
    if (angler.userData.hangHands) angler.userData.hangHands(sw);
    else angler.userData.driveHands(angler.localToWorld(new V3(-0.24, 0.86, 0.06 + sw)), angler.localToWorld(new V3(0.24, 0.86, 0.06 - sw)));
} else if (G.mode === 'drive' && angler.userData.driveHands && boat.userData.wheel && !((angler.userData.walkK || 0) > 0.3) && !(angler.userData.walk && angler.userData.walk.path.length && !(VR && VR.active))) {
    // the wheel may be merged into the hull, so place the grips from its own transform inside the boat
    const wh = boat.userData.wheel; wheelTurn += (-I.steer * 1.4 - wheelTurn) * Math.min(1, dt * 6);
    const wm = new THREE.Matrix4().compose(wh.position, new THREE.Quaternion().setFromEuler(new THREE.Euler(wh.rotation.x, wh.rotation.y, wheelTurn)), wh.scale).premultiply(boat.matrixWorld);
    const gl = new V3(0.09, 0.09, 0.02).applyMatrix4(wm), hb2 = angler.userData.headBone;
    // running flat out, every so often he lets go with his left hand and holds his cap down on his head so the wind can't take it
    if (hb2 && Math.abs(B.speed) > 9) { capHold.next -= dt; if (capHold.next < 0 && capHold.t < 0) { capHold.t = 0; capHold.next = 18 + Math.random() * 22; } }
    if (capHold.t >= 0) { capHold.t += dt; const u = capHold.t / 2.4; if (u >= 1 || Math.abs(B.speed) < 5) capHold.t = -1;
      else { const w = Math.min(1, u / 0.25, (1 - u) / 0.25), e = w * w * (3 - 2 * w), fw = new V3(Math.sin(angler.rotation.y + B.heading), 0, Math.cos(angler.rotation.y + B.heading));
        const top = hb2.getWorldPosition(new V3()).addScaledVector(fw, 0.03).addScaledVector(UP, 0.105).addScaledVector(new V3(fw.z, 0, -fw.x), 0.085); gl.lerp(top, e); } }
    angler.userData.driveHands(gl, new V3(-0.09, 0.09, 0.02).applyMatrix4(wm));
  } else if (G.mode === 'drive' && angler.userData.hangHands) {
    // walking to or from the console with the rod stowed: empty hands swing at his sides instead of gripping a rod that isn't there
    angler.userData.hangHands(Math.sin((angler.userData.walkPh || 0)) * 0.11 * (angler.userData.walkK || 0));
  } else if (angler.userData.leftHand) { if (G.mode === 'charge' || G.mode === 'flight') {
    // two-handed overhead cast: the left hand rides the butt of the rod through the load and the snap forward, then lets go and drops to his side
    const butt = rodBase.clone().addScaledVector(d0, -0.2), rest0 = bowWorld().add(new V3(0, 0.95, 0)).addScaledVector(dir, 0.25).addScaledVector(right, -0.1);
    const ft = G.mode === 'flight' && L.flight ? L.flight.t : 0, k = G.mode === 'charge' ? 1 : clamp(1 - (ft - 0.25) / 0.3, 0, 1);
    angler.userData.leftHand(rest0.lerp(butt, k * k * (3 - 2 * k)));
  } else {
    // left hand on the reel: turns the handle in little circles while reeling
    // waiting at the bow he now and then gives the handle a turn or two out of habit, taking up slack
    if (G.mode === 'aim' && idleCrank.t < 0 && capTug.t < 0 && browWipe.t < 0 && dragChk.t < 0 && !((angler.userData.walkK || 0) > 0.2)) { idleCrank.next -= dt; if (idleCrank.next < 0) { idleCrank.t = 0; idleCrank.next = 14 + Math.random() * 18; } }
    if (idleCrank.t >= 0) { idleCrank.t += dt; if (idleCrank.t > 1.3 || G.mode !== 'aim') idleCrank.t = -1; }
    if (idleCrank.engage > 0) idleCrank.engage -= dt;
    const cranking = ((G.mode === 'retrieve' || G.mode === 'fight') && I.primary) || idleCrank.t >= 0 || idleCrank.engage > 0;
    crankA += cranking ? dt * (6 + REEL[G.reel - 1] * 9) : 0; crankK += ((cranking ? 1 : 0) - crankK) * Math.min(1, dt * 8);
    const ax2 = new V3().crossVectors(d0, right).normalize();
    const reelT = rodBase.clone().addScaledVector(d0, 0.1).addScaledVector(UP, -0.03).addScaledVector(right, 0.05 * crankK).addScaledVector(ax2, Math.sin(crankA) * 0.045 * crankK).addScaledVector(d0, Math.cos(crankA) * 0.045 * crankK);
    // now and then, while he waits to cast, he reaches up and tugs the brim of his cap down against the glare
    const hb = angler.userData.headBone;
    if (G.mode === 'aim' && hb && !((angler.userData.walkK || 0) > 0.2)) { capTug.next -= dt; if (capTug.next < 0 && capTug.t < 0) { capTug.t = 0; capTug.next = 25 + Math.random() * 25; } }
    if (capTug.t >= 0) {
      capTug.t += dt; const w = G.mode === 'aim' ? Math.sin(Math.min(1, capTug.t / 1.9) * Math.PI) : 0; if (capTug.t > 1.9 || G.mode !== 'aim') capTug.t = -1;
      const hp = hb.getWorldPosition(new V3()), fw = new V3(Math.sin(angler.rotation.y + B.heading), 0, Math.cos(angler.rotation.y + B.heading));
      const brim = hp.addScaledVector(fw, 0.15).addScaledVector(UP, 0.07 - Math.max(0, Math.sin(capTug.t * 7)) * 0.015 * w);
      reelT.lerp(brim, w * w * (3 - 2 * w));
    }
    // after losing one: thumb and fingers on the star drag beside the handle, turning it a couple of clicks
    if (dragChk.wait >= 0) { dragChk.wait -= dt; if (G.mode !== 'aim' && G.mode !== 'retrieve') dragChk.wait = -1; else if (dragChk.wait < 0) dragChk.t = 0; }
    if (dragChk.t >= 0) { dragChk.t += dt; const u = dragChk.t / 1.8; if (u >= 1 || (G.mode !== 'aim' && G.mode !== 'retrieve') || capTug.t >= 0) dragChk.t = -1;
      else { const w = Math.min(1, u / 0.22, (1 - u) / 0.22), e = w * w * (3 - 2 * w), tw = Math.max(0, Math.sin(dragChk.t * 9)) * 0.018 * (u > 0.25 && u < 0.8 ? 1 : 0);
        const star = rodBase.clone().addScaledVector(d0, 0.07).addScaledVector(right, 0.075).addScaledVector(UP, -0.015 + tw).addScaledVector(d0, tw * 0.6); reelT.lerp(star, e); } }
    // on a hot, bright middle of the day he sometimes drags the back of his wrist across his brow under the cap
    const hot = !G.weather.rain && (G.weather.cloud || 0) < 0.5 && G.clock / 60 > 11 && G.clock / 60 < 17;
    if (G.mode === 'aim' && hb && hot && capTug.t < 0 && !((angler.userData.walkK || 0) > 0.2)) { browWipe.next -= dt; if (browWipe.next < 0 && browWipe.t < 0) { browWipe.t = 0; browWipe.next = 35 + Math.random() * 30; } }
    if (browWipe.t >= 0) {
      browWipe.t += dt; const u = browWipe.t / 1.7; if (u >= 1 || G.mode !== 'aim') browWipe.t = -1;
      else { const w = Math.min(1, u / 0.28, (1 - u) / 0.25), e = w * w * (3 - 2 * w), fw = new V3(Math.sin(angler.rotation.y + B.heading), 0, Math.cos(angler.rotation.y + B.heading)), lf = new V3(fw.z, 0, -fw.x);
        const sweep = Math.sin(Math.min(1, Math.max(0, (u - 0.25) / 0.5)) * Math.PI) * 0.09; // across the forehead from his left temple toward the middle
        const brow = hb.getWorldPosition(new V3()).addScaledVector(fw, 0.13).addScaledVector(UP, 0.07).addScaledVector(lf, 0.07 - sweep);
        reelT.lerp(brow, e); } }
    // after he lets a fish go or drops it in the livewell, he wipes the slime off his hand on the front of his jeans
    if (slimeWipe.pend && G.mode === 'aim' && (angler.userData.walkK || 0) < 0.15) { slimeWipe.pend = false; slimeWipe.t = 0; } // once he is back on his feet at the bow
    const tl = angler.userData.thighL, cl = angler.userData.calfL;
    if (slimeWipe.t >= 0 && tl && cl) {
      slimeWipe.t += dt; const u = slimeWipe.t / 1.9;
      if (u >= 1 || G.mode !== 'aim' || (angler.userData.walkK || 0) > 0.2) slimeWipe.t = -1;
      else {
        const w = Math.sin(Math.PI * Math.min(1, u * 1.25)) ** 0.7 * (u < 0.8 ? 1 : 1 - (u - 0.8) / 0.2);
        const fw = new V3(Math.sin(angler.rotation.y + B.heading), 0, Math.cos(angler.rotation.y + B.heading));
        const thigh = tl.getWorldPosition(new V3()).lerp(cl.getWorldPosition(new V3()), 0.42 + Math.sin(slimeWipe.t * 11) * 0.09).addScaledVector(fw, 0.11);
        reelT.lerp(thigh, Math.max(0, Math.min(1, w)));
      }
    }
    angler.userData.leftHand(reelT);
  } }
  // a change of hold eases the arms and legs over about a quarter second rather than snapping in one frame
  if (angler.userData.limbEase) {
    const AWh = angler.userData.walk, hk = G.mode + (G.mode === 'drive' && AWh && !AWh.path.length && (angler.userData.walkK || 0) < 0.3 ? 'w' : '') + (G.keep && G.keep.gone ? 'g' : '') + (G.rel && G.rel.gone ? 'g' : '');
    if (hk !== limbEase.key) { if (limbEase.key && !(VR && VR.active) && G.mode !== 'menu') limbEase.t = 0.55; limbEase.key = hk; }
    if (limbEase.t > 0) { limbEase.t -= dt; angler.userData.limbEase(Math.min(1, dt * 7)); angler.updateMatrixWorld(true); if (angler.userData.handR && G.mode !== 'drive') angler.userData.handR.getWorldPosition(rodBase); }
    else angler.userData.limbEase(1);
  }
  const castFlex = G.mode === 'flight' && L.flight && !L.flight.feather && L.flight.t < 0.55;
  if (castFlex) {
    // the rod loads deep against the throw, then whips past straight and shivers back and forth before settling
    const ft = L.flight.t, pw = 0.4 + (L.flight.p || 0.5) * 0.6;
    if (ft < 0.1) { lineDir = dir.clone().negate().add(new V3(0, -0.3, 0)).addScaledVector(right, -0.7).normalize(); bend = Math.max(bend, 0.75 * pw); }
    else { const w = Math.cos((ft - 0.1) * 30), amp = 0.6 * pw * Math.exp(-(ft - 0.1) * 6); lineDir = (w > 0 ? dir.clone().add(new V3(0, -0.5, 0)).addScaledVector(right, 0.6) : dir.clone().negate().add(new V3(0, -0.2, 0)).addScaledVector(right, -0.6)).normalize(); bend = Math.max(bend, amp * Math.abs(w)); }
  }
  // the fish comes off a loaded rod: it springs back up past straight, whips over his shoulder and shivers back and forth before going still
  else if (rodRecoil.t >= 0 && rodRecoil.t < 1.1) { const rt = rodRecoil.t, w = -Math.sin(rt * 22), amp = rodRecoil.a * Math.exp(-rt * 4.5);
    lineDir = (w > 0 ? dir.clone().add(new V3(0, -0.6, 0)) : dir.clone().negate().add(new V3(0, -0.15, 0))).normalize(); bend = Math.max(bend, amp * Math.abs(w)); }
  else if (G.mode === 'charge') { lineDir = dir.clone().negate().add(new V3(0, -0.45, 0)).addScaledVector(right, -0.75).normalize(); bend = Math.max(bend, 0.08 + G.power * 0.32); }
  if (L.state !== 'rod' && !castFlex) { lineDir = L.pos.clone().sub(rodBase).normalize(); if (G.mode === 'retrieve' && I.primary) bend = Math.max(bend, 0.12); if (G.mode === 'bite') bend = 0.5; }
  const vis = G.mode !== 'drive' && G.mode !== 'menu' && !(G.mode === 'catch' && !(G.hooked && G.hooked.mesh)) && G.mode !== 'release' && G.mode !== 'keep';
  if (VR && VR.active && vis) { // the rod is in your right hand
    const vb = new V3(), vd = new V3();
    if (VR.rodPose(vb, vd)) { rodBase.copy(vb); d0.copy(vd); }
  }
  if (rodRecoil.t >= 0) { rodRecoil.t += dt; if (rodRecoil.t > 1.1) rodRecoil.t = -1; }
  rodRecoil.last = G.mode === 'fight' ? bend : rodRecoil.last * 0.9;
  const spinning = ((G.mode === 'retrieve' || G.mode === 'fight') && I.primary) || idleCrank.t >= 0 || idleCrank.engage > 0 ? REEL[G.reel - 1] * dt * 22 : 0;
  rodTip.copy(rod.pose(rodBase, (i, n) => { const s = (i + 0.5) / n; return tmpA.copy(d0).lerp(lineDir, clamp(bend * s * s, 0, 0.95)).normalize(); }, vis, spinning));
  // running between spots the rod doesn't vanish: it lies strapped down along the front deck, tip forward, the lure hooked in the keeper
  // laying it down and picking it back up, it swings between his hand and the deck instead of jumping there
  const deckOn = G.mode === 'drive' || G.mode === 'keep' || G.mode === 'release'; // and while both hands are busy with a fish he sets it down there too
  deckK += ((deckOn && !LAKE.salt && !(VR && VR.active) ? 1 : 0) - deckK) * Math.min(1, dt * 2.8); if (LAKE.salt || (VR && VR.active)) deckK = 0;
  if (deckK > 0.01 && (deckOn || (vis && (G.mode === 'aim' || G.mode === 'catch')))) { boat.updateMatrixWorld(); const db = boat.localToWorld(new V3(-0.78, DECKY, -0.15)), dd = boat.localToWorld(new V3(-0.7, DECKY, 2.0)).sub(db).normalize();
    const e = deckK > 0.99 ? 1 : deckK * deckK * (3 - 2 * deckK), b2 = e < 1 ? rodBase.clone().lerp(db, e) : db, d2 = e < 1 ? d0.clone().lerp(dd, e).normalize() : dd;
    rodTip.copy(rod.pose(b2, () => d2, true, 0)); }

  // line
  const a = lineGeo.attributes.position.array;
  const end = L.pos;
  const dist = rodTip.distanceTo(end);
  let sag = 0;
  if (L.state === 'flight') sag = dist * 0.03;
  else if (L.state === 'water') sag = G.F ? (G.F.slack ? dist * 0.12 : (1 - clamp(G.F.Td / G.line, 0, 1)) * dist * 0.04) : (I.primary ? dist * 0.02 : dist * 0.07);
  const ctrl = tmpB.copy(rodTip).lerp(end, 0.5); ctrl.y -= sag;
  // a slack line bellies out downwind, and shivers a little in the gusts
  { const wb = sag * clamp((G.wind || 0) / 14, 0, 1.2) * 0.9 * (1 + Math.sin(U.uTime.value * 6.3) * 0.08); ctrl.x += Math.cos(1.1) * wb; ctrl.z += Math.sin(1.1) * wb; }
  // a big fish tearing off against the drag: the tight line hums, a fast fine shiver along its middle
  if (G.F && G.mode === 'fight') { const tn = clamp(G.F.Td / Math.max(1, G.line), 0, 1.2), hum = Math.max(0, tn - 0.55) * 0.05 * Math.min(1, dist / 6);
    if (hum > 0) { const tt = U.uTime.value, dx = end.x - rodTip.x, dz = end.z - rodTip.z, dl = Math.hypot(dx, dz) || 1; ctrl.x += (-dz / dl) * Math.sin(tt * 71) * hum; ctrl.z += (dx / dl) * Math.sin(tt * 71) * hum; ctrl.y += Math.sin(tt * 53) * hum * 0.6; } }
  for (let i = 0; i < LINE_PTS; i++) {
    const t = i / (LINE_PTS - 1), u = 1 - t;
    a[i * 3] = u * u * rodTip.x + 2 * u * t * ctrl.x + t * t * end.x;
    a[i * 3 + 1] = Math.max(u * u * rodTip.y + 2 * u * t * ctrl.y + t * t * end.y, L.state === 'water' ? Math.min(end.y, -0.0) + (end.y - 0) * 0 : -99);
    a[i * 3 + 2] = u * u * rodTip.z + 2 * u * t * ctrl.z + t * t * end.z;
    if (L.state === 'water') a[i * 3 + 1] = Math.max(a[i * 3 + 1], end.y + (a[i * 3 + 1] - end.y) * 1);
  }
  lineMesh.visible = vis;
  if (vis) buildLineRibbon();
}

// ---------- camera ----------
const camPos = new V3(), camLook = new V3();
let camInit = false;
function updateCamera(dt) {
  if (VR && VR.active) { G.camUnder = false; return; } // in VR the headset is the camera
  if (G.closeup) { G.camUnder = camera.position.y < 0; return; }
  const t = U.uTime.value;
  const aw = bowWorld();
  let pos = new V3(), look = new V3(), k = 5;
  const fwd = new V3(Math.sin(B.heading), 0, Math.cos(B.heading));
  const anglerCam = (target) => {
    let d = target.clone().sub(aw).setY(0); const hd = d.length();
    if (hd < 6) d.lerp(aimDir().multiplyScalar(6), 1 - hd / 6); // straight-down lines (bottom fishing): keep the view on the water
    d.normalize(); const r = new V3(d.z, 0, -d.x);
    pos.copy(aw).addScaledVector(d, -3.2).addScaledVector(UP, 2.3).addScaledVector(r, -0.7);
    look.copy(target); if (hd < 6 || look.y < -3) { look.copy(aw).addScaledVector(d, Math.max(6, hd)); look.y = Math.max(target.y, -1.5); }
  };
  const m = G.mode;
  const rc = G.relCam;
  if (rc) { rc.t += dt; if ((m !== 'aim' && m !== 'release') || rc.t > rc.dur || (m === 'aim' && rc.f.state !== 'released' && rc.f.state !== 'kept')) G.relCam = null; }
  if (G.relCam) {
    // a close look over the side as he lets the fish go and it kicks away (or drops into the livewell)
    const f = rc.f, sd = G.rel ? new V3(Math.sin(B.heading + G.rel.side * Math.PI / 2), 0, Math.cos(B.heading + G.rel.side * Math.PI / 2)) : f.relDir ? f.relDir.clone() : new V3(f.pos.x - B.pos.x, 0, f.pos.z - B.pos.z).normalize(), r = new V3(sd.z, 0, -sd.x);
    const anc = B.pos.clone().addScaledVector(sd, 0.7); anc.lerp(new V3(f.pos.x, B.pos.y, f.pos.z), clamp((rc.t - 0.9) * 0.35, 0, 0.55));
    pos.copy(anc).addScaledVector(r, 2.3).addScaledVector(UP, 1.7);
    look.copy(f.pos); look.y = Math.max(look.y, waveHeight(f.pos.x, f.pos.z, t) - 0.5); k = 5;
  } else if (m === 'menu') {
    const a = t * 0.05;
    pos.set(B.pos.x + Math.cos(a) * 16, 3.5 + Math.sin(t * 0.2) * 0.5, B.pos.z + Math.sin(a) * 16); look.copy(B.pos).add(new V3(0, 1, 0)); k = 2;
  } else if (m === 'drive') {
    const back = fwd.clone().applyAxisAngle(UP, G.camYawOff);
    pos.copy(B.pos).addScaledVector(back, -10).addScaledVector(UP, 3.8); look.copy(B.pos).addScaledVector(back, 6).addScaledVector(UP, 1); k = 4;
  } else if (m === 'aim' || m === 'charge') {
    const d = aimDir(), r = new V3(d.z, 0, -d.x);
    pos.copy(aw).addScaledVector(d, -3.4).addScaledVector(UP, 2.2).addScaledVector(r, -0.8);
    look.copy(aw).addScaledVector(d, 22).addScaledVector(UP, -1.5); k = 6;
  } else if (m === 'flight') {
    const d = aimDir(); pos.copy(L.pos).addScaledVector(d, -7).addScaledVector(UP, 3.5); look.copy(L.pos); k = 3;
  } else if (m === 'retrieve' || m === 'bite') {
    if (G.camView === 'under') {
      const tb = new V3(rodTip.x - L.pos.x, 0, rodTip.z - L.pos.z).normalize();
      const side = new V3(tb.z, 0, -tb.x);
      pos.copy(L.pos).addScaledVector(tb, 0.95).addScaledVector(side, 0.25).addScaledVector(UP, 0.18);
      const surf = waveHeight(pos.x, pos.z, t);
      pos.y = Math.min(pos.y, surf - 0.25); pos.y = Math.max(pos.y, heightAt(pos.x, pos.z) + 0.15);
      look.copy(L.pos).addScaledVector(tb, -0.5); k = 9;
    } else anglerCam(L.pos);
  } else if (m === 'fight' && G.hooked) {
    const f = G.hooked;
    if (G.camView === 'under' && G.F.jumpT < 0) {
      const tb = new V3(rodTip.x - f.pos.x, 0, rodTip.z - f.pos.z).normalize(), side = new V3(tb.z, 0, -tb.x);
      pos.copy(f.pos).addScaledVector(tb, 1.3 + f.lm * 2).addScaledVector(side, 0.5).addScaledVector(UP, 0.3);
      const surf = waveHeight(pos.x, pos.z, t);
      pos.y = Math.min(pos.y, surf - 0.25); pos.y = Math.max(pos.y, heightAt(pos.x, pos.z) + 0.2);
      look.copy(f.pos); k = 6;
    } else anglerCam(f.pos);
  } else if (m === 'keep' && G.keep) {
    // follow him back to the livewell from beside the boat, then a closer look over the well
    const bf = new V3(Math.sin(B.heading), 0, Math.cos(B.heading)), bs = new V3(bf.z, 0, -bf.x), ap = angler.getWorldPosition(new V3());
    const wl = boat.userData.well, wp = boat.localToWorld(new V3(wl.cx, 0.4, wl.cz)), atWell = G.keep.stage === 'well' ? 1 : 0;
    const fp = ap.clone().lerp(wp, 0.5 * atWell);
    pos.copy(fp).addScaledVector(bs, 2.6 - atWell * 0.7).addScaledVector(bf, 1.4 - atWell * 0.2).addScaledVector(UP, 1.9 - atWell * 0.3);
    look.copy(fp).addScaledVector(UP, 0.75 - atWell * 0.45); k = 3.5;
} else if (m === 'catch' && G.hooked) {
    const d = new V3(Math.sin(angler.rotation.y + B.heading), 0, Math.cos(angler.rotation.y + B.heading));
    const r = new V3(d.z, 0, -d.x);
    const f = G.hooked;
    if (f.lm > 1.3) { // too big to lift: boatside shot, fish lying at the surface beside the boat
      const bf = new V3(Math.sin(B.heading), 0, Math.cos(B.heading)), bs = new V3(bf.z, 0, -bf.x);
      f.pos.copy(B.pos).addScaledVector(bs, 1.7 + f.lm * 0.12).addScaledVector(bf, -0.4); f.pos.y = waveHeight(f.pos.x, f.pos.z, t) + f.lm * 0.03;
      f.yaw = B.heading + Math.PI + Math.sin(t * 0.7) * 0.05; f.pitch = 0; f.syncMesh(); f.mesh.visible = true;
      pos.copy(f.pos).addScaledVector(bs, 2.2 + f.lm * 0.9).addScaledVector(bf, -0.6).addScaledVector(UP, 1.1 + f.lm * 0.25); look.copy(f.pos).addScaledVector(bs, -0.8).addScaledVector(UP, 0.2); k = 4;
    } else {
    // he reaches down, lips the fish and swings it up out of the water for the photo
    const hk = clamp((G.catchT || 9) / 0.75, 0, 1), he = hk * hk * (3 - 2 * hk);
    f.pos.copy(aw).addScaledVector(UP, 1.35).addScaledVector(d, 0.42 + f.lm * 0.1); // held in close for the photo, head lifted a touch
    if (hk < 1 && G.landFrom) { f.pos.lerpVectors(G.landFrom, f.pos.clone(), he); f.pos.y += Math.sin(hk * Math.PI) * 0.35; }
    f.yaw = Math.atan2(-r.x, -r.z) + Math.sin(t * 0.8) * 0.15 + Math.sin(t * 17) * 0.35 * (1 - hk); f.pitch = Math.sin(t * 13) * 0.25 * (1 - hk) - 0.12 * he + Math.sin(t * 0.6) * 0.03 * he; f.syncMesh(); f.mesh.visible = true;
    if (hk < 1 && G.catchT < 0.05) splash(G.landFrom, 0.5 + f.lm * 0.4);
    pos.copy(f.pos).addScaledVector(d, 0.3 + f.lm * 0.85).addScaledVector(r, 0.12).addScaledVector(UP, -0.02); look.copy(f.pos).addScaledVector(UP, 0.03); k = 4;
    }
  } else { pos.copy(camPos); look.copy(camLook); }
  if (!camInit) { camPos.copy(pos); camLook.copy(look); camInit = true; }
  const a = 1 - Math.exp(-dt * k);
  // avoid lerping through the surface when swapping views
  const crossing = (camPos.y < 0) !== (pos.y < 0) && camPos.distanceTo(pos) > 4;
  if (crossing) { camPos.copy(pos); camLook.copy(look); }
  camPos.lerp(pos, a); camLook.lerp(look, Math.min(1, a * 1.5));
  if (camPos.y > 0) camPos.y = Math.max(camPos.y, heightAt(camPos.x, camPos.z) + 1.2, 0.4);
  camera.position.copy(camPos); camera.lookAt(camLook);
  // a short, decaying shake on the hook-set, big jumps and bumps
  if (G.shake > 0.002) {
    const tt = U.uTime.value * 31, k = G.shake * 0.12;
    camera.position.x += Math.sin(tt) * k; camera.position.y += Math.sin(tt * 1.37 + 1) * k * 0.7;
    camera.rotation.z += Math.sin(tt * 0.83 + 2) * G.shake * 0.02;
    G.shake *= Math.exp(-dt * 5);
  } else G.shake = 0;
  // a quick zoom punch when the hook goes in
  const fov = 60 - G.kick * 7;
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  G.kick = G.kick > 0.01 ? G.kick * Math.exp(-dt * 4) : 0;
  G.camUnder = camera.position.y < waveHeight(camera.position.x, camera.position.z, t) - 0.02;
}

// ---------- sonar + map ----------
const sonar = $('sonar'), sctx = sonar.getContext('2d');
const sonarTex = new THREE.CanvasTexture(sonar); sonarTex.colorSpace = THREE.SRGBColorSpace; boat.userData.screen.material.map = sonarTex; boat.userData.screen.material.needsUpdate = true; if (boat.userData.bowScreen) { boat.userData.bowScreen.material.map = sonarTex; boat.userData.bowScreen.material.needsUpdate = true; }
let sonarT = 0;
let sonarScaleKey = '', fishAlarmT = 0;
function updateSonar(dt) {
  sonarT += dt; if (sonarT < 0.05) return; sonarT = 0;
  const W = sonar.width, H = sonar.height;
  sctx.drawImage(sonar, -1, 0);
  const depth = Math.max(0.3, -heightAt(B.pos.x, B.pos.z));
  const ft = depth * 3.281, range = Math.max(10, Math.ceil((ft + 6) / 10) * 10);
  const yb = ft / range * H;
  // depth scale down the right edge, redrawn only when the range or the screen size changes
  const sk = range + ':' + sonar.clientHeight;
  if (sk !== sonarScaleKey) { sonarScaleKey = sk; try { const el = $('sonScale'), is = el.querySelectorAll('i'); el.style.height = sonar.clientHeight + 'px'; is[1].textContent = range / 2; is[2].textContent = range + ' ft'; } catch (e) { } }
  const g = sctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0b2c4a'); g.addColorStop(1, '#03101e');
  sctx.fillStyle = g; sctx.fillRect(W - 1, 0, 1, H);
  sctx.fillStyle = '#7fb0d8'; sctx.fillRect(W - 1, 0, 1, 2);
  const h = habitatAt(B.pos.x, B.pos.z);
  if (h.weed > 0.3) { sctx.fillStyle = '#3fbf4a'; const wh = (depth * (0.3 + h.weed * 0.4)) * 3.281 / range * H; for (let y = yb - wh; y < yb; y += 2) if (Math.random() < 0.6) sctx.fillRect(W - 1, y, 1, 1); }
  if (h.wood > 0.5) { sctx.fillStyle = '#d8c040'; const wh = (depth * 0.5) * 3.281 / range * H; for (let y = yb - wh; y < yb; y += 3) if (Math.random() < 0.35) sctx.fillRect(W - 1, y, 1, 2); }
  sctx.fillStyle = h.rock > 0.5 ? '#ff5a2a' : '#e8a23a'; sctx.fillRect(W - 1, yb, 1, 3);
  sctx.fillStyle = '#7a3a1a'; sctx.fillRect(W - 1, yb + 3, 1, H);
  for (const f of fishes) {
    const dx = f.pos.x - B.pos.x, dz = f.pos.z - B.pos.z, hd = Math.hypot(dx, dz), fd = -f.pos.y;
    if (hd < fd * 0.35 + 1.2) {
      const y = (fd * 3.281) / range * H + (hd * hd) * 0.3;
      const s = 1 + Math.min(3, f.weight * 0.35);
      sctx.fillStyle = f.weight > 4 ? '#ff4a3a' : '#ffd84a'; sctx.fillRect(W - 2, y - s / 2, 2, s);
      // fish alarm: a soft double chirp when a good one passes under the boat
      if (f.weight >= f.sp.mean * 1.4 && f.state !== 'hooked' && performance.now() - fishAlarmT > 6000 && Math.abs(B.speed) < 6) { fishAlarmT = performance.now(); try { sfx.fishAlarm(); } catch (e) { } }
    }
  }
  if (L.state === 'water' && Math.hypot(L.pos.x - B.pos.x, L.pos.z - B.pos.z) < 3) { sctx.fillStyle = '#fff'; sctx.fillRect(W - 1, -L.pos.y * 3.281 / range * H, 1, 2); }
  sonarTex.needsUpdate = true;
  $('depthTxt').textContent = `Depth ${ft.toFixed(1)} ft`;
  $('spdTxt').textContent = `${Math.abs(B.speed * 2.237).toFixed(0)} mph`;
}
const MAP_R = LAKE.mapR; window.__mapR = MAP_R;
const mapBase = document.createElement('canvas'); mapBase.width = mapBase.height = 600;
(function bakeMap() {
  const c = mapBase.getContext('2d'), S = 600, img = c.createImageData(S, S);
  const CI = LAKE.salt ? (LAKE.depth === 'blue' ? 20 : 4) : 1; const ft = (x, z) => -heightAt(x, z) * 3.281 / CI;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = (i / S * 2 - 1) * MAP_R, z = (j / S * 2 - 1) * MAP_R, hgt = heightAt(x, z), k = (j * S + i) * 4;
    let r, g, b;
    if (hgt < 0) {
      const d = Math.min(1, -hgt / (LAKE.salt ? (LAKE.depth === 'blue' ? 300 : 50) : 18)); r = 150 - d * 130; g = 210 - d * 150; b = 220 - d * 120;
      const f0 = Math.floor(ft(x, z) / 5), f1 = Math.floor(ft(x + MAP_R * 2 / S, z) / 5), f2 = Math.floor(ft(x, z + MAP_R * 2 / S) / 5);
      if (f0 !== f1 || f0 !== f2) { r *= 0.6; g *= 0.6; b *= 0.65; }
    } else {
      const sh = clamp(0.8 + (heightAt(x - 2, z - 2) - hgt) * 0.25, 0.4, 1.2);
      r = 70 * sh; g = 96 * sh; b = 50 * sh;
    }
    img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  const P = (x, z) => [(x / MAP_R + 1) / 2 * S, (z / MAP_R + 1) / 2 * S];
  c.fillStyle = 'rgba(40,150,50,.55)'; for (const w of cover.weedBeds) { const [x, y] = P(w.x, w.z); c.beginPath(); c.arc(x, y, w.r / MAP_R * S / 2, 0, 7); c.fill(); }
  c.fillStyle = 'rgba(120,200,60,.8)'; for (const w of cover.padBeds) { const [x, y] = P(w.x, w.z); for (let i = 0; i < 12; i++) { c.beginPath(); c.arc(x + rand(-1, 1) * w.r * 0.6, y + rand(-1, 1) * w.r * 0.6, 2, 0, 7); c.fill(); } }
  c.strokeStyle = '#5a3a20'; c.lineWidth = 2; for (const l of cover.logs) { const [a, b] = P(l.x0, l.z0), [d, e] = P(l.x1, l.z1); c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); }
  c.strokeStyle = '#d8c8a0'; c.lineWidth = 4; for (const d of cover.docks) { const [a, b] = P(d.x0, d.z0), [x, y] = P(d.x1, d.z1); c.beginPath(); c.moveTo(a, b); c.lineTo(x, y); c.stroke(); }
  const px = (m) => m / MAP_R * S / 2;
  c.fillStyle = 'rgba(70,50,30,.85)';
  for (const T of [...(cover.timbers || []), ...(cover.stumpFields || [])]) { const [x, y] = P(T.x, T.z); for (let i = 0; i < 40; i++) c.fillRect(x + rand(-1, 1) * px(T.r) * 0.7, y + rand(-1, 1) * px(T.r) * 0.7, 2, 2); }
  const mark = (x, y, col, shape) => { c.fillStyle = col; c.strokeStyle = '#000'; c.lineWidth = 1; c.beginPath(); if (shape === 'x') { c.moveTo(x - 4, y - 4); c.lineTo(x + 4, y + 4); c.moveTo(x + 4, y - 4); c.lineTo(x - 4, y + 4); c.strokeStyle = col; c.lineWidth = 2.5; c.stroke(); return; } c.arc(x, y, 3.5, 0, 7); c.fill(); c.stroke(); };
  for (const B2 of cover.brush || []) { const [x, y] = P(B2.x, B2.z); mark(x, y, '#c08a4a', 'x'); }
  for (const A of cover.rockAreas) if (A.r < 10) { const [x, y] = P(A.x, A.z); mark(x, y, '#bdb8ac'); }
  c.fillStyle = '#fff'; c.font = '600 13px Barlow, sans-serif'; c.textAlign = 'center';
  for (const H of cover.humps) { const [x, y] = P(H.x, H.z); c.fillText(LAKE.salt ? (LAKE.depth === 'blue' ? 'ledge' : 'reef') : 'hump', x, y + 4); }
  for (const T of cover.timbers || []) { const [x, y] = P(T.x, T.z); c.fillText('timber', x, y - px(T.r) * 0.5 - 6); }
  for (const T of cover.stumpFields || []) { const [x, y] = P(T.x, T.z); c.fillText('stumps', x, y - px(T.r) * 0.5 - 6); }
  for (const T of cover.wrecks || []) { const [x, y] = P(T.x, T.z); c.fillStyle = '#ffb36a'; c.fillText('wreck', x, y - 8); c.fillRect(x - 6, y - 2, 12, 4); c.fillStyle = '#fff'; }
  if (cover.weedline && cover.weedline.length) { c.strokeStyle = 'rgba(220,180,60,.9)'; c.lineWidth = 3; c.setLineDash([6, 4]); c.beginPath(); cover.weedline.forEach(([x, z], i) => { const [a, b] = P(x, z); if (i) c.lineTo(a, b); else c.moveTo(a, b); }); c.stroke(); c.setLineDash([]); const [a, b] = P(cover.weedline[20][0], cover.weedline[20][1]); c.fillStyle = '#ffe08a'; c.fillText('weed line', a, b - 10); c.fillStyle = '#fff'; }
  c.font = '700 15px Barlow, sans-serif'; c.fillStyle = 'rgba(255,255,255,.9)'; c.textAlign = 'left'; c.fillText(LAKE.name, 10, 20);
  c.font = '600 11px Barlow, sans-serif'; c.fillStyle = 'rgba(255,255,255,.75)'; c.fillText(LAKE.salt ? 'o reef / rock pile' : 'x brush pile   o rock pile', 10, S - 10);
})();
function drawMap(ctx, S) {
  ctx.drawImage(mapBase, 0, 0, S, S);
  const P = (x, z) => [(x / MAP_R + 1) / 2 * S, (z / MAP_R + 1) / 2 * S];
  const [bx, by] = P(B.pos.x, B.pos.z);
  ctx.save(); ctx.translate(bx, by); ctx.rotate(-B.heading + Math.PI);
  ctx.fillStyle = '#ff6a1a'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
  const s = S / 60; ctx.beginPath(); ctx.moveTo(0, -s * 1.4); ctx.lineTo(s * 0.8, s); ctx.lineTo(-s * 0.8, s); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  if (G.wp) {
    const [wx, wy] = P(G.wp.x, G.wp.z), s2 = S / 300;
    ctx.strokeStyle = 'rgba(255,210,58,.85)'; ctx.lineWidth = Math.max(1.5, s2); ctx.setLineDash([4 * s2, 4 * s2]); ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(wx, wy); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#ffd23a'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(wx, wy); ctx.lineTo(wx - 5 * s2, wy - 12 * s2); ctx.arc(wx, wy - 12 * s2, 5 * s2, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  if (L.state === 'water') { const [x, y] = P(L.pos.x, L.pos.z); ctx.fillStyle = '#d8ff3a'; ctx.beginPath(); ctx.arc(x, y, S / 120 + 1, 0, 7); ctx.fill(); }
  if (G.mode === 'aim' || G.mode === 'charge') {
    const lu = LURES[G.lure], d = aimDir(); const [x, y] = P(B.pos.x + d.x * lu.cast, B.pos.z + d.z * lu.cast);
    ctx.strokeStyle = 'rgba(216,255,58,.7)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
  }
}
const mapC = $('map'), mctx = mapC.getContext('2d'), bigC = $('bigmapC'), bctx = bigC.getContext('2d');
let mapT = 0, bigMap = false;
function setBigMap(on) { bigMap = on; $('bigmap').style.display = on ? 'grid' : 'none'; if (on) drawMap(bctx, bigC.width); }
$('bigmap').addEventListener('pointerdown', (e) => {
  e.preventDefault(); e.stopPropagation();
  if (e.target !== bigC) { setBigMap(false); return; }
  const r = bigC.getBoundingClientRect(), u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
  const x = (u * 2 - 1) * MAP_R, z = (v * 2 - 1) * MAP_R;
  if (G.wp && Math.hypot(G.wp.x - x, G.wp.z - z) < MAP_R * 0.05) { setWaypoint(null); toast('Waypoint cleared', 1.2); }
  else if (heightAt(x, z) > -0.3) toast('Pick a spot on the water', 1.2);
  else { setWaypoint({ x, z }); toast('Waypoint set', 1.2); }
  drawMap(bctx, bigC.width);
});
// waypoint: a marker buoy with a light beam in the lake, plus a HUD arrow
const wpObj = (() => {
  const g = new THREE.Group();
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 40, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  beam.position.y = 20; g.add(beam);
  const buoy = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 1.1, 16), new THREE.MeshStandardMaterial({ color: 0xff8a1a, roughness: 0.5, emissive: 0x401800 }));
  buoy.position.y = 0.35; g.add(buoy);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.24, 0.18, 16), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }));
  band.position.y = 0.55; g.add(band);
  g.visible = false; scene.add(g); return g;
})();
function setWaypoint(wp) { G.wp = wp; wpObj.visible = !!wp; if (wp) wpObj.position.set(wp.x, 0, wp.z); $('wpHud').style.display = wp ? 'flex' : 'none'; }
function updateWaypoint() {
  if (!G.wp) return;
  const dx = G.wp.x - B.pos.x, dz = G.wp.z - B.pos.z, d = Math.hypot(dx, dz);
  wpObj.position.y = waveHeight(G.wp.x, G.wp.z, U.uTime.value);
  wpObj.children[0].material.opacity = Math.min(0.32, d / 300 + 0.05);
  if (d < 9 && G.mode === 'drive' && Math.abs(B.speed) < 6) { setWaypoint(null); toast('You made it to your waypoint', 2); return; }
  const cd = new V3(); camera.getWorldDirection(cd);
  const rel = Math.atan2(dx, dz) - Math.atan2(cd.x, cd.z);
  $('wpArrow').style.transform = `rotate(${(-rel * 180 / Math.PI - 90).toFixed(1)}deg)`;
  $('wpDist').textContent = d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d * 3.281) + ' ft';
}

// ---------- HUD ----------
function renderWell() {
  const el = $('well'); const ws = G.livewell.slice().sort((a, b) => b.w - a.w);
  el.innerHTML = [0, 1, 2, 3, 4].map((i) => ws[i] ? `<span class="f">${ws[i].w.toFixed(2)}</span>` : '<span>—</span>').join('');
  $('total').textContent = lbOz(G.livewell.reduce((s, x) => s + x.w, 0));
}
let hudT = 0;
function updateHUD(dt) {
  toastT -= dt; if (toastT <= 0) $('toast').classList.remove('on');
  const m = G.mode;
  const prompt = $('prompt');
  let ptxt = '', hot = false;
  if (m === 'drive') ptxt = B.speed < 0.5 ? P('drive') : '';
  else if (m === 'aim') ptxt = P('cast');
  else if (m === 'charge') ptxt = P('release');
  else if (m === 'flight' && L.flight && !L.flight.feather && L.flight.dur > 0.9) ptxt = P('feather');
  else if (m === 'retrieve') ptxt = L.backlashT > 0 ? 'Backlash! Picking it out...' : L.snagged ? 'Snagged!' : L.fouled ? 'Fouled. Twitch it clean' : (L.travel < 0.1 && L.pauseT < 3 ? P('reel') : '');
  else if (m === 'bite') { ptxt = P('hook'); hot = true; }
  else if (m === 'fight' && G.F) {
    if (G.F.jumpT >= 0) { ptxt = 'JUMP! Ease off!'; hot = true; }
    else if (G.F.Td > G.line * 0.85) { ptxt = 'Too much pressure!'; hot = true; }
    else if (G.F.slack) ptxt = 'Slack line! Reel!';
  }
  if (prompt.textContent !== ptxt) prompt.textContent = ptxt;
  prompt.classList.toggle('hot', hot);
  $('power').style.display = m === 'charge' ? 'block' : 'none';
  if (m === 'charge') $('power').firstElementChild.style.width = (G.power * 100).toFixed(1) + '%';
  const fv = m === 'fight' && G.F;
  $('fight').style.display = fv ? 'block' : 'none';
  if (fv) {
    const F = G.F, mx = G.line * 1.1;
    const tf = clamp(F.Td / mx, 0.001, 1), te = $('tens').firstElementChild;
    te.style.width = (tf * 100).toFixed(1) + '%'; te.style.backgroundSize = (100 / tf).toFixed(1) + '% 100%';
    $('dragMark').style.left = (G.drag / mx * 100) + '%';
    $('stam').firstElementChild.style.width = (F.S * 100).toFixed(1) + '%';
    $('tensTxt').textContent = `${F.Td.toFixed(1)} / ${G.line} lb`;
    $('tens').classList.toggle('danger', F.Td > G.line * 0.85);
    $('lineTxt').textContent = `Line out ${(F.line * 3.281).toFixed(0)} ft · Drag ${G.drag.toFixed(1)} lb`;
    const side = F.lateral > 0 ? 'left' : F.lateral < 0 ? 'right' : '';
    const k = G.input === 'pad' ? 'stick' : G.input === 'touch' ? 'stick' : 'A/D';
    $('rodSide').textContent = side ? `Fish running ${side === 'left' ? 'right' : 'left'} · sweep rod ${side} (${k})` : '';
  }
  hudT -= dt; if (hudT > 0) return; hudT = 0.2;
  $('clock').textContent = clockStr(G.clock) + (G.game === 'tour' ? ' · Day ' + G.day : '');
  if (G.game === 'tour' && G.field) {
    const st = standings(), me = st.findIndex((r) => r.me) + 1, lead = st[0];
    $('stand').textContent = `${ord(me)} of ${st.length}` + (me > 1 ? ` · leader ${lbOz(lead.w)}` : ' · leading!');
    if (G.lastPlace && me < G.lastPlace && me <= 3) toast(me === 1 ? 'You just took the lead!' : `Up to ${ord(me)} place!`, 2);
    G.lastPlace = me;
  } else $('stand').textContent = '';
  // wind arrow relative to where the camera looks, so you can read a headwind or tailwind at a glance
  const cf = new V3(); camera.getWorldDirection(cf); const wa = Math.atan2(Math.sin(1.1), Math.cos(1.1)) - Math.atan2(cf.z, cf.x);
  const arrow = '↑↗→↘↓↙←↖'[((Math.round(wa / (Math.PI / 4)) % 8) + 8) % 8];
  $('wx').textContent = `${G.weather.name} · Wind ${arrow} ${G.wind.toFixed(0)} mph · Water ${Math.round(waterTemp())}°F`;
  const labels = { drive: 'Driving', aim: 'Fishing · aim your cast', charge: 'Fishing', flight: 'Cast!', retrieve: `Retrieve · reel speed ${G.reel} · ${G.camView === 'under' ? 'lure cam' : 'boat cam'}`, bite: 'Fish on?', fight: 'Fish on!', catch: 'Nice fish' };
  $('modeLbl').textContent = (G.game === 'tour' ? 'Tournament · ' : '') + (labels[m] || '');
  $('reelSpd').innerHTML = [1, 2, 3, 4, 5].map((i) => `<i class="${i <= G.reel ? 'on' : ''}"></i>`).join('');
  $('tMain').textContent = m === 'drive' ? 'GAS' : (m === 'aim' || m === 'charge') ? 'CAST' : 'REEL';
  $('tMode').textContent = m === 'drive' ? 'FISH' : 'BOAT';
  document.body.classList.toggle('fishing', ['aim', 'charge', 'flight', 'retrieve', 'bite', 'fight'].includes(m));
  document.body.classList.toggle('retrieving', m === 'retrieve');
}

// ---------- screens & menus ----------
function show(id, on) { $(id).classList.toggle('on', on); }
function anyScreen() { return [...document.querySelectorAll('.screen.on')].pop(); }
function focusables(scr) { return [...scr.querySelectorAll('button')].filter((b) => b.offsetParent !== null); }
let focusIdx = 0;
function focusFirst(id) { focusIdx = 0; const f = focusables($(id)); f.forEach((b, i) => b.classList.toggle('sel', i === 0 && G.input === 'pad')); }
let navScr = null;
function padNav(ev) {
  const scr = anyScreen(); if (!scr) return false;
  const f = focusables(scr); if (!f.length) return true;
  if (scr !== navScr) { navScr = scr; focusIdx = 0; }
  if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && (ev.has('padA') || ev.has('navUp') || ev.has('navDown'))) document.activeElement.blur();
  if (ev.has('navDown') || ev.has('navRight')) focusIdx = (focusIdx + 1) % f.length;
  if (ev.has('navUp') || ev.has('navLeft')) focusIdx = (focusIdx - 1 + f.length) % f.length;
  focusIdx = Math.min(focusIdx, f.length - 1);
  f.forEach((b, i) => b.classList.toggle('sel', i === focusIdx && G.input === 'pad'));
  if (['navUp', 'navDown', 'navLeft', 'navRight'].some((e) => ev.has(e))) try { f[focusIdx].scrollIntoView({ block: 'nearest' }); } catch (e) { }
  if (ev.has('padA')) f[focusIdx].click();
  if (ev.has('padB') || ev.has('pause') && scr.id !== 'menu') {
    if (scr.id === 'tackle') closeTackle(); else if (scr.id === 'help') show('help', false); else if (scr.id === 'pause') resume();
    else if (scr.id === 'acct') $('bAcctClose').click(); else if (scr.id === 'mp') (focusables(scr).includes($('bMpClose')) ? $('bMpClose') : $('bMpLeave')).click();
  }
  return true;
}
// how well each bait suits today: species in this water, how active they are, and the light for colour
function tackleFit() {
  const cnt = new Map(); for (const f of fishes) if (f.sp) cnt.set(f.sp, (cnt.get(f.sp) || 0) + 1);
  const sc = LURES.map((lu) => { let t = 0, n = 0; cnt.forEach((c, sp) => { const v = sp.lures[lu.id] ?? (ALIKE[lu.id] ? Math.min(1, (sp.lures[ALIKE[lu.id][0]] ?? 0.3) * ALIKE[lu.id][1]) : 0.3); let a = 1; try { a = activity(sp); } catch (e) { } t += v * a * c; n += c; }); return n ? t / n : 0; });
  const top = Math.max(1e-6, ...sc), lowL = G.light < 0.55 || G.weather.cloud > 0.6;
  const tone = G.light < 0.45 ? 'dark' : lowL ? 'bright' : 'natural';
  const why = G.light < 0.45 ? 'Low light: dark baits show up best' : lowL ? 'Cloudy: bright colours stand out' : 'Bright, clear day: natural colours look real';
  return { stars: sc.map((v) => (v >= top * 0.92 ? 3 : v >= top * 0.7 ? 2 : 1)), tone, why };
}
function buildTackle() {
  let fit = null; try { fit = tackleFit(); } catch (e) { }
  $('tkTip').textContent = fit ? fit.why + '. Dots show what is biting today.' : '';
  $('lureGrid').innerHTML = LURES.map((lu, i) => `<button class="lure${i === G.lure ? ' sel' : ''}" data-i="${i}"><b>${lu.name}${fit ? `<em class="fit f${fit.stars[i]}" title="${['', 'Slow today', 'Worth a try', 'Hot today'][fit.stars[i]]}"><u></u><u></u><u></u></em>` : ''}</b><small>${lu.info}</small><span class="sw">${lu.colors.map((c, j) => `<i data-c="${j}" title="${c[0]}" class="${j === G.colors[i] && i === G.lure ? 'sel' : ''}${fit && c[3] === fit.tone ? ' tf' : ''}" style="background:linear-gradient(135deg,#${c[1].toString(16).padStart(6, '0')} 55%,#${c[2].toString(16).padStart(6, '0')} 55%)"></i>`).join('')}</span><small class="cn">${lu.colors[G.colors[i]][0]}</small></button>`).join('');
  $('lineOpts').innerHTML = LINES.map((l) => `<button class="${l === G.line ? '' : 'alt'}" data-l="${l}">${l} lb</button>`).join('');
}
$('lureGrid').addEventListener('click', (e) => {
  const b = e.target.closest('.lure'); if (!b) return;
  const i = +b.dataset.i, sw = e.target.closest('i[data-c]');
  if (sw) G.colors[i] = +sw.dataset.c; else if (i === G.lure) G.colors[i] = (G.colors[i] + 1) % LURES[i].colors.length;
  G.lure = i; tieLure(); buildTackle(); const f = focusables($('tackle')); focusIdx = Math.max(0, f.findIndex((x) => x.dataset.i == i)); f.forEach((x, k) => x.classList.toggle('sel', k === focusIdx && G.input === 'pad'));
});
$('lineOpts').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; G.line = +b.dataset.l; G.drag = Math.round(G.line * 0.6); tieLure(); buildTackle(); });
function openTackle() { if (L.state !== 'rod') { toast('Reel in first'); return; } G.prev = G.mode; G.mode = 'tackle'; buildTackle(); show('tackle', true); focusFirst('tackle'); }
function closeTackle() { show('tackle', false); G.mode = G.prev === 'tackle' ? 'aim' : G.prev; }
$('bTackleClose').onclick = closeTackle;
// today's fishing at a glance on the pause screen: totals, the last few catches and personal bests
function renderPauseStats() {
  const log = G.log || [], esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const big = log.reduce((m, x) => (x.w > (m ? m.w : 0) ? x : m), null), well = G.livewell.reduce((s, x) => s + x.w, 0);
  let h = `<div class="big"><div><b>${log.length}</b><span>Caught</span></div><div><b>${big ? lbOz(big.w) : '-'}</b><span>Biggest</span></div><div><b>${lbOz(well)}</b><span>Livewell</span></div></div>`;
  if (log.length) { h += '<h3>Today</h3>' + log.slice(-5).reverse().map((x) => `<div class="row"><span>${clockStr(x.t)} · ${esc(x.sp)}</span><span>${lbOz(x.w)}${x.kept ? ' · kept' : ''}</span></div>`).join(''); }
  const pbs = Object.entries(records).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (pbs.length) { const nm = (id) => { for (const f of fishes) if (f.sp.id === id) return f.sp.name; return id; }; h += '<h3>Personal bests</h3>' + pbs.map(([id, w]) => `<div class="row"><span>${esc(nm(id))}</span><span>${lbOz(w)}</span></div>`).join(''); }
  $('pStats').innerHTML = h;
}
function pause() { if (G.mode === 'menu' || G.mode === 'paused' || G.mode === 'results') return; G.prev = G.mode; G.mode = 'paused'; try { renderPauseStats(); } catch (e) { $('pStats').innerHTML = ''; } show('pause', true); focusFirst('pause'); }
function resume() { show('pause', false); G.mode = G.prev; }
$('bResume').onclick = resume;
$('bQual').textContent = 'Graphics: ' + Q.name;
$('bQual').onclick = () => { try { localStorage.setItem('rl_q2', { high: 'medium', medium: 'low', low: 'high' }[qName] || 'high'); } catch (e) { } location.reload(); };
$('bQuit').onclick = () => { show('pause', false); toMenu(); };
$('bHelp').onclick = () => { show('help', true); focusFirst('help'); };
$('bPHelp').onclick = () => { show('help', true); focusFirst('help'); };
$('bHelpClose').onclick = () => show('help', false);
$('bKeep').onclick = () => finishCatch(true);
$('bRel').onclick = () => finishCatch(false);
$('bTour').onclick = () => startGame('tour');
{ // location picker: the world is built for one water at load, so switching reloads the page
  const group = LAKES.filter((l) => !!l.salt === !!LAKE.salt), i0 = group.indexOf(LAKE);
  const showLake = () => { $('lakeName').textContent = LAKE.name; $('lakeBlurb').textContent = LAKE.blurb; $('bFresh').className = LAKE.salt ? 'alt' : ''; $('bSalt').className = LAKE.salt ? '' : 'alt'; if (LAKE.salt) $('menuTag').textContent = 'Ten saltwater species, from red snapper to blue marlin. Troll the blue water or drop baits on the reef and wrecks.'; };
  const load = (n) => { chooseLake(n.id); $('lakeName').textContent = 'Loading ' + n.name + '…'; const u = new URL(location.href); u.searchParams.delete('lake'); setTimeout(() => location.replace(u.toString()), 60); };
  $('bFresh').onclick = () => { if (LAKE.salt) load(LAKES.find((l) => !l.salt)); };
  $('bSalt').onclick = () => { if (!LAKE.salt) load(LAKES.find((l) => l.salt)); };
  const go = (k) => { const n = group[(i0 + k + group.length) % group.length]; chooseLake(n.id); $('lakeName').textContent = 'Loading ' + n.name + '…'; const u = new URL(location.href); u.searchParams.delete('lake'); setTimeout(() => location.replace(u.toString()), 60); };
  $('bLakePrev').onclick = () => go(-1); $('bLakeNext').onclick = () => go(1); showLake();
}
$('bFree').onclick = () => startGame('free');
$('bAgain').onclick = () => { show('results', false); startGame(G.game, true); };
$('bMenu2').onclick = () => { show('results', false); toMenu(); };
// Title screen line: which fisherman this device got, and why if it's the backup.
const verBase = (document.getElementById('ver') || {}).textContent || '';
function showModelStatus() {
  const el = document.getElementById('ver'); if (!el) return;
  const st = assetStatus.angler, ok = window.__anglerOK;
  let msg;
  if (ok === true) msg = 'Fisherman: detailed' + (assetStatus.texSkipped ? ' (' + assetStatus.texSkipped.length + ' textures skipped)' : '');
  else if (ok === false) msg = 'Fisherman: backup (' + (window.__anglerErr || (st && st.tries.join('; ')) || 'model did not load') + ')';
  else msg = 'Fisherman: loading' + (st && st.tries.length ? ' (' + st.tries.join('; ') + ')' : '');
  const t = verBase + ' · ' + msg.slice(0, 160); if (el.textContent !== t) el.textContent = t;
}
setInterval(showModelStatus, 1000); showModelStatus();
// help screen: what the controller reports, so a pad that maps oddly can be spotted
setInterval(() => { const el = $('padTest'); if (!el || !$('help').classList.contains('on')) return; el.textContent = padInfo.id ? `Controller: ${padInfo.id.split('(')[0].trim().slice(0, 40)} · layout ${padInfo.mapping} · last button ${padInfo.last >= 0 ? padInfo.last : '-'} (raw ${padInfo.lastRaw >= 0 ? padInfo.lastRaw : '-'})` : 'No controller seen yet. Press any button on it.'; }, 250);
function toMenu() {
  if (G.mp) { G.mp = null; $('mpBoard').hidden = true; localStorage.removeItem('rl_mp'); }
  G.mode = 'menu'; document.body.classList.add('inmenu'); show('menu', true); focusFirst('menu');
  const car = loadCareer();
  $('best').textContent = [bestTour ? `Best tournament bag: ${lbOz(bestTour)}` : '', car.n ? `${car.wins} win${car.wins === 1 ? '' : 's'} in ${car.n} tournament${car.n === 1 ? '' : 's'} · $${car.money.toLocaleString('en-US')} won` : ''].filter(Boolean).join(' · ');
  renderForecast();
}
// the title screen shows today's conditions before you launch, and the day you start is that day
function renderForecast() {
  try {
    newDay(); G.forecast = { weather: G.weather, wind: G.wind, temp: G.temp };
    const w = G.weather, out = w.storm ? 'Storms on the way. The fish feed hard before they hit.' : w.act >= 0.2 ? 'Dark skies. Expect a good bite all day.' : w.act > 0 ? 'Some cloud cover. A steady bite.' : 'Bright sun. Fish the shade and the edges of the day.';
    const got = SPECIES.filter((sp) => (records[sp.id] || 0) > 0).length;
    $('forecast').innerHTML = `<b>Today: ${w.name}, wind ${Math.round(G.wind)} mph, water ${G.temp}°F</b><span>${out}</span>${got ? `<span>Species caught here: ${got} of ${SPECIES.length}</span>` : ''}`;
  } catch (e) { $('forecast').textContent = ''; }
}
function newDay() {
  G.weather = Math.random() < 0.1 ? WEATHERS[4] : WEATHERS[Math.floor(Math.random() * 4)]; // storms are the rare day
  G.wind = rand(...G.weather.wind); G.temp = Math.round(rand(66, 78));
}
// the tournament field: rival anglers whose bags fill in through the day, scaled to this lake's fish
const RIVAL_NAMES = ['Cody Rhett', 'Dale Pruitt', 'Marcus Lane', 'Wes Tolbert', 'Jimmy Ray Hux', 'Trent Mabry', 'Luis Ochoa', 'Hank Ellery', 'Tyler Boone', 'Rusty Calder', 'Dewayne Pike', 'Grady Sutton'];
function makeField() {
  const ws = fishes.map((f) => f.weight).sort((a, b) => a - b), med = ws.length ? ws[Math.floor(ws.length * 0.6)] : 2.5;
  const names = RIVAL_NAMES.slice().sort(() => Math.random() - 0.5).slice(0, 9);
  G.field = names.map((name) => {
    const skill = rand(0.55, 1.25), n = Math.floor(rand(3, 9) * skill + 1), catches = [];
    for (let i = 0; i < n; i++) catches.push({ t: rand(6.4 * 60, 17.6 * 60), w: Math.max(0.6, med * rand(0.55, 1.5) * (Math.random() < 0.12 ? 2 : 1) * (0.7 + skill * 0.3)) });
    return { name, catches: catches.sort((a, b) => a.t - b.t) };
  });
  G.lastPlace = 0;
}
function standings() {
  const bag = (ws) => ws.sort((a, b) => b - a).slice(0, 5).reduce((s, w) => s + w, 0);
  const rows = (G.field || []).map((r) => ({ name: r.name, w: bag(r.catches.filter((c) => c.t <= G.clock).map((c) => c.w)) }));
  rows.push({ name: 'You', w: G.livewell.reduce((s, x) => s + x.w, 0), me: true });
  return rows.sort((a, b) => b.w - a.w);
}
const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
function startGame(kind, nextDay) {
  sfx.init();
  G.game = kind; G.clock = kind === 'tour' ? 6 * 60 : 6.5 * 60; G.ended = false;
  if (nextDay) G.day++; else G.day = 1;
  G.livewell = []; G.log = [];
  if (!nextDay && G.forecast) Object.assign(G, G.forecast); else newDay();
  G.forecast = null; if (kind === 'tour') makeField();
  placeBoatStart(); lureHome(); G.mode = 'drive';
  show('menu', false); document.body.classList.remove('inmenu'); renderWell();
  toast(kind === 'tour' ? `Tournament day: best five fish by 6 PM. ${G.weather.name}.` : `Free fishing. ${G.weather.name} morning.`, 3.5);
}
function loadCareer() { try { return Object.assign({ n: 0, wins: 0, top3: 0, money: 0 }, JSON.parse(localStorage.getItem('rl_career') || '{}')); } catch (e) { return { n: 0, wins: 0, top3: 0, money: 0 }; } }
function endTournament() {
  G.mode = 'results'; G.ended = true; Online.results();
  const total = G.livewell.reduce((s, x) => s + x.w, 0);
  const ws = G.livewell.slice().sort((a, b) => b.w - a.w);
  $('resT').innerHTML = ws.length ? ws.map((x, i) => `<tr class="wrow" style="animation-delay:${(0.15 + i * 0.28).toFixed(2)}s"><td>${x.sp}${i === 0 && ws.length > 1 ? ' <span class="bigTag">Big fish</span>' : ''}</td><td style="text-align:right">${lbOz(x.w)}</td></tr>`).join('') : '<tr><td>No fish weighed. Tough day on the water.</td></tr>';
  // the scale counts the bag up after each fish goes on
  const t0 = performance.now(), dur = 600 + ws.length * 280;
  ws.forEach((_, i) => setTimeout(() => sfx.tone(660 + i * 90, 660 + i * 90, 0.12, 0.12), 150 + i * 280));
  const tick = (now) => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3); $('resTotal').textContent = lbOz(total * e); if (k < 1) requestAnimationFrame(tick); else if (total > 0) sfx.ding(); };
  requestAnimationFrame(tick);
  let note = `${G.log.length} fish caught today.`;
  if (total > bestTour) { bestTour = total; saveRecords(); if (total > 0) note += ' New best bag!'; }
  $('resNote').textContent = note;
  if (G.field) {
    const st = standings(), me = st.findIndex((r) => r.me) + 1;
    // prize money for the top five and a running career record kept on this device
    const pay = [5000, 2500, 1500, 1000, 750][me - 1] || 0;
    const car = loadCareer(); car.n++; if (me <= 3) car.top3++; if (me === 1) car.wins++; car.money += pay;
    try { localStorage.setItem('rl_career', JSON.stringify(car)); } catch (e) { }
    $('resNote').textContent = note + ` You finished ${ord(me)} of ${st.length}` + (pay ? ` and won $${pay.toLocaleString('en-US')}.` : '.');
    $('resCareer').textContent = `Career: ${car.n} tournament${car.n === 1 ? '' : 's'}, ${car.wins} win${car.wins === 1 ? '' : 's'}, ${car.top3} top-three finish${car.top3 === 1 ? '' : 'es'}, $${car.money.toLocaleString('en-US')} in winnings`;
    $('resStand').innerHTML = st.map((r, i) => `<div class="row${r.me ? ' me' : ''}"><span>${ord(i + 1)} · ${r.name}</span><span>${lbOz(r.w)}</span></div>`).join('');
  } else { $('resStand').innerHTML = ''; $('resCareer').textContent = ''; }
  show('results', true); focusFirst('results');
}

// ---------- hot reload state ----------
function snapshot() {
  return { game: G.game, clock: G.clock, day: G.day, wi: WEATHERS.indexOf(G.weather), wind: G.wind, temp: G.temp, livewell: G.livewell, log: G.log, lure: G.lure, colors: G.colors, line: G.line, drag: G.drag, reel: G.reel, bx: B.pos.x, bz: B.pos.z, bh: B.heading, lake: LAKE.id, playing: !['menu', 'results'].includes(G.mode) };
}

// ---------- main loop ----------
const clockRate = 720 / 900; // 12 game hours in 15 real minutes
let last = performance.now();
let frameNo = 0;
let frameErrs = 0;
function frame(now) {
  if (VR && VR.active) return; // the headset drives its own loop
  const raw = (now - last) / 1000, dt = Math.min(0.05, raw); last = now;
  if (gpuLost) { requestAnimationFrame(frame); return; } // wait for the browser to hand the graphics back
  try {
    governFrameRate(raw);
    if (Q.shadowEvery && Q.shadows) { renderer.shadowMap.autoUpdate = false; if (frameNo % Q.shadowEvery === 0) renderer.shadowMap.needsUpdate = true; }
    frameNo++;
    step(dt);
    updateEnvMap();
    renderReflection();
    composer.render();
  } catch (e) { if (frameErrs++ < 5) console.warn('frame skipped', e); } // a bad frame never stops the game
  requestAnimationFrame(frame);
}
// When a phone runs short of graphics memory the browser takes the drawing surface away and the screen goes black.
// Ask for it back, rebuild what lived only on the graphics chip, step the detail down, and remember that for next time.
let gpuLost = false;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault(); gpuLost = true;
  try { const order = ['high', 'medium', 'low'], i = order.indexOf(qName); if (i >= 0 && i < 2) localStorage.setItem('rl_q2', order[i + 1]); } catch (er) { }
  const el = $('gpuMsg'); if (el) el.style.display = 'flex';
  setTimeout(() => { if (gpuLost) { const b = $('gpuReload'); if (b) b.style.display = 'inline-block'; } }, 4000);
}, false);
canvas.addEventListener('webglcontextrestored', () => {
  gpuLost = false; prNow = PR_MIN; perf.capped = true; envRT = null; envClock = -999;
  try { world.waterU.uUseRefl.value = 0; } catch (e) { }
  resize(); last = performance.now();
  const el = $('gpuMsg'); if (el) el.style.display = 'none';
  try { toast('Graphics reset. Running lighter on this phone.'); } catch (e) { }
}, false);
// ---------- VR (WebXR, e.g. Meta Quest) ----------
let xrLast = 0, xrFrameNo = 0, vrHinted = {};
const VR_HINTS = {
  aim: 'Hold the right trigger, swing the rod back over your shoulder and forward, and let go of the trigger to cast.',
  retrieve: 'Reel with the left trigger, by pushing the right stick up, or by cranking circles with your left hand. Flick the rod to twitch.',
  bite: 'Lift the rod sharply to set the hook!',
  fight: 'Keep reeling. Hold the rod off to the side to steer him, lift to pump.',
  drive: 'Left stick drives the boat, right trigger is the gas. B to stop and fish.',
};
function vrWrist() {
  const tot = G.livewell.reduce((a, x) => a + x.w, 0);
  return [clockStr(G.clock), `Livewell ${G.livewell.length}/5 · ${lbOz(tot)}`, `${LURES[G.lure].name} · reel ${G.reel}`];
}
function vrPanels() {
  const m = G.mode;
  if (m === 'menu') VR.showPanel('menu', { title: "Rippin' Lips VR", lines: [LAKE.name, 'Rod in your right hand. Swing and let go of the trigger to cast. Left stick: trolling motor. Right stick: turn. B: drive or fish. X: tackle box. Y: pause. Left stick click: lure cam.'], buttons: [{ id: 'tour', label: 'Tournament day', primary: true }, { id: 'free', label: 'Free fishing' }, { id: 'exit', label: 'Exit VR' }] }, (id) => { if (id === 'tour') $('bTour').click(); else if (id === 'free') $('bFree').click(); else VR.exit(); });
  else if (m === 'paused') VR.showPanel('pause', { title: 'Paused', lines: [clockStr(G.clock) + ' · ' + LAKE.name], buttons: [{ id: 'resume', label: 'Resume', primary: true }, { id: 'center', label: 'Face the bow' }, { id: 'seat', label: VR.seated ? 'Play standing' : 'Play seated' }, { id: 'menu', label: 'Main menu' }, { id: 'exit', label: 'Exit VR' }] }, (id) => { if (id === 'resume') resume(); else if (id === 'center') { VR.recenter(); resume(); } else if (id === 'seat') { VR.setSeated(!VR.seated); } else if (id === 'menu') $('bQuit').click(); else { resume(); VR.exit(); } });
  else if (m === 'catch' && G.hooked && !vrc.held && vrc.t < 6) VR.showPanel(null);
  else if (m === 'catch' && G.hooked) { const f = G.hooked; VR.showPanel('catch' + G.log.length, { title: f.sp.name, lines: [lbOz(f.weight) + ' · ' + f.len.toFixed(1) + ' in', $('cNote').textContent || '', vrc.held ? 'A keeps him. Let go over the water to release him.' : 'A keeps him, B lets him go'], buttons: [{ id: 'keep', label: 'Keep', primary: true }, { id: 'rel', label: 'Release' }] }, (id) => { if (G.mode !== 'catch') return; if (id === 'keep') finishCatch(true); else finishCatch(false); }); }
  else if (m === 'results') VR.showPanel('results', { title: 'Weigh-in', lines: [$('resTotal').textContent || '', $('resNote').textContent || ''], buttons: [{ id: 'again', label: 'Fish another day', primary: true }, { id: 'menu', label: 'Main menu' }] }, (id) => { if (id === 'again') $('bAgain').click(); else $('bMenu2').click(); });
  else if (m === 'tackle') { closeTackle(); VR.showPanel(null); }
  else if (vrTackle && (m === 'aim' || m === 'drive')) {
    const per = 6, pages = Math.ceil(LURES.length / per), pg = vrTackle.page % pages, list = LURES.slice(pg * per, pg * per + per);
    const fit = (() => { try { return tackleFit(); } catch (e) { return null; } })();
    const btns = list.map((lu, k) => { const i = pg * per + k; return { id: 'l' + i, label: (i === G.lure ? '✓ ' : '') + lu.name + (fit && fit.stars[i] === 3 ? ' ●' : ''), primary: i === G.lure }; });
    if (pages > 1) btns.push({ id: 'more', label: 'More lures' }); btns.push({ id: 'close', label: 'Close' });
    VR.showPanel('tackle', { title: 'Tackle box', lines: ['● = good pick for today'], buttons: btns }, (id) => {
      if (id === 'close') vrTackle = null; else if (id === 'more') vrTackle.page++;
      else { const i = +id.slice(1); G.lure = i; tieLure(); toast('Tied on: ' + LURES[i].name, 1.6); vrTackle = null; }
    });
  }
  else VR.showPanel(null);
  if (VR_HINTS[m] && !vrHinted[m]) { vrHinted[m] = true; VR.toast(VR_HINTS[m], 5); }
}
// landing in VR: the fish lies at the side of the boat until you reach down and squeeze the left grip on its lip;
// then it hangs from your hand. Let go of it out over the water to release it, or press A / Keep to put it in the livewell.
const vrc = { f: null, held: false, side: 1, t: 0, wasDown: false };
function vrCatch(dt) {
  const f = G.hooked; if (!f) return;
  if (vrc.f !== f) { vrc.f = f; vrc.held = false; vrc.t = 0; const lp = boat.worldToLocal(f.pos.clone()); vrc.side = lp.x >= 0 ? 1 : -1; VR.toast('Reach down and squeeze the left grip to lip him.', 4); }
  vrc.t += dt; const t = U.uTime.value, g = VR.grip('left');
  const fwd = (yaw, pitch) => new V3(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  if (!vrc.held) {
    // tired out at the side of the boat, finning at the top
    const spot = boat.localToWorld(new V3(vrc.side * 1.3, 0, 1.75)); spot.y = waveHeight(spot.x, spot.z, t) - 0.02;
    if (vrc.t < 0.6) f.pos.lerp(spot, Math.min(1, dt * 6)); else f.pos.copy(spot);
    f.yaw = B.heading + Math.PI + Math.sin(t * 1.3) * 0.12; f.pitch = Math.sin(t * 2.1) * 0.05; f.roll = Math.sin(t * 3) * 0.15;
    const mouth = f.pos.clone().addScaledVector(fwd(f.yaw, f.pitch), f.lm * 0.42);
    if (g && g.down && !vrc.wasDown && g.pos.distanceTo(mouth) < 0.32 + f.lm * 0.1) { vrc.held = true; VR.pulse('left', 0.8, 120); sfx.splash(0.25); splash(f.pos, 0.3 + f.lm * 0.3, false); VR.setHandVisible('left', true); }
    else if (g && g.down && !vrc.wasDown) VR.toast('Get your hand closer to his mouth.', 1.5);
  } else if (g) {
    // hanging from your hand by the lip, kicking now and then
    const kick = Math.max(0, Math.sin(t * 1.7)) ** 6;
    f.pitch = -1.3 + Math.sin(t * 9) * 0.12 * kick; f.yaw = B.heading + VR.yawOff + Math.sin(t * 0.8) * 0.4; f.roll = Math.sin(t * 14) * 0.3 * kick;
    f.pos.copy(g.pos).addScaledVector(fwd(f.yaw, f.pitch), -f.lm * 0.42);
    if (kick > 0.6 && Math.random() < 0.1) VR.pulse('left', 0.35, 40);
    if (!g.down) {
      const lp = boat.worldToLocal(g.pos.clone()), wy = waveHeight(g.pos.x, g.pos.z, t);
      if (Math.abs(lp.x) > 0.95 || g.pos.y < wy + 0.25) { vrc.held = false; finishCatch(false); }
      else { vrc.held = false; VR.toast('Let go of him out over the water to release him, or press A to keep him.', 3); }
    }
  }
  if (vrc.held && G.mode === 'catch' && G.hooked) { f.syncMesh(); f.mesh.visible = true; } else if (G.hooked) { f.syncMesh(); f.mesh.visible = true; }
  vrc.wasDown = !!(g && g.down);
}
// lighter copies of the lake surface and the ground for the headset: same look, far fewer vertices
const vrGeo = { water: null, terrain: null, orig: null };
function vrLightGeometry(on, stage) {
  if (!vrGeo.orig) vrGeo.orig = { water: world.water.geometry, terrain: world.terrain.geometry };
  if (!on) { world.water.geometry = vrGeo.orig.water; world.terrain.geometry = vrGeo.orig.terrain; return; }
  if (!vrGeo.water) { vrGeo.water = new THREE.PlaneGeometry(2 * HALF, 2 * HALF, 150, 150).rotateX(-Math.PI / 2); }
  world.water.geometry = vrGeo.water;
  if (stage >= 2) {
    if (!vrGeo.terrain) { // every other row and column of the full ground mesh, keeping its colours and blend weights
      const src = vrGeo.orig.terrain, n0 = Math.round(Math.sqrt(src.attributes.position.count)) - 1, n1 = n0 >> 1, g = new THREE.PlaneGeometry(2 * HALF, 2 * HALF, n1, n1).rotateX(-Math.PI / 2);
      for (const name of Object.keys(src.attributes)) {
        const a = src.attributes[name], isz = a.itemSize, out = new Float32Array((n1 + 1) * (n1 + 1) * isz);
        for (let j = 0; j <= n1; j++) for (let i = 0; i <= n1; i++) { const si = (j * 2) * (n0 + 1) + i * 2, di = j * (n1 + 1) + i; for (let c = 0; c < isz; c++) out[di * isz + c] = a.array[si * isz + c]; }
        g.setAttribute(name, new THREE.BufferAttribute(out, isz, a.normalized));
      }
      g.computeBoundingSphere(); vrGeo.terrain = g;
    }
    world.terrain.geometry = vrGeo.terrain;
  } else world.terrain.geometry = vrGeo.orig.terrain;
}
function vrApplyPerf(stage) {
  vrPerf.stage = stage;
  try { vrLightGeometry(true, stage); } catch (e) { console.warn('light geometry skipped', e); }
  if (!vrPerf.tagged && world.lod) { // heavy instanced sets with no draw distance (standing timber, logs) get one in VR
    vrPerf.tagged = true;
    scene.traverseVisible((o) => { if (!o.isInstancedMesh || o.userData.maxDist || world.lod.includes(o)) return; const g = o.geometry, tri = (g.index ? g.index.count : g.attributes.position.count) / 3; if (tri * o.count < 15000) return; if (!o.boundingSphere) o.computeBoundingSphere(); o.userData.maxDist = 150; o.userData.vrOnlyLod = true; world.lod.push(o); });
  }
  sun.castShadow = Q.shadows && stage < 1;
  vrPerf.lod = stage >= 2 ? 0.35 : 0.5;
  for (const o of [shafts, motes, birds && birds.mesh, dflies && dflies.mesh, flies && flies.p]) if (o) o.userData.vrHide = stage >= 3;
  try { localStorage.setItem('rl_vrperf', String(stage)); } catch (e) { }
}
function vrGovern(raw) {
  if (raw > 0.25) return; vrPerf.warm -= raw; if (vrPerf.warm > 0) return;
  vrPerf.acc += raw; vrPerf.n++; vrPerf.t += raw; if (vrPerf.t < 2) return;
  const avg = vrPerf.acc / vrPerf.n; vrPerf.acc = vrPerf.n = vrPerf.t = 0;
  const target = 1 / ((VR.session && VR.session.frameRate) || 72);
  if (avg > target * 1.25 && vrPerf.stage < 3) { vrApplyPerf(vrPerf.stage + 1); vrPerf.warm = 2; }
}
// lure cam on your left wrist: a little screen showing the underwater view behind the lure (or the fish once he's on)
const vrCam = { rt: null, cam: new THREE.PerspectiveCamera(65, 1.6, 0.05, 60), mesh: null, on: false, n: 0 }; // off until you click the left stick: it draws the scene a third time
function vrLureCam() {
  if (!vrCam.mesh) {
    vrCam.rt = new THREE.WebGLRenderTarget(256, 160);
    vrCam.mesh = new THREE.Group();
    const bez = new THREE.Mesh(new RoundedBoxGeometryLite(0.215, 0.14, 0.01), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5 })); vrCam.mesh.add(bez);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.125), new THREE.MeshBasicMaterial({ map: vrCam.rt.texture, toneMapped: true, fog: false })); scr.position.z = 0.0055; vrCam.mesh.add(scr);
    vrCam.mesh.position.set(0, 0.1, 0.02); vrCam.mesh.rotation.set(-Math.PI / 2 + 0.75, 0, 0);
  }
  VR.attachLeft(vrCam.mesh);
  const show = vrCam.on && (G.mode === 'retrieve' || G.mode === 'bite' || G.mode === 'fight') && L.state === 'water' && vrPerf.stage < 2;
  vrCam.mesh.visible = show; if (!show || vrCam.n++ % 4) return;
  const t = U.uTime.value, target = G.mode === 'fight' && G.hooked ? G.hooked.pos : L.pos;
  const tb = new V3(rodTip.x - target.x, 0, rodTip.z - target.z); if (tb.lengthSq() < 1e-6) tb.set(0, 0, 1); tb.normalize();
  const side = new V3(tb.z, 0, -tb.x), back = G.mode === 'fight' && G.hooked ? 1.3 + G.hooked.lm * 2 : 0.95;
  const c = vrCam.cam; c.position.copy(target).addScaledVector(tb, back).addScaledVector(side, 0.25).addScaledVector(UP, 0.18);
  c.position.y = Math.max(Math.min(c.position.y, waveHeight(c.position.x, c.position.z, t) - 0.25), heightAt(c.position.x, c.position.z) + 0.15);
  c.lookAt(target.clone().addScaledVector(tb, -0.5)); c.updateMatrixWorld();
  const pf = scene.fog, pb = scene.background, ps = world.sky.visible, pe = scene.environment, pa = U.uAbove.value, pv = vrCam.mesh.visible, xe = renderer.xr.enabled;
  scene.fog = fogUnder; scene.background = fogUnder.color; world.sky.visible = false; scene.environment = null; U.uAbove.value = 0.25; vrCam.mesh.visible = false;
  renderer.xr.enabled = false;
  try { renderer.setRenderTarget(vrCam.rt); renderer.clear(); renderer.render(scene, c); } finally { renderer.setRenderTarget(null); renderer.xr.enabled = xe; }
  scene.fog = pf; scene.background = pb; world.sky.visible = ps; scene.environment = pe; U.uAbove.value = pa; vrCam.mesh.visible = pv;
}
function RoundedBoxGeometryLite(w, h, d) { const sh = new THREE.Shape(), r = 0.012, x = w / 2 - r, y = h / 2 - r; sh.absarc(x, y, r, 0, Math.PI / 2); sh.absarc(-x, y, r, Math.PI / 2, Math.PI); sh.absarc(-x, -y, r, Math.PI, Math.PI * 1.5); sh.absarc(x, -y, r, Math.PI * 1.5, Math.PI * 2); const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false }); g.translate(0, 0, -d / 2); return g; }
// a bug inside one VR frame must not freeze the headset: note it once and keep the loop running
let vrFaults = 0;
function vrFault(e) { if (vrFaults++ < 3) { console.warn('VR frame error', e); if (VR) VR.toast('Something went wrong for a moment: ' + ((e && e.message) || e).toString().slice(0, 60), 3); } }
function xrFrame(fixedDt) {
  const now = performance.now(), dt = typeof fixedDt === 'number' ? fixedDt : Math.min(0.05, Math.max(0.001, (now - xrLast) / 1000)); xrLast = now; vrDt = dt;
  if (typeof fixedDt !== 'number') vrGovern(dt);
  if (Q.shadows) { renderer.shadowMap.autoUpdate = false; if (xrFrameNo % 3 === 0) renderer.shadowMap.needsUpdate = true; }
  xrFrameNo++;
  try { step(dt); } catch (e) { vrFault(e); }
  try {
  angler.visible = false; // you are the fisherman
  if (G.mode === 'catch') vrCatch(dt); else vrc.f = null;
  if (G.mode === 'fight' && G.F) { vrc.buzz = (vrc.buzz || 0) - dt; if (vrc.buzz <= 0) { vrc.buzz = 0.25; const tn = clamp(G.F.Td / Math.max(1, G.drag), 0, 1.4); if (tn > 0.6) VR.pulse('right', 0.1 + tn * 0.3, 180); } } // a soft, steady pull only when he's really leaning on it
  else if (G.mode === 'bite' && !vrc.bitBuzz) { vrc.bitBuzz = true; VR.pulse('right', 0.9, 160); } else if (G.mode !== 'bite') vrc.bitBuzz = false;
  VR.update(dt, G, B, { rodVisible: rod.root.visible, wrist: vrWrist() });
  vrPanels();
  vrEnvT -= dt; if (!envRT || (vrEnvT <= 0 && envWeather !== G.weather)) { vrEnvT = 120; const xe = renderer.xr.enabled; renderer.xr.enabled = false; try { updateEnvMap(); } finally { renderer.xr.enabled = xe; } } // relighting stutters, so only on a weather change
  world.waterU.uUseRefl.value = 0;
  } catch (e) { vrFault(e); }
  try { vrLureCam(); } catch (e) { vrCam.on = false; console.warn('lure cam off', e); }
  const hid = []; for (const o of [shafts, motes, birds && birds.mesh, dflies && dflies.mesh, flies && flies.p]) if (o && o.userData.vrHide && o.visible) { o.visible = false; hid.push(o); }
  try { renderer.render(scene, VR.head); } catch (e) { vrFault(e); }
  for (const o of hid) o.visible = true;
  try { VR.syncCamera(camera); } catch (e) { }
}
function setupVR() {
  VR = createVR({
    renderer, scene, boat, LAKE, fbScale: () => (vrPerf.saved >= 3 ? 0.75 : 0.85),
    onSupport: (ok) => { for (const id of ['bVR', 'bPVR']) { const b = $(id); if (b) b.hidden = !ok; } },
    onEnter: () => { vrApplyPerf(Math.max(1, Math.min(2, vrPerf.saved))); vrPerf.warm = 4; angler.visible = false; vrHinted = {}; xrLast = performance.now(); renderer.setAnimationLoop(xrFrame); G.input = 'vr'; for (const id of ['help', 'pause', 'catchCard', 'tackle']) show(id, false); if (G.mode === 'paused') resume(); },
    onExit: () => { try { vrLightGeometry(false); } catch (e) { } sun.castShadow = Q.shadows; renderer.setAnimationLoop(null); angler.visible = true; G.input = 'kb'; camInit = false; last = performance.now(); resize(); requestAnimationFrame(frame); if (G.mode === 'catch') show('catchCard', true); },
    onHidden: () => { if (G.mode !== 'menu' && G.mode !== 'paused' && G.mode !== 'results') pause(); },
    onError: (e) => { toast(/Security|NotAllowed|permission|feature/i.test(String(e && (e.name + e.message))) ? 'VR is blocked inside this page. Open the game at its own web address to play in VR.' : "Couldn't start VR: " + ((e && e.message) || 'unknown error'), 4.5); },
  });
  for (const id of ['bVR', 'bPVR']) { const b = $(id); if (b) b.onclick = () => { sfx.init(); VR.enter(); }; }
}
function step(dt) {
  U.uTime.value += dt;
  skyBlend.update(dt);
  pollInput();
  const ev = I.ev;
  if (anyScreen() && G.input === 'pad') { padNav(ev); }
  if (bigMap && (ev.has('pause') || ev.has('padB'))) { setBigMap(false); ev.delete('pause'); ev.delete('padB'); }
  if (ev.has('pause')) { if (G.mode === 'paused') resume(); else if (G.mode === 'tackle') closeTackle(); else pause(); }
  if (ev.has('map') && !['menu', 'paused', 'results'].includes(G.mode)) setBigMap(!bigMap);
  else if (bigMap && ['menu', 'paused', 'results', 'tackle'].includes(G.mode)) setBigMap(false);
  Online.tick(dt);
  const playing = !['menu', 'paused', 'tackle', 'results'].includes(G.mode);
  if (playing) {
    if (G.mode !== 'catch' && G.mode !== 'release' && G.mode !== 'keep') G.clock += dt * clockRate;
    if (G.mp) G.clock = Online.clock();
    if (G.game === 'free' && G.clock > 20.5 * 60) { G.clock = 5.5 * 60; newDay(); toast(`New day: ${G.weather.name}`); }
    if (G.game === 'tour' && G.clock >= 18 * 60 && !G.ended && (G.mode === 'drive' || G.mode === 'aim' || G.mode === 'retrieve' || G.mode === 'flight' || G.mode === 'charge')) { endTournament(); }
    if (G.game === 'tour' && G.clock >= 17.5 * 60 && G.clock - dt * clockRate < 17.5 * 60) toast('30 minutes left. Make it count!', 3);
    if (ev.has('reelUp')) G.reel = Math.min(5, G.reel + 1);
    if (ev.has('reelDown')) G.reel = Math.max(1, G.reel - 1);
    for (let i = 1; i <= 5; i++) if (ev.has('reel' + i)) G.reel = i;
    if (ev.has('dragUp')) { G.drag = Math.min(G.line * 1.05, G.drag + Math.max(0.5, Math.round(G.line * 0.04))); toast(`Drag ${G.drag.toFixed(1)} lb`, 1); }
    if (ev.has('dragDown')) { G.drag = Math.max(1, G.drag - Math.max(0.5, Math.round(G.line * 0.04))); toast(`Drag ${G.drag.toFixed(1)} lb`, 1); }
    if (ev.has('cam')) { G.camView = G.camView === 'under' ? 'above' : 'under'; toast(G.camView === 'under' ? 'Lure cam' : 'Boat cam', 1); }
    const m = G.mode;
    if (m === 'drive') {
      if (ev.has('mode')) { G.mode = 'aim'; G.aimYaw = B.heading; toast(LAKE.salt ? (TROLL.has(LURES[G.lure].id) ? 'Cast to set the lure out behind the boat, then push the MOTOR stick to troll.' : 'Drop it to the bottom and work it.') : 'Stopped. Time to fish.', LAKE.salt ? 3.5 : 1.5); }
      if (ev.has('lure')) openTackle();
    } else if (m === 'aim') {
      G.aimYaw -= (I.steer * 1.3 * dt + I.mouseDX * 0.004);
      if (I.primary && !G.wasPrimary) { G.mode = 'charge'; G.power = 0; G.powerDir = 1; }
      if (ev.has('mode')) { G.mode = 'drive'; G.camYawOff = 0; }
      if (ev.has('lure')) openTackle();
    } else if (m === 'charge') {
      const dy = I.steer * 0.8 * dt + I.mouseDX * 0.003; G.aimYaw -= dy;
      G.aimWobble = (G.aimWobble || 0) * Math.exp(-dt * 2) + Math.abs(dy) * 6;
      G.power += G.powerDir * dt * 1.1; if (G.power > 1) { G.power = 1; G.powerDir = -1; } if (G.power < 0.05 && G.powerDir < 0) { G.powerDir = 1; }
      if (!I.primary) doCast();
    } else if (m === 'flight') {
      if (I.primary && !G.wasPrimary) G.featherReq = true;
    } else if (m === 'retrieve') {
      if (G.short) { G.short.t -= dt; if (G.short.t <= 0) G.short = null; }
      if (G.short && ev.has('hook')) { const f = G.short.f; if (f.state === 'follow' || f.state === 'strike') { f.state = 'cool'; f.cool = 15; f.pickTarget(); } G.short = null; toast('You yanked it away from him. Next time keep reeling and let him come back.', 2.6); }
      if (ev.has('mode')) { lureHome(); G.mode = 'drive'; }
      else if (ev.has('recast')) { lureHome(); G.wasPrimary = true; toast('Reeled in. Cast again.', 1.2); }
      if (ev.has('lure')) toast('Reel in first. Tap RE-CAST to bring it straight back.');
    } else if (m === 'bite') {
      G.biteT += dt;
      if (ev.has('hook')) tryHook();
      else if (G.biteT > G.biteWin) { const f = G.biteFish; if (f) { f.state = 'cool'; f.cool = 20; } G.biteFish = null; G.mode = 'retrieve'; toast('He spit it. Too slow!'); }
      else if (G.biteFish) { const f = G.biteFish; L.pos.copy(f.pos).add(new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)).multiplyScalar(f.lm * 0.5)); }
    } else if (m === 'fight') {
      if (ev.has('hook')) G.pumpReq = true;
      updateFight(dt);
    } else if (m === 'catch') {
      G.catchT = (G.catchT || 0) + dt;
      if (ev.has('keep') || (G.input !== 'pad' && false)) finishCatch(true);
      else if (ev.has('release')) finishCatch(false);
    } else if (m === 'release') updateRelease(dt);
    else if (m === 'keep') updateKeep(dt);
    G.wasPrimary = I.primary;
    updateBoat(dt);
  } else if (G.mode === 'menu') { updateBoat(dt); }
  updateRod(dt);
  if (playing) updateLure(dt); else if (G.mode === 'menu') { L.pos.copy(rodTip); lureObj.position.copy(L.pos); }
  updateFish(dt);
  updateCamera(dt);
  updateEnv();
  // underwater switch
  const under = G.camUnder;
  scene.fog = under ? fogUnder : fogAbove;
  scene.background = under ? fogUnder.color : null;
  world.sky.visible = !under;
  scene.environment = under ? null : (envRT ? envRT.texture : null);
  if (under) { hemi.color.copy(fogUnder.color).multiplyScalar(4).lerp(C(0xffffff), 0.2); hemi.groundColor.copy(fogUnder.color).multiplyScalar(1.5); hemi.intensity = 0.5 + G.light * 1.2; }
  U.uAbove.value = under ? 0.25 : 1;
  fogUnder.density = 0.07 + G.weather.cloud * 0.02 + (1 - G.light) * 0.04;
  world.waterU.uUnderDen.value = fogUnder.density;
  motes.visible = under;
  grade.uniforms.uUnder.value = under ? 1 : 0; grade.uniforms.uTime.value = U.uTime.value;
  { const tgt = G.mode === 'fight' && G.F && !G.F.slack ? clamp((G.F.Td / G.line - 0.8) / 0.2, 0, 1) : 0; grade.uniforms.uDanger.value += (tgt - grade.uniforms.uDanger.value) * Math.min(1, dt * 8); }
  if (!(VR && VR.active)) { // where the sun sits on screen, for the lens flare
    const sd = world.skyU.uSunDir.value, sp = camera.position.clone().addScaledVector(sd, 1000).project(camera), fwd = camera.getWorldDirection(new V3());
    const on = !under && sd.y > 0.01 && fwd.dot(sd) > 0.2 && Math.abs(sp.x) < 1 && Math.abs(sp.y) < 1 && G.mode !== 'menu';
    grade.uniforms.uSun.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5, on ? (1 - G.weather.cloud * 0.8) * Math.min(1, sd.y * 8) : 0);
    grade.uniforms.uAspect.value = camera.aspect; grade.uniforms.uSunCol.value.copy(world.skyU.uSunCol.value);
  }
  shafts.visible = under;
  if (under) {
    const sd = world.skyU.uSunDir.value, c = camera.position, op = 0.11 * G.light * (1 - G.weather.cloud * 0.7);
    for (const m of shafts.userData.list) {
      const u = m.userData; let x = u.ox, z = u.oz;
      const wx = c.x + ((x - c.x) % 20 + 30) % 20 - 10, wz = c.z + ((z - c.z) % 20 + 30) % 20 - 10;
      m.position.set(wx + Math.sin(U.uTime.value * 0.3 + u.ph) * 0.6, waveHeight(wx, wz, U.uTime.value), wz);
      const depth = Math.max(2, -heightAt(wx, wz));
      m.scale.set(u.w, depth + 1, 1);
      m.rotation.set(0, Math.atan2(c.x - wx, c.z - wz), 0);
      m.rotateX(-sd.z * 0.35); m.rotateZ(sd.x * 0.35);
      m.material.opacity = op * (0.6 + 0.4 * Math.sin(U.uTime.value * 0.7 + u.ph));
    }
  }
  if (under) {
    const a = motes.geometry.attributes.position.array, c = camera.position;
    for (let i = 0; i < a.length; i += 3) {
      a[i + 1] += dt * 0.03;
      for (let j = 0; j < 3; j++) { const d = a[i + j] - c.getComponent(j); if (d > 8) a[i + j] -= 16; else if (d < -8) a[i + j] += 16; }
    }
    motes.geometry.attributes.position.needsUpdate = true;
  }
  rain.visible = !!G.weather.rain && !under && G.mode !== 'menu';
  if (rain.visible) {
    const a = rain.geometry.attributes.position.array, c = camera.position;
    for (let i = 0; i < a.length; i += 6) {
      a[i + 1] -= dt * 14; a[i + 4] -= dt * 14;
      if (a[i + 1] < 0 || Math.abs(a[i] - c.x) > 30 || Math.abs(a[i + 2] - c.z) > 30) { const x = c.x + rand(-30, 30), z = c.z + rand(-30, 30), y = c.y + rand(5, 20); a.set([x, y, z, x + 0.05, y - 0.5, z], i); }
    }
    rain.geometry.attributes.position.needsUpdate = true;
  }
  if (world.lod) { const cp = camera.position, vra = VR && VR.active, lf = vra ? vrPerf.lod : 1; for (const m of world.lod) { if (m.userData.vrOnlyLod && !vra) { m.visible = true; continue; } const bs = m.boundingSphere; m.visible = !bs || bs.center.distanceTo(cp) - bs.radius < m.userData.maxDist * lf; } }
  updateSplashes(dt);
  updateBubbles(dt);
  updateMist(dt);
  updateFlies(dt);
  updateLeaves(dt);
  updateGlint();
  updateBowFoam();
  updateAimRing();
  updateRainRings(dt); updateFeeding(dt); updateStorm(dt); updateWet(dt);
  if (G.mode === 'fight') updateFightFx(dt);
  updateDrips(dt);
  updateWake(dt);
  birds.update(dt, B.pos, G.light);
  turtles.update(dt, B.pos);
  heron.update(dt, B.pos, G.light > 0.25);
  bait.update(dt, G.camUnder && G.mode !== 'menu', L.state === 'water' ? L.pos : camera.position, (x, z) => heightAt(x, z), (x, z) => waveHeight(x, z, U.uTime.value), L.state === 'water' && L.speed > 0.3 ? L.pos : null);
  dflies.update(dt, B.pos, !LAKE.salt && G.light > 0.6 && !G.weather.rain && G.mode !== 'menu' && G.mode !== 'drive' && !G.camUnder, (x, z) => waveHeight(x, z, U.uTime.value));
  updateRises(dt);
  sfx.update(dt, {
    under, wind: G.wind, motor: G.mode === 'drive' ? Math.abs(B.throttle) * 0.6 + Math.abs(B.speed) / 17 * 0.5 : (Math.abs(I.trollX) + Math.abs(I.trollY) > 0 ? 0.03 : 0),
    drag: G.F ? G.F.slip : 0, reel: (G.mode === 'retrieve' || G.mode === 'fight') && I.primary ? G.reel : 0, daylight: G.light,
    strain: G.F ? G.F.Td / G.line : 0, salt: LAKE.salt,
    rain: G.weather.rain ? (G.weather.storm ? 1.3 : 1) : 0, troll: G.mode !== 'drive' && G.mode !== 'catch' && G.mode !== 'release' && G.mode !== 'keep' ? Math.min(1, Math.hypot(I.trollX, I.trollY)) : 0, speed: G.mode === 'drive' ? Math.abs(B.speed) : 0, chop: waveState.amp,
  });
  if (VR && VR.active) { if (G.mode !== 'menu') { vrSonarT -= dt; if (vrSonarT <= 0) { vrSonarT = 0.1; updateSonar(0.1); } } toastT -= dt; return; } // in VR the page's HUD and maps are hidden, so skip them
  if (G.mode !== 'menu') { updateSonar(dt); mapT -= dt; if (mapT <= 0) { mapT = 0.15; drawMap(mctx, mapC.width); if (bigMap) drawMap(bctx, bigC.width); } }
  updateHUD(dt); updateWaypoint();
}

// boot
resize();
tieLure(); renderWell(); placeBoatStart(); newDay();
G.clock = 7 * 60;
const hot = window.claude && window.claude.hot;
if (hot) hot.snapshot(snapshot);
function boot(d) {
  if (d && d.playing && (d.lake || 'loon') === LAKE.id) {
    Object.assign(G, { game: d.game, clock: d.clock, day: d.day, weather: WEATHERS[d.wi] || WEATHERS[0], wind: d.wind, temp: d.temp, livewell: d.livewell || [], log: d.log || [], lure: d.lure | 0, colors: LURES.map((lu, i) => Math.min(lu.colors.length - 1, (d.colors || [])[i] | 0)), line: LINES.includes(d.line) ? d.line : G.line, drag: d.drag || G.drag, reel: d.reel || 3 });
    B.pos.set(d.bx, 0, d.bz); B.heading = d.bh; G.mode = 'drive'; show('menu', false); document.body.classList.remove('inmenu'); tieLure(); renderWell();
  } else toMenu();
  try { setupVR(); } catch (e) { console.warn('VR setup failed', e); }
  if (!/norun/.test(location.search)) requestAnimationFrame(frame);
}
if (hot && hot.ready) hot.ready(boot); else boot(hot && hot.data);
Online.init({ G, LAKE, LAKES, chooseLake, WEATHERS, startGame, toast, lbOz, show, speciesName: (id) => (SPECIES_ALL.find((x) => x.id === id) || { name: id }).name, lakeName: (id) => (LAKES.find((l) => l.id === id) || { name: id }).name });
window.__cover = cover; window.__rl = { bilge, deckRain, spikes, idleCrank, brimPool: brim, riseLook, rodRecoil, dragChk, endFight, rodObj: rod, get VR() { return VR; }, vrApplyPerf: (s) => vrApplyPerf(s), xrFrame: (d) => xrFrame(d), vrPanels: () => vrPanels(), G, B, L, fishes, step, assetsReady, rodTip, rodBase, skyBlend, world, shorePoint, heightAt, tie: () => tieLure(), lureObj, landFish: () => landFish(), startFight: (f) => startFight(f), renderer, scene, camera, startGame, I, render: () => { updateEnvMap(); renderReflection(); composer.render(); } };
