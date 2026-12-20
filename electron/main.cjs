/* Vynoriq Enhance: Electron main process. Videos never leave the PC: every web request of the window is blocked.
 * The only thing that goes online is updater.cjs, which asks vynoriq.com for the latest version number (can be switched off).
 * AI upscaling runs through ONNX Runtime + DirectML, RIFE through ncnn-vulkan, the rest through ffmpeg (pipeline.cjs). */
const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, powerSaveBlocker, protocol, net } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');
const { createUpdater } = require('./updater.cjs');
const { probe, planJob, enhance, defaultTools, detectEncoders } = require('./pipeline.cjs');

let win;
let job = null; // { ctrl, blocker }
let updating = false; // true from "work saved" until the app closes for an update: no new job may start

const ENGINE = app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(__dirname, '..', 'engine');
const LICENSES = app.isPackaged ? path.join(process.resourcesPath, 'LICENSES.md') : path.join(__dirname, '..', 'LICENSES.md');
const TMP = path.join(os.tmpdir(), 'vynoriq-enhance');
const tools = () => defaultTools(ENGINE);
const VIDEO_EXT = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'ts', 'mts', 'm2ts', '3gp', 'wmv', 'flv', 'mpg', 'mpeg', 'vob'];

// Local files the window may play through vyfile:// (only ones the user opened, our outputs and previews).
const allowed = new Set();
const allow = (p) => { allowed.add(path.resolve(p).toLowerCase()); return p; };

protocol.registerSchemesAsPrivileged([{ scheme: 'vyfile', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);

function grabFrame(file, t, scaleW) {
  return new Promise((resolve) => {
    const args = ['-v', 'error', '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', ...(scaleW ? ['-vf', `scale=${scaleW}:-2:flags=lanczos`] : []), '-q:v', '3', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'];
    const p = spawn(tools().ffmpeg, args, { windowsHide: true });
    const bufs = [];
    p.stdout.on('data', (d) => bufs.push(d));
    p.on('error', () => resolve(null));
    p.on('close', (c) => resolve(c === 0 && bufs.length ? 'data:image/jpeg;base64,' + Buffer.concat(bufs).toString('base64') : null));
  });
}

async function gpuName() {
  try {
    const g = await app.getGPUInfo('complete');
    const list = (g.gpuDevice || []).filter((d) => d.deviceString && !/basic render|microsoft/i.test(d.deviceString));
    const pick = list.find((d) => d.active) || list.find((d) => d.vendorId === 0x10de) || list[0];
    if (pick) return pick.deviceString;
  } catch {}
  return '';
}

function uniqueOut(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p), base = p.slice(0, -ext.length);
  for (let i = 2; i < 999; i++) { const q = `${base} (${i})${ext}`; if (!fs.existsSync(q)) return q; }
  return p;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1480, height: 920, minWidth: 1180, minHeight: 720, backgroundColor: '#07080d', show: false,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#08090e', symbolColor: '#c2c7d4', height: 42 }, title: 'Vynoriq Enhance',
    icon: path.join(__dirname, '..', 'dist', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', async (e) => {
    if (!job) return;
    e.preventDefault();
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Keep working', 'Stop and close'], defaultId: 0, cancelId: 0, message: 'A video is still being enhanced.', detail: 'Closing now stops it and the unfinished file is not saved.' });
    if (r.response === 1) { win.hide(); if (job) job.ctrl.abort(); const until = Date.now() + 6000; while (job && Date.now() < until) await new Promise((r) => setTimeout(r, 50)); await new Promise((r) => setTimeout(r, 300)); /* unfinished files are deleted first */ win.destroy(); }
  });
}

function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ label: 'Add videos…', accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('menu-open') }, { type: 'separator' }, { role: 'quit', label: 'Exit' }] },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { label: 'Help', submenu: [{ label: 'About and licences', click: () => win && win.webContents.send('menu-licences') }, { type: 'separator' }, { label: `Version ${require('../package.json').version}`, enabled: false }] },
  ]));
}

