/**
 * Aurora Lake (v3.48.0, in 3D since v3.62.0): a mountain lake under the
 * northern lights, the sky held in still water. Drawn by lake-gl.js on the
 * graphics card, or by hand (aurora-2d.js) where there is no WebGL2.
 *
 *   - curtains of light with a sharp lower edge and rays, green, violet or
 *     both, held upside down in the lake
 *   - snowy peaks lit by the moon, rock showing on the steep faces, spruce
 *     along the shores
 *   - tap the sky for a new star, tap the lake for rings on the water; the
 *     lights lean towards the pointer over the sky
 *   - shooting stars now and then, and the lights brighten with the music
 *
 * Options (runner.run(def, opts), runner.set): colour 'green' | 'violet' |
 * 'both', shoot true | false.
 */
import hand, { COLOURS } from './aurora-2d.js';
import { make } from './lake-gl.js';
import { glScene } from './gl-scene.js';

export { COLOURS };

export default glScene(hand, make, {
  keys: { colour: 'green', shoot: true },
  choices: { colour: COLOURS.map(c => c[0]) },
  plain: ['#05070d', '#0b1420', '#0a1418'],
  seed: 3,
  pointer (eng, kind, x, y, t, w, h) {
    if (kind === 'down') eng.tap(x, y, t);
    else if (kind === 'move') eng.lean(y < h * 0.6 ? (x / Math.max(1, w) - 0.5) * 2 : 0);
    else if (kind === 'leave') eng.lean(0);
  }
});
