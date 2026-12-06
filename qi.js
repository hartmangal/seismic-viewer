/* qi.js - AVO / quantitative interpretation module. Own code, no dependencies, no network. */
(function (root) {
'use strict';
const QI = { version: '0.6.0-phase', math: {}, io: {}, util: {} };

/* ---------- util ---------- */
QI.util.niceTicks = function (lo, hi, target) {
  target = target || 6;
  if (!(hi > lo)) { hi = lo + 1; }
  const span = hi - lo, raw = span / target, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p, step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  const t = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) t.push(+v.toFixed(12));
  return { ticks: t, step };
};
QI.util.fmt = function (v, step) {
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(1) : v.toFixed(Math.min(d, 6));
};
QI.util.extent = function (a, mask) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < a.length; i++) { const v = a[i]; if (v === v && isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  return lo <= hi ? [lo, hi] : [0, 1];
};
/* robust range: clip to [p, 100-p] percentiles of a sample, so outliers do not squash the plot */
QI.util.percentileRange = function (a, p) {
  const n = a.length, step = Math.max(1, Math.floor(n / 20000)), s = [];
  for (let i = 0; i < n; i += step) { const v = a[i]; if (v === v && isFinite(v)) s.push(v); }
  if (!s.length) return [0, 1];
  s.sort((x, y) => x - y);
  const q = f => s[Math.min(s.length - 1, Math.max(0, Math.round(f * (s.length - 1))))];
  return [q(p / 100), q(1 - p / 100)];
};
/* 2D histogram counts on a gx x gy grid over [x0,x1]x[y0,y1] */
QI.util.bin2d = function (x, y, x0, x1, y0, y1, gx, gy) {
  const c = new Uint32Array(gx * gy), sx = gx / (x1 - x0), sy = gy / (y1 - y0);
  for (let i = 0; i < x.length; i++) {
    const a = x[i], b = y[i];
    if (!(a >= x0 && a <= x1 && b >= y0 && b <= y1)) continue;
    const ix = Math.min(gx - 1, ((a - x0) * sx) | 0), iy = Math.min(gy - 1, ((b - y0) * sy) | 0);
    c[iy * gx + ix]++;
  }
  return c;
};
/* point in polygon (even-odd). poly = [[x,y],...] */
QI.util.pointInPoly = function (px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

/* ---------- io ---------- */
/* CSV/TSV/space-delimited with a header row. Returns {names:[], cols:{name:Float32Array}, n} ; non-numeric cells become NaN */
QI.io.parseTable = function (text) {
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim() && !l.trim().startsWith('#'));
  if (lines.length < 2) throw new Error('Need a header row and at least one data row');
  const delim = lines[0].includes('\t') ? '\t' : lines[0].includes(',') ? ',' : lines[0].includes(';') ? ';' : /\s+/;
  const split = l => l.trim().split(delim).map(s => s.trim().replace(/^"|"$/g, ''));
  const names = split(lines[0]), n = lines.length - 1, cols = {};
  names.forEach(nm => cols[nm] = new Float32Array(n));
  for (let r = 0; r < n; r++) { const p = split(lines[r + 1]); names.forEach((nm, c) => { const v = parseFloat(p[c]); cols[nm][r] = isFinite(v) ? v : NaN; }); }
  return { names, cols, n };
};

/* ---------- crossplot ---------- */
/* Class symbols are always drawn with a distinct SHAPE and listed in the legend with a name; color is secondary.
   Palette: Okabe-Ito (colorblind-safe). */
const OKABE = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#F0E442', '#000000'];
const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'cross', 'plus', 'invtriangle', 'star'];
QI.symbols = { OKABE, SHAPES };
function drawShape(ctx, shape, x, y, r) {
  ctx.beginPath();
  switch (shape) {
    case 'square': ctx.rect(x - r, y - r, 2 * r, 2 * r); break;
    case 'triangle': ctx.moveTo(x, y - r * 1.2); ctx.lineTo(x + r * 1.1, y + r * 0.9); ctx.lineTo(x - r * 1.1, y + r * 0.9); ctx.closePath(); break;
    case 'invtriangle': ctx.moveTo(x, y + r * 1.2); ctx.lineTo(x + r * 1.1, y - r * 0.9); ctx.lineTo(x - r * 1.1, y - r * 0.9); ctx.closePath(); break;
    case 'diamond': ctx.moveTo(x, y - r * 1.3); ctx.lineTo(x + r * 1.1, y); ctx.lineTo(x, y + r * 1.3); ctx.lineTo(x - r * 1.1, y); ctx.closePath(); break;
    case 'cross': ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); break;
    case 'plus': ctx.moveTo(x - r * 1.2, y); ctx.lineTo(x + r * 1.2, y); ctx.moveTo(x, y - r * 1.2); ctx.lineTo(x, y + r * 1.2); break;
    case 'star': for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.55 : r * 1.3; ctx[k ? 'lineTo' : 'moveTo'](x + rr * Math.cos(a), y + rr * Math.sin(a)); } ctx.closePath(); break;
    default: ctx.arc(x, y, r, 0, 2 * Math.PI);
  }
}
const lineShape = s => s === 'cross' || s === 'plus';
/* density palette: sequential, monotone in lightness (dark = few, light = many) so it also reads in grayscale. viridis-like anchors. */
const DENS = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];
function densColor(t) { t = Math.max(0, Math.min(1, t)) * (DENS.length - 1); const i = Math.min(DENS.length - 2, t | 0), f = t - i, a = DENS[i], b = DENS[i + 1]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; }

/* QI.Crossplot(canvas, opts). data: {x:Float32Array, y:Float32Array, cls?:Uint8Array|Int8Array, mask?:Uint8Array}
   opts: {xLabel,yLabel,title,classes:[{name,shape?,color?}],mode:'auto'|'points'|'density',maxPoints,xRange,yRange,invertX,invertY} */
