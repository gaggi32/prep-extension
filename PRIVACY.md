# Privacy

**Files go only to Prep on your own computer, when you click Add. When you ask for something
in your own words, Prep also passes it to Claude, under your own Claude account.** There is
no server of ours, no account, no analytics and no advertising. The developer receives nothing.

## What it reads, and when

The extension has access to all websites, so that you don't have to allow each one. It uses
it only for these things:

- **Open tabs you pick** under **+**. It shows you the titles of your tabs there. It always
  shows which website is in the open tab, but doesn't read the page for that.
- **Pages of a website**, when you ask for something there or
  resume a search, and **files**, when you add them to
  Prep. The browser uses your sign-in for these requests, as when you open the page
  yourself. The site can see them.
- **Where redirects lead.** For its own requests, the extension reads only the `Location`
  header.

It never reads or saves passwords, cookies or sign-in headers, and has no access to your
browsing history.

## What Claude gets

When you ask: what you wrote, your last messages, and the name of the website (such as
`school.example`). Nothing of its pages.

After a search, or when you change what you want:

- of all pages and files that were found: name, type and section, and the first lines of pages,
- **the text of all pages that may fit.**

Addresses in those texts are taken out. Other private things in a page's text can't be
recognised, so **don't search websites with private information**. Files aren't included. Claude
has no tools and can't open anything. Prep doesn't keep the questions. What Anthropic keeps
depends on your Claude account.

## What it keeps, on this device only

| What | Until when |
|---|---|
| Pages that were searched, what was made from them, and links to files | **More → New chat**. After sending, only the name, title, cleaned link and status stay. |
| Links of files not sent yet. The full link is needed to download the file, so it can contain an access key. | They are sent or you remove them |
| The chat (the last 60 messages) | **More → New chat** |
| The last search, with its pages' addresses, so that it can go on | The next search, or **New chat** |
| Hashes of searched addresses and of their content, to see what changed | **New chat** |
| A random secret that connects this browser to Prep, and Prep's limits | You remove the extension |

Removing the extension from the browser deletes all of this. Nothing is synced.

Links sent to Prep or written into collected pages as their source have sign-in names,
fragments and parameters that look like secrets (such as tokens and session ids) removed.
This can't recognise every secret. Links inside a page's own text stay as they are.

## What Prep does with it

Prep keeps the files in **Web imports** on your computer until you delete them. **When you
make a pack with them, Claude processes them** under your own Claude account. If you download the extension through Prep, Prep also contacts GitHub
for its releases.

## Permissions

The README lists what each one is for. You can limit the access to websites in the browser:
open the extension's details, then **Site access**. The panel says when it is missing.

## Questions

Open an issue on GitHub, without any private information in it.
