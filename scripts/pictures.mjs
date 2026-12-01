// npm run pictures: the pictures for the README and the stores. They show the
// real extension (test build, headless) on an invented course, and nothing else.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer';

const root = join(import.meta.dirname, '..');
execFileSync(process.execPath, [join(root, 'scripts/build.mjs'), 'test'], { stdio: 'inherit' });
const { id } = JSON.parse(readFileSync(join(root, 'spike/dev-key.json'), 'utf8'));
for (const dir of ['docs/images', 'store/images']) mkdirSync(join(root, dir), { recursive: true });

const COURSE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Bicycles: how they work</title>
<style>body{font:18px/1.6 system-ui;margin:0;color:#1c1a17;background:#fff}main{max-width:680px;margin:40px auto}
table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px 14px}</style>
<main><h1>Bicycles: how they work</h1><p>An invented course. A bicycle turns the force of your legs into speed.</p>
<h2>Week 1: Wheels and gears</h2><p><a href="/files/Learning objectives.pdf">Learning objectives</a></p>
<p><a href="/files/Gears explained.pdf">Gears explained</a></p><p><a href="/files/Exercises week 1.docx">Exercises for week 1</a></p>
<table><tr><th>Gear</th><th>Good for</th></tr><tr><td>Low</td><td>Hills</td></tr><tr><td>High</td><td>Speed</td></tr></table>
<h2>Week 2: Brakes</h2><p><a href="/files/Brakes.pptx">Slides about brakes</a></p>
<p><a href="/files/solutions.xlsx">Solutions</a></p></main></html>`;
const server = createServer((q, s) => s.writeHead(q.url === '/course/' ? 200 : 404, { 'content-type': 'text/html' }).end(q.url === '/course/' ? COURSE : ''));
const port = await new Promise((done) => server.listen(0, () => done(server.address().port)));
const base = `http://localhost:${port}`;

const temp = mkdtempSync(join(tmpdir(), 'prep-pictures-'));
const browser = await puppeteer.launch({ headless: true, pipe: true, enableExtensions: true, userDataDir: temp });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
try {
  await browser.installExtension(join(root, 'dist/test'));
  const page = await browser.newPage();
  await page.setViewport({ width: 880, height: 800 });
  await page.goto(`${base}/course/`);
  // Before there is another tab: one in the background can't always be drawn.
  const course = await page.screenshot({ encoding: 'base64' });
  const panel = await browser.newPage();
  await panel.setViewport({ width: 400, height: 800 });
  await panel.evaluateOnNewDocument((url) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = (q) => (q.active ? query({ url: `${url}/*` }) : query(q));
    // No helper is registered here, so what Prep and Claude say is made up.
    const { said = [], shown = {} } = JSON.parse(sessionStorage.getItem('pictures') ?? '{}');
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    const limits = { file: 104857600, chunk: 262144, open: 4, store: 2147483648, used: 0, sources: 40 };
    chrome.runtime.sendMessage = async (m) => {
      const answer = await send(m.type === 'check' ? { type: 'state' } : m);
      if (answer?.state) answer.state.prep = { state: 'connected', hello: { app: '0.4.0', limits, types: ['pdf', 'docx', 'pptx', 'md'] } };
      if (answer?.state) Object.assign(answer.state, shown, { chat: { said, asking: false, progress: null, canGoOn: false } });
      return answer;
    };
  }, base);
  await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await panel.goto(`chrome-extension://${id}/panel.html`);
  // The address of the test server says nothing to a reader.
  const tidy = () =>
    panel.evaluate((host) => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) walk.currentNode.nodeValue = walk.currentNode.nodeValue.replaceAll(`http://${host}`, 'https://school.example').replaceAll(host, 'school.example');
    }, `localhost:${port}`);
  const shot = async () => {
    await tidy();
    return panel.screenshot({ encoding: 'base64' });
  };

  const start = await shot();
  // What a search shows, and what came of it.
  const draw = async (said, shown) => {
    await panel.evaluate((all) => sessionStorage.setItem('pictures', JSON.stringify(all)), { said, shown });
    await panel.reload();
    await sleep(1200);
  };
  const asked = [
    { role: 'user', text: 'Everything about gears, no solutions' },
    { role: 'assistant', text: 'I look for everything about gears in this course, and leave out the solutions.' },
  ];
  const scan1 = {
    id: 'x', start: `${base}/course/`, scope: {}, depth: 2, maxPages: 100, adapter: '', state: 'running', opened: 14, files: 6, waiting: 9,
    skipped: { risky: 3, outside: 2, failed: 0, needsBrowser: 0 }, incomplete: [],
  };
  await draw(asked, { scan: scan1, items: [] });
  const scan = await shot();
  await panel.screenshot({ path: join(root, 'docs/images/scan.png') });
  const item = (name, fields) => ({
    id: name, transfer: name, kind: 'page', group: 'Week 1', title: name, name, url: `${base}/${name}`, type: 'md', size: 9000, selected: false, status: 'new', stored: true, at: 1, ...fields,
  });
  const items = [
    item('Gears', { made: true, selected: true }),
    item('Gears explained.pdf', { kind: 'file', type: 'pdf', title: 'Gears explained', size: null, selected: true }),
    item('Learning objectives.pdf', { kind: 'file', type: 'pdf', title: 'Learning objectives', size: null, selected: true }),
    ...Array.from({ length: 5 }, (_, i) => item(`Used ${i}`, { place: 'used' })),
    ...Array.from({ length: 21 }, (_, i) => item(`Left ${i}`, { place: 'found' })),
  ];
  const came = 'I looked at 23 pages and 6 files. This is what you need: 1 document and 2 files. The text is from 5 pages, word for word: 1,240 of their 3,900 words, and nothing twice.';
  await draw([...asked, { role: 'assistant', text: came, how: 'result' }], { scan: { ...scan1, state: 'done' }, items });
  const list = await shot();
  await panel.screenshot({ path: join(root, 'docs/images/panel.png') });

  const store = await browser.newPage();
  await store.setViewport({ width: 1280, height: 800 });
  for (const [name, side] of Object.entries({ '1-ask': start, '2-search': scan, '3-result': list })) {
    const img = (data) => `<img src="data:image/png;base64,${data}">`;
    await store.setContent(`<style>body{margin:0;display:flex}img{display:block}img+img{box-shadow:-1px 0 0 #ccc}</style>${img(course)}${img(side)}`);
    await store.screenshot({ path: join(root, `store/images/${name}.png`) });
  }
  console.log('made docs/images and store/images');
} finally {
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  browser.process()?.kill();
  server.closeAllConnections();
  server.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit(0);
