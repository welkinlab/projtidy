# Homebrew Tap Packaging (`welkinlab/homebrew-tap`)

This directory contains the ready-to-publish Homebrew Cask template for **ProjTidy** (`Casks/projtidy.rb`), aligned with the release artifacts produced by [`.github/workflows/release.yml`](../../.github/workflows/release.yml).

> **Status**: Template prepared in-repo. Do not advertise `brew install --cask welkinlab/tap/projtidy` as live in `README.md` until the `welkinlab/homebrew-tap` repository is published on GitHub with real release SHA-256 checksums.

## Release Checklist (e.g. `v0.2.0`)

1. **Tag & wait for GitHub Release artifacts**
   Verify that the `Release macOS` workflow has published all three assets to `https://github.com/welkinlab/projtidy/releases/tag/v0.2.0`:
   - `ProjTidy_0.2.0_aarch64.dmg`
   - `ProjTidy_0.2.0_x64.dmg`
   - `SHA256SUMS.txt`

2. **Populate `version` and `sha256` in `Casks/projtidy.rb`**
   Fetch the published checksums directly from the GitHub Release:
   ```bash
   gh release download v0.2.0 --repo welkinlab/projtidy -p SHA256SUMS.txt -O -
   ```
   Update `version "0.2.0"` and replace the `sha256 arm:` (`aarch64`) and `intel:` (`x64`) placeholders in [`Casks/projtidy.rb`](./Casks/projtidy.rb).

3. **Sync to `welkinlab/homebrew-tap`**
   Copy `Casks/projtidy.rb` into the tap repository (`https://github.com/welkinlab/homebrew-tap`) at `Casks/projtidy.rb`, commit, and push to `main`.

4. **Validate style, audit, and install locally**
   ```bash
   brew style Casks/projtidy.rb
   brew tap welkinlab/tap
   brew update
   brew audit --cask welkinlab/tap/projtidy
   brew install --cask --no-quarantine welkinlab/tap/projtidy
   ```
   *(Note: `--no-quarantine` is required while builds are ad-hoc signed; remove the `--no-quarantine` caveat once Apple Developer ID notarization is enabled.)*

5. **Update main repository docs**
   Once `brew install --cask --no-quarantine welkinlab/tap/projtidy` succeeds end-to-end, move Homebrew from Roadmap into the Download & Install section of `README.md` and `README_ZH.md`.
