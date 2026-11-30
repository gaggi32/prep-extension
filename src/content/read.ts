// Runs in a page, in the extension's own world, after the user asked for it.
// It only reads. Its result goes back through executeScript: there is no
// channel a page could send something through.

import { mainPart, toMarkdown } from '../core/markdown';
import { webUrl } from '../core/urls';

export type ReadResult = {
  title: string;
  url: string;
  /** Markdown, for a page, a selection or a part of it. */
  text?: string;
  links?: { url: string; label: string; section: string }[];
  images?: { url: string; label: string }[];
  /** The user stopped picking, or nothing was selected. */
  nothing?: boolean;
};

const MAX_LINKS = 2000;
/** Smaller is an icon. */
const MIN_IMAGE = 64;

const line = (text: string | null | undefined, max = 300) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The heading before an element: the section it is in. */
function sections(): (el: Element) => string {
  const headings = [...document.querySelectorAll('h1,h2,h3,h4')];
  return (el) => {
    let found = '';
    for (const heading of headings) {
      if (!(heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      found = line(heading.textContent) || found;
    }
    return found;
  };
}

function links(): ReadResult['links'] {
  const sectionOf = sections();
  const found = new Map<string, { url: string; label: string; section: string }>();
  for (const a of mainPart(document).querySelectorAll('a[href]')) {
    const url = webUrl(a.getAttribute('href') ?? '', document.baseURI);
    if (!url || found.has(url.href)) continue;
    const label = line(a.textContent) || line(a.getAttribute('aria-label')) || line(a.getAttribute('title'));
    found.set(url.href, { url: url.href, label, section: sectionOf(a) });
    if (found.size >= MAX_LINKS) break;
  }
  return [...found.values()];
}

function images(): ReadResult['images'] {
  const found = new Map<string, { url: string; label: string }>();
  for (const img of mainPart(document).querySelectorAll('img')) {
    const url = webUrl(img.currentSrc || img.src, document.baseURI);
    if (!url || img.naturalWidth < MIN_IMAGE || img.naturalHeight < MIN_IMAGE) continue;
    if (!found.has(url.href)) found.set(url.href, { url: url.href, label: line(img.alt) || line(img.title) });
    if (found.size >= MAX_LINKS) break;
  }
  return [...found.values()];
}

function selection(): string {
  const selected = getSelection();
  if (!selected || selected.isCollapsed) return '';
  // A document of its own, so that nothing in it loads or runs.
  const box = document.implementation.createHTMLDocument('').createElement('div');
  for (let i = 0; i < selected.rangeCount; i++) box.append(box.ownerDocument.importNode(selected.getRangeAt(i).cloneContents(), true));
  return toMarkdown(box, document.baseURI, true);
}

/**
 * Let the user pick a part: with the mouse, or ↑ ↓ ← → and Enter; Esc stops.
 * The click never reaches the page. null when stopped.
 */
function pick(): Promise<Element | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    // Closed: the page can't change what it says.
    const root = host.attachShadow({ mode: 'closed' });
    const frame = document.createElement('div');
    const help = document.createElement('div');
    frame.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:3px solid #6b4a7a;outline:1px solid #fff;background:rgba(107,74,122,.14)';
    help.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;top:12px;left:50%;transform:translateX(-50%);max-width:90vw;padding:8px 14px;border-radius:10px;background:#1c1a17;color:#fffefb;font:14px/1.4 system-ui,sans-serif';
    help.textContent = 'Click the part you want. Esc or “Stop picking” in the panel stops.';
    help.setAttribute('role', 'status');
    root.append(frame, help);
    document.documentElement.append(host);

    let at: Element = mainPart(document);
    const show = (el: Element | null | undefined) => {
      if (el && el !== host && document.body.contains(el)) at = el;
      const box = at.getBoundingClientRect();
      Object.assign(frame.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` });
    };
    const under = (e: MouseEvent) => document.elementFromPoint(e.clientX, e.clientY);
    const block = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const end = (picked: Element | null) => {
      delete (globalThis as { prepStopPick?: () => void }).prepStopPick;
      for (const type of BLOCKED) window.removeEventListener(type, onMouse, true);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pagehide', onHide);
      host.remove();
      resolve(picked);
    };
    const BLOCKED = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick', 'dblclick', 'click'] as const;
    const onMouse = (e: Event) => {
      block(e);
      // A page's own script can make clicks too. They don't count.
      if (e.type !== 'click' || !e.isTrusted) return;
      show(under(e as MouseEvent));
      end(at);
    };
    const onMove = (e: MouseEvent) => e.isTrusted && show(under(e));
    const onScroll = () => show(null);
    const onHide = () => end(null);
    const onKey = (e: KeyboardEvent) => {
      if (!e.isTrusted) return;
      const moves: Record<string, () => Element | null | undefined> = {
        ArrowUp: () => (at === document.body ? null : at.parentElement),
        ArrowDown: () => at.firstElementChild,
        ArrowLeft: () => at.previousElementSibling,
        ArrowRight: () => at.nextElementSibling,
      };
      const move = moves[e.key];
      if (!move && e.key !== 'Enter' && e.key !== 'Escape') return;
      block(e);
      if (move) {
        show(move());
        at.scrollIntoView({ block: 'nearest' });
        show(null);
      } else end(e.key === 'Enter' ? at : null);
    };
    for (const type of BLOCKED) window.addEventListener(type, onMouse, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('pagehide', onHide);
    // The keys stay with the side panel, which passes Esc on (stopPick).
    (globalThis as { prepStopPick?: () => void }).prepStopPick = () => end(null);
    window.focus();
    show(at);
  });
}

export async function read(how: 'page' | 'selection' | 'pick' | 'files' | 'images'): Promise<ReadResult> {
  const about = { title: line(document.title) || location.hostname, url: location.href };
  switch (how) {
    case 'page': {
      const text = toMarkdown(mainPart(document), document.baseURI);
      return text ? { ...about, text } : { ...about, nothing: true };
    }
    case 'selection': {
      const text = selection();
      return text ? { ...about, text } : { ...about, nothing: true };
    }
    case 'pick': {
      const picked = await pick();
      const text = picked ? toMarkdown(picked, document.baseURI, true) : '';
      return text ? { ...about, text } : { ...about, nothing: true };
    }
    case 'files':
      return { ...about, links: links() };
    case 'images':
      return { ...about, images: images() };
  }
}

// The worker calls it by this name, in the extension's own world only.
(globalThis as { prepRead?: typeof read }).prepRead = read;
