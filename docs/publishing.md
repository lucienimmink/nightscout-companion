# Publishing the image

[← README](../README.md)

`pnpm docker:push` pushes to your docker repository (set in `.env`) with two tags: the `version` from the root `package.json` and `latest`. To publish a release:

1. Bump `version` in `package.json` and commit. Pushing is refused with uncommitted changes, so
   the image always matches a commit (override with `--allow-dirty`).
2. `docker login` once.
3. `pnpm docker:push`. Add `--dry-run` to see the commands first.

The first push creates a buildx builder named `nsc-multiplatform` (`docker-container` driver),
because Docker's default builder can't build for several platforms at once. Set
`NSC_DOCKER_REPO` (in the shell or in `.env`) to push elsewhere, and `NSC_DOCKER_PLATFORMS` to change the platforms. The
image gets OCI labels with the version, the git revision and the source repository.
