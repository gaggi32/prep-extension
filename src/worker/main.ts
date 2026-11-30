// The service worker: it collects, keeps and sends. The browser may stop it at
// any time, so everything that matters is in IndexedDB (db.ts).

import type { read, ReadResult } from '../content/read';
import { FetchError, getFile } from '../core/fetch';
import {
  endingOf,
  FETCH_MESSAGES,
  looksLikeFile,
  nameFromUrl,
  newItem,
  safeName,
  type Item,
  type Problem,
} from '../core/items';
import { combine } from '../core/markdown';
import { MESSAGES, PrepError, sendFile } from '../core/protocol';
import { cleanUrl, isRisky, pastedLinks, webUrl } from '../core/urls';
import { isPanel, readRequest, type Answer, type Plan, type Preview, type Request, type Sending, type State } from '../messages';
import { Told } from '../core/told';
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
  return { at, items, prep: prep.prepState(), sending: now, scan: await scans.state(), history: await db.countHistory() };
}

/** The tab a part is being picked in. */
let picking: number | null = null;

/** The panel reads the state again. No panel is no error. */
function changed() {
  chrome.runtime.sendMessage({ type: 'changed' }).catch(() => {});
}
prep.onPrepChange(changed);

const scans = new Scans({ types, maxFile, changed, fromLink });

// ---- collecting ----------------------------------------------------------------

async function readTab(tabId: number, how: Parameters<typeof read>[0]): Promise<ReadResult> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    const [done] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (how) => (globalThis as unknown as { prepRead: typeof read }).prepRead(how),
      args: [how],
    });
    if (done?.result) return done.result as ReadResult;
  } catch {
    // Without access, or a page no extension may read.
  }
  throw new Told('The extension can’t read this page yet. Click the Prep icon in the browser’s toolbar on it, then try again. It can’t read the browser’s own pages.');
}

function fromText(result: ReadResult, title = result.title): db.Found {
  // One line for where it is from, then the text.
  const data = new Blob([combine([{ title, url: cleanUrl(result.url), text: result.text ?? '' }])], { type: 'text/markdown' });
  return { item: newItem({ kind: 'page', group: result.title, title, url: result.url, type: 'md', selected: true }), data };
}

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

async function add(found: db.Found[]): Promise<string> {
  // The same address again adds nothing.
  const known = new Set((await db.listItems()).filter((i) => i.kind === 'file' || i.kind === 'image').map((i) => i.url));
  const fresh = found.filter(({ item }) => (item.kind !== 'file' && item.kind !== 'image') || !known.has(item.url));
  await db.addItems(fresh);
  const skipped = found.length - fresh.length;
  return `${fresh.length === 1 ? '1 item' : `${fresh.length} items`} added${skipped ? `, ${skipped} already in the list` : ''}.`;
}

async function screenshot(tabId: number, windowId: number): Promise<string> {
  const tab = await chrome.tabs.get(tabId);
  let url: string;
  try {
    // What is seen must be the tab that was meant.
    if (!tab.active || tab.windowId !== windowId) throw new Error();
    url = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  } catch {
    throw new Told('The extension can’t take a picture of this page yet. Click the Prep icon in the browser’s toolbar on it, then try again.');
  }
  const data = await (await fetch(url)).blob();
  const title = tab.title ?? 'Page';
  const item = newItem({ kind: 'screenshot', group: title, title: `Screenshot of ${title}`, url: tab.url ?? '', type: 'png', selected: true });
  return add([{ item, data }]);
}

