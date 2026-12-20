// Species, fish models and fish behaviour.
import * as THREE from 'three';
import { patchUnderwater, heightAt, habitatAt, rng, U, LAKE } from './world.js';

// a: weight(lb) = a * length(in)^3
const FRESH = [
  { id: 'lmb', name: 'Largemouth Bass', a: 0.00056, min: 0.8, mean: 2.6, max: 11.5, count: 70, depth: [0.8, 6], mode: 'cover', H: 0.27, Wd: 0.17, ex: [0.45, 1.1], fight: 1.0, speed: 1.0, jump: 0.65, stamina: 1.0, low: 0.5,
    hab: { weed: 1, pad: 1, wood: 1, dock: 0.9, rock: 0.3, open: 0.05 }, lures: { worm: 1, spin: 0.9, top: 0.85, crank: 0.8, jig: 0.85, jerk: 0.65, inline: 0.6, spoon: 0.5 }, fin: 0x6f7a42, pts: 1.0 },
  { id: 'smb', name: 'Smallmouth Bass', a: 0.000514, min: 0.8, mean: 2.1, max: 7, count: 45, depth: [2.5, 9], mode: 'bottom', H: 0.25, Wd: 0.15, ex: [0.45, 1.1], fight: 1.3, speed: 1.15, jump: 0.9, stamina: 1.2, low: 0.3,
    hab: { weed: 0.2, pad: 0, wood: 0.4, dock: 0.2, rock: 1, open: 0.1 }, lures: { jig: 1, crank: 0.9, jerk: 0.9, inline: 0.8, worm: 0.75, spin: 0.6, top: 0.6, spoon: 0.5 }, fin: 0x8a7444, pts: 1.1 },
  { id: 'pike', name: 'Northern Pike', a: 0.000278, min: 2.5, mean: 6, max: 24, count: 30, depth: [1.5, 6], mode: 'cover', H: 0.15, Wd: 0.11, ex: [0.3, 0.75], fight: 1.1, speed: 1.4, jump: 0.25, stamina: 0.9, low: 0.2,
    hab: { weed: 1, pad: 0.6, wood: 0.3, dock: 0.2, rock: 0.2, open: 0.1 }, lures: { spin: 1, spoon: 1, jerk: 0.9, inline: 0.9, crank: 0.7, top: 0.6, worm: 0.3, jig: 0.4 }, fin: 0x8a5a2a, pts: 0.8 },
  { id: 'musky', name: 'Muskellunge', a: 0.000266, min: 9, mean: 17, max: 42, count: 7, depth: [2, 8], mode: 'cover', H: 0.16, Wd: 0.11, ex: [0.3, 0.75], fight: 1.35, speed: 1.4, jump: 0.35, stamina: 1.3, low: 0.4,
    hab: { weed: 1, pad: 0.2, wood: 0.4, dock: 0, rock: 0.6, open: 0.2 }, lures: { jerk: 1, inline: 1, spin: 0.9, top: 0.8, crank: 0.7, spoon: 0.5, worm: 0.1, jig: 0.3 }, fin: 0x7a6a50, pts: 1.5, picky: 0.35 },
  { id: 'wall', name: 'Walleye', a: 0.000375, min: 0.9, mean: 2.4, max: 11, count: 45, depth: [4, 13], mode: 'bottom', H: 0.18, Wd: 0.13, ex: [0.4, 0.95], fight: 0.7, speed: 0.9, jump: 0, stamina: 0.8, low: 1.0,
    hab: { weed: 0.2, pad: 0, wood: 0.3, dock: 0, rock: 1, open: 0.4 }, lures: { jig: 1, crank: 0.9, spoon: 0.7, jerk: 0.7, worm: 0.6, inline: 0.6, spin: 0.4, top: 0.05 }, fin: 0x9a8a5a, pts: 1.0 },
  { id: 'perch', name: 'Yellow Perch', a: 0.00045, min: 0.15, mean: 0.45, max: 2, count: 60, depth: [1.5, 8], mode: 'bottom', H: 0.24, Wd: 0.13, ex: [0.45, 1.1], fight: 0.5, speed: 0.8, jump: 0, stamina: 0.6, low: 0.1,
    hab: { weed: 0.8, pad: 0.2, wood: 0.3, dock: 0.4, rock: 0.6, open: 0.2 }, lures: { jig: 0.95, inline: 0.85, worm: 0.7, spoon: 0.6, crank: 0.4, spin: 0.4, jerk: 0.3, top: 0.05 }, fin: 0xd8782a, pts: 0.6 },
  { id: 'gill', name: 'Bluegill', a: 0.00078, min: 0.15, mean: 0.4, max: 1.8, count: 60, depth: [0.5, 4], mode: 'cover', H: 0.46, Wd: 0.14, ex: [0.6, 1.2], fight: 0.6, speed: 0.8, jump: 0, stamina: 0.6, low: 0.1,
    hab: { weed: 0.9, pad: 1, wood: 0.5, dock: 1, rock: 0.2, open: 0 }, lures: { worm: 0.9, jig: 0.7, inline: 0.7, top: 0.3, spin: 0.25, crank: 0.15, jerk: 0.1, spoon: 0.15 }, fin: 0x405a50, pts: 0.6 },
  { id: 'crap', name: 'Black Crappie', a: 0.00058, min: 0.3, mean: 0.8, max: 3.2, count: 50, depth: [1.5, 6], mode: 'suspend', H: 0.38, Wd: 0.12, ex: [0.55, 1.1], fight: 0.5, speed: 0.8, jump: 0, stamina: 0.6, low: 0.6,
    hab: { weed: 0.4, pad: 0.1, wood: 1, dock: 0.8, rock: 0.1, open: 0.1 }, lures: { jig: 1, inline: 0.85, spin: 0.4, worm: 0.4, crank: 0.3, spoon: 0.4, jerk: 0.3, top: 0.05 }, fin: 0x707860, pts: 0.7 },
  { id: 'cat', name: 'Channel Catfish', a: 0.00036, min: 1.5, mean: 5, max: 30, count: 30, depth: [5, 17], mode: 'bottom', H: 0.17, Wd: 0.16, ex: [0.3, 0.95], fight: 1.2, speed: 0.9, jump: 0, stamina: 1.3, low: 0.9,
    hab: { weed: 0, pad: 0, wood: 0.6, dock: 0.2, rock: 0.2, open: 1 }, lures: { worm: 0.8, jig: 0.6, spoon: 0.3, crank: 0.3, inline: 0.2, spin: 0.2, jerk: 0.1, top: 0.0 }, fin: 0x5a6468, pts: 0.7 },
];
// saltwater: pelagics roam open water near the surface; reef fish hold on rock, coral and wrecks
const O = (o) => Object.assign({ weed: 0, pad: 0, wood: 0, dock: 0, rock: 0, open: 0 }, o);
const SALT = [
  { id: 'marlin', name: 'Blue Marlin', a: 0.000137, min: 120, mean: 280, max: 900, count: 9, depth: [60, 999], mode: 'pelagic', H: 0.2, Wd: 0.12, ex: [0.35, 0.9], fight: 0.22, speed: 3.2, jump: 1, stamina: 2.2, low: 0.3,
    hab: O({ open: 1 }), lures: { troll: 1, bally: 0.8, diver: 0.4, spop: 0.1 }, fin: 0x1a2a5a, pts: 4, sense: 3.5, bill: 0.24, tail: 1.6, salt: true },
  { id: 'sail', name: 'Sailfish', a: 0.0000823, min: 30, mean: 55, max: 120, count: 12, depth: [40, 999], mode: 'pelagic', H: 0.16, Wd: 0.09, ex: [0.35, 0.9], fight: 0.45, speed: 3, jump: 1.2, stamina: 1.3, low: 0.3,
    hab: O({ open: 1 }), lures: { bally: 1, troll: 0.7, diver: 0.3, spop: 0.3 }, fin: 0x1a2050, pts: 3, sense: 3, bill: 0.22, sail: 1, tail: 1.4, salt: true },
  { id: 'tuna', name: 'Yellowfin Tuna', a: 0.0008, min: 15, mean: 60, max: 300, count: 30, depth: [40, 999], mode: 'pelagic', H: 0.27, Wd: 0.2, ex: [0.4, 1.2], fight: 0.4, speed: 2.6, jump: 0, stamina: 2, low: 0.5,
    hab: O({ open: 1, rock: 0.4 }), lures: { troll: 0.9, diver: 0.9, spop: 0.8, vjig: 0.8, bally: 0.6 }, fin: 0xd8b030, pts: 2, sense: 2.6, tail: 1.5, salt: true },
  { id: 'mahi', name: 'Mahi-mahi', a: 0.000274, min: 5, mean: 18, max: 70, count: 30, depth: [20, 999], mode: 'pelagic', H: 0.28, Wd: 0.09, ex: [0.25, 1.3], fight: 0.6, speed: 2.4, jump: 1, stamina: 1, low: 0.3,
    hab: O({ open: 0.5, weed: 1 }), lures: { bally: 1, troll: 0.9, spop: 0.9, buck: 0.6, diver: 0.5 }, fin: 0x2a8a8a, pts: 1.6, sense: 2.6, tail: 1.3, salt: true },
  { id: 'wahoo', name: 'Wahoo', a: 0.000185, min: 15, mean: 35, max: 140, count: 14, depth: [40, 999], mode: 'pelagic', H: 0.13, Wd: 0.1, ex: [0.4, 0.9], fight: 0.55, speed: 3.5, jump: 0.1, stamina: 1.1, low: 0.4,
    hab: O({ open: 1 }), lures: { diver: 1, troll: 0.8, bally: 0.6 }, fin: 0x2a3a5a, pts: 2.2, sense: 2.6, tail: 1.3, salt: true },
  { id: 'king', name: 'King Mackerel', a: 0.00022, min: 6, mean: 18, max: 80, count: 26, depth: [10, 80], mode: 'pelagic', H: 0.14, Wd: 0.1, ex: [0.4, 0.9], fight: 0.7, speed: 2.6, jump: 0.3, stamina: 1, low: 0.5,
    hab: O({ open: 1, rock: 0.6 }), lures: { bally: 1, diver: 0.9, troll: 0.6, buck: 0.7, vjig: 0.6, spop: 0.3 }, fin: 0x4a5a6a, pts: 1.2, sense: 2.2, tail: 1.2, salt: true },
  { id: 'snapper', name: 'Red Snapper', a: 0.000547, min: 2, mean: 8, max: 40, count: 70, depth: [12, 90], mode: 'bottom', H: 0.33, Wd: 0.14, ex: [0.45, 1.1], fight: 0.9, speed: 1.2, jump: 0, stamina: 1.1, low: 0.4,
    hab: O({ rock: 1, open: 0.08 }), lures: { chunk: 1, buck: 0.8, vjig: 0.7 }, fin: 0xc8403a, pts: 1.1, salt: true },
  { id: 'grouper', name: 'Gag Grouper', a: 0.000536, min: 5, mean: 18, max: 70, count: 40, depth: [12, 100], mode: 'bottom', H: 0.28, Wd: 0.18, ex: [0.4, 1.0], fight: 0.85, speed: 1.1, jump: 0, stamina: 1.4, low: 0.5,
    hab: O({ rock: 1 }), lures: { chunk: 1, vjig: 0.8, buck: 0.7, diver: 0.3 }, fin: 0x4a4a40, pts: 1.4, salt: true },
  { id: 'aj', name: 'Greater Amberjack', a: 0.000439, min: 10, mean: 35, max: 150, count: 30, depth: [15, 120], mode: 'suspend', H: 0.25, Wd: 0.14, ex: [0.4, 1.0], fight: 0.65, speed: 1.9, jump: 0, stamina: 1.8, low: 0.4,
    hab: O({ rock: 1, open: 0.2 }), lures: { vjig: 1, buck: 0.8, chunk: 0.6, diver: 0.4, spop: 0.3 }, fin: 0x8a8050, pts: 1.5, tail: 1.2, salt: true },
  { id: 'cuda', name: 'Great Barracuda', a: 0.00018, min: 4, mean: 14, max: 80, count: 22, depth: [5, 60], mode: 'suspend', H: 0.13, Wd: 0.1, ex: [0.3, 0.75], fight: 0.7, speed: 3, jump: 0.5, stamina: 0.8, low: 0.3,
    hab: O({ rock: 0.8, open: 0.4 }), lures: { spop: 1, buck: 0.8, diver: 0.7, troll: 0.5, bally: 0.4 }, fin: 0x3a4a4a, pts: 0.9, salt: true },
];
export const SPECIES = LAKE.salt ? SALT : FRESH;
export const SPECIES_ALL = [...FRESH, ...SALT];

