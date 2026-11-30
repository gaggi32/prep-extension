// The side panel: connect, collect, choose, send. It asks the worker for
// everything, except permissions, which only a click here may ask for.

import { duplicates, FETCH_MESSAGES, grouped, isMatch, totals, type Filter, type Item } from '../core/items';
import { isCode, MESSAGES } from '../core/protocol';
import { cleanUrl, webUrl } from '../core/urls';
import { MAX_STARTS, type Answer, type Plan, type Preview, type Request, type State } from '../messages';
import { el, fill, formatSize } from './dom';

let state: State = { at: 0, items: [], prep: { state: 'unknown' }, sending: null, scan: null, history: 0 };
const filter: Filter = { search: '', kind: 'all', status: 'all', sort: 'found' };
/** A request that changes something is going on. */
let busy = false;
/** The user is picking a part of the page. */
let picking = false;

const byId = (id: string) => document.getElementById(id)!;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function say(text: string, isProblem = false) {
  const box = byId('message');
  box.className = isProblem ? 'note note--err' : 'note';
  box.hidden = !text;
  box.textContent = text;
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

/** What isn't kept must not look selected. */
async function choose(ids: string[], selected: boolean) {
  const answer = await ask({ type: 'select', ids, selected });
  if (!answer.ok) say(answer.text, true);
  if (!answer.ok) draw();
}

/** A request with its result shown. Sending goes on beside others. */
async function run(request: Request, before = '') {
  const blocks = request.type !== 'send';
  if (blocks) busy = true;
  say(before);
  draw();
  const answer = await ask(request);
  if (blocks) busy = false;
  say(answer.text ?? '', !answer.ok);
  draw();
}

// ---- permissions -----------------------------------------------------------------

/** Has to be called right in a click. `why` is shown until it is answered. */
async function allow(wanted: chrome.permissions.Permissions, why: string, denied: string): Promise<boolean> {
  // First: after any wait, the browser no longer counts it as from the click.
  const asked = chrome.permissions.request(wanted);
  say(why);
  const ok = await asked.catch(() => false);
  say(ok ? '' : denied, !ok);
  void drawSites();
  return ok;
}

/** The sites whose files still have to be downloaded. */
function sitesOf(items: Item[]): string[] {
  const urls = items.filter((i) => !i.stored && (i.kind === 'file' || i.kind === 'image')).map((i) => webUrl(i.url));
  return [...new Set(urls.filter((u) => u !== null).map((u) => `${u.protocol}//${u.hostname}/*`))];
}

async function withSites(items: Item[], more: chrome.runtime.ManifestPermission[], then: () => Promise<void>) {
  const origins = sitesOf(items);
  // Where a redirect leads is read with webRequest, before it is followed.
  const permissions = [...(origins.length ? (['webRequest'] as const) : []), ...more];
  if (permissions.length === 0) return then();
  const names = origins.map((o) => new URL(o.slice(0, -1)).hostname).join(', ');
  const why = origins.length
    ? `The browser now asks for access to ${names}. With it, the files you selected are downloaded with your sign-in there. The extension can’t read your password or cookies.`
    : 'The browser now asks whether the extension may save downloads.';
  const ok = await allow(
    { permissions: [...permissions], origins },
    why,
    'Not allowed, so nothing was sent or saved. What was collected is still here. Try again to be asked again.',
  );
  if (ok) await then();
}

async function drawSites() {
  const { origins = [] } = await chrome.permissions.getAll();
  const list = origins.map((origin) =>
    el(
      'li',
      { className: 'site' },
      el('span', {}, origin.replace(/\/\*$/, '')),
      el('button', {
        type: 'button',
        className: 'btn btn--small',
        textContent: 'Remove',
        aria: { label: `Remove access to ${origin}` },
        onclick: async () => {
          const removed = await chrome.permissions.remove({ origins: [origin] }).catch(() => false);
          say(removed ? 'Access removed.' : 'The browser did not remove it. Use its own settings for this extension.', !removed);
          void drawSites();
        },
      }),
    ),
  );
  fill(byId('sites'), ...(list.length ? list : [el('li', {}, 'None. Access is only asked for when you need it.')]));
}

// ---- connection --------------------------------------------------------------------

function drawPrep() {
  const { prep } = state;
  const texts: Record<typeof prep.state, string> = {
    unknown: prep.hello ? `Prep ${prep.hello.app}: connects when you send` : 'Not checked yet',
    connecting: 'Connecting to Prep…',
    connected: `Connected to Prep ${prep.hello?.app ?? ''}`,
    not_paired: 'Prep is there, but this browser isn’t connected to it',
    problem: prep.problem ? MESSAGES[prep.problem] : MESSAGES.internal,
  };
  const status = byId('prep-status');
  status.textContent = texts[prep.state];
  status.dataset.state = prep.state;
  const button = (text: string, onclick: () => void) =>
    el('button', { type: 'button', className: 'btn btn--small', textContent: text, disabled: busy, onclick, data: { key: text } });
  fill(
    byId('prep-buttons'),
    prep.state === 'not_paired' &&
      button('Connect', () => void run({ type: 'pair' }, 'Prep now asks whether to allow this browser. Click Allow there.')),
    (prep.state === 'problem' || prep.state === 'unknown') &&
      button('Check connection', () => void run({ type: 'check', start: true }, 'Looking for Prep, and starting it if it is closed…')),
    prep.state === 'connected' && button('Show in Prep', () => void run({ type: 'showInPrep' })),
    prep.state === 'connected' && button('Test connection', () => void run({ type: 'test' }, 'Sending a small test file…')),
    prep.update !== undefined &&
      !state.sending &&
      state.scan?.state !== 'running' &&
      button('Reload to update', () => void run({ type: 'reload' })),
  );
  byId('repair').hidden = !(prep.state === 'problem' && ['no_host', 'forbidden', 'wrong_origin', 'prep_unavailable'].includes(prep.problem ?? ''));
}

// ---- the list ----------------------------------------------------------------------

const STATUS: Record<Item['status'], string> = {
  new: 'new',
  sent: 'already sent',
  changed: 'changed',
  unsupported: 'can’t be used',
  failed: 'failed',
};
const problemText = (p: NonNullable<Item['problem']>) => (isCode(p) ? MESSAGES[p] : FETCH_MESSAGES[p]);
const canChoose = (i: Item) => i.status !== 'sent' && i.status !== 'unsupported';

function row(item: Item, isDuplicate: boolean): HTMLElement {
  const sent = state.sending?.now[item.id];
  const host = webUrl(item.url)?.host ?? '';
  const facts = [
    item.type ? item.type.toUpperCase() : 'type not known yet',
    item.size === null ? 'size not known yet' : formatSize(item.size),
    host,
  ].filter(Boolean);
  const box = el('input', {
    type: 'checkbox',
    checked: item.selected,
    disabled: !canChoose(item),
    data: { key: `box ${item.id}` },
    aria: { label: `Select ${item.name}` },
    onchange: () => void choose([item.id], box.checked),
  });
  const button = (text: string, onclick: () => void) =>
    el('button', {
      type: 'button',
      className: 'link',
      textContent: text,
      onclick,
      aria: { label: `${text}: ${item.name}` },
      data: { key: `${text} ${item.id}` },
    });
  return el(
    'li',
    { className: 'item' },
    box,
    el(
      'div',
      { className: 'item__text' },
      el('span', { className: 'item__name' }, item.name),
      item.title !== item.name && el('span', { className: 'item__facts' }, item.title),
      el('span', { className: 'item__facts', title: cleanUrl(item.url) }, facts.join(' · ')),
      el(
        'span',
        { className: 'item__facts' },
        el('span', { className: 'status', data: { status: item.status } }, STATUS[item.status]),
        isMatch(item) && el('span', { className: 'status', data: { status: 'match' } }, 'fits'),
        isDuplicate && el('span', { className: 'status', data: { status: 'duplicate' } }, 'duplicate'),
        sent !== undefined && ` sending… ${item.size ? `${Math.floor((sent / item.size) * 100)}%` : ''}`,
      ),
      item.problem && item.status !== 'sent' && el('span', { className: 'item__problem' }, problemText(item.problem)),
      el(
        'span',
        { className: 'item__buttons' },
        button('Preview', () => void showPreview(item)),
        item.status !== 'sent' && button('Rename', () => rename(item)),
        button('Remove', () => void run({ type: 'remove', ids: [item.id] })),
      ),
    ),
  );
}

function groupOf([name, items]: [string, Item[]], double: Set<string>): HTMLElement {
  const choosable = items.filter(canChoose);
  const selected = choosable.filter((i) => i.selected);
  const all = el('input', {
    type: 'checkbox',
    disabled: choosable.length === 0,
    checked: choosable.length > 0 && selected.length === choosable.length,
    indeterminate: selected.length > 0 && selected.length < choosable.length,
    data: { key: `group ${name}` },
    onchange: () => void choose(choosable.map((i) => i.id), all.checked),
  });
  return el(
    'section',
    { className: 'group', aria: { label: name } },
    el('label', { className: 'group__head' }, all, el('span', {}, name), el('span', { className: 'group__count' }, `${selected.length}/${items.length}`)),
    el('ul', { className: 'items' }, ...items.map((i) => row(i, double.has(i.id)))),
  );
}

/** "Only what fits" waits for a new scan's first result. */
const shownBy = (): Filter => ({ ...filter, matches: filter.matches === true && state.items.some((i) => i.score !== undefined) });

function drawList() {
  const groups = grouped(state.items, shownBy());
  const double = duplicates(state.items);
  byId('tools').hidden = state.items.length === 0;
  const matching = state.items.filter(isMatch).length;
  const looked = state.items.some((i) => i.score !== undefined);
  byId('matches-row').hidden = !looked;
  (byId('matches') as HTMLInputElement).checked = filter.matches === true;
  byId('matches-text').textContent = `Only what fits what you looked for (${matching} of ${state.items.length})`;
  fill(
    byId('list'),
    ...(state.items.length === 0
      ? [el('p', { className: 'empty' }, 'Nothing collected yet. Open a page and choose something above.')]
      : groups.length === 0
        ? [el('p', { className: 'empty' }, filter.matches ? 'Nothing here fits. Untick the box above to see everything that was found.' : 'Nothing fits this search.')]
        : groups.map((g) => groupOf(g, double))),
  );
}

/** Selected, also when the filter hides them: the total has to say what is sent. */
const chosen = () => state.items.filter((i) => i.selected && canChoose(i));

function drawFoot() {
  const items = chosen();
  const { count: n, size, unknown } = totals(items);
  const hidden = n - grouped(items, shownBy()).reduce((sum, [, list]) => sum + list.length, 0);
  const limits = state.prep.hello?.limits;
  const tooLarge = limits ? items.filter((i) => (i.size ?? 0) > limits.file).length : 0;
  const notes = [
    n === 0 ? 'Nothing selected.' : `${count(n, 'item')} selected, ${unknown ? 'at least ' : ''}${formatSize(size)}.`,
    hidden > 0 && `${count(hidden, 'of them is', 'of them are')} hidden by the search or filter.`,
    limits && `Prep takes ${formatSize(limits.file)} per file and ${limits.sources} files per pack.`,
    limits && n > limits.sources && 'That is more than one pack takes. Combine pages, or choose in Prep which to use.',
    tooLarge > 0 && `${count(tooLarge, 'item is', 'items are')} too large.`,
    limits && size > limits.store - limits.used && 'There is not enough room in Prep’s Web imports.',
  ];
  fill(byId('totals'), ...notes.filter((t): t is string => Boolean(t)).map((t) => el('p', {}, t)));

  const { sending } = state;
  const failed = state.items.filter((i) => i.status === 'failed');
  const pages = items.filter((i) => i.kind === 'page' && i.stored);
  const button = (text: string, main: boolean, disabled: boolean, onclick: () => void) =>
    el('button', { type: 'button', className: main ? 'btn btn--main' : 'btn', textContent: text, disabled, onclick, data: { key: text } });
  fill(
    byId('actions'),
    sending
      ? button('Cancel', false, false, () => void ask({ type: 'cancelSending' }))
      : button('Send to Prep', true, busy || n === 0, () => void sendItems(items)),
    !sending && failed.length > 0 && button(`Retry failed (${failed.length})`, false, busy, () => void sendItems(failed)),
    !sending && pages.length > 1 && button(`Combine ${pages.length} pages`, false, busy, () => combinePages(pages)),
    !sending &&
      n > 0 &&
      button('Save to Downloads', false, busy, () => {
        void withSites(items, ['downloads'], () => run({ type: 'save', ids: items.map((i) => i.id) }, 'Saving…'));
      }),
    !sending && n > 0 && button('Remove selected', false, busy, () => void run({ type: 'remove', ids: items.map((i) => i.id) })),
  );
  const bar = byId('progress') as HTMLProgressElement;
  bar.hidden = !sending;
  if (sending) {
    bar.max = Math.max(1, sending.all);
    bar.value = sending.done;
    byId('progress-text').textContent = `${sending.done} of ${sending.all} done`;
  } else byId('progress-text').textContent = '';
}

function sendItems(items: Item[]) {
  return withSites(items, [], () => run({ type: 'send', ids: items.map((i) => i.id) }, 'Sending to Prep…'));
}

const REASONS = {
  depth: 'links that are deeper than the chosen depth',
  pages: 'pages after the page limit',
  files: 'files after the first 2000',
  links: 'links after the first 2000 of a page',
};

function drawScan() {
  const { scan, history } = state;
  byId('history').textContent = `${count(history, 'entry', 'entries')}. An entry only has hashes of an address and its content. The last scan is kept too, with its addresses, so that it can go on. All of it is only on this device.`;
  byId('scan').hidden = !scan;
  if (!scan) return;
  const texts: Record<typeof scan.state, string> = {
    running: `${scan.check ? 'Checking for changes…' : 'Scanning…'}${scan.next ? ` (${scan.next} more to come)` : ''}`,
    paused: 'Paused',
    interrupted: 'The browser stopped the scan. Click Resume to go on.',
    sign_in: 'The site asks you to sign in. Sign in there in a tab, then click Resume.',
    stopped: 'Stopped. The results are incomplete.',
    done: scan.incomplete.length ? 'Done, but incomplete' : 'Done',
  };
  const status = byId('scan-status');
  const why = scan.problem && scan.state === 'paused' ? `: ${problemText(scan.problem)}` : '';
  const text = `${texts[scan.state]}${why}`;
  // Only when it is another one, or a screen reader says it again at each step.
  if (status.textContent !== text) status.textContent = text;
  const { risky, outside, failed, needsBrowser } = scan.skipped;
  const facts = [
    `${scan.scope.wholeSite ? 'The whole website' : 'A part of the website'}: ${new URL(scan.start).host}.${scan.find ? ` Looking for: ${scan.find}` : ''}`,
    `${count(scan.opened, 'page')} of at most ${scan.maxPages} opened, ${scan.waiting} waiting, ${count(scan.files, 'file')} found.`,
    risky > 0 && `${count(risky, 'link')} skipped that might change something.`,
    outside > 0 && `${count(outside, 'link')} skipped outside the scan.`,
    failed > 0 && `${count(failed, 'page')} could not be opened.`,
    needsBrowser > 0 &&
      `${count(needsBrowser, 'page only shows its', 'pages only show their')} content in a tab. Open each one and choose “This page”.`,
    scan.incomplete.length > 0 && `Left out: ${scan.incomplete.map((r) => REASONS[r]).join('; ')}.`,
    scan.check &&
      scan.state === 'done' &&
      'New and changed items are in the list. A file that is only linked can’t be checked without downloading it, so a change in one isn’t noticed. Deleted pages aren’t either.',
  ];
  fill(byId('scan-facts'), ...facts.filter((t): t is string => Boolean(t)).map((t) => el('p', {}, t)));
  const button = (text: string, request: Request) =>
    el('button', {
      type: 'button',
      className: 'btn btn--small',
      textContent: text,
      onclick: () => void run(request),
      data: { key: text },
    });
  // Also when the browser stopped it between two scans.
  const open = ['paused', 'interrupted', 'sign_in'].includes(scan.state) || (scan.state === 'done' && scan.next > 0 && !scan.live);
  fill(
    byId('scan-buttons'),
    scan.state === 'running' && button('Pause', { type: 'scanPause' }),
    open && button('Resume', { type: 'scanResume' }),
    (open || scan.state === 'running') && button('Stop', { type: 'scanStop' }),
    !open && (scan.state === 'done' || scan.state === 'stopped') && button('Check for changes', { type: 'scanCheck' }),
  );
}

function draw() {
  drawScan();
  drawPrep();
  drawList();
  drawFoot();
  for (const button of byId('collect').querySelectorAll('button')) button.disabled = busy && button.id !== 'stop-pick';
  byId('stop-pick').hidden = !picking;
}

// ---- dialogs -----------------------------------------------------------------------

/** A question with one line of text; null when it was closed. */
function askText(title: string, value: string): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = byId('dialog') as HTMLDialogElement;
    const input = el('input', { type: 'text', value, maxLength: 200, id: 'dialog-text', required: true });
    const form = el(
      'form',
      { method: 'dialog' },
      el('label', { htmlFor: 'dialog-text' }, title),
      input,
      el(
        'div',
        { className: 'row' },
        el('button', { type: 'button', className: 'btn', textContent: 'Cancel', onclick: () => dialog.close() }),
        el('button', { type: 'submit', className: 'btn btn--main', textContent: 'OK', value: 'ok' }),
      ),
    );
    fill(dialog, form);
    dialog.returnValue = '';
    dialog.onclose = () => resolve(dialog.returnValue === 'ok' ? input.value : null);
    dialog.showModal();
    input.select();
  });
}