if (!app.requestSingleInstanceLock()) process.kill(process.pid, 'SIGKILL'); // a second copy only wakes the first one; quit() or exit() can take 5 to 15 s
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

/* ---------- one-click update (shared updater.cjs) ---------- */
let up;
const RESUME = () => path.join(app.getPath('userData'), 'resume.json'); // the video list, so it is back after an update
const BUSY = 'A video is being processed. You can update when it has finished.';
function saveList() { // the window sends its list, or null while an export or queue is running
  return new Promise((resolve) => {
    const done = (v) => { clearTimeout(t); ipcMain.removeAllListeners('session'); resolve(v); };
    const t = setTimeout(() => done(false), 8000);
    ipcMain.once('session', (_e, v) => done(typeof v === 'string' && v.length < 5e6 ? v : v === null ? null : false));
    win.webContents.send('save-session');
  });
}
async function beforeUpdate() {
  if (job) return BUSY;
  if (!win || win.isDestroyed()) return false;
  updating = true;
  const list = await saveList();
  if (typeof list !== 'string' || job) { updating = false; return list === false ? false : BUSY; }
  fs.writeFileSync(RESUME(), list);
  return true;
}
async function installUpdate() {
  if (job) return { ...up.status(), error: BUSY }; // before a 300 MB download, not after it
  const r = await up.install();
  if (r.phase !== 'closing') { updating = false; rmOld(RESUME()); }
  return r;
}
function startUpdater(version) {
  const dir = app.getPath('userData');
  up = createUpdater({ product: 'enhance', current: version, dir, publicKey: fs.readFileSync(path.join(__dirname, 'update-public.pem'), 'utf8'),
    onChange: (s) => { if (win && !win.isDestroyed()) win.webContents.send('update', s); }, beforeInstall: beforeUpdate, quit: () => app.quit() });
  ipcMain.handle('up-status', () => up.status());
  ipcMain.handle('up-check', () => up.check());
  ipcMain.handle('up-install', installUpdate);
  ipcMain.handle('up-auto', (_e, v) => up.setAuto(v === true));
  ipcMain.handle('resume', () => { try { const t = fs.readFileSync(RESUME(), 'utf8'); rmOld(RESUME()); return JSON.parse(t); } catch { return null; } });
  if (app.isPackaged) up.start();
}

async function runJob(x, onProg) {
  if (updating) throw new Error('The app is being updated.');
  if (job) throw new Error('Another video is already being processed.');
  const ctrl = new AbortController();
  const blocker = powerSaveBlocker.start('prevent-app-suspension');
  job = { ctrl, blocker };
  try { return await enhance({ ...x, tools: tools() }, onProg, ctrl.signal); }
  finally { powerSaveBlocker.stop(blocker); job = null; if (win && !win.isDestroyed()) win.setProgressBar(-1); }
}

