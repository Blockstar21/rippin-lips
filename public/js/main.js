// Rippin' Lips: game state, controls, lures, fish fights, camera and HUD.
import * as THREE from 'three';
import { buildWorld, buildBoat, heightAt, waveHeight, waveState, habitatAt, cover, U, HALF, shorePoint, sstep, patchUnderwater, LAKE } from './world.js';
import { LAKES, chooseLake } from './lakes.js';
import { Online } from './online.js';
import { SPECIES, SPECIES_ALL, makeSpeciesAssets, spawnFish, hookedMaterials, setHookedSwim, randWeight, lengthIn } from './fish.js';
import { Sfx } from './audio.js';
import { SkyBlend, setSkyRes } from './assets.js';
import { upgradeWorld } from './upgrade.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const $ = (id) => document.getElementById(id);
const V3 = THREE.Vector3;
const UP = new V3(0, 1, 0);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const sfx = new Sfx();

// ---------- renderer / scene ----------
const QUALITY = {
  high: { name: 'High', pr: 1.5, shadows: true, refl: true, bloom: true, msaa: 4, density: 1 },
  medium: { name: 'Medium', pr: 2, shadows: true, refl: true, bloom: true, msaa: 0, density: 0.75, shadowMap: 1024 },
  low: { name: 'Low', pr: 1, shadows: false, refl: false, bloom: false, msaa: 0, density: 0.45 },
};
let qName = matchMedia('(pointer: coarse)').matches ? 'medium' : 'high';
try { qName = localStorage.getItem('rl_q2') || qName; } catch (e) { }
const Q = QUALITY[qName] || QUALITY.high;
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.pr));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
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
makeSpeciesAssets();
const fishes = spawnFish(scene);
const boat = buildBoat(); scene.add(boat);
const angler = boat.userData.angler;
scene.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && o !== world.water && o !== world.sky && o !== world.terrain) { o.castShadow = true; o.receiveShadow = true; } });
world.water.castShadow = false; world.sky.castShadow = false; world.terrain.castShadow = false;
setSkyRes(qName === 'high');
const skyBlend = new SkyBlend();
const assetsReady = upgradeWorld(world, scene, { angler: boat.userData.angler, low: qName === 'low', density: Q.density, shadows: Q.shadows, msaa: Q.msaa > 0, sunDir: world.skyU.uSunDir, sunCol: world.skyU.uSunCol });

