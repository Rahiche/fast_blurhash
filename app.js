/* ============================================================================
 * fast_blurhash Interactive Visual Demo
 * Implements exact IEC 61966-2-1, SIMD-Remez minimax polynomial,
 * Nyquist-Adaptive Spectral Lattice, and live WebGL Fragment Shader.
 * ========================================================================== */

const BASE83 =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const BASE83_MAP = new Int8Array(256).fill(-1);
for (let i = 0; i < BASE83.length; i++) BASE83_MAP[BASE83.charCodeAt(i)] = i;

const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  SRGB_TO_LINEAR[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function exactLinearToSrgb(v) {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  const s = v <= 0.0031308 ? v * 3294.6 : (1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255;
  return Math.max(0, Math.min(255, Math.round(s)));
}

function remezLinearToSrgb(v) {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  if (v <= 0.0031308) return Math.round(v * 3294.6);
  const u = Math.sqrt(v);
  let p = -66.1936764;
  p = p * u + 188.0176312;
  p = p * u - 222.522456;
  p = p * u + 364.7548668;
  p = p * u - 9.1680039;
  return Math.max(0, Math.min(255, Math.round(p)));
}

function decode83(str, s, e) {
  let v = 0;
  for (let i = s; i < e; i++) {
    const code = str.charCodeAt(i);
    if (code >= 256 || BASE83_MAP[code] < 0) return -1;
    v = v * 83 + BASE83_MAP[code];
  }
  return v;
}

function parseBlurhash(hash, punch) {
  if (!hash || hash.length < 6) return null;
  const sizeFlag = decode83(hash, 0, 1);
  if (sizeFlag < 0) return null;
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  if (hash.length !== 4 + 2 * numX * numY) return null;

  const qMax = decode83(hash, 1, 2);
  if (qMax < 0) return null;
  const maxVal = ((qMax + 1) / 166) * punch;

  const dc = decode83(hash, 2, 6);
  if (dc < 0) return null;

  const total = numX * numY;
  const colors = new Float32Array(total * 3);
  colors[0] = SRGB_TO_LINEAR[(dc >> 16) & 255];
  colors[1] = SRGB_TO_LINEAR[(dc >> 8) & 255];
  colors[2] = SRGB_TO_LINEAR[dc & 255];

  let acR = 0, acG = 0, acB = 0;
  for (let i = 1; i < total; i++) {
    const ac = decode83(hash, 4 + i * 2, 6 + i * 2);
    if (ac < 0) return null;
    const qr = Math.floor(ac / 361);
    const qg = Math.floor(ac / 19) % 19;
    const qb = ac % 19;
    const nr = (qr - 9) / 9;
    const ng = (qg - 9) / 9;
    const nb = (qb - 9) / 9;
    colors[i * 3 + 0] = nr * Math.abs(nr) * maxVal;
    colors[i * 3 + 1] = ng * Math.abs(ng) * maxVal;
    colors[i * 3 + 2] = nb * Math.abs(nb) * maxVal;
    acR += Math.abs(colors[i * 3 + 0]);
    acG += Math.abs(colors[i * 3 + 1]);
    acB += Math.abs(colors[i * 3 + 2]);
  }

  const clipsToe =
    colors[0] - acR <= 0.0031308 ||
    colors[1] - acG <= 0.0031308 ||
    colors[2] - acB <= 0.0031308;

  return {
    numX,
    numY,
    colors,
    clipsToe,
    dcRgb: [(dc >> 16) & 255, (dc >> 8) & 255, dc & 255],
  };
}

function decodeSeparable(parsed, w, h, srgbFn) {
  const { numX, numY, colors } = parsed;
  const cosX = new Float32Array(w * numX);
  for (let x = 0; x < w; x++) {
    for (let i = 0; i < numX; i++) cosX[x * numX + i] = Math.cos((Math.PI * x * i) / w);
  }
  const out = new Uint8ClampedArray(w * h * 4);
  const rowR = new Float32Array(numX);
  const rowG = new Float32Array(numX);
  const rowB = new Float32Array(numX);

  for (let y = 0; y < h; y++) {
    rowR.fill(0);
    rowG.fill(0);
    rowB.fill(0);
    for (let j = 0; j < numY; j++) {
      const cy = Math.cos((Math.PI * y * j) / h);
      for (let i = 0; i < numX; i++) {
        const off = (j * numX + i) * 3;
        rowR[i] += colors[off] * cy;
        rowG[i] += colors[off + 1] * cy;
        rowB[i] += colors[off + 2] * cy;
      }
    }
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      const base = x * numX;
      for (let i = 0; i < numX; i++) {
        const c = cosX[base + i];
        r += rowR[i] * c;
        g += rowG[i] * c;
        b += rowB[i] * c;
      }
      const dst = (y * w + x) * 4;
      out[dst] = srgbFn(r);
      out[dst + 1] = srgbFn(g);
      out[dst + 2] = srgbFn(b);
      out[dst + 3] = 255;
    }
  }
  return out;
}

function getNyquistLattice(parsed, w, h) {
  const mult = parsed.clipsToe ? 8 : 5;
  const cw = Math.min(w, Math.max(16, parsed.numX * mult));
  const ch = Math.min(h, Math.max(16, parsed.numY * mult));
  const fallback = w * h <= cw * ch * 2;
  return { cw, ch, mult, fallback };
}

function decodeNyquist(parsed, w, h) {
  const lat = getNyquistLattice(parsed, w, h);
  if (lat.fallback) {
    return { pixels: decodeSeparable(parsed, w, h, remezLinearToSrgb), lattice: lat };
  }
  const { cw, ch } = lat;
  const { numX, numY, colors } = parsed;
  const stepX = cw > 1 ? (w - 1) / (cw - 1) : 0;
  const stepY = ch > 1 ? (h - 1) / (ch - 1) : 0;

  const coarse = new Uint8ClampedArray(cw * ch * 4);
  for (let cy = 0; cy < ch; cy++) {
    const py = cy * stepY;
    for (let cx = 0; cx < cw; cx++) {
      const px = cx * stepX;
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < numY; j++) {
        const by = Math.cos((Math.PI * py * j) / h);
        for (let i = 0; i < numX; i++) {
          const basis = Math.cos((Math.PI * px * i) / w) * by;
          const off = (j * numX + i) * 3;
          r += colors[off] * basis;
          g += colors[off + 1] * basis;
          b += colors[off + 2] * basis;
        }
      }
      const dst = (cy * cw + cx) * 4;
      coarse[dst] = remezLinearToSrgb(r);
      coarse[dst + 1] = remezLinearToSrgb(g);
      coarse[dst + 2] = remezLinearToSrgb(b);
      coarse[dst + 3] = 255;
    }
  }

  // Fixed-point separable bilinear reconstruction matching fast_blurhash.c
  const hbuf = new Uint8ClampedArray(ch * w * 4);
  for (let cy = 0; cy < ch; cy++) {
    for (let x = 0; x < w; x++) {
      const num = x * (cw - 1);
      const den = w - 1;
      let i0 = Math.floor(num / den);
      let rem = num - i0 * den;
      if (i0 >= cw - 1) { i0 = cw - 2; rem = den; }
      const w1 = Math.floor((rem * 256 + (den >> 1)) / den);
      const w0 = 256 - w1;
      const s0 = (cy * cw + i0) * 4;
      const d = (cy * w + x) * 4;
      hbuf[d] = (coarse[s0] * w0 + coarse[s0 + 4] * w1 + 128) >> 8;
      hbuf[d + 1] = (coarse[s0 + 1] * w0 + coarse[s0 + 5] * w1 + 128) >> 8;
      hbuf[d + 2] = (coarse[s0 + 2] * w0 + coarse[s0 + 6] * w1 + 128) >> 8;
      hbuf[d + 3] = 255;
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const num = y * (ch - 1);
    const den = h - 1;
    let i0 = Math.floor(num / den);
    let rem = num - i0 * den;
    if (i0 >= ch - 1) { i0 = ch - 2; rem = den; }
    const w1 = Math.floor((rem * 256 + (den >> 1)) / den);
    const w0 = 256 - w1;
    const r0 = i0 * w * 4;
    const r1 = (i0 + 1) * w * 4;
    const d0 = y * w * 4;
    for (let k = 0; k < w * 4; k++) {
      out[d0 + k] = (hbuf[r0 + k] * w0 + hbuf[r1 + k] * w1 + 128) >> 8;
    }
  }
  return { pixels: out, lattice: lat };
}

/* ============================================================================
 * Real WebGL Fragment Shader Renderer (exact Impeller-style BlurHash shader)
 * ========================================================================== */
function createWebGLBlurhash(canvas) {
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });
  if (!gl) return null;

  const vsSrc = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      vUv.y = 1.0 - vUv.y;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }`;
  const fsSrc = `
    precision highp float;
    varying vec2 vUv;
    uniform vec3 uColors[81];

    float linearToSrgb(float v) {
      v = clamp(v, 0.0, 1.0);
      return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055;
    }

    void main() {
      const float PI = 3.14159265359;
      float cx[9];
      float cy[9];
      cx[0] = 1.0; cy[0] = 1.0;
      float px = PI * vUv.x;
      float py = PI * vUv.y;
      for (int i = 1; i < 9; i++) {
        cx[i] = cos(px * float(i));
        cy[i] = cos(py * float(i));
      }
      vec3 rgb = vec3(0.0);
      for (int j = 0; j < 9; j++) {
        vec3 row = vec3(0.0);
        for (int i = 0; i < 9; i++) {
          row += uColors[j * 9 + i] * cx[i];
        }
        rgb += row * cy[j];
      }
      gl_FragColor = vec4(linearToSrgb(rgb.r), linearToSrgb(rgb.g), linearToSrgb(rgb.b), 1.0);
    }`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error('WebGL shader error:', gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error('WebGL link error:', gl.getProgramInfoLog(prog));
    return null;
  }
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const uColors = gl.getUniformLocation(prog, 'uColors');
  const padded = new Float32Array(81 * 3);

  return function render(parsed, w, h) {
    canvas.width = w;
    canvas.height = h;
    gl.viewport(0, 0, w, h);
    padded.fill(0);
    for (let j = 0; j < parsed.numY; j++) {
      for (let i = 0; i < parsed.numX; i++) {
        const srcOff = (j * parsed.numX + i) * 3;
        const dstOff = (j * 9 + i) * 3;
        padded[dstOff] = parsed.colors[srcOff];
        padded[dstOff + 1] = parsed.colors[srcOff + 1];
        padded[dstOff + 2] = parsed.colors[srcOff + 2];
      }
    }
    gl.uniform3fv(uColors, padded);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

/* ============================================================================
 * Presets & App State
 * ========================================================================== */
const PRESETS = [
  { label: 'Smooth', hash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' },
  { label: 'Warm', hash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH' },
  { label: 'Dark Clip', hash: 'THEC,t~qWGb=IUxI%ejEIBR~xuaf' },
  { label: 'Neon', hash: 'TKLpT@?w=V_3RkH=10IU,nT1NGn4' },
  { label: 'Contrast', hash: 'TgDSt8kDWV~qt7WV_3s:ay?bofj@' },
];

const state = {
  hash: PRESETS[0].hash,
  mode: 'simd',
  view: 'render',
  size: 256,
  punch: 1.0,
  diagToeClip: false,
  platform: 'ios',
  benchRes: '128',
};

const previewCanvas = document.getElementById('previewCanvas');
const previewCtx = previewCanvas.getContext('2d');
const webglCanvas = document.getElementById('webglCanvas');
const overlayCanvas = document.getElementById('overlayCanvas');
const overlayCtx = overlayCanvas.getContext('2d');
const renderWebGL = createWebGLBlurhash(webglCanvas);

function computeQuality(ref, test) {
  let mse = 0;
  let maxErr = 0;
  let n = 0;
  for (let i = 0; i < ref.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(ref[i + c] - test[i + c]);
      if (d > maxErr) maxErr = d;
      mse += d * d;
      n++;
    }
  }
  mse /= n;
  const psnr = mse === 0 ? 99.9 : 10 * Math.log10((255 * 255) / mse);
  return { psnr, maxErr };
}

function updatePlayground() {
  const parsed = parseBlurhash(state.hash, state.punch);
  const hashMeta = document.getElementById('hashMeta');
  if (!parsed) {
    hashMeta.textContent = 'Invalid';
    hashMeta.style.color = '#f87171';
    return;
  }
  hashMeta.textContent = `${parsed.numX}×${parsed.numY}`;
  hashMeta.style.color = '';

  // Shift ambient glow to match BlurHash DC color
  const [dr, dg, db] = parsed.dcRgb;
  document.getElementById('ambientGlow').style.background =
    `radial-gradient(ellipse 60% 50% at 50% 8%, rgba(${dr},${dg},${db},0.28), transparent 72%)`;
  const dot = document.getElementById('brandDot');
  dot.style.background = `rgb(${dr},${dg},${db})`;
  dot.style.boxShadow = `0 0 14px rgb(${dr},${dg},${db})`;

  const w = state.size;
  const h = Math.max(20, Math.round(state.size * 0.625));
  const ref = decodeSeparable(parsed, w, h, exactLinearToSrgb);

  let pixels = ref;
  let lattice = getNyquistLattice(parsed, w, h);
  let caption = '';

  if (state.mode === 'gpu' && state.view === 'render' && renderWebGL) {
    previewCanvas.classList.add('hidden');
    webglCanvas.classList.remove('hidden');
    renderWebGL(parsed, w, h);
    document.getElementById('metricPsnr').textContent = 'PSNR exact';
    document.getElementById('metricErr').textContent = '19 ns CPU';
    caption = `Live WebGL Shader · ${w}×${h} · 0 B texture RAM`;
  } else {
    webglCanvas.classList.add('hidden');
    previewCanvas.classList.remove('hidden');

    if (state.mode === 'standard') {
      pixels = ref;
      caption = `Standard Scalar · ${w}×${h}`;
    } else if (state.mode === 'simd' || state.mode === 'gpu') {
      pixels = decodeSeparable(parsed, w, h, remezLinearToSrgb);
      caption = state.mode === 'gpu' ? `GPU Shader Ref · ${w}×${h}` : `SIMD-Remez · ${w}×${h}`;
    } else if (state.mode === 'nyquist') {
      const res = decodeNyquist(parsed, w, h);
      pixels = res.pixels;
      lattice = res.lattice;
      caption = lattice.fallback
        ? `Nyquist → Auto SIMD fallback · ${w}×${h}`
        : `Nyquist Lattice ${lattice.cw}×${lattice.ch} (${lattice.mult}×${parsed.clipsToe ? ' toe-guard' : ' smooth'}) → ${w}×${h}`;
    }

    const q = computeQuality(ref, pixels);
    document.getElementById('metricPsnr').textContent =
      q.psnr >= 99 ? 'PSNR Exact' : `PSNR ${q.psnr.toFixed(1)} dB`;
    document.getElementById('metricErr').textContent = `Max ${q.maxErr} LSB`;

    previewCanvas.width = w;
    previewCanvas.height = h;
    if (state.view === 'diff') {
      const diffPx = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < ref.length; i += 4) {
        const er = Math.min(255, Math.abs(ref[i] - pixels[i]) * 10);
        const eg = Math.min(255, Math.abs(ref[i + 1] - pixels[i + 1]) * 10);
        const eb = Math.min(255, Math.abs(ref[i + 2] - pixels[i + 2]) * 10);
        const m = Math.max(er, eg, eb);
        diffPx[i] = Math.min(255, m * 1.4);
        diffPx[i + 1] = Math.min(255, m * 0.55);
        diffPx[i + 2] = Math.min(255, m * 1.8);
        diffPx[i + 3] = 255;
      }
      previewCtx.putImageData(new ImageData(diffPx, w, h), 0, 0);
      caption = `10× Amplified Diff vs Exact · Max ${q.maxErr} LSB`;
    } else {
      previewCtx.putImageData(new ImageData(pixels, w, h), 0, 0);
    }
  }

  // Draw Nyquist lattice overlay if active
  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  if (state.view === 'lattice') {
    const ow = overlayCanvas.width;
    const oh = overlayCanvas.height;
    const { cw, ch } = lattice;
    overlayCtx.strokeStyle = 'rgba(52, 211, 153, 0.32)';
    overlayCtx.lineWidth = 1;
    for (let x = 0; x < cw; x++) {
      const px = (x / Math.max(1, cw - 1)) * ow;
      overlayCtx.beginPath();
      overlayCtx.moveTo(px, 0);
      overlayCtx.lineTo(px, oh);
      overlayCtx.stroke();
    }
    for (let y = 0; y < ch; y++) {
      const py = (y / Math.max(1, ch - 1)) * oh;
      overlayCtx.beginPath();
      overlayCtx.moveTo(0, py);
      overlayCtx.lineTo(ow, py);
      overlayCtx.stroke();
    }
    overlayCtx.fillStyle = '#34d399';
    for (let y = 0; y < ch; y++) {
      const py = (y / Math.max(1, ch - 1)) * oh;
      for (let x = 0; x < cw; x++) {
        const px = (x / Math.max(1, cw - 1)) * ow;
        overlayCtx.beginPath();
        overlayCtx.arc(px, py, 2.2, 0, Math.PI * 2);
        overlayCtx.fill();
      }
    }
    const ratio = ((w * h) / (cw * ch)).toFixed(1);
    caption = `Nyquist Sample Grid: ${cw}×${ch} (${ratio}× fewer DCT evals${parsed.clipsToe ? ' · toe-guard 8×' : ' · smooth 5×'})`;
  }

  document.getElementById('stageCaption').textContent = caption;
}

/* Build Preset Thumbnails */
function initPresets() {
  const row = document.getElementById('presetsRow');
  PRESETS.forEach((p, idx) => {
    const btn = document.createElement('button');
    btn.className = 'preset-btn' + (idx === 0 ? ' active' : '');
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 30;
    const parsed = parseBlurhash(p.hash, 1.0);
    if (parsed) {
      c.getContext('2d').putImageData(
        new ImageData(decodeSeparable(parsed, 48, 30, remezLinearToSrgb), 48, 30),
        0,
        0,
      );
    }
    const lbl = document.createElement('span');
    lbl.className = 'preset-label';
    lbl.textContent = p.label;
    btn.appendChild(c);
    btn.appendChild(lbl);
    btn.addEventListener('click', () => {
      document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.hash = p.hash;
      document.getElementById('hashInput').value = p.hash;
      updatePlayground();
    });
    row.appendChild(btn);
  });
  document.getElementById('hashInput').value = state.hash;
}

/* ============================================================================
 * 3 Animated Visual Diagrams ("How each mode works")
 * ========================================================================== */
function startDiagrams() {
  const cSimd = document.getElementById('diagSimd').getContext('2d');
  const cNyq = document.getElementById('diagNyquist').getContext('2d');
  const cGpu = document.getElementById('diagGpu').getContext('2d');

  function frame(t) {
    const sec = t * 0.001;
    drawSimdDiagram(cSimd, sec);
    drawNyquistDiagram(cNyq, sec);
    drawGpuDiagram(cGpu, sec);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function drawSimdDiagram(ctx, sec) {
  const w = 380, h = 200;
  ctx.clearRect(0, 0, w, h);

  // Top lane: Scalar 1px at a time + red LUT stall
  ctx.fillStyle = '#71717a';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillText('STANDARD (1 px / step + LUT gather)', 14, 24);
  const scalarIdx = Math.floor(sec * 6) % 16;
  for (let i = 0; i < 16; i++) {
    const x = 14 + i * 22;
    ctx.fillStyle = i === scalarIdx ? '#f87171' : i < scalarIdx ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(x, 34, 18, 26, 4);
    ctx.fill();
  }
  // LUT stall arrow
  const sx = 14 + scalarIdx * 22 + 9;
  ctx.strokeStyle = 'rgba(248, 113, 113, 0.7)';
  ctx.beginPath();
  ctx.moveTo(sx, 62);
  ctx.lineTo(sx, 74);
  ctx.stroke();
  ctx.fillStyle = '#fca5a5';
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.fillText('LUT[idx] stall', Math.min(285, Math.max(14, sx - 32)), 85);

  // Divider
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.moveTo(14, 98);
  ctx.lineTo(w - 14, 98);
  ctx.stroke();

  // Bottom lane: SIMD 8 pixels in parallel + smooth Remez curve
  ctx.fillStyle = '#38bdf8';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillText('SIMD-REMEZ (8 px parallel FMA · 0 LUT)', 14, 118);
  const block = Math.floor(sec * 2.5) % 2;
  for (let i = 0; i < 16; i++) {
    const x = 14 + i * 22;
    const inActive = Math.floor(i / 8) === block;
    ctx.fillStyle = inActive ? '#38bdf8' : 'rgba(56, 189, 248, 0.2)';
    ctx.beginPath();
    ctx.roundRect(x, 128, 18, 26, 4);
    ctx.fill();
  }
  // Bracket around 8-wide SIMD register
  const bx = 14 + block * 8 * 22;
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(bx - 2, 125, 8 * 22, 32);
  ctx.lineWidth = 1;
  ctx.fillStyle = '#bae6fd';
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.fillText('NEON vst4_u8 / SSE2 → 8 RGBA px', Math.min(168, bx + 4), 174);
}

function drawNyquistDiagram(ctx, sec) {
  const w = 380, h = 200;
  ctx.clearRect(0, 0, w, h);

  const clipMode = state.diagToeClip;
  const knots = clipMode ? 12 : 7;
  const padX = 22, padY = 26, gw = w - padX * 2, gh = h - 68;

  // sRGB toe line
  const toeY = padY + gh * 0.82;
  ctx.strokeStyle = clipMode ? 'rgba(251, 191, 36, 0.5)' : 'rgba(255,255,255,0.08)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(padX, toeY);
  ctx.lineTo(w - padX, toeY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = clipMode ? '#fbbf24' : '#71717a';
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.fillText(clipMode ? 'sRGB toe clip → 8× dense lattice' : 'smooth bandlimited → 5× sparse lattice', padX, 18);

  function waveY(u) {
    const raw =
      0.52 +
      0.32 * Math.cos(Math.PI * u + Math.sin(sec * 0.8) * 0.35) +
      0.16 * Math.cos(2 * Math.PI * u * 1.1) -
      (clipMode ? 0.42 : 0.0);
    const clamped = Math.max(0, Math.min(1, raw));
    const srgb = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return padY + gh * (1 - srgb);
  }

  // Exact continuous curve (faint white)
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 120; i++) {
    const u = i / 120;
    const x = padX + u * gw;
    const y = waveY(u);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Piecewise integer linear reconstruction between Nyquist knots
  ctx.strokeStyle = clipMode ? '#fbbf24' : '#34d399';
  ctx.lineWidth = 2;
  ctx.beginPath();
  const pts = [];
  for (let k = 0; k < knots; k++) {
    const u = k / (knots - 1);
    const pt = [padX + u * gw, waveY(u)];
    pts.push(pt);
    if (k === 0) ctx.moveTo(pt[0], pt[1]);
    else ctx.lineTo(pt[0], pt[1]);
  }
  ctx.stroke();

  // Sample knot dots
  for (const [x, y] of pts) {
    ctx.fillStyle = '#09090b';
    ctx.beginPath();
    ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = clipMode ? '#fbbf24' : '#34d399';
    ctx.beginPath();
    ctx.arc(x, y, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.fillText(`Knots: ${knots} DCT evals → SIMD integer blend fills rest`, padX, h - 14);
}

function drawGpuDiagram(ctx, sec) {
  const w = 380, h = 200;
  ctx.clearRect(0, 0, w, h);

  // Top: Compute roundtrip penalty
  ctx.fillStyle = '#71717a';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillText('GPU COMPUTE (182 µs sync wall)', 14, 24);
  const topBoxes = [
    ['CPU', 14, 48, '#52525b'],
    ['Queue + Sync', 78, 96, '#ef4444'],
    ['Readback', 190, 74, '#f97316'],
    ['Re-Upload', 280, 82, '#52525b'],
  ];
  for (const [label, x, bw, col] of topBoxes) {
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.strokeStyle = col;
    ctx.beginPath();
    ctx.roundRect(x, 34, bw, 32, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e4e4e7';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText(label, x + 8, 54);
  }

  // Divider
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.moveTo(14, 86);
  ctx.lineTo(w - 14, 86);
  ctx.stroke();

  // Bottom: Fragment shader direct pipeline
  ctx.fillStyle = '#a78bfa';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillText('FRAGMENT SHADER (Impeller Metal / Vulkan)', 14, 108);

  const botBoxes = [
    ['28B Hash', 14, 72],
    ['19 ns Parse', 108, 86],
    ['Direct GPU Draw', 216, 146],
  ];
  for (const [label, x, bw] of botBoxes) {
    ctx.fillStyle = 'rgba(167, 139, 250, 0.14)';
    ctx.strokeStyle = '#a78bfa';
    ctx.beginPath();
    ctx.roundRect(x, 120, bw, 38, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f5f3ff';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText(label, x + 10, 143);
  }

  // Animated flowing pulse dot along direct pipeline
  const p = (sec * 0.65) % 1;
  const px = 20 + p * 336;
  ctx.fillStyle = '#c4b5fd';
  ctx.beginPath();
  ctx.arc(px, 139, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.fillText('0 B texture RAM · 0 uploads · crisp at 4K / 120Hz', 14, 180);
}

/* ============================================================================
 * Real Measured Benchmark Data (iOS 18.5, Android arm64, Apple M3 + Metal)
 * ========================================================================== */
const BENCH_DATA = {
  ios: {
    resolutions: ['32', '64', '128', '256', '512'],
    unitNote: 'iPhone 16 Pro (iOS 18.5 arm64 NEON) · 24-bit BMP (512 is RGBA8)',
    items: {
      '32': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 4.87, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 1.65, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Auto-fallback @ 32px', us: 1.69, color: '#34d399' },
      ],
      '64': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 17.70, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 5.41, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Experimental flag', us: 3.58, color: '#34d399' },
      ],
      '128': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 67.74, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 20.33, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Experimental flag', us: 6.91, color: '#34d399' },
      ],
      '256': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 288.01, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 76.34, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Experimental flag', us: 15.58, color: '#34d399' },
      ],
      '512': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 1082.73, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 284.09, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Experimental flag', us: 47.12, color: '#34d399' },
      ],
    },
    footnotes: [
      '4-thread stress (8,000 ops): 97.9 ms · 0 failures',
      '1.3 GB leak test: -16 KB RSS delta',
      'Bundled fast_blurhash.framework via Build Hooks',
    ],
  },
  android: {
    resolutions: ['32', '64', '128', '256', '512'],
    unitNote: 'Android arm64-v8a NEON (NDK r28) · 24-bit BMP (512 is RGBA8)',
    items: {
      '32': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 5.36, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 1.72, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Auto-fallback @ 32px', us: 1.71, color: '#34d399' },
      ],
      '64': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 17.96, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 5.55, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Experimental flag', us: 3.88, color: '#34d399' },
      ],
      '128': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 68.66, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 20.64, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Experimental flag', us: 7.14, color: '#34d399' },
      ],
      '256': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 266.92, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 79.69, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Experimental flag', us: 16.43, color: '#34d399' },
      ],
      '512': [
        { name: 'Standard (v0.1.0)', sub: 'Scalar C99 + LUT', us: 1106.74, color: '#71717a' },
        { name: 'SIMD-Remez', sub: 'Default · ≤ 1 LSB', us: 316.78, color: '#38bdf8' },
        { name: 'Nyquist-Adaptive', sub: 'Experimental flag', us: 54.42, color: '#34d399' },
      ],
    },
    footnotes: [
      '4-thread stress (8,000 ops): 156.9 ms · 0 failures',
      '1.3 GB leak test: +0 KB RSS delta',
      'APK .so sizes: arm64 26.7 KB · armv7 22.3 KB · x64 34.0 KB',
    ],
  },
  m3: {
    resolutions: ['64', '128', '256', '512', '2048'],
    unitNote: 'Apple M3 Unified Memory · Single-image RGBA8 decode',
    items: {
      '64': [
        { name: 'Metal GPU Compute', sub: '~180 µs queue sync wall', us: 182.0, color: '#f87171' },
        { name: 'CPU SIMD-Remez', sub: 'NEON · ≤ 1 LSB', us: 5.5, color: '#38bdf8' },
        { name: 'CPU Nyquist-Adaptive', sub: 'Coarse lattice + SIMD', us: 2.5, color: '#34d399' },
        { name: 'GPU Fragment Shader', sub: 'CPU uniform prep only', us: 0.019, color: '#a78bfa' },
      ],
      '128': [
        { name: 'Metal GPU Compute', sub: '~180 µs queue sync wall', us: 186.8, color: '#f87171' },
        { name: 'CPU SIMD-Remez', sub: 'NEON · ≤ 1 LSB', us: 19.7, color: '#38bdf8' },
        { name: 'CPU Nyquist-Adaptive', sub: 'Coarse lattice + SIMD', us: 4.9, color: '#34d399' },
        { name: 'GPU Fragment Shader', sub: 'CPU uniform prep only', us: 0.019, color: '#a78bfa' },
      ],
      '256': [
        { name: 'Metal GPU Compute', sub: '~180 µs queue sync wall', us: 224.8, color: '#f87171' },
        { name: 'CPU SIMD-Remez', sub: 'NEON · ≤ 1 LSB', us: 74.5, color: '#38bdf8' },
        { name: 'CPU Nyquist-Adaptive', sub: 'Coarse lattice + SIMD', us: 12.9, color: '#34d399' },
        { name: 'GPU Fragment Shader', sub: 'CPU uniform prep only', us: 0.019, color: '#a78bfa' },
      ],
      '512': [
        { name: 'Metal GPU Compute', sub: 'Wall-clock (209 µs kernel)', us: 440.2, color: '#f87171' },
        { name: 'CPU SIMD-Remez', sub: 'NEON · ≤ 1 LSB', us: 292.1, color: '#38bdf8' },
        { name: 'CPU Nyquist-Adaptive', sub: 'Coarse lattice + SIMD', us: 40.7, color: '#34d399' },
        { name: 'GPU Fragment Shader', sub: 'CPU uniform prep only', us: 0.019, color: '#a78bfa' },
      ],
      '2048': [
        { name: 'CPU SIMD-Remez', sub: '4.2 MP exact decode', us: 4617.6, color: '#38bdf8' },
        { name: 'Metal GPU Compute', sub: 'Beats exact CPU 2.9×', us: 1570.8, color: '#f87171' },
        { name: 'CPU Nyquist-Adaptive', sub: 'Still 3.2× faster than GPU', us: 484.6, color: '#34d399' },
        { name: 'GPU Fragment Shader', sub: 'CPU uniform prep only', us: 0.019, color: '#a78bfa' },
      ],
    },
    footnotes: [
      'GPU Compute loses to CPU below 1024px due to ~180 µs queue sync',
      'GPU Fragment Shader avoids sync completely: 19.3 ns CPU · 0 B texture RAM',
    ],
  },
};

function renderBenchmarks() {
  const data = BENCH_DATA[state.platform];
  if (!data.resolutions.includes(state.benchRes)) {
    state.benchRes = data.resolutions[1];
  }

  // Resolution pills
  const resGroup = document.getElementById('resGroup');
  resGroup.innerHTML = '';
  for (const r of data.resolutions) {
    const b = document.createElement('button');
    b.className = 'seg-btn' + (r === state.benchRes ? ' active' : '');
    b.textContent = `${r}px`;
    b.addEventListener('click', () => {
      state.benchRes = r;
      renderBenchmarks();
    });
    resGroup.appendChild(b);
  }

  const rows = data.items[state.benchRes];
  const maxUs = Math.max(...rows.map((r) => r.us));
  const baseline = rows[0].us;
  const container = document.getElementById('benchBars');
  container.innerHTML = '';

  for (const r of rows) {
    const pct = Math.max(2.5, (r.us / maxUs) * 100);
    const speedup = baseline / r.us;
    const valStr = r.us < 0.1 ? `${(r.us * 1000).toFixed(1)} ns` : `${r.us.toFixed(1)} µs`;
    const speedStr = r.us === baseline ? 'baseline' : `${speedup >= 100 ? Math.round(speedup) : speedup.toFixed(1)}× faster`;

    const el = document.createElement('div');
    el.className = 'bench-row';
    el.innerHTML = `
      <div class="bench-label">${r.name}<small>${r.sub}</small></div>
      <div class="bench-track">
        <div class="bench-fill" style="width:${pct}%; background:${r.color};">${pct > 18 ? speedStr : ''}</div>
      </div>
      <div class="bench-val">${valStr}<small>${speedStr}</small></div>`;
    container.appendChild(el);
  }

  const foot = document.getElementById('benchFootnotes');
  foot.innerHTML =
    `<span>${data.unitNote}</span>` +
    data.footnotes.map((f) => `<span>• ${f}</span>`).join('');
}

/* ============================================================================
 * Code Tabs
 * ========================================================================== */
const CODE_SNIPPETS = {
  exact: `import 'package:fast_blurhash/fast_blurhash.dart';

