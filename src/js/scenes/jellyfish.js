/**
 * Jellyfish Drift (v3.49.0, in 3D since v3.62.0): deep water seen from the
 * side. Drawn by jelly-gl.js on the graphics card, or by hand
 * (jellyfish-2d.js) where there is no WebGL2.
 *
 *   - moon jellies, sea nettles and comb jellies, their bells clear and
 *     glowing at the edges, pulsing and drifting on each pulse, tentacles and
 *     mouth arms trailing
 *   - shafts of light from the surface, marine snow, bubbles
 *   - the pointer is a light: rest it and they turn towards it; a tap sends a
 *     current that pushes them and lights them up
 *   - with music, the bells fall in with the beat
 *
 * Options: look 'natural' | 'glow'.
 */
import hand, { LOOKS } from './jellyfish-2d.js';
import { make } from './jelly-gl.js';
import { glScene } from './gl-scene.js';

export { LOOKS };

export default glScene(hand, make, {
  keys: { look: 'natural' },
  choices: { look: LOOKS.map(c => c[0]) },
  plain: ['#08202b', '#04101a', '#02060c'],
  seed: 3,
  pointer (eng, kind, x, y, t) {
    if (kind === 'down') eng.tap(x, y, t);
    else if (kind === 'move') eng.pointer(x, y, true);
    else if (kind === 'leave') eng.pointer(x, y, false);
  }
});