async function rename(item: Item) {
  const ending = item.type ? `.${item.type}` : '';
  const stem = ending && item.name.endsWith(ending) ? item.name.slice(0, -ending.length) : item.name;
  const name = await askText('Name in Prep', stem);
  if (name?.trim()) await run({ type: 'rename', id: item.id, name });
}

async function combinePages(pages: Item[]) {
  const title = await askText(`Combine ${pages.length} pages into one file. Its title:`, pages[0]!.group);
  if (title !== null) await run({ type: 'combine', ids: pages.map((p) => p.id), title });
}

async function showPreview(item: Item) {
  const answer = await ask({ type: 'preview', id: item.id });
  const preview: Preview = (answer.ok && answer.preview) || { kind: 'none', why: 'It could not be shown.' };
  const dialog = byId('dialog') as HTMLDialogElement;
  dialog.onclose = null;
  fill(
    dialog,
    el('h2', {}, item.name),
    preview.kind === 'text' && el('pre', { className: 'preview', tabIndex: 0 }, preview.text),
    preview.kind === 'text' && preview.cut && el('p', {}, 'This is only the start.'),
    preview.kind === 'image' && el('img', { className: 'preview', src: preview.url, alt: item.title }),
    preview.kind === 'none' && el('p', {}, preview.why),
    el('div', { className: 'row' }, el('button', { type: 'button', className: 'btn', textContent: 'Close', onclick: () => dialog.close() })),
  );
  dialog.showModal();
}

