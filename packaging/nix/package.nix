# FluidMusic for Nix: the official AppImage, wrapped. Rendered on every release into
# packaging/nix/package.nix (used by flake.nix): nix run github:Lin8x/FluidMusic
{ lib, appimageTools, fetchurl }:
let
  pname = "fluidmusic";
  version = "0.34.0";
  src = fetchurl {
    url = "https://github.com/Lin8x/FluidMusic/releases/download/v${version}/FluidMusic-Linux-x86_64.AppImage";
    sha256 = "3decd9c4f8e6228d264a2b630e40ac64c3894413f412176ddd7116f479b4d056";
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
