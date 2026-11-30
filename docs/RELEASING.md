# Releasing

Only the owner can do these steps. **Private keys and passwords never go into either repo,
a chat, an issue or the vault.**

## Once

### 1. Licence (optional)
The owner decided to publish without one (2026-11-30), as with Prep. To add one later, put it
in `LICENSE`, then replace the "Licence" part of the README and the note in CONTRIBUTING.md.

### 2. Make the signing key
It is separate from Prep's updater key. Install [minisign](https://jedisct1.github.io/minisign/),
then in PowerShell:

```
minisign -G -p "$HOME\.tauri\prep-extension.pub" -s "$HOME\.tauri\prep-extension.key"
```

Choose a long password. Back up `prep-extension.key` **and** its password in two places, such
as a password manager and an offline drive, not only on this computer. If they are lost, Prep
can't accept a new extension until a Prep update brings a new public key. If someone else
gets them, make a new key and release a Prep with it at once.

The second line of `prep-extension.pub` is the **public** key. It goes into Prep's
`src-tauri/src/extension_release.rs`: `pub const RELEASE_KEY: Option<&str> = Some("RW…");`

### 3. Get the permanent id
1. Register at the [Chrome Web Store dashboard](https://chrome.google.com/webstore/devconsole).
   There is a one-time fee. Google's documentation names no amount, so read it there before you
   pay. The account's e-mail can't be changed later, and may be shown publicly.
2. Run `npm run package -- stores`. Click **Add new item** and upload
   `release/prep-extension-X.Y.Z-chrome.zip`. **Don't submit it.**
3. Open **Package → View public key**. Put the text between the BEGIN and END lines, without
   line breaks, into `directKey` in `release.config.json`.
4. Build the direct install and load it in a separate profile. Its id has to be the dashboard's
   item id. If it isn't, stop: the two can't share an id, and Prep needs both.
5. Put that id into `RELEASED` in Prep's `src-tauri/src/browser_setup.rs`.

Without a store account, the key of any new RSA key pair gives a permanent id too (only its
public half is needed). A later Chrome store version would then have another id, so decide
this before the first release.

Edge gives its own id: see "Stores". It also goes into `RELEASED`, with a Prep release
**before** the Edge version is published.

### 4. Create the repo
Create `gaggi32/prep-extension` as **private** and push `main`. Then:
- **Settings → Environments → New environment** `release`: allow only tags `v*`, and add yourself
  as a required reviewer. (On a free account, some of this needs a public repo. In that case,
  add the secrets only after making it public.)
- In that environment, add the secrets `EXTENSION_SIGNING_KEY` (the whole text of
  `prep-extension.key`) and `EXTENSION_SIGNING_PASSWORD`, and the variable
  `EXTENSION_PUBLIC_KEY` (the public key from step 2).
- **Settings → Rules**: protect `v*` tags from being changed or deleted.
- **Settings → Advanced Security**: turn on private vulnerability reporting.

### 5. Audit, then make it public
Look through the **whole history**, not only the newest files:

```
git log --all --format="%an <%ae> | %cn <%ce>" | sort -u
git log --all -p | grep -nIiE "BEGIN .*PRIVATE|secret key|password *[:=]|@gmail|@icloud|C:\\\\Users"
git rev-list --objects --all | cut -d" " -f2- | sort -u
```

The first may only show the GitHub noreply address. Look at every hit of the second, and at
all pictures. Then: **Settings → General → Danger Zone → Change visibility**. Prep reads
releases without a login, so direct installs only work once the repo is public.

## Each release

1. **If Prep has to change, release Prep first** (`docs/PROTOCOL.md`, "Versions").
2. In `release.config.json`, set `minPrep` and `protocols`. Add the version to the README's table.
3. `npm version X.Y.Z --no-git-tag-version`. Turn "Unreleased" in CHANGELOG.md into
   `## [X.Y.Z] — YYYY-MM-DD`.
4. Run the checks in CONTRIBUTING.md. Test in real Chrome and Edge.
5. Commit and push. Wait until CI passes.
6. `git tag vX.Y.Z`, then `git push origin vX.Y.Z`. Approve the signing and publishing jobs.
7. In the release, check that there are the ZIP, `release.json`, `release.json.minisig`, two
   store ZIPs, `SHA256SUMS` and the notes. Then check for updates in Prep.

Never change a published release. If something is wrong, release a higher version: Prep
doesn't go back to a lower one by itself.

## Stores

The texts and answers are in [store/listing.md](../store/listing.md).

**Chrome Web Store:** open the draft from step 3, upload the new `-chrome.zip`, fill in
**Store listing**, **Privacy** and **Distribution**, then **Submit for review**. Turn off
automatic publishing. Before you publish, compare the item id with Prep's list.

**Microsoft Edge Add-ons** (no fee): register at
[Partner Center](https://partner.microsoft.com/dashboard/microsoftedge) and click **Create new
extension**. Upload `-edge.zip` and fill in **Availability** (start with **Hidden**),
**Properties**, **Privacy** and **Store listings**. Find the id Edge gives it, add it to Prep's
list, release that Prep, and only then publish. Certification can take up to seven business days.

Once a listing is really there, add its exact address to Prep's guide, and not before. Users who
move to a store version first remove the direct install. In Chrome, a shared id means that both
can't be active at once. In Edge the ids differ, so the guide says it.

## Not verified

The Chrome documentation read on 2026-11-30 says how to get a draft's public key, but not
whether a store upload may have a `key`. The store packages have none. The workflows haven't
run on GitHub yet. Their signing step was tested in Ubuntu 24.04 with minisign 0.11 and a
throwaway key, and Prep's test accepts its result.