/** The open tabs. Their titles need a permission, asked for only here. */
async function pickTabs() {
  const ok = await allow(
    { permissions: ['tabs'] },
    'The browser now asks for access to your tabs’ titles and addresses. They are only used to show you this list.',
    'Not allowed. You can still collect each page by itself: open it and click the Prep icon.',
  );
  if (!ok) return;
  // Of all windows.
  const tabs = (await chrome.tabs.query({})).filter((t) => t.id !== undefined && webUrl(t.url ?? ''));
  const dialog = byId('dialog') as HTMLDialogElement;
  dialog.onclose = null;
  const boxes = tabs.map((tab) => ({ tab, box: el('input', { type: 'checkbox' }) }));
  const all = el('input', {
    type: 'checkbox',
    onchange: () => {
      for (const { box } of boxes) box.checked = all.checked;
    },
  });
  const choice = (value: string, text: string, checked = false) => {
    const box = el('input', { type: 'radio', name: 'tabs-how', value, checked });
    return { box, row: el('label', { className: 'tab' }, box, el('span', {}, text)) };
  };
  const hows = [
    choice('page', 'Only the page shown in each tab', true),
    choice('files', 'The page, and the files it links to'),
    choice('scan', 'Scan from each tab: find more pages, files and pictures on its website…'),
  ];
  const problem = el('p', { aria: { role: 'alert' } });
  const add = async () => {
    const picked = boxes.filter(({ box }) => box.checked).map(({ tab }) => tab);
    const how = hows.find(({ box }) => box.checked)?.box.value;
    if (picked.length === 0) return void (problem.textContent = 'Choose at least one tab.');
    if (how === 'scan' && picked.length > MAX_STARTS) return void (problem.textContent = `Choose at most ${MAX_STARTS} tabs for a scan.`);
    if (how === 'scan') {
      // It asks for access itself, after it has shown what it will do.
      dialog.close();
      return showScan(picked.map((t) => new URL(t.url!)), null);
    }
    const origins = [...new Set(picked.map((t) => new URL(t.url!)).map((u) => `${u.protocol}//${u.hostname}/*`))];
    const allowed = allow(
      { origins },
      'The browser now asks for access to the sites of these tabs, to read the pages you picked.',
      'Not allowed, so these tabs weren’t read.',
    );
    dialog.close();
    if (await allowed) await run({ type: 'collectTabs', tabIds: picked.map((t) => t.id!), files: how === 'files' }, 'Reading the tabs…');
  };
  fill(
    dialog,
    el('h2', {}, 'Open tabs'),
    tabs.length > 0 && el('label', { className: 'tab' }, all, el('strong', {}, `All ${tabs.length} tabs`)),
    el(
      'ul',
      { className: 'items tabs' },
      ...boxes.map(({ tab, box }) =>
        el(
          'li',
          {},
          el(
            'label',
            { className: 'tab' },
            box,
            el('span', {}, tab.title || new URL(tab.url!).host, ' ', el('span', { className: 'item__facts' }, new URL(tab.url!).host)),
          ),
        ),
      ),
    ),
    tabs.length === 0 && el('p', {}, 'No tab has a web page.'),
    el('div', { aria: { role: 'radiogroup', label: 'What to collect' } }, el('h3', {}, 'What to collect'), ...hows.map((h) => h.row)),
    problem,
    el(
      'div',
      { className: 'row' },
      el('button', { type: 'button', className: 'btn', textContent: 'Cancel', onclick: () => dialog.close() }),
      el('button', { type: 'button', className: 'btn btn--main', textContent: 'Continue', disabled: tabs.length === 0, onclick: () => void add() }),
    ),
  );
  dialog.showModal();
}

