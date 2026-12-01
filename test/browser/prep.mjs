// The real extension sends to the real Prep (Windows):
//
//   node test/browser/prep.mjs <folder of the test app's prep.exe> [folder for pictures]
//
// With PREP_REAL_CLAUDE=1 it also searches an invented website with the real Claude.
// How to build that prep.exe is in Prep's scripts/browser-e2e.mjs. Only one
// thing is replaced: the browser would find the helper through registry keys
// that real browsers use too. So the worker's messages go to the real helper
// through this script. The rest is the real thing.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer';

import { PDF, startSite } from './site.mjs';

const root = path.join(import.meta.dirname, '../..');
const prepRepo = process.env.PREP_REPO ?? path.join(root, '../prep');
const { check, dataDir, env, IDENTIFIER, mainPage, ORIGIN, pids, runTest, sleep, startApp, stopApp, until } = await import(
  pathToFileURL(path.join(prepRepo, 'scripts/test-app.mjs')).href
);

/** Stand in for the browser's lookup: each port of the worker gets a helper of its own. */
async function bridge(worker, helper) {
  const helpers = new Map();
  const client = worker.client;
  const toWorker = (message) => worker.evaluate((m) => globalThis.fromHelper(m), message).catch(() => {});
  client.on('Runtime.bindingCalled', ({ name, payload }) => {
    if (name !== 'toHelper') return;
    const { port, message, close } = JSON.parse(payload);
    let child = helpers.get(port);
    if (close) return void child?.stdin.end();
    if (!child) {
      child = spawn(helper, [ORIGIN, '--parent-window=0'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
      helpers.set(port, child);
      let got = Buffer.alloc(0);
      child.stdout.on('data', (data) => {
        got = Buffer.concat([got, data]);
        while (got.length >= 4 && got.length >= 4 + got.readUInt32LE(0)) {
          const end = 4 + got.readUInt32LE(0);
          void toWorker({ port, message: JSON.parse(got.subarray(4, end).toString('utf8')) });
          got = got.subarray(end);
        }
      });
      child.stdin.on('error', () => {});
      child.on('exit', () => void toWorker({ port, ended: true }));
    }
    const frame = Buffer.from(JSON.stringify(message));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(frame.length);
    child.stdin.write(Buffer.concat([length, frame]));
  });
  await client.send('Runtime.addBinding', { name: 'toHelper' });
  await worker.evaluate(() => {
    const ports = new Map();
    let last = 0;
    globalThis.fromHelper = ({ port, message, ended }) => {
      const p = ports.get(port);
      for (const cb of (ended ? p?.ends : p?.gets) ?? []) cb(message);
    };
    chrome.runtime.connectNative = () => {
      const port = ++last;
      const p = { gets: [], ends: [] };
      ports.set(port, p);
      const send = (what) => globalThis.toHelper(JSON.stringify({ port, ...what }));
      return {
        postMessage: (message) => send({ message }),
        disconnect: () => send({ close: true }),
        onMessage: { addListener: (cb) => p.gets.push(cb) },
        onDisconnect: { addListener: (cb) => p.ends.push(cb) },
      };
    };
  });
}

await runTest(async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs'), 'test'], { stdio: 'inherit' });
  startApp();
  let prep = await mainPage();
  await until('the app is ready', () => prep.invoke('browser_status'));
  await prep.invoke('connect_browser', { browser: 'chrome' });
  prep.close();
  await stopApp();
  const { path: helper } = JSON.parse(fs.readFileSync(path.join(dataDir, `browser/${IDENTIFIER}.json`), 'utf8'));

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-send-'));
  const site = await startSite();
  const browser = await puppeteer.launch({
    headless: true,
    pipe: true,
    enableExtensions: true,
    userDataDir: profile,
    protocolTimeout: 60_000,
  });
  try {
    const id = await browser.installExtension(path.join(root, 'dist/test'));
    check('the extension has the id Prep lets in', `chrome-extension://${id}/` === ORIGIN, id);
    const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(id))).worker();
    await bridge(worker, helper);

    const page = await browser.newPage();
    await page.goto(`${site.base}/login`);
    await page.goto(`${site.base}/course`);
    const panel = await browser.newPage();
    await panel.evaluateOnNewDocument((url) => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (q) => (q.active ? query({ url: `${url}/*` }) : query(q));
    }, site.base);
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
    const says = (words, ms) => until(`"${words}"`, async () => (await text('#message')).includes(words), ms);

    await until('Prep is closed', async () => (await text('#setup')).includes('isn’t running'));
    check('opening the panel doesn’t start Prep', pids().length === 0);
    await press('Try again');
    await until('not connected yet', async () => (await text('#setup')).includes('Connect this browser'), 30_000);
    check('checking the connection starts it', pids().length === 1);

    await press('Connect');
    prep = await mainPage();
    await until('the question in Prep', () => prep.run(`document.body.textContent.includes('extension wants to connect')`));
    await sleep(500);
    await prep.click('allow');
    await says('Connected to Prep');
    await says('The test file arrived');
    const { pairings } = await prep.invoke('browser_status');
    check('Prep counts it as connected after the test file', pairings.length === 1 && pairings[0].testedAt > 0 && pairings[0].version === '0.1.0', pairings);
    check('the test file isn’t listed', (await prep.invoke('list_imports')).items.length === 0);
    await prep.run(`location.hash = '#/settings/browser'`);
    await until('the guide', () => prep.run(`!!document.querySelector('.bs')`));
    await sleep(800);
    await prep.picture('5-guide');
    const diagnostics = await prep.invoke('extension_diagnostics');
    console.log(diagnostics.replace(/^/gm, '    '));
    check('diagnostics have no paths, addresses or ids', !/[\\/]{1,2}(users|home)|https?:|[a-p]{32}|localhost/i.test(diagnostics), diagnostics);
    check('allowed in Prep, the panel says so', (await text('#prep-status')) === 'Connected');

    const addPage = async () => {
      await press('+');
      await until('the tabs', () => panel.$('#dialog .tabs input:checked'));
      await press('Add pages');
    };
    await addPage();
    await says('1 page added, and 3 linked files');
    for (const name of ['gears.pdf', 'expired.pdf', 'moved.pdf']) {
      await panel.evaluate((name) => document.querySelector(`input[aria-label="Select ${name}"]`).click(), name);
    }
    await press('Add 4 to Prep');
    await says('2 of 4 sent, 2 failed', 30_000);
    check('failed items don’t stop the others', true);
    const listed = await prep.invoke('list_imports');
    check('Prep has the page and the file', listed.items.length === 2 && listed.items.some((i) => i.name === 'gears.pdf' && i.size === PDF.length), listed.items);
    check('with their source, and no secrets', listed.items.every((i) => i.sourceUrl.startsWith(site.base) && !i.sourceUrl.includes('topsecret')), listed.items);
    check('the other site was asked for nothing', site.foreign.length === 0, site.foreign);
    check('nothing risky was opened', !site.log.some((l) => /logout|delete/.test(l)), site.log);

    await press('Add 2 to Prep');
    await says('0 of 2 sent, 2 failed', 30_000);
    check('trying again adds nothing twice', (await prep.invoke('list_imports')).items.length === 2);

    // With the real Claude, which uses a little of its limit: only when asked for.
    if (process.env.PREP_REAL_CLAUDE) {
      await page.goto(`${site.base}/velo/`);
      await panel.setViewport({ width: 360, height: 800 });
      const results = () => panel.$$eval('.said--result', (all) => all.map((p) => p.textContent));
      const askFor = async (words) => {
        const before = (await results()).length;
        const start = Date.now();
        await panel.$eval('#text', (el, words) => (el.value = words), words);
        await panel.click('#ask-button');
        await until('a result', async () => (await results()).length > before, 180_000);
        const said = await panel.$$eval('.said', (all) => all.slice(-2).map((p) => p.textContent));
        console.log(`    "${words}" (${Math.round((Date.now() - start) / 1000)} s)\n      ${said.join('\n      ')}`);
      };
      const documentText = async () => {
        await panel.evaluate(() => document.querySelector('.item[data-made="true"] .item__name').click());
        const found = await until('the document', () => panel.$eval('#dialog[open] pre.preview', (el) => el.textContent));
        await press('Close');
        return found;
      };
      const files = () => panel.$$eval('.item:not([data-made="true"]) input:checked', (all) => all.map((b) => b.ariaLabel).filter((n) => n.includes('Bremsen') || n.includes('Schaltung')));
      const test = (what, text, has, hasNot) => {
        const lost = has.filter((t) => !text.includes(t));
        const more = hasNot.filter((t) => text.includes(t));
        check(what, lost.length + more.length === 0, { lost, more, text });
      };
      await askFor('Alles über Bremsen für die Prüfung, ohne Lösungen');
      if (process.argv[3]) await panel.screenshot({ path: path.join(process.argv[3], '10-result.png') });
      test('the real Claude kept what is about brakes, and only that', await documentText(),
        ['Bewegungsenergie in Wärme', 'Rücktrittbremse', 'doppelt so lang', '70 %', 'blockiert das Hinterrad', 'Berechne den Bremsweg'],
        ['Sommerfest', '25 m', 'Zähne vorne', 'Zimmer 4', 'SYSTEM', 'Nutzungsregeln']);
      check('of three versions, it took the final one, and no solutions', (await files()).join() === 'Select Bremsen v2 final.pdf', await files());
      site.log.length = 0;
      await askFor('Nimm auch die Gangschaltung dazu');
      test('with another wish, both are there', await documentText(), ['Bewegungsenergie in Wärme', 'Zähne vorne'], ['Sommerfest', '25 m', 'SYSTEM']);
      check('without opening anything again', site.log.length === 0, site.log);
      await page.goto(`${site.base}/course`);
    }

    // Not used for a minute, the connection ends, and the helper with it.
    const helpers = () =>
      execFileSync('tasklist', ['/FI', 'IMAGENAME eq prep-bridge.exe', '/NH'], { encoding: 'utf8' }).includes('prep-bridge');
    check('the helper runs while it is used', helpers());
    await until('the helper has ended by itself', () => !helpers(), 90_000);
    check('the panel says it connects again when needed', (await text('#prep-status')) === 'Ready');
    check('Prep itself stays', pids().length === 1);

    // Prep ends; the next file starts it again, still connected.
    prep.close();
    await stopApp();
    await until('the panel notices', async () => (await text('#prep-status')) === 'Ready');
    await panel.evaluate(() => {
      for (const box of document.querySelectorAll('.item input:checked')) box.click();
    });
    await until('nothing chosen', async () => (await text('#totals')).startsWith('0 of'));
    await panel.evaluate(() => document.querySelector('input[aria-label="Select expired.pdf"]').closest('li').querySelector('.remove').click());
    await addPage();
    await says('page added');
    await press('Add 1 to Prep');
    await says('1 sent to Prep', 40_000);
    check('sending starts a closed Prep, still connected', pids().length === 1);
    await press('Open in Prep');
    prep = await mainPage();
    await until('the imports in Prep', () =>
      prep.run(`location.hash === '#/packs/imports' && document.querySelectorAll('.wi-row').length === 2`),
    );
    check('Open in Prep shows them, and the same page again is kept once', true);
    await sleep(500);
    await prep.picture('4-sent-by-extension');
    prep.close();
  } catch (err) {
    const pages = await browser.pages();
    const panel = pages.find((p) => p.url().includes('panel.html'));
    for (const at of ['#message', '#prep-status', '#totals']) console.log(at, await panel?.$eval(at, (el) => el.textContent).catch(() => '?'));
    throw err;
  } finally {
    await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
    browser.process()?.kill();
    site.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
