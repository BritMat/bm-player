/**
 * Koi Pond (v3.59.0, in 3D since v3.62.0): a pond at night seen from above,
 * the moon over it and a stone lantern on the bank. Drawn by koi-gl.js on the
 * graphics card, or by hand (koi-2d.js) where there is no WebGL2.
 *
 *   - koi of seven kinds, round in the water, the deeper ones softer, each
 *     casting its shadow on the stones below
 *   - lily pads turning slowly, two with flowers, and petals falling from the
 *     tree over one corner (opts.petals)
 *   - a tap: rings that send the fish away ('touch'), or food they come for
 *     ('feed') (opts.tap)
 *   - with music, rings in time with it and the fish swimming round
 *     (opts.dance)
 */
import hand, { TAPS } from './koi-2d.js';
import { make } from './koi-gl.js';
import { glScene } from './gl-scene.js';

export { TAPS };

export default glScene(hand, make, {
  keys: { tap: 'touch', petals: true, dance: true },
  choices: { tap: TAPS.map(c => c[0]) },
  plain: ['#060908', '#0a0f0c', '#070a09'],
  seed: 5,
  fps: 50,
  pointer (eng, kind, x, y, t) { if (kind === 'down') eng.tap(x, y, t); }
});