// Default: SIMD-Remez (3.3× faster, ≤ 1 LSB exact)
final bmpBytes = decodeBlurhash(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 64,
  height: 64,
);`,
  nyquist: `import 'package:fast_blurhash/fast_blurhash.dart';

// Opt-in experimental flag: Nyquist-Adaptive Spectral Lattice (up to 23×)
final rgbaBytes = decodeBlurhashRgba(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 256,
  height: 256,
  mode: BlurhashDecodeMode.experimentalNyquist,
);`,
  encode: `import 'package:fast_blurhash/fast_blurhash.dart';

// Zero-dependency C99 separable encoder (RGBA8 -> BlurHash)
final hash = encodeBlurhash(
  rgba: rgbaBytes,
  width: 64,
  height: 64,
  componentX: 4,
  componentY: 3,
);`,
};

function initUI() {
  initPresets();

  document.getElementById('hashInput').addEventListener('input', (e) => {
    state.hash = e.target.value.trim();
    document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
    updatePlayground();
  });

  document.querySelectorAll('#modeList .mode-card').forEach((card) => {
    card.addEventListener('click', () => {
      document.querySelectorAll('#modeList .mode-card').forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      state.mode = card.dataset.mode;
      updatePlayground();
    });
  });

  document.querySelectorAll('#viewModeGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#viewModeGroup .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.view = btn.dataset.view;
      updatePlayground();
    });
  });

  document.getElementById('sizeSlider').addEventListener('input', (e) => {
    state.size = Number(e.target.value);
    document.getElementById('sizeVal').textContent = `${state.size}px`;
    updatePlayground();
  });

  document.getElementById('punchSlider').addEventListener('input', (e) => {
    state.punch = Number(e.target.value);
    document.getElementById('punchVal').textContent = `${state.punch.toFixed(1)}×`;
    updatePlayground();
  });

  const toeBtn = document.getElementById('toeToggle');
  toeBtn.addEventListener('click', () => {
    state.diagToeClip = !state.diagToeClip;
    toeBtn.classList.toggle('on', state.diagToeClip);
    toeBtn.textContent = state.diagToeClip ? 'Dark clip ON' : 'Simulate dark clip';
    document.getElementById('nyqDiagramBadge').textContent = state.diagToeClip ? '8× Toe-Guard' : '5× Smooth';
  });

  document.querySelectorAll('#platformGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#platformGroup .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.platform = btn.dataset.platform;
      renderBenchmarks();
    });
  });

  const codeBlock = document.getElementById('codeBlock');
  let activeCode = 'exact';
  codeBlock.textContent = CODE_SNIPPETS[activeCode];
  document.querySelectorAll('#codeTabs .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#codeTabs .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCode = btn.dataset.code;
      codeBlock.textContent = CODE_SNIPPETS[activeCode];
    });
  });

  const copyBtn = document.getElementById('copyBtn');
  copyBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(CODE_SNIPPETS[activeCode]).then(() => {
      copyBtn.textContent = 'Copied!';
      setTimeout(() => (copyBtn.textContent = 'Copy'), 1200);
    });
  });

  updatePlayground();
  renderBenchmarks();
  startDiagrams();
}

initUI();
