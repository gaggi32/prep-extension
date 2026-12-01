// Stands in for Prep and Claude, in the extension's worker. It is gone when
// the worker is stopped, and has to be put there again.

/** `worker.evaluate` can then set `replies.plan`, `.choose` and `.pick`, or `code` for an error. */
export async function standIn(worker) {
  await worker.evaluate(() => {
    globalThis.asked = [];
    globalThis.sent = [];
    globalThis.stopped = 0;
    globalThis.code = null;
    globalThis.features = ['resume', 'test', 'find'];
    globalThis.replies = {
      plan: (q) => ({ do: q.searched ? 'choose' : 'search', whole: false, find: '', wants: q.now, title: 'Velo', text: `Plan: ${q.now}` }),
      choose: (q) => ({ include: q.items.filter((i) => i.kind === 'page').map((i) => i.n) }),
      pick: (q) => ({ keep: q.pages.flatMap((p) => p.passages.map(([n]) => n)), order: [] }),
    };
    const begun = new Map();
    const questions = new Map();
    const answers = {
      hello: () => ({
        app: '0.6.0', protocol: 1, features: globalThis.features, types: ['pdf', 'png', 'jpg', 'jpeg', 'txt', 'md'], paired: true,
        minExt: '0.1.0', installed: null,
        limits: { file: 1e8, chunk: 262144, open: 4, store: 2e9, used: 0, sources: 40 },
      }),
      ask: ({ question }) => {
        const ask = crypto.randomUUID();
        globalThis.asked.push(question);
        questions.set(ask, question);
        return { ask };
      },
      answer: ({ ask }) => {
        const q = questions.get(ask);
        const reply = globalThis.replies[q.kind](q);
        return { reply: reply && { kind: q.kind, ...reply } };
      },
      stopAsk: () => ((globalThis.stopped += 1), {}),
      begin: (m) => (begun.set(m.transfer, m), { offset: 0 }),
      chunk: ({ transfer }) => ({ offset: begun.get(transfer).size }),
      commit: ({ transfer }) => (globalThis.sent.push(begun.get(transfer).name), { item: 'x', duplicate: false }),
      cancel: () => ({}),
      show: () => ({}),
    };
    chrome.runtime.connectNative = () => {
      const gets = [];
      const answer = (m) =>
        m.type === 'answer' && globalThis.code
          ? { v: 1, id: m.id, ok: false, code: globalThis.code }
          : { v: 1, id: m.id, ok: true, ...answers[m.type](m) };
      return {
        postMessage: (m) => setTimeout(() => gets.forEach((cb) => cb(answer(m))), 5),
        disconnect: () => {},
        onMessage: { addListener: (cb) => gets.push(cb) },
        onDisconnect: { addListener: () => {} },
      };
    };
  });
}
