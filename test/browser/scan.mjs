// npm run test:scan: a course scan with the built extension in Chrome for
// Testing, headless, on an invented site. Its log proves what was opened.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';

const root = path.join(import.meta.dirname, '../..');
execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs'), 'test'], { stdio: 'inherit' });
const { id } = JSON.parse(fs.readFileSync(path.join(root, 'spike/dev-key.json'), 'utf8'));
const pictures = path.join(root, '.cache/pictures');
fs.mkdirSync(pictures, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function check(what, ok, found) {
  if (!ok) throw new Error(`${what}: ${JSON.stringify(found)}`);
  console.log(`ok  ${what}`);
}
async function until(what, test, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = await Promise.resolve().then(test).catch(() => null);
    if (found) return found;
    await sleep(50);
  }
  throw new Error(`timed out: ${what}`);
}

// ---- the site ------------------------------------------------------------------

let signedIn = true;
let busy = 1;
let chapter = 'Das Velo hat zwei Räder und einen Rahmen.';
let more = '';
/** When each request came. Only the scan's are kept. */
const log = [];
const foreign = [];
const listen = (server, host) => new Promise((done) => server.listen(0, host, () => done(server.address().port)));
const other = createServer((q, s) => {
  foreign.push(q.url);
  s.end();
});
const otherPort = await listen(other, '127.0.0.1');
const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><main><h1>${title}</h1>${body}</main>`;
const a = (to, text = 'weiter') => `<p><a href="${to}">${text}</a></p>`;

const server = createServer((q, s) => {
  const { pathname } = new URL(q.url, 'http://localhost');
  if (pathname !== '/favicon.ico') log.push({ at: Date.now(), method: q.method, url: q.url, byPage: q.headers['sec-fetch-mode'] === 'navigate' });
  const send = (body) => s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
  if (pathname === '/login') {
    s.setHeader('set-cookie', 'session=ok; HttpOnly; SameSite=Strict; Path=/');
    return send(page('Login', 'ok'));
  }
  if (!signedIn || !(q.headers.cookie ?? '').includes('session=ok')) return s.writeHead(302, { location: '/auth/login' }).end();
  switch (pathname) {
    case '/course/':
      return send(
        page(
          'Velokurs',
          `<h2>Kapitel</h2>${a('/course/chapter')}${a('/course/busy')}${a('/course/away')}${a('/course/app')}${a('/course/deep/1')}
           ${a('/course/old/x')}${a('/files/gears.pdf', 'Gänge')}${more}
           <h2>Anderes</h2>${a('/elsewhere/')}${a(`http://127.0.0.1:${otherPort}/x`)}${a('/course/logout')}${a('/course/x?action=delete')}
           ${a('/course/item/7', 'Löschen')}${a('/course/quiz/startattempt')}${a('/course/summary')}
           <form action="/course/post" method="post"><button>Send</button></form>`,
        ),
      );
    case '/course/chapter':
      return send(page('Kapitel 1', `<p>${chapter}</p><img src="/course/pixel.png"><script>fetch('/course/by-script')</script>${a('/course/')}`));
    case '/course/busy':
      return busy-- > 0 ? s.writeHead(429, { 'retry-after': '6' }).end() : send(page('Kapitel 2', '<p>Die Bremsen.</p>'));
    case '/course/away':
      return s.writeHead(302, { location: `http://127.0.0.1:${otherPort}/stolen` }).end();
    case '/course/summary':
      return s.writeHead(302, { location: '/user/logout' }).end();
    case '/course/app':
      return send('<!doctype html><title>App</title><div id="root"></div><script src="/app.js"></script>');
    case '/course/deep/1':
      return send(page('Tief 1', `<p>Eins.</p>${a('/course/deep/2')}`));
    case '/course/deep/2':
      return send(page('Tief 2', `<p>Zwei.</p>${a('/course/deep/3')}`));
    case '/course/new':
      return send(page('Neues Kapitel', '<p>Neu.</p>'));
    default:
      return s.writeHead(404).end();
  }
});
const base = `http://localhost:${await listen(server)}`;