export function lengthIn(sp, w) { return Math.cbrt(w / sp.a); }

// ---------- textures ----------
function paintFish(sp) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d'); const R = rng(sp.id.length * 977 + sp.id.charCodeAt(0));
  const pal = {
    lmb: ['#2d3a1a', '#7b8a48', '#ebe6c9'], smb: ['#4a3d22', '#9a8248', '#ece2c4'], pike: ['#24331a', '#4d6a32', '#efeedd'],
    musky: ['#3e4232', '#a3a283', '#efeee2'], wall: ['#3d331b', '#b39a4c', '#f4f1e4'], perch: ['#4a4a18', '#d9c44a', '#f2efd6'],
    gill: ['#283a2e', '#6c7f6a', '#e8a23a'], crap: ['#3c4830', '#bcc4ad', '#eef0e6'], cat: ['#3c454c', '#8d969c', '#f1f2ef'],
    marlin: ['#0e1c44', '#3a5ea8', '#e8eef4'], sail: ['#121a38', '#3a4a8a', '#dde4ee'], tuna: ['#0e1838', '#5a6a7a', '#e8ecef'],
    mahi: ['#1a6a3a', '#5aaa48', '#f2d23a'], wahoo: ['#18284a', '#6a8aaa', '#e8eef2'], king: ['#34444f', '#9aa8b4', '#eef2f4'],
    snapper: ['#9a2024', '#e05a4a', '#f4c8c0'], grouper: ['#36362f', '#7a7466', '#c8c0b0'], aj: ['#4a5236', '#b8b080', '#ece8dc'], cuda: ['#26363a', '#9aa8a8', '#eef0ef'],
  }[sp.id];
  // v: 0 belly, .5 back, 1 belly (y on canvas = v * 256)
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, pal[2]); grd.addColorStop(0.18, pal[1]); grd.addColorStop(0.42, pal[0]); grd.addColorStop(0.5, pal[0]);
  grd.addColorStop(0.58, pal[0]); grd.addColorStop(0.82, pal[1]); grd.addColorStop(1, pal[2]);
  g.fillStyle = grd; g.fillRect(0, 0, 512, 256);
  const both = (fn) => { fn(false); fn(true); };
  const Y = (v, m) => (m ? 1 - v : v) * 256; // mirror around back
  g.globalAlpha = 1;
  if (sp.id === 'lmb') both((m) => {
    g.fillStyle = 'rgba(20,28,10,.75)';
    for (let x = 40; x < 470; x += 7) { const w = 10 + R() * 12; g.beginPath(); g.ellipse(x, Y(0.27 + Math.sin(x * 0.05) * 0.015, m), 7, w * 0.5, 0, 0, 7); g.fill(); }
  });
  if (sp.id === 'smb') both((m) => { g.fillStyle = 'rgba(40,30,10,.35)'; for (let i = 0; i < 10; i++) { const x = 90 + i * 38; g.fillRect(x, Y(0.2, m) - (m ? 0 : 60), 14, 60); } });
  if (sp.id === 'pike') both((m) => { g.fillStyle = '#d5d79b'; for (let x = 60; x < 480; x += 16) for (let v = 0.16; v < 0.44; v += 0.065) { g.beginPath(); g.ellipse(x + (v * 100 % 8), Y(v, m), 5, 3, 0.2, 0, 7); g.fill(); } });
  if (sp.id === 'musky') both((m) => { g.fillStyle = 'rgba(40,45,30,.55)'; for (let x = 70; x < 480; x += 22) { g.beginPath(); g.moveTo(x, Y(0.48, m)); g.lineTo(x + 9, Y(0.48, m)); g.lineTo(x + 3 + R() * 8, Y(0.12, m)); g.lineTo(x - 4, Y(0.12, m)); g.fill(); } });
  if (sp.id === 'wall') both((m) => { g.fillStyle = 'rgba(30,24,10,.55)'; for (const x of [120, 210, 300, 390]) { g.beginPath(); g.ellipse(x, Y(0.42, m), 26, 22, 0, 0, 7); g.fill(); } });
  if (sp.id === 'perch') both((m) => { g.fillStyle = 'rgba(30,34,10,.7)'; for (let i = 0; i < 7; i++) { const x = 100 + i * 50; g.beginPath(); g.moveTo(x, Y(0.5, m)); g.lineTo(x + 16, Y(0.5, m)); g.lineTo(x + 6, Y(0.17, m)); g.lineTo(x - 2, Y(0.17, m)); g.fill(); } });
  if (sp.id === 'gill') both((m) => {
    g.fillStyle = 'rgba(30,40,60,.35)'; for (let i = 0; i < 7; i++) g.fillRect(110 + i * 45, Y(0.45, m) - (m ? 0 : 0), 16, (m ? -1 : 1) * -70);
    g.fillStyle = '#0d0f14'; g.beginPath(); g.ellipse(118, Y(0.33, m), 12, 10, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(80,120,200,.35)'; g.fillRect(0, Y(0.1, m) - 6, 140, 12);
  });
  if (sp.id === 'crap') both((m) => { g.fillStyle = 'rgba(15,20,12,.8)'; for (let i = 0; i < 200; i++) { g.beginPath(); g.ellipse(40 + R() * 440, Y(0.12 + R() * 0.36, m), 2 + R() * 6, 2 + R() * 4, R() * 3, 0, 7); g.fill(); } });
  if (sp.id === 'marlin') both((m) => { g.fillStyle = 'rgba(150,200,255,.45)'; for (let i = 0; i < 14; i++) g.fillRect(90 + i * 27, Y(0.18, m) - (m ? 0 : 50), 5, 50); });
  if (sp.id === 'sail') both((m) => { g.fillStyle = 'rgba(170,200,255,.5)'; for (let i = 0; i < 16; i++) for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(90 + i * 24, Y(0.15 + k * 0.06, m), 3, 0, 7); g.fill(); } });
  if (sp.id === 'tuna') both((m) => { g.fillStyle = 'rgba(240,200,40,.75)'; g.fillRect(40, Y(0.31, m) - 5, 420, 10); });
  if (sp.id === 'mahi') both((m) => { g.fillStyle = 'rgba(60,140,220,.7)'; for (let i = 0; i < 90; i++) { g.beginPath(); g.arc(50 + R() * 420, Y(0.18 + R() * 0.3, m), 2 + R() * 2, 0, 7); g.fill(); } });
  if (sp.id === 'wahoo') both((m) => { g.fillStyle = 'rgba(30,50,90,.6)'; for (let i = 0; i < 26; i++) g.fillRect(80 + i * 15, Y(0.22, m) - (m ? 0 : 55), 5, 55); });
  if (sp.id === 'grouper') both((m) => { g.strokeStyle = 'rgba(40,40,36,.6)'; g.lineWidth = 3; for (let i = 0; i < 30; i++) { g.beginPath(); const x = 60 + R() * 400, y = Y(0.15 + R() * 0.3, m); g.moveTo(x, y); g.quadraticCurveTo(x + 10, y + 8, x + 20, y - 2); g.stroke(); } });
  if (sp.id === 'aj') both((m) => { g.fillStyle = 'rgba(200,170,60,.6)'; g.fillRect(40, Y(0.32, m) - 4, 430, 8); g.fillStyle = 'rgba(30,30,20,.6)'; g.fillRect(20, Y(0.4, m) - 6, 60, 12); });
  if (sp.id === 'cuda') both((m) => { g.fillStyle = 'rgba(20,30,30,.55)'; for (let i = 0; i < 18; i++) g.fillRect(70 + i * 22, Y(0.38, m) - (m ? 0 : 30), 9, 30); for (let i = 0; i < 40; i++) { g.beginPath(); g.arc(200 + R() * 260, Y(0.2 + R() * 0.15, m), 3, 0, 7); g.fill(); } });
  if (sp.id === 'cat') both((m) => { g.fillStyle = 'rgba(10,12,14,.7)'; for (let i = 0; i < 25; i++) { g.beginPath(); g.arc(80 + R() * 380, Y(0.25 + R() * 0.2, m), 2.5, 0, 7); g.fill(); } });
  // speckle
  for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,255,255'},${0.04 + R() * 0.05})`; g.fillRect(R() * 512, R() * 256, 2, 2); }
  both((m) => {
    // lateral line
    g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(80, Y(0.31, m)); g.quadraticCurveTo(250, Y(0.33, m), 470, Y(0.25, m)); g.stroke();
    // gill plate
    g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 3; g.beginPath(); g.arc(70, Y(0.25, m), 52, -0.9, 0.9); g.stroke();
    // eye
    const eyeC = sp.id === 'wall' ? '#d8d4b8' : sp.id === 'smb' ? '#8a1a10' : '#c9a23a';
    g.fillStyle = eyeC; g.beginPath(); g.arc(30, Y(0.34, m), 9, 0, 7); g.fill();
    g.fillStyle = '#050505'; g.beginPath(); g.arc(30, Y(0.34, m), 5.5, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.arc(28, Y(0.34, m) - 2, 1.8, 0, 7); g.fill();
  });
  // mouth
  g.fillStyle = 'rgba(20,10,10,.6)'; g.fillRect(0, 0, 10, 256);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}

