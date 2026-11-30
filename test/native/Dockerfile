# A real browser and Prep's real helper, apart from every browser in use. On
# Windows, the test browser looks for helpers where the real ones do; on Linux
# it looks in its own profile. test/native/run.mjs builds and runs this.
FROM rust:1.96-slim-bookworm AS helper
WORKDIR /bridge
COPY bridge/ ./
RUN cargo build --locked --bin prep-bridge --example stand_in

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium && rm -rf /var/lib/apt/lists/*
WORKDIR /work
COPY package.json package-lock.json ./
RUN PUPPETEER_SKIP_DOWNLOAD=1 npm ci --ignore-scripts
COPY --from=helper /bridge/target/debug/prep-bridge /bridge/target/debug/examples/stand_in /built/
COPY inside.mjs ./
USER node
CMD ["node", "inside.mjs"]
