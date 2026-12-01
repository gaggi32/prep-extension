// The side panel: a chat. The user says what they need, sees how far the
// search is and what came of it, and adds that to Prep. It asks the worker
// for everything.

import { canChoose } from '../core/ask';
import { FETCH_MESSAGES, totals, type Item } from '../core/items';
import { isCode, MESSAGES } from '../core/protocol';
import { webUrl } from '../core/urls';
import type { Answer, Preview, Request, Said, State } from '../messages';
import { el, fill, formatSize } from './dom';

let state: State = {
  at: 0,
  items: [],
  prep: { state: 'unknown' },
  sending: null,
  scan: null,
  chat: { said: [], asking: false, progress: null, canGoOn: false },
};
/** A request that changes something is going on. */
let busy = false;
/** The browser lets the extension read websites. The user can switch that off there. */
let hasAccess = true;
const WEBSITES = { origins: ['http://*/*', 'https://*/*'] };

const byId = (id: string) => document.getElementById(id)!;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const dialog = byId('dialog') as HTMLDialogElement;
const box = byId('text') as HTMLTextAreaElement;

function say(text: string, isProblem = false) {
  const note = byId('message');
  note.className = isProblem ? 'note note--err' : 'note';
  note.hidden = !text;
  note.textContent = text;
  if (text) note.scrollIntoView({ block: 'nearest' });
}

async function ask(request: Request): Promise<Answer> {
  let answer: Answer | undefined;
  try {
    answer = (await chrome.runtime.sendMessage(request)) as Answer | undefined;
  } catch {
    // The worker was just stopped: it starts again with the next request.
  }
  // An older one would bring back what was just changed.
  if (answer?.state && answer.state.at >= state.at) {
    state = answer.state;
    draw();
  }
  return answer ?? { ok: false, text: 'The extension was interrupted. Try again.' };
}

/** A request with its result shown. Sending goes on beside others. */
async function run(request: Request, before = ''): Promise<Answer> {
  const blocks = request.type !== 'send';
  if (blocks) busy = true;
  say(before);
  draw();
  const answer = await ask(request);
  if (blocks) busy = false;
  say(answer.text ?? '', !answer.ok);
  draw();
  return answer;
}

/** What isn't kept must not look selected. */
async function choose(id: string, selected: boolean) {
  const answer = await ask({ type: 'select', ids: [id], selected });
  if (answer.ok) return;
  say(answer.text, true);
  draw();
}

/** `key` keeps the focus when it is drawn again. */
function button(text: string, onclick: () => void, kind = 'btn btn--small', more: { disabled?: boolean; label?: string; key?: string } = {}) {
  return el('button', {
    type: 'button',
    className: kind,
    textContent: text,
    disabled: more.disabled ?? false,
    onclick,
    aria: more.label ? { label: more.label } : {},
    data: { key: more.key ?? text },
  });
}

function show(title: string, ...parts: (Node | false)[]) {
  fill(dialog, el('h2', {}, title), ...parts);
  if (!dialog.open) dialog.showModal();
}

/** Only when it is another one, or a screen reader says it again at each step. */
function setText(id: string, text: string) {
  if (byId(id).textContent !== text) byId(id).textContent = text;
}

// ---- connection and access ------------------------------------------------------------

function drawSetup() {
  const { prep } = state;
  const texts: Record<typeof prep.state, string> = {
    unknown: prep.hello ? 'Ready' : 'Not connected',
    connecting: 'Connecting…',
    connected: 'Connected',
    not_paired: 'Not connected',
    problem: 'Not connected',
  };
  setText('prep-status', texts[prep.state]);
  byId('prep-status').dataset.state = prep.state;

  // One thing at a time, the first that is needed.
  const needs = (text: string, label: string, onclick: () => void) => [el('p', {}, text), button(label, onclick, 'btn btn--main', { disabled: busy })];
  const isRunning = state.sending !== null || state.scan?.state === 'running' || state.chat.asking;
  const parts = !hasAccess
    ? needs('The browser keeps the extension from reading websites.', 'Allow all websites', () => void allowWebsites())
    : prep.state === 'not_paired'
      ? needs('Connect this browser to Prep once. Prep asks you to allow it.', 'Connect', () => void run({ type: 'pair' }, 'Click Allow in Prep.'))
      : prep.state === 'problem' && prep.problem
        ? needs(MESSAGES[prep.problem], 'Try again', () => void run({ type: 'check', start: true }, 'Looking for Prep…'))
        : prep.update !== undefined && !isRunning
          ? needs(`Version ${prep.update} is ready.`, 'Reload to update', () => void run({ type: 'reload' }))
          : [];
  byId('setup').hidden = parts.length === 0;
  fill(byId('setup'), ...parts);
}

