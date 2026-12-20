// Vynoriq Enhance - video pipeline (Electron main process, or CLI for tests). Everything is local.
//
//   ffmpeg decode (trim, deinterlace, HDR->SDR, stabilize, crop, deblock, denoise) -> raw RGB frames
//   -> [RIFE ncnn-vulkan in overlapping chunks: fps up / slow motion]
//   -> AI upscale (ONNX Runtime + DirectML, uint8 in/out models, tiles for big frames)
//   -> ffmpeg encode (scale to target, colour, sharpen, grain, NVENC or software) + audio.
//
// Rule: the source is NEVER downscaled before the AI model. Resizing happens only after it.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { once } = require('events');

let ort = null;
function getOrt() { if (!ort) ort = require('onnxruntime-node'); return ort; }

const RIFE_CHUNK = 48; // source frames per RIFE batch (temp disk stays small)

// ---------- helpers ----------
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function fracToNum(s) {
  if (!s || s === '0/0') return 0;
  const [a, b] = String(s).split('/').map(Number);
  return b ? a / b : a;
}
function rmrf(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch {} }

function run(cmd, args, { signal, onLine, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, windowsHide: true });
    let err = '';
    const onAbort = () => { try { p.kill(); } catch {} };
    if (signal) { if (signal.aborted) onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    const feed = (d) => { const t = d.toString(); err = (err + t).slice(-6000); if (onLine) t.split(/\r?\n|\r/).forEach((l) => l && onLine(l)); };
    p.stdout.on('data', feed);
    p.stderr.on('data', feed);
    p.on('error', reject);
    p.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal && signal.aborted) return reject(new Error('Cancelled'));
      code === 0 ? resolve(err) : reject(new Error(`${path.basename(cmd)} exited ${code}\n${err.slice(-1500)}`));
    });
  });
}

function runJson(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve(JSON.parse(out)) : reject(new Error(err || 'ffprobe failed'))));
  });
}

