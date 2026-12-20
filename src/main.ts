import '@fontsource-variable/inter';
import './shared/ui.css';
import './enhance.css';
import { icon, E, titleBar, toast, ask } from './shared/ui';

/* ---------- bridge ---------- */
interface Info { width: number; height: number; fps: number; duration: number; audio: string | null; vcodec: string; bitrate: number; hdr: boolean; interlaced: boolean }
interface Loaded { file: string; name: string; dir: string; size: number; info: Info; thumb: string | null }
interface Opts {
  model: 'natural' | 'sharp' | 'anime' | 'none'; resolution: 'source' | '1080' | '1440' | '2160';
  fps: 'source' | '24' | '30' | '60' | '120'; slowmo: 1 | 2 | 4;
  compression: number; denoise: number; sharpen: number; grain: number; stabilize: number; deinterlace: 'auto' | boolean;
  brightness: number; contrast: number; saturation: number;
  crop: 'none' | '9:16' | '16:9' | '1:1' | '4:5'; cropX: number; cropY: number; trimStart: number; trimEnd: number;
  codec: 'h264' | 'hevc' | 'av1'; container: 'mp4' | 'mov' | 'mkv'; audio: 'auto' | 'aac' | 'none' | 'loudnorm'; quality: 'high' | 'max' | 'small';
}
interface Plan {
  start: number; dur: number; cw: number; ch: number; cx: number; cy: number; cropped: boolean; outW: number; outH: number; passes: number; aiScale: number;
  aiW: number; aiH: number; srcFps: number; playFps: number; rifeM: number; srcFrames: number; pipeFrames: number; outFrames: number; deint: boolean; hdr: boolean;
  audioMode: string; outDuration: number; modelLabel: string;
}
interface Prog { kind: 'export' | 'preview'; stage: string; percent: number; elapsed: number; eta: number | null; fps?: number; frame?: number; frames?: number }
interface Done { ok: boolean; output?: string; seconds?: number; size?: number; cancelled?: boolean; error?: string; model?: string; frames?: number }
interface PrevDone { ok: boolean; after?: string; before?: string; seconds?: number; frames?: number; cancelled?: boolean; error?: string }
interface Upd { phase: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'installing' | 'closing'; current: string; version: string; notes: string; size: number; progress: number; error: string; checked: number; auto: boolean }
interface Saved { file: string; opts: Opts; status: Status; out?: string; outSize?: number; secs?: number }
declare global {
  interface Window {
    vy: {
      sysInfo(): Promise<{ gpu: string; nvenc: boolean; engineOk: boolean; version: string; updated: boolean }>;
      pickVideos(): Promise<string[]>; pickFolder(): Promise<string | null>; pathOf(f: File): string;
      loadVideo(p: string): Promise<Loaded>; frame(file: string, t: number, w: number): Promise<string | null>;
      plan(i: Info, o: Opts): Promise<Plan>; outPath(dir: string, name: string): Promise<string>;
      start(x: { file: string; output: string; opts: Opts; info: Info }): Promise<Done>;
      preview(x: { file: string; opts: Opts; info: Info; start: number; seconds: number }): Promise<PrevDone>;
      cancel(): Promise<void>; openPath(p: string): Promise<string>; showInFolder(p: string): Promise<void>; licenses(): Promise<string>;
      update: { status(): Promise<Upd>; check(): Promise<Upd>; install(): Promise<Upd>; setAuto(v: boolean): Promise<Upd> };
      resume(): Promise<{ items: Saved[]; sel: number } | null>; sendSession(s: string | null): void;
      on(ch: string, fn: (d: unknown) => void): void;
    };
    __ve: unknown;
  }
}
const vy = window.vy;
const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector(s) as T;
const vurl = (p: string) => `vyfile://f/?p=${encodeURIComponent(p)}`;

/* ---------- options & presets ---------- */
const DEF: Opts = {
  model: 'natural', resolution: '2160', fps: 'source', slowmo: 1, compression: 0, denoise: 0, sharpen: 0, grain: 0, stabilize: 0, deinterlace: 'auto',
  brightness: 0, contrast: 0, saturation: 0, crop: 'none', cropX: 0, cropY: 0, trimStart: 0, trimEnd: 0, codec: 'h264', container: 'mp4', audio: 'auto', quality: 'high',
};
const PRESETS: { key: string; label: string; hint: string; o: Partial<Opts> }[] = [
  { key: 'shorts', label: 'Shorts / Reels 4K60', hint: '4K + 60 fps, natural look', o: { model: 'natural', resolution: '2160', fps: '60', slowmo: 1 } },
  { key: 'game', label: 'Game clip 4K', hint: 'Max detail for game footage', o: { model: 'sharp', resolution: '2160', fps: 'source', denoise: 25 } },
  { key: 'old', label: 'Old / phone video restore', hint: 'Less blocking and noise, 1080p', o: { model: 'natural', resolution: '1080', compression: 60, denoise: 40, sharpen: 15, deinterlace: 'auto' } },
  { key: 'anime', label: 'Anime / cartoon 4K', hint: 'Clean lines, flat colours', o: { model: 'anime', resolution: '2160', fps: 'source' } },
  { key: 'slow', label: 'Slow motion 4x', hint: 'Smooth 4x slow at 60 fps', o: { model: 'natural', resolution: '1080', fps: '60', slowmo: 4 } },
];
const MODEL_INFO: Record<Opts['model'], [string, string, string]> = {
  natural: ['Natural', 'Gentle and realistic', 'Good for most videos'],
  sharp: ['Max Sharp', 'Strongest detail', 'Good for game clips'],
  anime: ['Anime', 'Clean lines, flat colours', 'For cartoons and drawings'],
  none: ['Off', 'No AI', 'Only changes the size'],
};
// rough seconds per frame at 1080×1920 on an RTX 5070 (fp16 DirectML); calibrated by each preview
const SPF: Record<Opts['model'], number> = { natural: 0.16, sharp: 0.3, anime: 0.19, none: 0.025 };

