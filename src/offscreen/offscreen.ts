// Reads pages the scan downloaded. A service worker has no DOMParser. What it
// makes is inert: no script runs, nothing loads, and it is never put on a page.

import { mainPart, toMarkdown } from '../core/markdown';
import type { Link, PageContent } from '../core/scan';
import { webUrl } from '../core/urls';

const MAX_HTML = 20 * 1024 * 1024;
const line = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);

function parse(html: string, address: string): PageContent {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // A page can say its links start elsewhere. Each is checked later anyway.
  const base = webUrl(doc.querySelector('base[href]')?.getAttribute('href') ?? '', address)?.href ?? address;
  const main = mainPart(doc);
  const text = toMarkdown(main, base);
  const links: Link[] = [];
  let section = '';
  for (const el of main.querySelectorAll('h1,h2,h3,h4,a[href]')) {
    if (el.localName !== 'a') section = line(el.textContent) || section;
    else {
      const url = webUrl(el.getAttribute('href') ?? '', base);
      if (url) links.push({ url: url.href, label: line(el.textContent) || line(el.getAttribute('title')), section });
    }
  }
  return {
    title: line(doc.title) || new URL(address).hostname,
    text,
    links,
    needsBrowser: text.length < 200 && links.length < 3 && doc.querySelector('script[src]') !== null,
  };
}

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  const m = message as { type?: unknown; html?: unknown; url?: unknown } | null;
  // Only the worker: it has no page of its own, unlike the panel.
  const isWorker = sender.id === chrome.runtime.id && !sender.tab && (!sender.url || sender.url.endsWith('/worker.js'));
  if (!isWorker || m?.type !== 'parse' || typeof m.html !== 'string' || typeof m.url !== 'string') return false;
  try {
    reply(m.html.length <= MAX_HTML && webUrl(m.url) ? parse(m.html, m.url) : null);
  } catch {
    reply(null);
  }
  return false;
});