// A long-running ffmpeg whose stdout/stdin we stream. Rejects `done` on a non-zero exit.
function stream(cmd, args, signal, opts = {}) {
  const p = spawn(cmd, args, { windowsHide: true, ...opts });
  let err = '';
  p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
  const onAbort = () => { try { p.kill(); } catch {} };
  if (signal) { if (signal.aborted) onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
  p.done = new Promise((resolve, reject) => {
    p.on('error', reject);
    p.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal && signal.aborted) return reject(new Error('Cancelled'));
      code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} exited ${code}\n${err.slice(-1500)}`));
    });
  });
  p.done.catch(() => {});
  if (p.stdin) p.stdin.on('error', () => {}); // a closed pipe is reported through `done`
  return p;
}

// Split a byte stream into fixed-size frames.
async function* readFrames(readable, size) {
  let parts = [], have = 0;
  for await (const c of readable) {
    parts.push(c); have += c.length;
    if (have < size) continue;
    let buf = parts.length === 1 ? parts[0] : Buffer.concat(parts, have);
    let off = 0;
    while (have - off >= size) { yield Buffer.from(buf.subarray(off, off + size)); off += size; }
    parts = off < have ? [buf.subarray(off)] : [];
    have -= off;
  }
}

// ---------- probe / encoders ----------
const HDR_TRC = ['smpte2084', 'arib-std-b67'];
async function probe(tools, file) {
  const j = await runJson(tools.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  const v = (j.streams || []).find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  if (!v) throw new Error('No video was found in this file.');
  const a = (j.streams || []).find((s) => s.codec_type === 'audio');
  let w = v.width, h = v.height, rot = 0;
  const sd = (v.side_data_list || []).find((x) => x.rotation !== undefined);
  if (sd) rot = Math.abs(Number(sd.rotation)) % 180;
  if (v.tags && v.tags.rotate) rot = Math.abs(Number(v.tags.rotate)) % 180;
  if (rot === 90) [w, h] = [h, w];
  let fps = fracToNum(v.avg_frame_rate) || fracToNum(v.r_frame_rate) || 30;
  if (fps > 240 || fps < 1) fps = fracToNum(v.r_frame_rate) || 30;
  const duration = Number(j.format && j.format.duration) || Number(v.duration) || 0;
  return {
    width: w, height: h, fps, duration,
    audio: a ? a.codec_name : null, vcodec: v.codec_name, bitrate: Number(j.format && j.format.bit_rate) || 0,
    hdr: HDR_TRC.includes(v.color_transfer), interlaced: !!v.field_order && !['progressive', 'unknown'].includes(v.field_order),
  };
}

let encCache = null;
async function detectEncoders(tools) {
  if (encCache) return encCache;
  const test = async (c) => {
    try { await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=640x360:d=0.1', '-frames:v', '2', '-c:v', c, '-f', 'null', '-']); return true; } catch { return false; }
  };
  const [h264, hevc, av1] = await Promise.all(['h264_nvenc', 'hevc_nvenc', 'av1_nvenc'].map(test));
  encCache = { h264_nvenc: h264, hevc_nvenc: hevc, av1_nvenc: av1 };
  return encCache;
}

// ---------- plan ----------
const MODELS = {
  natural: { scale: 2, file: () => 'natural_x2', label: 'Natural' },
  sharp: { scale: 4, file: (dn) => `sharp_x4_dn${dn}`, label: 'Max Sharp' },
  anime: { scale: 4, file: () => 'anime_x4', label: 'Anime' },
  none: { scale: 1, file: null, label: 'No AI' },
};
const CROPS = { none: 0, '9:16': 9 / 16, '16:9': 16 / 9, '1:1': 1, '4:5': 4 / 5 };

function normOpts(o) {
  const n = (v, d, a, b) => { const x = Number(v); return Number.isFinite(x) ? clamp(x, a, b) : d; };
  const codec = ['h264', 'hevc', 'av1'].includes(o.codec) ? o.codec : 'h264';
  let container = ['mp4', 'mov', 'mkv'].includes(o.container) ? o.container : 'mp4';
  if (codec === 'av1' && container === 'mov') container = 'mp4'; // MOV cannot hold AV1
  return {
    codec, container,
    model: MODELS[o.model] ? o.model : 'natural',
    resolution: ['source', '1080', '1440', '2160'].includes(String(o.resolution)) ? String(o.resolution) : '2160',
    fps: ['source', '24', '30', '60', '120'].includes(String(o.fps)) ? String(o.fps) : 'source',
    slowmo: [1, 2, 4].includes(Number(o.slowmo)) ? Number(o.slowmo) : 1,
    compression: n(o.compression, 0, 0, 100), denoise: n(o.denoise, 0, 0, 100),
    sharpen: n(o.sharpen, 0, 0, 100), grain: n(o.grain, 0, 0, 100),
    stabilize: n(o.stabilize, 0, 0, 100), deinterlace: o.deinterlace === true ? true : o.deinterlace === false ? false : 'auto',
    brightness: n(o.brightness, 0, -100, 100), contrast: n(o.contrast, 0, -100, 100), saturation: n(o.saturation, 0, -100, 100),
    crop: CROPS[o.crop] !== undefined ? o.crop : 'none', cropX: n(o.cropX, 0, -1, 1), cropY: n(o.cropY, 0, -1, 1),
    trimStart: n(o.trimStart, 0, 0, 1e9), trimEnd: n(o.trimEnd, 0, 0, 1e9),
    audio: ['auto', 'aac', 'none', 'loudnorm'].includes(o.audio) ? o.audio : 'auto',
    quality: ['high', 'max', 'small'].includes(o.quality) ? o.quality : 'high',
  };
}

// Decide every size and rate up front so the UI can show it before starting.
function planJob(info, raw) {
  const o = normOpts(raw || {});
  const start = Math.min(o.trimStart, Math.max(0, info.duration - 0.1));
  const end = o.trimEnd > start ? Math.min(o.trimEnd, info.duration || o.trimEnd) : info.duration;
  const dur = Math.max(0.05, end - start);

  // crop (on the full-resolution source)
  let cw = info.width, ch = info.height, cx = 0, cy = 0;
  const ar = CROPS[o.crop];
  if (ar) {
    if (info.width / info.height > ar) { ch = info.height; cw = even(Math.floor(info.height * ar)); }
    else { cw = info.width; ch = even(Math.floor(info.width / ar)); }
    cw = Math.min(cw, info.width - (info.width % 2)); ch = Math.min(ch, info.height - (info.height % 2));
    cx = even(((info.width - cw) / 2) * (1 + o.cropX)); cy = even(((info.height - ch) / 2) * (1 + o.cropY));
    cx = clamp(cx, 0, info.width - cw); cy = clamp(cy, 0, info.height - ch);
  } else { cw = info.width - (info.width % 2); ch = info.height - (info.height % 2); }

  // output size: target short side, crop aspect kept
  const srcShort = Math.min(cw, ch);
  const T = o.resolution === 'source' ? srcShort : Number(o.resolution);
  const portrait = ch > cw;
  // a chosen crop at a fixed size gives the exact standard frame (9:16 at 1080p = 1080x1920, never 1918)
  const long = ar && o.resolution !== 'source' ? Math.max(ar, 1 / ar) : Math.max(cw, ch) / srcShort;
  const outShort = even(T), outLong = even(T * long);
  const [outW, outH] = portrait ? [outShort, outLong] : [outLong, outShort];

  // AI: full-res source in, 1 or 2 passes, resize after
  const M = MODELS[o.model];
  const need = T / srcShort;
  const passes = o.model === 'none' ? 0 : (o.model === 'natural' && need > 2.05 ? 2 : 1);
  const aiScale = M.scale ** passes;
  const aiW = cw * aiScale, aiH = ch * aiScale;
  const dn = Math.round(o.denoise / 25) * 25;

  // frame rate / slow motion
  const srcFps = Math.round(info.fps * 1000) / 1000;
  const playFps = o.fps === 'source' ? srcFps : Number(o.fps);
  const wantRate = playFps * o.slowmo / srcFps; // frames needed per source frame
  const rifeM = wantRate > 1.05 ? Math.min(16, Math.ceil(wantRate - 0.05)) : 1;
  const pipeRate = srcFps * rifeM / o.slowmo; // rate the frames are fed to the encoder at
  const needFpsFilter = Math.abs(pipeRate - playFps) > 0.01;
  const srcFrames = Math.max(1, Math.round(dur * srcFps));
  const pipeFrames = srcFrames * rifeM;
  const outFrames = Math.max(1, Math.round(dur * o.slowmo * playFps));
  const deint = o.deinterlace === 'auto' ? !!info.interlaced : o.deinterlace;
  const audioMode = o.slowmo > 1 || !info.audio ? 'none' : o.audio;

  return {
    opts: o, start, dur, cw, ch, cx, cy, cropped: !!ar, outW, outH, passes, aiScale, aiW, aiH, dn,
    model: o.model, modelLabel: M.label, srcFps, playFps, rifeM, pipeRate, needFpsFilter,
    srcFrames, pipeFrames, outFrames, deint, hdr: !!info.hdr, audioMode, outDuration: dur * o.slowmo,
  };
}

// ---------- filters ----------
function preFilters(plan, { stab, forBefore } = {}) {
  const o = plan.opts, f = [];
  if (plan.deint) f.push('bwdif=mode=send_frame');
  f.push(`fps=${plan.srcFps}`);
  if (plan.hdr) f.push('zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p');
  if (stab === 'detect') f.push(`vidstabdetect=shakiness=6:accuracy=15:result=transforms.trf`);
  if (stab === 'apply') f.push(`vidstabtransform=input=transforms.trf:smoothing=${Math.round(4 + o.stabilize * 0.36)}:optzoom=1:interpol=bicubic`);
  if (plan.cropped) f.push(`crop=${plan.cw}:${plan.ch}:${plan.cx}:${plan.cy}`);
  else if (plan.cw !== undefined) f.push(`crop=${plan.cw}:${plan.ch}:0:0`);
  if (!forBefore && o.compression > 0) {
    const k = o.compression / 100;
    f.push(`deblock=filter=${k < 0.5 ? 'weak' : 'strong'}:block=8:alpha=${(0.05 + 0.15 * k).toFixed(3)}:beta=${(0.03 + 0.1 * k).toFixed(3)}:gamma=${(0.03 + 0.1 * k).toFixed(3)}:delta=${(0.03 + 0.1 * k).toFixed(3)}`);
  }
  // Max Sharp has denoise built into the model weights; the others use a light spatial-temporal pass.
  if (!forBefore && o.denoise > 0 && (o.model !== 'sharp')) {
    const d = o.denoise / 100;
    f.push(`hqdn3d=${(d * 5).toFixed(2)}:${(d * 4).toFixed(2)}:${(d * 7).toFixed(2)}:${(d * 6).toFixed(2)}`);
  }
  return f.join(',');
}

function postFilters(plan, forBefore) {
  const o = plan.opts, f = [];
  if (plan.needFpsFilter) f.push(`fps=${plan.playFps}`);
  f.push(`scale=${plan.outW}:${plan.outH}:flags=lanczos:out_color_matrix=bt709:out_range=tv`, 'format=yuv420p');
  if (!forBefore) {
    if (o.brightness || o.contrast || o.saturation)
      f.push(`eq=brightness=${(o.brightness / 400).toFixed(3)}:contrast=${(1 + o.contrast / 200).toFixed(3)}:saturation=${(1 + o.saturation / 100).toFixed(3)}`);
    if (o.sharpen > 0) f.push(`cas=strength=${(o.sharpen / 100 * 0.9).toFixed(3)}`);
    if (o.grain > 0) f.push(`noise=c0s=${Math.round(o.grain / 100 * 14)}:c0f=t+u`);
  }
  return f.join(',');
}

function videoCodecArgs(plan, enc, preview) {
  const o = plan.opts;
  const px = plan.outW * plan.outH * plan.playFps;
  const base = { h264: 60, hevc: 40, av1: 30 }[o.codec];
  const qmul = { high: 1, max: 1.6, small: 0.55 }[o.quality];
  const mbps = Math.max(6, Math.round(base * qmul * (px / (3840 * 2160 * 60)) ** 0.75));
  const g = String(Math.round(plan.playFps * 2));
  const nv = `${o.codec === 'h264' ? 'h264' : o.codec}_nvenc`;
  const tag = o.container !== 'mkv' && o.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [];
  let a;
  if (enc[nv]) {
    a = ['-c:v', nv, '-preset', preview ? 'p4' : 'p6', '-tune', 'hq', '-rc', 'vbr', '-b:v', `${mbps}M`, '-maxrate', `${Math.round(mbps * 1.5)}M`, '-bufsize', `${mbps * 2}M`, '-g', g, '-spatial-aq', '1'];
    if (o.codec === 'h264') a.push('-profile:v', 'high', '-bf', '2');
    if (o.codec === 'hevc') a.push('-profile:v', 'main', '-bf', '2');
  } else {
    const crf = { high: 0, max: -3, small: 4 }[o.quality];
    if (o.codec === 'h264') a = ['-c:v', 'libx264', '-preset', preview ? 'veryfast' : 'slow', '-crf', String(17 + crf), '-g', g];
    else if (o.codec === 'hevc') a = ['-c:v', 'libx265', '-preset', preview ? 'veryfast' : 'medium', '-crf', String(20 + crf), '-g', g, '-x265-params', 'log-level=error'];
    else a = ['-c:v', 'libsvtav1', '-preset', preview ? '10' : '6', '-crf', String(28 + crf), '-g', g];
  }
  return [...a, ...tag, '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
}

function audioArgs(plan, info) {
  const m = plan.audioMode;
  if (m === 'none') return { map: [], args: ['-an'] };
  const copyOk = m === 'auto' && ['aac', 'mp3'].includes(info.audio) || (m === 'auto' && plan.opts.container === 'mkv');
  if (copyOk) return { map: ['-map', '1:a:0?'], args: ['-c:a', 'copy'] };
  if (m === 'loudnorm') return { map: ['-map', '1:a:0?'], args: ['-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000'] };
  return { map: ['-map', '1:a:0?'], args: ['-c:a', 'aac', '-b:a', '256k'] };
}

// ---------- AI upscaler (ONNX Runtime) ----------
async function createUpscaler(modelsDir, plan, log) {
  if (!plan.passes) return null;
  const O = getOrt();
  const base = MODELS[plan.model].file(plan.dn);
  const tries = [
    [`${base}_fp16.onnx`, ['dml']], [`${base}.onnx`, ['dml']], [`${base}.onnx`, ['cpu']],
  ];
  let sess = null, used = null, lastErr = null;
  for (const [f, ep] of tries) {
    const p = path.join(modelsDir, f);
    if (!fs.existsSync(p)) continue;
    try {
      sess = await O.InferenceSession.create(p, { executionProviders: ep, graphOptimizationLevel: 'all' });
      // smoke test: fp16 on some GPUs loads but fails or returns zeros
      const t = new O.Tensor('uint8', new Uint8Array(64 * 64 * 3).fill(128), [64, 64, 3]);
      const r = (await sess.run({ input: t })).output.data;
      if (!r.length || r[Math.floor(r.length / 2)] < 60) throw new Error('bad output');
      used = `${f} on ${ep[0]}`;
      break;
    } catch (e) { lastErr = e; sess = null; }
  }
  if (!sess) throw new Error('The AI model could not be loaded: ' + (lastErr && lastErr.message));
  log(`model ${used}`);
  const s = MODELS[plan.model].scale;
  const MAXPX = s === 2 ? 1.1e6 : 0.6e6; // larger frames go through in tiles: needs about 2 GB of graphics memory, not 5 (a full card is 10x slower)
  const PAD = 24;

  async function runOne(buf, w, h) {
    const t = new O.Tensor('uint8', new Uint8Array(buf.buffer, buf.byteOffset, buf.length), [h, w, 3]);
    const y = (await sess.run({ input: t })).output.data;
    return Buffer.from(y.buffer, y.byteOffset, y.length);
  }
  async function upTiled(buf, w, h) {
    if (w * h <= MAXPX) return runOne(buf, w, h);
    const side = Math.floor(Math.sqrt(MAXPX)) - 2 * PAD;
    const nx = Math.ceil(w / side), ny = Math.ceil(h / side);
    const tw = Math.ceil(w / nx), th = Math.ceil(h / ny);
    const W2 = w * s, out = Buffer.allocUnsafe(w * s * h * s * 3);
    for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
      const x0 = tx * tw, y0 = ty * th, x1 = Math.min(w, x0 + tw), y1 = Math.min(h, y0 + th);
      const px0 = Math.max(0, x0 - PAD), py0 = Math.max(0, y0 - PAD), px1 = Math.min(w, x1 + PAD), py1 = Math.min(h, y1 + PAD);
      const pw = px1 - px0, ph = py1 - py0, tile = Buffer.allocUnsafe(pw * ph * 3);
      for (let r = 0; r < ph; r++) buf.copy(tile, r * pw * 3, ((py0 + r) * w + px0) * 3, ((py0 + r) * w + px1) * 3);
      const up = await runOne(tile, pw, ph);
      const ox = (x0 - px0) * s, oy = (y0 - py0) * s, cw2 = (x1 - x0) * s, chh = (y1 - y0) * s, upW = pw * s;
      for (let r = 0; r < chh; r++) up.copy(out, ((y0 * s + r) * W2 + x0 * s) * 3, ((oy + r) * upW + ox) * 3, ((oy + r) * upW + ox + cw2) * 3);
    }
    return out;
  }
  return {
    used,
    async upscale(buf, w, h) {
      let b = buf, cw = w, chh = h;
      for (let i = 0; i < plan.passes; i++) { b = await upTiled(b, cw, chh); cw *= s; chh *= s; }
      return b;
    },
    release() { try { sess.release(); } catch {} },
  };
}

// ---------- RIFE (ncnn-vulkan) in overlapping chunks ----------
// rife-ncnn-vulkan with N inputs and N*m outputs gives output i = source time i/m exactly,
// so each chunk overlaps the next by one frame and we keep the first (L-1)*m outputs.
function writeBmp(file, rgb, w, h) {
  const stride = (w * 3 + 3) & ~3, size = 54 + stride * h, b = Buffer.alloc(size);
  b.write('BM', 0); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(-h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  b.writeUInt32LE(stride * h, 34);
  for (let y = 0; y < h; y++) {
    let s = y * w * 3, d = 54 + y * stride;
    for (let x = 0; x < w; x++, s += 3, d += 3) { b[d] = rgb[s + 2]; b[d + 1] = rgb[s + 1]; b[d + 2] = rgb[s]; }
  }
  fs.writeFileSync(file, b);
}

async function* rifeFrames(src, plan, tools, work, signal, log) {
  const m = plan.rifeM, w = plan.cw, h = plan.ch, size = w * h * 3;
  const it = src[Symbol.asyncIterator]();
  let carry = null, ended = false, n = 0;

  async function nextChunk() {
    if (ended && !carry) return null;
    const frames = carry ? [carry] : [];
    while (!ended && frames.length < RIFE_CHUNK + 1) {
      const r = await it.next();
      if (r.done) ended = true; else frames.push(r.value);
    }
    if (!frames.length) return null;
    const last = ended;
    carry = last ? null : frames[frames.length - 1];
    if (frames.length === 1) return { dups: frames[0], count: m };
    const id = n++, din = path.join(work, `r${id}_in`), dout = path.join(work, `r${id}_out`);
    fs.mkdirSync(din, { recursive: true }); fs.mkdirSync(dout, { recursive: true });
    frames.forEach((f, i) => writeBmp(path.join(din, String(i + 1).padStart(8, '0') + '.bmp'), f, w, h));
    const L = frames.length;
    await run(tools.rife, ['-i', din, '-o', dout, '-m', 'rife-v4.6', '-n', String(L * m), '-g', String(tools.gpu ?? 0), '-j', '2:3:3', '-f', 'png'], { signal, cwd: path.dirname(tools.rife) });
    rmrf(din);
    return { dir: dout, count: last ? L * m : (L - 1) * m };
  }

  let pending = nextChunk();
  while (true) {
    const c = await pending;
    if (!c) break;
    pending = nextChunk(); // next RIFE batch runs on the GPU while we upscale this one
    pending.catch(() => {});
    if (c.dups) { for (let i = 0; i < c.count; i++) yield c.dups; continue; }
    const p = stream(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-framerate', '25', '-i', path.join(c.dir, '%08d.png'), '-frames:v', String(c.count), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], signal);
    let k = 0;
    for await (const f of readFrames(p.stdout, size)) { k++; yield f; }
    await p.done;
    rmrf(c.dir);
    if (k !== c.count) log(`rife chunk short: ${k}/${c.count}`);
  }
}

// ---------- main job ----------
async function enhance(raw, onProgress = () => {}, signal) {
  const t0 = Date.now();
  const tools = raw.tools;
  const input = path.resolve(raw.input), output = path.resolve(raw.output);
  const info = raw.info || (await probe(tools, input));
  const preview = raw.preview || null; // { start, seconds }
  const jobOpts = preview ? { ...raw, trimStart: preview.start, trimEnd: preview.start + (preview.seconds || 5) } : raw;
  const plan = planJob(info, jobOpts);
  const enc = await detectEncoders(tools);
  const work = raw.workDir || path.join(path.dirname(output), `.vynoriq_enhance_${Date.now()}`);
  rmrf(work); fs.mkdirSync(work, { recursive: true });
  const logStream = fs.createWriteStream(path.join(work, 'log.txt'));
  const log = (s) => logStream.write(s + '\n');
  log(JSON.stringify({ input, output, info, plan, enc }, null, 1));

  const stabW = plan.opts.stabilize > 0 ? 0.08 : 0;
  const report = (stage, frac, extra = {}) => {
    const p = Math.min(0.999, stage === 'stab' ? frac * stabW : stabW + frac * (1 - stabW));
    const el = (Date.now() - t0) / 1000;
    onProgress({ stage, percent: Math.round(p * 1000) / 10, elapsed: el, eta: p > 0.02 ? Math.round(el / p - el) : null, ...extra });
  };

  let upscaler = null;
  const kids = [];
  try {
    // 0) stabilise: pass 1 writes transforms.trf in the work folder
    const inArgs = ['-ss', plan.start.toFixed(3), '-t', plan.dur.toFixed(3), '-i', input];
    if (stabW) {
      report('stab', 0);
      await run(tools.ffmpeg, ['-hide_banner', '-y', ...inArgs, '-map', '0:v:0', '-vf', preFilters(plan, { stab: 'detect' }), '-f', 'null', '-'], {
        signal, cwd: work, onLine: (l) => { const mm = /frame=\s*(\d+)/.exec(l); if (mm) report('stab', Math.min(1, mm[1] / plan.srcFrames)); },
      });
    }

    // 1) decoder
    const dec = stream(tools.ffmpeg, ['-hide_banner', '-v', 'error', ...inArgs, '-map', '0:v:0', '-vf', preFilters(plan, { stab: stabW ? 'apply' : null }),
      '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], signal, { cwd: work });
    kids.push(dec);
    let frames = readFrames(dec.stdout, plan.cw * plan.ch * 3);
    if (plan.rifeM > 1) frames = rifeFrames(frames, plan, tools, work, signal, log);

    // 2) AI
    report('up', 0);
    upscaler = await createUpscaler(tools.models, plan, log);

    // 3) encoder
    const au = audioArgs(plan, info);
    const ext = path.extname(output).toLowerCase();
    const encArgs = ['-hide_banner', '-v', 'error', '-y',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${plan.aiW}x${plan.aiH}`, '-framerate', String(plan.pipeRate), '-i', 'pipe:0',
      ...(au.map.length ? inArgs : []),
      '-map', '0:v:0', ...au.map, '-vf', postFilters(plan, false),
      ...videoCodecArgs(plan, enc, !!preview), ...au.args,
      ...(ext === '.mp4' || ext === '.mov' ? ['-movflags', '+faststart'] : []),
      '-shortest', output];
    log('encode: ' + encArgs.join(' '));
    const encP = stream(tools.ffmpeg, encArgs, signal, { stdio: ['pipe', 'ignore', 'pipe'] });
    kids.push(encP);
    let encDead = null;
    encP.done.catch((e) => { encDead = e; });

    const tUp = Date.now();
    let k = 0, pending = null;
    const write = async (buf) => {
      if (encDead) throw encDead;
      if (!encP.stdin.write(buf)) await Promise.race([once(encP.stdin, 'drain'), encP.done]);
      k++;
      if (k % 2 === 0 || k === plan.pipeFrames) {
        const fps = k / ((Date.now() - tUp) / 1000);
        report('up', Math.min(1, k / plan.pipeFrames), { frame: k, frames: plan.pipeFrames, fps: Math.round(fps * 10) / 10 });
      }
    };
    for await (const f of frames) {
      if (signal && signal.aborted) throw new Error('Cancelled');
      const job = upscaler ? upscaler.upscale(f, plan.cw, plan.ch) : Promise.resolve(f);
      if (pending) await write(await pending);
      pending = job;
    }
    if (pending) await write(await pending);
    await dec.done;
    encP.stdin.end();
    await encP.done;

    const secs = (Date.now() - t0) / 1000;
    log(`done ${k} frames in ${secs}s (${upscaler ? upscaler.used : 'no AI'})`);
    onProgress({ stage: 'done', percent: 100, elapsed: secs, eta: 0 });

    // preview: matching "before" clip (same trim/crop/size, plain resize, no AI)
    let before = null;
    if (preview && raw.beforeOutput) {
      before = path.resolve(raw.beforeOutput);
      // same framing (stabilise, crop) and same timing (slow motion, fps) so the split view lines up
      const bplan = { ...plan, needFpsFilter: true };
      const slow = plan.opts.slowmo > 1 ? `,setpts=${plan.opts.slowmo}*PTS` : '';
      await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', ...inArgs, '-map', '0:v:0', '-an',
        '-vf', `${preFilters(plan, { forBefore: true, stab: stabW ? 'apply' : null })}${slow},${postFilters(bplan, true)}`, ...videoCodecArgs(plan, enc, true), before], { signal, cwd: work });
    }
    await new Promise((r) => logStream.end(r)); // Windows keeps the folder while its log is open
    if (!raw.keepWork) rmrf(work);
    return { output, before, seconds: secs, frames: k, plan, info, model: upscaler && upscaler.used };
  } catch (e) {
    log('ERROR ' + ((e && e.stack) || e));
    kids.forEach((p) => { try { p.kill(); } catch {} });
    // wait until the tools have really closed, so the unfinished file can be deleted
    const ends = await Promise.race([Promise.allSettled(kids.map((p) => p.done)), new Promise((r) => setTimeout(() => r([]), 4000))]);
    await new Promise((r) => logStream.end(r)); // Windows keeps the folder while its log is open
    if (!raw.keepWork) rmrf(work);
    if (signal && signal.aborted) throw new Error('Cancelled'); // whatever broke first, the user pressed Stop
    if (e && /EPIPE|EOF|ERR_STREAM/.test(String(e.code))) { const real = ends.find((x) => x.status === 'rejected' && / exited [1-9]/.test(x.reason.message)); if (real) throw real.reason; }
    throw e;
  } finally {
    if (upscaler) upscaler.release();
  }
}

