// npm run test:native: needs Docker and Prep's repo beside this one (or its
// place in PREP_REPO). Only the files named here get into the container, and
// it runs without a network.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = import.meta.dirname;
const root = path.join(here, '../..');
const bridge = path.join(process.env.PREP_REPO ?? path.join(root, '../prep'), 'src-tauri/bridge');
const IMAGE = 'prep-extension-native-test';

const docker = (...args) => spawnSync('docker', args, { stdio: 'inherit' }).status ?? 1;

const context = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-native-'));
let status = 1;
try {
  for (const name of ['Cargo.toml', 'Cargo.lock', 'src', 'examples']) {
    fs.cpSync(path.join(bridge, name), path.join(context, 'bridge', name), { recursive: true });
  }
  for (const name of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(root, name), path.join(context, name));
  for (const name of ['Dockerfile', 'inside.mjs']) fs.copyFileSync(path.join(here, name), path.join(context, name));
  status = docker('build', '--quiet', '--tag', IMAGE, context);
  // --init: ends what the browser and the helper leave behind.
  if (status === 0) status = docker('run', '--rm', '--init', '--network', 'none', '--shm-size', '1g', IMAGE);
} finally {
  fs.rmSync(context, { recursive: true, force: true });
}
process.exit(status);