QI.Crossplot = function (canvas, opts) {
  const self = this; opts = opts || {};
  self.canvas = canvas; self.opts = Object.assign({ mode: 'auto', maxPoints: 6000, clip: 0.5 }, opts);
  self.data = null; self.view = null;
  const M = { l: 62, r: 14, t: 40, b: 46 };
  self.margin = M;
  self.setData = function (d, o) { self.data = d; if (o) Object.assign(self.opts, o); self.resetView(); self.draw(); };
  self.resetView = function () {
    const d = self.data; if (!d) return; const o = self.opts;
    const xr = o.xRange || QI.util.percentileRange(d.x, o.clip), yr = o.yRange || QI.util.percentileRange(d.y, o.clip);
    const px = (xr[1] - xr[0]) * 0.04 || 1, py = (yr[1] - yr[0]) * 0.04 || 1;
    self.view = { x0: xr[0] - px, x1: xr[1] + px, y0: yr[0] - py, y1: yr[1] + py };
  };
  /* data <-> pixel */
  self.toPx = (x, y) => { const v = self.view, w = canvas.width - M.l - M.r, h = canvas.height - M.t - M.b; let fx = (x - v.x0) / (v.x1 - v.x0), fy = (y - v.y0) / (v.y1 - v.y0); if (self.opts.invertX) fx = 1 - fx; if (!self.opts.invertY) fy = 1 - fy; return [M.l + fx * w, M.t + fy * h]; };
  self.toData = (px, py) => { const v = self.view, w = canvas.width - M.l - M.r, h = canvas.height - M.t - M.b; let fx = (px - M.l) / w, fy = (py - M.t) / h; if (self.opts.invertX) fx = 1 - fx; if (!self.opts.invertY) fy = 1 - fy; return [v.x0 + fx * (v.x1 - v.x0), v.y0 + fy * (v.y1 - v.y0)]; };
  self.overlays = []; /* functions(ctx, self) drawn above points, used by later stages */
  self.draw = function () {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height, d = self.data, o = self.opts, v = self.view;
    ctx.save(); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    if (!d || !v) { ctx.fillStyle = '#333'; ctx.font = '14px sans-serif'; ctx.fillText('No data loaded', M.l + 10, M.t + 30); ctx.restore(); return; }
    const pw = W - M.l - M.r, ph = H - M.t - M.b;
    const n = d.x.length, mode = o.mode === 'auto' ? (n > o.maxPoints && !d.cls ? 'density' : 'points') : o.mode;
    ctx.save(); ctx.beginPath(); ctx.rect(M.l, M.t, pw, ph); ctx.clip();
    if (mode === 'density') {
      const gx = Math.max(10, pw >> 2), gy = Math.max(10, ph >> 2);
      const c = QI.util.bin2d(d.x, d.y, v.x0, v.x1, v.y0, v.y1, gx, gy);
      let mx = 1; for (let i = 0; i < c.length; i++) if (c[i] > mx) mx = c[i];
      const img = ctx.createImageData(gx, gy);
      for (let iy = 0; iy < gy; iy++) for (let ix = 0; ix < gx; ix++) {
        const cnt = c[iy * gx + ix]; const fx = o.invertX ? gx - 1 - ix : ix, fy = o.invertY ? iy : gy - 1 - iy; const k = (fy * gx + fx) * 4;
        if (cnt === 0) { img.data[k + 3] = 0; continue; }
        const col = densColor(Math.log1p(cnt) / Math.log1p(mx)); img.data[k] = col[0]; img.data[k + 1] = col[1]; img.data[k + 2] = col[2]; img.data[k + 3] = 255;
      }
      const tmp = document.createElement('canvas'); tmp.width = gx; tmp.height = gy; tmp.getContext('2d').putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(tmp, M.l, M.t, pw, ph);
      self._mode = 'density'; self._dmax = mx;
    } else {
      const step = Math.max(1, Math.ceil(n / (o.maxPoints * 4)));
      const classes = o.classes || [{ name: 'samples' }];
      ctx.lineWidth = 1.4;
      for (let pass = 0; pass < 2; pass++) { /* pass 0: unselected (dim), pass 1: selected (emphasised) */
        for (let i = 0; i < n; i += step) {
          const sel = d.mask ? d.mask[i] === 1 : false; if ((pass === 1) !== sel && d.mask) continue; if (!d.mask && pass === 1) break;
          const a = d.x[i], b = d.y[i]; if (!(a >= v.x0 && a <= v.x1 && b >= v.y0 && b <= v.y1)) continue;
          const ci = d.cls ? d.cls[i] % classes.length : 0, cl = classes[ci];
          const shape = cl.shape || SHAPES[ci % SHAPES.length], col = cl.color || OKABE[ci % OKABE.length];
          const p = self.toPx(a, b), r = pass === 1 ? 4 : 2.8;
          ctx.globalAlpha = d.mask && pass === 0 ? 0.35 : 0.8; ctx.fillStyle = col; ctx.strokeStyle = col;
          drawShape(ctx, shape, p[0], p[1], r); if (lineShape(shape)) ctx.stroke(); else { ctx.fill(); if (pass === 1) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.stroke(); ctx.lineWidth = 1.4; } }
        }
      }
      ctx.globalAlpha = 1; self._mode = 'points';
    }
    for (const f of self.overlays) f(ctx, self);
    ctx.restore();
    /* axes */
    ctx.strokeStyle = '#222'; ctx.fillStyle = '#222'; ctx.lineWidth = 1; ctx.font = '12px sans-serif';
    ctx.strokeRect(M.l + 0.5, M.t + 0.5, pw, ph);
    const tx = QI.util.niceTicks(v.x0, v.x1, Math.max(3, pw / 80)), ty = QI.util.niceTicks(v.y0, v.y1, Math.max(3, ph / 50));
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const t of tx.ticks) { const p = self.toPx(t, v.y0)[0]; ctx.beginPath(); ctx.moveTo(p, M.t + ph); ctx.lineTo(p, M.t + ph + 4); ctx.stroke(); ctx.fillText(QI.util.fmt(t, tx.step), p, M.t + ph + 6); }
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const t of ty.ticks) { const p = self.toPx(v.x0, t)[1]; ctx.beginPath(); ctx.moveTo(M.l - 4, p); ctx.lineTo(M.l, p); ctx.stroke(); ctx.fillText(QI.util.fmt(t, ty.step), M.l - 7, p); }
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.font = '13px sans-serif';
    ctx.fillText(o.xLabel || 'X', M.l + pw / 2, H - 6);
    ctx.save(); ctx.translate(14, M.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(o.yLabel || 'Y', 0, 0); ctx.restore();
    ctx.textAlign = 'left'; ctx.font = 'bold 13px sans-serif'; ctx.fillText((o.title || '') + (o.synthetic ? '  [SYNTHETIC DATA]' : ''), M.l, 16);
    /* legend: symbol + name + count */
    if (self._mode === 'points' && (o.classes || d.cls)) {
      const classes = o.classes || [], cnt = new Array(classes.length).fill(0);
      if (d.cls) for (let i = 0; i < n; i++) cnt[d.cls[i] % classes.length]++;
      ctx.font = '12px sans-serif'; let y = M.t + 8;
      const lw = Math.max(...classes.map(c => ctx.measureText(c.name + ' (' + 99999 + ')').width)) + 30;
      ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.fillRect(W - M.r - lw - 4, M.t + 2, lw, classes.length * 18 + 6);
      classes.forEach((c, i) => { const shape = c.shape || SHAPES[i % SHAPES.length], col = c.color || OKABE[i % OKABE.length]; ctx.fillStyle = col; ctx.strokeStyle = col; drawShape(ctx, shape, W - M.r - lw + 8, y + 7, 4); if (lineShape(shape)) ctx.stroke(); else ctx.fill(); ctx.fillStyle = '#222'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(c.name + (d.cls ? ' (' + cnt[i] + ')' : ''), W - M.r - lw + 18, y + 7); y += 18; });
    } else if (self._mode === 'density') {
      ctx.fillStyle = '#222'; ctx.font = '11px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left'; ctx.fillText('Density view: dark = few samples, light = many (log scale, max ' + self._dmax + ' per cell)', M.l, 32);
    }
    ctx.restore();
  };
  self.exportPNG = () => canvas.toDataURL('image/png');
  /* wheel zoom + drag pan */
  let drag = null;
  canvas.addEventListener('wheel', e => { if (!self.view) return; e.preventDefault(); const r = canvas.getBoundingClientRect(), sx = canvas.width / r.width; const p = self.toData((e.clientX - r.left) * sx, (e.clientY - r.top) * sx), f = e.deltaY > 0 ? 1.15 : 1 / 1.15, v = self.view; v.x0 = p[0] + (v.x0 - p[0]) * f; v.x1 = p[0] + (v.x1 - p[0]) * f; v.y0 = p[1] + (v.y0 - p[1]) * f; v.y1 = p[1] + (v.y1 - p[1]) * f; self.draw(); }, { passive: false });
  canvas.addEventListener('dblclick', () => { if (self.tool) return; self.resetView(); self.draw(); });
  canvas.addEventListener('mousedown', e => { if (self.tool || !self.view) return; drag = { x: e.clientX, y: e.clientY, v: Object.assign({}, self.view) }; });
  window.addEventListener('mouseup', () => { drag = null; });
  window.addEventListener('mousemove', e => { if (!drag) return; const r = canvas.getBoundingClientRect(), sx = canvas.width / r.width, v = drag.v; const a = self.toData(0, 0), b = self.toData(canvas.width, canvas.height); const dx = (e.clientX - drag.x) * sx / canvas.width * (b[0] - a[0]), dy = (e.clientY - drag.y) * sx / canvas.height * (b[1] - a[1]); self.view = { x0: v.x0 - dx, x1: v.x1 - dx, y0: v.y0 - dy, y1: v.y1 - dy }; self.draw(); });
};

/* ---------- stage 2: polygon selection and back-projection ---------- */
/* Mask of samples inside ANY of the polygons (union). x,y data arrays; polys = [[[x,y],...],...]. Returns {mask:Uint8Array, count}. */
QI.selectByPolygons = function (x, y, polys, prev) {
  const n = x.length, mask = new Uint8Array(n); let count = 0;
  const bb = polys.map(p => { let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (const q of p) { if (q[0] < a) a = q[0]; if (q[0] > b) b = q[0]; if (q[1] < c) c = q[1]; if (q[1] > d) d = q[1]; } return [a, b, c, d]; });
  for (let i = 0; i < n; i++) {
    const px = x[i], py = y[i]; if (!(px === px && py === py)) continue;
    for (let k = 0; k < polys.length; k++) { const B = bb[k]; if (px < B[0] || px > B[1] || py < B[2] || py > B[3]) continue; if (polys[k].length >= 3 && QI.util.pointInPoly(px, py, polys[k])) { mask[i] = 1; count++; break; } }
  }
  return { mask, count };
};
/* Section-side selection: rectangle in (trace, sample) space over a trace-major array (index = trace*ns + sample). */
QI.maskFromRect = function (nx, ns, t0, t1, s0, s1) {
  const mask = new Uint8Array(nx * ns); let count = 0;
  const ta = Math.min(t0, t1), tb = Math.max(t0, t1), sa = Math.min(s0, s1), sb = Math.max(s0, s1);
  t0 = Math.max(0, ta | 0); t1 = Math.min(nx - 1, tb | 0); s0 = Math.max(0, sa | 0); s1 = Math.min(ns - 1, sb | 0);
  for (let t = t0; t <= t1; t++) for (let s = s0; s <= s1; s++) { mask[t * ns + s] = 1; count++; }
  return { mask, count };
};
/* Combine masks: op 'and' | 'or' | 'not' (a AND NOT b) */
QI.maskOp = function (a, b, op) { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = op === 'and' ? a[i] & b[i] : op === 'or' ? a[i] | b[i] : a[i] & (b[i] ^ 1); return o; };
/* Draw a mask over a seismic section canvas. Selected samples get an RGBA overlay with a checker hatch (shape cue, not only colour).
   target: canvas context; the section occupies rect {x,y,w,h} on it, nx traces across, ns samples down. */
QI.drawMaskOnSection = function (ctx, mask, nx, ns, rect, opts) {
  opts = opts || {}; const gx = Math.min(nx, Math.max(1, rect.w | 0)), gy = Math.min(ns, Math.max(1, rect.h | 0));
  const img = ctx.createImageData(gx, gy), col = opts.color || [213, 94, 0];
  for (let j = 0; j < gy; j++) {
    const s0 = Math.floor(j * ns / gy), s1 = Math.max(s0 + 1, Math.floor((j + 1) * ns / gy));
    for (let i = 0; i < gx; i++) {
      const t0 = Math.floor(i * nx / gx), t1 = Math.max(t0 + 1, Math.floor((i + 1) * nx / gx)); let hit = 0;
      for (let t = t0; t < t1 && !hit; t++) for (let s = s0; s < s1; s++) if (mask[t * ns + s]) { hit = 1; break; }
      if (!hit) continue; const k = (j * gx + i) * 4, hatch = ((i + j) & 3) < 2;
      img.data[k] = hatch ? 0 : col[0]; img.data[k + 1] = hatch ? 0 : col[1]; img.data[k + 2] = hatch ? 0 : col[2]; img.data[k + 3] = hatch ? 200 : 150;
    }
  }
  const tmp = (typeof document !== 'undefined') ? document.createElement('canvas') : null; tmp.width = gx; tmp.height = gy; tmp.getContext('2d').putImageData(img, 0, 0);
  const sm = ctx.imageSmoothingEnabled; ctx.imageSmoothingEnabled = false; ctx.drawImage(tmp, rect.x, rect.y, rect.w, rect.h); ctx.imageSmoothingEnabled = sm;
};
/* Map-view version: mask over a grid nIl x nXl (index il*nXl+xl). Same hatch style. */
QI.drawMaskOnMap = function (ctx, mask, nIl, nXl, rect, opts) { return QI.drawMaskOnSection(ctx, mask, nIl, nXl, rect, opts); };

/* Interactive polygon tool on a Crossplot. Click = add vertex, double-click or Enter = close, Esc = cancel last open polygon,
   Backspace = remove last vertex. Shift-click-close adds to existing selection (union); plain close replaces it. */
