/* ============================================================================
 * fast_blurhash — Minimalist Visual Scrollytelling Engine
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

function exactSrgb(v) {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  const s = v <= 0.0031308 ? v * 3294.6 : (1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255;
  return Math.max(0, Math.min(255, Math.round(s)));
}

function remezSrgb(v) {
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

function parseBlurhash(hash, punch = 1.0) {
  if (!hash || hash.length < 6) return null;
  const sizeFlag = decode83(hash, 0, 1);
  if (sizeFlag < 0) return null;
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  if (hash.length !== 4 + 2 * numX * numY) return null;
  const qMax = decode83(hash, 1, 2);
  const dc = decode83(hash, 2, 6);
  if (qMax < 0 || dc < 0) return null;
  const maxVal = ((qMax + 1) / 166) * punch;
  const total = numX * numY;
  const colors = new Float32Array(total * 3);
  colors[0] = SRGB_TO_LINEAR[(dc >> 16) & 255];
  colors[1] = SRGB_TO_LINEAR[(dc >> 8) & 255];
  colors[2] = SRGB_TO_LINEAR[dc & 255];
  let acR = 0, acG = 0, acB = 0;
  for (let i = 1; i < total; i++) {
    const ac = decode83(hash, 4 + i * 2, 6 + i * 2);
    if (ac < 0) return null;
    const nr = (Math.floor(ac / 361) - 9) / 9;
    const ng = ((Math.floor(ac / 19) % 19) - 9) / 9;
    const nb = ((ac % 19) - 9) / 9;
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
    rowR.fill(0); rowG.fill(0); rowB.fill(0);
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
        r += rowR[i] * c; g += rowG[i] * c; b += rowB[i] * c;
      }
      const dst = (y * w + x) * 4;
      out[dst] = srgbFn(r); out[dst + 1] = srgbFn(g); out[dst + 2] = srgbFn(b); out[dst + 3] = 255;
    }
  }
  return out;
}

function getLattice(parsed, w, h) {
  const mult = parsed.clipsToe ? 8 : 5;
  const cw = Math.min(w, Math.max(16, parsed.numX * mult));
  const ch = Math.min(h, Math.max(16, parsed.numY * mult));
  return { cw, ch, mult };
}

function decodeNyquist(parsed, w, h) {
  const lat = getLattice(parsed, w, h);
  const { cw, ch } = lat;
  const { numX, numY, colors } = parsed;
  const stepX = (w - 1) / (cw - 1);
  const stepY = (h - 1) / (ch - 1);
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
          r += colors[off] * basis; g += colors[off + 1] * basis; b += colors[off + 2] * basis;
        }
      }
      const dst = (cy * cw + cx) * 4;
      coarse[dst] = remezSrgb(r); coarse[dst + 1] = remezSrgb(g); coarse[dst + 2] = remezSrgb(b); coarse[dst + 3] = 255;
    }
  }
  const hbuf = new Uint8ClampedArray(ch * w * 4);
  for (let cy = 0; cy < ch; cy++) {
    for (let x = 0; x < w; x++) {
      const num = x * (cw - 1), den = w - 1;
      let i0 = Math.floor(num / den), rem = num - i0 * den;
      if (i0 >= cw - 1) { i0 = cw - 2; rem = den; }
      const w1 = Math.floor((rem * 256 + (den >> 1)) / den), w0 = 256 - w1;
      const s0 = (cy * cw + i0) * 4, d = (cy * w + x) * 4;
      hbuf[d] = (coarse[s0] * w0 + coarse[s0 + 4] * w1 + 128) >> 8;
      hbuf[d + 1] = (coarse[s0 + 1] * w0 + coarse[s0 + 5] * w1 + 128) >> 8;
      hbuf[d + 2] = (coarse[s0 + 2] * w0 + coarse[s0 + 6] * w1 + 128) >> 8;
      hbuf[d + 3] = 255;
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const num = y * (ch - 1), den = h - 1;
    let i0 = Math.floor(num / den), rem = num - i0 * den;
    if (i0 >= ch - 1) { i0 = ch - 2; rem = den; }
    const w1 = Math.floor((rem * 256 + (den >> 1)) / den), w0 = 256 - w1;
    const r0 = i0 * w * 4, r1 = (i0 + 1) * w * 4, d0 = y * w * 4;
    for (let k = 0; k < w * 4; k++) out[d0 + k] = (hbuf[r0 + k] * w0 + hbuf[r1 + k] * w1 + 128) >> 8;
  }
  return { pixels: out, lattice: lat };
}

/* ============================================================================
 * WebGL Fragment Shader (GLSL ES 1.00 constant-indexed 9x9)
 * ========================================================================== */
