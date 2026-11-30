// Builds the extension into dist/<target>. npm run build -- dev|test
//
// dev: with the development id (its key's private half was never kept) and
//   Prep's development host.
// test: as dev, but it may reach the local test site without asking, because a
//   headless browser can't answer the browser's question. Never given to anyone.
//
// The targets for releases come once their ids are there.

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const root = join(import.meta.dirname, '..');
const target = process.argv[2] ?? 'dev';
if (!['dev', 'test'].includes(target)) throw new Error(`unknown target: ${target}`);
const out = join(root, 'dist', target);
const { version, description } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const { key } = JSON.parse(readFileSync(join(root, 'spike/dev-key.json'), 'utf8'));

const manifest = {
  manifest_version: 3,
  name: target === 'test' ? 'Prep (test)' : 'Prep (development)',
  description,
  version,
  key,
  minimum_chrome_version: '116',
  icons: { 32: 'icons/32.png', 128: 'icons/128.png' },
  action: { default_title: 'Collect for Prep', default_icon: { 32: 'icons/32.png' } },
  side_panel: { default_path: 'panel.html' },
  background: { service_worker: 'worker.js', type: 'module' },
  permissions: ['activeTab', 'nativeMessaging', 'offscreen', 'scripting', 'sidePanel', 'storage', 'unlimitedStorage'],
  optional_permissions: ['downloads', 'tabs', 'webRequest'],
  optional_host_permissions: ['http://*/*', 'https://*/*'],
  // Stricter than the default: nothing from elsewhere, not even pictures.
  content_security_policy: {
    extension_pages:
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src http: https: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  },
  incognito: 'not_allowed',
};
if (target === 'test') {
  manifest.host_permissions = ['http://localhost/*'];
  manifest.permissions.push('webRequest', 'downloads', 'tabs');
  manifest.optional_permissions = [];
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, 'static'), out, { recursive: true });
const shared = {
  bundle: true,
  target: 'chrome116',
  // Readable, as the stores want it, and the same from the same source.
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  charset: 'utf8',
  logLevel: 'warning',
  define: { PREP_HOST: JSON.stringify(target === 'test' ? 'com.gaggi32.prep.test' : 'com.gaggi32.prep.dev') },
};
await build({
  ...shared,
  entryPoints: { worker: join(root, 'src/worker/main.ts'), panel: join(root, 'src/panel/panel.ts'), offscreen: join(root, 'src/offscreen/offscreen.ts') },
  format: 'esm',
  outdir: out,
});
await build({ ...shared, entryPoints: { content: join(root, 'src/content/read.ts') }, format: 'iife', outdir: out });
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`built dist/${target}`);
