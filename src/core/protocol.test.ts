import { describe, expect, it, vi } from 'vitest';

import { Connection, disconnectCode, isNewer, MESSAGES, readHello, sendFile, sha256, type Hello, type Port } from './protocol';

type Message = Record<string, unknown>;

const HELLO: Hello = {
  app: '0.4.0',
  protocol: 1,
  features: ['resume'],
  limits: { file: 5000, chunk: 1024, open: 4, store: 1e6, used: 0, sources: 40 },
  types: ['md', 'pdf'],
  paired: true,
  minExt: '0.1.0',
};

/** A stand-in for Prep: `answer` gives the fields, or null for no answer. */
function prep(answer: (m: Message) => Message | null) {
  const asked: Message[] = [];
  let receive: (m: unknown) => void = () => {};
  let end: (reason?: string) => void = () => {};
  const port: Port = {
    postMessage(m) {
      const message = m as Message;
      asked.push(message);
      const fields = answer(message);
      if (fields) queueMicrotask(() => receive({ v: 1, id: message.id, ok: true, ...fields }));
    },
    disconnect: () => {},
    onMessage: (cb) => void (receive = cb),
    onDisconnect: (cb) => void (end = cb),
  };
  return { connection: new Connection(port), asked, end: (why?: string) => end(why), say: (m: unknown) => receive(m) };
}

/** It keeps what comes, as Prep does. */
function receiver(start = 0) {
  const got = new Uint8Array(5000);
  let at = start;
  return {
    got: () => got.slice(0, at),
    answer(m: Message): Message {
      if (m.type === 'begin') return { offset: at };
      if (m.type === 'chunk') {
        const bytes = Uint8Array.from(atob(m.data as string), (c) => c.charCodeAt(0));
        got.set(bytes, m.offset as number);
        at = (m.offset as number) + bytes.length;
        return { offset: at };
      }
      return m.type === 'commit' ? { item: 'i', duplicate: false } : {};
    },
  };
}

const bytes = Uint8Array.from({ length: 2500 }, (_, i) => i % 256);
const file = { transfer: 't', name: 'a.pdf', kind: 'pdf', data: new Blob([bytes]), source: { title: 'A', url: '' } };

describe('sending a file', () => {
  it('sends all of it in pieces, with its hash', async () => {
    const r = receiver();
    const p = prep(r.answer);
    const progress: number[] = [];
    const done = await sendFile(p.connection, HELLO, file, (n) => progress.push(n));
    expect(done).toEqual({ item: 'i', duplicate: false });
    expect(r.got()).toEqual(bytes);
    expect(progress).toEqual([1024, 2048, 2500]);
    expect(p.asked.map((m) => m.type)).toEqual(['begin', 'chunk', 'chunk', 'chunk', 'commit']);
    expect(p.asked[0]).toMatchObject({ v: 1, size: 2500, sha256: await sha256(file.data), kind: 'pdf' });
    expect(new Set(p.asked.map((m) => m.id)).size).toBe(5);
  });

  it('goes on where it stopped, and sends nothing that is done', async () => {
    const half = prep(receiver(2048).answer);
    await sendFile(half.connection, HELLO, file);
    expect(half.asked.filter((m) => m.type === 'chunk').map((m) => m.offset)).toEqual([2048]);
    const done = prep(() => ({ done: 'i' }));
    expect(await sendFile(done.connection, HELLO, file)).toEqual({ item: 'i', duplicate: false });
    expect(done.asked).toHaveLength(1);
  });

  it('keeps to Prep’s limits without asking', async () => {
    const p = prep(() => ({}));
    const send = (changes: object) => sendFile(p.connection, HELLO, { ...file, ...changes });
    await expect(send({ kind: 'exe' })).rejects.toMatchObject({ code: 'unsupported_type' });
    await expect(send({ data: new Blob([new Uint8Array(5001)]) })).rejects.toMatchObject({ code: 'too_large' });
    expect(p.asked).toHaveLength(0);
  });

  it('can be cancelled, and tells Prep', async () => {
    const stop = new AbortController();
    const p = prep(receiver().answer);
    const sent = sendFile(p.connection, HELLO, file, () => stop.abort(), stop.signal);
    await expect(sent).rejects.toMatchObject({ code: 'cancelled' });
    expect(p.asked.map((m) => m.type)).toEqual(['begin', 'chunk', 'cancel']);
  });

  it('never goes on for ever when Prep’s answers make no sense', async () => {
    for (const offset of [0, -1, 9999, 1.5, '1024', undefined]) {
      const p = prep((m) => (m.type === 'begin' ? { offset: 0 } : { offset }));
      await expect(sendFile(p.connection, HELLO, file)).rejects.toMatchObject({ code: 'bad_offset' });
    }
    const p = prep(() => ({ offset: 9999 }));
    await expect(sendFile(p.connection, HELLO, file)).rejects.toMatchObject({ code: 'bad_offset' });
  });
});

