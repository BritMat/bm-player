# The fox

`lowpoly.py` is the design source for the 3D fox on the welcome screen
(v3.63.0, the geometric fox): a charming fox in the polygon-art style. It
models the fox as smooth shapes (a signed distance function), meshes them
with marching cubes, and simplifies the mesh to about a thousand facets
with `pyfqmr`. Only the right half is modelled and simplified; the left is
its mirror. Each facet takes its colour from where it lies, shifted a
little at random, which gives the polygon-art look. The eyes, their glints
and the small mouth are flat layers on the face.

Needs numpy, scikit-image and pyfqmr. Regenerate the mesh the app draws
(`src/js/fox3d-mesh.js`, also drawn flat by `src/js/geofox.js` in Lite):

    python3 lowpoly.py

`python3 lowpoly.py --stats` prints the counts and pivots without writing.

The fox before it (v3.16.0 to v3.62.3, 211 hand-placed triangles) came
from `fox3d.py` and `flat-fox-design.py`, taken out in 3.69.0. Git has them
in any release before that.

Always look at it from the side as well as the front, drawn by fox3d.js. The fox
this replaced was never looked at from any angle: its head floated above
its body and its facets had cracked apart.

# The fox's friends

`pets.py` makes the puppy, kitten, bunny and panda (v3.67.0) the same way,
on the fox's own chest, and writes `src/js/pets/<animal>-mesh.js`:

    python3 pets.py            # all four
    python3 pets.py kitten     # one

v3.68.0 made them cuter: rounder heads, bigger eyes set lower and flush
in the face, pink cheeks, and eye patches and stripes drawn as smooth
layers of their own. Look at each from the front, turned and from the
side, drawn by fox3d.js, and in each colourway, since a patch or stripe
made from facet colours alone comes out jagged.