/* ---------- state ---------- */
type Status = 'ready' | 'queued' | 'running' | 'done' | 'error' | 'cancelled';
interface Item {
  id: number; v: Loaded; opts: Opts; plan: Plan | null; status: Status; prog: Prog | null; out?: string; outSize?: number; secs?: number; err?: string;
  preview?: { before: string; after: string; start: number }; strip?: string[];
}
const S = {
  sys: { gpu: '', nvenc: true, engineOk: true, version: '', updated: false },
  items: [] as Item[], sel: 0, seq: 1, busy: '' as '' | 'export' | 'preview', batch: false, stopBatch: false,
  outDir: '', mode: 'original' as 'original' | 'compare', split: 50, zoom: 1, pan: { x: 0, y: 0 }, playing: false, cur: 0,
  prevStart: -1, preset: 'custom', calib: {} as Record<string, number>, open: { fix: true, fps: true, stab: false, color: false, crop: false, export: true } as Record<string, boolean>,
};
try {
  const o = JSON.parse(localStorage.getItem('vy-enh2') || 'null');
  if (o) { S.outDir = o.outDir || ''; S.calib = o.calib || {}; Object.assign(DEF, o.last || {}); S.preset = o.preset || 'custom'; Object.assign(S.open, o.open || {}); }
} catch { /* first run */ }
const keep = () => { try { const it = cur(); localStorage.setItem('vy-enh2', JSON.stringify({ outDir: S.outDir, calib: S.calib, last: it ? { ...it.opts, trimStart: 0, trimEnd: 0, cropX: 0, cropY: 0 } : DEF, preset: S.preset, open: S.open })); } catch { /* ignore */ } };
const cur = () => S.items.find((i) => i.id === S.sel) || null;

