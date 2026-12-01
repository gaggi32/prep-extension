// The messages between the extension and Prep (docs/PROTOCOL.md), and sending
// a file with them. What Prep says is checked too: no text from the other side
// is ever shown, only this extension's own words for its codes.

/** The oldest and newest protocol this extension speaks. */
export const PROTOCOLS: [number, number] = [1, 1];
export const FEATURES = ['resume', 'test', 'find'];

export const MESSAGES = {
  bad_message: 'Prep and the extension did not understand each other. Update both.',
  too_large: 'This file is too large for Prep.',
  unsupported_version: 'Prep and the extension don’t fit together. Update both.',
  update_prep: 'Prep is too old for this extension. Update Prep: Settings → System.',
  update_extension: 'This extension is too old for your Prep. Update the extension.',
  wrong_origin: 'Prep doesn’t know this extension. Set it up again in Prep: Settings → Browser extension.',
  not_paired: 'This browser isn’t connected to Prep. Click Connect.',
  denied: 'The connection was not allowed in Prep.',
  busy: 'Prep is busy with another request. Try again in a moment.',
  prep_unavailable: 'Prep isn’t running, or could not be started.',
  timeout: 'Prep did not answer in time.',
  unsupported_type: 'Prep can’t use this type of file.',
  type_mismatch: 'What was downloaded is not this type of file. It may be a sign-in or error page.',
  bad_offset: 'The transfer got out of step. Try again.',
  bad_hash: 'The file changed on its way to Prep. Try again.',
  store_full: 'Web imports in Prep is full. Delete some there, then try again.',
  disk_full: 'The disk is full.',
  cancelled: 'Cancelled.',
  internal: 'Something went wrong in Prep. Try again.',
  claude_setup: 'Claude isn’t ready in Prep. Look in Prep: Settings → Claude.',
  claude_limit: 'Your Claude limit is used up for now. Try again when it is back.',
  claude_failed: 'Claude gave no answer that could be used. Ask again, or in other words.',
  // These come from the extension itself.
  no_host: 'The browser can’t find Prep. Set up or repair the extension in Prep: Settings → Browser extension.',
  forbidden: 'The browser doesn’t let this extension reach Prep. Repair it in Prep: Settings → Browser extension.',
  disconnected: 'The connection to Prep ended. Try again.',
} as const;

export type Code = keyof typeof MESSAGES;

export class PrepError extends Error {
  constructor(readonly code: Code) {
    super(MESSAGES[code]);
  }
}

export const isCode = (code: unknown): code is Code => typeof code === 'string' && Object.hasOwn(MESSAGES, code);

/** The browser's reason why a connection ended. Its text is only looked at, never shown. */
export function disconnectCode(message: string | undefined): Code {
  if (/not found/i.test(message ?? '')) return 'no_host';
  if (/forbidden/i.test(message ?? '')) return 'forbidden';
  return 'disconnected';
}

export type Hello = {
  app: string;
  protocol: number;
  features: string[];
  limits: { file: number; chunk: number; open: number; store: number; used: number; sources: number };
  types: string[];
  paired: boolean;
  minExt: string;
  /** The version in Prep's folder for the direct install. Older Preps don't say. */
  installed?: string | null;
};

type Fields = Record<string, unknown>;
const isObject = (x: unknown): x is Fields => typeof x === 'object' && x !== null && !Array.isArray(x);
const isSize = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const isStrings = (x: unknown): x is string[] => Array.isArray(x) && x.length <= 100 && x.every((s) => typeof s === 'string' && s.length <= 50);
const isVersion = (x: unknown): x is string => typeof x === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(x);

export function readHello(x: Fields): Hello {
  const l = x.limits;
  const right =
    isVersion(x.app) &&
    isVersion(x.minExt) &&
    isSize(x.protocol) &&
    x.protocol >= PROTOCOLS[0] &&
    x.protocol <= PROTOCOLS[1] &&
    isStrings(x.features) &&
    isStrings(x.types) &&
    typeof x.paired === 'boolean' &&
    (x.installed === undefined || x.installed === null || isVersion(x.installed)) &&
    isObject(l) &&
    ['file', 'chunk', 'open', 'store', 'used', 'sources'].every((name) => isSize(l[name])) &&
    // Within what the browser lets through, and more than nothing.
    (l.chunk as number) >= 1024 &&
    (l.chunk as number) <= 512 * 1024;
  if (!right) throw new PrepError('bad_message');
  return x as unknown as Hello;
}

/** Whether version `a` is newer than `b`. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x![i] !== y![i]) return x![i]! > y![i]!;
  return false;
}

/** The part of a native messaging port that is used, so that tests can stand in for it. */
export type Port = {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage(cb: (message: unknown) => void): void;
  onDisconnect(cb: (reason: string | undefined) => void): void;
};

const ANSWER_MS = 30_000;

/** One connection to Prep. */
export class Connection {
  #waiting = new Map<string, { done: (fields: Fields) => void; failed: (err: Error) => void }>();
  #ended: Code | null = null;
  #used = Date.now();

