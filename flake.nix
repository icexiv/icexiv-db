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
          siteDeps = pkgs.stdenvNoCC.mkDerivation {
            name = "icexiv-db-bun-deps-${system}-${
              builtins.substring 0 12 (builtins.hashFile "sha256" ./bun.lock)
            }";
            src = pkgs.lib.fileset.toSource {
              root = ./.;
              fileset = pkgs.lib.fileset.unions [
                ./package.json
                ./bun.lock
              ];
            };
            nativeBuildInputs = [
              bun
              pkgs.writableTmpDirAsHomeHook
            ];
            SSL_CERT_FILE = "${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt";
            dontConfigure = true;
            dontFixup = true;
            buildPhase = ''
              runHook preBuild
              bun install --frozen-lockfile --ignore-scripts --no-progress \
                --cache-dir "$TMPDIR/bun-cache" --cafile "$SSL_CERT_FILE" --network-concurrency=12
              runHook postBuild
            '';
            installPhase = ''
              runHook preInstall
              mkdir -p "$out"
              cp -r node_modules "$out/"
              runHook postInstall
            '';
            outputHashMode = "recursive";
            # Bun installs only the native optional dependencies for the build platform.
            outputHash =
              {
                x86_64-linux = "sha256-1PtzPSPRyFY08iNMMXDEBHwlmhgM8u2u8vKBO/xFaXU=";
                aarch64-linux = "sha256-3jemBGk9s44F260+5vb/6hSWpw2Bohb/I/ozCXDciio=";
                aarch64-darwin = "sha256-I5cDamuFaNgv47pQtR1QduDhArZssi6HPLEI+BEvh00=";
              }
              .${system};
          };
          mkSite =
            {
              assetsSource ? "disabled",
              target ? "local",
            }:
            pkgs.stdenvNoCC.mkDerivation {
              pname = "icexiv-db";
              version = "0.1.0";
              src = pkgs.lib.fileset.toSource {
                root = ./.;
                fileset = pkgs.lib.fileset.unions [
                  ./Notist.toml
                  ./content
                  ./static
                  ./src
                  ./scripts
                  ./data
                  ./sources
                  ./ops/cn
                  ./package.json
                  ./bun.lock
                  ./astro.config.mjs
                  ./tsconfig.json
                ];
              };
              nativeBuildInputs = [
                bun
                notistPackage
                sitePython
                pkgs.writableTmpDirAsHomeHook
              ];
              dontConfigure = true;
              buildPhase = ''
                runHook preBuild
                cp -r ${siteDeps}/node_modules .
                chmod -R u+w node_modules
                bun run build --silent
                runHook postBuild
              '';
              env = {
                GAME_ASSETS_SOURCE = assetsSource;
                SITE_TARGET = target;
                ASTRO_TELEMETRY_DISABLED = "1";
              };
              postBuild = ''
                python3 scripts/check_site.py dist/${target} ${
                  if target == "pages" then
                    "--base /icexiv-db/"
                  else
                    pkgs.lib.optionalString (target == "domestic") "--domestic"
                }
              '';
              installPhase = ''
                runHook preInstall
                mkdir -p "$out"
                cp -r dist/${target}/. "$out/"
                runHook postInstall
              '';
            };
        in
        {
          packages = {
            default = mkSite { };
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
          lib.mkSite = mkSite;
          checks.data =
            pkgs.runCommand "icexiv-db-data-tests"
              {
                nativeBuildInputs = [
                  sitePython
                  bun
                ];
                src = pkgs.lib.fileset.toSource {
                  root = ./.;
                  fileset = pkgs.lib.fileset.unions [
                    ./scripts
                    ./tests
                    ./data/quests.json
                    ./src/client
                    ./package.json
                  ];
                };
              }
              ''
                cp -r "$src" source
                chmod -R u+w source
                cd source
                python3 -m unittest discover -s tests -v
                bun run test:unit
                touch "$out"
              '';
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
