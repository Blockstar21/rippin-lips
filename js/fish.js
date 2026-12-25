// Species, fish models and fish behaviour.
import * as THREE from 'three';
import { lookDefines } from './atmos.js';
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

// ---------- looks ----------
// Every fish is one mesh in a unit length: snout at z = +0.5, body to z = 0.5 - BODY, tail fin behind that.
// Material groups: 0 body (painted skin, scale normal map), 1 fins (ray texture with see-through membrane), 2 eyes.
const BODY = 0.86;
const F = (t0, t1, h, o = {}) => Object.assign({ t0, t1, h }, o);
// fin plan per species: dorsal fins along the back, anal fin under the tail, paired fins, tail shape
const PLAN = {
  lmb: { dorsal: [F(0.3, 0.5, 0.34, { spiny: 8 }), F(0.5, 0.71, 0.32, { lead: 0.3 })], anal: F(0.61, 0.73, 0.3), pelvic: 0.33, pect: 0.25, pl: 0.2, tail: 'emarg', tl: 0.19 },
  smb: { dorsal: [F(0.3, 0.5, 0.3, { spiny: 9 }), F(0.5, 0.71, 0.3, { lead: 0.25 })], anal: F(0.61, 0.73, 0.28), pelvic: 0.33, pect: 0.25, pl: 0.19, tail: 'emarg', tl: 0.18 },
  pike: { dorsal: [F(0.7, 0.83, 0.3, { lead: 0.2 })], anal: F(0.71, 0.84, 0.28), pelvic: 0.52, pect: 0.2, pl: 0.12, tail: 'fork', tl: 0.15 },
  musky: { dorsal: [F(0.7, 0.84, 0.3, { lead: 0.2 })], anal: F(0.72, 0.85, 0.28), pelvic: 0.52, pect: 0.2, pl: 0.12, tail: 'fork', tl: 0.16 },
  wall: { dorsal: [F(0.28, 0.47, 0.36, { spiny: 13 }), F(0.53, 0.71, 0.32, { lead: 0.25 })], anal: F(0.63, 0.74, 0.3), pelvic: 0.31, pect: 0.24, pl: 0.15, tail: 'fork', tl: 0.17 },
  perch: { dorsal: [F(0.27, 0.48, 0.4, { spiny: 13 }), F(0.52, 0.7, 0.33, { lead: 0.25 })], anal: F(0.63, 0.73, 0.3), pelvic: 0.3, pect: 0.24, pl: 0.16, tail: 'fork', tl: 0.17 },
  gill: { dorsal: [F(0.3, 0.73, 0.28, { spiny: 10, soft: 0.45 })], anal: F(0.52, 0.75, 0.3, { spot: 0 }), pelvic: 0.32, pect: 0.27, pl: 0.24, tail: 'emarg', tl: 0.18, spot: true },
  crap: { dorsal: [F(0.38, 0.74, 0.34, { spiny: 7, soft: 0.4 })], anal: F(0.47, 0.75, 0.36), pelvic: 0.33, pect: 0.27, pl: 0.2, tail: 'emarg', tl: 0.18 },
  cat: { dorsal: [F(0.3, 0.38, 0.38, { spiny: 1, lead: 0.1 })], adipose: F(0.73, 0.8, 0.1), anal: F(0.58, 0.83, 0.18), pelvic: 0.47, pect: 0.21, pl: 0.15, tail: 'fork', tl: 0.15, barbels: 8 },
  marlin: { dorsal: [F(0.14, 0.64, 0.8, { lead: 0.08, sickle: 1 }), F(0.79, 0.82, 0.14)], anal: F(0.64, 0.74, 0.4, { sickle: 1 }), pelvic: 0.28, pect: 0.2, pl: 0.34, tail: 'lunate', tl: 0.27 },
  sail: { dorsal: [F(0.12, 0.66, 1.55, { sail: 1 }), F(0.8, 0.83, 0.14)], anal: F(0.64, 0.74, 0.4, { sickle: 1 }), pelvic: 0.26, pect: 0.2, pl: 0.28, tail: 'lunate', tl: 0.26 },
  tuna: { dorsal: [F(0.33, 0.45, 0.3, { spiny: 10 }), F(0.49, 0.56, 0.62, { sickle: 1 })], anal: F(0.55, 0.62, 0.62, { sickle: 1 }), finlets: [0.6, 0.83], pelvic: 0.33, pect: 0.24, pl: 0.32, tail: 'lunate', tl: 0.24 },
  mahi: { dorsal: [F(0.05, 0.9, 0.26, { lead: 0.06, long: 1 })], anal: F(0.47, 0.9, 0.22, { long: 1 }), pelvic: 0.27, pect: 0.24, pl: 0.18, tail: 'fork', tl: 0.24 },
  wahoo: { dorsal: [F(0.24, 0.56, 0.17, { spiny: 22 }), F(0.62, 0.68, 0.18)], anal: F(0.62, 0.68, 0.18), finlets: [0.69, 0.84], pelvic: 0.33, pect: 0.2, pl: 0.12, tail: 'lunate', tl: 0.2 },
  king: { dorsal: [F(0.25, 0.45, 0.14, { spiny: 14 }), F(0.53, 0.61, 0.24)], anal: F(0.55, 0.63, 0.22), finlets: [0.64, 0.84], pelvic: 0.33, pect: 0.21, pl: 0.15, tail: 'lunate', tl: 0.2 },
  snapper: { dorsal: [F(0.27, 0.76, 0.3, { spiny: 10, soft: 0.6 })], anal: F(0.6, 0.76, 0.3), pelvic: 0.31, pect: 0.24, pl: 0.28, tail: 'emarg', tl: 0.2 },
  grouper: { dorsal: [F(0.27, 0.79, 0.24, { spiny: 11, soft: 0.6 })], anal: F(0.63, 0.78, 0.28), pelvic: 0.3, pect: 0.24, pl: 0.2, tail: 'trunc', tl: 0.18 },
  aj: { dorsal: [F(0.3, 0.38, 0.12, { spiny: 6 }), F(0.42, 0.78, 0.26, { lead: 0.12, long: 1 })], anal: F(0.58, 0.78, 0.2, { lead: 0.12, long: 1 }), pelvic: 0.32, pect: 0.24, pl: 0.16, tail: 'fork', tl: 0.22 },
  cuda: { dorsal: [F(0.35, 0.43, 0.3, { spiny: 5 }), F(0.68, 0.75, 0.3, { lead: 0.2 })], anal: F(0.7, 0.77, 0.28), pelvic: 0.42, pect: 0.24, pl: 0.12, tail: 'fork', tl: 0.18 },
};
const PAL = {
  lmb: ['#2d3a1a', '#7b8a48', '#ebe6c9'], smb: ['#4a3d22', '#9a8248', '#ece2c4'], pike: ['#24331a', '#4d6a32', '#efeedd'],
  musky: ['#3e4232', '#a3a283', '#efeee2'], wall: ['#3d331b', '#b39a4c', '#f4f1e4'], perch: ['#4a4a18', '#d9c44a', '#f2efd6'],
  gill: ['#283a2e', '#6c7f6a', '#e8a23a'], crap: ['#3c4830', '#bcc4ad', '#eef0e6'], cat: ['#3c454c', '#8d969c', '#f1f2ef'],
  marlin: ['#0e1c44', '#3a5ea8', '#e8eef4'], sail: ['#121a38', '#3a4a8a', '#dde4ee'], tuna: ['#0e1838', '#5a6a7a', '#e8ecef'],
  mahi: ['#1a6a3a', '#5aaa48', '#f2d23a'], wahoo: ['#18284a', '#6a8aaa', '#e8eef2'], king: ['#34444f', '#9aa8b4', '#eef2f4'],
  snapper: ['#9a2024', '#e05a4a', '#f4c8c0'], grouper: ['#36362f', '#7a7466', '#c8c0b0'], aj: ['#4a5236', '#b8b080', '#ece8dc'], cuda: ['#26363a', '#9aa8a8', '#eef0ef'],
};
const EYE_COL = { wall: ['#e8e4c8', '#a8a088'], smb: ['#b8261a', '#5a0e08'], lmb: ['#c9922a', '#5a3a10'], gill: ['#3a3020', '#141008'], crap: ['#c8c8a8', '#6a6a50'], cat: ['#8a8a70', '#3a3a2a'], mahi: ['#c8a030', '#4a3a10'], snapper: ['#e0402a', '#7a1a10'], king: ['#c8d0d8', '#5a6068'], aj: ['#c8b060', '#5a4a20'] };