QI.Crossplot.prototype = QI.Crossplot.prototype || {};
QI.attachPolygonTool = function (xp, onSelect) {
  const cv = xp.canvas, st = { polys: [], open: [], active: false, onSelect };
  xp.poly = st;
  xp.overlays.push(function (ctx) {
    const draw = (pts, closed) => { if (!pts.length) return; ctx.beginPath(); pts.forEach((p, i) => { const q = xp.toPx(p[0], p[1]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); if (closed) ctx.closePath(); ctx.lineWidth = 2.2; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.lineWidth = 1.2; ctx.strokeStyle = '#000'; ctx.setLineDash(closed ? [] : [5, 3]); ctx.stroke(); ctx.setLineDash([]); pts.forEach(p => { const q = xp.toPx(p[0], p[1]); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.fillRect(q[0] - 3, q[1] - 3, 6, 6); ctx.strokeRect(q[0] - 3, q[1] - 3, 6, 6); }); };
    st.polys.forEach(p => draw(p, true)); draw(st.open, false);
  });
  const px = e => { const r = cv.getBoundingClientRect(), s = cv.width / r.width; return xp.toData((e.clientX - r.left) * s, (e.clientY - r.top) * s); };
  const finish = (add) => {
    if (st.open.length < 3) return; const polys = add ? st.polys.concat([st.open]) : [st.open]; st.polys = polys; st.open = [];
    const r = QI.selectByPolygons(xp.data.x, xp.data.y, polys); xp.data.mask = r.mask; xp.draw(); if (st.onSelect) st.onSelect(r.mask, r.count, polys);
  };
  st.setActive = on => { st.active = on; xp.tool = on ? 'polygon' : null; cv.style.cursor = on ? 'crosshair' : ''; if (!on) { st.open = []; xp.draw(); } };
  st.clear = () => { st.polys = []; st.open = []; if (xp.data) xp.data.mask = null; xp.draw(); if (st.onSelect) st.onSelect(null, 0, []); };
  st.setMask = m => { xp.data.mask = m; xp.draw(); };
  cv.addEventListener('click', e => { if (!st.active) return; if (e.detail > 1) return; st.open.push(px(e)); st._shift = e.shiftKey; xp.draw(); });
  cv.addEventListener('dblclick', e => { if (!st.active) return; st.open.pop(); finish(e.shiftKey || st._shift); });
  cv.tabIndex = 0;
  cv.addEventListener('keydown', e => { if (!st.active) return; if (e.key === 'Enter') finish(e.shiftKey); else if (e.key === 'Escape') { st.open = []; xp.draw(); } else if (e.key === 'Backspace') { st.open.pop(); xp.draw(); e.preventDefault(); } });
  st.finish = finish; /* for tests */
  return st;
};

/* ---------- stage 3: AVO math, intercept/gradient fit, class zones ---------- */
const D2R = Math.PI / 180;
/* Exact planar Zoeppritz P-P reflection coefficient (Aki & Richards form, 4x4 real system, pre-critical angles only).
   Layer 1 on top, incidence angle thetaDeg in layer 1. Velocities in any consistent unit, density any unit. Returns NaN past a critical angle. */
QI.math.zoeppritzRpp = function (vp1, vs1, r1, vp2, vs2, r2, thetaDeg) {
  const t1 = thetaDeg * D2R, p = Math.sin(t1) / vp1, s2 = p * vp2, f1 = p * vs1, f2 = p * vs2;
  if (s2 >= 1 || f1 >= 1 || f2 >= 1) return NaN;
  const c1 = Math.cos(t1), t2 = Math.asin(s2), c2 = Math.cos(t2), ph1 = Math.asin(f1), ph2 = Math.asin(f2), cp1 = Math.cos(ph1), cp2 = Math.cos(ph2);
  const s1 = Math.sin(t1), sp1 = f1, sp2 = f2;
  const M = [[-s1, -cp1, s2, cp2], [c1, -sp1, c2, -sp2],
    [2 * r1 * vs1 * sp1 * c1, r1 * vs1 * (1 - 2 * sp1 * sp1), 2 * r2 * vs2 * sp2 * c2, r2 * vs2 * (1 - 2 * sp2 * sp2)],
    [-r1 * vp1 * (1 - 2 * sp1 * sp1), r1 * vs1 * 2 * sp1 * cp1, r2 * vp2 * (1 - 2 * sp2 * sp2), -r2 * vs2 * 2 * sp2 * cp2]];
  const b = [s1, c1, 2 * r1 * vs1 * sp1 * c1, r1 * vp1 * (1 - 2 * sp1 * sp1)];
  /* Gaussian elimination, partial pivoting */
  const n = 4, A = M.map((row, i) => row.concat([b[i]]));
  for (let i = 0; i < n; i++) { let m = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[m][i])) m = k; if (Math.abs(A[m][i]) < 1e-14) return NaN; [A[i], A[m]] = [A[m], A[i]]; for (let k = i + 1; k < n; k++) { const f = A[k][i] / A[i][i]; for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j]; } }
  const x = [0, 0, 0, 0]; for (let i = n - 1; i >= 0; i--) { let s = A[i][n]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
  return x[0];
};
/* Shuey two-term intercept/gradient from a two-layer model (Shuey 1985). Returns {A,B}. */
QI.math.shueyAB = function (vp1, vs1, r1, vp2, vs2, r2) {
  const vp = (vp1 + vp2) / 2, vs = (vs1 + vs2) / 2, rho = (r1 + r2) / 2, dvp = (vp2 - vp1) / vp, dvs = (vs2 - vs1) / vs, dr = (r2 - r1) / rho, k = (vs / vp) * (vs / vp);
  return { A: 0.5 * (dvp + dr), B: 0.5 * dvp - 2 * k * (dr + 2 * dvs) };
};
/* Per-sample least squares R(theta) = A + B sin^2(theta) over angle stacks.
   stacks: array of Float32Array (same length), angles: degrees (same order, >=2 distinct). NaN samples propagate NaN.
   Returns {A,B,rms (RMS residual per sample), nAngles, sigmaA, sigmaB (per-unit-noise std factors)}. */
QI.math.fitAB = function (stacks, angles) {
  const m = stacks.length; if (m < 2 || angles.length !== m) throw new Error('Need at least 2 angle stacks and one angle per stack');
  const s2 = angles.map(a => { const s = Math.sin(a * D2R); return s * s; });
  let Sx = 0, Sxx = 0; for (const x of s2) { Sx += x; Sxx += x * x; }
  const det = m * Sxx - Sx * Sx; if (det < 1e-12) throw new Error('Angles must not all be equal');
  const n = stacks[0].length, A = new Float32Array(n), B = new Float32Array(n), rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let Sy = 0, Sxy = 0, bad = false;
    for (let k = 0; k < m; k++) { const y = stacks[k][i]; if (!(y === y)) { bad = true; break; } Sy += y; Sxy += s2[k] * y; }
    if (bad) { A[i] = B[i] = rms[i] = NaN; continue; }
    const b = (m * Sxy - Sx * Sy) / det, a = (Sy - b * Sx) / m; A[i] = a; B[i] = b;
    let ss = 0; for (let k = 0; k < m; k++) { const e = stacks[k][i] - (a + b * s2[k]); ss += e * e; } rms[i] = Math.sqrt(ss / m);
  }
  return { A, B, rms, nAngles: m, sigmaA: Math.sqrt(Sxx / det), sigmaB: Math.sqrt(m / det) };
};
/* Derived attributes (all algebra on A,B; assumptions stated):
   product A*B ; sum A+B (proportional to Poisson-ratio contrast, Verm-Hilterman style) ;
   pseudo shear reflectivity Rs=(A-B)/2 (assumes Vp/Vs = 2) ; fluid factor dF = A - 1.16*(Vs/Vp)*Rs with Vs/Vp=0.5 (Smith & Gidlow 1987 form with the mudrock constant 1.16, Castagna et al. 1985). */
QI.math.abAttributes = function (A, B) {
  const n = A.length, prod = new Float32Array(n), sum = new Float32Array(n), rs = new Float32Array(n), ff = new Float32Array(n), mag = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = A[i], b = B[i]; prod[i] = a * b; sum[i] = a + b; rs[i] = (a - b) / 2; ff[i] = a - 1.16 * 0.5 * rs[i]; mag[i] = Math.hypot(a, b); }
  return { product: prod, sum, rs, fluidFactor: ff, magnitude: mag };
};
/* AVO classes in A-B space. Convention (Rutherford & Williams 1989, extended by Castagna et al. 1998), top of a gas sand under shale:
   I: A > +eps (high impedance sand, B usually negative); IIp: 0 < A <= eps and B < 0 (positive small intercept, polarity flips with offset);
   II: -eps <= A <= 0 (near-zero intercept) ; III: A < -eps and B < 0 ; IV: A < -eps and B > 0.
   eps (near-zero band) is a user setting, default 0.02, NOT a universal constant. Returns class code: 1=I, 2=IIp, 3=II, 4=III, 5=IV, 0=none (NaN, or A>eps with B>=0 is still I). */
QI.math.AVO_CLASSES = ['Unclassified', 'Class I', 'Class IIp', 'Class II', 'Class III', 'Class IV'];
QI.math.classifyAB = function (a, b, eps) {
  eps = eps == null ? 0.02 : eps;
  if (!(a === a && b === b)) return 0;
  if (a > eps) return 1;
  if (a > 0) return b < 0 ? 2 : 3;
  if (a >= -eps) return 3;
  return b < 0 ? 4 : 5;
};
QI.math.classifyArray = function (A, B, eps) { const c = new Uint8Array(A.length); for (let i = 0; i < A.length; i++) c[i] = QI.math.classifyAB(A[i], B[i], eps); return c; };
/* Crossplot overlay for A-B plots: zero axes, near-zero A band, class labels in their zones, optional background trend B = m*A + c. */
QI.abOverlay = function (xp, opts) {
  opts = opts || {}; const eps = opts.eps == null ? 0.02 : opts.eps;
  return function (ctx) {
    const v = xp.view, a = xp.toPx(v.x0, 0), b = xp.toPx(v.x1, 0), c = xp.toPx(0, v.y0), d = xp.toPx(0, v.y1);
    ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = '#555'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.stroke();
    const e1 = xp.toPx(-eps, v.y0), e2 = xp.toPx(eps, v.y1); ctx.strokeStyle = '#999'; ctx.strokeRect(Math.min(e1[0], e2[0]), Math.min(e1[1], e2[1]), Math.abs(e2[0] - e1[0]), Math.abs(e2[1] - e1[1]));
    ctx.setLineDash([]);
    if (opts.trend) { const y0 = opts.trend.m * v.x0 + opts.trend.c, y1 = opts.trend.m * v.x1 + opts.trend.c, p = xp.toPx(v.x0, y0), q = xp.toPx(v.x1, y1); ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); }
    ctx.fillStyle = '#333'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
    const lab = (t, x, y) => { const p = xp.toPx(x, y); ctx.fillText(t, p[0], p[1]); };
    const xr = v.x1 - v.x0, yr = v.y1 - v.y0;
    lab('I', Math.max(eps * 2.5, v.x1 - xr * 0.1), v.y0 + yr * 0.08); lab('III', v.x0 + xr * 0.1, v.y0 + yr * 0.08); lab('IV', v.x0 + xr * 0.1, v.y1 - yr * 0.08); lab('II / IIp', 0, v.y0 + yr * 0.04);
    ctx.restore();
  };
};
/* Least-squares line B = m*A + c on masked samples (mask optional); returns {m,c,n,r2}. This is the "background trend": pick brine/shale samples with a polygon first. */
QI.math.fitTrend = function (A, B, mask) {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < A.length; i++) { if (mask && !mask[i]) continue; const x = A[i], y = B[i]; if (!(x === x && y === y)) continue; n++; sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; }
  if (n < 2) return null; const d = n * sxx - sx * sx; if (Math.abs(d) < 1e-30) return null;
  const m = (n * sxy - sx * sy) / d, c = (sy - m * sx) / n, ssTot = syy - sy * sy / n, ssRes = syy - c * sy - m * sxy;
  return { m, c, n, r2: ssTot > 0 ? 1 - ssRes / ssTot : NaN };
};
/* Distance of each sample from the trend, signed (positive = above the line): the "deviation from background" fluid indicator. */
QI.math.trendDeviation = function (A, B, t) { const o = new Float32Array(A.length), k = 1 / Math.sqrt(1 + t.m * t.m); for (let i = 0; i < A.length; i++) o[i] = (B[i] - (t.m * A[i] + t.c)) * k; return o; };

