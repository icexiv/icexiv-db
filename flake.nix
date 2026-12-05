{
  description = "IceXIV DB — static Astro database with Notist editorial content";

  inputs = {
    notist.url = "github:AzurIce/notist";
    # Share Notist's pinned build dependencies and Rust overlay.
    nixpkgs.follows = "notist/nixpkgs";
    crane.follows = "notist/crane";
    rust-overlay.follows = "notist/rust-overlay";
    flake-utils.follows = "notist/flake-utils";
  };

  outputs =
    {
      nixpkgs,
      crane,
      rust-overlay,
      flake-utils,
      notist,
      ...
    }:
    flake-utils.lib.eachSystem
      [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ]
      (
        system:
        let
          pkgs = import nixpkgs {
            inherit system;
            overlays = [ (import rust-overlay) ];
          };
          toolchain = pkgs.rust-bin.nightly."2026-12-01".default.override {
            extensions = [
              "rust-src"
              "rustfmt"
              "clippy"
              "rust-analyzer"
            ];
          };
          craneLib = (crane.mkLib pkgs).overrideToolchain toolchain;
          notistPackage = notist.packages.${system}.default;
          sitePython = pkgs.python3;
          bun = pkgs.bun;
        in
        {
          packages = {
            notist = notistPackage;
            site-python = sitePython;
            # The released decoder lacks support for HCA in newer XIV SCDs.
            orchestrion-decoder = pkgs.vgmstream.overrideAttrs {
              version = "git-5d55744";
              src = pkgs.fetchzip {
                url = "https://codeload.github.com/vgmstream/vgmstream/tar.gz/5d5574405d61876cb995c17d86ccb8fd0be3565e";
                extension = "tar.gz";
                hash = "sha256-tBklGJfspNBf33I0AhZla+ac0EKxzhPARxZ9F/xSoxE=";
              };
            };
          };
          formatter = pkgs.writeShellScriptBin "icexiv-db-fmt" ''
            if [ "$#" -eq 0 ]; then
              set -- flake.nix
            fi
            exec ${pkgs.nixfmt}/bin/nixfmt "$@"
          '';
          devShells.default = craneLib.devShell {
            packages = [
              notistPackage
              pkgs.git
              pkgs.just
              pkgs.miniserve
              sitePython
              bun
            ];
          };
        }
      );
}