function canvas2(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }

// skin colour map, 1024 x 512: x runs snout -> tail root, y runs belly -> back (0.5) -> belly
function paintFish(sp) {
  const W = 1024, H = 512, [c, g] = canvas2(W, H), R = rng(sp.id.length * 977 + sp.id.charCodeAt(0));
  const pal = PAL[sp.id] || PAL.lmb;
  const Y = (v, m) => (m ? 1 - v : v) * H, both = (fn) => { fn(false); fn(true); };
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, pal[2]); grd.addColorStop(0.16, pal[2]); grd.addColorStop(0.27, pal[1]); grd.addColorStop(0.43, pal[0]); grd.addColorStop(0.5, pal[0]);
  grd.addColorStop(0.57, pal[0]); grd.addColorStop(0.73, pal[1]); grd.addColorStop(0.84, pal[2]); grd.addColorStop(1, pal[2]);
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  // soft mottling so the flanks never look like flat paint
  for (let i = 0; i < 900; i++) {
    const x = R() * W, y = H * (0.12 + R() * 0.76), r = 6 + R() * 26, dark = R() < 0.55;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, dark ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,240,0.05)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.globalAlpha = 1;
  const X = (u) => u * W;
  if (sp.id === 'lmb') both((m) => { // ragged dark lateral band, darker back blotches
    for (let x = 70; x < W - 40; x += 9) { const w = 14 + R() * 18; g.fillStyle = `rgba(22,30,10,${0.55 + R() * 0.25})`; g.beginPath(); g.ellipse(x, Y(0.27 + Math.sin(x * 0.025) * 0.018 + (R() - 0.5) * 0.02, m), 8 + R() * 4, w * 0.5, 0, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(25,32,12,.25)'; for (let i = 0; i < 26; i++) { g.beginPath(); g.ellipse(120 + R() * 820, Y(0.38 + R() * 0.08, m), 14 + R() * 14, 10 + R() * 8, R(), 0, 7); g.fill(); }
  });
  if (sp.id === 'smb') both((m) => { for (let i = 0; i < 12; i++) { const x = 170 + i * 66; g.fillStyle = `rgba(40,30,10,${0.3 + R() * 0.15})`; g.beginPath(); g.moveTo(x, Y(0.17, m)); g.lineTo(x + 26, Y(0.17, m)); g.lineTo(x + 20 + R() * 8, Y(0.47, m)); g.lineTo(x - 6, Y(0.47, m)); g.fill(); }
    g.strokeStyle = 'rgba(40,30,15,.5)'; g.lineWidth = 6; for (let k = 0; k < 3; k++) { g.beginPath(); g.moveTo(20, Y(0.3 + k * 0.04, m)); g.lineTo(130, Y(0.27 + k * 0.05, m)); g.stroke(); } });
  if (sp.id === 'pike') both((m) => { g.fillStyle = '#d9dc9e'; for (let x = 110; x < W - 20; x += 30) for (let v = 0.15; v < 0.44; v += 0.06) { g.beginPath(); g.ellipse(x + (v * 211 % 15), Y(v + (R() - 0.5) * 0.01, m), 9 + R() * 3, 5, 0.15, 0, 7); g.fill(); } });
  if (sp.id === 'musky') both((m) => { g.fillStyle = 'rgba(40,45,30,.55)'; for (let x = 130; x < W - 20; x += 40) { g.beginPath(); g.moveTo(x, Y(0.48, m)); g.lineTo(x + 16, Y(0.48, m)); g.lineTo(x + 6 + R() * 16, Y(0.12, m)); g.lineTo(x - 8, Y(0.12, m)); g.fill(); } });
  if (sp.id === 'wall') both((m) => { g.fillStyle = 'rgba(30,24,10,.5)'; for (const x of [230, 410, 590, 770]) { g.beginPath(); g.ellipse(x, Y(0.42, m), 52, 44, 0, 0, 7); g.fill(); } g.fillStyle = 'rgba(255,240,200,.08)'; for (let i = 0; i < 300; i++) g.fillRect(R() * W, Y(0.2 + R() * 0.25, m), 3, 2); });
  if (sp.id === 'perch') both((m) => { g.fillStyle = 'rgba(30,34,10,.7)'; for (let i = 0; i < 7; i++) { const x = 190 + i * 100; g.beginPath(); g.moveTo(x, Y(0.5, m)); g.lineTo(x + 34, Y(0.5, m)); g.lineTo(x + 14, Y(0.16, m)); g.lineTo(x - 4, Y(0.16, m)); g.fill(); } });
  if (sp.id === 'gill') both((m) => {
    g.fillStyle = 'rgba(30,40,60,.32)'; for (let i = 0; i < 7; i++) g.fillRect(220 + i * 90, Y(0.45, m) - (m ? 0 : 0), 32, (m ? 1 : -1) * 150);
    g.fillStyle = '#0d0f14'; g.beginPath(); g.ellipse(236, Y(0.34, m), 24, 19, 0, 0, 7); g.fill(); // ear flap
    g.fillStyle = 'rgba(80,120,200,.35)'; g.fillRect(0, Y(0.1, m) - 12, 280, 24);
    g.fillStyle = 'rgba(230,140,40,.35)'; g.fillRect(0, Y(0.04, m) - 20, 520, 40);
  });
  if (sp.id === 'crap') both((m) => { g.fillStyle = 'rgba(15,20,12,.8)'; for (let i = 0; i < 420; i++) { g.beginPath(); g.ellipse(80 + R() * 880, Y(0.12 + R() * 0.36, m), 3 + R() * 11, 3 + R() * 8, R() * 3, 0, 7); g.fill(); } });
  if (sp.id === 'marlin') both((m) => { g.fillStyle = 'rgba(150,200,255,.45)'; for (let i = 0; i < 15; i++) g.fillRect(170 + i * 52, Y(0.17, m) - (m ? 0 : 100), 9, 100); });
  if (sp.id === 'sail') both((m) => { g.fillStyle = 'rgba(170,200,255,.5)'; for (let i = 0; i < 17; i++) for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(170 + i * 46, Y(0.15 + k * 0.06, m), 5, 0, 7); g.fill(); } });
  if (sp.id === 'tuna') both((m) => { g.fillStyle = 'rgba(240,200,40,.75)'; g.fillRect(80, Y(0.31, m) - 9, 840, 18); g.fillStyle = 'rgba(255,255,255,.18)'; for (let i = 0; i < 30; i++) g.fillRect(200 + i * 24, Y(0.1, m) - 14, 8, 28); });
  if (sp.id === 'mahi') both((m) => { g.fillStyle = 'rgba(60,140,220,.7)'; for (let i = 0; i < 170; i++) { g.beginPath(); g.arc(90 + R() * 840, Y(0.18 + R() * 0.3, m), 3 + R() * 4, 0, 7); g.fill(); } });
  if (sp.id === 'wahoo') both((m) => { g.fillStyle = 'rgba(30,50,90,.6)'; for (let i = 0; i < 28; i++) g.fillRect(150 + i * 28, Y(0.22, m) - (m ? 0 : 110), 10, 110); });
  if (sp.id === 'king') both((m) => { g.strokeStyle = 'rgba(255,255,255,.15)'; g.lineWidth = 3; g.beginPath(); g.moveTo(80, Y(0.3, m)); g.bezierCurveTo(300, Y(0.3, m), 380, Y(0.18, m), 960, Y(0.25, m)); g.stroke(); });
  if (sp.id === 'snapper') both((m) => { g.fillStyle = 'rgba(255,220,210,.12)'; for (let i = 0; i < 60; i++) g.fillRect(100 + R() * 840, Y(0.1 + R() * 0.3, m), 12, 3); });
  if (sp.id === 'grouper') both((m) => { g.strokeStyle = 'rgba(40,40,36,.6)'; g.lineWidth = 5; for (let i = 0; i < 60; i++) { g.beginPath(); const x = 120 + R() * 800, y = Y(0.15 + R() * 0.3, m); g.moveTo(x, y); g.quadraticCurveTo(x + 20, y + 16, x + 40, y - 4); g.stroke(); } });
  if (sp.id === 'aj') both((m) => { g.fillStyle = 'rgba(200,170,60,.6)'; g.fillRect(80, Y(0.32, m) - 7, 860, 14); g.fillStyle = 'rgba(30,30,20,.6)'; g.save(); g.translate(60, Y(0.42, m)); g.rotate(m ? 0.5 : -0.5); g.fillRect(-10, -10, 120, 20); g.restore(); });
  if (sp.id === 'cuda') both((m) => { g.fillStyle = 'rgba(20,30,30,.55)'; for (let i = 0; i < 18; i++) g.fillRect(140 + i * 44, Y(0.38, m) - (m ? 0 : 60), 18, 60); for (let i = 0; i < 50; i++) { g.beginPath(); g.arc(400 + R() * 520, Y(0.2 + R() * 0.15, m), 5, 0, 7); g.fill(); } });
  if (sp.id === 'cat') both((m) => { g.fillStyle = 'rgba(10,12,14,.7)'; for (let i = 0; i < 45; i++) { g.beginPath(); g.arc(160 + R() * 760, Y(0.24 + R() * 0.22, m), 4, 0, 7); g.fill(); } });
  // fine speckle
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + R() * 0.05})`; g.fillRect(R() * W, R() * H, 2, 2); }
  both((m) => {
    // lateral line
    g.strokeStyle = 'rgba(255,255,245,.22)'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(0.22), Y(0.33, m)); g.quadraticCurveTo(X(0.5), Y(0.35, m), X(0.97), Y(0.26, m)); g.stroke();
    // gill cover: the plate edge curves from the nape down to the throat, with a shadow and a red slit behind it
    const edge = (k) => { g.beginPath(); g.moveTo(X(0.19 + k), Y(0.44, m)); g.bezierCurveTo(X(0.235 + k), Y(0.36, m), X(0.24 + k), Y(0.18, m), X(0.15 + k), Y(0.07, m)); };
    for (let k = 0; k < 6; k++) { g.strokeStyle = `rgba(0,0,0,${0.16 - k * 0.025})`; g.lineWidth = 6; edge(0.006 + k * 0.006); g.stroke(); }
    g.strokeStyle = 'rgba(150,30,25,.55)'; g.lineWidth = 3; edge(0.005); g.stroke();
    g.strokeStyle = 'rgba(255,250,235,.25)'; g.lineWidth = 2; edge(-0.004); g.stroke();
    // preopercle line
    g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 3; g.beginPath(); g.moveTo(X(0.13), Y(0.4, m)); g.quadraticCurveTo(X(0.16), Y(0.2, m), X(0.1), Y(0.1, m)); g.stroke();
    // eye socket shading and mouth line
    const gr = g.createRadialGradient(X(0.058), Y(0.34, m), 4, X(0.058), Y(0.34, m), 40); gr.addColorStop(0, 'rgba(0,0,0,.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(X(0.058) - 40, Y(0.34, m) - 40, 80, 80);
    g.strokeStyle = 'rgba(20,10,8,.7)'; g.lineWidth = 4; g.beginPath(); g.moveTo(0, Y(0.4, m)); g.quadraticCurveTo(X(0.05), Y(0.37, m), X(['lmb', 'grouper', 'snapper', 'cuda', 'pike', 'musky'].includes(sp.id) ? 0.1 : 0.06), Y(0.33, m)); g.stroke();
  });
  // dark snout and mouth interior
  const sg = g.createLinearGradient(0, 0, 36, 0); sg.addColorStop(0, 'rgba(20,10,10,.75)'); sg.addColorStop(1, 'rgba(20,10,10,0)');
  g.fillStyle = sg; g.fillRect(0, 0, 36, H);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}

// one shared scale normal map: overlapping scale rows plus the gill plate edge and lateral-line pores
let SCALE_N = null;
function scaleNormals() {
  if (SCALE_N) return SCALE_N;
  const W = 512, H = 256, h = new Float32Array(W * H), NU = 46, NV = 34;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = i / W, v = j / H;
    let best = 0;
    const x = u * NU;
    for (let dc = -1; dc <= 0; dc++) {
      const cx = Math.floor(x) + dc, off = (cx & 1) * 0.5, y = v * NV + off;
      for (let dr = -1; dr <= 1; dr++) {
        const cy = Math.floor(y) + dr;
        const lx = x - cx, ly = y - cy - 0.5; // scale anchored at its front edge, free edge toward the tail
        const d = Math.sqrt((lx / 1.25) ** 2 + ly * ly * 1.1);
        if (d < 0.62) best = Math.max(best, (1 - d / 0.62) * (0.55 + lx * 0.45));
      }
    }
    if (u < 0.2) best *= sstep(0.06, 0.2, u); // bare head
    // gill plate edge (raised plate with a step behind it)
    const gx = (u - 0.055) * 1024 / 512, gy = ((v < 0.5 ? v : 1 - v) - 0.25) * 512 / 512;
    const gd = Math.hypot(gx * 2, gy) - 0.32;
    let plate = gd < 0 ? 0.35 : 0.35 * Math.exp(-gd * 60) * 0;
    if (gd < 0 && gd > -0.03) plate += 0.25;
    // lateral line pores
    const lv = v < 0.5 ? v : 1 - v, ll = Math.abs(lv - (0.33 - (u - 0.22) * 0.09)) < 0.006 && u > 0.22 && (i % 6) < 3 ? -0.3 : 0;
    h[j * W + i] = best + plate + ll;
  }
  const d = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, dx = h[j * W + ((i + 1) % W)] - h[j * W + ((i - 1 + W) % W)], dy = h[((j + 1) % H) * W + i] - h[((j - 1 + H) % H) * W + i];
    const nx = -dx * 2.2, ny = -dy * 2.2, l = Math.hypot(nx, ny, 1);
    d[k * 4] = (nx / l * 0.5 + 0.5) * 255; d[k * 4 + 1] = (ny / l * 0.5 + 0.5) * 255; d[k * 4 + 2] = 255 / l; d[k * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat); t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  SCALE_N = t; return t;
}
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// fin membrane: rays fan from the base (bottom of the canvas) to the edge (top); membrane is see-through
function finTex(sp) {
  const S = 256, [c, g] = canvas2(S, S), R = rng(sp.id.charCodeAt(1) * 31 + 7);
  const col = new THREE.Color(sp.fin), css = (k, a) => `rgba(${Math.round(col.r * 255 * k)},${Math.round(col.g * 255 * k)},${Math.round(col.b * 255 * k)},${a})`;
  const mg = g.createLinearGradient(0, S, 0, 0); mg.addColorStop(0, css(1, 0.7)); mg.addColorStop(0.55, css(1.15, 0.42)); mg.addColorStop(1, css(1.35, 0.22));
  g.fillStyle = mg; g.fillRect(0, 0, S, S);
  const n = 17;
  for (let i = 0; i <= n; i++) {
    const x0 = (i / n) * S, x1 = x0 + (i / n - 0.5) * 34;
    g.strokeStyle = css(0.7, 0.75); g.lineWidth = 1.8; g.beginPath(); g.moveTo(x0, S); g.lineTo(x1, 0); g.stroke();
    g.strokeStyle = css(1.4, 0.25); g.lineWidth = 0.8; g.beginPath(); g.moveTo(x0 + 1.5, S); g.lineTo(x1 + 1.5, 0); g.stroke();
    // segmented rays: faint joints along each ray
    g.strokeStyle = css(1.6, 0.18); g.lineWidth = 1; for (let y = S - 60; y > 10; y -= 26 + R() * 8) { const t = 1 - y / S, x = x0 + (x1 - x0) * t; g.beginPath(); g.moveTo(x - 1.5, y); g.lineTo(x + 1.5, y); g.stroke(); }
  }
  // spots and a darker trailing edge on some fish
  if (['pike', 'musky', 'crap', 'wall', 'grouper'].includes(sp.id)) { g.fillStyle = css(0.35, 0.55); for (let i = 0; i < 70; i++) { g.beginPath(); g.ellipse(R() * S, R() * S * 0.85, 4 + R() * 5, 3 + R() * 3, 0, 0, 7); g.fill(); } }
  if (sp.id === 'gill') { const gr = g.createRadialGradient(S * 0.85, S * 0.4, 2, S * 0.85, S * 0.4, 40); gr.addColorStop(0, 'rgba(10,10,12,.8)'); gr.addColorStop(1, 'rgba(10,10,12,0)'); g.fillStyle = gr; g.fillRect(0, 0, S, S); }
  if (sp.id === 'wall') { g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(0, 0, S, 10); }
  const eg = g.createLinearGradient(0, 0, 0, 30); eg.addColorStop(0, css(0.5, 0.5)); eg.addColorStop(1, css(0.5, 0)); g.fillStyle = eg; g.fillRect(0, 0, S, 30);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// eye: iris ring around a black pupil, wrapped on a half sphere whose pole points out of the head
function eyeTex(sp) {
  const W = 64, H = 128, [c, g] = canvas2(W, H), [ia, ib] = EYE_COL[sp.id] || ['#c9a23a', '#4a3a12'];
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, '#020202'); gr.addColorStop(0.13, '#050505'); gr.addColorStop(0.15, ib); gr.addColorStop(0.24, ia); gr.addColorStop(0.36, ib); gr.addColorStop(0.42, '#1a1410'); gr.addColorStop(1, '#0c0a08');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,230,160,.2)'; g.lineWidth = 1; for (let x = 0; x < W; x += 3) { g.beginPath(); g.moveTo(x, H * 0.16); g.lineTo(x + 1, H * 0.36); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---------- geometry ----------
// head-to-tail body curve exponents for the 3D model (front fullness, rear taper)
const GEO_EX = { lmb: [0.62, 1.0], smb: [0.6, 1.0], wall: [0.6, 0.9], perch: [0.6, 1.0], pike: [0.8, 0.55], musky: [0.8, 0.55], cat: [0.62, 0.8] };
const PED = { lmb: 0.3, smb: 0.3, pike: 0.42, musky: 0.42, wall: 0.33, perch: 0.3, gill: 0.24, crap: 0.24, cat: 0.4, marlin: 0.16, sail: 0.16, tuna: 0.12, mahi: 0.24, wahoo: 0.24, king: 0.2, snapper: 0.28, grouper: 0.34, aj: 0.2, cuda: 0.34 };
const MOUTH_T = (sp) => (['lmb', 'grouper', 'snapper', 'cuda', 'pike', 'musky'].includes(sp.id) ? 0.12 : 0.075);
const JAW = { snapper: 0.02, grouper: 0.03, cuda: 0.03, aj: 0.02, lmb: 0.022, smb: 0.022, pike: 0.03, musky: 0.03, wall: 0.018, cat: 0.01, perch: 0.012, crap: 0.02 };
let LITE = false;
const GILL_T = (sp) => (['pike', 'musky', 'cat'].includes(sp.id) ? 0.17 : sp.salt ? 0.2 : 0.22);
function fishGeometry(sp) {
  const plan = PLAN[sp.id] || PLAN.lmb;
  const rings = LITE ? 40 : 64, seg = LITE ? 24 : 36;
  const G = [{ p: [], u: [], i: [] }, { p: [], u: [], i: [] }, { p: [], u: [], i: [] }];
  const [ea, eb] = GEO_EX[sp.id] || sp.ex;
  const prof = (t) => Math.pow(t, ea) * Math.pow(1.02 - t, eb);
  let peak = 0; for (let i = 1; i < 200; i++) peak = Math.max(peak, prof(i / 200));
  const longW = sp.id === 'cat' || sp.id === 'pike' || sp.id === 'musky';
  const wid = (t) => (longW ? Math.pow(t, 0.3) * Math.pow(1.02 - t, 0.9) / 0.62 : prof(t) / peak);
  // body outline: back is fuller than the belly behind the head, both taper into a slim tail root
  // real fish keep a solid tail root (caudal peduncle) instead of tapering to a point
  const ped = PED[sp.id] || 0.3, pw = (t) => sstep(0.72, 1.0, t);
  const depth = (t) => (prof(t) / peak) * (1 - pw(t)) + ped * pw(t) * Math.min(1, t * 4);
  const topY = (t) => sp.H * 0.5 * depth(t) * 1.05, botY = (t) => -sp.H * 0.5 * depth(t) * 0.95;
  const halfW = (t) => sp.Wd * 0.5 * (Math.min(1.1, wid(t)) * (1 - pw(t)) + 0.32 * pw(t) * Math.min(1, t * 4));
  const zAt = (t) => 0.5 - t * BODY;
  // ---- body ----
  const B = G[0];
  for (let r = 0; r <= rings; r++) {
    const T = Math.pow(r / rings, 1.25); // denser rings at the head, where the shape changes fastest
    const e = r === 0 ? 0 : 1, hw = halfW(T) * e, ht = topY(T) * e, hb = botY(T) * e;
    const jaw = (JAW[sp.id] || 0) * Math.max(0, 1 - T / 0.1), ar = r > 1 ? 1 : 0;
    for (let s = 0; s <= seg; s++) {
      const ph = s / seg * Math.PI * 2, cy = -Math.cos(ph), sx = Math.sin(ph);
      // super-ellipse cross-section: a little boxier than an oval, like a real flank
      const k = 2.3, ax = Math.sign(sx) * Math.pow(Math.abs(sx), 2 / k), ay = Math.sign(cy) * Math.pow(Math.abs(cy), 2 / k);
      const y = ay > 0 ? ay * ht : -ay * hb;
      const lowJaw = Math.max(0, -cy) * jaw;
      // mouth: a crease along the jaw line from the snout back under the eye
      const mouth = T < MOUTH_T(sp) ? Math.exp(-(((ay + 0.12) / 0.09) ** 2)) * (1 - T / MOUTH_T(sp)) : 0;
      // gill cover: the plate swells a little and ends in a soft raised edge that sweeps back round the cheek
      const Tg = GILL_T(sp) + 0.035 * (1 - ay * ay) - 0.01 * Math.max(0, -ay), gm = (1 - sstep(0.55, 0.95, ay)) * (ar > 0 ? 1 : 0);
      const gill = gm * (0.05 * sstep(Tg - 0.07, Tg - 0.008, T) * (1 - sstep(Tg - 0.008, Tg + 0.006, T)) - 0.02 * sstep(Tg, Tg + 0.012, T) * (1 - sstep(Tg + 0.012, Tg + 0.04, T)));
      { // out of the water it gasps: these weights say how much each point flares (gill plate) or drops (lower jaw)
        const vi = B.p.length / 3, gW = gm * sstep(Tg - 0.08, Tg - 0.03, T) * (1 - sstep(Tg - 0.004, Tg + 0.006, T)), jW = Math.max(0, -cy) * Math.max(0, 1 - T / (MOUTH_T(sp) * 1.25)) * sstep(-0.05, -0.25, ay);
        (B.a ||= [])[vi * 2] = gW; B.a[vi * 2 + 1] = jW; }
      B.p.push(ax * hw * (1 - mouth * 0.32) * (1 + gill), y * (1 + gill * 0.6) - lowJaw * 0.3 - mouth * sp.H * 0.012, zAt(T) + lowJaw);
      B.u.push(T, s / seg);
    }
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) {
    const a = r * (seg + 1) + s, b = a + seg + 1;
    B.i.push(a, b, a + 1, b, b + 1, a + 1);
  }
  // ---- fins ----
  const FN = G[1];
  // fins are built as fans of rays: each column runs from the base out to a smooth (spline) edge, and the
  // membrane pleats between the rays and curls a little, so no fin reads as a flat cut-out plate
  const resample = (pts, n) => new THREE.SplineCurve(pts.map(([a, b]) => new THREE.Vector2(a, b))).getSpacedPoints(n - 1).map((v) => [v.x, v.y]);
  const finFan = (edgeRaw, baseOf, map, uvOf, rays) => {
    const M = LITE ? Math.max(12, rays * 2) : Math.max(20, rays * 4), R = LITE ? 2 : 4, edge = resample(edgeRaw, M + 1), b0 = FN.p.length / 3;
    for (let j = 0; j <= M; j++) {
      const e = edge[j], f = j / M, bs = baseOf(f, e);
      for (let r = 0; r <= R; r++) {
        const rr = r / R, a = bs[0] + (e[0] - bs[0]) * rr, b = bs[1] + (e[1] - bs[1]) * rr;
        const pleat = LITE ? 0 : Math.sin(f * rays * Math.PI * 2) * rr * (0.6 + 0.4 * rr);
        const q = map(a, b, pleat, rr, f); FN.p.push(q[0], q[1], q[2]); const uv = uvOf ? uvOf(a, b) : [a, b]; FN.u.push(uv[0], uv[1]);
      }
    }
    for (let j = 0; j < M; j++) for (let r = 0; r < R; r++) { const k = b0 + j * (R + 1) + r, k2 = k + R + 1; FN.i.push(k, k2, k + 1, k + 1, k2, k2 + 1); }
  };
  // median fin along the back or belly: columns stand straight up from the base, pleats follow the spines
  const finTop = (f, a) => {
    if (f.sail) return Math.sin(Math.min(1, a / 0.35) * Math.PI / 2) * (1 - Math.pow(Math.max(0, a - 0.55) / 0.45, 1.5) * 0.85);
    if (f.sickle) return a < 0.25 ? Math.pow(a / 0.25, 0.6) : Math.max(0.08, 1 - Math.pow((a - 0.25) / 0.75, 0.45) * 0.95);
    if (f.long) return Math.min(1, a / Math.max(0.05, f.lead || 0.1)) * (1 - a * 0.35);
    if (f.spiny) { // spines with a notched membrane, then an optional soft section
      const sa = f.soft || 1;
      if (a <= sa) { const q = a / sa, sp2 = q * f.spiny, frac = sp2 - Math.floor(sp2); const env = Math.sin(Math.min(1, q * 2.2) * Math.PI / 2) * (1 - q * 0.35); return env * (0.78 + 0.22 * Math.pow(1 - frac, 3)) * (f.soft ? 0.85 : 1); }
      const q = (a - sa) / (1 - sa); return (0.7 + 0.3 * Math.sin(Math.min(1, q * 2) * Math.PI / 2)) * (1 - Math.pow(q, 2.5) * 0.7);
    }
    const ld = f.lead || 0.25; return a < ld ? Math.sin(a / ld * Math.PI / 2) : 1 - Math.pow((a - ld) / (1 - ld), 1.8) * 0.75;
  };
  const median = (f, up) => {
    const N = f.spiny ? Math.max(24, f.spiny * 4) : 20, pts = [];
    for (let k = 0; k <= N; k++) { const a = k / N; pts.push([a, Math.max(0.03, finTop(f, a))]); }
    const rays = f.spiny ? f.spiny + Math.round((1 - (f.soft || 1)) * 14) : Math.max(4, Math.round((f.t1 - f.t0) * 70)), len = f.t1 - f.t0;
    const amp = Math.min(0.0045, f.h * sp.H * 0.05 + len * 0.004);
    finFan(pts, (fr, e) => [Math.min(1, Math.max(0, e[0])), 0], (a, b, pl, rr) => {
      const t = f.t0 + (f.t1 - f.t0) * a, z = zAt(t) - b * f.h * sp.H * (f.sail ? 0.12 : 0.45);
      const y0 = up ? topY(t) * 0.92 : botY(t) * 0.92;
      return [pl * amp + rr * rr * amp * 0.6, y0 + (up ? 1 : -1) * b * f.h * sp.H, z];
    }, null, rays);
  };
  for (const f of plan.dorsal || []) median(f, true);
  if (plan.anal) median(plan.anal, false);
  if (plan.adipose) median(Object.assign({ lead: 0.4 }, plan.adipose), true);
  if (plan.finlets) { // little yellow-edged finlets between the last fins and the tail
    const [a0, a1] = plan.finlets, n = 7;
    for (let k = 0; k < n; k++) { const t = a0 + (a1 - a0) * (k + 0.5) / n; for (const up of [true, false]) median({ t0: t - 0.01, t1: t + 0.012, h: 0.12, lead: 0.15 }, up); }
  }
  // tail: rays fan from the wrist of the tail to the edge, pleated, with the soft S of a swimming fin
  {
    const tl = plan.tl || 0.18, tH = sp.H * 0.62 * (sp.tail || 1), z0 = zAt(1) + 0.012, kind = plan.tail || 'emarg';
    let o;
    if (kind === 'lunate') o = [[0, -0.16], [0.3, -0.45], [0.75, -0.82], [1, -1], [0.82, -0.7], [0.55, -0.3], [0.45, 0], [0.55, 0.3], [0.82, 0.7], [1, 1], [0.75, 0.82], [0.3, 0.45], [0, 0.16]];
    else if (kind === 'fork') o = [[0, -0.18], [0.35, -0.55], [0.8, -0.9], [1, -1], [0.85, -0.6], [0.6, -0.2], [0.55, 0], [0.6, 0.2], [0.85, 0.6], [1, 1], [0.8, 0.9], [0.35, 0.55], [0, 0.18]];
    else if (kind === 'trunc') o = [[0, -0.2], [0.45, -0.6], [0.92, -0.88], [1, -0.7], [1.02, -0.3], [1.03, 0], [1.02, 0.3], [1, 0.7], [0.92, 0.88], [0.45, 0.6], [0, 0.2]];
    else o = [[0, -0.2], [0.4, -0.58], [0.9, -0.92], [1, -0.85], [0.9, -0.4], [0.84, 0], [0.9, 0.4], [1, 0.85], [0.9, 0.92], [0.4, 0.58], [0, 0.2]];
    const s0 = o[0], s1 = o[o.length - 1], amp = tH * 0.025;
    finFan(o, (fr) => [s0[0] + (s1[0] - s0[0]) * fr, s0[1] + (s1[1] - s0[1]) * fr], (a, b, pl) => [Math.sin(b * 2.4) * 0.006 + pl * amp, b * tH, z0 - a * tl], (a, b) => [(b + 1) / 2, a], sp.salt ? 22 : 18);
  }
  // paired fins: pectorals behind the gill plate, pelvics under the belly; rounded fans that cup a little
  const paired = (t, len, wdt, side, dir, lift, rays) => {
    const ox = halfW(t) * 0.92 * side, oy = (lift === 'low' ? botY(t) * 0.85 : botY(t) * 0.25), oz = zAt(t);
    const L = new THREE.Vector3(dir[0] * side, dir[1], dir[2]).normalize();
    const Wv = new THREE.Vector3(0, 1, 0).addScaledVector(L, -L.y).normalize(), Nv = new THREE.Vector3().crossVectors(L, Wv).normalize();
    const shape = [[0, -0.22], [0.22, -0.38], [0.5, -0.46], [0.8, -0.38], [0.97, -0.16], [1, 0.02], [0.95, 0.2], [0.78, 0.36], [0.5, 0.42], [0.22, 0.32], [0, 0.22]];
    const s0 = shape[0], s1 = shape[shape.length - 1], amp = wdt * 0.04;
    finFan(shape, (fr) => [s0[0] + (s1[0] - s0[0]) * fr, s0[1] + (s1[1] - s0[1]) * fr], (a, b, pl, rr) => {
      const w = (pl * amp + rr * rr * len * 0.08 - b * b * len * 0.05 * rr) * side; // pleats, a soft curl back toward the body and cupped sides
      return [ox + L.x * a * len + Wv.x * b * wdt + Nv.x * w, oy + L.y * a * len + Wv.y * b * wdt + Nv.y * w, oz + L.z * a * len + Wv.z * b * wdt + Nv.z * w];
    }, (a, b) => [b + 0.5, 0.3 + a * 0.7], rays);
  };
  for (const side of [-1, 1]) {
    paired(plan.pect || 0.25, (plan.pl || 0.18) * (sp.salt ? 1.1 : 1), sp.H * 0.3, side, [0.7, -0.2, -1], 'mid', 13);
    paired(plan.pelvic || 0.33, (plan.pl || 0.18) * 0.75, sp.H * 0.22, side, [0.25, -0.55, -1], 'low', 7);
  }
  if (plan.barbels) for (const [sx, sy, len] of [[0.6, 0.2, 0.14], [-0.6, 0.2, 0.14], [0.9, -0.1, 0.1], [-0.9, -0.1, 0.1], [0.3, -0.5, 0.06], [-0.3, -0.5, 0.06], [0.15, 0.4, 0.05], [-0.15, 0.4, 0.05]]) {
    const b0 = new THREE.Vector3(sx * halfW(0.04), sy * sp.H * 0.2, zAt(0.03));
    const curve = new THREE.CatmullRomCurve3([b0, b0.clone().add(new THREE.Vector3(sx * len * 0.4, -len * 0.15, -len * 0.2)), b0.clone().add(new THREE.Vector3(sx * len * 0.8, -len * 0.35, -len * 0.6))]);
    const tg = new THREE.TubeGeometry(curve, 6, 0.0035, 4), tp = tg.attributes.position, ti = tg.index.array, base = FN.p.length / 3;
    for (let k = 0; k < tp.count; k++) { FN.p.push(tp.getX(k), tp.getY(k), tp.getZ(k)); FN.u.push(0.5, 0.05); }
    for (let k = 0; k < ti.length; k++) FN.i.push(ti[k] + base);
  }
  // ---- eyes ----
  const E = G[2];
  const eyeR = sp.H * (sp.id === 'wall' ? 0.12 : sp.id === 'cat' ? 0.06 : 0.095), eyeT = 0.075;
  for (const sx of [-1, 1]) {
    const eg = new THREE.SphereGeometry(eyeR, LITE ? 12 : 20, LITE ? 8 : 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
    eg.scale(1, 0.6, 1); eg.rotateZ(-sx * Math.PI / 2);
    eg.translate(sx * halfW(eyeT) * 0.86, sp.H * (sp.id === 'cat' ? 0.06 : 0.12), zAt(eyeT));
    const ep = eg.attributes.position, eu = eg.attributes.uv, ei = eg.index.array, b0 = E.p.length / 3;
    for (let k = 0; k < ep.count; k++) { E.p.push(ep.getX(k), ep.getY(k), ep.getZ(k)); E.u.push(eu.getX(k), eu.getY(k)); }
    for (let k = 0; k < ei.length; k++) E.i.push(ei[k] + b0);
    // the orbit: a soft rim of skin round the eye so it sits in the head instead of on it
    if (!LITE) {
      const rg = new THREE.TorusGeometry(eyeR * 1.08, eyeR * 0.2, 6, 20); rg.scale(1, 1, 0.55); rg.rotateY(sx * Math.PI / 2);
      rg.translate(sx * (halfW(eyeT) * 0.86 - eyeR * 0.02), sp.H * (sp.id === 'cat' ? 0.06 : 0.12), zAt(eyeT));
      const rp = rg.attributes.position, ri = rg.index.array, rb = B.p.length / 3, vSide = sx > 0 ? 0.25 : 0.75;
      for (let k = 0; k < rp.count; k++) { B.p.push(rp.getX(k), rp.getY(k), rp.getZ(k)); B.u.push(eyeT, vSide); }
      for (let k = 0; k < ri.length; k++) B.i.push(ri[k] + rb);
    }
  }
  if (sp.bill) { // marlin / sailfish spear, painted with the dark snout colour
    const bg = new THREE.ConeGeometry(sp.H * 0.06, sp.bill, 10); bg.rotateX(Math.PI / 2); bg.translate(0, sp.H * 0.04, 0.5 + sp.bill * 0.5 - 0.02);
    const bp = bg.attributes.position, bi = bg.index.array, b0 = B.p.length / 3;
    for (let k = 0; k < bp.count; k++) { B.p.push(bp.getX(k), bp.getY(k), bp.getZ(k)); B.u.push(0.004, 0.5); }
    for (let k = 0; k < bi.length; k++) B.i.push(bi[k] + b0);
  }
  // ---- assemble ----
  const pos = [], uv = [], idx = [], groups = [];
  const gasp = [];
  for (const g of G) { const base = pos.length / 3; groups.push([idx.length, g.i.length]); pos.push(...g.p); uv.push(...g.u); for (const k of g.i) idx.push(k + base);
    for (let k = 0; k < g.p.length / 3 * 2; k++) gasp.push((g.a && g.a[k]) || 0); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aGasp', new THREE.Float32BufferAttribute(gasp, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  { // weld the normals along the belly seam of the body
    const n = geo.attributes.normal;
    for (let r = 0; r <= rings; r++) { const a = r * (seg + 1), b = a + seg; const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1; n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l); }
  }
  groups.forEach(([s, c], k) => geo.addGroup(s, c, k));
  geo.computeBoundingSphere();
  return geo;
}

export function makeSpeciesAssets(opts = {}) {
  LITE = !!opts.lite;
  for (const sp of SPECIES) {
    sp.geo = fishGeometry(sp);
    sp.tex = paintFish(sp);
    sp.finTex = finTex(sp);
    sp.eyeTex = eyeTex(sp);
    sp.swim = { amp: { value: 0.08 }, freq: { value: 7 } };
    sp.mat = bodyMats(sp, sp.swim);
  }
  hookedSwim = { amp: { value: 0.16 }, freq: { value: 16 }, gasp: { value: 0 } };
}
let hookedSwim;
function bodyMats(sp, swim) {
  const silver = sp.salt || ['crap', 'wall', 'king', 'cuda', 'tuna', 'wahoo'].includes(sp.id);
  return [
    lookDefines(patchUnderwater(new THREE.MeshPhysicalMaterial({
      map: sp.tex, emissiveMap: sp.tex, emissive: 0x2a2a2a, normalMap: scaleNormals(), normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 0.32, metalness: silver ? 0.28 : 0.12, clearcoat: 1, clearcoatRoughness: 0.18, iridescence: sp.id === 'gill' || sp.id === 'crap' || silver ? 0.45 : 0.18, iridescenceIOR: 1.6,
    }), { swim }), [0.6, 0.45, 0.3]),
    lookDefines(patchUnderwater(new THREE.MeshStandardMaterial({ map: sp.finTex, roughness: 0.45, side: THREE.DoubleSide, transparent: true, alphaTest: 0.02, depthWrite: false }), { swim }), [1.4, 0.9, 0.55]),
    patchUnderwater(new THREE.MeshPhysicalMaterial({ map: sp.eyeTex, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02 }), { swim }),
  ];
}
export function hookedMaterials(sp) { return bodyMats(sp, hookedSwim); }
export function setHookedSwim(amp, freq) { hookedSwim.amp.value = amp; hookedSwim.freq.value = freq; }
// 0 in the water, 1 held up in the air: the landed fish flares its gill plates and works its jaw
export function setHookedGasp(k) { if (hookedSwim) hookedSwim.gasp.value = k; }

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
    this.mesh.rotation.set(this.pitch, this.yaw, this.roll || 0, 'YXZ');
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