/** A scan from the page in the tab. */
async function planScan() {
  const tab = await meantTab();
  if (tab?.id === undefined) return say('There is no page to scan.', true);
  const answer = await ask({ type: 'scanPlan', tabId: tab.id });
  if (!answer.ok || !answer.plan) return say(answer.ok ? 'This page can’t be scanned.' : answer.text, true);
  await showScan([new URL(answer.plan.start)], answer.plan);
}

/** What a scan will cover, before it starts. `plan` is there for a single start. */
async function showScan(starts: URL[], plan: Plan | null) {
  const agreedBefore = ((await chrome.storage.local.get('agreed')).agreed ?? []) as string[];
  const origins = [...new Set(starts.map((s) => s.origin))];
  const hosts = [...new Set(starts.map((s) => s.host))].join(', ');
  const isFirst = origins.some((o) => !agreedBefore.includes(o));
  const isMoodle = plan?.adapter === 'moodle';
  const [normalDepth, maxDepth] = plan?.depth ?? [2, 5];
  const [normalPages, maxPages] = plan?.pages ?? [100, 500];

  const dialog = byId('dialog') as HTMLDialogElement;
  dialog.onclose = null;
  const number = (id: string, value: number, min: number, max: number) =>
    el('input', { type: 'number', id, min: String(min), max: String(max), value: String(value), required: true });
  const depth = number('scan-depth', normalDepth, 0, maxDepth);
  const pages = number('scan-pages', normalPages, 1, maxPages);
  const find = el('input', { type: 'text', id: 'scan-find', maxLength: 500, placeholder: 'For example: learning objectives week 3 PDF' });
  const path = el('input', { type: 'text', id: 'scan-path', value: plan?.path ?? '' });
  const section = el(
    'select',
    { id: 'scan-section' },
    el('option', { value: '' }, 'All of it'),
    ...(plan?.sections ?? []).map((s) => el('option', { value: s }, s)),
  );
  const media = el('input', { type: 'checkbox', id: 'scan-media', checked: true });
  const exclude = el('textarea', { id: 'scan-exclude', rows: 2, placeholder: 'For example /archive/' });
  const agree = el('input', { type: 'checkbox', id: 'scan-agree', required: true });
  const field = (label: string, input: HTMLElement) => el('p', {}, el('label', { htmlFor: input.id }, label), input);

  // At the top of a site, its folder would be all of it.
  const atTop = plan !== null && !isMoodle && plan.path === '/';
  const only = el(
    'div',
    { hidden: atTop },
    plan && !isMoodle && field('Only pages whose address starts with this path', path),
    plan && plan.sections.length > 0 && field('Only links in this part of the page', section),
  );
  const part = el('input', { type: 'radio', name: 'scan-what', id: 'scan-part', checked: !atTop, disabled: atTop });
  const whole = el('input', { type: 'radio', name: 'scan-what', id: 'scan-whole', checked: atTop });
  // The defaults are for a course. What the user typed stays.
  let typed = false;
  for (const input of [depth, pages]) input.oninput = () => void (typed = true);
  const choose = () => {
    only.hidden = whole.checked;
    if (typed) return;
    depth.value = String(whole.checked ? maxDepth : normalDepth);
    pages.value = String(whole.checked ? Math.min(300, maxPages) : normalPages);
  };
  part.onchange = choose;
  whole.onchange = choose;
  choose();

  const go = async () => {
    // Right in the click.
    const allowed = allow(
      { permissions: ['webRequest'], origins: [...new Set(starts.map((s) => `${s.protocol}//${s.hostname}/*`))] },
      `The browser now asks for access to ${hosts}. With it, pages are opened with your sign-in there, and redirects are checked before they are followed. The extension can’t read your password or cookies.`,
      'Not allowed, so nothing was scanned.',
    );
    dialog.close();
    if (!(await allowed)) return;
    await chrome.storage.local.set({ agreed: [...new Set([...agreedBefore, ...origins])] });
    filter.matches = find.value.trim() !== '';
    await run({
      type: 'scanStart',
      starts: starts.map((s) => s.href),
      path: plan && !isMoodle ? path.value.trim() || '/' : '',
      depth: depth.valueAsNumber,
      pages: pages.valueAsNumber,
      exclude: exclude.value,
      section: section.value,
      find: find.value.trim(),
      wholeSite: whole.checked,
      media: media.checked,
    });
  };
  const partText =
    starts.length > 1
      ? 'Only the part of the website each tab is in'
      : isMoodle
        ? 'Only this Moodle course'
        : 'Only this part of the website';
  const form = el(
    'form',
    {
      onsubmit: (e: Event) => {
        e.preventDefault();
        void go();
      },
    },
    el('h2', {}, 'Scan website'),
    el(
      'p',
      {},
      starts.length === 1
        ? `It starts at ${cleanUrl(starts[0]!.href)} and only opens pages on ${hosts}, one after another.`
        : `It starts at ${starts.length} tabs and only opens pages on ${hosts}. One scan runs after another. Tabs in the same part are scanned once.`,
    ),
    field('What are you looking for? (optional)', find),
    el(
      'p',
      { className: 'item__facts' },
      'Pages whose links fit your words are opened first, and what fits is shown first. Only words are compared, without AI. The content of files isn’t searched. Use words as they appear on the website.',
    ),
    el(
      'div',
      { aria: { role: 'radiogroup', label: 'What to scan' } },
      el('label', { className: 'tab' }, part, el('span', {}, atTop ? `${partText} (not possible: this page is at the top of it)` : partText)),
      el('label', { className: 'tab' }, whole, el('span', {}, 'The whole website, with its menus (up to the limits below)')),
    ),
    only,
    isMoodle &&
      el(
        'p',
        {},
        'This looks like Moodle, so only reading pages and files are included. This was only tested with invented pages, so check the results.',
      ),
    el('label', { className: 'tab' }, media, el('span', {}, 'Also find pictures and other media. Prep can’t use video or audio, but they are listed.')),
    el(
      'details',
      {},
      el('summary', {}, 'Limits'),
      field('Leave out addresses with this text in them (one per line)', exclude),
      field(`Depth: how many links away from the start (at most ${maxDepth})`, depth),
      field(`Pages to open${starts.length > 1 ? ' for each scan' : ''} (at most ${maxPages}, about one a second)`, pages),
    ),
    el(
      'p',
      {},
      'Links that look like signing out, changing, joining, handing in, tests, marks, messages or people are skipped. That can’t catch every one: on some sites, just opening a page changes something.',
    ),
    isFirst &&
      el(
        'label',
        { className: 'tab' },
        agree,
        el('span', {}, `I’m allowed to scan ${hosts}. I know that opening pages can mark them as viewed, and that the site can see it.`),
      ),
    el(
      'div',
      { className: 'row' },
      el('button', { type: 'button', className: 'btn', textContent: 'Cancel', onclick: () => dialog.close() }),
      el('button', { type: 'submit', className: 'btn btn--main', textContent: 'Start scan' }),
    ),
  );
  fill(dialog, form);
  dialog.showModal();
}

