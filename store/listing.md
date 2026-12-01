# Store listing

**Not used for now:** the owner chose to start with the direct install only (2026-11-30).

For the Chrome Web Store and Edge Add-ons. Steps: `docs/RELEASING.md`. Check each store's
current fields and picture sizes when submitting. Edge's sizes below were checked on
2026-11-30; Chrome's were not.

## Texts

**Name:** Collect for Prep

**Summary:** Choose course materials in the browser and send them to Prep on this computer.

**Category:** Education. **Language:** English.

**Description:**

> Collect for Prep is the companion of Prep, a free desktop app for Windows and macOS that
> turns your course materials into a study guide and exercises. This extension needs Prep.
>
> Open a course page, click the icon and say what you need, such as "all about brakes, no
> solutions". The extension goes through the course or website. Claude chooses, through Prep and
> under your own Claude account. You get one short document with the parts that fit, word for
> word and with their sources, and only the files you need.
>
> Files only go to Prep when you click "Add to Prep", and wait there until you add them to a
> pack. After a search, the text of the pages that may fit and the list of what was found also
> go to Claude. There is no account of ours, no tracking and no server.
>
> The extension can read all websites, but only does when you click or ask. It never submits forms and skips links that look like they change something. It can't
> recognise every such link. Only scan sites you are allowed to scan.

Check that Prep is free and which systems it supports before submitting.

## Pictures
- Icon 128 × 128: `static/icons/128.png`. Edge recommends 300 × 300 (1:1, at least 128).
- Screenshots 1280 × 800: `store/images/`, made by `npm run pictures` with invented content only.
  Edge takes up to 6, 1280 × 800 or 640 × 480.

## Privacy answers

**Single purpose:** Find the course materials the user asks for on websites, and send them to the
Prep app on the same computer.

| Permission | Reason |
|---|---|
| `scripting` | Run the extension's own packaged reader in that page, to turn its content into text and list its files. |
| `sidePanel` | The extension's only interface. It stays open while the user looks through pages. |
| `nativeMessaging` | Send the chosen items to the Prep app on the same computer. What the user asks also goes there, and Prep passes it to the user's own Claude. |
| `storage` | Keep the connection to Prep and its limits. |
| `unlimitedStorage` | Keep collected files, which can be up to 100 MB each, until the user sends or removes them. |
| `offscreen` | Parse downloaded pages with DOMParser, which a service worker doesn't have. Nothing in them runs. |
| `webRequest` | Read the Location header of the extension's own requests, so a redirect is checked before it is followed. Nothing is blocked or changed. |
| `tabs` | Know which page the user is on, and show the titles of open tabs, so the user can pick some. |
| Host access (all websites) | Course sites are different for every user, so they can't be listed. The user says what they need, and the extension searches the website in the open tab, without asking for each site first. Pages are read only after the user asks or adds them. |

**Remote code:** No. All code is in the package.

**Data:** Read each store's definitions when you answer. The extension handles **website
content** and **the addresses of pages** the user chooses (which a store may count as web
history), and the user's **questions**. When the user asks, parts of these go to the user's own
Claude account, so declare them. Course
pages can also contain personal information. It doesn't collect passwords, cookies,
payment, health or location data.

**Confirm:** Data isn't sold, isn't used or passed on for anything but the single purpose, and
isn't used to decide about credit.

**Privacy policy:** https://github.com/gaggi32/prep-extension/blob/main/PRIVACY.md (only
works once the repo is public)

## Notes for the review

> The extension needs the Prep desktop app, version 0.6.0 or newer, from
> https://github.com/gaggi32/prep/releases. In Prep, open Settings → browser extension and
> follow the steps. Asking also needs Claude Code with a Claude account. Without Prep, you can
> test adding pages on any public website with the + button.
