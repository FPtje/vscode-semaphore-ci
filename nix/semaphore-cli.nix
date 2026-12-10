# The Semaphore 2.0 CLI (`sem` binary), built from source.
#
# It is not packaged in nixpkgs. Upstream ships prebuilt binaries through
# GitHub releases (https://github.com/semaphoreci/cli), but building from
# source keeps this package verifiable and consistent with nixpkgs practice.
# Note: this is unrelated to the `sem` command shipped with GNU parallel.
{
  lib,
  buildGoModule,
  fetchFromGitHub,
}:

buildGoModule (finalAttrs: {
  pname = "semaphore-cli";
  version = "0.37.0";

  src = fetchFromGitHub {
    owner = "semaphoreci";
    repo = "cli";
    rev = "v${finalAttrs.version}";
    hash = "sha256-lDtJBogEDNWuBn0xgOLdy2OF81+6If/QkYb/FtVvQ/Q=";
  };

  vendorHash = "sha256-8DyLs19SGXJfGlibPJUKJauTRIXAK9MtIrmiD2i8lqU=";

  # Upstream's goreleaser config builds with CGO disabled, yielding a static
  # binary; mirror that here.
  env.CGO_ENABLED = 0;

  # The test suite is not hermetic: `cmd.initConfig` creates and reads
  # `$HOME/.sem.yaml`, which the Nix build sandbox does not provide as a
  # writable path. Upstream runs the suite inside Docker, so skip it here.
  doCheck = false;

  # main.go reads version information from variables injected via ldflags at
  # build time (see the upstream Makefile).
  ldflags = [
    "-s"
    "-w"
    "-X main.version=v${finalAttrs.version}"
    # The commit the v${finalAttrs.version} tag points at. Left as the source
    # default ("unknown") for the build date, to keep the build reproducible.
    "-X main.commit=11782cf17fe6cd5611d8a9c7143cd5d680e1c8b3"
  ];

  # `go build` names the binary after the module path (`cli`); upstream ships
  # it as `sem` (its goreleaser config sets `project_name: sem`).
  postInstall = ''
    mv $out/bin/cli $out/bin/sem
  '';

  meta = with lib; {
    description = "Semaphore 2.0 command line interface";
    homepage = "https://github.com/semaphoreci/cli";
    changelog = "https://github.com/semaphoreci/cli/blob/v${finalAttrs.version}/CHANGELOG.md";
    license = licenses.asl20;
    mainProgram = "sem";
    platforms = platforms.linux ++ platforms.darwin;
  };
})