/* ---------- helpers ---------- */
const mb = (b: number) => (b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(1) + ' MB');
const hms = (s: number) => { s = Math.max(0, s); const m = Math.floor(s / 60), x = s - m * 60; return `${m}:${x.toFixed(1).padStart(4, '0')}`; };
const dur = (s: number) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h} h ${m} min` : m ? `${m} min ${x}s` : `${x}s`; };
const resLabel = (w: number, h: number) => { const s = Math.min(w, h); return s >= 2100 ? '4K' : s >= 1400 ? '1440p' : s >= 1060 ? '1080p' : s >= 700 ? '720p' : s >= 530 && s < 600 ? '540p' : s >= 470 && s < 530 ? '480p' : `${s}p`; };
const fpsTxt = (f: number) => (Math.abs(f - Math.round(f)) < 0.01 ? String(Math.round(f)) : f.toFixed(2));
const STAGE: Record<string, string> = { stab: 'Stabilise: measuring camera shake', up: 'Enhancing', done: 'Done' };

function estimate(it: Item): number {
  const p = it.plan; if (!p) return 0;
  const px = (p.cw * p.ch) / (1080 * 1920);
  const passCost = it.opts.model === 'natural' && p.passes === 2 ? 5 : 1;
  const k = S.calib[it.opts.model] ?? 1;
  return p.pipeFrames * (SPF[it.opts.model] * px * passCost * k + (p.rifeM > 1 ? 0.015 : 0)) + (it.opts.stabilize ? p.srcFrames * 0.01 : 0) + 3;
}
function outName(it: Item): string {
  const p = it.plan; const base = it.v.name.replace(/\.[^.]+$/, '');
  const tag = p ? `${resLabel(p.outW, p.outH)}${it.opts.fps !== 'source' ? fpsTxt(p.playFps) : ''}${it.opts.slowmo > 1 ? `_slow${it.opts.slowmo}x` : ''}` : 'enhanced';
  return `${base}_enhanced_${tag}.${it.opts.container}`;
}

// Electron puts "Error invoking remote method ...: Error:" in front of our own message
const plain = (e: unknown) => String((e as Error).message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '').split('\n')[0];

/* ---------- loading ---------- */
async function addFiles(paths: string[]) {
  const vids = paths.filter((p) => /\.(mp4|mov|mkv|webm|avi|m4v|ts|mts|m2ts|3gp|wmv|flv|mpg|mpeg|vob)$/i.test(p));
  if (!vids.length) { if (paths.length) toast('This does not look like a video file.', true); return; }
  for (const f of vids) {
    if (S.items.some((i) => i.v.file === f)) continue;
    try {
      const v = await vy.loadVideo(f);
      const it: Item = { id: S.seq++, v, opts: { ...DEF, trimStart: 0, trimEnd: 0, cropX: 0, cropY: 0 }, plan: null, status: 'ready', prog: null };
      S.items.push(it);
      await replan(it);
      if (!cur() || S.items.length === 1) select(it.id); else renderQueue();
    } catch (e) { toast(`${f.split(/[\\/]/).pop()}: ${plain(e)}`, true); }
  }
}
async function replan(it: Item) { it.plan = await vy.plan(it.v.info, it.opts); }

function select(id: number) {
  S.sel = id; S.mode = 'original'; S.zoom = 1; S.pan = { x: 0, y: 0 }; S.playing = false; S.cur = 0;
  const it = cur();
  if (it?.preview) S.mode = 'compare';
  render();
  if (it && !it.strip) makeStrip(it);
}
async function makeStrip(it: Item) {
  const n = 12, d = it.v.info.duration, out: string[] = [];
  for (let i = 0; i < n; i++) { const f = await vy.frame(it.v.file, (d * (i + 0.5)) / n, 140); out.push(f || ''); }
  it.strip = out;
  if (cur() === it) { const s = $('.strip'); if (s) s.innerHTML = stripHtml(it); }
}

/* ---------- render ---------- */
function render() {
  const it = cur();
  $('#root').innerHTML = titleBar('Vynoriq Enhance', 'appicon.png', it ? it.v.name : '', { pro: false, trial: false, edition: '' })
    + `<aside class="side queue">${queueHtml()}</aside><main class="stage">${it ? stageHtml(it) : emptyHtml()}</main><aside class="setp">${it ? settingsHtml(it) : settingsEmpty()}</aside>`;
  const off = $('.tbar .pill'); if (off) { off.title = `Videos are processed on this PC. ${ONLINE}`; off.lastChild!.textContent = 'Works offline'; }
  const pill = $('.tbar .pill:not(.pro):last-of-type'); if (pill && /Free/.test(pill.textContent || '')) pill.innerHTML = `${icon('star', 13)} Free · no limits`;
  if (it) { wireStage(it); updateSummary(); }
}
function renderQueue() { const q = $('.queue'); if (q) q.innerHTML = queueHtml(); }
function renderSettings() { const it = cur(); const s = $('.setp'); if (s && it) { const top = s.querySelector('.setscroll')?.scrollTop || 0; s.innerHTML = settingsHtml(it); const sc = s.querySelector('.setscroll'); if (sc) sc.scrollTop = top; updateSummary(); } }

const STATUS: Record<Status, [string, string]> = { ready: ['Ready', ''], queued: ['In queue', 'q'], running: ['Working', 'run'], done: ['Done', 'ok'], error: ['Failed', 'bad'], cancelled: ['Stopped', 'bad'] };
function queueHtml(): string {
  const n = S.items.length;
  const list = S.items.map((i) => {
    const [st, cls] = STATUS[i.status];
    const pct = i.status === 'running' && i.prog ? i.prog.percent : i.status === 'done' ? 100 : 0;
    return `<div class="qi${i.id === S.sel ? ' on' : ''}" data-sel="${i.id}">
      <div class="qth">${i.v.thumb ? `<img src="${i.v.thumb}" alt="">` : icon('play', 22)}<span>${hms(i.v.info.duration).replace(/\.\d$/, '')}</span></div>
      <div class="qtx"><b title="${E(i.v.name)}">${E(i.v.name)}</b><small>${resLabel(i.v.info.width, i.v.info.height)} · ${fpsTxt(i.v.info.fps)} fps</small>
      <span class="qrow"><span class="qst ${cls}">${i.status === 'running' ? `${i.prog?.percent?.toFixed(0) ?? 0}%` : st}</span>${i.plan ? `<small>to ${resLabel(i.plan.outW, i.plan.outH)}${i.opts.fps !== 'source' || i.opts.slowmo > 1 ? `, ${fpsTxt(i.plan.playFps)} fps` : ''}</small>` : ''}</span>${pct ? `<i class="qbar"><i style="width:${pct}%"></i></i>` : ''}</div>
      ${i.status !== 'running' ? `<button class="x" data-rm="${i.id}" title="Remove from list">${icon('x', 15)}</button>` : ''}</div>`;
  }).join('');
  const gpu = S.sys.gpu || 'Graphics card';
  return `<h5>Videos${n ? ` (${n})` : ''}</h5>
    <button class="btn ghost sm addv" data-a="add">${icon('plus', 15)} Add videos</button>
    <div class="qlist">${list || `<p class="muted sm qempty">Your videos appear here. Add several to export them one after another.</p>`}</div>
    <div class="spacer"></div>${updHtml()}
    <div class="doccard gpu"><div class="t">${icon('sparkle', 16)}AI on your GPU</div><small>${E(gpu)}</small>
      <small>${S.sys.nvenc ? 'NVENC video encoder: on' : 'Video encoder: software, slower'}</small></div>
    <div class="sidefoot"><button class="nv" data-a="lic">${icon('shield')}About and licences</button><span class="trial">Version ${E(S.sys.version)} · works offline</span></div>`;
}

function emptyHtml(): string {
  return `<div class="drop"><img class="startic" src="appicon.png" alt=""><b class="startname">Vynoriq Enhance</b><h2>Drop videos here</h2>
    <p>Make old or low-quality video sharper, smoother and steadier, up to 4K. Everything runs on your own PC, without internet.</p>
    <div class="row"><button class="btn big" data-a="add">${icon('open', 18)} Choose videos</button></div>
    <ul class="ticks"><li>${icon('check', 16)}Upscale to 4K</li><li>${icon('check', 16)}Up to 120 fps</li><li>${icon('check', 16)}Slow motion</li><li>${icon('check', 16)}Clean up noise</li><li>${icon('check', 16)}Stabilise</li><li>${icon('check', 16)}Free, no watermark</li></ul></div>`;
}
function settingsEmpty(): string {
  return `<div class="setscroll"><div class="hint-empty">${icon('settings', 22)}<p>Add a video to see its settings here.</p></div></div>`;
}

/* stage: viewer + timeline + summary */
function stageHtml(it: Item): string {
  const hasPrev = !!it.preview;
  return `<div class="vtools">
      <div class="seg">${(['original', 'compare'] as const).map((m) => `<button class="${S.mode === m ? 'on' : ''}" data-mode="${m}" ${m === 'compare' && !hasPrev ? 'disabled title="Make a preview first"' : ''}>${m === 'original' ? `${icon('play', 14)} Original` : `${icon('compare', 14)} Before / After`}</button>`).join('')}</div>
      <div class="seg zoom">${[1, 2, 4].map((z) => `<button class="${S.zoom === z ? 'on' : ''}" data-zoom="${z}">${z === 1 ? 'Fit' : z * 100 + '%'}</button>`).join('')}</div>
      <span class="vt-hint muted sm">${S.mode === 'compare' ? 'Drag the line to compare · when zoomed in, drag to move' : it.opts.crop !== 'none' ? 'The bright area is kept' : ''}</span>
    </div>
    <div class="viewer" id="viewer"><div class="frame" id="frame">
      <video id="vB" muted playsinline preload="auto"></video><video id="vA" muted playsinline preload="auto"></video>
      <div class="cropmask" id="cropmask"></div>
      <div class="split" id="split"><span class="lbl l">Before</span><span class="lbl r">After · ${E(MODEL_INFO[it.opts.model][0])}</span><i></i><b>${icon('compare', 16)}</b></div>
    </div></div>
    <div class="tl">
      <div class="tlrow">
        <button class="pp" data-a="play" title="Play / pause (Space)">${icon('play', 18)}</button>
        <span class="mono tc" id="tc">0:00.0 / ${hms(it.v.info.duration)}</span>
        <div class="tlbtns"><button class="btn ghost sm" data-a="in" title="Start the video here">Set start</button><button class="btn ghost sm" data-a="out" title="End the video here">Set end</button>
        <button class="btn ghost sm" data-a="clrtrim" ${it.opts.trimStart || it.opts.trimEnd ? '' : 'disabled'}>Full video</button></div>
      </div>
      <div class="track" id="track"><div class="strip">${stripHtml(it)}</div><div class="trimsel" id="trimsel"></div><div class="pvsel" id="pvsel"></div><div class="ph" id="ph"></div>
        <span class="th s" id="ths" title="Trim start"></span><span class="th e" id="the" title="Trim end"></span></div>
    </div>
    <div class="sumbar" id="sumbar"></div>
    <div class="progwrap" id="progwrap"></div>`;
}
function stripHtml(it: Item): string { return (it.strip || Array(12).fill('')).map((s) => (s ? `<img src="${s}" alt="">` : '<i></i>')).join(''); }

function seg<K extends keyof Opts>(k: K, opts: [Opts[K], string, string?][], it: Item, dis: (v: Opts[K]) => boolean = () => false): string {
  return `<div class="seg wide">${opts.map(([v, l, t]) => `<button class="${it.opts[k] === v ? 'on' : ''}" data-set="${k}" data-val="${String(v)}" ${dis(v) ? 'disabled' : ''} ${t ? `title="${E(t)}"` : ''}>${E(l)}</button>`).join('')}</div>`;
}
function slider(k: keyof Opts, label: string, hint: string, it: Item, min = 0, max = 100): string {
  const v = k === 'cropX' || k === 'cropY' ? Math.round(it.opts[k] * 100) : Number(it.opts[k]); // crop offsets are stored as -1..1
  return `<label class="sl"><span class="slh"><b>${E(label)}</b><output id="o-${k}">${v > 0 && min < 0 ? '+' : ''}${v}</output></span>
    <input type="range" min="${min}" max="${max}" step="1" value="${v}" data-sl="${k}" style="--a:${min < 0 ? 50 : 0}%;--p:${((v - min) / (max - min)) * 100}%"><small>${E(hint)}</small></label>`;
}
function section(key: string, title: string, ic: string, body: string, badge = ''): string {
  const open = S.open[key] !== false;
  return `<section class="sec${open ? ' open' : ''}"><button class="sech" data-sec="${key}">${icon(ic, 16)}<b>${E(title)}</b>${badge ? `<em>${badge}</em>` : ''}${icon('chevron', 14, 'chev')}</button>${open ? `<div class="secb">${body}</div>` : ''}</section>`;
}
function settingsHtml(it: Item): string {
  const o = it.opts, p = it.plan, src = it.v.info;
  const lock = it.status === 'running' || it.status === 'queued';
  const models = (Object.keys(MODEL_INFO) as Opts['model'][]).map((m) => {
    const [n, d, u] = MODEL_INFO[m];
    return `<button class="mcard${o.model === m ? ' on' : ''}" data-set="model" data-val="${m}"><b>${n}${m === 'natural' ? '<em>Default</em>' : ''}</b><span>${d}</span><small>${u}</small></button>`;
  }).join('');
  const resTitle = (r: string) => (r === 'source' ? `Same size (${resLabel(src.width, src.height)})` : '');
  const fixCount = [o.compression, o.denoise, o.sharpen, o.grain].filter((x) => x > 0).length;
  const colorOn = o.brightness || o.contrast || o.saturation;
  return `<div class="setscroll${lock ? ' locked' : ''}">
    <div class="sethead"><select id="preset" title="Ready-made settings"><option value="custom">Custom settings</option>${PRESETS.map((x) => `<option value="${x.key}" ${S.preset === x.key ? 'selected' : ''}>${E(x.label)}</option>`).join('')}</select>
      <button class="btn ghost sm" data-a="reset" title="Set everything back to default">Reset</button></div>
    ${section('model', 'AI model', 'sparkle', `<div class="mgrid">${models}</div>`)}
    ${section('size', 'Output size', 'scan', `${seg('resolution', [['source', 'Same', resTitle('source')], ['1080', '1080p'], ['1440', '1440p'], ['2160', '4K']], it)}
      <small class="hint">${p ? `${p.cw}×${p.ch} → <b>${p.outW}×${p.outH}</b>${p.passes ? ` · AI works on the full-size source, then resizes` : ''}` : ''}</small>`)}
    ${section('fix', 'Clean up', 'health', `${slider('compression', 'Compression fix', 'Removes blocks and smudges from WhatsApp and YouTube videos', it)}
      ${slider('denoise', 'Denoise', o.model === 'sharp' ? 'Max Sharp removes noise inside the AI model' : 'Reduces grain and noise', it)}
      ${slider('sharpen', 'Sharpen', 'Extra crispness. A little is enough', it)}
      ${slider('grain', 'Add film grain', 'Fine natural grain, so skin does not look like plastic', it)}`, fixCount ? String(fixCount) : '')}
    ${section('fps', 'Frame rate & slow motion', 'clock', `<span class="lbl2">Frame rate <small>(source ${fpsTxt(src.fps)} fps)</small></span>
      ${seg('fps', [['source', 'Same'], ['24', '24'], ['30', '30'], ['60', '60'], ['120', '120']], it)}
      <span class="lbl2">Slow motion</span>${seg('slowmo', [[1, 'Off'], [2, '2x slow'], [4, '4x slow']], it)}
      <small class="hint">${p && p.rifeM > 1 ? `AI makes ${p.rifeM}x as many frames` : 'No new frames needed'}${o.slowmo > 1 ? ' · slow motion has no sound' : ''}</small>`, o.fps !== 'source' || o.slowmo > 1 ? (o.slowmo > 1 ? `${o.slowmo}x` : `${o.fps}`) : '')}
    ${section('stab', 'Stabilise & deinterlace', 'shield', `${slider('stabilize', 'Stabilise', '0 = off. Steadies a shaky camera and zooms in slightly', it)}
      <span class="lbl2">Deinterlace <small>${src.interlaced ? '(this video is interlaced)' : ''}</small></span>
      ${seg('deinterlace', [['auto', 'Auto'], [true, 'On'], [false, 'Off']], it)}`, o.stabilize ? 'on' : '')}
    ${section('color', 'Colour', 'sparkle', `${slider('brightness', 'Brightness', 'Makes the picture lighter or darker', it, -100, 100)}${slider('contrast', 'Contrast', 'Difference between light and dark', it, -100, 100)}${slider('saturation', 'Saturation', 'Strength of the colours', it, -100, 100)}
      <button class="btn ghost sm" data-a="colreset">Reset colour</button>`, colorOn ? 'on' : '')}
    ${section('crop', 'Crop', 'scan', `${seg('crop', [['none', 'Original'], ['9:16', '9:16'], ['16:9', '16:9'], ['1:1', '1:1'], ['4:5', '4:5']], it)}
      ${o.crop !== 'none' ? `${slider('cropX', 'Move left / right', '', it, -100, 100)}${slider('cropY', 'Move up / down', '', it, -100, 100)}` : '<small class="hint">You can turn a 16:9 video into a 9:16 Short</small>'}`, o.crop !== 'none' ? o.crop : '')}
    ${section('export', 'Export', 'download', `<span class="lbl2">Codec</span>${seg('codec', [['h264', 'H.264', 'Plays everywhere'], ['hevc', 'H.265', 'Smaller file'], ['av1', 'AV1', 'Smallest, for newer devices']], it)}
      <span class="lbl2">File type</span>${seg('container', [['mp4', 'MP4'], ['mov', 'MOV'], ['mkv', 'MKV']], it, (v) => v === 'mov' && o.codec === 'av1')}
      <span class="lbl2">Quality</span>${seg('quality', [['small', 'Smaller file'], ['high', 'High'], ['max', 'Max']], it)}
      <span class="lbl2">Audio</span>${seg('audio', [['auto', 'Keep'], ['aac', 'AAC'], ['loudnorm', 'Level'], ['none', 'Remove']], it)}
      <small class="hint">Keep = same sound. Level = evens the volume for YouTube and Reels (-14 LUFS)</small>
      <span class="lbl2">Save to</span><div class="saveto"><span title="${E(S.outDir || it.v.dir)}">${icon('folder', 15)}${E(S.outDir || 'Same folder as the video')}</span><button class="btn ghost sm" data-a="folder">Change</button>${S.outDir ? `<button class="x" data-a="folderclr" title="Same folder as the video">${icon('x', 14)}</button>` : ''}</div>`)}
    <button class="btn ghost sm wide applyall" data-a="applyall" ${S.items.length < 2 ? 'hidden' : ''}>${icon('layers', 15)} Apply these settings to all videos</button>
  </div>
  <div class="setfoot">${actionsHtml(it)}</div>`;
}
function actionsHtml(it: Item): string {
  if (S.busy) return `<button class="btn danger big wide" data-a="cancel">${icon('x', 17)} Stop ${S.busy === 'preview' ? 'preview' : S.batch ? 'queue' : 'export'}</button>`;
  const pending = S.items.filter((i) => i.status === 'ready' || i.status === 'queued' || i.status === 'cancelled' || i.status === 'error').length;
  return `<div class="fa"><button class="btn ghost big" data-a="preview" title="Preview 5 seconds from the playhead">${icon('play', 16)} Preview 5s</button>
    <button class="btn big" data-a="export" ${!S.sys.engineOk ? 'disabled' : ''}>${icon('download', 17)} Export</button></div>
    ${S.items.length > 1 ? `<button class="btn ghost sm wide" data-a="exportall" ${pending ? '' : 'disabled'}>${icon('layers', 15)} Export all in queue (${pending})</button>` : ''}
    ${it.status === 'done' && it.out ? `<div class="donebox">${icon('checkCircle', 16)}<span>Saved · ${mb(it.outSize || 0)} · ${dur(it.secs || 0)}</span><button class="btn ghost sm" data-a="openout">Play</button><button class="btn ghost sm" data-a="showout">Folder</button></div>` : ''}
    ${it.status === 'error' ? `<div class="errbox">${icon('alert', 16)}<span>${E((it.err || '').split('\n')[0])}</span></div>` : ''}`;
}

function updateSummary() {
  const it = cur(); const el = $('#sumbar'); if (!it || !el) return;
  const p = it.plan; if (!p) { el.innerHTML = ''; return; }
  const est = estimate(it);
  el.innerHTML = `<div class="sum"><span class="k">Input</span><b>${it.v.info.width}×${it.v.info.height}</b><span>${fpsTxt(it.v.info.fps)} fps · ${hms(it.v.info.duration)}${it.v.info.hdr ? ' · HDR→SDR' : ''}</span></div>
    ${icon('arrowRight', 18, 'arr')}
    <div class="sum out"><span class="k">Output</span><b>${p.outW}×${p.outH}</b><span>${fpsTxt(p.playFps)} fps · ${hms(p.outDuration)} · ${p.modelLabel} · ${{ h264: 'H.264', hevc: 'H.265', av1: 'AV1' }[it.opts.codec]}</span></div>
    <div class="sum est"><span class="k">Time on your PC</span><b>~ ${dur(est)}</b><span>${S.calib[it.opts.model] ? 'measured by preview' : 'rough guess, make a preview to improve it'}</span></div>`;
  drawTrim(); drawCrop();
}

function progHtml(p: Prog | null): string {
  if (!p) return '';
  const label = p.kind === 'preview' ? 'Making preview' : STAGE[p.stage] || p.stage;
  return `<div class="prog"><div class="pt"><b>${E(label)}</b><span class="mono">${p.percent.toFixed(1)}%</span>
    <span class="muted sm">${p.frame ? `frame ${p.frame} / ${p.frames}` : ''}${p.fps ? ` · ${p.fps} fps` : ''} · ${dur(p.elapsed)}${p.eta != null ? ` · ${dur(p.eta)} left` : ''}</span></div>
    <div class="pb"><i style="width:${p.percent}%"></i></div></div>`;
}

/* ---------- viewer ---------- */
let vA: HTMLVideoElement, vB: HTMLVideoElement;
function wireStage(it: Item) {
  vA = $('#vA'); vB = $('#vB');
  const fr = $('#frame');
  if (S.mode === 'compare' && it.preview) {
    vA.src = vurl(it.preview.after); vB.src = vurl(it.preview.before); vA.loop = vB.loop = true; fr.classList.add('cmp');
  } else {
    vB.src = vurl(it.v.file); vA.removeAttribute('src'); vB.loop = false; fr.classList.remove('cmp');
  }
  const master = () => (S.mode === 'compare' ? vA : vB);
  master().addEventListener('loadedmetadata', fit);
  master().addEventListener('timeupdate', tick);
  master().addEventListener('play', () => { S.playing = true; ppIcon(); });
  master().addEventListener('pause', () => { S.playing = false; ppIcon(); });
  if (S.mode === 'original') vB.currentTime = Math.min(S.cur, it.v.info.duration);
  new ResizeObserver(fit).observe($('#viewer'));
  fit(); applySplit(); applyZoom();

  // split drag
  const split = $('#split');
  split.onpointerdown = (e) => {
    e.stopPropagation(); split.setPointerCapture(e.pointerId);
    const r = fr.getBoundingClientRect();
    split.onpointermove = (ev) => { S.split = Math.min(100, Math.max(0, ((ev.clientX - r.left) / r.width) * 100)); applySplit(); };
    split.onpointerup = () => { split.onpointermove = null; };
  };
  // pan when zoomed
  const vw = $('#viewer');
  vw.onpointerdown = (e) => {
    if (S.zoom === 1) return;
    const sx = e.clientX - S.pan.x, sy = e.clientY - S.pan.y; vw.setPointerCapture(e.pointerId); vw.classList.add('grab');
    vw.onpointermove = (ev) => { S.pan = { x: ev.clientX - sx, y: ev.clientY - sy }; applyZoom(); };
    vw.onpointerup = () => { vw.onpointermove = null; vw.classList.remove('grab'); };
  };
  vw.onwheel = (e) => { if (!e.ctrlKey) return; e.preventDefault(); setZoom(e.deltaY < 0 ? Math.min(4, S.zoom * 2) : Math.max(1, S.zoom / 2)); };

  // timeline
  const tr = $('#track');
  tr.onpointerdown = (e) => {
    const h = (e.target as HTMLElement).closest('.th') as HTMLElement | null;
    const r = tr.getBoundingClientRect(), d = it.v.info.duration;
    const at = (x: number) => Math.min(d, Math.max(0, ((x - r.left) / r.width) * d));
    tr.setPointerCapture(e.pointerId);
    if (h) {
      const isS = h.classList.contains('s');
      tr.onpointermove = (ev) => {
        const t = Math.round(at(ev.clientX) * 10) / 10;
        if (isS) it.opts.trimStart = Math.min(t, (it.opts.trimEnd || d) - 0.5); else it.opts.trimEnd = t >= d - 0.05 ? 0 : Math.max(t, it.opts.trimStart + 0.5);
        drawTrim();
      };
      tr.onpointerup = async () => { tr.onpointermove = null; await changed(false); };
    } else {
      if (S.mode === 'compare') { S.mode = 'original'; S.cur = at(e.clientX); render(); return; }
      seek(at(e.clientX));
      tr.onpointermove = (ev) => seek(at(ev.clientX));
      tr.onpointerup = () => { tr.onpointermove = null; };
    }
  };
  drawTrim(); tick();
  $('#progwrap').innerHTML = progHtml(it.status === 'running' || S.busy === 'preview' ? it.prog : null);
}
function ppIcon() { const b = $('.pp'); if (b) b.innerHTML = S.playing ? '<svg class="ic" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>' : icon('play', 18); }
function seek(t: number) { S.cur = t; if (vB && S.mode === 'original') vB.currentTime = t; tick(); }
function tick() {
  const it = cur(); if (!it) return;
  const m = S.mode === 'compare' ? vA : vB; if (!m) return;
  if (S.mode === 'compare') {
    if (Math.abs(vB.currentTime - vA.currentTime) > 0.08) vB.currentTime = vA.currentTime;
    S.cur = (it.preview?.start || 0) + vA.currentTime / Math.max(1, it.opts.slowmo);
  } else S.cur = vB.currentTime;
  const tc = $('#tc'); if (tc) tc.textContent = `${hms(S.cur)} / ${hms(it.v.info.duration)}`;
  const ph = $('#ph'); if (ph) ph.style.left = `${(S.cur / it.v.info.duration) * 100}%`;
}
function fit() {
  const it = cur(), vw = $('#viewer'), fr = $('#frame'); if (!it || !vw || !fr) return;
  const p = it.plan;
  // compare clips are already cropped; the original shows the whole frame with the crop mask
  const [w, h] = S.mode === 'compare' && p ? [p.outW, p.outH] : [it.v.info.width, it.v.info.height];
  const bw = vw.clientWidth - 24, bh = vw.clientHeight - 24, ar = w / h;
  let fw = bw, fh = bw / ar; if (fh > bh) { fh = bh; fw = bh * ar; }
  fr.style.width = `${fw}px`; fr.style.height = `${fh}px`;
  drawCrop();
}
function applySplit() {
  const fr = $('#frame'); if (!fr) return;
  fr.style.setProperty('--split', `${S.split}%`);
}
function applyZoom() { const fr = $('#frame'); if (fr) fr.style.transform = S.zoom === 1 ? '' : `translate(${S.pan.x}px,${S.pan.y}px) scale(${S.zoom})`; }
function setZoom(z: number) { S.zoom = z; if (z === 1) S.pan = { x: 0, y: 0 }; applyZoom(); document.querySelectorAll('[data-zoom]').forEach((b) => b.classList.toggle('on', Number((b as HTMLElement).dataset.zoom) === z)); }
function drawTrim() {
  const it = cur(); if (!it) return; const d = it.v.info.duration;
  const s = it.opts.trimStart, e = it.opts.trimEnd || d;
  const sel = $('#trimsel'); if (sel) { sel.style.left = `${(s / d) * 100}%`; sel.style.width = `${((e - s) / d) * 100}%`; }
  const a = $('#ths'), b = $('#the'); if (a) a.style.left = `${(s / d) * 100}%`; if (b) b.style.left = `${(e / d) * 100}%`;
  const pv = $('#pvsel'); if (pv) { if (it.preview) { pv.style.display = 'block'; pv.style.left = `${(it.preview.start / d) * 100}%`; pv.style.width = `${(5 / d) * 100}%`; } else pv.style.display = 'none'; }
  const clr = $('[data-a="clrtrim"]') as HTMLButtonElement | null; if (clr) clr.disabled = !(it.opts.trimStart || it.opts.trimEnd);
}
function drawCrop() {
  const it = cur(), m = $('#cropmask'); if (!it || !m) return;
  const p = it.plan;
  if (S.mode !== 'original' || !p || !p.cropped) { m.style.display = 'none'; return; }
  const W = it.v.info.width, H = it.v.info.height;
  m.style.display = 'block';
  m.style.left = `${(p.cx / W) * 100}%`; m.style.top = `${(p.cy / H) * 100}%`; m.style.width = `${(p.cw / W) * 100}%`; m.style.height = `${(p.ch / H) * 100}%`;
}

/* ---------- actions ---------- */
let replanTimer = 0;
async function changed(full = true) {
  const it = cur(); if (!it) return;
  S.preset = 'custom';
  if (it.preview) { it.preview = undefined; if (S.mode === 'compare') { S.mode = 'original'; full = true; } }
  await replan(it);
  keep();
  if (full) render(); else { renderSettings(); updateSummary(); }
  renderQueue();
}
function applyPreset(key: string) {
  const it = cur(); if (!it) return;
  const p = PRESETS.find((x) => x.key === key);
  if (p) it.opts = { ...it.opts, ...DEF_NEUTRAL(), ...p.o };
  changed(false).then(() => { S.preset = key; keep(); renderSettings(); });
}
const DEF_NEUTRAL = (): Partial<Opts> => ({ compression: 0, denoise: 0, sharpen: 0, grain: 0, stabilize: 0, deinterlace: 'auto', brightness: 0, contrast: 0, saturation: 0, slowmo: 1, fps: 'source' });

async function doPreview() {
  const it = cur(); if (!it || S.busy) return;
  const d = it.v.info.duration;
  let start = Math.max(it.opts.trimStart, Math.min(S.cur, (it.opts.trimEnd || d) - 5));
  start = Math.max(0, Math.min(start, d - 0.5));
  S.busy = 'preview'; it.prog = { kind: 'preview', stage: 'up', percent: 0, elapsed: 0, eta: null };
  vB?.pause(); vA?.pause();
  renderSettings(); $('#progwrap').innerHTML = progHtml(it.prog);
  const r = await vy.preview({ file: it.v.file, opts: it.opts, info: it.v.info, start, seconds: 5 });
  S.busy = ''; it.prog = null;
  if (r.ok && r.after && r.before) {
    it.preview = { after: r.after, before: r.before, start };
    if (r.frames && r.seconds) { // calibrate the time estimate from this real run
      const p = it.plan!; const px = (p.cw * p.ch) / (1080 * 1920); const passCost = it.opts.model === 'natural' && p.passes === 2 ? 5 : 1;
      const spf = Math.max(0.005, (r.seconds - 3) / r.frames - (p.rifeM > 1 ? 0.015 : 0));
      S.calib[it.opts.model] = Math.min(20, Math.max(0.2, spf / (SPF[it.opts.model] * px * passCost))); keep();
    }
    S.mode = 'compare'; S.split = 50; render();
    setTimeout(() => { vA?.play().catch(() => {}); vB?.play().catch(() => {}); }, 200);
  } else { if (!r.cancelled) toast('Preview failed: ' + (r.error || '').split('\n')[0], true); render(); }
}

async function exportOne(it: Item): Promise<boolean> {
  it.status = 'running'; it.prog = { kind: 'export', stage: 'up', percent: 0, elapsed: 0, eta: null }; it.err = undefined;
  S.busy = 'export'; renderQueue(); if (cur() === it) { renderSettings(); $('#progwrap').innerHTML = progHtml(it.prog); }
  const output = await vy.outPath(S.outDir || it.v.dir, outName(it));
  const r = await vy.start({ file: it.v.file, output, opts: it.opts, info: it.v.info });
  S.busy = ''; it.prog = null;
  if (r.ok) { it.status = 'done'; it.out = r.output; it.outSize = r.size; it.secs = r.seconds; }
  else if (r.cancelled) it.status = 'cancelled';
  else { it.status = 'error'; it.err = r.error; }
  renderQueue(); if (cur() === it) { renderSettings(); $('#progwrap').innerHTML = ''; }
  if (r.ok && !S.batch) toast(`Saved: ${r.output!.split(/[\\/]/).pop()}`);
  if (!r.ok && !r.cancelled) toast('Export failed: ' + (r.error || '').split('\n')[0], true);
  return !!r.ok;
}
async function exportAll() {
  const list = S.items.filter((i) => ['ready', 'queued', 'cancelled', 'error'].includes(i.status));
  list.forEach((i) => (i.status = 'queued'));
  S.batch = true; S.stopBatch = false; renderQueue();
  let ok = 0;
  for (const it of list) {
    if (S.stopBatch) { it.status = 'ready'; continue; }
    if (await exportOne(it)) ok++;
  }
  S.batch = false; S.items.forEach((i) => { if (i.status === 'queued') i.status = 'ready'; });
  renderQueue(); renderSettings();
  toast(`${ok} of ${list.length} videos done.`);
}

/* ---------- updates ---------- */
const ONLINE = 'The app only asks vynoriq.com for the latest version number. You can switch this off in About.';
let U: Upd | null = null, later = '', pressed = false; // pressed: the user asked, so a failed check may be shown
function updHtml(): string {
  if (!U || !U.version || (later === U.version && U.phase === 'available')) return '';
  const working = ['downloading', 'installing', 'closing'].includes(U.phase), busy = !!S.busy || S.batch;
  return `<div class="upd" role="status"><b>${U.phase === 'downloading' ? `Downloading ${U.progress}%` : U.phase === 'installing' ? 'Preparing the update' : U.phase === 'closing' ? `Closing to install version ${E(U.version)}` : `Version ${E(U.version)} is available`}</b>
    ${working ? `<div class="pb"><i style="width:${U.progress}%"></i></div><small>The app closes, shows the progress, and opens again by itself. ${U.phase === 'closing' ? 'Please do not open it yourself.' : ''}</small>`
    : `${U.notes ? `<small class="un">${E(U.notes)}</small>` : ''}${U.error && pressed ? `<small class="ue">${E(U.error)}</small>` : ''}${busy ? '<small>You can update when the video is finished.</small>' : ''}
    <div class="ub"><button class="btn sm" data-a="upnow" ${busy ? 'disabled' : ''}>Update now</button><button class="btn ghost sm" data-a="uplater">Later</button></div>`}</div>`;
}
function aboutUpd() { // the update lines inside the About window, when it is open
  const el = $('#abupd'); if (!el || !U) return;
  const t = U.phase === 'checking' ? 'Checking' : U.phase === 'downloading' ? `Downloading version ${U.version}, ${U.progress}%` : U.phase === 'installing' ? 'Preparing the update' : U.phase === 'closing' ? `Closing to install version ${U.version}`
    : U.error && pressed ? U.error : U.phase === 'available' ? `Version ${U.version} is available.` : U.phase === 'latest' ? 'You have the latest version.' : '';
  const can = U.phase === 'available' && !S.busy && !S.batch;
  $('#abst').textContent = t;
  const b = $('#abbtn') as HTMLButtonElement; b.dataset.up = can ? 'now' : 'check'; b.textContent = can ? 'Update now' : 'Check for updates'; b.disabled = ['checking', 'downloading', 'installing', 'closing'].includes(U.phase);
  ($('#abauto') as HTMLInputElement).checked = U.auto;
}
function setU(u: Upd) { U = u; renderQueue(); aboutUpd(); }
async function installUpd() { pressed = true; later = ''; setU(await vy.update.install()); }
vy.on('update', (d) => setU(d as Upd));
vy.on('save-session', () => vy.sendSession(S.busy || S.batch ? null : JSON.stringify({ sel: S.items.findIndex((i) => i.id === S.sel),
  items: S.items.map((i): Saved => ({ file: i.v.file, opts: i.opts, status: i.status, out: i.out, outSize: i.outSize, secs: i.secs })) })));
async function resumeList() { // after an update the same videos and settings are back
  const r = await vy.resume(); if (!r?.items?.length) return;
  for (const x of r.items) {
    try { const v = await vy.loadVideo(x.file); const it: Item = { id: S.seq++, v, opts: { ...DEF, ...x.opts }, plan: null, status: x.status === 'done' ? 'done' : 'ready', prog: null, out: x.out, outSize: x.outSize, secs: x.secs }; await replan(it); S.items.push(it); } catch { /* the file was moved or deleted */ }
  }
  const s = S.items[r.sel] || S.items[0]; if (s) select(s.id);
}

async function showLicences() {
  const txt = await vy.licenses();
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal lic"><div class="about"><img src="appicon.png" alt=""><div><b>Vynoriq Enhance</b><span>Version ${E(S.sys.version)} · free · by Vynoriq</span></div></div>
    <div id="abupd" class="abupd"><div><button class="btn ghost sm" id="abbtn" data-up="check">Check for updates</button><span id="abst" role="status"></span></div>
    <label><input type="checkbox" id="abauto"> Check for updates automatically</label><small>Your videos stay on this PC. The app only asks vynoriq.com for the latest version number, and you can switch that off here.</small></div><pre></pre><div class="row"><button class="btn" data-a="1">Close</button></div></div>`;
  bg.querySelector('pre')!.textContent = txt;
  bg.onclick = async (e) => {
    const b = (e.target as HTMLElement).closest('[data-up]') as HTMLElement | null;
    if (b) { pressed = true; if (b.dataset.up === 'now') installUpd(); else { later = ''; setU(await vy.update.check()); } return; }
    if (e.target === bg || (e.target as HTMLElement).closest('[data-a]')) bg.remove();
  };
  document.body.append(bg); pressed = false; aboutUpd();
  $('#abauto').onchange = async (e) => setU(await vy.update.setAuto((e.target as HTMLInputElement).checked));
}