/* ---------- stage 4: rock physics (units: velocity m/s, density g/cc, moduli GPa, T in deg C, P in MPa) ---------- */
const RP = QI.math.rp = {};
/* elastic moduli <-> velocities */
RP.moduli = (vp, vs, rho) => { const mu = rho * vs * vs / 1e6; return { mu, K: rho * vp * vp / 1e6 - 4 / 3 * mu }; };
RP.velocities = (K, mu, rho) => ({ vp: Math.sqrt((K + 4 / 3 * mu) * 1e6 / rho), vs: Math.sqrt(mu * 1e6 / rho) });
/* log attributes from Vp, Vs, rho (arrays or numbers): AI, SI, Vp/Vs, Poisson ratio, Goodway lambda-rho and mu-rho (GPa*g/cc units: (AI^2-2SI^2) and SI^2, in (m/s*g/cc)^2 * 1e-6 */
RP.logAttributes = function (vp, vs, rho) {
  const n = vp.length, o = { AI: new Float32Array(n), SI: new Float32Array(n), vpvs: new Float32Array(n), poisson: new Float32Array(n), lambdaRho: new Float32Array(n), muRho: new Float32Array(n) };
  for (let i = 0; i < n; i++) { const p = vp[i], s = vs[i], r = rho[i], ai = p * r, si = s * r; o.AI[i] = ai; o.SI[i] = si; o.vpvs[i] = p / s; o.poisson[i] = (p * p - 2 * s * s) / (2 * (p * p - s * s)); o.lambdaRho[i] = (ai * ai - 2 * si * si) / 1e6; o.muRho[i] = si * si / 1e6; }
  return o;
};
/* sonic transit time to velocity: us/ft -> m/s and us/m -> m/s */
RP.dtToVel = (dt, unit) => unit === 'us/m' ? 1e6 / dt : 304800 / dt;
/* bounds / averages. fractions must sum to 1; values in same unit. */
RP.voigt = (f, m) => f.reduce((s, x, i) => s + x * m[i], 0);
RP.reuss = (f, m) => { let s = 0; for (let i = 0; i < f.length; i++) { if (f[i] > 0 && m[i] === 0) return 0; s += f[i] / m[i]; } return 1 / s; };
RP.hill = (f, m) => (RP.voigt(f, m) + RP.reuss(f, m)) / 2;
/* Typical literature values for common minerals (Mavko, Mukerji, Dvorkin, Rock Physics Handbook, Appendix; averages, editable, NOT a substitute for site data):
   K, mu in GPa, rho in g/cc. */
RP.minerals = { quartz: { K: 36.6, mu: 45, rho: 2.65 }, calcite: { K: 70.8, mu: 30.3, rho: 2.71 }, dolomite: { K: 94.9, mu: 45, rho: 2.87 }, clay: { K: 21, mu: 7, rho: 2.6 } };
RP.mixMinerals = function (fracs) { const names = Object.keys(fracs), f = names.map(n => fracs[n]), sum = f.reduce((a, b) => a + b, 0); if (Math.abs(sum - 1) > 1e-6) throw new Error('Mineral fractions must sum to 1 (got ' + sum + ')'); const K = names.map(n => RP.minerals[n].K), mu = names.map(n => RP.minerals[n].mu), r = names.map(n => RP.minerals[n].rho); return { K: RP.hill(f, K), mu: RP.hill(f, mu), rho: RP.voigt(f, r) }; };
/* Batzle & Wang (1992), Geophysics 57(11):1396-1408. */
const BW_W = [[1402.85, 1.524, 3.437e-3, -1.197e-5], [4.871, -0.0111, 1.739e-4, -1.628e-6], [-0.04783, 2.747e-4, -2.135e-6, 1.237e-8], [1.487e-4, -6.503e-7, -1.455e-8, 1.327e-10], [-2.197e-7, 7.987e-10, 5.230e-11, -4.614e-13]];
RP.brine = function (T, P, S) { /* S = NaCl weight fraction (ppm/1e6). Valid to about 100 C, 100 MPa, S <= 0.32 */
  let vw = 0; for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) vw += BW_W[i][j] * Math.pow(T, i) * Math.pow(P, j);
  const rw = 1 + 1e-6 * (-80 * T - 3.3 * T * T + 0.00175 * T ** 3 + 489 * P - 2 * T * P + 0.016 * T * T * P - 1.3e-5 * T ** 3 * P - 0.333 * P * P - 0.002 * T * P * P);
  const rho = rw + S * (0.668 + 0.44 * S + 1e-6 * (300 * P - 2400 * P * S + T * (80 + 3 * T - 3300 * S - 13 * P + 47 * P * S)));
  const vp = vw + S * (1170 - 9.6 * T + 0.055 * T * T - 8.5e-5 * T ** 3 + 2.6 * P - 0.0029 * T * P - 0.0476 * P * P) + Math.pow(S, 1.5) * (780 - 10 * P + 0.16 * P * P) - 1820 * S * S;
  return { rho, vp, K: rho * vp * vp / 1e6 };
};
RP.deadOil = function (T, P, api) {
  const r0 = 141.5 / (api + 131.5), rp = r0 + (0.00277 * P - 1.71e-7 * P ** 3) * (r0 - 1.15) ** 2 + 3.49e-4 * P;
  const rho = rp / (0.972 + 3.81e-4 * Math.pow(T + 17.78, 1.175));
  const vp = 2096 * Math.sqrt(r0 / (2.6 - r0)) - 3.7 * T + 4.64 * P + 0.0115 * (4.12 * Math.sqrt(1.08 / r0 - 1) - 1) * T * P;
  return { rho, vp, K: rho * vp * vp / 1e6 };
};
RP.gas = function (T, P, G) { /* G = gas gravity (density relative to air, e.g. 0.6). Hydrocarbon gas, valid away from Tpr,Ppr both near 1 */
  const Tk = T + 273.15, Tpr = Tk / (94.72 + 170.75 * G), Ppr = P / (4.892 - 0.4048 * G);
  const m = 0.45 + 8 * (0.56 - 1 / Tpr) ** 2, E = 0.109 * (3.85 - Tpr) ** 2 * Math.exp(-m * Math.pow(Ppr, 1.2) / Tpr);
  const Z = (0.03 + 0.00527 * (3.5 - Tpr) ** 3) * Ppr + (0.642 * Tpr - 0.007 * Tpr ** 4 - 0.52) + E;
  const dZ = 0.03 + 0.00527 * (3.5 - Tpr) ** 3 + E * (-1.2 * m * Math.pow(Ppr, 0.2) / Tpr);
  const rho = 28.8 * G * P / (Z * 8.31441 * Tk), g0 = 0.85 + 5.6 / (Ppr + 2) + 27.1 / (Ppr + 3.5) ** 2 - 8.7 * Math.exp(-0.65 * (Ppr + 1));
  const K = P * g0 / (1 - Ppr / Z * dZ) / 1000; /* GPa */
  return { rho, K, vp: Math.sqrt(K * 1e6 / rho), Z, Tpr, Ppr };
};
/* fluid mixing: Wood (Reuss, uniform mixing) or Brie et al. 1995 (patchy-ish, exponent e, default 3). fluids: [{S,K,rho}], saturations sum to 1.
   Brie only supports brine+gas style pairs: liquid = Reuss of non-gas phases, gas = last phase. */
RP.mixFluids = function (fl, method, e) {
  const sum = fl.reduce((a, f) => a + f.S, 0); if (Math.abs(sum - 1) > 1e-6) throw new Error('Saturations must sum to 1');
  const rho = fl.reduce((a, f) => a + f.S * f.rho, 0);
  if (method === 'brie') { const g = fl[fl.length - 1], liq = fl.slice(0, -1), sl = 1 - g.S; const Kl = sl > 0 ? 1 / liq.reduce((a, f) => a + (f.S / sl) / f.K, 0) : 0; const ee = e == null ? 3 : e; return { K: (Kl - g.K) * Math.pow(1 - g.S, ee) + g.K, rho }; }
  return { K: 1 / fl.reduce((a, f) => a + f.S / f.K, 0), rho };
};
/* Gassmann (1951): saturated bulk modulus from dry frame. Kdry, Kmin, Kfl in GPa, phi fraction. Shear modulus is unchanged. */
RP.gassmannKsat = (Kdry, Kmin, Kfl, phi) => Kdry + Math.pow(1 - Kdry / Kmin, 2) / (phi / Kfl + (1 - phi) / Kmin - Kdry / (Kmin * Kmin));
/* Fluid substitution from state 1 to 2 without needing Kdry (Gassmann form, Smith et al. 2003 / Mavko et al.). Returns {vp,vs,rho,K,mu} or null if inputs are unphysical (Ksat >= Kmin, phi <= 0 etc). */
RP.fluidSubstitute = function (p) {
  const { vp, vs, rho, phi, Kmin, fl1, fl2 } = p, m = RP.moduli(vp, vs, rho);
  if (!(phi > 0 && phi < 1) || !(m.K > 0) || m.K >= Kmin) return null;
  const a = m.K / (Kmin - m.K) - fl1.K / (phi * (Kmin - fl1.K)) + fl2.K / (phi * (Kmin - fl2.K)); /* = Ksat2/(Kmin-Ksat2) */
  const K2 = Kmin * a / (1 + a), rho2 = rho + phi * (fl2.rho - fl1.rho); if (!(K2 > 0) || K2 >= Kmin) return null;
  const v = RP.velocities(K2, m.mu, rho2); return { vp: v.vp, vs: v.vs, rho: rho2, K: K2, mu: m.mu };
};
/* Dry-frame moduli from a saturated state (inverse Gassmann), GPa. */
RP.dryFrameK = (Ksat, Kmin, Kfl, phi) => { const a = Ksat / (Kmin - Ksat) - Kfl / (phi * (Kmin - Kfl)); return Kmin * a / (1 + a) * 1; };
/* Rock physics template (illustrative): modified Voigt dry frame (Nur et al. critical porosity model): Kdry = Kmin(1 - phi/phic), mudry = mumin(1 - phi/phic),
   then Gassmann with a chosen fluid. Returns curves of AI, Vp/Vs, Vp, Vs, rho vs phi. phic ~ 0.4 for clean sandstone (a typical literature value, calibrate to data). */
