{
  description = "job-workbench: local SEEK AU job scraper, tracker & multi-stack benchmark suite";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in
    {
      devShells = forAllSystems (pkgs:
        let
          jdk27 = pkgs.temurin-bin-27;
          graal25 = pkgs.graalvmPackages.graalvm-ce;
          maven27 = pkgs.maven.override { jdk_headless = jdk27; };
        in
        {
          default = pkgs.mkShell {
            packages = [
              jdk27
              graal25
              maven27
              pkgs.nodejs_26
              pkgs.bun
              pkgs.typst
              pkgs.sqlite
              pkgs.k6
              pkgs.hyperfine
              pkgs.python3
              pkgs.gcc
              pkgs.zlib
              pkgs.curl
              pkgs.chromium
              pkgs.rustc
              pkgs.cargo
              pkgs.pkg-config
              pkgs.rustfmt
              pkgs.clippy
            ];

            JAVA_HOME = "${jdk27}";
            GRAALVM_HOME = "${graal25}";
            PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = "${pkgs.chromium}/bin/chromium";
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";

            shellHook = ''
              export JAVA_HOME="${jdk27}"
              export GRAALVM_HOME="${graal25}"
              export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="${pkgs.chromium}/bin/chromium"
              export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD="1"
              export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath [ pkgs.zlib pkgs.stdenv.cc.cc.lib ]}:''${LD_LIBRARY_PATH:-}"
            '';
          };

          run = pkgs.mkShell {
            packages = [
              pkgs.nodejs_26
              pkgs.typst
              pkgs.sqlite
              pkgs.curl
            ];
          };
        });
    };
}
