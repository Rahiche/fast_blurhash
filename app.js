/* ============================================================================
 * fast_blurhash — Natural Scroll-Linked Visual Explainer + Live WASM SIMD128
 * Zero scroll-jacking. Pure 1:1 native scrolling drives each visual beat.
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
  const sf = decode83(hash, 0, 1);
  if (sf < 0) return null;
  const numY = Math.floor(sf / 9) + 1;
  const numX = (sf % 9) + 1;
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
  return {
    numX, numY, colors,
    clipsToe: colors[0] - acR <= 0.0031308 || colors[1] - acG <= 0.0031308 || colors[2] - acB <= 0.0031308,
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
  const rowR = new Float32Array(numX), rowG = new Float32Array(numX), rowB = new Float32Array(numX);
  for (let y = 0; y < h; y++) {
    rowR.fill(0); rowG.fill(0); rowB.fill(0);
    for (let j = 0; j < numY; j++) {
      const cy = Math.cos((Math.PI * y * j) / h);
      for (let i = 0; i < numX; i++) {
        const off = (j * numX + i) * 3;
        rowR[i] += colors[off] * cy; rowG[i] += colors[off + 1] * cy; rowB[i] += colors[off + 2] * cy;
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
  return { cw: Math.min(w, Math.max(16, parsed.numX * mult)), ch: Math.min(h, Math.max(16, parsed.numY * mult)), mult };
}

function decodeNyquist(parsed, w, h) {
  const lat = getLattice(parsed, w, h);
  const { cw, ch } = lat;
  const { numX, numY, colors } = parsed;
  const stepX = (w - 1) / (cw - 1), stepY = (h - 1) / (ch - 1);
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
    attribute vec2 aPos; varying vec2 vUv;
    void main() { vUv = aPos * 0.5 + 0.5; vUv.y = 1.0 - vUv.y; gl_Position = vec4(aPos, 0.0, 1.0); }`;
  const fsSrc = `
    precision highp float; varying vec2 vUv; uniform vec3 uColors[81];
    float srgb(float v) { v = clamp(v, 0.0, 1.0); return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055; }
    void main() {
      const float PI = 3.14159265359;
      float cx[9]; float cy[9]; cx[0] = 1.0; cy[0] = 1.0;
      float px = PI * vUv.x; float py = PI * vUv.y;
      for (int i = 1; i < 9; i++) { cx[i] = cos(px * float(i)); cy[i] = cos(py * float(i)); }
      vec3 rgb = vec3(0.0);
      for (int j = 0; j < 9; j++) {
        vec3 row = vec3(0.0);
        for (int i = 0; i < 9; i++) row += uColors[j * 9 + i] * cx[i];
        rgb += row * cy[j];
      }
      gl_FragColor = vec4(srgb(rgb.r), srgb(rgb.g), srgb(rgb.b), 1.0);
    }`;
  const compile = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc), fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uColors = gl.getUniformLocation(prog, 'uColors');
  const padded = new Float32Array(81 * 3);

  return function render(parsed, w, h) {
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    padded.fill(0);
    for (let j = 0; j < parsed.numY; j++) {
      for (let i = 0; i < parsed.numX; i++) {
        const s = (j * parsed.numX + i) * 3, d = (j * 9 + i) * 3;
        padded[d] = parsed.colors[s]; padded[d + 1] = parsed.colors[s + 1]; padded[d + 2] = parsed.colors[s + 2];
      }
    }
    gl.uniform3fv(uColors, padded);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

/* ============================================================================
 * Real WebAssembly SIMD128 Engine (fast_blurhash.wasm — 20 KB)
 * ========================================================================== */
const DEMO_HASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
const DEMO_PARSED = parseBlurhash(DEMO_HASH, 1.0);
const sampleOffscreen = document.createElement('canvas');
sampleOffscreen.width = 240;
sampleOffscreen.height = 160;
sampleOffscreen
  .getContext('2d')
  .putImageData(new ImageData(decodeSeparable(DEMO_PARSED, 240, 160, remezSrgb), 240, 160), 0, 0);

let wasmEngine = null;

async function loadWasmEngine() {
  try {
    let result;
    if (WebAssembly.instantiateStreaming) {
      result = await WebAssembly.instantiateStreaming(fetch('fast_blurhash.wasm'));
    } else {
      const resp = await fetch('fast_blurhash.wasm');
      result = await WebAssembly.instantiate(await resp.arrayBuffer());
    }
    const exp = result.instance.exports;
    wasmEngine = {
      memory: exp.memory,
      hashPtr: exp.get_hash_ptr(),
      outPtr: exp.get_out_ptr(),
      decodeRgba(hash, w, h, punch, modeCode) {
        const hmem = new Uint8Array(exp.memory.buffer, this.hashPtr, hash.length);
        for (let i = 0; i < hash.length; i++) hmem[i] = hash.charCodeAt(i);
        const rc = exp.decode_rgba_mode(hash.length, w, h, punch, modeCode);
        if (rc !== 0) return null;
        return new Uint8ClampedArray(exp.memory.buffer, this.outPtr, w * h * 4).slice();
      },
    };
    const badge = document.getElementById('wasmBadge');
    if (badge) { badge.textContent = 'WASM SIMD128 · 20 KB'; badge.classList.add('ready'); }
    const px = wasmEngine.decodeRgba(DEMO_HASH, 240, 160, 1.0, 1);
    if (px) sampleOffscreen.getContext('2d').putImageData(new ImageData(px, 240, 160), 0, 0);
    updatePlayground();
    triggerPhoneFeed(false);
  } catch (err) {
    console.warn('WASM fallback to JS:', err);
    const pill = document.getElementById('liveEnginePill');
    if (pill) pill.textContent = 'JS Fallback';
  }
}

