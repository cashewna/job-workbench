# syntax=docker/dockerfile:1

FROM node:22-slim AS frontend
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages ./packages
COPY frontends/solid-app ./frontends/solid-app
COPY frontends/react-app/package.json ./frontends/react-app/package.json
COPY frontends/angular-app/package.json ./frontends/angular-app/package.json
COPY tests/e2e/package.json ./tests/e2e/package.json
RUN npm ci --workspace=@job-workbench/solid-app --include-workspace-root --ignore-scripts
RUN npm --workspace=@job-workbench/solid-app run build

FROM rust:1.86-slim-bookworm AS backend
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev pkg-config && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY backends/rust-axum-app ./backends/rust-axum-app
COPY db/migrations ./db/migrations
COPY profiles/example ./profiles/example
WORKDIR /src/backends/rust-axum-app
RUN cargo build --release --locked || cargo build --release

FROM debian:bookworm-slim AS runtime
ARG TARGETARCH
ARG TYPST_VERSION=0.15.1

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \
    && case "${TARGETARCH}" in \
        amd64) TYPST_ARCH="x86_64-unknown-linux-musl" ;; \
        arm64) TYPST_ARCH="aarch64-unknown-linux-musl" ;; \
        *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
       esac \
    && curl -fsSL "https://github.com/typst/typst/releases/download/v${TYPST_VERSION}/typst-${TYPST_ARCH}.tar.xz" -o /tmp/typst.tar.xz \
    && tar -xJf /tmp/typst.tar.xz -C /tmp \
    && install -m 0755 "/tmp/typst-${TYPST_ARCH}/typst" /usr/local/bin/typst \
    && rm -rf /tmp/typst* /var/lib/apt/lists/* \
    && apt-get purge -y --auto-remove xz-utils

RUN groupadd --gid 1000 app && useradd --uid 1000 --gid 1000 --create-home app \
    && mkdir -p /data /app/static /app/profiles/example \
    && chown -R 1000:1000 /data /app

COPY --from=backend /src/backends/rust-axum-app/target/release/job-workbench-rust /usr/local/bin/job-workbench-rust
COPY --from=frontend /src/frontends/solid-app/dist /app/static
COPY --from=backend /src/profiles/example /app/profiles/example

ENV WORKBENCH_HOST=0.0.0.0 \
    WORKBENCH_PORT=4325 \
    WORKBENCH_DATA_DIR=/data \
    WORKBENCH_PROFILE_DIR=/data/profile \
    WORKBENCH_STATIC_DIR=/app/static \
    HOME=/tmp

EXPOSE 4325
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/job-workbench-rust"]