async function lookAtAccess() {
  hasAccess = await chrome.permissions.contains(WEBSITES);
  drawSetup();
}

/** Right in the click: the browser wants that. */
async function allowWebsites() {
  const ok = await chrome.permissions.request(WEBSITES).catch(() => false);
  await lookAtAccess();
  if (!ok && !hasAccess) {
    say('Not allowed. In the browser, open the extension’s details, and under Site access choose “On all sites”.', true);
  }
}

// ---- the chat -------------------------------------------------------------------------------

const IDEAS = ['Everything for my exam, no solutions', 'Only the learning objectives', 'All exercises, without the answers'];

/** What is drawn. Messages are only added, so each one comes in once. */
let drawn: Said[] = [];

function drawSaid() {
  const { said } = state.chat;
  const list = byId('said');
  const isSame = (a: Said | undefined, b: Said | undefined) => a?.role === b?.role && a?.text === b?.text;
  // At the limit, the oldest go and the rest moves up.
  let gone = 0;
  while (gone < drawn.length && !drawn.slice(gone).every((s, i) => isSame(s, said[i]))) gone++;
  for (let i = 0; i < gone; i++) list.firstElementChild?.remove();
  const kept = drawn.length - gone;
  for (const s of said.slice(kept)) {
    const kind = s.role === 'user' ? 'user' : (s.how ?? 'assistant');
    list.append(el('p', { className: `said said--${kind}` }, s.text));
  }
  const isNew = said.length > kept;
  drawn = [...said];
  byId('welcome').hidden = said.length > 0 || state.items.length > 0;
  return isNew;
}

