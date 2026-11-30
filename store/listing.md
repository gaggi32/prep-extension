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
> Open a page, click the icon and choose what you need:
> • this page, selected text or just a part of it
> • linked files and pictures, or a screenshot of what you see
> • open tabs you pick, or a list of links
> • a whole course, scanned slowly and within limits you see first
>
> Look through everything, rename it, and combine pages into one file. Nothing is sent before
> you click "Send to Prep". The files then wait in Prep until you add them to a pack.
>
> Your materials go only to Prep on your own computer. There is no account, no tracking and no
> server. Claude processes them later, if you make a pack with them in Prep.
>
> Access to a site is asked for only when it is needed, and you can remove it at any time. The
> extension never submits forms and skips links that look like they change something. It can't
> recognise every such link. Only scan sites you are allowed to scan.

Check that Prep is free and which systems it supports before submitting.

## Pictures
- Icon 128 × 128: `static/icons/128.png`. Edge recommends 300 × 300 (1:1, at least 128).
- Screenshots 1280 × 800: `store/images/`, made by `npm run pictures` with invented content only.
  Edge takes up to 6, 1280 × 800 or 640 × 480.

## Privacy answers

**Single purpose:** Collect course materials the user chooses on websites and send them to the
Prep app on the same computer.

| Permission | Reason |
|---|---|
| `activeTab` | Read or take a picture of the page the user is on, after they click the extension's icon and choose what to collect. |
| `scripting` | Run the extension's own packaged reader in that page, to turn its content into text and list its files. |
| `sidePanel` | The extension's only interface. It stays open while the user looks through pages. |
| `nativeMessaging` | Send the chosen items to the Prep app on the same computer. It is the only place they go. |
| `storage` | Keep the connection to Prep, its limits, and the sites where the user confirmed a scan. |
| `unlimitedStorage` | Keep collected files, which can be up to 100 MB each, until the user sends or removes them. |
| `offscreen` | Parse downloaded pages with DOMParser, which a service worker doesn't have. Nothing in them runs. |
| `webRequest` (optional) | Read the Location header of the extension's own requests, so a redirect is checked before it is followed. Nothing is blocked or changed. |
| `tabs` (optional) | Show the titles of open tabs, so the user can pick which ones to collect. |
| `downloads` (optional) | Save the chosen files to Downloads when Prep isn't connected. |
| Host access (optional) | Course sites are different for every user, so they can't be listed. Access is asked for one site at a time after a click, for downloading chosen files, scanning a course the user set up, or reading tabs they picked. |

**Remote code:** No. All code is in the package.

**Data:** Read each store's definitions when you answer. The extension handles **website
content** and **the addresses of pages** the user chooses (which a store may count as web
history), so declare these even though they only go to the user's own computer. Course
pages can also contain personal information. It doesn't collect passwords, cookies,
payment, health or location data.

**Confirm:** Data isn't sold, isn't used or passed on for anything but the single purpose, and
isn't used to decide about credit.

**Privacy policy:** https://github.com/gaggi32/prep-extension/blob/main/PRIVACY.md (only
works once the repo is public)

## Notes for the review

> The extension needs the Prep desktop app, version 0.4.0 or newer, from
> https://github.com/gaggi32/prep/releases. In Prep, open Settings → browser extension and
> follow the steps from "Connect and test". No login is needed. Without Prep, you can
> test collecting on any public page with "This page", "Linked files" and "Save to Downloads".