function defaultTools(engineDir) {
  const ff = process.env.VE_FFMPEG_DIR || path.join(engineDir, 'ffmpeg');
  const has = (f) => fs.existsSync(path.join(ff, f));
  return {
    ffmpeg: has('ffmpeg.exe') ? path.join(ff, 'ffmpeg.exe') : 'ffmpeg',
    ffprobe: has('ffprobe.exe') ? path.join(ff, 'ffprobe.exe') : 'ffprobe',
    rife: path.join(engineDir, 'rife', 'rife-ncnn-vulkan.exe'),
    models: path.join(engineDir, 'models'),
    gpu: 0,
  };
}

module.exports = { probe, planJob, normOpts, enhance, detectEncoders, defaultTools, MODELS };

// CLI: node pipeline.cjs <in> <out> [--key value ...]   e.g. --model natural --resolution 2160 --fps 60 --preview 10
if (require.main === module) {
  const a = process.argv.slice(2);
  const opts = {};
  for (let i = 2; i < a.length; i++) if (a[i].startsWith('--')) { const v = a[i + 1]; opts[a[i].slice(2)] = v === undefined || v.startsWith('--') ? true : (i++, v); }
  const tools = defaultTools(path.join(__dirname, '..', 'engine'));
  (async () => {
    const info = await probe(tools, a[0]);
    const job = { ...opts, input: a[0], output: a[1], tools, info, keepWork: !!opts.keep };
    if (opts.preview) { job.preview = { start: Number(opts.preview), seconds: Number(opts.seconds || 5) }; job.beforeOutput = a[1].replace(/(\.\w+)$/, '_before$1'); }
    console.log(JSON.stringify({ info, plan: planJob(info, job.preview ? { ...job, trimStart: job.preview.start, trimEnd: job.preview.start + job.preview.seconds } : job) }));
    let last = 0;
    const r = await enhance(job, (p) => { if (Date.now() - last > 3000 || p.stage === 'done') { last = Date.now(); console.log(JSON.stringify(p)); } });
    console.log('OK', JSON.stringify({ seconds: r.seconds, frames: r.frames, model: r.model, before: r.before }));
    setTimeout(() => process.kill(process.pid, 'SIGKILL'), 100); // DirectML can hang while a process closes
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
