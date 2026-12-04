# The fox

`lowpoly.py` is the design source for the 3D fox on the welcome screen
(v3.63.0, the geometric fox). It models the head as smooth shapes (a signed
distance function), meshes them with marching cubes, and simplifies the
mesh to about 1,200 facets with `pyfqmr`. Only the right half is modelled
and simplified; the left is its mirror. Each facet takes its colour from
where it lies on the head, shifted a little at random, which gives the
polygon-art look.

Needs numpy, scikit-image and pyfqmr. Regenerate the mesh the app draws
(`src/js/fox3d-mesh.js`, also drawn flat by `src/js/geofox.js` in Lite):

    python3 lowpoly.py

`python3 lowpoly.py --stats` prints the counts and pivots without writing.

`fox3d.py` and `flat-fox-design.py` are the sources of the fox before it
(v3.16.0 to v3.62.3, 211 hand-placed triangles), kept for reference.

Always look at it from the side as well as the front, drawn by fox3d.js. The fox
this replaced was never looked at from any angle: its head floated above
its body and its facets had cracked apart.
