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
 */
export function programs (gl) {
  const par = gl.getExtension('KHR_parallel_shader_compile');
  const waiting = [];
  function make (vs, fs, attrs = ['p']) {
    const p = gl.createProgram();
    const shaders = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); return s;
    });
    attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
    gl.linkProgram(p);
    const h = { p, u: {}, shaders };
    waiting.push(h);
    return h;
  }
  function ready () {
    if (!waiting.length) return true;
    if (gl.isContextLost()) return false;
    if (par && waiting.some(h => !gl.getProgramParameter(h.p, par.COMPLETION_STATUS_KHR))) return false;
    for (const h of waiting) {
      if (!gl.getProgramParameter(h.p, gl.LINK_STATUS)) {
        const why = h.shaders.map(s => gl.getShaderInfoLog(s)).filter(Boolean).join('\n') || gl.getProgramInfoLog(h.p);
        throw new Error('a shader did not build: ' + why);
      }
      const n = gl.getProgramParameter(h.p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(h.p, i); h.u[a.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(h.p, a.name); }
      for (const s of h.shaders) { gl.detachShader(h.p, s); gl.deleteShader(s); }
    }
    waiting.length = 0;
    return true;
  }
  return { make, ready, parallel: !!par };
}
