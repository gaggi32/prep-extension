# Collect for Prep (browser extension)

Manifest V3 extension for Chrome and Edge, in strict TypeScript: the user says what they need
from a website, Claude chooses (through Prep), and what is chosen goes to Prep on the same computer.
**It is a chat** (the owner, 2026-12-01): the user says what they need, the extension goes through
the website's pages by itself, and the result is one document and few files. Keep it small:
something new should be what one can say, not a button. **No lists of sources in the panel**
(the owner, 2026-12-01): only the chat and what is for Prep. A search goes through all pages,
up to the hard limits.

## Commands
- `npm ci --ignore-scripts` once, then `npx puppeteer browsers install chrome` (into `.cache/`).
- `npm run build -- dev` makes `dist/dev`. `test` has a host of its own: never give it to anyone.
- `npm run typecheck`, `npm test` (Vitest in `src/`).
- `npm run test:browser`, `npm run test:scan`: the built extension in Chrome for Testing, headless.
- `npm run test:native`: Chromium with Prep's real helper, in Docker.
- `npm run test:prep -- <folder of the test app's prep.exe> [pictures]`: with the real Prep
  (Windows). `PREP_REAL_CLAUDE=1` also asks the real Claude. How to build that app: top of Prep's `scripts/browser-e2e.mjs`.
- `npm run package` (needs `directKey`), `-- stores`, `-- check` (a throwaway key, into `release-check/`).

## Layout
- `src/core/`: no browser APIs, all tested. `urls.ts` (what may be opened, scopes, cleaned
  links), `fetch.ts` (downloads and redirects), `scan.ts`, `markdown.ts`, `items.ts`,
  `protocol.ts`, `ask.ts` (the three questions, without addresses, and the checks of the replies),
  `condense.ts` (pages to numbered passages, and the kept ones to a document, word for word).
  `src/adapters/`: platforms.
- `src/worker/`: `main.ts` (answers the panel), `prep.ts` (the connection), `scan.ts`, `chat.ts`
  (plan, search, choose, pick, document), `net.ts` (webRequest), `db.ts` (IndexedDB). `src/offscreen/` parses pages, `src/content/read.ts`
  runs in pages, `src/panel/` is the UI, `src/messages.ts` what the panel may ask.
- **Prep can do this by itself too** (its `src/lib/site/`), with exact copies of `src/core/`
  (except `protocol.ts`), `src/adapters/`, and `chat.ts`, `scan.ts` and `db.ts` of
  `src/worker/`. Nothing of the browser's in them: `worker/browser.ts`, `net.ts` and `main.ts` bring
  that in. Change them in both repos; Prep's `sync.test.ts` compares them.
- `spike/`: M0's experiments, and `dev-key.json` (a **public** key; its private half was never kept).

## Rules
- **The repo will be public: only invented content.** No real school, course, person, login,
  page or user path, also not in pictures. The author is the GitHub noreply address (set for
  this repo). No private key here, ever.
- No `innerHTML`, remote code or runtime dependency. Text from sites only becomes text (`panel/dom.ts`).
- Content scripts have no message channel: results come back through `executeScript`.
- Every request goes through `core/fetch.ts`. `isRisky` comes first, whatever an adapter says.
  A redirect whose target wasn't seen isn't followed.
- It has access to all websites (the owner's decision). Read or ask for something only after a
  click or a question. `chrome.permissions.request` goes right in the click, before any `await`.
- **Only the user's words start a search.** Nothing of a website may ever get into the `plan`
  question. About pages, Claude only answers with numbers, and never writes the document.
- **Never lose something without saying so**: the first of what is repeated is kept, no part is
  left out because an answer made no sense, and what was too much is counted. Choosing changes
  all or nothing.
- Found items have `search` and `place`; `out` is the user's, and no later choice changes it.
- No address goes to Claude but the host.
- A request to a site needs a time limit (`QUIET_MS`, below 30 s, or Chrome stops the worker), and
  the panel has to say what it waits for.
- The worker can be stopped at any time: save every step, and never go on without a click.
- Only our own texts are shown or logged (`Told`, `MESSAGES`, `FETCH_MESSAGES`), never an
  address, a page's text or another side's message. The only exception is Claude's reply, as text.
- Limits and types come from Prep (`hello`), never from here.
- Open the panel with `action.onClicked` and `sidePanel.open`, which also works where there is no side panel.
- Protocol changes: both repos and `docs/PROTOCOL.md` together. Prep is released first.

## Testing
- Never write to the registry keys of real browsers, also not under another name. Chrome for
  Testing reads the same ones, so the Windows tests pass messages on themselves.
- Never use a real browser profile or open a visible window. Tests download into their own folder.
- A flaky test is a bug to find, not to run again: one showed that the list's order was random.

## Only the owner can do
Make the keys and ids; create the repo and make it public; push, tag and
release; submit to the stores; test on real browsers, macOS and school sites. Steps: `docs/RELEASING.md`.
