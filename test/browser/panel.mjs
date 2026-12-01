// npm run test:browser: the built extension in Chrome for Testing, headless,
// with a profile of its own and an invented site. No helper is registered, so
// it begins without Prep. Then a stand-in in the worker answers as Prep and
// Claude would. Pictures go to .cache/pictures.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';

import { startSite } from './site.mjs';
import { standIn } from './stand-in.mjs';

const root = path.join(import.meta.dirname, '../..');
execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs'), 'test'], { stdio: 'inherit' });
const { id } = JSON.parse(fs.readFileSync(path.join(root, 'spike/dev-key.json'), 'utf8'));
const pictures = path.join(root, '.cache/pictures');
fs.mkdirSync(pictures, { recursive: true });

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-panel-'));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function check(what, ok, found) {
  if (!ok) throw new Error(`${what}: ${JSON.stringify(found)}`);
  console.log(`ok  ${what}`);
}
async function until(what, test, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = await Promise.resolve().then(test).catch(() => null);
    if (found) return found;
    await sleep(100);
  }
  throw new Error(`timed out: ${what}`);
}

const site = await startSite();
const browser = await puppeteer.launch({
  headless: true,
  pipe: true,
  enableExtensions: true,
  userDataDir: path.join(temp, 'profile'),
  protocolTimeout: 20_000,
  defaultViewport: { width: 1000, height: 800 },
});
let failed = null;
let panel;
try {
  check('the id is the development one', (await browser.installExtension(path.join(root, 'dist/test'))) === id);

  const page = await browser.newPage();
  await page.goto(`${site.base}/login`);
  await page.goto(`${site.base}/course`);
  // The panel as a tab, 360 px wide: a headless browser shows no side panel.
  panel = await browser.newPage();
  const problems = [];
  panel.on('pageerror', (err) => problems.push(String(err)));
  panel.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await panel.setViewport({ width: 360, height: 900 });
  // As a tab it would take itself for the page. The page's tab counts instead.
  await panel.evaluateOnNewDocument((url) => {
    // What was asked and answered, for when a test fails.
    window.trace = [];
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (m) => {
      const entry = { type: m.type, ids: m.ids?.length, selected: m.selected };
      window.trace.push(entry);
      try {
        const a = await send(m);
        Object.assign(entry, { ok: a?.ok, at: a?.state?.at, count: a?.state?.items.filter((i) => i.selected).length });
        return a;
      } catch (err) {
        entry.error = String(err);
        throw err;
      }
    };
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
  const says = (words) => until(`"${words}"`, async () => (await text('#message')).includes(words));
  const items = () =>
    panel.$$eval('.item', (rows) =>
      rows.map((r) => ({
        name: r.querySelector('.item__name').textContent,
        status: r.dataset.status,
        problem: r.querySelector('.item__problem')?.textContent ?? '',
        selected: r.querySelector('input')?.checked ?? null,
      })),
    );
  const named = async (name) => (await items()).filter((i) => i.name === name);
  const select = (name) =>
    panel.evaluate((name) => document.querySelector(`input[aria-label="${CSS.escape(name)}"]`).click(), `Select ${name}`);
  const askFor = async (words) => {
    await panel.$eval('#text', (el, words) => (el.value = words), words);
    await panel.focus('#text');
    await panel.keyboard.press('Enter');
  };
  const lastSaid = () => panel.$$eval('.said', (all) => all.at(-1)?.textContent ?? '');
  const theWorker = () => browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(id));

  await until('the missing helper', async () => (await text('#setup')).includes('can’t find Prep'));
  check('without Prep, it says what to do', (await text('#setup')).includes('Settings → Browser extension'));
  check('it has access to all websites', !(await text('#setup')).includes('Allow all websites'));
  const visible = await panel.$$eval('button', (all) => all.filter((b) => b.checkVisibility() && !b.classList.contains('idea')).map((b) => b.textContent));
  check('there are only a few buttons', visible.join() === 'More,Try again,+,↑', visible);
  check('it says which website it would search', (await text('#where')).startsWith('On localhost'), await text('#where'));
  await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await panel.screenshot({ path: path.join(pictures, 'panel-empty.png') });

  // ---- adding by hand
  const addPage = async () => {
    await press('+');
    await until('the tabs, with this one chosen', () => panel.$('#dialog .tabs input:checked'));
    await press('Add pages');
  };
  site.log.length = 0;
  await press('+');
  await until('the tabs', () => panel.$('#dialog .tabs input:checked'));
  await panel.screenshot({ path: path.join(pictures, 'tabs.png') });
  await press('Cancel');
  await addPage();
  await says('1 page added, and 3 linked files to choose from. 3 linked files can’t be used.');
  check('listing files asks the site for nothing', site.log.length === 0, site.log);
  check('a hostile title is only text', (await items())[0].name.startsWith('Velo <img src=x') && (await panel.$('.item img')) === null, await items());
  const totals = () => text('#totals');
  check('only the page is chosen', (await totals()) === '1 of 4 chosen', await totals());
  await panel.evaluate(() => document.querySelector('.item__name').click());
  const preview = await until('the preview', () => panel.$eval('pre.preview', (el) => el.textContent));
  for (const part of ['# Das Velo', '**zwei Räder**', '| Rad | 2 |', 'Das steht erst später da.', `Source: <${site.base}/course>`]) {
    check(`the page has "${part}"`, preview.includes(part), preview);
  }
  check('without its menu and scripts', !preview.includes('Abmelden') && !preview.includes('javascript:'), preview);
  await press('Close');
  const names = (await items()).map((i) => i.name);
  check('what can’t be used isn’t listed', names.length === 4 && !names.includes('delete.pdf') && !names.includes('table.xlsx'), names);
  check('there are no lists of sources', (await panel.$('details')) === null && !(await text('#list')).includes('localhost'), await text('#list'));
  const before = (await items()).length;
  await addPage();
  await says('1 page added.');
  check('the same page again adds nothing twice', (await items()).length === before, await items());

  // ---- the browser stops the worker
  const worker = await theWorker();
  await (await worker.worker()).close();
  await until('the worker has ended', () => !browser.targets().includes(worker));
  await panel.reload();
  await until('the list again', async () => (await totals()) === '1 of 4 chosen');
  check('nothing is lost when the worker is stopped', true);

  await askFor('Nur die Bremsen');
  await until('the reason', async () => (await lastSaid()).includes('can’t find Prep'));
  check('without Prep, asking says why, and nothing is searched', site.log.length === 0 && (await totals()) === '1 of 4 chosen', site.log);
  await press('Add 1 to Prep');
  await says('can’t find Prep');
  check('a failed connection downloads nothing', site.log.length === 0, site.log);

  // ---- an older Prep, then one that can do it
  const inWorker = await (await theWorker()).worker();
  await standIn(inWorker);
  await inWorker.evaluate(() => (globalThis.features = ['resume', 'test']));
  // Right after each other: what is asked while it connects must not be lost.
  await press('Try again');
  await askFor('Nur die Bremsen');
  await until('what to do', async () => (await lastSaid()).includes('needs a newer Prep'));
  check('connected, nothing more is asked of the user', (await text('#prep-status')) === 'Connected' && (await panel.$eval('#setup', (el) => el.hidden)));
  check('an older Prep is asked nothing', (await inWorker.evaluate(() => globalThis.asked.length)) === 0);

  // ---- adding to Prep
  for (const name of ['gears.pdf', 'expired.pdf', 'moved.pdf']) await select(name);
  await press('Add 4 to Prep');
  await says('2 sent to Prep, 2 failed'.replace('2 sent to Prep', '2 of 4 sent'));
  const sent = await inWorker.evaluate(() => globalThis.sent);
  check('files come with the sign-in', sent.length === 2 && sent.includes('gears.pdf'), sent);
  check('a sign-in page is no file', (await named('expired.pdf'))[0].problem.includes('sign in'), await named('expired.pdf'));
  check('a redirect elsewhere is not followed', (await named('moved.pdf'))[0].problem.includes('another place'), await named('moved.pdf'));
  check('the other site was asked for nothing', site.foreign.length === 0, site.foreign);
  check('nothing risky was opened', !site.log.some((l) => /logout|delete/.test(l)), site.log);
  check('only reading', site.log.every((l) => l.startsWith('GET ')), site.log);

  await panel.screenshot({ path: path.join(pictures, 'panel-sent.png') });
  check('no script of the page ran', !(await page.evaluate(() => window.hacked)) && !(await panel.evaluate(() => window.hacked)));
  const wide = await panel.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('nothing is too wide at 360 px', wide <= 0, wide);
  const unnamed = await panel.$$eval('button, input, select, textarea', (all) =>
    all.filter((e) => !e.textContent.trim() && !e.getAttribute('aria-label') && !e.labels?.length).map((e) => e.outerHTML),
  );
  check('every control has a name', unnamed.length === 0, unnamed);
  await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  // The colours fade.
  await sleep(500);
  await panel.screenshot({ path: path.join(pictures, 'panel-dark.png') });
  await press('More');
  await press('New chat');
  await says('Everything here was removed');
  check('everything can be cleared', (await items()).length === 0 && (await panel.$$('.said')).length === 0);
  check('no errors in the panel', problems.length === 0, problems);
} catch (err) {
  failed = err;
  console.log('message:', await panel?.$eval('#message', (el) => el.textContent).catch(() => '?'));
  console.log('trace:', JSON.stringify(await panel?.evaluate(() => window.trace.slice(-9)).catch(() => '?')));
  console.log('totals:', await panel?.$eval('#totals', (el) => el.textContent).catch(() => '?'));
  console.log('selected:', await panel?.$$eval('.item input:checked', (all) => all.map((b) => b.ariaLabel)).catch(() => '?'));
  console.log('said:', await panel?.$$eval('.said', (all) => all.map((p) => p.textContent)).catch(() => '?'));
  console.log('items:', await panel?.$$eval('.item__name', (all) => all.map((p) => p.textContent)).catch(() => '?'));
  await panel?.screenshot({ path: path.join(pictures, 'failed.png'), fullPage: true }).catch(() => {});
} finally {
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  browser.process()?.kill();
  site.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
console.log(failed ? `FAILED: ${failed.message}` : 'PASS');
process.exit(failed ? 1 : 0);
