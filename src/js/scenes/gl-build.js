/**
 * Shader programs built without holding the page up (v3.62.1), for the 3D
 * scenes (lake-gl.js, koi-gl.js, jelly-gl.js).
 *
 * On Windows the graphics card's programs are built by Direct3D's compiler
 * (through ANGLE), which can take seconds for a long raymarching shader. Asked
 * at once whether a program built, the page waits all that time. With
 * KHR_parallel_shader_compile the programs are built on other threads and
 * ready() says whether they are done, so the scene shows its plain picture
 * meanwhile and the app goes on. Without the extension ready() waits, as
 * before.
 *
 *   const progs = programs(gl);
 *   const P = { land: progs.make(VS, FS) };     // { p, u } (u filled once built)
 *   if (!progs.ready()) return false;          // in render(); throws if one failed
 *
 * v3.65.0: a program is kept with its context, by its sources. The Home
 * scenes share one context (gl-shared.js), so a scene made again (a new
 * window size, a change of scene and back) gets its programs as they were,
 * built, and nothing waits on the compiler. A program is only built again
 * for a new context. built(gl) says how many a context keeps, for the checks.
 */
const KEPT = new WeakMap();   // context -> Map(sources -> handle)
let compiles = 0;             // programs built since the start, all contexts
export function built (gl) { return gl ? KEPT.get(gl)?.size || 0 : compiles; }
export function programs (gl) {
  const par = gl.getExtension('KHR_parallel_shader_compile');
  let kept = KEPT.get(gl);
  if (!kept) { kept = new Map(); KEPT.set(gl, kept); }
  const waiting = [];
  function make (vs, fs, attrs = ['p']) {
    const key = attrs.join(',') + '\u0000' + vs + '\u0000' + fs;
    const had = kept.get(key);
    if (had && !had.failed) { if (!had.done) waiting.push(had); return had; }
    const p = gl.createProgram();
    const shaders = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); return s;
    });
    attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
    gl.linkProgram(p);
    compiles++;
    const h = { p, u: {}, shaders, done: false, failed: false };
    kept.set(key, h);
    waiting.push(h);
    return h;
  }
  function ready () {
    if (!waiting.length) return true;
    if (gl.isContextLost()) return false;
    if (par && waiting.some(h => !h.done && !gl.getProgramParameter(h.p, par.COMPLETION_STATUS_KHR))) return false;
    for (const h of waiting) {
      if (h.done) continue;
      if (!gl.getProgramParameter(h.p, gl.LINK_STATUS)) {
        const why = h.shaders.map(s => gl.getShaderInfoLog(s)).filter(Boolean).join('\n') || gl.getProgramInfoLog(h.p);
        h.failed = true;
        throw new Error('a shader did not build: ' + why);
      }
      const n = gl.getProgramParameter(h.p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(h.p, i); h.u[a.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(h.p, a.name); }
      for (const s of h.shaders) { gl.detachShader(h.p, s); gl.deleteShader(s); }
      h.shaders = []; h.done = true;
    }
    waiting.length = 0;
    return true;
  }
  return { make, ready, parallel: !!par };
}

/**
 * v3.67.0: a fence after each step of a scene's first picture, so the next
 * step waits until the graphics card has really done the last one. Drawing
 * calls only queue the work: the page goes on at once and the card does it
 * later. So a pacer that counted the page's frames sent the whole land of
 * Aurora Lake in a few quick frames, and the window then stood still for
 * half a second (the 3.66.0 laptop check) while the card caught up, at the
 * first moment the page needed the picture.
 *
 *   gate.busy()   true while the card is still on the last step (asked once a frame)
 *   gate.mark()   after a step: a fence, sent at once
 */
export function gpuGate (gl) {
  let sync = null, polls = 0, last = 0;
  return {
    busy () {
      if (!sync) return false;
      let st;
      try { st = gl.clientWaitSync(sync, 0, 0); } catch (_) { st = gl.WAIT_FAILED; }
      if (st === gl.TIMEOUT_EXPIRED) { polls++; return true; }
      try { gl.deleteSync(sync); } catch (_) {}
      sync = null; last = polls; polls = 0;
      return false;
    },
    mark () {
      if (sync) { try { gl.deleteSync(sync); } catch (_) {} }
      sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); polls = 0;
    },
    /** How many frames the card made the last step wait beyond the next one (0: it kept up). */
    late: () => last,
    stop () { if (sync) { try { gl.deleteSync(sync); } catch (_) {} sync = null; } }
  };
}

/**
 * v3.65.0: how many bands of a scene's first picture to draw this frame
 * (lake-gl.js, sky-gl.js). One at first, one more each frame while frames
 * come quickly, up to max, and back to one after a frame that came late: a
 * weak graphics card draws a sixteenth of the picture a frame instead of a
 * fifth, so the window never stands still for long while a picture is made.
 *
 * v3.67.0: with a gate (gpuGate), paced by the card itself: none while the
 * card is still on the last bands, one more when it kept up, and back to one
 * when it made the page wait more than a frame. The caller marks the gate
 * after drawing.
 */
export function bandPacer (max = 4, gate = null) {
  let n = 1, last = 0, started = false;
  return () => {
    if (gate) {
      if (gate.busy()) return 0;
      if (started) { const late = gate.late(); if (late === 0 && n < max) n++; else if (late > 1) n = 1; }
      started = true;
      return n;
    }
    const t = performance.now(), gap = last ? t - last : 0;
    last = t;
    if (gap > 70) n = 1; else if (gap && gap < 34 && n < max) n++;
    return Math.min(n, max);
  };
}
