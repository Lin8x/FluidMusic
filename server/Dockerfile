# FluidMusic server image. Build from the repository root:
#   docker build -f server/Dockerfile -t fluidmusic-server .
# Run:
#   docker run -p 8920:8920 -v fm-data:/data -v /path/to/music:/music:ro fluidmusic-server

FROM rust:1-slim AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY core core
COPY server server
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
USER fluidmusic
VOLUME ["/data"]
EXPOSE 8920
ENV FLUIDMUSIC_BIND=0.0.0.0:8920 \
    FLUIDMUSIC_DATA_DIR=/data
ENTRYPOINT ["fluidmusic-server"]
CMD ["--library", "/music"]