async function collectPage({ how, tabId, windowId }: Extract<Request, { type: 'collectPage' }>): Promise<string> {
  if (how === 'screenshot') return screenshot(tabId, windowId);
  if (how === 'pick') picking = tabId;
  const result = await readTab(tabId, how).finally(() => {
    if (how === 'pick') picking = null;
  });
  if (result.nothing) {
    throw new Told(
      how === 'selection' ? 'No text is selected on the page.' : how === 'pick' ? 'Nothing was picked.' : 'This page has no readable text. A screenshot may work.',
    );
  }
  if (how === 'images') {
    const found = (result.images ?? []).flatMap(({ url, label }) => {
      const at = webUrl(url);
      if (!at) return [];
      const ending = endingOf(at);
      const title = label || nameFromUrl(at) || 'Picture';
      // Without a known ending, its answer says what it is.
      const type = ['png', 'jpg', 'jpeg'].includes(ending) ? ending : '';
      return [{ item: newItem({ kind: 'image', group: result.title, title, url: at.href, type }) }];
    });
    if (found.length === 0) throw new Told('No pictures were found on this page.');
    return add(found);
  }
  if (how === 'files') {
    const found = (result.links ?? []).flatMap(({ url, label, section }) => {
      const at = webUrl(url);
      return at && looksLikeFile(at, types()) ? [fromLink(at, label, section || result.title)] : [];
    });
    if (found.length === 0) {
      throw new Told('No links to files were found on this page. Some sites don’t show in a link that it is a file: paste such a link instead.');
    }
    return add(found);
  }
  const extra = how === 'selection' ? ' (selection)' : how === 'pick' ? ' (part)' : '';
  return add([fromText(result, `${result.title}${extra}`)]);
}

/** Esc was pressed in the panel, or its button: the page doesn't hear those. */
async function stopPick() {
  if (picking === null) return;
  await chrome.scripting
    .executeScript({
      target: { tabId: picking },
      func: () => (globalThis as { prepStopPick?: () => void }).prepStopPick?.(),
    })
    .catch(() => {});
}

async function collectTabs(tabIds: number[], files: boolean): Promise<string> {
  const found: db.Found[] = [];
  let unread = 0;
  for (const tabId of tabIds) {
    const result = await readTab(tabId, 'page').catch(() => null);
    if (result?.text) found.push(fromText(result));
    else if (!result) unread++;
    if (!result || !files) continue;
    const { links = [], title } = await readTab(tabId, 'files').catch(() => ({ links: [], title: '' }));
    for (const { url, label, section } of links) {
      const at = webUrl(url);
      if (at && looksLikeFile(at, types())) found.push(fromLink(at, label, section || title));
    }
  }
  if (found.length === 0) throw new Told('None of these tabs could be read.');
  const text = await add(found);
  return unread ? `${text} ${unread} could not be read.` : text;
}

async function collectLinks(text: string): Promise<string> {
  const { urls, wrong, cut } = pastedLinks(text);
  if (urls.length === 0) throw new Told('There is no web address in this text. They start with https:// or http://.');
  const added = await add(urls.map((url) => fromLink(url, '', 'Pasted links')));
  return [added, wrong ? `${wrong} without a web address.` : '', cut ? 'Only the first 200 were added.' : ''].filter(Boolean).join(' ');
}

