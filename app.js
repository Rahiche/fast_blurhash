/* ============================================================================
 * fast_blurhash — Scroll-Scrubbed Interactive Film + Live Playground
 * All timings are real measured benchmarks (Apple Silicon M3, iOS 18.5, Android arm64).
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
    numX,
    numY,
    colors,
    clipsToe:
      colors[0] - acR <= 0.0031308 ||
      colors[1] - acG <= 0.0031308 ||
      colors[2] - acB <= 0.0031308,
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
  return {
    cw: Math.min(w, Math.max(16, parsed.numX * mult)),
    ch: Math.min(h, Math.max(16, parsed.numY * mult)),
    mult,
  };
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
 * SCROLL-SCRUBBED INTERACTIVE FILM (5 Scenes)
 * ========================================================================== */
const SCENES = [
  {
    kicker: '01 / 05 · THE RACE',
    title: 'BlurHash, at the speed of RAM.',
    sub: '128×128 decode · real time ratio (slowed 1,000× so you can see it)',
  },
  {
    kicker: '02 / 05 · PUB.DEV LANDSCAPE',
    title: 'Why other packages hit a wall.',
    sub: '128×128 measured on Apple Silicon · every extra layer costs milliseconds',
  },
  {
    kicker: '03 / 05 · SIMD-REMEZ (DEFAULT)',
    title: 'Zero copies. 8 pixels per cycle.',
    sub: '60× faster than blurhash_ffi · 149× faster than pure Dart · ≤ 1 LSB exact',
  },
  {
    kicker: '04 / 05 · NYQUIST SPECTRAL LATTICE',
    title: 'Skip 99% of the math.',
    sub: '320 sample knots → integer SIMD fills 65,536 pixels · up to 379× faster',
  },
  {
    kicker: '05 / 05 · THE PHYSICS CEILING',
    title: 'You cannot go faster than memory.',
    sub: '256×256: 12.8 µs vs 3.2 µs raw RAM memcpy · only 0-byte GPU shaders go lower',
  },
];

// Pre-render a crisp BlurHash offscreen canvas for film scenes
const FILM_HASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
const FILM_PARSED = parseBlurhash(FILM_HASH, 1.0);
const filmSampleCanvas = document.createElement('canvas');
filmSampleCanvas.width = 160;
filmSampleCanvas.height = 100;
filmSampleCanvas
  .getContext('2d')
  .putImageData(new ImageData(decodeSeparable(FILM_PARSED, 160, 100, remezSrgb), 160, 100), 0, 0);

const filmCanvas = document.getElementById('filmCanvas');
const filmCtx = filmCanvas.getContext('2d');
const filmWebGL = document.getElementById('filmWebGL');
const renderFilmGL = createWebGLRenderer(filmWebGL);

let filmProgress = 0;       // 0..1 continuous video timeline (never touches window scroll!)
let lastSceneIdx = -1;
let isPlaying = true;       // auto-plays gently like an explainer video
let lastFrameMs = 0;

function easeOut(t) {
  return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
}

/* Scene 0: Visual Speed Race (128x128) */
function drawSceneRace(ctx, localP, t) {
  const W = 1200, H = 680;
  // Loop race smoothly using time + scroll progress
  const raceT = ((t * 0.28 + localP * 0.6) % 1);
  const racers = [
    { name: 'fast_blurhash · Nyquist', us: 5.3, col: '#34d399', speed: '563×' },
    { name: 'fast_blurhash · SIMD', us: 20.0, col: '#38bdf8', speed: '149×' },
    { name: 'blurhash_ffi (C ref)', us: 1183.2, col: '#fbbf24', speed: '2.5×' },
    { name: 'flutter_blurhash (Dart)', us: 2983.2, col: '#f87171', speed: '1.0×' },
  ];

  // Visual 4-panel decode scan race
  const cardW = 246, cardH = 160, gap = 24;
  const startX = (W - (cardW * 4 + gap * 3)) / 2;
  const cardY = 230;

  // Simulated virtual clock in microseconds from 0..3200 us
  const simUs = raceT * 3200;

  racers.forEach((r, idx) => {
    const x = startX + idx * (cardW + gap);
    const doneRatio = Math.min(1, simUs / r.us);
    const finished = doneRatio >= 1;

    // Card frame
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.strokeStyle = finished ? r.col : 'rgba(255,255,255,0.1)';
    ctx.lineWidth = finished ? 1.8 : 1;
    ctx.beginPath();
    ctx.roundRect(x, cardY, cardW, cardH, 14);
    ctx.fill();
    ctx.stroke();

    // Clipped scanning BlurHash reveal
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + 2, cardY + 2, cardW - 4, cardH - 4, 12);
    ctx.clip();
    const revealH = (cardH - 4) * doneRatio;
    ctx.drawImage(
      filmSampleCanvas,
      0, 0, filmSampleCanvas.width, filmSampleCanvas.height * doneRatio,
      x + 2, cardY + 2, cardW - 4, revealH,
    );
    if (!finished && revealH > 1) {
      ctx.fillStyle = r.col;
      ctx.fillRect(x + 2, cardY + 2 + revealH - 2, cardW - 4, 2.5);
    }
    ctx.restore();

    // Labels below card
    ctx.fillStyle = '#f4f4f5';
    ctx.font = '600 14px Inter, sans-serif';
    ctx.fillText(r.name, x, cardY + cardH + 28);

    ctx.fillStyle = r.col;
    ctx.font = '600 22px "JetBrains Mono", monospace';
    ctx.fillText(`${r.us < 100 ? r.us.toFixed(1) : Math.round(r.us).toLocaleString()} µs`, x, cardY + cardH + 58);

    ctx.fillStyle = finished ? r.col : '#71717a';
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText(finished ? `DONE · ${r.speed}` : `${Math.round(doneRatio * 100)}% decoding...`, x, cardY + cardH + 80);
  });

  // Virtual microsecond clock bar
  ctx.fillStyle = '#71717a';
  ctx.font = '500 13px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`virtual clock: ${Math.round(simUs).toLocaleString()} µs  (1 frame @ 120Hz = 8,333 µs)`, W / 2, 540);
  ctx.textAlign = 'left';
}