/* ============================================================================
 * Natural Viewport-Driven Scroll Beats (Zero Sticky, Zero Scroll-Jacking!)
 * Each section maps its natural position on screen to progress [0..1].
 * ========================================================================== */
function sectionProgress(el, anchorStart = 0.88, anchorEnd = 0.05) {
  const r = el.getBoundingClientRect();
  const vh = window.innerHeight;
  const docTop = r.top + window.scrollY;
  // If section is already above the entry line at scrollY=0, start from its resting top
  const startTop = Math.min(vh * anchorStart, docTop);
  const endTop = Math.min(vh * anchorEnd, startTop - 360);
  const span = Math.max(280, startTop - endTop);
  return Math.max(0, Math.min(1, (startTop - r.top) / span));
}

function easeOut(t) {
  return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
}

const elRace = document.getElementById('race');
const cRaceDart = document.getElementById('raceDart').getContext('2d');
const cRaceFfi = document.getElementById('raceFfi').getContext('2d');
const cRaceOurs = document.getElementById('raceOurs').getContext('2d');

const elSimd = document.getElementById('simd-beat');
const cSimd = document.getElementById('simdCanvas').getContext('2d');

const elNyq = document.getElementById('nyquist-beat');
const cNyq = document.getElementById('nyquistCanvas').getContext('2d');

const elPhys = document.getElementById('physics-beat');
const cPhys = document.getElementById('physicsCanvas').getContext('2d');

const decCanvas = document.getElementById('decisionCanvas');
const decCtx = decCanvas ? decCanvas.getContext('2d') : null;

function drawScanCard(ctx, ratio, scanColor) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.fillStyle = '#0d0d11';
  ctx.fillRect(0, 0, w, h);

  // Subtle unrendered grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  for (let y = 20; y < h; y += 20) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  const r = Math.max(0, Math.min(1, ratio));
  if (r > 0.002) {
    const rh = Math.max(1, h * r);
    ctx.drawImage(sampleOffscreen, 0, 0, sampleOffscreen.width, sampleOffscreen.height * r, 0, 0, w, rh);
    if (r < 0.999) {
      ctx.fillStyle = scanColor;
      ctx.fillRect(0, rh - 2, w, 2.5);
    }
  }
}