// ---- the test --------------------------------------------------------------------

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-scan-'));
const browser = await puppeteer.launch({
  headless: true,
  pipe: true,
  enableExtensions: true,
  userDataDir: path.join(temp, 'profile'),
  protocolTimeout: 20_000,
});
let failed = null;
let panel;
try {
  await browser.installExtension(path.join(root, 'dist/test'));
  const tab = await browser.newPage();
  await tab.goto(`${base}/login`);
  await tab.goto(`${base}/course/`);

  panel = await browser.newPage();
  const problems = [];
  panel.on('pageerror', (err) => problems.push(String(err)));
  await panel.setViewport({ width: 360, height: 900 });
  await panel.evaluateOnNewDocument((url) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = (q) => (q.active ? query({ url: `${url}/*` }) : query(q));
  }, base);
  await panel.goto(`chrome-extension://${id}/panel.html`);
  const text = (selector) => panel.$eval(selector, (el) => el.textContent);
  const press = (name) =>
    until(`the button "${name}"`, () =>
      panel.evaluate((name) => {
        const b = [...document.querySelectorAll('button')].find((b) => b.textContent === name && !b.disabled);
        b?.click();
        return !!b;
      }, name),
    );
  const status = (words, ms) => until(`the scan is "${words}"`, async () => (await text('#scan-status')).startsWith(words), ms);
  const items = () =>
    panel.$$eval('.item', (rows) =>
      rows.map((r) => ({
        name: r.querySelector('.item__name').textContent,
        status: r.querySelector('.status').dataset.status,
        problem: r.querySelector('.item__problem')?.textContent ?? '',
      })),
    );
  const scanned = () => log.filter((l) => !l.byPage).map((l) => l.url);

  log.length = 0;
  await press('Scan a course…');
  await until('what it will cover', () => panel.$('#scan-path'));
  check('it starts with the course’s folder', (await panel.$eval('#scan-path', (el) => el.value)) === '/course/');
  const limits = await panel.evaluate(() => ['scan-depth', 'scan-pages'].map((i) => document.getElementById(i).value).join());
  check('2 levels and 100 pages', limits === '2,100', limits);
  await panel.screenshot({ path: path.join(pictures, 'scan-plan.png') });
  await press('Start scan');
  await sleep(500);
  check('nothing starts without the confirmation', scanned().length === 0 && (await panel.$('#dialog[open]')) !== null, scanned());

  await panel.evaluate(() => {
    document.getElementById('scan-exclude').value = '/old/';
    document.getElementById('scan-agree').click();
  });
  await press('Start scan');
  await until('the first pages', () => scanned().includes('/course/chapter'));

  // The browser stops the worker in the middle.
  const worker = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(id));
  await (await worker.worker()).close();
  await until('the worker has ended', () => !browser.targets().includes(worker));
  await sleep(300);
  const before = scanned().length;
  await panel.reload();
  await status('The browser stopped the scan');
  await sleep(2500);
  check('a stopped scan never goes on by itself', scanned().length === before, scanned());

  // Meanwhile, the sign-in expires.
  signedIn = false;
  await press('Resume');
  await status('The site asks you to sign in');
  check('an expired sign-in pauses it, and its page isn’t opened', !log.some((l) => l.url.startsWith('/auth')), scanned());
  signedIn = true;
  await press('Resume');
  await until('the busy page', () => scanned().includes('/course/busy'));
  await status('Scanning');
  await status('Done', 40_000);
  await panel.screenshot({ path: path.join(pictures, 'scan-done.png'), fullPage: true });

  const mine = log.filter((l) => !l.byPage);
  const asked = mine.filter((l) => l.url === '/course/busy').map((l) => l.at);
  check('it waits as long as the site asks (6 s)', asked.at(-1) - asked.at(-2) >= 6000, asked);
  const gaps = mine.slice(1).map((l, i) => l.at - mine[i].at);
  // What was being opened when the worker was stopped can come again sooner.
  check('one at a time, about a second apart', gaps.filter((ms) => ms < 900).length <= 2, gaps);
  const opened = [...new Set(scanned())].sort();
  const expected = ['/course/', '/course/app', '/course/away', '/course/busy', '/course/chapter', '/course/deep/1', '/course/deep/2', '/course/summary'];
  check('exactly these pages were opened', opened.join() === expected.join(), opened);
  check('the other site was asked for nothing', foreign.length === 0, foreign);
  check('only reading', log.every((l) => l.method === 'GET'));
  const facts = await text('#scan-facts');
  check('it says what was left out', facts.includes('deeper than the chosen depth') && facts.includes('might change something'), facts);
  check('and which page needs a tab', facts.includes('1 page only shows its content in a tab'), facts);

  const found = await items();
  const names = found.map((i) => i.name);
  for (const name of ['Velokurs.md', 'Kapitel 1.md', 'Kapitel 2.md', 'Tief 1.md', 'Tief 2.md', 'gears.pdf']) {
    check(`${name} is there once`, names.filter((n) => n === name).length === 1, names);
  }
  check('files are only listed', !scanned().some((u) => u.includes('.pdf')));
  check('both redirects say why', found.filter((i) => /another place|might change/.test(i.problem)).length === 2, found);
  check('nothing is selected by itself', (await text('#totals')).includes('Nothing selected'));

  // Check for changes: one page is new, one changed (and the start page, which links to it).
  chapter = 'Das Velo hat zwei Räder, einen Rahmen und eine Klingel.';
  more = a('/course/new');
  log.length = 0;
  await sleep(1500);
  check('it only checks when asked', scanned().length === 0);
  await press('Check for changes');
  await status('Checking for changes');
  await status('Done', 40_000);
  const now = await items();
  const is = (name) => now.filter((i) => i.name === name).map((i) => i.status).join();
  check('a changed page is marked, and there once', is('Kapitel 1.md') === 'changed', now);
  check('a new page is found', is('Neues Kapitel.md') === 'new', now);
  check('the others are as before', is('Kapitel 2.md') === 'new' && is('gears.pdf') === 'new', now);
  check('it says what it can’t notice', (await text('#scan-facts')).includes('can’t be checked'));

  await press('Clear history');
  await until('no history', async () => (await text('#history')).startsWith('0 entries'));
  check('the history can be cleared', await panel.$eval('#scan', (el) => el.hidden));
  check('no errors in the panel', problems.length === 0, problems);
} catch (err) {
  failed = err;
  for (const at of ['#message', '#scan-status', '#scan-facts']) console.log(at, await panel?.$eval(at, (el) => el.textContent).catch(() => '?'));
  console.log('log:', log.map((l) => l.url).join(' '));
  await panel?.screenshot({ path: path.join(pictures, 'scan-failed.png'), fullPage: true }).catch(() => {});
} finally {
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  browser.process()?.kill();
  for (const s of [server, other]) {
    s.closeAllConnections();
    s.close();
  }
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
console.log(failed ? `FAILED: ${failed.message}` : 'PASS');
process.exit(failed ? 1 : 0);
