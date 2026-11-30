// Runs in the container: Chromium, the real helper and a stand-in for Prep.
import { createHash, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const HOST = 'com.gaggi32.prep.test';
const dir = fs.mkdtempSync('/tmp/native-');

/** A throwaway identity. Its private half is never kept. */
function identity() {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const hex = createHash('sha256').update(der).digest('hex').slice(0, 32);
  return { key: der.toString('base64'), id: [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('') };
}

function extension(name, key) {
  const at = path.join(dir, name);
  fs.mkdirSync(at);
  fs.writeFileSync(path.join(at, 'page.html'), '<!doctype html><title>Test</title>');
  fs.writeFileSync(
    path.join(at, 'manifest.json'),
    JSON.stringify({ manifest_version: 3, name, version: '0.0.1', key, permissions: ['nativeMessaging'] }),
  );
  return at;
}

const within = (what, promise, ms = 30000) =>
  Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(`timed out: ${what}`)), ms))]);

/** Send the messages over one connection and wait for `count` answers. */
const talk = (page, messages, count) =>
  within(
    'talk',
    page.evaluate(
      (host, messages, count) =>
        new Promise((done) => {
          const got = [];
          const port = chrome.runtime.connectNative(host);
          port.onMessage.addListener((m) => {
            got.push(m);
            if (got.length === count) {
              port.disconnect();
              done({ got });
            }
          });
          port.onDisconnect.addListener(() => done({ got, error: chrome.runtime.lastError?.message }));
          for (const m of messages) port.postMessage(m);
        }),
      HOST,
      messages,
      count,
    ),
  );

const ours = identity();
const other = identity();
const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
for (const name of ['prep-bridge', 'stand_in']) fs.copyFileSync(`/built/${name}`, path.join(bin, name));
fs.writeFileSync(
  path.join(bin, 'bridge.json'),
  JSON.stringify({ app: path.join(bin, 'stand_in'), ipc: path.join(dir, 'ipc/s'), extensions: [ours.id] }),
);

const profile = path.join(dir, 'profile');
fs.mkdirSync(path.join(profile, 'NativeMessagingHosts'), { recursive: true });
/** Who the browser itself lets through. The helper has a list of its own. */
const register = (ids) =>
  fs.writeFileSync(
    path.join(profile, 'NativeMessagingHosts', `${HOST}.json`),
    JSON.stringify({
      name: HOST,
      description: 'test',
      path: path.join(bin, 'prep-bridge'),
      type: 'stdio',
      allowed_origins: ids.map((id) => `chrome-extension://${id}/`),
    }),
  );
register([ours.id]);

const hello = (start) => ({ v: 1, id: 'a', type: 'hello', start });
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium',
  headless: true,
  pipe: true,
  enableExtensions: true,
  userDataDir: profile,
  // Only because this is a container with no network and nothing in it.
  args: ['--no-sandbox'],
});
const out = { browser: await browser.version() };
let ok = false;
try {
  const open = async (name, id) => {
    const got = await within('install', browser.installExtension(extension(name, id.key)));
    if (got !== id.id) throw new Error('not the expected id');
    const page = await browser.newPage();
    await within('open', page.goto(`chrome-extension://${got}/page.html`));
    return page;
  };
  const page = await open('ours', ours);
  const stranger = await open('other', other);

  out.closedNotStarted = await talk(page, [hello(false)], 1);
  out.refusedByBrowser = await talk(stranger, [hello(true)], 1);
  // Even if the browser lets it through, the helper doesn't.
  register([ours.id, other.id]);
  out.refusedByHelper = await talk(stranger, [hello(true)], 1);
  out.stillNotStarted = await talk(page, [hello(false)], 1);
  const big = { v: 1, id: 'b', type: 'chunk', data: 'x'.repeat(350_000) };
  const started = await talk(page, [hello(true), big], 3);
  out.started = { greeting: started.got[0], hello: started.got[1], bigIsSame: started.got[2]?.data === big.data, error: started.error };
  const again = await talk(page, [hello(false)], 2);
  out.stays = { greeting: again.got[0], error: again.error };

  const origin = `chrome-extension://${ours.id}/`;
  ok =
    out.closedNotStarted.got[0]?.code === 'prep_unavailable' &&
    out.refusedByBrowser.got.length === 0 &&
    /forbidden/.test(out.refusedByBrowser.error ?? '') &&
    out.refusedByHelper.got[0]?.code === 'wrong_origin' &&
    out.stillNotStarted.got[0]?.code === 'prep_unavailable' &&
    out.started.greeting?.origin === origin &&
    out.started.bigIsSame &&
    out.stays.greeting?.origin === origin;
} catch (e) {
  out.error = String(e);
}
console.log(JSON.stringify(out, null, 1));
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
