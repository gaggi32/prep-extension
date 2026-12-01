// The service worker: it collects, keeps and sends. The browser may stop it at
// any time, so everything that matters is in IndexedDB (db.ts).

import type { read, ReadResult } from '../content/read';
import type { Question } from '../core/ask';
import { FetchError, getFile } from '../core/fetch';
import {
  endingOf,
  looksLikeFile,
  nameFromUrl,
  newItem,
  safeName,
  type Item,
  type Problem,
} from '../core/items';
import { combine } from '../core/markdown';
import { MESSAGES, PrepError, sendFile } from '../core/protocol';
import { cleanUrl, isRisky, pageKey, webUrl } from '../core/urls';
import { isPanel, readRequest, type Answer, type Preview, type Request, type Sending, type State } from '../messages';
import { Told } from '../core/told';
import { begin, parse, wait } from './browser';
import { Chat } from './chat';
import * as db from './db';
import { deps } from './net';
import * as prep from './prep';
import { Scans } from './scan';

/** Until Prep has said what it takes. It is asked before anything is sent. */
const TYPES_UNTIL_THEN = ['pdf', 'png', 'jpg', 'jpeg', 'txt', 'md', 'docx', 'pptx'];
const types = () => prep.prepState().hello?.types ?? TYPES_UNTIL_THEN;
const maxFile = () => prep.prepState().hello?.limits.file ?? 100 * 1024 * 1024;

type Job = Sending & { stop: AbortController };
let sending: Job | null = null;

async function state(): Promise<State> {
  // Before the list is read: reads go in the order they were begun. The sum
  // also goes on rising when the worker is started again.
  const at = performance.timeOrigin + performance.now();
  const items = await db.listItems();
  const now = sending && { now: sending.now, all: sending.all, done: sending.done };
  return { at, items, prep: prep.prepState(), sending: now, scan: scans.state(), chat: chat.state };
}

/** The panel reads the state again. No panel is no error. */
function changed() {
  chrome.runtime.sendMessage({ type: 'changed' }).catch(() => {});
}
prep.onPrepChange(changed);

/** Between two looks for the answer. They also keep the worker running. */
const LOOK_MS = 700;

async function askClaude(question: Question, signal: AbortSignal): Promise<unknown> {
  const { connection, hello } = await prep.connectPaired();
  if (!hello.features.includes('find')) throw new Told('This needs a newer Prep. Update it first: Settings → System.');
  const { ask } = await connection.ask('ask', { question });
  if (typeof ask !== 'string') throw new PrepError('bad_message');
  for (;;) {
    if (signal.aborted) {
      await connection.ask('stopAsk', { ask }).catch(() => {});
      throw new PrepError('cancelled');
    }
    await new Promise((done) => setTimeout(done, LOOK_MS));
    const { reply } = await connection.ask('answer', { ask });
    if (reply !== null && reply !== undefined && !signal.aborted) return reply;
  }
}

const scans: Scans = new Scans({
  net: deps,
  parse,
  wait,
  begin,
  noAccess: 'The extension has no access to this site. Allow all websites above, then try again.',
  types,
  maxFile,
  changed,
  fromLink,
  done: (id) => chat.searchDone(id),
});
const chat: Chat = new Chat({
  claude: askClaude,
  failed: (err) => {
    if (err instanceof PrepError && err.code === 'not_paired') prep.notPaired();
  },
  noPlace: 'Open the website in a tab first, then ask again.',
  missed: () => scans.missed,
  covers: (start) => scans.covers(start),
  isSearching: () => scans.isRunning,
  search: (start, whole, find, before) => scans.start(start, whole, find, before),
  changed,
});

// ---- collecting ----------------------------------------------------------------

async function readTab(tabId: number): Promise<ReadResult> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    const [done] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => (globalThis as unknown as { prepRead: typeof read }).prepRead(),
    });
    if (done?.result) return done.result as ReadResult;
  } catch {
    // Without access, or a page no extension may read.
  }
  throw new Told('The extension can’t read this page. Open a website: it can’t read the browser’s own pages.');
}

function fromText(result: ReadResult, selected: boolean): db.Found {
  const { title } = result;
  // One line for where it is from, then the text.
  const data = new Blob([combine([{ title, url: cleanUrl(result.url), text: result.text }])], { type: 'text/markdown' });
  return { item: newItem({ kind: 'page', group: title, title, url: result.url, type: 'md', selected }), data };
}

