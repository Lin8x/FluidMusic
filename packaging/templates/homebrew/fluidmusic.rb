cask "fluidmusic" do
  version "{{VERSION}}"
  sha256 "{{SHA256:FluidMusic-macOS.dmg}}"

  url "https://github.com/Lin8x/FluidMusic/releases/download/v#{version}/FluidMusic-macOS.dmg"
  name "FluidMusic"
  desc "Free, local-first music player for the music you own"
  homepage "https://github.com/Lin8x/FluidMusic"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :big_sur"

  app "FluidMusic.app"

  # The app isn't notarized by Apple yet, so macOS would refuse to open it. Installing it through this tap means you
  # chose to trust it, so the download's quarantine flag is removed. To check the download first, see
  # https://github.com/Lin8x/FluidMusic/blob/main/docs/verify.md
  postflight do
    system_command "/usr/bin/xattr", args: ["-dr", "com.apple.quarantine", "#{appdir}/FluidMusic.app"]
  end

  zap trash: [
    "~/Library/Application Support/io.github.lin8x.fluidmusic",
    "~/Library/Caches/io.github.lin8x.fluidmusic",
    "~/Library/Saved Application State/io.github.lin8x.fluidmusic.savedState",
    "~/Library/WebKit/io.github.lin8x.fluidmusic",
  ]
end
