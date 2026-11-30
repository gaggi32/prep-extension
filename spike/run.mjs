import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';
const here = import.meta.dirname;
const { key, id } = JSON.parse(fs.readFileSync(path.join(here, 'dev-key.json')));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-spike-'));
fs.cpSync(path.join(here, 'ext'), path.join(dir, 'ext'), { recursive: true });
const manifest = (version, host) => JSON.stringify({ manifest_version: 3, name: 'Spike', version, key, action: {}, side_panel: { default_path: 'panel.html' },
  background: { service_worker: 'sw.js' }, permissions: ['webRequest', 'sidePanel', 'activeTab', 'scripting', 'storage'], host_permissions: host });
const ext = path.join(dir, 'ext');
fs.writeFileSync(path.join(ext, 'manifest.json'), manifest('0.0.1', ['http://localhost/*']));
const log = [], foreign = [];
const other = http.createServer((q, s) => { foreign.push(q.url); s.end('foreign'); }).listen(0, '127.0.0.1');
await new Promise((f) => other.on('listening', f));
const site = http.createServer((q, s) => {
  log.push(q.url);
  const c = q.headers.cookie ?? '';
  if (q.url === '/login') { s.setHeader('set-cookie', ['lax=1; HttpOnly; SameSite=Lax', 'strict=1; HttpOnly; SameSite=Strict']); return s.end('in'); }
  if (q.url === '/file') { s.statusCode = c.includes('lax=1') && c.includes('strict=1') ? 200 : 401; return s.end(`cookies:${c}`); }
  if (q.url === '/out') { s.writeHead(302, { location: `http://127.0.0.1:${other.address().port}/stolen` }); return s.end(); }
  if (q.url === '/bye') { s.writeHead(302, { location: '/logout' }); return s.end(); }
  s.end('<h1>page</h1>');
}).listen(0);
await new Promise((f) => site.on('listening', f));
const base = `http://localhost:${site.address().port}`;
if (process.argv[2] !== 'no-dev-mode') {
  fs.mkdirSync(path.join(dir, 'profile/Default'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'profile/Default/Preferences'), JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
}
const browser = await puppeteer.launch({ headless: true, pipe: true, enableExtensions: true, userDataDir: path.join(dir, 'profile') });
const out = {};
const step = (name, p, ms = 10000) => { console.error('>', name); return Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timed out: ' + name)), ms))]); };
try {
  const got = await step('install', browser.installExtension(ext));
  out.stableId = { got, expected: id, ok: got === id };
  const worker = async () => step('worker', (await step('target', browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(id)))).worker());
  const page = await browser.newPage();
  await step('login', page.goto(`${base}/login`));
  let sw = await worker();
  for (const p of ['/file', '/out', '/bye']) out[p] = await step('get ' + p, sw.evaluate((u) => globalThis.get(u), base + p));
  out.foreignRequests = foreign; out.logoutRequested = log.includes('/logout');
  // Does a click that opens the panel (openPanelOnActionClick) give activeTab?
  await page.goto(`http://127.0.0.1:${other.address().port}/active`);
  const read = () => step('read tab', sw.evaluate(async () => { const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    try { const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => document.body.innerText }); return r.result; } catch (e) { return 'refused: ' + e.message; } }));
  out.activeTab = { before: await read() };
  try {
    const x = (await browser.extensions()).get(id);
    await step('action', x.triggerAction(page)); await new Promise((f) => setTimeout(f, 800));
    out.activeTab.panelOpened = (await browser.targets()).some((t) => t.url().includes('panel.html'));
    out.activeTab.after = await read();
    out.activeTab.openError = await step('open error', sw.evaluate(() => globalThis.openError ?? null));
  } catch (e) { out.activeTab.error = String(e); }
  const admin = await browser.newPage();
  await step('extensions page', admin.goto('chrome://extensions'));
  const info = () => step('info', admin.evaluate(async (id) => {
    const p = await chrome.developerPrivate.getProfileConfiguration();
    const x = (await chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true })).find((e) => e.id === id);
    return { devMode: p.inDeveloperMode, state: x?.state, version: x?.version, location: x?.location, reasons: x?.disableReasons };
  }, id));
  out.info = { start: await info() };
  if (process.argv[2] !== 'no-dev-mode') {
    await step('dev mode', admin.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })));
    out.info.devModeOn = await info();
  }
  // Update in place: same folder, new version, chrome.runtime.reload().
  await step('store', sw.evaluate(() => chrome.storage.local.set({ kept: 'yes' })));
  if (process.argv[3] === 'swap') {
    // As Prep's updater does: the whole folder is replaced while it is loaded.
    fs.cpSync(ext, `${ext}.next`, { recursive: true });
    fs.writeFileSync(path.join(`${ext}.next`, 'manifest.json'), manifest('0.0.2', ['http://localhost/*']));
    fs.renameSync(ext, `${ext}.aside`);
    fs.renameSync(`${ext}.next`, ext);
    out.swapped = true;
  } else fs.writeFileSync(path.join(ext, 'manifest.json'), manifest('0.0.2', ['http://localhost/*']));
  await step('reload', sw.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); }));
  await new Promise((f) => setTimeout(f, 2500));
  out.info.afterReload = await info();
  const own = await browser.newPage();
  await step('open own page', own.goto(`chrome-extension://${id}/panel.html`));
  out.update = await step('check update', own.evaluate(async () => ({ version: chrome.runtime.getManifest().version, id: chrome.runtime.id, ...(await chrome.storage.local.get('kept')) })));
} catch (e) { out.error = String(e); }
console.log(JSON.stringify(out, null, 1));
await Promise.race([browser.close(), new Promise((f) => setTimeout(f, 5000))]); browser.process()?.kill(); site.closeAllConnections(); other.closeAllConnections(); site.close(); other.close();
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(0);