function createWebGLRenderer(canvas) {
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
    float srgb(float v) {
      v = clamp(v, 0.0, 1.0);
      return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055;
    }
    void main() {
      const float PI = 3.14159265359;
      float cx[9]; float cy[9];
      cx[0] = 1.0; cy[0] = 1.0;
      float px = PI * vUv.x; float py = PI * vUv.y;
      for (int i = 1; i < 9; i++) {
        cx[i] = cos(px * float(i));
        cy[i] = cos(py * float(i));
      }
      vec3 rgb = vec3(0.0);
      for (int j = 0; j < 9; j++) {
        vec3 row = vec3(0.0);
        for (int i = 0; i < 9; i++) row += uColors[j * 9 + i] * cx[i];
        rgb += row * cy[j];
      }
      gl_FragColor = vec4(srgb(rgb.r), srgb(rgb.g), srgb(rgb.b), 1.0);
    }`;
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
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
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    padded.fill(0);
    for (let j = 0; j < parsed.numY; j++) {
      for (let i = 0; i < parsed.numX; i++) {
        const s = (j * parsed.numX + i) * 3;
        const d = (j * 9 + i) * 3;
        padded[d] = parsed.colors[s];
        padded[d + 1] = parsed.colors[s + 1];
        padded[d + 2] = parsed.colors[s + 2];
      }
    }
    gl.uniform3fv(uColors, padded);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

/* ============================================================================
 * State & Hero Playground
 * ========================================================================== */
const PRESETS = [
  'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
  'THEC,t~qWGb=IUxI%ejEIBR~xuaf',
  'TKLpT@?w=V_3RkH=10IU,nT1NGn4',
  'TgDSt8kDWV~qt7WV_3s:ay?bofj@',
];

const MODE_META = {
  standard: { stat: '67.7 µs', color: '#a1a1aa' },
  simd: { stat: '20.3 µs', color: '#38bdf8' },
  nyquist: { stat: '6.9 µs', color: '#34d399' },
  gpu: { stat: '19 ns', color: '#a78bfa' },
};

const state = {
  hash: PRESETS[0],
  mode: 'simd',
  overlay: null, // null | 'lattice' | 'diff'
  nyqReveal: 55,
  toeClip: false,
  platform: 'ios',
  res: '128',
};

const previewCanvas = document.getElementById('previewCanvas');
const previewCtx = previewCanvas.getContext('2d');
const webglCanvas = document.getElementById('webglCanvas');
const overlayCanvas = document.getElementById('overlayCanvas');
const overlayCtx = overlayCanvas.getContext('2d');
const renderHeroGL = createWebGLRenderer(webglCanvas);
const renderMiniGL = createWebGLRenderer(document.getElementById('diagGpuShader'));

function updateHero() {
  const parsed = parseBlurhash(state.hash, 1.0);
  if (!parsed) return;

  const [dr, dg, db] = parsed.dcRgb;
  document.getElementById('ambientGlow').style.background =
    `radial-gradient(ellipse 55% 45% at 50% 0%, rgba(${dr},${dg},${db},0.26), transparent 72%)`;
  document.getElementById('brandDot').style.background = `rgb(${dr},${dg},${db})`;

  const statEl = document.getElementById('heroStat');
  statEl.textContent = MODE_META[state.mode].stat;
  statEl.style.color = MODE_META[state.mode].color;

  const w = 256, h = 160;
  const ref = decodeSeparable(parsed, w, h, exactSrgb);
  const lat = getLattice(parsed, w, h);
  let tag = '';

  if (state.mode === 'gpu' && state.overlay !== 'diff' && renderHeroGL) {
    previewCanvas.classList.add('hidden');
    webglCanvas.classList.remove('hidden');
    renderHeroGL(parsed, w, h);
    tag = 'Live WebGL · 0 B RAM';
  } else {
    webglCanvas.classList.add('hidden');
    previewCanvas.classList.remove('hidden');

    let px = ref;
    if (state.mode === 'simd' || state.mode === 'gpu') {
      px = decodeSeparable(parsed, w, h, remezSrgb);
      tag = 'SIMD · ≤ 1 LSB';
    } else if (state.mode === 'nyquist') {
      px = decodeNyquist(parsed, w, h).pixels;
      tag = `Nyquist · ${lat.cw}×${lat.ch}`;
    } else {
      tag = 'Standard · Exact';
    }

    previewCanvas.width = w;
    previewCanvas.height = h;
    if (state.overlay === 'diff') {
      const diff = new Uint8ClampedArray(w * h * 4);
      let maxErr = 0;
      for (let i = 0; i < ref.length; i += 4) {
        const m = Math.max(
          Math.abs(ref[i] - px[i]),
          Math.abs(ref[i + 1] - px[i + 1]),
          Math.abs(ref[i + 2] - px[i + 2]),
        );
        if (m > maxErr) maxErr = m;
        const v = Math.min(255, m * 12);
        diff[i] = Math.min(255, v * 1.3);
        diff[i + 1] = Math.min(255, v * 0.5);
        diff[i + 2] = Math.min(255, v * 1.7);
        diff[i + 3] = 255;
      }
      previewCtx.putImageData(new ImageData(diff, w, h), 0, 0);
      tag = `10× Diff · Max ${maxErr} LSB`;
    } else {
      previewCtx.putImageData(new ImageData(px, w, h), 0, 0);
    }
  }

  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  if (state.overlay === 'lattice') {
    const ow = overlayCanvas.width, oh = overlayCanvas.height;
    overlayCtx.fillStyle = '#34d399';
    for (let y = 0; y < lat.ch; y++) {
      const py = (y / (lat.ch - 1)) * oh;
      for (let x = 0; x < lat.cw; x++) {
        const px = (x / (lat.cw - 1)) * ow;
        overlayCtx.beginPath();
        overlayCtx.arc(px, py, 2.3, 0, Math.PI * 2);
        overlayCtx.fill();
      }
    }
    tag = `${lat.cw}×${lat.ch} knots → ${w}×${h}`;
  }
  document.getElementById('stageTag').textContent = tag;
}

/* ============================================================================
 * Minimalist Scroll Animations (SIMD, Nyquist, GPU)
 * ========================================================================== */
function startAnimations() {
  const cSimd = document.getElementById('diagSimd').getContext('2d');
  const cNyq = document.getElementById('diagNyquist').getContext('2d');

  function loop(ms) {
    const t = ms * 0.001;
    drawSimd(cSimd, t);
    drawNyquist(cNyq, t);

    // Subtle breathing live WebGL shader in the GPU section
    if (renderMiniGL) {
      const p = parseBlurhash(state.hash, 1.0 + Math.sin(t * 1.1) * 0.25);
      if (p) renderMiniGL(p, 380, 110);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

function drawSimd(ctx, t) {
  const w = 760, h = 240;
  ctx.clearRect(0, 0, w, h);

  const count = 24;
  const gap = 28;
  const startX = (w - count * gap) / 2;

  // Top row: 1 px scalar
  const sIdx = Math.floor(t * 7) % count;
  ctx.fillStyle = '#52525b';
  ctx.font = '500 12px "JetBrains Mono", monospace';
  ctx.fillText('1 px', startX, 54);
  for (let i = 0; i < count; i++) {
    const x = startX + i * gap;
    ctx.fillStyle = i === sIdx ? '#f4f4f5' : i < sIdx ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(x, 68, 20, 32, 6);
    ctx.fill();
  }

  // Bottom row: 8 px SIMD parallel
  const block = Math.floor(t * 2.2) % 3;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('8 px', startX, 148);
  for (let i = 0; i < count; i++) {
    const x = startX + i * gap;
    const active = Math.floor(i / 8) === block;
    ctx.fillStyle = active ? '#38bdf8' : 'rgba(56, 189, 248, 0.16)';
    ctx.beginPath();
    ctx.roundRect(x, 162, 20, 32, 6);
    ctx.fill();
  }

  // Sleek bracket around the 8 active lanes
  const bx = startX + block * 8 * gap - 5;
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(bx, 156, 8 * gap + 2, 44, 10);
  ctx.stroke();
}

function drawNyquist(ctx, t) {
  const w = 760, h = 260;
  ctx.clearRect(0, 0, w, h);

  const clip = state.toeClip;
  const knots = clip ? 15 : 8;
  const blend = state.nyqReveal / 100; // 0 = knots only, 1 = full interpolated curve
  const padX = 48, padY = 40, gw = w - padX * 2, gh = h - 80;
  const col = clip ? '#fbbf24' : '#34d399';

  function sampleY(u) {
    const raw =
      0.42 +
      0.40 * Math.cos(Math.PI * u + Math.sin(t * 0.6) * 0.35) +
      0.16 * Math.cos(2 * Math.PI * u) -
      (clip ? 0.44 : 0);
    const clamped = Math.max(0, Math.min(1, raw));
    const srgb = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return padY + gh * (1 - srgb);
  }

  // Exact target wave (subtle ghost)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 140; i++) {
    const u = i / 140;
    const x = padX + u * gw;
    const y = sampleY(u);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Interpolated segments controlled by slider
  const pts = [];
  for (let k = 0; k < knots; k++) {
    const u = k / (knots - 1);
    pts.push([padX + u * gw, sampleY(u)]);
  }

  if (blend > 0.02) {
    ctx.strokeStyle = col;
    ctx.globalAlpha = Math.min(1, blend * 1.15);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let k = 0; k < pts.length - 1; k++) {
      const [x0, y0] = pts[k];
      const [x1, y1] = pts[k + 1];
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + (x1 - x0) * blend, y0 + (y1 - y0) * blend);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Sample knot dots
  for (const [x, y] of pts) {
    ctx.fillStyle = '#08080a';
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

/* ============================================================================
 * Minimalist Benchmarks
 * ========================================================================== */
const BENCH = {
  ios: {
    res: ['64', '128', '256', '512'],
    rows: {
      '64': [
        ['Standard', 17.7, '#52525b'],
        ['SIMD', 5.4, '#38bdf8'],
        ['Nyquist', 3.6, '#34d399'],
      ],
      '128': [
        ['Standard', 67.7, '#52525b'],
        ['SIMD', 20.3, '#38bdf8'],
        ['Nyquist', 6.9, '#34d399'],
      ],
      '256': [
        ['Standard', 288.0, '#52525b'],
        ['SIMD', 76.3, '#38bdf8'],
        ['Nyquist', 15.6, '#34d399'],
      ],
      '512': [
        ['Standard', 1082.7, '#52525b'],
        ['SIMD', 284.1, '#38bdf8'],
        ['Nyquist', 47.1, '#34d399'],
      ],
    },
  },
  android: {
    res: ['64', '128', '256', '512'],
    rows: {
      '64': [
        ['Standard', 18.0, '#52525b'],
        ['SIMD', 5.6, '#38bdf8'],
        ['Nyquist', 3.9, '#34d399'],
      ],
      '128': [
        ['Standard', 68.7, '#52525b'],
        ['SIMD', 20.6, '#38bdf8'],
        ['Nyquist', 7.1, '#34d399'],
      ],
      '256': [
        ['Standard', 266.9, '#52525b'],
        ['SIMD', 79.7, '#38bdf8'],
        ['Nyquist', 16.4, '#34d399'],
      ],
      '512': [
        ['Standard', 1106.7, '#52525b'],
        ['SIMD', 316.8, '#38bdf8'],
        ['Nyquist', 54.4, '#34d399'],
      ],
    },
  },
  m3: {
    res: ['64', '128', '256', '2048'],
    rows: {
      '64': [
        ['Metal Compute', 182.0, '#f87171'],
        ['CPU SIMD', 5.5, '#38bdf8'],
        ['CPU Nyquist', 2.5, '#34d399'],
        ['GPU Shader', 0.019, '#a78bfa'],
      ],
      '128': [
        ['Metal Compute', 186.8, '#f87171'],
        ['CPU SIMD', 19.7, '#38bdf8'],
        ['CPU Nyquist', 4.9, '#34d399'],
        ['GPU Shader', 0.019, '#a78bfa'],
      ],
      '256': [
        ['Metal Compute', 224.8, '#f87171'],
        ['CPU SIMD', 74.5, '#38bdf8'],
        ['CPU Nyquist', 12.9, '#34d399'],
        ['GPU Shader', 0.019, '#a78bfa'],
      ],
      '2048': [
        ['CPU SIMD', 4617.6, '#38bdf8'],
        ['Metal Compute', 1570.8, '#f87171'],
        ['CPU Nyquist', 484.6, '#34d399'],
        ['GPU Shader', 0.019, '#a78bfa'],
      ],
    },
  },
};

function renderBench() {
  const cfg = BENCH[state.platform];
  if (!cfg.res.includes(state.res)) state.res = cfg.res[1];

  const rg = document.getElementById('resGroup');
  rg.innerHTML = '';
  for (const r of cfg.res) {
    const b = document.createElement('button');
    b.textContent = r;
    if (r === state.res) b.classList.add('active');
    b.onclick = () => { state.res = r; renderBench(); };
    rg.appendChild(b);
  }

  const rows = cfg.rows[state.res];
  const max = Math.max(...rows.map((r) => r[1]));
  const el = document.getElementById('benchBars');
  el.innerHTML = '';
  for (const [name, us, col] of rows) {
    const pct = Math.max(1.5, (us / max) * 100);
    const val = us < 0.1 ? `${(us * 1000).toFixed(0)} ns` : `${us.toFixed(1)} µs`;
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.innerHTML = `
      <div class="bar-meta"><span class="bar-name">${name}</span><span class="bar-val">${val}</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${col};"></div></div>`;
    el.appendChild(row);
  }
}