RP.template = function (o) {
  const phic = o.phic || 0.4, min = o.mineral, out = { phi: [], AI: [], vpvs: [], vp: [], vs: [], rho: [] };
  for (let phi = o.phiMin || 0.02; phi <= (o.phiMax || 0.36) + 1e-9; phi += o.dphi || 0.02) {
    const Kdry = min.K * (1 - phi / phic), mu = min.mu * (1 - phi / phic), Ks = RP.gassmannKsat(Kdry, min.K, o.fluid.K, phi), rho = (1 - phi) * min.rho + phi * o.fluid.rho, v = RP.velocities(Ks, mu, rho);
    out.phi.push(phi); out.AI.push(v.vp * rho); out.vpvs.push(v.vp / v.vs); out.vp.push(v.vp); out.vs.push(v.vs); out.rho.push(rho);
  }
  return out;
};
/* Overlay: draw template curves on an AI (x) vs Vp/Vs (y) crossplot. Each curve has a name, symbol and dash pattern (not colour only). curves=[{name,x:[],y:[],shape,dash}] */
QI.templateOverlay = function (xp, curves) {
  return function (ctx) {
    curves.forEach((c, k) => { const col = QI.symbols.OKABE[(k + 3) % 8], dash = c.dash || [[], [6, 3], [2, 3], [10, 3, 2, 3]][k % 4];
      ctx.save(); ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.setLineDash(dash); ctx.beginPath(); c.x.forEach((x, i) => { const p = xp.toPx(x, c.y[i]); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = col; ctx.strokeStyle = '#000'; ctx.lineWidth = 1; c.x.forEach((x, i) => { const p = xp.toPx(x, c.y[i]); drawShape(ctx, c.shape || SHAPES[k % SHAPES.length], p[0], p[1], 3); ctx.fill(); });
      ctx.restore(); });
    const M = xp.margin, x0 = xp.canvas.width - M.r - 138, y0 = xp.canvas.height - M.b - curves.length * 18 - 8;
    ctx.save(); ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(x0, y0, 134, curves.length * 18 + 6);
    curves.forEach((c, k) => { const col = QI.symbols.OKABE[(k + 3) % 8], dash = c.dash || [[], [6, 3], [2, 3], [10, 3, 2, 3]][k % 4], y = y0 + 12 + k * 18; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0 + 4, y); ctx.lineTo(x0 + 34, y); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = col; drawShape(ctx, c.shape || SHAPES[k % SHAPES.length], x0 + 19, y, 3); ctx.fill(); ctx.fillStyle = '#111'; ctx.font = '12px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText('Template: ' + c.name, x0 + 40, y); });
    ctx.restore();
  };
};

/* ---------- stage 5: DHI checks on a selected zone ---------- */
QI.dhi = {};
QI.dhi.ricker = function (f, dtMs, lenMs) { const dt = dtMs / 1000, n = Math.floor((lenMs || 100) / dtMs / 2), w = new Float32Array(2 * n + 1); for (let i = -n; i <= n; i++) { const a = Math.PI * f * i * dt, a2 = a * a; w[i + n] = (1 - 2 * a2) * Math.exp(-a2); } return w; };
/* convolve each trace (trace-major, ns samples) with wavelet w (zero-phase, centered) */
QI.dhi.convolve = function (refl, nx, ns, w) { const out = new Float32Array(refl.length), h = (w.length - 1) / 2; for (let t = 0; t < nx; t++) { const o = t * ns; for (let i = 0; i < ns; i++) { const r = refl[o + i]; if (r === 0) continue; for (let k = 0; k < w.length; k++) { const j = i + k - h; if (j >= 0 && j < ns) out[o + j] += r * w[k]; } } } return out; };
QI.dhi.theilSen = function (x, y) { const n = x.length; if (n < 3) return null; const s = []; const step = Math.max(1, Math.floor(n / 150)); for (let i = 0; i < n; i += step) for (let j = i + step; j < n; j += step) if (x[j] !== x[i]) s.push((y[j] - y[i]) / (x[j] - x[i])); if (!s.length) return null; s.sort((a, b) => a - b); return s[s.length >> 1]; };
QI.dhi.median = a => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); return s[s.length >> 1]; };
/* evaluate({data, nx, ns, mask, A?, B?, opts}). Returns {zone, items:[{id,name,value,unit,flag:true|false|null,note}], caveats}.
   flag = indicator present (true), absent (false), or could not be tested (null). These are indicators, never a verdict. */
QI.dhi.evaluate = function (p) {
  const { data, nx, ns, mask } = p, o = Object.assign({ marginTraces: 15, marginSamples: 20, brightRatio: 1.5, dimRatio: 1 / 1.5, flatTol: 0.15, flatContrast: 0.25, avoFrac: 0.6, negativeIsHardToSoft: true, minTraces: 5, phaseDeg: 45, reversalDeg: 135, minConsistency: 0.4, minFrac: 0.6, distinctPeak: 1.5, sideAgreeDeg: 45 }, p.opts || {});
  let t0 = nx, t1 = -1, s0 = ns, s1 = -1, n = 0;
  for (let t = 0; t < nx; t++) for (let s = 0; s < ns; s++) if (mask[t * ns + s]) { n++; if (t < t0) t0 = t; if (t > t1) t1 = t; if (s < s0) s0 = s; if (s > s1) s1 = s; }
  if (!n) return { zone: null, items: [], caveats: ['Select a zone first.'] };
  const bt0 = Math.max(0, t0 - o.marginTraces), bt1 = Math.min(nx - 1, t1 + o.marginTraces), bs0 = Math.max(0, s0 - o.marginSamples), bs1 = Math.min(ns - 1, s1 + o.marginSamples);
  let zs = 0, zn = 0, bsum = 0, bn = 0;
  for (let t = bt0; t <= bt1; t++) for (let s = bs0; s <= bs1; s++) { const i = t * ns + s, v = data[i]; if (!(v === v)) continue; if (mask[i]) { zs += v * v; zn++; } else if (!(t >= t0 && t <= t1) && s >= s0 && s <= s1) { bsum += v * v; bn++; } }
  const items = [], caveats = ['These are indicators, not a verdict. False positives include coal, volcanics, tight/hard streaks, tuning and low-saturation gas. Always check against wells and geology.'];
  const zr = zn ? Math.sqrt(zs / zn) : NaN, br = bn ? Math.sqrt(bsum / bn) : NaN, ratio = zr / br;
  if (!(br > 0)) items.push({ id: 'amp', name: 'Amplitude anomaly', value: NaN, flag: null, note: 'No lateral background traces around the zone (zone spans the whole section width). Cannot compare.' });
  else items.push({ id: 'amp', name: 'Amplitude anomaly (zone RMS / lateral background RMS, same samples)', value: ratio, unit: 'x', flag: ratio >= o.brightRatio ? true : ratio <= o.dimRatio ? true : false, note: ratio >= o.brightRatio ? 'Bright spot indicator (>= ' + o.brightRatio.toFixed(2) + 'x)' : ratio <= o.dimRatio ? 'Dim spot indicator (<= ' + o.dimRatio.toFixed(2) + 'x)' : 'No amplitude anomaly at these thresholds' });
  /* picks: per trace in the zone, sample of max |amp| among masked samples */
  const pt = [], ps = [], pamp = [];
  for (let t = t0; t <= t1; t++) { let bi = -1, ba = 0; for (let s = s0; s <= s1; s++) { const i = t * ns + s; if (mask[i] && Math.abs(data[i]) > ba) { ba = Math.abs(data[i]); bi = s; } } if (bi >= 0) { pt.push(t); ps.push(bi); pamp.push(data[t * ns + bi]); } }
  if (pt.length < o.minTraces) items.push({ id: 'flat', name: 'Flat event (flat spot)', value: NaN, flag: null, note: 'Zone spans only ' + pt.length + ' traces, need at least ' + o.minTraces + '.' });
  else {
    let edge = 0; for (const q of ps) if (q <= s0 || q >= s1) edge++;
    if (edge / ps.length > 0.3) { items.push({ id: 'flat', name: 'Flat event (flat spot)', value: NaN, flag: null, note: 'The strongest amplitude sits on the zone edge for ' + Math.round(100 * edge / ps.length) + '% of traces, so the zone does not contain a distinct event. Widen the selection around the event.' }); }
    else {
    const slope = QI.dhi.theilSen(pt, ps);
    /* surrounding dip: picks of max |amp| outside the zone traces, in the same sample window, both sides */
    const bt = [], bsm = []; for (const [a, b] of [[bt0, t0 - 1], [t1 + 1, bt1]]) for (let t = a; t <= b; t++) { let bi = -1, ba = 0; for (let s = s0; s <= s1; s++) { const v = Math.abs(data[t * ns + s]); if (v > ba) { ba = v; bi = s; } } if (bi >= 0) { bt.push(t); bsm.push(bi); } }
    const dip = bt.length >= o.minTraces ? QI.dhi.theilSen(bt, bsm) : null;
    const flatAbs = Math.abs(slope) <= o.flatTol; let flag = flatAbs, note = 'Zone pick slope ' + slope.toFixed(3) + ' samples/trace';
    if (dip != null) { note += ', surrounding slope ' + dip.toFixed(3); if (Math.abs(dip) > o.flatTol) { flag = flatAbs && Math.abs(slope) <= o.flatContrast * Math.abs(dip); note += flag ? ': flat against a dipping background (flat spot indicator)' : ': not clearly flatter than the background'; } else note += ': background is also flat, so flatness is not diagnostic'; if (!(Math.abs(dip) > o.flatTol)) flag = flatAbs ? null : false; } else note += ' (background dip not measurable)';
    items.push({ id: 'flat', name: 'Flat event (flat spot)', value: slope, unit: 'samples/trace', flag, note });
    const mean = pamp.reduce((a, b) => a + b, 0) / pamp.length, neg = mean < 0;
    items.push({ id: 'pol', name: 'Event polarity at the zone pick', value: mean, flag: null, note: (neg ? 'Negative' : 'Positive') + ' mean amplitude. ' + (o.negativeIsHardToSoft === (neg) ? 'With the assumed convention (negative = impedance decrease) this is a soft kick, as expected for gas on top.' : 'With the assumed convention (negative = impedance decrease) this is a hard kick.') + ' Check your data polarity convention before relying on this.' });
    }
  }
  if (p.A && p.B) {
    let sa = 0, sb = 0, c = new Array(6).fill(0), m = 0; for (let i = 0; i < mask.length; i++) if (mask[i] && p.A[i] === p.A[i] && p.B[i] === p.B[i]) { sa += p.A[i]; sb += p.B[i]; c[QI.math.classifyAB(p.A[i], p.B[i], o.eps)]++; m++; }
    if (m) { const names = QI.math.AVO_CLASSES; let top = 1; for (let k = 1; k < 6; k++) if (c[k] > c[top]) top = k; const frac = c[top] / m, mA = sa / m, mB = sb / m; const outward = Math.sign(mA) === Math.sign(mB) && mA !== 0; items.push({ id: 'avo', name: 'AVO class in the zone', value: frac, unit: 'fraction in ' + names[top], flag: frac >= o.avoFrac ? true : false, note: names[top] + ' for ' + (100 * frac).toFixed(0) + '% of samples; mean A ' + mA.toFixed(3) + ', mean B ' + mB.toFixed(3) + (outward ? '. Amplitude grows with offset (A and B same sign).' : '. Amplitude does not grow with offset.') + (frac >= o.avoFrac ? '' : ' Mixed classes, no dominant AVO behaviour.') });
      /* fluid factor contrast vs surroundings */
      const ab = QI.math.abAttributes(p.A, p.B).fluidFactor; let zm = 0, zc = 0, bm = 0, bc = 0, bq = 0; for (let t = bt0; t <= bt1; t++) for (let s = bs0; s <= bs1; s++) { const i = t * ns + s, v = ab[i]; if (!(v === v)) continue; if (mask[i]) { zm += v; zc++; } else if (!(t >= t0 && t <= t1 && s >= s0 && s <= s1)) { bm += v; bq += v * v; bc++; } }
      if (zc && bc > 10) { zm /= zc; bm /= bc; const sd = Math.sqrt(Math.max(1e-30, bq / bc - bm * bm)), z = (zm - bm) / sd; items.push({ id: 'ff', name: 'Fluid factor, zone mean vs surroundings', value: z, unit: 'surround std devs', flag: Math.abs(z) >= 2 ? true : false, note: 'Zone mean ' + zm.toFixed(4) + ' vs surrounding ' + bm.toFixed(4) + ' (z = ' + z.toFixed(1) + '). Uses the mudrock-line assumption (Vp/Vs=2 in Rs).' }); } }
  } else items.push({ id: 'avo', name: 'AVO class in the zone', value: NaN, flag: null, note: 'Run Compute A-B first (needs angle stacks) to test AVO behaviour.' });
  const zoneObj = { traces: [t0, t1], samples: [s0, s1], n, background: { traces: [bt0, bt1], samples: [bs0, bs1], n: bn } };
  try { items.push(QI.dhi.phaseChange({ data, nx, ns, mask, zone: zoneObj }, o)); } catch (e) { items.push({ id: 'phase', name: 'Phase change / polarity reversal across the zone', value: NaN, flag: null, note: 'Failed: ' + e.message }); }
  return { zone: zoneObj, items, caveats };
};
QI.dhi.toText = r => r.items.map(i => (i.flag === true ? '[YES] ' : i.flag === false ? '[no]  ' : '[n/a] ') + i.name + (isFinite(i.value) ? ': ' + (+i.value).toFixed(3) + (i.unit ? ' ' + i.unit : '') : '') + ' | ' + i.note).join('\n') + '\n' + r.caveats.join('\n');

/* ---------- DHI: phase change / polarity reversal along a picked event ---------- */
QI.dhi.fft = function (re, im, inv) {
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const ang = 2 * Math.PI / len * (inv ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
};
/* analytic signal of one trace via FFT Hilbert transform. Returns {re, im, env, ph} (length ns). NaN samples treated as 0. */
QI.dhi.analytic = function (x) {
  const ns = x.length; let n = 1; while (n < ns * 2) n <<= 1; /* zero-pad to reduce wrap-around */
  const re = new Float64Array(n), im = new Float64Array(n); for (let i = 0; i < ns; i++) re[i] = x[i] === x[i] ? x[i] : 0;
  QI.dhi.fft(re, im, false); for (let k = 1; k < n / 2; k++) { re[k] *= 2; im[k] *= 2; } for (let k = n / 2 + 1; k < n; k++) { re[k] = 0; im[k] = 0; }
  QI.dhi.fft(re, im, true); const env = new Float64Array(ns), ph = new Float64Array(ns); for (let i = 0; i < ns; i++) { env[i] = Math.hypot(re[i], im[i]); ph[i] = Math.atan2(im[i], re[i]); }
  return { re: re.subarray(0, ns), im: im.subarray(0, ns), env, ph };
};
QI.dhi.circMean = function (a) { let c = 0, s = 0; for (const v of a) { c += Math.cos(v); s += Math.sin(v); } const n = a.length; return { mean: Math.atan2(s, c), R: Math.hypot(c, s) / n }; };
const wrapPi = d => { while (d > Math.PI) d -= 2 * Math.PI; while (d <= -Math.PI) d += 2 * Math.PI; return d; };
/* Phase at the envelope peak of one trace inside samples [lo,hi] (inclusive), optional sample predicate. Returns {phase (rad), s (sample, refined), atEdge} or null. */
QI.dhi.phaseAtPeak = function (an, lo, hi, ok, distinct) {
  let bs = -1, be = 0; for (let s = lo; s <= hi; s++) { if (ok && !ok(s)) continue; if (an.env[s] > be) { be = an.env[s]; bs = s; } }
  if (bs < 0) return null; const edge = bs <= lo || bs >= hi; let d = 0;
  if (distinct) { const v = []; for (let s = lo; s <= hi; s++) if (!ok || ok(s)) v.push(an.env[s]); v.sort((a, b) => a - b); const med = v[v.length >> 1]; if (!(be >= distinct * med)) return null; }
  if (bs > 0 && bs < an.env.length - 1) { const a = an.env[bs - 1], b = an.env[bs], c = an.env[bs + 1], den = a - 2 * b + c; if (den < 0) d = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)); }
  const nb = bs + (d >= 0 ? 1 : -1), w = Math.abs(d), nbc = Math.min(an.env.length - 1, Math.max(0, nb)), x = (1 - w) * Math.cos(an.ph[bs]) + w * Math.cos(an.ph[nbc]), y = (1 - w) * Math.sin(an.ph[bs]) + w * Math.sin(an.ph[nbc]);
  return { phase: Math.atan2(y, x), s: bs + d, env: be, atEdge: edge };
};
/* Phase change indicator. Method: instantaneous phase (Hilbert transform) of each trace, read at the envelope peak of the event (sub-sample refined).
   Inside = peak among the selected samples of each zone trace. Outside = peak in the same sample window on traces beside the zone.
   Circular means inside and outside are compared. opts: phaseDeg 45 (phase change flag), reversalDeg 135 (polarity-reversal note), minConsistency 0.6 (circular resultant length needed inside and outside),
   sideAgreeDeg 45 (left and right outside phases must agree within this, else the phase varies naturally and the test is not diagnostic). */
