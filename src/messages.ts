// What the side panel may ask of the worker, and what both know. Web pages
// and content scripts can't send any of it: the worker looks at the sender.

import type { Item } from './core/items';
import type { Code, Hello } from './core/protocol';
import type { Scan } from './core/scan';

export type PrepState = {
  state: 'unknown' | 'connecting' | 'connected' | 'not_paired' | 'problem';
  problem?: Code;
  /** What Prep takes; kept from the last connection. */
  hello?: Pick<Hello, 'app' | 'limits' | 'types'>;
  /** A newer version is in the folder this one was loaded from. */
  update?: string;
};

export type Sending = {
  /** Those being sent, with how many bytes have gone. */
  now: Record<string, number>;
  /** How many there were, and how many are done or failed. */
  all: number;
  done: number;
};

/** `at`: when it was read. Answers can come in another order than they were made. */
export type State = { at: number; items: Item[]; prep: PrepState; sending: Sending | null; scan: ScanState | null; history: number };

/** Without its queue, which can be long. */
export type ScanState = Omit<Scan, 'queue' | 'seen'> & {
  waiting: number;
  check: boolean;
  /** It really goes on right now. */
  live: boolean;
  /** Scans that come after it. */
  next: number;
};

export type Request =
  | { type: 'state' }
  /** `start`: Prep may be started. */
  | { type: 'check'; start: boolean }
  | { type: 'pair' }
  /** A small invented file, which Prep checks and deletes. */
  | { type: 'test' }
  | { type: 'reload' }
  | { type: 'collectPage'; how: 'page' | 'selection' | 'pick' | 'files' | 'images' | 'screenshot'; tabId: number; windowId: number }
  | { type: 'stopPick' }
  /** `files`: also the files their pages link to. */
  | { type: 'collectTabs'; tabIds: number[]; files: boolean }
  | { type: 'collectLinks'; text: string }
  | { type: 'select'; ids: string[]; selected: boolean }
  | { type: 'rename'; id: string; name: string }
  | { type: 'remove'; ids: string[] }
  | { type: 'combine'; ids: string[]; title: string }
  | { type: 'preview'; id: string }
  | { type: 'send'; ids: string[] }
  | { type: 'cancelSending' }
  | { type: 'save'; ids: string[] }
  | { type: 'showInPrep' }
  /** The start page of a scan in this tab, with the scope it would have. */
  | { type: 'scanPlan'; tabId: number }
  /**
   * One scan for each start, one after another. Only a single one takes
   * `path` ("" for its own folder) and `section`.
   */
  | {
      type: 'scanStart';
      starts: string[];
      path: string;
      depth: number;
      pages: number;
      exclude: string;
      section: string;
      find: string;
      wholeSite: boolean;
      media: boolean;
    }
  | { type: 'scanResume' }
  | { type: 'scanPause' }
  | { type: 'scanStop' }
  /** The last scan again, to see what is new or changed. */
  | { type: 'scanCheck' }
  | { type: 'clearHistory' };

export type Plan = { start: string; path: string; adapter: string; sections: string[]; depth: [number, number]; pages: [number, number] };

/** `text` is this extension's own, never a website's or Prep's. */
export type Answer = { ok: true; state: State; text?: string; preview?: Preview; plan?: Plan } | { ok: false; state?: State; text: string };

export type Preview = { kind: 'text'; text: string; cut: boolean } | { kind: 'image'; url: string } | { kind: 'none'; why: string };

/** How many scans can be started at once. */
export const MAX_STARTS = 20;

const STRINGS: Record<string, string[]> = {
  collectLinks: ['text'],
  rename: ['id', 'name'],
  combine: ['title'],
  preview: ['id'],
  scanStart: ['path', 'exclude', 'section', 'find'],
};
const ID_LISTS = new Set(['select', 'remove', 'combine', 'send', 'save']);
const PLAIN = new Set(['state', 'stopPick', 'pair', 'test', 'reload', 'cancelSending', 'showInPrep', 'scanResume', 'scanPause', 'scanStop', 'scanCheck', 'clearHistory']);
const HOWS = new Set(['page', 'selection', 'pick', 'files', 'images', 'screenshot']);

/** A request that is whole, or null. */
export function readRequest(x: unknown): Request | null {
  if (typeof x !== 'object' || x === null) return null;
  const m = x as Record<string, unknown>;
  if (typeof m.type !== 'string') return null;
  const type = m.type;
  const isList = (v: unknown, kind: string) => Array.isArray(v) && v.length <= 5000 && v.every((e) => typeof e === kind);
  const strings = STRINGS[type];
  if (strings && !strings.every((name) => typeof m[name] === 'string' && (m[name] as string).length <= 100_000)) return null;
  if (ID_LISTS.has(type) && !isList(m.ids, 'string')) return null;
  if (type === 'select' && typeof m.selected !== 'boolean') return null;
  if (type === 'check' && typeof m.start !== 'boolean') return null;
  if (type === 'collectTabs' && !(isList(m.tabIds, 'number') && typeof m.files === 'boolean')) return null;
  if (type === 'collectPage' && !(HOWS.has(m.how as string) && Number.isInteger(m.tabId) && Number.isInteger(m.windowId))) return null;
  if (type === 'scanPlan' && !Number.isInteger(m.tabId)) return null;
  if (type === 'scanStart') {
    const starts = isList(m.starts, 'string') ? (m.starts as string[]) : [];
    const numbers = Number.isInteger(m.depth) && Number.isInteger(m.pages);
    const choices = typeof m.wholeSite === 'boolean' && typeof m.media === 'boolean';
    if (starts.length < 1 || starts.length > MAX_STARTS || starts.some((s) => s.length > 8000) || !numbers || !choices) return null;
  }
  const known = strings || ID_LISTS.has(type) || PLAIN.has(type) || ['check', 'collectTabs', 'collectPage', 'scanPlan'].includes(type);
  return known ? (m as Request) : null;
}

/** Only the extension's own side panel, not a page, a content script or another extension. */
export function isPanel(sender: { id?: string; url?: string; tab?: unknown }, ownId: string, panelUrl: string): boolean {
  return sender.id === ownId && typeof sender.url === 'string' && sender.url.split(/[?#]/)[0] === panelUrl;
}