function drawScrollBeats(ms) {
  const t = ms * 0.001;

  // --- Beat 1: 3-Way Scroll Race (0..3,000 us driven directly by natural scroll!) ---
  const pRace = sectionProgress(elRace);
  const simUs = pRace * 3000;
  document.getElementById('raceClock').textContent = `${Math.round(simUs).toLocaleString()} µs`;

  const rDart = Math.min(1, simUs / 2983);
  const rFfi = Math.min(1, simUs / 1183);
  // Ours finishes in 5.3 us -> already 100% done as soon as pRace > 0.002!
  const rOurs = pRace > 0.002 ? 1 : 0;

  drawScanCard(cRaceDart, rDart, '#f87171');
  drawScanCard(cRaceFfi, rFfi, '#fbbf24');
  drawScanCard(cRaceOurs, rOurs, '#34d399');

  document.getElementById('raceDartStat').textContent =
    rDart >= 1 ? 'DONE · 2,983 µs' : `${Math.round(rDart * 100)}% · 2,983 µs`;
  document.getElementById('raceFfiStat').textContent =
    rFfi >= 1 ? 'DONE · 1,183 µs' : `${Math.round(rFfi * 100)}% · 1,183 µs`;
  document.getElementById('raceOursStat').textContent =
    rOurs >= 1 ? 'DONE · 5.3 µs (563×)' : 'Waiting · 5.3 µs';

  // --- Beat 2: SIMD 1 px vs 8 px driven by scroll + subtle motion ---
  const pSimd = sectionProgress(elSimd);
  {
    const W = 820, H = 230;
    cSimd.clearRect(0, 0, W, H);
    const count = 24, gap = 30, startX = (W - count * gap) / 2;

    // Scalar fills slowly proportional to scroll (only reaches 8/24 when SIMD finishes all 24!)
    const scalarDone = Math.floor(pSimd * 8);
    cSimd.fillStyle = '#71717a';
    cSimd.font = '500 12px "JetBrains Mono", monospace';
    cSimd.fillText('Other packages: 1 px + powf() / LUT stall', startX, 46);
    for (let i = 0; i < count; i++) {
      const x = startX + i * gap;
      cSimd.fillStyle = i === scalarDone && pSimd > 0.02 ? '#f87171' : i < scalarDone ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.05)';
      cSimd.beginPath(); cSimd.roundRect(x, 60, 22, 34, 6); cSimd.fill();
    }

    // SIMD sweeps 8 pixels at a time and finishes 3x sooner!
    const simdBlocks = Math.min(3, Math.ceil(pSimd * 3.4));
    const activeBlock = Math.min(2, Math.floor(pSimd * 3));
    cSimd.fillStyle = '#38bdf8';
    cSimd.fillText('fast_blurhash: 8 px parallel NEON / SSE2 / WASM SIMD128', startX, 140);
    for (let i = 0; i < count; i++) {
      const x = startX + i * gap;
      const done = i < simdBlocks * 8;
      const active = Math.floor(i / 8) === activeBlock && pSimd > 0.02;
      cSimd.fillStyle = active ? '#38bdf8' : done ? 'rgba(56,189,248,0.45)' : 'rgba(56,189,248,0.08)';
      cSimd.beginPath(); cSimd.roundRect(x, 154, 22, 34, 6); cSimd.fill();
    }
    if (pSimd > 0.02) {
      const bx = startX + activeBlock * 8 * gap - 5;
      cSimd.strokeStyle = 'rgba(56,189,248,0.85)';
      cSimd.lineWidth = 1.6;
      cSimd.beginPath(); cSimd.roundRect(bx, 148, 8 * gap + 2, 46, 10); cSimd.stroke();
    }
  }

  // --- Beat 3: Nyquist Sparse Knots -> Sweep Fill driven directly by scroll! ---
  const pNyq = sectionProgress(elNyq);
  {
    const W = 820, H = 320;
    cNyq.clearRect(0, 0, W, H);
    const fillP = easeOut((pNyq - 0.15) / 0.75);
    const sweepW = W * fillP;

    cNyq.fillStyle = '#0c0c10';
    cNyq.fillRect(0, 0, W, H);

    if (sweepW > 1) {
      cNyq.drawImage(sampleOffscreen, 0, 0, sampleOffscreen.width * fillP, sampleOffscreen.height, 0, 0, sweepW, H);
    }

    const cw = 20, ch = 12;
    const dotAlpha = 1 - fillP * 0.5;
    cNyq.strokeStyle = `rgba(52,211,153,${0.18 * dotAlpha})`;
    for (let i = 0; i < cw; i++) {
      const x = (i / (cw - 1)) * W;
      cNyq.beginPath(); cNyq.moveTo(x, 0); cNyq.lineTo(x, H); cNyq.stroke();
    }
    for (let j = 0; j < ch; j++) {
      const y = (j / (ch - 1)) * H;
      cNyq.beginPath(); cNyq.moveTo(0, y); cNyq.lineTo(W, y); cNyq.stroke();
    }
    cNyq.fillStyle = `rgba(52,211,153,${dotAlpha})`;
    for (let j = 0; j < ch; j++) {
      const y = (j / (ch - 1)) * H;
      for (let i = 0; i < cw; i++) {
        const x = (i / (cw - 1)) * W;
        cNyq.beginPath(); cNyq.arc(x, y, 2.5, 0, Math.PI * 2); cNyq.fill();
      }
    }
    if (fillP > 0.02 && fillP < 0.98) {
      cNyq.fillStyle = '#34d399';
      cNyq.fillRect(sweepW - 1.5, 0, 3, H);
    }
  }

  // --- Beat 4: Physics Ceiling Log Chart grows smoothly as you scroll! ---
  const pPhys = sectionProgress(elPhys);
  {
    const W = 820, H = 340;
    cPhys.clearRect(0, 0, W, H);
    const padL = 24, padR = 24, trackW = W - padL - padR;
    const items = [
      { label: 'GPU Fragment Shader (0 B RAM)', us: 0.019, text: '19 ns', col: '#a78bfa' },
      { label: 'Hardware RAM memcpy (Physics Floor)', us: 3.19, text: '3.2 µs', col: '#ffffff' },
      { label: 'fast_blurhash · Nyquist', us: 12.77, text: '12.8 µs (4× memcpy)', col: '#34d399' },
      { label: 'fast_blurhash · SIMD (Default)', us: 80.81, text: '80.8 µs', col: '#38bdf8' },
      { label: 'Metal GPU Compute (sync wall)', us: 224.8, text: '224.8 µs', col: '#fb7185' },
      { label: 'blurhash_ffi (Ref C)', us: 4841.8, text: '4,842 µs', col: '#fbbf24' },
      { label: 'flutter_blurhash (Pure Dart)', us: 11949.3, text: '11,949 µs', col: '#ef4444' },
    ];
    const minL = -2.0, maxL = 4.3;
    const toX = (us) => ((Math.log10(us) - minL) / (maxL - minL)) * trackW;

    const memX = padL + toX(3.19);
    cPhys.strokeStyle = 'rgba(255,255,255,0.25)';
    cPhys.setLineDash([4, 4]);
    cPhys.beginPath(); cPhys.moveTo(memX, 16); cPhys.lineTo(memX, H - 14); cPhys.stroke();
    cPhys.setLineDash([]);
    cPhys.fillStyle = 'rgba(255,255,255,0.6)';
    cPhys.font = '600 10px "JetBrains Mono", monospace';
    cPhys.fillText('RAM FLOOR', memX + 6, 26);

    const grow = easeOut(Math.min(1, pPhys * 1.45));
    items.forEach((it, idx) => {
      const y = 50 + idx * 42;
      const bw = Math.max(6, toX(it.us) * grow);
      cPhys.fillStyle = '#d4d4d8';
      cPhys.font = idx <= 3 ? '600 12px Inter, sans-serif' : '500 12px Inter, sans-serif';
      cPhys.fillText(it.label, padL, y);

      cPhys.fillStyle = it.col;
      cPhys.font = '600 12px "JetBrains Mono", monospace';
      cPhys.textAlign = 'right';
      cPhys.fillText(it.text, W - padR, y);
      cPhys.textAlign = 'left';

      cPhys.fillStyle = 'rgba(255,255,255,0.06)';
      cPhys.beginPath(); cPhys.roundRect(padL, y + 7, trackW, 8, 4); cPhys.fill();
      cPhys.fillStyle = it.col;
      cPhys.beginPath(); cPhys.roundRect(padL, y + 7, bw, 8, 4); cPhys.fill();
    });
  }

  // --- Oscilloscope ---
  drawDecisionOscilloscope(t);
  requestAnimationFrame(drawScrollBeats);
}

