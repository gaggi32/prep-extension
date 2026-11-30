# Collect for Prep

The browser extension for [Prep](https://github.com/gaggi32/prep). Choose course materials
on websites where you are signed in, look through them, and send them to Prep on your
computer. It is made for Google Chrome and Microsoft Edge on Windows and macOS. Brave, Vivaldi,
Opera and Chromium can be chosen too. Firefox and Safari don't work.

> **Not released yet.** See [what hasn't been tested](#what-hasnt-been-tested).

![The side panel: collecting and choosing materials, with an invented course](docs/images/panel.png)

## What it does

- **Collects** this page as Markdown (headings, lists, tables, code, formulas), selected
  text, a part you pick, linked files, pictures, a screenshot of what you see, open tabs you
  choose, or a list of links.
- **Scans a course**, slowly and within limits you see first. It pauses when the site asks
  it to or your sign-in expires, and goes on only when you click Resume. **Check for
  changes** compares with the last scan, only when you click it.
- **Lets you choose**: search, filter, sort, preview, rename, and combine pages into one file.
  Nothing is sent before you click **Send to Prep**.
- **Sends** straight to Prep, which starts if it is closed. Files wait there in **Web
  imports** until you add them to a pack. Without Prep, save them to Downloads.

![The choices before a website scan](docs/images/scan.png)

## Install

You need Prep 0.4.1 or newer, and a browser with Chromium 116 or newer.

1. In Prep, open **Settings → browser extension → set up extension**.
2. Follow the steps there. Prep downloads the extension, checks its signature and shows its folder.
3. In the browser, you turn on **Developer mode**, click **Load unpacked** and choose that folder.
4. Connect, allow it in Prep, and wait until it says **Connected**.

Developer mode has to stay on while you use this kind of install. If you stop using the
extension, remove it in the browser and turn Developer mode off again. A store version,
which doesn't need it, isn't available yet.

## Update

In Prep, open the same page, click **check for updates**, then **update extension**. Prep
says first if a version can ask for something new. Then click **Reload to update** in the side
panel. You can go back to the version before.

| Extension | Needs Prep | Protocol |
|---|---|---|
| 0.1 | 0.4.1 or newer | 1 |

If two versions don't fit, the extension says which one to update.

## Limits

- Prep takes PDF, PNG, JPG, TXT, MD, DOCX and PPTX, up to 100 MB each, and 40 files per pack.
  Prep tells the extension these limits.
- A scan covers 2 levels and 100 pages unless you change it, and never more than 5 and 500.
- It never submits forms or clicks on pages. It skips links that look like signing out,
  changing, joining, handing in, tests, marks, messages or people. **It can't recognise every
  such link: on some sites, just opening a page changes something.** Opening pages can also
  mark them as viewed. Only scan sites you are allowed to scan.
- It doesn't get around access rules, CAPTCHAs, download blocks or copy protection.
- Pages that only show their content with scripts can't be scanned. Open such a page and
  use **This page**.
- A change in a file that is only linked isn't noticed, because finding it would mean
  downloading the file. Deleted pages aren't noticed either.
- Redirects to another site, and from https to http, aren't followed.
- There is no full-page screenshot.

## Permissions

| Permission | What for |
|---|---|
| `activeTab`, `scripting` | Read the page you are on, after you click the icon |
| `sidePanel` | The panel |
| `nativeMessaging` | Talk to Prep on this computer |
| `storage`, `unlimitedStorage` | Keep what you collected until you send or remove it |
| `offscreen` | Read downloaded pages without running them |
| A site (asked for when needed) | Download the files you chose there, scan a website, or read tabs you picked |
| `webRequest` (asked for when needed) | See where a site redirects the extension's own requests, before following |
| `tabs` (asked for when needed) | Show your open tabs, so you can choose some |
| `downloads` (asked for when needed) | Save to Downloads |

You can remove each site under **Access and privacy** in the panel. More: [PRIVACY.md](PRIVACY.md).

## If something doesn't work

| What you see | What to do |
|---|---|
| The browser can't find Prep | In Prep, open the extension's page and click **repair**. Then close the browser completely and open it again. |
| The browser doesn't let this extension reach Prep | It isn't the extension from Prep's folder. Remove it, then add that folder again. |
| This browser isn't connected | Click **Connect**, then **Allow** in Prep. |
| The extension can't read this page | Click its icon in the toolbar on that page. It can't read the browser's own pages or its store. |
| The extension is switched off | Turn on Developer mode, then switch the extension on. |
| Developer mode is locked | A school or company manages the browser. Ask them. |
| A file "may be a sign-in or error page" | Sign in on the site, then click **Retry failed**. |
| No access to a site | Click Send again, then allow it when the browser asks. |

In Prep, **show diagnostics** gives you a text for a report. It has no names, addresses or content.

## What hasn't been tested

So far, all tests used invented pages in Chrome for Testing (Windows) and Chromium (Linux). Not tested yet:

- Google Chrome and Microsoft Edge themselves, and the oldest supported version (116)
- Brave, Vivaldi, Opera and Chromium with Prep on Windows or macOS. Their way to find Prep is pieced
  together from sources that differ. Where there is no side panel, a small window opens instead
- macOS
- **Any real school platform.** The Moodle part was only tested on invented pages. ILIAS,
  SharePoint and others have nothing of their own, only the general scanner.
- Screen readers, and the browser's own permission questions

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md), the [protocol](docs/PROTOCOL.md) and
[how releases are made](docs/RELEASING.md). Report security problems as
[SECURITY.md](SECURITY.md) says.

## Licence

You are welcome to install and use the extension. The source code is public so that anyone can
read it, but it has no open-source licence.