// post-processing
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: Q.msaa }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.6, 0.92);
if (Q.bloom) composer.addPass(bloom);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uUnder: { value: 0 }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uUnder, uTime; varying vec2 vUv;
    void main(){
      vec2 uv = vUv;
      if (uUnder > 0.5) uv += vec2(sin(uv.y * 23.0 + uTime * 1.7), cos(uv.x * 19.0 + uTime * 1.3)) * 0.0018;
      vec4 c = texture2D(tDiffuse, uv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.1);
      c.rgb *= vec3(1.02, 1.0, 0.97);
      float v = smoothstep(1.0, 0.25, length(vUv - 0.5) * (1.1 + uUnder * 0.5));
      c.rgb *= mix(1.0, v, 0.4 + uUnder * 0.3);
      gl_FragColor = c;
    }`,
});
composer.addPass(grade);
composer.addPass(new OutputPass());

// planar water reflection
const reflRT = new THREE.WebGLRenderTarget(512, 256, { type: THREE.HalfFloatType });
const reflCam = new THREE.PerspectiveCamera();
const reflClip = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.12)];
const reflBias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
function renderReflection() {
  const wu = world.waterU;
  if (!Q.refl || G.camUnder) { wu.uUseRefl.value = 0; return; }
  reflCam.fov = camera.fov; reflCam.aspect = camera.aspect; reflCam.near = 0.1; reflCam.far = camera.far; reflCam.updateProjectionMatrix();
  const p = camera.position, d = camera.getWorldDirection(new THREE.Vector3());
  reflCam.position.set(p.x, -p.y, p.z);
  reflCam.up.set(0, 1, 0);
  reflCam.lookAt(p.x + d.x, -(p.y + d.y), p.z + d.z);
  reflCam.updateMatrixWorld();
  wu.uReflMat.value.copy(reflBias).multiply(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse);
  const hidden = [world.water, ...(world.waterOuter ? [world.waterOuter] : []), motes, rain, lureObj, lineMesh, wake.m, spray.p, ...(world.noRefl || [])];
  const vis = hidden.map((o) => o.visible); hidden.forEach((o) => (o.visible = false));
  renderer.clippingPlanes = reflClip; renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, reflCam);
  renderer.setRenderTarget(null); renderer.clippingPlanes = []; renderer.shadowMap.autoUpdate = true;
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
  renderer.setSize(w, h, false); composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  reflRT.setSize(Math.min(1024, Math.round(w * renderer.getPixelRatio() / 2)), Math.min(1024, Math.round(h * renderer.getPixelRatio() / 2)));
}
addEventListener('resize', resize);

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
  g.scale.setScalar(scale);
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
];
const G = {
  mode: 'menu', prev: 'drive', game: 'free', clock: 6 * 60, day: 1, weather: WEATHERS[0], wind: 4, temp: 71,
  livewell: [], log: [], lure: 0, colors: LURES.map(() => 0), line: LAKE.salt ? 50 : 12, drag: LAKE.salt ? 30 : 7, reel: 3,
  aimYaw: 0, power: 0, powerDir: 1, camView: 'under', camYawOff: 0, light: 1, midday: 0, input: 'kb',
  hooked: null, biteFish: null, biteT: 0, biteWin: 1, F: null, ended: false,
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
const rodSegs = [], ROD_N = 12, ROD_LEN = 2.1;
const rodMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.3, metalness: 0.4 });
const segGeo = new THREE.CylinderGeometry(1, 1, 1, 6); segGeo.translate(0, 0.5, 0);
for (let i = 0; i < ROD_N; i++) { const m = new THREE.Mesh(segGeo, i < 2 ? new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.9 }) : rodMat); scene.add(m); rodSegs.push(m); }
const reelMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 12), new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.7, roughness: 0.3 })); scene.add(reelMesh);
const LINE_PTS = 40;
const lineGeo = new THREE.BufferGeometry(); lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LINE_PTS * 3), 3));
const lineMesh = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xaab89a, transparent: true, opacity: 0.6 }));
lineMesh.frustumCulled = false; scene.add(lineMesh);
const rodTip = new V3(), rodBase = new V3();
let rodPitch = 0.85, rodKick = 0, rodYaw = 0;

// Splashes and particles
const splashes = [];
const ringGeo = new THREE.RingGeometry(0.85, 1, 32).rotateX(-Math.PI / 2);
for (let i = 0; i < 10; i++) {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; scene.add(m);
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(30 * 3), 3));
  const dp = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.05, transparent: true, opacity: 0.8, depthWrite: false }));
  dp.visible = false; dp.frustumCulled = false; scene.add(dp);
  splashes.push({ ring: m, drops: dp, t: 9, size: 1, vel: new Float32Array(90), origin: new V3() });
}
let splashIdx = 0;
function splash(p, size = 1, sound = true) {
  const s = splashes[splashIdx++ % splashes.length];
  s.t = 0; s.size = size; s.origin.set(p.x, waveHeight(p.x, p.z, U.uTime.value) + 0.02, p.z);
  s.ring.visible = true; s.drops.visible = true;
  const a = s.drops.geometry.attributes.position.array;
  for (let i = 0; i < 30; i++) { a[i * 3] = s.origin.x; a[i * 3 + 1] = s.origin.y; a[i * 3 + 2] = s.origin.z; const th = rand(0, 6.28), r = rand(0.3, 1.2) * size; s.vel[i * 3] = Math.cos(th) * r; s.vel[i * 3 + 1] = rand(1.2, 3) * Math.sqrt(size); s.vel[i * 3 + 2] = Math.sin(th) * r; }
  if (sound) sfx.splash(size);
}
function updateSplashes(dt) {
  for (const s of splashes) {
    if (s.t > 2) { s.ring.visible = false; s.drops.visible = false; continue; }
    s.t += dt;
    const r = 0.1 + s.t * 1.4 * s.size; s.ring.position.copy(s.origin); s.ring.scale.setScalar(r); s.ring.material.opacity = Math.max(0, 0.55 - s.t * 0.3);
    const a = s.drops.geometry.attributes.position.array;
    for (let i = 0; i < 30; i++) { s.vel[i * 3 + 1] -= 9.8 * dt; a[i * 3] += s.vel[i * 3] * dt; a[i * 3 + 1] = Math.max(s.origin.y - 0.1, a[i * 3 + 1] + s.vel[i * 3 + 1] * dt); a[i * 3 + 2] += s.vel[i * 3 + 2] * dt; }
    s.drops.geometry.attributes.position.needsUpdate = true; s.drops.material.opacity = Math.max(0, 0.9 - s.t * 0.9);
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
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.09, transparent: true, opacity: 0.55, depthWrite: false }));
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
  troll.addEventListener('pointermove', (e) => { if (e.pointerId === T.trollId) tmove(e); });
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
function readPad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  let gp = null;
  for (const p of pads) if (p && p.connected) { gp = p; if (p.index === padIdx) break; }
  if (!gp) return null;
  const b = gp.buttons.map((x) => (typeof x === 'object' ? x.pressed || x.value > 0.5 : x === 1));
  const val = (i) => (gp.buttons[i] ? (typeof gp.buttons[i] === 'object' ? gp.buttons[i].value : gp.buttons[i]) : 0);
  const dz = (v) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
  const pr = (i) => b[i] && !padPrev[i];
  const out = { gp, lx: dz(gp.axes[0] || 0), ly: dz(gp.axes[1] || 0), rx: dz(gp.axes[2] || 0), ry: dz(gp.axes[3] || 0), a: b[0], rt: val(7), lt: val(6), pr };
  if (b.some(Boolean) || Math.abs(out.lx) + Math.abs(out.ly) > 0) { G.input = 'pad'; sfx.init(); }
  for (let i = 0; i < b.length; i++) padPrev[i] = b[i];
  return out;
}
function rumble(ms, strong = 0.6, weak = 0.4) {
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
  if (pad) {
    steer += pad.lx; thr += pad.rt - pad.lt; prim = prim || pad.a;
    tx += pad.rx; ty -= pad.ry;
    if (G.mode !== 'drive' && Math.abs(pad.ly) > 0.6) ty -= pad.ly;
    if (pad.pr(2)) ev.add('twitch');
    if (pad.pr(1) || pad.pr(5)) ev.add('hook');
    if (pad.pr(3)) ev.add('cam');
    if (pad.pr(4)) ev.add('lure');
    if (pad.pr(10)) ev.add('mode');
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
function toast(msg, dur = 2.2) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); toastT = dur; }
const PROMPTS = {
  cast: { kb: 'Hold Space to wind up', pad: 'Hold A to wind up', touch: 'Hold CAST to wind up' },
  release: { kb: 'Release to cast', pad: 'Release A to cast', touch: 'Release to cast' },
  reel: { kb: 'Hold Space to reel · Shift to twitch', pad: 'Hold A to reel · X to twitch', touch: 'Hold REEL · TWITCH to jerk' },
  hook: { kb: 'SET THE HOOK! (E / right-click)', pad: 'SET THE HOOK! (B)', touch: 'SET THE HOOK! (HOOK)' },
  drive: { kb: 'W/S throttle · A/D steer · F to fish', pad: 'RT/LT throttle · stick steer · L3 to fish', touch: 'Stick to drive · BOAT to fish' },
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
function updateEnv() {
  const h = G.clock / 60;
  const dayT = (h - 6) / 13;
  const el = Math.sin(clamp(dayT, -0.08, 1.08) * Math.PI) * 1.05;
  const az = Math.PI * 0.15 + dayT * Math.PI;
  const sd = new V3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
  const light = clamp(Math.sin(el) * 1.8 + 0.15, 0, 1); G.light = light;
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
  world.waterU.uFogCol.value.copy(fogAbove.color);
  world.mtn.material.emissive.copy(fogAbove.color).multiplyScalar(0.55); world.waterU.uFogDen.value = fogAbove.density; world.waterU.uRain.value = G.weather.rain ? 1 : 0;
  U.uCaustic.value = 0.8 * light * (1 - cloud * 0.75);
  waveState.amp = LAKE.salt ? 0.22 + G.wind * 0.03 : 0.06 + G.wind * 0.018; world.waterU.uAmp.value = waveState.amp;
  renderer.toneMappingExposure = 0.95 + (1 - light) * 0.35;
}

// ---------- fishing logic ----------
function lowLight(h) { return Math.max(Math.exp(-((h - 6.8) ** 2) / 2.2), Math.exp(-((h - 19) ** 2) / 2.2)); }
function activity(sp) {
  const h = G.clock / 60;
  return clamp(0.8 + sp.low * lowLight(h) * 0.7 - sp.low * 0.35 * G.midday + G.weather.act, 0.3, 1.6);
}
function attract(f) {
  const sp = f.sp, lu = LURES[G.lure], tone = lu.colors[G.colors[G.lure]][3];
  let s = sp.lures[lu.id] ?? (ALIKE[lu.id] ? Math.min(1, (sp.lures[ALIKE[lu.id][0]] ?? 0.3) * ALIKE[lu.id][1]) : 0.3);
  s *= activity(sp);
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
  else b = (L.pauseT > 0.4 && L.pauseT < 5 ? 1.6 : 0.5) + (now - L.twitchT < 1.0 ? 0.9 : 0) + (L.sinking ? 0.8 : 0);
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
    const dc = f.pos.distanceTo(camera.position);
    f.mesh.visible = camUnder ? dc < 38 : dc < 28 && f.pos.y > -3;
    const far = f.pos.distanceToSquared(B.pos) > 160 * 160 && (L.state !== 'water' || f.pos.distanceToSquared(L.pos) > 60 * 60);
    if (far && Math.random() > 0.2) continue; // cheap updates for distant fish
    const fdt = far ? dt * 5 : dt;
    f.cool -= fdt;
    const sp = f.sp;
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
        if (Math.random() < attract(f) * actionBonus() * 0.085) { f.state = 'strike'; }
      }
      if (boatD < 4 && f.state === 'follow') {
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
    f.clampWater(); f.syncMesh();
  }
}

function bite(f) {
  G.mode = 'bite'; G.biteFish = f; G.biteT = 0; f.state = 'bite';
  const lu = LURES[G.lure];
  G.biteWin = (lu.action === 'pause' ? 1.25 : 0.85) + (LAKE.salt ? 0.35 : 0) + (f.sp.id === 'cat' ? 0.4 : 0);
  sfx.bite(); rumble(180, 0.9, 0.5); rodKick = 0.5;
  if (TOPW.has(lu.id) || L.pos.y > -0.4) splash(L.pos, 0.8 + f.lm);
  const autoHook = (lu.action === 'troll' && L.speed > 1) || lu.id === 'chunk' && Math.random() < 0.5 || (L.reelT > 0.5 && lu.action === 'steady' && Math.random() < 0.35);
  if (autoHook) { toast('He hooked himself!'); startFight(f); }
}
function tryHook() {
  const f = G.biteFish; if (!f) return;
  const lu = LURES[G.lure];
  const late = G.biteT > G.biteWin * 0.7 ? 0.75 : 1;
  if (Math.random() < lu.hook * late * 0.97) { rumble(250, 1, 0.8); startFight(f); }
  else { toast('Missed him!'); f.state = 'cool'; f.cool = 25; G.biteFish = null; G.mode = 'retrieve'; }
}

const hookedMatCache = {};
function startFight(f) {
  G.mode = 'fight'; G.hooked = f; G.biteFish = null;
  if (!hookedMatCache[f.sp.id]) hookedMatCache[f.sp.id] = hookedMaterials(f.sp);
  f.mesh.material = hookedMatCache[f.sp.id]; f.mesh.visible = true; f.state = 'hooked';
  const power = f.weight * f.sp.fight * 0.85 + 1.2;
  G.F = { S: 1, line: Math.max(2, f.pos.distanceTo(rodTip)), Td: 0, runT: 0, runDir: new V3(), runSpeed: 0, runY: f.pos.y, slackT: 0, overT: 0, shock: 0, jumpT: -1, jumpDur: 1, jumpFrom: new V3(), jumpVel: new V3(), power, slack: false, slip: 0, lateral: 0 };
  sfx.splash(0.6);
}

function endFight(msg) {
  const f = G.hooked;
  if (f) { f.mesh.material = f.sp.mat; f.state = 'cool'; f.cool = 40; f.pickTarget(); }
  G.hooked = null; G.F = null; toast(msg, 2.6); lureHome();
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
    f.pitch = -0.8 + k * 1.6; f.yaw += dt * 3;
    if (reeling || F.Td > G.drag * 0.85) F.jumpRisk = true;
    if (k >= 1) {
      F.jumpT = -1; splash(f.pos, 1 + f.lm); f.pos.y = -0.4;
      if (F.jumpRisk && Math.random() < 0.45 * sp.jump) { endFight('He threw the hook on the jump!'); return; }
    }
  } else if (sp.jump && F.S > 0.25 && f.pos.y > -3.5 && Math.random() < dt * 0.1 * sp.jump) {
    F.jumpT = 0; F.jumpDur = rand(0.8, 1.2); F.jumpFrom.copy(f.pos); F.jumpFrom.y = 0; F.jumpRisk = false;
    F.jumpVel.copy(F.runDir).multiplyScalar(1.2); splash(f.pos, 1 + f.lm); rumble(300, 1, 1);
  }

  if (F.jumpT < 0) {
    const want = F.runDir.clone().multiplyScalar(F.runSpeed); want.y = clamp((F.runY - f.pos.y) * 0.8, -1.2, 1.2);
    f.vel.lerp(want, Math.min(1, dt * 2.2));
    f.pos.addScaledVector(f.vel, dt);
    if (f.vel.lengthSq() > 0.01) { f.yaw = Math.atan2(f.vel.x, f.vel.z); f.pitch = clamp(-f.vel.y * 0.5, -0.5, 0.5); }
  }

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
  let Tt = pullAway + reelF + sideAdd;

  const rate = REEL[G.reel - 1] * 1.1;
  const D2 = f.pos.distanceTo(rodTip);
  if (reeling) F.line -= rate * dt * (Tt > G.drag ? 0.15 : 1);
  F.line = Math.max(1.2, F.line);
  F.slip = 0;
  if (D2 > F.line) {
    if (Tt > G.drag) { const s = Math.min(D2 - F.line, (f.vel.length() + 0.3) * dt * (1 - G.drag / Tt + 0.2)); F.line += s; F.slip = clamp((Tt - G.drag) / G.drag + 0.3, 0, 1); }
    if (f.pos.distanceTo(rodTip) > F.line && F.jumpT < 0) { const dir = f.pos.clone().sub(rodTip).normalize(); f.pos.copy(rodTip).addScaledVector(dir, F.line); }
    F.slack = false;
  } else F.slack = F.line - D2 > 0.8;
  if (F.slack) { Tt = reelF * 0.3; F.slackT += dt; } else F.slackT = Math.max(0, F.slackT - dt * 2);
  let Tcap = Tt <= G.drag ? Tt : G.drag + (reeling ? (Tt - G.drag) * 0.75 : (Tt - G.drag) * 0.12);
  Tcap += F.shock * (F.slack ? 0.1 : 1);
  F.Td += (Tcap - F.Td) * Math.min(1, dt * 7);

  if (F.Td > G.line) { F.overT += dt; if (F.overT > 0.25) { sfx.snap(); rumble(400, 1, 1); endFight(`SNAP! Line broke. ${lbOz(f.weight)} ${sp.name.toLowerCase()} gone.`); return; } }
  else F.overT = 0;
  if (F.slackT > 1.1 && Math.random() < dt * 0.55) { endFight('Slack line. He shook loose.'); return; }

  F.S = clamp(F.S - dt * (F.Td / F.power) * 0.05 * sideMul / sp.stamina + (F.Td < F.power * 0.2 ? dt * 0.012 : 0), 0, 1);
  setHookedSwim(0.07 + effort * 0.12, 9 + effort * 12);

  if (F.jumpT < 0) f.clampWater();
  f.syncMesh();
  L.pos.copy(f.pos).add(new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)).multiplyScalar(f.lm * 0.5));

  const dist = Math.hypot(f.pos.x - rodTip.x, f.pos.z - rodTip.z);
  if (dist < 2.6 && F.jumpT < 0) {
    if (F.S < 0.3) { landFish(); return; }
    if (F.runT > 0.5) { F.runT = 0; }
  }
}

function landFish() {
  const f = G.hooked, sp = f.sp;
  G.mode = 'catch'; G.F = null; G.catchFace = angler.rotation.y + B.heading;
  const w = f.weight, len = f.len;
  const prev = records[sp.id] || 0;
  let note = '';
  if (w > prev) { records[sp.id] = w; saveRecords(); note = prev ? `New personal best! Old one was ${lbOz(prev)}.` : 'First one of these!'; }
  if (G.livewell.length >= 5) { const mn = Math.min(...G.livewell.map((x) => x.w)); note += (note ? ' ' : '') + (w > mn ? `Keeping it culls your ${lbOz(mn)}.` : 'Smaller than your whole limit.'); }
  $('cSp').textContent = sp.name; $('cW').textContent = lbOz(w); $('cL').textContent = `${len.toFixed(1)} in · ${clockStr(G.clock)}`; $('cNote').textContent = note;
  show('catchCard', true);
  focusFirst('catchCard');
  sfx.ding(); rumble(200, 0.5, 0.5);
  G.log.push({ sp: sp.name, id: sp.id, w, len, t: G.clock });
  setHookedSwim(0.05, 6);
}
function finishCatch(keep) {
  const f = G.hooked; if (!f) return;
  const w = f.weight;
  if (keep) {
    if (G.livewell.length < 5) { G.livewell.push({ sp: f.sp.name, id: f.sp.id, w }); toast('In the livewell'); }
    else {
      let mi = 0; G.livewell.forEach((x, i) => { if (x.w < G.livewell[mi].w) mi = i; });
      if (w > G.livewell[mi].w) { toast(`Culled the ${lbOz(G.livewell[mi].w)}`); G.livewell[mi] = { sp: f.sp.name, id: f.sp.id, w }; }
      else toast('Too small to cull. Released.');
    }
    G.log[G.log.length - 1].kept = true;
  } else { splash(new V3(rodTip.x, 0, rodTip.z), 0.6); toast('Released. Good luck, buddy.'); }
  show('catchCard', false);
  G.hooked = null; rehome(f); lureHome(); G.mode = 'aim';
  renderWell();
}

function lureHome() {
  L.state = 'rod'; L.fouled = false; L.snagged = false; L.travel = 0; L.lineOut = 0; L.reelT = 0; L.pauseT = 0;
  for (const f of fishes) if (f.state === 'follow' || f.state === 'strike' || f.state === 'bite') { f.state = 'cool'; f.cool = 8; }
  G.biteFish = null;
  if (G.mode !== 'drive' && G.mode !== 'menu') G.mode = 'aim';
}

function doCast() {
  const lu = LURES[G.lure];
  const p = G.power;
  const dist = Math.max(4, p * lu.cast * rand(0.93, 1.05));
  const dir = (TROLL.has(lu.id) ? new V3(-Math.sin(B.heading), 0, -Math.cos(B.heading)) : aimDir()).applyAxisAngle(UP, rand(-0.05, 0.05) * (1 + (p > 0.95 ? 2 : 0)));
  const to = rodTip.clone().addScaledVector(dir, dist); to.y = 0;
  L.flight = { from: rodTip.clone(), to, t: 0, dur: 0.55 + dist / 32, h: 2 + dist * 0.22 };
  L.state = 'flight'; G.mode = 'flight'; sfx.whoosh(); rodKick = -0.9;
  L.dir.copy(dir).negate();
}

function updateLure(dt) {
  const lu = LURES[G.lure], now = U.uTime.value;
  if (L.state === 'rod') {
    L.pos.copy(rodTip).add(new V3(0, -0.25, 0));
  } else if (L.state === 'flight') {
    const F = L.flight; F.t += dt / F.dur; const t = Math.min(1, F.t);
    L.pos.lerpVectors(F.from, F.to, t); L.pos.y = F.from.y * (1 - t) + F.h * 4 * t * (1 - t);
    if (t >= 1) {
      const by = heightAt(L.pos.x, L.pos.z);
      if (by > -0.08) { toast("That's the bank! Reel it back."); lureHome(); return; }
      const nearDock = cover.docks.some((d) => Math.hypot(L.pos.x - d.x1, L.pos.z - d.z1) < 3);
      L.state = 'water'; G.mode = 'retrieve'; L.pos.y = 0; splash(L.pos, lu.id === 'spoon' || lu.id === 'jig' ? 0.6 : 0.45);
      L.reelT = 0; L.pauseT = 0; L.travel = 0; L.fouled = false; L.snagged = false;
      const h = habitatAt(L.pos.x, L.pos.z);
      if (h.pad > 0.4 && !WEEDLESS.has(lu.id) && Math.random() < 0.3) { L.fouled = true; toast('Hung in the lily pads. Twitch it free.'); }
      if (nearDock && Math.random() < 0.5) toast('Nice skip under the dock.');
    }
  } else if (L.state === 'water' && G.mode === 'retrieve') {
    const toTip = new V3(rodTip.x - L.pos.x, 0, rodTip.z - L.pos.z); const hd = toTip.length(); toTip.divideScalar(hd || 1);
    const bottom = heightAt(L.pos.x, L.pos.z), surf = waveHeight(L.pos.x, L.pos.z, now);
    const reeling = I.primary && !L.snagged;
    const rs = REEL[G.reel - 1];
    L.prev.copy(L.pos);
    if (reeling) { L.reelT += dt; L.pauseT = 0; } else { L.reelT = 0; L.pauseT += dt; }
    if (I.ev.has('twitch')) {
      L.twitchT = now; rodKick = 0.6;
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
      if (L.dart > 0) { L.dart -= dt; hv += 1.3; const side = new V3(-toTip.z, 0, toTip.x).multiplyScalar(Math.sin(now * 13) * 0.8 * dt); L.pos.add(side); }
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
    const mv = L.pos.clone().sub(L.prev); L.speed = mv.length() / Math.max(dt, 1e-3);
    if (L.speed > 0.05) L.dir.copy(mv).normalize();
    if (hd < 2.2 && !(VERT.has(lu.id) && L.pos.y < -1.5)) { lureHome(); }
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
  lureObj.visible = G.mode !== 'catch';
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
    B.throttle += (I.throttle - B.throttle) * Math.min(1, dt * 3);
    const acc = B.throttle > 0 ? B.throttle * 4.5 : B.throttle * 3.5;
    B.speed += acc * dt;
    B.heading -= I.steer * 0.75 * dt * clamp(B.speed / 4, -1, 1);
    if (I.mouseDX) G.camYawOff = clamp(G.camYawOff - I.mouseDX * 0.004, -2.5, 2.5);
    else G.camYawOff *= Math.exp(-dt * 0.6);
  } else {
    B.throttle *= Math.exp(-dt * 4);
    // trolling motor
    if (G.mode !== 'catch' && (I.trollX || I.trollY)) {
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
    if (Math.abs(B.speed) > 3) { toast('Whoa, watch the bank!'); rumble(300, 1, 1); sfx.splash(0.6); }
    B.speed = -B.speed * 0.25; B.drift.set(0, 0, 0);
  } else B.pos.copy(next);
  const t = U.uTime.value, wy = waveHeight(B.pos.x, B.pos.z, t);
  const plane = sstep(3, 10, B.speed);
  boat.position.set(B.pos.x, wy + plane * 0.12 - 0.05, B.pos.z);
  const pitch = -(sstep(1, 6, B.speed) - plane * 0.6) * 0.12 + (waveHeight(B.pos.x + fwd.x * 2, B.pos.z + fwd.z * 2, t) - waveHeight(B.pos.x - fwd.x * 2, B.pos.z - fwd.z * 2, t)) * -0.2;
  const roll = I.steer * B.speed * 0.006 * (G.mode === 'drive' ? 1 : 0) + Math.sin(t * 1.3) * waveState.amp * 0.15;
  boat.rotation.set(pitch, B.heading, roll, 'YXZ');
  // angler faces aim / lure
  let face = G.aimYaw;
  if (L.state === 'water' && G.mode !== 'aim' && G.mode !== 'charge') face = Math.atan2(L.pos.x - B.pos.x, L.pos.z - B.pos.z);
  if (G.hooked && G.mode === 'fight') face = Math.atan2(G.hooked.pos.x - B.pos.x, G.hooked.pos.z - B.pos.z);
  if (G.mode === 'catch') face = G.catchFace;
  if (G.mode === 'drive') face = B.heading;
  angler.rotation.y = face - B.heading;
  angler.position.set(G.mode === 'drive' ? 0.55 : 0, 0.34, G.mode === 'drive' ? -0.75 : 1.9);
  boat.userData.motor.rotation.y = -I.steer * 0.4 * (G.mode === 'drive' ? 1 : 0);
}

// ---------- rod + line ----------
const tmpA = new V3(), tmpB = new V3();
function updateRod(dt) {
  const aw = bowWorld();
  const face = angler.rotation.y + B.heading;
  const dir = new V3(Math.sin(face), 0, Math.cos(face)), right = new V3(dir.z, 0, -dir.x);
  if (angler.userData.pose) { angler.userData.pose(G.mode, G.power || 0, dt); angler.userData.handR.getWorldPosition(rodBase); }
  else { boat.userData.handR.getWorldPosition(rodBase); rodBase.addScaledVector(dir, -0.12).addScaledVector(UP, -0.05); }
  let pitch = 0.85, yawOff = 0, bend = 0, lineDir = new V3(0, -1, 0);
  if (G.mode === 'charge') pitch = 0.85 + G.power * 1.2;
  if (G.mode === 'retrieve' || G.mode === 'bite') pitch = 0.45;
  if (G.mode === 'fight') { pitch = 1.0; yawOff = -I.steer * 0.7; bend = clamp(G.F ? G.F.Td / G.line : 0, 0, 1) * 1.2 + 0.1; }
  if (G.mode === 'drive') pitch = 1.2;
  rodKick *= Math.exp(-dt * 6);
  rodPitch += (pitch + rodKick - rodPitch) * Math.min(1, dt * (G.mode === 'flight' ? 20 : 8));
  rodYaw += (yawOff - rodYaw) * Math.min(1, dt * 5);
  const d0 = dir.clone().applyAxisAngle(UP, rodYaw).multiplyScalar(Math.cos(rodPitch)).addScaledVector(UP, Math.sin(rodPitch)).normalize();
  if (G.mode === 'catch' && G.hooked && G.hooked.lm <= 1.3 && angler.userData.holdFish) {
    const f = G.hooked, fw = new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw));
    angler.userData.holdFish(f.pos.clone().addScaledVector(fw, f.lm * 0.42).addScaledVector(UP, f.lm * 0.02), f.pos.clone().addScaledVector(fw, -f.lm * 0.12).addScaledVector(UP, -f.lm * 0.16).addScaledVector(angler.getWorldPosition(new V3()).sub(f.pos).setY(0).normalize(), 0.05));
  } else if (angler.userData.leftHand) { if (G.mode === 'charge' || G.mode === 'flight') angler.userData.leftHand(bowWorld().add(new V3(0, 0.95, 0)).addScaledVector(dir, 0.25).addScaledVector(right, -0.1)); else angler.userData.leftHand(rodBase.clone().addScaledVector(d0, 0.1).addScaledVector(UP, -0.03)); }
  if (L.state !== 'rod') { lineDir = L.pos.clone().sub(rodBase).normalize(); if (G.mode === 'retrieve' && I.primary) bend = Math.max(bend, 0.12); if (G.mode === 'bite') bend = 0.5; }
  const p = rodBase.clone(), seg = ROD_LEN / ROD_N;
  for (let i = 0; i < ROD_N; i++) {
    const s = (i + 0.5) / ROD_N;
    tmpA.copy(d0).lerp(lineDir, clamp(bend * s * s, 0, 0.95)).normalize();
    const m = rodSegs[i];
    m.position.copy(p);
    m.quaternion.setFromUnitVectors(UP, tmpA);
    const r = 0.012 * (1 - s * 0.8) + 0.002 + (i < 2 ? 0.006 : 0);
    m.scale.set(r, seg, r);
    p.addScaledVector(tmpA, seg);
  }
  rodTip.copy(p);
  reelMesh.position.copy(rodBase).addScaledVector(d0, 0.3).addScaledVector(UP, -0.05);
  reelMesh.quaternion.setFromUnitVectors(UP, right);
  const vis = G.mode !== 'drive' && G.mode !== 'menu' && G.mode !== 'catch';
  for (const m of rodSegs) m.visible = vis; reelMesh.visible = vis;

  // line
  const a = lineGeo.attributes.position.array;
  const end = L.pos;
  const dist = rodTip.distanceTo(end);
  let sag = 0;
  if (L.state === 'flight') sag = dist * 0.03;
  else if (L.state === 'water') sag = G.F ? (G.F.slack ? dist * 0.12 : (1 - clamp(G.F.Td / G.line, 0, 1)) * dist * 0.04) : (I.primary ? dist * 0.02 : dist * 0.07);
  const ctrl = tmpB.copy(rodTip).lerp(end, 0.5); ctrl.y -= sag;
  for (let i = 0; i < LINE_PTS; i++) {
    const t = i / (LINE_PTS - 1), u = 1 - t;
    a[i * 3] = u * u * rodTip.x + 2 * u * t * ctrl.x + t * t * end.x;
    a[i * 3 + 1] = Math.max(u * u * rodTip.y + 2 * u * t * ctrl.y + t * t * end.y, L.state === 'water' ? Math.min(end.y, -0.0) + (end.y - 0) * 0 : -99);
    a[i * 3 + 2] = u * u * rodTip.z + 2 * u * t * ctrl.z + t * t * end.z;
    if (L.state === 'water') a[i * 3 + 1] = Math.max(a[i * 3 + 1], end.y + (a[i * 3 + 1] - end.y) * 1);
  }
  lineGeo.attributes.position.needsUpdate = true;
  lineMesh.visible = vis;
}

// ---------- camera ----------
const camPos = new V3(), camLook = new V3();
let camInit = false;
function updateCamera(dt) {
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
  if (m === 'menu') {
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
    f.pos.copy(aw).addScaledVector(UP, 1.35).addScaledVector(d, 0.55);
    f.yaw = Math.atan2(-r.x, -r.z) + Math.sin(t * 0.8) * 0.15; f.pitch = 0; f.syncMesh(); f.mesh.visible = true;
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
  G.camUnder = camera.position.y < waveHeight(camera.position.x, camera.position.z, t) - 0.02;
}

// ---------- sonar + map ----------
const sonar = $('sonar'), sctx = sonar.getContext('2d');
const sonarTex = new THREE.CanvasTexture(sonar); sonarTex.colorSpace = THREE.SRGBColorSpace; boat.userData.screen.material.map = sonarTex; boat.userData.screen.material.needsUpdate = true;
let sonarT = 0;
function updateSonar(dt) {
  sonarT += dt; if (sonarT < 0.05) return; sonarT = 0;
  const W = sonar.width, H = sonar.height;
  sctx.drawImage(sonar, -1, 0);
  const depth = Math.max(0.3, -heightAt(B.pos.x, B.pos.z));
  const ft = depth * 3.281, range = Math.max(10, Math.ceil((ft + 6) / 10) * 10);
  const yb = ft / range * H;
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
  else if (m === 'retrieve') ptxt = L.snagged ? 'Snagged!' : L.fouled ? 'Fouled. Twitch it clean' : (L.travel < 0.1 && L.pauseT < 3 ? P('reel') : '');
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
    $('lineTxt').textContent = `Line out ${(F.line * 3.281).toFixed(0)} ft · Drag ${G.drag.toFixed(1)} lb`;
    const side = F.lateral > 0 ? 'left' : F.lateral < 0 ? 'right' : '';
    const k = G.input === 'pad' ? 'stick' : G.input === 'touch' ? 'stick' : 'A/D';
    $('rodSide').textContent = side ? `Fish running ${side === 'left' ? 'right' : 'left'} · sweep rod ${side} (${k})` : '';
  }
  hudT -= dt; if (hudT > 0) return; hudT = 0.2;
  $('clock').textContent = clockStr(G.clock) + (G.game === 'tour' ? ' · Day ' + G.day : '');
  $('wx').textContent = `${G.weather.name} · Wind ${G.wind.toFixed(0)} mph · Water ${G.temp}°F`;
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
function padNav(ev) {
  const scr = anyScreen(); if (!scr) return false;
  const f = focusables(scr); if (!f.length) return true;
  if (ev.has('navDown') || ev.has('navRight')) focusIdx = (focusIdx + 1) % f.length;
  if (ev.has('navUp') || ev.has('navLeft')) focusIdx = (focusIdx - 1 + f.length) % f.length;
  focusIdx = Math.min(focusIdx, f.length - 1);
  f.forEach((b, i) => b.classList.toggle('sel', i === focusIdx && G.input === 'pad'));
  if (ev.has('padA')) f[focusIdx].click();
  if (ev.has('padB') || ev.has('pause') && scr.id !== 'menu') {
    if (scr.id === 'tackle') closeTackle(); else if (scr.id === 'help') show('help', false); else if (scr.id === 'pause') resume();
  }
  return true;
}
function buildTackle() {
  $('lureGrid').innerHTML = LURES.map((lu, i) => `<button class="lure${i === G.lure ? ' sel' : ''}" data-i="${i}"><b>${lu.name}</b><small>${lu.info}</small><span class="sw">${lu.colors.map((c, j) => `<i data-c="${j}" title="${c[0]}" class="${j === G.colors[i] && i === G.lure ? 'sel' : ''}" style="background:linear-gradient(135deg,#${c[1].toString(16).padStart(6, '0')} 55%,#${c[2].toString(16).padStart(6, '0')} 55%)"></i>`).join('')}</span><small class="cn">${lu.colors[G.colors[i]][0]}</small></button>`).join('');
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
function pause() { if (G.mode === 'menu' || G.mode === 'paused' || G.mode === 'results') return; G.prev = G.mode; G.mode = 'paused'; show('pause', true); focusFirst('pause'); }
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
function toMenu() {
  if (G.mp) { G.mp = null; $('mpBoard').hidden = true; localStorage.removeItem('rl_mp'); }
  G.mode = 'menu'; document.body.classList.add('inmenu'); show('menu', true); focusFirst('menu');
  $('best').textContent = bestTour ? `Best tournament bag: ${lbOz(bestTour)}` : '';
}
function newDay() {
  G.weather = WEATHERS[Math.floor(Math.random() * WEATHERS.length)];
  G.wind = rand(...G.weather.wind); G.temp = Math.round(rand(66, 78));
}
function startGame(kind, nextDay) {
  sfx.init();
  G.game = kind; G.clock = kind === 'tour' ? 6 * 60 : 6.5 * 60; G.ended = false;
  if (nextDay) G.day++; else G.day = 1;
  G.livewell = []; G.log = []; newDay();
  placeBoatStart(); lureHome(); G.mode = 'drive';
  show('menu', false); document.body.classList.remove('inmenu'); renderWell();
  toast(kind === 'tour' ? `Tournament day: best five fish by 6 PM. ${G.weather.name}.` : `Free fishing. ${G.weather.name} morning.`, 3.5);
}
function endTournament() {
  G.mode = 'results'; G.ended = true; Online.results();
  const total = G.livewell.reduce((s, x) => s + x.w, 0);
  const ws = G.livewell.slice().sort((a, b) => b.w - a.w);
  $('resT').innerHTML = ws.length ? ws.map((x) => `<tr><td>${x.sp}</td><td style="text-align:right">${lbOz(x.w)}</td></tr>`).join('') : '<tr><td>No fish weighed. Tough day on the water.</td></tr>';
  $('resTotal').textContent = lbOz(total);
  let note = `${G.log.length} fish caught today.`;
  if (total > bestTour) { bestTour = total; saveRecords(); if (total > 0) note += ' New best bag!'; }
  $('resNote').textContent = note;
  show('results', true); focusFirst('results');
}

// ---------- hot reload state ----------
function snapshot() {
  return { game: G.game, clock: G.clock, day: G.day, wi: WEATHERS.indexOf(G.weather), wind: G.wind, temp: G.temp, livewell: G.livewell, log: G.log, lure: G.lure, colors: G.colors, line: G.line, drag: G.drag, reel: G.reel, bx: B.pos.x, bz: B.pos.z, bh: B.heading, lake: LAKE.id, playing: !['menu', 'results'].includes(G.mode) };
}

// ---------- main loop ----------
const clockRate = 720 / 900; // 12 game hours in 15 real minutes
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  step(dt);
  updateEnvMap();
  renderReflection();
  composer.render();
  requestAnimationFrame(frame);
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
    if (G.mode !== 'catch') G.clock += dt * clockRate;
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
      G.aimYaw -= (I.steer * 0.8 * dt + I.mouseDX * 0.003);
      G.power += G.powerDir * dt * 1.1; if (G.power > 1) { G.power = 1; G.powerDir = -1; } if (G.power < 0.05 && G.powerDir < 0) { G.powerDir = 1; }
      if (!I.primary) doCast();
    } else if (m === 'retrieve') {
      if (ev.has('mode')) { lureHome(); G.mode = 'drive'; }
      else if (ev.has('recast')) { lureHome(); G.wasPrimary = true; toast('Reeled in. Cast again.', 1.2); }
      if (ev.has('lure')) toast('Reel in first. Tap RE-CAST to bring it straight back.');
    } else if (m === 'bite') {
      G.biteT += dt;
      if (ev.has('hook')) tryHook();
      else if (G.biteT > G.biteWin) { const f = G.biteFish; if (f) { f.state = 'cool'; f.cool = 20; } G.biteFish = null; G.mode = 'retrieve'; toast('He spit it. Too slow!'); }
      else if (G.biteFish) { const f = G.biteFish; L.pos.copy(f.pos).add(new V3(Math.sin(f.yaw), 0, Math.cos(f.yaw)).multiplyScalar(f.lm * 0.5)); }
    } else if (m === 'fight') {
      updateFight(dt);
    } else if (m === 'catch') {
      if (ev.has('keep') || (G.input !== 'pad' && false)) finishCatch(true);
      else if (ev.has('release')) finishCatch(false);
    }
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
  if (world.lod) { const cp = camera.position; for (const m of world.lod) { const bs = m.boundingSphere; m.visible = !bs || bs.center.distanceTo(cp) - bs.radius < m.userData.maxDist; } }
  updateSplashes(dt);
  updateWake(dt);
  sfx.update(dt, {
    under, wind: G.wind, motor: G.mode === 'drive' ? Math.abs(B.throttle) * 0.6 + Math.abs(B.speed) / 17 * 0.5 : (Math.abs(I.trollX) + Math.abs(I.trollY) > 0 ? 0.03 : 0),
    drag: G.F ? G.F.slip : 0, reel: (G.mode === 'retrieve' || G.mode === 'fight') && I.primary ? G.reel : 0, daylight: G.light,
  });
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
  if (!/norun/.test(location.search)) requestAnimationFrame(frame);
}
if (hot && hot.ready) hot.ready(boot); else boot(hot && hot.data);
Online.init({ G, LAKE, LAKES, chooseLake, WEATHERS, startGame, toast, lbOz, show, speciesName: (id) => (SPECIES_ALL.find((x) => x.id === id) || { name: id }).name, lakeName: (id) => (LAKES.find((l) => l.id === id) || { name: id }).name });
window.__cover = cover; window.__rl = { G, B, L, fishes, step, assetsReady, skyBlend, world, shorePoint, heightAt, tie: () => tieLure(), lureObj, landFish: () => landFish(), startFight: (f) => startFight(f), renderer, scene, camera, startGame, I, render: () => { updateEnvMap(); renderReflection(); composer.render(); } };