/* Scene 1: pub.dev Pipeline Breakdown */
function drawScenePubDev(ctx, localP) {
  const W = 1200;
  const rows = [
    { pkg: 'blurhash_dart', us: '~3,000 µs', col: '#ef4444', pct: 1.0, steps: ['Pure Dart', 'package:image', 'pow() ×3/px'] },
    { pkg: 'flutter_blurhash', us: '2,983 µs', col: '#f87171', pct: 0.96, steps: ['Pure Dart', 'O(W·H·n²)', 'pow() ×3/px'] },
    { pkg: 'blurhash_ffi', us: '1,183 µs', col: '#fbbf24', pct: 0.44, steps: ['Ref C FFI', 'malloc/free', 'powf() ×3/px'] },
    { pkg: 'fast_blurhash', us: '5.3 – 20 µs', col: '#34d399', pct: 0.03, steps: ['NEON/SSE2', 'Remez Poly', 'Nyquist Lattice'] },
  ];

  const left = 110, right = W - 110;
  rows.forEach((r, idx) => {
    const enter = easeOut((localP * 2.4) - idx * 0.1);
    if (enter <= 0) return;
    const y = 210 + idx * 92;
    ctx.globalAlpha = enter;

    ctx.fillStyle = idx === 3 ? '#fff' : '#d4d4d8';
    ctx.font = '600 16px Inter, sans-serif';
    ctx.fillText(r.pkg, left, y);

    ctx.fillStyle = r.col;
    ctx.font = '600 16px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(r.us, right, y);
    ctx.textAlign = 'left';

    // Pipeline chips
    let cx = left + 195;
    for (const s of r.steps) {
      const tw = ctx.measureText(s).width + 22;
      ctx.fillStyle = idx === 3 ? 'rgba(52, 211, 153, 0.12)' : 'rgba(255,255,255,0.04)';
      ctx.strokeStyle = idx === 3 ? 'rgba(52, 211, 153, 0.45)' : 'rgba(255,255,255,0.09)';
      ctx.beginPath();
      ctx.roundRect(cx, y - 18, tw, 25, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = idx === 3 ? '#a7f3d0' : '#a1a1aa';
      ctx.font = '500 12px "JetBrains Mono", monospace';
      ctx.fillText(s, cx + 11, y - 1);
      cx += tw + 10;
    }

    // Proportional latency bar
    const trackW = right - left;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(left, y + 18, trackW, 8, 4);
    ctx.fill();
    ctx.fillStyle = r.col;
    ctx.beginPath();
    ctx.roundRect(left, y + 18, Math.max(10, trackW * r.pct * enter), 8, 4);
    ctx.fill();
    ctx.globalAlpha = 1;
  });
}

/* Scene 2: SIMD-Remez (Zero-Copy + 8-wide NEON + Remez Curve) */
function drawSceneSimd(ctx, localP, t) {
  const W = 1200;
  const cx = W / 2;

  // Top: Scalar 1 px + red stall
  const count = 24, gap = 36;
  const startX = cx - (count * gap) / 2;
  const sIdx = Math.floor(t * 7) % count;

  ctx.fillStyle = '#71717a';
  ctx.font = '500 13px "JetBrains Mono", monospace';
  ctx.fillText('OLD: 1 px/step · powf() & LUT gather stall', startX, 215);

  for (let i = 0; i < count; i++) {
    const x = startX + i * gap;
    ctx.fillStyle = i === sIdx ? '#f87171' : i < sIdx ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.05)';
    ctx.beginPath();
    ctx.roundRect(x, 232, 26, 40, 6);
    ctx.fill();
  }

  // Bottom: 8-wide SIMD-Remez parallel sweep
  const block = Math.floor(t * 2.4) % 3;
  ctx.fillStyle = '#38bdf8';
  ctx.font = '600 13px "JetBrains Mono", monospace';
  ctx.fillText('NOW: 8 px NEON/SSE2 · degree-4 Remez curve · Uint8List.address (0 copies)', startX, 330);

  for (let i = 0; i < count; i++) {
    const x = startX + i * gap;
    const active = Math.floor(i / 8) === block;
    ctx.fillStyle = active ? '#38bdf8' : 'rgba(56, 189, 248, 0.16)';
    ctx.beginPath();
    ctx.roundRect(x, 348, 26, 40, 6);
    ctx.fill();
  }

  // Highlight vector lane box
  const bx = startX + block * 8 * gap - 6;
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(bx, 341, 8 * gap + 2, 54, 11);
  ctx.stroke();

  // 3 clean metric pills underneath
  const pills = [
    ['60×', 'vs blurhash_ffi'],
    ['≤ 1 LSB', '~59 dB PSNR'],
    ['+0 KB', 'leak over 1.3 GB'],
  ];
  const pw = 220, pg = 28;
  const px0 = cx - (pw * 3 + pg * 2) / 2;
  pills.forEach(([big, small], i) => {
    const x = px0 + i * (pw + pg);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, 445, pw, 84, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.font = '600 28px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(big, x + pw / 2, 486);
    ctx.fillStyle = '#a1a1aa';
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText(small, x + pw / 2, 512);
  });
  ctx.textAlign = 'left';
}

