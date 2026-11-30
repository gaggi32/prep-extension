// The browser's part of getting things (core/fetch.ts): access to a site, and
// where a redirect leads.

import type { Deps } from '../core/fetch';

/** For the address of a request: where its answer leads, and who waits for that. */
const seen = new Map<string, string>();
const waiting = new Map<string, (to: string | null) => void>();
const MAX_SEEN = 200;

/** Reads the Location header of this extension's own requests, and nothing else. */
function onHeaders(details: chrome.webRequest.OnHeadersReceivedDetails): undefined {
  if (details.initiator !== `chrome-extension://${chrome.runtime.id}`) return;
  if (details.statusCode < 300 || details.statusCode >= 400) return;
  const location = details.responseHeaders?.find((h) => h.name.toLowerCase() === 'location')?.value;
  if (!location) return;
  const waits = waiting.get(details.url);
  if (waits) return void waits(location);
  if (seen.size >= MAX_SEEN) seen.delete(seen.keys().next().value!);
  seen.set(details.url, location);
}

let listening = false;

/** The permission is optional, so it may only come later. */
function listen() {
  if (listening || !chrome.webRequest) return;
  chrome.webRequest.onHeadersReceived.addListener(
    onHeaders,
    // Only sites the user allowed: the browser holds to that.
    { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest', 'other'] },
    ['responseHeaders'],
  );
  listening = true;
}

export const pattern = (url: URL) => `${url.protocol}//${url.hostname}/*`;

export const deps: Deps = {
  fetch(url, init) {
    listen();
    // Only the answer to this request counts.
    seen.delete(url);
    return fetch(url, init);
  },
  redirectOf(url) {
    const found = seen.get(url);
    if (found !== undefined) {
      seen.delete(url);
      return Promise.resolve(found);
    }
    if (!listening) return Promise.resolve(null);
    // The two can come in either order.
    return new Promise((resolve) => {
      const done = (to: string | null) => {
        clearTimeout(timer);
        waiting.delete(url);
        resolve(to);
      };
      const timer = setTimeout(() => done(null), 1000);
      waiting.set(url, done);
    });
  },
  hasAccess: (url) => chrome.permissions.contains({ origins: [pattern(url)] }),
};