  constructor(
    private readonly port: Port,
    onEnd: () => void = () => {},
  ) {
    port.onMessage((message) => this.#receive(message));
    port.onDisconnect((reason) => {
      this.#end(disconnectCode(reason));
      onEnd();
    });
  }

  /** How long nothing was asked or answered; 0 while an answer is awaited. */
  get idleMs(): number {
    return this.#waiting.size > 0 ? 0 : Date.now() - this.#used;
  }

  get isOpen(): boolean {
    return this.#ended === null;
  }

  #end(code: Code) {
    this.#ended ??= code;
    for (const { failed } of this.#waiting.values()) failed(new PrepError(code));
    this.#waiting.clear();
  }

  #receive(message: unknown) {
    if (!isObject(message) || message.v !== 1 || typeof message.id !== 'string' || typeof message.ok !== 'boolean') return this.close();
    this.#used = Date.now();
    const asked = this.#waiting.get(message.id);
    // Too late: it timed out.
    if (!asked) return;
    this.#waiting.delete(message.id);
    if (message.ok) asked.done(message);
    else asked.failed(new PrepError(isCode(message.code) ? message.code : 'internal'));
  }

  ask(type: string, fields: Fields = {}, ms = ANSWER_MS): Promise<Fields> {
    if (this.#ended) return Promise.reject(new PrepError(this.#ended));
    const id = crypto.randomUUID();
    this.#used = Date.now();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new PrepError('timeout'));
      }, ms);
      const settle =
        <T>(cb: (value: T) => void) =>
        (value: T) => {
          clearTimeout(timer);
          cb(value);
        };
      this.#waiting.set(id, { done: settle(resolve), failed: settle(reject) });
      try {
        this.port.postMessage({ ...fields, v: 1, id, type });
      } catch {
        this.#end('disconnected');
      }
    });
  }

  /** `start`: Prep may be started, which takes a while. */
  async hello(version: string, pairing: string | undefined, start: boolean): Promise<Hello> {
    const fields = { ext: version, protocols: PROTOCOLS, features: FEATURES, start, ...(pairing ? { pairing } : {}) };
    return readHello(await this.ask('hello', fields));
  }

  /** Asks the user in Prep. Returns the secret to keep. */
  async pair(): Promise<string> {
    // A little longer than Prep waits.
    const { pairing } = await this.ask('pair', {}, 130_000);
    if (typeof pairing !== 'string' || !/^[0-9a-f]{64}$/.test(pairing)) throw new PrepError('bad_message');
    return pairing;
  }

  close() {
    this.#end('disconnected');
    this.port.disconnect();
  }
}

export type Outgoing = {
  /** Kept with the item: the same again after a break goes on, and is never a second file. */
  transfer: string;
  name: string;
  kind: string;
  data: Blob;
  source: { title: string; url: string };
  test?: boolean;
};

export async function sha256(data: Blob): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', await data.arrayBuffer());
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function base64(bytes: Uint8Array): string {
  let text = '';
  // In parts: a call takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Send one file. It goes on where an earlier try stopped. */
export async function sendFile(
  prep: Connection,
  hello: Hello,
  file: Outgoing,
  onProgress: (sent: number) => void = () => {},
  signal?: AbortSignal,
): Promise<{ item: string; duplicate: boolean }> {
  const { data, transfer } = file;
  // Prep checks this too. Here it saves the way.
  if (!hello.types.includes(file.kind)) throw new PrepError('unsupported_type');
  if (data.size > hello.limits.file) throw new PrepError('too_large');
  const stop = async () => {
    if (!signal?.aborted) return;
    await prep.ask('cancel', { transfer }).catch(() => {});
    throw new PrepError('cancelled');
  };
  const begun = await prep.ask('begin', {
    transfer,
    name: file.name.slice(0, 200),
    kind: file.kind,
    size: data.size,
    sha256: await sha256(data),
    source: { title: file.source.title.slice(0, 300), url: file.source.url },
    ...(file.test ? { test: true } : {}),
  });
  if (typeof begun.done === 'string') return { item: begun.done, duplicate: false };
  let at: unknown = begun.offset;
  const isPlace = (x: unknown): x is number => isSize(x) && x <= data.size;
  while (isPlace(at) && at < data.size) {
    await stop();
    const piece = new Uint8Array(await data.slice(at, at + hello.limits.chunk).arrayBuffer());
    const { offset } = await prep.ask('chunk', { transfer, offset: at, data: base64(piece) });
    // It has to get on, or this would never end.
    if (!isPlace(offset) || offset <= at) throw new PrepError('bad_offset');
    at = offset;
    onProgress(offset);
  }
  if (at !== data.size) throw new PrepError('bad_offset');
  await stop();
  // Prep reads the whole file again.
  const { item, duplicate } = await prep.ask('commit', { transfer }, 120_000);
  if (typeof item !== 'string' || typeof duplicate !== 'boolean') throw new PrepError('bad_message');
  return { item, duplicate };
}
