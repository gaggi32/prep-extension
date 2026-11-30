// The course scan in the worker: one at a time, saved after every step. It
// never starts or goes on without a click.

import { moodle } from '../adapters/moodle';
import { FetchError, get, type Got } from '../core/fetch';
import { score, wanted } from '../core/find';
import { endingOf, looksLikeFile, nameFromUrl, newItem, safeName, type Item } from '../core/items';
import { combine } from '../core/markdown';
import { sha256 } from '../core/protocol';
import {
  DEPTH, newScan, PAGES, restored, runScan, type Adapter, type Deps, type Link, type PageContent, type Scan,
} from '../core/scan';
import { Told } from '../core/told';
import { cleanUrl, inScope, isTooWide, pageKey, scopeFor, webUrl, type Scope } from '../core/urls';
import type { Plan, Request, ScanState } from '../messages';
import * as db from './db';
import { deps as net } from './net';

const ADAPTERS: Adapter[] = [moodle];
const MAX_PAGE = 10 * 1024 * 1024;

type App = {
  types: () => string[];
  maxFile: () => number;
  changed: () => void;
  fromLink: (url: URL, label: string, group: string) => db.Found;
};

async function parse(got: Got, whole: boolean): Promise<PageContent> {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.DOM_PARSER],
      justification: 'Reads the pages of a course scan without running them.',
    });
  }
  const page = (await chrome.runtime.sendMessage({ type: 'parse', html: await got.data.text(), url: got.url.href, whole })) as PageContent | null;
  if (!page) throw new FetchError('empty');
  return page;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('halted'));
    // A quiet worker is stopped after 30 s. A call of the browser's API keeps it.
    const awake = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
    const end = (done: () => void) => {
      clearInterval(awake);
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      done();
    };
    const stop = () => end(() => reject(new Error('halted')));
    const timer = setTimeout(() => end(resolve), ms);
    signal.addEventListener('abort', stop);
  });
}

const hashOf = (text: string) => sha256(new Blob([text]));

export class Scans {
  #last: Scan | null = null;
  /** Those after it, from the same click. */
  #next: Scan[] = [];
  #run: AbortController | null = null;
  #check = false;

  constructor(private readonly app: App) {}

  get isRunning(): boolean {
    return this.#run !== null;
  }

  async restore() {
    const kept = await db.getScan();
    this.#last = kept ? restored(kept) : null;
    this.#next = await db.getNext();
  }

