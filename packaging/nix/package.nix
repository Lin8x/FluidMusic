# FluidMusic for Nix: the official AppImage, wrapped. Rendered on every release into
# packaging/nix/package.nix (used by flake.nix): nix run github:Lin8x/FluidMusic
{ lib, appimageTools, fetchurl }:
let
  pname = "fluidmusic";
  version = "0.10.0";
  src = fetchurl {
    url = "https://github.com/Lin8x/FluidMusic/releases/download/v${version}/FluidMusic-Linux-x86_64.AppImage";
    sha256 = "ad6bb4c9492f9d77c0da32d2f2a7fea8f27e802c45d25d88deee638c24850580";
  };
  contents = appimageTools.extractType2 { inherit pname version src; };
in
appimageTools.wrapType2 {
  inherit pname version src;
  extraInstallCommands = ''
    install -Dm644 ${contents}/usr/share/applications/FluidMusic.desktop $out/share/applications/fluidmusic.desktop
    substituteInPlace $out/share/applications/fluidmusic.desktop --replace-fail 'Exec=fluidmusic' 'Exec=${pname}'
    cp -r ${contents}/usr/share/icons $out/share/ || true
  '';
  meta = {
    description = "Your music, on your terms: a local-first music player for the music you own";
    homepage = "https://github.com/Lin8x/FluidMusic";
    license = lib.licenses.asl20;
    platforms = [ "x86_64-linux" ];
    mainProgram = "fluidmusic";
  };
}