/* Scene 3: Nyquist-Adaptive Spectral Lattice Morph */
function drawSceneNyquist(ctx, localP, t) {
  const W = 1200;
  const boxW = 540, boxH = 336;
  const bx = (W - boxW) / 2, by = 195;

  // Phase morph driven by scroll progress inside scene:
  // 0..0.4: sparse knots appear over dark grid
  // 0.4..1.0: integer SIMD wave fills smoothly into full image
  const fillP = easeOut((localP - 0.15) / 0.65);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 18);
  ctx.clip();

  ctx.fillStyle = '#0c0c10';
  ctx.fillRect(bx, by, boxW, boxH);

  // Sweeping filled BlurHash image
  const sweepW = boxW * fillP;
  if (sweepW > 1) {
    ctx.drawImage(
      filmSampleCanvas,
      0, 0, filmSampleCanvas.width * fillP, filmSampleCanvas.height,
      bx, by, sweepW, boxH,
    );
  }

  // Overlay Nyquist 20x16 knots
  const cw = 20, ch = 12;
  const dotAlpha = 1 - fillP * 0.45;
  ctx.strokeStyle = `rgba(52, 211, 153, ${0.18 * dotAlpha})`;
  ctx.lineWidth = 1;
  for (let i = 0; i < cw; i++) {
    const x = bx + (i / (cw - 1)) * boxW;
    ctx.beginPath(); ctx.moveTo(x, by); ctx.lineTo(x, by + boxH); ctx.stroke();
  }
  for (let j = 0; j < ch; j++) {
    const y = by + (j / (ch - 1)) * boxH;
    ctx.beginPath(); ctx.moveTo(bx, y); ctx.lineTo(bx + boxW, y); ctx.stroke();
  }

  for (let j = 0; j < ch; j++) {
    const y = by + (j / (ch - 1)) * boxH;
    for (let i = 0; i < cw; i++) {
      const x = bx + (i / (cw - 1)) * boxW;
      const pulse = 2.6 + Math.sin(t * 3 + i * 0.4 + j * 0.4) * 0.6;
      ctx.fillStyle = `rgba(52, 211, 153, ${dotAlpha})`;
      ctx.beginPath();
      ctx.arc(x, y, pulse, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Sweeping vertical SIMD scanline
  if (fillP > 0.02 && fillP < 0.98) {
    ctx.fillStyle = '#34d399';
    ctx.fillRect(bx + sweepW - 1.5, by, 3, boxH);
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(52, 211, 153, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 18);
  ctx.stroke();

  // Caption pills
  ctx.fillStyle = '#34d399';
  ctx.font = '600 14px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('240 exact knots  →  integer NEON/SSE2 blend  →  65,536 pixels (379× vs blurhash_ffi)', W / 2, by + boxH + 34);
  ctx.textAlign = 'left';
}

/* Scene 4: Physics Ceiling (RAM memcpy wall + GPU Compute wall + 19ns Fragment Shader) */
function drawScenePhysics(ctx, localP) {
  const W = 1200;
  const left = 130, right = W - 130, trackW = right - left;

  // Log-scale horizontal bar chart for 256x256 (0.019 us .. 11,949 us)
  const items = [
    { label: 'GPU Fragment Shader (0 B RAM)', us: 0.019, text: '19 ns', col: '#a78bfa' },
    { label: 'Hardware RAM memcpy (Physics Floor)', us: 3.19, text: '3.2 µs', col: '#ffffff' },
    { label: 'fast_blurhash · Nyquist (256×256)', us: 12.77, text: '12.8 µs  (4× memcpy)', col: '#34d399' },
    { label: 'fast_blurhash · SIMD (Exact ≤ 1 LSB)', us: 80.81, text: '80.8 µs', col: '#38bdf8' },
    { label: 'Apple M3 Metal GPU Compute', us: 224.8, text: '224.8 µs  (sync wall)', col: '#fb7185' },
    { label: 'blurhash_ffi (Reference C)', us: 4841.8, text: '4,842 µs', col: '#fbbf24' },
    { label: 'flutter_blurhash (Pure Dart)', us: 11949.3, text: '11,949 µs', col: '#ef4444' },
  ];

  // Log mapping: log10(0.01) = -2 .. log10(20000) = 4.3
  const minL = -2.0, maxL = 4.3;
  const toX = (us) => ((Math.log10(us) - minL) / (maxL - minL)) * trackW;

  // Vertical dashed physics floor line at RAM memcpy (3.19 us)
  const memX = left + toX(3.19);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(memX, 185);
  ctx.lineTo(memX, 555);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.fillText('RAM BANDWIDTH FLOOR', memX + 8, 198);

  items.forEach((it, idx) => {
    const enter = easeOut((localP * 2.4) - idx * 0.07);
    if (enter <= 0) return;
    const y = 225 + idx * 48;
    const w = Math.max(8, toX(it.us) * enter);

    ctx.globalAlpha = enter;
    ctx.fillStyle = '#e4e4e7';
    ctx.font = idx <= 2 ? '600 13px Inter, sans-serif' : '500 13px Inter, sans-serif';
    ctx.fillText(it.label, left, y - 6);

    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(left, y + 2, trackW, 10, 5);
    ctx.fill();

    ctx.fillStyle = it.col;
    ctx.beginPath();
    ctx.roundRect(left, y + 2, w, 10, 5);
    ctx.fill();

    ctx.fillStyle = it.col;
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(it.text, right, y - 6);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  });

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 12px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('Logarithmic scale · 256×256 RGBA8 (262 KB) · measured on Apple M3', W / 2, 590);
  ctx.textAlign = 'left';
}

function drawSceneByIndex(ctx, idx, localP, t) {
  if (idx === 0) drawSceneRace(ctx, localP, t);
  else if (idx === 1) drawScenePubDev(ctx, localP);
  else if (idx === 2) drawSceneSimd(ctx, localP, t);
  else if (idx === 3) drawSceneNyquist(ctx, localP, t);
  else drawScenePhysics(ctx, localP);
}

function renderFilm(ms) {
  const dt = lastFrameMs ? Math.min(0.05, (ms - lastFrameMs) / 1000) : 0.016;
  lastFrameMs = ms;
  const t = ms * 0.001;

  if (isPlaying) {
    filmProgress = (filmProgress + dt * 0.04) % 1; // ~25s smooth looping video, zero scroll interference
  }

  const sceneFloat = filmProgress * 4.999;
  const sceneIdx = Math.min(4, Math.floor(sceneFloat));
  const localP = sceneFloat - sceneIdx;

  if (sceneIdx !== lastSceneIdx) {
    lastSceneIdx = sceneIdx;
    const sc = SCENES[sceneIdx];
    document.getElementById('sceneKicker').textContent = sc.kicker;
    document.getElementById('sceneTitle').textContent = sc.title;
    document.getElementById('sceneSub').textContent = sc.sub;
    document.querySelectorAll('#chapterNav button').forEach((b, i) => {
      b.classList.toggle('active', i === sceneIdx);
    });
  }
  document.getElementById('timelineFill').style.width = `${(filmProgress * 100).toFixed(2)}%`;

  const glAlpha = Math.max(0, Math.min(1, (sceneFloat - 3.7) / 0.5)) * 0.28;
  filmWebGL.style.opacity = glAlpha.toFixed(3);
  if (glAlpha > 0.01 && renderFilmGL) {
    const p = parseBlurhash(FILM_HASH, 1.0 + Math.sin(t * 0.9) * 0.25);
    if (p) renderFilmGL(p, 320, 180);
  }

  // Offset Y slightly upward since the title is now cleanly above the video viewport
  filmCtx.clearRect(0, 0, filmCanvas.width, filmCanvas.height);

  const fadeOut = localP > 0.9 && sceneIdx < 4 ? (1 - localP) / 0.1 : 1;
  const fadeIn = localP < 0.08 && sceneIdx > 0 ? localP / 0.08 : 1;
  const mainAlpha = Math.max(0, Math.min(1, Math.min(fadeOut, fadeIn)));

  filmCtx.save();
  filmCtx.globalAlpha = mainAlpha;
  filmCtx.translate(0, -110);
  drawSceneByIndex(filmCtx, sceneIdx, localP, t);
  filmCtx.restore();

  if (localP > 0.9 && sceneIdx < 4) {
    const nextAlpha = (localP - 0.9) / 0.1;
    filmCtx.save();
    filmCtx.globalAlpha = nextAlpha;
    filmCtx.translate(0, -110);
    drawSceneByIndex(filmCtx, sceneIdx + 1, 0.25, t);
    filmCtx.restore();
  }

  drawDecisionOscilloscope(t);
  requestAnimationFrame(renderFilm);
}

/* ============================================================================
 * Visual CPU vs GPU Live Frame-Load Oscilloscope (Zero Text Wall)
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
const decCanvas = document.getElementById('decisionCanvas');
const decCtx = decCanvas ? decCanvas.getContext('2d') : null;

function drawDecisionOscilloscope(t) {
  if (!decCtx) return;
  const W = decCanvas.width, H = decCanvas.height;
  decCtx.clearRect(0, 0, W, H);

  const cfg = SCENARIO_CFG[activeScenario];
  const padL = 24, padR = 24, trackX = 215, trackW = W - trackX - padR;

  // Frame ticks along bottom (F0 .. F10 @ 120Hz)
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

    // Baseline
    decCtx.strokeStyle = 'rgba(255,255,255,0.08)';
    decCtx.beginPath();
    decCtx.moveTo(trackX, yMid + 22);
    decCtx.lineTo(trackX + trackW, yMid + 22);
    decCtx.stroke();

    // Animated scrolling pulse waveform
    decCtx.strokeStyle = col;
    decCtx.lineWidth = 2.2;
    decCtx.beginPath();
    for (let px = 0; px <= trackW; px += 3) {
      const u = px / trackW;
      const amp = fn(u, t);
      const y = yMid + 22 - amp * 44;
      if (px === 0) decCtx.moveTo(trackX + px, y);
      else decCtx.lineTo(trackX + px, y);
    }
    decCtx.stroke();
    decCtx.lineWidth = 1;
  }

  // Waveform shapes per scenario (pure visual storytelling!)
  const phase = (t * 0.55) % 1;
  if (activeScenario === 'grid') {
    // CPU: single tiny spike at F0, then flat 0%
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u) => {
      const d = Math.abs(u - 0.03);
      return d < 0.025 ? (1 - d / 0.025) * 0.25 : 0.03;
    });
    // GPU Shader: heavy red spike on EVERY single frame
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u, time) => {
      const wave = ((u * 8 - time * 1.6) % 1 + 1) % 1;
      return wave < 0.22 ? Math.sin((wave / 0.22) * Math.PI) * 0.92 : 0.08;
    });
  } else if (activeScenario === 'hero') {
    // CPU Nyquist: tiny brief blip at F0
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u) => {
      const d = Math.abs(u - 0.04);
      return d < 0.03 ? (1 - d / 0.03) * 0.22 : 0.03;
    });
    // GPU Compute: giant wide red stall block across F0..F2
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u) => {
      const d = Math.abs(u - 0.16);
      return d < 0.14 ? Math.cos((d / 0.14) * Math.PI * 0.5) * 0.96 : 0.04;
    });
  } else {
    // Anim: CPU re-uploads every frame (amber spikes), GPU Shader flat near 0 (purple)
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u, time) => {
      const wave = ((u * 8 - time * 1.6) % 1 + 1) % 1;
      return wave < 0.25 ? Math.sin((wave / 0.25) * Math.PI) * 0.82 : 0.08;
    });
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u) => {
      return 0.07 + Math.sin(u * 20 - phase * 6.28) * 0.02;
    });
  }
}

/* ============================================================================
 * Real WebAssembly SIMD128 Engine (fast_blurhash.wasm — 20 KB compiled from C99)
 * ========================================================================== */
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
    if (badge) {
      badge.textContent = 'WASM SIMD128 · 20 KB';
      badge.classList.add('ready');
    }
    // Re-render film sample canvas, phone grid, and playground using the real C99 WASM binary!
    const filmPx = wasmEngine.decodeRgba(FILM_HASH, 160, 100, 1.0, 1);
    if (filmPx) {
      filmSampleCanvas.getContext('2d').putImageData(new ImageData(filmPx, 160, 100), 0, 0);
    }
    updatePlayground();
    triggerPhoneFeed(false);
  } catch (err) {
    console.warn('WASM SIMD128 unavailable, using JS fallback:', err);
    const pill = document.getElementById('liveEnginePill');
    if (pill) pill.textContent = 'JS Fallback';
  }
}

function runLiveBrowserBenchmark() {
  const out = document.getElementById('liveBenchOut');
  out.classList.remove('hidden');
  const hash = pgState.hash;
  const parsed = parseBlurhash(hash, 1.0);
  if (!parsed) return;
  const w = 256, h = 256;

  // Measure JS reference
  const jsIters = 12;
  decodeSeparable(parsed, w, h, exactSrgb);
  let t0 = performance.now();
  for (let i = 0; i < jsIters; i++) decodeSeparable(parsed, w, h, exactSrgb);
  const jsUs = ((performance.now() - t0) * 1000) / jsIters;

  if (!wasmEngine) {
    out.innerHTML = `<span>Your browser (256×256): JS ${Math.round(jsUs)} µs · WASM unavailable</span>`;
    return;
  }

  const benchWasm = (mode, iters) => {
    for (let i = 0; i < 8; i++) wasmEngine.decodeRgba(hash, w, h, 1.0, mode);
    const s = performance.now();
    for (let i = 0; i < iters; i++) wasmEngine.decodeRgba(hash, w, h, 1.0, mode);
    return ((performance.now() - s) * 1000) / iters;
  };
  const simdUs = benchWasm(1, 80);
  const nyqUs = benchWasm(2, 160);

  out.innerHTML =
    `<span>Your CPU (256×256 live):</span>` +
    `<span>JS: <strong>${Math.round(jsUs)} µs</strong></span>` +
    `<span style="color:#38bdf8">fast_blurhash SIMD: <strong>${Math.round(simdUs)} µs</strong> (${(jsUs / simdUs).toFixed(1)}×)</span>` +
    `<span style="color:#34d399">fast_blurhash Nyquist: <strong>${Math.round(nyqUs)} µs</strong> (${(jsUs / nyqUs).toFixed(1)}×)</span>`;
}

/* ============================================================================
 * Real-World Phone Grid Demo (18 Photos, Live WASM Decode + Simulated Network)
 * ========================================================================== */
const PHONE_ITEMS = [
  { hash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj', kind: 'mountain', accent: '#f59e0b' },
  { hash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH', kind: 'sunset', accent: '#fb7185' },
  { hash: 'THEC,t~qWGb=IUxI%ejEIBR~xuaf', kind: 'forest', accent: '#34d399' },
  { hash: 'TKLpT@?w=V_3RkH=10IU,nT1NGn4', kind: 'neon', accent: '#38bdf8' },
  { hash: 'TgDSt8kDWV~qt7WV_3s:ay?bofj@', kind: 'arch', accent: '#e4e4e7' },
  { hash: 'LGF5]+Yk^6#M@-5c,1J5@[or[Q6.', kind: 'dune', accent: '#fbbf24' },
  { hash: 'L6PZfSi_.AyE_3t7t7R**0o#DgR4', kind: 'ocean', accent: '#60a5fa' },
  { hash: 'LKN]Rv%2Tw=w]~RBVZRi};RPxuwH', kind: 'sunset', accent: '#f472b6' },
  { hash: 'L5H2EC=PM+yV0g-mq.wG9c010J}I', kind: 'night', accent: '#a78bfa' },
  { hash: 'L47+n#9F00~q00Rj-;M{00M{?bRj', kind: 'arch', accent: '#cbd5e1' },
  { hash: 'L9B:9;~q00IU00-;M{xu00t7ofWB', kind: 'mountain', accent: '#93c5fd' },
  { hash: 'L8A1@u~q00M{00ay?bWB00ofIUay', kind: 'forest', accent: '#6ee7b7' },
  { hash: 'L7C6k%~q00xu00Rj-;WB00t7M{of', kind: 'ocean', accent: '#38bdf8' },
  { hash: 'LBF6~.~q00of00WB-;ay00RjM{xu', kind: 'dune', accent: '#fcd34d' },
  { hash: 'L35#?{~q00M{00ay-;Rj00WBofxu', kind: 'night', accent: '#818cf8' },
  { hash: 'LCE2_~~q00ay00xu-;WB00ofRjM{', kind: 'sunset', accent: '#fda4af' },
  { hash: 'L9F$3.~q00Rj00WB-;xu00ayofM{', kind: 'neon', accent: '#2dd4bf' },
  { hash: 'L59i+.~q00xu00ay-;M{00WBRjof', kind: 'mountain', accent: '#a5b4fc' },
];

const phoneState = { engine: 'fast', net: '3g', timers: [] };

/* Draws a crisp, stylized photography-like scene tinted to match its BlurHash DC color
 * so the BlurHash -> crisp image cross-fade looks seamless and never relies on external URLs. */
function drawSharpPhoto(canvas, parsed, item, idx) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  // Base BlurHash image softened slightly as atmospheric light
  const basePx = wasmEngine
    ? wasmEngine.decodeRgba(item.hash, w, h, 1.05, 1) || decodeSeparable(parsed, w, h, remezSrgb)
    : decodeSeparable(parsed, w, h, remezSrgb);
  ctx.putImageData(new ImageData(basePx, w, h), 0, 0);

  // Add crisp geometric/photographic foreground detail matching scene type
  ctx.save();
  if (item.kind === 'mountain') {
    // Glowing sun + crisp layered peaks
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath(); ctx.arc(w * (0.28 + (idx % 3) * 0.2), h * 0.28, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(10,12,20,0.52)';
    ctx.beginPath(); ctx.moveTo(0, h); ctx.lineTo(w * 0.35, h * 0.48); ctx.lineTo(w * 0.68, h * 0.72); ctx.lineTo(w, h * 0.42); ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(8,10,16,0.78)';
    ctx.beginPath(); ctx.moveTo(0, h); ctx.lineTo(w * 0.22, h * 0.66); ctx.lineTo(w * 0.56, h * 0.54); ctx.lineTo(w, h * 0.78); ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
  } else if (item.kind === 'sunset' || item.kind === 'ocean') {
    // Horizon + crisp sun reflection ripples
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
    // Minimalist architectural lines & windows
    ctx.fillStyle = 'rgba(12,12,18,0.68)';
    ctx.fillRect(w * 0.14, h * 0.34, w * 0.42, h * 0.66);
    ctx.fillStyle = 'rgba(20,22,30,0.82)';
    ctx.fillRect(w * 0.52, h * 0.22, w * 0.38, h * 0.78);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (let ry = 0; ry < 5; ry++) {
      for (let rx = 0; rx < 3; rx++) {
        ctx.fillRect(w * 0.57 + rx * 10, h * 0.30 + ry * 12, 5, 6);
      }
    }
  } else if (item.kind === 'forest') {
    ctx.fillStyle = 'rgba(8,22,16,0.72)';
    for (let t = 0; t < 5; t++) {
      const tx = 10 + t * 20;
      const th = 36 + ((idx + t) % 3) * 14;
      ctx.beginPath(); ctx.moveTo(tx, h); ctx.lineTo(tx + 10, h - th); ctx.lineTo(tx + 20, h); ctx.closePath(); ctx.fill();
    }
  } else {
    // Crisp bokeh circles + subtle frame vignette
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
    blurC.className = 'tile-blur';
    blurC.width = 32;
    blurC.height = 36;
    const sharpC = document.createElement('canvas');
    sharpC.className = 'tile-sharp';
    sharpC.width = 96;
    sharpC.height = 108;

    const parsed = parseBlurhash(item.hash, 1.0);
    if (parsed) {
      drawSharpPhoto(sharpC, parsed, item, idx);
    }
    tile.appendChild(blurC);
    tile.appendChild(sharpC);
    grid.appendChild(tile);
  });
}

function clearPhoneTimers() {
  for (const id of phoneState.timers) clearTimeout(id);
  phoneState.timers = [];
}

function triggerPhoneFeed(replayNetwork = true) {
  clearPhoneTimers();
  const tiles = document.querySelectorAll('#phoneGrid .phone-tile');
  if (!tiles.length) return;

  const fpsBadge = document.getElementById('phoneFps');
  const readout = document.getElementById('budgetReadout');
  const fill = document.getElementById('budgetFill');
  const sub = document.getElementById('budgetSub');

  // Update frame-budget HUD
  if (phoneState.engine === 'fast') {
    fpsBadge.textContent = '120 fps';
    fpsBadge.classList.remove('jank');
    readout.textContent = '0.04 ms';
    readout.className = 'emerald';
    fill.style.width = '1.5%';
    fill.style.background = '#34d399';
    sub.textContent = '18 tiles decoded in 0.04 ms (0.5% of 1 frame @ 120Hz)';
  } else if (phoneState.engine === 'dart') {
    fpsBadge.textContent = 'jank · 6 drops';
    fpsBadge.classList.add('jank');
    readout.textContent = '53.7 ms';
    readout.className = 'red';
    fill.style.width = '100%';
    fill.style.background = '#f87171';
    sub.textContent = 'Pure Dart overflows 8.3 ms frame budget by 6.4× → visible pop-in stutter';
  } else {
    fpsBadge.textContent = 'blank boxes';
    fpsBadge.classList.remove('jank');
    readout.textContent = '0 ms';
    readout.className = 'dim';
    fill.style.width = '0%';
    sub.textContent = 'Users stare at empty gray skeletons until each network image finishes';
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
      // Instant Frame-0 decode via real fast_blurhash.wasm!
      const px = wasmEngine
        ? wasmEngine.decodeRgba(item.hash, 32, 36, 1.0, 1) || decodeSeparable(parsed, 32, 36, remezSrgb)
        : decodeSeparable(parsed, 32, 36, remezSrgb);
      ctx.putImageData(new ImageData(px, 32, 36), 0, 0);
    } else {
      // Simulate real Pure Dart staggered decode lag (~3 ms per 128px tile = visible sequential pop-in)
      ctx.clearRect(0, 0, blurC.width, blurC.height);
      tile.classList.add('skeleton');
      const delay = 45 + idx * 32;
      phoneState.timers.push(setTimeout(() => {
        const px = wasmEngine
          ? wasmEngine.decodeRgba(item.hash, 32, 36, 1.0, 1) || decodeSeparable(parsed, 32, 36, remezSrgb)
          : decodeSeparable(parsed, 32, 36, remezSrgb);
        ctx.putImageData(new ImageData(px, 32, 36), 0, 0);
        tile.classList.remove('skeleton');
      }, delay));
    }

    // Staggered simulated network arrival of sharp photos
    if (replayNetwork && phoneState.net !== 'offline') {
      const baseDelay = phoneState.net === '3g' ? 550 : 180;
      const spread = phoneState.net === '3g' ? 1400 : 420;
      const netDelay = baseDelay + ((idx * 197 + 83) % spread);
      phoneState.timers.push(setTimeout(() => {
        tile.classList.add('loaded');
      }, netDelay));
    }
  });
}