function drawWork() {
  const { scan, chat } = state;
  const card = byId('work');
  const bar = byId('work-bar') as HTMLProgressElement;
  const isOpen = scan !== null && ['running', 'paused', 'interrupted', 'sign_in'].includes(scan.state);
  card.hidden = !isOpen && !chat.asking && !chat.canGoOn;
  card.dataset.live = String(chat.asking || scan?.state === 'running');
  const set = (text: string, facts: string, done: number | null, all = 1) => {
    setText('work-status', text);
    byId('work-facts').textContent = facts;
    bar.hidden = !chat.asking && !isOpen;
    if (done === null) return bar.removeAttribute('value');
    bar.max = all;
    bar.value = done;
  };

  if (chat.asking) {
    const { progress } = chat;
    if (!progress) set('Thinking…', '', null);
    else if (progress.step === 'choose') set('Choosing pages and files…', 'Step 2 of 3', progress.done, progress.all);
    else set('Picking the parts that fit…', `Step 3 of 3${progress.all > 1 ? ` · ${progress.done} of ${progress.all} done` : ''}`, progress.done, progress.all);
    // A search can go on beside a question.
    return fill(byId('work-buttons'));
  }
  if (scan && isOpen) {
    const time = scan.until && new Date(scan.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const why = scan.problem && scan.state === 'paused' ? `: ${problemText(scan.problem)}` : '';
    const texts: Record<string, string> = {
      running: time ? `Waiting: the site asked for a pause. The search goes on at ${time}.` : `Searching ${new URL(scan.start).host}…`,
      paused: `Search paused${why}`,
      interrupted: 'The browser stopped the search. Click Resume to go on.',
      sign_in: 'The site asks you to sign in. Sign in there in a tab, then click Resume.',
    };
    // How many there are is only known at the end.
    const all = Math.max(1, scan.opened + scan.waiting);
    const facts = `Step 1 of 3 · ${count(scan.opened, 'page')} read · ${scan.waiting} to go · ${count(scan.files, 'file')} found`;
    set(texts[scan.state]!, facts, scan.opened, all);
    return fill(
      byId('work-buttons'),
      scan.state === 'running' ? button('Pause', () => void run({ type: 'scanPause' })) : button('Resume', () => void run({ type: 'scanResume' })),
      button('Use what was found', () => void run({ type: 'scanStop' })),
    );
  }
  set('What was found is still here. It doesn’t have to be searched again.', '', 0);
  fill(byId('work-buttons'), button('Go on', () => void run({ type: 'goOn' }), 'btn btn--main btn--small', { disabled: busy }));
}

function drawAsk() {
  const { asking } = state.chat;
  const b = byId('ask-button');
  b.textContent = asking ? '■' : '↑';
  b.ariaLabel = asking ? 'Stop' : 'Ask';
}

/** As high as its text, up to a point. */
function fit() {
  box.style.height = 'auto';
  box.style.height = `${Math.min(box.scrollHeight + 2, 140)}px`;
}

/** Only this, not `busy`: what is typed while something else goes on must not be lost. */
let isAsking = false;

async function sendText() {
  if (state.chat.asking) return void ask({ type: 'stopAsk' });
  const text = box.value.trim();
  if (!text || isAsking) return box.focus();
  isAsking = true;
  const tab = await meantTab();
  const answer = await ask({ type: 'ask', text, tabId: tab?.id ?? null }).finally(() => (isAsking = false));
  say(answer.ok ? '' : answer.text, true);
  if (answer.ok && box.value.trim() === text) box.value = '';
  fit();
}

/** Which website a search would be on. */
async function drawWhere() {
  const url = webUrl((await meantTab())?.url ?? '');
  setText('where', url ? `On ${url.host}` : 'Open a website to search it');
}

// ---- what came of it ----------------------------------------------------------------------------

const problemText = (p: NonNullable<Item['problem']>) => (isCode(p) ? MESSAGES[p] : FETCH_MESSAGES[p]);

function row(item: Item): HTMLElement {
  const sent = state.sending?.now[item.id];
  const kind = item.made ? 'Document' : item.kind === 'page' ? 'Page' : item.type ? item.type.toUpperCase() : item.kind === 'file' ? 'File' : 'Picture';
  const facts = [
    kind,
    item.size !== null && item.kind !== 'page' && formatSize(item.size),
    sent !== undefined && `adding… ${item.size ? `${Math.floor((sent / item.size) * 100)}%` : ''}`,
  ].filter(Boolean);
  const name = item.kind === 'page' ? item.title : item.name;
  const check = el('input', {
    type: 'checkbox',
    checked: item.selected,
    data: { key: `box ${item.id}` },
    aria: { label: `Select ${name}` },
    onchange: () => void choose(item.id, check.checked),
  });
  return el(
    'li',
    { className: 'item', data: { status: item.status, made: String(item.made === true) } },
    check,
    el(
      'div',
      { className: 'item__text' },
      button(name, () => void showPreview(item), 'item__name', { label: `Show ${name}`, key: `show ${item.id}` }),
      el('span', { className: 'small' }, facts.join(' · ')),
      item.problem && el('span', { className: 'item__problem' }, problemText(item.problem)),
    ),
    button('×', () => void run({ type: 'remove', ids: [item.id] }), 'remove', { label: `Remove ${name}`, key: `remove ${item.id}` }),
  );
}

/** Only what is for Prep. Sources and what was left out aren't listed: one can ask for more. */
const listed = () => state.items.filter((i) => canChoose(i) && !i.place);
const chosen = () => listed().filter((i) => i.selected);

function drawResult() {
  const all = listed().sort((a, b) => Number(b.made ?? false) - Number(a.made ?? false));
  byId('result').hidden = all.length === 0;

  const items = chosen();
  const { size } = totals(items);
  const { limits } = state.prep.hello ?? {};
  const tooLarge = limits ? items.filter((i) => (i.size ?? 0) > limits.file).length : 0;
  setText('totals', all.length > 0 ? `${items.length} of ${all.length} chosen` : '');
  fill(
    byId('list'),
    limits && items.length > limits.sources && el('p', { className: 'item__problem' }, `One pack takes ${limits.sources} files. You can choose in Prep which to use.`),
    tooLarge > 0 && limits && el('p', { className: 'item__problem' }, `${count(tooLarge, 'file is', 'files are')} too large: Prep takes ${formatSize(limits.file)} each.`),
    limits && size > limits.store - limits.used && el('p', { className: 'item__problem' }, 'There isn’t enough room in Prep.'),
    el('ul', { className: 'items' }, ...all.map(row)),
  );
}

function drawActions() {
  const { sending } = state;
  const n = chosen().length;
  const anySent = state.items.some((i) => i.status === 'sent');
  byId('send').hidden = !sending && n === 0 && !anySent;
  const bar = byId('progress') as HTMLProgressElement;
  bar.hidden = !sending;
  if (sending) {
    bar.max = Math.max(1, sending.all);
    bar.value = sending.done;
  }
  fill(
    byId('actions'),
    sending
      ? button('Cancel', () => void ask({ type: 'cancelSending' }), 'btn', { key: 'send' })
      : n > 0 &&
          button(`Add ${n} to Prep`, () => void run({ type: 'send', ids: chosen().map((i) => i.id) }, 'Adding to Prep…'), 'btn btn--main', {
            // What comes of it may still be another.
            disabled: busy || state.chat.asking,
            key: 'send',
          }),
    !sending && anySent && button('Open in Prep', () => void run({ type: 'showInPrep' }), 'btn'),
  );
}

async function showPreview(item: Item) {
  const answer = await ask({ type: 'preview', id: item.id });
  const preview: Preview = (answer.ok && answer.preview) || { kind: 'none', why: 'It could not be shown.' };
  show(
    item.kind === 'page' ? item.title : item.name,
    preview.kind === 'text' && el('pre', { className: 'preview', tabIndex: 0 }, preview.text),
    preview.kind === 'text' && preview.cut && el('p', {}, 'This is only the start.'),
    preview.kind === 'image' && el('img', { className: 'preview', src: preview.url, alt: item.title }),
    preview.kind === 'none' && el('p', {}, preview.why),
    el('div', { className: 'row' }, button('Close', () => dialog.close(), 'btn')),
  );
}

// ---- adding by hand ---------------------------------------------------------------------------------

/** The tab the user means. In a window of its own, this page would be the active one. */
async function meantTab(): Promise<chrome.tabs.Tab | undefined> {
  if (!location.search.includes('window')) return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  const { meant } = (await chrome.storage.session.get('meant')) as { meant?: { tabId?: number } };
  return meant?.tabId === undefined ? undefined : chrome.tabs.get(meant.tabId).catch(() => undefined);
}

/** The open tabs, with the one the user looks at chosen. */
async function addTabs() {
  const meant = await meantTab();
  // Of all windows.
  const tabs = (await chrome.tabs.query({})).filter((t) => t.id !== undefined && webUrl(t.url ?? ''));
  tabs.sort((a, b) => Number(b.id === meant?.id) - Number(a.id === meant?.id));
  const boxes = tabs.map((tab) => ({ tab, check: el('input', { type: 'checkbox', checked: tab.id === meant?.id }) }));
  const add = () => {
    const tabIds = boxes.filter(({ check }) => check.checked).map(({ tab }) => tab.id!);
    if (tabIds.length === 0) return;
    dialog.close();
    void run({ type: 'addTabs', tabIds }, 'Reading…');
  };
  show(
    'Add pages yourself',
    tabs.length === 0
      ? el('p', {}, 'No tab has a website.')
      : el('p', { className: 'small' }, 'These tabs are added whole, with the files they link to.'),
    el(
      'ul',
      { className: 'items tabs' },
      ...boxes.map(({ tab, check }) => el('li', {}, el('label', { className: 'tab' }, check, el('span', {}, tab.title || new URL(tab.url!).host)))),
    ),
    el(
      'div',
      { className: 'row' },
      button('Add pages', add, 'btn btn--main', { disabled: tabs.length === 0 }),
      button('Cancel', () => dialog.close(), 'btn'),
    ),
  );
}

// ---- more -------------------------------------------------------------------------------------------

function showMore() {
  const { prep } = state;
  const then = (request: Request, before = '') => () => {
    dialog.close();
    void run(request, before);
  };
  show(
    'More',
    el('p', {}, prep.hello ? `Prep ${prep.hello.app}, extension ${chrome.runtime.getManifest().version}` : 'To set up Prep: Settings → Browser extension.'),
    el(
      'p',
      { className: 'small' },
      'The extension can read all websites, but only does when you ask or add something. After a search, the names, sections and first lines of what was found, and the text of the pages that may fit, go through Prep to Claude, under your own account and without the addresses in them. Don’t search sites with private information. Files only go to Prep, when you add them. The developer gets nothing.',
    ),
    el(
      'div',
      { className: 'row' },
      prep.state === 'connected'
        ? button('Test connection', then({ type: 'test' }, 'Sending a small test file…'), 'btn')
        : button('Check connection', then({ type: 'check', start: true }, 'Looking for Prep…'), 'btn'),
      button('New chat', then({ type: 'clear' }), 'btn', { label: 'New chat: clear everything here' }),
      button('Close', () => dialog.close(), 'btn'),
    ),
  );
}

// ---- start ---------------------------------------------------------------------------------------------

let wasWorking = false;

function draw() {
  drawSetup();
  const isNew = drawSaid();
  drawWork();
  drawResult();
  drawActions();
  drawAsk();
  (byId('add') as HTMLButtonElement).disabled = busy;
  // Last, so that all of it is there. Not at every step: the user may read further up.
  const isWorking = !byId('work').hidden;
  const last = byId('said').lastElementChild;
  // What came of it, with the list below it. It can be longer than the panel.
  if (isNew && !isWorking && state.chat.said.at(-1)?.how === 'result') last?.scrollIntoView({ block: 'start' });
  else if (isNew || (isWorking && !wasWorking)) (isWorking ? byId('work') : last)?.scrollIntoView({ block: 'nearest' });
  wasWorking = isWorking;
}

byId('add').onclick = () => void addTabs();
byId('more').onclick = showMore;
box.oninput = fit;
(byId('ask') as HTMLFormElement).onsubmit = (e) => {
  e.preventDefault();
  void sendText();
};
box.onkeydown = (e) => {
  // Not while a character is being put together, as in Japanese, and never to stop.
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (!state.chat.asking) void sendText();
};
fill(
  byId('ideas'),
  ...IDEAS.map((idea) =>
    button(
      idea,
      () => {
        box.value = idea;
        fit();
        box.focus();
      },
      'idea',
    ),
  ),
);

chrome.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.id === chrome.runtime.id && !sender.tab && (message as { type?: unknown } | null)?.type === 'changed') void ask({ type: 'state' });
});
chrome.permissions.onAdded.addListener(() => void lookAtAccess());
chrome.permissions.onRemoved.addListener(() => void lookAtAccess());
chrome.tabs.onActivated.addListener(() => void drawWhere());
chrome.tabs.onUpdated.addListener((_, change) => {
  if (change.url) void drawWhere();
});

draw();
void lookAtAccess();
void drawWhere();
// A worker that was stopped can't say so. Asked, it starts again and knows.
setInterval(() => {
  if (state.scan?.state === 'running' || state.chat.asking) void ask({ type: 'state' });
}, 10_000);

// Without starting Prep: only looking at the panel must not.
void ask({ type: 'state' }).then(() => ask({ type: 'check', start: false }));