async function combineItems(ids: string[], title: string): Promise<string> {
  const items = (await db.listItems()).filter((i) => ids.includes(i.id) && i.kind === 'page' && i.type === 'md' && i.stored);
  if (items.length < 2) throw new Told('Select at least two pages that weren’t sent yet.');
  const parts: string[] = [];
  for (const item of items) {
    const data = await db.getBlob(item.id);
    if (!data) throw new Told(FETCH_MESSAGES.lost);
    parts.push((await data.text()).trim());
  }
  const name = title.trim() || items[0]!.group;
  // Each has its own title and link already.
  const heading = `# ${name.replace(/[\\`*_[\]<>|$#\r\n]/g, ' ').trim()}\n\n${parts.length} pages`;
  const data = new Blob([`${[heading, ...parts].join('\n\n---\n\n')}\n`], { type: 'text/markdown' });
  if (data.size > maxFile()) throw new Told('Together they are too large for Prep. Combine fewer.');
  const item = newItem({ kind: 'page', group: 'Combined pages', title: name, url: items[0]!.url, type: 'md', selected: true });
  await db.addItems([{ item, data }]);
  // They stay in the list, but aren't sent twice.
  await db.changeItems(items.map((i) => i.id), { selected: false });
  return `${parts.length} pages combined into ${item.name}.`;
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
  // A name the user gave stays, with the right ending.
  const renamed = item.name !== newItem({ ...item, name: nameFromUrl(url) || item.title }).name;
  const name = safeName(renamed || item.kind === 'image' ? item.name.replace(/\.[a-z0-9]{1,5}$/i, '') : got.name, got.type);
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

/** Once a download is on the disk: the browser answers when it only begins. */
async function saved(id: number): Promise<void> {
  // Asked again and again, so that no event is missed. Each call keeps the worker running.
  for (let tries = 0; tries < 600; tries++) {
    const [found] = await chrome.downloads.search({ id });
    if (found?.state === 'complete') return;
    if (!found || found.state === 'interrupted') throw new FetchError('not_saved');
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new FetchError('not_saved');
}

/** Into the Downloads folder, for when Prep isn't connected. */
async function save(ids: string[]): Promise<string> {
  if (!chrome.downloads) throw new Told('Allow downloads first.');
  const wanted = (await db.listItems()).filter((i) => ids.includes(i.id) && i.status !== 'unsupported' && i.status !== 'sent');
  let done = 0;
  for (const { id } of wanted) {
    try {
      const { item, data } = await contentOf(id);
      // A worker has no URL.createObjectURL.
      const url = `data:application/octet-stream;base64,${toBase64(new Uint8Array(await data.arrayBuffer()))}`;
      await saved(await chrome.downloads.download({ url, filename: `Prep/${item.name}`, conflictAction: 'uniquify', saveAs: false }));
      done++;
    } catch (err) {
      await db.changeItems([id], { status: 'failed', problem: err instanceof FetchError ? err.problem : 'not_saved' });
    }
    changed();
  }
  const failed = wanted.length - done;
  return `${done} saved to Downloads/Prep${failed ? `, ${failed} failed` : ''}. Drop them on New pack in Prep.`;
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

async function handle(request: Request): Promise<{ text?: string; preview?: Preview; plan?: Plan }> {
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
      if (sending || scans.isRunning) throw new Told('Wait until the scan and everything being sent are done.');
      // After the answer.
      setTimeout(() => chrome.runtime.reload(), 300);
      return { text: 'Reloading. Click the Prep icon to open this panel again.' };
    case 'collectPage':
      return { text: await collectPage(request) };
    case 'stopPick':
      await stopPick();
      return {};
    case 'collectTabs':
      return { text: await collectTabs(request.tabIds, request.files) };
    case 'collectLinks':
      return { text: await collectLinks(request.text) };
    case 'select':
      await db.changeItems(request.ids, { selected: request.selected });
      return {};
    case 'rename': {
      const item = await db.getItem(request.id);
      if (item && item.status !== 'sent') await db.changeItems([item.id], { name: safeName(request.name, item.type) });
      return {};
    }
    case 'remove':
      if (sending) throw new Told('Wait until everything is sent, or cancel it.');
      await db.removeItems(request.ids);
      return {};
    case 'combine':
      return { text: await combineItems(request.ids, request.title) };
    case 'preview':
      return { preview: await preview(request.id) };
    case 'send':
      return { text: await send(request.ids) };
    case 'cancelSending':
      sending?.stop.abort();
      return {};
    case 'save':
      return { text: await save(request.ids) };
    case 'scanPlan': {
      const { url, links } = await readTab(request.tabId, 'files');
      return { plan: scans.plan(url, links ?? []) };
    }
    case 'scanStart':
      return { text: await scans.start(request) };
    case 'scanResume':
      return { text: await scans.resume() };
    case 'scanCheck':
      return { text: await scans.check() };
    case 'scanPause':
      scans.halt('pause');
      return {};
    case 'scanStop':
      await scans.stop();
      return {};
    case 'clearHistory':
      await scans.clear();
      return { text: 'The scan history was deleted.' };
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

const restored = Promise.all([prep.restore(), scans.restore()]).catch(() => {});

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
