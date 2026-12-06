/**
 * The welcome screen's friends (v3.67.0): the fox, and a puppy, a kitten, a
 * bunny and a panda made the same way (tools/fox3d/pets.py). One is shown at
 * a time, chosen in the picker under it, and played with as the fox is.
 *
 * The blind box: a box that opens to a friend picked at random, now and then
 * in a rare colourway, the way collectible toys come. What a box has given is
 * kept, so the picker shows the colourways found so far. All of it stays on
 * this computer (localStorage, bm_pet).
 *
 * Shared by the desktop's welcome screen (app.js) and the phone's home tab
 * (m-home.js).
 */
import * as FOX from '../fox3d-mesh.js';

export const PETS = [
  { id: 'fox', name: 'Fox' },
  { id: 'puppy', name: 'Puppy' },
  { id: 'kitten', name: 'Kitten' },
  { id: 'bunny', name: 'Bunny' },
  { id: 'panda', name: 'Panda' },
];

// How often a box gives each colourway, out of 100. Aurora is the secret one.
export const WAYS = [
  { id: 'classic', name: 'Classic', odds: 80 },
  { id: 'candy', name: 'Candy', odds: 6 },
  { id: 'mint', name: 'Mint', odds: 6 },
  { id: 'midnight', name: 'Midnight', odds: 4 },
  { id: 'golden', name: 'Golden', odds: 3 },
  { id: 'aurora', name: 'Aurora', odds: 1, secret: true },
];

const LOAD = {
  puppy: () => import('./puppy-mesh.js'),
  kitten: () => import('./kitten-mesh.js'),
  bunny: () => import('./bunny-mesh.js'),
  panda: () => import('./panda-mesh.js'),
};
const loaded = new Map([['fox', FOX]]);

/** An animal's mesh: the fox's at once, the others loaded the first time. */
export async function loadPet(id) {
  if (loaded.has(id)) return loaded.get(id);
  if (!LOAD[id]) return FOX;
  const m = await LOAD[id]();
  loaded.set(id, m);
  return m;
}

const clamp = v => Math.max(0, Math.min(1, v));
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lum = c => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

/**
 * A colourway as a tint: the fur's colour from how light it is, so stripes,
 * patches and shading stay. The eyes, the nose, the glints, the whiskers and
 * the mouth keep their own colours.
 */
export function tintOf (way) {
  if (!way || way === 'classic') return null;
  const ramp = {
    candy: (L, y) => mixc(mixc([0.86, 0.52, 0.72], [0.70, 0.56, 0.92], ss(-1.6, 1.2, y)), [1, 0.94, 0.98], ss(0.45, 0.98, L)),
    mint: (L, y) => mixc(mixc([0.36, 0.72, 0.62], [0.42, 0.66, 0.84], ss(-1.6, 1.2, y)), [0.94, 1, 0.98], ss(0.45, 0.98, L)),
    midnight: (L) => mixc([0.08, 0.10, 0.24], [0.80, 0.84, 0.98], Math.pow(L, 1.15)),
    golden: (L) => mixc([0.42, 0.27, 0.06], [1.0, 0.88, 0.50], Math.pow(L, 0.9)),
    aurora: (L, y) => mixc(mixc([0.18, 0.78, 0.56], [0.62, 0.38, 0.95], ss(-1.8, 1.6, y)), [0.86, 0.98, 1], ss(0.6, 0.98, L)),
  }[way];
  if (!ramp) return null;
  return (col, part, lit, y) => {
    if (!lit || part === 1 || part === 4 || part === 5) return col;
    const L = lum(col), c = ramp(L, y);
    return [clamp(c[0]), clamp(c[1]), clamp(c[2])];
  };
}

/** What a blind box gives: a friend at random, and a colourway by its odds. */
export function drawBox (rand = Math.random) {
  const pet = PETS[Math.min(PETS.length - 1, Math.floor(rand() * PETS.length))].id;
  let r = rand() * 100, way = WAYS[0];
  for (const w of WAYS) { if (r < w.odds) { way = w; break; } r -= w.odds; }
  return { pet, way: way.id, rare: way.id !== 'classic', secret: !!way.secret };
}

const KEY = 'bm_pet';
/** The friend shown, and what the boxes have given: { pet, way, found: ['puppy:candy', ...], boxes }. */
export const choice = {
  get () {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) {}
    v = v && typeof v === 'object' ? v : {};
    const pet = PETS.some(p => p.id === v.pet) ? v.pet : 'fox';
    const found = Array.isArray(v.found) ? v.found.filter(s => typeof s === 'string').slice(0, 64) : [];
    const way = WAYS.some(w => w.id === v.way) && (v.way === 'classic' || found.includes(pet + ':' + v.way)) ? v.way : 'classic';
    return { pet, way, found, boxes: Math.max(0, +v.boxes || 0) };
  },
  set (patch) {
    const v = { ...choice.get(), ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (_) {}
    return v;
  },
  /** A box opened: the friend and colourway shown, and kept as found. */
  opened ({ pet, way }) {
    const v = choice.get(), k = pet + ':' + way;
    const found = v.found.includes(k) || way === 'classic' ? v.found : [...v.found, k];
    return choice.set({ pet, way, found, boxes: v.boxes + 1 });
  },
  /** The colourways found for a friend, Classic first. */
  waysFor (pet) {
    const v = choice.get();
    return WAYS.filter(w => w.id === 'classic' || v.found.includes(pet + ':' + w.id));
  }
};

/** Shows a friend on a fox (Fox3D or GeoFox): loads its mesh and tints it. */
export async function show (fox, pet, way) {
  if (!fox?.setPet) return;
  const mesh = await loadPet(pet);
  fox.setPet(mesh, tintOf(way));
}
