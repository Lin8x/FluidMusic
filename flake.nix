{
  # FluidMusic on Nix: `nix run github:Lin8x/FluidMusic`, or add this flake's package to your system.
  # packaging/nix/package.nix is written by the release workflow from packaging/templates/nix.
  description = "FluidMusic: your music, on your terms";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { self, nixpkgs }:
    let pkgs = nixpkgs.legacyPackages.x86_64-linux;
    in {
      packages.x86_64-linux.default = pkgs.callPackage ./packaging/nix/package.nix { };
      packages.x86_64-linux.fluidmusic = self.packages.x86_64-linux.default;
    };
}
