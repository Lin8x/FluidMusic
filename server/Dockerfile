# FluidMusic server image. Build from the repository root:
#   docker build -f server/Dockerfile -t fluidmusic-server .
# Run:
#   docker run -p 8920:8920 -v fm-data:/data -v /path/to/music:/music:ro fluidmusic-server

FROM node:22-slim AS web
WORKDIR /web
COPY apps/desktop/package.json apps/desktop/package-lock.json ./
RUN npm ci
COPY apps/desktop/ ./
RUN npm run build

FROM rust:1-slim AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY core core
COPY vault vault
COPY ffi ffi
COPY link link
COPY server server
COPY guide guide
COPY docs/updater-key.pub docs/updater-key.pub
RUN cargo build --release -p fluidmusic-server

FROM debian:stable-slim
# ffmpeg is optional; it enables transcoding to Opus, MP3 and AAC.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --home /data --uid 10001 fluidmusic \
    && mkdir -p /data /music \
    && chown fluidmusic /data
COPY --from=build /src/target/release/fluidmusic-server /usr/local/bin/fluidmusic-server
COPY --from=web /web/dist /usr/share/fluidmusic/web
USER fluidmusic
VOLUME ["/data"]
EXPOSE 8920 8921
ENV FLUIDMUSIC_BIND=0.0.0.0:8920 \
    FLUIDMUSIC_DATA_DIR=/data \
    FLUIDMUSIC_WEB_DIR=/usr/share/fluidmusic/web
HEALTHCHECK --interval=30s --timeout=6s --start-period=20s --retries=3 CMD ["fluidmusic-server", "healthcheck"]
LABEL org.opencontainers.image.title="FluidMusic server" \
      org.opencontainers.image.description="Your music, on your terms: a self-hosted music server" \
      org.opencontainers.image.source="https://github.com/Lin8x/FluidMusic" \
      org.opencontainers.image.licenses="Apache-2.0"
ENTRYPOINT ["fluidmusic-server"]
CMD ["--library", "/music"]