const filesOf = (result: ReadResult) =>
  result.links.flatMap(({ url, label, section }) => {
    const at = webUrl(url);
    return at && looksLikeFile(at, types()) ? [fromLink(at, label, section || result.title)] : [];
  });

function fromLink(url: URL, label: string, group: string): db.Found {
  const ending = endingOf(url);
  const type = types().includes(ending) ? ending : '';
  const title = label || nameFromUrl(url) || url.hostname;
  const problem: Problem | null = isRisky(url, label)
    ? 'risky'
    : !type && looksLikeFile(url, types())
      ? 'unsupported_type'
      : null;
  const item = newItem({ kind: 'file', group, title, name: nameFromUrl(url) || title, url: url.href, type });
  return { item: problem ? { ...item, status: 'unsupported', problem } : item };
}

/** The pages, chosen, and the files they link to, which are not. */
async function addTabs(tabIds: number[]): Promise<string> {
  const results: ReadResult[] = [];
  let last: unknown = null;
  for (const tabId of tabIds) {
    await readTab(tabId).then(
      (result) => results.push(result),
      (err: unknown) => (last = err),
    );
  }
  if (results.length === 0) throw last ?? new Told('There is no page to add.');
  const listed = await db.listItems();
  const keyOf = (url: string) => pageKey(new URL(url));
  const isWeb = (i: Item) => webUrl(i.url) !== null;
  // A page as it is now replaces how it was, unless that is in Prep already.
  const pages = results.filter((r) => r.text).map((r) => fromText(r, true));
  const anew = new Set(pages.map(({ item }) => keyOf(item.url)));
  const old = listed.filter((i) => i.kind === 'page' && !i.made && !i.search && i.status !== 'sent' && isWeb(i) && anew.has(keyOf(i.url)));
  // What a search left out can still be added here.
  const seen = new Set(listed.filter((i) => i.kind !== 'page' && !i.place && isWeb(i)).map((i) => keyOf(i.url)));
  const files = results.flatMap(filesOf).filter(({ item }) => {
    const key = keyOf(item.url);
    return !seen.has(key) && seen.add(key);
  });
  if (pages.length + files.length === 0) throw new Told('Nothing new to read or download was found there.');
  await db.removeItems(old.map((i) => i.id));
  await db.addItems([...pages, ...files]);
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const unread = tabIds.length - results.length;
  // These aren't listed, so it has to be said.
  const unusable = files.filter(({ item }) => item.status === 'unsupported').length;
  const usable = files.length - unusable;
  return [
    `${count(pages.length, 'page')} added${usable ? `, and ${count(usable, 'linked file')} to choose from` : ''}.`,
    unusable ? `${count(unusable, 'linked file')} can’t be used.` : '',
    unread ? `${count(unread, 'tab')} could not be read.` : '',
  ].filter(Boolean).join(' ');
}

/** What a search found is only left out, and no later choice brings it back. */
async function remove(ids: string[]) {
  const items = (await db.listItems()).filter((i) => ids.includes(i.id));
  const isFound = (i: Item) => i.search !== undefined && i.status !== 'sent';
  await db.changeItems(items.filter(isFound).map((i) => i.id), { place: 'found', out: true, selected: false });
  await db.removeItems(items.filter((i) => !isFound(i)).map((i) => i.id));
  // Without its document, a page is in none.
  if (!items.some((i) => i.made)) return;
  const all = await db.listItems();
  if (!all.some((i) => i.made)) await db.changeItems(all.filter((i) => i.place === 'used').map((i) => i.id), { place: 'found' });
}

// ---- getting and sending -----------------------------------------------------------

