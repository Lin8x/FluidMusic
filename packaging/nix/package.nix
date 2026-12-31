# FluidMusic for Nix: the official AppImage, wrapped. Rendered on every release into
# packaging/nix/package.nix (used by flake.nix): nix run github:Lin8x/FluidMusic
{ lib, appimageTools, fetchurl }:
let
  pname = "fluidmusic";
  version = "0.37.0";
  src = fetchurl {
    url = "https://github.com/Lin8x/FluidMusic/releases/download/v${version}/FluidMusic-Linux-x86_64.AppImage";
    sha256 = "d442ad2ec631caae0d8a36edbe109646cc321c832ab8b7d3e9b189bf97aff8db";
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
