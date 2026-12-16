// WebGL2 chamber renderer: baked paper, fading float trail buffer with instanced track
// segments, stateless GPU sparks and flashes, ambient mist, two-level glow, composite.
import { program, target, freeTarget, bindTarget, texture } from './util.js';
// clearTrails also clears the charge attachment (same framebuffer, both draw buffers).
import * as S from './shaders.js';

export const SEG_FLOATS = 10;   // x0 y0 x1 y1 | r g b intensity | width dash
export const BURST_FLOATS = 12; // x y t0 kind | dir seed cone power | r g b n
export const MAX_SEGS = 12000;
export const MAX_BURSTS = 320;
const SPARKS = 16;              // max sparks per burst (n in the burst says how many)
const MAX_MAGS = 16;

export class GLRenderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    this.canvas = canvas;
    this.lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.init(); if (this.view) this.resize(this.view, this.colors); if (this.gridCanvas) this.setGridLayer(this.gridCanvas); this.lost = false; });
    this.init();
  }

  init() {
    const gl = this.gl;
    this.floatOk = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    this.fmt = this.floatOk ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT } : {};
    this.P = {
      clear: program(gl, S.FULL_VS, S.CLEAR_FS),
      paper: program(gl, S.FULL_VS, S.PAPER_FS),
      seg: program(gl, S.SEG_VS, S.SEG_FS),
      spark: program(gl, S.SPARK_VS, S.SEG_FS),
      flash: program(gl, S.FLASH_VS, S.FLASH_FS),
      mist: program(gl, S.MIST_VS, S.MIST_FS),
      down: program(gl, S.FULL_VS, S.DOWN_FS),
      blur: program(gl, S.FULL_VS, S.BLUR_FS),
      comp: program(gl, S.FULL_VS, S.COMP_FS),
      field: program(gl, S.FIELD_VS, S.FIELD_FS),
    };
    this.emptyVao = gl.createVertexArray();

    // track segments
    this.segVao = gl.createVertexArray();
    this.segBuf = gl.createBuffer();
    gl.bindVertexArray(this.segVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_SEGS * SEG_FLOATS * 4, gl.DYNAMIC_DRAW);
    const ss = SEG_FLOATS * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, ss, 0); gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, ss, 16); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, ss, 32); gl.vertexAttribDivisor(2, 1);

    // bursts (sparks + flashes share the layout)
    this.burstVao = gl.createVertexArray();
    this.burstBuf = gl.createBuffer();
    gl.bindVertexArray(this.burstVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.burstBuf);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_BURSTS * BURST_FLOATS * 4, gl.DYNAMIC_DRAW);
    const bs = BURST_FLOATS * 4;
    for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, bs, i * 16); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);

    this.gridTex = texture(gl, 1, 1);
    this.targets = null;
  }

  // view: { pw, ph, k, bx, by, dpr }, colors: { deep, mid, light, warm, cool } as [r,g,b]
  resize(view, colors) {
    const gl = this.gl;
    this.view = view;
    this.colors = colors;
    if (this.targets) for (const t of Object.values(this.targets)) freeTarget(gl, t);
    if (this.chargeTex) gl.deleteTexture(this.chargeTex);
    const { pw, ph } = view;
    const q = (d) => [Math.max(1, Math.round(pw / d)), Math.max(1, Math.round(ph / d))];
    let trail = target(gl, pw, ph, this.fmt);
    if (!trail.ok) { freeTarget(gl, trail); this.floatOk = false; this.fmt = {}; trail = target(gl, pw, ph, this.fmt); }
    // second attachment: charge density (r negatives, g positives) for the warmth where beams cross
    this.chargeTex = texture(gl, pw, ph, this.floatOk ? { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT } : {});
    gl.bindFramebuffer(gl.FRAMEBUFFER, trail.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.chargeTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      gl.deleteTexture(this.chargeTex);
      this.chargeTex = texture(gl, 1, 1);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.targets = {
      trail,
      paper: target(gl, pw, ph, {}),
      qa: target(gl, ...q(4), this.fmt), qb: target(gl, ...q(4), this.fmt),
      ea: target(gl, ...q(12), this.fmt), eb: target(gl, ...q(12), this.fmt),
    };
    bindTarget(gl, this.targets.trail);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // bake the paper
    bindTarget(gl, this.targets.paper);
    const P = this.P.paper;
    gl.useProgram(P.p);
    this.viewUniforms(P);
    gl.uniform3fv(P.u.uDeep, colors.deep); gl.uniform3fv(P.u.uMid, colors.mid); gl.uniform3fv(P.u.uLight, colors.light);
    gl.bindVertexArray(this.emptyVao);
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    bindTarget(gl, null);
  }

  viewUniforms(P) {
    const gl = this.gl; const v = this.view;
    if (P.u.uRes) gl.uniform2f(P.u.uRes, v.pw, v.ph);
    if (P.u.uK) gl.uniform1f(P.u.uK, v.k);
    if (P.u.uOff) gl.uniform2f(P.u.uOff, v.bx, v.by);
  }

  setGridLayer(canvas) {
    const gl = this.gl;
    this.gridCanvas = canvas;
    gl.bindTexture(gl.TEXTURE_2D, this.gridTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  clearTrails() {
    if (!this.targets) return;
    const gl = this.gl;
    bindTarget(gl, this.targets.trail);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    bindTarget(gl, null);
  }

  fullscreen(P) {
    const gl = this.gl;
    gl.useProgram(P.p);
    gl.bindVertexArray(this.emptyVao);
    return P;
  }

  // f: { time, dt, frozen, decay, segs, nSegs, bursts, nBursts, magnets:[{x,y,sign,pulse}], R, sweep, gridBoost, mist }
  frame(f) {
    if (this.lost || !this.targets) return;
    const gl = this.gl; const T = this.targets; const P = this.P;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // 1. fade the trail buffer (frozen: paused, the trails hold still)
    bindTarget(gl, T.trail);
    let C;
    if (!f.frozen) {
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ZERO, gl.CONSTANT_ALPHA);
      gl.blendColor(0, 0, 0, f.decay);
      C = this.fullscreen(P.clear);
      gl.uniform4f(C.u.uColor, 0, 0, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!this.floatOk) {
        gl.blendEquation(gl.FUNC_REVERSE_SUBTRACT);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.uniform4f(C.u.uColor, 1.2 / 255, 1.2 / 255, 1.2 / 255, 1.2 / 255);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.blendEquation(gl.FUNC_ADD);
      }

      // 2. new track segments and spark streaks, additive
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      if (f.nSegs > 0) {
        gl.useProgram(P.seg.p);
        this.viewUniforms(P.seg);
        gl.bindVertexArray(this.segVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.segs, 0, f.nSegs * SEG_FLOATS);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, f.nSegs);
      }
      if (f.nBursts > 0) {
        gl.bindVertexArray(this.burstVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.burstBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.bursts, 0, f.nBursts * BURST_FLOATS);
        gl.useProgram(P.spark.p);
        this.viewUniforms(P.spark);
        gl.uniform1f(P.spark.u.uT, f.time);
        gl.uniform1f(P.spark.u.uDt, f.dt);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6 * SPARKS, f.nBursts);
      }
    }
    gl.disable(gl.BLEND);

    // 3. glow: trail -> 1/4 -> blur ; 1/4 -> 1/12 -> blur
    const down = (src, dst) => {
      bindTarget(gl, dst);
      C = this.fullscreen(P.down);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(C.u.uTex, 0);
      gl.uniform2f(C.u.uTexel, 1 / src.w, 1 / src.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const blur = (a, b, r) => {
      C = this.fullscreen(P.blur);
      gl.uniform1i(C.u.uTex, 0);
      bindTarget(gl, b);
      gl.bindTexture(gl.TEXTURE_2D, a.tex);
      gl.uniform2f(C.u.uDir, r / a.w, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      bindTarget(gl, a);
      gl.bindTexture(gl.TEXTURE_2D, b.tex);
      gl.uniform2f(C.u.uDir, 0, r / a.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    down(T.trail, T.qa);
    blur(T.qa, T.qb, 1);
    down(T.qa, T.ea);
    blur(T.ea, T.eb, 1.4);

    // 4. composite to the screen
    bindTarget(gl, null);
    C = this.fullscreen(P.comp);
    this.viewUniforms(C);
    const texs = [T.paper.tex, this.gridTex, T.trail.tex, T.qa.tex, T.ea.tex, this.chargeTex];
    const names = ['uPaper', 'uGrid', 'uTrail', 'uGlowA', 'uGlowB', 'uCharge'];
    texs.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(C.u[names[i]], i); });
    gl.uniform1f(C.u.uTime, f.time);
    gl.uniform1f(C.u.uSweep, f.sweep);
    gl.uniform1f(C.u.uGridBoost, f.gridBoost);
    gl.uniform1f(C.u.uFrozen, f.frozen ? 1 : 0);
    gl.uniform1f(C.u.uParty, f.party || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);

    // 5. field disks, mist and flashes on top, additive
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (f.magnets.length) {
      C = P.field;
      gl.useProgram(C.p);
      this.viewUniforms(C);
      gl.uniform1f(C.u.uR, f.R);
      gl.uniform1f(C.u.uTime, f.time);
      gl.uniform3fv(C.u.uWarm, this.colors.warm);
      gl.uniform3fv(C.u.uCool, this.colors.cool);
      gl.bindVertexArray(this.emptyVao);
      for (const m of f.magnets.slice(0, MAX_MAGS)) {
        gl.uniform4f(C.u.uM, m.x, m.y, m.sign, m.pulse);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }
    if (f.mist > 0) {
      C = P.mist;
      gl.useProgram(C.p);
      this.viewUniforms(C);
      gl.uniform1f(C.u.uT, f.time);
      gl.uniform1f(C.u.uPx, Math.max(1, this.view.k / 4));
      gl.bindVertexArray(this.emptyVao);
      gl.drawArrays(gl.POINTS, 0, f.mist);
    }
    if (f.nBursts > 0) {
      C = P.flash;
      gl.useProgram(C.p);
      this.viewUniforms(C);
      gl.uniform1f(C.u.uT, f.time);
      gl.bindVertexArray(this.burstVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, f.nBursts);
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
}
