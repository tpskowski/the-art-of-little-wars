# syntax=docker/dockerfile:1

# The browser bundle is identical for both targets.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS client
WORKDIR /src
COPY package.json package-lock.json ./
COPY server/Cargo.toml server/
COPY Cargo.lock ./
COPY tools/release.mjs tools/
ARG ALW_VERSION
RUN if [ -n "$ALW_VERSION" ]; then node tools/release.mjs --check "$ALW_VERSION"; fi
RUN npm ci --no-audit --no-fund
COPY client/ client/
COPY sdk/ sdk/
COPY tools/worker-sdk.mjs tools/
COPY server/src/worker-sdk.js server/src/
RUN node tools/worker-sdk.mjs --check && npm run build:client \
    && mkdir /licenses \
    && for dep in react react-dom scheduler lucide-react fflate; do \
         cp "node_modules/$dep/LICENSE" "/licenses/$dep.txt" || exit 1; \
       done

# Compile SQLite, QuickJS and the host together on the target platform.
FROM rust:1.101-trixie AS server
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY server/ server/
ARG ALW_BUILD_REVISION
# SQLx hashes migration bytes. Match the repository's LF checkout even when
# building from a working tree with Windows line endings.
RUN sed -i 's/\r$//' server/migrations/*.sql \
    && cargo build --locked --release --bin little-wars

FROM debian:trixie-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libgcc-s1 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o 10001 -g 10001 /data
WORKDIR /app
COPY LICENSE ./
COPY server/QuickJS-LICENSE.txt licenses/QuickJS.txt
COPY --from=client /licenses/ licenses/
COPY --from=client /src/client/dist/ client/dist/
COPY --from=server /src/target/release/little-wars /usr/local/bin/little-wars
ENV LW_ADDR=0.0.0.0:4370 LW_DATA_DIR=/data LW_CLIENT_DIR=/app/client/dist
USER 10001:10001
EXPOSE 4370
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["little-wars", "--healthcheck"]
ENTRYPOINT ["/usr/local/bin/little-wars"]
