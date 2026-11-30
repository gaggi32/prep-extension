// npm run package: builds, checks and packs the extension into release/.
//
//   direct  prep-extension-X.Y.Z.zip and release.json, which the release
//           workflow signs. Prep downloads these. Needs the public key of the
//           extension's permanent id in release.config.json (docs/RELEASING.md).
//   stores  prep-extension-X.Y.Z-chrome.zip and -edge.zip, without a key.
//
// npm run package -- stores   only the stores' packages
// npm run package -- check    all of them, the direct one with a throwaway key.
//                             It goes to release-check/ and must not be given
//                             to anyone.

import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { filesIn, zip } from './zip.mjs';

const root = join(import.meta.dirname, '..');
const what = process.argv[2] ?? 'all';
if (!['all', 'stores', 'check'].includes(what)) throw new Error(`unknown: ${what}`);
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const config = JSON.parse(readFileSync(join(root, 'release.config.json'), 'utf8'));
const out = join(root, what === 'check' ? 'release-check' : 'release');

// Exactly these. A new one has to be added here on purpose, with its reason
// in store/listing.md.
const FILES = [
  'content.js', 'icons/128.png', 'icons/32.png', 'manifest.json', 'offscreen.html', 'offscreen.js', 'panel.css',
  'panel.html', 'panel.js', 'worker.js',
];
const PERMISSIONS = {
  permissions: ['activeTab', 'nativeMessaging', 'offscreen', 'scripting', 'sidePanel', 'storage', 'unlimitedStorage'],
  optional_permissions: ['downloads', 'tabs', 'webRequest'],
  optional_host_permissions: ['http://*/*', 'https://*/*'],
};
const NEVER = ['host_permissions', 'content_scripts', 'externally_connectable', 'web_accessible_resources', 'update_url'];

const problems = [];
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function check(dir, target) {
  const bad = (text) => problems.push(`${target}: ${text}`);
  const files = filesIn(dir);
  if (files.join() !== FILES.join()) bad(`its files are ${files.join(', ')}`);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  if (manifest.version !== version) bad('wrong version');
  if (('key' in manifest) !== (target === 'direct')) bad('only the direct install has a key');
  for (const [name, list] of Object.entries(PERMISSIONS)) {
    if ([...(manifest[name] ?? [])].sort().join() !== list.join()) bad(`${name}: ${manifest[name]}`);
  }
  for (const name of NEVER) if (name in manifest) bad(`has ${name}`);
  for (const name of files.filter((f) => /\.(js|html|css|json)$/.test(f))) {
    const text = readFileSync(join(dir, name), 'utf8');
    const found = (what, pattern) => {
      const match = pattern.exec(text);
      if (match) bad(`${name} has ${what}: ${match[0].slice(0, 60)}`);
    };
    found('code made from text', /\beval\s*\(|new Function\s*\(|\.innerHTML|insertAdjacentHTML|document\.write/);
    found('code from elsewhere', /importScripts\s*\(|import\s*\(|<script[^>]+src\s*=\s*["'](https?:)?\/\//i);
    found('a folder of a computer', /[A-Za-z]:[\\/]+(Users|dev)[\\/]|\/(Users|home)\/\w/);
    found('a key', /-----BEGIN|secret key/i);
    found('an e-mail address', /[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    found('the development or test host', /com\.gaggi32\.prep\.(dev|test)/);
    // Examples in texts are fine; a server to talk to is not.
    for (const [url] of text.matchAll(/https?:\/\/[a-z0-9][\w.-]*\.[a-z]{2,}/gi)) {
      if (!/^https?:\/\/www\.w3\.org$/.test(url)) bad(`${name} has the address ${url}`);
    }
  }
  return manifest;
}

function build(target, key) {
  execFileSync(process.execPath, [join(root, 'scripts/build.mjs'), target], {
    stdio: 'inherit',
    env: { ...process.env, PREP_EXTENSION_KEY: key ?? '' },
  });
  const dir = join(root, 'dist', target);
  return { manifest: check(dir, target), data: zip(dir) };
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const sums = [];
function write(name, data) {
  writeFileSync(join(out, name), data);
  sums.push(`${sha256(data)}  ${name}`);
}

if (what !== 'stores') {
  let key = config.directKey;
  if (what === 'check') {
    // Its private half is never kept.
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  }
  if (!key) {
    console.error('release.config.json has no directKey yet, so there is no permanent id. docs/RELEASING.md says how to get it.');
    process.exit(1);
  }
  if (what !== 'check' && key === JSON.parse(readFileSync(join(root, 'spike/dev-key.json'), 'utf8')).key) {
    throw new Error('directKey is the development key');
  }
  const { manifest, data } = build('direct', key);
  const name = `prep-extension-${version}.zip`;
  write(name, data);
  const release = {
    version,
    zip: name,
    size: data.length,
    sha256: sha256(data),
    protocols: config.protocols,
    minPrep: config.minPrep,
    permissions: Object.keys(PERMISSIONS).flatMap((list) => manifest[list]),
  };
  write('release.json', `${JSON.stringify(release, null, 2)}\n`);
}
for (const store of ['chrome', 'edge']) write(`prep-extension-${version}-${store}.zip`, build(store).data);
writeFileSync(join(out, 'SHA256SUMS'), `${sums.join('\n')}\n`);

if (problems.length > 0) {
  console.error(problems.join('\n'));
  rmSync(out, { recursive: true, force: true });
  process.exit(1);
}
console.log(sums.join('\n'));