app.setAppUserModelId('com.vynoriq.enhance'); // same id as the shortcut, so the taskbar shows our icon and name
app.whenReady().then(() => {
  // the window has no internet access at all
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  protocol.handle('vyfile', (req) => {
    const p = new URL(req.url).searchParams.get('p') || '';
    if (!allowed.has(path.resolve(p).toLowerCase()) || !fs.existsSync(p)) return new Response('not allowed', { status: 403 });
    return net.fetch(pathToFileURL(p).toString(), { headers: req.headers, bypassCustomProtocolHandlers: true });
  });
  fs.mkdirSync(TMP, { recursive: true });
  for (const f of fs.readdirSync(TMP)) rmOld(path.join(TMP, f));

  const version = require('../package.json').version; // app.getVersion() shows Electron's version when run unpackaged
  ipcMain.handle('sys-info', async () => {
    const t = tools();
    const enc = await detectEncoders(t).catch(() => ({}));
    return { updated: process.argv.includes('--updated'), gpu: await gpuName(), nvenc: !!enc.h264_nvenc, engineOk: fs.existsSync(t.rife) && fs.existsSync(path.join(t.models, 'natural_x2.onnx')), version, cpus: os.cpus().length };
  });
  ipcMain.handle('pick-videos', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Add videos', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video', extensions: VIDEO_EXT }] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Where should enhanced videos be saved?', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('load-video', async (_e, file) => {
    if (!file || !fs.existsSync(file)) throw new Error('File not found.');
    let info;
    try { info = await probe(tools(), file); } catch (e) { throw new Error(/No video was found/.test(String(e && e.message)) ? 'No video was found in this file.' : 'This file cannot be read. It may be damaged or not a video.'); }
    const thumb = await grabFrame(file, Math.min(1, info.duration / 3), 320);
    allow(file);
    return { file, name: path.basename(file), dir: path.dirname(file), size: fs.statSync(file).size, info, thumb };
  });
  ipcMain.handle('frame', (_e, { file, t, w }) => grabFrame(file, t, w));
  ipcMain.handle('plan', (_e, { info, opts }) => planJob(info, opts));
  ipcMain.handle('out-path', (_e, { dir, name }) => uniqueOut(path.join(dir, name)));

  ipcMain.handle('start', async (_e, { file, output, opts, info }) => {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    try {
      const r = await runJob({ ...opts, input: file, output, info }, (p) => {
        if (!win || win.isDestroyed()) return;
        win.webContents.send('progress', { ...p, kind: 'export' });
        win.setProgressBar(p.percent / 100);
      });
      allow(r.output);
      return { ok: true, output: r.output, seconds: r.seconds, size: fs.statSync(r.output).size, model: r.model, frames: r.frames };
    } catch (e) {
      const cancelled = /Cancelled/.test(String(e && e.message));
      try { if (fs.existsSync(output)) fs.unlinkSync(output); } catch {} // an unfinished file is useless
      return { ok: false, cancelled, error: String((e && e.message) || e).slice(0, 1200) };
    }
  });
  ipcMain.handle('preview', async (_e, { file, opts, info, start, seconds }) => {
    const id = Date.now();
    const output = path.join(TMP, `after_${id}.mp4`), beforeOutput = path.join(TMP, `before_${id}.mp4`);
    try {
      const r = await runJob({ ...opts, container: 'mp4', codec: 'h264', audio: 'none', input: file, output, beforeOutput, info, preview: { start, seconds }, workDir: path.join(TMP, `w_${id}`) },
        (p) => win && !win.isDestroyed() && win.webContents.send('progress', { ...p, kind: 'preview' }));
      allow(r.output); allow(r.before);
      return { ok: true, after: r.output, before: r.before, seconds: r.seconds, frames: r.frames, model: r.model };
    } catch (e) {
      return { ok: false, cancelled: /Cancelled/.test(String(e && e.message)), error: String((e && e.message) || e).slice(0, 1200) };
    }
  });
  ipcMain.handle('cancel', () => { if (job) job.ctrl.abort(); });
  ipcMain.handle('open-path', (_e, p) => shell.openPath(p));
  ipcMain.handle('show-in-folder', (_e, p) => shell.showItemInFolder(p));
  ipcMain.handle('licenses', () => { try { return fs.readFileSync(LICENSES, 'utf8'); } catch { return 'LICENSES.md not found.'; } });

  startUpdater(version);
  menu();
  createWindow();
});
function rmOld(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch {} }
// DirectML can hang while the process closes after a video was enhanced. An update would then wait for an app that never ends,
// so save the window's data and end the process ourselves.
let ending = false;
app.on('will-quit', (e) => {
  if (ending) return;
  ending = true; e.preventDefault();
  try { session.defaultSession.flushStorageData(); } catch {}
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), 600);
});
app.on('window-all-closed', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} app.quit(); });
