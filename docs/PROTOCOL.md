# Protocol 1

How the extension talks to Prep. Code: `src/core/protocol.ts` here, and in Prep
`src-tauri/src/browser.rs` (messages), `imports.rs` (files) and `bridge/` (the helper).

```
extension ── native messaging ── helper ── named pipe (Windows) or socket (macOS) ── Prep
```

Each message is a 32-bit length in the computer's byte order, then JSON in UTF-8, 1 MiB at
most both ways. The host is `com.gaggi32.prep` (development: `com.gaggi32.prep.dev`). The helper
checks the caller's origin, then first sends Prep `{"bridge":1,"origin":"chrome-extension://<id>/"}`
and passes all other messages on. It answers itself only with `wrong_origin`,
`prep_unavailable` or `internal`.

## Messages

Requests have `"v": 1`, an `id` (a new UUID) and a `type`. Unknown types and fields are refused.
Answers have the same `v` and `id`, and either `"ok": true` with fields, or `"ok": false` with a
`code`. Each side has its own text for each code and never shows the other's.

| `type` | Fields | Answer |
|---|---|---|
| `hello` (first) | `ext` version, `protocols` `[oldest, newest]`, `features`; optional `pairing`, `start` | `app`, `protocol`, `features`, `limits`, `types`, `paired`, `minExt`, `installed` |
| `pair` | | `pairing`, after the user allows it in Prep (waits up to 2 minutes) |
| `begin` | `transfer` (UUID), `name`, `kind`, `size`, `sha256`, `source` `{title, url}`; optional `test` | `offset` to go on from, or `done` with the import's id |
| `chunk` | `transfer`, `offset`, `data` (base64) | `offset` |
| `commit` | `transfer` | `item`, `duplicate` |
| `cancel` | `transfer` | |
| `show` | | |
| `ask` (feature `find`) | `question` | `ask` (UUID) |
| `answer` | `ask` | `reply`, or `null` while Claude is still choosing |
| `stopAsk` | `ask` | |

- `start: true` lets the helper start Prep. Only a `hello` can do that.
- `pairing` is a secret of 64 hex digits. Prep keeps only its hash. Without one it knows,
  only `hello` and `pair` work. Disconnecting in Prep also affects open connections.
- `limits` (bytes): `file`, `chunk` (before base64), `store`, `used`; and `open` (transfers at
  once) and `sources` (files per pack).
- `installed` is the version in Prep's folder for direct installs, or `null`.
- `test: true` marks the setup's test file. It is checked as any other, but never listed.

## Asking

`question` is one of these, and `reply` has the same `kind`:

| `kind` | `question` | `reply` |
|---|---|---|
| `plan` | `now`, `before` (the user's messages), `host`, `part`, `searched` | `do` (`search`, `choose` or `talk`), `whole`, `find`, `wants`, `title`, `text` |
| `choose` | `wants`, `items` `[{n, name, kind, section, note}]` | `include` `[n]` |
| `pick` | `wants`, `pages` `[{page, title, passages: [[n, text]]}]` | `keep` `[n]`, `order` `[page]` |

`plan` has nothing of a website but its host, so no page can make a search start. Its reply is
Claude's own text, shown as plain text: the one text of the other side that is. The others only
have numbers from their question. A number is used once. Prep writes the prompt; the extension
can't send one. Both sides check each reply.

Prep's limits in bytes: 4000 for `now`, `wants` and each of 20 in `before`, 2000 for the other
fields, 1500 items, 500 pages, 10,000 passages, 600,000 in all.

One question is answered at a time (`busy`). Only the browser that asked gets the answer, as
often as it wants until the next question. When nobody has asked for the answer for 30 seconds,
Prep stops Claude.

## Transfers

- The same `begin` again goes on where the transfer stopped, or says `done`. Another file
  under the same id is `bad_message`. Prep keeps an unfinished file for 24 hours, and
  recognises a finished transfer for 30 days, also when its import was deleted.
- A chunk Prep has already changes nothing. One that leaves a gap is `bad_offset`.
- `commit` checks size, SHA-256 and content. After `bad_hash` or `type_mismatch`, what was
  sent is deleted, and the next `begin` starts over. An identical file is kept once
  (`duplicate: true`).
- A browser reaches only its own transfers.

## Codes

`bad_message`, `too_large`, `unsupported_version`, `update_prep`, `update_extension`,
`wrong_origin`, `not_paired`, `denied`, `busy`, `prep_unavailable`, `timeout`,
`unsupported_type`, `type_mismatch`, `bad_offset`, `bad_hash`, `store_full`, `disk_full`,
`cancelled`, `internal`, and for `answer` also `claude_setup`, `claude_limit`, `claude_failed`.

## Versions

Both sides speak a range of protocols, and the newest shared one is used. If there is none,
the answer is `update_prep` or `update_extension`. Something that can be left out becomes a
feature or an optional field in an **answer**. Prep refuses unknown fields in requests, so
the extension may only send a new one when `features` in `hello` says so.

**Safe order:** first release a Prep that speaks the old and the new protocol, then the
extension. Drop a protocol only when no supported release needs it.