/* ============================================================================
 * Init
 * ========================================================================== */
function init() {
  // Swatches
  const swRow = document.getElementById('presetsRow');
  PRESETS.forEach((h, i) => {
    const btn = document.createElement('button');
    btn.className = 'swatch' + (i === 0 ? ' active' : '');
    btn.setAttribute('aria-label', `BlurHash preset ${i + 1}`);
    const c = document.createElement('canvas');
    c.width = 24; c.height = 24;
    const p = parseBlurhash(h);
    c.getContext('2d').putImageData(new ImageData(decodeSeparable(p, 24, 24, remezSrgb), 24, 24), 0, 0);
    btn.appendChild(c);
    btn.onclick = () => {
      document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
      btn.classList.add('active');
      state.hash = h;
      updateHero();
    };
    swRow.appendChild(btn);
  });

  // Mode tabs
  document.querySelectorAll('#modeTabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#modeTabs button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.mode = b.dataset.mode;
      updateHero();
    };
  });

  // Overlay toggles (Grid / Diff)
  document.querySelectorAll('#viewPills button').forEach((b) => {
    b.onclick = () => {
      const target = b.dataset.view;
      state.overlay = state.overlay === target ? null : target;
      document.querySelectorAll('#viewPills button').forEach((x) => {
        x.classList.toggle('active', x.dataset.view === state.overlay);
      });
      updateHero();
    };
  });

  // Nyquist diagram controls
  document.getElementById('nyqReveal').oninput = (e) => {
    state.nyqReveal = Number(e.target.value);
  };
  const toeBtn = document.getElementById('toeToggle');
  toeBtn.onclick = () => {
    state.toeClip = !state.toeClip;
    toeBtn.classList.toggle('active', state.toeClip);
    document.getElementById('nyqCaption').textContent = state.toeClip
      ? '768 knots (8× toe-guard) → 65,536 px'
      : '320 knots (5× smooth) → 65,536 px';
  };

  // Platform toggles
  document.querySelectorAll('#platformGroup button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#platformGroup button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.platform = b.dataset.platform;
      renderBench();
    };
  });

  // Copy command
  document.getElementById('copyCmd').onclick = () => {
    navigator.clipboard.writeText('dart pub add fast_blurhash').then(() => {
      const st = document.getElementById('copyState');
      st.textContent = 'Copied';
      setTimeout(() => (st.textContent = 'Copy'), 1200);
    });
  };

  // Gentle scroll reveal
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) e.target.classList.add('visible');
      }
    },
    { threshold: 0.05 },
  );
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

  updateHero();
  renderBench();
  startAnimations();
}

init();
