// npm run test:browser: the built extension in Chrome for Testing, headless,
// with a profile of its own and an invented site. No helper is registered, so
// this is also how it is without Prep. Pictures go to .cache/pictures.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';

import { PDF, startSite } from './site.mjs';

const root = path.join(import.meta.dirname, '../..');
execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs'), 'test'], { stdio: 'inherit' });
const { id } = JSON.parse(fs.readFileSync(path.join(root, 'spike/dev-key.json'), 'utf8'));
const pictures = path.join(root, '.cache/pictures');
fs.mkdirSync(pictures, { recursive: true });

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-panel-'));
const downloads = path.join(temp, 'downloads');
fs.mkdirSync(downloads);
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

// Before it starts, so that nothing can go to a real Downloads folder.
fs.mkdirSync(path.join(temp, 'profile/Default'), { recursive: true });
fs.writeFileSync(
  path.join(temp, 'profile/Default/Preferences'),
  JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false }, savefile: { default_directory: downloads } }),
);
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
        status: r.querySelector('.status').dataset.status,
        double: !!r.querySelector('[data-status="duplicate"]'),
        problem: r.querySelector('.item__problem')?.textContent ?? '',
        disabled: r.querySelector('input').disabled,
      })),
    );
  const named = async (name) => (await items()).filter((i) => i.name === name);
  const select = (name) =>
    panel.evaluate((name) => document.querySelector(`input[aria-label="${CSS.escape(name)}"]`).click(), `Select ${name}`);

  await until('the missing helper', async () => (await text('#prep-status')).includes('can’t find Prep'));
  check('without Prep, it says how to repair that', await panel.$eval('#repair', (el) => !el.hidden));

  await press('This page');
  await says('1 item added');
  const [saved] = await items();
  check('a hostile title is only text', saved.name.startsWith('Velo img src=x') && (await panel.$('.item img')) === null, saved);
  await press('Preview');
  const preview = await until('the preview', () => panel.$eval('pre.preview', (el) => el.textContent));
  for (const part of ['# Das Velo', '**zwei Räder**', '| Rad | 2 |', 'Das steht erst später da.', `Source: <${site.base}/course>`]) {
    check(`the page has "${part}"`, preview.includes(part), preview);
  }
  check('without its menu and scripts', !preview.includes('Abmelden') && !preview.includes('javascript:'), preview);
  await press('Close');

  await page.evaluate(() => getSelection().selectAllChildren(document.getElementById('intro')));
  await press('Selected text');
  await until('the selection', async () => (await items()).length === 2);

  // Picking with the keyboard, then stopping with Esc.
  await press('Pick a part…');
  await page.bringToFront();
  await until('the frame', () => page.evaluate(() => document.documentElement.lastElementChild.localName === 'div'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await until('the part', async () => (await items()).length === 3);
  await press('Pick a part…');
  await until('the frame again', () => page.evaluate(() => document.documentElement.lastElementChild.localName === 'div'));
  await page.keyboard.press('Escape');
  await says('Nothing was picked');
  check('Esc leaves nothing on the page', await page.evaluate(() => document.documentElement.lastElementChild.localName === 'body'));
  await panel.bringToFront();

  // After the click, the keys are in the panel and not in the page.
  const framed = () => page.evaluate(() => document.documentElement.lastElementChild.localName === 'div');
  await press('Pick a part…');
  await until('the frame a third time', framed);
  await panel.keyboard.press('Escape');
  await until('Esc in the panel stops it', async () => !(await framed()));
  await press('Pick a part…');
  await until('the frame a fourth time', framed);
  await press('Stop picking (Esc)');
  await until('its button stops it too', async () => !(await framed()));
  await until('the button is gone', () => panel.$eval('#stop-pick', (el) => el.hidden));
  check('stopping adds nothing', (await items()).length === 3);

  site.log.length = 0;
  await press('Linked files');
  await says('6 items added');
  check('listing files asks the site for nothing', site.log.length === 0, site.log);
  const order = (await items()).slice(-6).map((i) => i.name);
  check('in the order of the page', order.join() === 'gears.pdf,gears.pdf,expired.pdf,moved.pdf,delete.pdf,table.xlsx', order);
  check('a link with a session key can’t be selected', (await named('gears.pdf')).map((i) => i.disabled).join() === 'true,false');
  const risky = await named('delete.pdf');
  check('a link that deletes can’t be selected', risky[0].disabled && risky[0].problem.includes('might change'), risky);
  check('neither can a file Prep can’t use', (await named('table.xlsx'))[0].status === 'unsupported');
  await press('Pictures');
  await until('the picture, without the icon', async () => (await items()).length === 10);
  await press('Linked files');
  await says('6 already in the list');

  await panel.evaluate((url) => {
    document.getElementById('links').value = `${url}/files/gears.pdf?copy=1 javascript:alert(1)`;
    document.getElementById('links-form').requestSubmit();
  }, site.base);
  await says('1 without a web address');

  await panel.type('#search', 'woche 1');
  check('the search shows one group', (await items()).length === 6, await items());
  await panel.$eval('#search', (el) => {
    el.value = '';
    el.dispatchEvent(new Event('input'));
  });

  // Two pages into one.
  check('it counts what is selected', (await text('#totals')).includes('3 items selected'), await text('#totals'));
  await press('Combine 3 pages');
  await until('the question', () => panel.$('#dialog-text'));
  await panel.$eval('#dialog-text', (el) => (el.value = 'Alles: Velo'));
  await press('OK');
  await until('the combined file', async () => (await named('Alles Velo.md')).length === 1);
  check('only that is selected now', (await text('#totals')).includes('1 item selected'), await text('#totals'));

  // The browser stops the worker. Everything is still there.
  const before = await items();
  const worker = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(id));
  await (await worker.worker()).close();
  await until('the worker has ended', () => !browser.targets().includes(worker));
  await panel.reload();
  await until('the list again', async () => (await items()).length === before.length);
  check('nothing is lost when the worker is stopped', JSON.stringify(await items()) === JSON.stringify(before));

  await press('Send to Prep');
  await says('can’t find Prep');
  check('a failed connection downloads nothing', site.log.filter((l) => l.includes('/files/')).length === 0, site.log);

  // Without Prep: to Downloads.
  for (const name of ['expired.pdf', 'moved.pdf', 'Ein Rad.png']) await select(name);
  // One link to it has a session key and can't be selected.
  await panel.evaluate(() => document.querySelector('input[aria-label="Select gears.pdf"]:enabled').click());
  await until('five selected', async () => (await text('#totals')).includes('5 items selected'));
  await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await panel.screenshot({ path: path.join(pictures, 'panel-light.png'), fullPage: true });
  await press('Save to Downloads');
  await says('3 saved to Downloads/Prep, 2 failed');
  const files = () => fs.readdirSync(downloads, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !f.name.endsWith('.crdownload'));
  await until('three files', () => files().length === 3);
  check('a file came with the sign-in', files().some((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8') === PDF));
  check('a sign-in page is no file', (await named('expired.pdf'))[0].problem.includes('sign in'), await named('expired.pdf'));
  check('a redirect elsewhere is not followed', (await named('moved.pdf'))[0].problem.includes('another place'), await named('moved.pdf'));
  check('the other site was asked for nothing', site.foreign.length === 0, site.foreign);
  check('nothing risky was opened', !site.log.some((l) => /logout|delete/.test(l)), site.log);
  check('only reading', site.log.every((l) => l.startsWith('GET ')), site.log);

  check('no script of the page ran', !(await page.evaluate(() => window.hacked)) && !(await panel.evaluate(() => window.hacked)));
  const wide = await panel.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('nothing is too wide at 360 px', wide <= 0, wide);
  const unnamed = await panel.$$eval('button, input, select, textarea', (all) =>
    all.filter((e) => !e.textContent.trim() && !e.getAttribute('aria-label') && !e.labels?.length).map((e) => e.outerHTML),
  );
  check('every control has a name', unnamed.length === 0, unnamed);
  await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await panel.screenshot({ path: path.join(pictures, 'panel-dark.png'), fullPage: true });
  check('no errors in the panel', problems.length === 0, problems);
} catch (err) {
  failed = err;
  console.log('message:', await panel?.$eval('#message', (el) => el.textContent).catch(() => '?'));
  console.log('trace:', JSON.stringify(await panel?.evaluate(() => window.trace.slice(-9)).catch(() => '?')));
  console.log('totals:', await panel?.$eval('#totals', (el) => el.textContent).catch(() => '?'));
  console.log('selected:', await panel?.$$eval('.item input:checked', (all) => all.map((b) => b.ariaLabel)).catch(() => '?'));
  const found = await panel?.evaluate(() => chrome.downloads.search({})).catch(() => []);
  // Only whether it is in the test's folder: no path.
  for (const d of found ?? []) console.log('download:', d.state, d.error ?? '', d.danger, d.exists, d.filename.startsWith(downloads));
  console.log('in the folder:', fs.readdirSync(downloads, { recursive: true }));
  await panel?.screenshot({ path: path.join(pictures, 'failed.png'), fullPage: true }).catch(() => {});
} finally {
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  browser.process()?.kill();
  site.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
console.log(failed ? `FAILED: ${failed.message}` : 'PASS');
process.exit(failed ? 1 : 0);
