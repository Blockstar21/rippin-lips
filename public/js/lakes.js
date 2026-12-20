// Fishing locations. The chosen one is read once at load (changing it reloads the page).
// radial: a star-shaped lake around the origin, stretched by sx/sz.
// river: channels that follow centre-line paths with a half width.
const riverMain = (() => {
  const pts = [];
  for (let x = -600; x <= 600; x += 6) pts.push([x, 140 * Math.sin(x / 190 + 0.3) + 50 * Math.sin(x / 77 + 1.3), 36 + 9 * Math.sin(x / 110 + 2)]);
  return pts;
})();
const riverFork = (() => {
  // the second fork leaves the main channel and runs north
  const pts = [], x0 = 60, z0 = 140 * Math.sin(x0 / 190 + 0.3) + 50 * Math.sin(x0 / 77 + 1.3);
  for (let t = 0; t <= 1.0001; t += 0.01) { const z = z0 - t * 560; pts.push([x0 + 70 * Math.sin(t * 5.5) + t * 90, z, 30 - t * 6]); }
  return pts;
})();

export const LAKES = [
  {
    id: 'loon', name: 'Loon Hollow Reservoir', blurb: 'Big, deep reservoir. Offshore humps, weed flats, flooded timber and docks.',
    type: 'radial', base: 235, harm: [[50, 3, 0.4], [26, 5, 2.1], [14, 9, 0.7]], nAmp: 70, sx: 1, sz: 1, depthK: 1,
    humps: [{ x: 70, z: -60, r: 42, h: 9.5 }, { x: -130, z: 95, r: 34, h: 7 }, { x: 150, z: 120, r: 26, h: 6 }, { x: -60, z: -150, r: 22, h: 5 }],
    seed: 20261219, from: 60, ext: [300, 300], mapR: 360, fishK: 1,
    timber: [[4.35, 32, 38]], rocks: [0.9, 2.9, 5.6], docks: [0.25, 2.05, 3.7, 5.15],
    weeds: 26, pads: 9, logs: 55, brush: 16, stumps: 3, piles: 7, startTh: 0.25,
  },
  {
    id: 'cedar', name: 'Cedar Narrows', blurb: 'Long, narrow timber lake. Two flooded coves, lots of laydowns and brush.',
    type: 'radial', base: 240, harm: [[30, 2, 1.1], [22, 5, 0.3], [12, 8, 2.2]], nAmp: 50, sx: 1.75, sz: 0.6, depthK: 1.15,
    humps: [{ x: -250, z: 10, r: 30, h: 9 }, { x: 120, z: -30, r: 26, h: 8 }, { x: 300, z: 30, r: 20, h: 6 }],
    seed: 777, from: 30, ext: [430, 150], mapR: 470, fishK: 1.05,
    timber: [[0.35, 28, 34], [3.3, 28, 34], [1.9, 18, 22]], rocks: [2.6, 5.0], docks: [1.6, 4.6],
    weeds: 18, pads: 7, logs: 85, brush: 24, stumps: 5, piles: 5, startTh: 0.9,
  },
  {
    id: 'pond', name: "Miller's Pond", blurb: 'Small farm pond. Shallow, weedy and full of bass and bluegill.',
    type: 'radial', base: 88, harm: [[14, 2, 0.5], [9, 3, 1.7], [5, 5, 0.2]], nAmp: 24, sx: 1, sz: 1, depthK: 0.5,
    humps: [{ x: 15, z: -20, r: 12, h: 2 }],
    seed: 4411, from: 5, ext: [100, 100], mapR: 130, fishK: 0.35,
    timber: [[0.9, 12, 14]], rocks: [5.2], docks: [2.3],
    weeds: 9, pads: 6, logs: 16, brush: 6, stumps: 1, piles: 2, startTh: 0.5,
    padR: [4, 8], weedR: [5, 12],
  },
  {
    id: 'river', name: 'Twin Forks River', blurb: 'Winding river where two forks meet. Rocky bends, deep holes and timber.',
    type: 'river', paths: [riverMain, riverFork], depthK: 0.75,
    humps: [{ x: -300, z: -160, r: 16, h: 3 }, { x: 350, z: 97, r: 14, h: 3 }],
    seed: 9090, ext: [600, 600], mapR: 620, fishK: 0.8,
    timber: [[0.55, 12, 22], [3.8, 12, 22], [5.4, 12, 18]], rocks: [0.2, 1.5, 2.6, 4.4, 5.9], docks: [1.05, 4.9],
    weeds: 16, pads: 6, logs: 70, brush: 18, stumps: 4, piles: 8, startTh: 0.9,
  },
  {
    id: 'reef', salt: true, name: 'Coral Key Reef', blurb: 'Shallow reef with coral heads and old wrecks. Drop baits to the bottom for snapper, grouper and amberjack.',
    type: 'ocean', depth: 'reef', humps: [{ x: -180, z: -120, r: 40, h: 9 }, { x: 160, z: -40, r: 36, h: 8 }, { x: -40, z: 160, r: 48, h: 10 }, { x: 260, z: 230, r: 30, h: 7 }, { x: -300, z: 260, r: 34, h: 8 }],
    seed: 3131, ext: [560, 560], mapR: 640, fishK: 1, start: [0, -330],
    timber: [], rocks: [], docks: [], weeds: 0, pads: 0, logs: 0, brush: 0, stumps: 0, piles: 26, pileDepth: [8, 40], wrecks: 4, startTh: 0,
  },
  {
    id: 'blue', salt: true, name: 'Blue Water Canyon', blurb: 'Deep offshore water off a canyon edge. Troll for blue marlin, sailfish, tuna, mahi and wahoo.',
    type: 'ocean', depth: 'blue', humps: [{ x: -220, z: -380, r: 50, h: 18 }, { x: 240, z: -420, r: 40, h: 14 }],
    seed: 5150, ext: [560, 560], mapR: 640, fishK: 1, start: [0, -480],
    timber: [], rocks: [], docks: [], weeds: 0, pads: 0, logs: 0, brush: 0, stumps: 0, piles: 8, pileDepth: [30, 90], wrecks: 1, startTh: 0, weedline: true,
  },
];

let pick = 'loon';
try { pick = new URLSearchParams(location.search).get('lake') || localStorage.getItem('rl_lake') || 'loon'; } catch (e) { /* storage blocked */ }
export const LAKE = LAKES.find((l) => l.id === pick) || LAKES[0];
export function chooseLake(id) { try { localStorage.setItem('rl_lake', id); } catch (e) { /* storage blocked */ } }
