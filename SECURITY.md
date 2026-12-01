# Security

## Report a problem

Please report it privately: on GitHub, open **Security → Report a vulnerability**. Don't open
a public issue, and don't send real logins, cookies, course pages or personal data. An
invented page that shows the problem is best.

Only the newest release gets fixes.

## How it is built

- Page HTML never runs in the extension. Downloaded pages are parsed without running or
  loading anything, and everything from a site is shown as plain text.
- Web pages and content scripts can't send the worker messages. It only accepts whole, known
  requests from its own side panel.
- The extension has access to all websites, but reads or asks for something only after a click
  or a question. Requests are only GET. Every redirect is checked
  before it is followed. Risky links are skipped, and a scan stays in the scope the user saw.
- It talks to Prep through native messaging and a local connection for the same user. No
  port is opened. The browser, the helper and Prep each check the extension's exact id.
- Prep treats everything it receives as untrusted: it makes the file names and checks
  size, hash and content. The extension can't name a path, see packs or change settings.
- **A page can't start a search.** Your message does: Claude plans it from your words and the
  website's name only. That question has no field for anything of a page, and Prep refuses one.
- Prep starts Claude with **no tools**, in an empty folder, with its own fixed instructions.
  About pages, Claude answers only with numbers from a list. Prep and the extension both check
  them. The extension copies the passages with these numbers word for word. So text on a page
  that is meant to steer Claude can make it choose wrongly, but not do anything, and not write
  anything into the document. A page's own text can be in it, as in any file you add.
- Nothing is sent to Web imports without a click.
- Direct installs are signed with a key of their own, and Prep checks that before
  unpacking anything. No private key is in this repository.

## What it doesn't protect against

- **A harmful program that runs as you.** It can pretend to be the extension or read your
  files directly. An extension's id is public, not a secret. The question in Prep only makes
  sure that you notice a new connection.
- **A site where just opening a page changes something.** No list of links can be complete.
- **Harmful content in a file.** Prep checks that a file is of its type, not that it is
  safe. Claude works on packs without a shell or network tools.

The full threat model is in Prep's
[docs/EXTENSION.md](https://github.com/gaggi32/prep/blob/main/docs/EXTENSION.md).
