# Privacy

**The extension sends what you choose only to Prep on your own computer.** There is no
server, no account, no analytics and no advertising. Its developer receives nothing.

## What it reads, and when

- **The page you are on**, when you click one of the buttons under "Collect" or plan a scan.
- **Open tabs you pick**, after you allow access to their sites. If you choose it, also the links to files on them, or a scan that starts there.
- **What you look for in a scan**: your words stay on this device with the scan, and are never sent to a website or to Prep. Clear history removes them.
- **Pages and files on a site you allowed**, when you send or save files from there, start
  or resume a scan, or check for changes. The browser uses your sign-in for these requests,
  as when you open the page yourself. The site can see them.
- **Where redirects lead.** For its own requests, the extension reads only the `Location`
  header.

It never reads or saves passwords, cookies or sign-in headers, and has no access to your
browsing history.

## What it keeps, on this device only

| What | Until when |
|---|---|
| Collected items and their content | You remove them. After sending, only the name, title, cleaned link and status stay. |
| Links of files not sent yet. The full link is needed to download the file, so it can contain an access key. | They are sent or you remove them |
| The last scan, with its pages' addresses, so that it can go on | The next scan, or **Clear history** |
| Scan history: hashes of addresses and of content | **Clear history** |
| A random secret that connects this browser to Prep, Prep's limits, and the sites where you confirmed a scan | You remove the extension |

Removing the extension from the browser deletes all of this. Nothing is synced.

Links sent to Prep or written into collected pages as their source have sign-in names,
fragments and parameters that look like secrets (such as tokens and session ids) removed.
This can't recognise every secret. Links inside a page's own text stay as they are.

## What Prep does with it

Prep keeps the files in **Web imports** on your computer until you delete them. **When you
make a pack with them, Claude processes them** under your own Claude account. Nothing goes to
Claude before that. If you download the extension through Prep, Prep also contacts GitHub
for its releases.

## Permissions

The README lists what each one is for. Access to a site is asked for only when it is needed,
and you can remove it under **Access and privacy** in the side panel.

## Questions

Open an issue on GitHub, without any private information in it.