/** Its content; fetched, checked and kept if it isn't here yet. */
async function contentOf(id: string, signal?: AbortSignal): Promise<{ item: Item; data: Blob }> {
  const item = await db.getItem(id);
  if (!item) throw new FetchError('lost');
  const kept = item.stored ? await db.getBlob(id) : undefined;
  if (kept) return { item, data: kept };
  const url = item.kind === 'file' || item.kind === 'image' ? webUrl(item.url) : null;
  if (!url) throw new FetchError('lost');
  if (item.problem === 'risky') throw new FetchError('risky');
  const got = await getFile(url, deps, {
    types: item.kind === 'image' ? ['png', 'jpg', 'jpeg'] : types(),
    max: maxFile(),
    // Redirects stay on the site the user chose the link on.
    allowed: (to) => to.origin === url.origin,
    ...(signal ? { signal } : {}),
  });
  // A picture's description says more than its file's name.
  const name = safeName(item.kind === 'image' ? item.name.replace(/\.[a-z0-9]{1,5}$/i, '') : got.name, got.type);
  const changes = { name, type: got.type, size: got.data.size, stored: true };
  await db.changeItems([id], changes, got.data);
  return { item: { ...item, ...changes }, data: got.data };
}

async function sendOne(id: string, job: Job) {
  try {
    const { item, data } = await contentOf(id, job.stop.signal);
    if (job.stop.signal.aborted) throw new FetchError('cancelled');
    const { connection, hello } = await prep.connectPaired();
    const file = {
      transfer: item.transfer,
      name: item.name,
      kind: item.type,
      data,
      source: { title: item.title, url: cleanUrl(item.url) },
    };
    const onProgress = (sent: number) => {
      job.now[id] = sent;
      changed();
    };
    await sendFile(connection, hello, file, onProgress, job.stop.signal);
    // Its address isn't needed any more; what is kept has no secrets.
    await db.changeItems([id], { status: 'sent', selected: false, stored: false, url: cleanUrl(item.url) });
    await db.changeItems([id], { problem: undefined } as Partial<Item>);
    await db.forgetContent(id);
  } catch (err) {
    const problem: Problem = err instanceof FetchError ? err.problem : err instanceof PrepError ? err.code : 'internal';
    if (problem === 'not_paired') prep.notPaired();
    // One that was cancelled is as it was before. After bad_hash and
    // cancelled, Prep has deleted what came, and begins anew.
    await db.changeItems([id], problem === 'cancelled' ? { status: 'new' } : { status: 'failed', problem });
  }
}

async function send(ids: string[]): Promise<string> {
  if (sending) throw new Told('Something is being sent already.');
  const job: Job = { now: {}, all: 0, done: 0, stop: new AbortController() };
  sending = job;
  try {
    // First the connection: without it, nothing is fetched in vain.
    const { hello } = await prep.connectPaired();
    const wanted = (await db.listItems()).filter((i) => ids.includes(i.id) && i.status !== 'sent' && i.status !== 'unsupported');
    const queue = wanted.map((i) => i.id);
    job.all = queue.length;
    changed();
    const worker = async () => {
      for (let id = queue.shift(); id && !job.stop.signal.aborted; id = queue.shift()) {
        job.now[id] = 0;
        changed();
        await sendOne(id, job);
        delete job.now[id];
        job.done++;
        changed();
      }
    };
    // Few at once: each is a request to the site too.
    await Promise.all(Array.from({ length: Math.min(2, Math.max(1, hello.limits.open)) }, worker));
    const after = (await db.listItems()).filter((i) => wanted.some((w) => w.id === i.id));
    const count = (status: Item['status']) => after.filter((i) => i.status === status).length;
    if (job.stop.signal.aborted) return `Cancelled. ${count('sent')} of ${job.all} were sent.`;
    return count('failed') ? `${count('sent')} of ${job.all} sent, ${count('failed')} failed.` : `${count('sent')} sent to Prep.`;
  } finally {
    sending = null;
    changed();
  }
}

function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(''));
}

const PREVIEW_CHARS = 20_000;

async function preview(id: string): Promise<Preview> {
  const item = await db.getItem(id);
  const data = item?.stored ? await db.getBlob(id) : undefined;
  if (!item || !data) return { kind: 'none', why: item?.status === 'sent' ? 'It is in Prep now: look at it there.' : 'It is only downloaded when you send it.' };
  if (item.type === 'md' || item.type === 'txt') {
    const text = await data.slice(0, PREVIEW_CHARS * 4).text();
    return { kind: 'text', text: text.slice(0, PREVIEW_CHARS), cut: text.length > PREVIEW_CHARS || data.size > PREVIEW_CHARS * 4 };
  }
  if (['png', 'jpg', 'jpeg'].includes(item.type) && data.size < 20 * 1024 * 1024) {
    const type = item.type === 'png' ? 'image/png' : 'image/jpeg';
    return { kind: 'image', url: `data:${type};base64,${toBase64(new Uint8Array(await data.arrayBuffer()))}` };
  }
  return { kind: 'none', why: 'There is no preview for this type of file.' };
}

