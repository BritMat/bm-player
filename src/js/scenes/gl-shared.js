/**
 * One WebGL 2 context for the Home scenes (v3.65.0).
 *
 * Until 3.64.0 each 3D scene made a canvas and a context of its own when it
 * started, and made them again for a new window size, and each time its
 * shader programs were built from the start. On Windows Direct3D's compiler
 * builds them (through ANGLE), and while it works the graphics card draws
 * nothing else, so the whole window stood still for a second or more on a
 * change of scene and on maximise and restore (Bristo's report after 3.64.0).
 *
 * Now the scenes take turns on one canvas: sharedCanvas() gives it, and
 * canvas.getContext('webgl2', ...) in an engine gives the same context each
 * time (the scenes all ask for the same attributes). Programs built on it are
 * kept (gl-build.js), so a scene seen once starts again without building
 * anything, and a new size is only new textures.
 *
 * What an engine makes on the context (textures, framebuffers, buffers,
 * vertex arrays) is counted to the scope that is open while it works:
 *
 *   const sc = scope();
 *   const eng = inScope(sc, () => make(canvas, opt));
 *   inScope(sc, () => eng.render(t, dt));
 *   free(sc);   // all it made let go of, and the context's state put back
 *
 * A lost context (the graphics card was reset) gives a new canvas and context
 * on the next sharedCanvas(), and its programs are built again.
 */
import { built } from './gl-build.js';
import { noteGL } from '../util.js';

const ATTRS = { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' };
const KINDS = { createTexture: 'deleteTexture', createFramebuffer: 'deleteFramebuffer', createBuffer: 'deleteBuffer',
  createRenderbuffer: 'deleteRenderbuffer', createVertexArray: 'deleteVertexArray', createQuery: 'deleteQuery', createSampler: 'deleteSampler' };
let shared = null;   // { canvas, gl, open: the scope being filled, or null }
let contexts = 0;    // contexts made for the scenes since the start

/** For the checks and Diagnostics: contexts made, programs the current one keeps, programs built in all. */
export function sceneGL () { return { contexts, kept: shared ? built(shared.gl) : 0, built: built(null), lost: !!shared?.gl.isContextLost() }; }
try { if (typeof window !== 'undefined') window.__bmSceneGL = sceneGL; } catch (_) {}

/** The scenes' canvas, with its context made the first time (null where there is no WebGL 2). */
export function sharedCanvas () {
  if (shared && !shared.gl.isContextLost()) return shared.canvas;
  shared = null;
  if (typeof document === 'undefined' || !document.createElement) return null;
  const canvas = document.createElement('canvas');
  let gl = null;
  try { gl = canvas.getContext('webgl2', ATTRS); } catch (_) {}
  if (!gl) return null;
  noteGL(gl);
  const me = { canvas, gl, open: null };
  contexts++;
  for (const [make, del] of Object.entries(KINDS)) {
    const orig = gl[make];
    if (typeof orig !== 'function') continue;
    gl[make] = function (...a) { const o = orig.apply(gl, a); if (me.open && o) me.open.push([del, o]); return o; };
  }
  shared = me;
  return canvas;
}

/** True for the shared canvas: an engine on it must not lose the context when it stops. */
export function isShared (canvas) { return !!shared && canvas === shared.canvas; }

/** A new scope, for one engine's things. */
export function scope () { return { items: [], gl: shared?.gl || null }; }

/** fn run with what it makes on the shared context counted to sc. */
export function inScope (sc, fn) {
  if (!shared) return fn();
  if (!sc.gl) sc.gl = shared.gl;
  const was = shared.open;
  shared.open = sc.items;
  try { return fn(); } finally { shared.open = was; }
}

/** All that sc's engine made deleted, and the context's state as a new one's, for the next scene. */
export function free (sc) {
  const gl = sc?.gl;
  if (!gl) return;
  const items = sc.items.splice(0);
  if (gl.isContextLost()) return;
  try {
    for (const [del, o] of items) gl[del](o);
    reset(gl);
  } catch (e) { console.warn('[BM Player] a scene left the graphics context in an odd state:', e); }
}

/** The state a scene may have changed, put back to a new context's. */
export function reset (gl) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  gl.bindVertexArray(null);
  gl.useProgram(null);
  const units = Math.min(16, gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) || 8);
  for (let i = 0; i < units; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
  gl.activeTexture(gl.TEXTURE0);
  const attribs = Math.min(16, gl.getParameter(gl.MAX_VERTEX_ATTRIBS) || 8);
  for (let i = 0; i < attribs; i++) gl.disableVertexAttribArray(i);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
  for (const cap of [gl.BLEND, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST, gl.POLYGON_OFFSET_FILL, gl.SAMPLE_ALPHA_TO_COVERAGE, gl.SAMPLE_COVERAGE, gl.RASTERIZER_DISCARD]) gl.disable(cap);
  gl.blendFunc(gl.ONE, gl.ZERO); gl.blendEquation(gl.FUNC_ADD); gl.blendColor(0, 0, 0, 0);
  gl.colorMask(true, true, true, true); gl.depthMask(true); gl.clearColor(0, 0, 0, 0);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.readBuffer(gl.BACK); gl.drawBuffers([gl.BACK]);
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
}