function scaleTex() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#808080'; g.fillRect(0, 0, 512, 256);
  for (let y = -1; y < 34; y++) for (let x = -1; x < 70; x++) {
    const cx = x * 7.5 + (y % 2 ? 3.75 : 0), cy = y * 7.8;
    const gr = g.createRadialGradient(cx - 1, cy - 1, 0.5, cx, cy, 5.2);
    gr.addColorStop(0, '#b0b0b0'); gr.addColorStop(0.8, '#7a7a7a'); gr.addColorStop(1, '#4a4a4a');
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, 5.2, 0, 7); g.fill();
  }
  g.fillStyle = '#808080'; g.fillRect(0, 0, 70, 256);
  const t = new THREE.CanvasTexture(c); return t;
}
function finTex(hex) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256; const g = c.getContext('2d');
  const col = '#' + hex.toString(16).padStart(6, '0');
  g.fillStyle = col; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 2;
  for (let i = 0; i < 40; i++) { g.beginPath(); g.moveTo(128, 128); g.lineTo(i * 6.4, i % 2 ? 0 : 256); g.stroke(); }
  for (let i = 0; i < 26; i++) { g.beginPath(); g.moveTo(0, i * 10); g.lineTo(256, i * 10 + 3); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let SCALES = null;
const eyeMat = () => new THREE.MeshPhysicalMaterial({ color: 0x0a0a08, roughness: 0.05, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.02 });

// ---------- geometry ----------
const JAW = { snapper: 0.02, grouper: 0.035, cuda: 0.03, aj: 0.02, lmb: 0.035, smb: 0.022, pike: 0.03, musky: 0.03, wall: 0.018, cat: 0.01, perch: 0.012, crap: 0.02 };
function fishGeometry(sp) {
  const rings = 44, seg = 28, bodyEnd = 0.86;
  const pos = [], uv = [], idx = [];
  const [ea, eb] = sp.ex;
  const prof = (t) => Math.pow(t, ea) * Math.pow(1.02 - t, eb);
  let peak = 0; for (let i = 1; i < 100; i++) peak = Math.max(peak, prof(i / 100));
  const wid = (t) => (sp.id === 'cat' || sp.id === 'pike' || sp.id === 'musky') ? Math.pow(t, 0.3) * Math.pow(1.02 - t, 0.9) / 0.62 : prof(t) / peak;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings * bodyEnd, z = 0.5 - t;
    const e = r === 0 ? 0 : prof(t) / peak, ew = r === 0 ? 0 : Math.min(1.1, wid(t));
    for (let s = 0; s <= seg; s++) {
      const ph = s / seg * Math.PI * 2;
      const hh = sp.H * 0.5 * e, hw = sp.Wd * 0.5 * ew;
      const yb = -Math.cos(ph);
      const ridge = 1 + 0.05 * Math.exp(-(((t - 0.2) / 0.018) ** 2));
      const y = yb * hh * (yb < 0 ? 0.95 : 1.05) * ridge;
      const jaw = (JAW[sp.id] || 0) * Math.max(0, 1 - t / 0.1) * Math.max(0, -yb);
      pos.push(Math.sin(ph) * hw * ridge, y - jaw * 0.3, z + jaw);
      uv.push(t / bodyEnd, s / seg);
    }
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) {
    const a = r * (seg + 1) + s, b = a + seg + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const bodyCount = idx.length;
  // fins: flat triangles (x = 0 plane unless noted)
  const base = pos.length / 3;
  const finTris = [];
  const add = (p) => { pos.push(...p); uv.push(0.5 + p[2] * 2.2, 0.5 + p[1] * 3.5); return pos.length / 3 - 1; };
  const tz = 0.5 - bodyEnd, tailH = sp.H * (sp.id === 'gill' || sp.id === 'crap' ? 0.55 : 0.7) * (sp.tail || 1);
  const forked = ['pike', 'musky', 'wall', 'perch', 'crap', 'cat'].includes(sp.id) || (sp.tail || 1) > 1.1;
  const t0 = add([0, sp.H * 0.04, tz + 0.02]), t1 = add([0, -sp.H * 0.04, tz + 0.02]);
  const tu = add([0, tailH * 0.55, tz - 0.17]), tm = add([0, 0, tz - ((sp.tail || 1) > 1.1 ? 0.04 : forked ? 0.09 : 0.15)]), tl = add([0, -tailH * 0.55, tz - 0.17]);
  finTris.push(t0, tu, tm, t0, tm, t1, t1, tm, tl);
  const dorsal = (z0, z1, h) => { const a = add([0, sp.H * 0.45 * 0.9, z0]), b = add([0, sp.H * 0.45 * 0.75, z1]), c = add([0, sp.H * 0.5 + h, (z0 * 0.7 + z1 * 0.3)]); finTris.push(a, c, b); };
  if (sp.id === 'pike' || sp.id === 'musky') { dorsal(-0.18, -0.3, 0.05); const a = add([0, -sp.H * 0.38, -0.18]), b = add([0, -sp.H * 0.3, -0.3]), c = add([0, -sp.H * 0.5 - 0.04, -0.22]); finTris.push(a, b, c); }
  else if (sp.sail) { dorsal(0.34, -0.2, sp.H * 1.5); dorsal(-0.2, -0.3, sp.H * 0.2); }
  else if (sp.id === 'marlin') { dorsal(0.32, 0.12, sp.H * 0.7); dorsal(0.12, -0.28, sp.H * 0.12); }
  else if (sp.id === 'mahi') { dorsal(0.44, -0.32, sp.H * 0.18); }
  else if (sp.salt && sp.mode === 'pelagic') { dorsal(0.22, 0.02, sp.H * 0.35); dorsal(-0.06, -0.2, sp.H * 0.4); const a = add([0, -sp.H * 0.4, -0.06]), b = add([0, -sp.H * 0.3, -0.2]), c = add([0, -sp.H * 0.85, -0.12]); finTris.push(a, b, c); }
  else {
    dorsal(0.22, -0.05, sp.H * 0.35); dorsal(-0.05, -0.28, sp.H * 0.28);
    const a = add([0, -sp.H * 0.4, -0.12]), b = add([0, -sp.H * 0.25, -0.3]), c = add([0, -sp.H * 0.55, -0.22]); finTris.push(a, b, c);
  }
  for (const sx of [-1, 1]) { const a = add([sx * sp.Wd * 0.4, -sp.H * 0.15, 0.3]), b = add([sx * sp.Wd * 0.45, -sp.H * 0.2, 0.22]), c = add([sx * (sp.Wd * 0.4 + 0.08), -sp.H * 0.32, 0.15]); finTris.push(a, b, c); }
  if (sp.id === 'cat') for (const sx of [-1, 1]) { const a = add([sx * 0.01, -0.005, 0.49]), b = add([sx * 0.012, -0.01, 0.48]), c = add([sx * 0.09, -0.04, 0.42]); finTris.push(a, b, c); }
  idx.push(...finTris);
  const finEnd = idx.length;
  // eyes
  const eyeR = sp.H * (sp.id === 'wall' ? 0.13 : 0.1), eyeT = 0.07 / bodyEnd;
  const eyeZ = 0.5 - 0.07, eyeY = sp.H * 0.12;
  const ew = (() => { const t = 0.07; return sp.Wd * 0.5 * ((sp.id === 'cat' || sp.id === 'pike' || sp.id === 'musky') ? Math.min(1.1, Math.pow(t, 0.3) * Math.pow(1.02 - t, 0.9) / 0.62) : prof(t) / peak) * 0.92; })();
  for (const sx of [-1, 1]) {
    const eg = new THREE.SphereGeometry(eyeR, 12, 10); eg.scale(0.55, 1, 1); eg.translate(sx * ew, eyeY, eyeZ);
    const ep = eg.attributes.position, ei = eg.index.array, b0 = pos.length / 3;
    for (let k = 0; k < ep.count; k++) { pos.push(ep.getX(k), ep.getY(k), ep.getZ(k)); uv.push(0, 0); }
    for (let k = 0; k < ei.length; k++) idx.push(ei[k] + b0);
  }
  if (sp.bill) { // marlin / sailfish spear
    const bg = new THREE.ConeGeometry(sp.H * 0.06, sp.bill, 8); bg.rotateX(Math.PI / 2); bg.translate(0, sp.H * 0.04, 0.5 + sp.bill * 0.5 - 0.02);
    const bp = bg.attributes.position, bi = bg.index.array, b0 = pos.length / 3;
    for (let k = 0; k < bp.count; k++) { pos.push(bp.getX(k), bp.getY(k), bp.getZ(k)); uv.push(0, 0); }
    for (let k = 0; k < bi.length; k++) idx.push(bi[k] + b0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.addGroup(0, bodyCount, 0); g.addGroup(bodyCount, finEnd - bodyCount, 1); g.addGroup(finEnd, idx.length - finEnd, 2);
  return g;
}

export function makeSpeciesAssets() {
  for (const sp of SPECIES) {
    sp.geo = fishGeometry(sp);
    sp.tex = paintFish(sp);
    sp.swim = { amp: { value: 0.08 }, freq: { value: 7 } };
    if (!SCALES) SCALES = scaleTex();
    sp.finTex = finTex(sp.fin);
    sp.mat = bodyMats(sp, sp.swim);
  }
  hookedSwim = { amp: { value: 0.16 }, freq: { value: 16 } };
}
let hookedSwim;
function bodyMats(sp, swim) {
  return [
    patchUnderwater(new THREE.MeshPhysicalMaterial({ map: sp.tex, emissiveMap: sp.tex, emissive: 0x3a3a3a, bumpMap: SCALES, bumpScale: 0.6, roughness: 0.3, metalness: 0.12, clearcoat: 0.6, clearcoatRoughness: 0.25, iridescence: sp.id === 'gill' || sp.id === 'crap' ? 0.5 : 0.15 }), { swim }),
    patchUnderwater(new THREE.MeshStandardMaterial({ map: sp.finTex, roughness: 0.5, side: THREE.DoubleSide, transparent: true, opacity: 0.78, depthWrite: false }), { swim }),
    patchUnderwater(eyeMat(), { swim }),
  ];
}
export function hookedMaterials(sp) { return bodyMats(sp, hookedSwim); }
export function setHookedSwim(amp, freq) { hookedSwim.amp.value = amp; hookedSwim.freq.value = freq; }

// ---------- population ----------
const R = rng(77123);
export function randWeight(sp) {
  let w = sp.min + (-Math.log(1 - R() * 0.999)) * (sp.mean - sp.min);
  if (R() < 0.02) w *= 1.4;
  return Math.min(sp.max, w);
}
function habitatScore(sp, h) {
  if (h.depth < sp.depth[0] * 0.7 || h.depth > sp.depth[1] * 1.4) return 0;
  const H = sp.hab;
  return Math.max(H.weed * h.weed, H.pad * h.pad, H.wood * h.wood, H.rock * h.rock, H.dock * h.dock, H.open);
}

export class Fish {
  constructor(sp, x, z, scene) {
    this.sp = sp; this.weight = randWeight(sp); this.len = lengthIn(sp, this.weight);
    this.mesh = new THREE.Mesh(sp.geo, sp.mat);
    const L = this.len * 0.0254; this.lm = L; this.mesh.scale.setScalar(L);
    this.home = new THREE.Vector3(x, 0, z); this.homeR = 8 + R() * 14;
    this.pos = new THREE.Vector3(x, 0, z); this.vel = new THREE.Vector3();
    this.target = new THREE.Vector3(); this.yaw = R() * 6.28; this.pitch = 0;
    this.state = 'idle'; this.t = 0; this.cool = 0; this.followT = 0; this.checkT = R();
    this.pickTarget(1); this.pos.copy(this.target);
    scene.add(this.mesh); this.mesh.visible = false;
  }
  prefY(x, z, depthBias) {
    const bottom = heightAt(x, z), d = -bottom, sp = this.sp;
    let y;
    if (sp.mode === 'pelagic') y = -(0.6 + R() * 7);
    else if (sp.mode === 'bottom') y = bottom + 0.25 + R() * 0.9;
    else if (sp.mode === 'suspend') y = -Math.min(d - 0.4, Math.max(1, d * (0.35 + R() * 0.3)));
    else y = bottom + 0.3 + R() * Math.max(0.2, Math.min(2.5, d - 0.8));
    y -= depthBias * 0.5;
    return Math.min(-0.25 - this.lm * 0.3, Math.max(bottom + 0.2, y));
  }
  pickTarget(bias = 0) {
    for (let i = 0; i < 6; i++) {
      const a = R() * 6.28, r = Math.sqrt(R()) * this.homeR;
      const x = this.home.x + Math.cos(a) * r, z = this.home.z + Math.sin(a) * r;
      if (-heightAt(x, z) > 0.5) { this.target.set(x, this.prefY(x, z, bias), z); return; }
    }
    this.target.set(this.home.x, this.prefY(this.home.x, this.home.z, bias), this.home.z);
  }
  steer(dt, tgt, speed, turn = 2.5) {
    const d = tgt.clone().sub(this.pos); const dist = d.length();
    if (dist < 1e-4) return dist;
    const want = Math.atan2(d.x, d.z);
    let dy = want - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yaw += Math.max(-turn * dt, Math.min(turn * dt, dy));
    const wantP = Math.atan2(-d.y, Math.hypot(d.x, d.z));
    this.pitch += (Math.max(-0.6, Math.min(0.6, wantP)) - this.pitch) * Math.min(1, dt * 3);
    const sp = Math.min(speed, dist / Math.max(dt, 1e-3));
    const f = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    this.vel.lerp(f.multiplyScalar(sp * (Math.abs(dy) > 1.2 ? 0.4 : 1)), Math.min(1, dt * 4));
    this.pos.addScaledVector(this.vel, dt);
    return dist;
  }
  clampWater() {
    const b = heightAt(this.pos.x, this.pos.z);
    if (-b < 0.35) { this.pos.sub(this.vel.clone().multiplyScalar(0.05)); this.vel.multiplyScalar(-0.3); this.pickTarget(); }
    this.pos.y = Math.min(-0.12, Math.max(b + 0.12, this.pos.y));
  }
  syncMesh() {
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}

export function spawnFish(scene) {
  const fish = [];
  for (const sp of SPECIES) {
    let placed = 0, tries = 0;
    const want = Math.max(2, Math.round(sp.count * (LAKE.fishK || 1)));
    while (placed < want && tries++ < 20000) {
      const x = (R() - 0.5) * 2 * LAKE.ext[0], z = (R() - 0.5) * 2 * LAKE.ext[1];
      const h = habitatAt(x, z); if (h.depth < 0.5) continue;
      if (R() > habitatScore(sp, h)) continue;
      fish.push(new Fish(sp, x, z, scene)); placed++;
    }
  }
  return fish;
}
