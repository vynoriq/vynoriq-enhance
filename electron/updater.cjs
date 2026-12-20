/* Vynoriq shared updater (Electron main process). Copy this file unchanged into each app's electron/ folder.
 * Reads a small signed file on vynoriq.com, shows that a new version exists, and installs it only after the user clicks.
 * An installer runs only when: our Ed25519 signature is valid, the product matches, the version is newer, and size + SHA-256 match.
 * Nothing about the user, the PC or their projects is sent. The check can be switched off.
 * const up = createUpdater({ product, current, dir, publicKey, onChange, beforeInstall, quit, fetch? }); up.start();
 * beforeInstall returns true (saved, go on), false (not saved) or a text reason that is shown to the user.
 * Shared file version 2 (17 Dec 2026). */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const BASE = 'https://vynoriq.com/downloads/software/';
const EVERY = 6 * 3600 * 1000;
const MAX = 4e9;
const VER = /^\d+\.\d+\.\d+$/;

function newer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/* The checked release, or null when it is not ours or is malformed. */
function verify(text, product, publicKey) {
  try {
    const box = JSON.parse(text);
    if (typeof box.payload !== 'string' || typeof box.sig !== 'string') return null;
    if (!crypto.verify(null, Buffer.from(box.payload, 'utf8'), publicKey, Buffer.from(box.sig, 'base64'))) return null;
    const p = JSON.parse(box.payload);
    if (p.type !== 'vynoriq-update' || p.product !== product || !VER.test(p.version)) return null;
    if (!/^[A-Za-z0-9][\w.-]*\.exe$/.test(p.file) || !/^[0-9a-f]{64}$/.test(p.sha256)) return null;
    if (!Number.isInteger(p.size) || p.size < 1 || p.size > MAX) return null;
    return p;
  } catch { return null; }
}

async function sha256(file) {
  const h = crypto.createHash('sha256');
  for await (const b of fs.createReadStream(file)) h.update(b);
  return h.digest('hex');
}

function defaultFetch(url, opts) {
  // own session: apps that block the window's internet access keep that block; also follows the PC's proxy settings
  return require('electron').session.fromPartition('vynoriq-updates', { cache: false }).fetch(url, opts);
}

/* /S = no wizard, --updated = keep settings and folder, --force-run = open the app again (electron-builder NSIS). */
function defaultRun(file) {
  return new Promise((ok, bad) => {
    const c = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
    c.once('error', bad);
    c.once('spawn', () => { c.unref(); ok(); });
  });
}

