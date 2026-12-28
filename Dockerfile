# syntax=docker/dockerfile:1
# Itadaki: one image, API + MCP server + web front. Build from the repository root:
#   docker build --build-arg ITADAKI_COMMIT=$(git rev-parse --short HEAD) -t itadaki:dev .
# Pinned multi-arch indexes; install/build-and-push.sh passes the linux/amd64 manifests (legacy builder).
ARG PYTHON_IMAGE=python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

FROM ${NODE_IMAGE} AS web
RUN npm install -g pnpm@12.15.0
WORKDIR /build/web
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
# The front reads the version from pyproject.toml, the changelog and the icons from the repository root.
COPY pyproject.toml CHANGELOG.md /build/
COPY images /build/images
COPY extension /build/extension
COPY web/ ./
RUN pnpm build && test -f dist/index.html && test -f dist/extension/manifest.json

FROM ${PYTHON_IMAGE} AS build
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_CACHE_DIR=1 \
    UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/app/.venv
RUN pip install uv==0.13.7
WORKDIR /src
COPY pyproject.toml uv.lock README.md LICENSE ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

FROM ${PYTHON_IMAGE} AS runtime
ARG VERSION=dev
ARG ITADAKI_COMMIT=dev
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="itadaki" \
      org.opencontainers.image.description="Itadaki: weekly menus and shopping list" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${ITADAKI_COMMIT}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/morphe777/Itadaki"
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data && chown 1000:1000 /data
COPY --from=build /app/.venv /app/.venv
COPY --from=web /build/web/dist /app/web
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TZ=Europe/Paris \
    ITADAKI_DATA_DIR=/data \
    ITADAKI_WEB_DIR=/app/web \
    ITADAKI_COMMIT=${ITADAKI_COMMIT}
USER 1000:1000
WORKDIR /data
EXPOSE 4540
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:4540/api/health', timeout=4).read()"]
ENTRYPOINT ["tini", "--"]
CMD ["itadaki", "serve", "--host", "0.0.0.0", "--port", "4540"]
