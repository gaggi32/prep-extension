// The connection to Prep: opened when it is needed, shared by all transfers.

import { Connection, isNewer, PrepError, sendFile, type Hello, type Port } from '../core/protocol';
import type { PrepState } from '../messages';

/** Set when the extension is built: development has a host of its own. */
declare const PREP_HOST: string;

const SECRET = 'pairing';
const LAST = 'prepHello';

let current: { connection: Connection; hello: Hello } | null = null;
let connecting: Promise<{ connection: Connection; hello: Hello }> | null = null;
let state: PrepState = { state: 'unknown' };
let changed: () => void = () => {};

/** An open connection keeps the worker and the helper running, so it ends when it isn't used. */
const IDLE_MS = 60_000;

function closeWhenIdle(connection: Connection) {
  const timer = setInterval(() => {
    if (!connection.isOpen) return clearInterval(timer);
    if (connection.idleMs < IDLE_MS) return;
    clearInterval(timer);
    if (current?.connection === connection) current = null;
    connection.close();
    // It is approved all the same, or still isn't.
    if (state.state === 'connected') set({ state: 'unknown' });
  }, 10_000);
}

export const prepState = () => state;
export function onPrepChange(cb: () => void) {
  changed = cb;
}

function set(next: PrepState) {
  // What Prep takes is still good to know while it is closed.
  state = { ...(state.hello ? { hello: state.hello } : {}), ...(state.update ? { update: state.update } : {}), ...next };
  changed();
}

/** What Prep took the last time, after the worker was started again. */
export async function restore() {
  const kept = (await chrome.storage.local.get(LAST))[LAST] as PrepState['hello'];
  if (kept && !state.hello) state = { ...state, hello: kept };
}

function port(): Port {
  const native = chrome.runtime.connectNative(PREP_HOST);
  return {
    postMessage: (message) => native.postMessage(message),
    disconnect: () => native.disconnect(),
    onMessage: (cb) => native.onMessage.addListener(cb),
    onDisconnect: (cb) => native.onDisconnect.addListener(() => cb(chrome.runtime.lastError?.message)),
  };
}

async function open(start: boolean) {
  set({ state: 'connecting' });
  const connection = new Connection(port(), () => {
    if (current?.connection !== connection) return;
    current = null;
    set({ state: 'unknown' });
  });
  try {
    const secret = (await chrome.storage.local.get(SECRET))[SECRET] as string | undefined;
    const hello = await connection.hello(chrome.runtime.getManifest().version, secret, start);
    current = { connection, hello };
    closeWhenIdle(connection);
    const { app, limits, types } = hello;
    await chrome.storage.local.set({ [LAST]: { app, limits, types } });
    const own = chrome.runtime.getManifest();
    // Only one that was loaded from a folder. A store updates its own, and
    // gives them an update_url.
    const update = !own.update_url && hello.installed && isNewer(hello.installed, own.version) ? hello.installed : null;
    const known = { hello: { app, limits, types }, ...(update ? { update } : {}) };
    set({ state: hello.paired ? 'connected' : 'not_paired', ...known });
    return current;
  } catch (err) {
    connection.close();
    set({ state: 'problem', problem: err instanceof PrepError ? err.code : 'internal' });
    throw err;
  }
}

/** The open connection, or a new one. `start`: Prep may be started for it. */
export async function connect(start: boolean) {
  if (current?.connection.isOpen) return current;
  if (connecting) {
    const shared = await connecting.catch(() => null);
    // That one may not have been allowed to start Prep.
    if (shared || !start) return shared ?? Promise.reject(new PrepError(state.problem ?? 'internal'));
  }
  connecting = open(start);
  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}

/** The same, for sending: it has to be approved. */
export async function connectPaired() {
  const prep = await connect(true);
  if (!prep.hello.paired) throw new PrepError('not_paired');
  return prep;
}

export async function pair() {
  const prep = await connect(true);
  if (prep.hello.paired) return;
  const secret = await prep.connection.pair();
  await chrome.storage.local.set({ [SECRET]: secret });
  prep.hello.paired = true;
  set({ state: 'connected' });
}

/** Prep counts as connected only once this file has arrived. */
export async function test() {
  const { connection, hello } = await connectPaired();
  await sendFile(connection, hello, {
    transfer: crypto.randomUUID(),
    name: 'Test.txt',
    kind: 'txt',
    data: new Blob(['This is an invented test file. Prep deletes it.\n']),
    source: { title: 'Test', url: '' },
    test: true,
  });
}

/** Prep says it doesn't know this browser any more. */
export function notPaired() {
  if (current) current.hello.paired = false;
  set({ state: 'not_paired' });
}
