// npm run test:scan: what is asked in the chat becomes a search and then a
// document, with the built extension in Chrome for Testing, headless, on an
// invented site. Its log proves what was opened. Prep and Claude are stand-ins.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';

import { standIn } from './stand-in.mjs';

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
const NOTICE = 'Diese Seite gehört zum erfundenen Velokurs. Alles darauf darf im Unterricht verwendet werden, auch in Teilen.';
const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><main><h1>${title}</h1><p>${NOTICE}</p>${body}</main>`;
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
      return send(page('Tief 1', `<p>Eins.</p><h2>Gänge</h2><p>Ein kleiner Gang hilft am Berg.</p>${a('/course/deep/2')}`));
    case '/course/deep/2':
      return send(page('Tief 2', `<p>Zwei.</p>${a('/course/deep/3')}`));
    case '/course/deep/3':
      return send(page('Tief 3', '<p>Drei.</p>'));
    case '/site/':
      // Its menu is outside the content, and what is looked for comes last.
      return send(
        `<!doctype html><meta charset="utf-8"><title>Velosite</title><nav>${a('/site/menu', 'Mehr')}${a('/user/logout', 'Abmelden')}</nav>
         <main><h1>Velosite</h1><p>Alles rund ums Velo.</p>${a('/site/a', 'Impressum')}${a('/site/b', 'Anreise')}${a('/site/goals', 'Lernziele Bremsen')}
         <img src="/img/brake.png" alt="Bremsen von vorne"><img src="/img/icon.png" width="16" height="16">
         <video src="/media/ride.mp4"></video><iframe src="/site/embedded"></iframe></main>`,
      );
    case '/site/a':
    case '/site/b':
      return send(page(pathname, '<p>Etwas anderes.</p>'));
    case '/site/menu':
      return send(page('Mehr', `<p>Noch mehr.</p>${a('/files/Bremsen_Lernziele.pdf', 'Übersicht')}${a('/far/away', 'Weit')}`));
    case '/far/away':
      return send(page('Weit weg', '<p>Ausserhalb des Ordners.</p>'));
    case '/site/goals':
      return send(page('Lernziele Bremsen', '<p>Du kannst Bremsen einstellen.</p>'));
    case '/two/':
      return send(page('Zweiter Tab', `<p>Der zweite Tab.</p>${a('/files/second.pdf', 'Zweite Datei')}`));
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
  const status = (words, ms) => until(`it says "${words}"`, async () => (await text('#work-status')).startsWith(words), ms);
  const theWorker = () => browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(id));
  const inWorker = async (...args) => (await (await theWorker()).worker()).evaluate(...args);
  const askFor = async (words) => {
    await panel.$eval('#text', (el, words) => (el.value = words), words);
    await panel.focus('#text');
    await panel.keyboard.press('Enter');
  };
  const said = () => panel.$$eval('.said', (all) => all.map((p) => ({ text: p.textContent, isResult: p.classList.contains('said--result') })));
  const results = async () => (await said()).filter((s) => s.isResult);
  const result = (n, ms = 30_000) => until(`result ${n}`, async () => (await results()).length >= n && (await results()).at(-1).text, ms);
  // The panel doesn't list what was left out, so this looks at what is kept.
  const kept = () =>
    panel.evaluate(
      () =>
        new Promise((done, failed) => {
          const request = indexedDB.open('prep');
          request.onerror = () => failed(request.error);
          request.onsuccess = () => {
            const all = request.result.transaction('items').objectStore('items').getAll();
            all.onerror = () => failed(all.error);
            all.onsuccess = () => {
              request.result.close();
              done(all.result.map((i) => ({ name: i.kind === 'page' ? i.title : i.name, kind: i.kind, place: i.place, status: i.status, out: i.out === true })));
            };
          };
        }),
    );
  const documentText = async () => {
    await panel.evaluate(() => document.querySelector('.item[data-made="true"] .item__name').click());
    const found = await until('the document', () => panel.$eval('#dialog[open] pre.preview', (el) => el.textContent));
    await press('Close');
    return found;
  };
  const items = () =>
    panel.$$eval('.item', (rows) =>
      rows.map((r) => ({
        name: r.querySelector('.item__name').textContent,
        status: r.dataset.status,
        made: r.dataset.made === 'true',
        selected: r.querySelector('input')?.checked ?? null,
        problem: r.querySelector('.item__problem')?.textContent ?? '',
      })),
    );
  const scanned = () => log.filter((l) => !l.byPage).map((l) => l.url);

  // ---- what is asked starts a search, and nothing on a page can
  // First its own look for Prep: otherwise either could be first.
  await until('there is no Prep', async () => (await text('#setup')).includes('can’t find Prep'));
  await standIn(await (await theWorker()).worker());
  await inWorker(() => (globalThis.replies.plan = () => ({ do: 'talk', whole: true, find: '', wants: '', title: '', text: 'Gern.' })));
  log.length = 0;
  await press('Try again');
  await askFor('Danke');
  await until('the answer', async () => (await said()).at(-1)?.text === 'Gern.');
  await sleep(1500);
  check('talking searches nothing', scanned().length === 0, scanned());
  check('what Claude says doesn’t look like a problem', (await panel.$$('.said--problem')).length === 0 && (await panel.$$('.said--assistant')).length === 1);
  await inWorker(() => {
    globalThis.replies.plan = (q) => ({
      do: q.searched ? 'choose' : 'search', whole: false, find: '', wants: q.now, title: 'Velo', text: `Ich suche: ${q.now} <img src=x onerror="window.hacked=1">`,
    });
  });
  await askFor('Alles zum Velo');
  await until('the first pages', () => scanned().includes('/course/chapter'));
  const plan = await inWorker(() => globalThis.asked.at(-1));
  const host = new URL(base).host;
  check('the plan knows only the words and the site', JSON.stringify(plan) === JSON.stringify({ kind: 'plan', now: 'Alles zum Velo', before: ['Danke'], host, part: true, searched: false }), plan);
  check('what is said is only text', (await panel.$('#said img')) === null && !(await panel.evaluate(() => window.hacked)));
  await status('Searching localhost');
  await panel.screenshot({ path: path.join(pictures, 'searching.png') });

  // ---- the browser stops the worker in the middle
  const worker = await theWorker();
  await (await worker.worker()).close();
  await until('the worker has ended', () => !browser.targets().includes(worker));
  await sleep(300);
  const before = scanned().length;
  // It can't say so: the panel has to notice, without being opened again.
  await status('The browser stopped the search', 15_000);
  await sleep(2500);
  check('a stopped search never goes on by itself', scanned().length === before, scanned());
  await standIn(await (await theWorker()).worker());

  // Meanwhile, the sign-in expires.
  signedIn = false;
  await press('Resume');
  await status('The site asks you to sign in');
  check('an expired sign-in pauses it, and its page isn’t opened', !log.some((l) => l.url.startsWith('/auth')), scanned());
  signedIn = true;
  // Only what fits: a part of two pages, and one file.
  await inWorker(() => {
    globalThis.wanted = ['Rahmen', 'kleiner Gang'];
    globalThis.replies.choose = (q) => ({ include: q.items.filter((i) => /^(Kapitel 1|Tief 1)$/.test(i.name) || i.name.startsWith('gears')).map((i) => i.n) });
    globalThis.replies.pick = (q) => ({
      keep: q.pages.flatMap((p) => p.passages.filter(([, text]) => globalThis.wanted.some((w) => text.includes(w))).map(([n]) => n)),
      order: [...q.pages].reverse().map((p) => p.page),
    });
  });
  await press('Resume');
  await until('the busy page', () => scanned().includes('/course/busy'));
  await status('Waiting: the site asked for a pause');
  const first = await result(1, 60_000);
  await sleep(400);
  await panel.screenshot({ path: path.join(pictures, 'result.png') });

  const mine = log.filter((l) => !l.byPage);
  const asked = mine.filter((l) => l.url === '/course/busy').map((l) => l.at);
  check('it waits as long as the site asks (6 s)', asked.at(-1) - asked.at(-2) >= 6000, asked);
  const gaps = mine.slice(1).map((l, i) => l.at - mine[i].at);
  // What was being opened when the worker was stopped can come again sooner.
  check('one at a time, about a second apart', gaps.filter((ms) => ms < 900).length <= 2, gaps);
  const opened = [...new Set(scanned())].sort();
  const expected = ['/course/', '/course/app', '/course/away', '/course/busy', '/course/chapter', '/course/deep/1', '/course/deep/2', '/course/deep/3', '/course/old/x', '/course/summary'];
  check('all pages are opened, also deep ones, and nothing else', opened.join() === expected.join(), opened);
  check('the other site was asked for nothing', foreign.length === 0, foreign);
  check('only reading, and no file', log.every((l) => l.method === 'GET') && !scanned().some((u) => u.includes('.pdf')));

  // ---- one document and one file, not all of it
  const list = await items();
  check('one document and one file, both chosen', list.length === 2 && list[0].made && list[0].name === 'Velo' && list[1].name === 'gears.pdf' && list.every((i) => i.selected), list);
  check('it says what came of it', first.startsWith('I looked at 6 pages and 1 file. This is what you need: 1 document and 1 file. The text is from 2 pages, word for word: '), first);
  const [after, words] = /: ([\d,]+) of their ([\d,]+) word/.exec(first).slice(1).map((n) => Number(n.replace(',', '')));
  check('it is shorter, and the numbers make sense', after > 0 && after < words, first);
  const text1 = await documentText();
  check('it has the parts that fit, word for word, in the order to learn them',
    text1 === `# Velo\n\n## Tief 1\n\nSource: <${base}/course/deep/1>\n\n#### Gänge\n\nEin kleiner Gang hilft am Berg.\n\n## Kapitel 1\n\nSource: <${base}/course/chapter>\n\nDas Velo hat zwei Räder und einen Rahmen.\n`, text1);
  const questions = await inWorker(() => globalThis.asked);
  const picks = questions.filter((q) => q.kind === 'pick');
  check('what is on all pages was only asked about once', JSON.stringify(picks).split('erfundenen Velokurs').length === 2, picks);
  check('no address was sent', !/https?:/.test(JSON.stringify(questions)), questions);
  const places = async (place) => (await kept()).filter((i) => i.kind === 'page' && i.status !== 'unsupported' && i.place === place).map((i) => i.name).sort().join();
  check('the rest is kept for the next wish', (await places('used')) === 'Kapitel 1,Tief 1' && (await places('found')) === 'Kapitel 2,Tief 2,Tief 3,Velokurs', await kept());
  check('the panel has no lists of sources', (await panel.$('details')) === null && !/localhost|Left out|Pages in/.test(await text('#result')), await text('#result'));
  check('it says what could not be read', first.includes('1 page could not be read'), first);

  // ---- another wish needs no new search, and keeps what the user changed
  await panel.evaluate(() => document.querySelector('button[aria-label="Remove gears.pdf"]').click());
  const isOut = async () => (await kept()).some((i) => i.name === 'gears.pdf' && i.place === 'found' && i.out);
  await until('the file is left out', isOut);
  log.length = 0;
  await inWorker(() => (globalThis.wanted = ['kleiner Gang']));
  await askFor('Nur die Gänge');
  const second = await result(2);
  const last = await inWorker(() => globalThis.asked.filter((q) => q.kind === 'plan').at(-1));
  const seen = await panel.evaluate(() => {
    const at = (el) => el.getBoundingClientRect();
    const main = at(document.querySelector('main'));
    return at(document.querySelector('#said').lastElementChild).top >= main.top && at(document.querySelector('.item[data-made="true"]')).bottom <= main.bottom;
  });
  check('what came of it is in view, with its document', seen);
  check('it knows what was searched and said before', last.searched === true && last.before.join() === 'Danke,Alles zum Velo', last);
  check('nothing is opened again', scanned().length === 0, scanned());
  check('there is still one document', (await items()).filter((i) => i.made).length === 1 && second.includes('1 document.'), [second, await items()]);
  const text2 = await documentText();
  check('now it has only that', text2.includes('kleiner Gang') && !text2.includes('Rahmen'), text2);
  check('what was taken out stays out', (await isOut()) && !(await items()).some((i) => i.name === 'gears.pdf'), await items());

  // ---- when Claude can't go on, nothing is lost
  await inWorker(() => {
    globalThis.replies.pick = () => ((globalThis.code = 'claude_limit'), null);
  });
  await askFor('Doch alles');
  await until('the limit', async () => (await said()).at(-1)?.text.includes('limit is used up'));
  check('what was there is as it was', (await documentText()) === text2);
  await panel.screenshot({ path: path.join(pictures, 'go-on.png') });
  await inWorker(() => {
    globalThis.code = null;
    globalThis.replies.pick = (q) => ({ keep: q.pages.flatMap((p) => p.passages.map(([n]) => n)), order: [] });
  });
  await press('Go on');
  await result(3);
  check('going on opens nothing again', scanned().length === 0 && (await documentText()).includes('Rahmen'), scanned());

  // Stopped, and an answer that makes no sense.
  await inWorker(() => (globalThis.replies.pick = () => null));
  await askFor('Etwas anderes');
  await status('Picking');
  await panel.click('#ask-button');
  await until('stopped', async () => (await said()).at(-1)?.text.startsWith('Stopped'));
  check('stopping also stops Prep, and changes nothing', (await inWorker(() => globalThis.stopped)) === 1 && (await documentText()).includes('Rahmen'));
  await inWorker(() => (globalThis.replies.pick = () => ({ keep: [99999], order: [] })));
  await press('Go on');
  await until('the refusal', async () => (await said()).at(-1)?.text.includes('did not understand'));
  check('an answer with a number that isn’t there changes nothing', (await documentText()).includes('Rahmen'));

  // ---- the whole website, ended early
  await tab.goto(`${base}/site/`);
  await inWorker(() => {
    globalThis.replies = {
      plan: (q) => ({ do: 'search', whole: true, find: 'Lernziele Bremsen', wants: q.now, title: 'Bremsen', text: 'Ich suche überall.' }),
      choose: (q) => ({ include: q.items.filter((i) => i.name === 'Lernziele Bremsen').map((i) => i.n) }),
      pick: (q) => ({ keep: q.pages.flatMap((p) => p.passages.map(([n]) => n)), order: [] }),
    };
  });
  log.length = 0;
  await askFor('Die Lernziele, auf der ganzen Website');
  await until('what fits best', () => scanned().includes('/site/goals'), 30_000);
  check('what fits is opened first', scanned().indexOf('/site/goals') === 1, scanned());
  await until('it is kept', async () => / [2-9] pages read/.test(await text('#work-facts')));
  await press('Use what was found');
  await result(4);
  check('ended early, what was found is used', (await documentText()).includes('Du kannst Bremsen einstellen.') && !scanned().includes('/far/away'), scanned());
  log.length = 0;
  await askFor('Such nochmals überall');
  await until('its last page', () => scanned().includes('/far/away'), 30_000);
  const end = await result(5);
  check('its menus and other folders are followed', ['/site/menu', '/site/goals', '/far/away'].every((u) => scanned().includes(u)), scanned());
  check('media and what is embedded are never opened', !scanned().some((u) => /img|media|embedded|logout|\.pdf/.test(u)), scanned());
  check('no file is taken that doesn’t fit', end.includes('1 document.') && (await items()).every((i) => i.made), [end, await items()]);
  const wide = await panel.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('nothing is too wide at 360 px', wide <= 0, wide);
  await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await sleep(500);
  await panel.screenshot({ path: path.join(pictures, 'result-dark.png') });

  check('no errors in the panel', problems.length === 0, problems);
} catch (err) {
  failed = err;
  for (const at of ['#message', '#work-status', '#work-facts', '#said', '#list']) console.log(at, await panel?.$eval(at, (el) => el.textContent).catch(() => '?'));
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
