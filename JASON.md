# Jason: how this copy of Roamies becomes an installed Windows app

Jason is [Roamies](https://github.com/KenKaiii/Roamies) by Ken Kai (AGPL-3.0) with a few changes of ours (Persian and
Gemini speech recognition, its own name, its own updates). This page is for the owner of this repository.

## What happens by itself

| When | What | File |
|---|---|---|
| You push a tag like `v1.0.1` | Builds the Windows installer, signs the update with **your** key, tests the installer, publishes a GitHub Release | `.github/workflows/jason-release.yml` |
| You press **Run workflow** on "Jason: release my changes" | Raises the version, then does the same as above. This is how your own changes reach the **Update** button | `jason-release-now.yml` |
| Every day at about 04:23 UTC | Merges Ken's newest Roamies into `main` (keeping your changes), runs the tests, raises the version and releases. If the merge conflicts or a test fails it opens a **pull request** and releases nothing | `jason-sync.yml` |

The installed app's **Update** button reads `latest.json` from the newest release of *this* repository and only accepts
updates signed with your key.

## Why Ken's code is not renamed

The code (file names, `roamies.exe`, `~/Roamies/Data`) keeps Ken's names, so merging his changes never conflicts with a
rename. The name people see comes from two things that are added when the app is **built**, never committed:

- `showcase/tauri/src-tauri/tauri.jason.conf.json`: the app name "Jason", the installer and shortcut names, its own app
  identifier (`io.github.bardiachatgpt-sudo.jason`, so it never clashes with Ken's Roamies), the version, and where updates come from.
- `jason/brand.mjs`: puts "Jason" on the texts people read (window and tray names, menus, the panel, the setup guide,
  About, the Startup entry) and points the source links at this repository. It runs on every release build, including
  after every merge, and the daily merge fails (a pull request instead of a release) if Ken changes something the rules depend on.

Left as "Roamies" on purpose: the wake word ("Hey Roamies"; set another name under Listening, "Wake word name"), the data
folder `~/Roamies`, file names, and the credit to Ken Kai (the licence asks for it).

A build you make yourself with `./build.sh dev` is still called Roamies. To see the Jason texts in it, run
`node jason/brand.mjs apply` first, and `git checkout .` afterwards to put Ken's names back.

## What you must do yourself (once)

Do these in order. Each one is explained fully in the message that came with this change.

1. **Make Jason's updater key** on your PC (Git Bash): `cargo install tauri-cli --version "^2" --locked`, then
   `cargo tauri signer generate -w ~/jason-updater.key`. Choose a password. Keep the file safe: if it is lost, installed copies can never update.
2. **Put the key in GitHub** (repository → Settings → Secrets and variables → Actions):
   secrets `TAURI_SIGNING_PRIVATE_KEY` (the text inside `jason-updater.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`;
   and, under the **Variables** tab, `JASON_UPDATER_PUBKEY` (the public key the command printed).
3. **Make a token for the daily merge**: a fine-grained personal access token for this repository with *Contents*,
   *Pull requests*, *Workflows* and *Actions* set to Read and write, saved as the secret `SYNC_TOKEN`.
4. **Allow pull requests from workflows**: Settings → Actions → General → Workflow permissions → "Read and write
   permissions", and tick "Allow GitHub Actions to create and approve pull requests".
5. **Turn off Ken's release workflow in this repository**: Actions tab → "Release" → ⋯ → Disable workflow.
6. **Make the first release**: Actions → "Jason: release my changes" → Run workflow → choose `none`.
7. **Install it** from the Releases page. Windows SmartScreen will warn once (see below).

## Good to know

- **The installer is not Authenticode-signed.** That needs a code-signing certificate (paid, with identity checks), so
  Windows SmartScreen says "Windows protected your PC": click "More info", then "Run anyway". The Update button is not
  affected: it checks the update's own signature against your key.
- **Voice on Windows is bundled.** The voice helper is a Rust program (`roamies-voice.exe`) installed with the app, with
  ONNX Runtime beside it; no Python runs on Windows. The speech model itself (about 670 MB) is downloaded once, checked, on first use of voice
  (bundling it would make the installer and every update 670 MB).
- **Jason and Roamies share the data folder** (`~/Roamies/Data`, settings and logs) if both are installed. They have separate
  app identifiers, installers, Startup entries and update sources. Use one at a time, or ask for the data folder to be separated.
- **Releases are public.** This repository is public, which the Update button needs.