function createUpdater(o) {
  const get = o.fetch || defaultFetch, run = o.run || defaultRun, stall = o.stallMs || 60000, notice = o.noticeMs ?? 4000;
  const prefs = path.join(o.dir, 'update-settings.json'), folder = path.join(o.dir, 'updates');
  const s = { phase: 'idle', current: o.current, version: '', notes: '', size: 0, progress: 0, error: '', checked: 0, auto: true };
  try { s.auto = JSON.parse(fs.readFileSync(prefs, 'utf8')).auto !== false; } catch { /* first run */ }
  let rel = null, timer = null, first = null;
  const status = () => ({ ...s });
  const set = (p) => { Object.assign(s, p); try { o.onChange?.(status()); } catch { /* window closed */ } return status(); };
  const busy = () => s.phase === 'checking' || s.phase === 'downloading' || s.phase === 'installing' || s.phase === 'closing';

  async function check() {
    if (busy()) return status();
    set({ phase: 'checking', error: '' });
    try {
      const r = await get(`${BASE}updates/${o.product}.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('http');
      const text = await r.text();
      const p = text.length < 20000 ? verify(text, o.product, o.publicKey) : null;
      if (!p) { rel = null; return set({ phase: 'idle', version: '', error: 'The update information could not be verified.' }); }
      const yes = newer(p.version, o.current);
      rel = yes ? p : null;
      return set({ phase: yes ? 'available' : 'latest', version: yes ? p.version : '', notes: yes ? String(p.notes || '').slice(0, 1500) : '', size: yes ? p.size : 0, checked: Date.now() });
    } catch {
      // a failed check never hides an update that was already found
      return set({ phase: rel ? 'available' : 'idle', error: 'Could not reach vynoriq.com. Please check the internet connection.' });
    }
  }

  /* '' when there is room for the download, its unpacked copy and the new app beside the old one; otherwise the reason. */
  async function room() {
    const need = rel.size * 2 + 1e9;
    for (const d of new Set([o.dir, os.tmpdir(), path.dirname(process.execPath)])) {
      try {
        const f = await (o.statfs || fs.promises.statfs)(d);
        if (f.bavail * f.bsize < need) return `The update needs about ${(need / 1e9).toFixed(1)} GB of free space on drive ${path.parse(d).root.slice(0, 2)}.`;
      } catch { /* cannot tell: go on */ }
    }
    return '';
  }

  async function good(file) {
    try { return fs.statSync(file).size === rel.size && (await sha256(file)) === rel.sha256; } catch { return false; }
  }

  async function download(file) {
    const part = file + '.part', stop = new AbortController();
    let t = setTimeout(() => stop.abort(), stall), fd = null, done = 0;
    try {
      const r = await get(BASE + rel.file, { cache: 'no-store', signal: stop.signal });
      if (!r.ok || !r.body) throw new Error('http');
      fd = fs.openSync(part, 'w');
      const rd = r.body.getReader();
      for (;;) {
        const { value, done: end } = await rd.read();
        if (end) break;
        clearTimeout(t); t = setTimeout(() => stop.abort(), stall);
        done += value.length;
        if (done > rel.size) { stop.abort(); throw new Error('size'); }
        fs.writeSync(fd, value);
        const pc = Math.floor(done * 100 / rel.size);
        if (pc !== s.progress) set({ progress: pc });
      }
      fs.closeSync(fd); fd = null;
      fs.rmSync(file, { force: true });
      fs.renameSync(part, file);
    } finally { clearTimeout(t); if (fd !== null) fs.closeSync(fd); fs.rmSync(part, { force: true }); }
  }

  /* One click: download, check, save the user's work, install, reopen. */
  async function install() {
    if (busy() || !rel) return status();
    const file = path.join(folder, rel.file);
    set({ phase: 'downloading', progress: 0, error: '' });
    const full = await room();
    if (full) return set({ phase: 'available', error: full });
    try {
      fs.mkdirSync(folder, { recursive: true });
      for (const f of fs.readdirSync(folder)) if (f !== rel.file) fs.rmSync(path.join(folder, f), { force: true, recursive: true });
      if (!(await good(file))) await download(file);
      if (!(await good(file))) { fs.rmSync(file, { force: true }); throw new Error('verify'); }
    } catch (e) {
      return set({ phase: 'available', progress: 0, error: e.message === 'verify' || e.message === 'size' ? 'The download did not match the official file, so it was not installed. Please try again.'
        : e.code === 'ENOSPC' ? 'There is not enough free disk space for the update.' : 'The download did not finish. Please try again.' });
    }
    set({ phase: 'installing', progress: 100 });
    let go = false;
    try { go = o.beforeInstall ? await o.beforeInstall() : true; } catch { /* not saved */ }
    if (go !== true) return set({ phase: 'available', error: typeof go === 'string' && go ? go.slice(0, 300) : 'Your work is not saved yet, so the update has not started. Save it, then click Update again.' });
    set({ phase: 'closing' });   // the window says: closing now, opens again by itself
    await new Promise((ok) => setTimeout(ok, notice));
    try {
      if (!(await good(file))) throw new Error('verify');   // the file could have changed while the user was saving
      await run(file);
    } catch { return set({ phase: 'available', error: 'Windows did not start the update. Please download it from vynoriq.com/download.' }); }
    o.quit();
    return status();
  }

  function setAuto(v) {
    s.auto = v === true;
    fs.mkdirSync(o.dir, { recursive: true });
    fs.writeFileSync(prefs, JSON.stringify({ auto: s.auto }));
    return set({});
  }
  /* Old installers are not needed once the new version runs. A locked file is tried again at the next start. */
  function tidy() {
    if (busy()) return;
    try { for (const f of fs.readdirSync(folder)) try { fs.rmSync(path.join(folder, f), { force: true, recursive: true }); } catch { /* in use */ } } catch { /* no folder */ }
  }
  function start() {
    if (timer) return;
    setTimeout(tidy, 60000).unref?.();
    const tick = () => { if (s.auto) check(); };
    first = setTimeout(tick, 15000); timer = setInterval(tick, EVERY);
    first.unref?.(); timer.unref?.();
  }
  function stop() { clearTimeout(first); clearInterval(timer); timer = null; }
  return { start, stop, status, check, install, setAuto, tidy };
}

module.exports = { createUpdater, verify, newer };