/* ============================================================================
 * Visual CPU vs GPU Live Frame-Load Oscilloscope
 * ========================================================================== */
const SCENARIO_CFG = {
  grid: {
    winner: 'fast_blurhash · SIMD (Default)',
    dot: 'blue',
    meta: 'Decode once (0.04 ms) → 0% per-frame GPU burn',
    cpuLabel: 'fast_blurhash (CPU FFI)',
    cpuCol: '#38bdf8',
    gpuLabel: 'GPU Fragment Shader',
    gpuCol: '#f87171',
    cpuNote: '1 spike → flat',
    gpuNote: 're-runs DCT every frame',
  },
  hero: {
    winner: 'fast_blurhash · Nyquist Flag',
    dot: 'emerald',
    meta: '12.8 µs once · or GPU Shader if 0 B RAM needed',
    cpuLabel: 'fast_blurhash (Nyquist)',
    cpuCol: '#34d399',
    gpuLabel: 'GPU Compute (Metal/Vulkan)',
    gpuCol: '#f87171',
    cpuNote: '12.8 µs (4× memcpy)',
    gpuNote: '225 µs sync wall',
  },
  anim: {
    winner: 'GPU Fragment Shader',
    dot: 'purple',
    meta: '19 ns CPU/frame · zero texture re-uploads at 120Hz',
    cpuLabel: 'CPU FFI (re-upload/frame)',
    cpuCol: '#fbbf24',
    gpuLabel: 'GPU Fragment Shader',
    gpuCol: '#a78bfa',
    cpuNote: 're-uploads every frame',
    gpuNote: '19 ns uniform swap',
  },
};

let activeScenario = 'grid';

function drawDecisionOscilloscope(t) {
  if (!decCtx) return;
  const W = decCanvas.width, H = decCanvas.height;
  decCtx.clearRect(0, 0, W, H);
  const cfg = SCENARIO_CFG[activeScenario];
  const padL = 24, padR = 24, trackX = 215, trackW = W - trackX - padR;

  decCtx.strokeStyle = 'rgba(255,255,255,0.06)';
  decCtx.fillStyle = '#52525b';
  decCtx.font = '500 10px "JetBrains Mono", monospace';
  for (let f = 0; f <= 8; f++) {
    const x = trackX + (f / 8) * trackW;
    decCtx.beginPath(); decCtx.moveTo(x, 22); decCtx.lineTo(x, H - 24); decCtx.stroke();
    decCtx.fillText(`F${f}`, x - 6, H - 8);
  }

  function drawLane(yMid, label, note, col, fn) {
    decCtx.fillStyle = '#e4e4e7';
    decCtx.font = '600 12px Inter, sans-serif';
    decCtx.fillText(label, padL, yMid - 4);
    decCtx.fillStyle = col;
    decCtx.font = '500 11px "JetBrains Mono", monospace';
    decCtx.fillText(note, padL, yMid + 14);
    decCtx.strokeStyle = 'rgba(255,255,255,0.08)';
    decCtx.beginPath(); decCtx.moveTo(trackX, yMid + 22); decCtx.lineTo(trackX + trackW, yMid + 22); decCtx.stroke();
    decCtx.strokeStyle = col;
    decCtx.lineWidth = 2.2;
    decCtx.beginPath();
    for (let px = 0; px <= trackW; px += 3) {
      const u = px / trackW;
      const y = yMid + 22 - fn(u, t) * 44;
      if (px === 0) decCtx.moveTo(trackX + px, y);
      else decCtx.lineTo(trackX + px, y);
    }
    decCtx.stroke();
    decCtx.lineWidth = 1;
  }

  const phase = (t * 0.55) % 1;
  if (activeScenario === 'grid') {
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u) => {
      const d = Math.abs(u - 0.03);
      return d < 0.025 ? (1 - d / 0.025) * 0.25 : 0.03;
    });
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u, time) => {
      const wave = ((u * 8 - time * 1.6) % 1 + 1) % 1;
      return wave < 0.22 ? Math.sin((wave / 0.22) * Math.PI) * 0.92 : 0.08;
    });
  } else if (activeScenario === 'hero') {
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u) => {
      const d = Math.abs(u - 0.04);
      return d < 0.03 ? (1 - d / 0.03) * 0.22 : 0.03;
    });
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u) => {
      const d = Math.abs(u - 0.16);
      return d < 0.14 ? Math.cos((d / 0.14) * Math.PI * 0.5) * 0.96 : 0.04;
    });
  } else {
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u, time) => {
      const wave = ((u * 8 - time * 1.6) % 1 + 1) % 1;
      return wave < 0.25 ? Math.sin((wave / 0.25) * Math.PI) * 0.82 : 0.08;
    });
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u) => 0.07 + Math.sin(u * 20 - phase * 6.28) * 0.02);
  }
}

