#!/bin/bash
# Builds the Itadaki image for linux/arm64 and pushes it to Docker Hub (morphe777/itadaki), tagged with the
# version and « latest ». Only from a clean commit carrying the tag vVERSION: each image matches one commit.
#
#   install/build-and-push.sh            # build + checks + push
#   install/build-and-push.sh --no-push  # build + checks only
#
# On an x86_64 machine: arm64 emulation (qemu) must be registered in binfmt_misc (qemu-user-static).
set -euo pipefail

IMAGE="morphe777/itadaki"
PLATFORM="linux/arm64"
# linux/arm64 manifests of the indexes pinned in the Dockerfile (the legacy builder needs one platform).
PYTHON_IMAGE_ARM64="python:3.12-slim@sha256:d85015f061f0c189e6cc615135bf107d344b9eedcfaaf9d13c45aca0377c6a35"
NODE_IMAGE_ARM64="node:24-bookworm-slim@sha256:e373d4d34685f44f7e8882ac378dc02e897f0592653dfd0ae70f7a3a6eaf5ef6"
cd "$(dirname "$0")/.."

VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' pyproject.toml | head -1)
BUILD_DATE=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
echo "Build & push $IMAGE:$VERSION ($PLATFORM)"

docker info > /dev/null 2>&1 || { echo "Docker not reachable"; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Uncommitted changes: commit first"; exit 1; }
[ "$(git describe --exact-match --tags HEAD 2>/dev/null)" = "v$VERSION" ] || { echo "HEAD is not tagged v$VERSION"; exit 1; }
if [ "$(uname -m)" != "aarch64" ] && [ "$(uname -m)" != "arm64" ] && [ ! -e /proc/sys/fs/binfmt_misc/qemu-aarch64 ]; then
    echo "No arm64 emulation (qemu-aarch64 missing from binfmt_misc)"; exit 1
fi
COMMIT=$(git rev-parse --short HEAD)

docker build \
    --platform "$PLATFORM" \
    --build-arg PYTHON_IMAGE="$PYTHON_IMAGE_ARM64" \
    --build-arg NODE_IMAGE="$NODE_IMAGE_ARM64" \
    --build-arg VERSION="$VERSION" \
    --build-arg ITADAKI_COMMIT="$COMMIT" \
    --build-arg BUILD_DATE="$BUILD_DATE" \
    -t "$IMAGE:$VERSION" -t "$IMAGE:latest" .

echo "Checks..."
ARCH=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$IMAGE:$VERSION")
[ "$ARCH" = "$PLATFORM" ] || { echo "Unexpected architecture: $ARCH"; exit 1; }
LABEL=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' "$IMAGE:$VERSION")
[ "$LABEL" = "$VERSION" ] || { echo "Unexpected version label: $LABEL"; exit 1; }
[ "$(docker run --rm --platform "$PLATFORM" --entrypoint id "$IMAGE:$VERSION" -u)" = "1000" ] || { echo "uid"; exit 1; }
docker run --rm --platform "$PLATFORM" --entrypoint python "$IMAGE:$VERSION" -c \
    "import os, sys, itadaki; assert os.path.isfile('/app/web/index.html'); \
assert itadaki.__version__ == sys.argv[1] and os.environ['ITADAKI_COMMIT'] == sys.argv[2]; print('   front, version, commit: OK')" \
    "$VERSION" "$COMMIT"

if [ "${1:-}" = "--no-push" ]; then echo "Built (not pushed): $IMAGE:$VERSION"; exit 0; fi
docker push "$IMAGE:$VERSION"
docker push "$IMAGE:latest"
echo "Pushed: $IMAGE:$VERSION and $IMAGE:latest"
