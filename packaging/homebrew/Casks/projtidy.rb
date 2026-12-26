cask "projtidy" do
  arch arm: "aarch64", intel: "x64"

  version "0.2.0"
  sha256 arm:   "REPLACE_WITH_AARCH64_DMG_SHA256_FROM_SHA256SUMS_TXT",
         intel: "REPLACE_WITH_X64_DMG_SHA256_FROM_SHA256SUMS_TXT"

  url "https://github.com/welkinlab/projtidy/releases/download/v#{version}/ProjTidy_#{version}_#{arch}.dmg"
  name "ProjTidy"
  desc "Workbench to organize local code projects, clean artifacts, and sync GitHub"
  homepage "https://github.com/welkinlab/projtidy"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :ventura"

  app "ProjTidy.app"

  zap trash: [
    "~/Library/Application Support/com.projtidy.desktop",
    "~/Library/Caches/com.projtidy.desktop",
    "~/Library/Preferences/com.projtidy.desktop.plist",
    "~/Library/Saved Application State/com.projtidy.desktop.savedState",
    "~/Library/WebKit/com.projtidy.desktop",
  ]

  caveats <<~EOS
    ProjTidy is currently ad-hoc signed in GitHub Actions and not yet Apple-notarized.
    Install with `--no-quarantine` to bypass macOS Gatekeeper quarantine on download:
      brew install --cask --no-quarantine welkinlab/tap/projtidy

    If already installed and macOS blocks launch, clear the quarantine attribute once:
      xattr -cr /Applications/ProjTidy.app
  EOS
end
