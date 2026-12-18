#!/bin/bash
# Builds the Itadaki image for linux/amd64 and pushes it to Docker Hub (morphe777/itadaki), tagged with the
# version and « latest ». Only from a clean commit carrying the tag vVERSION: each image matches one commit.
#
#   install/build-and-push.sh            # build + checks + push
#   install/build-and-push.sh --no-push  # build + checks only
set -euo pipefail

IMAGE="morphe777/itadaki"
PLATFORM="linux/amd64"
# linux/amd64 manifests of the indexes pinned in the Dockerfile: the legacy builder could otherwise reuse a local
# variant of another platform stored under the index digest.
PYTHON_IMAGE_AMD64="python:3.12-slim@sha256:4a68d3169325c47e1bafbb86425220f03fbdff6f079a419e8d39407183288217"
NODE_IMAGE_AMD64="node:24-bookworm-slim@sha256:987aaf3d2df4ec9686fff519d7a4f88b30843b1eed8576c14a045db49fcced96"
cd "$(dirname "$0")/.."

VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' pyproject.toml | head -1)
BUILD_DATE=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
echo "Build & push $IMAGE:$VERSION ($PLATFORM)"

docker info > /dev/null 2>&1 || { echo "Docker not reachable"; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Uncommitted changes: commit first"; exit 1; }
[ "$(git describe --exact-match --tags HEAD 2>/dev/null)" = "v$VERSION" ] || { echo "HEAD is not tagged v$VERSION"; exit 1; }
COMMIT=$(git rev-parse --short HEAD)

docker build \
    --platform "$PLATFORM" \
    --build-arg PYTHON_IMAGE="$PYTHON_IMAGE_AMD64" \
    --build-arg NODE_IMAGE="$NODE_IMAGE_AMD64" \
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