// ---- start -------------------------------------------------------------------------

type How = Extract<Request, { type: 'collectPage' }>['how'];

/** The tab the user means. In a window of its own, this page would be the active one. */
async function meantTab(): Promise<chrome.tabs.Tab | undefined> {
  if (!location.search.includes('window')) return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  const { meant } = (await chrome.storage.session.get('meant')) as { meant?: { tabId?: number } };
  return meant?.tabId === undefined ? undefined : chrome.tabs.get(meant.tabId).catch(() => undefined);
}

async function collect(how: How) {
  const tab = await meantTab();
  if (tab?.id === undefined) return say('There is no page to read.', true);
  const before = how === 'pick' ? 'Click the part you want on the page. Esc stops.' : 'Reading the page…';
  picking = how === 'pick';
  await run({ type: 'collectPage', how, tabId: tab.id, windowId: tab.windowId }, before);
  picking = false;
  draw();
}

for (const button of byId('collect').querySelectorAll<HTMLButtonElement>('button[data-how]')) {
  button.onclick = () => void collect(button.dataset.how as How);
}
/** The keys are here after the click on "Pick a part", not in the page. */
const stopPick = () => void ask({ type: 'stopPick' });
byId('stop-pick').onclick = stopPick;
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !picking) return;
  e.preventDefault();
  stopPick();
});
(byId('matches') as HTMLInputElement).onchange = (e) => {
  filter.matches = (e.target as HTMLInputElement).checked;
  drawList();
  drawFoot();
};
byId('scan-start').onclick = () => void planScan();
byId('clear-history').onclick = () => void run({ type: 'clearHistory' });
byId('tabs').onclick = () => void pickTabs();
(byId('links-form') as HTMLFormElement).onsubmit = async (e) => {
  e.preventDefault();
  const box = byId('links') as HTMLTextAreaElement;
  await run({ type: 'collectLinks', text: box.value });
  if (!byId('message').classList.contains('note--err')) box.value = '';
};
(byId('search') as HTMLInputElement).oninput = (e) => {
  filter.search = (e.target as HTMLInputElement).value;
  drawList();
  drawFoot();
};
for (const name of ['kind', 'status', 'sort'] as const) {
  (byId(name) as HTMLSelectElement).onchange = (e) => {
    Object.assign(filter, { [name]: (e.target as HTMLSelectElement).value });
    drawList();
    drawFoot();
  };
}

chrome.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.id === chrome.runtime.id && !sender.tab && (message as { type?: unknown } | null)?.type === 'changed') void ask({ type: 'state' });
});
chrome.permissions.onAdded.addListener(() => void drawSites());
chrome.permissions.onRemoved.addListener(() => void drawSites());

draw();
void drawSites();
// Without starting Prep: only looking at the panel must not.
void ask({ type: 'state' }).then(() => ask({ type: 'check', start: false }));
