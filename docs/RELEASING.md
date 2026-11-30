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

### 3. The permanent id (done 2026-11-30)
`adfppfenohabmlggapmmipkjefbianma`, from `directKey` in `release.config.json`, also in
`RELEASED` in Prep's `src-tauri/src/browser_setup.rs`. **Never change it:** every direct install
would lose its connection and have to be added again. The owner chose to start without a
store, so the key was made here. Its private half was never kept, and isn't needed.

A store version would probably get an id of its own. It has to be in `RELEASED`, in a released
Prep, **before** that version is published.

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

**Chrome Web Store:** open the draft, or make one with **Add new item** (there is a one-time fee; Google's documentation
names no amount), upload the new `-chrome.zip`, fill in
**Store listing**, **Privacy** and **Distribution**, then **Submit for review**. Turn off
automatic publishing. Before you publish, compare the item id with Prep's list.

**Microsoft Edge Add-ons** (no fee): register at
[Partner Center](https://partner.microsoft.com/dashboard/microsoftedge) and click **Create new
extension**. Upload `-edge.zip` and fill in **Availability** (start with **Hidden**),
**Properties**, **Privacy** and **Store listings**. Find the id Edge gives it, add it to Prep's
list, release that Prep, and only then publish. Certification can take up to seven business days.

Once a listing is really there, add its exact address to Prep's guide, and not before. Users who
move to a store version first remove the direct install. With different ids, both could be
active at once, so the guide tells them to remove the old one.

## Not verified

The Chrome documentation read on 2026-11-30 says how to get a draft's public key, but not
whether a store upload may have a `key`. The store packages have none. The workflows haven't
run on GitHub yet. Their signing step was tested in Ubuntu 24.04 with minisign 0.11 and a
throwaway key, and Prep's test accepts its result.
