# Contributing

This project has no open-source licence. Please open an issue before you write code.

## Only invented content

This repo is public. Never add a real school, course, person, login, cookie, saved page or
folder of your computer, also not in tests, pictures, issues or commit messages. Commit
with your GitHub noreply address.

## Set up

With the Node version in `.nvmrc`:

```
npm ci --ignore-scripts
npx puppeteer browsers install chrome
npm run build -- dev
```

Load `dist/dev` as an unpacked extension in a separate browser profile. It has its own id
and only connects to a development build of Prep.

## Check

| Command | What it does |
|---|---|
| `npm run typecheck`, `npm test` | Types and unit tests |
| `npm run test:browser`, `npm run test:scan` | The built extension in Chrome for Testing, headless, on invented sites |
| `npm run test:native` | A real browser with Prep's real helper, in a container (Docker, and Prep's repo beside this one) |
| `npm run test:prep -- <folder>` | With the real Prep (Windows; see the top of the file) |
| `npm run package -- check` | Packs everything and looks for extra files, permissions and private data |

A change to what may be opened needs a test that looks at the site's request log.

## A new platform

Add an adapter in `src/adapters/` (the type is in `src/core/scan.ts`) and list it in
`src/worker/scan.ts`. An adapter can only narrow what is opened: the checks for risky links
always come first. Test it on invented pages. It is only called supported once someone has
confirmed it on a real site.

## A new permission

Please don't, unless it can't be avoided. It needs a reason in `store/listing.md` and the
README, and has to be added to the list in `scripts/package.mjs`.
