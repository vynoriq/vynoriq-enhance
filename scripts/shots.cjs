/* Dev only: runs the real app, loads a test video, makes a preview and a short export, and saves a
 * screenshot of every screen. Not shipped (package.json "files" has only dist/ and electron/).
 * Run: npx vite build && npx electron scripts/shots.cjs <video> <outDir> */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const video = process.argv[process.argv.length - 2];
const out = process.argv[process.argv.length - 1];
fs.mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

require('../electron/main.cjs');

app.whenReady().then(async () => {
  let win;
  for (let i = 0; i < 50 && !win; i++) { await wait(200); win = BrowserWindow.getAllWindows()[0]; }
  await new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));
  await wait(800);
  win.unmaximize(); win.setSize(1600, 940); win.center();
  const js = (code) => win.webContents.executeJavaScript(`(async () => { const V = window.__ve; ${code} })()`);
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const shot = async (name) => { await wait(900); const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(out, name + '.png'), img.toPNG()); console.log('shot', name); };
  win.webContents.on('console-message', (_e, lvl, msg) => { if (lvl >= 2) console.log('console', msg); });
  try {
    await wait(1200);
    await shot('01-empty');
    await js(`await V.addFiles([${JSON.stringify(video)}])`);
    await wait(2500);
    await js(`const v = document.querySelector('#vB'); v.currentTime = 12;`);
    await shot('02-loaded');
    await js(`for (const k of ['fix','fps','stab','color','crop']) V.S.open[k] = true; V.render();`);
    await wait(600);
    await click('[data-set="crop"][data-val="16:9"]');
    await wait(400);
    await shot('03-crop');
    await click('[data-set="crop"][data-val="none"]');
    await wait(400);
    await js(`document.querySelector('.setscroll').scrollTop = 520`);
    await shot('04-settings');
    await js(`document.querySelector('.setscroll').scrollTop = 0; V.S.cur = 12; await V.doPreview()`);
    await wait(1500);
    await shot('05-compare');
    await js(`V.S.split = 50; V.setZoom(2)`);
    await shot('06-compare-zoom');
    await js(`V.setZoom(1); const it = V.S.items[0]; it.opts.trimStart = 20; it.opts.trimEnd = 23; await V.render();`);
    const done = js(`await V.exportOne(V.S.items[0]); return V.S.items[0].status + ' ' + (V.S.items[0].out || V.S.items[0].err || '')`);
    await wait(9000);
    await shot('07-exporting');
    console.log('export', await done);
    await shot('08-done');
    await js(`window.__ve.S && document.querySelector('[data-a="lic"]').click()`);
    await shot('09-licences');
  } catch (e) { console.error('SHOTS ERROR', e); }
  app.exit(0);
});
