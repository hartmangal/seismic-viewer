/* idw.js: GPU-first inverse-distance gridder for the seismic viewer, with an exact CPU fallback.
   Reproduces idwGrid() of index.html: weight 1/((d2+1)^2), 16x16 index-unit buckets, adaptive window R=3,7,11,..., sparse widening R2,
   optional fault-barrier sides (pick.sb vs cell side mask), NaN where no pick within maxd.
   Everything runs locally. Needs SVML.glKit() (ml.js) for the GPU path; falls back to CPU silently when unavailable or on any GPU error. */
(function () {
'use strict';
window.SVEXT = window.SVEXT || {};
const C = 16;
const state = { lastEngine: 'none', lastErr: null, lastMs: 0, lastRecheck: 0, off: false };

/* ---------- shared preparation ---------- */
function prep(P, nIL, nXL, gx, gy, maxd, opts) {
  const bw = Math.ceil(nXL / C) + 1, bh = Math.ceil(nIL / C) + 1, B = new Array(bw * bh);
  for (const q of P) { const ci = Math.max(0, Math.min(bw - 1, Math.floor(q.b / C))), cj = Math.max(0, Math.min(bh - 1, Math.floor(q.a / C))), k = cj * bw + ci; (B[k] || (B[k] = [])).push(q); }
  return { P, nIL, nXL, gx, gy, maxd, opts, bw, bh, B, maxR: Math.ceil(maxd / C) + 1 };
}
const cellA = (c, j) => c.gy > 1 ? j / (c.gy - 1) * (c.nIL - 1) : 0;
const cellB = (c, i) => c.gx > 1 ? i / (c.gx - 1) * (c.nXL - 1) : 0;
function cellSide(c, a, b) { return c.opts && c.opts.barr ? window.sideMaskOf(c.opts.barr, c.opts.af, a, b) : -1; }

/* one grid cell, exactly as the reference loop. cb optional (precomputed side mask). Returns the value or NaN. */
function cpuCell(c, j, i, cbIn) {
  const { bw, bh, B, maxd, maxR } = c, a = cellA(c, j), b = cellB(c, i);
  const cj = Math.max(0, Math.min(bh - 1, Math.floor(a / C))), ci = Math.max(0, Math.min(bw - 1, Math.floor(b / C)));
  const cb = cbIn !== undefined ? cbIn : cellSide(c, a, b);
  let R = 3, sw = 0, st = 0, best = Infinity, found = false;
  for (; R <= Math.max(3, maxR); R = R < 3 ? 3 : R + 4) {
    sw = 0; st = 0; best = Infinity; found = false;
    for (let y = Math.max(0, cj - R); y <= Math.min(bh - 1, cj + R); y++) for (let x = Math.max(0, ci - R); x <= Math.min(bw - 1, ci + R); x++) {
      const L = B[y * bw + x]; if (!L) continue;
      for (const q of L) { if (q.sb !== undefined && q.sb !== cb) continue; const da = q.a - a, db = q.b - b, d2 = da * da + db * db; if (d2 < best) best = d2; const w = 1 / ((d2 + 1) * (d2 + 1)); sw += w; st += w * q.t; found = true; }
    }
    if (found) break;
  }
  if (!found || best > maxd * maxd) return NaN;
  const R2 = Math.ceil(4 * Math.sqrt(best) / C) + 1;
  if (R2 > R) {
    sw = 0; st = 0;
    for (let y = Math.max(0, cj - R2); y <= Math.min(bh - 1, cj + R2); y++) for (let x = Math.max(0, ci - R2); x <= Math.min(bw - 1, ci + R2); x++) {
      const L = B[y * bw + x]; if (!L) continue;
      for (const q of L) { if (q.sb !== undefined && q.sb !== cb) continue; const da = q.a - a, db = q.b - b, d2 = da * da + db * db; const w = 1 / ((d2 + 1) * (d2 + 1)); sw += w; st += w * q.t; }
    }
  }
  return st / sw;
}
function finish(v) { let mn = Infinity, mx = -Infinity; for (let k = 0; k < v.length; k++) { const t = v[k]; if (t === t) { if (t < mn) mn = t; if (t > mx) mx = t; } } return { v, mn, mx }; }
function gridCPU(P, nIL, nXL, gx, gy, maxd, opts) {
  const c = prep(P, nIL, nXL, gx, gy, maxd, opts), v = new Float32Array(gx * gy).fill(NaN);
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) { const t = cpuCell(c, j, i); if (t === t) v[j * gx + i] = t; }
  return finish(v);
}

/* ---------- GPU path ---------- */
const FS = '#version 300 es\nprecision highp float;precision highp int;\n' +
'uniform sampler2D pT,pL,bT,aT,bcT,cbT;\n' +
'uniform int pW,bw,bh,Rmax,hasCb,rowOff;\n' +
'uniform float maxd2;\n' +
'out vec4 o;\n' +
/* window sum over buckets [cj-R,cj+R] x [ci-R,ci+R]; coordinates are double-float (hi+lo) for exact index-unit differences */
'void win(int R,int ci,int cj,float ah,float al,float bh_,float bl,float cb,bool sumOnly,out float sw,out float st,out float best,out bool found){\n' +
' sw=0.0;st=0.0;best=1e30;found=false;\n' +
' int y0=max(0,cj-R),y1=min(bh-1,cj+R),x0=max(0,ci-R),x1=min(bw-1,ci+R);\n' +
' for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++){\n' +
'  vec4 bk=texelFetch(bT,ivec2(x,y),0);int s=int(bk.r),n=int(bk.g);\n' +
'  for(int k=0;k<n;k++){int idx=s+k;ivec2 pc=ivec2(idx%pW,idx/pW);\n' +
'   vec4 p=texelFetch(pT,pc,0);\n' +
'   if(p.w>-5e8&&p.w!=cb)continue;\n' +
'   vec4 q=texelFetch(pL,pc,0);\n' +
'   float da=(p.x-ah)+(q.x-al),db=(p.y-bh_)+(q.y-bl);\n' +
'   float d2=da*da+db*db;if(!sumOnly&&d2<best)best=d2;if(sumOnly&&d2<best)best=d2;\n' +
'   float w=1.0/((d2+1.0)*(d2+1.0));sw+=w;st+=w*p.z;found=true;}}}\n' +
'void main(){\n' +
' ivec2 P=ivec2(gl_FragCoord.xy);int i=P.x,j=P.y;\n' +
' vec4 ar=texelFetch(aT,ivec2(j,0),0),br=texelFetch(bcT,ivec2(i,0),0);\n' +
' int cj=int(ar.b),ci=int(br.b);\n' +
' float cb=hasCb==1?texelFetch(cbT,ivec2(i,j),0).r:-1.0;\n' +
' float sw,st,best;bool found=false;int Rused=3;\n' +
' for(int R=3;R<=Rmax;R+=4){Rused=R;win(R,ci,cj,ar.r,ar.g,br.r,br.g,cb,false,sw,st,best,found);if(found)break;}\n' +
' if(!found){o=vec4(0.0,0.0,0.0,float(Rused));return;}\n' +
' float val=st/sw;\n' +
' float x4=4.0*sqrt(best)/16.0;int R2=int(ceil(x4))+1;\n' +
' if(R2>Rused){float b2;bool f2;win(R2,ci,cj,ar.r,ar.g,br.r,br.g,cb,true,sw,st,b2,f2);val=st/sw;}\n' +
' o=vec4(val,1.0,best,float(Rused));}\n';

let gp = null;
function kit() { if (!window.SVML || !SVML.glKit) return null; return SVML.glKit(); }
function gpuAvailable() { if (state.off) return false; try { return !!kit(); } catch (e) { return false; } }
const split = x => { const h = Math.fround(x); return [h, Math.fround(x - h)]; };

function gridGPU(P, nIL, nXL, gx, gy, maxd, opts) {
  const K = kit(); if (!K) throw new Error('no GPU kit');
  const gl = K.gl, c = prep(P, nIL, nXL, gx, gy, maxd, opts), n = P.length, nb = c.bw * c.bh, maxT = K.maxTex;
  if (n === 0) return finish(new Float32Array(gx * gy).fill(NaN));
  for (const q of P) if (!isFinite(q.a) || !isFinite(q.b) || !isFinite(q.t)) throw new Error('non-finite pick');
  if (gx > maxT || gy > maxT || c.bw > maxT || c.bh > maxT) throw new Error('grid exceeds GPU texture limit ' + maxT);
  const pW = Math.min(maxT, 2048), pH = Math.ceil(n / pW); if (pH > maxT) throw new Error('too many picks for GPU textures');
  /* picks sorted by bucket, double-float coordinates, centred values */
  let tm = 0; for (const q of P) tm += q.t; tm /= n;
  const pd = new Float32Array(pW * pH * 4), pl = new Float32Array(pW * pH * 4), bd = new Float32Array(nb * 4);
  let idx = 0, maxSb = 0;
  for (let k = 0; k < nb; k++) { const L = c.B[k]; bd[k * 4] = idx; bd[k * 4 + 1] = L ? L.length : 0; if (!L) continue;
    for (const q of L) { const [ah, al] = split(q.a), [bh_, bl] = split(q.b), o = idx * 4; pd[o] = ah; pd[o + 1] = bh_; pd[o + 2] = q.t - tm; pd[o + 3] = q.sb === undefined ? -1e9 : q.sb; pl[o] = al; pl[o + 1] = bl;
      if (q.sb !== undefined) { if (!(q.sb >= -1 && q.sb < 16777216 && Number.isInteger(q.sb))) throw new Error('barrier tag out of range'); if (q.sb > maxSb) maxSb = q.sb; } idx++; } }
  /* per-row / per-column cell coordinates in double-float, plus bucket indices (computed in float64 so bucket choice is exact) */
  const ad = new Float32Array(gy * 4), bcd = new Float32Array(gx * 4), A = new Float64Array(gy), Bv = new Float64Array(gx);
  for (let j = 0; j < gy; j++) { const a = cellA(c, j); A[j] = a; const [h, l] = split(a); ad[j * 4] = h; ad[j * 4 + 1] = l; ad[j * 4 + 2] = Math.max(0, Math.min(c.bh - 1, Math.floor(a / C))); }
  for (let i = 0; i < gx; i++) { const b = cellB(c, i); Bv[i] = b; const [h, l] = split(b); bcd[i * 4] = h; bcd[i * 4 + 1] = l; bcd[i * 4 + 2] = Math.max(0, Math.min(c.bw - 1, Math.floor(b / C))); }
  let hasCb = 0, cbd = null; const cbArr = opts && opts.barr ? new Float64Array(gx * gy) : null;
  if (cbArr) { if (opts.barr.length > 24) throw new Error('too many barriers for GPU side masks'); hasCb = 1; cbd = new Float32Array(gx * gy * 4); for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) { const m = cellSide(c, A[j], Bv[i]); cbArr[j * gx + i] = m; cbd[(j * gx + i) * 4] = m; } }
  else if (P.some(q => q.sb !== undefined && q.sb !== -1)) hasCb = 0; /* reference semantics: no barrier => cb=-1, tagged picks other than -1 are skipped; handled by cb=-1 in the shader */
  const T = [], mk = (w, h, d) => { const t = K.tex(w, h, d); T.push(t); return t; };
  const tp = mk(pW, pH, pd), tl = mk(pW, pH, pl), tb = mk(c.bw, c.bh, bd), ta = mk(gy, 1, ad), tbc = mk(gx, 1, bcd), tcb = hasCb ? mk(gx, gy, cbd) : mk(1, 1, new Float32Array(4)), out = mk(gx, gy, null);
  try {
    if (!gp) gp = K.prog(FS);
    K.drawTo(out, gx, gy); gl.useProgram(gp.p);
    const bind = (u, t, unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(K.U(gp, u), unit); };
    bind('pT', tp, 0); bind('pL', tl, 1); bind('bT', tb, 2); bind('aT', ta, 3); bind('bcT', tbc, 4); bind('cbT', tcb, 5);
    gl.uniform1i(K.U(gp, 'pW'), pW); gl.uniform1i(K.U(gp, 'bw'), c.bw); gl.uniform1i(K.U(gp, 'bh'), c.bh); gl.uniform1i(K.U(gp, 'Rmax'), Math.max(3, c.maxR)); gl.uniform1i(K.U(gp, 'hasCb'), hasCb);
    gl.uniform1f(K.U(gp, 'maxd2'), maxd * maxd);
    /* bands of rows so no single draw call runs long enough to hit a GPU watchdog */
    const rowsPer = Math.max(1, Math.floor(40000 / gx));
    gl.enable(gl.SCISSOR_TEST);
    for (let r0 = 0; r0 < gy; r0 += rowsPer) { const h = Math.min(rowsPer, gy - r0); gl.uniform1i(K.U(gp, 'rowOff'), r0); gl.viewport(0, r0, gx, h); gl.scissor(0, r0, gx, h); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.finish(); }
    gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, gx, gy);
    const rb = new Float32Array(gx * gy * 4); gl.readPixels(0, 0, gx, gy, gl.RGBA, gl.FLOAT, rb);
    const err = gl.getError(); if (err !== gl.NO_ERROR) throw new Error('GL error ' + err);
    const v = new Float32Array(gx * gy).fill(NaN), md2 = maxd * maxd; let recheck = 0;
    for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
      const k = j * gx + i, o = k * 4, valid = rb[o + 1] === 1, best = rb[o + 2], R = rb[o + 3];
      let amb = false;
      if (valid) {
        if (Math.abs(best - md2) <= 1e-4 * md2 + 1e-6) amb = true; /* NaN decision too close to call in float32 */
        else if (best > md2) { v[k] = NaN; continue; }
        const x = 4 * Math.sqrt(best) / C, tol = 1e-4 + 1e-5 * x, lo = Math.ceil(x - tol) + 1, hi = Math.ceil(x + tol) + 1;
        if (lo !== hi && hi > R) amb = true; /* window size R2 too close to call */
      }
      if (amb) { recheck++; const t = cpuCell(c, j, i, cbArr ? cbArr[k] : undefined); if (t === t) v[k] = t; continue; }
      if (valid) v[k] = Math.fround(tm + rb[o]);
    }
    state.lastRecheck = recheck;
    return finish(v);
  } finally { for (const t of T) gl.deleteTexture(t); }
}

/* ---------- public API ---------- */
function grid(P, nIL, nXL, gx, gy, maxd, opts) {
  const eng = opts && opts.engine, t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  state.lastErr = null; state.lastRecheck = 0;
  let r;
  if (eng !== 'cpu' && gpuAvailable()) {
    try { r = gridGPU(P, nIL, nXL, gx, gy, maxd, opts); state.lastEngine = 'gpu'; }
    catch (e) { state.lastErr = String(e && e.message || e); r = null; }
  } else if (eng === 'gpu') state.lastErr = 'GPU not available';
  if (!r) { r = gridCPU(P, nIL, nXL, gx, gy, maxd, opts); state.lastEngine = 'cpu'; }
  state.lastMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return r;
}
SVEXT.idw = { grid, gpuAvailable, gridCPU, state, version: '1.0.0' };
})();