describe('the connection', () => {
  it('shows only its own words for what went wrong', async () => {
    for (const [code, expected] of [['store_full', 'store_full'], ['<b>evil</b>', 'internal'], ['toString', 'internal']]) {
      const p = prep(() => null);
      const asked = p.connection.ask('show');
      p.say({ v: 1, id: p.asked[0]!.id, ok: false, code });
      await expect(asked).rejects.toMatchObject({ code: expected, message: MESSAGES[expected as 'internal'] });
    }
  });

  it('ends what waits when the browser closes it, and says why', async () => {
    const p = prep(() => null);
    const asked = p.connection.ask('show');
    p.end('Specified native messaging host not found.');
    await expect(asked).rejects.toMatchObject({ code: 'no_host' });
    await expect(p.connection.ask('show')).rejects.toMatchObject({ code: 'no_host' });
    expect(p.connection.isOpen).toBe(false);
    expect(disconnectCode('Access to the specified native messaging host is forbidden.')).toBe('forbidden');
    expect(disconnectCode('Native host has exited.')).toBe('disconnected');
    expect(disconnectCode(undefined)).toBe('disconnected');
  });

  it('closes on an answer it can’t read, and ignores late ones', async () => {
    const p = prep(() => null);
    p.say({ v: 1, id: 'late', ok: true });
    expect(p.connection.isOpen).toBe(true);
    const asked = p.connection.ask('show');
    p.say('what?');
    await expect(asked).rejects.toMatchObject({ code: 'disconnected' });
  });

  it('is idle only when no answer is awaited', async () => {
    vi.useFakeTimers();
    const p = prep(() => null);
    const asked = p.connection.ask('pair', {}, 130_000);
    await vi.advanceTimersByTimeAsync(100_000);
    expect(p.connection.idleMs).toBe(0);
    p.say({ v: 1, id: p.asked[0]!.id, ok: true });
    await asked;
    await vi.advanceTimersByTimeAsync(70_000);
    expect(p.connection.idleMs).toBe(70_000);
    vi.useRealTimers();
  });

  it('doesn’t wait for ever', async () => {
    vi.useFakeTimers();
    const asked = prep(() => null).connection.ask('show');
    const seen = expect(asked).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(30_000);
    await seen;
    vi.useRealTimers();
  });

  it('checks what Prep says about itself', async () => {
    expect(readHello({ ...HELLO })).toEqual(HELLO);
    for (const wrong of [
      { app: 'x' },
      { installed: '<b>' },
      { protocol: 2 },
      { types: 'pdf' },
      { paired: 1 },
      { limits: null },
      { limits: { ...HELLO.limits, chunk: 0 } },
      { limits: { ...HELLO.limits, chunk: 1e7 } },
      { limits: { ...HELLO.limits, file: -1 } },
    ]) {
      expect(() => readHello({ ...HELLO, ...wrong })).toThrow(MESSAGES.bad_message);
    }
    expect(readHello({ ...HELLO, installed: '0.2.0' }).installed).toBe('0.2.0');
    expect([isNewer('0.10.0', '0.9.9'), isNewer('1.0.0', '1.0.0'), isNewer('0.9.0', '1.0.0')]).toEqual([true, false, false]);
    const p = prep(() => ({ pairing: 'short' }));
    await expect(p.connection.pair()).rejects.toMatchObject({ code: 'bad_message' });
  });
});