  async state(): Promise<ScanState | null> {
    if (!this.#last) return null;
    const { queue, seen: _, ...rest } = this.#last;
    return { ...rest, start: cleanUrl(rest.start), waiting: queue.length, check: this.#check, live: this.isRunning, next: this.#next.length };
  }

  plan(address: string, links: Link[]): Plan {
    const start = webUrl(address);
    if (!start) throw new Told('A scan needs a web page as its start.');
    const made = ADAPTERS.map((a) => a.scope?.(start)).find((s) => s);
    return {
      start: start.href,
      path: (made ?? scopeFor(start)).path,
      adapter: made?.adapter ?? '',
      sections: [...new Set(links.map((l) => l.section).filter(Boolean))].slice(0, 100),
      depth: [DEPTH.normal, DEPTH.max],
      pages: [PAGES.normal, PAGES.max],
    };
  }

  async start(request: Extract<Request, { type: 'scanStart' }>): Promise<string> {
    if (this.#run) throw new Told('A scan is running already.');
    const exclude = request.exclude.split('\n').map((e) => e.trim()).filter(Boolean).slice(0, 50);
    const single = request.starts.length === 1;
    const scans: Scan[] = [];
    let left = 0;
    for (const address of request.starts) {
      const start = webUrl(address);
      if (!start || !(await net.hasAccess(start))) {
        left++;
        continue;
      }
      // Two tabs of one site, or in one folder, are one scan.
      if (scans.some((s) => inScope(start, { ...s.scope, exclude: [] }) && (!s.scope.adapter || s.scope.wholeSite)) || scans.some((s) => pageKey(new URL(s.start)) === pageKey(start))) continue;
      const made = ADAPTERS.map((a) => a.scope?.(start)).find((s) => s);
      let scope: Scope = { ...(made ?? scopeFor(start)), exclude };
      if (request.wholeSite) scope = { ...scope, path: made?.path ?? '/', wholeSite: true };
      else if (single && !made && request.path) scope.path = request.path.startsWith('/') ? request.path : `/${request.path}`;
      if (single && request.section && !request.wholeSite) scope = { ...scope, links: await this.#sectionLinks(start, request.section) };
      const fits = inScope(start, { ...scope, links: [pageKey(start)], exclude: [] });
      if (isTooWide(scope) || !fits) {
        if (single && !fits && !isTooWide(scope)) throw new Told('The start page has to be in the folder you chose.');
        left++;
        continue;
      }
      scans.push(newScan(start, scope, request.depth, request.pages, request.find, request.media));
    }
    const [first, ...rest] = scans;
    if (!first) {
      throw new Told('Nothing could be scanned: this page is at the top of its site, or the extension has no access to it. To cover all of a site, choose “The whole website”.');
    }
    // What fitted an earlier search says nothing about this one.
    await db.changeItems((await db.listItems()).filter((i) => i.score !== undefined).map((i) => i.id), { score: undefined });
    this.#check = false;
    this.#next = rest;
    await db.saveNext(rest);
    const text = await this.#go(first);
    const more = rest.length ? ` ${rest.length} more will follow.` : '';
    return `${text}${more}${left ? ` ${left} could not be scanned. Choose “The whole website” for pages at the top of their site.` : ''}`;
  }

  /** The links of one part of the start page, read anew. */
  async #sectionLinks(start: URL, section: string): Promise<string[]> {
    const got = await this.#get(start, { origin: start.origin, path: '/', params: {}, exclude: [], wholeSite: true });
    if (got.type !== 'html') throw new Told('The start page could not be read.');
    const links = (await parse(got, false)).links.filter((l) => !l.media && l.section === section).map((l) => webUrl(l.url));
    const keys = links.filter((u) => u !== null).map(pageKey);
    if (keys.length === 0) throw new Told('No links were found in this part of the page. It may only show them in a tab.');
    return keys;
  }

  #get(url: URL, scope: Scope, signal?: AbortSignal): Promise<Got> {
    return get(url, net, {
      types: this.app.types(),
      max: Math.max(MAX_PAGE, this.app.maxFile()),
      allowed: (to) => inScope(to, scope) || (to.origin === scope.origin && looksLikeFile(to, this.app.types())),
      ...(signal ? { signal } : {}),
    });
  }

  async resume(): Promise<string> {
    if (this.#run) throw new Told('A scan is running already.');
    const last = this.#last;
    // Stopped by the browser between two scans: the next one is to go on.
    if (last?.state === 'done' && this.#next.length > 0) return this.#goNext();
    if (!last || !['paused', 'interrupted', 'sign_in'].includes(last.state)) throw new Told('There is no scan to go on with.');
    if (!(await net.hasAccess(new URL(last.start)))) throw new Told('The extension has no access to this site any more.');
    return this.#go(last);
  }

  async check(): Promise<string> {
    if (this.#run) throw new Told('A scan is running already.');
    const last = this.#last;
    if (!last || (last.state !== 'done' && last.state !== 'stopped')) throw new Told('Finish a scan first.');
    const start = new URL(last.start);
    if (!(await net.hasAccess(start))) throw new Told('The extension has no access to this site any more.');
    this.#check = true;
    return this.#go(newScan(start, last.scope, last.depth, last.maxPages, last.find, last.media));
  }

  halt(how: 'pause' | 'stop') {
    this.#run?.abort(how);
  }

  async stop() {
    // All of them: they were one click.
    this.#next = [];
    await db.saveNext([]);
    if (this.#run) return this.halt('stop');
    if (!this.#last || this.#last.state === 'done') return;
    this.#last.state = 'stopped';
    await db.saveScan(this.#last);
  }

  async clear() {
    if (this.#run) throw new Told('Stop the scan first.');
    this.#last = null;
    this.#next = [];
    await db.clearHistory();
  }

  async #goNext(): Promise<string> {
    const [next, ...rest] = this.#next;
    if (!next) throw new Told('There is no scan to go on with.');
    this.#next = rest;
    // First the one that starts: stopped in between, it is there twice, never lost.
    await db.saveScan(next);
    await db.saveNext(rest);
    return this.#go(next);
  }

  /** Runs on after its answer: the panel is told of every step. */
  async #go(scan: Scan): Promise<string> {
    const run = new AbortController();
    this.#run = run;
    this.#last = scan;
    void runScan(scan, this.#deps(run.signal), run.signal)
      .catch(async () => {
        // Such as a full disk. It can go on from its last saved step.
        scan.state = 'paused';
        scan.problem = 'internal';
      })
      .finally(async () => {
        this.#run = null;
        await chrome.offscreen.closeDocument().catch(() => {});
        // Only after one that is done: paused or signed out, it is the user's turn.
        if (scan.state === 'done' && this.#next.length > 0 && !this.#run) await this.#goNext().catch(() => {});
        this.app.changed();
      });
    return 'The scan has started. You can close this panel; the list keeps what was found.';
  }

  #deps(signal: AbortSignal): Deps {
    const add = async (found: db.Found) => {
      await db.addItems([found]);
      this.app.changed();
    };
    /** The items that have this address already. */
    const known = async (url: URL) => {
      const keys = new Set([pageKey(url), pageKey(new URL(cleanUrl(url.href) || url.href))]);
      return (await db.listItems()).filter((i) => {
        const at = webUrl(i.url);
        return at && keys.has(pageKey(at));
      });
    };
    /** What changed since the last time; it is remembered for the next. */
    const compare = async (url: URL, content: string | null): Promise<Item['status']> => {
      const key = await hashOf(pageKey(url));
      const before = await db.getHistory(key);
      // A link alone doesn't say whether its file changed.
      await db.saveHistory(key, content ?? before ?? '');
      return before && content !== null && before !== content ? 'changed' : 'new';
    };
    const want = wanted(this.#last?.find ?? '');
    const fits = (texts: string[], type: string) => (want.length > 0 ? { score: score(want, texts, type) } : {});
    return {
      adapters: ADAPTERS,
      get: (url, scan) => this.#get(url, scan.scope, signal),
      parse,
      looksLikeFile: (url) => looksLikeFile(url, this.app.types()),
      onPage: async (got, page) => {
        const status = await compare(got.url, await hashOf(page.text));
        const old = (await known(got.url)).filter((i) => i.kind === 'page');
        const how = fits([page.title, page.text.slice(0, 20_000)], 'page');
        // Known and the same: it may fit what is looked for now.
        if (old.length > 0 && status !== 'changed') return db.changeItems(old.map((i) => i.id), how);
        if (!page.text && !page.needsBrowser) return;
        const item = newItem({ kind: 'page', group: page.title, title: page.title, url: got.url.href, type: 'md', status, ...how });
        if (page.needsBrowser) return add({ item: { ...item, status: 'unsupported', problem: 'needs_browser' } });
        // What wasn't sent yet is replaced by how it is now.
        await db.removeItems(old.filter((i) => i.status !== 'sent').map((i) => i.id));
        await add({
          item,
          data: new Blob([combine([{ title: page.title, url: cleanUrl(got.url.href), text: page.text }])], { type: 'text/markdown' }),
        });
      },
      onFile: async (url, link, page) => {
        await compare(url, null);
        const ending = endingOf(url);
        const isImage = link.media === 'image';
        const how = fits([link.label, nameFromUrl(url), link.section, page], isImage ? 'image' : ending);
        const old = await known(url);
        if (old.length > 0) return db.changeItems(old.map((i) => i.id), how);
        const group = link.section || page;
        if (!isImage) {
          const found = this.app.fromLink(url, link.label, group);
          return add({ ...found, item: { ...found.item, ...how } });
        }
        const type = ['png', 'jpg', 'jpeg'].includes(ending) ? ending : '';
        const title = link.label || nameFromUrl(url) || 'Picture';
        await add({ item: newItem({ kind: 'image', group, title, url: url.href, type, ...how }) });
      },
      onFoundFile: async (got) => {
        const status = await compare(got.url, await sha256(got.data));
        const old = await known(got.url);
        if (old.length > 0 && status !== 'changed') return;
        await db.removeItems(old.filter((i) => i.status !== 'sent').map((i) => i.id));
        const name = safeName(got.name, got.type);
        const how = fits([got.name], got.type);
        const item = newItem({ kind: 'file', group: 'Files', title: name, name, url: got.url.href, type: got.type, status, ...how });
        await add({ item, data: got.data });
      },
      onFailed: async (url, problem) => {
        if ((await known(url)).length > 0) return;
        const title = url.pathname.split('/').pop() || url.hostname;
        const item = newItem({ kind: 'page', group: 'Could not be opened', title, url: url.href });
        await add({ item: { ...item, status: 'unsupported', problem } });
      },
      save: async (scan) => {
        await db.saveScan(scan);
        this.app.changed();
      },
      wait,
    };
  }
}
