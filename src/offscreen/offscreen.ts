// Reads pages for the worker, which has no DOMParser (core/parse.ts).

import { MAX_HTML, parse } from '../core/parse';
import { webUrl } from '../core/urls';

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  const m = message as { type?: unknown; html?: unknown; url?: unknown; whole?: unknown } | null;
  // Only the worker: it has no page of its own, unlike the panel.
  const isWorker = sender.id === chrome.runtime.id && !sender.tab && (!sender.url || sender.url.endsWith('/worker.js'));
  if (!isWorker || m?.type !== 'parse' || typeof m.html !== 'string' || typeof m.url !== 'string') return false;
  try {
    reply(m.html.length <= MAX_HTML && webUrl(m.url) ? parse(m.html, m.url, m.whole === true) : null);
  } catch {
    reply(null);
  }
  return false;
});
