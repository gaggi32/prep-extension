# Collect for Prep

The browser extension for [Prep](https://github.com/gaggi32/prep). Say which course materials
you need from a website, also one where you are signed in, and add them to Prep on your
computer. It is made for Google Chrome and Microsoft Edge on Windows and macOS. Brave, Vivaldi,
Opera and Chromium can be chosen too. Firefox and Safari don't work.

> **Not released yet.** See [what hasn't been tested](#what-hasnt-been-tested).

![The side panel: collecting and choosing materials, with an invented course](docs/images/panel.png)

## What it does

- **Say what you need**, and what not, such as "all about brakes, no solutions". The extension
  goes through the course, section or website you are on, and shows how far it is.
- **Get little, not everything.** Claude chooses the pages that fit, and in them the parts that
  fit. Those are put into **one document, word for word**, in the order to learn them and with
  their sources. Nothing is rewritten, so nothing is made up. What is on several pages is there
  once. Of the files, only those you need are chosen, such as the final one of three versions.
- **Change it**: "also week 3" or "with the solutions" needs no new search. What you take
  out stays out. The panel is only a chat and the result, with no lists of sources.
- **Add to Prep** sends what is chosen. Prep starts if it is closed, and keeps it in **Web
  imports** until you add it to a pack. Claude works through Prep, under your own account.

![A search](docs/images/scan.png)

## Install

You need Prep 0.6.0 or newer, and a browser with Chromium 116 or newer.

1. In Prep, open **Settings → browser extension → set up extension**.
2. Click your browser. Prep downloads the extension, checks its signature and shows its folder.
3. In the browser, turn on **Developer mode**, click **Load unpacked** and choose that folder.
4. Click the extension, then **Connect**, and **Allow** in Prep.

Developer mode has to stay on while you use this kind of install. If you stop using the
extension, remove it in the browser and turn Developer mode off again. A store version,
which doesn't need it, isn't available yet.

## Update

In Prep, open the same page, then **Manage**, click **check for updates**, then **update extension**. Prep
says first if a version can ask for something new. Then click **Reload to update** in the side
panel. You can go back to the version before.

| Extension | Needs Prep | Protocol |
|---|---|---|
| 0.1 | 0.6.0 or newer | 1 |

If two versions don't fit, the extension says which one to update.

## Limits

- Prep takes PDF, PNG, JPG, TXT, MD, DOCX and PPTX, up to 100 MB each, and 40 files per pack.
  Prep tells the extension these limits.
- A search goes through all pages of the course, section or website, up to 500 pages and 5
  links deep, about one page a second. If there are more, it says so.
- **Claude can be wrong**, and leave out something you need: look at the
  document, and ask for what is missing. It doesn't look into files, and chooses them by their names and sections.
- It reads about 12 questions' worth of pages closely (some 700,000 characters), those that fit
  best first. If there were more, it says how many.
- Pictures in pages aren't in the document. Ask for pictures to get them as files.
- A search uses your Claude limit: the more pages fit, the more. If it runs out, nothing is lost.
- It never submits forms or clicks on pages. It skips links that look like signing out,
  changing, joining, handing in, tests, marks, messages or people. **It can't recognise every
  such link: on some sites, just opening a page changes something.** Opening pages can also
  mark them as viewed. Only scan sites you are allowed to scan.
- It doesn't get around access rules, CAPTCHAs, download blocks or copy protection.
- Pages that only show their content with scripts can't be searched. Open such a page and
  add it with **+**.
- Redirects to another site, and from https to http, aren't followed.

## Permissions

| Permission | What for |
|---|---|
| All websites, `scripting` | Search the website you ask about, read tabs you pick, and download the files you add |
| `tabs` | Show your open tabs, so you can pick some, and know which page you are on |
| `webRequest` | See where a site redirects the extension's own requests, before following |
| `sidePanel` | The panel |
| `nativeMessaging` | Talk to Prep on this computer |
| `storage`, `unlimitedStorage` | Keep what was found until you add or remove them |
| `offscreen` | Read downloaded pages without running them |

You can limit the access to websites in the browser, in the extension's details. More: [PRIVACY.md](PRIVACY.md).

## If something doesn't work

| What you see | What to do |
|---|---|
| The browser can't find Prep | In Prep, open the extension's page and click your browser again. Then close the browser completely and open it again. |
| The browser doesn't let this extension reach Prep | It isn't the extension from Prep's folder. Remove it, then add that folder again. |
| This browser isn't connected | Click **Connect**, then **Allow** in Prep. |
| The extension can't read this page | Open a website. It can't read the browser's own pages or its store. |
| The extension is switched off | Turn on Developer mode, then switch the extension on. |
| Developer mode is locked | A school or company manages the browser. Ask them. |
| A file "may be a sign-in or error page" | Sign in on the site, then add it again. |
| The browser keeps it from reading websites | Click **Allow all websites** in the panel. |
| It needs a newer Prep | Update Prep: Settings → system. |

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
