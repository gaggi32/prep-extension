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

/** Without `how`, it is Claude's; `problem` and `result` are the extension's own words. */
export type Said = { role: 'user' | 'assistant'; text: string; how?: 'problem' | 'result' };

export type ChatState = {
  said: Said[];
  asking: boolean;
  /** Choosing pages and files, then picking passages. */
  progress: { step: 'choose' | 'pick'; done: number; all: number } | null;
  /** What was found is there, but choosing from it ended early. */
  canGoOn: boolean;
};

/** `at`: when it was read. Answers can come in another order than they were made. */
export type State = {
  at: number;
  items: Item[];
  prep: PrepState;
  sending: Sending | null;
  scan: ScanState | null;
  chat: ChatState;
};

/** Without its queue, which can be long. */
export type ScanState = Omit<Scan, 'queue' | 'seen'> & { waiting: number };

export type Request =
  | { type: 'state' }
  /** `start`: Prep may be started. */
  | { type: 'check'; start: boolean }
  | { type: 'pair' }
  /** A small invented file, which Prep checks and deletes. */
  | { type: 'test' }
  | { type: 'reload' }
  /** The pages in these tabs, and the files they link to. */
  | { type: 'addTabs'; tabIds: number[] }
  | { type: 'select'; ids: string[]; selected: boolean }
  /** Something a search found stays there, left out for good. */
  | { type: 'remove'; ids: string[] }
  | { type: 'preview'; id: string }
  | { type: 'send'; ids: string[] }
  | { type: 'cancelSending' }
  | { type: 'showInPrep' }
  | { type: 'scanResume' }
  | { type: 'scanPause' }
  /** It ends, and what was found until then is used. */
  | { type: 'scanStop' }
  /** `tabId`: the website the user looks at; null for none. */
  | { type: 'ask'; text: string; tabId: number | null }
  | { type: 'stopAsk' }
  /** Choosing from what was found, again. */
  | { type: 'goOn' }
  /** The list, what was said and the last search. */
  | { type: 'clear' };

/** `text` is this extension's own, never a website's or Prep's. */
export type Answer = { ok: true; state: State; text?: string; preview?: Preview } | { ok: false; state?: State; text: string };

export type Preview = { kind: 'text'; text: string; cut: boolean } | { kind: 'image'; url: string } | { kind: 'none'; why: string };

const PLAIN = new Set([
  'state', 'pair', 'test', 'reload', 'cancelSending', 'showInPrep', 'scanResume', 'scanPause', 'scanStop', 'stopAsk', 'goOn', 'clear',
]);

/** A request that is whole, or null. */
export function readRequest(x: unknown): Request | null {
  if (typeof x !== 'object' || x === null) return null;
  const m = x as Record<string, unknown>;
  const isText = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
  const isIds = (v: unknown) => Array.isArray(v) && v.length <= 5000 && v.every((e) => isText(e, 100));
  const isWhole = () => {
    switch (m.type) {
      case 'check':
        return typeof m.start === 'boolean';
      case 'addTabs':
        return Array.isArray(m.tabIds) && m.tabIds.length <= 500 && m.tabIds.every((id) => Number.isInteger(id));
      case 'select':
        return isIds(m.ids) && typeof m.selected === 'boolean';
      case 'remove':
      case 'send':
        return isIds(m.ids);
      case 'preview':
        return isText(m.id, 100);
      case 'ask':
        return isText(m.text, 20_000) && (m.tabId === null || Number.isInteger(m.tabId));
      default:
        return typeof m.type === 'string' && PLAIN.has(m.type);
    }
  };
  return isWhole() ? (m as Request) : null;
}

/** Only the extension's own side panel, not a page, a content script or another extension. */
export function isPanel(sender: { id?: string; url?: string; tab?: unknown }, ownId: string, panelUrl: string): boolean {
  return sender.id === ownId && typeof sender.url === 'string' && sender.url.split(/[?#]/)[0] === panelUrl;
}
