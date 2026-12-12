{
  description = "A VS Code extension for interacting with Semaphore CI.";
  inputs.nixpkgs.url = "nixpkgs/nixpkgs-unstable";

  outputs = { self, nixpkgs }:
    let
      supportedSystems = [ "x86_64-linux" ];

      # Helper function to generate an attrset '{ x86_64-linux = f "x86_64-linux"; ... }'.
      forAllSystems = nixpkgs.lib.genAttrs supportedSystems;
    in
    {
      devShell = forAllSystems (system: with nixpkgs.legacyPackages.${system}; mkShell {
        buildInputs = [
          nodejs
          pnpm
          # For build-icon-font.py
          (python3.withPackages (ps: [ ps.fonttools ]))
          # Semaphore CLI (`sem`), not packaged in nixpkgs; see nix/semaphore-cli.nix.
          # Useful for debugging and comparing the extension with the cli.
          (callPackage ./nix/semaphore-cli.nix { })
        ];
      });
    };
}