QI.dhi.phaseChange = function (p, o) {
  const { data, nx, ns, mask } = p, z = p.zone, out = { id: 'phase', name: 'Phase change / polarity reversal across the zone' };
  const [t0, t1] = z.traces, [s0, s1] = z.samples, [bt0, bt1] = [z.background.traces[0], z.background.traces[1]];
  const tr = t => data.subarray ? data.subarray(t * ns, (t + 1) * ns) : data.slice(t * ns, (t + 1) * ns);
  const inside = [], left = [], right = [], zonePhases = []; let edgeCount = 0, zn = 0;
  for (let t = t0; t <= t1; t++) { const r = QI.dhi.phaseAtPeak(QI.dhi.analytic(tr(t)), s0, s1, s => mask[t * ns + s] === 1, o.distinctPeak); if (!r) continue; zn++; if (r.atEdge) edgeCount++; else inside.push(r.phase); }
  const side = (a, b, arr) => { for (let t = a; t <= b; t++) { const r = QI.dhi.phaseAtPeak(QI.dhi.analytic(tr(t)), s0, s1, null, o.distinctPeak); if (r && !r.atEdge) arr.push(r.phase); } };
  side(bt0, t0 - 1, left); side(t1 + 1, bt1, right);
  const mt = o.minTraces;
  const nZoneTraces = t1 - t0 + 1;
  if (inside.length < mt || inside.length < o.minFrac * nZoneTraces) return Object.assign(out, { value: NaN, flag: null, note: 'Not testable: only ' + inside.length + ' of ' + nZoneTraces + ' zone traces have a distinct interior event peak (need at least ' + Math.max(mt, Math.ceil(o.minFrac * nZoneTraces)) + '). ' + (edgeCount ? 'The peak sits on the zone edge on ' + edgeCount + ' traces, widen the selection around the event.' : '') });
  const L = left.length >= mt ? QI.dhi.circMean(left) : null, R = right.length >= mt ? QI.dhi.circMean(right) : null;
  if (!L && !R) return Object.assign(out, { value: NaN, flag: null, note: 'Not testable: fewer than ' + mt + ' neighbouring traces on each side show a distinct event peak in the same sample window (the event may dip out of the window).' });
  const I = QI.dhi.circMean(inside), deg = 180 / Math.PI;
  if (L && R && Math.abs(wrapPi(L.mean - R.mean)) * deg > o.sideAgreeDeg) return Object.assign(out, { value: NaN, flag: null, note: 'Not diagnostic: the event phase differs by ' + (Math.abs(wrapPi(L.mean - R.mean)) * deg).toFixed(0) + ' degrees between the two sides of the zone, so it varies naturally along the event.' });
  const O = L && R ? QI.dhi.circMean([L.mean, R.mean]) : (L || R), omean = L && R ? Math.atan2(Math.sin(L.mean) + Math.sin(R.mean), Math.cos(L.mean) + Math.cos(R.mean)) : O.mean;
  const oR = L && R ? Math.min(L.R, R.R) : O.R;
  if (I.R < o.minConsistency || oR < o.minConsistency) return Object.assign(out, { value: NaN, flag: null, note: 'Not diagnostic: phase is inconsistent along the event (consistency inside ' + I.R.toFixed(2) + ', outside ' + oR.toFixed(2) + ', need ' + o.minConsistency + '). Likely noise or mixed events.' });
  const rot = wrapPi(I.mean - omean) * deg, a = Math.abs(rot), rev = a >= o.reversalDeg;
  return Object.assign(out, { value: rot, unit: 'degrees', flag: a >= o.phaseDeg, note: 'Phase inside ' + (I.mean * deg).toFixed(0) + ' deg (consistency ' + I.R.toFixed(2) + ', ' + inside.length + ' traces) vs outside ' + (omean * deg).toFixed(0) + ' deg: rotation ' + rot.toFixed(0) + ' deg. ' + (rev ? 'Polarity reversal indicator (>= ' + o.reversalDeg + ' deg). ' : a >= o.phaseDeg ? 'Phase change indicator (>= ' + o.phaseDeg + ' deg), not a full reversal. ' : 'No phase change at this threshold (' + o.phaseDeg + ' deg). ') + 'Each sample of pick error moves phase by about ' + (360 * 30 * 0.002).toFixed(0) + ' deg at 30 Hz and 2 ms; tuning and thickness changes can also rotate or flip an event.' });
};