/* ============================================================================
 * Real-World Phone Grid Demo (18 Photos, Live WASM Decode)
 * ========================================================================== */
const PHONE_ITEMS = [
  { hash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj', kind: 'mountain' },
  { hash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH', kind: 'sunset' },
  { hash: 'THEC,t~qWGb=IUxI%ejEIBR~xuaf', kind: 'forest' },
  { hash: 'TKLpT@?w=V_3RkH=10IU,nT1NGn4', kind: 'neon' },
  { hash: 'TgDSt8kDWV~qt7WV_3s:ay?bofj@', kind: 'arch' },
  { hash: 'LGF5]+Yk^6#M@-5c,1J5@[or[Q6.', kind: 'sunset' },
  { hash: 'L6PZfSi_.AyE_3t7t7R**0o#DgR4', kind: 'ocean' },
  { hash: 'LKN]Rv%2Tw=w]~RBVZRi};RPxuwH', kind: 'sunset' },
  { hash: 'L5H2EC=PM+yV0g-mq.wG9c010J}I', kind: 'neon' },
  { hash: 'L47+n#9F00~q00Rj-;M{00M{?bRj', kind: 'arch' },
  { hash: 'L9B:9;~q00IU00-;M{xu00t7ofWB', kind: 'mountain' },
  { hash: 'L8A1@u~q00M{00ay?bWB00ofIUay', kind: 'forest' },
  { hash: 'L7C6k%~q00xu00Rj-;WB00t7M{of', kind: 'ocean' },
  { hash: 'LBF6~.~q00of00WB-;ay00RjM{xu', kind: 'sunset' },
  { hash: 'L35#?{~q00M{00ay-;Rj00WBofxu', kind: 'neon' },
  { hash: 'LCE2_~~q00ay00xu-;WB00ofRjM{', kind: 'sunset' },
  { hash: 'L9F$3.~q00Rj00WB-;xu00ayofM{', kind: 'neon' },
  { hash: 'L59i+.~q00xu00ay-;M{00WBRjof', kind: 'mountain' },
];

const phoneState = { engine: 'fast', net: '3g', timers: [] };

function drawSharpPhoto(canvas, parsed, item, idx) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const basePx = wasmEngine
    ? wasmEngine.decodeRgba(item.hash, w, h, 1.05, 1) || decodeSeparable(parsed, w, h, remezSrgb)
    : decodeSeparable(parsed, w, h, remezSrgb);
  ctx.putImageData(new ImageData(basePx, w, h), 0, 0);

  ctx.save();
  if (item.kind === 'mountain') {
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath(); ctx.arc(w * (0.28 + (idx % 3) * 0.2), h * 0.28, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(10,12,20,0.52)';
    ctx.beginPath(); ctx.moveTo(0, h); ctx.lineTo(w * 0.35, h * 0.48); ctx.lineTo(w * 0.68, h * 0.72); ctx.lineTo(w, h * 0.42); ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(8,10,16,0.78)';
    ctx.beginPath(); ctx.moveTo(0, h); ctx.lineTo(w * 0.22, h * 0.66); ctx.lineTo(w * 0.56, h * 0.54); ctx.lineTo(w, h * 0.78); ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
  } else if (item.kind === 'sunset' || item.kind === 'ocean') {
    const hy = h * 0.56;
    ctx.fillStyle = 'rgba(255,250,235,0.85)';
    ctx.beginPath(); ctx.arc(w * 0.5, hy - 14, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillRect(0, hy, w, h - hy);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    for (let r = 0; r < 6; r++) {
      const rw = 26 - r * 3;
      ctx.fillRect(w * 0.5 - rw / 2, hy + 5 + r * 6, rw, 2);
    }
  } else if (item.kind === 'arch') {
    ctx.fillStyle = 'rgba(12,12,18,0.68)';
    ctx.fillRect(w * 0.14, h * 0.34, w * 0.42, h * 0.66);
    ctx.fillStyle = 'rgba(20,22,30,0.82)';
    ctx.fillRect(w * 0.52, h * 0.22, w * 0.38, h * 0.78);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (let ry = 0; ry < 5; ry++) for (let rx = 0; rx < 3; rx++) ctx.fillRect(w * 0.57 + rx * 10, h * 0.30 + ry * 12, 5, 6);
  } else if (item.kind === 'forest') {
    ctx.fillStyle = 'rgba(8,22,16,0.72)';
    for (let k = 0; k < 5; k++) {
      const tx = 10 + k * 20, th = 36 + ((idx + k) % 3) * 14;
      ctx.beginPath(); ctx.moveTo(tx, h); ctx.lineTo(tx + 10, h - th); ctx.lineTo(tx + 20, h); ctx.closePath(); ctx.fill();
    }
  } else {
    for (let k = 0; k < 5; k++) {
      ctx.fillStyle = `rgba(255,255,255,${0.14 + (k % 3) * 0.1})`;
      ctx.beginPath();
      ctx.arc(((idx * 23 + k * 31) % 76) + 10, ((idx * 17 + k * 27) % 80) + 12, 5 + (k % 4) * 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function buildPhoneGrid() {
  const grid = document.getElementById('phoneGrid');
  if (!grid) return;
  grid.innerHTML = '';
  PHONE_ITEMS.forEach((item, idx) => {
    const tile = document.createElement('div');
    tile.className = 'phone-tile';
    const blurC = document.createElement('canvas');
    blurC.className = 'tile-blur'; blurC.width = 32; blurC.height = 36;
    const sharpC = document.createElement('canvas');
    sharpC.className = 'tile-sharp'; sharpC.width = 96; sharpC.height = 108;
    const parsed = parseBlurhash(item.hash, 1.0);
    if (parsed) drawSharpPhoto(sharpC, parsed, item, idx);
    tile.appendChild(blurC); tile.appendChild(sharpC);
    grid.appendChild(tile);
  });
}

function triggerPhoneFeed(replayNetwork = true) {
  for (const id of phoneState.timers) clearTimeout(id);
  phoneState.timers = [];
  const tiles = document.querySelectorAll('#phoneGrid .phone-tile');
  if (!tiles.length) return;

  const fpsBadge = document.getElementById('phoneFps');
  const readout = document.getElementById('budgetReadout');
  const fill = document.getElementById('budgetFill');
  const sub = document.getElementById('budgetSub');

  if (phoneState.engine === 'fast') {
    fpsBadge.textContent = '120 fps'; fpsBadge.classList.remove('jank');
    readout.textContent = '0.04 ms'; readout.className = 'emerald';
    fill.style.width = '1.5%'; fill.style.background = '#34d399';
    sub.textContent = '18 tiles decoded in 0.04 ms (0.5% of 1 frame @ 120Hz)';
  } else if (phoneState.engine === 'dart') {
    fpsBadge.textContent = 'jank · 6 drops'; fpsBadge.classList.add('jank');
    readout.textContent = '53.7 ms'; readout.className = 'red';
    fill.style.width = '100%'; fill.style.background = '#f87171';
    sub.textContent = 'Pure Dart overflows 8.3 ms frame budget by 6.4× → visible pop-in stutter';
  } else {
    fpsBadge.textContent = 'blank boxes'; fpsBadge.classList.remove('jank');
    readout.textContent = '0 ms'; readout.className = 'dim';
    fill.style.width = '0%';
    sub.textContent = 'Empty gray skeletons until each network image finishes';
  }

  tiles.forEach((tile, idx) => {
    tile.classList.remove('loaded', 'skeleton');
    const blurC = tile.querySelector('.tile-blur');
    const ctx = blurC.getContext('2d');
    const item = PHONE_ITEMS[idx];
    const parsed = parseBlurhash(item.hash, 1.0);

    if (phoneState.engine === 'none') {
      ctx.clearRect(0, 0, blurC.width, blurC.height);
      tile.classList.add('skeleton');
    } else if (phoneState.engine === 'fast') {
      const px = wasmEngine
        ? wasmEngine.decodeRgba(item.hash, 32, 36, 1.0, 1) || decodeSeparable(parsed, 32, 36, remezSrgb)
        : decodeSeparable(parsed, 32, 36, remezSrgb);
      ctx.putImageData(new ImageData(px, 32, 36), 0, 0);
    } else {
      ctx.clearRect(0, 0, blurC.width, blurC.height);
      tile.classList.add('skeleton');
      phoneState.timers.push(setTimeout(() => {
        const px = wasmEngine
          ? wasmEngine.decodeRgba(item.hash, 32, 36, 1.0, 1) || decodeSeparable(parsed, 32, 36, remezSrgb)
          : decodeSeparable(parsed, 32, 36, remezSrgb);
        ctx.putImageData(new ImageData(px, 32, 36), 0, 0);
        tile.classList.remove('skeleton');
      }, 45 + idx * 32));
    }

    if (replayNetwork && phoneState.net !== 'offline') {
      const baseDelay = phoneState.net === '3g' ? 550 : 180;
      const spread = phoneState.net === '3g' ? 1400 : 420;
      phoneState.timers.push(setTimeout(() => tile.classList.add('loaded'), baseDelay + ((idx * 197 + 83) % spread)));
    }
  });
}

/* ============================================================================
 * Interactive Playground + pub.dev Comparison
 * ========================================================================== */
const PRESETS = [
  'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
  'THEC,t~qWGb=IUxI%ejEIBR~xuaf',
  'TKLpT@?w=V_3RkH=10IU,nT1NGn4',
  'TgDSt8kDWV~qt7WV_3s:ay?bofj@',
];

const MODE_STAT = {
  simd: ['20.0 µs', '#38bdf8'],
  nyquist: ['5.3 µs', '#34d399'],
  gpu: ['19 ns', '#a78bfa'],
};

const CMP_DATA = {
  '32': [
    ['flutter_blurhash (Dart)', 193.1, '#ef4444'],
    ['blurhash_ffi (Ref C)', 77.5, '#fbbf24'],
    ['fast_blurhash (SIMD)', 1.70, '#38bdf8'],
    ['fast_blurhash (Nyquist)', 1.66, '#34d399'],
  ],
  '64': [
    ['flutter_blurhash (Dart)', 749.2, '#ef4444'],
    ['blurhash_ffi (Ref C)', 296.7, '#fbbf24'],
    ['fast_blurhash (SIMD)', 5.51, '#38bdf8'],
    ['fast_blurhash (Nyquist)', 2.74, '#34d399'],
  ],
  '128': [
    ['flutter_blurhash (Dart)', 2983.2, '#ef4444'],
    ['blurhash_ffi (Ref C)', 1183.2, '#fbbf24'],
    ['fast_blurhash (SIMD)', 20.0, '#38bdf8'],
    ['fast_blurhash (Nyquist)', 5.30, '#34d399'],
  ],
  '256': [
    ['flutter_blurhash (Dart)', 11949.3, '#ef4444'],
    ['blurhash_ffi (Ref C)', 4841.8, '#fbbf24'],
    ['fast_blurhash (SIMD)', 80.8, '#38bdf8'],
    ['fast_blurhash (Nyquist)', 12.8, '#34d399'],
  ],
};

const pgState = { hash: PRESETS[0], mode: 'simd', overlay: null, cmpRes: '128' };
const previewCanvas = document.getElementById('previewCanvas');
const previewCtx = previewCanvas.getContext('2d');
const webglCanvas = document.getElementById('webglCanvas');
const overlayCanvas = document.getElementById('overlayCanvas');
const overlayCtx = overlayCanvas.getContext('2d');
const renderPgGL = createWebGLRenderer(webglCanvas);

function updatePlayground() {
  const parsed = parseBlurhash(pgState.hash, 1.0);
  if (!parsed) return;
  const [dr, dg, db] = parsed.dcRgb;
  document.getElementById('brandDot').style.background = `rgb(${dr},${dg},${db})`;
  document.getElementById('ambientGlow').style.background =
    `radial-gradient(ellipse 55% 45% at 50% 0%, rgba(${dr},${dg},${db},0.22), transparent 72%)`;

  const stat = document.getElementById('heroStat');
  stat.textContent = MODE_STAT[pgState.mode][0];
  stat.style.color = MODE_STAT[pgState.mode][1];

  const w = 256, h = 160;
  const ref = decodeSeparable(parsed, w, h, exactSrgb);
  const lat = getLattice(parsed, w, h);
  let tag = '';

  if (pgState.mode === 'gpu' && pgState.overlay !== 'diff' && renderPgGL) {
    previewCanvas.classList.add('hidden');
    webglCanvas.classList.remove('hidden');
    renderPgGL(parsed, w, h);
    tag = 'Live WebGL · 19 ns CPU · 0 B RAM';
  } else {
    webglCanvas.classList.add('hidden');
    previewCanvas.classList.remove('hidden');
    const engineTag = wasmEngine ? 'WASM' : 'JS';
    let px = ref;
    if (pgState.mode === 'nyquist') {
      px = wasmEngine
        ? wasmEngine.decodeRgba(pgState.hash, w, h, 1.0, 2) || decodeNyquist(parsed, w, h).pixels
        : decodeNyquist(parsed, w, h).pixels;
      tag = `${engineTag} Nyquist · ${lat.cw}×${lat.ch} knots`;
    } else {
      px = wasmEngine
        ? wasmEngine.decodeRgba(pgState.hash, w, h, 1.0, 1) || decodeSeparable(parsed, w, h, remezSrgb)
        : decodeSeparable(parsed, w, h, remezSrgb);
      tag = `${engineTag} SIMD128 · ≤ 1 LSB`;
    }
    previewCanvas.width = w; previewCanvas.height = h;
    if (pgState.overlay === 'diff') {
      const diff = new Uint8ClampedArray(w * h * 4);
      let maxErr = 0;
      for (let i = 0; i < ref.length; i += 4) {
        const m = Math.max(Math.abs(ref[i] - px[i]), Math.abs(ref[i + 1] - px[i + 1]), Math.abs(ref[i + 2] - px[i + 2]));
        if (m > maxErr) maxErr = m;
        const v = Math.min(255, m * 12);
        diff[i] = Math.min(255, v * 1.3); diff[i + 1] = Math.min(255, v * 0.5); diff[i + 2] = Math.min(255, v * 1.7); diff[i + 3] = 255;
      }
      previewCtx.putImageData(new ImageData(diff, w, h), 0, 0);
      tag = `10× Diff · Max ${maxErr} LSB`;
    } else {
      previewCtx.putImageData(new ImageData(px, w, h), 0, 0);
    }
  }

  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  if (pgState.overlay === 'lattice') {
    overlayCtx.fillStyle = '#34d399';
    for (let y = 0; y < lat.ch; y++) {
      const py = (y / (lat.ch - 1)) * overlayCanvas.height;
      for (let x = 0; x < lat.cw; x++) {
        const px = (x / (lat.cw - 1)) * overlayCanvas.width;
        overlayCtx.beginPath(); overlayCtx.arc(px, py, 2.2, 0, Math.PI * 2); overlayCtx.fill();
      }
    }
    tag = `${lat.cw}×${lat.ch} knots → ${w}×${h}`;
  }
  document.getElementById('stageTag').textContent = tag;
}

function runLiveBrowserBenchmark() {
  const out = document.getElementById('liveBenchOut');
  out.classList.remove('hidden');
  const hash = pgState.hash;
  const parsed = parseBlurhash(hash, 1.0);
  if (!parsed) return;
  const w = 256, h = 256;

  decodeSeparable(parsed, w, h, exactSrgb);
  const t0 = performance.now();
  for (let i = 0; i < 12; i++) decodeSeparable(parsed, w, h, exactSrgb);
  const jsUs = ((performance.now() - t0) * 1000) / 12;

  if (!wasmEngine) {
    out.innerHTML = `<span>Your CPU (256×256): JS ${Math.round(jsUs)} µs</span>`;
    return;
  }
  const benchWasm = (mode, iters) => {
    for (let i = 0; i < 8; i++) wasmEngine.decodeRgba(hash, w, h, 1.0, mode);
    const s = performance.now();
    for (let i = 0; i < iters; i++) wasmEngine.decodeRgba(hash, w, h, 1.0, mode);
    return ((performance.now() - s) * 1000) / iters;
  };
  const simdUs = benchWasm(1, 80), nyqUs = benchWasm(2, 160);
  out.innerHTML =
    `<span>Your CPU (256×256 live):</span>` +
    `<span>JS: <strong>${Math.round(jsUs)} µs</strong></span>` +
    `<span style="color:#38bdf8">fast_blurhash SIMD: <strong>${Math.round(simdUs)} µs</strong> (${(jsUs / simdUs).toFixed(1)}×)</span>` +
    `<span style="color:#34d399">fast_blurhash Nyquist: <strong>${Math.round(nyqUs)} µs</strong> (${(jsUs / nyqUs).toFixed(1)}×)</span>`;
}

function renderCompareBars() {
  const rows = CMP_DATA[pgState.cmpRes];
  const max = Math.max(...rows.map((r) => r[1]));
  const el = document.getElementById('cmpBars');
  el.innerHTML = '';
  for (const [name, us, col] of rows) {
    const pct = Math.max(1.2, (us / max) * 100);
    const val = us >= 100 ? `${Math.round(us).toLocaleString()} µs` : `${us.toFixed(1)} µs`;
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.innerHTML = `
      <div class="bar-meta"><span>${name}</span><strong style="color:${col}">${val}</strong></div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${col};"></div></div>`;
    el.appendChild(row);
  }
}

function bindCopy(btnId, stateId) {
  const btn = document.getElementById(btnId);
  const st = document.getElementById(stateId);
  if (!btn || !st) return;
  btn.onclick = () => {
    navigator.clipboard.writeText('dart pub add fast_blurhash').then(() => {
      st.textContent = 'Copied';
      setTimeout(() => (st.textContent = 'Copy'), 1200);
    });
  };
}

function init() {
  bindCopy('heroCopy', 'heroCopyState');
  bindCopy('copyCmd', 'copyState');

  // Phone demo
  buildPhoneGrid();
  document.querySelectorAll('#phoneEngineTabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#phoneEngineTabs button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      phoneState.engine = b.dataset.engine;
      triggerPhoneFeed(true);
    };
  });
  document.querySelectorAll('#phoneNetTabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#phoneNetTabs button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      phoneState.net = b.dataset.net;
      triggerPhoneFeed(true);
    };
  });
  document.getElementById('phoneReloadBtn').onclick = () => triggerPhoneFeed(true);

  // Playground
  const swRow = document.getElementById('presetsRow');
  PRESETS.forEach((h, i) => {
    const btn = document.createElement('button');
    btn.className = 'swatch' + (i === 0 ? ' active' : '');
    btn.setAttribute('aria-label', `Preset ${i + 1}`);
    const c = document.createElement('canvas'); c.width = 24; c.height = 24;
    const p = parseBlurhash(h);
    c.getContext('2d').putImageData(new ImageData(decodeSeparable(p, 24, 24, remezSrgb), 24, 24), 0, 0);
    btn.appendChild(c);
    btn.onclick = () => {
      document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
      btn.classList.add('active');
      pgState.hash = h;
      updatePlayground();
    };
    swRow.appendChild(btn);
  });

  document.querySelectorAll('#modeTabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#modeTabs button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      pgState.mode = b.dataset.mode;
      updatePlayground();
    };
  });
  document.querySelectorAll('#viewPills button[data-view]').forEach((b) => {
    b.onclick = () => {
      pgState.overlay = pgState.overlay === b.dataset.view ? null : b.dataset.view;
      document.querySelectorAll('#viewPills button[data-view]').forEach((x) => x.classList.toggle('active', x.dataset.view === pgState.overlay));
      updatePlayground();
    };
  });
  document.getElementById('liveBenchBtn').onclick = runLiveBrowserBenchmark;

  // CPU vs GPU oscilloscope
  document.querySelectorAll('#scenarioTabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#scenarioTabs button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      activeScenario = b.dataset.sc;
      const cfg = SCENARIO_CFG[activeScenario];
      document.getElementById('pickWinner').textContent = cfg.winner;
      document.getElementById('pickMeta').textContent = cfg.meta;
      const dot = document.querySelector('#decisionPick .pick-dot');
      if (dot) dot.className = `pick-dot ${cfg.dot}`;
    };
  });

  // Compare bars
  document.querySelectorAll('#cmpResTabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#cmpResTabs button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      pgState.cmpRes = b.dataset.res;
      renderCompareBars();
    };
  });

  updatePlayground();
  renderCompareBars();
  triggerPhoneFeed(true);
  loadWasmEngine();
  requestAnimationFrame(drawScrollBeats);
}

init();
