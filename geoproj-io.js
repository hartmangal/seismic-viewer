(function(){
'use strict';
// GeoProj draft2 array store: chunking, lossless codecs (browser-native deflate), byte-shuffle filter, optional explicit lossy quantization, SHA-256 checksums, partial reads.
// Works in browsers and Node 20+. Uses CompressionStream / DecompressionStream and crypto.subtle only.
const TA = { int8: Int8Array, uint8: Uint8Array, int16: Int16Array, uint16: Uint16Array, int32: Int32Array, uint32: Uint32Array, float32: Float32Array, float64: Float64Array };
const SZ = { int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4, float64: 8 };
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function sha256(bytes) { return hex(await crypto.subtle.digest('SHA-256', bytes)); }
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
const codecs = {
  none: { enc: async (b) => b, dec: async (b) => b },
  deflate: { enc: (b) => pipe(b, new CompressionStream('deflate-raw')), dec: (b) => pipe(b, new DecompressionStream('deflate-raw')) },
  gzip: { enc: (b) => pipe(b, new CompressionStream('gzip')), dec: (b) => pipe(b, new DecompressionStream('gzip')) },
};
const supportedCodecs = () => Object.keys(codecs);
// zstd is NOT browser-native today; it is reserved in the spec and readers must refuse it with a clear error.

// ---- byte shuffle (lossless filter; groups byte k of every element, which makes floats compress much better) ----
function shuffle(bytes, size) { if (size === 1) return bytes; const n = bytes.length / size, out = new Uint8Array(bytes.length); for (let i = 0; i < n; i++) for (let b = 0; b < size; b++) out[b * n + i] = bytes[i * size + b]; return out; }
function unshuffle(bytes, size) { if (size === 1) return bytes; const n = bytes.length / size, out = new Uint8Array(bytes.length); for (let i = 0; i < n; i++) for (let b = 0; b < size; b++) out[i * size + b] = bytes[b * n + i]; return out; }

// ---- float16 (IEEE 754 binary16), round to nearest even ----
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(v) { f32[0] = v; const x = u32[0], s = (x >>> 16) & 0x8000, e = (x >>> 23) & 0xff, m = x & 0x7fffff;
  if (e === 255) return s | 0x7c00 | (m ? 0x200 : 0); if (e > 142) return s | 0x7c00; // overflow -> inf
  if (e < 103) return s; // underflow -> 0
  if (e < 113) { const mm = m | 0x800000, sh = 126 - e; let h = mm >> sh; const rem = mm & ((1 << sh) - 1), half = 1 << (sh - 1); if (rem > half || (rem === half && (h & 1))) h++; return s | h; }
  let h = ((e - 112) << 10) | (m >> 13); const rem = m & 0x1fff; if (rem > 0x1000 || (rem === 0x1000 && (h & 1))) h++; return s | h; }
function fromHalf(h) { const s = (h & 0x8000) << 16, e = (h >> 10) & 31, m = h & 1023; let x;
  if (e === 0) { if (!m) x = s; else { let ee = 113, mm = m; while (!(mm & 0x400)) { mm <<= 1; ee--; } x = s | (ee << 23) | ((mm & 0x3ff) << 13); } } else if (e === 31) x = s | 0x7f800000 | (m << 13); else x = s | ((e + 112) << 23) | (m << 13);
  u32[0] = x >>> 0; return f32[0]; }

// ---- N-D helpers (rank 1..3, C order) ----
const pad3 = (a, fill = 1) => { const o = [...a]; while (o.length < 3) o.unshift(fill); return o; };
function chunkGrid(shape, chunks) { return shape.map((n, d) => Math.ceil(n / chunks[d])); }
function extractChunk(data, S, C, ci, cj, ck) { // S, C are rank-3 shape and chunk shape; returns typed array of the (possibly truncated) chunk
  const i0 = ci * C[0], j0 = cj * C[1], k0 = ck * C[2], ni = Math.min(C[0], S[0] - i0), nj = Math.min(C[1], S[1] - j0), nk = Math.min(C[2], S[2] - k0);
  const out = new data.constructor(ni * nj * nk); let o = 0;
  for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) { const base = ((i0 + i) * S[1] + (j0 + j)) * S[2] + k0; out.set(data.subarray(base, base + nk), o); o += nk; }
  return { out, ni, nj, nk, i0, j0, k0 };
}

// opts: {chunks:[...], codec:'none'|'deflate'|'gzip', shuffle:true|false, quant:null|{type:'int16-linear'}|{type:'float16'}, checksum:true}
// Returns {desc, files: Map(name -> bytes)} where file names are relative to the descriptor directory.
async function encodeArray(typed, dtype, shape, opts = {}) {
  const codec = opts.codec ?? 'none', S = pad3(shape), C = pad3(opts.chunks ?? shape.map((n) => Math.min(n, 64)));
  if (!codecs[codec]) throw new Error('unsupported codec ' + codec);
  if (!(dtype in TA)) throw new Error('bad dtype');
  if (typed.length !== shape.reduce((a, b) => a * b, 1)) throw new Error('data length does not match shape');
  let q = null, storedType = dtype;
  if (opts.quant) {
    if (dtype !== 'float32') throw new Error('quantization applies to float32 only');
    if (opts.quant.type === 'int16-linear') { let mn = Infinity, mx = -Infinity; for (const v of typed) if (Number.isFinite(v)) { if (v < mn) mn = v; if (v > mx) mx = v; } if (!Number.isFinite(mn)) { mn = 0; mx = 0; }
      const scale = mx > mn ? (mx - mn) / 65534 : 1; q = { type: 'int16-linear', offset: (mx + mn) / 2, scale, maxAbsError: scale / 2 + (Math.max(Math.abs(mn), Math.abs(mx)) * 6e-8), nanCode: -32768, explicitOptIn: true }; storedType = 'int16'; }
    else if (opts.quant.type === 'float16') { q = { type: 'float16', maxRelError: 2 ** -11, maxAbsErrorBelow: 2 ** -25, rangeAbsMax: 65504, explicitOptIn: true }; storedType = 'uint16'; }
    else throw new Error('unknown quantization ' + opts.quant.type);
    if (q.type === 'int16-linear' && typed.some((v) => Number.isNaN(v))) q.hasNaN = true;
  }
  // store representation
  let rep = typed;
  if (q?.type === 'int16-linear') { rep = new Int16Array(typed.length); for (let i = 0; i < typed.length; i++) { const v = typed[i]; rep[i] = Number.isNaN(v) ? -32768 : Math.max(-32767, Math.min(32767, Math.round((v - q.offset) / q.scale))); } }
  else if (q?.type === 'float16') { rep = new Uint16Array(typed.length); for (let i = 0; i < typed.length; i++) { if (Math.abs(typed[i]) > 65504) throw new Error('float16 overflow: |value| > 65504 (not silently clipped)'); rep[i] = toHalf(typed[i]); } }
  const size = SZ[storedType], G = chunkGrid(S, C), files = new Map(), index = [];
  const dir = opts.dir ?? 'c'; if (!/^[A-Za-z0-9_.-]+$/.test(dir)) throw new Error('bad chunk dir');
  for (let ci = 0; ci < G[0]; ci++) for (let cj = 0; cj < G[1]; cj++) for (let ck = 0; ck < G[2]; ck++) {
    const ch = extractChunk(rep, S, C, ci, cj, ck); let b = new Uint8Array(ch.out.buffer, ch.out.byteOffset, ch.out.byteLength);
    if ((opts.shuffle ?? codec !== 'none')) b = shuffle(b, size); const enc = await codecs[codec].enc(b);
    const name = `${dir}/${ci}.${cj}.${ck}.bin`; files.set(name, enc);
    index.push({ f: name, bytes: enc.length, ...(opts.checksum === false ? {} : { sha256: await sha256(enc) }) });
  }
  const desc = { dtype, shape, order: 'C', endian: 'little', nodata: null, chunks: C.slice(3 - shape.length), codec, compression: codec, filters: (opts.shuffle ?? codec !== 'none') && size > 1 ? ['shuffle'] : [], storedType, ...(q ? { quant: q } : {}), chunkIndex: index, files: index.map((x) => x.f) };
  return { desc, files };
}

function decodeChunkBytes(desc, bytes) { return bytes; }
async function readChunk(desc, getFile, entry, check) {
  const raw = await getFile(entry.f); if (!raw) throw new Error('missing chunk ' + entry.f);
  if (check && entry.sha256 && (await sha256(raw)) !== entry.sha256) throw new Error('checksum mismatch in ' + entry.f);
  if (!codecs[desc.codec]) throw new Error(`unsupported codec "${desc.codec}" (supported: ${supportedCodecs().join(', ')})`);
  let b = await codecs[desc.codec].dec(raw); const st = desc.storedType || desc.dtype;
  if (desc.filters?.includes('shuffle')) b = unshuffle(b, SZ[st]);
  return new TA[st](b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
function dequant(desc, arr) {
  const q = desc.quant; if (!q) return arr; const out = new Float32Array(arr.length);
  if (q.type === 'int16-linear') for (let i = 0; i < arr.length; i++) out[i] = arr[i] === q.nanCode ? NaN : q.offset + arr[i] * q.scale; else if (q.type === 'float16') for (let i = 0; i < arr.length; i++) out[i] = fromHalf(arr[i]); else throw new Error('unknown quantization');
  return out;
}

// region: optional [[i0,i1],[j0,j1],[k0,k1]] half-open ranges per axis (rank of the array); returns the region as a dense array in C order. Only needed chunks are fetched and decoded.
async function decodeArray(desc, getFile, region = null, { verify = false } = {}) {
  const rank = desc.shape.length, S = pad3(desc.shape), C = pad3(desc.chunks), G = chunkGrid(S, C);
  const R = pad3(region ?? desc.shape.map((n) => [0, n]), 0).map((r, d) => (r === 0 || (Array.isArray(r) === false) ? [0, S[d]] : r));
  for (let d = 0; d < 3; d++) if (R[d][0] < 0 || R[d][1] > S[d] || R[d][0] >= R[d][1]) throw new Error('region out of range on axis ' + d);
  const rs = R.map((r) => r[1] - r[0]), st = desc.storedType || desc.dtype; const Out = desc.quant ? Float32Array : TA[desc.dtype]; const out = new Out(rs[0] * rs[1] * rs[2]);
  const c0 = R.map((r, d) => Math.floor(r[0] / C[d])), c1 = R.map((r, d) => Math.floor((r[1] - 1) / C[d]));
  for (let ci = c0[0]; ci <= c1[0]; ci++) for (let cj = c0[1]; cj <= c1[1]; cj++) for (let ck = c0[2]; ck <= c1[2]; ck++) {
    const entry = desc.chunkIndex[(ci * G[1] + cj) * G[2] + ck]; let arr = dequant(desc, await readChunk(desc, getFile, entry, verify));
    const i0 = ci * C[0], j0 = cj * C[1], k0 = ck * C[2], ni = Math.min(C[0], S[0] - i0), nj = Math.min(C[1], S[1] - j0), nk = Math.min(C[2], S[2] - k0);
    if (arr.length !== ni * nj * nk) throw new Error('chunk size mismatch in ' + entry.f);
    for (let i = Math.max(i0, R[0][0]); i < Math.min(i0 + ni, R[0][1]); i++) for (let j = Math.max(j0, R[1][0]); j < Math.min(j0 + nj, R[1][1]); j++) {
      const ks = Math.max(k0, R[2][0]), ke = Math.min(k0 + nk, R[2][1]); const src = ((i - i0) * nj + (j - j0)) * nk + (ks - k0);
      out.set(arr.subarray(src, src + (ke - ks)), ((i - R[0][0]) * rs[1] + (j - R[1][0])) * rs[2] + (ks - R[2][0])); }
  }
  return out;
}

// verify every chunk checksum without decoding
async function verifyChecksums(desc, getFile) { const bad = []; for (const e of desc.chunkIndex) { const raw = await getFile(e.f); if (!raw) { bad.push(e.f + ' (missing)'); continue; } if (e.bytes !== raw.length) bad.push(e.f + ' (size)'); else if (e.sha256 && (await sha256(raw)) !== e.sha256) bad.push(e.f + ' (sha256)'); } return bad; }

// ---- version migration ----
const CURRENT_VERSION = '1.0.0-draft2';
// Pure function: returns {manifest, changes[]}. Never touches data files. Callers write the result only on explicit user save, after keeping the original.
function migrateManifest(m) {
  const changes = []; const out = JSON.parse(JSON.stringify(m)); const v = /^(\d+)\.(\d+)\.(\d+)(?:-draft(\d+))?$/.exec(out.formatVersion || '');
  if (!v) throw new Error('unreadable formatVersion'); if (+v[1] !== 1) throw new Error(`cannot migrate major version ${v[1]}: no migration path`);
  if (out.formatVersion === '1.0.0-draft1') { out.formatVersion = '1.0.0-draft2'; changes.push('formatVersion 1.0.0-draft1 -> 1.0.0-draft2 (draft2 is a superset: unchunked uncompressed arrays stay valid)'); }
  else if (out.formatVersion !== CURRENT_VERSION) changes.push(`version ${out.formatVersion} is newer or unknown: left unchanged, unknown features are preserved but may not be understood`);
  return { manifest: out, changes };
}

/* ===== GeoProj import/export for the seismic viewer. Own code, no dependencies, no network.
   Format: GeoProj draft3 (private spec, not an industry standard, nothing here is Petrel/Eclipse compatible).
   Array decoding code is arraystore.js from the resmodel project (bundled above). ===== */
const GP_SAMPLED = ' [sampled from grid]';
const GPV = '0.1.0', GP_FORMAT_VERSION = '1.0.0-draft3', GP_APP = 'seismic-viewer', GP_NS = 'org.hartmangal.seismic-viewer';
const _te = new TextEncoder(), _td = new TextDecoder();
const gpJSON = o => new Blob([JSON.stringify(o, null, 1)], { type: 'application/json' });
const gpSafe = s => String(s).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'x';
function gpId(prefix, name, used) {
  let b = (prefix + '-' + String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).slice(0, 56).replace(/-+$/, '');
  if (!/^[a-z]/.test(b)) b = 'x' + b;
  let id = b, n = 2; while (used.has(id)) id = b + '-' + (n++); used.add(id); return id;
}
async function gpShaBytes(u8) { return sha256(u8); }
const gpNum = v => Number.isFinite(v) ? v : 0;

/* ---------- CRS mapping ---------- */
function gpCrsOut(c) {
  c = c || { kind: 'none' };
  const o = { xyUnit: 'm' };
  switch (c.kind) {
    case 'utm': return { kind: 'epsg', epsg: (c.south ? 32700 : 32600) + (c.zone || 36), xyUnit: 'm' };
    case 'wgs84': return { kind: 'epsg', epsg: 4326, xyUnit: 'm' };
    case 'itm': return { kind: 'epsg', epsg: 2039, xyUnit: 'm' };
    case 'bng': return { kind: 'epsg', epsg: 27700, xyUnit: 'm' };
    case 'merc': return { kind: 'epsg', epsg: 3857, xyUnit: 'm' };
    default: return { kind: 'local', xyUnit: 'm' };
  }
}
function gpCrsIn(gc, ext) {
  if (ext && ext.viewerCrs && typeof ext.viewerCrs === 'object') {
    const back = gpCrsOut(ext.viewerCrs);
    if (!gc || (back.kind === gc.kind && back.epsg === gc.epsg)) return { crs: ext.viewerCrs, note: null };
  }
  if (!gc || gc.kind !== 'epsg') return { crs: { kind: 'none' }, note: 'CRS is local or missing: viewer CRS set to "none"' };
  const e = gc.epsg;
  if (e >= 32601 && e <= 32660) return { crs: { kind: 'utm', zone: e - 32600, south: false }, note: null };
  if (e >= 32701 && e <= 32760) return { crs: { kind: 'utm', zone: e - 32700, south: true }, note: null };
  const m = { 4326: 'wgs84', 2039: 'itm', 27700: 'bng', 3857: 'merc' }[e];
  if (m) return { crs: { kind: m }, note: null };
  return { crs: { kind: 'none' }, note: 'EPSG:' + e + ' is not one of the viewer CRS kinds: viewer CRS set to "none", coordinates kept as they are' };
}

/* ---------- survey geometry of a dataset (works for the active one and for others) ---------- */
async function gpGeo(d) {
  if (d.file && d.file.virtual) return d.file.geo;
  let sg = (S.segy && S.segy.file === d.file) ? S.segy : null;
  if (!sg) { sg = new Segy(d.file); await sg.init(+$('byteIL').value, +$('byteXL').value); try { sg.aff = await segAff(sg) } catch (e) { sg.aff = null } }
  const aff = sg.aff || null;
  const g = { is3d: !!sg.is3d, ns: sg.ns, dt: sg.dt, le: !!sg.le, fmt: sg.fmt, byteIL: sg.byteIL, byteXL: sg.byteXL, aff, affSrc: aff ? aff.src : 'none' };
  if (sg.is3d) Object.assign(g, { nIL: sg.nIL, nXL: sg.nXL, il0: sg.il0, ilStep: sg.ilStep || 1, xl0: sg.xl0, xlStep: sg.xlStep || 1, regular: sg.regular });
  g.useAff = aff || { x0: 0, y0: 0, dA: [0, 1], dB: [1, 0], src: 'index space' };
  return g;
}
const gpXY = (g, il, xl) => aff2xy(g.useAff, (il - g.il0) / g.ilStep, (xl - g.xl0) / g.xlStep);
const gpILXL = (g, x, y) => { const ab = aff2ab(g.useAff, x, y); return [Math.round(g.il0 + ab[0] * g.ilStep), Math.round(g.xl0 + ab[1] * g.xlStep)]; };

/* ---------- virtual SEG-Y over a GeoProj array cube (lazy, chunk blocks cached) ---------- */
class VirtualSegy {
  constructor(o) { // o: {name, desc, getFile, nI, nX, nT, il0, ilStep, xl0, xlStep, dt, aff, byteIL, byteXL}
    Object.assign(this, o); this.virtual = true; this.type = 'application/octet-stream';
    this.ns = o.nT; this.tsize = 240 + 4 * o.nT; this.ntr = o.nI * o.nX; this.size = 3600 + this.ntr * this.tsize;
    this.C = (o.desc.chunks || [o.nI, o.nX, o.nT]).slice(); while (this.C.length < 3) this.C.unshift(1);
    this.cache = new Map(); this.cacheMax = Math.max(2, Math.floor(300e6 / (4 * this.C[0] * o.nX * o.nT))); this.blocksDecoded = 0;
    const a = o.aff || { x0: 0, y0: 0, dA: [0, 1], dB: [1, 0] };
    this.geo = { is3d: true, ns: o.nT, dt: o.dt, le: false, fmt: 5, byteIL: o.byteIL, byteXL: o.byteXL, aff: o.aff || null, affSrc: o.aff ? 'GeoProj survey' : 'none', nIL: o.nI, nXL: o.nX, il0: o.il0, ilStep: o.ilStep, xl0: o.xl0, xlStep: o.xlStep, regular: true, useAff: a };
    this.binHdr = new Uint8Array(3600); const bv = new DataView(this.binHdr.buffer);
    bv.setUint16(3200 + 16, Math.round(o.dt * 1000), false); bv.setUint16(3200 + 20, o.nT, false); bv.setUint16(3200 + 24, 5, false);
    const txt = _te.encode('C01 Virtual SEG-Y generated from a GeoProj array cube by the seismic viewer. IEEE float, big endian.'); this.binHdr.set(txt.subarray(0, 3200));
  }
  async block(ci) {
    if (this.cache.has(ci)) { const v = this.cache.get(ci); this.cache.delete(ci); this.cache.set(ci, v); return v; }
    const i0 = ci * this.C[0], i1 = Math.min(this.nI, i0 + this.C[0]);
    const data = await decodeArray(this.desc, this.getFile, [[i0, i1], [0, this.nX], [0, this.nT]]); this.blocksDecoded++;
    const v = { i0, i1, data }; this.cache.set(ci, v); while (this.cache.size > this.cacheMax) this.cache.delete(this.cache.keys().next().value); return v;
  }
  traceHeader(t, dv, o) {
    const i = Math.floor(t / this.nX), j = t % this.nX, il = this.il0 + i * this.ilStep, xl = this.xl0 + j * this.xlStep;
    const a = this.aff || { x0: 0, y0: 0, dA: [0, 1], dB: [1, 0] }, xy = aff2xy(a, i, j);
    dv.setInt32(o + 0, t + 1, false); dv.setInt16(o + 70, -100, false); dv.setInt32(o + 72, Math.round(xy[0] * 100), false); dv.setInt32(o + 76, Math.round(xy[1] * 100), false);
    dv.setInt16(o + 114, this.nT, false); dv.setInt16(o + 116, Math.round(this.dt * 1000), false);
    dv.setInt32(+$('byteIL').value - 1 + o, il, false); dv.setInt32(+$('byteXL').value - 1 + o, xl, false);
  }
  async bytes(a, b) {
    a = Math.max(0, a); b = Math.min(this.size, b); const out = new Uint8Array(Math.max(0, b - a)); if (b <= a) return out;
    if (a < 3600) out.set(this.binHdr.subarray(a, Math.min(3600, b)), 0);
    if (b <= 3600) return out;
    const t0 = Math.floor((Math.max(a, 3600) - 3600) / this.tsize), t1 = Math.floor((b - 1 - 3600) / this.tsize);
    const tmp = new ArrayBuffer(this.tsize), tv = new DataView(tmp), tu = new Uint8Array(tmp);
    for (let t = t0; t <= t1; t++) {
      const i = Math.floor(t / this.nX), j = t % this.nX, blk = await this.block(Math.floor(i / this.C[0]));
      tu.fill(0); this.traceHeader(t, tv, 0);
      const base = ((i - blk.i0) * this.nX + j) * this.nT; for (let k = 0; k < this.nT; k++) tv.setFloat32(240 + 4 * k, blk.data[base + k], false);
      const s = 3600 + t * this.tsize, from = Math.max(a, s), to = Math.min(b, s + this.tsize);
      out.set(tu.subarray(from - s, to - s), from - a);
    }
    return out;
  }
  slice(a, b) { const self = this; const p = { size: Math.max(0, Math.min(b, self.size) - Math.max(a, 0)), arrayBuffer: async () => (await self.bytes(a, b)).buffer, text: async () => _td.decode(await self.bytes(a, b)) }; return p; }
  async toBlob() {
    if (this.size > 1.5e9) throw new Error('This cube is too large to turn into a SEG-Y file in the browser (over 1.5 GB)');
    const parts = []; const STEP = 8 << 20; for (let o = 0; o < this.size; o += STEP) parts.push(await this.bytes(o, Math.min(this.size, o + STEP)));
    return new Blob(parts, { type: 'application/octet-stream' });
  }
}

/* ---------- export ---------- */
function gpBytesOf(typed) { return new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength); }
function gpDesc(dtype, shape, unit) { return { dtype, shape, order: 'C', endian: 'little', nodata: null, files: [], compression: 'none', codec: 'none', unit }; }
async function gpPutArray(files, id, dtype, shape, typed, unit) { // layout A: one raw little-endian file + descriptor
  const bin = gpBytesOf(typed).slice(); const d = gpDesc(dtype, shape, unit); d.files = [id + '.bin'];
  files.set('data/' + id + '.bin', new Blob([bin])); files.set('data/' + id + '.json', gpJSON(d));
  return { path: 'data/' + id + '.json', sha: await gpShaBytes(bin) };
}
function gpWalkPaths(o, out) { if (typeof o === 'string') { if (/^(data|external|decks|reports)\//.test(o)) out.add(o) } else if (o && typeof o === 'object') for (const v of Object.values(o)) gpWalkPaths(v, out); return out }
async function gpClosure(item, z, files) { // copy every file an untouched item refers to
  const paths = gpWalkPaths(item, new Set()); const added = [];
  for (const p of paths) {
    if (!z[p]) continue; files.set(p, z[p]); added.push(p);
    if (/^data\/.*\.json$/.test(p)) { try { const d = JSON.parse(await z[p].text()); const dir = p.split('/').slice(0, -1).join('/'); for (const f of [...(d.files || []), ...(d.chunkIndex || []).map(e => e.f)]) { const fp = dir + '/' + f; if (z[fp]) files.set(fp, z[fp]) } } catch (e) { } }
  }
  return added;
}

async function gpExport(opts) {
  opts = opts || {};
  projStash();
  const rep = { notes: [], lossy: [], preserved: [], items: 0 };
  const gp = PROJ.gp || null, z = gp ? gp.files : {}, om = gp ? gp.manifest : null;
  const used = new Set(), files = new Map(), items = [], consumed = new Set();
  const origItem = id => om && (om.items || []).find(x => x.id === id);
  const totalSize = PROJ.datasets.reduce((a, d) => a + (d.file && !d.file.virtual ? d.file.size : 0), 0);
  const embed = !(totalSize > 1.5e9) && !opts.linkSeismic; if (!embed) rep.notes.push('Seismic files are over 1.5 GB in total: stored as linked (the file name and size only). Re-select them when you open the project.');
  const views = { datasets: [], active: PROJ.active };
  for (const d of PROJ.datasets) {
    const dv = { id: d.id, type: d.type, name: d.name, state: d.state || null, crs: d.crs || null, dims: d.dims, ns: d.ns, dt: d.dt, picks: [] };
    if (d.type === 'seismic3d' || d.type === 'seismic2d') {
      const g = await gpGeo(d); let seisId, sitem;
      if (d.file.virtual) { // came from a GeoProj array cube: keep the original item and its array files
        seisId = d.file.gpId; sitem = JSON.parse(JSON.stringify(d.file.origItem)); consumed.add(seisId); used.add(seisId);
        await gpClosure(sitem, d.file.z, files);
        rep.notes.push('"' + d.name + '": array cube kept as it was (not turned into SEG-Y).');
      } else {
        seisId = gpId('seis', d.name, used); sitem = { id: seisId, type: d.type, name: d.name, storage: embed ? 'external' : 'linked', domain: 'time' };
        const oi = d.gpId ? origItem(d.gpId) : null; if (oi) { sitem = Object.assign({}, oi, sitem); consumed.add(oi.id); used.delete(seisId); seisId = oi.id; sitem.id = oi.id; used.add(oi.id) }
        const fp = 'external/' + seisId + '_' + gpSafe(d.file.name);
        if (embed) { files.set(fp, d.file); sitem.external = fp } else sitem.link = { name: d.file.name, size: d.file.size };
        sitem.segy = { byteLocations: { inline: g.byteIL, xline: g.byteXL, x: 73, y: 77 }, endian: g.le ? 'little' : 'big', sampleFormat: ({ 1: 'ibm32', 2: 'int32', 3: 'int16', 5: 'ieee32', 8: 'int8' })[g.fmt] || String(g.fmt) };
        sitem.samples = { start: 0, step: g.dt, count: g.ns, unit: 'ms' };
        if (g.is3d) {
          const a = g.useAff; sitem.survey = { inlineRange: [g.il0, g.il0 + (g.nIL - 1) * g.ilStep, g.ilStep], xlineRange: [g.xl0, g.xl0 + (g.nXL - 1) * g.xlStep, g.xlStep], origin: [a.x0, a.y0], inlineVector: [a.dA[0] / g.ilStep, a.dA[1] / g.ilStep], xlineVector: [a.dB[0] / g.xlStep, a.dB[1] / g.xlStep] };
          if (!g.aff) { sitem.source = Object.assign({}, sitem.source, { notes: 'No coordinates in the trace headers: x = crossline index, y = inline index (index space).' }); rep.notes.push('"' + d.name + '": no map coordinates in the file, picks are stored in index space (x = crossline index, y = inline index).') }
          if (g.regular === false) rep.notes.push('"' + d.name + '": the cube is irregular in the viewer; the survey box is only approximate.');
        }
      }
      items.push(sitem);
      // picks
      const st = d.state; const sitems = (st && st.items) || [];
      for (let ix = 0; ix < sitems.length; ix++) {
        const it = sitems[ix]; if (!it.points || !it.points.length) continue;
        if (it.name.endsWith(GP_SAMPLED)) { rep.lossy.push('"' + it.name + '" is a display copy sampled from a grid: it is not written back, the original grid is kept.'); continue }
        if (!g.is3d) { rep.lossy.push('"' + it.name + '" on 2D line "' + d.name + '": picks are kept in the viewer state only (not as GeoProj surfaces).'); continue }
        const kind = it.kind === 'fault' ? 'fault' : 'horizon'; const oPick = om && (om.items || []).find(x => x.type === kind && x.name === it.name && x.seismicId === seisId && !consumed.has(x.id)); let gid;
        if (oPick) { gid = oPick.id; used.add(gid); consumed.add(gid) } else gid = gpId(kind === 'fault' ? 'flt' : 'hz', d.name + '-' + it.name, used);
        const pts = it.points, n = pts.length; const xyz = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { const xy = gpXY(g, pts[i].il, pts[i].xl); xyz[3 * i] = xy[0]; xyz[3 * i + 1] = xy[1]; xyz[3 * i + 2] = pts[i].t }
        const base = { id: gid, type: kind, name: it.name, storage: 'embedded', domain: 'time', seismicId: seisId, source: { origin: 'seismic-viewer picks', notes: 'x, y in project CRS, z = two-way time in ms' } };
        if (kind === 'horizon') {
          const a = await gpPutArray(files, gid, 'float32', [n, 3], xyz, 'x,y m; z ms'); base.surface = { points: a.path }; base.pick = { method: 'manual' };
          dv.picks.push({ idx: ix, gpId: gid, sha: a.sha });
        } else {
          const stk = []; let cur = null; const order = []; for (const p of pts) { const k = p.stick || 0; if (!order.includes(k)) order.push(k) }
          const off = [0], seq = new Float32Array(n * 3); let w = 0; const sticksOf = {}; for (let i = 0; i < n; i++) (sticksOf[pts[i].stick || 0] = sticksOf[pts[i].stick || 0] || []).push(i);
          for (const k of order) { for (const i of sticksOf[k]) { seq[3 * w] = xyz[3 * i]; seq[3 * w + 1] = xyz[3 * i + 1]; seq[3 * w + 2] = xyz[3 * i + 2]; w++ } off.push(w) }
          const a = await gpPutArray(files, gid, 'float32', [n, 3], seq, 'x,y m; z ms'); const o = await gpPutArray(files, gid + '-offsets', 'int32', [off.length], new Int32Array(off), 'index');
          base.kind = 'sticks'; base.sticks = { points: a.path, offsets: o.path }; dv.picks.push({ idx: ix, gpId: gid, sha: a.sha, order });
        }
        items.push(oPick ? Object.assign({}, oPick, base) : base);
      }
      dv.gpSeis = seisId;
    } else if (d.type === 'well') {
      const gid = gpId('well', d.name, used), fp = 'external/' + gid + '_' + gpSafe(d.file.name); files.set(fp, d.file);
      const w = { id: gid, type: 'well', name: d.name, storage: 'external', external: fp, surface: { kb: gpNum(d.w && d.w.kb), elevationUnit: (d.w && d.w.depthUnit) || 'm' } };
      if (d.tops && d.tops.length) w.tops = d.tops.map(t => ({ name: t.name, md: t.md }));
      items.push(w); dv.gpId = gid;
    } else if (d.type === 'shape') {
      const gid = gpId('culture', d.name, used); const ext = {}; const b0 = 'external/' + gid + '_' + gpSafe(d.file.name); files.set(b0, d.file); ext.shp = b0;
      for (const k of ['dbf', 'prj']) if (d.extra && d.extra[k]) { const p = 'external/' + gid + '_' + gpSafe(d.extra[k].name); files.set(p, d.extra[k]); ext[k] = p }
      const c = { id: gid, type: 'culture', name: d.name, storage: 'external', external: ext }; items.push(c); dv.gpId = gid;
    }
    views.datasets.push(dv);
  }
  // keep every item this app does not understand, unchanged (spec: preservation)
  let nKept = 0;
  if (om) for (const it of om.items || []) {
    if (consumed.has(it.id)) continue;
    const mine = ['seismic3d', 'seismic2d', 'horizon', 'fault', 'well', 'culture'];
    if (mine.includes(it.type) && gp.consumed && gp.consumed.has(it.id)) continue; // user removed it in the viewer
    if (used.has(it.id)) it.id = it.id; items.push(it); used.add(it.id); await gpClosure(it, z, files); nKept++; rep.preserved.push(it.type + ' "' + it.name + '"');
  }
  const now = new Date().toISOString();
  const man = om ? JSON.parse(JSON.stringify(om)) : {};
  man.format = 'geoproj'; man.formatVersion = GP_FORMAT_VERSION;
  man.project = Object.assign({}, man.project, { name: PROJ.name, uuid: (man.project && man.project.uuid) || (crypto.randomUUID ? crypto.randomUUID() : '00000000-0000-4000-8000-' + String(Date.now()).padStart(12, '0')), created: (man.project && man.project.created) || now, modified: now });
  man.crs = Object.assign({}, man.crs && man.crs.kind === 'epsg' || (man.crs && man.crs.kind === 'local') ? man.crs : {}, gpCrsOut(PROJ.crs));
  man.generator = [...(man.generator || []), { app: GP_APP, version: 'viewer ' + GPV, time: now }];
  man.items = items;
  man.views = Object.assign({}, man.views || {}); man.views[GP_APP] = views;
  man.extensions = Object.assign({}, man.extensions || {}); man.extensions[GP_NS] = { viewerCrs: PROJ.crs, adapterVersion: GPV, note: 'Viewer CRS object kept for exact round trip. EPSG:4326 coordinates are degrees, GeoProj xyUnit only allows m or ft.' };
  // unknown preserved files that no kept item pointed to (e.g. extra folders) are not copied: only referenced files are.
  files.set('project.json', gpJSON(man));
  const ents = [{ name: 'project.json', blob: files.get('project.json') }];
  for (const [k, v] of files) if (k !== 'project.json') ents.push({ name: k, blob: v });
  if (ents.length > 65000) throw new Error('Too many files for a zip (over 65,000). Use fewer or larger arrays.');
  for (const e of ents) if (e.blob && e.blob.virtual) e.blob = await e.blob.toBlob();
  rep.items = items.length; rep.kept = nKept;
  return { blob: await zipBuild(ents), man, report: rep };
}

/* ---------- import ---------- */
const gpSafePath = p => typeof p === 'string' && !p.startsWith('/') && !p.includes('\\') && !p.split('/').includes('..');
async function gpReadArr(z, descPath, region) {
  if (!gpSafePath(descPath) || !z[descPath]) throw new Error('missing array ' + descPath);
  const d = JSON.parse(await z[descPath].text()); const dir = descPath.split('/').slice(0, -1).join('/');
  const getFile = async f => { const b = z[dir + '/' + f]; return b ? new Uint8Array(await b.arrayBuffer()) : null };
  if (!d.chunkIndex) { // layout A
    const parts = []; for (const f of d.files) { const u = await getFile(f); if (!u) throw new Error('missing data file ' + f); parts.push(u) }
    const tot = parts.reduce((a, p) => a + p.length, 0), buf = new ArrayBuffer(tot); let o = 0; for (const p of parts) { new Uint8Array(buf, o, p.length).set(p); o += p.length }
    const T = { float32: Float32Array, float64: Float64Array, int32: Int32Array, int16: Int16Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, int8: Int8Array }[d.dtype]; return { desc: d, data: new T(buf) };
  }
  d.chunks = d.chunks || d.shape; return { desc: d, data: await decodeArray(d, getFile, region || null), getFile };
}
async function gpImport(blob) {
  const z = await zipRead(blob); const mb = z['project.json']; if (!mb) throw new Error('project.json missing: not a GeoProj file');
  const man = JSON.parse(await mb.text()); const rep = { opened: [], lossy: [], preserved: [], warnings: [] };
  if (man.format !== 'geoproj') throw new Error('Not a GeoProj file (format field is "' + man.format + '")');
  const vm = /^(\d+)\.(\d+)\.(\d+)(-draft\d+)?$/.exec(man.formatVersion || ''); if (!vm) throw new Error('GeoProj formatVersion missing or invalid');
  if (+vm[1] !== 1) throw new Error('This GeoProj file has major version ' + vm[1] + ', which this viewer cannot open');
  if (vm[4]) rep.warnings.push('Draft format version ' + man.formatVersion + ' (may change before 1.0.0).');
  if (!Array.isArray(man.items)) throw new Error('GeoProj manifest has no items list');
  const ids = new Set(); for (const it of man.items) { if (!it || typeof it.id !== 'string' || ids.has(it.id)) throw new Error('GeoProj manifest has a bad or duplicate item id'); ids.add(it.id) }
  for (const it of man.items) for (const p of gpWalkPaths(it, new Set())) if (!gpSafePath(p)) throw new Error('Unsafe path in item ' + it.id);
  const ext = (man.extensions || {})[GP_NS] || null; const vw = ((man.views || {})[GP_APP]) || null;
  const cr = gpCrsIn(man.crs, ext); if (cr.note) rep.warnings.push(cr.note);
  const vman = { format: 'seismic-viewer-project', version: 1, created: man.project && man.project.created, name: (man.project && man.project.name) || 'GeoProj project', crs: cr.crs, active: null, datasets: [] };
  const vz = {}; const consumed = new Set(); let nid = 1;
  const vdOf = id => vw && (vw.datasets || []).find(x => x.gpSeis === id || x.gpId === id);
  const toFile = (blobx, name) => new File([blobx], name);
  for (const it of man.items) {
    if (it.type === 'seismic3d' || it.type === 'seismic2d') {
      const vd = vdOf(it.id); const id = 'd' + (nid++); let fileObj = null, fileName;
      if (it.external && z[it.external]) { fileName = it.external.split('/').pop().replace(/^[^_]*_/, ''); fileObj = toFile(z[it.external], fileName) }
      else if (it.array && it.survey && it.type === 'seismic3d') {
        const desc = JSON.parse(await z[it.array].text()); const dir = it.array.split('/').slice(0, -1).join('/');
        const sv = it.survey, [nI, nX, nT] = desc.shape; const il0 = sv.inlineRange[0], ilStep = sv.inlineRange[2] || 1, xl0 = sv.xlineRange[0], xlStep = sv.xlineRange[2] || 1;
        const aff = { x0: sv.origin[0], y0: sv.origin[1], dA: [sv.inlineVector[0] * ilStep, sv.inlineVector[1] * ilStep], dB: [sv.xlineVector[0] * xlStep, sv.xlineVector[1] * xlStep], src: 'GeoProj survey' };
        if (!desc.chunkIndex) { const whole = await gpReadArr(z, it.array); desc.chunkIndex = [{ f: desc.files[0], bytes: 0 }]; desc.chunks = desc.shape.slice(); desc.codec = 'none'; desc.filters = [] }
        desc.chunks = desc.chunks || desc.shape;
        const getFile = async f => { const b = z[dir + '/' + f]; return b ? new Uint8Array(await b.arrayBuffer()) : null };
        if (it.samples && it.samples.unit && it.samples.unit !== 'ms') rep.warnings.push('"' + it.name + '": sample unit is ' + it.samples.unit + ', the viewer assumes ms.');
        fileName = gpSafe(it.name) + '.virtual.sgy';
        fileObj = new VirtualSegy({ name: fileName, desc, getFile, nI, nX, nT, il0, ilStep, xl0, xlStep, dt: (it.samples && it.samples.step) || 4, aff, byteIL: +$('byteIL').value, byteXL: +$('byteXL').value });
        fileObj.gpId = it.id; fileObj.origItem = it; fileObj.z = z;
        rep.opened.push('"' + it.name + '": array cube ' + nI + ' x ' + nX + ' x ' + nT + ' opened lazily (read as a virtual SEG-Y, chunks decoded on demand).');
      } else if (it.storage === 'linked') { rep.warnings.push('"' + it.name + '" is linked (' + ((it.link && it.link.name) || '?') + '): open that SEG-Y file in the viewer to use it. Not loaded.'); rep.preserved.push(it.type + ' "' + it.name + '" (linked, not loaded)'); continue }
      else { rep.preserved.push(it.type + ' "' + it.name + '" (no SEG-Y or array the viewer can open)'); continue }
      consumed.add(it.id); const key = 'data/' + id + '_' + gpSafe(fileName); vz[key] = fileObj;
      const m = { id, type: it.type, name: it.name, file: key, origName: fileName, size: fileObj.size, dims: vd ? vd.dims : (it.type === 'seismic3d' && it.survey ? '' : ''), ns: it.samples ? it.samples.count : 0, dt: it.samples ? it.samples.step : 0, state: vd ? vd.state : null, crs: vd ? vd.crs : null, gpId: it.id };
      vman.datasets.push(m);
      // picks
      const surf = man.items.filter(x => (x.type === 'horizon' || x.type === 'fault') && x.seismicId === it.id);
      const st = m.state ? JSON.parse(JSON.stringify(m.state)) : { version: 1, file: null, items: [], vol: null };
      const geo = fileObj.virtual ? fileObj.geo : null; // for SEG-Y files geometry is parsed later: picks from x,y need it, so they are resolved after load
      const known = new Map((vd && vd.picks || []).map(p => [p.gpId, p]));
      m.pendingPicks = [];
      for (const s of surf) {
        consumed.add(s.id); const pk = known.get(s.id);
        const parr = s.type === 'horizon' ? (s.surface && s.surface.points) : (s.sticks && s.sticks.points);
        if (s.type === 'horizon' && s.surface && s.surface.grid && s.surface.z) { consumed.delete(s.id); rep.preserved.push('horizon "' + s.name + '" (gridded surface, kept unchanged on save)'); m.pendingPicks.push({ gpId: s.id, kind: 'horizon', name: s.name + GP_SAMPLED, grid: s.surface }); continue }
        if (!parr || !z[parr]) { rep.preserved.push(s.type + ' "' + s.name + '" (no points array the viewer can read)'); consumed.delete(s.id); continue }
        const a = await gpReadArr(z, parr); const sha = await gpShaBytes(gpBytesOf(a.data)); let off = null;
        if (s.type === 'fault') { if (s.sticks.offsets && z[s.sticks.offsets]) off = (await gpReadArr(z, s.sticks.offsets)).data; }
        m.pendingPicks.push({ gpId: s.id, kind: s.type, name: s.name, xyz: a.data, off, native: pk && pk.sha === sha ? pk : null });
      }
      m.stateObj = st; m.vdPicks = vd && vd.picks || [];
    } else if (it.type === 'well' && it.external && z[it.external]) {
      consumed.add(it.id); const id = 'd' + (nid++); const vd = vdOf(it.id); const fn = it.external.split('/').pop().replace(/^[^_]*_/, '');
      vz['data/' + id + '_' + fn] = z[it.external]; vman.datasets.push({ id, type: 'well', name: it.name, file: 'data/' + id + '_' + fn, origName: fn, size: z[it.external].size, state: vd ? vd.state : null, crs: vd ? vd.crs : null, gpId: it.id });
    } else if (it.type === 'culture' && it.external && it.external.shp && z[it.external.shp]) {
      consumed.add(it.id); const id = 'd' + (nid++); const vd = vdOf(it.id); const fn = it.external.shp.split('/').pop().replace(/^[^_]*_/, '');
      const md = { id, type: 'shape', name: it.name, file: 'data/' + id + '_' + fn, origName: fn, size: z[it.external.shp].size, state: null, crs: vd ? vd.crs : null, extra: {}, gpId: it.id };
      vz[md.file] = z[it.external.shp]; for (const k of ['dbf', 'prj']) if (it.external[k] && z[it.external[k]]) { md.extra[k] = 'data/' + id + '_' + it.external[k].split('/').pop().replace(/^[^_]*_/, ''); vz[md.extra[k]] = z[it.external[k]] }
      vman.datasets.push(md);
    }
  }
  for (const it of man.items) if (!consumed.has(it.id) && !(['horizon', 'fault'].includes(it.type) && it.seismicId && consumed.has(it.seismicId) && it.surface && it.surface.grid)) rep.preserved.push(it.type + ' "' + it.name + '"' + (['horizon', 'fault'].includes(it.type) ? ' (not tied to a seismic dataset the viewer opened)' : ' (not supported by the viewer, kept unchanged on save)'));
  const first = vman.datasets.find(x => x.type === 'seismic3d' || x.type === 'seismic2d'); vman.active = (vw && vman.datasets.find(x => x.gpId === (vw.datasets.find(q => q.id === vw.active) || {}).gpSeis) || first || {}).id || null;
  // reuse the viewer's own project loader, then resolve picks that need the geometry
  PROJ.gp = { manifest: man, files: z, consumed };
  const pend = vman.datasets.filter(m => m.pendingPicks);
  for (const m of pend) { m.__pp = m.pendingPicks; delete m.pendingPicks; m.state = m.stateObj; delete m.stateObj; delete m.vdPicks }
  await projLoadFromManifest(vman, vz);
  PROJ.name = vman.name;
  // map viewer ids to GeoProj ids (so the next export keeps the same ids)
  for (const d of PROJ.datasets) { const m = vman.datasets.find(x => x.id === d.id); if (m) d.gpId = m.gpId }
  for (const m of pend) await gpApplyPicks(PROJ.datasets.find(x => x.id === m.id), m, vw, rep);
  const act = PROJ.datasets.find(d => d.id === PROJ.active); if (act && act.state && S.segy && act.file === S.segy.file) { applyState(act.state); draw() }
  projRender();
  return { man, report: rep };
}
async function gpApplyPicks(d, m, vw, rep) {
  const g = await gpGeo(d); const st = d.state || { version: 1, file: null, items: [], vol: null }; d.state = st; st.items = st.items || [];
  const vd = vw && (vw.datasets || []).find(x => x.gpSeis === d.gpId);
  const COLORS = ['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#0072b2', '#d55e00', '#cc79a7'];
  for (const p of m.__pp) {
    if (p.native && vd) { const ix = p.native.idx; if (st.items[ix]) { rep.opened.push((p.kind === 'fault' ? 'Fault' : 'Horizon') + ' "' + p.name + '": picks restored exactly as saved by the viewer (unchanged since).'); continue } }
    let pts = [];
    if (p.xyz) {
      const n = p.xyz.length / 3; let stickOf = null;
      if (p.kind === 'fault' && p.off) { stickOf = new Int32Array(n); for (let s = 0; s + 1 < p.off.length; s++) for (let i = p.off[s]; i < p.off[s + 1]; i++) stickOf[i] = s }
      for (let i = 0; i < n; i++) { const q = gpILXL(g, p.xyz[3 * i], p.xyz[3 * i + 1]); pts.push({ il: q[0], xl: q[1], t: p.xyz[3 * i + 2], ...(p.kind === 'fault' ? { stick: stickOf ? stickOf[i] : 0 } : {}) }) }
      if (p.native === null && vd && (vd.picks || []).some(x => x.gpId === p.gpId)) rep.lossy.push((p.kind === 'fault' ? 'Fault' : 'Horizon') + ' "' + p.name + '" was changed outside the viewer: picks re-derived from x, y, z and snapped to the nearest inline/crossline (rounding).');
      else if (!(vd && (vd.picks || []).some(x => x.gpId === p.gpId))) rep.lossy.push((p.kind === 'fault' ? 'Fault' : 'Horizon') + ' "' + p.name + '" came from another application: x, y, z snapped to the nearest inline/crossline.');
    } else if (p.grid) { // gridded horizon -> picks (LOSSY)
      const gr = p.grid.grid, zz = await gpReadArr(vw ? PROJ.gp.files : PROJ.gp.files, p.grid.z); const nx = gr.nx, ny = gr.ny; const step = Math.max(1, Math.ceil(Math.sqrt(nx * ny / 40000)));
      const seen = new Set(); let nn = 0, skipped = 0;
      for (let j = 0; j < ny; j += step) for (let i = 0; i < nx; i += step) {
        const zv = zz.data[j * nx + i]; if (!Number.isFinite(zv)) { skipped++; continue }
        const x = gr.origin[0] + i * gr.dx, y = gr.origin[1] + j * gr.dy; const q = gpILXL(g, x, y);
        if (g.is3d && (q[0] < g.il0 || q[0] > g.il0 + (g.nIL - 1) * g.ilStep || q[1] < g.xl0 || q[1] > g.xl0 + (g.nXL - 1) * g.xlStep)) { skipped++; continue }
        const k = q[0] + ',' + q[1]; if (seen.has(k)) continue; seen.add(k); pts.push({ il: q[0], xl: q[1], t: zv }); nn++
      }
      rep.lossy.push('Horizon "' + p.name + '" is a gridded surface (' + nx + ' x ' + ny + '): sampled into ' + nn + ' picks (every ' + step + (step === 1 ? ' node' : ' nodes') + '), ' + skipped + ' nodes skipped (outside the survey or no data). This is LOSSY: the picks are not the original grid.');
    }
    if (!pts.length) continue;
    const kp = vd && (vd.picks || []).find(x => x.gpId === p.gpId); if (kp && st.items[kp.idx]) { st.items[kp.idx].points = pts; continue }
    st.items.push({ kind: p.kind === 'fault' ? 'fault' : 'horizon', name: p.name, color: COLORS[st.items.length % COLORS.length], marker: MARKERS[st.items.length % MARKERS.length], visible: true, points: pts, faultV: 0, cut: false });
  }
  delete m.__pp;
}

/* ---------- buttons ---------- */
(function () {
  const root = document.getElementById('projSave'); if (!root || !root.parentNode) return;
  const row = root.parentNode; const mk = (id, text, title) => { const b = document.createElement('button'); b.id = id; b.textContent = text; b.title = title; return b };
  const bx = mk('gpExport', 'Export GeoProj', 'Save the project as a GeoProj zip (draft3, private format of the author). SEG-Y and LAS files are kept as they are; picks become x/y/time points. Not a Petrel project, not tested in Petrel. Nothing is uploaded.');
  const bi = mk('gpImport', 'Import GeoProj', 'Open a GeoProj zip. Items the viewer does not understand are kept unchanged when you export again.');
  const inp = document.createElement('input'); inp.type = 'file'; inp.id = 'gpFile'; inp.hidden = true; inp.accept = '.zip,.geoproj';
  row.append(bx, bi, inp);
  const say = t => { try { status(t) } catch (e) { } };
  const showReport = (title, r) => {
    const L = []; if (r.lossy && r.lossy.length) L.push('LOSSY / CHANGED:\n- ' + r.lossy.join('\n- ')); if (r.preserved && r.preserved.length) L.push('KEPT UNCHANGED (not shown in the viewer):\n- ' + r.preserved.join('\n- ')); if (r.warnings && r.warnings.length) L.push('NOTES:\n- ' + r.warnings.join('\n- ')); if (r.notes && r.notes.length) L.push('NOTES:\n- ' + r.notes.join('\n- ')); if (r.opened && r.opened.length) L.push('OPENED:\n- ' + r.opened.join('\n- '));
    window.GeoProjIO.lastReport = r; if (L.length && !window.__gpQuiet) alert(title + '\n\n' + L.join('\n\n'));
  };
  bx.onclick = async () => { try { say('Building GeoProj file…'); const o = await gpExport(); const a = document.createElement('a'); a.href = URL.createObjectURL(o.blob); a.download = gpSafe(PROJ.name) + '.geoproj.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); say('GeoProj saved (' + o.report.items + ' items, ' + (o.blob.size / 1048576).toFixed(1) + ' MB). Nothing was uploaded.'); showReport('GeoProj export', o.report) } catch (e) { console.error(e); say('Cannot export GeoProj: ' + e.message) } };
  bi.onclick = () => inp.click();
  inp.onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { say('Opening GeoProj…'); const o = await gpImport(f); say('GeoProj opened: ' + PROJ.name); showReport('GeoProj import', o.report) } catch (er) { console.error(er); say('Cannot open GeoProj: ' + er.message) } };
})();
window.GeoProjIO = { version: GPV, formatVersion: GP_FORMAT_VERSION, exportProject: gpExport, importProject: gpImport, VirtualSegy, lastReport: null };

})();