/* ---------- panel UI: QI.open() ---------- */
QI.open = function (hostSV) {
  const SV = hostSV || (typeof window !== 'undefined' ? window.SV : null);
  if (typeof document === 'undefined') throw new Error('QI.open needs a browser');
  if (QI._panel && QI._panel.isConnected) { QI._panel.scrollIntoView && QI._panel.scrollIntoView(); return; }
  const el = document.createElement('div'); el.style.cssText = 'font:13px sans-serif;color:#111;padding:8px;max-width:1180px';
  const h = (tag, attrs, kids) => { const e = document.createElement(tag); Object.assign(e, attrs || {}); (kids || []).forEach(k => e.append(k)); return e; };
  const btn = (t, f, title) => h('button', { textContent: t, title: title || '', onclick: f, style: 'margin:2px 4px 2px 0;padding:4px 9px;cursor:pointer' });
  const status = h('div', { style: 'margin:6px 0;min-height:18px;color:#333' });
  const say = (t, bad) => { status.textContent = t; status.style.color = bad ? '#b00020' : '#333'; };
  const cv = h('canvas', { width: 620, height: 440, style: 'border:1px solid #bbb;background:#fff;max-width:100%' });
  const secCv = h('canvas', { width: 520, height: 440, style: 'border:1px solid #bbb;background:#fff;max-width:100%' });
  const eps = h('input', { type: 'number', value: 0.02, step: 0.005, min: 0, style: 'width:70px' });
  const note = h('div', { style: 'font-size:12px;color:#444;margin-top:6px;max-width:1150px;line-height:1.35' });
  note.textContent = 'All computation runs in your browser, nothing is uploaded. Tools: Compute A-B fits R = A + B sin2(theta) per sample from the angle stacks (2-term Shuey, valid to about 30-35 degrees). Classes use a near-zero band eps (a user setting, not a universal constant). Draw polygon: click vertices, double-click or Enter to close, Shift adds to the selection. Selected samples are hatched on the section. Results from synthetic data are labeled SYNTHETIC.';
  let xp = new QI.Crossplot(cv, { title: 'Crossplot', xLabel: 'X', yLabel: 'Y' }), poly = null, secInfo = null, cur = null;
  const drawSec = mask => {
    const c = secCv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, secCv.width, secCv.height);
    if (!secInfo) { c.fillStyle = '#333'; c.font = '13px sans-serif'; c.fillText('Section view appears after Compute A-B', 20, 30); return; }
    const { nx, ns, data } = secInfo, W = secCv.width - 50, H = secCv.height - 50, R = { x: 40, y: 30, w: W, h: H };
    let lo = Infinity, hi = -Infinity; const st = Math.max(1, Math.floor(data.length / 50000)), vals = []; for (let i = 0; i < data.length; i += st) vals.push(Math.abs(data[i])); vals.sort((a, b) => a - b); const clipv = vals[Math.floor(vals.length * 0.98)] || 1;
    const gx = Math.min(nx, W), gy = Math.min(ns, H), img = c.createImageData(gx, gy);
    for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) { const t = Math.min(nx - 1, Math.floor(i * nx / gx)), s = Math.min(ns - 1, Math.floor(j * ns / gy)); const v = Math.max(-1, Math.min(1, data[t * ns + s] / clipv)), g = 128 - v * 127, k = (j * gx + i) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = g; img.data[k + 3] = 255; }
    const tmp = document.createElement('canvas'); tmp.width = gx; tmp.height = gy; tmp.getContext('2d').putImageData(img, 0, 0); c.imageSmoothingEnabled = false; c.drawImage(tmp, R.x, R.y, R.w, R.h);
    if (mask) QI.drawMaskOnSection(c, mask, nx, ns, R);
    c.fillStyle = '#222'; c.font = 'bold 12px sans-serif'; c.fillText((secInfo.title || 'Section') + (mask ? ' + selection (hatched)' : ''), 40, 18);
    c.font = '11px sans-serif'; c.fillText('traces ->', 40 + W - 50, 40 + H + 12); c.fillText('time/depth samples down', 4, 24 + H + 12 + 2);
  };
  const setupPoly = (onSel) => { poly = QI.attachPolygonTool(xp, onSel); polyBtn.textContent = 'Draw polygon: off'; };
  const onSel = (mask, n) => { say(mask ? n + ' samples selected (' + (100 * n / xp.data.x.length).toFixed(2) + '% of plotted samples).' : 'Selection cleared.'); drawSec(mask); if (SV && SV.highlight) { try { SV.highlight(mask, 'qi'); } catch (e) {} } };
  let polyOn = false;
  const polyBtn = btn('Draw polygon: off', () => { if (!xp.data) return say('Compute or load data first.', true); if (!poly) setupPoly(onSel); polyOn = !polyOn; poly.setActive(polyOn); polyBtn.textContent = 'Draw polygon: ' + (polyOn ? 'ON (click vertices, double-click to close)' : 'off'); cv.focus(); }, 'Select samples on the crossplot');
  const clearBtn = btn('Clear selection', () => { if (poly) poly.clear(); }, '');
  const abBtn = btn('Compute A-B from angle stacks', async () => {
    try {
      if (!SV || !SV.getAngleStacks) return say('No viewer host found (window.SV). Load angle stacks in the AVO panel first.', true);
      say('Reading angle stacks...'); const st = await SV.getAngleStacks();
      const ok = (st || []).filter(s => s && s.data && s.data.length); if (ok.length < 2) return say('Need at least 2 angle stacks loaded (found ' + ok.length + '). Load Near/Mid/Far in the AVO panel.', true);
      const n0 = ok[0].data.length; if (ok.some(s => s.data.length !== n0)) return say('Angle stacks differ in size, cannot fit.', true);
      const angs = ok.map(s => s.angleDeg != null ? s.angleDeg : s.ang); if (angs.some(a => !(a >= 0 && a < 90))) return say('Each stack needs an angle between 0 and 90 degrees.', true);
      const f = QI.math.fitAB(ok.map(s => s.data), angs), e = parseFloat(eps.value) || 0.02, cls = QI.math.classifyArray(f.A, f.B, e);
      const sec = SV.getSection(); secInfo = { nx: ok[0].nx || sec.nx, ns: ok[0].ns || sec.ns, data: sec && sec.data && sec.data.length === n0 ? sec.data : ok[Math.floor(ok.length / 2)].data, title: 'Section ' + (sec && sec.type ? sec.type + ' ' + (sec.number != null ? sec.number : '') : '') };
      const names = QI.math.AVO_CLASSES.map(n => ({ name: n }));
      xp = new QI.Crossplot(cv, { title: 'Intercept A vs gradient B, ' + ok.length + ' stacks (' + angs.join(', ') + ' deg)', xLabel: 'Intercept A', yLabel: 'Gradient B', classes: names, clip: 0.05, synthetic: !!(SV && SV.synthetic) });
      xp.overlays.push(QI.abOverlay(xp, { eps: e })); xp.setData({ x: f.A, y: f.B, cls }); poly = null; polyOn = false; polyBtn.textContent = 'Draw polygon: off'; drawSec(null); cur = { f, cls };
      say('Fitted ' + f.A.length + ' samples from ' + ok.length + ' stacks. Fit noise gain: intercept x' + f.sigmaA.toFixed(2) + ', gradient x' + f.sigmaB.toFixed(2) + ' (gradient is noisier).');
    } catch (err) { say('A-B failed: ' + err.message, true); }
  }, 'Per-sample 2-term Shuey fit');
  const file = h('input', { type: 'file', accept: '.csv,.txt,.tsv,.dat', style: 'display:none', onchange: async e => { const f = e.target.files[0]; if (!f) return; try { const t = QI.io.parseTable(await f.text()); loadTable(t, f.name); } catch (err) { say('Could not read table: ' + err.message, true); } } });
  const selX = h('select'), selY = h('select'), selC = h('select'), selW = h('select');
  let tbl = null;
  const fillCols = () => { [selX, selY, selC].forEach((s, k) => { s.innerHTML = ''; if (k === 2) s.append(h('option', { value: '', textContent: '(no class column)' })); (tbl ? tbl.names : []).forEach(n => s.append(h('option', { value: n, textContent: n }))); }); if (tbl) { selX.selectedIndex = 0; selY.selectedIndex = Math.min(1, tbl.names.length - 1); } };
  const loadTable = (t, name) => { tbl = t; fillCols(); say('Loaded ' + t.n + ' rows, ' + t.names.length + ' columns from ' + name + '. Pick X, Y, then Plot columns.'); };
  const plotBtn = btn('Plot columns', () => {
    if (!tbl) return say('Load a table or pick a well first.', true);
    const x = tbl.cols[selX.value], y = tbl.cols[selY.value]; if (!x || !y) return say('Pick X and Y columns.', true);
    let cls, classes; if (selC.value) { const c = tbl.cols[selC.value], vals = [...new Set(Array.from(c).filter(v => v === v))].sort((a, b) => a - b).slice(0, 8); cls = new Uint8Array(c.length); c.forEach((v, i) => { cls[i] = Math.max(0, vals.indexOf(v)); }); classes = vals.map(v => ({ name: selC.value + ' = ' + v })); }
    xp = new QI.Crossplot(cv, { title: selY.value + ' vs ' + selX.value, xLabel: selX.value, yLabel: selY.value, classes, clip: 0.5 }); xp.setData({ x, y, cls }); poly = null; polyOn = false; polyBtn.textContent = 'Draw polygon: off'; say('Plotted ' + x.length + ' samples. Wheel = zoom, drag = pan, double-click = reset.');
  }, 'Crossplot two columns');
  const wellBtn = btn('Load well logs', () => {
    try {
      const w = SV && SV.getWells ? SV.getWells() : []; if (!w || !w.length) return say('No wells loaded in the viewer. Load a well (LAS) first, or use Load table.', true);
      selW.innerHTML = ''; w.forEach((x, i) => selW.append(h('option', { value: i, textContent: x.name || x.id }))); wellRow.style.display = '';
      const use = () => { const x = w[+selW.value]; const names = x.curves.map(c => c.name), cols = {}; x.curves.forEach(c => cols[c.name] = Float32Array.from(c.data)); loadTable({ names, cols, n: x.nrows || x.curves[0].data.length }, 'well ' + (x.name || x.id)); };
      selW.onchange = use; use();
    } catch (err) { say('Could not read wells: ' + err.message, true); }
  }, 'Use curves of a well loaded in the viewer');
  const wellRow = h('div', { style: 'display:none;margin:4px 0' }, [h('span', { textContent: 'Well: ' }), selW]);
  const colRow = h('div', { style: 'margin:4px 0' }, [h('span', { textContent: 'X ' }), selX, h('span', { textContent: '  Y ' }), selY, h('span', { textContent: '  Class ' }), selC, plotBtn]);

  /* rock-physics: AI vs Vp/Vs of the loaded table/well with Gassmann template curves (brine / oil / gas) */
  const inp = (v, w, t) => h('input', { type: 'number', value: v, step: 'any', title: t, style: 'width:' + (w || 56) + 'px' });
  const iT = inp(80, 50, 'Temperature, deg C'), iP = inp(30, 50, 'Pore pressure, MPa'), iS = inp(100000, 70, 'Brine salinity, ppm NaCl'), iG = inp(0.7, 45, 'Gas gravity (air = 1)'), iAPI = inp(30, 45, 'Oil API'), iPhic = inp(0.4, 45, 'Critical porosity'), iMin = h('select', {}, ['quartz', 'calcite', 'dolomite'].map(n => h('option', { value: n, textContent: n })));
  const fieldsRow = h('div', { style: 'margin:4px 0;font-size:12px' }, [h('span', { textContent: 'Rock physics: T C ' }), iT, h('span', { textContent: ' P MPa ' }), iP, h('span', { textContent: ' salinity ppm ' }), iS, h('span', { textContent: ' gas gravity ' }), iG, h('span', { textContent: ' oil API ' }), iAPI, h('span', { textContent: ' critical porosity ' }), iPhic, h('span', { textContent: ' mineral ' }), iMin]);
  const pick = (names, re) => names.find(n => re.test(n));
  const rpBtn = btn('Vp/Vs vs AI + Gassmann template', () => {
    try {
      const T = +iT.value, P = +iP.value, S = +iS.value / 1e6, G = +iG.value, api = +iAPI.value, phic = +iPhic.value;
      if (![T, P, S, G, api, phic].every(isFinite) || S < 0 || S > 0.32 || phic <= 0 || phic > 0.6 || P <= 0) return say('Check rock-physics inputs (salinity 0 to 320000 ppm, critical porosity 0 to 0.6, pressure > 0).', true);
      const br = QI.math.rp.brine(T, P, S), oil = QI.math.rp.deadOil(T, P, api), gas = QI.math.rp.gas(T, P, G), mn = QI.math.rp.minerals[iMin.value];
      const mk = (name, f, shape) => { const t = QI.math.rp.template({ mineral: mn, fluid: f, phic }); return { name, x: t.AI, y: t.vpvs, shape }; };
      const curves = [mk('Brine', br), mk('Oil', oil), mk('Gas', gas)];
      let x, y, title = 'Template only (no logs loaded)';
      if (tbl) { const nm = tbl.names, vpN = pick(nm, /^(vp|vpc|p[-_ ]?vel\w*)$/i), vsN = pick(nm, /^(vs|vsc|s[-_ ]?vel\w*)$/i), dtp = pick(nm, /^(dt|dtc|dtco|dtp)$/i), dts = pick(nm, /^(dts|dtsm|dtsh|dtcs)$/i), rN = pick(nm, /^(rho|rhob|rhoz|den|density)$/i);
        const vp = vpN ? tbl.cols[vpN] : dtp ? tbl.cols[dtp].map(v => QI.math.rp.dtToVel(v, 'us/ft')) : null, vs = vsN ? tbl.cols[vsN] : dts ? tbl.cols[dts].map(v => QI.math.rp.dtToVel(v, 'us/ft')) : null, ro = rN ? tbl.cols[rN] : null;
        if (!vp || !vs || !ro) say('Template drawn. Logs not plotted: could not find Vp (or DT), Vs (or DTS) and density curves by name. Assumes DT in us/ft and density in g/cc.', true);
        else { const a = QI.math.rp.logAttributes(vp, vs, ro); x = a.AI; y = a.vpvs; title = 'Vp/Vs vs AI (' + (vpN || dtp) + ', ' + (vsN || dts) + ', ' + rN + ')'; say('Plotted ' + x.length + ' log samples with Gassmann template curves (porosity 2 to 36% along each curve, quartz-like frame via modified Voigt / critical porosity). Template is illustrative, calibrate to your data. Brine rho ' + br.rho.toFixed(3) + ' K ' + br.K.toFixed(2) + ' GPa; gas rho ' + gas.rho.toFixed(3) + ' K ' + gas.K.toFixed(3) + ' GPa.'); }
      }
      if (!x) { x = Float32Array.from(curves.flatMap(c => c.x)); y = Float32Array.from(curves.flatMap(c => c.y)); say('Template curves for brine, oil and gas (porosity 2 to 36% along each curve). Illustrative: dry frame = critical porosity model, fluids = Batzle-Wang, Gassmann. Load a well or table to overlay logs.'); }
      xp = new QI.Crossplot(cv, { title, xLabel: 'AI (m/s * g/cc)', yLabel: 'Vp/Vs', clip: 0.2, synthetic: !!(SV && SV.synthetic) }); xp.overlays.push(QI.templateOverlay(xp, curves)); xp.setData({ x, y }); poly = null; polyOn = false; polyBtn.textContent = 'Draw polygon: off';
    } catch (err) { say('Rock physics failed: ' + err.message, true); }
  }, 'Brine / oil / gas porosity trends via Batzle-Wang + Gassmann');

  const dhiOut = h('pre', { style: 'white-space:pre-wrap;font:12px/1.4 monospace;background:#f6f6f6;border:1px solid #ccc;padding:6px;margin:6px 0;display:none;max-width:1150px' });
  const dhiBtn = btn('DHI checks on selection', () => {
    try {
      const m = xp.data && xp.data.mask; if (!m || !secInfo || m.length !== secInfo.data.length) return say('Compute A-B, then select a zone with the polygon first. The selection must come from the A-B crossplot of the current section.', true);
      const r = QI.dhi.evaluate({ data: secInfo.data, nx: secInfo.nx, ns: secInfo.ns, mask: m, A: cur && cur.f.A, B: cur && cur.f.B, opts: { eps: parseFloat(eps.value) || 0.02 } });
      dhiOut.style.display = ''; dhiOut.textContent = 'DHI indicators for the selected zone (' + r.zone.n + ' samples, traces ' + r.zone.traces.join('-') + ', samples ' + r.zone.samples.join('-') + ')' + (SV && SV.synthetic ? '  [SYNTHETIC DATA]' : '') + '\n' + QI.dhi.toText(r); say('DHI indicators computed. [YES] = indicator present, [no] = absent, [n/a] = could not be tested.');
    } catch (err) { say('DHI check failed: ' + err.message, true); }
  }, 'Amplitude anomaly, flat spot, polarity, AVO class and fluid factor in the selected zone');
  const bar = h('div', {}, [abBtn, h('span', { textContent: ' near-zero band eps ' }), eps, h('span', { textContent: '   ' }), wellBtn, btn('Load table (CSV/TSV)', () => file.click()), file, polyBtn, clearBtn, dhiBtn, rpBtn, btn('Export PNG', () => { const a = h('a', { href: xp.exportPNG(), download: 'crossplot.png' }); a.click(); })]);
  el.append(h('div', { style: 'font:bold 15px sans-serif;margin-bottom:6px', textContent: 'AVO / QI crossplots (v' + QI.version + ')' }), bar, wellRow, colRow, fieldsRow, status, dhiOut, h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [cv, secCv]), note);
  drawSec(null); xp.draw(); QI._panel = el;
  if (SV && SV.openPanel) SV.openPanel(el, 'AVO / QI crossplots'); else document.body.append(el);
  QI._ui = { xp: () => xp, abBtn, say, drawSec };
};

if (typeof module !== 'undefined' && module.exports) module.exports = QI; else root.QI = QI;
})(typeof window !== 'undefined' ? window : globalThis);