/* ---------- events ---------- */
document.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  const sel = t.closest('[data-sel]') as HTMLElement | null, rm = t.closest('[data-rm]') as HTMLElement | null;
  if (rm) {
    const id = Number(rm.dataset.rm); S.items = S.items.filter((i) => i.id !== id);
    if (S.sel === id) { const n = S.items[0]; if (n) select(n.id); else { S.sel = 0; render(); } } else renderQueue();
    return;
  }
  if (sel) { if (Number(sel.dataset.sel) !== S.sel) select(Number(sel.dataset.sel)); return; }
  const setB = t.closest('[data-set]') as HTMLElement | null;
  const it = cur();
  if (setB && it && !(setB as HTMLButtonElement).disabled) {
    const k = setB.dataset.set as keyof Opts, raw = setB.dataset.val!;
    const v = raw === 'true' ? true : raw === 'false' ? false : ['slowmo'].includes(k) ? Number(raw) : raw;
    (it.opts as unknown as Record<string, unknown>)[k] = v;
    if (k === 'codec' && v === 'av1' && it.opts.container === 'mov') it.opts.container = 'mp4';
    await changed(k === 'crop' || k === 'model');
    return;
  }
  const sec = t.closest('[data-sec]') as HTMLElement | null;
  if (sec) { const k = sec.dataset.sec!; S.open[k] = S.open[k] === false; keep(); renderSettings(); return; }
  const md = t.closest('[data-mode]') as HTMLButtonElement | null;
  if (md && !md.disabled) { S.mode = md.dataset.mode as 'original' | 'compare'; S.zoom = 1; S.pan = { x: 0, y: 0 }; render(); if (S.mode === 'compare') { vA.play().catch(() => {}); vB.play().catch(() => {}); } return; }
  const zm = t.closest('[data-zoom]') as HTMLElement | null;
  if (zm) { setZoom(Number(zm.dataset.zoom)); return; }
  const a = (t.closest('[data-a]') as HTMLElement | null)?.dataset.a;
  if (!a) return;
  switch (a) {
    case 'add': { const f = await vy.pickVideos(); if (f.length) await addFiles(f); break; }
    case 'lic': showLicences(); break;
    case 'upnow': installUpd(); break;
    case 'uplater': later = U?.version || ''; renderQueue(); break;
    case 'play': {
      const m = S.mode === 'compare' ? vA : vB; if (!m) break;
      if (m.paused) { m.play().catch(() => {}); if (S.mode === 'compare') vB.play().catch(() => {}); } else { m.pause(); if (S.mode === 'compare') vB.pause(); }
      break;
    }
    case 'in': if (it) { it.opts.trimStart = Math.min(Math.round(S.cur * 10) / 10, (it.opts.trimEnd || it.v.info.duration) - 0.5); await changed(false); } break;
    case 'out': if (it) { it.opts.trimEnd = Math.max(Math.round(S.cur * 10) / 10, it.opts.trimStart + 0.5); await changed(false); } break;
    case 'clrtrim': if (it) { it.opts.trimStart = 0; it.opts.trimEnd = 0; await changed(false); } break;
    case 'reset': if (it) { it.opts = { ...it.opts, ...DEF_NEUTRAL(), model: 'natural', resolution: '2160', crop: 'none', cropX: 0, cropY: 0, codec: 'h264', container: 'mp4', audio: 'auto', quality: 'high' }; await changed(true); } break;
    case 'colreset': if (it) { it.opts.brightness = it.opts.contrast = it.opts.saturation = 0; await changed(false); } break;
    case 'folder': { const f = await vy.pickFolder(); if (f) { S.outDir = f; keep(); renderSettings(); } break; }
    case 'folderclr': S.outDir = ''; keep(); renderSettings(); break;
    case 'applyall': if (it) {
      for (const x of S.items) if (x !== it && x.status !== 'running') { x.opts = { ...it.opts, trimStart: 0, trimEnd: 0 }; x.preview = undefined; await replan(x); }
      renderQueue(); toast(`Settings applied to ${S.items.length - 1} more ${S.items.length === 2 ? 'video' : 'videos'}.`);
    } break;
    case 'preview': await doPreview(); break;
    case 'export': if (it) {
      if (it.status === 'done' && !(await ask('Export again?', 'This video has already been exported. The new file gets a different name.', 'Export again'))) break;
      await exportOne(it);
    } break;
    case 'exportall': await exportAll(); break;
    case 'cancel': S.stopBatch = true; await vy.cancel(); break;
    case 'openout': if (it?.out) vy.openPath(it.out); break;
    case 'showout': if (it?.out) vy.showInFolder(it.out); break;
  }
});
document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement; const k = t.dataset.sl as keyof Opts | undefined; const it = cur();
  if (!k || !it) return;
  const v = Number(t.value), min = Number(t.min), max = Number(t.max);
  (it.opts as unknown as Record<string, unknown>)[k] = k === 'cropX' || k === 'cropY' ? v / 100 : v;
  t.style.setProperty('--p', `${((v - min) / (max - min)) * 100}%`);
  const o = $(`#o-${k}`); if (o) o.textContent = `${v > 0 && min < 0 ? '+' : ''}${v}`;
  if (k === 'cropX' || k === 'cropY') { clearTimeout(replanTimer); replanTimer = window.setTimeout(async () => { await replan(it); drawCrop(); }, 60); }
});
document.addEventListener('change', async (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  if (t.id === 'preset') { if (t.value !== 'custom') applyPreset(t.value); return; }
  if ((t as HTMLInputElement).dataset.sl) await changed(false);
});
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLButtonElement)) { e.preventDefault(); ($('[data-a="play"]') as HTMLElement | null)?.click(); }
});
window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
window.addEventListener('drop', (e) => {
  e.preventDefault(); document.body.classList.remove('dragging');
  const files = [...(e.dataTransfer?.files || [])].map((f) => vy.pathOf(f)).filter(Boolean);
  if (files.length) addFiles(files);
});
vy.on('progress', (d) => {
  const p = d as Prog; const it = S.items.find((i) => i.status === 'running') || (S.busy === 'preview' ? cur() : null);
  if (!it) return;
  it.prog = p;
  if (cur() === it) { const w = $('#progwrap'); if (w) w.innerHTML = progHtml(p); }
  if (p.kind === 'export') { const q = $(`[data-sel="${it.id}"] .qst`); if (q) q.textContent = `${p.percent.toFixed(0)}%`; const b = $(`[data-sel="${it.id}"] .qbar i`); if (b) b.style.width = `${p.percent}%`; else renderQueue(); }
});
vy.on('menu-open', async () => { const f = await vy.pickVideos(); if (f.length) addFiles(f); });
vy.on('menu-licences', () => showLicences());

/* ---------- boot ---------- */
render();
vy.update.status().then((u) => { if (!U) setU(u); });
resumeList();
vy.sysInfo().then((s) => { S.sys = s; renderQueue(); if (s.updated) toast(`Vynoriq Enhance is now version ${s.version}.`); if (!s.engineOk) toast('AI engine files missing. Please reinstall Vynoriq Enhance.', true); });
window.__ve = { S, addFiles, select, render, doPreview, exportOne, applyPreset, setZoom };