// ---- what the panel asks ---------------------------------------------------------------

async function handle(request: Request): Promise<{ text?: string; preview?: Preview }> {
  switch (request.type) {
    case 'state':
      return {};
    case 'check':
      await prep.connect(request.start);
      return {};
    case 'pair':
      await prep.pair();
      await prep.test();
      return { text: 'Connected to Prep. The test file arrived.' };
    case 'test':
      await prep.test();
      return { text: 'The connection works: the test file arrived.' };
    case 'reload':
      if (sending || scans.isRunning) throw new Told('Wait until the search and everything being sent are done.');
      // After the answer.
      setTimeout(() => chrome.runtime.reload(), 300);
      return { text: 'Reloading. Click the Prep icon to open this panel again.' };
    case 'addTabs':
      return { text: await addTabs(request.tabIds) };
    case 'select':
      await db.changeItems(request.ids, { selected: request.selected });
      return {};
    case 'remove':
      if (sending) throw new Told('Wait until everything is sent, or cancel it.');
      await remove(request.ids);
      return {};
    case 'preview':
      return { preview: await preview(request.id) };
    case 'send':
      return { text: await send(request.ids) };
    case 'cancelSending':
      sending?.stop.abort();
      return {};
    case 'scanResume':
      await scans.resume();
      return {};
    case 'scanPause':
      scans.halt('pause');
      return {};
    case 'scanStop':
      await scans.stop();
      return {};
    case 'ask': {
      const tab = request.tabId === null ? null : await chrome.tabs.get(request.tabId).catch(() => null);
      await chat.ask(request.text, scans.place(tab?.url ?? ''));
      return {};
    }
    case 'goOn':
      await chat.goOn();
      return {};
    case 'stopAsk':
      chat.stop();
      return {};
    case 'clear':
      if (sending) throw new Told('Wait until everything is sent, or cancel it.');
      await scans.clear();
      await chat.clear();
      await db.removeItems((await db.listItems()).map((i) => i.id));
      return { text: 'Everything here was removed. What is in Prep stays there.' };
    case 'showInPrep': {
      const { connection } = await prep.connectPaired();
      await connection.ask('show');
      return {};
    }
  }
}

async function answer(request: Request): Promise<Answer> {
  try {
    const done = await handle(request);
    return { ok: true, state: await state(), ...done };
  } catch (err) {
    // Only our own texts: others could have an address or a page's words in them.
    const text = err instanceof Told || err instanceof PrepError ? err.message : MESSAGES.internal.replace(' in Prep', '');
    return { ok: false, state: await state().catch(() => undefined), text } as Answer;
  }
}

const restored = Promise.all([prep.restore(), scans.restore(), chat.restore()]).catch(() => {});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!isPanel(sender, chrome.runtime.id, chrome.runtime.getURL('panel.html'))) return false;
  const request = readRequest(message);
  if (!request) return false;
  void restored.then(() => answer(request)).then(reply);
  // The answer comes later.
  return true;
});

// Not openPanelOnActionClick: its click gives no access to the page (docs).
chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

/** For a browser without a side panel: one small window, which is told which tab was meant. */
async function openWindow(tab: chrome.tabs.Tab) {
  await chrome.storage.session.set({ meant: { tabId: tab.id, windowId: tab.windowId } });
  const { panelWindow } = await chrome.storage.session.get('panelWindow');
  try {
    if (typeof panelWindow !== 'number') throw new Error();
    await chrome.windows.update(panelWindow, { focused: true });
  } catch {
    const made = await chrome.windows.create({ url: 'panel.html?window', type: 'popup', width: 420, height: 800 });
    await chrome.storage.session.set({ panelWindow: made?.id });
  }
}

chrome.action.onClicked.addListener((tab) => {
  // Right in the click: the browser wants that.
  const opened = chrome.sidePanel?.open
    ? chrome.sidePanel.open({ windowId: tab.windowId })
    : Promise.reject(new Error('no side panel'));
  opened.catch(() => openWindow(tab)).catch(() => {});
  // A panel that is open already can now read this page.
  changed();
});
