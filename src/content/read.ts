// Runs in a page, in the extension's own world, after the user asked for it.
// It only reads. Its result goes back through executeScript: there is no
// channel a page could send something through.

import { mainPart, toMarkdown } from '../core/markdown';
import { webUrl } from '../core/urls';

export type ReadResult = {
  title: string;
  url: string;
  /** Markdown; "" when there is nothing to read. */
  text: string;
  links: { url: string; label: string; section: string }[];
  images: { url: string; label: string }[];
};

const MAX_LINKS = 2000;
/** Smaller is an icon. */
const MIN_IMAGE = 64;

const line = (text: string | null | undefined, max = 300) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function links(root: Element): ReadResult['links'] {
  const found = new Map<string, ReadResult['links'][number]>();
  // The heading before a link: the section it is in.
  let section = '';
  for (const el of root.querySelectorAll('h1,h2,h3,h4,a[href]')) {
    if (el.localName !== 'a') {
      section = line(el.textContent) || section;
      continue;
    }
    const url = webUrl(el.getAttribute('href') ?? '', document.baseURI);
    if (!url || found.has(url.href)) continue;
    const label = line(el.textContent) || line(el.getAttribute('aria-label')) || line(el.getAttribute('title'));
    found.set(url.href, { url: url.href, label, section });
    if (found.size >= MAX_LINKS) break;
  }
  return [...found.values()];
}

function images(root: Element): ReadResult['images'] {
  const found = new Map<string, ReadResult['images'][number]>();
  for (const img of root.querySelectorAll('img')) {
    const url = webUrl(img.currentSrc || img.src, document.baseURI);
    if (!url || img.naturalWidth < MIN_IMAGE || img.naturalHeight < MIN_IMAGE) continue;
    if (!found.has(url.href)) found.set(url.href, { url: url.href, label: line(img.alt) || line(img.title) });
    if (found.size >= MAX_LINKS) break;
  }
  return [...found.values()];
}

export function read(): ReadResult {
  const main = mainPart(document);
  return {
    title: line(document.title) || location.hostname,
    url: location.href,
    text: toMarkdown(main, document.baseURI),
    links: links(main),
    images: images(main),
  };
}

// The worker calls it by this name, in the extension's own world only.
(globalThis as { prepRead?: typeof read }).prepRead = read;