/* ============================================================================
 * Interactive Playground + pub.dev Comparison Section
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
    previewCanvas.width = w;
    previewCanvas.height = h;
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
        overlayCtx.beginPath();
        overlayCtx.arc(px, py, 2.2, 0, Math.PI * 2);
        overlayCtx.fill();
      }
    }
    tag = `${lat.cw}×${lat.ch} knots → ${w}×${h}`;
  }
  document.getElementById('stageTag').textContent = tag;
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

function init() {
  // Play / Pause + clickable timeline scrub (NEVER touches window scroll!)
  const playBtn = document.getElementById('playBtn');
  playBtn.onclick = () => {
    isPlaying = !isPlaying;
    playBtn.textContent = isPlaying ? '⏸' : '▶';
  };

  const timelineTrack = document.getElementById('timelineTrack');
  if (timelineTrack) {
    timelineTrack.onclick = (e) => {
      const rect = timelineTrack.getBoundingClientRect();
      filmProgress = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
    };
  }

  // Chapter click jumps straight to that chapter inside the video player
  document.querySelectorAll('#chapterNav button').forEach((b) => {
    b.onclick = () => {
      const idx = Number(b.dataset.scene);
      filmProgress = (idx + 0.35) / 5;
    };
  });

  // Playground presets
  const swRow = document.getElementById('presetsRow');
  PRESETS.forEach((h, i) => {
    const btn = document.createElement('button');
    btn.className = 'swatch' + (i === 0 ? ' active' : '');
    btn.setAttribute('aria-label', `Preset ${i + 1}`);
    const c = document.createElement('canvas');
    c.width = 24; c.height = 24;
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
      document.querySelectorAll('#viewPills button[data-view]').forEach((x) => {
        x.classList.toggle('active', x.dataset.view === pgState.overlay);
      });
      updatePlayground();
    };
  });

  const liveBenchBtn = document.getElementById('liveBenchBtn');
  if (liveBenchBtn) {
    liveBenchBtn.onclick = runLiveBrowserBenchmark;
  }

  document.querySelectorAll('#cmpResTabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#cmpResTabs button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      pgState.cmpRes = b.dataset.res;
      renderCompareBars();
    };
  });

  document.getElementById('copyCmd').onclick = () => {
    navigator.clipboard.writeText('dart pub add fast_blurhash').then(() => {
      const s = document.getElementById('copyState');
      s.textContent = 'Copied';
      setTimeout(() => (s.textContent = 'Copy'), 1200);
    });
  };

  // CPU vs GPU interactive scenario selector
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

  // Phone app demo controls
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
  const reloadBtn = document.getElementById('phoneReloadBtn');
  if (reloadBtn) reloadBtn.onclick = () => triggerPhoneFeed(true);

  updatePlayground();
  renderCompareBars();
  triggerPhoneFeed(true);
  loadWasmEngine();
  drawDecisionOscilloscope(t);
  requestAnimationFrame(renderFilm);
}

/* ============================================================================
 * Visual CPU vs GPU Live Frame-Load Oscilloscope (Zero Text Wall)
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
const decCanvas = document.getElementById('decisionCanvas');
const decCtx = decCanvas ? decCanvas.getContext('2d') : null;

function drawDecisionOscilloscope(t) {
  if (!decCtx) return;
  const W = decCanvas.width, H = decCanvas.height;
  decCtx.clearRect(0, 0, W, H);

  const cfg = SCENARIO_CFG[activeScenario];
  const padL = 24, padR = 24, trackX = 215, trackW = W - trackX - padR;

  // Frame ticks along bottom (F0 .. F10 @ 120Hz)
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

    // Baseline
    decCtx.strokeStyle = 'rgba(255,255,255,0.08)';
    decCtx.beginPath();
    decCtx.moveTo(trackX, yMid + 22);
    decCtx.lineTo(trackX + trackW, yMid + 22);
    decCtx.stroke();

    // Animated scrolling pulse waveform
    decCtx.strokeStyle = col;
    decCtx.lineWidth = 2.2;
    decCtx.beginPath();
    for (let px = 0; px <= trackW; px += 3) {
      const u = px / trackW;
      const amp = fn(u, t);
      const y = yMid + 22 - amp * 44;
      if (px === 0) decCtx.moveTo(trackX + px, y);
      else decCtx.lineTo(trackX + px, y);
    }
    decCtx.stroke();
    decCtx.lineWidth = 1;
  }

  // Waveform shapes per scenario (pure visual storytelling!)
  const phase = (t * 0.55) % 1;
  if (activeScenario === 'grid') {
    // CPU: single tiny spike at F0, then flat 0%
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u) => {
      const d = Math.abs(u - 0.03);
      return d < 0.025 ? (1 - d / 0.025) * 0.25 : 0.03;
    });
    // GPU Shader: heavy red spike on EVERY single frame
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u, time) => {
      const wave = ((u * 8 - time * 1.6) % 1 + 1) % 1;
      return wave < 0.22 ? Math.sin((wave / 0.22) * Math.PI) * 0.92 : 0.08;
    });
  } else if (activeScenario === 'hero') {
    // CPU Nyquist: tiny brief blip at F0
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u) => {
      const d = Math.abs(u - 0.04);
      return d < 0.03 ? (1 - d / 0.03) * 0.22 : 0.03;
    });
    // GPU Compute: giant wide red stall block across F0..F2
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u) => {
      const d = Math.abs(u - 0.16);
      return d < 0.14 ? Math.cos((d / 0.14) * Math.PI * 0.5) * 0.96 : 0.04;
    });
  } else {
    // Anim: CPU re-uploads every frame (amber spikes), GPU Shader flat near 0 (purple)
    drawLane(62, cfg.cpuLabel, cfg.cpuNote, cfg.cpuCol, (u, time) => {
      const wave = ((u * 8 - time * 1.6) % 1 + 1) % 1;
      return wave < 0.25 ? Math.sin((wave / 0.25) * Math.PI) * 0.82 : 0.08;
    });
    drawLane(148, cfg.gpuLabel, cfg.gpuNote, cfg.gpuCol, (u) => {
      return 0.07 + Math.sin(u * 20 - phase * 6.28) * 0.02;
    });
  }
}

init();
