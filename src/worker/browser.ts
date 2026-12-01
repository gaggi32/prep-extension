// The browser's part of a search (scan.ts): reading pages, waiting, and
// keeping the worker running.

import { FetchError, QUIET_MS, type Got } from '../core/fetch';
import type { PageContent } from '../core/scan';

export async function parse(got: Got, whole: boolean): Promise<PageContent> {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.DOM_PARSER],
      justification: 'Reads the pages of a course scan without running them.',
    });
  }
  const asked = chrome.runtime.sendMessage({ type: 'parse', html: await got.data.text(), url: got.url.href, whole }) as Promise<PageContent | null>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FetchError('slow')), QUIET_MS);
  });
  const page = await Promise.race([asked, late]).finally(() => clearTimeout(timer));
  if (!page) throw new FetchError('empty');
  return page;
}

export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('halted'));
    const end = (done: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      done();
    };
    const stop = () => end(() => reject(new Error('halted')));
    const timer = setTimeout(() => end(resolve), ms);
    signal.addEventListener('abort', stop);
  });
}

export function begin(): () => Promise<void> {
  // A quiet worker is stopped after 30 s, also in a download. A call of the browser's API keeps it.
  const awake = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  return async () => {
    clearInterval(awake);
    await chrome.offscreen.closeDocument().catch(() => {});
  };
}
